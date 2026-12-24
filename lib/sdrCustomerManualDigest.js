// Backend for surfacing existing-customer projects that cold .co outreach skips.
// Automatic sending is STRICTLY OFF by default (both sdr_settings.customer_manual_digest_enabled
// and SDR_CUSTOMER_MANUAL_DIGEST_ENABLED default to false).
// Never sends empty emails, never repeats a lead twice to the same recipient, and blocks
// accidental test sends to @proswppp.com / @proswppp.co addresses unless explicitly overridden.
import { randomUUID } from 'node:crypto';
import { customerMatch, customerSuppressionEnabled, refreshCustomerIndex } from './customerSuppression.js';

const PIPEDRIVE_LEAD_BASE = 'https://proswpppllc.pipedrive.com/leads/inbox';
const DEFAULT_APP_BASE = process.env.PUBLIC_BASE_URL || 'https://swppp-interface-production.up.railway.app';
const DEFAULT_SENDER = 'admin@proswppp.co';
const FALLBACK_SENDER = 'dc@proswppp.co';
const DEFAULT_RECIPIENT = 'dc@proswppp.com';
const TEAM_EMAIL_DOMAINS = new Set(['proswppp.com', 'proswppp.co']);
const MAX_CARDS_IN_EMAIL = 8;

const STAGE_PLAIN = {
  AGC: 'Awarded GC',
  LBA: 'Low bidder',
  CM: 'Construction manager',
  PB: 'Bidding now',
  OB: 'Bidding now',
  'PRE-BID': 'Bidding now',
};

const cleanText = value => String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
const isEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanText(value));
const isPipedriveUrl = value => /^https:\/\/proswpppllc\.pipedrive\.com\//i.test(cleanText(value));
const isCoSender = value => /^[a-z0-9._%+-]+@proswppp\.co$/i.test(cleanText(value));

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function pipedriveLeadUrl(leadId) {
  return `${PIPEDRIVE_LEAD_BASE}/${encodeURIComponent(String(leadId))}`;
}

export function sdrManualCustomersUrl(appBase = DEFAULT_APP_BASE) {
  return `${String(appBase).replace(/\/+$/, '')}/#/sdr?customer=manual_needed`;
}

export function customerManualDigestConfig(env = process.env, dbSettings = null) {
  const envKill = env.SDR_CUSTOMER_MANUAL_DIGEST_ENABLED === 'false';
  const envOn = env.SDR_CUSTOMER_MANUAL_DIGEST_ENABLED === 'true';
  const dbOn = dbSettings?.customer_manual_digest_enabled === true;
  const enabled = !envKill && (envOn || dbOn);

  const rawRecipient = cleanText(env.SDR_CUSTOMER_MANUAL_DIGEST_RECIPIENT || dbSettings?.customer_manual_digest_recipient).toLowerCase();
  const recipient = isEmail(rawRecipient) ? rawRecipient : null;

  const rawSender = cleanText(env.SDR_CUSTOMER_MANUAL_DIGEST_SENDER || dbSettings?.customer_manual_digest_sender).toLowerCase();
  const sender = isCoSender(rawSender) ? rawSender : DEFAULT_SENDER;

  const rawFilterUrl = cleanText(env.SDR_CUSTOMER_MANUAL_PIPEDRIVE_FILTER_URL || dbSettings?.customer_manual_pipedrive_filter_url);
  const pipedriveFilterUrl = isPipedriveUrl(rawFilterUrl) ? rawFilterUrl : null;

  const appBase = cleanText(env.PUBLIC_BASE_URL) || DEFAULT_APP_BASE;
  return {
    enabled,
    recipient,
    sender,
    pipedriveFilterUrl,
    sdrListUrl: sdrManualCustomersUrl(appBase),
    startDateGraceDays: Math.max(0, Number(env.SDR_CUSTOMER_MANUAL_GRACE_DAYS || 30) || 30),
    maxCards: Math.min(Math.max(1, Number(env.SDR_CUSTOMER_MANUAL_MAX_CARDS || MAX_CARDS_IN_EMAIL) || MAX_CARDS_IN_EMAIL), 15),
  };
}

