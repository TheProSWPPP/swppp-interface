import { leadVisibilityScope } from './sdrAccess.js';
import { applyComConversation, externalAddresses, findComMessages, prepareComThreads, readStoredCoThreads, storedThreadSubjects } from './sdrComConversation.js';

const QUOTA_REASONS=new Set(['rateLimitExceeded','userRateLimitExceeded','quotaExceeded','dailyLimitExceeded']);
// Google answers an over-quota read with 429, or 403 + a rate/quota reason ("Units per minute per user").
export function isGmailQuotaError(error) {
  if(!error)return false;
  if(error.status===429)return true;
  return error.status===403&&(QUOTA_REASONS.has(error.reason)||/quota exceeded|rate limit/i.test(String(error.message||'')));
}

class BoundedMap extends Map {
  constructor(limit){super();this.limit=limit;}
  set(key,value){if(this.has(key))this.delete(key);super.set(key,value);while(this.size>this.limit)this.delete(this.keys().next().value);return this;}
}

// One cache per server process, shared by every open tab and user. Per mailbox it keeps:
//  - thread metadata keyed by Gmail historyId (unchanged threads cost no threads.get),
//  - the last complete read for `freshMs` (the 60s bell poll from several tabs shares one read),
//  - the in-flight read (concurrent requests wait for it instead of starting their own),
//  - a backoff after Google's per-user rate limit, during which the last good copy is served
//    and marked stale instead of reading again and making the limit worse.
export function createInboxReadCache({now=()=>Date.now(),freshMs=30_000,baseBackoffMs=60_000,maxBackoffMs=10*60_000,metadataLimit=600,concurrency=5}={}) {
  const boxes=new Map();
  const box=mailbox=>{
    const key=String(mailbox).toLowerCase();
    if(!boxes.has(key))boxes.set(key,{metadata:new BoundedMap(metadataLimit),last:null,partial:[],inflight:null,backoffUntil:0,failures:0,issue:null,attemptAt:null});
    return boxes.get(key);
  };
  return {now,freshMs,baseBackoffMs,maxBackoffMs,concurrency,box,clear(){boxes.clear();},
    peek(mailbox){return boxes.get(String(mailbox).toLowerCase())||null;}};
}

export const sharedInboxReadCache=createInboxReadCache();

// The metadata above lives in memory, so after a deploy or restart the first overview read did
// 4 lists + 100 metadata reads per mailbox at once (about 4,040 of Google's 6,000 units a minute),
// next to the other jobs. It is also kept in Postgres: the first read after a restart loads it,
// and only threads whose historyId changed since are read again. Holds only the threads of each
// mailbox's latest read (pruned on every save). store = createInboxMetadataStore(pool).
export function createInboxMetadataStore(pool) {
  let ready=null;
  const ensure=()=>ready||=pool.query(`CREATE TABLE IF NOT EXISTS sdr_inbox_thread_metadata (
      mailbox_email TEXT NOT NULL, thread_id TEXT NOT NULL, history_id TEXT NOT NULL, value JSONB NOT NULL,
      saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (mailbox_email, thread_id))`).catch(e=>{ready=null;throw e;});
  return {
    async load(mailbox) {
      await ensure();
      const {rows}=await pool.query(`SELECT thread_id,history_id,value FROM sdr_inbox_thread_metadata WHERE mailbox_email=$1`,[String(mailbox).toLowerCase()]);
      return rows.map(r=>[r.thread_id,{historyId:r.history_id,value:r.value}]);
    },
    async save(mailbox,entries,keepIds) {
      await ensure();
      const box=String(mailbox).toLowerCase();
      if (entries.length) await pool.query(`INSERT INTO sdr_inbox_thread_metadata(mailbox_email,thread_id,history_id,value)
          SELECT $1,x.id,x.h,x.v FROM jsonb_to_recordset($2::jsonb) AS x(id text,h text,v jsonb)
        ON CONFLICT (mailbox_email,thread_id) DO UPDATE SET history_id=EXCLUDED.history_id,value=EXCLUDED.value,saved_at=NOW()`,
      [box,JSON.stringify(entries.map(([id,e])=>({id,h:String(e.historyId),v:e.value})))]);
      await pool.query(`DELETE FROM sdr_inbox_thread_metadata WHERE mailbox_email=$1 AND NOT (thread_id = ANY($2::text[]))`,[box,keepIds]);
    },
  };
}
export function resetInboxReadCache(){sharedInboxReadCache.clear();}
// Drop the short-lived copy after we write to a mailbox so the next read shows the change.
export function invalidateInboxMailbox(mailbox,cache=sharedInboxReadCache){const s=cache.peek(mailbox);if(s)s.last=s.last&&{...s.last,at:0};}

