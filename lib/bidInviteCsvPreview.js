// Bid invite dry run from Derek's CSVs, before they are imported: the same normalizer as the
// upload button, the same grouping, short names, timing and copy as the engine. No database.
// The customer check is optional (isCustomerCompany: Pipedrive reads only).
// Differences from the real run, shown as flags: the import shortens long titles first (n8n Clean
// Phase), the time zone comes from the Pipedrive organization (Central is used here), and the
// sending mailbox is picked at send time.
import { normalizeLeadCsv, parseCsv, parseBidDate } from "./leadCsvNormalize.js";
import { projectShortName } from "./bidProjectShortName.js";
import { firstName, renderBidEmail } from "./bidInviteCopy.js";
import { addDays, bidStartExpired, companyDomain, localMidnight, ambiguousBids, bidCollisions, bidSlot, withinFollowUpWindow, buildBatches, e1DueAt, nextWindowSlot, normalRecipient, planFollowUp, DEFAULT_TZ } from "./bidInvitePlan.js";
import { chicagoNow } from "./businessDays.js";
import { looksLikeEmail } from "./emailVerify.js";

export const SAMPLE_SIGNATURE = "Regards,\nDerek E. Chinners - Founder\nPro SWPPP, LLC\nwww.ProSWPPP.com";


export async function planFromCsv(files, { now = new Date(), minBidDate = "2026-09-01", isCustomerCompany = null, signature = SAMPLE_SIGNATURE, limit = 10 } = {}) {
  const counts = { files: files.length, rows: 0, platforms: {}, customers_matched: 0, customer_check: isCustomerCompany ? "pipedrive" : "skipped", batches: 0, grouped_batches: 0 };
  const holds = {};
  const hold = (k) => { holds[k] = (holds[k] || 0) + 1; };
  const leads = [];
  for (const { name, text } of files) {
    const n = normalizeLeadCsv(text, { kind: "bid_sheet", minBidDate });
    if (n.source !== "bid-aggregator") { hold(`file_not_a_bid_sheet:${name}`); continue; }
    for (const [k, v] of Object.entries(n.platforms || {})) counts.platforms[k] = (counts.platforms[k] || 0) + v;
    if (n.platformErrors?.length) hold(`platform_errors:${name}`);
    const rows = parseCsv(n.csv);
    const head = rows[0];
    const col = (r, c) => String(r[head.indexOf(c)] ?? "").trim();
    rows.slice(1).forEach((r, i) => {
      counts.rows++;
      const email = normalRecipient(col(r, "Email"));
      const bidDate = col(r, "Bid Date");
      const shortName = projectShortName(col(r, "Project Title"));
      if (!looksLikeEmail(email)) return hold("no_email");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(bidDate)) return hold("no_bid_date");
      if (bidDate < minBidDate) return hold("before_min_bid_date");
      if (!shortName) return hold("short_name_unusable");
      const rawStart = col(r, "Start");
      const startDate = parseBidDate(rawStart);
      if (rawStart && !startDate) return hold("invalid_start_date");
      leads.push({ startDate, leadId: `${name}#${i + 2}`, email, bidDate, shortName, title: col(r, "Project Title"), company: col(r, "Winning Bidder"),
        personName: col(r, "Name"), origin: col(r, "Lead Origin"), address: col(r, "City + State"), e1: e1DueAt({ bidDate, firstSeenAt: now }) });
    });
  }
  return planBidLeads(leads, { now, isCustomerCompany, signature, limit, counts, holds });
}