export async function loadCustomerManualConfig(pool, env = process.env) {
  let row = null;
  if (pool) {
    try {
      const res = await pool.query(
        `SELECT customer_manual_digest_enabled,
                customer_manual_digest_recipient,
                customer_manual_digest_sender,
                customer_manual_pipedrive_filter_url
           FROM sdr_settings
          WHERE id = 1`,
      );
      row = res.rows[0] || null;
    } catch {
      row = null;
    }
  }
  return customerManualDigestConfig(env, row);
}

export function isTeamEmail(address) {
  const email = cleanText(address).toLowerCase();
  const at = email.lastIndexOf('@');
  if (at < 1) return false;
  return TEAM_EMAIL_DOMAINS.has(email.slice(at + 1));
}

export function plainStageLabel(stage) {
  const key = cleanText(stage).toUpperCase();
  return STAGE_PLAIN[key] || null;
}

export function formatShortDate(raw) {
  if (!raw) return null;
  const text = cleanText(raw);
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  const usMatch = !isoMatch ? /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(text) : null;
  let monthIdx;
  let day;
  if (isoMatch) {
    monthIdx = Number(isoMatch[2]) - 1;
    day = Number(isoMatch[3]);
  } else if (usMatch) {
    monthIdx = Number(usMatch[1]) - 1;
    day = Number(usMatch[2]);
  } else {
    return null;
  }
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (monthIdx < 0 || monthIdx > 11 || !day || day > 31) return null;
  return `${months[monthIdx]} ${day}`;
}

export function formatCompanyDisplay(lead) {
  const explicit = cleanText(lead.customer_org_name || lead.company_name);
  if (explicit) return explicit;
  const email = cleanText(lead.person_email).toLowerCase();
  const at = email.lastIndexOf('@');
  if (at > 0) {
    const domain = email.slice(at + 1).replace(/\.(com|net|org|co|us|inc)$/i, '');
    if (domain) return domain;
  }
  return null;
}

export function formatContactDisplay(lead) {
  const name = cleanText(lead.person_name);
  if (!name) return null;
  if (/^estimating\b/i.test(name) || /[-–—]\s*estimator\b/i.test(name) || /\bestimator$/i.test(name)) {
    return 'Estimating team';
  }
  return name;
}

export function dedupeDigestLeads(leads = []) {
  const seen = new Set();
  const out = [];
  for (const lead of leads) {
    const titleKey = cleanText(lead.lead_title).toLowerCase();
    const companyKey = cleanText(formatCompanyDisplay(lead) || lead.person_email).toLowerCase();
    const key = titleKey ? `${titleKey}|${companyKey}` : String(lead.pipedrive_lead_id || out.length);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(lead);
  }
  return out;
}

const definiteSendRejection = error => {
  const status = Number(error?.status || error?.statusCode || error?.response?.status);
  return Number.isInteger(status) && status >= 400 && status < 500 && status !== 408;
};

/**
 * Gmail notifier for internal existing-customer digests and admin test sends.
 * Defaults to admin@proswppp.co (falling back to dc@proswppp.co only if the primary
 * sender fails before Gmail accepts the send — never retries an uncertain send).
 */
export function createCustomerManualNotifier({
  gmail,
  getToken,
  sender = DEFAULT_SENDER,
  fallbackSender = FALLBACK_SENDER,
}) {
  const primary = isCoSender(sender) ? cleanText(sender).toLowerCase() : DEFAULT_SENDER;
  const candidates = [primary];
  if (isCoSender(fallbackSender) && fallbackSender.toLowerCase() !== primary) {
    candidates.push(fallbackSender.toLowerCase());
  }

  return async function notify(message) {
    const preferred = isCoSender(message?.sender) ? cleanText(message.sender).toLowerCase() : null;
    const order = preferred ? [preferred, ...candidates.filter(c => c !== preferred)] : candidates;
    let lastError = null;
    for (const from of order) {
      let token;
      try {
        token = await getToken(from);
      } catch (err) {
        lastError = err;
        continue;
      }
      try {
        const sent = await gmail.sendMail(token, {
          from,
          to: message.to,
          subject: message.subject,
          bodyText: message.bodyText,
          bodyHtml: message.bodyHtml,
          messageId: message.messageId,
        });
        return { id: sent?.id || null, sender: from };
      } catch (err) {
        if (definiteSendRejection(err)) {
          lastError = err;
          continue;
        }
        // Timeout or 5xx: mail may already be sent — stop immediately so we never send twice.
        throw err;
      }
    }
    throw Object.assign(lastError || new Error('No connected @proswppp.co mailbox available to send'), { definite: true });
  };
}

