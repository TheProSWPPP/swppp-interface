import { describe, expect, it, vi } from 'vitest';
import {
  buildCustomerManualDigestEmail,
  createCustomerManualNotifier,
  customerManualDigestConfig,
  formatShortDate,
  isTeamEmail,
  loadCustomerManualConfig,
  plainStageLabel,
  runCustomerManualDigest,
  runPostImportCustomerDigest,
  sendCustomerManualTestEmail,
} from '../sdrCustomerManualDigest.js';
import { registerSdrCustomerManualRoutes } from '../sdrCustomerManualRoutes.js';
import { refreshLeadCustomerFlags } from '../pipedriveSync.js';

const sampleLead = (id, extra = {}) => ({
  pipedrive_lead_id: id,
  lead_title: `Project ${id}`,
  customer_org_name: 'Acme General Contractors',
  customer_matched_on: 'org_label',
  person_name: 'Alex Rivera',
  person_email: 'alex@acmegc.example',
  project_stage: 'AGC',
  start_date: '2027-01-11',
  lead_score: 115,
  ...extra,
});

describe('customerManualDigestConfig & loadCustomerManualConfig', () => {
  it('stays strictly OFF by default and defaults sender to admin@proswppp.co', () => {
    const cfg = customerManualDigestConfig({});
    expect(cfg.enabled).toBe(false);
    expect(cfg.recipient).toBeNull();
    expect(cfg.sender).toBe('admin@proswppp.co');
    expect(cfg.pipedriveFilterUrl).toBeNull();
  });

  it('rejects non-Pipedrive filter URLs and non-@proswppp.co senders', () => {
    const cfg = customerManualDigestConfig({
      SDR_CUSTOMER_MANUAL_DIGEST_ENABLED: 'true',
      SDR_CUSTOMER_MANUAL_DIGEST_RECIPIENT: 'dc@proswppp.com',
      SDR_CUSTOMER_MANUAL_DIGEST_SENDER: 'someone@gmail.com',
      SDR_CUSTOMER_MANUAL_PIPEDRIVE_FILTER_URL: 'https://evil.example.com/phish',
    });
    expect(cfg.enabled).toBe(true);
    expect(cfg.sender).toBe('admin@proswppp.co');
    expect(cfg.pipedriveFilterUrl).toBeNull();
  });

  it('reads sdr_settings toggle and respects env false as a hard kill switch', async () => {
    const pool = {
      query: vi.fn(async () => ({
        rows: [{
          customer_manual_digest_enabled: true,
          customer_manual_digest_recipient: 'dc@proswppp.com',
          customer_manual_digest_sender: 'dc@proswppp.co',
          customer_manual_pipedrive_filter_url: 'https://proswpppllc.pipedrive.com/leads/inbox',
        }],
      })),
    };
    const active = await loadCustomerManualConfig(pool, {});
    expect(active.enabled).toBe(true);
    expect(active.recipient).toBe('dc@proswppp.com');
    expect(active.sender).toBe('dc@proswppp.co');
    expect(active.pipedriveFilterUrl).toBe('https://proswpppllc.pipedrive.com/leads/inbox');

    const killed = await loadCustomerManualConfig(pool, { SDR_CUSTOMER_MANUAL_DIGEST_ENABLED: 'false' });
    expect(killed.enabled).toBe(false);
  });
});

describe('createCustomerManualNotifier', () => {
  it('sends from admin@proswppp.co by default and falls back to dc@proswppp.co on pre-send token failure', async () => {
    const sendMail = vi.fn(async () => ({ id: 'gmail-99' }));
    const getToken = vi.fn(async (mailbox) => {
      if (mailbox === 'admin@proswppp.co') throw new Error('admin disconnected');
      return `tok-${mailbox}`;
    });
    const notify = createCustomerManualNotifier({ gmail: { sendMail }, getToken });
    const receipt = await notify({
      to: 'dc@proswppp.com',
      subject: 'Test',
      bodyText: 'Hi',
      bodyHtml: '<p>Hi</p>',
      messageId: '<m1@proswppp.co>',
    });
    expect(receipt).toEqual({ id: 'gmail-99', sender: 'dc@proswppp.co' });
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail).toHaveBeenCalledWith('tok-dc@proswppp.co', expect.objectContaining({
      from: 'dc@proswppp.co',
      to: 'dc@proswppp.com',
    }));
  });

  it('never retries a timeout or 5xx error so it can never double-send', async () => {
    const sendMail = vi.fn(async () => {
      throw Object.assign(new Error('Gateway timeout'), { status: 504 });
    });
    const getToken = vi.fn(async (mailbox) => `tok-${mailbox}`);
    const notify = createCustomerManualNotifier({ gmail: { sendMail }, getToken });
    await expect(
      notify({ to: 'dc@proswppp.com', subject: 'Test', bodyText: 'Hi' }),
    ).rejects.toThrow('Gateway timeout');
    expect(sendMail).toHaveBeenCalledTimes(1);
  });
});

