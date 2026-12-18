import * as brevo from './brevoClient.js';
import { checkRenewalCampaign } from './permitSafety.js';

const gap = 48 * 3600_000;
const normal = (s) =>
  String(s ?? '')
    .trim()
    .toLowerCase();
const hold = (message, code = 'campaign_spacing_unverified') =>
  Object.assign(new Error(message), { code, status: 409, preserveDraft: true });
const unknown = () => hold('Cannot verify campaign recipients or timing. Refresh before sending.');

async function readList(api, id) {
  const members = new Map();
  let total;
  do {
    const { contacts, count } = await api.listContacts(id, { offset: members.size, limit: 500 });
    if (
      !Number.isSafeInteger(count) ||
      count < 0 ||
      (total != null && total !== count) ||
      (!contacts.length && count > members.size)
    )
      throw unknown();
    total = count;
    for (const c of contacts) {
      if (!c.id || members.has(c.id) || typeof c.emailBlacklisted !== 'boolean') throw unknown();
      members.set(c.id, c);
    }
    if (members.size > total) throw unknown();
  } while (members.size < total);
  return [...members.values()];
}

// A list can change after scheduling. Never assume a partial or segmented
// response is evidence that the two audiences are disjoint.
export async function audience(campaign, api = brevo) {
  const r = campaign.recipients;
  if (!Array.isArray(r?.lists) || !r.lists.length || r.segments?.length || r.excludedSegments?.length)
    throw unknown();
  const result = new Map();
  for (const id of [...r.lists, ...(r.exclusionLists || [])]) {
    if (!Number.isSafeInteger(id) || id < 1) throw unknown();
    for (const contact of await readList(api, id)) {
      const address = normal(contact.email);
      if (!address) continue;
      if (r.exclusionLists?.includes(id)) result.delete(address);
      else if (!contact.emailBlacklisted) result.set(address, contact.id);
    }
  }
  return result;
}

export async function addressesForPeople(db, emails) {
  const inputs = [...new Set(emails.map(normal).filter(Boolean))];
  if (!inputs.length) return new Map();
  const { rows } = await db.query(
    `WITH people AS MATERIALIZED (
    SELECT s.entity_id,lower(trim(a->>'value')) AS addr FROM sdr_crm_snapshots s
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.data->'emails')='array'
      THEN s.data->'emails' ELSE '[]'::jsonb END) a
    WHERE s.entity='person' AND s.data->>'is_deleted' IS DISTINCT FROM 'true'
  ) SELECT DISTINCT p.addr AS original,other.addr AS alias FROM people p JOIN people other USING(entity_id)
    WHERE p.addr=ANY($1::text[]) AND other.addr IS NOT NULL AND other.addr<>''`,
    [inputs],
  );
  const map = new Map(inputs.map((a) => [a, new Set([a])]));
  for (const { original, alias } of rows) map.get(original).add(alias);
  return map;
}

export async function nearBrevo(api, at, ignoreId, earliestWins = false) {
  const reserved = new Set();
  for (const c of await api.listCampaigns({ timingOnly: true })) {
    if (!Number.isSafeInteger(c.id) || !c.status) throw unknown();
    if (
      (ignoreId != null && String(c.id) === String(ignoreId)) ||
      !['queued', 'in_process', 'sent'].includes(c.status)
    )
      continue;
    const time = Date.parse(c.status === 'queued' ? c.scheduledAt : c.sentDate || c.scheduledAt);
    if (!Number.isFinite(time)) throw unknown();
    if (Math.abs(time - at) >= gap) continue;
    if (earliestWins && c.status === 'queued' && (time > at || (time === at && c.id > ignoreId))) continue;
    const full = await api.getCampaign(c.id);
    for (const address of (await audience(full, api)).keys()) reserved.add(address);
  }
  return reserved;
}

let cache;
export function invalidateSpacing() {
  cache = undefined;
}

