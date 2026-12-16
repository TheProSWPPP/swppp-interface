import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { reportingTestDb } from './reportingTestDb.js';
import { baselineFor, evaluateVolume, chicagoDay, previousSendingDays, volumeAlertText, volumeDigestText, runVolumeWatch, parseSkipDates,
  createVolumeAlertNotifier, usHolidays, volumeSkipDates, factsStale } from '../sdrVolumeWatch.js';

// Wednesday 2026-11-04, 09:00 Chicago (CST): yesterday (Tue Nov 3) is the evaluated day.
const now = new Date('2026-11-04T15:00:00Z');
const PRIOR = ['2026-11-02', '2026-10-30', '2026-10-29', '2026-10-28', '2026-10-27', '2026-10-26', '2026-10-23'];
const box = (email, extra = {}) => ({ id: email, email, active: true, warmup_status: 'ready', warmup_started_at: '2026-09-01T00:00:00Z', ...extra });
const rowsFor = (mailbox, perDay, days = PRIOR, extra = {}) => days.map(day => ({ mailbox_email: mailbox, day, sent: perDay, first_touches: perDay, ...extra }));
const evaluate = (rows, extra = {}) => evaluateVolume({ rows, mailboxes: [box('m@proswppp.co')], now, ...extra });

describe('baseline', () => {
  it('uses the 7 previous weekdays, excluding weekends and the day itself', () => {
    expect(previousSendingDays('2026-11-03')).toEqual(PRIOR);
    const rows = [...rowsFor('m', 10), ...rowsFor('m', 100, ['2026-10-31', '2026-11-01', '2026-11-03'])];
    expect(baselineFor(rows, { day: '2026-11-03' })).toEqual({ mean: 10, days: PRIOR });
  });
  it('counts missing days as zero and can include weekends when asked', () => {
    expect(baselineFor(rowsFor('m', 14, PRIOR.slice(0, 2)), { day: '2026-11-03' }).mean).toBe(4);
    expect(previousSendingDays('2026-11-03', { includeWeekends: true })).toEqual(['2026-11-02', '2026-11-01', '2026-10-31', '2026-10-30', '2026-10-29', '2026-10-28', '2026-10-27']);
    expect(previousSendingDays('2026-11-03', { skipDates: ['2026-11-02'] })[0]).toBe('2026-10-30');
    expect(parseSkipDates('2026-11-26, bad,2026-12-25')).toEqual(['2026-11-26', '2026-12-25']);
  });
  it('buckets by Chicago day across the daylight saving change', () => {
    expect(chicagoDay(new Date('2026-10-31T04:30:00Z'))).toBe('2026-10-30'); // 23:30 CDT
    expect(chicagoDay(new Date('2026-11-02T05:30:00Z'))).toBe('2026-11-01'); // 23:30 CST
    expect(chicagoDay(new Date('2026-11-02T06:30:00Z'))).toBe('2026-11-02');
    expect(chicagoDay(new Date('2026-03-09T04:30:00Z'))).toBe('2026-03-08');
  });
});

describe('evaluateVolume', () => {
  it('alerts when yesterday is below half the average, and not at exactly half', () => {
    const dip = evaluate([...rowsFor('m@proswppp.co', 10), ...rowsFor('m@proswppp.co', 3, ['2026-11-03'])]);
    expect(dip).toEqual([expect.objectContaining({ mailbox: 'm@proswppp.co', day: '2026-11-03', kind: 'volume_dip', sent: 3, baseline: 10 })]);
    expect(evaluate([...rowsFor('m@proswppp.co', 10), ...rowsFor('m@proswppp.co', 5, ['2026-11-03'])])).toEqual([]);
  });
  it('ignores mailboxes whose average is under 5 a day', () => {
    expect(evaluate(rowsFor('m@proswppp.co', 4))).toEqual([]);
  });
  it('treats an intentionally lowered cap as explained, not a dip', () => {
    const alerts = evaluate(rowsFor('m@proswppp.co', 10), { capFor: () => 3 });
    expect(alerts.map(a => a.kind)).toEqual(['cap_lowered']);
    expect(alerts[0].evidence).toMatchObject({ cap: 3, detected_as: 'volume_dip', first_touch_baseline: 10 });
    expect(evaluate(rowsFor('m@proswppp.co', 10), { capFor: () => 40 }).map(a => a.kind)).toEqual(['volume_dip']);
  });
  it('on Monday morning compares Friday against the weekdays before it', () => {
    const monday = new Date('2026-11-09T15:00:00Z');
    const fridayPrior = ['2026-11-05', '2026-11-04', '2026-11-03', '2026-11-02', '2026-10-30', '2026-10-29', '2026-10-28'];
    const alerts = evaluateVolume({ rows: [...rowsFor('m@proswppp.co', 10, fridayPrior), ...rowsFor('m@proswppp.co', 1, ['2026-11-06'])], mailboxes: [box('m@proswppp.co')], now: monday });
    expect(alerts).toEqual([expect.objectContaining({ day: '2026-11-06', kind: 'volume_dip', evidence: expect.objectContaining({ baseline_days: fridayPrior }) })]);
  });
  it('folds the former mf@ address into admin@', () => {
    const rows = [...rowsFor('mf@proswppp.co', 10), ...rowsFor('mf@proswppp.co', 2, ['2026-11-03']), ...rowsFor('admin@proswppp.co', 2, ['2026-11-03'])];
    expect(evaluateVolume({ rows, mailboxes: [box('admin@proswppp.co'), box('mf@proswppp.co')], now }))
      .toEqual([expect.objectContaining({ mailbox: 'admin@proswppp.co', sent: 4 })]);
    const ok = [...rowsFor('mf@proswppp.co', 10), ...rowsFor('mf@proswppp.co', 4, ['2026-11-03']), ...rowsFor('admin@proswppp.co', 4, ['2026-11-03'])];
    expect(evaluateVolume({ rows: ok, mailboxes: [box('admin@proswppp.co')], now })).toEqual([]);
  });
  it('skips paused, disabled, inactive and still-ramping mailboxes', () => {
    const rows = rowsFor('m@proswppp.co', 10);
    for (const extra of [{ active: false }, { warmup_status: 'paused' }, { warmup_status: 'disabled' }, { warmup_started_at: '2026-10-30T00:00:00Z' }, { warmup_started_at: null }])
      expect(evaluateVolume({ rows, mailboxes: [box('m@proswppp.co', extra)], now })).toEqual([]);
  });
  it('flags a mailbox with nothing sent by noon on a sending day', () => {
    const rows = [...rowsFor('m@proswppp.co', 10), ...rowsFor('m@proswppp.co', 9, ['2026-11-03'])];
    const at = time => evaluateVolume({ rows, mailboxes: [box('m@proswppp.co')], now: new Date(time) });
    expect(at('2026-11-04T17:59:00Z')).toEqual([]);
    expect(at('2026-11-04T18:00:00Z')).toEqual([expect.objectContaining({ kind: 'stalled_today', day: '2026-11-04', sent: 0 })]);
    expect(evaluateVolume({ rows: [...rows, ...rowsFor('m@proswppp.co', 1, ['2026-11-04'])], mailboxes: [box('m@proswppp.co')], now: new Date('2026-11-04T19:00:00Z') })).toEqual([]);
    // Saturday: sequences do not send, so no stall alert.
    expect(evaluateVolume({ rows, mailboxes: [box('m@proswppp.co')], now: new Date('2026-11-07T19:00:00Z') }).filter(a => a.kind === 'stalled_today')).toEqual([]);
  });
});