describe('buildCustomerManualDigestEmail (Derek attention-friendly formatting)', () => {
  it('clarifies .co skips current customers, uses plain words, escapes HTML, caps cards, and links to Pipedrive', () => {
    const leads = Array.from({ length: 10 }, (_, idx) =>
      sampleLead(`lead-${idx + 1}`, {
        lead_title: idx === 0 ? 'Oak Creek Bank <North> & Plaza' : `Job ${idx + 1}`,
        project_stage: idx === 0 ? 'AGC' : idx === 1 ? 'LBA' : 'PB',
        location: idx === 0 ? 'Dallas, TX' : null,
      }),
    );
    const out = buildCustomerManualDigestEmail({
      leads,
      totalCount: 12,
      importLabel: 'December project list',
      pipedriveFilterUrl: 'https://proswpppllc.pipedrive.com/leads/inbox',
      maxCards: 8,
      isTest: false,
    });
    expect(out.subject).toBe('12 current customers have new jobs for you');
    expect(out.shownCount).toBe(8);
    expect(out.remainingCount).toBe(4);
    expect(out.bodyText).toContain('our .co email system will not reach out to them because they are already your customers');
    expect(out.bodyText).toContain('email them yourself from your .com inbox');
    expect(out.bodyText).toContain('Dallas, TX');
    expect(out.bodyHtml).toContain('Oak Creek Bank &lt;North&gt; &amp; Plaza');
    expect(out.bodyHtml).toContain('https://proswpppllc.pipedrive.com/leads/inbox/lead-1');
    expect(out.bodyHtml).toContain('Open list in Pipedrive');
    expect(out.bodyHtml).toContain('+ 4 more jobs waiting');
    // Plain English only — no internal acronyms or technical jargon in the visible copy.
    for (const jargon of ['CMD', 'CRM', 'suppression', 'auto-outreach', 'LBA', 'AGC']) {
      expect(out.bodyText).not.toContain(jargon);
    }
    expect(plainStageLabel('AGC')).toBe('Awarded GC');
    expect(plainStageLabel('LBA')).toBe('Low bidder');
    expect(plainStageLabel('PB')).toBe('Bidding now');
    expect(formatShortDate('2027-01-11')).toBe('Jan 11');
    expect(formatShortDate('12/28/2026')).toBe('Dec 28');
  });

  it('adds a clear test banner when isTest is true', () => {
    const out = buildCustomerManualDigestEmail({ leads: [sampleLead('a1')], totalCount: 1, isTest: true });
    expect(out.subject).toBe('[TEST] 1 current customer has a new job for you');
    expect(out.bodyHtml).toContain('TEST PREVIEW ONLY');
    expect(out.bodyText).toContain('[TEST EMAIL — NOT SENT TO DEREK]');
  });

  it('deduplicates repeated project cards and simplifies "- Estimator" contact labels', () => {
    const dup1 = sampleLead('d1', {
      lead_title: 'Riverbend Utility Rehab',
      customer_org_name: 'Northstar Pipe & Civil',
      person_name: 'Northstar Pipe & Civil, LLC - Estimator',
    });
    const dup2 = sampleLead('d2', {
      lead_title: 'Riverbend Utility Rehab',
      customer_org_name: 'Northstar Pipe & Civil',
      person_name: 'Northstar Pipe & Civil, LLC - Estimator',
    });
    const out = buildCustomerManualDigestEmail({ leads: [dup1, dup2], totalCount: 1, isTest: false });
    expect(out.shownCount).toBe(1);
    expect(out.bodyText).toContain('Northstar Pipe & Civil  ·  Estimating team');
    expect(out.bodyText).not.toContain('Northstar Pipe & Civil, LLC - Estimator');
  });
});

