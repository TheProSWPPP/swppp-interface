// Project the cleaned rows without calling the sender, importing contacts or modifying review data.
import { parseBidDate, DEFAULT_MIN_BID_DATE } from "./leadCsvNormalize.js";
import { projectShortName } from "./bidProjectShortName.js";
import { planBidLeads } from "./bidInviteCsvPreview.js";
import { e1DueAt, projectKey, BID_START_GRACE_DAYS } from "./bidInvitePlan.js";
import { looksLikeEmail } from "./emailVerify.js";

const reasons = {
  bid_location_review: "Check the location of these similar bids.",
  start_date_passed: `Project started over ${BID_START_GRACE_DAYS} days before the proposed email.`,
  follow_up_after_start_window: `Later emails fall outside the ${BID_START_GRACE_DAYS}-day start window.`,
};

export async function previewImportBids(groups, { now = new Date(), replies = new Set(),
  minBidDate = DEFAULT_MIN_BID_DATE, isCustomerCompany } = {}) {
  const leads = [], projects = new Map();
  const preview = groups.map(group => {
    const replied = group.emails.some(email => replies.has(email));
    const seen = new Set();
    const rows = group.projects.map(p => {
      if (!p.current) return p;
      const bidDate = parseBidDate(p.date);
      const startDate = parseBidDate(p.start);
      const shortName = projectShortName(p.title);
      const row = { ...p, messages: [], startDate };
      const key = projectKey({ title: p.title, bidDate, address: p.address });
      const reason = p.reason || (replied ? "Recent reply. Staff will follow up."
        : !looksLikeEmail(p.email) ? "Check the email address."
        : !bidDate ? "Missing or unreadable bid date."
        : bidDate < minBidDate ? `Bid predates ${minBidDate}.`
        : String(p.start ?? "").trim() && !startDate ? "Check the project start date."
        : !shortName ? "Check the project name."
        : seen.has(key) ? "Already included for this contact." : null);
      if (reason) return { ...row, skip: reason };
      seen.add(key);
      const leadId = String(leads.length);
      projects.set(leadId, row);
      leads.push({ leadId, email: p.email, contactKey: group.emails[0], lastOutbound: group.lastOutbound, personName: p.name,
        company: p.company, address: p.address, title: p.title, shortName, bidDate, startDate,
        e1: e1DueAt({ bidDate, firstSeenAt: now }) });
      return row;
    });
    return { ...group, projects: rows };
  });

  const { samples } = await planBidLeads(leads, {
    now, isCustomerCompany: isCustomerCompany || (async () => { throw Error("No customer index"); }),
    onSkip(lead, reason) {
      const row = projects.get(lead.leadId);
      if (reason === "follow_up_after_start_window") row.note = reasons[reason];
      else row.skip = reasons[reason];
    },
  });
  for (const { leads: [lead], step, subject, bodyText, sendAt, customer, flags } of samples) {
    const row = projects.get(lead.id);
    row.messages.push({ step, subject, bodyText, sendAt });
    if (customer) row.note = "Customer match. Staff handle further follow-up.";
    else if (flags.includes("customer_check_unavailable")) row.note = "Customer status unknown. Showing the first email only.";
  }
  return preview;
}
