// Automatic outreach to catch-all / unknown ("soft") addresses, with independent safeguards.
//
// Ivan, 2026-10-27: people on a bid list are usually real, so automation also emails a soft
// verdict; only confident-bad addresses stay blocked (invalid, disposable, spamtrap, abuse,
// do_not_mail, an earlier bounce or spam block, a value that is not an address).
//
// Soft addresses bounced at 8.3% against 3.4% for valid ones, and Apollo pauses a sequence on
// its own when its bounce rate climbs (SWPPP - PB at 8.03% on 2026-09-16, LBA at 6.5% on
// 2026-10-10), which stopped every send in it for weeks. So:
//   - at most sdr_settings.soft_verdict_daily_cap soft enrollments a day (default 40), valid
//     addresses first and never counted against it;
//   - no soft enrollment into a sequence whose last-7-day bounce rate (Apollo bounces over
//     attempted sends, from sdr_reporting_messages) is 4% or more, until it drops back.

// Unconfirmed first contacts in these campaigns have repeatedly bounced, even
// while verified recipients and follow-ups keep the aggregate rate low.
export const CONFIRMED_ONLY_TRIGGERS = ['PB','LBA'];
export function requiresConfirmedAddress(draft, env = process.env) {
  const trigger = String(draft.trigger_type || '').trim().toUpperCase();
  const sequence = String(draft.apollo_sequence_id || '').trim();
  return CONFIRMED_ONLY_TRIGGERS.some(key => trigger === key ||
    (sequence && sequence === env[`APOLLO_SEQ_${key}`]?.trim()));
}

export const DEFAULT_SOFT_DAILY_CAP = 40;
export const BOUNCE_GUARD_RATE = 0.04;
export const BOUNCE_GUARD_DAYS = 7;
// Raw values a soft verdict is stored under (canonicalVerdict in lib/emailVerify.js).
export const SOFT_VERDICT_VALUES = ['soft', 'catchall', 'catch_all', 'catch-all', 'unknown'];
export const VALID_VERDICT_VALUES = ['ok', 'valid'];

export function softDailyCap(settings) {
  const cap = Number(settings?.soft_verdict_daily_cap);
  return Number.isInteger(cap) && cap >= 0 ? cap : DEFAULT_SOFT_DAILY_CAP;
}

// Start of the current America/Chicago day, as SQL (the business day the send ramp counts in).
const CHICAGO_DAY_START = "(date_trunc('day', NOW() AT TIME ZONE 'America/Chicago') AT TIME ZONE 'America/Chicago')";

// Per-sequence bounce rate over the last BOUNCE_GUARD_DAYS. An attempted send is a completed
// Apollo message or one that bounced or was spam-blocked after an attempt (a pre-send refusal
// carries no occurred_at and is not an attempt).
export async function sequenceBounceRates(db, { days = BOUNCE_GUARD_DAYS, threshold = BOUNCE_GUARD_RATE } = {}) {
  const { rows } = await db.query(
    `SELECT campaign_id AS sequence_id,
            count(*) FILTER (WHERE bounce IS TRUE)::int AS bounced,
            count(*)::int AS attempted
       FROM sdr_reporting_messages
      WHERE provider = 'apollo' AND direction = 'out' AND campaign_id IS NOT NULL
        AND occurred_at <= NOW() AND occurred_at > NOW() - make_interval(days => $1::int)
        AND (provider_status = 'completed' OR bounce IS TRUE OR spam_blocked IS TRUE)
      GROUP BY campaign_id`,
    [days],
  );
  return rows.map(r => {
    const rate = r.attempted ? r.bounced / r.attempted : 0;
    return { sequenceId: String(r.sequence_id), bounced: r.bounced, attempted: r.attempted, rate, paused: r.attempted > 0 && rate >= threshold };
  });
}

// Use the latest preceding enrollment per sequence and address. A check at
// enrollment also counts when the original draft had a different verdict.
// Number the filtered facts once and join in bulk. Preserve distinct messages
// even when timestamps coincide, and credit only the last preceding enrollment.
export async function uncertainFirstTouchRates(db) {
  const { rows } = await db.query(`
    WITH first_contacts AS MATERIALIZED (
      SELECT row_number() OVER () AS message_no, campaign_id, bounce, occurred_at,
             lower(btrim(prospect_email)) AS email
        FROM sdr_reporting_messages
       WHERE provider='apollo' AND direction='out' AND sequence_step=1
         AND occurred_at BETWEEN NOW()-interval '30 days' AND NOW()
         AND (provider_status='completed' OR bounce IS TRUE OR spam_blocked IS TRUE)
    ), attributed AS (
      SELECT DISTINCT ON (m.message_no) m.*, d.id, d.metadata->>'email_verdict' AS verdict
        FROM first_contacts m
        JOIN sdr_drafts d ON lower(btrim(d.contact_email_snapshot))=m.email
        JOIN sdr_sends s ON s.draft_id=d.id AND s.apollo_sequence_id=m.campaign_id
                        AND s.created_at<=m.occurred_at
       ORDER BY m.message_no, s.created_at DESC, d.id DESC
    )
    SELECT m.campaign_id AS sequence_id, count(*)::int AS attempted,
           count(*) FILTER (WHERE m.bounce IS TRUE)::int AS bounced
      FROM attributed m
     WHERE m.verdict='soft' OR EXISTS (
       SELECT 1 FROM sdr_soft_enrollment_checks c WHERE c.draft_id=m.id
         AND c.sequence_id=m.campaign_id AND c.recipient_email=m.email
         AND c.checked_at<=m.occurred_at)
     GROUP BY m.campaign_id`);
  return rows.map(({sequence_id,attempted,bounced}) => ({
    sequenceId:String(sequence_id), attempted, bounced, rate:bounced/attempted,
    paused:bounced/attempted >= BOUNCE_GUARD_RATE, cohort:'uncertain_first_touch_30d',
  }));
}