describe('runCustomerManualDigest guards', () => {
  it('never sends when disabled', async () => {
    const notify = vi.fn();
    const pool = { query: vi.fn() };
    const res = await runCustomerManualDigest(pool, { notify, recipient: 'dc@proswppp.com', companyId: '1', enabled: false });
    expect(res).toEqual({ skipped: 'disabled', sent: 0, count: 0 });
    expect(notify).not.toHaveBeenCalled();
    expect(pool.query).not.toHaveBeenCalled();
  });

  it('never sends an empty email when there are no new untouched customer leads', async () => {
    const notify = vi.fn();
    const pool = { query: vi.fn(async () => ({ rows: [] })) };
    const res = await runCustomerManualDigest(pool, { notify, recipient: 'dc@proswppp.com', companyId: '1', enabled: true });
    expect(res).toEqual({ skipped: 'no_new_customers', sent: 0, count: 0 });
    expect(notify).not.toHaveBeenCalled();
  });

  it('claims leads before sending and records sent receipt', async () => {
    const notify = vi.fn(async () => ({ id: 'gmail-msg-1', sender: 'admin@proswppp.co' }));
    const calls = [];
    const pool = {
      query: vi.fn(async (sql, params) => {
        calls.push({ sql, params });
        if (sql.includes('FROM sdr_lead_state')) return { rows: [{ ...sampleLead('l-1'), _total: 1 }] };
        if (sql.includes('INSERT INTO sdr_customer_manual_notices')) return { rows: [{ id: 99 }] };
        if (sql.includes('UPDATE sdr_customer_manual_notices')) return { rows: [] };
        return { rows: [] };
      }),
    };
    const res = await runCustomerManualDigest(pool, { notify, recipient: 'dc@proswppp.com', companyId: '1', enabled: true });
    expect(res.sent).toBe(1);
    expect(res.sender).toBe('admin@proswppp.co');
    expect(res.providerId).toBe('gmail-msg-1');
    expect(notify).toHaveBeenCalledTimes(1);
    expect(calls.some(c => c.sql.includes('INSERT INTO sdr_customer_manual_notices'))).toBe(true);
    expect(calls.some(c => c.sql.includes('SET state = $2'))).toBe(true);
  });
});

