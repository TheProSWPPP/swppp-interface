import { describe, it, expect, vi } from "vitest";
import { pruneOldSdrLogs } from "../sdrLogRetention.js";

describe("pruneOldSdrLogs", () => {
  it("prunes each append-only log table in batches while preserving webhook revisions", async () => {
    const queries = [];
    const pool = {
      query: vi.fn(async (sql, params) => {
        queries.push({ sql, params });
        // Simulate 2 batches on sdr_crm_revisions, 1 partial batch on the rest
        if (sql.includes("sdr_crm_revisions") && queries.filter(q => q.sql.includes("sdr_crm_revisions")).length === 1) {
          return { rowCount: 100 };
        }
        return { rowCount: 12 };
      }),
    };

    const res = await pruneOldSdrLogs(pool, { retentionDays: 45, batchSize: 100, maxBatches: 5 });
    expect(res.retentionDays).toBe(45);
    expect(res.deleted.sdr_crm_revisions).toBe(112);
    expect(res.deleted.sdr_scoring_progress).toBe(12);
    expect(res.deleted.sdr_job_runs).toBe(12);
    expect(res.deleted.sdr_crm_event_inbox).toBe(12);
    expect(res.totalDeleted).toBe(148);

    const revQuery = queries.find(q => q.sql.includes("sdr_crm_revisions"));
    expect(revQuery.sql).toContain("origin = 'reconciliation'");
    const inboxQuery = queries.find(q => q.sql.includes("sdr_crm_event_inbox"));
    expect(inboxQuery.sql).toContain("status = 'done'");
  });

  it("enforces a minimum 14-day retention floor", async () => {
    const pool = { query: vi.fn(async () => ({ rowCount: 0 })) };
    const res = await pruneOldSdrLogs(pool, { retentionDays: 3 });
    expect(res.retentionDays).toBe(14);
  });
});