export async function listPendingManualCustomers(
  pool,
  {
    companyId = null,
    startDateGraceDays = 30,
    limit = 50,
    onlyUnnotifiedFor = null,
    visibilityScope = null,
    appBase = DEFAULT_APP_BASE,
  } = {},
) {
  const params = [Math.max(0, Number(startDateGraceDays) || 30)];
  const where = [
    's.is_customer = TRUE',
    "s.outreach_status = 'clear'",
    "COALESCE(s.crm_status, 'active') = 'active'",
    "NOT EXISTS (SELECT 1 FROM sdr_sends x WHERE x.pipedrive_lead_id = s.pipedrive_lead_id AND x.status IN ('enrolled', 'sent'))",
    "(s.start_date IS NULL OR s.start_date >= (CURRENT_DATE - ($1::int * INTERVAL '1 day')))",
  ];
  if (companyId != null) {
    params.push(String(companyId));
    where.push(`(s.crm_company_id IS NULL OR s.crm_company_id = $${params.length})`);
  }
  if (onlyUnnotifiedFor) {
    params.push(String(onlyUnnotifiedFor).trim().toLowerCase());
    const recParam = `$${params.length}`;
    if (companyId != null) {
      params.push(String(companyId));
      const compParam = `$${params.length}`;
      where.push(
        `NOT EXISTS (SELECT 1 FROM sdr_customer_manual_notices n WHERE n.pipedrive_lead_id = s.pipedrive_lead_id AND n.recipient = ${recParam} AND n.company_id = ${compParam} AND n.state IN ('claimed','sent','uncertain'))`,
      );
    } else {
      where.push(
        `NOT EXISTS (SELECT 1 FROM sdr_customer_manual_notices n WHERE n.pipedrive_lead_id = s.pipedrive_lead_id AND n.recipient = ${recParam} AND n.state IN ('claimed','sent','uncertain'))`,
      );
    }
  }
  if (visibilityScope?.requires) {
    params.push(visibilityScope.value);
    where.push(visibilityScope.sql(`$${params.length}`));
  }
  const safeLimit = Math.min(Math.max(1, Number(limit) || 50), 200);
  params.push(safeLimit);
  const sql = `
    SELECT s.pipedrive_lead_id,
           s.lead_title,
           s.customer_org_name,
           s.customer_matched_on,
           s.person_name,
           s.person_email,
           s.project_stage,
           s.start_date,
           s.bid_date,
           s.owner_name,
           s.lead_score,
           s.project_value,
           s.synced_at,
           COUNT(*) OVER() AS _total
      FROM sdr_lead_state s
     WHERE ${where.join(' AND ')}
     ORDER BY s.lead_score DESC NULLS LAST, s.start_date ASC NULLS LAST, s.synced_at DESC
     LIMIT $${params.length}`;
  const { rows } = await pool.query(sql, params);
  const total = rows.length ? Number(rows[0]._total) : 0;
  const leads = rows.map(row => {
    const { _total, ...rest } = row;
    return {
      ...rest,
      pipedriveLeadUrl: pipedriveLeadUrl(row.pipedrive_lead_id),
      sdrLeadUrl: `${String(appBase).replace(/\/+$/, '')}/#/sdr?lead=${encodeURIComponent(row.pipedrive_lead_id)}`,
    };
  });
  return { total, leads };
}

/**
 * Clean, attention-friendly email written in plain everyday English for Derek.
 * - Zero technical jargon (no CMD, CRM, suppression, AGC/LBA codes, scores).
 * - Explicitly notes that .co will not reach out because they are current customers.
 * - Short top line + 1 clear button + scannable project cards (max 8 cards).
 * - Table-based layout with 100% inline CSS so Outlook, Apple Mail, and Gmail render cleanly.
 */
