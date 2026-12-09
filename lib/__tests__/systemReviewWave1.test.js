import { describe, it, expect, vi } from 'vitest';
import { mergeProjectPatch, stripGenerationMetadata } from '../projectGenerationResults.js';
import { registerSdrReplyActionBacklogRoutes } from '../sdrReplyActionBacklogRoutes.js';
import { sendMail, sendReply } from '../gmailInbox.js';
import { createReplyActionClients } from '../inboxReplyWatch.js';

describe('Wave 1 system review regression tests', () => {
  it('excludes planAnalysis* server fields from user patches and CAS checks', () => {
    const serverRow = {
      id: '1',
      projectName: 'Site A',
      landDisturbanceArea: '',
      planAnalysisSummary: 'Server persisted summary',
      planAnalysisDate: '2026-12-09T20:00:00.000Z',
      planAnalysisRaw: { estimatedDisturbedArea: { value: '2.5' } },
    };
    const stripped = stripGenerationMetadata({
      landDisturbanceArea: 2.5,
      planAnalysisSummary: 'Client echo',
      planAnalysisDate: '2026-12-09T20:00:01.000Z',
      planAnalysisRaw: { stale: true },
    });
    expect(stripped).toEqual({ landDisturbanceArea: 2.5 });
    const merged = mergeProjectPatch(
      serverRow,
      { landDisturbanceArea: 2.5, planAnalysisSummary: 'Client echo', planAnalysisDate: 'x', planAnalysisRaw: {} },
      { landDisturbanceArea: '', planAnalysisSummary: null, planAnalysisDate: null, planAnalysisRaw: null },
    );
    expect(merged.landDisturbanceArea).toBe(2.5);
    expect(merged.planAnalysisSummary).toBe('Server persisted summary');
  });

  it('strips CR/LF characters from MIME headers in gmailInbox', async () => {
    const originalFetch = globalThis.fetch;
    const sent = [];
    globalThis.fetch = vi.fn(async (_url, init) => {
      sent.push(JSON.parse(init.body));
      return { ok: true, json: async () => ({ id: 'm1', threadId: 't1' }) };
    });
    try {
      await sendMail('tok', {
        from: 'rep@proswppp.co\r\nX-Injected: yes',
        to: 'buyer@example.com\r\nBcc: evil@example.com',
        subject: 'Hello\r\nBcc: evil2@example.com',
        inReplyTo: '<a@b>\r\nX-Bad: 1',
        references: '<a@b>\nX-Bad: 2',
        bodyText: 'Body',
      });
      await sendReply('tok', {
        threadId: 't1',
        from: 'rep@proswppp.co\r\nX-Bad: 1',
        to: 'buyer@example.com',
        subject: 'Test\r\nBcc: evil@example.com',
        bodyText: 'Reply',
      });
      for (const req of sent) {
        const mime = Buffer.from(req.raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
        const head = mime.split('\r\n\r\n')[0];
        expect(head).not.toMatch(/^Bcc:\s*evil/mi);
        expect(head).not.toMatch(/^X-Injected:/mi);
        expect(head).not.toMatch(/^X-Bad:/mi);
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('supports kind/limit/offset filtering on /api/sdr/health/reply-actions while rejecting unknown params', async () => {
    const admin = { sub: '00000000-0000-0000-0000-000000000001', role: 'admin' };
    let seen = null;
    const routes = [];
    registerSdrReplyActionBacklogRoutes(
      { get: (p, h) => routes.push({ p, h }) },
      { pool: {}, companyId: '42', resolveVisibleMailboxes: async () => [], read: async (_p, input) => { seen = input; return { ok: true }; } },
    );
    const call = async (query) => {
      const res = { code: 200, set() { return this; }, status(v) { this.code = v; return this; }, json(v) { this.body = v; return this; } };
      await routes[0].h({ sdrUser: admin, query }, res);
      return res;
    };
    expect((await call({ kind: 'stop_sequence', limit: '25', offset: '10' })).code).toBe(200);
    expect(seen).toMatchObject({ kind: 'stop_sequence', limit: 25, offset: 10 });
    expect((await call({ kind: 'bogus' })).code).toBe(400);
    expect((await call({ limit: '500' })).code).toBe(400);
    expect((await call({ unknownParam: '1' })).code).toBe(400);
  });

  it('keeps transient Gmail errors retryable in reply-action freshThread while marking 404/invalid_grant permanent', async () => {
    const clients429 = createReplyActionClients({
      pool: { query: async () => ({ rows: [] }) },
      gmail: { getThread: async () => { throw Object.assign(new Error('Rate Limit Exceeded'), { status: 429 }); } },
      getToken: async () => 'tok',
      apollo: {},
      pipedrive: {},
    });
    let err429;
    try {
      await clients429.stop_sequence.execute({
        id: 'a1',
        payload: { mailbox: 'dc@proswppp.co', threadId: 't1', sourceMessageId: 'm1', leadId: 'l1' },
      });
    } catch (e) { err429 = e; }
    expect(err429).toBeTruthy();
    expect(err429.permanent).not.toBe(true);

    const clients404 = createReplyActionClients({
      pool: { query: async () => ({ rows: [] }) },
      gmail: { getThread: async () => { throw Object.assign(new Error('Requested entity was not found'), { status: 404 }); } },
      getToken: async () => 'tok',
      apollo: {},
      pipedrive: {},
    });
    let err404;
    try {
      await clients404.stop_sequence.execute({
        id: 'a2',
        payload: { mailbox: 'dc@proswppp.co', threadId: 't1', sourceMessageId: 'm1', leadId: 'l1' },
      });
    } catch (e) { err404 = e; }
    expect(err404).toMatchObject({ permanent: true, replyContextReason: 'reply_context_unavailable' });
  });
});