export async function assertOutsideBrevo(db, emails, { fresh = false } = {}) {
  if (!process.env.BREVO_API_KEY) {
    if (process.env.NODE_ENV !== 'test' || process.env.DATABASE_URL) throw unknown();
    return;
  }
  try {
    const now = Date.now();
    if (fresh || !cache || now - cache.at >= 60_000) {
      const entry = { at: now, addresses: nearBrevo(brevo, now) };
      cache = entry;
      entry.addresses.catch(() => {
        if (cache === entry) invalidateSpacing();
      });
    }
    const reserved = await cache.addresses;
    if (!reserved.size) return;
    const aliases = await addressesForPeople(db, emails);
    if (!aliases.size) throw unknown();
    for (const set of aliases.values())
      for (const address of set) {
        if (reserved.has(address)) throw hold('Brevo email within 48 hours for this contact.', 'campaign_spacing');
      }
  } catch (e) {
    if (e.code === 'campaign_spacing') throw e;
    throw unknown();
  }
}

export async function campaignConflicts(db, campaign, when, api = brevo, earliestWins = false) {
  const at = +new Date(when);
  if (!Number.isFinite(at)) throw unknown();
  const targets = await audience(campaign, api);
  if (!targets.size && earliestWins) return [];
  if (!targets.size) throw hold('No active recipients. Check the campaign audience.');
  const aliases = await addressesForPeople(db, [...targets.keys()]);
  const blocked = await nearBrevo(api, at, campaign.id, earliestWins);
  const bid = (await db.query("SELECT to_regclass('bid_invite_sends') AS t")).rows[0].t;
  const { rows } = await db.query(
    `WITH contacts AS (
    SELECT prospect_email AS addr,occurred_at AS t FROM sdr_message_facts
      WHERE provider='apollo' AND direction='out' AND provider_status='completed'
    UNION ALL SELECT d.contact_email_snapshot, unnest(ARRAY[s.sent_at,
      CASE WHEN s.status IN ('enrolled','sent') THEN s.next_send_at END])
      FROM sdr_sends s JOIN sdr_drafts d ON s.draft_id=d.id
    UNION ALL SELECT coalesce(d.email,e.email),s.sent_at FROM permit_sends s
      LEFT JOIN permit_drafts d ON d.id=s.draft_id LEFT JOIN permit_operator_email e ON e.operator_key=s.operator_key
      WHERE s.status<>'failed'
    ${bid ? "UNION ALL SELECT recipient_email,coalesce(sent_at,claimed_at) FROM bid_invite_sends WHERE status IN ('sent','claimed','uncertain')" : ''}
  ) SELECT DISTINCT lower(trim(addr)) AS address FROM contacts WHERE t>$1 AND t<$2`,
    [new Date(at - gap), new Date(at + gap)],
  );
  for (const row of rows) blocked.add(row.address);
  const conflicts = [];
  for (const [target, addresses] of aliases) {
    if ([...addresses].some((a) => blocked.has(a))) conflicts.push(target);
    // Two addresses for one CRM person in the same list also need review.
    for (const a of addresses) blocked.add(a);
  }
  return conflicts;
}

export async function checkCampaign(db, campaign, when = new Date(), api = brevo) {
  checkRenewalCampaign(campaign);
  const conflicts = await campaignConflicts(db, campaign, when, api);
  if (conflicts.length)
    throw hold(
      `${conflicts.length} contacts have overlapping emails within 48 hours. Exclude them before scheduling.`,
      'campaign_spacing',
    );
}

