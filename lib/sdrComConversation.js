// Staff often answer from their main @proswppp.com mailboxes, which the app does not read. Those
// messages reach us only through the Pipedrive mail sync (sdr_conversation_messages rows with
// provider='pipedrive', headers only). This module finds the ones exchanged with a .co thread's
// external addresses, so the thread view and Needs reply see the whole conversation.
// Read only: it never writes to Pipedrive or Gmail.
//
// Matching (all must hold):
//   - an exact external address is shared by the .com message and the .co thread;
//   - the .com message is no older than COM_LOOKBACK_MS before the thread's first message;
//   - it is not linked to a different project (or person) than the thread's, and when the shared
//     address belongs to more than one project, it must be linked to the thread's own project
//     (same rule as /api/sdr/leads/:leadId/thread);
//   - it belongs to this thread and not to a newer .co thread with the same address (each .com
//     message attaches to the latest .co thread that started before it, so one reply never
//     counts twice).
// Non-admins see only .com messages one of their own addresses was on.

const OUR_DOMAINS = new Set(['proswppp.co', 'proswppp.com']);
const SYSTEM_SENDER = /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|notifications?)@/;
const ADDRESS = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
export const COM_LOOKBACK_MS = 24 * 3600 * 1000;

export function addressesIn(...values) {
  const list = values.flat(Infinity).flatMap(v => String(v ?? '').match(ADDRESS) || []);
  return [...new Set(list.map(a => a.toLowerCase()))];
}
export const isOurAddress = a => OUR_DOMAINS.has(String(a).split('@')[1]);
export const externalAddresses = (...values) => addressesIn(...values).filter(a => !isOurAddress(a) && !SYSTEM_SENDER.test(a));
const ms = v => { const t = v instanceof Date ? v.getTime() : Date.parse(v || ''); return Number.isFinite(t) ? t : 0; };
const list = v => Array.isArray(v) ? v.map(String) : [];

// "Sent from dc@proswppp.com (via Pipedrive)" / "Received at dc@proswppp.com (via Pipedrive)".
export function viaLabel(m) {
  const fromOurs = addressesIn(m.from_address).find(isOurAddress);
  if (fromOurs) return `Sent from ${fromOurs} (via Pipedrive)`;
  const ours = addressesIn(list(m.to_addresses), list(m.cc_addresses)).filter(isOurAddress);
  const at = ours.find(a => a.endsWith('@proswppp.com')) || ours[0];
  return at ? `Received at ${at} (via Pipedrive)` : 'Synced from Pipedrive';
}

// Rows for the given external addresses, plus what the matching rules need: the projects each
// address belongs to and every .co thread (any mailbox) that shares one of them since `since`.
export async function readComCandidates(pool, { addresses, since, companyId }) {
  if (!addresses.length) return { messages: [], projects: new Map(), coThreads: [] };
  const parts = alias => `CROSS JOIN LATERAL (SELECT lower(btrim(coalesce(substring(a FROM '<([^<>]+)>'),a))) AS address
      FROM jsonb_array_elements_text(jsonb_build_array(coalesce(${alias}.from_address,''))
        || (CASE WHEN jsonb_typeof(${alias}.to_addresses)='array' THEN ${alias}.to_addresses ELSE '[]'::jsonb END)
        || (CASE WHEN jsonb_typeof(${alias}.cc_addresses)='array' THEN ${alias}.cc_addresses ELSE '[]'::jsonb END)) a) p`;
  const sinceIso = new Date(since).toISOString();
  const [messages, projects, coThreads] = await Promise.all([
    pool.query(`SELECT DISTINCT ON (c.provider_message_id) c.provider_message_id AS id, c.provider_thread_id AS thread_id,
        c.internet_message_id, c.from_address, c.to_addresses, c.cc_addresses, c.occurred_at, c.direction, c.person_id,
        c.pipedrive_lead_id, c.pipedrive_deal_id, c.link_evidence
       FROM sdr_conversation_messages c ${parts('c')}
      WHERE c.provider='pipedrive' AND c.occurred_at >= $2::timestamptz AND p.address = ANY($1::text[])
      ORDER BY c.provider_message_id`, [addresses, sinceIso]),
    pool.query(`SELECT lower(person_email) AS address, pipedrive_lead_id, pipedrive_person_id FROM sdr_lead_state
      WHERE lower(person_email) = ANY($1::text[]) AND crm_company_id = $2`, [addresses, String(companyId ?? '')]),
    pool.query(`SELECT g.account_key AS mailbox, g.provider_thread_id AS id, array_agg(DISTINCT p.address) AS addresses,
        (SELECT min(f.occurred_at) FROM sdr_conversation_messages f WHERE f.provider='gmail'
          AND f.account_key=g.account_key AND f.provider_thread_id=g.provider_thread_id) AS first_at
       FROM sdr_conversation_messages g ${parts('g')}
      WHERE g.provider='gmail' AND g.occurred_at >= $2::timestamptz AND p.address = ANY($1::text[]) AND g.provider_thread_id IS NOT NULL
      GROUP BY g.account_key, g.provider_thread_id`, [addresses, sinceIso]),
  ]);
  const byAddress = new Map();
  for (const r of projects.rows) {
    const e = byAddress.get(r.address) || new Map();
    e.set(r.pipedrive_lead_id, r.pipedrive_person_id == null ? null : String(r.pipedrive_person_id));
    byAddress.set(r.address, e);
  }
  return { messages: messages.rows, projects: byAddress, coThreads: coThreads.rows };
}