describe('runPostImportCustomerDigest (future project_list imports only)', () => {
  const customerIndex = {
    orgIds: new Set(['1186']),
    orgNames: new Map([['1186', 'Acme General Contractors']]),
    keys: new Set(['acme general contractors']),
  };

  it('skips when disabled in sdr_settings', async () => {
    const notify = vi.fn();
    const pool = {
      query: vi.fn(async () => ({
        rows: [{ customer_manual_digest_enabled: false }],
      })),
    };
    const res = await runPostImportCustomerDigest(pool, 'job-1', {
      notify,
      companyId: '13105180',
      env: {},
      refreshIndex: vi.fn(),
    });
    expect(res).toEqual({ skipped: 'disabled', sent: 0, count: 0 });
    expect(notify).not.toHaveBeenCalled();
  });

  it('skips bid_sheet uploads and unfinished jobs', async () => {
    const notify = vi.fn();
    const makePool = (job) => ({
      query: vi.fn(async (sql) => {
        if (sql.includes('FROM sdr_settings')) return { rows: [{ customer_manual_digest_enabled: true }] };
        if (sql.includes('FROM lead_import_jobs')) return { rows: [job] };
        return { rows: [] };
      }),
    });

    const bidRes = await runPostImportCustomerDigest(
      makePool({ id: 'j-bid', filename: 'bids.csv', kind: 'bid_sheet', status: 'done' }),
      'j-bid',
      { notify, companyId: '13105180', env: {}, refreshIndex: vi.fn() },
    );
    expect(bidRes).toEqual({ skipped: 'not_project_list', sent: 0, count: 0 });

    const pendingRes = await runPostImportCustomerDigest(
      makePool({ id: 'j-run', filename: 'jan.csv', kind: 'project_list', status: 'uploading' }),
      'j-run',
      { notify, companyId: '13105180', env: {}, refreshIndex: vi.fn() },
    );
    expect(pendingRes).toEqual({ skipped: 'job_not_done', sent: 0, count: 0 });
    expect(notify).not.toHaveBeenCalled();
  });

  it('matches only uploaded customer rows of that job, prefers Raw Project Title, skips already-emailed leads, and claims before send', async () => {
    const notify = vi.fn(async () => ({ id: 'gmail-post-1', sender: 'admin@proswppp.co' }));
    const pool = {
      query: vi.fn(async (sql) => {
        if (sql.includes('FROM sdr_settings')) {
          return {
            rows: [{
              customer_manual_digest_enabled: true,
              customer_manual_digest_recipient: 'dc@proswppp.com',
              customer_manual_digest_sender: 'admin@proswppp.co',
              customer_manual_pipedrive_filter_url: null,
            }],
          };
        }
        if (sql.includes('FROM lead_import_jobs')) {
          return { rows: [{ id: 'job-jan', filename: 'Jan2027_Projects.csv', kind: 'project_list', status: 'done' }] };
        }
        if (sql.includes('FROM lead_import_rows')) {
          return {
            rows: [
              // Customer match (should be included with full Raw Project Title)
              {
                pipedrive_lead_id: 'lead-cust-1',
                cleaned_data: {
                  'Raw Project Title': 'Cedar Ridge Medical Center Phase 2',
                  'Project Title': 'Cdr Rdg Med Ctr Ph 2',
                  'Winning Bidder': 'Acme General Contractors, LP',
                  Name: 'Alex Rivera',
                  Email: 'alex@acmegc.example',
                  Stage: 'AGC',
                  Start: '02/15/2027',
                  'City + State': 'Austin, TX',
                  'Project Value': '$4,500,000',
                },
                raw_data: {},
                outreach_status: 'clear',
                last_outgoing_mail_time: null,
                lead_score: 120,
              },
              // Customer already emailed manually -> must skip
              {
                pipedrive_lead_id: 'lead-cust-emailed',
                cleaned_data: {
                  'Raw Project Title': 'Already Contacted Job',
                  'Winning Bidder': 'Acme General Contractors',
                  Stage: 'AGC',
                },
                raw_data: {},
                outreach_status: 'contacted',
                last_outgoing_mail_time: '2026-12-23T12:00:00Z',
                lead_score: 110,
              },
              // Non-customer prospect -> must skip
              {
                pipedrive_lead_id: 'lead-prospect',
                cleaned_data: {
                  'Raw Project Title': 'Cold Prospect Retail',
                  'Winning Bidder': 'Brand New Builders LLC',
                  Stage: 'AGC',
                },
                raw_data: {},
                outreach_status: 'clear',
                last_outgoing_mail_time: null,
                lead_score: 130,
              },
            ],
          };
        }
        if (sql.includes('INSERT INTO sdr_customer_manual_notices')) return { rows: [{ id: 501 }] };
        return { rows: [] };
      }),
    };

    const res = await runPostImportCustomerDigest(pool, 'job-jan', {
      notify,
      companyId: '13105180',
      env: {},
      refreshIndex: vi.fn(async () => customerIndex),
    });

    expect(res.sent).toBe(1);
    expect(res.count).toBe(1);
    expect(res.sender).toBe('admin@proswppp.co');
    expect(res.to).toBe('dc@proswppp.com');
    expect(notify).toHaveBeenCalledTimes(1);
    const sentMsg = notify.mock.calls[0][0];
    expect(sentMsg.subject).toBe('1 current customer has a new job for you');
    expect(sentMsg.bodyText).toContain('Cedar Ridge Medical Center Phase 2');
    expect(sentMsg.bodyText).toContain('Austin, TX');
    expect(sentMsg.bodyText).toContain('Starts Feb 15');
    expect(sentMsg.bodyText).toContain('our .co email system will not reach out to them');
    expect(sentMsg.bodyText).not.toContain('Already Contacted Job');
    expect(sentMsg.bodyText).not.toContain('Cold Prospect Retail');
  });
});