const iso=ms=>ms?new Date(ms).toISOString():null;
function snapshot(mailbox,s) {
  const retryAt=s.backoffUntil>0?iso(s.backoffUntil):null;
  if(s.issue&&s.last)return {threads:s.last.threads,coverage:{mailbox,status:'stale',checkedAt:iso(s.last.readAt),issue:s.issue,retryAt}};
  if(s.issue)return {threads:s.partial,coverage:{mailbox,status:'error',checkedAt:null,issue:s.issue,retryAt}};
  return {threads:s.last.threads,coverage:{mailbox,status:s.last.status,checkedAt:iso(s.last.readAt)}};
}

export async function readInboxMailbox(mailbox,{accessTokenForMailbox,gmailInbox},{cache=sharedInboxReadCache,force=false}={}) {
  const s=cache.box(mailbox);
  if(s.inflight)return s.inflight;
  const t=cache.now();
  if(s.backoffUntil>t&&(s.last||s.issue))return snapshot(mailbox,s);
  if(!force&&s.last&&!s.issue&&t-s.last.at<cache.freshMs)return snapshot(mailbox,s);
  s.inflight=(async()=>{
    const threads=new Map();
    let pageToken=null;
    s.attemptAt=cache.now();
    // Threads read from Gmail in this pass, saved to the store afterwards.
    const fresh=new Map();
    const metadataCache={get:id=>s.metadata.get(id),set:(id,entry)=>{s.metadata.set(id,entry);fresh.set(id,entry);}};
    try {
      if (cache.store&&!s.warmed) {
        try { for (const [id,entry] of await cache.store.load(mailbox)) if (!s.metadata.has(id)) s.metadata.set(id,entry); s.warmed=true; }
        catch (e) { console.warn('[inbox] stored thread metadata unavailable:',e.message); }
      }
      const token=await accessTokenForMailbox(mailbox);
      for (let page=0; page<4; page++) {
        const result=await gmailInbox.listThreadPage(token,{query:'in:inbox',maxResults:25,pageToken,metadataCache,concurrency:cache.concurrency});
        for (const thread of result.threads) threads.set(thread.id, {...thread,mailbox});
        pageToken=result.nextPageToken;
        if (!pageToken) break;
      }
      const at=cache.now();
      s.last={threads:[...threads.values()],status:pageToken?'limited':'complete',at,readAt:at};
      s.partial=[];s.issue=null;s.failures=0;s.backoffUntil=0;
      if (cache.store&&s.warmed) {
        const keep=[...threads.keys()];
        if (fresh.size||keep.length!==s.savedCount) cache.store.save(mailbox,[...fresh],keep).then(()=>{s.savedCount=keep.length;})
          .catch(e=>console.warn('[inbox] thread metadata save failed:',e.message));
      }
    } catch (error) {
      const quota=isGmailQuotaError(error);
      s.issue=quota?'google_limit':'read_failed';
      s.partial=[...threads.values()];
      if(quota){s.failures++;s.backoffUntil=cache.now()+Math.min(cache.maxBackoffMs,cache.baseBackoffMs*2**(s.failures-1));}
      else s.backoffUntil=0;
    }
    return snapshot(mailbox,s);
  })().finally(()=>{s.inflight=null;});
  return s.inflight;
}

// Bounded provider reads: never present a partial page or failed mailbox as complete.
export async function readInboxPages(boxes, deps, options={}) {
  const results = await Promise.all(boxes.map(mailbox=>readInboxMailbox(mailbox,deps,options)));
  return {threads:results.flatMap(r=>r.threads),coverage:{complete:results.every(r=>r.coverage.status==='complete'),mailboxes:results.map(r=>r.coverage)}};
}