// threads: [{ key, mailbox, id, addresses (external), firstAt (ms), leadId?, messageIds: Set }]
// Returns Map(key -> matched rows, oldest first).
export function matchComMessages(threads, { messages, projects, coThreads }, { visibleLocals = null } = {}) {
  const out = new Map(threads.map(t => [t.key, []]));
  // Every .co thread known for these addresses: the ones in hand plus the recorded ones.
  const known = new Map();
  for (const c of coThreads) known.set(`${String(c.mailbox).toLowerCase()}:${c.id}`, { addresses: new Set(c.addresses), firstAt: ms(c.first_at) });
  for (const t of threads) {
    const k = `${t.mailbox.toLowerCase()}:${t.id}`;
    const prev = known.get(k);
    known.set(k, { addresses: new Set([...(prev?.addresses || []), ...t.addresses]), firstAt: Math.min(t.firstAt, prev?.firstAt || Infinity) });
  }
  for (const m of messages) {
    const at = ms(m.occurred_at);
    const parties = addressesIn(m.from_address, list(m.to_addresses), list(m.cc_addresses));
    const external = parties.filter(a => !isOurAddress(a) && !SYSTEM_SENDER.test(a));
    if (!at || !external.length) continue;
    if (visibleLocals && !parties.some(a => isOurAddress(a) && visibleLocals.has(a.split('@')[0]))) continue;
    // The newest .co thread (that started no later than shortly after this message) owns it.
    let owner = null, ownerAt = -Infinity;
    for (const [k, c] of known) {
      if (c.firstAt - COM_LOOKBACK_MS > at || !external.some(a => c.addresses.has(a))) continue;
      if (c.firstAt > ownerAt) { owner = k; ownerAt = c.firstAt; }
    }
    const conflict = m.link_evidence === 'conflict:source_observations';
    const mLead = conflict ? null : m.pipedrive_lead_id || null;
    const mPerson = conflict ? null : m.person_id == null ? null : String(m.person_id);
    for (const t of threads) {
      if (`${t.mailbox.toLowerCase()}:${t.id}` !== owner) continue;
      if (t.messageIds?.has(normalizeMessageId(m.internet_message_id))) continue;
      const shared = external.filter(a => t.addresses.includes(a));
      const leads = new Map();
      for (const a of shared) for (const [lead, person] of projects.get(a) || []) leads.set(lead, person);
      const lead = t.leadId || (leads.size === 1 ? [...leads.keys()][0] : null);
      if (leads.size > 1 && !(mLead && mLead === lead)) continue;
      if (lead && mLead && mLead !== lead) continue;
      const person = lead ? leads.get(lead) : null;
      if (person && mPerson && person !== mPerson) continue;
      out.get(t.key).push(m);
    }
  }
  for (const rows of out.values()) rows.sort((a, b) => ms(a.occurred_at) - ms(b.occurred_at));
  return out;
}

export const normalizeMessageId = v => String(v || '').trim().replace(/^<|>$/g, '').toLowerCase() || null;
const localsOf = mailboxes => new Set(mailboxes.map(m => String(m).toLowerCase().split('@')[0]));

// Shared front door: threads carry {mailbox, id, addresses, firstAt, leadId, messageIds}.
export async function findComMessages(pool, threads, { companyId, user, visibleMailboxes = [] }) {
  const usable = threads.filter(t => t.addresses.length && t.firstAt);
  if (!usable.length) return new Map();
  const addresses = [...new Set(usable.flatMap(t => t.addresses))];
  const since = Math.min(...usable.map(t => t.firstAt)) - COM_LOOKBACK_MS;
  const data = await readComCandidates(pool, { addresses, since, companyId });
  return matchComMessages(usable, data, { visibleLocals: user?.role === 'admin' ? null : localsOf(visibleMailboxes) });
}

// Written by the external person (not by one of our addresses).
const external = m => { const f = addressesIn(m.from_address)[0]; return !!f && !isOurAddress(f); };
const header = v => list(v).join(', ') || null;

