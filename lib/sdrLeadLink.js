import { canonicalMailbox } from './mailboxAliases.js';
// Interface link to one project's conversation. thread + mailbox pin the exact thread when the
// caller knows it, so a buyer on several projects never lands on another project's thread.
export function leadInboxLink(base, leadId, where = null) {
  const pin = where?.threadId && where?.mailbox ? `&thread=${encodeURIComponent(where.threadId)}&mailbox=${encodeURIComponent(canonicalMailbox(where.mailbox))}` : "";
  return `${base}/#/sdr?inboxLead=${encodeURIComponent(leadId)}${pin}`;
}

// Interface link to one conversation when no project is matched yet. Opens the inbox on that
// exact thread, so an unmatched reply never lands on the SDR home page.
export function threadInboxLink(base, where) {
  if (!where?.threadId || !where?.mailbox) return `${base}/#/sdr?tab=inbox`;
  return `${base}/#/sdr?tab=inbox&thread=${encodeURIComponent(where.threadId)}&mailbox=${encodeURIComponent(canonicalMailbox(where.mailbox))}`;
}