export async function bounceGuardedSequences(db, options) {
  const rates = [...await sequenceBounceRates(db, options), ...await uncertainFirstTouchRates(db)];
  return new Map(rates.filter(r => r.paused).map(r => [r.sequenceId, r]));
}

// A draft was written for a soft address: its metadata says so (since 2026-10-27), or, for an
// older draft, the lead's current verdict for that exact address is soft.
export const softDraft = d => `(${d}.metadata->>'email_verdict' = 'soft' OR (${d}.metadata->>'email_verdict' IS NULL AND EXISTS(
  SELECT 1 FROM sdr_lead_state sv WHERE sv.pipedrive_lead_id = ${d}.pipedrive_lead_id AND sv.email_verified_value = ${d}.contact_email_snapshot
    AND lower(btrim(sv.email_verify_status)) = ANY(ARRAY['${SOFT_VERDICT_VALUES.join("','")}']))))`;

// Soft enrollments Apollo accepted today (the send-time cap).
export async function softEnrolledToday(db) {
  const { rows } = await db.query(
    `SELECT count(*)::int AS n FROM sdr_sends s JOIN sdr_drafts d ON d.id = s.draft_id
      WHERE s.created_at >= ${CHICAGO_DAY_START} AND ${softDraft('d')}`,
  );
  return rows[0]?.n || 0;
}

// Soft drafts automation wrote today that are queued or sent (the drafting cap, so a pass
// never drafts more soft leads than the day can enroll).
export async function softDraftedToday(db) {
  const { rows } = await db.query(
    `SELECT count(*)::int AS n FROM sdr_drafts d
      WHERE d.created_at >= ${CHICAGO_DAY_START} AND d.initiated_by = 'automatic'
        AND d.status IN ('pending','approved','edited','sent') AND ${softDraft('d')}`,
  );
  return rows[0]?.n || 0;
}

// Everything one pass needs to decide on soft leads. When any of it cannot be read (a missing
// table, a failed query), soft leads are not drafted this pass: the brakes must be readable
// before soft sends happen. Valid leads are unaffected.
export async function softGuardState(db, settings) {
  const cap = softDailyCap(settings);
  try {
    const coverage = await softObservationCoverage(db);
    if (!coverage.available) return { available: false, cap, used: null, remaining: 0, bouncing: new Map(), covered: coverage.covered };
    const used = Math.max(await softDraftedToday(db), await softEnrolledToday(db));
    const bouncing = await bounceGuardedSequences(db);
    return { available: true, cap, used, remaining: Math.max(0, cap - used), bouncing, covered: coverage.covered, coverage };
  } catch (error) {
    console.warn(`[soft-verdict] guard unavailable, soft leads skipped this pass: ${error.code || error.message}`);
    return { available: false, cap, used: null, remaining: 0, bouncing: new Map() };
  }
}

// A successful SQL query is not evidence that Apollo was observed. A full sweep must have
// finished within six hours, and this sequence must have fresh outbound observations.
export async function softObservationCoverage(db) {
  const { rows } = await db.query(`SELECT s.engagement_last_full_scan_at > NOW() - interval '6 hours'
      AND s.engagement_last_full_scan_at <= NOW() AS complete,
      s.engagement_last_full_scan_at AS completed_at, p.state->'reconciledSequences' AS reconciled
    FROM sdr_settings s LEFT JOIN sdr_apollo_poll_state p ON p.scope='engagement' WHERE s.id=1`);
  const covered = new Set();
  if (rows[0]?.complete !== true) return { available: false, covered };
  const facts = await db.query(`SELECT campaign_id,max(observed_at) AS observed_at FROM sdr_reporting_messages
    WHERE provider='apollo' AND direction='out' AND observed_at BETWEEN NOW()-interval '1 hour' AND NOW()
    GROUP BY campaign_id`);
  for (const row of facts.rows) if (rows[0].reconciled?.[row.campaign_id] === true) covered.add(String(row.campaign_id));
  return { available: covered.size > 0, covered, completedAt: rows[0].completed_at, observedBySequence: Object.fromEntries(facts.rows.map(r=>[r.campaign_id,r.observed_at])) };
}