// The live inbox-read state, shared with System checks so both screens tell the same story.
export function inboxReadHealth(mailboxes,cache=sharedInboxReadCache) {
  return mailboxes.map(mailbox=>{
    const s=cache.peek(mailbox);
    if(!s||(!s.last&&!s.issue))return {mailbox,status:'not_checked',checkedAt:null,issue:null,retryAt:null};
    const {coverage}=snapshot(mailbox,s);
    return {mailbox,status:coverage.status==='stale'||coverage.status==='error'?coverage.status:'current',checkedAt:coverage.checkedAt,issue:coverage.issue||null,retryAt:coverage.retryAt||null};
  });
}

export async function inboxLeadEvidence(pool, threads, user, companyId) {
  if (!companyId || !threads.length || !user?.sub) return new Map();
  const visibility=leadVisibilityScope(user,'s');
  const {rows}=await pool.query(`WITH evidence AS (
    SELECT thread_id,mailbox_email,pipedrive_lead_id FROM sdr_reply_messages WHERE link_status='verified'
    UNION SELECT thread_id,mailbox_email,pipedrive_lead_id FROM sdr_message_facts
      WHERE provider='gmail' AND link_status='verified' AND NOT is_test
    ) SELECT e.thread_id,lower(e.mailbox_email) AS mailbox,s.pipedrive_lead_id,s.lead_title,
      EXISTS(SELECT 1 FROM evidence conflict WHERE conflict.thread_id=e.thread_id
        AND lower(conflict.mailbox_email)=lower(e.mailbox_email)
        AND conflict.pipedrive_lead_id IS DISTINCT FROM e.pipedrive_lead_id) AS ambiguous
    FROM evidence e JOIN sdr_lead_state s ON s.pipedrive_lead_id=e.pipedrive_lead_id AND s.crm_company_id=$1
    JOIN sdr_crm_snapshots crm ON crm.company_id=$1 AND crm.entity='lead' AND crm.entity_id=s.pipedrive_lead_id
      AND crm.access_status='accessible' AND crm.lifecycle!='unresolved' AND NOT crm.is_test
    WHERE e.thread_id=ANY($2) AND lower(e.mailbox_email)=ANY($3) AND ${visibility.requires ? visibility.sql('$4') : '$4::text IS NULL'}`,
  [String(companyId),threads.map(t=>t.id),[...new Set(threads.map(t=>t.mailbox.toLowerCase()))],visibility.value]);
  const matches=new Map(), ambiguous=new Set();
  for (const row of rows) {
    const key=`${row.mailbox}:${row.thread_id}`;
    if (row.ambiguous) ambiguous.add(key);
    const leads=matches.get(key)||new Map();leads.set(row.pipedrive_lead_id,row);matches.set(key,leads);
  }
  return new Map([...matches].map(([key,leads])=>[key,leads.size===1&&!ambiguous.has(key)?[...leads.values()][0]:null]));
}

export function applyInboxHandled(threads, handledRows, classifyInbound) {
  const watermarks=new Map(handledRows.map(r=>[`${String(r.mailbox_email||'').toLowerCase()}:${r.thread_id}`,new Date(r.handled_at).getTime()]));
  for (const thread of threads) {
    const inbound=(thread.messages||[]).filter(m=>!m.lastOutbound&&!classifyInbound(m.from,m.subject,m.snippet));
    const newest=Math.max(0,...inbound.map(m=>Date.parse(m.receivedAt)||0),
      !thread.lastOutbound&&!classifyInbound(thread.from,thread.subject,thread.snippet)?Date.parse(thread.receivedAt)||0:0);
    const handledAt=watermarks.get(`${thread.mailbox.toLowerCase()}:${thread.id}`);
    thread.handled=!!(newest && handledAt && newest<=handledAt);
  }
}