// Only append to a dedicated exclusion list. Never change a send time, activate a
// campaign, unsubscribe anyone, or edit the original lists. A manual removal
// from this exclusion list is not an override for the next check.
export async function refreshScheduled(db, api = brevo, now = Date.now()) {
  const results = [];
  const failures = [];
  for (const c of await api.listCampaigns({ timingOnly: true, status: 'queued' })) {
    try {
      const time = Date.parse(c.scheduledAt);
      if (c.status !== 'queued' || !(time > now && time <= now + gap + 3600_000)) continue;
      const full = await api.getCampaign(c.id);
      if (full.status !== 'queued' || Date.parse(full.scheduledAt) !== time) continue;
      const conflicts = await campaignConflicts(db, full, time, api, true);
      if (!conflicts.length) continue;
      const name = 'Spacing hold for campaign ' + c.id;
      const lists = await api.listLists();
      const found = lists.filter((l) => l.name === name);
      if (found.length > 1) throw unknown();
      const exclusions = full.recipients.exclusionLists || [];
      const linked = found.length && exclusions.includes(found[0].id);
      // A previous attempt can stop between list creation and linking.
      if (found.length && !linked) {
        const partial = await readList(api, found[0].id);
        if (partial.some((c) => !conflicts.includes(normal(c.email)))) throw unknown();
      }
      const folderId = lists.find((l) => l.id === full.recipients.lists[0])?.folderId;
      if (!folderId) throw unknown();
      const list = found[0] ?? (await api.createList({ name, folderId }));
      if (!Number.isSafeInteger(list.id) || full.recipients.lists.includes(list.id)) throw unknown();
      const present = new Set(found.length ? (await readList(api, list.id)).map((c) => normal(c.email)) : []);
      const missing = conflicts.filter((email) => !present.has(email));
      for (let i = 0; i < missing.length; i += 100)
        await api.addContactsToList(list.id, missing.slice(i, i + 100));
      const excluded = new Set((await readList(api, list.id)).map((c) => normal(c.email)));
      if (conflicts.some((x) => !excluded.has(x))) throw unknown();
      const latest = await api.getCampaign(c.id);
      if (
        latest.status !== 'queued' ||
        latest.modifiedAt !== full.modifiedAt ||
        Date.parse(latest.scheduledAt) !== time ||
        JSON.stringify(latest.recipients) !== JSON.stringify(full.recipients)
      )
        throw unknown();
      if (!linked) await api.excludeFromCampaign(c.id, full.recipients.lists, [...exclusions, list.id]);
      invalidateSpacing();
      const updated = await api.getCampaign(c.id);
      if (
        updated.status !== 'queued' ||
        Date.parse(updated.scheduledAt) !== time ||
        !updated.recipients.exclusionLists?.includes(list.id)
      )
        throw unknown();
      results.push({ campaign: c.id, excluded: conflicts.length });
    } catch {
      failures.push(c.id);
    }
  }
  if (failures.length) throw hold('Could not verify queued campaigns ' + failures.join(', '));
  return results;
}

// Serialize app-initiated sends and schedules through the provider response.
// A failed check never dispatches, including during a concurrent enrollment.
export async function withCampaignCheck(pool, readCampaign, when, dispatch) {
  const client = await pool.connect();
  try {
    const {
      rows: [r],
    } = await client.query("SELECT pg_try_advisory_lock(hashtextextended('brevo-spacing',0)) AS locked");
    if (!r.locked) throw hold('Another outreach check is in progress. Try again shortly.');
    const campaign = await readCampaign();
    await checkCampaign(client, campaign, when);
    if (
      when !== undefined &&
      (typeof when !== 'string' || !/(Z|[+-]\d{2}:\d{2})$/i.test(when) || Date.parse(when) <= Date.now())
    )
      throw unknown();
    return await dispatch();
  } finally {
    invalidateSpacing();
    client.release(true);
  }
}

// Railway replicas may overlap during deploys. A session lock keeps list edits
// single-writer without holding a database transaction across provider calls.
export function startSpacingMonitor(pool) {
  let running = false;
  async function check() {
    if (running) return;
    running = true;
    let client;
    try {
      client = await pool.connect();
      const {
        rows: [r],
      } = await client.query("SELECT pg_try_advisory_lock(hashtextextended('brevo-spacing',0)) AS locked");
      if (!r.locked) return;
      for (const row of await refreshScheduled(client)) console.info('Brevo spacing hold', row);
    } catch (e) {
      console.error(
        'Brevo spacing check failed. Review queued campaigns.',
        e.code === 'campaign_spacing_unverified' ? e.message : 'unverified',
      );
    } finally {
      if (client) client.release(true);
      running = false;
    }
  }
  setTimeout(check, 30_000).unref();
  setInterval(check, 10 * 60_000).unref();
}
