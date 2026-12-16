// Select the currently configured template. Renewal eligibility is checked separately.
/** 2026-08-13 08:00 America/Chicago, when TCEQ's renewal forms go live. */
export const DEFAULT_EXPIRY_SWITCH_AT = "2026-08-13T13:00:00Z";

/**
 * @param tpl row from permit_msgp_template: {subject, body_html, expired_subject,
 *            expired_body_html, expiry_switch_at}
 * @param now injectable for tests
 * @returns {subject, body_html, variant} where variant is "pre" or "expired"
 */
export function choosePermitCopy(tpl, now = new Date()) {
  const pre = { subject: tpl?.subject || null, body_html: tpl?.body_html || null, variant: "pre" };
  if (!tpl) return pre;

  // No post-expiry copy written yet: keep sending the pre-expiry pitch rather than nothing.
  if (!tpl.expired_subject || !tpl.expired_body_html) return pre;

  const raw = tpl.expiry_switch_at || DEFAULT_EXPIRY_SWITCH_AT;
  const at = raw instanceof Date ? raw.getTime() : new Date(raw).getTime();
  if (Number.isNaN(at)) return pre; // unparseable switch date: stay on the known-good copy

  if (now.getTime() < at) return pre;
  return { subject: tpl.expired_subject, body_html: tpl.expired_body_html, variant: "expired" };
}