describe('alert text', () => {
  it('reads as plain English with a findable marker and no dashes', () => {
    const text = volumeAlertText({ id: 'abc', kind: 'volume_dip', mailbox: 'admin@proswppp.co', day: '2026-11-03', sent: 3, baseline: 10.4,
      evidence: { basis: 'facts', cap: 40, first_touches: 1, followups: 2, last_sent_at: '2026-11-03T15:10:00Z', baseline_days: PRIOR, bounce: { sent: 30, bounced: 2 } } });
    expect(text.subject).toBe('Sending volume dropped: admin@proswppp.co');
    expect(text.bodyText).toContain('admin@proswppp.co sent 3 emails through Apollo on Tue, Nov 3. The usual cold volume over the previous 7 sending days was 10.4 a day.');
    expect(text.bodyText).toContain('[SDR volume alert abc]');
    expect(text.bodyText).not.toMatch(/[\u2013\u2014]/);
    const stalled = volumeAlertText({ id: 'x', kind: 'stalled_today', mailbox: 'm@proswppp.co', day: '2026-11-04', sent: 0, baseline: 9, evidence: { basis: 'enrollments' } });
    expect(stalled.subject).toBe('No emails sent yet today: m@proswppp.co');
    expect(stalled.bodyText).toContain('has sent no cold emails through Apollo today');
    expect(stalled.bodyText).toContain('new sequence enrollments only');
  });
  it('shows cold and bid invite emails apart', () => {
    const text = volumeAlertText({ id: 'abc', kind: 'volume_dip', mailbox: 'admin@proswppp.co', day: '2026-11-03', sent: 3, baseline: 8,
      evidence: { basis: 'facts', cap: 40, cold_sent: 3, bid_invite_sent: 3, extra_bid: 2, first_touches: 1, followups: 2, baseline_days: PRIOR } });
    expect(text.bodyText).toContain('Cold emails (Apollo): 3. Bid invite follow-ups: 3.');
    expect(text.bodyText).toContain('That allows for 2.0 more bid invite follow-ups than usual that day, which share the cap.');
    expect(text.bodyText).toContain('Bid invite follow-ups share the same daily cap and are counted apart.');
    expect(text.bodyText).not.toMatch(/[\u2013\u2014]/);
  });
});

describe('holidays and digest text', () => {
  it('distinguishes an unreadable lookup from a delayed delivery check',()=>{
    const alert={id:'review',kind:'soft_batch_stalled',evidence:{sequence_name:'SWPPP - PB'}};
    expect(volumeAlertText(alert).bodyText).toContain('could not read');
    const text=volumeAlertText({...alert,evidence:{...alert.evidence,unsettled:5}});
    expect(text.bodyText).toContain('tracking 5 email addresses');
    expect(text.bodyText).toContain('72 hours');
    expect(text.bodyText).not.toContain('slots');
  });
  it('labels sequence warnings as sequences rather than mailboxes', () => {
    const alerts = ['LBA', 'PB'].map(sequence => ({ id: sequence, mailbox: `sequence:${sequence}`, kind: 'soft_batch_stalled',
      evidence: { sequence_name: `SWPPP - ${sequence}`, unsettled: 36 } }));
    expect(volumeDigestText(alerts).subject).toBe('Sending volume alerts: 2 sequences');
  });
  it('keeps a meaningful subject when multiple stale-data notices are due', () => {
    expect(volumeDigestText([1, 2].map(id => ({ id, mailbox: 'apollo-data', kind: 'facts_stale', evidence: {} }))).subject)
      .toBe('Sending volume alerts: 2 alerts');
  });
  it('knows the usual US office holidays and keeps them out of alerts and baselines', () => {
    expect(usHolidays(2026)).toEqual(expect.arrayContaining(['2026-01-01', '2026-05-25', '2026-07-03', '2026-09-07', '2026-11-26', '2026-11-27', '2026-12-24', '2026-12-25', '2026-12-31']));
    const skip = volumeSkipDates({ SDR_VOLUME_ALERT_SKIP_DATES: '2026-11-30' }, now);
    expect(skip).toEqual(expect.arrayContaining(['2026-11-26', '2026-11-27', '2026-11-30', '2025-12-25']));
    expect(volumeSkipDates({ SDR_VOLUME_HOLIDAYS: 'off' }, now)).toEqual([]);
    // Monday after Thanksgiving: the evaluated day is the Wednesday before, baseline skips Thu/Fri.
    const monday = new Date('2026-11-30T15:00:00Z');
    expect(previousSendingDays('2026-11-30', { skipDates: skip }).slice(0, 2)).toEqual(['2026-11-25', '2026-11-24']);
    const prior = previousSendingDays('2026-11-25', { skipDates: skip });
    const alerts = evaluateVolume({ rows: [...rowsFor('m@proswppp.co', 10, prior), ...rowsFor('m@proswppp.co', 10, ['2026-11-25'])], mailboxes: [box('m@proswppp.co')], now: monday, skipDates: skip });
    expect(alerts).toEqual([]);
  });
  it('puts every due alert in one email', () => {
    const one = { id: 'a', kind: 'volume_dip', mailbox: 'dc@proswppp.co', day: '2026-11-03', sent: 2, baseline: 10, evidence: { basis: 'facts' } };
    const two = { ...one, id: 'b', mailbox: 'admin@proswppp.co' };
    expect(volumeDigestText([one]).subject).toBe('Sending volume dropped: dc@proswppp.co');
    const digest = volumeDigestText([one, two]);
    expect(digest.subject).toBe('Sending volume alerts: 2 mailboxes');
    expect(digest.bodyText).toContain('[SDR volume alert a]');
    expect(digest.bodyText).toContain('[SDR volume alert b]');
    expect(digest.bodyText).not.toMatch(/[–—]/);
  });
});

