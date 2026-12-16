// Sending-volume watch: one alert when a mailbox's daily sends fall below half its recent
// average, or when it has sent nothing by noon on a sending day (Derek, 2026-11-02 call:
// volume "dips then stops" and nobody notices for days).
//
// Count: cold email Apollo reports as sent (sdr_message_facts out + completed, follow-ups
// included) and, apart, bid invite follow-ups sent from Gmail (source_key 'bid_invite'). Both
// draw from the same per-mailbox daily cap. The stall rule reads cold sends only, so bid emails
// can never hide a full Apollo stop. The dip rule compares cold sends with the cold baseline
// minus that day's extra bid volume (bid sends above the mailbox's own bid average over the same
// baseline days, floor 0): a day where bid emails took part of the cap is not a false cold dip,
// and a normal bid day never hides one. Cold and bid counts are shown apart in every alert. If message facts are not
// being collected (SDR_REPORTING_INGEST_ENABLED off or empty) it falls back to new enrollments
// from sdr_sends plus bid invite sends and says so in the alert. Freshness reads Apollo's own
// outbound facts only: our bid sends never make stale Apollo data look fresh. Baseline: mean of
// the 7 previous sending days (weekdays unless SDR_VOLUME_INCLUDE_WEEKENDS=true). Read only;
// never changes sending.
import { createHash } from 'node:crypto';
import { canonicalMailbox } from './mailboxAliases.js';
import { dailyCap, rampDay, mailboxBounceHealth, RAMP_TARGET } from './sendRamp.js';

export const VOLUME_TZ = 'America/Chicago';
export const BASELINE_DAYS = 7;
export const MIN_BASELINE = 5;
export const DIP_RATIO = 0.5;
export const STALL_HOUR = 12;
export const RAMP_GRACE_DAYS = 7;
export const FACTS_STALE_MS = 6 * 3600 * 1000;

