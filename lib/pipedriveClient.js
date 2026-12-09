import {protectCrmWrite} from './sdrCrmWriteProtection.js';
const PD_BASE = "https://api.pipedrive.com/v1";
const SEQUENCE_STARTED_FIELD = "48c4bb758e8642d6372c7fff9df3c0ea716170f1"; // "Sequence_Started"
const PROJECT_STAGE_FIELD = "7c1852c27664d1118f75660223a6af9e99d10f2c"; // "Project Stage"
// Held by this module only, so the company-swap write below cannot be requested from outside it.
const COMPANY_SWAP = Symbol("company-swap");
// Held by this module only: the outreach owner move below is the one owner_id write allowed through.
const OWNER_MOVE = Symbol("owner-move");
const positiveInt = value => Number.isInteger(value) && value > 0;
const GET_RETRIES_ON_429 = 3;

function getToken() {
  const t = process.env.PIPEDRIVE_API_TOKEN;
  if (!t) throw new Error("PIPEDRIVE_API_TOKEN not set");
  return t;
}

async function pdFetch(path, { method = "GET", body, query, reviewed, failFast = false, signal } = {}) {
  const existing=path.match(/^\/(leads|persons|organizations|activities|notes)\/([^/]+)$/);
  // Stamping our own Sequence_Started marker ("Apollo:<trigger> <date>") on send is how staff
  // see in Pipedrive that the SDR app already emailed a lead. Clearing it stays protected:
  // a late reply/bounce event cannot prove it owns the current marker (2026-11-09: 10 contacts got the same project email twice while
  // this marker was held as a proposal). Every other existing-field change stays protected.
  const markerOnly=existing&&existing[1]==='leads'&&method==='PATCH'&&body&&Object.keys(body).length===1&&/^Apollo:\S/.test(String(body[SEQUENCE_STARTED_FIELD]??''));
  // The CMD company swap (swapLeadCompany, called only by lib/sdrCompanySwap.js after its checks)
  // sets the company and contact, and the stage with them, in one lead PATCH. Nothing else rides it.
  const companySwap=reviewed===COMPANY_SWAP&&existing&&existing[1]==='leads'&&method==='PATCH'&&body
    &&positiveInt(body.organization_id)&&positiveInt(body.person_id)
    &&Object.keys(body).every(key=>['organization_id','person_id',PROJECT_STAGE_FIELD].includes(key));
  // Outreach owner move (moveLeadOwnerFromDefault): only owner_id, only a real user id, and only
  // after that function has read the lead and seen the default owner or no owner on it.
  const ownerMove=reviewed===OWNER_MOVE&&existing&&existing[1]==='leads'&&method==='PATCH'&&body
    &&Object.keys(body).length===1&&positiveInt(body.owner_id);
  if(existing&&!markerOnly&&!companySwap&&!ownerMove&&['PUT','PATCH','DELETE'].includes(method))await protectCrmWrite({entity:({leads:'lead',persons:'person',organizations:'organization',activities:'activity',notes:'note'})[existing[1]],entityId:existing[2],fields:body||{deleted:true}});
  const url = new URL(`${PD_BASE}${path}`);
  url.searchParams.set("api_token", getToken());
  if (query) for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  // Pipedrive answers 429 when the token's shared rate window is full (n8n and every app job use
  // the same token). Reads are safe to repeat, so wait and retry them; writes still fail at once.
  // A caller that must see the rate limit itself (the company swap stops its pass on one) asks
  // for failFast.
  let res;
  for (let attempt = 0; ; attempt++) {
    res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: signal || AbortSignal.timeout(30000),
    });
    if (res.status !== 429 || method !== "GET" || failFast || attempt >= GET_RETRIES_ON_429) break;
    const after = Number(res.headers?.get?.("retry-after") ?? res.headers?.get?.("x-ratelimit-reset"));
    await new Promise(r => setTimeout(r, Math.min(Number.isFinite(after) && after > 0 ? after * 1000 : 2000 * (attempt + 1), 10000)));
  }
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  if (!res.ok || data?.success === false) {
    const err = new Error(`Pipedrive ${method} ${path} → ${res.status}: ${data?.error || data?.message || text.slice(0, 200)}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export async function getCurrentCompanyUser() {
  return (await pdFetch("/users/me", {failFast:true})).data;
}

export async function getLead(leadId, { failFast = false } = {}) {
  const { data } = await pdFetch(`/leads/${leadId}`, { failFast });
  return data;
}

export async function updateLead(leadId, fields) {
  const { data } = await pdFetch(`/leads/${leadId}`, { method: "PATCH", body: fields });
  return data;
}

// Leads are imported onto Derek; this is the only owner the outreach move may take a lead off.
export const DEFAULT_LEAD_OWNER_ID = 19499202;

/**
 * Give a lead to the rep who emailed it, but only if it still sits on Derek or on nobody.
 * A lead anyone else owns is never touched, and so is a lead whose owner cannot be read cleanly.
 * `beforeWrite({from, to})` runs before the PATCH and must record the pair as pending (Pipedrive
 * keeps no owner history); if it throws, nothing is written. It returns `{cancel, confirm}`:
 * `cancel` removes the pending record when the move is called off, `confirm` marks it done once
 * Pipedrive acknowledged the PATCH. A PATCH that fails leaves the record pending for review.
 * After recording, the owner is read again and the PATCH goes out only if it is unchanged and
 * `signal` has not expired. Returns {from, to} when it moved, else null.
 */
export async function moveLeadOwnerFromDefault(leadId, toUserId, { beforeWrite, signal } = {}) {
  if (!leadId || !positiveInt(toUserId) || typeof beforeWrite !== "function") throw new Error("lead, new owner and beforeWrite required");
  if (toUserId === DEFAULT_LEAD_OWNER_ID) return null;
  const from = await movableOwner(leadId, signal);
  if (from === undefined) return null;
  const move = { from, to: toUserId };
  const { cancel, confirm } = (await beforeWrite(move)) || {};
  if (typeof cancel !== "function" || typeof confirm !== "function") throw new Error("beforeWrite must return cancel and confirm");
  const calledOff = async () => { await cancel(); return null; };
  if (signal?.aborted) return calledOff();
  let again;
  try { again = await movableOwner(leadId, signal); } catch (e) { await calledOff(); throw e; }
  if (again !== from || signal?.aborted) return calledOff();
  const res = await pdFetch(`/leads/${leadId}`, { method: "PATCH", body: { owner_id: toUserId }, reviewed: OWNER_MOVE, signal });
  // Only an explicit success for this lead, echoing the new owner cleanly, confirms; anything
  // else stays pending.
  if (res?.success !== true || leadOwner(res.data, leadId) !== toUserId) throw new Error("owner move not confirmed by Pipedrive");
  await confirm();
  return move;
}

// The lead's owner if the outreach move may take the lead from it: DEFAULT_LEAD_OWNER_ID, or
// null for no owner. undefined for anything else, including a shape we do not recognise.
async function movableOwner(leadId, signal) {
  const { data: lead } = await pdFetch(`/leads/${leadId}`, { failFast: true, signal });
  const owner = leadOwner(lead, leadId);
  return owner === null || owner === DEFAULT_LEAD_OWNER_ID ? owner : undefined;
}

// A lead's owner read strictly: null for no owner, a positive integer id, or undefined when the
// lead is not `leadId`, has no owner field, or the owner is malformed or ambiguous.
function leadOwner(lead, leadId) {
  if (!lead || String(lead.id) !== String(leadId) || !Object.prototype.hasOwnProperty.call(lead, "owner_id")) return undefined;
  const raw = lead.owner_id;
  if (raw === null || raw === "" || raw === 0) return null;
  let id = raw;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const ids = [raw.value, raw.id].filter((v) => v !== undefined);
    if (!ids.length || !ids.every((v) => v === ids[0])) return undefined;
    id = ids[0];
  }
  return positiveInt(id) ? id : undefined;
}

export async function getPerson(personId, { failFast = false } = {}) {
  const { data } = await pdFetch(`/persons/${personId}`, { failFast });
  return data;
}

export async function updatePerson(personId, fields) {
  const { data } = await pdFetch(`/persons/${personId}`, { method: "PUT", body: fields });
  return data;
}

export async function getOrganization(orgId, { failFast = false } = {}) {
  const { data } = await pdFetch(`/organizations/${orgId}`, { failFast });
  return data;
}

// All persons attached to an organization (for the dead-email recovery cascade).
export async function listOrgPersons(orgId) {
  if (orgId == null) return [];
  const { data } = await pdFetch(`/organizations/${orgId}/persons`, { query: { limit: 100 } });
  return Array.isArray(data) ? data : [];
}

// Promote newEmail to primary on a person. If keepOld is provided, retain it as a secondary
// (non-primary) entry so we don't lose the record of the dead address.
export async function setPrimaryEmail(personId, newEmail, { keepOld } = {}) {
  if (!personId || !newEmail) throw new Error("person and email required");
  let person;
  try { person = await getPerson(personId); }
  catch (cause) { throw Object.assign(new Error("person email identity unverified", { cause }), { code: "email_identity_unverified" }); }
  if (String(person?.id) !== String(personId) || !Array.isArray(person.email)) {
    throw Object.assign(new Error("person email identity unverified"), { code: "email_identity_unverified" });
  }
  const existing = person.email.filter(e => e && typeof e.value === "string" && e.value.trim());
  const key = value => value.trim().toLowerCase();
  const oldPrimary = existing.find(e => e.primary) || existing[0];
  const match = existing.find(e => key(e.value) === key(newEmail));
  if (!match) throw Object.assign(new Error("candidate address no longer on person"), { code: "email_identity_changed" });
  const email = [{ ...match, value: newEmail, primary: true, label: match.label || oldPrimary?.label || "work" }];
  for (const entry of existing) {
    if (key(entry.value) !== key(newEmail)) email.push({ ...entry, primary: false });
  }
  // An absent old address may have been deliberately removed by staff. Never restore it.
  const { data } = await pdFetch(`/persons/${personId}`, { method: "PUT", body: { email } });
  return data;
}

// People holding exactly this email address (Pipedrive search, exact match on the email field).
export async function findPersonsByEmail(email, { failFast = false } = {}) {
  const wanted = String(email || "").trim().toLowerCase();
  if (!wanted) return [];
  const body = await pdFetch(`/persons/search`, { query: { term: wanted, fields: "email", exact_match: "true", limit: 50 }, failFast });
  const items = body?.data?.items;
  // An answer that is not a whole list of whole entries proves nothing about who holds the
  // address. It must never read as "nobody": the caller would then miss a record that does.
  // Every address has to be text: an entry the filter below cannot read would drop out of the
  // list, and with it a record that may hold the address.
  const wholeItem = item => !!item && typeof item === "object" && Number.isInteger(item.id) && item.id > 0
    && Array.isArray(item.emails) && item.emails.length > 0 && item.emails.every(value => typeof value === "string" && value.trim() !== "")
    && (item.organization == null || (typeof item.organization === "object" && Number.isInteger(item.organization.id) && item.organization.id > 0));
  const whole = Array.isArray(items) && body.additional_data?.pagination?.more_items_in_collection === false && items.every(entry => wholeItem(entry?.item));
  if (!whole) throw Object.assign(new Error("person search answer incomplete"), { code: "person_search_incomplete" });
  return items.map(entry => entry.item).filter(item => item.emails.some(value => String(value || "").trim().toLowerCase() === wanted));
}

// A new person. Creating a record changes no existing field, so it is not a protected write.
export async function createPerson({ name, email, phone, orgId, ownerId }) {
  if (!name || !email) throw new Error("name and email required");
  const body = { name, email: [{ value: email, primary: true, label: "work" }] };
  if (phone) body.phone = [{ value: phone, primary: true, label: "work" }];
  if (orgId) body.org_id = orgId;
  if (ownerId) body.owner_id = ownerId;
  const { data } = await pdFetch(`/persons`, { method: "POST", body });
  return data;
}

// Move a lead to the company CMD names: company and contact together, plus the Project Stage
// when the caller moves it forward. The one identity write that skips the review hold; every
// check that makes it safe lives in lib/sdrCompanySwap.js.
// `signal` lets the caller drop the request at its deadline, so a write it has given up on is
// not still on its way to Pipedrive.
export async function swapLeadCompany(leadId, { organizationId, personId, stage } = {}, { signal } = {}) {
  if (!leadId || !positiveInt(organizationId) || !positiveInt(personId)) throw new Error("lead, company and person required");
  const body = { organization_id: organizationId, person_id: personId };
  if (stage !== undefined) {
    if (typeof stage !== "string" || !stage.trim()) throw new Error("stage must be a non-empty string");
    body[PROJECT_STAGE_FIELD] = stage.trim();
  }
  const { data } = await pdFetch(`/leads/${leadId}`, { method: "PATCH", body, reviewed: COMPANY_SWAP, signal });
  return data;
}

export async function addNote({ leadId, dealId, personId, orgId, content }) {
  const body = { content };
  if (leadId) body.lead_id = leadId;
  if (dealId) body.deal_id = dealId;
  if (personId) body.person_id = personId;
  if (orgId) body.org_id = orgId;
  const { data } = await pdFetch(`/notes`, { method: "POST", body });
  return data;
}

// Notes on a lead, newest first (read-only).
export async function listLeadNotes(leadId, { limit = 50 } = {}) {
  const data = await pdFetch(`/notes`, { query: { lead_id: leadId, limit, sort: "add_time DESC" } });
  return data.data || [];
}

// Log an activity (call / task / meeting / email) on a lead or person.
export async function addActivity({ leadId, personId, orgId, subject, type = "call", dueDate, dueTime, done = false, note, userId, strictAssignee = false }) {
  const body = { subject, type, done: done ? 1 : 0 };
  if (leadId) body.lead_id = leadId;
  if (personId) body.person_id = personId;
  if (orgId) body.org_id = orgId;
  if (dueDate) body.due_date = dueDate; // "YYYY-MM-DD"
  if (dueDate && dueTime) body.due_time = dueTime; // "HH:MM", UTC
  if (note) body.note = note;
  if (userId) body.user_id = userId; // assign the activity to a specific Pipedrive user
  try {
    const { data } = await pdFetch(`/activities`, { method: "POST", body });
    return data;
  } catch (e) {
    // A single-user API token can't always assign an activity to a DIFFERENT user
    // (e.g. dc's token creating a task owned by jg/mh/th). Rather than lose the activity,
    // retry assigned to the token owner so it still lands on someone's task list.
    if (userId && !strictAssignee) {
      delete body.user_id;
      const { data } = await pdFetch(`/activities`, { method: "POST", body });
      return data;
    }
    throw e;
  }
}

export async function searchLeads({ term, limit = 50 } = {}) {
  return pdFetch(`/leads/search`, { query: { term, limit } });
}

// All activities logged on a lead (calls, meetings, tasks, emails, contact attempts) —
// read-only, for the interface's unified outreach-history timeline. Newest-first by Pipedrive.
// user_id=0 = every user's; without it Pipedrive returns only the token owner's activities.
export async function listActivities(leadId, { limit = 100 } = {}) {
  const data = await pdFetch(`/activities`, { query: { lead_id: leadId, user_id: 0, limit } });
  return data.data || [];
}

/**
 * List leads with pagination. Returns { data, pagination } where pagination has
 * next_start / more_items_in_collection for cursoring.
 */
export async function listLeads({ start = 0, limit = 100, archived_status = "not_archived" } = {}) {
  const data = await pdFetch(`/leads`, { query: { start, limit, archived_status } });
  return { data: data.data || [], pagination: data.additional_data?.pagination || {} };
}

// Paginated person list. Returns the SAME person fields as getPerson — crucially
// last_outgoing_mail_time — so the lead sync can sweep all persons in ~N/500
// calls instead of one getPerson per lead (~40x fewer Pipedrive requests).
export async function listPersons({ start = 0, limit = 500 } = {}) {
  const data = await pdFetch(`/persons`, { query: { start, limit } });
  return { data: data.data || [], pagination: data.additional_data?.pagination || {} };
}

// Paginated organization list. `label` carries the org label option id, which is how
// Derek's `Customer` tag is recorded (option id 1, set weekly by the n8n Customer Tag
// Auto-Assigner). Needed in bulk because the tag has to be resolved across DUPLICATE org
// records: Pipedrive holds ~15.8k org rows for ~13.1k distinct company names, so the tag
// often sits on a sibling record of the one a lead points at. See lib/customerSuppression.js.
export async function listOrganizations({ start = 0, limit = 500 } = {}) {
  const data = await pdFetch(`/organizations`, { query: { start, limit } });
  return { data: data.data || [], pagination: data.additional_data?.pagination || {} };
}

// All Pipedrive users (small, stable team) → used to map a lead's owner_id to a
// name so the interface can show WHO owns / is working a manually-contacted lead.
export async function listUsers() {
  const data = await pdFetch(`/users`, {});
  return data.data || [];
}

// Paginated mail threads in a folder ("sent"|"inbox"|"drafts"|"archive").
// Each thread carries lead_id/deal_id + parties.from (the actual sender) +
// last_message_sent_timestamp, so the sent folder is the per-lead outreach log:
// group by lead_id, take the latest. Returned newest-first by Pipedrive.
export async function listMailThreads({ folder = "sent", start = 0, limit = 100 } = {}) {
  const data = await pdFetch(`/mailbox/mailThreads`, { query: { folder, start, limit } });
  return { data: data.data || [], pagination: data.additional_data?.pagination || {} };
}

// Mailbox API v1: token-visible thread messages are metadata until a specific
// authorized message body is requested. No read-flag mutation is performed.
export async function listMailThreadMessages(threadId, { start = 0, limit = 100 } = {}) {
  // The public Mailbox reference says this endpoint returns all messages and
  // documents no paging input. Only send paging parameters if a response
  // unexpectedly advertises a next page; the collector keeps coverage partial
  // if that continuation cannot be exhausted.
  const data = await pdFetch(`/mailbox/mailThreads/${encodeURIComponent(threadId)}/mailMessages`,
    start ? { query: { start, limit } } : {});
  return { data: data.data || [], pagination: data.additional_data?.pagination || {} };
}

// Mail messages linked to a person (the .com mail synced to Pipedrive): metadata only,
// newest first. Bodies come from getMailMessage(id, { includeBody: true }).
export async function listPersonMailMessages(personId, { limit = 50 } = {}) {
  const data = await pdFetch(`/persons/${encodeURIComponent(personId)}/mailMessages`, { query: { limit } });
  return (data.data || []).map((x) => x.data || x);
}

export async function getMailMessage(messageId, { includeBody = false } = {}) {
  const data = await pdFetch(`/mailbox/mailMessages/${encodeURIComponent(messageId)}`, {
    query: { include_body: includeBody ? 1 : 0 },
  });
  return data.data || null;
}

// Explicit all-users scope, paged. With `personId` it reads the activities on that person's own
// record instead: the /activities list ignores a person filter and answers with other people's
// activities (checked against live Pipedrive 2026-11-11).
export async function listActivitiesPage({ leadId, personId, start = 0, limit = 100 } = {}, { failFast = false } = {}) {
  if (personId != null && personId !== '') {
    const data = await pdFetch(`/persons/${encodeURIComponent(personId)}/activities`, { query: { start, limit }, failFast });
    return { data: data.data || [], pagination: data.additional_data?.pagination || {} };
  }
  const query = { user_id: 0, start, limit };
  if (leadId) query.lead_id = leadId;
  const data = await pdFetch('/activities', { query, failFast });
  return { data: data.data || [], pagination: data.additional_data?.pagination || {} };
}
