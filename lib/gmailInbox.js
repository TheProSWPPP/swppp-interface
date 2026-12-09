// Unified inbox over the .co Workspace mailboxes (dc@/jg@/th@proswppp.co), via
// per-mailbox OAuth (refresh token stored in sdr_inbox_accounts). Both SDR and the
// TX05 permit outreach ship from these mailboxes, so one inbox covers both channels.
// Raw fetch against Google's OAuth + Gmail REST APIs — no SDK dependency.

import {summarizeGmailHeaders} from './sdrOutgoingReplyEvidence.js';

const OAUTH_AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const OAUTH_TOKEN = "https://oauth2.googleapis.com/token";
const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";

export const GMAIL_SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.modify",
  // Read-only use: listSendAs() reads the display name each address sends under. Tokens
  // without this permission need consent again. Only an explicit insufficient-permission
  // response indicates that gap; a 404 can instead mean the request URL is wrong.
  "https://www.googleapis.com/auth/gmail.settings.basic",
  "openid",
  "email",
];

function cfg() {
  return {
    clientId: process.env.GOOGLE_OAUTH_CLIENT_ID,
    clientSecret: process.env.GOOGLE_OAUTH_CLIENT_SECRET,
    redirect:
      process.env.GOOGLE_OAUTH_REDIRECT ||
      `${process.env.PUBLIC_BASE_URL || "https://swppp-interface-production.up.railway.app"}/api/sdr/inbox/oauth/callback`,
  };
}

export function isConfigured() {
  const c = cfg();
  return !!(c.clientId && c.clientSecret);
}

// Step 1: the consent URL. access_type=offline + prompt=consent so Google returns a
// refresh token; login_hint nudges the user toward the mailbox they're connecting.
export function buildAuthUrl({ state, loginHint }) {
  const c = cfg();
  const p = new URLSearchParams({
    client_id: c.clientId,
    redirect_uri: c.redirect,
    response_type: "code",
    scope: GMAIL_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  if (loginHint) p.set("login_hint", loginHint);
  return `${OAUTH_AUTH}?${p.toString()}`;
}

function decodeJwtEmail(idToken) {
  try {
    const payload = JSON.parse(Buffer.from(idToken.split(".")[1], "base64").toString("utf8"));
    return (payload.email || "").toLowerCase() || null;
  } catch {
    return null;
  }
}

// Step 2: exchange the auth code for tokens. Returns the granted mailbox email so the
// caller can bind the refresh token to the right sdr_mailbox.
export async function exchangeCode(code) {
  const c = cfg();
  const res = await fetch(OAUTH_TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: c.clientId,
      client_secret: c.clientSecret,
      redirect_uri: c.redirect,
      grant_type: "authorization_code",
    }),
    signal: AbortSignal.timeout(30000),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(`token exchange failed: ${j.error || res.status} ${j.error_description || ""}`);
  const email = decodeJwtEmail(j.id_token) || (await fetchEmail(j.access_token));
  return { refreshToken: j.refresh_token || null, accessToken: j.access_token, email, expiresIn: j.expires_in };
}

async function fetchEmail(accessToken) {
  try {
    const r = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(15000),
    });
    const j = await r.json();
    return (j.email || "").toLowerCase() || null;
  } catch {
    return null;
  }
}

// Exchange a stored refresh token for a fresh access token (cached by the caller).
export async function refreshAccessToken(refreshToken) {
  const c = cfg();
  const res = await fetch(OAUTH_TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      refresh_token: refreshToken,
      client_id: c.clientId,
      client_secret: c.clientSecret,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(30000),
  });
  const j = await res.json();
  if (!res.ok) throw Object.assign(new Error(`token refresh failed: ${j.error || res.status} ${j.error_description || ""}`), {
    needsReconnect: j.error === 'invalid_grant', oauthError: j.error || null,
  });
  return { accessToken: j.access_token, expiresIn: j.expires_in };
}