// Shared by the local CSV dry run and the read-only preview of cleaned import rows.
export async function planBidLeads(leads, { now, isCustomerCompany, signature = SAMPLE_SIGNATURE, limit = Infinity,
  counts = { customers_matched: 0, grouped_batches: 0 }, holds = {}, onSkip = () => {} }) {
  function skip(lead, reason) {
    holds[reason] = (holds[reason] || 0) + 1;
    onSkip(lead, reason);
  }
  const contactKeys = new Map(leads.map(l => [l.email, l.contactKey || l.email]));
  const uncertain = ambiguousBids(bidCollisions(leads, [], email => [contactKeys.get(email) || email]));
  for (const l of uncertain) skip(l, "bid_location_review");
  const groups = buildBatches(leads.filter(l => !uncertain.has(l))).map(b => b.leads).sort((a,b) => +a[0].e1 - +b[0].e1);
  const batches = [];
  const companyCache = new Map();
  for (const group of groups) {
    for (const l of group) {
      if (!isCustomerCompany || !l.company) { l.customerUnavailable = true; continue; }
      if (!companyCache.has(l.company)) companyCache.set(l.company, await isCustomerCompany(l.company).catch(() => "unavailable"));
      const match = companyCache.get(l.company);
      l.customer = Boolean(match) && match !== "unavailable";
      l.customerUnavailable = match === "unavailable";
    }
    const [b] = buildBatches(group);
    b.e1 = group.reduce((a, l) => (+l.e1 < +a ? l.e1 : a), group[0].e1);
    if (b.customer) counts.customers_matched++;
    if (b.leadIds.length > 1) counts.grouped_batches++;
    batches.push(b);
  }
  counts.batches = batches.length;
  const sample = (b, step, at) => {
    const named = b.leads.filter((l) => b.namedLeadIds.includes(String(l.leadId)));
    const addresses = b.namedLeadIds.map((id) => b.leads.find((l) => String(l.leadId) === String(id))?.address || null);
    const r = renderBidEmail({ step, firstName: firstName(named[0]?.personName), names: b.names, more: b.more, addresses, signature });
    const flags = [...r.flags, "time_zone_assumed_central", "sender_picked_at_send_time"];
    if (step === "e1" && !b.customer) for (const skipped of planFollowUp({ anchor: b.anchor, after: "e1", sentAt: nextWindowSlot(+at < +now ? now : at), tz: DEFAULT_TZ }).skipped) flags.push(`${skipped}_skipped_bid_too_old`);
    if (b.customer) flags.push("customer_owner_task_after_email_1");
    if (b.leads.some((l) => l.customerUnavailable)) flags.push("customer_check_unavailable");
    if (b.leads.some((l) => l.title.length > 40)) flags.push("title_shortened_at_import_first");
    return {
      batchId: null, step, from: null, senderReason: b.customer ? "customer_owner" : "rotation", to: b.email,
      subject: step === "e1" ? r.subject : `Re: ${renderBidEmail({ step: "e1", names: b.names, more: b.more, addresses }).subject}`, bodyText: r.bodyText,
      sendAt: nextWindowSlot(+at < +now ? now : at, DEFAULT_TZ, { jitterKey: b.email }).toISOString(), timezone: DEFAULT_TZ, customer: b.customer,
      leads: b.leads.map((l) => ({ id: l.leadId, title: l.title, shortName: l.shortName, bidDate: l.bidDate, named: b.namedLeadIds.includes(String(l.leadId)) })),
      more: b.more || 0, flags, holds: [],
    };
  };
  // Merge projected steps in due order. Each project keeps its own thread and deadlines.
  const queue = batches.slice(0, limit).map(b => ({ b, step: "e1", dueAt: b.e1 }));
  const last = new Map(), companyDays = new Set(), samples = [];
  for (const lead of leads) {
    const key = contactKeys.get(lead.email);
    if (lead.lastOutbound > (last.get(key) || 0)) last.set(key, lead.lastOutbound);
  }
  // An import can span thousands of rows. Sort once, then insert only the next follow-up.
  const order = (a,b) => +a.dueAt - +b.dueAt || b.b.anchor.localeCompare(a.b.anchor);
  queue.sort(order).reverse();
  function enqueue(item) {
    let lo = 0, hi = queue.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (order(queue[mid], item) > 0) lo = mid + 1;
      else hi = mid;
    }
    queue.splice(lo, 0, item);
  }
  while (queue.length) {
    const { b, step, dueAt } = queue.pop();
    const contact = contactKeys.get(b.email);
    const companies = [companyDomain(b.email), ...b.leads.map(l => l.company?.toLowerCase().trim())].filter(Boolean);
    let at = bidSlot(Math.max(+now, +dueAt), { lastOutboundAt: last.get(contact), jitterKey: b.email });
    let day = chicagoNow(at).today;
    while (companies.some(key => companyDays.has(key + "/" + day))) {
      at = nextWindowSlot(localMidnight(addDays(day, 1), DEFAULT_TZ), DEFAULT_TZ, { jitterKey: b.email });
      day = chicagoNow(at).today;
    }
    if (b.leads.some(l => bidStartExpired(l.startDate, at))) {
      for (const l of b.leads) skip(l, step === "e1" ? "start_date_passed" : "follow_up_after_start_window");
      continue;
    }
    if (step === "e1" || withinFollowUpWindow({ anchor: b.anchor, step, at })) {
      samples.push(sample(b, step, at));
      last.set(contact, at);
      for (const key of companies) companyDays.add(key + "/" + day);
    }
    if (b.customer || step === "e3" || (isCustomerCompany && b.leads.some(l => l.customerUnavailable))) continue;
    const next = planFollowUp({ anchor: b.anchor, after: step, sentAt: at, tz: DEFAULT_TZ, jitterKey: b.email });
    if (next.step) enqueue({ b, ...next });
  }
  return { mode: "dry_run", counts, holds, samples, errors: [] };
}