// "Needs reply" counts a reply thread only when we still owe an answer. Each reason below
// marks a thread quiet: it stays in the list but leaves the badge, the bell and the filter.
//   old         the buyer's message is more than NEEDS_REPLY_MAX_AGE_DAYS old
//   automatic   the sender marked it automatic (Auto-Submitted, X-Autoreply, Precedence)
//   no_action   the reply classifier already filed that message as needing no rep reply
//   answered    someone emailed that address after it arrived (any recorded mailbox,
//               including Derek's dc@proswppp.com in Pipedrive)
// Measured 2026-12-02: 148 threads counted, most of them one of these.
export const NEEDS_REPLY_MAX_AGE_DAYS = 30;
export const NO_ACTION_INTENTS = ['no_action','not_interested','in_house','unsubscribe'];
const addressOf = value => {
  const m = String(value || '').match(/<([^<>]+)>/);
  const a = (m ? m[1] : String(value || '')).trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+$/.test(a) ? a : null;
};
export async function applyReplyTriage(pool, threads, { now = new Date(), isAutomatic = () => false } = {}) {
  const open = [];
  for (const t of threads) {
    if (t.direction !== 'in' || t.lastOutbound === true || t.handled === true) continue;
    const at = Date.parse(t.receivedAt || '') || Date.parse(t.date || '') || 0;
    const last = (t.messages || []).at(-1) || null;
    if (!at || now.getTime() - at > NEEDS_REPLY_MAX_AGE_DAYS * 86400000) t.quiet = 'old';
    else if (last && isAutomatic(last)) t.quiet = 'automatic';
    else open.push({ t, at, from: addressOf(t.from) });
  }
  if (!open.length) return threads;
  const ids = [...new Set(open.map(o => o.t.id))];
  const [stored, legacy] = await Promise.all([
    pool.query(`SELECT thread_id,lower(mailbox_email) AS mailbox,received_at,reply_kind,intent FROM sdr_reply_messages WHERE thread_id=ANY($1::text[])`, [ids]),
    pool.query(`SELECT gmail_message_id,intent FROM sdr_inbox_reply_log WHERE thread_id=ANY($1::text[]) AND intent IS NOT NULL`, [ids]),
  ]);
  const legacyIntent = new Map(legacy.rows.map(r => [r.gmail_message_id, r.intent]));
  const quietIntent = row => row && (NO_ACTION_INTENTS.includes(row.intent) || ['auto','bounce'].includes(row.reply_kind));
  for (const o of open) {
    const mailbox = String(o.t.mailbox || '').toLowerCase();
    // The newest classified message in this thread must be the buyer's latest (2 minutes of clock slack).
    const newest = stored.rows.filter(r => r.thread_id === o.t.id && r.mailbox === mailbox)
      .sort((a, b) => new Date(b.received_at) - new Date(a.received_at))[0];
    const covers = newest && new Date(newest.received_at).getTime() >= o.at - 120000;
    // A newer .com message (comLatest) is not the Gmail message the legacy log labelled.
    if ((covers && quietIntent(newest)) || (!o.t.comLatest && NO_ACTION_INTENTS.includes(legacyIntent.get(o.t.lastMessageId)))) o.t.quiet = 'no_action';
  }
  const pending = open.filter(o => !o.t.quiet && o.from);
  if (!pending.length) return threads;
  const since = new Date(Math.min(...pending.map(o => o.at)) - 60000).toISOString();
  const { rows } = await pool.query(`WITH outs AS MATERIALIZED (
      SELECT c.occurred_at,lower(btrim(coalesce(substring(a FROM '<([^<>]+)>'),a))) AS address
        FROM sdr_conversation_messages c
        CROSS JOIN LATERAL jsonb_array_elements_text(
          (CASE WHEN jsonb_typeof(c.to_addresses)='array' THEN c.to_addresses ELSE '[]'::jsonb END)
          || (CASE WHEN jsonb_typeof(c.cc_addresses)='array' THEN c.cc_addresses ELSE '[]'::jsonb END)) a
       WHERE c.direction='out' AND c.occurred_at > $4::timestamptz)
    SELECT x.k FROM unnest($1::text[],$2::text[],$3::timestamptz[]) AS x(k,address,at)
     WHERE EXISTS(SELECT 1 FROM outs o WHERE o.address=x.address AND o.occurred_at > x.at)`,
  [pending.map((_, i) => String(i)), pending.map(o => o.from), pending.map(o => new Date(o.at).toISOString()), since]);
  for (const r of rows) pending[Number(r.k)].t.quiet = 'answered';
  return threads;
}

