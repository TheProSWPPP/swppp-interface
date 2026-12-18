import { assertOutsideBrevo } from './campaignSpacing.js';
import { bidInviteSentToday } from './bidInviteCounts.js';
import { dailyCap, mailboxBounceHealth } from './sendRamp.js';

// Reserve new starts until their first message is recorded. Match by recipient and
// campaign within a mailbox. A follow-up never consumes a first-message reservation.
// next_send_at is Apollo's latest known next step, including steps due earlier
// today that have not yet been reconciled. Use local midnight on both sides of DST.
export async function mailboxUsage(db, mailboxId, at = new Date()) {
  const {
    rows: [usage],
  } = await db.query(
    `
    WITH day AS (SELECT ($2::timestamptz AT TIME ZONE 'America/Chicago')::date AS d),
    bounds AS (SELECT d::timestamp AT TIME ZONE 'America/Chicago' AS start_at,
                      (d+1)::timestamp AT TIME ZONE 'America/Chicago' AS end_at FROM day),
    entries AS (
      SELECT lower(trim(d.contact_email_snapshot)) addr, s.apollo_sequence_id::text campaign,
             (s.sent_at >= start_at AND s.sent_at < end_at) AS started,
             (s.status IN ('enrolled','sent') AND s.next_send_at >= start_at AND s.next_send_at < end_at
               AND (s.sent_at < start_at OR s.step_status='sent' OR coalesce(s.current_step,0)>1)) AS due,
             false AS delivered, false AS followup
      FROM sdr_sends s LEFT JOIN sdr_drafts d ON s.draft_id=d.id CROSS JOIN bounds
      WHERE s.mailbox_id=$1 AND ((s.sent_at>=start_at AND s.sent_at<end_at)
        OR (s.next_send_at>=start_at AND s.next_send_at<end_at))
      UNION ALL
      SELECT lower(trim(coalesce(d.email,e.email))), s.apollo_sequence_id::text,true,false,false,false
      FROM permit_sends s LEFT JOIN permit_drafts d ON d.id=s.draft_id
      LEFT JOIN permit_operator_email e ON e.operator_key=s.operator_key CROSS JOIN bounds
      WHERE s.mailbox_id=$1 AND s.sent_at>=start_at AND s.sent_at<end_at
      UNION ALL
      SELECT lower(trim(f.prospect_email)),f.campaign_id::text,false,false,true,coalesce(f.sequence_step,0)<>1
      FROM sdr_message_facts f JOIN sdr_mailboxes m ON lower(m.email)=lower(f.mailbox_email) CROSS JOIN bounds
      WHERE m.id=$1 AND f.direction='out' AND f.provider='apollo' AND f.provider_status='completed'
        AND f.occurred_at>=start_at AND f.occurred_at<end_at
    ), per_recipient AS (
      SELECT count(*) FILTER(WHERE started) starts,count(*) FILTER(WHERE due) scheduled,
             count(*) FILTER(WHERE delivered AND NOT followup) first_steps,
             count(*) FILTER(WHERE followup) followups
      FROM entries GROUP BY addr,campaign
    )
    SELECT coalesce(sum(greatest(starts,first_steps)+followups+scheduled),0)::int used,
           coalesce(sum(scheduled),0)::int scheduled,coalesce(sum(followups),0)::int followups
    FROM per_recipient`,
    [mailboxId, at],
  );
  const bids = await bidInviteSentToday(db, mailboxId, at);
  return { ...usage, bids, used: usage.used + bids };
}

// Called on the dedicated provider-lock connection. The lock lasts through
// the send ledger write and is released by withProviderContactLock's finally.
export async function lockMailboxBudget(client, mailboxId, { permit = false, emails } = {}) {
  const [{ locked }] = (
    await client.query('SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS locked', [
      'mailbox-budget:' + mailboxId,
    ])
  ).rows;
  const full = () =>
    Object.assign(new Error('Mailbox capacity is reserved. Try again later.'), {
      code: 'daily_cap_reached',
      status: 429,
      preserveDraft: true,
    });
  if (!locked) throw full();
  if (emails) {
    // Brevo preflight reads the ledger under the exclusive side of this lock.
    const {
      rows: [r],
    } = await client.query("SELECT pg_try_advisory_lock_shared(hashtextextended('brevo-spacing',0)) AS locked");
    if (!r.locked) throw full();
    await assertOutsideBrevo(client, emails, { fresh: true });
  }
  const {
    rows: [mb],
  } = await client.query('SELECT * FROM sdr_mailboxes WHERE id=$1 AND active', [mailboxId]);
  if (!mb || (permit && !mb.permit_enabled)) throw full();
  const health = (await mailboxBounceHealth(client, { mailboxId })).get(mailboxId);
  const limit = dailyCap(mb.warmup_started_at, { target: mb.daily_send_limit, health });
  if ((await mailboxUsage(client, mailboxId)).used >= limit) throw full();
  if (permit) {
    const {
      rows: [r],
    } = await client.query(
      `SELECT count(*)::int n FROM permit_sends WHERE mailbox_id=$1
      AND (sent_at AT TIME ZONE 'America/Chicago')::date=(now() AT TIME ZONE 'America/Chicago')::date`,
      [mailboxId],
    );
    if (r.n >= permitLimit(mb)) throw full();
  }
}

export function permitLimit(mb) {
  return mb.permit_daily_cap ?? Math.max(1, Math.ceil((mb.daily_send_limit || 25) * 0.2));
}