const db = reportingTestDb('volume_watch');
describe.skipIf(!db)('volume watch (local Postgres)', () => {
  beforeAll(async () => {
    await db.setup();
    await db.pool.query(`CREATE TABLE sdr_mailboxes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text UNIQUE, active boolean DEFAULT true, warmup_status text DEFAULT 'ready',
        warmup_started_at timestamptz DEFAULT '2026-09-01', daily_send_limit int DEFAULT 40);
      CREATE TABLE permit_sends(id text,operator_key text,mailbox_id uuid,status text,sent_at timestamptz);
      CREATE TABLE sdr_sends(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), pipedrive_lead_id text, mailbox_id uuid, status text DEFAULT 'enrolled', sent_at timestamptz);
      CREATE TABLE sdr_engagement_events(pipedrive_lead_id text, event_type text, occurred_at timestamptz);
      CREATE TABLE sdr_message_facts(provider text, provider_message_id text, direction text, mailbox_email text, sequence_step int, occurred_at timestamptz,
        provider_status text, is_test boolean DEFAULT false, source_key text DEFAULT 'cmd', observed_at timestamptz DEFAULT now());
      CREATE VIEW sdr_reporting_messages AS SELECT * FROM sdr_message_facts WHERE NOT is_test;
      CREATE TABLE sdr_job_runs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), job text, scope text, status text, started_at timestamptz DEFAULT now(), finished_at timestamptz);
      CREATE TABLE sdr_reply_routes(mailbox_email text, forward_to text, active boolean, verified_at timestamptz);
      CREATE TABLE sdr_inbox_accounts(mailbox_email text, refresh_token text);`);
    await db.pool.query(await readFile(new URL('../../migrations/2026-11-03-sdr-volume-alerts.sql', import.meta.url), 'utf8'));
    await db.pool.query(await readFile(new URL('../../migrations/2026-11-16-sdr-soft-admission.sql', import.meta.url), 'utf8'));
    await db.pool.query(await readFile(new URL('../../migrations/2026-11-03-sdr-volume-alerts.sql', import.meta.url), 'utf8'));
  });
  afterAll(async () => { await db.close(); });
  beforeEach(async () => {
    await db.pool.query('TRUNCATE sdr_volume_alerts, sdr_mailboxes, sdr_sends, sdr_engagement_events, sdr_message_facts, sdr_reply_routes, sdr_inbox_accounts, sdr_job_runs');
    await db.pool.query("INSERT INTO sdr_mailboxes(email) VALUES ('dc@proswppp.co'),('admin@proswppp.co'),('th@proswppp.co')");
  });
  const facts = async (mailbox, perDay, days, { source = 'cmd', observedAt = now } = {}) => {
    for (const day of days) for (let i = 0; i < perDay; i++) await db.pool.query(`INSERT INTO sdr_message_facts VALUES ('apollo',$1,'out',$2,$3,$4,'completed',false,$5,$6)`,
      [`${mailbox}-${day}-${source}-${i}`, mailbox, source === 'bid_invite' ? null : i % 2 ? 2 : 1, `${day}T15:00:00Z`, source, observedAt]);
  };
  const env = { SDR_REPORTING_INGEST_ENABLED: 'true', SDR_VOLUME_HOLIDAYS: 'off' };
  const sent = (sender = 'jg@proswppp.co') => Object.assign(vi.fn(async () => ({ state: 'sent', sender, providerId:'gmail-receipt' })), { check: vi.fn(async () => null) });

  it('alerts directly on PB being paused without waiting for a volume baseline, then resolves',async()=>{
    const notify=sent();
    const envSeq={...env,APOLLO_SEQ_PB:'pb'};
    const getSequenceDetail=vi.fn(async()=>({emailer_campaign:{id:'pb',active:false,status_reason:'auto_pause_high_bounce'}}));
    await runVolumeWatch(db.pool,{now,notify,env:envSeq,getSequenceDetail});
    await runVolumeWatch(db.pool,{now,notify,env:envSeq,getSequenceDetail});
    expect(notify).toHaveBeenCalledTimes(1);
    expect(volumeDigestText(notify.mock.calls[0][0]).subject).toContain('SWPPP - PB: sending paused');
    expect((await db.pool.query('SELECT notify_receipt FROM sdr_volume_alerts')).rows[0].notify_receipt.providerId).toBe('gmail-receipt');
    getSequenceDetail.mockResolvedValue({emailer_campaign:{id:'pb',active:true}});
    await runVolumeWatch(db.pool,{now,notify,env:envSeq,getSequenceDetail});
    expect((await db.pool.query('SELECT resolved_at FROM sdr_volume_alerts')).rows[0].resolved_at).not.toBeNull();
    const oldId=notify.mock.calls[0][0][0].id;
    getSequenceDetail.mockResolvedValue({emailer_campaign:{id:'pb',active:false,status_reason:'auto_pause_high_bounce'}});
    await runVolumeWatch(db.pool,{now:new Date(+now+1800000),notify,env:envSeq,getSequenceDetail});
    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify.mock.calls[1][0][0].id).not.toBe(oldId);
    expect((await db.pool.query('SELECT resolved_at FROM sdr_volume_alerts')).rows[0].resolved_at).toBeNull();
  });
  it('alerts on unreadable sequence status and does not call any campaign mutation',async()=>{
    const notify=sent();
    await runVolumeWatch(db.pool,{now,notify,env:{...env,APOLLO_SEQ_PB:'pb'},getSequenceDetail:async()=>{throw Error('down')}});
    expect(notify.mock.calls[0][0][0].kind).toBe('sequence_unavailable');
  });
  it('reports uncertain batches still full after three days, then resolves after confirmation',async()=>{
    const notify=sent();
    const options={now,notify,env:{...env,APOLLO_SEQ_PB:'pb'},getSequenceDetail:async()=>({emailer_campaign:{id:'pb',active:true}}),
      getSoftBatchUsage:async()=>({unsettled:5,oldest_waiting:new Date(+now-4*86400000)})};
    await runVolumeWatch(db.pool,options);
    expect(notify.mock.calls[0][0][0].kind).toBe('soft_batch_stalled');
    await runVolumeWatch(db.pool,{...options,getSoftBatchUsage:async()=>({unsettled:0,oldest_waiting:null})});
    expect((await db.pool.query("SELECT resolved_at FROM sdr_volume_alerts WHERE kind='soft_batch_stalled'")).rows[0].resolved_at).not.toBeNull();
  });
  const heldOptions = (notify, unsettled = 36) => ({ now, notify, env: { ...env, APOLLO_SEQ_PB: 'pb' },
    getSequenceDetail: async () => ({ emailer_campaign: { id: 'pb', active: true } }),
    getSoftBatchUsage: async () => ({ unsettled, oldest_waiting: '2026-07-07T15:13:11Z' }) });
  it('does not repeat an unchanged or smaller held-address warning on later days', async () => {
    const notify = sent();
    await runVolumeWatch(db.pool, heldOptions(notify));
    for (const [days, unsettled] of [[1, 36], [2, 20], [3, 36]])
      await runVolumeWatch(db.pool, { ...heldOptions(notify, unsettled), now: new Date(+now + days * 86400000) });
    expect(notify).toHaveBeenCalledTimes(1);
  });
  it('honors existing delivered warnings for the audited LBA and PB backlog after deployment', async () => {
    const notify = sent();
    for (const [sequence, unsettled] of [['lba', 36], ['pb', 138]])
      await db.pool.query(`INSERT INTO sdr_volume_alerts(mailbox_email,day,kind,sent,baseline,evidence,notified_at,notify_receipt)
        VALUES($1,'2026-11-03','soft_batch_stalled',0,0,$2,$3,'{"state":"sent","providerId":"existing-receipt"}')`,
      [`sequence:${sequence}`, JSON.stringify({ unsettled }), now]);
    await runVolumeWatch(db.pool, { ...heldOptions(notify, 138), env: { ...env, APOLLO_SEQ_LBA: 'lba', APOLLO_SEQ_PB: 'pb' },
      getSequenceDetail: async id => ({ emailer_campaign: { id, active: true } }),
      getSoftBatchUsage: async id => ({ unsettled: id === 'lba' ? 36 : 138, oldest_waiting: '2026-07-07T15:13:11Z' }) });
    expect(notify).not.toHaveBeenCalled();
  });
  it('alerts when the held count grows on the same day and again on a later day', async () => {
    const notify = sent();
    await runVolumeWatch(db.pool, heldOptions(notify));
    await runVolumeWatch(db.pool, { ...heldOptions(notify, 37), now: new Date(+now + 1800000) });
    await runVolumeWatch(db.pool, { ...heldOptions(notify, 38), now: new Date(+now + 86400000) });
    expect(notify.mock.calls.map(([alerts]) => alerts.map(a => a.evidence.unsettled))).toEqual([[36], [37], [38]]);
  });
  it('alerts on a new held-address incident after the previous one resolved', async () => {
    const notify = sent();
    await runVolumeWatch(db.pool, heldOptions(notify));
    await runVolumeWatch(db.pool, { ...heldOptions(notify, 0), now: new Date(+now + 86400000) });
    await runVolumeWatch(db.pool, { ...heldOptions(notify, 5), now: new Date(+now + 2 * 86400000) });
    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify.mock.calls[1][0][0].evidence.unsettled).toBe(5);
  });
  it('retries a definite failure across midnight using only the latest held-address warning', async () => {
    const notify = Object.assign(vi.fn().mockRejectedValueOnce(Object.assign(new Error('no sender'), { definite: true }))
      .mockResolvedValue({ state: 'sent', sender: 'jg@proswppp.co', providerId: 'receipt' }), { check: async () => null });
    await runVolumeWatch(db.pool, heldOptions(notify));
    await runVolumeWatch(db.pool, { ...heldOptions(notify), now: new Date(+now + 86400000) });
    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify.mock.calls[1][0]).toHaveLength(1);
    await runVolumeWatch(db.pool, { ...heldOptions(notify), now: new Date(+now + 2 * 86400000) });
    expect(notify).toHaveBeenCalledTimes(2);
  });
  it('preserves uncertain receipts while larger counts and new pauses still alert', async () => {
    const notify = Object.assign(vi.fn(async () => ({ state: 'uncertain', sender: 'jg@proswppp.co' })), { check: vi.fn(async () => null) });
    await runVolumeWatch(db.pool, heldOptions(notify));
    await runVolumeWatch(db.pool, { ...heldOptions(notify, 37), now: new Date(+now + 1800000) });
    await runVolumeWatch(db.pool, { ...heldOptions(notify, 38), now: new Date(+now + 86400000) });
    expect(notify.mock.calls.map(([alerts]) => alerts.map(a => a.evidence.unsettled))).toEqual([[36], [38]]);
    expect((await db.pool.query("SELECT evidence->>'unsettled' AS held FROM sdr_volume_alerts WHERE notify_receipt->>'state'='uncertain' ORDER BY day")).rows).toEqual([{ held: '36' }, { held: '38' }]);
    await runVolumeWatch(db.pool, { ...heldOptions(notify, 38), now: new Date(+now + 86400000),
      getSequenceDetail: async () => ({ emailer_campaign: { id: 'pb', active: false, status_reason: 'auto_pause_high_bounce' } }) });
    expect(notify.mock.calls[2][0].map(a => a.kind)).toEqual(['sequence_paused']);
  });
  it('alerts if the held count becomes unreadable, without repeating the unavailable warning tomorrow', async () => {
    const notify = sent();
    await runVolumeWatch(db.pool, heldOptions(notify));
    const unavailable = { ...heldOptions(notify), getSoftBatchUsage: async () => { throw new Error('lookup unavailable'); } };
    await runVolumeWatch(db.pool, { ...unavailable, now: new Date(+now + 1800000) });
    expect(notify.mock.calls[1][0][0].evidence.unsettled).toBeNull();
    await runVolumeWatch(db.pool, { ...unavailable, now: new Date(+now + 86400000) });
    expect(notify).toHaveBeenCalledTimes(2);
  });
  it('does not repeat warnings when the held lookup keeps alternating between a count and failure', async () => {
    const notify = sent();
    for (let day = 0; day < 2; day++) for (let run = 0; run < 8; run++)
      await runVolumeWatch(db.pool, { ...heldOptions(notify), now: new Date(+now + day * 86400000 + run * 1800000),
        ...(run % 2 ? { getSoftBatchUsage: async () => { throw new Error('intermittent lookup failure'); } } : {}) });
    expect(notify.mock.calls.map(([alerts]) => alerts.map(a => a.evidence.unsettled))).toEqual([[36], [null]]);
    await runVolumeWatch(db.pool, { ...heldOptions(notify, 37), now: new Date(+now + 3 * 86400000) });
    expect(notify.mock.calls[2][0][0].evidence.unsettled).toBe(37);
  });
  it('keeps delivered history when a same-day escalation fails and the count drops again', async () => {
    const notify = sent();
    await runVolumeWatch(db.pool, heldOptions(notify));
    notify.mockRejectedValueOnce(Object.assign(new Error('no sender'), { definite: true }));
    await runVolumeWatch(db.pool, { ...heldOptions(notify, 37), now: new Date(+now + 1800000) });
    await runVolumeWatch(db.pool, { ...heldOptions(notify), now: new Date(+now + 3600000) });
    await runVolumeWatch(db.pool, { ...heldOptions(notify), now: new Date(+now + 86400000) });
    expect(notify).toHaveBeenCalledTimes(2);
    await runVolumeWatch(db.pool, { ...heldOptions(notify, 37), now: new Date(+now + 2 * 86400000) });
    expect(notify.mock.calls[2][0][0].evidence.unsettled).toBe(37);
  });
  it('still alerts when an earlier uncertain warning is followed by an unreadable count', async () => {
    const notify = Object.assign(vi.fn(async () => ({ state: 'uncertain', sender: 'jg@proswppp.co' })), { check: async () => null });
    await runVolumeWatch(db.pool, heldOptions(notify));
    await runVolumeWatch(db.pool, { ...heldOptions(notify, 500), now: new Date(+now + 86400000) });
    await runVolumeWatch(db.pool, { ...heldOptions(notify), now: new Date(+now + 2 * 86400000),
      getSoftBatchUsage: async () => { throw new Error('lookup unavailable'); } });
    expect(notify.mock.calls.map(([alerts]) => alerts.map(a => a.evidence.unsettled))).toEqual([[36], [500], [null]]);
  });
  it('reconciles a Gmail-rewritten Message-ID using exact outbound alert markers',async()=>{
    const gmail={listThreadPage:vi.fn().mockResolvedValueOnce({threads:[]}).mockResolvedValueOnce({threads:[{id:'thread'}]}),
      getThread:vi.fn(async()=>({messages:[{lastOutbound:true,from:'JG <jg@proswppp.co>',to:'ivan@example.test',date:now.toISOString(),body:'[SDR volume alert a1]',messageId:'rewritten@gmail.com'}]}))};
    const notify=createVolumeAlertNotifier({pool:db.pool,gmail,getToken:async()=> 'token',to:['ivan@example.test']});
    expect(await notify.check({sender:'jg@proswppp.co',messageId:'<old@proswppp.co>',alertIds:['a1'],recipients:['ivan@example.test'],at:now.toISOString()})).toBe(true);
    gmail.listThreadPage.mockResolvedValue({threads:[{id:'thread'}]});
    expect(await notify.check({sender:'jg@proswppp.co',alertIds:['a2'],recipients:['ivan@example.test'],at:now.toISOString()})).toBeNull();
  });
  it('records each dip once and sends one digest for all of them, once', async () => {
    await facts('dc@proswppp.co', 10, PRIOR); await facts('dc@proswppp.co', 2, ['2026-11-03']);
    await facts('mf@proswppp.co', 8, PRIOR); await facts('admin@proswppp.co', 1, ['2026-11-03']);
    await facts('th@proswppp.co', 6, [...PRIOR, '2026-11-03']);
    const notify = sent();
    const first = await runVolumeWatch(db.pool, { now, notify, env });
    expect(first).toMatchObject({ coverage: 'complete', counts: { created: 2, notified: 2, digests: 1, enrollment_basis: 0 } });
    expect(notify).toHaveBeenCalledTimes(1);
    const [alerts, { messageId }] = notify.mock.calls[0];
    expect(alerts.map(a => a.mailbox)).toEqual(['admin@proswppp.co', 'dc@proswppp.co']);
    expect(alerts[0]).toMatchObject({ day: '2026-11-03', kind: 'volume_dip' });
    expect(messageId).toMatch(/^<sdr-volume-[0-9a-f]{24}@proswppp\.co>$/);
    const again = await runVolumeWatch(db.pool, { now: new Date(+now + 30 * 60000), notify, env });
    expect(again.counts).toMatchObject({ created: 0, notified: 0, digests: 0 });
    expect(notify).toHaveBeenCalledTimes(1);
    expect((await db.pool.query("SELECT count(*)::int n FROM sdr_volume_alerts WHERE notify_receipt->>'state'='sent'")).rows[0].n).toBe(2);
  });
  it('extra bid emails that took part of the shared cap are not a false cold dip', async () => {
    await facts('dc@proswppp.co', 10, PRIOR); await facts('dc@proswppp.co', 4, ['2026-11-03']); await facts('dc@proswppp.co', 6, ['2026-11-03'], { source: 'bid_invite' });
    await runVolumeWatch(db.pool, { now, env });
    expect((await db.pool.query('SELECT count(*)::int n FROM sdr_volume_alerts')).rows[0].n).toBe(0);
  });
  it('a real cold drop alerts, with cold and bid shown apart', async () => {
    await facts('dc@proswppp.co', 10, PRIOR); await facts('dc@proswppp.co', 2, ['2026-11-03']); await facts('dc@proswppp.co', 1, ['2026-11-03'], { source: 'bid_invite' });
    await runVolumeWatch(db.pool, { now, env });
    const alerts = (await db.pool.query('SELECT kind, sent, baseline::float AS baseline, evidence FROM sdr_volume_alerts')).rows;
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ kind: 'volume_dip', sent: 2, baseline: 9 });
    expect(alerts[0].evidence).toMatchObject({ cold_sent: 2, bid_invite_sent: 1, total_sent: 3, cold_baseline: 10, extra_bid: 1 });
  });
  it('a normal bid day never hides a cold dip: only bid sends above the mailbox\'s own bid average count against the cold baseline', async () => {
    // Usually 8 cold + 4 bid a day. Today 2 cold + 5 bid: 1 extra bid, expected cold 7, 2 < 3.5.
    await facts('dc@proswppp.co', 8, PRIOR); await facts('dc@proswppp.co', 4, PRIOR, { source: 'bid_invite' });
    await facts('dc@proswppp.co', 2, ['2026-11-03']); await facts('dc@proswppp.co', 5, ['2026-11-03'], { source: 'bid_invite' });
    await runVolumeWatch(db.pool, { now, env });
    const alerts = (await db.pool.query('SELECT kind, sent, baseline::float AS baseline, evidence FROM sdr_volume_alerts')).rows;
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ kind: 'volume_dip', sent: 2, baseline: 7 });
    expect(alerts[0].evidence).toMatchObject({ bid_baseline: 4, extra_bid: 1 });
  });
  it('bid volume above cold never pushes the expected cold below 0, and a full bid day with no usual cold is not a dip', async () => {
    await facts('dc@proswppp.co', 6, PRIOR); await facts('dc@proswppp.co', 0, ['2026-11-03']); await facts('dc@proswppp.co', 20, ['2026-11-03'], { source: 'bid_invite' });
    await runVolumeWatch(db.pool, { now, env });
    expect((await db.pool.query('SELECT count(*)::int n FROM sdr_volume_alerts')).rows[0].n).toBe(0);
  });
  it('bid sends never hide a full Apollo stop: no cold email by noon is "stalled" whatever the bid volume', async () => {
    await facts('dc@proswppp.co', 10, [...PRIOR, '2026-11-03']);
    const noon = new Date('2026-11-04T18:30:00Z');
    await facts('dc@proswppp.co', 12, ['2026-11-04'], { source: 'bid_invite', observedAt: noon });
    await facts('admin@proswppp.co', 1, ['2026-11-04'], { observedAt: noon });
    await runVolumeWatch(db.pool, { now: noon, env });
    const stalled = (await db.pool.query("SELECT mailbox_email, sent, evidence FROM sdr_volume_alerts WHERE kind='stalled_today'")).rows;
    expect(stalled.map((r) => r.mailbox_email)).toEqual(['dc@proswppp.co']);
    expect(stalled[0].evidence).toMatchObject({ cold_sent: 0, bid_invite_sent: 12 });
    // More bid emails later do not close it; a cold email does.
    await facts('dc@proswppp.co', 3, ['2026-11-04'], { source: 'bid_invite', observedAt: noon });
    await runVolumeWatch(db.pool, { now: new Date(+noon + 1800000), env });
    expect((await db.pool.query("SELECT resolved_at FROM sdr_volume_alerts WHERE kind='stalled_today'")).rows[0].resolved_at).toBeNull();
  });
  it('freshness reads Apollo outbound facts only: our own bid sends never make stale Apollo data look fresh', async () => {
    await facts('dc@proswppp.co', 10, PRIOR, { observedAt: new Date(+now - 10 * 3600000) });
    await facts('dc@proswppp.co', 3, ['2026-11-03'], { source: 'bid_invite', observedAt: new Date(+now - 600000) });
    await db.pool.query("INSERT INTO sdr_message_facts VALUES ('gmail','g-1','out','dc@proswppp.co',1,now(),'completed',false,'bid_invite',now())");
    expect(await factsStale(db.pool, { now })).toBe(true);
  });
  it('the enrollment fallback adds bid invite sends to the mailbox total', async () => {
    await db.pool.query(`CREATE TABLE bid_invite_sends(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), mailbox_id uuid, status text, sent_at timestamptz)`);
    try {
      const id = (await db.pool.query("SELECT id FROM sdr_mailboxes WHERE email='th@proswppp.co'")).rows[0].id;
      for (const day of PRIOR) for (let i = 0; i < 6; i++) await db.pool.query('INSERT INTO sdr_sends(pipedrive_lead_id,mailbox_id,sent_at) VALUES($1,$2,$3)', [`${day}-${i}`, id, `${day}T16:00:00Z`]);
      for (let i = 0; i < 2; i++) await db.pool.query('INSERT INTO sdr_sends(pipedrive_lead_id,mailbox_id,sent_at) VALUES($1,$2,$3)', [`today-${i}`, id, '2026-11-03T16:00:00Z']);
      for (let i = 0; i < 2; i++) await db.pool.query("INSERT INTO bid_invite_sends(mailbox_id,status,sent_at) VALUES($1,'sent','2026-11-03T17:00:00Z')", [id]);
      const result = await runVolumeWatch(db.pool, { now, notify: sent(), env: { SDR_VOLUME_HOLIDAYS: 'off' } });
      expect(result.counts.created).toBe(0);
    } finally { await db.pool.query('DROP TABLE bid_invite_sends'); }
  });
  it('retries a definitely failed digest on the next run', async () => {
    await facts('dc@proswppp.co', 10, PRIOR);
    const notify = Object.assign(vi.fn().mockRejectedValueOnce(Object.assign(new Error('no sender'),{definite:true})).mockResolvedValue({ state: 'sent', sender: 'jg@proswppp.co',providerId:'m1' }), { check: async () => null });
    expect((await runVolumeWatch(db.pool, { now, notify, env })).counts).toMatchObject({ failed: 1, notified: 0 });
    expect((await runVolumeWatch(db.pool, { now, notify, env })).counts).toMatchObject({ failed: 0, notified: 1 });
  });
  it('never resends an uncertain digest blind: settles it from the Sent folder', async () => {
    await facts('dc@proswppp.co', 10, PRIOR);
    const notify = Object.assign(vi.fn(async () => ({ state: 'uncertain', sender: 'jg@proswppp.co' })), { check: vi.fn(async () => null) });
    expect((await runVolumeWatch(db.pool, { now, notify, env })).counts).toMatchObject({ uncertain: 1, notified: 0 });
    // Cannot tell yet: nothing is sent again.
    expect((await runVolumeWatch(db.pool, { now: new Date(+now + 60 * 60000), notify, env })).counts).toMatchObject({ uncertain: 1 });
    expect(notify).toHaveBeenCalledTimes(1);
    // Found in Sent: settled as sent, never resent.
    notify.check.mockResolvedValueOnce(true);
    await runVolumeWatch(db.pool, { now: new Date(+now + 90 * 60000), notify, env });
    expect((await db.pool.query("SELECT notify_receipt->>'state' AS s FROM sdr_volume_alerts")).rows[0].s).toBe('sent');
    expect(notify).toHaveBeenCalledTimes(1);
  });
  it('does not resend when a custom Message-ID search finds nothing', async () => {
    await facts('dc@proswppp.co', 10, PRIOR);
    const notify = Object.assign(vi.fn().mockResolvedValueOnce({ state: 'uncertain', sender: 'jg@proswppp.co' }).mockResolvedValue({ state: 'sent', sender: 'jg@proswppp.co',providerId:'m1' }),
      { check: vi.fn(async () => false) });
    await runVolumeWatch(db.pool, { now, notify, env });
    await runVolumeWatch(db.pool, { now: new Date(+now + 10 * 60000), notify, env });
    expect(notify).toHaveBeenCalledTimes(1);
    await runVolumeWatch(db.pool, { now: new Date(+now + 40 * 60000), notify, env });
    expect(notify).toHaveBeenCalledTimes(1);
    expect((await db.pool.query("SELECT notify_receipt->>'state' AS s FROM sdr_volume_alerts")).rows[0].s).toBe('uncertain');
  });
  it('falls back to enrollments when message facts are not collected', async () => {
    const id = (await db.pool.query("SELECT id FROM sdr_mailboxes WHERE email='th@proswppp.co'")).rows[0].id;
    for (const day of PRIOR) for (let i = 0; i < 6; i++) await db.pool.query('INSERT INTO sdr_sends(pipedrive_lead_id,mailbox_id,sent_at) VALUES($1,$2,$3)', [`${day}-${i}`, id, `${day}T16:00:00Z`]);
    const result = await runVolumeWatch(db.pool, { now, notify: sent(), env: { SDR_VOLUME_HOLIDAYS: 'off' } });
    expect(result.counts).toMatchObject({ created: 1, enrollment_basis: 1 });
    expect((await db.pool.query('SELECT mailbox_email, sent, evidence FROM sdr_volume_alerts')).rows[0]).toMatchObject({ mailbox_email: 'th@proswppp.co', sent: 0, evidence: { basis: 'enrollments' } });
  });
  it('closes a no-sends-yet alert once the mailbox sends', async () => {
    await facts('dc@proswppp.co', 10, [...PRIOR, '2026-11-03']);
    const noon = new Date('2026-11-04T18:30:00Z');
    await runVolumeWatch(db.pool, { now: noon, env });
    await facts('dc@proswppp.co', 1, ['2026-11-04'], { observedAt: noon });
    await runVolumeWatch(db.pool, { now: new Date(+noon + 1800000), env });
    expect((await db.pool.query('SELECT kind, resolved_at IS NOT NULL AS resolved FROM sdr_volume_alerts')).rows).toEqual([{ kind: 'stalled_today', resolved: true }]);
  });
  it('judges freshness only by the newest observed outbound fact, whatever the poll runs say', async () => {
    await facts('dc@proswppp.co', 10, PRIOR, { observedAt: new Date(+now - 10 * 3600000) });
    // A partial run finished minutes ago (quota exhausted, no data): still stale.
    await db.pool.query("INSERT INTO sdr_job_runs(job,scope,status,started_at,finished_at) VALUES ('apollo_poll','account','partial',$1,$1)", [new Date(+now - 600000)]);
    expect(await factsStale(db.pool, { now })).toBe(true);
    await db.pool.query('UPDATE sdr_message_facts SET observed_at=$1', [new Date(+now - 3600000)]);
    expect(await factsStale(db.pool, { now })).toBe(false);
  });
  it('on stale data sends one "Apollo data stale" notice instead of dip or stall alerts, and resumes when fresh', async () => {
    // dc dipped yesterday and has nothing today, but the data is 10 hours old.
    await facts('dc@proswppp.co', 10, PRIOR, { observedAt: new Date(+now - 10 * 3600000) });
    const notify = sent();
    const noon = new Date('2026-11-04T19:00:00Z');
    await db.pool.query('UPDATE sdr_message_facts SET observed_at=$1', [new Date(+noon - 10 * 3600000)]);
    const stale = await runVolumeWatch(db.pool, { now: noon, notify, env });
    expect(stale.counts).toMatchObject({ facts_stale: 1, alerts: 0, created: 1, notified: 1 });
    const [alerts] = notify.mock.calls[0];
    expect(alerts.map(a => a.kind)).toEqual(['facts_stale']);
    const text = volumeDigestText(alerts);
    expect(text.subject).toBe('Apollo data stale: sending volume alerts paused');
    expect(text.bodyText).toContain('Apollo data stale.');
    expect(text.bodyText).not.toMatch(/[–—]/);
    // Same day again: no second notice.
    await runVolumeWatch(db.pool, { now: new Date(+noon + 1800000), notify, env });
    expect(notify).toHaveBeenCalledTimes(1);
    // Fresh again: the notice closes and real alerts resume.
    await db.pool.query('UPDATE sdr_message_facts SET observed_at=$1', [new Date(+noon + 3000000)]);
    const fresh = await runVolumeWatch(db.pool, { now: new Date(+noon + 3600000), notify, env });
    expect(fresh.counts.facts_stale).toBe(0);
    expect((await db.pool.query("SELECT resolved_at IS NOT NULL AS r FROM sdr_volume_alerts WHERE kind='facts_stale'")).rows[0].r).toBe(true);
    expect(notify.mock.calls[1][0].map(a => a.kind).sort()).toEqual(['stalled_today', 'volume_dip']);
  });
  it('still alerts when every connected inbox is in the alert (company-wide stop)', async () => {
    await db.pool.query("INSERT INTO sdr_inbox_accounts VALUES ('dc@proswppp.co','t'),('admin@proswppp.co','t')");
    const gmail = { sendMail: vi.fn(async () => ({ id: 'm1' })), listThreadPage: vi.fn(async () => ({ threads: [] })) };
    const notify = createVolumeAlertNotifier({ pool: db.pool, gmail, getToken: async m => `token:${m}`, to: ['ivan@example.test'] });
    const alerts = ['dc@proswppp.co', 'admin@proswppp.co'].map((mailbox, i) => ({ id: `a${i}`, mailbox, mailbox_email: mailbox, kind: 'stalled_today', day: '2026-11-04', sent: 0, baseline: 10, evidence: {} }));
    expect(await notify(alerts, { messageId: '<z@proswppp.co>' })).toEqual({ state: 'sent', sender: 'admin@proswppp.co', providerId: 'm1',recipients:['ivan@example.test'] });
    // Another inbox is still preferred when one exists.
    await db.pool.query("INSERT INTO sdr_inbox_accounts VALUES ('zz@proswppp.co','t')");
    expect((await notify(alerts, { messageId: '<z2@proswppp.co>' })).sender).toBe('zz@proswppp.co');
    // The Sent-folder check searches the id without angle brackets.
    expect(await notify.check({ sender: 'zz@proswppp.co', messageId: '<z2@proswppp.co>' })).toBeNull();
    expect(gmail.listThreadPage).toHaveBeenCalledWith('token:zz@proswppp.co', { query: 'in:sent rfc822msgid:z2@proswppp.co', maxResults: 5 });
  });
  it('sends from another connected mailbox, falling back when a sender fails, and stops when a send may have gone out', async () => {
    await db.pool.query("INSERT INTO sdr_inbox_accounts VALUES ('dc@proswppp.co','t'),('jg@proswppp.co','t'),('kb@proswppp.co','t'),('zz@proswppp.co','t')");
    await db.pool.query("INSERT INTO sdr_reply_routes VALUES ('dc@proswppp.co','dan@proswppp.com',true,NOW())");
    const alert = { id: 'a1', mailbox: 'dc@proswppp.co', mailbox_email: 'dc@proswppp.co', kind: 'volume_dip', day: '2026-11-03', sent: 2, baseline: 10, evidence: {} };
    const gmail = { sendMail: vi.fn(async token => {
      if (token === 'token:jg@proswppp.co') throw Object.assign(new Error('invalid_grant'), { status: 401 });
      if (token === 'token:kb@proswppp.co') throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
      return { id: 'm1' };
    }), listThreadPage: vi.fn(async () => ({ threads: [{ id: 't' }] })) };
    const notify = createVolumeAlertNotifier({ pool: db.pool, gmail, getToken: async m => `token:${m}`, to: ['ivan@example.test'], notifyOwner: true });
    // jg rejected outright (try next); kb may have sent (stop, uncertain); zz never tried.
    expect(await notify([alert], { messageId: '<x@proswppp.co>' })).toEqual({ state: 'uncertain', sender: 'kb@proswppp.co',recipients:['ivan@example.test','dan@proswppp.com'] });
    expect(gmail.sendMail.mock.calls.map(c => c[0])).toEqual(['token:jg@proswppp.co', 'token:kb@proswppp.co']);
    expect(gmail.sendMail.mock.calls[1][1]).toMatchObject({ from: 'kb@proswppp.co', to: ['ivan@example.test', 'dan@proswppp.com'], messageId: '<x@proswppp.co>' });
    expect(await notify.check({ sender: 'kb@proswppp.co', messageId: '<x@proswppp.co>' })).toBe(true);
    const ok = createVolumeAlertNotifier({ pool: db.pool, gmail: { sendMail: async () => ({ id: 'm2' }) }, getToken: async m => { if (m === 'jg@proswppp.co') throw new Error('no token'); return m; }, to: ['ivan@example.test'] });
    expect(await ok([alert], { messageId: '<y@proswppp.co>' })).toEqual({ state: 'sent', sender: 'kb@proswppp.co', providerId: 'm2',recipients:['ivan@example.test'] });
  });
});