// Overview / By-mailbox rows: the combined conversation decides the last activity and who wrote
// last. Never mutates the listed (cached) thread objects; reply rows are already copies.
export async function applyComConversation(pool, replyThreads, { companyId, user, visibleMailboxes = [] }) {
  const prepared = replyThreads.map((t, i) => ({
    key: i, mailbox: String(t.mailbox || ''), id: t.id, leadId: t.lead?.lead_id || null,
    addresses: externalAddresses(t.participants || [], t.ccParticipants || [], t.from || ''),
    firstAt: Math.min(...(t.messages || []).map(m => ms(m.receivedAt)).filter(Boolean), ms(t.receivedAt) || Infinity),
    messageIds: new Set((t.messages || []).map(m => normalizeMessageId(m.messageId)).filter(Boolean)),
  })).filter(p => Number.isFinite(p.firstAt));
  const found = await findComMessages(pool, prepared, { companyId, user, visibleMailboxes });
  for (const [i, rows] of found) {
    if (!rows.length) continue;
    const t = replyThreads[i];
    const extra = rows.map(m => ({ id: `pipedrive:${m.id}`, source: 'pipedrive', from: m.from_address, to: header(m.to_addresses),
      cc: header(m.cc_addresses), receivedAt: new Date(m.occurred_at).toISOString(), lastOutbound: !external(m) }));
    t.messages = [...(t.messages || []), ...extra].sort((a, b) => ms(a.receivedAt) - ms(b.receivedAt));
    t.comMessageCount = rows.length;
    const newest = rows.at(-1);
    if (ms(newest.occurred_at) > ms(t.receivedAt || t.date)) {
      const via = viaLabel(newest);
      Object.assign(t, { receivedAt: new Date(newest.occurred_at).toISOString(), date: new Date(newest.occurred_at).toISOString(),
        from: newest.from_address, to: header(newest.to_addresses), lastOutbound: !external(newest), snippet: via,
        comLatest: { id: newest.id, via, direction: external(newest) ? 'in' : 'out' } });
    }
  }
  return replyThreads;
}

// Thread view: the .com messages as display messages, with bodies read from the Pipedrive Mail
// API (cached; a body that can't be read shows the header line only).
const bodyCache = new Map();
const BODY_CACHE_MAX = 500;
const BODY_FETCH_MAX = 25;
async function readBody(pipedrive, id, timeoutMs) {
  if (bodyCache.has(id)) return bodyCache.get(id);
  let timer;
  try {
    const m = await Promise.race([pipedrive.getMailMessage(id, { includeBody: true }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), timeoutMs); })]);
    const value = m && typeof m.body === 'string' && m.body.trim() ? { html: m.body, subject: m.subject || null } : { html: null, subject: m?.subject || null };
    if (value.html) { bodyCache.set(id, value); if (bodyCache.size > BODY_CACHE_MAX) bodyCache.delete(bodyCache.keys().next().value); }
    return value;
  } catch { return { html: null, subject: null }; } finally { clearTimeout(timer); }
}
export const _comBodyCache = bodyCache;

export async function comMessagesForThread(pool, thread, { mailbox, companyId, user, visibleMailboxes = [], leadId = null, pipedrive, timeoutMs = 8000 }) {
  const msgs = thread.messages || [];
  const t = { key: 0, mailbox, id: thread.id, leadId,
    addresses: externalAddresses(msgs.flatMap(m => [m.from, m.to, m.cc])),
    firstAt: Math.min(...msgs.map(m => ms(m.receivedAt) || ms(m.date)).filter(Boolean)),
    messageIds: new Set(msgs.map(m => normalizeMessageId(m.messageId)).filter(Boolean)) };
  if (!Number.isFinite(t.firstAt)) return [];
  const rows = (await findComMessages(pool, [t], { companyId, user, visibleMailboxes })).get(0) || [];
  const recent = new Set(rows.slice(-BODY_FETCH_MAX).map(r => r.id));
  return Promise.all(rows.map(async m => {
    const body = pipedrive && recent.has(m.id) ? await readBody(pipedrive, m.id, timeoutMs) : { html: null, subject: null };
    const at = new Date(m.occurred_at).toISOString();
    return { id: `pipedrive:${m.id}`, source: 'pipedrive', via: viaLabel(m), from: m.from_address, to: header(m.to_addresses),
      cc: header(m.cc_addresses), subject: body.subject, date: at, receivedAt: at, messageId: m.internet_message_id || null,
      references: null, unread: false, body: '', html: body.html, bodyAvailable: !!body.html, lastOutbound: !external(m) };
  }));
}

// Gmail messages and .com messages in time order (Gmail's own order kept on ties).
export function interleave(gmailMessages, comMessages) {
  const at = m => ms(m.receivedAt) || ms(m.date);
  return [...gmailMessages.map((m, i) => ({ m, i, t: at(m) })), ...comMessages.map((m, i) => ({ m, i: gmailMessages.length + i, t: at(m) }))]
    .sort((a, b) => a.t - b.t || a.i - b.i).map(x => x.m);
}
