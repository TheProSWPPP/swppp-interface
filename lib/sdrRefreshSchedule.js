// A restart must not replay a recent CRM pass (which can switch sequences)
// or rebuild the sales snapshot. Resume the remaining six-hour interval.
export const refreshInterval = 6 * 60 * 60 * 1000;

export async function scheduleRefresh(pool, job, work, timers = globalThis) {
  const scope = job === 'orders' ? 'company' : 'account';
  let delay = 30_000;
  try {
    const { rows } = await pool.query(
      `SELECT EXTRACT(epoch FROM (now() - max(started_at))) * 1000 AS age_ms
         FROM sdr_job_runs WHERE job=$1 AND scope=$2 AND status='complete'`,
      [job, scope],
    );
    const age = rows[0]?.age_ms;
    if (age != null && Number.isFinite(Number(age))) {
      delay = Math.max(delay, refreshInterval - Math.max(0, Math.floor(Number(age))));
    }
  } catch (error) {
    // Older installs without reporting keep the original schedule.
    if (error.code !== '42P01') {
      console.warn('[refresh] checkpoint unavailable, skipping startup pass', job);
      delay = refreshInterval;
    }
  }
  timers.setTimeout(() => {
    timers.setInterval(work, refreshInterval);
    work();
  }, delay);
  return delay;
}