describe('sendCustomerManualTestEmail safety rails', () => {
  it('blocks @proswppp.com and @proswppp.co recipients by default', async () => {
    expect(isTeamEmail('dc@proswppp.com')).toBe(true);
    expect(isTeamEmail('dc@proswppp.co')).toBe(true);
    expect(isTeamEmail('reviewer@example.com')).toBe(false);
    const notify = vi.fn();
    const pool = { query: vi.fn() };
    await expect(
      sendCustomerManualTestEmail(pool, { notify, to: 'dc@proswppp.com', companyId: '1' }),
    ).rejects.toMatchObject({ status: 403, code: 'team_recipient_blocked' });
    expect(notify).not.toHaveBeenCalled();
    expect(pool.query).not.toHaveBeenCalled();
  });

  it('sends a [TEST] email to an external test address without touching sdr_customer_manual_notices', async () => {
    const notify = vi.fn(async () => ({ id: 'test-msg-1', sender: 'admin@proswppp.co' }));
    const queries = [];
    const pool = {
      query: vi.fn(async sql => {
        queries.push(sql);
        return { rows: [{ ...sampleLead('l-9'), _total: 1 }] };
      }),
    };
    const res = await sendCustomerManualTestEmail(pool, { notify, to: 'reviewer@example.com', companyId: '1' });
    expect(res.ok).toBe(true);
    expect(res.to).toBe('reviewer@example.com');
    expect(res.sender).toBe('admin@proswppp.co');
    expect(res.subject).toMatch(/^\[TEST\]/);
    expect(queries.some(sql => sql.includes('sdr_customer_manual_notices'))).toBe(false);
  });
});

describe('registerSdrCustomerManualRoutes', () => {
  const makeApp = () => {
    const routes = new Map();
    const app = {
      get: (p, fn) => routes.set(`GET ${p}`, fn),
      post: (p, fn) => routes.set(`POST ${p}`, fn),
    };
    const invoke = async (key, { user = null, query = {}, body = {} } = {}) => {
      let statusCode = 200;
      let payload;
      const res = {
        set: () => res,
        status: code => { statusCode = code; return res; },
        json: data => { payload = data; return res; },
      };
      await routes.get(key)({ sdrUser: user, query, body }, res);
      return { status: statusCode, body: payload };
    };
    return { app, invoke };
  };

  it('enforces auth on pending and admin-only on preview and send-test', async () => {
    const { app, invoke } = makeApp();
    const pool = {
      query: vi.fn(async (sql) => {
        if (sql.includes('FROM sdr_settings')) return { rows: [{ customer_manual_digest_enabled: false }] };
        return { rows: [{ ...sampleLead('l-1'), _total: 1 }] };
      }),
    };
    registerSdrCustomerManualRoutes(app, { pool, notify: vi.fn(async () => ({ id: 'm1', sender: 'admin@proswppp.co' })) });

    expect((await invoke('GET /api/sdr/customer-manual/pending')).status).toBe(401);
    expect((await invoke('GET /api/sdr/customer-manual/preview', { user: { sub: '1', role: 'rep' } })).status).toBe(403);
    expect((await invoke('POST /api/sdr/customer-manual/send-test', { user: { sub: '1', role: 'rep' }, body: { to: 'reviewer@example.com' } })).status).toBe(403);

    const preview = await invoke('GET /api/sdr/customer-manual/preview', { user: { sub: '1', role: 'admin' } });
    expect(preview.status).toBe(200);
    expect(preview.body.enabled).toBe(false);
    expect(preview.body.sender).toBe('admin@proswppp.co');
    expect(preview.body.bodyHtml).toContain('TEST PREVIEW ONLY');

    const blocked = await invoke('POST /api/sdr/customer-manual/send-test', {
      user: { sub: '1', role: 'admin' },
      body: { to: 'dc@proswppp.com' },
    });
    expect(blocked.status).toBe(403);
  });
});

describe('refreshLeadCustomerFlags', () => {
  it('flags existing-customer leads across duplicate org names using customerMatch', async () => {
    const updates = [];
    const pool = {
      query: vi.fn(async (_sql, params) => {
        updates.push(params);
        return { rowCount: 1 };
      }),
    };
    const index = {
      orgIds: new Set(['1186']),
      orgNames: new Map([['1186', 'Acme General Contractors'], ['9999', 'Acme General Contractors, LP'], ['500', 'Cold Prospect LLC']]),
      keys: new Set(['acme general contractors']),
    };
    const res = await refreshLeadCustomerFlags(
      pool,
      [
        { id: 'lead-direct', organization_id: 1186, label_ids: [] },
        { id: 'lead-dup', organization_id: 9999, label_ids: [] },
        { id: 'lead-cold', organization_id: 500, label_ids: [] },
      ],
      { index },
    );
    expect(res).toEqual({ checked: 3, customers: 2 });
    expect(updates[0]).toEqual(['lead-direct', true, 'org_label', 'Acme General Contractors']);
    expect(updates[1]).toEqual(['lead-dup', true, 'company_name', 'Acme General Contractors, LP']);
    expect(updates[2]).toEqual(['lead-cold', false, null, 'Cold Prospect LLC']);
  });
});
