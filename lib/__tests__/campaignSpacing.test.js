import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { reportingTestDb } from './reportingTestDb.js';
import {
  audience,
  assertOutsideBrevo,
  campaignConflicts,
  checkCampaign,
  withCampaignCheck,
  invalidateSpacing,
  refreshScheduled,
} from '../campaignSpacing.js';
import { mailboxUsage, permitLimit, lockMailboxBudget } from '../mailboxBudget.js';
import * as brevo from '../brevoClient.js';
import { classifyEnrollmentRefusal } from '../sdrEnrollmentRetry.js';
const at = '2026-12-21T15:30:00Z';
const campaign = { id: 59, status: 'queued', scheduledAt: at, recipients: { lists: [5], exclusionLists: [6] } };
const member = (id, email, emailBlacklisted = false) => ({ id, email, emailBlacklisted });
function fixture() {
  const lists = new Map([
    [5, [member(1, 'A@example.org'), member(2, 'b@example.org'), member(3, 'c@example.org', true)]],
    [6, [member(2, 'b@example.org')]],
  ]);
  const c = structuredClone(campaign);
  return {
    listCampaigns: async () => [c],
    getCampaign: async () => structuredClone(c),
    listContacts: async (id, { offset }) => ({
      contacts: lists.get(id).slice(offset, offset + 1),
      count: lists.get(id).length,
    }),
    listLists: async () =>
      [...lists.keys()].map((id) => ({
        id,
        folderId: 1,
        name: id === 10 ? 'Spacing hold for campaign 59' : 'source',
      })),
    createList: async () => {
      lists.set(10, []);
      return { id: 10 };
    },
    addContactsToList: vi.fn(async (id, emails) => {
      lists.get(id).push(...emails.map((e, i) => member(i + 10, e)));
    }),
    excludeFromCampaign: vi.fn(async (id, ids, excluded) => {
      c.recipients = { lists: ids, exclusionLists: excluded };
    }),
  };
}
it('paginates, subtracts exclusions and skips blocked addresses', async () => {
  expect([...(await audience(campaign, fixture())).keys()]).toEqual(['a@example.org']);
});
it('refuses partial responses, unsupported segments and pilot list clones', async () => {
  await expect(
    audience(campaign, { listContacts: async () => ({ count: 2, contacts: [] }) }),
  ).rejects.toMatchObject({ preserveDraft: true });
  await expect(audience({ recipients: { lists: [5], segments: [1] } }, fixture())).rejects.toThrow();
  for (const id of [24, 26])
    await expect(checkCampaign(null, { recipients: { lists: [id] } })).rejects.toMatchObject({
      code: 'permit_review_required',
    });
  for (const code of ['campaign_spacing', 'campaign_spacing_unverified'])
    expect(classifyEnrollmentRefusal({ code }).retryable).toBe(true);
});
it('uses the explicit permit limit, even zero, or the 20% fallback', () => {
  expect([0, 20, null].map((permit_daily_cap) => permitLimit({ permit_daily_cap, daily_send_limit: 50 }))).toEqual(
    [0, 20, 10],
  );
});
const db = reportingTestDb('campaign_spacing');
describe.skipIf(!db)('cross-channel scheduling', () => {
  beforeAll(async () => {
    await db.setup();
    await db.pool.query(`
      CREATE TABLE sdr_crm_snapshots(entity text,entity_id text,data jsonb);
      INSERT INTO sdr_crm_snapshots VALUES ('person','person1','{"emails":[{"value":"A@example.org"},{"value":"alias@example.org"}]}');
      CREATE TABLE sdr_mailboxes(id text,email text,active boolean,permit_enabled boolean);
      INSERT INTO sdr_mailboxes VALUES ('m','rep@example.org',true,true);
      CREATE TABLE sdr_message_facts(provider text,direction text,provider_status text,prospect_email text,occurred_at timestamptz,sequence_step int,mailbox_email text,campaign_id text);
      CREATE TABLE sdr_drafts(id text,contact_email_snapshot text);
      INSERT INTO sdr_drafts VALUES ('d','alias@example.org');
      CREATE TABLE sdr_sends(draft_id text,sent_at timestamptz,next_send_at timestamptz,status text,mailbox_id text,apollo_sequence_id text,current_step int,step_status text);
      CREATE TABLE permit_sends(operator_key text,draft_id text,status text,sent_at timestamptz,mailbox_id text,apollo_sequence_id text);
      CREATE TABLE permit_operator_email(operator_key text,email text);
      CREATE TABLE permit_drafts(id text,email text);
      CREATE TABLE bid_invite_sends(recipient_email text,claimed_at timestamptz,sent_at timestamptz,status text,mailbox_id text);`);
  });
  beforeEach(async () => db.pool.query('TRUNCATE sdr_sends,sdr_message_facts,permit_sends,bid_invite_sends'));
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.useRealTimers();
    invalidateSpacing();
  });
  afterAll(() => db.close());
  it('reserves the 48 hours on both sides, respecting exact boundary and inactive steps', async () => {
    await db.pool.query(
      `INSERT INTO sdr_sends VALUES ('d','2026-11-30','2026-12-23 15:30Z','enrolled','m','seq',1)`,
    );
    const check = () => campaignConflicts(db.pool, campaign, at, fixture());
    expect(await check()).toEqual([]);
    await db.pool.query("UPDATE sdr_sends SET next_send_at=next_send_at-interval '1 second'");
    expect(await check()).toEqual(['a@example.org']);
    await db.pool.query("UPDATE sdr_sends SET status='stopped'");
    expect(await check()).toEqual([]);
    await db.pool.query(
      "INSERT INTO bid_invite_sends VALUES('alias@example.org','2026-12-19 15:30:01Z',NULL,'uncertain','m')",
    );
    expect(await check()).toEqual(['a@example.org']);
  });
  it('holds a new .co enrollment for a queued Brevo alias and fails closed on outage', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-20'));
    vi.stubEnv('BREVO_API_KEY', 'fixture');
    const api = fixture();
    for (const key of ['listCampaigns', 'getCampaign', 'listContacts'])
      vi.spyOn(brevo, key).mockImplementation(api[key]);
    await expect(assertOutsideBrevo(db.pool, ['alias@example.org'])).rejects.toMatchObject({
      code: 'campaign_spacing',
    });
    await assertOutsideBrevo(db.pool, ['b@example.org']);
    invalidateSpacing();
    vi.mocked(brevo.listCampaigns).mockRejectedValue(new Error('down'));
    await expect(assertOutsideBrevo(db.pool, ['b@example.org'])).rejects.toMatchObject({
      code: 'campaign_spacing_unverified',
    });
  });
  it('only adds an exclusion on a late Apollo conflict, preserving all prior exclusions and the schedule', async () => {
    const api = fixture(),
      run = () => refreshScheduled(db.pool, api, Date.parse(at) - 3600000);
    expect(await run()).toEqual([]);
    await db.pool.query(
      "INSERT INTO sdr_message_facts VALUES ('apollo','out','completed','alias@example.org','2026-12-20',2,'rep@example.org','seq')",
    );
    expect(await run()).toEqual([{ campaign: 59, excluded: 1 }]);
    expect(api.addContactsToList).toHaveBeenCalledWith(10, ['a@example.org']);
    expect(api.excludeFromCampaign).toHaveBeenCalledWith(59, [5], [6, 10]);
    expect((await api.getCampaign(59)).scheduledAt).toBe(at);
    expect(await run()).toEqual([]);
    expect(api.excludeFromCampaign).toHaveBeenCalledTimes(1);
  });
  it('counts completed follow-ups, later steps and bids once, with a Chicago midnight cutoff', async () => {
    await db.pool.query(`
      INSERT INTO sdr_sends VALUES ('d','2026-12-21 06:00Z','2026-12-21 06:05Z','enrolled','m','seq',1,'scheduled'),
        ('d','2026-12-17','2026-12-22 05:59Z','sent','m','seq2',1,'sent');
      INSERT INTO sdr_message_facts VALUES ('apollo','out','completed','alias@example.org','2026-12-21 06:05Z',1,'REP@example.org','seq'),
        ('apollo','out','completed','alias@example.org','2026-12-21 06:10Z',2,'rep@example.org','seq'),
        ('apollo','out','completed','alias@example.org','2026-12-22 06:00Z',3,'rep@example.org','seq');
      INSERT INTO bid_invite_sends VALUES('other@example.org','2026-12-21 09:00Z',NULL,'claimed','m');
      INSERT INTO permit_sends VALUES ('op',NULL,'sent','2026-12-21 10:00Z','m','permit');`);
    expect(await mailboxUsage(db.pool, 'm', new Date(at))).toEqual({
      used: 5,
      scheduled: 1,
      followups: 1,
      bids: 1,
    });
  });
  it('rejects a scheduled duplicate, including aliases on its source campaign', async () => {
    const api = fixture();
    const clone = { ...campaign, id: undefined };
    await expect(checkCampaign(db.pool, clone, at, api)).rejects.toMatchObject({ code: 'campaign_spacing' });
  });
  it('cannot dispatch a campaign while another enrollment is reserving capacity', async () => {
    const first = await db.pool.connect();
    const dispatch = vi.fn();
    try {
      await first.query("SELECT pg_advisory_lock_shared(hashtextextended('brevo-spacing',0))");
      await expect(withCampaignCheck(db.pool, async () => campaign, at, dispatch)).rejects.toMatchObject({
        preserveDraft: true,
      });
      expect(dispatch).not.toHaveBeenCalled();
    } finally {
      first.release(true);
    }
  });
  it('keeps the first campaign when two queued campaigns have the same audience', async () => {
    const api = fixture();
    const second = { ...campaign, id: 63, scheduledAt: '2026-12-21T17:00:00Z' };
    api.listCampaigns = async () => [campaign, second];
    expect(await campaignConflicts(db.pool, campaign, at, api, true)).toEqual([]);
    expect(await campaignConflicts(db.pool, second, second.scheduledAt, api, true)).toEqual(['a@example.org']);
  });
  it('refuses competing writers on the same mailbox before enrollment', async () => {
    const first = await db.pool.connect();
    try {
      await first.query("SELECT pg_advisory_lock(hashtextextended('mailbox-budget:m',0))");
      await expect(lockMailboxBudget(db.pool, 'm')).rejects.toMatchObject({
        code: 'daily_cap_reached',
        preserveDraft: true,
      });
    } finally {
      first.release(true);
    }
  });
});