// RFC 3834 Auto-Submitted (anything but "no"), X-Autoreply / X-Autorespond, or
// Precedence: auto_reply / bulk / junk, as Gmail reads return them
// ({autoSubmitted, precedence, xAutoreply}).
export function automaticHeaders(headers) {
  if (!headers || typeof headers !== 'object') return false;
  const auto = String(headers.autoSubmitted || '').trim().toLowerCase();
  if (auto && auto !== 'no') return true;
  if (String(headers.xAutoreply || '').trim()) return true;
  return /^(auto[_-]reply|bulk|junk)$/.test(String(headers.precedence || '').trim().toLowerCase());
}

// Inbound threads that belong to outreach: a verified project link, a lead's address among the
// participants, or a permit operator's. Shared by the Outreach view and the By-mailbox view so
// both set the same reply fields. Match on EVERY participant, not just the last From: a B2B
// reply often comes from a colleague of the person we emailed. Participants establish outreach
// relevance only; project identity requires exact thread evidence (exactLeads).
export async function matchReplyThreads(pool, threads, user, exactLeads, { companyId, classifyInbound, parseEmailAddr }) {
  const partsOf = t => t.participants && t.participants.length ? t.participants : [parseEmailAddr(t.from)].filter(Boolean);
  const candidateEmails = [...new Set(threads.flatMap(t => partsOf(t)))];
  const leadMap = {}, permitMap = {};
  const visibility = leadVisibilityScope(user, 's');
  if (candidateEmails.length) {
    const [sdrRes, permitRes] = await Promise.all([
      pool.query(`SELECT lower(s.person_email) e, s.pipedrive_lead_id, s.lead_title
         FROM sdr_lead_state s WHERE lower(s.person_email) = ANY($1) AND s.crm_company_id=$2 AND ${visibility.requires ? visibility.sql('$3') : '$3::text IS NULL'}`,
      [candidateEmails, companyId, visibility.value]),
      pool.query(`SELECT lower(email) e, contact_name, operator_key FROM permit_operator_email WHERE lower(email) = ANY($1)`, [candidateEmails]),
    ]);
    for (const r of sdrRes.rows) (leadMap[r.e] ||= []).push(r);
    for (const r of permitRes.rows) permitMap[r.e] = r;
  }
  const repliedLeads = new Set(), repliedOps = new Set(), replyThreads = [];
  for (const t of threads) {
    // Bounces / NDRs and auto-replies match a lead by the quoted recipient but are not replies.
    if (classifyInbound(t.from, t.subject, t.snippet)) continue;
    const leadCands = [];
    let permit = null;
    for (const p of partsOf(t)) {
      if (leadMap[p]) leadCands.push(...leadMap[p]);
      if (!permit && permitMap[p]) permit = permitMap[p];
    }
    const key = `${t.mailbox.toLowerCase()}:${t.id}`;
    const sdr = exactLeads.get(key);
    if (sdr) {
      repliedLeads.add(sdr.pipedrive_lead_id);
      replyThreads.push({ ...t, openable: true, kind: 'sdr', direction: 'in', lead: { lead_id: sdr.pipedrive_lead_id, lead_title: sdr.lead_title } });
    } else if (leadCands.length || exactLeads.has(key)) {
      replyThreads.push({ ...t, openable: true, kind: 'sdr', direction: 'in', lead: null, attribution: 'unresolved' });
    } else if (permit) {
      repliedOps.add(permit.operator_key);
      replyThreads.push({ ...t, openable: true, kind: 'permit', direction: 'in', lead: null, permit: { operator_key: permit.operator_key, contact_name: permit.contact_name } });
    }
  }
  return { replyThreads, repliedLeads, repliedOps };
}

