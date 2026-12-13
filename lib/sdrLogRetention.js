// Safe batched retention pruning for append-only SDR telemetry/log tables.
// Preserves 100% of CRM webhook revisions (origin = 'webhook'), active snapshots,
// foreign-keyed change intents, and non-done inbox rows.

const PRUNE_SPECS = [
  { table: "sdr_scoring_progress", where: "started_at < NOW() - make_interval(days => $1::int)" },
  { table: "sdr_job_runs", where: "started_at < NOW() - make_interval(days => $1::int)" },
  { table: "sdr_crm_event_inbox", where: "status = 'done' AND received_at < NOW() - make_interval(days => $1::int)" },
  { table: "sdr_crm_revisions", where: "origin = 'reconciliation' AND observed_at < NOW() - make_interval(days => $1::int)" },
];

export async function pruneOldSdrLogs(pool, { retentionDays = 45, batchSize = 20000, maxBatches = 10 } = {}) {
  const days = Math.max(14, Math.floor(Number(retentionDays) || 45));
  const limit = Math.max(100, Math.min(50000, Math.floor(Number(batchSize) || 20000)));
  const rounds = Math.max(1, Math.min(50, Math.floor(Number(maxBatches) || 10)));
  const deleted = {};

  for (const spec of PRUNE_SPECS) {
    let tableTotal = 0;
    for (let i = 0; i < rounds; i++) {
      const result = await pool.query(
        `WITH doomed AS (
           SELECT ctid FROM ${spec.table} WHERE ${spec.where} LIMIT $2::int
         )
         DELETE FROM ${spec.table} t USING doomed d WHERE t.ctid = d.ctid`,
        [days, limit],
      );
      const count = Number(result?.rowCount) || 0;
      tableTotal += count;
      if (count < limit) break;
    }
    deleted[spec.table] = tableTotal;
  }

  return { retentionDays: days, deleted, totalDeleted: Object.values(deleted).reduce((a, b) => a + b, 0) };
}
