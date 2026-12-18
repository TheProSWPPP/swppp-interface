// Project the cleaned rows without calling the sender, importing contacts or modifying review data.
import { parseBidDate, DEFAULT_MIN_BID_DATE } from "./leadCsvNormalize.js";
import { projectShortName } from "./bidProjectShortName.js";
import { planBidLeads } from "./bidInviteCsvPreview.js";
import { e1DueAt, projectKey } from "./bidInvitePlan.js";
import { looksLikeEmail } from "./emailVerify.js";

const reasons = {
  bid_location_review: "Check the location of these similar bids.",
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
      const shortName = projectShortName(p.title);
      const row = { ...p, messages: [] };
      const key = projectKey({ title: p.title, bidDate, address: p.address });
      const reason = p.reason || (replied ? "Recent reply. Staff will follow up."
        : !looksLikeEmail(p.email) ? "Check the email address."
        : !bidDate ? "Missing or unreadable bid date."
        : bidDate < minBidDate ? `Bid predates ${minBidDate}.`
        : !shortName ? "Check the project name."
        : seen.has(key) ? "Already included for this contact." : null);
      if (reason) return { ...row, skip: reason };
      seen.add(key);
      const leadId = String(leads.length);
      projects.set(leadId, row);
      leads.push({ leadId, email: p.email, contactKey: group.emails[0], lastOutbound: group.lastOutbound, personName: p.name,
        company: p.company, address: p.address, title: p.title, shortName, bidDate,
        e1: e1DueAt({ bidDate, firstSeenAt: now }) });
      return row;
    });
    return { ...group, projects: rows };
  });

  const { samples } = await planBidLeads(leads, {
    now, isCustomerCompany: isCustomerCompany || (async () => { throw Error("No customer index"); }),
    onSkip(lead, reason) {
      const row = projects.get(lead.leadId);
      row.skip = reasons[reason];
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

// Keep the optional sample small even for a large import. The full file is checked for duplicates.
export function sampleBids(groups, limit = 3) {
  const sample = [];
  let remaining = limit;
  for (const group of groups) {
    const projects = group.projects.filter(p => p.current && !p.reason).slice(0, remaining);
    if (!projects.length) continue;
    sample.push({ ...group, projects });
    remaining -= projects.length;
    if (!remaining) break;
  }
  return sample;
}