// Reply threads the inbox read missed: a .co thread older than the newest 100 inbox threads per
// mailbox, that a recent .com message from the external person (via Pipedrive, within
// NEEDS_REPLY_MAX_AGE_DAYS) belongs to.
// Stored data only, no Gmail read: the thread is read live when someone opens it. They then take
// the same path as listed threads (lead match, .com conversation, handled, Needs-reply triage).
export async function storedComReplyThreads(pool, loaded, { mailboxes, user, companyId, visibleMailboxes = [], classifyInbound, parseEmailAddr, pipedrive = null, now = new Date() }) {
  const none = { replyThreads: [], repliedLeads: new Set(), repliedOps: new Set() };
  const since = now.getTime() - NEEDS_REPLY_MAX_AGE_DAYS * 86400000;
  const stored = await readStoredCoThreads(pool, { mailboxes, since, until: now,
    exclude: loaded.map(t => `${String(t.mailbox).toLowerCase()}:${t.id}`) });
  if (!stored.length) return none;
  const exact = await inboxLeadEvidence(pool, stored, user, companyId);
  const { replyThreads } = await matchReplyThreads(pool, stored, user, exact, { companyId, classifyInbound, parseEmailAddr });
  const found = await findComMessages(pool, prepareComThreads(replyThreads), { companyId, user, visibleMailboxes });
  // Kept only when the external person's own recent .com message belongs to this thread.
  const kept = [], keptRows = [];
  replyThreads.forEach((t, i) => {
    const rows = found.get(i) || [];
    if (!rows.some(m => new Date(m.occurred_at).getTime() >= since && externalAddresses(m.from_address).length > 0)) return;
    kept.push(t); keptRows.push(rows);
  });
  // Project: when the .com messages Pipedrive linked to a project all name one lead, and that
  // lead's contact is on the thread, it is this thread's project (no "needs review").
  const linked = keptRows.map(rows => {
    const ids = new Set(rows.map(m => m.link_evidence === 'conflict:source_observations' ? null : m.pipedrive_lead_id).filter(Boolean));
    return ids.size === 1 ? [...ids][0] : null;
  });
  if (linked.some(Boolean) && companyId) {
    const visibility = leadVisibilityScope(user, 's');
    const { rows: leads } = await pool.query(`SELECT s.pipedrive_lead_id, s.lead_title, lower(s.person_email) AS email FROM sdr_lead_state s
      WHERE s.pipedrive_lead_id = ANY($1::text[]) AND s.crm_company_id=$2 AND ${visibility.requires ? visibility.sql('$3') : '$3::text IS NULL'}`,
    [[...new Set(linked.filter(Boolean))], String(companyId), visibility.value]);
    kept.forEach((t, i) => {
      if (t.kind !== 'sdr' || t.lead) return;
      const lead = leads.find(l => l.pipedrive_lead_id === linked[i] && (t.participants || []).includes(l.email));
      if (lead) { t.lead = { lead_id: lead.pipedrive_lead_id, lead_title: lead.lead_title }; delete t.attribution; }
    });
  }
  // Subject from stored data (no Gmail read); a failure leaves "(no subject)".
  try {
    const subjects = await storedThreadSubjects(pool, keptRows, { pipedrive });
    kept.forEach((t, i) => { if (subjects[i]) t.subject = subjects[i]; });
  } catch (e) { console.warn('[inbox] stored thread subjects unavailable:', e.message); }
  return { replyThreads: kept,
    repliedLeads: new Set(kept.filter(t => t.kind === 'sdr' && t.lead).map(t => t.lead.lead_id)),
    repliedOps: new Set(kept.filter(t => t.kind === 'permit').map(t => t.permit.operator_key)) };
}

// The .com messages staff exchanged with the same people (via Pipedrive), then manually handled
// threads, then the Needs-reply triage. Rows stay in the list either way.
export async function markReplyState(pool, replyThreads, { classifyInbound, now = new Date(), user = null, companyId = null, visibleMailboxes = [] }) {
  const replyIds = replyThreads.map(t => t.id).filter(Boolean);
  if (!replyIds.length) return replyThreads;
  if (user) await applyComConversationSafely(pool, replyThreads, { companyId, user, visibleMailboxes });
  const { rows } = await pool.query(`SELECT thread_id, mailbox_email, handled_at FROM sdr_inbox_handled WHERE thread_id = ANY($1)`, [replyIds]);
  applyInboxHandled(replyThreads, rows, classifyInbound);
  return applyReplyTriage(pool, replyThreads, { now, isAutomatic: automaticHeaders });
}

// The .com step never breaks the inbox: on a failure the rows keep their Gmail-only state.
export async function applyComConversationSafely(pool, threads, options) {
  try { await applyComConversation(pool, threads, options); }
  catch (e) { console.error('[inbox] .com messages unavailable:', e.message); }
  return threads;
}
