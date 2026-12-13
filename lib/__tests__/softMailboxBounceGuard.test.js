import { describe, it, expect, vi } from "vitest";
import { claimSoftEnrollment } from "../softEnrollmentPacing.js";

function makeClient({ mailboxSent, mailboxBounced }) {
  const now = new Date().toISOString();
  return {
    query: vi.fn(async (sql) => {
      if (sql.includes("pg_advisory_lock")) return { rows: [] };
      if (sql.includes("WITH admissions AS")) return { rows: [{ daily: 0, unsettled: 0 }] };
      if (sql.includes("sdr_apollo_poll_state")) {
        return { rows: [{ complete: true, completed_at: now, reconciled: { "seq-1": true } }] };
      }
      if (sql.includes("FROM sdr_settings")) return { rows: [{ id: 1, soft_verdict_daily_cap: 40 }] };
      if (sql.includes("max(observed_at)")) {
        return { rows: [{ campaign_id: "seq-1", observed_at: now }] };
      }
      if (sql.includes("FROM sdr_reporting_messages")) {
        return { rows: [{ sequence_id: "seq-1", bounced: 1, attempted: 100 }] };
      }
      if (sql.includes("FROM sdr_soft_enrollment_checks") && sql.includes("AS released")) {
        return { rows: [] };
      }
      if (sql.includes("FROM sdr_soft_enrollment_checks") && sql.includes("unsettled")) {
        return { rows: [{ daily: 0, unsettled: 0 }] };
      }
      if (sql.includes("FROM sdr_sends s") && sql.includes("email_bounced")) {
        return { rows: [{ mailbox_id: "mb-pm", sent: String(mailboxSent), bounced: String(mailboxBounced) }] };
      }
      if (sql.includes("FROM sdr_drafts") || sql.includes("FROM sdr_sends s JOIN sdr_drafts")) {
        return { rows: [{ n: 0 }] };
      }
      if (sql.includes("INSERT INTO sdr_soft_enrollment_checks")) {
        return { rows: [{ draft_id: "d1", draft_revision: 1 }] };
      }
      return { rows: [{ daily: 0, unsettled: 0 }] };
    }),
  };
}

describe("claimSoftEnrollment per-mailbox bounce guard", () => {
  const draft = {
    id: "d1",
    revision: 1,
    apollo_sequence_id: "seq-1",
    contact_email_snapshot: "catchall@example.com",
    assigned_mailbox_id: "mb-pm",
  };

  it("holds uncertain (soft) enrollment when the assigned mailbox is at or above 4% 14-day bounce rate", async () => {
    const client = makeClient({ mailboxSent: 57, mailboxBounced: 3 }); // 5.26%, like pm@proswppp.co
    await expect(claimSoftEnrollment(client, draft)).rejects.toMatchObject({
      code: "soft_bounce_guard",
      status: 409,
      preserveDraft: true,
      message: expect.stringContaining("this mailbox cools below the 4% bounce guard"),
    });
  });

  it("allows uncertain (soft) enrollment when the assigned mailbox bounce rate is below 4%", async () => {
    const client = makeClient({ mailboxSent: 91, mailboxBounced: 1 }); // 1.1%, like mh@proswppp.co
    await expect(claimSoftEnrollment(client, draft)).resolves.toMatchObject({ draft_id: "d1" });
  });
});