export function buildCustomerManualDigestEmail({
  leads = [],
  totalCount = leads.length,
  importLabel = null,
  pipedriveFilterUrl = null,
  sdrListUrl = sdrManualCustomersUrl(),
  maxCards = MAX_CARDS_IN_EMAIL,
  isTest = false,
} = {}) {
  const deduped = dedupeDigestLeads(leads);
  const total = Math.max(Number(totalCount) || 0, deduped.length);
  const shown = deduped.slice(0, Math.max(1, maxCards));
  const remaining = Math.max(0, total - shown.length);
  const primaryUrl = pipedriveFilterUrl || sdrListUrl;
  const primaryLabel = pipedriveFilterUrl ? 'Open list in Pipedrive' : 'Open full list';

  const noun = total === 1 ? 'current customer has a new job' : 'current customers have new jobs';
  const subjectCore = total === 1
    ? '1 current customer has a new job for you'
    : `${total} current customers have new jobs for you`;
  const subject = isTest ? `[TEST] ${subjectCore}` : subjectCore;

  const heading = `${total} ${noun}`;
  const intro = importLabel
    ? `From ${cleanText(importLabel)}: our .co email system will not reach out to them because they are already your customers. Click any job below to email them yourself from your .com inbox.`
    : 'Our .co email system will not reach out to them because they are already your customers. Click any job below to email them yourself from your .com inbox.';

  // Plain-text version (clean, easy to read on phone or desktop).
  const textLines = [];
  if (isTest) textLines.push('[TEST EMAIL — NOT SENT TO DEREK]', '');
  textLines.push(heading, '', intro, '');
  if (primaryUrl) textLines.push(`${primaryLabel}: ${primaryUrl}`, '');
  shown.forEach((lead, idx) => {
    const title = cleanText(lead.lead_title) || 'Untitled project';
    const parts = [
      formatCompanyDisplay(lead),
      formatContactDisplay(lead),
      cleanText(lead.location) || null,
      plainStageLabel(lead.project_stage),
      formatShortDate(lead.start_date) ? `Starts ${formatShortDate(lead.start_date)}` : null,
    ].filter(Boolean);
    textLines.push(`${idx + 1}. ${title}`);
    if (parts.length) textLines.push(`   ${parts.join('  ·  ')}`);
    textLines.push(`   Open in Pipedrive: ${lead.pipedriveLeadUrl || pipedriveLeadUrl(lead.pipedrive_lead_id)}`, '');
  });
  if (remaining > 0) {
    textLines.push(`+ ${remaining} more ${remaining === 1 ? 'job' : 'jobs'} waiting in the full list: ${primaryUrl}`, '');
  }
  textLines.push('Once you email someone from your .com inbox, they drop off this list automatically.');
  const bodyText = textLines.join('\n');

  // HTML version — table-based, 100% inline styles, high contrast, generous breathing room.
  const cardsHtml = shown
    .map(lead => {
      const title = escapeHtml(cleanText(lead.lead_title) || 'Untitled project');
      const company = formatCompanyDisplay(lead);
      const contact = formatContactDisplay(lead);
      const location = cleanText(lead.location) || null;
      const stage = plainStageLabel(lead.project_stage);
      const start = formatShortDate(lead.start_date);
      const meta = [company, contact].filter(Boolean).map(escapeHtml).join(' &middot; ');
      const timing = [location, stage, start ? `Starts ${start}` : null].filter(Boolean).map(escapeHtml).join(' &middot; ');
      const url = escapeHtml(lead.pipedriveLeadUrl || pipedriveLeadUrl(lead.pipedrive_lead_id));

      return `
        <tr>
          <td style="padding:0 0 12px 0;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#FFFFFF;border:1px solid #E2E8F0;border-radius:10px;">
              <tr>
                <td style="padding:16px 18px;">
                  <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:22px;font-weight:700;color:#0F172A;margin:0 0 4px 0;">
                    ${title}
                  </div>
                  ${meta ? `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:20px;color:#334155;margin:0 0 4px 0;">${meta}</div>` : ''}
                  ${timing ? `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13px;line-height:18px;color:#64748B;margin:0 0 12px 0;">${timing}</div>` : '<div style="height:10px;line-height:10px;">&nbsp;</div>'}
                  <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                    <tr>
                      <td style="background-color:#F1F5F9;border:1px solid #CBD5E1;border-radius:7px;">
                        <a href="${url}" target="_blank" style="display:inline-block;padding:8px 14px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13px;line-height:16px;font-weight:600;color:#0F172A;text-decoration:none;">
                          Open in Pipedrive &rarr;
                        </a>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>
            </table>
          </td>
        </tr>`;
    })
    .join('');

  const testBannerHtml = isTest
    ? `<tr>
        <td style="padding:0 0 14px 0;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#FEF3C7;border:1px solid #F59E0B;border-radius:8px;">
            <tr>
              <td style="padding:10px 14px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13px;line-height:18px;font-weight:600;color:#92400E;">
                TEST PREVIEW ONLY &mdash; Not sent to Derek. Review layout and wording below.
              </td>
            </tr>
          </table>
        </td>
      </tr>`
    : '';

  const moreHtml = remaining > 0
    ? `<tr>
        <td style="padding:4px 0 16px 0;text-align:center;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:20px;color:#475569;">
          + ${remaining} more ${remaining === 1 ? 'job' : 'jobs'} waiting &mdash;
          <a href="${escapeHtml(primaryUrl)}" target="_blank" style="color:#1D4ED8;font-weight:600;text-decoration:underline;">see all ${total}</a>
        </td>
      </tr>`
    : '';

  const secondaryLinkHtml = pipedriveFilterUrl && sdrListUrl
    ? `<div style="margin-top:10px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13px;line-height:18px;color:#64748B;">
        Or <a href="${escapeHtml(sdrListUrl)}" target="_blank" style="color:#475569;text-decoration:underline;">view in the Pro SWPPP app</a>
      </div>`
    : '';

  const bodyHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#F4F6F9;-webkit-text-size-adjust:100%;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#F4F6F9;">
    <tr>
      <td align="center" style="padding:24px 14px 32px 14px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
          ${testBannerHtml}
          <tr>
            <td style="background-color:#FFFFFF;border:1px solid #E2E8F0;border-radius:12px;padding:24px 22px 20px 22px;">
              <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;line-height:16px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#1D4ED8;margin:0 0 8px 0;">
                PRO SWPPP &middot; CURRENT CUSTOMERS
              </div>
              <h1 style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:22px;line-height:28px;font-weight:700;color:#0F172A;margin:0 0 10px 0;">
                ${escapeHtml(heading)}
              </h1>
              <p style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:22px;color:#334155;margin:0 0 18px 0;">
                ${escapeHtml(intro)}
              </p>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td style="background-color:#0F172A;border-radius:8px;">
                    <a href="${escapeHtml(primaryUrl)}" target="_blank" style="display:inline-block;padding:12px 20px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:18px;font-weight:600;color:#FFFFFF;text-decoration:none;">
                      ${escapeHtml(primaryLabel)} &rarr;
                    </a>
                  </td>
                </tr>
              </table>
              ${secondaryLinkHtml}
            </td>
          </tr>
          <tr><td style="height:16px;line-height:16px;">&nbsp;</td></tr>
          ${cardsHtml}
          ${moreHtml}
          <tr>
            <td style="padding:8px 6px 0 6px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;line-height:18px;color:#64748B;text-align:center;">
              Already emailed someone? They drop off this list on their own.<br />
              Sent once when a new project list has current customers.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return {
    subject,
    bodyText,
    bodyHtml,
    totalCount: total,
    shownCount: shown.length,
    remainingCount: remaining,
    primaryUrl,
  };
}

async function claimAndSendDigest(
  pool,
  {
    leads,
    totalCount,
    notify,
    recipient,
    sender,
    companyId,
    importJobId = null,
    importLabel = null,
    pipedriveFilterUrl = null,
    sdrListUrl = sdrManualCustomersUrl(),
    maxCards = MAX_CARDS_IN_EMAIL,
    dryRun = false,
  },
) {
  const deduped = dedupeDigestLeads(leads);
  if (!deduped.length) return { skipped: 'no_new_customers', sent: 0, count: 0 };

  if (dryRun) {
    const email = buildCustomerManualDigestEmail({
      leads: deduped,
      totalCount: Math.max(Number(totalCount) || 0, deduped.length),
      importLabel,
      pipedriveFilterUrl,
      sdrListUrl,
      maxCards,
      isTest: false,
    });
    return { dryRun: true, to: recipient, sender, count: email.totalCount, shown: email.shownCount, ...email };
  }
  if (typeof notify !== 'function') return { skipped: 'notifier_missing', sent: 0, count: Math.max(Number(totalCount) || 0, deduped.length) };

  // Claim every matched lead in this batch BEFORE network I/O so concurrent runs never double-send.
  const messageId = `<customer-manual-${randomUUID()}@proswppp.co>`;
  const claimedIds = [];
  const claimedLeads = [];
  for (const lead of deduped) {
    const ins = await pool.query(
      `INSERT INTO sdr_customer_manual_notices
         (company_id, pipedrive_lead_id, recipient, import_job_id, state, message_id)
       VALUES ($1, $2, $3, $4, 'claimed', $5)
       ON CONFLICT (company_id, pipedrive_lead_id, recipient) DO NOTHING
       RETURNING id`,
      [String(companyId), String(lead.pipedrive_lead_id), recipient, importJobId ? String(importJobId) : null, messageId],
    );
    if (ins.rows.length) {
      claimedIds.push(ins.rows[0].id);
      claimedLeads.push(lead);
    }
  }
  if (!claimedIds.length) return { skipped: 'already_claimed', sent: 0, count: 0 };

  const effectiveTotal = claimedLeads.length === deduped.length
    ? Math.max(Number(totalCount) || 0, claimedLeads.length)
    : claimedLeads.length;
  const email = buildCustomerManualDigestEmail({
    leads: claimedLeads,
    totalCount: effectiveTotal,
    importLabel,
    pipedriveFilterUrl,
    sdrListUrl,
    maxCards,
    isTest: false,
  });

  try {
    const receipt = await notify({
      to: recipient,
      sender,
      subject: email.subject,
      bodyText: email.bodyText,
      bodyHtml: email.bodyHtml,
      messageId,
    });
    const state = receipt?.id ? 'sent' : 'uncertain';
    await pool.query(
      `UPDATE sdr_customer_manual_notices
          SET state = $2,
              provider_id = $3,
              sender = $4,
              sent_at = CASE WHEN $2 = 'sent' THEN NOW() ELSE sent_at END
        WHERE id = ANY($1::bigint[])`,
      [claimedIds, state, receipt?.id || null, receipt?.sender || sender || null],
    );
    return {
      sent: state === 'sent' ? 1 : 0,
      state,
      to: recipient,
      sender: receipt?.sender || sender || null,
      count: email.totalCount,
      shown: email.shownCount,
      messageId,
      providerId: receipt?.id || null,
    };
  } catch (err) {
    const definite = err?.definite === true;
    await pool.query(
      `UPDATE sdr_customer_manual_notices SET state = $2 WHERE id = ANY($1::bigint[])`,
      [claimedIds, definite ? 'failed' : 'uncertain'],
    );
    throw err;
  }
}

/**
 * Sends at most ONE digest email for brand-new untouched customer leads in sdr_lead_state.
 * Strictly inert unless `enabled === true` and `dryRun !== true`.
 */
export async function runCustomerManualDigest(
  pool,
  {
    notify,
    recipient,
    sender = DEFAULT_SENDER,
    companyId,
    importJobId = null,
    importLabel = null,
    pipedriveFilterUrl = null,
    sdrListUrl = sdrManualCustomersUrl(),
    startDateGraceDays = 30,
    maxCards = MAX_CARDS_IN_EMAIL,
    enabled = false,
    dryRun = false,
  } = {},
) {
  if (!enabled) return { skipped: 'disabled', sent: 0, count: 0 };
  if (!companyId) return { skipped: 'company_scope_missing', sent: 0, count: 0 };
  const to = cleanText(recipient).toLowerCase();
  if (!isEmail(to)) return { skipped: 'recipient_missing', sent: 0, count: 0 };

  const { total, leads } = await listPendingManualCustomers(pool, {
    companyId,
    startDateGraceDays,
    limit: maxCards,
    onlyUnnotifiedFor: to,
  });
  return claimAndSendDigest(pool, {
    leads,
    totalCount: total,
    notify,
    recipient: to,
    sender,
    companyId,
    importJobId,
    importLabel,
    pipedriveFilterUrl,
    sdrListUrl,
    maxCards,
    dryRun,
  });
}

function parseMoneyValue(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const cleaned = String(raw ?? '').replace(/[^0-9.]/g, '');
  const num = Number(cleaned);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function formatImportLabel(filename) {
  const base = cleanText(filename).replace(/\.csv$/i, '');
  if (!base) return 'your latest project list';
  return `your latest project list (${base})`;
}

/**
 * Post-import hook for future project-list CSV uploads ONLY.
 * Inspects ONLY the rows uploaded by `jobId`, matches them against the live Pipedrive
 * Customer index (same logic as .co suppression), skips any already-emailed or already-notified
 * leads, and sends at most ONE clean digest email when enabled.
 * Never runs on `bid_sheet` uploads and never backfills older imports.
 */
export async function runPostImportCustomerDigest(
  pool,
  jobId,
  {
    notify,
    companyId = process.env.SDR_CRM_COMPANY_ID || null,
    env = process.env,
    refreshIndex = refreshCustomerIndex,
    dryRun = false,
  } = {},
) {
  const cfg = await loadCustomerManualConfig(pool, env);
  if (!cfg.enabled) return { skipped: 'disabled', sent: 0, count: 0 };
  if (!companyId) return { skipped: 'company_scope_missing', sent: 0, count: 0 };
  const recipient = cfg.recipient || DEFAULT_RECIPIENT;
  if (!isEmail(recipient)) return { skipped: 'recipient_missing', sent: 0, count: 0 };
  if (!customerSuppressionEnabled()) return { skipped: 'customer_suppression_off', sent: 0, count: 0 };

  const jobRes = await pool.query(
    `SELECT id, filename, kind, status FROM lead_import_jobs WHERE id = $1`,
    [jobId],
  );
  const job = jobRes.rows[0];
  if (!job) return { skipped: 'job_not_found', sent: 0, count: 0 };
  if (job.status !== 'done') return { skipped: 'job_not_done', sent: 0, count: 0 };
  if (job.kind && job.kind !== 'project_list') return { skipped: 'not_project_list', sent: 0, count: 0 };

  const rowsRes = await pool.query(
    `SELECT r.pipedrive_lead_id, r.raw_data, r.cleaned_data,
            s.outreach_status, s.last_outgoing_mail_time, s.lead_score,
            s.is_customer, s.customer_org_name, s.customer_matched_on
       FROM lead_import_rows r
       LEFT JOIN lead_import_receipts c ON c.row_id = r.id AND c.job_id = r.job_id
       LEFT JOIN sdr_lead_state s ON s.pipedrive_lead_id = r.pipedrive_lead_id
      WHERE r.job_id = $1
        AND r.status = 'uploaded'
        AND r.pipedrive_lead_id IS NOT NULL
        AND (c.state IS NULL OR c.state = 'confirmed')
        AND NOT EXISTS (
          SELECT 1 FROM sdr_sends x
           WHERE x.pipedrive_lead_id = r.pipedrive_lead_id
             AND x.status IN ('enrolled', 'sent')
        )
        AND NOT EXISTS (
          SELECT 1 FROM sdr_customer_manual_notices n
           WHERE n.pipedrive_lead_id = r.pipedrive_lead_id
             AND n.recipient = $2
             AND n.company_id = $3
             AND n.state IN ('claimed', 'sent', 'uncertain')
        )`,
    [jobId, recipient, String(companyId)],
  );
  if (!rowsRes.rows.length) return { skipped: 'no_uploaded_rows', sent: 0, count: 0 };

  const index = await refreshIndex();
  const matched = [];
  for (const row of rowsRes.rows) {
    // Skip if already emailed in Pipedrive or sequenced.
    if (row.last_outgoing_mail_time || (row.outreach_status && row.outreach_status !== 'clear')) continue;
    const cleaned = row.cleaned_data || {};
    const raw = row.raw_data || {};
    const leadOrigin = cleanText(cleaned['Lead Origin'] || raw['Lead Origin']);
    if (/^bid invite/i.test(leadOrigin)) continue;

    const orgName = cleanText(
      cleaned['Winning Bidder'] || raw['Winning Bidder'] || cleaned.Company || raw.Company || cleaned.Organization || raw.Organization || row.customer_org_name,
    );
    const hit = orgName ? customerMatch({ org_name: orgName }, index) : null;
    const matchedOn = hit?.matchedOn || (row.is_customer ? row.customer_matched_on || 'lead_label' : null);
    if (!matchedOn) continue;

    // Best-effort flag update on sdr_lead_state if already mirrored.
    try {
      await pool.query(
        `UPDATE sdr_lead_state
            SET is_customer = TRUE,
                customer_matched_on = $2,
                customer_org_name = COALESCE($3, customer_org_name),
                customer_checked_at = NOW()
          WHERE pipedrive_lead_id = $1`,
        [String(row.pipedrive_lead_id), matchedOn, orgName || null],
      );
    } catch {
      /* non-fatal if row not yet mirrored into sdr_lead_state */
    }

    const title = cleanText(
      cleaned['Raw Project Title'] || raw['Project Title'] || cleaned['Project Title'],
    ) || 'Untitled project';
    matched.push({
      pipedrive_lead_id: String(row.pipedrive_lead_id),
      lead_title: title,
      customer_org_name: orgName || null,
      customer_matched_on: matchedOn,
      person_name: cleanText(cleaned.Name || raw.Name) || null,
      person_email: cleanText(cleaned.Email || raw.Email) || null,
      location: cleanText(cleaned['City + State'] || raw['City + State']) || null,
      project_stage: cleanText(cleaned.Stage || raw.Stage) || null,
      start_date: cleanText(cleaned.Start || raw.Start) || null,
      project_value: parseMoneyValue(cleaned['Project Value'] || raw['Project Value'] || raw['Confirmed Value']),
      lead_score: row.lead_score != null ? Number(row.lead_score) : null,
      pipedriveLeadUrl: pipedriveLeadUrl(row.pipedrive_lead_id),
    });
  }

  matched.sort((a, b) => {
    const scoreDiff = (b.lead_score ?? -1e9) - (a.lead_score ?? -1e9);
    if (scoreDiff !== 0) return scoreDiff;
    return (b.project_value || 0) - (a.project_value || 0);
  });

  const deduped = dedupeDigestLeads(matched);
  return claimAndSendDigest(pool, {
    leads: deduped,
    totalCount: deduped.length,
    notify,
    recipient,
    sender: cfg.sender,
    companyId,
    importJobId: String(job.id),
    importLabel: formatImportLabel(job.filename),
    pipedriveFilterUrl: cfg.pipedriveFilterUrl,
    sdrListUrl: cfg.sdrListUrl,
    maxCards: cfg.maxCards,
    dryRun,
  });
}

/**
 * Test-only send helper. Refuses to email @proswppp.com or @proswppp.co unless
 * allowTeamRecipient is explicitly true, and never writes to sdr_customer_manual_notices.
 */
export async function sendCustomerManualTestEmail(
  pool,
  {
    notify,
    to,
    sender = DEFAULT_SENDER,
    allowTeamRecipient = false,
    companyId = null,
    importLabel = null,
    pipedriveFilterUrl = null,
    sdrListUrl = sdrManualCustomersUrl(),
    startDateGraceDays = 30,
    maxCards = MAX_CARDS_IN_EMAIL,
  } = {},
) {
  const recipient = cleanText(to).toLowerCase();
  if (!isEmail(recipient)) {
    throw Object.assign(new Error('A valid test recipient email address is required'), { status: 400, code: 'invalid_recipient' });
  }
  if (!allowTeamRecipient && isTeamEmail(recipient)) {
    throw Object.assign(
      new Error('Test sends are blocked for @proswppp.com / @proswppp.co addresses. Send the test to your own email first.'),
      { status: 403, code: 'team_recipient_blocked' },
    );
  }
  if (typeof notify !== 'function') {
    throw Object.assign(new Error('Email sender is not configured'), { status: 503, code: 'notifier_missing' });
  }

  const { total, leads } = await listPendingManualCustomers(pool, {
    companyId,
    startDateGraceDays,
    limit: maxCards,
  });
  if (!leads.length) {
    throw Object.assign(new Error('No untouched existing-customer leads available to preview'), { status: 404, code: 'no_leads' });
  }

  const email = buildCustomerManualDigestEmail({
    leads,
    totalCount: total,
    importLabel,
    pipedriveFilterUrl,
    sdrListUrl,
    maxCards,
    isTest: true,
  });
  const messageId = `<customer-manual-test-${randomUUID()}@proswppp.co>`;
  const receipt = await notify({
    to: recipient,
    sender,
    subject: email.subject,
    bodyText: email.bodyText,
    bodyHtml: email.bodyHtml,
    messageId,
  });
  return {
    ok: true,
    isTest: true,
    to: recipient,
    sender: receipt?.sender || sender,
    subject: email.subject,
    count: email.totalCount,
    shown: email.shownCount,
    providerId: receipt?.id || null,
  };
}