export const chicagoDay = date => new Intl.DateTimeFormat('en-CA', { timeZone: VOLUME_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(date));
const chicagoHour = date => Number(new Intl.DateTimeFormat('en-US', { timeZone: VOLUME_TZ, hour: 'numeric', hourCycle: 'h23' }).format(new Date(date)));
export const addDays = (day, n) => { const t = new Date(`${day}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
export const isWeekend = day => [0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay());

export function parseSkipDates(value) {
  return String(value || '').split(',').map(v => v.trim()).filter(v => /^\d{4}-\d{2}-\d{2}$/.test(v));
}

// n-th (or last, n=-1) weekday of a month; weekday 0=Sunday.
function nthWeekday(year, month, weekday, n) {
  if (n > 0) {
    const first = new Date(Date.UTC(year, month - 1, 1));
    return new Date(Date.UTC(year, month - 1, 1 + ((weekday - first.getUTCDay() + 7) % 7) + (n - 1) * 7)).toISOString().slice(0, 10);
  }
  const last = new Date(Date.UTC(year, month, 0));
  return new Date(Date.UTC(year, month - 1, last.getUTCDate() - ((last.getUTCDay() - weekday + 7) % 7))).toISOString().slice(0, 10);
}
const observedDay = day => { const w = new Date(`${day}T12:00:00Z`).getUTCDay(); return w === 6 ? addDays(day, -1) : w === 0 ? addDays(day, 1) : day; };

// Days US construction offices usually do not work. Not alerted on and left out of baselines.
export function usHolidays(year) {
  const thanksgiving = nthWeekday(year, 11, 4, 4);
  return [observedDay(`${year}-01-01`), nthWeekday(year, 5, 1, -1), observedDay(`${year}-07-04`), nthWeekday(year, 9, 1, 1),
    thanksgiving, addDays(thanksgiving, 1), `${year}-12-24`, observedDay(`${year}-12-25`), `${year}-12-31`];
}

// SDR_VOLUME_ALERT_SKIP_DATES plus the built-in holidays (SDR_VOLUME_HOLIDAYS=off drops them).
export function volumeSkipDates(env = process.env, now = new Date()) {
  const year = Number(chicagoDay(now).slice(0, 4));
  const holidays = env.SDR_VOLUME_HOLIDAYS === 'off' ? [] : [year - 1, year, year + 1].flatMap(usHolidays);
  return [...new Set([...parseSkipDates(env.SDR_VOLUME_ALERT_SKIP_DATES), ...holidays])].sort();
}

const eligible = (day, { includeWeekends, skipDates }) => (includeWeekends || !isWeekend(day)) && !skipDates.includes(day);

// The `count` previous sending days strictly before `day`.
export function previousSendingDays(day, { includeWeekends = false, skipDates = [], count = BASELINE_DAYS } = {}) {
  const days = [];
  for (let d = addDays(day, -1), guard = 0; days.length < count && guard < 60; d = addDays(d, -1), guard++)
    if (eligible(d, { includeWeekends, skipDates })) days.push(d);
  return days;
}

// rows: one mailbox's [{day, sent, first_touches}]. Missing days count as zero.
export function baselineFor(rows, { day, includeWeekends = false, skipDates = [], key = 'sent' } = {}) {
  const days = previousSendingDays(day, { includeWeekends, skipDates });
  const byDay = new Map(rows.map(r => [r.day, Number(r[key]) || 0]));
  const total = days.reduce((sum, d) => sum + (byDay.get(d) || 0), 0);
  return { mean: days.length ? total / days.length : 0, days };
}

// Fold mailbox aliases (mf@ -> admin@) and sum per canonical mailbox and day.
export function foldRows(rows) {
  const out = new Map();
  for (const row of rows || []) {
    const mailbox = canonicalMailbox(row.mailbox_email ?? row.mailbox);
    const key = `${mailbox}|${row.day}`;
    const cur = out.get(key) || { mailbox, day: row.day, sent: 0, cold_sent: 0, first_touches: 0, followups: 0, bid_sent: 0, cap_counted: 0, last_sent_at: null };
    cur.sent += Number(row.sent) || 0;
    cur.cold_sent += row.cold_sent != null ? Number(row.cold_sent) || 0 : Math.max(0, (Number(row.sent) || 0) - (Number(row.bid_sent) || 0));
    cur.bid_sent += Number(row.bid_sent) || 0;
    // What the shared cap counts: new cold contacts plus bid emails.
    cur.cap_counted += (Number(row.first_touches) || 0) + (Number(row.bid_sent) || 0);
    cur.first_touches += Number(row.first_touches) || 0;
    cur.followups += Number(row.followups) || 0;
    const last = row.last_sent_at ? new Date(row.last_sent_at) : null;
    if (last && (!cur.last_sent_at || last > cur.last_sent_at)) cur.last_sent_at = last;
    out.set(key, cur);
  }
  return [...out.values()];
}

// Pure. mailboxes: [{email, active, warmup_status, warmup_started_at, ...}]; capFor(mailbox) ->
// today's daily cap (or null); healthFor(mailbox) -> bounce health evidence.
export function evaluateVolume({ rows, mailboxes, now = new Date(), includeWeekends = false, skipDates = [], basis = 'facts',
  capFor = () => null, healthFor = () => null } = {}) {
  const today = chicagoDay(now);
  const options = { includeWeekends, skipDates };
  let evalDay = addDays(today, -1);
  for (let guard = 0; !eligible(evalDay, options) && guard < 30; guard++) evalDay = addDays(evalDay, -1);
  const folded = foldRows(rows);
  const alerts = [], seen = new Set();
  for (const mailbox of mailboxes || []) {
    const email = canonicalMailbox(mailbox.email);
    if (!email || seen.has(email)) continue;
    seen.add(email);
    if (mailbox.active === false || ['paused', 'disabled'].includes(mailbox.warmup_status)) continue;
    // A mailbox in its first ramp week has no meaningful average yet.
    if (rampDay(mailbox.warmup_started_at, +now) <= RAMP_GRACE_DAYS) continue;
    const own = folded.filter(r => r.mailbox === email);
    const byDay = new Map(own.map(r => [r.day, r]));
    const lastSentAt = own.reduce((max, r) => (r.last_sent_at && (!max || r.last_sent_at > max) ? r.last_sent_at : max), null);
    const cap = capFor(mailbox);
    // Cold baseline, bid baseline and the day's bid sends above the usual: what the shared cap
    // took from cold that day. adjusted = cold baseline minus that extra, never below 0.
    const coldExpected = day => {
      const cold = baselineFor(own, { day, ...options, key: 'cold_sent' }).mean;
      const bid = baselineFor(own, { day, ...options, key: 'bid_sent' }).mean;
      const extraBid = Math.max(0, Math.round(((byDay.get(day)?.bid_sent || 0) - bid) * 100) / 100);
      return { cold, bid, extraBid, adjusted: Math.max(0, cold - extraBid) };
    };
    const check = (day, kind) => {
      const base = baselineFor(own, { day, ...options });
      const firstTouchBase = baselineFor(own, { day, ...options, key: 'first_touches' });
      const capBase = baselineFor(own, { day, ...options, key: 'cap_counted' });
      const row = byDay.get(day);
      const sent = row?.cold_sent || 0;
      const expected = coldExpected(day);
      // An intentional cap below half of what the cap usually counts (new cold contacts plus bid
      // emails) explains the drop.
      const capLowered = Number.isFinite(cap) && cap < DIP_RATIO * capBase.mean;
      alerts.push({ mailbox: email, day, kind: capLowered ? 'cap_lowered' : kind, sent, baseline: Math.round(expected.adjusted * 100) / 100,
        evidence: { basis, detected_as: kind, baseline_days: base.days, first_touches: row?.first_touches || 0, followups: row?.followups || 0,
          cold_sent: sent, bid_invite_sent: row?.bid_sent || 0, total_sent: row?.sent || 0,
          cold_baseline: Math.round(expected.cold * 100) / 100, bid_baseline: Math.round(expected.bid * 100) / 100, extra_bid: expected.extraBid,
          first_touch_baseline: Math.round(firstTouchBase.mean * 100) / 100, cap: Number.isFinite(cap) ? cap : null,
          bounce: healthFor(mailbox) || null, last_sent_at: lastSentAt ? lastSentAt.toISOString() : null } });
    };
    const dip = coldExpected(evalDay);
    if (dip.cold >= MIN_BASELINE && (byDay.get(evalDay)?.cold_sent || 0) < DIP_RATIO * dip.adjusted) check(evalDay, 'volume_dip');
    if (eligible(today, options) && chicagoHour(now) >= STALL_HOUR && !(byDay.get(today)?.cold_sent)
      && coldExpected(today).cold >= MIN_BASELINE) check(today, 'stalled_today');
  }
  return alerts;
}

const COLD = `source_key IS DISTINCT FROM 'bid_invite'`;
async function tableAvailable(db, name) {
  return Boolean((await db.query('SELECT to_regclass($1) AS name', [name])).rows[0]?.name);
}

// Per mailbox and Chicago day for the last `days` days. basis 'facts' (every email Apollo
// sent) when message facts are collected, else 'enrollments' (first touches only).
export async function dailySentByMailbox(db, { now = new Date(), days = 21, env = process.env } = {}) {
  const since = addDays(chicagoDay(now), -days);
  if (env.SDR_REPORTING_INGEST_ENABLED === 'true' && await tableAvailable(db, 'sdr_reporting_messages')) {
    // sent is the mailbox total (cold + bid, what the dip and stall rules compare); cold email
    // (Apollo) and bid invite follow-ups (Gmail, source_key 'bid_invite') are also counted apart.
    const { rows } = await db.query(`SELECT mailbox_email, to_char(occurred_at AT TIME ZONE $2,'YYYY-MM-DD') AS day,
        count(*)::int AS sent, count(*) FILTER (WHERE ${COLD})::int AS cold_sent,
        count(*) FILTER (WHERE ${COLD} AND sequence_step=1)::int AS first_touches,
        count(*) FILTER (WHERE ${COLD} AND sequence_step>1)::int AS followups, max(occurred_at) AS last_sent_at,
        count(*) FILTER (WHERE NOT (${COLD}))::int AS bid_sent
      FROM sdr_reporting_messages WHERE direction='out' AND provider_status='completed' AND occurred_at IS NOT NULL
        AND occurred_at >= ($1::date::timestamp AT TIME ZONE $2) GROUP BY 1,2`, [since, VOLUME_TZ]);
    if (rows.length) return { basis: 'facts', rows };
  }
  const { rows } = await db.query(`SELECT mb.email AS mailbox_email, to_char(s.sent_at AT TIME ZONE $2,'YYYY-MM-DD') AS day,
      count(*)::int AS sent, count(*)::int AS cold_sent, count(*)::int AS first_touches, 0 AS followups, 0 AS bid_sent, max(s.sent_at) AS last_sent_at
    FROM sdr_sends s JOIN sdr_mailboxes mb ON mb.id=s.mailbox_id
    WHERE s.status<>'failed' AND s.sent_at >= ($1::date::timestamp AT TIME ZONE $2) GROUP BY 1,2`, [since, VOLUME_TZ]);
  // Bid invite follow-ups share the cap: added to the mailbox total, shown apart.
  if (await tableAvailable(db, 'bid_invite_sends')) {
    const bid = await db.query(`SELECT mb.email AS mailbox_email, to_char(s.sent_at AT TIME ZONE $2,'YYYY-MM-DD') AS day,
        count(*)::int AS sent, 0 AS cold_sent, 0 AS first_touches, 0 AS followups, count(*)::int AS bid_sent, max(s.sent_at) AS last_sent_at
      FROM bid_invite_sends s JOIN sdr_mailboxes mb ON mb.id=s.mailbox_id
      WHERE s.status='sent' AND s.sent_at >= ($1::date::timestamp AT TIME ZONE $2) GROUP BY 1,2`, [since, VOLUME_TZ]);
    rows.push(...bid.rows);
  }
  return { basis: 'enrollments', rows };
}

// Freshness of the message facts: the newest outbound Apollo fact the Apollo poll has written or
// re-observed (observed_at; every poll re-observes recent messages). Bid invite facts (Gmail,
// written by our own sender) never count: they would make a dead Apollo poll look fresh. Older
// than 6 hours = stale, whatever the poll runs say: a run can finish 'partial' with no data at
// all (quota exhausted). Stale data never produces dip or stall alerts, only one "Apollo data
// stale" notice.
export async function factsFreshness(db, { now = new Date() } = {}) {
  let lastObservedAt = null;
  if (await tableAvailable(db, 'sdr_reporting_messages')) {
    const at = (await db.query(`SELECT max(observed_at) AS at FROM sdr_reporting_messages WHERE direction='out' AND provider='apollo' AND ${COLD}`)).rows[0]?.at;
    lastObservedAt = at ? new Date(at) : null;
  }
  return { stale: !lastObservedAt || +now - +lastObservedAt > FACTS_STALE_MS, lastObservedAt };
}
export async function factsStale(db, options) { return (await factsFreshness(db, options)).stale; }

const dayLabel = day => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const timeLabel = iso => iso ? new Date(iso).toLocaleString('en-US', { timeZone: VOLUME_TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'none in the last 3 weeks';

// Mailbox key of the "Apollo data stale" notice (one per day).
export const STALE_NOTICE_MAILBOX = 'apollo-data';

// Plain-English text for one alert. The marker line lets anyone find the alert row.
export function volumeAlertText(alert) {
  const e = alert.evidence || {};
  if (alert.kind === 'soft_batch_stalled') {
    const unavailable = e.unsettled == null;
    return {
      subject: unavailable ? `${e.sequence_name} could not check email delivery` : `${e.sequence_name} has a delayed email delivery check`,
      bodyText: [
        unavailable ? 'The delivery monitor could not read the latest Apollo results. Check the connection before retrying.'
          : `${e.sequence_name} is tracking ${e.unsettled} email addresses. At least one check has been open for 72 hours. Other recent attempts may still be in the normal waiting period.`,
        'Review the affected contacts in Apollo before retrying. This alert does not pause verified addresses.',
        `[SDR volume alert ${alert.id}]`,
      ].join('\n'),
    };
  }
  if (['sequence_paused','sequence_unavailable'].includes(alert.kind)) return {
    subject: `${e.sequence_name || 'Apollo sequence'}: ${alert.kind === 'sequence_paused' ? 'sending paused' : 'status unavailable'}`,
    bodyText: [`${e.sequence_name || e.sequence_id}: ${alert.kind === 'sequence_paused' ? 'Apollo has paused sending.' : 'The system could not confirm whether Apollo is sending.'}`,
      `Reason: ${e.reason || 'unknown'}.`, ...(e.paused_at ? [`Paused at: ${timeLabel(e.paused_at)} (Chicago time).`] : []),
      'Check this sequence in Apollo. Review failed addresses and queued contacts before resuming. This monitor does not change the sequence.',
      `[SDR volume alert ${alert.id}]`].join('\n') };
  if (alert.kind === 'facts_stale') return { subject: 'Apollo data stale: sending volume alerts paused',
    bodyText: [`Apollo data stale. The newest sent email Apollo reported was last updated ${timeLabel(e.facts_observed_at)} (Chicago time), more than 6 hours ago.`, '',
      'Sending volume alerts are paused until it updates, so a drop or a stop would not be noticed. Check the Apollo connection and its API quota (email activity sync in run health).',
      `[SDR volume alert ${alert.id}]`].join('\n') };
  const plural = n => `${n} email${n === 1 ? '' : 's'}`;
  const period = (e.baseline_days?.length || BASELINE_DAYS) === BASELINE_DAYS ? `previous ${BASELINE_DAYS} sending days` : 'previous sending days';
  const basis = e.basis === 'facts' ? 'Cold emails are counted from what Apollo reports as sent, follow-ups included. Bid invite follow-ups share the same daily cap and are counted apart.'
    : 'Cold emails are counted from new sequence enrollments only, because the Apollo message sync is off. Bid invite follow-ups are counted apart.';
  const extra = Number(e.extra_bid) > 0 ? ` That allows for ${Number(e.extra_bid).toFixed(1)} more bid invite follow-ups than usual that day, which share the cap.` : '';
  const head = alert.kind === 'stalled_today'
    ? `${alert.mailbox} has sent no cold emails through Apollo today (${dayLabel(alert.day)}) as of noon Chicago time. It usually sends about ${Number(alert.baseline).toFixed(1)} a day (average of the ${period}).`
    : `${alert.mailbox} sent ${plural(alert.sent)} through Apollo on ${dayLabel(alert.day)}. The usual cold volume over the ${period} was ${Number(alert.baseline).toFixed(1)} a day.${extra}`;
  const lines = [head, '',
    `Cold emails (Apollo): ${e.cold_sent ?? Math.max(0, (alert.sent || 0) - (e.bid_invite_sent || 0))}. Bid invite follow-ups: ${e.bid_invite_sent ?? 0}.`,
    `Daily cap today: ${e.cap ?? 'unknown'}. First cold emails: ${e.first_touches ?? 0}. Cold follow-ups: ${e.followups ?? 0}.`,
    `Last send seen: ${timeLabel(e.last_sent_at)} (Chicago time).`,
    ...(e.bounce?.sent ? [`Bounces in the last 14 days: ${e.bounce.bounced} of ${e.bounce.sent} projects.`] : []),
    ...(e.facts_observed_at ? [`Apollo message data last updated: ${timeLabel(e.facts_observed_at)} (Chicago time).`] : []),
    basis, '',
    'Please check this mailbox in Apollo: sending schedule, hourly limit, minimum gap between emails, and account health.',
    `[SDR volume alert ${alert.id}]`];
  return { subject: alert.kind === 'stalled_today' ? `No emails sent yet today: ${alert.mailbox}` : `Sending volume dropped: ${alert.mailbox}`, bodyText: lines.join('\n') };
}

// One email for every alert due in a run.
export function volumeDigestText(alerts) {
  if (alerts.length === 1) return volumeAlertText(alerts[0]);
  const sequences = new Set(alerts.filter(a => a.mailbox?.startsWith('sequence:')).map(a => a.evidence?.sequence_name || a.mailbox));
  const mailboxes = new Set(alerts.filter(a => a.kind !== 'facts_stale' && !a.mailbox?.startsWith('sequence:')).map(a => a.mailbox));
  const groups = [mailboxes.size && `${mailboxes.size} mailbox${mailboxes.size === 1 ? '' : 'es'}`,
    sequences.size && `${sequences.size} sequence${sequences.size === 1 ? '' : 's'}`].filter(Boolean);
  return { subject: `Sending volume alerts: ${groups.join(', ') || `${alerts.length} alerts`}`,
    bodyText: [`${alerts.length} sending volume alerts for ${[...mailboxes, ...sequences].join(', ')}.`, '', ...alerts.map(a => volumeAlertText(a).bodyText)].join('\n\n') };
}

const definiteRejection = error => {
  const status = Number(error?.status || error?.statusCode || error?.response?.status || error?.code);
  return Number.isInteger(status) && status >= 400 && status < 500 && status !== 408;
};

// Sends one digest from a connected mailbox that is none of the reported ones, falling back
// to the next one when a sender is unusable or Gmail rejected the message outright. If a send
// may have gone out (timeout, 5xx), it stops and returns 'uncertain' instead of trying another
// sender, so a digest is never sent twice; check() later settles it from the Sent folder.
export function createVolumeAlertNotifier({ pool, gmail, getToken, to = [], notifyOwner = false }) {
  const notify = async (alerts, { messageId }) => {
    const recipients = new Set(to.map(v => String(v).trim().toLowerCase()).filter(v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)));
    const reported = [...new Set(alerts.map(a => canonicalMailbox(a.mailbox_email || a.mailbox)))];
    if (notifyOwner) {
      const routes = (await pool.query('SELECT forward_to FROM sdr_reply_routes WHERE mailbox_email=ANY($1::text[]) AND active AND verified_at IS NOT NULL', [reported])).rows;
      for (const route of routes) if (route?.forward_to) recipients.add(String(route.forward_to).toLowerCase());
    }
    if (!recipients.size) throw Object.assign(new Error('volume_alert_recipients_missing'), { permanent: true });
    // Another inbox first; when every connected inbox is in the alert (a company-wide stop),
    // a reported one still sends it: a dipping mailbox can usually still send one email.
    const senders = (await pool.query(`SELECT mailbox_email FROM sdr_inbox_accounts WHERE refresh_token IS NOT NULL
      ORDER BY (lower(mailbox_email)=ANY($1::text[])), mailbox_email`, [reported])).rows.map(r => r.mailbox_email);
    const text = volumeDigestText(alerts.map(a => ({ ...a, mailbox: canonicalMailbox(a.mailbox_email || a.mailbox) })));
    for (const sender of senders) {
      let token;
      try { token = await getToken(sender); } catch { continue; }
      try {
        const sent = await gmail.sendMail(token, { from: sender, to: [...recipients], ...text, messageId });
        return { state: sent?.id ? 'sent' : 'uncertain', sender, providerId: sent?.id || null, recipients: [...recipients] };
      } catch (error) {
        if (definiteRejection(error)) continue;
        return { state: 'uncertain', sender, recipients: [...recipients] };
      }
    }
    throw Object.assign(new Error('volume_alert_sender_unavailable'), { definite: true });
  };
  // Gmail can replace Message-ID. Absence from that search is never proof of no send.
  // Prefer the returned Gmail ID, then require the exact alert markers in an outbound message.
  notify.check = async ({ sender, messageId, providerId, alertIds = [], recipients = [], at }) => {
    try {
      if (!sender) return null;
      const token = await getToken(sender);
      if (providerId) {
        const m = await gmail.getMessageHeaders(token, providerId);
        if (m?.id === providerId && m.labelIds?.includes('SENT')) return true;
      }
      const id = String(messageId || '').replace(/^<|>$/g, '');
      if (id) {
        const page = await gmail.listThreadPage(token, { query: `in:sent rfc822msgid:${id}`, maxResults: 5 });
        if (page?.threads?.length) return true;
      }
      if (!alertIds.length || !recipients.length || !Number.isFinite(Date.parse(at))) return null;
      const page = await gmail.listThreadPage(token, { query: `in:sent "SDR volume alert ${alertIds[0]}"`, maxResults: 5 });
      const addresses = value => String(value || '').toLowerCase().match(/[^\s<>,;]+@[^\s<>,;]+/g) || [];
      for (const row of page?.threads || []) {
        const thread = await gmail.getThread(token, row.id);
        if (thread?.messages?.some(m => m.lastOutbound && addresses(m.from).includes(sender.toLowerCase())
          && recipients.every(r => addresses(m.to).includes(r.toLowerCase()))
          && Math.abs(Date.parse(m.date) - Date.parse(at)) <= 3600000
          && alertIds.every(key => String(m.body || '').includes(`[SDR volume alert ${key}]`)))) return true;
      }
      return null;
    } catch { return null; }
  };
  return notify;
}

// Retained for callers; elapsed time alone never authorizes a resend.
export const UNCERTAIN_RECHECK_MS = 30 * 60 * 1000;

export async function runVolumeWatch(pool, { now = new Date(), notify = null, env = process.env, getSequenceDetail = null, getSoftBatchUsage = null } = {}) {
  if (!await tableAvailable(pool, 'sdr_volume_alerts')) return { skipped: 'schema_missing' };
  const includeWeekends = env.SDR_VOLUME_INCLUDE_WEEKENDS === 'true';
  const skipDates = volumeSkipDates(env, now);
  const { basis, rows } = await dailySentByMailbox(pool, { now, env });
  const freshness = basis === 'facts' ? await factsFreshness(pool, { now }) : { stale: false, lastObservedAt: null };
  const today = chicagoDay(now);
  let mailboxes = [], alerts = [], created = 0;
  if (freshness.stale) {
    // No dip or stall is judged on stale data; one notice a day says the data is stale.
    const r = await pool.query(`INSERT INTO sdr_volume_alerts(mailbox_email,day,kind,sent,baseline,evidence) VALUES($1,$2,'facts_stale',0,0,$3)
      ON CONFLICT(mailbox_email,day,kind) DO NOTHING`, [STALE_NOTICE_MAILBOX, today,
      JSON.stringify({ facts_observed_at: freshness.lastObservedAt ? freshness.lastObservedAt.toISOString() : null })]);
    created += r.rowCount || 0;
  } else {
    await pool.query(`UPDATE sdr_volume_alerts SET resolved_at=$1 WHERE kind='facts_stale' AND resolved_at IS NULL`, [now]);
    mailboxes = (await pool.query('SELECT id, email, active, warmup_status, warmup_started_at, daily_send_limit FROM sdr_mailboxes')).rows;
    const health = await mailboxBounceHealth(pool);
    alerts = evaluateVolume({ rows, mailboxes, now, includeWeekends, skipDates, basis,
      capFor: m => dailyCap(m.warmup_started_at, { target: m.daily_send_limit ?? RAMP_TARGET, now: +now, health: health.get(m.id) }),
      healthFor: m => health.get(m.id) || null });
  }
  if (getSequenceDetail) {
    const seen = new Set();
    for (const trigger of ['AGC','LBA','CM','PB']) {
      const sequence = env[`APOLLO_SEQ_${trigger}`];
      if (!sequence || seen.has(sequence)) continue;
      seen.add(sequence);
      let campaign;
      try { campaign = (await getSequenceDetail(sequence))?.emailer_campaign; } catch { /* alert unknown */ }
      const known = campaign && typeof campaign.active === 'boolean' && (!campaign.id || String(campaign.id) === sequence);
      const kind = !known ? 'sequence_unavailable' : campaign.active ? null : 'sequence_paused';
      // A current successful read resolves the previous outage type, including prior days.
      if (known) await pool.query(`UPDATE sdr_volume_alerts SET resolved_at=$1 WHERE mailbox_email=$2
        AND kind IN ('sequence_paused','sequence_unavailable') AND kind IS DISTINCT FROM $3 AND resolved_at IS NULL`, [now,`sequence:${sequence}`,kind]);
      if (kind) alerts.push({ mailbox:`sequence:${sequence}`,day:today,kind,sent:0,baseline:0,
        evidence:{sequence_id:sequence,sequence_name:`SWPPP - ${trigger}`,reason:known ? campaign.status_reason || 'inactive' : 'provider_state_unavailable',paused_at:known ? campaign.auto_paused_at || null : null} });
      if (getSoftBatchUsage) {
        let usage;
        try { usage=await getSoftBatchUsage(sequence); } catch { /* unavailable checks need review */ }
        const held = !usage || (usage.unsettled>=5 && +now-Date.parse(usage.oldest_waiting)>=72*3600000);
        if (held) alerts.push({mailbox:`sequence:${sequence}`,day:today,kind:'soft_batch_stalled',sent:0,baseline:0,
          evidence:{sequence_id:sequence,sequence_name:`SWPPP - ${trigger}`,unsettled:usage?.unsettled ?? null}});
        else await pool.query("UPDATE sdr_volume_alerts SET resolved_at=$1 WHERE mailbox_email=$2 AND kind='soft_batch_stalled' AND resolved_at IS NULL",[now,`sequence:${sequence}`]);
      }
    }
  }
  for (const a of alerts) {
    const evidence = { ...a.evidence, ...(freshness.lastObservedAt ? { facts_observed_at: freshness.lastObservedAt.toISOString() } : {}) };
    const r = await pool.query(`INSERT INTO sdr_volume_alerts(mailbox_email,day,kind,sent,baseline,evidence) VALUES($1,$2,$3,$4,$5,$6)
      ON CONFLICT(mailbox_email,day,kind) DO UPDATE
        SET id=gen_random_uuid(),resolved_at=NULL,notified_at=NULL,notify_receipt=NULL,
            created_at=EXCLUDED.created_at,evidence=CASE
              WHEN sdr_volume_alerts.kind='soft_batch_stalled' AND sdr_volume_alerts.resolved_at IS NULL THEN
                sdr_volume_alerts.evidence || jsonb_build_object(
                  'notified_max', GREATEST((sdr_volume_alerts.evidence->>'notified_max')::int,
                    CASE WHEN sdr_volume_alerts.notify_receipt->>'state'='sent' THEN (sdr_volume_alerts.evidence->>'unsettled')::int END),
                  'unreadable_notified', COALESCE((sdr_volume_alerts.evidence->>'unreadable_notified')::boolean,false)
                    OR (COALESCE(sdr_volume_alerts.notify_receipt->>'state'='sent',false) AND sdr_volume_alerts.evidence->>'unsettled' IS NULL)
                ) || EXCLUDED.evidence
              ELSE EXCLUDED.evidence END
        WHERE sdr_volume_alerts.kind IN ('sequence_paused','sequence_unavailable','soft_batch_stalled')
          AND (sdr_volume_alerts.resolved_at IS NOT NULL
            OR (sdr_volume_alerts.kind='soft_batch_stalled'
              AND (sdr_volume_alerts.notified_at IS NULL OR sdr_volume_alerts.notify_receipt->>'state'='sent')
              AND sdr_volume_alerts.evidence->>'unsettled' IS DISTINCT FROM EXCLUDED.evidence->>'unsettled'
              AND (sdr_volume_alerts.notified_at IS NULL
                OR (EXCLUDED.evidence->>'unsettled')::int > GREATEST((sdr_volume_alerts.evidence->>'notified_max')::int,
                  CASE WHEN sdr_volume_alerts.notify_receipt->>'state'='sent' THEN (sdr_volume_alerts.evidence->>'unsettled')::int END,-1)
                OR (EXCLUDED.evidence->>'unsettled' IS NULL
                  AND NOT COALESCE((sdr_volume_alerts.evidence->>'unreadable_notified')::boolean,false)
                  AND sdr_volume_alerts.evidence->>'unsettled' IS NOT NULL))))`, [a.mailbox, a.day, a.kind, a.sent, a.baseline, JSON.stringify(evidence)]);
    created += r.rowCount || 0;
  }
  // A mailbox that started sending cold email after a "nothing yet today" alert closes it.
  const sendingToday = foldRows(rows).filter(r => r.day === today && r.cold_sent > 0).map(r => r.mailbox);
  if (sendingToday.length) await pool.query(`UPDATE sdr_volume_alerts SET resolved_at=$1 WHERE kind='stalled_today' AND day=$2
    AND resolved_at IS NULL AND mailbox_email=ANY($3::text[])`, [now, today, sendingToday]);
  const counts = { mailboxes: mailboxes.length, alerts: alerts.length, created, notified: 0, digests: 0, failed: 0, uncertain: 0, unnotified: 0,
    suppressed: alerts.filter(a => a.kind === 'cap_lowered').length, enrollment_basis: basis === 'enrollments' ? 1 : 0, facts_stale: freshness.stale ? 1 : 0 };
  // Settle only positive delivery evidence. A missing custom Message-ID is not a failed send.
  const uncertain = (await pool.query(`SELECT DISTINCT notify_receipt FROM sdr_volume_alerts WHERE notify_receipt->>'state'='uncertain'`)).rows.map(r => r.notify_receipt);
  for (const receipt of uncertain) {
    const found = typeof notify?.check === 'function' ? await notify.check(receipt) : null;
    if (found === true) await pool.query(`UPDATE sdr_volume_alerts SET notify_receipt=notify_receipt||'{"state":"sent","settled":"sent_folder"}'::jsonb WHERE notify_receipt->>'messageId'=$1`, [receipt.messageId]);
    else counts.uncertain++;
  }
  // Held-address warnings describe one unresolved incident across calendar days. Notify once,
  // then only for a larger held count or the first unavailable lookup. Carried delivery
  // history survives same-day escalations; uncertain sends cover only equal or lower counts.
  const due = (await pool.query(`SELECT id FROM sdr_volume_alerts candidate WHERE notified_at IS NULL AND resolved_at IS NULL
    AND kind IN ('volume_dip','stalled_today','facts_stale','sequence_paused','sequence_unavailable','soft_batch_stalled')
    AND created_at > $1::timestamptz - INTERVAL '2 days'
    AND (kind<>'soft_batch_stalled' OR NOT EXISTS (
      SELECT 1 FROM sdr_volume_alerts prior WHERE prior.mailbox_email=candidate.mailbox_email
        AND prior.kind='soft_batch_stalled' AND prior.resolved_at IS NULL
        AND ((prior.notified_at IS NOT NULL AND (
          prior.evidence->>'unsettled' IS NOT DISTINCT FROM candidate.evidence->>'unsettled'
          OR (prior.evidence->>'unsettled')::int >= (candidate.evidence->>'unsettled')::int))
          OR (prior.evidence->>'notified_max')::int >= (candidate.evidence->>'unsettled')::int
          OR (candidate.evidence->>'unsettled' IS NULL AND COALESCE((prior.evidence->>'unreadable_notified')::boolean,false))
          OR (prior.notified_at IS NULL AND prior.day>candidate.day))))
    ORDER BY created_at, id`, [now])).rows;
  if (!due.length) return { coverage: counts.uncertain ? 'partial' : 'complete', counts };
  if (!notify) { counts.unnotified = due.length; return { coverage: 'complete', counts }; }
  // Claim every due alert first so two runs never send them twice; release on a definite failure.
  const claimed = (await pool.query(`UPDATE sdr_volume_alerts SET notified_at=$2 WHERE id=ANY($1::uuid[]) AND notified_at IS NULL
    RETURNING id, mailbox_email, day::text AS day, kind, sent, baseline, evidence`, [due.map(r => r.id), now])).rows
    .sort((a, b) => a.mailbox_email.localeCompare(b.mailbox_email) || a.kind.localeCompare(b.kind));
  if (!claimed.length) return { coverage: 'complete', counts };
  const ids = claimed.map(r => r.id);
  const messageId = `<sdr-volume-${createHash('sha1').update(`${[...ids].sort().join(',')}|${now.toISOString()}`).digest('hex').slice(0, 24)}@proswppp.co>`;
  const receipt = { state:'uncertain',messageId,alertIds:ids,at:now.toISOString() };
  // Persist intent before network I/O. A process restart must never release a possible send.
  await pool.query('UPDATE sdr_volume_alerts SET notify_receipt=$2 WHERE id=ANY($1::uuid[])', [ids,JSON.stringify(receipt)]);
  let result;
  try {
    result = await notify(claimed.map(r => ({ ...r, mailbox:r.mailbox_email,baseline:Number(r.baseline) })), {messageId});
  } catch (error) {
    if (error?.definite || error?.permanent || definiteRejection(error)) {
      counts.failed = claimed.length;
      await pool.query('UPDATE sdr_volume_alerts SET notified_at=NULL,notify_receipt=NULL WHERE id=ANY($1::uuid[])', [ids]);
      return {coverage:'partial',counts};
    }
    counts.uncertain++;
    return {coverage:'partial',counts};
  }
  const state = result?.state === 'sent' && result?.providerId ? 'sent' : 'uncertain';
  await pool.query('UPDATE sdr_volume_alerts SET notify_receipt=$2 WHERE id=ANY($1::uuid[])',
    [ids,JSON.stringify({...receipt,state,sender:result?.sender || null,providerId:result?.providerId || null,recipients:result?.recipients || []})]);
  if (state === 'sent') {counts.notified=claimed.length;counts.digests=1;} else counts.uncertain++;
  return { coverage: counts.failed || counts.uncertain ? 'partial' : 'complete', counts };
}