async function gmail(accessToken, path, { method = "GET", body } = {}) {
  const res = await fetch(`${GMAIL}${path}`, {
    method,
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`Gmail ${method} ${path} → ${res.status}: ${j.error?.message || ""}`);
    err.status = res.status;
    err.reason = j.error?.errors?.[0]?.reason || null;
    throw err;
  }
  return j;
}

function header(headers, name) {
  const h = (headers || []).find((x) => x.name.toLowerCase() === name.toLowerCase());
  return h?.value || null;
}

// Pull the bare lowercase email out of a header value ("Name <a@b.com>" → "a@b.com").
// A To/Cc header can carry several comma-separated addresses, so callers split first.
function addrOf(value) {
  if (!value) return null;
  const m = String(value).match(/<([^>]+)>/);
  const raw = (m ? m[1] : value).trim().toLowerCase();
  return raw.includes("@") ? raw.replace(/^["']|["']$/g, "") : null;
}

// Walk a Gmail payload tree → best-effort plain-text body (falls back to stripped HTML).
function extractBody(payload) {
  if (!payload) return "";
  const decode = (data) => Buffer.from((data || "").replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
  if (payload.mimeType === "text/plain" && payload.body?.data) return decode(payload.body.data);
  if (payload.parts) {
    const plain = payload.parts.find((p) => p.mimeType === "text/plain");
    if (plain?.body?.data) return decode(plain.body.data);
    const html = payload.parts.find((p) => p.mimeType === "text/html");
    if (html?.body?.data) return decode(html.body.data).replace(/<[^>]+>/g, " ").replace(/\s+\n/g, "\n");
    for (const p of payload.parts) {
      const nested = extractBody(p);
      if (nested) return nested;
    }
  }
  if (payload.body?.data) return decode(payload.body.data);
  return "";
}

// Walk a Gmail payload tree → the raw text/html part (decoded, NOT stripped) so the UI
// can render the real email. Returns "" when the message is plain-text only.
function extractHtml(payload) {
  if (!payload) return "";
  const decode = (data) => Buffer.from((data || "").replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
  if (payload.mimeType === "text/html" && payload.body?.data) return decode(payload.body.data);
  if (payload.parts) {
    const html = payload.parts.find((p) => p.mimeType === "text/html");
    if (html?.body?.data) return decode(html.body.data);
    for (const p of payload.parts) {
      const nested = extractHtml(p);
      if (nested) return nested;
    }
  }
  return "";
}

// List inbox threads (received mail). Returns light metadata per thread for the list view.
// Every header on a single message, unfiltered.
//
// getThread() returns a curated subset, which is enough to render a thread and useless for
// working out WHO sent something. The headers that answer that are the ones it drops:
// `X-Google-Original-From` appears when Gmail rewrote the From, `Sender` appears on delegated
// sends, and the `Received` chain plus `Message-ID` domain identify the sending system.
export async function getMessageHeaders(accessToken, messageId) {
  const m = await gmail(accessToken, `/messages/${messageId}?format=metadata`);
  return {
    id: m.id,
    threadId: m.threadId,
    labelIds: m.labelIds || [],
    headers: (m.payload?.headers || []).map((h) => ({ name: h.name, value: h.value })),
  };
}

// The display name each address actually sends under, straight from Google.
//
// Why this exists: every outbound header is built as `From: <bare address>` with no display
// name (see sendReply/sendMail), so Gmail supplies the name from these sendAs settings. When
// cold drips started going out as "Derek Chinners" from other people's mailboxes there was no
// way to see what Google thought each mailbox was called, and the cause got misdiagnosed
// twice. `treatAsAlias` matters: an alias entry on one account can carry a different
// displayName for the same address than that address's own account does.
export async function listSendAs(accessToken) {
  let j;
  try {
    j = await gmail(accessToken, "/settings/sendAs");
  } catch (e) {
    // Only a confirmed permission failure establishes a scope gap. A missing endpoint,
    // account policy, quota or other provider failure is not proof that OAuth must change.
    if (e.status === 403 && (e.reason === 'insufficientPermissions' || /insufficient.*permission|insufficient.*scope/i.test(e.message))) {
      throw Object.assign(
        new Error("needs reconnect: Gmail requires the gmail.settings.basic permission"),
        { status: e.status, needsReconnect: true },
      );
    }
    throw e;
  }
  return (j.sendAs || []).map((s) => ({
    sendAsEmail: s.sendAsEmail,
    displayName: s.displayName || null,
    isPrimary: !!s.isPrimary,
    isDefault: !!s.isDefault,
    treatAsAlias: !!s.treatAsAlias,
    verificationStatus: s.verificationStatus || null,
  }));
}

export async function listThreads(accessToken, { q = "in:inbox", maxResults = 25 } = {}) {
  return (await listThreadPage(accessToken, { query: q, maxResults })).threads;
}

function receivedAt(message) {
  const ms = Number(message?.internalDate);
  return message?.internalDate && Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null;
}

// Run fn over items with at most `limit` in flight (Gmail counts quota per user per minute, and
// 25 simultaneous thread reads per mailbox per page tripped "Units per minute per user").
async function mapLimited(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const width = Math.max(1, Math.min(items.length, Number.isFinite(limit) ? limit : items.length));
  await Promise.all(Array.from({ length: width }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  }));
  return out;
}

// metadataCache (optional, Map-like get/set): thread id -> { historyId, value }. Gmail bumps a
// thread's historyId on every change (new message, label/read change), so an unchanged historyId
// lets us reuse the earlier metadata read instead of spending another threads.get.
// full: read each thread once with format=full (120 units) instead of metadata (40) and add the
// bodies, for callers that would otherwise read it again with getThread (40 + 120).
// skip(id, historyId): true leaves that thread unread and returns { id, historyId, unchanged: true }.
export async function listThreadPage(accessToken, { query = 'in:inbox', pageToken, maxResults = 25, metadataCache = null, concurrency = Infinity, full: withBodies = false, skip = null } = {}) {
  const list = await gmail(accessToken, `/threads?q=${encodeURIComponent(query)}&maxResults=${maxResults}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`);
  const threads = list.threads || [];
  const out = await mapLimited(threads, concurrency, async (t) => {
      if (skip && t.historyId && skip(t.id, t.historyId)) return { id: t.id, historyId: t.historyId, unchanged: true };
      const cached = metadataCache && t.historyId ? metadataCache.get(t.id) : null;
      if (cached && cached.historyId === t.historyId) return cached.value;
      const full = await gmail(accessToken, withBodies ? `/threads/${t.id}?format=full` : `/threads/${t.id}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=Message-ID&metadataHeaders=In-Reply-To&metadataHeaders=References&metadataHeaders=Auto-Submitted&metadataHeaders=Precedence&metadataHeaders=X-Autoreply&metadataHeaders=X-Autorespond`);
      const msgs = full.messages || [];
      const last = msgs[msgs.length - 1];
      const h = last?.payload?.headers;
      // SENT label on the last message → the latest activity in this thread is outbound
      // (a send). The overview uses this to label sends vs replies and to match the
      // counterparty on the To address (sends) as well as the From (replies).
      const lastOutbound = (last?.labelIds || []).includes("SENT");
      // Preserve the From/To matching contract used by the legacy reply watcher. Copied
      // contacts remain separate display data until their project identity is verified.
      // Every email that appears anywhere in the thread (From + each To across all
      // messages), deduped + lowercased. The overview matches a thread to a lead by ANY
      // participant, so a B2B reply from a different person on the same thread (we email
      // Todd, his colleague Kyle replies) still resolves to the lead we outreached.
      const participants = [
        ...new Set(
          msgs.flatMap((m) => {
            const hh = m.payload?.headers;
            return [header(hh, "From"), header(hh, "To")]
              .filter(Boolean)
              .flatMap((v) => String(v).split(","))
              .map((v) => addrOf(v))
              .filter(Boolean);
          }),
        ),
      ];
      const ccParticipants = [...new Set(msgs.flatMap(m => String(header(m.payload?.headers, 'Cc') || '')
        .split(',').map(addrOf).filter(Boolean)))];
      const value = {
        id: t.id,
        subject: header(h, "Subject"),
        from: header(h, "From"),
        to: header(h, "To"),
        date: header(h, "Date"),
        snippet: last?.snippet || t.snippet || "",
        messageCount: msgs.length,
        unread: msgs.some((m) => (m.labelIds || []).includes("UNREAD")),
        lastOutbound,
        lastMessageId: last?.id || null,
        participants,
        ccParticipants,
        receivedAt: receivedAt(last),
        messages: msgs.map(m => ({ id: m.id, from: header(m.payload?.headers,'From'), to: header(m.payload?.headers,'To'), cc: header(m.payload?.headers,'Cc'),
          subject: header(m.payload?.headers,'Subject'), snippet: m.snippet || '', messageId: header(m.payload?.headers,'Message-ID'),
          inReplyTo: header(m.payload?.headers,'In-Reply-To'), references: header(m.payload?.headers,'References'),
          autoSubmitted: header(m.payload?.headers,'Auto-Submitted'), precedence: header(m.payload?.headers,'Precedence'), xAutoreply: header(m.payload?.headers,'X-Autoreply') || header(m.payload?.headers,'X-Autorespond'),
          receivedAt: receivedAt(m), lastOutbound: (m.labelIds || []).includes('SENT'),
          headerEvidence: summarizeGmailHeaders(m.payload?.headers,m.threadId),
          ...(withBodies ? { date: header(m.payload?.headers,'Date'), unread: (m.labelIds || []).includes('UNREAD'), body: extractBody(m.payload), html: extractHtml(m.payload) } : {}) })),
        ...(withBodies ? { full: true, historyId: t.historyId || full.historyId || null } : {}),
      };
      if (metadataCache && t.historyId) metadataCache.set(t.id, { historyId: t.historyId, value });
      return value;
  });
  return { threads: out, nextPageToken: list.nextPageToken || null };
}

// Full thread → all messages with decoded bodies + the headers needed to reply in-thread.
export async function getThread(accessToken, threadId) {
  const full = await gmail(accessToken, `/threads/${threadId}?format=full`);
  const messages = (full.messages || []).map((m) => {
    const h = m.payload?.headers;
    return {
      id: m.id,
      from: header(h, "From"),
      to: header(h, "To"),
      cc: header(h, "Cc"),
      subject: header(h, "Subject"),
      date: header(h, "Date"),
      messageId: header(h, "Message-ID"),
      references: header(h, "References"),
      inReplyTo: header(h, "In-Reply-To"),
      autoSubmitted: header(h, "Auto-Submitted"),
      precedence: header(h, "Precedence"),
      xAutoreply: header(h, "X-Autoreply") || header(h, "X-Autorespond"),
      unread: (m.labelIds || []).includes("UNREAD"),
      snippet: m.snippet || "",
      body: extractBody(m.payload),
      html: extractHtml(m.payload), // raw HTML part (if any) for Gmail-style rendering
      receivedAt: receivedAt(m),
      lastOutbound: (m.labelIds || []).includes('SENT'),
    };
  });
  return { id: threadId, messages };
}

function base64url(s) {
  return Buffer.from(s).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// Reply within a thread. Threads via In-Reply-To/References so Gmail keeps the conversation.
// RFC 2047 encode a header value when it carries non-ASCII (e.g. an em-dash in the
// subject). Without this the raw UTF-8 bytes land in the header and render as mojibake
// ("Ã¢Â€Â—"), and Gmail won't thread the reply because the subject no longer matches the
// original — it spawns a brand-new thread. Pure-ASCII values are left untouched.
function sanitizeHeader(value) {
  return String(value || "").replace(/[\r\n]+/g, " ").trim();
}

function encodeHeader(value) {
  const s = sanitizeHeader(value);
  if (/^[\x00-\x7F]*$/.test(s)) return s;
  return `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
}

export async function sendReply(accessToken, { threadId, from, to, subject, bodyText, inReplyTo, references }) {
  const cleanSubject = sanitizeHeader(subject);
  const subj = /^re:/i.test(cleanSubject) ? cleanSubject : `Re: ${cleanSubject}`.trim();
  const cleanInReplyTo = sanitizeHeader(inReplyTo);
  const refs = [sanitizeHeader(references), cleanInReplyTo].filter(Boolean).join(" ").trim();
  const raw = base64url(
    [
      `From: ${sanitizeHeader(from)}`,
      `To: ${addrList(to)}`,
      `Subject: ${encodeHeader(subj)}`,
      cleanInReplyTo ? `In-Reply-To: ${cleanInReplyTo}` : null,
      refs ? `References: ${refs}` : null,
      'Content-Type: text/plain; charset="UTF-8"',
      "MIME-Version: 1.0",
      "",
      bodyText || "",
    ]
      .filter((x) => x !== null)
      .join("\r\n"),
  );
  return gmail(accessToken, `/messages/send`, { method: "POST", body: { raw, threadId } });
}

// Normalize a comma/semicolon-separated recipient string into a clean "a@b, c@d" list.
function addrList(v) {
  if (!v) return "";
  return String(v)
    .split(/[,;\r\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .join(", ");
}

function escapeHtml(s) {
  return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// General-purpose send: To/Cc/Bcc, optional threading, plain-text or multipart/alternative
// (text + html). Powers reply, reply-all and forward. Gmail honors a Bcc header on a raw
// send and strips it from the stored copy, so blind recipients work without a separate API.
export async function sendMail(
  accessToken,
  { threadId, from, to, cc, bcc, subject, bodyText, bodyHtml, inReplyTo, references, messageId } = {},
) {
  const headers = [`From: ${sanitizeHeader(from)}`, `To: ${addrList(to)}`];
  if (addrList(cc)) headers.push(`Cc: ${addrList(cc)}`);
  if (addrList(bcc)) headers.push(`Bcc: ${addrList(bcc)}`);
  headers.push(`Subject: ${encodeHeader(subject || "")}`);
  const cleanInReplyTo = sanitizeHeader(inReplyTo);
  const cleanReferences = sanitizeHeader(references);
  if (cleanInReplyTo) headers.push(`In-Reply-To: ${cleanInReplyTo}`);
  if (cleanReferences) headers.push(`References: ${cleanReferences}`);
  if (messageId && /^<[^\s<>]+@[^\s<>]+>$/.test(messageId)) headers.push(`Message-ID: ${messageId}`);
  headers.push("MIME-Version: 1.0");

  let mime;
  if (bodyHtml) {
    const boundary = `swppp_${Buffer.from(`${Date.now()}_${Math.random()}`).toString("hex").slice(0, 28)}`;
    mime = [
      ...headers,
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      "",
      `--${boundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      "",
      bodyText || "",
      `--${boundary}`,
      'Content-Type: text/html; charset="UTF-8"',
      "",
      bodyHtml,
      `--${boundary}--`,
      "",
    ].join("\r\n");
  } else {
    mime = [...headers, 'Content-Type: text/plain; charset="UTF-8"', "", bodyText || ""].join("\r\n");
  }
  const payload = { raw: base64url(mime) };
  if (threadId) payload.threadId = threadId;
  return gmail(accessToken, `/messages/send`, { method: "POST", body: payload });
}

// --- Body composers (shared by the server's /compose endpoint) -----------------
function fwdHeaderLines(msg) {
  return [
    `From: ${msg?.from || ""}`,
    `Date: ${msg?.date || ""}`,
    `Subject: ${msg?.subject || ""}`,
    `To: ${msg?.to || ""}`,
    msg?.cc ? `Cc: ${msg.cc}` : null,
  ].filter(Boolean);
}

// Strip OUR OWN open-tracking pixel from HTML we're about to forward. A lead's reply
// usually quotes our original outgoing email beneath it, pixel and all. Without this, the
// rep (or Derek) opening the forwarded copy re-fires the pixel and gets counted as a LEAD
// open — inflating the open count and muddying high-intent. Matches any <img> whose src
// points at /api/sdr/track/open/ (absolute or relative). Only touches our pixel; the
// lead's own content/signature is untouched.
export function stripTrackingPixels(html) {
  if (!html || typeof html !== "string") return html;
  return html.replace(/<img\b[^>]*\/api\/sdr\/track\/open\/[^>]*>/gi, "");
}

// Crude HTML→text for the plain-text alternative of a signature (mail clients render the HTML
// part; this is just the fallback). Drops tags, turns <br>/<div>/<p> into newlines.
function htmlToText(html) {
  return String(html || "")
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/(div|p|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Reply text: the user's note, optional sender signature, then the original quoted "> " line by
// line, like every mail client. signatureHtml is optional — passed for manual inbox replies.
export function buildReplyText(note, msg, signatureHtml) {
  const quoted = (msg?.body || "").split("\n").map((l) => `> ${l}`).join("\n");
  const sig = htmlToText(signatureHtml);
  return `${note || ""}${sig ? `\n\n${sig}` : ""}\n\nOn ${msg?.date || ""}, ${msg?.from || ""} wrote:\n${quoted}`;
}

// Reply html: the note (line breaks preserved), optional signature, then the quoted original in a
// Gmail-style blockquote. Our own tracking pixel is stripped from the quote for the same reason
// as forwards — re-opening the quoted copy must not re-fire it.
export function buildReplyHtml(note, msg, signatureHtml) {
  const noteHtml = escapeHtml(note || "").replace(/\n/g, "<br>");
  const sig = (signatureHtml || "").trim();
  const original =
    msg?.html && msg.html.trim()
      ? stripTrackingPixels(msg.html)
      : `<div style="white-space:pre-wrap">${escapeHtml(msg?.body || "")}</div>`;
  const hdr = `On ${escapeHtml(msg?.date || "")}, ${escapeHtml(msg?.from || "")} wrote:`;
  return (
    `<div>${noteHtml}</div>` +
    (sig ? `<br><div>${sig}</div>` : "") +
    `<br><div style="color:#475569">${hdr}</div>` +
    `<blockquote style="margin:0 0 0 8px;border-left:2px solid #e2e8f0;padding-left:12px;color:#475569">${original}</blockquote>`
  );
}

export function buildForwardText(note, msg, signatureHtml) {
  const sig = htmlToText(signatureHtml);
  return `${note || ""}${sig ? `\n\n${sig}` : ""}\n\n---------- Forwarded message ----------\n${fwdHeaderLines(msg).join("\n")}\n\n${msg?.body || ""}`;
}

// Forward html: the user's note on top, optional sender signature, then the original message's
// real HTML (or a pre-wrapped text fallback) inside a quoted block, so formatting survives.
// signatureHtml is optional — the auto reply-watch forward passes none (internal rep forward).
export function buildForwardHtml(note, msg, signatureHtml) {
  const hdr = fwdHeaderLines(msg)
    .map((l) => {
      const i = l.indexOf(": ");
      return `<b>${escapeHtml(l.slice(0, i))}:</b> ${escapeHtml(l.slice(i + 2))}`;
    })
    .join("<br>");
  const original =
    msg?.html && msg.html.trim()
      ? stripTrackingPixels(msg.html)
      : `<div style="white-space:pre-wrap">${escapeHtml(msg?.body || "")}</div>`;
  const noteHtml = escapeHtml(note || "").replace(/\n/g, "<br>");
  const sig = (signatureHtml || "").trim();
  return (
    `<div>${noteHtml}</div>` +
    (sig ? `<br><div>${sig}</div>` : "") +
    `<br>` +
    `<div style="border-left:2px solid #e2e8f0;padding-left:12px;color:#475569">` +
    `<div style="margin-bottom:8px">---------- Forwarded message ----------<br>${hdr}</div>${original}</div>`
  );
}

export async function markThreadRead(accessToken, threadId) {
  return gmail(accessToken, `/threads/${threadId}/modify`, {
    method: "POST",
    body: { removeLabelIds: ["UNREAD"] },
  });
}
