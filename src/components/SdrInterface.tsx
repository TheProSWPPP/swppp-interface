import { isTeamSender } from "./sdr/teamSender";
import {DraftReplacementReview} from './sdr/DraftReplacementReview';
import {previewEmailDocument, firstTouchPreview} from '../lib/sdrPreviewEmail';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronsUpDown,
  ExternalLink,
  Clock,
  Flame,
  Inbox,
  Calendar,
  ListChecks,
  Mail,
  MousePointerClick,
  Phone,
  RefreshCw,
  Reply,
  ReplyAll,
  Forward,
  Copy,
  Bell,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  StickyNote,
  Target,
  X,
  XCircle,
  Eye,
} from "lucide-react";
import {
  clearSession,
  getToken,
  getUser,
  pipedriveLeadUrl,
  bidInviteChipLabel,
  sdrApi,
  setSession,
  type SdrDraft,
  type SdrEngagementLead,
  type SdrEngagementSummary,
  type SdrLead,
  type SdrLeadDetail,
  type SdrLeadsResponse,
  type SdrLeadFilters,
  type SdrMailbox,
  type SdrSequence,
  type SdrSequenceStep,
  type SdrSettings,
  type SdrFirstTouchTemplate,
  type SdrTriggerType,
  type SdrUser,
  type SdrUserPublic,
  type SdrInboxAccount,
  type SdrInboxThread,
  type SdrInboxMessage,
  type InboxCoverage,
} from "../lib/sdrApi";
import { cn } from "../utils";
import { inboxCoverageSummary } from "./sdr/inboxReadStatus";
import { displayTitle } from "../lib/displayText";
import { autoSendQueueNote, softBatchCategory } from "./sdr/queueNotes";
import { mailboxStatus, healthScoreText } from "./sdr/mailboxDisplay";
import { failureSupersededByLaterEmail } from "./sdr/leadBadges";

// Mirrors the gate in lib/sendRamp.js. Not imported from there: that module is server-side
// JS with no types, and `tsc -b` fails the build on it (TS7016). Keep the two in step.
const BOUNCE_WARN_RATE = 0.04;
const BOUNCE_HIGH_RATE = 0.08;
import CampaignsView from "./nurture/CampaignsView";
import ListsView from "./nurture/ListsView";
import ContactsView from "./nurture/ContactsView";
import AutomationsView from "./nurture/AutomationsView";
import PermitsTab from "./permits/PermitsTab";
import TeamView from "./sdr/TeamView";
import LinkedinReview from "./sdr/LinkedinReview";
import CrmFollowUps from "./sdr/CrmFollowUps";
import CrmLeadHistory from "./sdr/CrmLeadHistory";
import OutreachConflict from "./sdr/OutreachConflict";
import SdrWorkspace from "./sdr/dashboard/SdrWorkspace";
import SenderVerification from "./sdr/dashboard/SenderVerification";

import RecentRepliesInbox from "./sdr/dashboard/RecentRepliesInbox";
import type { ReplyContext } from "../lib/sdrOperationsApi";
const SdrDashboard = lazy(() => import("./sdr/dashboard/SdrDashboard"));

type SdrTab = "leads" | "queue" | "engaged" | "inbox" | "dashboard" | "mailboxes" | "templates" | "sequences" | "permits" | "team" | "followups" | "linkedin";
type OutreachLane = "cold" | "nurture";
type NurtureTab = "campaigns" | "lists" | "contacts" | "automations";

const LANE_KEY = "swppp_outreach_lane";
function getLane(): OutreachLane {
  return localStorage.getItem(LANE_KEY) === "nurture" ? "nurture" : "cold";
}
function setLaneStored(l: OutreachLane) {
  localStorage.setItem(LANE_KEY, l);
}

const TRIGGER_LABELS: Record<SdrTriggerType, string> = {
  AGC: "Awarded GC",
  LBA: "Low Bid Apparent",
  CM: "Construction Manager",
  PB: "Project Bidder",
};

const TRIGGER_COLORS: Record<SdrTriggerType, string> = {
  AGC: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  LBA: "bg-sky-50 text-sky-700 ring-sky-200",
  CM: "bg-violet-50 text-violet-700 ring-violet-200",
  PB: "bg-amber-50 text-amber-700 ring-amber-200",
};

const STATUS_COLORS: Record<SdrDraft["status"], string> = {
  pending: "bg-slate-100 text-slate-700",
  edited: "bg-brand-100 text-brand-700",
  approved: "bg-brand-100 text-brand-700",
  sent: "bg-emerald-100 text-emerald-700",
  rejected: "bg-rose-100 text-rose-700",
  failed: "bg-rose-100 text-rose-700",
  cancelled: "bg-slate-100 text-slate-500",
};

// Dedup signal. IMPORTANT: "contacted_*" reflects when the CONTACT (person) was last
// emailed in Pipedrive across ANY project — it is a person-level dedup hint, NOT proof
// this specific lead was outreached. Only "sequenced" (lead-level Sequence_Started) and
// our own sends (outreached_by) mean THIS lead was actually worked.
const OUTREACH_BADGE: Record<string, { label: string; cls: string }> = {
  contacted_recent: { label: "Contact emailed", cls: "bg-amber-50 text-amber-700 ring-amber-200" },
  sequenced: { label: "In sequence", cls: "bg-rose-50 text-rose-700 ring-rose-200" },
  contacted_stale: { label: "Contact emailed · old", cls: "bg-slate-100 text-slate-500 ring-slate-200" },
  clear: { label: "Not contacted", cls: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
};

// "In sequence" must mean OUR active Apollo enrollment (send_status), not Pipedrive's
// Sequence_Started field — that field stays set after a Pipedrive sequence finishes, so it
// falsely reads "In sequence". Interface sends keep the badge; everything else falls back to
// the contact-emailed (dedup) status by recency.
function effectiveContactStatus(status?: string | null, sendStatus?: string | null, days?: number | null): string | null {
  if (sendStatus === "enrolled" || sendStatus === "sent") return "sequenced";
  if (status === "sequenced") {
    if (days == null) return "clear";
    return days <= 60 ? "contacted_recent" : "contacted_stale";
  }
  return status ?? null;
}

function OutreachBadge({ status, days, sendStatus }: { status?: string | null; days?: number | null; sendStatus?: string | null }) {
  const eff = effectiveContactStatus(status, sendStatus, days);
  if (!eff || !OUTREACH_BADGE[eff]) return null;
  const { label, cls } = OUTREACH_BADGE[eff];
  const title =
    eff === "clear"
      ? "No prior email to this contact found in Pipedrive"
      : eff === "sequenced"
        ? "In an active Apollo sequence via our interface"
        : `This CONTACT was emailed ${days ?? "?"}d ago in Pipedrive — across any project, not proof this lead was outreached. Dedup hint.`;
  return (
    <span title={title} className={cn("text-xs font-semibold px-2 py-0.5 rounded-full ring-1 ring-inset", cls)}>
      {label}
      {typeof days === "number" && eff !== "clear" && eff !== "sequenced"
        ? ` · ${daysAgoLabel(days)}`
        : ""}
    </span>
  );
}

const SEND_STATUS_COLORS: Record<string, string> = {
  enrolled: "bg-brand-100 text-brand-700",
  sent: "bg-emerald-100 text-emerald-700",
  replied: "bg-emerald-100 text-emerald-800",
  bounced: "bg-rose-100 text-rose-700",
  unsubscribed: "bg-slate-200 text-slate-600",
  failed: "bg-rose-100 text-rose-700",
};

function formatRelative(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  const diff = (d.getTime() - Date.now()) / 1000;
  const abs = Math.abs(diff);
  const tense = diff < 0 ? "ago" : "from now";
  if (abs < 60) return `${Math.round(abs)}s ${tense}`;
  if (abs < 3600) return `${Math.round(abs / 60)}m ${tense}`;
  if (abs < 86400) return `${Math.round(abs / 3600)}h ${tense}`;
  return `${Math.round(abs / 86400)}d ${tense}`;
}

// "days ago" in plain English. days is a floored absolute-time difference, so 0 means
// "earlier today / a few hours ago" — never render the bare "0d ago" (reads like a bug).
function daysAgoLabel(days: number | null | undefined): string {
  if (typeof days !== "number") return "Never";
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  return `${days}d ago`;
}

// Floored days since an ISO timestamp; null when absent/unparseable.
function daysFromIso(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return Math.floor((Date.now() - t) / 86400000);
}

// Per-lead outreach attribution (from sdr_outreach_log): who sent + which system.
// Falls back to a sent-draft rep, then to nothing. Never invents a Pipedrive owner.
function outreachAttribution(lead: SdrLead): { who: string; src: string; title: string } | null {
  if (lead.outreach_source === "interface") {
    return {
      who: lead.outreach_sender_email || lead.outreach_sender_name || "Interface",
      src: "Interface",
      title: "Sent from this interface via Apollo",
    };
  }
  if (lead.outreach_source === "pipedrive") {
    return {
      who: lead.outreach_sender_name || lead.outreach_sender_email || "Pipedrive",
      src: "Pipedrive",
      title: "Sent from a Pipedrive-connected mailbox",
    };
  }
  if (lead.outreached_by) {
    return {
      who: lead.outreached_by,
      src: "Interface",
      title: lead.initiated_by === "automatic" ? "Auto-outreached by the engine" : "Outreached manually via this interface",
    };
  }
  return null;
}

function initials(name: string): string {
  return name.split(/\s+/).map((s) => s[0]).join("").slice(0, 2).toUpperCase();
}

// --------------------------------------------------------------------------
// Toasts (lightweight, local)
// --------------------------------------------------------------------------

interface Toast {
  id: number;
  kind: "success" | "error";
  text: string;
}

function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);
  const push = useCallback((kind: Toast["kind"], text: string) => {
    const id = nextId.current++;
    setToasts((t) => [...t, { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === "error" ? 8000 : 4000);
  }, []);
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  return { toasts, push, dismiss };
}

function ToastStack({ toasts, dismiss }: { toasts: Toast[]; dismiss: (id: number) => void }) {
  if (!toasts.length) return null;
  return (
    <div className="fixed bottom-4 right-4 z-50 space-y-2 max-w-sm">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={cn(
            "flex items-start gap-2 rounded-xl px-4 py-3 text-sm shadow-lg border",
            t.kind === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-rose-50 border-rose-200 text-rose-800",
          )}
        >
          {t.kind === "success" ? (
            <CheckCircle2 className="h-4 w-4 mt-0.5 flex-shrink-0" />
          ) : (
            <AlertCircle className="h-4 w-4 mt-0.5 flex-shrink-0" />
          )}
          <span className="flex-1">{t.text}</span>
          <button onClick={() => dismiss(t.id)} className="text-current opacity-50 hover:opacity-100">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}

// --------------------------------------------------------------------------
// Root
// --------------------------------------------------------------------------

export default function SdrInterface() {
  const [user, setUser] = useState<SdrUser | null>(() => getUser());
  const isSignedIn = !!user && !!getToken();

  // JWT expired mid-session (12h TTL) → bounce back to the picker cleanly
  useEffect(() => {
    const onExpired = () => setUser(null);
    window.addEventListener("sdr-session-expired", onExpired);
    return () => window.removeEventListener("sdr-session-expired", onExpired);
  }, []);

  if (!isSignedIn) {
    return <UserPicker onSignIn={setUser} />;
  }

  return <SdrSignedIn user={user!} onSignOut={() => { clearSession(); setUser(null); }} />;
}

// --------------------------------------------------------------------------
// User picker (passwordless)
// --------------------------------------------------------------------------

function UserPicker({ onSignIn }: { onSignIn: (u: SdrUser) => void }) {
  const [users, setUsers] = useState<SdrUserPublic[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // Mirrors the server's REQUIRE_PASSWORD flag. Defaults false, so unless an
  // operator deliberately turns it on this stays the one-click picker it was.
  const [requirePassword, setRequirePassword] = useState(false);
  const [pending, setPending] = useState<SdrUserPublic | null>(null);
  const [password, setPassword] = useState("");

  useEffect(() => {
    sdrApi
      .listUsers()
      .then((d) => {
        setUsers(d.users);
        setRequirePassword(d.require_password === true);
      })
      .catch((e) => setError(e.message));
  }, []);

  async function pick(username: string, pw?: string) {
    setBusy(username);
    setError(null);
    try {
      const { token, user } = await sdrApi.login(username, pw);
      setSession(token, user);
      onSignIn(user);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  function onPickUser(u: SdrUserPublic) {
    if (!requirePassword) return pick(u.username);
    setPending(u);
    setPassword("");
    setError(null);
  }

  if (requirePassword && pending) {
    return (
      <div className="max-w-sm mx-auto py-12">
        <div className="text-center mb-6">
          <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-100 text-brand-700 mb-3">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <h2 className="text-2xl font-semibold text-slate-900">{pending.display_name}</h2>
          <p className="text-sm text-slate-500 mt-1">Enter your password to continue.</p>
        </div>
        {error && (
          <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 flex items-center gap-2">
            <AlertCircle className="h-4 w-4" />
            {error}
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (password) pick(pending.username, password);
          }}
          className="space-y-3"
        >
          <input
            type="password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm focus:border-brand-400 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!password || !!busy}
            className="w-full rounded-xl bg-brand-600 px-4 py-3 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
          >
            {busy ? "Signing in…" : "Sign in"}
          </button>
          <button
            type="button"
            onClick={() => { setPending(null); setError(null); }}
            className="w-full rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"
          >
            Back
          </button>
        </form>
        <p className="mt-4 text-center text-xs text-slate-400">
          Forgot it? An admin can reset it from the Team tab.
        </p>
      </div>
    );
  }

  return (
    <div className="max-w-xl mx-auto py-12">
      <div className="text-center mb-8">
        <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-100 text-brand-700 mb-3">
          <Sparkles className="h-6 w-6" />
        </div>
        <h2 className="text-2xl font-semibold text-slate-900">Who's working?</h2>
        <p className="text-sm text-slate-500 mt-1">
          {requirePassword
            ? "Pick your name, then enter your password."
            : "Pick your name to see your draft queue. No password — the dashboard already gates access."}
        </p>
      </div>
      {error && (
        <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 flex items-center gap-2">
          <AlertCircle className="h-4 w-4" />
          {error}
        </div>
      )}
      {!users && !error && (
        <div className="text-center text-slate-400 text-sm">Loading users…</div>
      )}
      {users && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {users.map((u) => (
            <button
              key={u.username}
              onClick={() => onPickUser(u)}
              disabled={!!busy}
              className={cn(
                "group flex items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-left transition-all duration-200 hover:border-brand-300 hover:shadow-sm",
                busy === u.username && "opacity-50",
              )}
            >
              <div className="h-10 w-10 rounded-full bg-brand-100 text-brand-700 flex items-center justify-center font-bold">
                {initials(u.display_name)}
              </div>
              <div className="flex-1">
                <div className="text-sm font-semibold text-slate-900">{u.display_name}</div>
                {/* No role badge: /api/sdr/auth/users is unauthenticated (it fuels this
                    picker), so publishing `role` announced which seat is the admin to anyone
                    who could reach the page. Everyone recognises their own name without it. */}
                <div className="text-xs text-slate-500">{u.username}</div>
              </div>
              <ChevronRight className="h-4 w-4 text-slate-300 group-hover:text-brand-500" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// --------------------------------------------------------------------------
// Signed-in container with tabs
// --------------------------------------------------------------------------

// Read a ?lead=<id> param out of the hash (e.g. #/sdr?lead=abc) — used by the
// Pipedrive note backlink to open a specific lead's detail.
function readLeadParam(): string | null {
  const q = window.location.hash.split("?")[1];
  if (!q) return null;
  return new URLSearchParams(q).get("lead");
}

// Pipedrive-style notification bell: a count of replies waiting on us, with a dropdown that
// jumps straight to the thread. Fed by the same needs-reply list as the Inbox tab badge.
function NotificationBell({
  threads,
  hotLeads,
  onOpenThread,
  onOpenLead,
}: {
  threads: OverviewThread[];
  hotLeads: SdrEngagementSummary["leads"];
  onOpenThread: (t: { threadId: string; mailbox: string }) => void;
  onOpenLead: (l: SdrEngagementSummary["leads"][number]) => void;
}) {
  const [open, setOpen] = useState(false);
  const count = threads.length + hotLeads.length;
  const reason = (l: SdrEngagementSummary["leads"][number]) =>
    l.replies > 0 ? "replied" : l.clicks > 0 ? "clicked a link" : `opened ${l.opens}×`;
  return (
    <div className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        title={`${threads.length} ${threads.length === 1 ? "reply" : "replies"} waiting · ${hotLeads.length} priority ${hotLeads.length === 1 ? "lead" : "leads"}`}
        aria-label={`Notifications${count ? `: ${count}` : ""}`}
        className="sdr-notification-button"
      >
        <Bell className="h-4 w-4" />
        {count > 0 && (
          <span className="absolute -right-1 -top-1 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-cta-500 px-1 text-[10px] font-bold text-white">
            {count > 99 ? "99+" : count}
          </span>
        )}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-50 mt-2 w-80 overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-800 shadow-xl">
            {count === 0 ? (
              <div className="px-3 py-6 text-center text-sm text-slate-400">All caught up.</div>
            ) : (
              <div className="max-h-[28rem] overflow-y-auto">
                {threads.length > 0 && (
                  <>
                    <div className="border-b border-slate-100 bg-slate-50 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Replies waiting · {threads.length}
                    </div>
                    <div className="divide-y divide-slate-100">
                      {threads.map((t) => (
                        <button
                          key={`${t.mailbox}:${t.id}`}
                          onClick={() => { setOpen(false); onOpenThread({ threadId: t.id, mailbox: t.mailbox }); }}
                          className="block w-full px-3 py-2.5 text-left hover:bg-slate-50"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-sm font-medium text-slate-800">
                              {t.lead?.lead_title || t.permit?.contact_name || nameFromHeader(t.from) || "(unknown)"}
                            </span>
                            <span className="shrink-0 text-xs text-slate-400">
                              {t.date ? formatRelative(new Date(t.date).toISOString()) : ""}
                            </span>
                          </div>
                          <div className="truncate text-xs text-slate-500">{t.subject || "(no subject)"}</div>
                          <div className="truncate text-xs text-slate-400">
                            {nameFromHeader(t.from)} · {t.mailbox.split("@")[0]}
                          </div>
                        </button>
                      ))}
                    </div>
                  </>
                )}
                {hotLeads.length > 0 && (
                  <>
                    <div className="border-y border-slate-100 bg-slate-50 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Priority leads · {hotLeads.length}
                    </div>
                    <div className="divide-y divide-slate-100">
                      {hotLeads.map((l) => (
                        <button
                          key={l.draft_id}
                          onClick={() => { setOpen(false); onOpenLead(l); }}
                          className="block w-full px-3 py-2.5 text-left hover:bg-slate-50"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-sm font-medium text-slate-800">
                              {l.lead_title || `Lead ${l.pipedrive_lead_id}`}
                            </span>
                            <span className="shrink-0 text-xs text-slate-400">
                              {l.last_event_at ? formatRelative(l.last_event_at) : ""}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 text-xs">
                            <Flame className="h-3.5 w-3.5 text-cta-600" />
                            <span className="text-cta-700">{reason(l)}</span>
                            <span className="text-slate-400">· {l.contact_email_snapshot}</span>
                          </div>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function SdrSignedIn({ user, onSignOut }: { user: SdrUser; onSignOut: () => void }) {
  const [lane, setLane] = useState<OutreachLane>(() => getLane());
  const [tab, setTab] = useState<SdrTab>("dashboard");
  const [queueInitialFilter,setQueueInitialFilter]=useState<"open"|"failed">("open");
  const [leadsPreset, setLeadsPreset] = useState<"default" | "fresh" | "bad">("default");
  const [recentRepliesContext, setRecentRepliesContext] = useState<ReplyContext | null>(null);
  const [nurtureTab, setNurtureTab] = useState<NurtureTab>("campaigns");
  const [drillListId, setDrillListId] = useState<number | null>(null);
  // Deep-link from Pipedrive: open this lead's drawer at the console level.
  const [deepLeadId, setDeepLeadId] = useState<string | null>(() => readLeadParam());
  const [inboxLinkNotice,setInboxLinkNotice]=useState<string|null>(null);
  // LinkedIn stays hidden until the server says it is switched on (it is off in production).
  const [linkedinOn,setLinkedinOn]=useState(false);
  useEffect(()=>{let live=true;sdrApi.features().then(f=>{if(live)setLinkedinOn(f?.linkedin===true);},()=>{});return()=>{live=false;};},[]);
  useEffect(() => {
    const onHash = () => setDeepLeadId(readLeadParam());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  function closeDeepLead() {
    setDeepLeadId(null);
    setInboxLinkNotice(null);
    // strip ?lead= from the URL so it doesn't reopen on refresh
    const base = window.location.hash.split("?")[0] || "#/sdr";
    window.history.replaceState(null, "", base);
  }

  // Return trip from the Gmail OAuth consent (#/sdr?tab=inbox&connected=… | &error=…).
  useEffect(() => {
    const hash = window.location.hash;
    const qi = hash.indexOf("?");
    if (qi === -1) return;
    const params = new URLSearchParams(hash.slice(qi + 1));
    if (params.get("tab") === "inbox") setTab("inbox");
    const connected = params.get("connected");
    const error = params.get("error");
    if (connected) push("success", `Inbox connected: ${connected}`);
    if (error) push("error", `Inbox connect failed: ${error}`);
    if (connected || error) window.history.replaceState(null, "", hash.slice(0, qi));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Mailbox lookup shared by Queue (resolve UUID → email in draft detail)
  const [mailboxById, setMailboxById] = useState<Record<string, SdrMailbox>>({});
  useEffect(() => {
    sdrApi
      .listMailboxes()
      .then((d) => {
        const map: Record<string, SdrMailbox> = {};
        for (const m of d.mailboxes) map[m.id] = m;
        setMailboxById(map);
      })
      .catch(() => {});
  }, []);

  // Hot-lead count for the Priority tab badge — surfaces leads someone has been
  // engaging with (clicked, replied, or opened 3+ times) without opening the tab.
  const [hotCount, setHotCount] = useState(0);
  const [hotLeads, setHotLeads] = useState<SdrEngagementSummary["leads"]>([]);
  const hotLeadsRef = useRef<SdrEngagementSummary["leads"]>([]);
  useEffect(() => {
    let stop = false;
    // Badge + bell = hot leads not yet dismissed AND not yet seen (clicked into). Recompute
    // from the cached leads whenever a priority is clicked, so the count drops live.
    const recompute = () => {
      const dismissed = loadDismissed();
      const seen = loadSeen();
      const visible = hotLeadsRef.current.filter((l) => isHot(l) && !dismissed.has(l.draft_id) && !seen.has(l.draft_id));
      setHotCount(visible.length);
      setHotLeads(visible);
    };
    const load = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      sdrApi
        .engagementSummary({ engagedOnly: true })
        .then((s) => {
          if (stop) return;
          hotLeadsRef.current = s.leads;
          recompute();
        })
        .catch(() => {});
    };
    const onVisible = () => { if (!document.hidden) load(); };
    load();
    const iv = setInterval(load, 60_000);
    window.addEventListener("sdr:priority-seen", recompute);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stop = true;
      clearInterval(iv);
      window.removeEventListener("sdr:priority-seen", recompute);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // Replies waiting on us, polled independently of the Inbox view so the bell + tab badge
  // show from anywhere. We keep the full thread list (not just a count) so the notification
  // bell can list them.
  const [needsReplyThreads, setNeedsReplyThreads] = useState<OverviewThread[]>([]);
  const [pendingInbox, setPendingInbox] = useState<{ threadId?: string; mailbox?: string; leadId?: string } | null>(null);
  const goInbox = useCallback((target: { threadId?: string; mailbox?: string; leadId?: string }) => {
    setRecentRepliesContext(null);
    setPendingInbox(target);
    setTab("inbox");
  }, []);
  // Open a hot lead's drawer from the bell and mark it seen, so it drops off the bell.
  const openHotLead = useCallback((l: SdrEngagementSummary["leads"][number]) => {
    markPrioritySeen(l.draft_id);
    setDeepLeadId(l.pipedrive_lead_id);
  }, []);

  // Deep-link from a forwarded reply / high-intent email: #/sdr?inboxLead=<id> opens the INBOX
  // on that lead's conversation (so Derek lands where he can reply). Falls back to the lead
  // drawer when the lead has no inbox thread yet (e.g. a high-intent lead who opened but hasn't
  // replied — nothing is in the inbox to open).
  useEffect(() => {
    let generation = 0;
    const openInboxLink = () => {
      const hash = window.location.hash;
      const qi = hash.indexOf("?");
      const params = new URLSearchParams(qi === -1 ? "" : hash.slice(qi + 1));
      const inboxLead = params.get("inboxLead");
      const thread = params.get("thread"), mailbox = params.get("mailbox");
      // Session expired while this tab was open: sign in first and keep the link in the URL,
      // so it opens after sign-in instead of being consumed by a request that will be refused.
      if ((inboxLead || (thread && mailbox)) && !getToken()) {
        window.dispatchEvent(new Event("sdr-session-expired"));
        return;
      }
      if (!inboxLead) {
        generation++; setInboxLinkNotice(null);
        // Reply with no matched project yet: #/sdr?tab=inbox&thread=<id>&mailbox=<box> opens that conversation.
        if (thread && mailbox) {
          window.history.replaceState(null, "", hash.slice(0, qi));
          goInbox({ threadId: thread, mailbox });
        }
        return;
      }
      const pin = thread && mailbox ? { thread, mailbox } : null;
      const request = ++generation;
      setInboxLinkNotice(null);
      window.history.replaceState(null, "", hash.slice(0, qi));
      (async () => {
        try {
          const r = await sdrApi.findLeadThread(inboxLead, pin);
          if (request !== generation) return;
          if (r?.threadId && r?.mailbox) {
            setInboxLinkNotice(null);
            goInbox({ threadId: r.threadId, mailbox: r.mailbox });
            return;
          }
          setInboxLinkNotice("No available inbox thread was found for this project. Check Pipedrive and other conversations.");
        } catch (e) {
          if (request !== generation) return;
          setInboxLinkNotice((e as { status?: number }).status === 503
            ? "Inbox search is busy right now. Open the link again in a minute, or check the project in Pipedrive."
            : "Inbox search is unavailable. Check the project in Pipedrive.");
        }
        if (request === generation) setDeepLeadId(inboxLead);
      })();
    };
    openInboxLink();
    window.addEventListener("hashchange", openInboxLink);
    return () => { generation++; window.removeEventListener("hashchange", openInboxLink); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    let stop = false;
    const load = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      sdrApi
        .getInboxOverview()
        .then((d) => {
          if (!stop) setNeedsReplyThreads((d.threads || []).filter(needsReply));
        })
        .catch(() => {});
    };
    const onVisible = () => { if (!document.hidden) load(); };
    load();
    const iv = setInterval(load, 60_000);
    const onRefresh = () => load();
    // The lead drawer (and anything else) asks to jump to a thread via this event.
    const onOpen = (e: Event) => { const t = (e as CustomEvent).detail; if (t) goInbox(t); };
    window.addEventListener("sdr:inbox-refresh", onRefresh);
    window.addEventListener("sdr:open-inbox", onOpen as EventListener);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stop = true;
      clearInterval(iv);
      window.removeEventListener("sdr:inbox-refresh", onRefresh);
      window.removeEventListener("sdr:open-inbox", onOpen as EventListener);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [goInbox]);
  const inboxNeedsReply = needsReplyThreads.length;

  const { toasts, push, dismiss } = useToasts();

  function switchLane(l: OutreachLane) {
    setLane(l);
    setLaneStored(l);
    // re-entering a lane should start fresh — no stale drill-down
    setNurtureTab("campaigns");
    setDrillListId(null);
  }

  return (
    <div className="sdr-root">
      <ToastStack toasts={toasts} dismiss={dismiss} />
      <SdrWorkspace user={user} lane={lane} active={lane === "cold" ? tab : nurtureTab}
        onLaneChange={switchLane} onSignOut={onSignOut}
        badges={{engaged:hotCount,inbox:inboxNeedsReply}} hidden={linkedinOn?[]:["linkedin"]}
        notifications={<NotificationBell threads={needsReplyThreads} hotLeads={hotLeads} onOpenThread={goInbox} onOpenLead={openHotLead} />}
        onNavigate={(value) => { if(value === "queue") setQueueInitialFilter("open"); if (value === "leads") setLeadsPreset("default"); setRecentRepliesContext(null); if (lane === "cold") setTab(value as SdrTab); else { setNurtureTab(value as NurtureTab); if (value !== "automations") setDrillListId(null); } }}>
      {lane === "cold" ? (
        <>
          {tab === "leads" && <LeadsView key={leadsPreset} initialPreset={leadsPreset} user={user} pushToast={push} onGenerated={() => setTab("queue")} />}
          {tab === "queue" && <QueueView key={queueInitialFilter} initialFilter={queueInitialFilter} user={user} mailboxById={mailboxById} pushToast={push} />}
          {tab === "engaged" && <EngagedView pushToast={push} />}
          {tab === "inbox" && (recentRepliesContext ? <RecentRepliesInbox key={JSON.stringify(recentRepliesContext)} context={recentRepliesContext} onBack={() => { setRecentRepliesContext(null); setTab("dashboard"); }} onOpenThread={goInbox} onOpenProject={setDeepLeadId} /> : <InboxView user={user} pushToast={push} pending={pendingInbox} onConsumed={() => setPendingInbox(null)} onOpenLead={setDeepLeadId} />)}
          {tab === "dashboard" && <Suspense fallback={<div className="py-12 text-center text-sm text-slate-500">Loading dashboard…</div>}><SdrDashboard user={user} onOpenReplies={(context) => { setRecentRepliesContext(context); setTab("inbox"); }} mailboxes={Object.values(mailboxById)} onNavigate={(target) => { setRecentRepliesContext(null); if(target === "queue-failed") {setQueueInitialFilter("failed");setTab("queue");} else if (target === "leads-bad") { setLeadsPreset("bad"); setTab("leads"); } else if (target === "leads-fresh") { setLeadsPreset("fresh"); setTab("leads"); } else if (["leads", "queue", "inbox", "mailboxes", "templates"].includes(target)) {if(target === "queue") setQueueInitialFilter("open"); if(target === "leads") setLeadsPreset("default"); setTab(target as SdrTab);} }} /></Suspense>}
          {tab === "mailboxes" && <MailboxesView user={user} />}
          {(tab === "templates" || tab === "sequences") && <MessagingView user={user} pushToast={push} />}
          {tab === "permits" && <PermitsTab pushToast={(m, k) => push(k ?? "success", m)} />}
          {tab === "team" && user.role === "admin" && <TeamView pushToast={push} />}
          {tab === "followups" && <CrmFollowUps onOpenLead={setDeepLeadId} isAdmin={user.role === "admin"} currentUser={user} />}
          {tab === "linkedin" && linkedinOn && <LinkedinReview />}
        </>
      ) : (
        <>
          {nurtureTab === "campaigns" && <CampaignsView pushToast={push} />}
          {nurtureTab === "lists" && (
            <ListsView
              onDrill={(id) => { setDrillListId(id); setNurtureTab("contacts"); }}
              pushToast={push}
            />
          )}
          {nurtureTab === "contacts" && <ContactsView listId={drillListId} onSelectList={setDrillListId} pushToast={push} />}
          {nurtureTab === "automations" && <AutomationsView />}
        </>
      )}

      </SdrWorkspace>

      {inboxLinkNotice&&<div role="status" className="fixed right-4 top-4 z-[60] max-w-sm rounded border border-amber-300 bg-amber-50 p-3 text-sm text-slate-800 shadow-lg">{inboxLinkNotice}<button type="button" className="ml-3 underline" onClick={()=>setInboxLinkNotice(null)}>Dismiss</button></div>}
      {/* Deep-link from Pipedrive (#/sdr?lead=<id>) → open that lead's detail */}
      {deepLeadId && (
        <LeadDetailDrawer
          leadId={deepLeadId}
          onClose={closeDeepLead}
          pushToast={push}
        />
      )}
    </div>
  );
}

// --------------------------------------------------------------------------
// Leads — the front door: spacious pipeline of qualifying Pipedrive leads
// --------------------------------------------------------------------------

type LeadStatusFilter = "all" | "fresh" | "contacted" | "sequenced";
type LeadTriggerFilter = "all" | SdrTriggerType;

const STAT_ACCENTS: Record<"green" | "amber" | "blue" | "slate", { ring: string; num: string; chip: string }> = {
  green: { ring: "border-emerald-200", num: "text-emerald-600", chip: "bg-emerald-50" },
  amber: { ring: "border-amber-200", num: "text-amber-600", chip: "bg-amber-50" },
  blue: { ring: "border-sky-200", num: "text-sky-600", chip: "bg-sky-50" },
  slate: { ring: "border-slate-200", num: "text-slate-700", chip: "bg-slate-50" },
};

function StatCard({
  label,
  value,
  accent,
}: {
  label: string;
  value: number;
  accent: keyof typeof STAT_ACCENTS;
}) {
  const a = STAT_ACCENTS[accent];
  return (
    <div className={cn("flex-1 min-w-[140px] rounded-2xl border bg-white px-5 py-4", a.ring)}>
      <div className={cn("text-3xl font-bold tabular-nums", a.num)}>{value}</div>
      <div className="mt-1 text-sm font-medium text-slate-500">{label}</div>
    </div>
  );
}

const LEAD_PAGE_SIZE = 50;

type LeadSortKey =
  | "lead_title"
  | "project_stage"
  | "outreach_status"
  | "trigger_type"
  | "last_contact"
  | "bid_date"
  | "start_date"
  | "lead_score"
  | "project_value";

// Apollo sequence id → trigger label, for showing which sequence a lead is in.
const SEQUENCE_LABEL: Record<string, string> = {
  "6a2ac17c71c0fc000cecf469": "AGC",
  "6a2ac17eef87e000180cb54a": "LBA",
  "6a2ac18173bec0001018e927": "CM",
  "6a2ac184ac17ea000ce1b28f": "PB",
  "6ae085cfc1648e0020df5adf": "LBA Follow-Up",
  "6a32587c8a5c33001c728b9f": "Permit MSGP",
};

const SEQUENCE_FULL_LABEL: Record<string, string> = {
  "6a2ac17c71c0fc000cecf469": "Awarded GC (AGC)",
  "6a2ac17eef87e000180cb54a": "Low Bid Apparent (LBA)",
  "6a2ac18173bec0001018e927": "Construction Manager (CM)",
  "6a2ac184ac17ea000ce1b28f": "Pre-Bid (PB)",
  "6ae085cfc1648e0020df5adf": "LBA Follow-Up",
  "6a32587c8a5c33001c728b9f": "Permit MSGP",
};

function emailVerifyBadgeTone(status?: string | null, flag?: string | null): string {
  const s = (status || "").toLowerCase();
  if (flag === "email_bad" || s === "invalid" || s === "disposable" || s === "bounced") {
    return "bg-rose-50 text-rose-700 ring-rose-200";
  }
  if (s === "valid") {
    return "bg-emerald-50 text-emerald-700 ring-emerald-200";
  }
  return "bg-amber-50 text-amber-700 ring-amber-200";
}

// Apollo enrollment status → human label for the sequence-stage chip.
const SEND_STAGE_LABEL: Record<string, string> = {
  enrolled: "In sequence",
  sent: "Email sent",
  replied: "Replied",
  bounced: "Bounced",
  unsubscribed: "Unsubscribed",
  failed: "Send failed",
};

// Project values span $2,774 to $464M, so a plain currency string is unreadable at a glance
// in a dense table. Compact form keeps the column narrow and the magnitude obvious.
function formatProjectValue(v: number): string {
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(v >= 10_000_000 ? 0 : 1)}M`;
  if (v >= 1_000) return `$${Math.round(v / 1_000)}k`;
  return `$${Math.round(v)}`;
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "2-digit" });
}

function LeadsView({
  initialPreset = "default",
  user,
  pushToast,
  onGenerated,
}: {
  initialPreset?: "default" | "fresh" | "bad";
  user: SdrUser;
  pushToast: (kind: "success" | "error", text: string) => void;
  onGenerated?: () => void;
}) {
  const isAdmin = user.role === "admin";
  const [resp, setResp] = useState<SdrLeadsResponse | null>(null);
  const [filterOpts, setFilterOpts] = useState<SdrLeadFilters | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState<LeadStatusFilter>(initialPreset === "fresh" ? "fresh" : "all");
  const [triggerFilter, setTriggerFilter] = useState<LeadTriggerFilter>("all");
  const [stageFilter, setStageFilter] = useState<string>("all");
  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [emailBadFilter, setEmailBadFilter] = useState(initialPreset === "bad");
  const [query, setQuery] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [sort, setSort] = useState<LeadSortKey>("last_contact");
  const [dir, setDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);
  const [syncing, setSyncing] = useState(false);
  const [genId, setGenId] = useState<string | null>(null);
  const [confirmLead, setConfirmLead] = useState<SdrLead | null>(null);
  const [noteLead, setNoteLead] = useState<SdrLead | null>(null);
  const [detailLeadId, setDetailLeadId] = useState<string | null>(null);

  // Debounce the search box so we don't hit the server on every keystroke.
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(query.trim()), 350);
    return () => clearTimeout(t);
  }, [query]);

  // Reset to page 1 whenever a filter/sort changes.
  useEffect(() => {
    setPage(1);
  }, [statusFilter, triggerFilter, stageFilter, sourceFilter, emailBadFilter, debouncedQ, sort, dir]);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    sdrApi
      .listLeads({
        status: statusFilter === "all" ? undefined : statusFilter,
        trigger: triggerFilter === "all" ? undefined : triggerFilter,
        stage: stageFilter === "all" ? undefined : stageFilter,
        source: sourceFilter === "all" ? undefined : sourceFilter,
        email_flag: emailBadFilter ? "email_bad" : undefined,
        q: debouncedQ || undefined,
        sort,
        dir,
        page,
        limit: LEAD_PAGE_SIZE,
      })
      .then((d) => setResp(d))
      .catch((e) => {
        setResp(null);
        setError((e as Error).message || "Failed to load leads");
      })
      .finally(() => setLoading(false));
  }, [statusFilter, triggerFilter, stageFilter, sourceFilter, emailBadFilter, debouncedQ, sort, dir, page]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    sdrApi.leadFilters().then(setFilterOpts).catch(() => setFilterOpts(null));
  }, []);

  const facets = resp?.facets.byStatus ?? {};
  const counts = {
    fresh: facets.clear ?? 0,
    contacted: (facets.contacted_recent ?? 0) + (facets.contacted_stale ?? 0),
    sequenced: facets.sequenced ?? 0,
    total: resp?.facets.grandTotal ?? 0,
  };

  function toggleSort(key: LeadSortKey) {
    if (sort === key) setDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSort(key);
      setDir(key === "last_contact" ? "desc" : "asc");
    }
  }

  async function onRefresh() {
    setSyncing(true);
    try {
      await sdrApi.syncLeads();
      pushToast("success", "Resync started — leads update shortly.");
    } catch (e) {
      pushToast("error", `Resync failed: ${(e as Error).message}`);
    } finally {
      setTimeout(() => setSyncing(false), 4000);
    }
  }

  // Fresh leads outreach immediately; already-contacted/sequenced leads route
  // through a confirmation that points the rep at the Pipedrive record first.
  function requestOutreach(lead: SdrLead) {
    if (!lead.trigger_type) return;
    if (lead.outreach_status === "clear") void doOutreach(lead);
    else setConfirmLead(lead);
  }

  async function doOutreach(lead: SdrLead, override = false) {
    if (!lead.trigger_type) return;
    setConfirmLead(null);
    setGenId(lead.pipedrive_lead_id);
    try {
      await sdrApi.generateDraftFromLead({
        pipedrive_lead_id: lead.pipedrive_lead_id,
        trigger_type: lead.trigger_type,
        assigned_user_id: user.id,
        override,
      });
      pushToast("success", "Draft created — check the Queue tab.");
      onGenerated?.();
    } catch (e) {
      const err = e as Error & { status?: number; data?: { code?: string; daysAgo?: number; personName?: string } };
      // Live freshness check caught an already-contacted lead the mirror missed.
      if (err.status === 409 && err.data?.code === "already_outreached") {
        const who = err.data.personName || lead.lead_title || "This lead";
        const days = err.data.daysAgo ?? "?";
        load(); // refresh — the mirror was just marked contacted
        if (user.role !== "admin") {
          pushToast("error", `Blocked — ${who} was already emailed ${days}d ago in Pipedrive. Admin override required.`);
        } else if (window.confirm(`⚠️ ${who} was already emailed ${days} days ago in Pipedrive (live check).\n\nOutreach anyway? This will email them again.`)) {
          await doOutreach(lead, true);
        } else {
          pushToast("error", "Cancelled — lead already contacted in Pipedrive.");
        }
      } else {
        pushToast("error", `Could not create draft: ${err.message}`);
      }
    } finally {
      setGenId(null);
    }
  }

  const leads = resp?.leads ?? [];
  const total = resp?.total ?? 0;
  const pages = resp?.pages ?? 1;
  const firstRow = total === 0 ? 0 : (page - 1) * LEAD_PAGE_SIZE + 1;
  const lastRow = Math.min(page * LEAD_PAGE_SIZE, total);

  const filtersActive = statusFilter !== "all" || triggerFilter !== "all" || stageFilter !== "all" || sourceFilter !== "all" || !!debouncedQ || emailBadFilter;

  return (
    <div className="space-y-6">
      {/* Summary header */}
      <div className="flex flex-wrap items-stretch gap-4">
        <StatCard label="Fresh" value={counts.fresh} accent="green" />
        <StatCard label="Contacted" value={counts.contacted} accent="amber" />
        <StatCard label="Sequenced" value={counts.sequenced} accent="blue" />
        <StatCard label="Total leads" value={counts.total} accent="slate" />
        <div className="flex flex-1 min-w-[180px] flex-col items-end justify-center gap-2">
          {(() => {
            const last = resp?.leads[0]?.synced_at;
            const ageH = last ? (Date.now() - new Date(last).getTime()) / 3600000 : Infinity;
            const fresh = ageH < 12;
            return (
              <div
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset",
                  fresh ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-amber-50 text-amber-700 ring-amber-200",
                )}
                title="How recently the interface pulled the latest lead state from Pipedrive"
              >
                {fresh ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertCircle className="h-3.5 w-3.5" />}
                {fresh ? "In sync with Pipedrive" : "Sync delayed"}
                <span className="font-normal opacity-70">· {last ? formatRelative(last) : "—"}</span>
              </div>
            );
          })()}
          {isAdmin && (
            <button
              onClick={onRefresh}
              disabled={syncing}
              className={cn(
                "inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50",
                syncing && "opacity-60 cursor-not-allowed",
              )}
            >
              <RefreshCw className={cn("h-4 w-4", syncing && "animate-spin")} />
              {syncing ? "Resyncing…" : "Refresh"}
            </button>
          )}
        </div>
      </div>

      {/* Filter bar */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1" role="group" aria-label="Status filter">
          {([
            ["all", "All"],
            ["fresh", "Fresh"],
            ["contacted", "Contacted"],
            ["sequenced", "Sequenced"],
          ] as [LeadStatusFilter, string][]).map(([v, label]) => (
            <button
              key={v}
              onClick={() => setStatusFilter(v)}
              aria-pressed={statusFilter === v}
              className={cn(
                "rounded-lg px-3.5 py-1.5 text-sm font-semibold transition-colors",
                statusFilter === v ? "bg-white text-brand-700 shadow-sm" : "text-slate-500 hover:text-slate-700",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          onClick={() => setEmailBadFilter((v) => !v)}
          aria-pressed={emailBadFilter}
          title="Show only leads where the email was flagged as bad (email_flag = email_bad)"
          className={cn(
            "rounded-xl border px-3.5 py-2 text-sm font-semibold transition-colors",
            emailBadFilter
              ? "border-rose-300 bg-rose-50 text-rose-700"
              : "border-slate-200 bg-white text-slate-500 hover:text-slate-700",
          )}
        >
          Needs contact
        </button>

        <select
          value={triggerFilter}
          onChange={(e) => setTriggerFilter(e.target.value as LeadTriggerFilter)}
          className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700"
          aria-label="Trigger filter"
        >
          <option value="all">All triggers</option>
          <option value="AGC">AGC</option>
          <option value="LBA">LBA</option>
          <option value="CM">CM</option>
          <option value="PB">PB</option>
        </select>

        <select
          value={stageFilter}
          onChange={(e) => setStageFilter(e.target.value)}
          className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 max-w-[220px]"
          aria-label="Stage filter"
        >
          <option value="all">All stages</option>
          {(filterOpts?.stages ?? []).map((s) => (
            <option key={s.v} value={s.v}>
              {s.v} ({s.n})
            </option>
          ))}
        </select>

        <select
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value)}
          className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700"
          aria-label="Outreach source filter"
          title="Filter by who last outreached this lead"
        >
          <option value="all">Any outreach</option>
          <option value="interface">Outreached · Interface</option>
          <option value="pipedrive">Outreached · Pipedrive</option>
          <option value="none">Not outreached</option>
        </select>

        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search company, name, or email…"
          className="flex-1 min-w-[220px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm text-slate-700 placeholder:text-slate-400 focus:border-brand-400 focus:outline-none"
        />
      </div>

      <div className="flex items-center justify-between text-sm text-slate-500">
        <span>
          {total === 0 ? "No leads" : `Showing ${firstRow}–${lastRow} of ${total.toLocaleString()}`}
          {loading ? " · loading…" : ""}
        </span>
        {filtersActive && (
          <button
            onClick={() => {
              setStatusFilter("all");
              setTriggerFilter("all");
              setStageFilter("all");
              setSourceFilter("all");
              setEmailBadFilter(false);
              setQuery("");
            }}
            className="font-semibold text-brand-700 hover:text-brand-800"
          >
            Clear filters
          </button>
        )}
      </div>

      {/* Error */}
      {error ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-12 text-center">
          <AlertCircle className="h-8 w-8 text-rose-400 mx-auto mb-3" />
          <div className="text-base font-semibold text-rose-800">Couldn’t load leads</div>
          <p className="mt-1 text-sm text-rose-600">{error}</p>
          <button
            onClick={load}
            className="mt-4 inline-flex items-center gap-2 rounded-xl border border-rose-300 bg-white px-4 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-100"
          >
            <RefreshCw className="h-4 w-4" /> Try again
          </button>
        </div>
      ) : total === 0 && !loading ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-16 text-center">
          <Target className="h-9 w-9 text-slate-300 mx-auto mb-3" />
          <div className="text-base font-semibold text-slate-700">
            {filtersActive ? "No leads match these filters" : "No leads synced yet"}
          </div>
          <p className="mt-1 text-sm text-slate-500">
            {filtersActive
              ? "Try clearing the search or switching filters."
              : isAdmin
                ? "Hit Refresh to pull qualifying leads from Pipedrive."
                : "Qualifying Pipedrive leads will appear here once synced."}
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1260px] border-collapse text-left">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <LeadTh label="Company / Project" sortKey="lead_title" sort={sort} dir={dir} onSort={toggleSort} />
                  <th className="px-4 py-3">Contact</th>
                  <LeadTh label="Stage" sortKey="project_stage" sort={sort} dir={dir} onSort={toggleSort} />
                  <LeadTh label="Score" sortKey="lead_score" sort={sort} dir={dir} onSort={toggleSort} />
                  <LeadTh label="Project value" sortKey="project_value" sort={sort} dir={dir} onSort={toggleSort} />
                  <LeadTh label="Bid date" sortKey="bid_date" sort={sort} dir={dir} onSort={toggleSort} />
                  <LeadTh label="Start date" sortKey="start_date" sort={sort} dir={dir} onSort={toggleSort} />
                  <LeadTh label="Contact status" sortKey="outreach_status" sort={sort} dir={dir} onSort={toggleSort} />
                  <LeadTh label="Trigger" sortKey="trigger_type" sort={sort} dir={dir} onSort={toggleSort} />
                  <th className="px-4 py-3">Outreached by</th>
                  <th className="px-4 py-3" title="Latest real send for THIS lead (Pipedrive sent folder or our interface). Not the contact's any-deal email.">Last outreach</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {leads.map((lead) => (
                  <LeadRow
                    key={lead.pipedrive_lead_id}
                    lead={lead}
                    busy={genId === lead.pipedrive_lead_id}
                    onOutreach={() => requestOutreach(lead)}
                    onNote={() => setNoteLead(lead)}
                    onOpen={() => setDetailLeadId(lead.pipedrive_lead_id)}
                  />
                ))}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-sm">
            <span className="text-slate-500">
              Page {page} of {pages.toLocaleString()}
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1 || loading}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" /> Prev
              </button>
              <button
                onClick={() => setPage((p) => Math.min(pages, p + 1))}
                disabled={page >= pages || loading}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                Next <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmLead && (
        <OutreachConfirmModal
          lead={confirmLead}
          onCancel={() => setConfirmLead(null)}
          onConfirm={() => doOutreach(confirmLead, true)}
        />
      )}

      {noteLead && (
        <PipedriveNoteModal
          lead={noteLead}
          onClose={() => setNoteLead(null)}
          onSaved={() => {
            pushToast("success", "Note added to Pipedrive.");
            setNoteLead(null);
          }}
          onError={(msg) => pushToast("error", msg)}
        />
      )}

      {detailLeadId && (
        <LeadDetailDrawer
          leadId={detailLeadId}
          onClose={() => setDetailLeadId(null)}
          onOutreach={(lead) => requestOutreach(lead)}
          onChanged={load}
          pushToast={pushToast}
        />
      )}
    </div>
  );
}

// Right slide-out with the full picture for one lead: identity, Pipedrive deep
// link, our outreach timeline (drafts/sends/engagement), and quick actions.
function LeadDetailDrawer({
  leadId,
  onClose,
  onOutreach,
  onChanged,
  pushToast,
}: {
  leadId: string;
  onClose: () => void;
  onOutreach?: (lead: SdrLead) => void;
  onChanged?: () => void;
  pushToast: (kind: "success" | "error", text: string) => void;
}) {
  const [detail, setDetail] = useState<SdrLeadDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [stages, setStages] = useState<{ v: string; n: number }[]>([]);
  const [noteOpen, setNoteOpen] = useState(false);
  const [stageEdit, setStageEdit] = useState<string>("");
  const [savingStage, setSavingStage] = useState(false);
  const [emailEdit, setEmailEdit] = useState<string>("");
  const [savingEmail, setSavingEmail] = useState(false);
  const [savingTrigger, setSavingTrigger] = useState(false);
  const [showActivity, setShowActivity] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setDetail(null);
    setError(null);
    sdrApi
      .leadDetail(leadId)
      .then((d) => {
        if (!cancelled) {
          setDetail(d);
          setStageEdit(d.lead?.project_stage || "");
          setEmailEdit(d.lead?.person_email || "");
        }
      })
      .catch((e) => { if (!cancelled) setError((e as Error).message); });
    return () => { cancelled = true; };
  }, [leadId, reloadKey]);

  useEffect(() => {
    sdrApi.leadFilters().then((f) => setStages(f.stages)).catch(() => setStages([]));
  }, []);

  const reload = () => { setReloadKey((k) => k + 1); onChanged?.(); };

  async function saveStage() {
    if (!stageEdit || stageEdit === detail?.lead?.project_stage) return;
    setSavingStage(true);
    try {
      const r = await sdrApi.updateLeadStage(leadId, stageEdit);
      pushToast("success", `Stage updated to ${r.project_stage} in Pipedrive${r.trigger_type ? ` (trigger ${r.trigger_type})` : ""}.`);
      reload();
    } catch (e) {
      pushToast("error", `Couldn't update stage: ${(e as Error).message}`);
    } finally {
      setSavingStage(false);
    }
  }

  async function saveEmail() {
    const trimmed = emailEdit.trim().toLowerCase();
    if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      pushToast("error", "Enter a valid email address.");
      return;
    }
    setSavingEmail(true);
    try {
      const r = await sdrApi.updateLeadEmail(leadId, trimmed);
      const statusLabel = r.email_verify_status ? ` (${r.email_verify_status})` : "";
      pushToast(r.email_flag === "email_bad" ? "error" : "success", `Email updated${statusLabel}.`);
      reload();
    } catch (e) {
      pushToast("error", `Couldn't update email: ${(e as Error).message}`);
    } finally {
      setSavingEmail(false);
    }
  }

  // Trigger override — Postgres-only, no Pipedrive write. "" reverts to stage-derived.
  async function setTrigger(value: string) {
    setSavingTrigger(true);
    try {
      const r = await sdrApi.setLeadTrigger(leadId, value);
      pushToast("success", value ? `Trigger set to ${r.trigger_type}.` : "Trigger reverted to stage-derived.");
      reload();
    } catch (e) {
      pushToast("error", `Couldn't set trigger: ${(e as Error).message}`);
    } finally {
      setSavingTrigger(false);
    }
  }

  // Merge sends + engagement events into one timeline, newest first.
  const timeline = useMemo(() => {
    if (!detail) return [];
    const items: { kind: string; label: string; at: string | null; tone: string; subject?: string | null; body?: string | null; from?: string | null; signature?: string | null; replied?: boolean; actType?: string; sub?: string | null }[] = [];
    for (const d of detail.drafts) {
      const sent = d.status === "sent";
      items.push({
        kind: "draft",
        label: sent ? `Queued in Apollo${d.assigned_to ? ` · ${d.assigned_to}` : ""}` : `Draft ${d.status}${d.assigned_to ? ` · ${d.assigned_to}` : ""}`,
        at: sent ? (d.sent_at || d.created_at) : d.created_at,
        tone: sent ? "brand" : "slate",
        subject: d.subject,
        body: sent ? d.body : null, // show the exact copy accepted for enrollment
        from: d.sent_from, // which mailbox it was sent from
        signature: sent ? d.sender_signature : null, // append the real signature in the preview
      });
    }
    for (const s of detail.sends) {
      const seq = s.apollo_sequence_id ? SEQUENCE_LABEL[s.apollo_sequence_id] : null;
      items.push({ kind: "send", label: `${seq ? seq + " · " : ""}${SEND_STAGE_LABEL[s.status] || s.status}`, at: s.sent_at, tone: "brand" });
    }
    for (const e of detail.events) {
      const isReply = e.event_type === "email_replied" || e.event_type === "reply_received";
      items.push({
        kind: "event",
        label: (isReply ? "Reply received" : e.event_type) + (e.mailbox_email ? ` · ${e.mailbox_email}` : ""),
        at: e.occurred_at,
        tone: isReply ? "rose" : "emerald",
        replied: isReply,
      });
    }
    // Pipedrive activities (calls / meetings / tasks) — the human-touch side of the outreach
    // history, interleaved with the automated email events. LinkedIn DM touches will land here too.
    for (const a of detail.pd_activities || []) {
      const bits = [a.who, a.duration ? `${a.duration}` : null, a.outcome, a.done ? null : "open"].filter(Boolean);
      items.push({
        kind: "pd_activity",
        label: a.subject || a.typeName,
        at: a.at,
        tone: "indigo",
        actType: a.type,
        sub: [bits.join(" · "), a.note].filter(Boolean).join(" — ") || null,
      });
    }
    return items.sort((a, b) => (new Date(b.at || 0).getTime()) - (new Date(a.at || 0).getTime()));
  }, [detail]);

  const lead = detail?.lead;

  // Jump to the lead's inbox thread. Resolve it server-side (search the sending mailbox by
  // the contact's address) so it works for any reply; fall back to the overview match.
  const viewReply = async () => {
    try {
      const r = await sdrApi.findLeadThread(leadId);
      if (r.threadId && r.mailbox) {
        window.dispatchEvent(new CustomEvent("sdr:open-inbox", { detail: { threadId: r.threadId, mailbox: r.mailbox } }));
        return;
      }
    } catch {
      /* fall through to the overview-based resolution */
    }
    window.dispatchEvent(new CustomEvent("sdr:open-inbox", { detail: { leadId } }));
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40" onClick={onClose}>
      <div
        className="flex h-full w-full max-w-[680px] flex-col bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 bg-gradient-to-r from-brand-800 to-brand-600 px-5 py-4 text-white">
          <div className="min-w-0">
            <div className="text-xs font-semibold uppercase tracking-wide text-brand-100">Lead detail</div>
            <h3 className="truncate text-lg font-bold">{lead?.lead_title || "Loading…"}</h3>
            <a
              href={pipedriveLeadUrl(leadId)}
              target="_blank"
              rel="noreferrer"
              className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-brand-100 hover:text-white"
            >
              Open in Pipedrive <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-white/80 hover:bg-white/15 hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {error ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>
          ) : !detail ? (
            <div className="py-12 text-center text-sm text-slate-400">Loading…</div>
          ) : (
            <div className="space-y-5">
              {/* Plain-English Outreach Readiness Banner */}
              {lead && (() => {
                const eff = effectiveContactStatus(lead.outreach_status, lead.send_status, lead.days_since_outgoing);
                const verify = (lead.email_verify_status || "").toLowerCase();
                let tone = "border-emerald-200 bg-emerald-50 text-emerald-900";
                let headline = "Ready for outreach";
                let sub = "Fresh lead with a verified email and active outreach trigger.";
                if (eff === "sequenced") {
                  tone = "border-sky-200 bg-sky-50 text-sky-900";
                  headline = "Already in sequence";
                  sub = lead.send_status ? `Current stage: ${SEND_STAGE_LABEL[lead.send_status] || lead.send_status}.` : "This lead has already been enrolled.";
                } else if (eff === "contacted_recent" || eff === "contacted_stale") {
                  tone = "border-amber-200 bg-amber-50 text-amber-900";
                  headline = eff === "contacted_recent" ? "Recently contacted (cooldown)" : "Previously contacted";
                  sub = lead.days_since_outgoing != null ? `Contact was emailed ${lead.days_since_outgoing} day${lead.days_since_outgoing === 1 ? "" : "s"} ago in Pipedrive.` : "Prior outreach is recorded in Pipedrive.";
                } else if (lead.email_flag === "email_bad" || verify === "invalid" || verify === "disposable" || !lead.person_email) {
                  tone = "border-rose-200 bg-rose-50 text-rose-900";
                  headline = !lead.person_email ? "Blocked: Missing contact email" : "Blocked: Bad email address";
                  sub = "Update the contact email below to re-verify and unlock outreach.";
                } else if (!lead.trigger_type) {
                  tone = "border-amber-200 bg-amber-50 text-amber-900";
                  headline = "Blocked: No outreach trigger";
                  sub = "Set a Project Stage or manual Outreach Trigger below so the system knows which sequence to use.";
                } else if (verify === "soft" || verify === "catch_all" || verify === "unknown") {
                  tone = "border-amber-200 bg-amber-50 text-amber-900";
                  headline = "Catch-all / uncertain email";
                  sub = "Auto-outreach sends catch-all addresses in small protected batches to prevent bounces.";
                } else if (verify !== "valid") {
                  tone = "border-amber-200 bg-amber-50 text-amber-900";
                  headline = "Waiting on email verification";
                  sub = "This address hasn't been verified yet. Save or re-verify below, or wait for the verification pass.";
                }
                return (
                  <div className={cn("rounded-xl border px-4 py-3 text-sm", tone)}>
                    <div className="font-semibold">{headline}</div>
                    <div className="mt-0.5 text-xs opacity-90">{sub}</div>
                  </div>
                );
              })()}

              {/* Snapshot */}
              <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm">
                <DrawerField label="Contact" value={lead?.person_name} />
                <DrawerField label="Email" value={lead?.person_email} />
                {(lead?.email_verify_status || lead?.resolved_email) && (
                  <div className="col-span-2">
                    <dt className="text-xs font-medium text-slate-400">Email verify</dt>
                    <dd className="mt-0.5 flex items-center gap-2 text-sm font-medium text-slate-800">
                      <span>{lead.resolved_email || lead.person_email || "—"}</span>
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset",
                          emailVerifyBadgeTone(lead.email_verify_status, lead.email_flag),
                        )}
                      >
                        {lead.email_flag === "email_bad"
                          ? lead.email_verify_status || "bad email"
                          : lead.email_verify_status || "unverified"}
                      </span>
                    </dd>
                  </div>
                )}
                <DrawerField
                  label="Trigger"
                  value={
                    lead?.trigger_type
                      ? `${lead.trigger_type} — ${TRIGGER_LABELS[lead.trigger_type] ?? ""}`
                      : "—"
                  }
                />
                <DrawerField
                  label="Lead score"
                  value={typeof lead?.lead_score === "number" ? String(Math.round(lead.lead_score)) : "—"}
                />
                <DrawerField
                  label="Contact status"
                  value={(() => {
                    const eff = effectiveContactStatus(lead?.outreach_status, lead?.send_status, lead?.days_since_outgoing);
                    return eff ? OUTREACH_BADGE[eff]?.label ?? eff : "—";
                  })()}
                />
                <DrawerField label="Bid date" value={formatDate(lead?.bid_date ?? null)} />
                <DrawerField label="Start date" value={formatDate(lead?.start_date ?? null)} />
                <DrawerField
                  label="Last outreach (this lead)"
                  value={
                    lead?.outreach_sent_at
                      ? `${formatDate(lead.outreach_sent_at)} · ${lead.outreach_sender_name || lead.outreach_sender_email || lead.outreach_source} · ${lead.outreach_source}`
                      : "Not outreached"
                  }
                />
                <DrawerField
                  label="Contact last emailed (any deal)"
                  value={daysAgoLabel(lead?.days_since_outgoing)}
                />
                {lead?.send_sequence_id && (
                  <DrawerField
                    label="Sequence"
                    value={`${SEQUENCE_LABEL[lead.send_sequence_id] || ""} · ${lead.send_status ? SEND_STAGE_LABEL[lead.send_status] || lead.send_status : ""}`}
                  />
                )}
              </dl>

              {/* Editable contact email (writes back to Pipedrive + re-verifies in place) */}
              <div className="rounded-xl border border-slate-200 p-3">
                <div className="text-xs font-medium text-slate-400">Contact email</div>
                <div className="mt-1.5 flex items-center gap-2">
                  <input
                    type="email"
                    aria-label="Contact email"
                    value={emailEdit}
                    onChange={(e) => setEmailEdit(e.target.value)}
                    placeholder="name@company.com"
                    className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-800 focus:border-brand-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={saveEmail}
                    disabled={savingEmail || !emailEdit.trim()}
                    className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-40"
                  >
                    {savingEmail ? "Verifying…" : emailEdit.trim().toLowerCase() === (lead?.person_email || "").toLowerCase() ? "Re-verify" : "Save & verify"}
                  </button>
                </div>
                <p className="mt-1.5 text-xs text-slate-400">Updates the primary email on the Pipedrive contact and checks deliverability immediately.</p>
              </div>

              {/* Editable stage (writes back to Pipedrive, re-derives trigger) */}
              <div className="rounded-xl border border-slate-200 p-3">
                <div className="text-xs font-medium text-slate-400">Project stage</div>
                <div className="mt-1.5 flex items-center gap-2">
                  <select
                    value={stageEdit}
                    onChange={(e) => setStageEdit(e.target.value)}
                    className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-medium text-slate-800"
                  >
                    {!stages.some((s) => s.v === stageEdit) && stageEdit && <option value={stageEdit}>{stageEdit}</option>}
                    {stages.map((s) => (
                      <option key={s.v} value={s.v}>{s.v}</option>
                    ))}
                  </select>
                  <button
                    onClick={saveStage}
                    disabled={savingStage || !stageEdit || stageEdit === lead?.project_stage}
                    className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-40"
                  >
                    {savingStage ? "Saving…" : "Save"}
                  </button>
                </div>
                <p className="mt-1.5 text-xs text-slate-400">Updates Pipedrive and re-derives the outreach trigger.</p>
              </div>

              {/* Trigger override (Postgres-only — does not touch Pipedrive) */}
              <div className="rounded-xl border border-slate-200 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-400">Outreach trigger</span>
                  {lead?.trigger_override && (
                    <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 ring-1 ring-inset ring-amber-200">
                      manual override
                    </span>
                  )}
                </div>
                <div className="mt-1.5 flex items-center gap-2">
                  <select
                    value={lead?.trigger_override || ""}
                    disabled={savingTrigger}
                    onChange={(e) => setTrigger(e.target.value)}
                    className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-medium text-slate-800"
                  >
                    <option value="">Auto (from stage{lead?.trigger_type && !lead?.trigger_override ? `: ${lead.trigger_type}` : ""})</option>
                    {(["AGC", "LBA", "CM", "PB"] as const).map((t) => (
                      <option key={t} value={t}>{t} — {TRIGGER_LABELS[t]}</option>
                    ))}
                  </select>
                </div>
                <p className="mt-1.5 text-xs text-slate-400">
                  Manual override (stored here, not in Pipedrive). Wins over the stage-derived trigger.
                </p>
              </div>

              {/* Timeline */}
              <div>
                <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Activity timeline</div>
                {timeline.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center text-sm text-slate-400">
                    No outreach activity yet.
                  </div>
                ) : (
                  <ul className="space-y-2">
                    {timeline.map((t, i) => (
                      <li key={i} className="rounded-xl border border-slate-100 px-3 py-2">
                        <div className="flex items-center gap-3">
                          {t.actType ? (
                            <span className="flex h-5 w-5 flex-shrink-0 items-center justify-center text-brand-500">
                              {(() => {
                                const Icon =
                                  t.actType === "call" || t.actType === "contact_attempt"
                                    ? Phone
                                    : t.actType === "meeting" || t.actType === "lunch"
                                      ? Calendar
                                      : t.actType === "email"
                                        ? Mail
                                        : t.actType === "task" || t.actType === "deadline"
                                          ? ListChecks
                                          : Clock;
                                return <Icon className="h-4 w-4" />;
                              })()}
                            </span>
                          ) : (
                            <span
                              className={cn(
                                "h-2 w-2 flex-shrink-0 rounded-full",
                                t.tone === "brand"
                                  ? "bg-brand-500"
                                  : t.tone === "rose"
                                    ? "bg-rose-500"
                                    : t.tone === "emerald"
                                      ? "bg-emerald-500"
                                      : "bg-slate-300",
                              )}
                            />
                          )}
                          <span className={cn("flex-1 text-sm", t.replied ? "font-semibold text-rose-700" : "text-slate-700")}>{t.label}</span>
                          <span className="text-xs text-slate-400">{formatRelative(t.at)}</span>
                        </div>
                        {t.sub && <div className="mt-0.5 pl-8 text-xs text-slate-500">{t.sub}</div>}
                        {t.replied && (
                          <div className="mt-1 pl-5">
                            <button
                              onClick={viewReply}
                              className="inline-flex items-center gap-1 rounded-md bg-rose-50 px-2 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                            >
                              <Reply className="h-3.5 w-3.5" /> View reply in inbox
                            </button>
                          </div>
                        )}
                        {/* Show the exact email that was sent (from, subject + body + signature). */}
                        {t.subject && (
                          <div className="mt-1.5 pl-5">
                            {t.from && <div className="text-xs text-slate-500">From: {t.from}</div>}
                            <div className="text-xs font-medium text-slate-600">Subject: {t.subject}</div>
                            {t.body && (
                              <details className="mt-1">
                                <summary className="cursor-pointer text-xs text-brand-600 hover:underline">View email</summary>
                                <div className="mt-1 rounded-lg border border-slate-200 bg-white px-3 py-2">
                                  <MessageBody html={firstTouchPreview(t.body, t.signature || undefined, false)} title="Outreach email preview" />
                                </div>
                              </details>
                            )}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
          <OutreachConflict key={`outreach-${leadId}`} leadId={leadId} userId={getUser()?.id||''} isAdmin={getUser()?.role==='admin'} onChanged={reload} />
          {getUser()?.role === "admin" && <CrmLeadHistory key={leadId} leadId={leadId} />}
        </div>

        {/* Actions footer */}
        {lead && (
          <div className="border-t border-slate-200 px-5 py-3">
            {showActivity ? (
              <ActivityForm
                leadId={leadId}
                onCancel={() => setShowActivity(false)}
                onDone={() => { setShowActivity(false); reload(); pushToast("success", "Activity logged in Pipedrive."); }}
                onError={(m) => pushToast("error", m)}
              />
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => setNoteOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <StickyNote className="h-4 w-4" /> Note
                </button>
                <button
                  onClick={() => setShowActivity(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Phone className="h-4 w-4" /> Log activity
                </button>
                {onOutreach && lead.trigger_type && (() => {
                  const alreadyOutreached =
                    ["enrolled", "sent", "replied", "bounced", "unsubscribed"].includes(lead.send_status || "") || !!lead.outreach_sent_at;
                  return (
                    <button
                      onClick={() => { onOutreach(lead); onClose(); }}
                      disabled={alreadyOutreached}
                      title={alreadyOutreached ? "Already outreached — won't re-send" : undefined}
                      className={cn(
                        "ml-auto inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold",
                        alreadyOutreached
                          ? "cursor-not-allowed bg-slate-100 text-slate-400"
                          : "bg-cta-500 text-white hover:bg-cta-600",
                      )}
                    >
                      {alreadyOutreached ? "Outreached" : "Outreach"}
                      {!alreadyOutreached && <ChevronRight className="h-4 w-4" />}
                    </button>
                  );
                })()}
              </div>
            )}
          </div>
        )}
      </div>

      {noteOpen && lead && (
        <PipedriveNoteModal
          lead={lead}
          onClose={() => setNoteOpen(false)}
          onSaved={() => { setNoteOpen(false); pushToast("success", "Note added to Pipedrive."); }}
          onError={(msg) => pushToast("error", msg)}
        />
      )}
    </div>
  );
}

function DrawerField({ label, value }: { label: string; value?: string | null }) {
  return (
    <div>
      <dt className="text-xs font-medium text-slate-400">{label}</dt>
      <dd className="mt-0.5 truncate text-sm font-medium text-slate-800">{value || "—"}</dd>
    </div>
  );
}

function ActivityForm({
  leadId,
  onCancel,
  onDone,
  onError,
}: {
  leadId: string;
  onCancel: () => void;
  onDone: () => void;
  onError: (msg: string) => void;
}) {
  const [type, setType] = useState("call");
  const [subject, setSubject] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [done, setDone] = useState(true);
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!subject.trim()) return;
    setSaving(true);
    try {
      await sdrApi.logActivity(leadId, { subject: subject.trim(), type, due_date: dueDate || null, done });
      onDone();
    } catch (e) {
      onError(`Couldn't log activity: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <select
          value={type}
          onChange={(e) => setType(e.target.value)}
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-medium text-slate-800"
        >
          <option value="call">Call</option>
          <option value="task">Task</option>
          <option value="meeting">Meeting</option>
          <option value="email">Email</option>
        </select>
        <input
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          placeholder="Subject (e.g. Called re: SWPPP scope)"
          className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm focus:border-brand-400 focus:outline-none"
        />
      </div>
      <div className="flex items-center gap-3">
        <label className="flex items-center gap-1.5 text-xs text-slate-500">
          Due
          <input
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm"
          />
        </label>
        <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
          <input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} /> Mark done
        </label>
        <div className="ml-auto flex items-center gap-2">
          <button onClick={onCancel} className="rounded-lg px-3 py-1.5 text-sm font-semibold text-slate-600 hover:bg-slate-100">
            Cancel
          </button>
          <button
            onClick={save}
            disabled={saving || !subject.trim()}
            className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-40"
          >
            {saving ? "Logging…" : "Log to Pipedrive"}
          </button>
        </div>
      </div>
    </div>
  );
}

// Add a note to a lead in Pipedrive from the interface (two-way sync).
function PipedriveNoteModal({
  lead,
  onClose,
  onSaved,
  onError,
}: {
  lead: SdrLead;
  onClose: () => void;
  onSaved: () => void;
  onError: (msg: string) => void;
}) {
  const [content, setContent] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    const text = content.trim();
    if (!text) return;
    setSaving(true);
    try {
      await sdrApi.addLeadNote(lead.pipedrive_lead_id, text);
      onSaved();
    } catch (e) {
      onError(`Could not add note: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={onClose}>
      <div
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-brand-50">
            <StickyNote className="h-5 w-5 text-brand-700" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900">Add note to Pipedrive</h3>
            <p className="text-xs text-slate-500">{lead.lead_title || `Lead #${lead.pipedrive_lead_id}`}</p>
          </div>
        </div>

        <textarea
          autoFocus
          value={content}
          onChange={(e) => setContent(e.target.value)}
          rows={5}
          placeholder="Write a note — it'll be added to this lead in Pipedrive, tagged with your name."
          className="mt-4 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 placeholder:text-slate-400 focus:border-brand-400 focus:outline-none"
        />

        <div className="mt-4 flex justify-end gap-2">
          <button onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100">
            Cancel
          </button>
          <button
            onClick={save}
            disabled={saving || !content.trim()}
            className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
          >
            {saving ? "Saving…" : "Add note"}
          </button>
        </div>
      </div>
    </div>
  );
}

function LeadTh({
  label,
  sortKey,
  sort,
  dir,
  onSort,
}: {
  label: string;
  sortKey: LeadSortKey;
  sort: LeadSortKey;
  dir: "asc" | "desc";
  onSort: (k: LeadSortKey) => void;
}) {
  const active = sort === sortKey;
  return (
    <th className="px-4 py-3">
      <button
        onClick={() => onSort(sortKey)}
        className={cn("inline-flex items-center gap-1 hover:text-slate-800", active && "text-brand-700")}
      >
        {label}
        {active ? (
          dir === "asc" ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />
        ) : (
          <ChevronsUpDown className="h-3.5 w-3.5 text-slate-300" />
        )}
      </button>
    </th>
  );
}

function LeadRow({
  lead,
  busy,
  onOutreach,
  onNote,
  onOpen,
}: {
  lead: SdrLead;
  busy: boolean;
  onOutreach: () => void;
  onNote: () => void;
  onOpen: () => void;
}) {
  const fresh = lead.outreach_status === "clear";
  const hasTrigger = !!lead.trigger_type;
  // Already-outreached = we enrolled them in Apollo (enrolled/sent) or any send is on
  // record. Block the button so a lead can't be re-outreached.
  const alreadyOutreached =
    ["enrolled", "sent", "replied", "bounced", "unsubscribed"].includes(lead.send_status || "") || !!lead.outreach_sent_at;
  // NOTE: half-wired (Ivan WIP) — declared but not yet referenced in JSX, which fails
  // `tsc -b` (noUnusedLocals) and blocks the build/deploy. Commented to unblock; re-enable
  // when the "contacted manually" indicator is wired in.
  // const contactedManually =
  //   !lead.outreached_by && lead.outreach_status !== "clear" && lead.last_outgoing_mail_time;
  const stageLabel = lead.send_status ? SEND_STAGE_LABEL[lead.send_status] || lead.send_status : null;
  const seqLabel = lead.send_sequence_id ? SEQUENCE_LABEL[lead.send_sequence_id] : null;
  const stop = (e: React.MouseEvent) => e.stopPropagation();

  return (
    <tr className="cursor-pointer text-sm hover:bg-brand-50/40" onClick={onOpen}>
      {/* Company / Project */}
      <td className="px-4 py-3.5 align-top">
        <div className="font-semibold text-slate-900">{lead.lead_title || "Untitled lead"}</div>
        <a
          href={pipedriveLeadUrl(lead.pipedrive_lead_id)}
          target="_blank"
          rel="noreferrer"
          onClick={stop}
          className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-slate-400 hover:text-brand-600"
        >
          Pipedrive <ExternalLink className="h-3 w-3" />
        </a>
      </td>
      {/* Contact */}
      <td className="px-4 py-3.5 align-top">
        <div className="text-slate-800">{lead.person_name || "—"}</div>
        {lead.person_email && (
          <div className="flex items-center gap-1.5 text-xs text-slate-400">
            <span className="truncate">{lead.person_email}</span>
            {lead.email_flag === "email_bad" ? (
              <span className="shrink-0 rounded bg-rose-50 px-1.5 py-0.2 text-[10px] font-semibold text-rose-700 ring-1 ring-inset ring-rose-200" title={`Email issue: ${lead.email_verify_status || "bad email"}`}>
                bad
              </span>
            ) : lead.email_verify_status === "valid" ? (
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" title="Email verified" />
            ) : lead.email_verify_status === "soft" ? (
              <span className="shrink-0 rounded bg-amber-50 px-1.5 py-0.2 text-[10px] font-medium text-amber-700 ring-1 ring-inset ring-amber-200" title="Catch-all / uncertain email">
                catch-all
              </span>
            ) : null}
          </div>
        )}
      </td>
      {/* Stage */}
      <td className="px-4 py-3.5 align-top text-slate-600">
        {lead.project_stage || "—"}
        {/^\s*bid invite/i.test(lead.lead_origin || "") && (
          <div className="mt-1">
            <span className="inline-block rounded bg-sky-50 px-1.5 py-0.5 text-[11px] font-medium text-sky-700" data-bid-invite-chip>
              {bidInviteChipLabel(lead.lead_origin)}
            </span>
          </div>
        )}
      </td>
      {/* Lead score (Pipedrive) — priority signal */}
      <td className="px-4 py-3.5 align-top whitespace-nowrap">
        {lead.lead_score == null ? (
          <span className="text-slate-300">—</span>
        ) : (
          <span
            className={`inline-flex min-w-[2.25rem] justify-center rounded px-2 py-0.5 text-xs font-semibold tabular-nums ${
              lead.lead_score >= 40
                ? "bg-emerald-100 text-emerald-700"
                : lead.lead_score >= 20
                  ? "bg-amber-100 text-amber-700"
                  : lead.lead_score >= 0
                    ? "bg-slate-100 text-slate-600"
                    : "bg-slate-50 text-slate-400"
            }`}
            title="Pipedrive Lead Score — 40+ hot · 20+ warm · below 0 cold"
          >
            {Math.round(lead.lead_score)}
          </span>
        )}
      </td>
      {/* Project value — construction budget from the CMD sheet's "Confirmed Value" column.
          Blank rather than $0 when unknown: 4 of the July rows carried text like "na", and
          reading those as zero would imply a tiny job rather than a missing figure. */}
      <td className="px-4 py-3.5 align-top whitespace-nowrap tabular-nums text-slate-600">
        {lead.project_value == null ? (
          <span className="text-slate-300">—</span>
        ) : (
          <span title="Project value from CMD. Scoring: $5M+ adds 40, $1M+ adds 25, under $500k takes off 20.">
            {formatProjectValue(lead.project_value)}
          </span>
        )}
      </td>
      {/* Bid date */}
      <td className="px-4 py-3.5 align-top whitespace-nowrap text-slate-600">{formatDate(lead.bid_date)}</td>
      {/* Start date */}
      <td className="px-4 py-3.5 align-top whitespace-nowrap text-slate-600">{formatDate(lead.start_date)}</td>
      {/* Contact status (+ sequence stage when enrolled via our system) */}
      <td className="px-4 py-3.5 align-top">
        <OutreachBadge status={lead.outreach_status} days={lead.days_since_outgoing} sendStatus={lead.send_status} />
        {stageLabel && failureSupersededByLaterEmail(lead) ? (
          <div className="mt-1 text-xs text-slate-500">
            Earlier app send failed{lead.send_sent_at ? ` · ${formatRelative(lead.send_sent_at)}` : ""}
          </div>
        ) : stageLabel && (
          <div className="mt-1 text-xs font-medium text-brand-700">
            {seqLabel ? `${seqLabel} · ` : ""}
            {typeof lead.send_current_step === "number" && lead.send_total_steps
              ? `Step ${lead.send_current_step}/${lead.send_total_steps}`
              : stageLabel}
            {lead.send_next_at
              ? ` · next ${formatRelative(lead.send_next_at)}`
              : lead.send_sent_at
                ? ` · ${formatRelative(lead.send_sent_at)}`
                : ""}
          </div>
        )}
      </td>
      {/* Trigger */}
      <td className="px-4 py-3.5 align-top">
        {lead.trigger_type ? (
          <span
            title={TRIGGER_LABELS[lead.trigger_type] ?? undefined}
            className={cn(
              "rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset",
              TRIGGER_COLORS[lead.trigger_type],
            )}
          >
            {lead.trigger_type}
          </span>
        ) : (
          <span className="text-xs text-slate-400">none</span>
        )}
      </td>
      {/* Outreach / owner. Only OUR system sending counts as "outreached" (lead-level
          truth). Otherwise we only know the Pipedrive owner — shown clearly as owner,
          never as proof this lead was outreached (the contact-level email lives in the
          status badge + "Contact last emailed" column). */}
      <td className="px-4 py-3.5 align-top text-slate-600">
        {(() => {
          const a = outreachAttribution(lead);
          if (!a) return <span className="text-slate-300" title="No send recorded for this lead">—</span>;
          return (
            <span title={a.title}>
              {a.who} <span className="text-xs text-slate-400">· {a.src}</span>
            </span>
          );
        })()}
      </td>
      {/* Last outreach — latest real send for THIS lead (sdr_outreach_log), lead-level
          truth. Replaces the person-level "Contact emailed (any deal)" that bled across
          every lead a contact sits on. Person-level signal now lives in the drawer. */}
      <td
        className="px-4 py-3.5 align-top text-slate-600"
        title={lead.outreach_sent_at ? `${formatDate(lead.outreach_sent_at)} · ${lead.outreach_source}` : "No send recorded for this lead"}
      >
        {lead.outreach_sent_at ? (
          daysAgoLabel(daysFromIso(lead.outreach_sent_at))
        ) : (
          <span className="text-slate-300">Not outreached</span>
        )}
      </td>
      {/* Action */}
      <td className="px-4 py-3.5 align-top text-right">
        <div className="inline-flex items-center gap-1.5">
          <button
            onClick={(e) => { stop(e); onNote(); }}
            title="Add a note to this lead in Pipedrive"
            className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-2 text-slate-500 hover:bg-slate-50 hover:text-brand-700"
          >
            <StickyNote className="h-4 w-4" />
          </button>
          <button
            onClick={(e) => { stop(e); onOutreach(); }}
            disabled={!hasTrigger || busy || alreadyOutreached}
            title={
              alreadyOutreached
                ? "Already outreached — won't re-send"
                : hasTrigger
                  ? undefined
                  : "Set a Trigger (AGC/LBA/CM/PB) on this lead in Pipedrive first."
            }
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors",
              alreadyOutreached || !hasTrigger
                ? "cursor-not-allowed bg-slate-100 text-slate-400"
                : fresh
                  ? "bg-cta-500 text-white hover:bg-cta-600"
                  : "border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100",
              busy && "opacity-60",
            )}
          >
            {busy ? "Creating…" : alreadyOutreached ? "Outreached" : fresh ? "Outreach" : "Review"}
            {!busy && !alreadyOutreached && <ChevronRight className="h-4 w-4" />}
          </button>
        </div>
      </td>
    </tr>
  );
}

// Double-confirm before outreaching a lead that's already been contacted /
// sequenced — sends the rep to verify the Pipedrive record first.
function OutreachConfirmModal({
  lead,
  onCancel,
  onConfirm,
}: {
  lead: SdrLead;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const days = lead.days_since_outgoing;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={onCancel}>
      <div
        className="w-full max-w-md rounded-2xl border border-amber-200 bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-amber-100">
            <AlertTriangle className="h-5 w-5 text-amber-600" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900">Are you sure?</h3>
            <p className="mt-1 text-sm text-slate-600">
              <span className="font-semibold">{lead.lead_title || "This lead"}</span> is already marked as{" "}
              <span className="font-semibold">
                {lead.outreach_status === "sequenced" ? "in an Apollo sequence" : "outreached"}
              </span>
              {typeof days === "number" ? ` (last emailed ${days}d ago)` : ""}. Check the lead on Pipedrive before
              sending again.
            </p>
          </div>
        </div>

        <a
          href={pipedriveLeadUrl(lead.pipedrive_lead_id)}
          target="_blank"
          rel="noreferrer"
          className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-100"
        >
          Check lead on Pipedrive <ExternalLink className="h-4 w-4" />
        </a>

        <div className="mt-6 flex justify-end gap-2">
          <button
            onClick={onCancel}
            className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100"
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            className="rounded-lg bg-cta-500 px-4 py-2 text-sm font-semibold text-white hover:bg-cta-600"
          >
            Outreach anyway
          </button>
        </div>
      </div>
    </div>
  );
}

// --------------------------------------------------------------------------
// Queue
// --------------------------------------------------------------------------

const QUEUE_POLL_MS = 60_000;

function QueueView({
  initialFilter = "open",
  user,
  mailboxById,
  pushToast,
}: {
  user: SdrUser;
  mailboxById: Record<string, SdrMailbox>;
  pushToast: (kind: "success" | "error", text: string) => void;
  initialFilter?: "open" | "failed";
}) {
  const readEpoch=useRef(0);
  const invalidatePendingReads=useCallback(()=>{readEpoch.current++;},[]);
  const [hasMore,setHasMore]=useState(false);
  const [drafts, setDrafts] = useState<SdrDraft[] | null>(null);
  const [scheduled, setScheduled] = useState<Awaited<ReturnType<typeof sdrApi.getOutbox>>["scheduled"]>([]);
  const [detailLeadId, setDetailLeadId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkProgress, setBulkProgress] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<"open" | "all" | "failed">(initialFilter);
  const [queueSettings, setQueueSettings] = useState<SdrSettings | null>(null);
  useEffect(() => { sdrApi.getSettings().then((d) => setQueueSettings(d.settings)).catch(() => {}); }, []);

  const load = useCallback(async () => {
    const epoch=++readEpoch.current;
    try {
      const d = statusFilter === "all" ? await sdrApi.listDrafts() : await sdrApi.listWorkDrafts(statusFilter);
      if(epoch !== readEpoch.current) return;
      setDrafts(d.drafts);
      setHasMore("hasMore" in d && d.hasMore === true);
      setError(null);
    } catch (e) {
      if(epoch !== readEpoch.current) return;
      setError((e as Error).message);
    }
    // Apollo "scheduled but not yet sent" queue — best-effort, never blocks the drafts view.
    if(statusFilter !== "failed") sdrApi.getOutbox().then((o) => {if(epoch===readEpoch.current) setScheduled(o.scheduled);}).catch(() => {});
  }, [statusFilter]);

  // Initial load + poll + refresh when the tab regains focus
  useEffect(() => {
    load();
    const interval = setInterval(load, QUEUE_POLL_MS);
    const onFocus = () => load();
    window.addEventListener("focus", onFocus);
    return () => {
      invalidatePendingReads();
      clearInterval(interval);
      window.removeEventListener("focus", onFocus);
    };
  }, [load,invalidatePendingReads]);

  const filtered = useMemo(() => {
    if (!drafts) return [];
    if(statusFilter === "failed") return drafts.filter(d => d.status === "failed");
    if (statusFilter === "open") {
      return drafts.filter((d) => ["pending", "approved", "edited"].includes(d.status));
    }
    return drafts;
  }, [drafts, statusFilter]);

  const counts = useMemo(() => {
    const c = { open: 0, pending: 0, sent: 0, failed: 0 };
    for (const d of drafts || []) {
      if (["pending", "approved", "edited"].includes(d.status)) c.open++;
      if (d.status === "pending") c.pending++;
      if (d.status === "sent") c.sent++;
      if (d.status === "failed") c.failed++;
    }
    return c;
  }, [drafts]);

  async function onApprove(draft: SdrDraft) {
    const id=draft.id;
    const send = async (override: boolean, targetDraft: SdrDraft = draft) => {
      const result = await sdrApi.approveAndSendDraft(id, targetDraft, override);
      const warning = (result as { warning?: string }).warning;
      pushToast(warning ? "error" : "success", warning || "Draft approved — contact enrolled in Apollo.");
      await load();
      setExpandedId(null);
    };
    setBusyId(id);
    try {
      await send(false);
    } catch (e) {
      const err = e as Error & { status?: number; data?: { code?: string; daysAgo?: number; personName?: string; mailbox?: string; sentToday?: number; cap?: number; rampDay?: number; draft?: SdrDraft } };
      // Warmup ramp: this mailbox hit its daily send cap.
      if (err.status === 429 && err.data?.code === "daily_cap_reached") {
        pushToast("error", `Daily cap reached for ${err.data.mailbox} — ${err.data.sentToday}/${err.data.cap} sent (warmup day ${err.data.rampDay}). Cap rises as the inbox warms; try again tomorrow.`);
        await load();
      } else if (err.status === 409 && err.data?.code === "mailbox_inactive") {
        // Assigned mailbox was deactivated (or never armed) since the draft was created.
        pushToast("error", `Mailbox ${err.data.mailbox || "assigned to this draft"} is not active — cannot send. Activate it in SDR → Mailboxes.`);
        await load(); // status may have flipped to 'failed'
      } else if (err.status === 409 && err.data?.code === "already_outreached") {
        // Dedup guard: lead already contacted in Pipedrive.
        const who = err.data.personName || "This lead";
        const days = err.data.daysAgo ?? "?";
        if (user.role !== "admin") {
          pushToast("error", `Blocked — ${who} was already emailed ${days}d ago in Pipedrive. Admin override required.`);
        } else if (
          window.confirm(`⚠️ ${who} was already emailed ${days} days ago via Pipedrive.\n\nSend anyway? This will email them again.`)
        ) {
          try {
            await send(true, err.data?.draft || draft);
          } catch (e2) {
            pushToast("error", `Override send failed: ${(e2 as Error).message}`);
            await load();
          }
        } else {
          pushToast("error", "Send cancelled — lead already contacted.");
        }
      } else {
        pushToast("error", `Approve & send failed: ${err.message}`);
        await load(); // status may have flipped to 'failed'
      }
    } finally {
      setBusyId(null);
    }
  }

  async function onReject(draft: SdrDraft, reason: string) {
    const id=draft.id;
    setBusyId(id);
    try {
      await sdrApi.rejectDraft(id, reason, draft);
      pushToast("success", "Draft rejected.");
      await load();
    } catch (e) {
      pushToast("error", `Reject failed: ${(e as Error).message}`);
    } finally {
      setBusyId(null);
    }
  }

  async function onSaveEdit(draft: SdrDraft, subject: string, body: string) {
    const id=draft.id;
    setBusyId(id);
    try {
      await sdrApi.patchDraft(id, { subject, body }, draft);
      pushToast("success", "Edits saved.");
      await load();
    } catch (e) {
      pushToast("error", `Save failed: ${(e as Error).message}`);
    } finally {
      setBusyId(null);
    }
  }

  async function onSaveAndSend(draft: SdrDraft, subject: string, body: string) {
    setBusyId(draft.id);
    try {
      const { draft: updated } = await sdrApi.patchDraft(draft.id, { subject, body }, draft);
      await onApprove(updated);
    } catch (e) {
      pushToast("error", `Save failed: ${(e as Error).message}`);
      setBusyId(null);
    }
  }

  async function onRefreshFromPipedrive(draft: SdrDraft) {
    const id=draft.id;
    setBusyId(id);
    try {
      await sdrApi.refreshDraft(id, draft);
      pushToast("success", "Draft re-rendered from the live Pipedrive lead.");
      await load();
    } catch (e) {
      pushToast("error", `Refresh failed: ${(e as Error).message}`);
    } finally {
      setBusyId(null);
    }
  }

  async function onSetSequenceId(draft: SdrDraft, sequenceId: string) {
    const id=draft.id;
    setBusyId(id);
    try {
      await sdrApi.patchDraft(id, { apollo_sequence_id: sequenceId }, draft);
      pushToast("success", "Apollo sequence id set.");
      await load();
    } catch (e) {
      pushToast("error", `Failed to set sequence id: ${(e as Error).message}`);
    } finally {
      setBusyId(null);
    }
  }

  const openSelectable = useMemo(
    () => filtered.filter((d) => ["pending", "approved", "edited"].includes(d.status)),
    [filtered],
  );
  const selectedDrafts = useMemo(
    () => openSelectable.filter((d) => selectedIds.has(d.id)),
    [openSelectable, selectedIds],
  );

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  async function onBulkApprove() {
    const targets = selectedDrafts.filter((d) => d.apollo_sequence_id && d.assigned_mailbox_id);
    if (!targets.length) { pushToast("error", "Selected drafts need a sequence and mailbox assigned."); return; }
    if (!window.confirm(`Approve and send ${targets.length} selected draft${targets.length === 1 ? "" : "s"} now?`)) return;
    let ok = 0, failed = 0;
    try {
      for (let i = 0; i < targets.length; i++) {
        setBulkProgress(`Sending ${i + 1} of ${targets.length}…`);
        try {
          await sdrApi.approveAndSendDraft(targets[i].id, targets[i], false);
          ok++;
        } catch {
          failed++;
        }
      }
      setSelectedIds(new Set());
      pushToast(failed > 0 && ok === 0 ? "error" : "success", `Sent ${ok} draft${ok === 1 ? "" : "s"}${failed ? ` · ${failed} skipped or failed (check Queue)` : ""}.`);
      await load();
    } finally {
      setBulkProgress(null);
    }
  }

  async function onBulkReject() {
    if (!selectedDrafts.length) return;
    const reason = window.prompt(`Reject ${selectedDrafts.length} selected draft${selectedDrafts.length === 1 ? "" : "s"}? Reason:`, "Not a good fit");
    if (reason === null) return;
    let ok = 0, failed = 0;
    try {
      for (let i = 0; i < selectedDrafts.length; i++) {
        setBulkProgress(`Rejecting ${i + 1} of ${selectedDrafts.length}…`);
        try {
          await sdrApi.rejectDraft(selectedDrafts[i].id, reason.trim() || "(no reason given)", selectedDrafts[i]);
          ok++;
        } catch {
          failed++;
        }
      }
      setSelectedIds(new Set());
      pushToast(failed > 0 && ok === 0 ? "error" : "success", `Rejected ${ok} draft${ok === 1 ? "" : "s"}${failed ? ` · ${failed} failed` : ""}.`);
      await load();
    } finally {
      setBulkProgress(null);
    }
  }

  return (
    <div>
      <h1 className="mb-2 text-2xl font-semibold text-slate-900">{statusFilter === "failed" ? "Recent failed drafts" : "Outreach queue"}</h1>
      <p className="mb-4 text-sm text-slate-600">Counts for the loaded {statusFilter === "failed" ? "failed-draft" : statusFilter === "open" ? "open-draft" : "recent-draft"} view. {statusFilter === "all" ? "Latest 200 drafts; older history is not shown." : hasMore ? "Showing the latest 250 matching drafts. More matching drafts exist." : ""}</p>
      {drafts && statusFilter !== "failed" && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
          <StatTile label="Open" value={counts.open} icon={<Inbox className="h-4 w-4" />} tone="indigo" />
          <StatTile label="Awaiting review" value={counts.pending} icon={<ListChecks className="h-4 w-4" />} tone="slate" />
          <StatTile label="Enrolled drafts" value={counts.sent} icon={<Send className="h-4 w-4" />} tone="emerald" />
          <StatTile label="Failed" value={counts.failed} icon={<XCircle className="h-4 w-4" />} tone="rose" />
        </div>
      )}
      {drafts && statusFilter !== "failed" && autoSendQueueNote(queueSettings, counts.pending) && (
        <p className="-mt-3 mb-6 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">{autoSendQueueNote(queueSettings, counts.pending)}</p>
      )}

      {drafts && statusFilter === "failed" && <p className="mb-4 inline-flex rounded-lg bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-800">{drafts.length} matching failed drafts</p>}

      {/* Scheduled to send — enrolled in Apollo, waiting on the sending schedule / daily cap. */}
      {statusFilter !== "failed" && scheduled.length > 0 && (
        <div className="mb-6 overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
            <Clock className="h-4 w-4 text-amber-500" />
            <span className="text-sm font-semibold text-slate-900">Scheduled to send</span>
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700">{scheduled.length}</span>
            <span className="ml-auto text-xs text-slate-400">Enrolled in Apollo, waiting on the schedule + daily cap</span>
          </div>
          <ul className="divide-y divide-slate-100">
            {scheduled.slice(0, 25).map((s, i) => (
              <li
                key={i}
                onClick={() => s.lead && setDetailLeadId(s.lead.lead_id)}
                className={cn("flex items-center gap-3 px-4 py-2.5 text-sm", s.lead && "cursor-pointer hover:bg-slate-50")}
              >
                {s.lead?.trigger_type && (
                  <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset", TRIGGER_COLORS[s.lead.trigger_type])}>
                    {s.lead.trigger_type}
                  </span>
                )}
                {s.step != null && (
                  <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">Step {s.step}</span>
                )}
                <span className="min-w-0 flex-1 truncate text-slate-800">
                  {s.lead?.lead_title || s.to_email || "(unknown)"}
                </span>
                <span className="hidden shrink-0 truncate text-xs text-slate-400 sm:block">{s.to_email}</span>
                <span className="shrink-0 text-xs text-slate-500">{s.from_email?.split("@")[0]}</span>
                <span className="shrink-0 text-xs font-medium text-amber-600" title={s.due_at || ""}>
                  {s.due_at ? formatRelative(s.due_at) : "soon"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setStatusFilter("open")}
            className={cn(
              "rounded-xl px-3 py-1.5 text-sm font-semibold",
              statusFilter === "open" ? "bg-brand-100 text-brand-700" : "bg-slate-100 text-slate-600 hover:bg-slate-200",
            )}
          >
            Open
          </button>
          <button type="button" onClick={()=>setStatusFilter("failed")} className={cn("min-h-11 rounded-xl px-3 py-1.5 text-sm font-semibold",statusFilter === "failed" ? "bg-rose-100 text-rose-800" : "bg-slate-100 text-slate-600 hover:bg-slate-200")}>Recent failures</button>
          <button
            onClick={() => setStatusFilter("all")}
            className={cn(
              "rounded-xl px-3 py-1.5 text-sm font-semibold",
              statusFilter === "all" ? "bg-brand-100 text-brand-700" : "bg-slate-100 text-slate-600 hover:bg-slate-200",
            )}
          >
            All
          </button>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-400">
          <span>Auto-refreshes every minute</span>
          <button
            onClick={load}
            className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-600 hover:text-slate-900 hover:bg-slate-50 flex items-center gap-2"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
        </div>
      </div>

      {statusFilter === "failed" && <p className="mb-4 text-sm text-slate-600">Currently failed drafts updated in the last 7 days. Open a draft to review its error before retrying.</p>}
      {error && (
        <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {!drafts && !error && <div className="text-center text-slate-400 py-12">Loading…</div>}

      {drafts && filtered.length === 0 && (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-12 text-center">
          <Inbox className="h-8 w-8 text-slate-300 mx-auto mb-3" />
          <div className="text-sm font-semibold text-slate-700">No drafts to review</div>
          <p className="text-xs text-slate-500 mt-1">
            Drafts appear here for approval when auto-outreach runs in queue mode, or when you queue one from a lead.
            In send mode it enrolls leads directly, so there's nothing to review.
          </p>
        </div>
      )}

      {drafts && filtered.length > 0 && openSelectable.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-600">
            <input
              type="checkbox"
              checked={selectedDrafts.length > 0 && selectedDrafts.length === openSelectable.length}
              onChange={(e) => setSelectedIds(e.target.checked ? new Set(openSelectable.map((d) => d.id)) : new Set())}
              disabled={!!bulkProgress}
            />
            {selectedDrafts.length > 0 ? `${selectedDrafts.length} selected` : `Select all open (${openSelectable.length})`}
          </label>
          {selectedDrafts.length > 0 && (
            <>
              <button
                type="button"
                onClick={onBulkApprove}
                disabled={!!bulkProgress}
                className="sdr-compact rounded-lg bg-brand-600 px-3 py-1 text-xs font-semibold text-white hover:bg-brand-500 disabled:opacity-50"
              >
                {bulkProgress || `Approve & send (${selectedDrafts.length})`}
              </button>
              <button
                type="button"
                onClick={onBulkReject}
                disabled={!!bulkProgress}
                className="sdr-compact rounded-lg border border-rose-200 bg-white px-3 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
              >
                Reject ({selectedDrafts.length})
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                disabled={!!bulkProgress}
                className="sdr-compact ml-auto text-xs text-slate-500 hover:text-slate-700"
              >
                Clear
              </button>
            </>
          )}
        </div>
      )}

      <div className="space-y-2">
        {filtered.map((d) => (
          <DraftRow
            key={d.id}
            draft={d}
            isAdmin={user.role === "admin"}
            canReplace={user.role === "admin" || d.assigned_user_id === user.id}
            onReplacementCreated={async () => {await load(); pushToast("success", "Replacement created in Open drafts for review. Nothing was sent.");}}
            mailbox={d.assigned_mailbox_id ? mailboxById[d.assigned_mailbox_id] : undefined}
            expanded={expandedId === d.id}
            onToggle={() => setExpandedId(expandedId === d.id ? null : d.id)}
            busy={busyId === d.id || !!bulkProgress}
            selected={["pending", "approved", "edited"].includes(d.status) ? selectedIds.has(d.id) : undefined}
            onSelect={["pending", "approved", "edited"].includes(d.status) ? () => toggleSelect(d.id) : undefined}
            onApprove={onApprove}
            onReject={onReject}
            onSaveEdit={onSaveEdit}
            onSaveAndSend={onSaveAndSend}
            onRefresh={onRefreshFromPipedrive}
            onSetSequenceId={onSetSequenceId}
          />
        ))}
      </div>

      {detailLeadId && (
        <LeadDetailDrawer
          leadId={detailLeadId}
          onClose={() => setDetailLeadId(null)}
          onChanged={load}
          pushToast={pushToast}
        />
      )}
    </div>
  );
}

export function DraftRow({
  draft: latestDraft,
  isAdmin,
  mailbox: latestMailbox,
  expanded,
  onToggle,
  busy,
  selected,
  onSelect,
  onApprove,
  onReject,
  onSaveEdit,
  onSaveAndSend,
  onRefresh,
  onSetSequenceId,
  canReplace = false,
  onReplacementCreated,
}: {
  draft: SdrDraft;
  isAdmin: boolean;
  canReplace?: boolean;
  onReplacementCreated?: () => void | Promise<void>;
  mailbox?: SdrMailbox;
  expanded: boolean;
  onToggle: () => void;
  busy: boolean;
  selected?: boolean;
  onSelect?: () => void;
  onApprove: (draft: SdrDraft) => void;
  onReject: (draft: SdrDraft, reason: string) => void;
  onSaveEdit: (draft: SdrDraft, subject: string, body: string) => void;
  onSaveAndSend?: (draft: SdrDraft, subject: string, body: string) => void;
  onRefresh: (draft: SdrDraft) => void;
  onSetSequenceId: (draft: SdrDraft, sequenceId: string) => void;
}) {
  // Keep the displayed revision stable while the rep reads or edits. Background
  // polling must never silently replace their copy or grant approval to new copy.
  const [reviewed,setReviewed]=useState({draft:latestDraft,mailbox:latestMailbox});
  const draft=expanded?reviewed.draft:latestDraft;
  const mailbox=expanded?reviewed.mailbox:latestMailbox;
  const stale=expanded&&(latestDraft.revision!==draft.revision || latestDraft.contextHash!==draft.contextHash);
  const [subject, setSubject] = useState(draft.subject);
  const [body, setBody] = useState(draft.body);
  const [confirming, setConfirming] = useState<"approve" | "reject" | "refresh" | null>(null);
  const [rejectReason, setRejectReason] = useState("Not a good fit");
  const [seqInput, setSeqInput] = useState("");

  function loadCurrentDraft() {
    setReviewed({draft:latestDraft,mailbox:latestMailbox});
    setSubject(latestDraft.subject);setBody(latestDraft.body);setConfirming(null);
  }

  const dirty = subject !== draft.subject || body !== draft.body;
  const canSend = !stale && ["pending", "approved", "edited"].includes(draft.status);
  const leadTitle = (draft.metadata as { pipedrive_lead_title?: string })?.pipedrive_lead_title;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
      <div className="flex items-center hover:bg-slate-50">
        {onSelect && (
          <label className="flex items-center pl-4 pr-1 py-3 cursor-pointer" onClick={(e) => e.stopPropagation()}>
            <input type="checkbox" checked={Boolean(selected)} onChange={onSelect} disabled={busy} aria-label={`Select draft for ${draft.contact_email_snapshot}`} />
          </label>
        )}
        <button onClick={()=>{if(!expanded)loadCurrentDraft();onToggle();}} className="flex-1 min-w-0 px-4 py-3 flex items-center gap-3 text-left">
        {expanded ? (
          <ChevronDown className="h-4 w-4 text-slate-400 flex-shrink-0" />
        ) : (
          <ChevronRight className="h-4 w-4 text-slate-400 flex-shrink-0" />
        )}
        <span className={cn("text-xs font-semibold px-2 py-0.5 rounded-full ring-1 ring-inset", TRIGGER_COLORS[draft.trigger_type])}>
          {draft.trigger_type}
        </span>
        <span className={cn("text-xs font-semibold px-2 py-0.5 rounded-full", STATUS_COLORS[draft.status])}>
          {draft.status === 'sent' ? 'enrolled' : draft.status}
        </span>
        <OutreachBadge status={draft.outreach_status} days={draft.days_since_outgoing} />
        <div className="flex-1 min-w-0">
          <div className="text-sm font-medium text-slate-900 truncate">
            {leadTitle || `Lead #${draft.pipedrive_lead_id}`}
          </div>
          <div className="text-xs text-slate-500 truncate">
            {draft.contact_email_snapshot} · {TRIGGER_LABELS[draft.trigger_type]} · {formatRelative(draft.created_at)}
          </div>
        </div>
        <a
          href={pipedriveLeadUrl(draft.pipedrive_lead_id)}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
          title="Open lead in Pipedrive"
          className="flex items-center gap-1 text-xs text-slate-400 hover:text-brand-600 flex-shrink-0"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          Pipedrive
        </a>
      </button>
      </div>

      {expanded && (
        <div className="border-t border-slate-100 px-4 py-4 bg-slate-50/50 space-y-3">
          <section aria-label="Draft email preview" className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="mb-3 text-xs font-semibold text-slate-500">Email preview{dirty ? " · unsaved edits" : ""}</p>
            <dl className="mb-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 border-b border-slate-100 pb-3 text-sm">
              <dt className="text-slate-500">From</dt><dd className="break-all text-slate-800">{mailbox?.email || "Sender unavailable"}</dd>
              <dt className="text-slate-500">To</dt><dd className="break-all text-slate-800">{draft.contact_email_snapshot}</dd>
              <dt className="text-slate-500">Subject</dt><dd className="break-words font-medium text-slate-900">{subject || "(no subject)"}</dd>
            </dl>
            <MessageBody html={firstTouchPreview(body, mailbox?.signature_html || undefined, false)} title="Draft email" />
            <p className="mt-3 text-xs text-slate-500">{mailbox?.signature_html ? "Signature from the assigned mailbox. Apollo adds it when sending." : "Sender signature is unavailable in this preview."}</p>
          </section>
          {stale && <div role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">This draft changed while you were reviewing it. Your text is preserved below. Copy any unsaved edits before loading the current version. <button className="underline font-semibold" onClick={loadCurrentDraft}>Load current draft</button></div>}
          <div>
            <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Subject</label>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              disabled={!canSend || busy}
              className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm focus:border-brand-400 focus:outline-none focus:ring-1 focus:ring-brand-400"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Body</label>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              disabled={!canSend || busy}
              rows={12}
              className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-mono focus:border-brand-400 focus:outline-none focus:ring-1 focus:ring-brand-400"
            />
          </div>
          <div className="text-xs text-slate-500 space-y-1">
            <div>
              Apollo sequence:{" "}
              {draft.apollo_sequence_id ? (
                <span className="font-medium text-slate-700" title={draft.apollo_sequence_id}>
                  {SEQUENCE_FULL_LABEL[draft.apollo_sequence_id] || draft.apollo_sequence_id}
                </span>
              ) : (
                <span className="text-amber-600 font-semibold">none set — required to send</span>
              )}
            </div>
            <div>
              Sender: <span className="font-mono">{mailbox?.email || draft.assigned_mailbox_id || "(none)"}</span>
            </div>
            {draft.enrollment_status && draft.enrollment_status !== 'accepted' && softBatchCategory(draft.enrollment_category) && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
              <strong>Waiting for batch</strong>
              <div>Uncertain address. Automatic sending waits until its small batch of uncertain addresses settles{draft.enrollment_status==='exhausted'?', and it has stopped retrying':''}. You can still send it yourself.</div>
              <div>{draft.enrollment_attempts||0} automatic attempt(s){draft.enrollment_next_retry_at&&draft.enrollment_status==='pending'?` · Next check: ${new Date(draft.enrollment_next_retry_at).toLocaleString('en-US',{timeZone:'America/Chicago'})} CT`:''}</div>
            </div>}
            {draft.enrollment_status && draft.enrollment_status !== 'accepted' && !softBatchCategory(draft.enrollment_category) && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
              <strong>{draft.enrollment_status==='pending'?'Waiting for a safe retry':draft.enrollment_status==='running'?'Checking enrollment':draft.enrollment_status==='exhausted'?'Retry limit reached':'Needs review before sending'}</strong>
              <div>{draft.enrollment_category==='capacity'?'Sender’s daily limit reached':draft.enrollment_category==='crm_unverified'?'Pipedrive lead could not be verified':draft.enrollment_category==='enrollment_uncertain'?'The previous sending result is unconfirmed':draft.enrollment_category==='contact_changed'?'The project contact changed':draft.enrollment_category==='draft_stale'?'Draft context changed or was edited':draft.enrollment_category?.replaceAll('_',' ')}</div>
              <div>{draft.enrollment_attempts||0} attempt(s){draft.enrollment_first_attempt_at?` · First attempt ${new Date(draft.enrollment_first_attempt_at).toLocaleDateString('en-US',{timeZone:'America/Chicago'})}`:''}</div>
              {draft.enrollment_next_retry_at&&<div>Next check: {new Date(draft.enrollment_next_retry_at).toLocaleString('en-US',{timeZone:'America/Chicago'})} CT</div>}
            </div>}
            {draft.reject_reason && <div>Reject reason: <span className="italic">{draft.reject_reason}</span></div>}
            {draft.error_message && (
              <div className="text-rose-600">Error: <span className="italic">{draft.error_message}</span></div>
            )}
          </div>

          {canReplace && ["failed", "rejected", "cancelled"].includes(draft.status) && (
            <DraftReplacementReview key={`${draft.id}:${draft.revision}`} draft={draft} disabled={busy || stale} onCreated={onReplacementCreated} />
          )}

          {/* Admin: set a missing sequence id inline instead of via SQL */}
          {canSend && !draft.apollo_sequence_id && isAdmin && (
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={seqInput}
                onChange={(e) => setSeqInput(e.target.value)}
                placeholder="Apollo sequence id (from sequence URL)"
                className="flex-1 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-mono focus:border-amber-400 focus:outline-none"
              />
              <button
                onClick={() => seqInput.trim() && onSetSequenceId(draft,seqInput.trim())}
                disabled={busy || !seqInput.trim()}
                className="rounded-xl bg-amber-600 px-3 py-2 text-xs font-semibold text-white hover:bg-amber-500 disabled:opacity-50"
              >
                Set sequence
              </button>
            </div>
          )}

          {canSend && confirming === "approve" && (
            <div className="rounded-xl border border-brand-200 bg-brand-50 px-4 py-3 flex items-center gap-3">
              <Send className="h-4 w-4 text-brand-600 flex-shrink-0" />
              <div className="flex-1 text-sm text-brand-900">
                Enrolls <span className="font-semibold">{draft.contact_email_snapshot}</span> in the Apollo sequence and
                sends the first email from <span className="font-semibold">{mailbox?.email || "the assigned mailbox"}</span>.
              </div>
              <button
                onClick={() => setConfirming(null)}
                disabled={busy}
                className="rounded-lg px-3 py-1.5 text-sm text-slate-600 hover:bg-white"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  setConfirming(null);
                  if (dirty && onSaveAndSend) onSaveAndSend(draft, subject, body);
                  else onApprove(draft);
                }}
                disabled={busy || stale}
                className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-500 disabled:opacity-50"
              >
                {dirty && onSaveAndSend ? "Save & confirm send" : "Confirm send"}
              </button>
            </div>
          )}

          {canSend && confirming === "reject" && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 flex items-center gap-3">
              <XCircle className="h-4 w-4 text-rose-600 flex-shrink-0" />
              <input
                type="text"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Why is this draft being rejected?"
                className="flex-1 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-sm focus:border-rose-400 focus:outline-none"
              />
              <button
                onClick={() => setConfirming(null)}
                disabled={busy}
                className="rounded-lg px-3 py-1.5 text-sm text-slate-600 hover:bg-white"
              >
                Cancel
              </button>
              <button
                onClick={() => { setConfirming(null); onReject(draft,rejectReason.trim() || "(no reason given)"); }}
                disabled={busy || stale}
                className="rounded-lg bg-rose-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
              >
                Confirm reject
              </button>
            </div>
          )}

          {canSend && confirming === "refresh" && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 flex items-center gap-3">
              <RefreshCw className="h-4 w-4 text-amber-600 flex-shrink-0" />
              <div className="flex-1 text-sm text-amber-900">
                Re-renders this draft from the live Pipedrive lead. {dirty ? "Your unsaved edits will be lost." : "Any manual edits will be overwritten."}
              </div>
              <button
                onClick={() => setConfirming(null)}
                disabled={busy}
                className="rounded-lg px-3 py-1.5 text-sm text-slate-600 hover:bg-white"
              >
                Cancel
              </button>
              <button
                onClick={() => { setConfirming(null); onRefresh(draft); }}
                disabled={busy || stale}
                className="rounded-lg bg-amber-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-amber-500 disabled:opacity-50"
              >
                Confirm refresh
              </button>
            </div>
          )}

          {canSend && !confirming && (
            <div className="flex items-center justify-between gap-2 pt-2">
              <button
                onClick={() => setConfirming("refresh")}
                disabled={busy || stale}
                title="Re-render this draft from the live Pipedrive lead"
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600 hover:text-slate-900 hover:bg-slate-50 disabled:opacity-50 flex items-center gap-2"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh from Pipedrive
              </button>
              <div className="flex items-center gap-2">
                {dirty && (
                  <button
                    onClick={() => onSaveEdit(draft,subject, body)}
                    disabled={busy || stale}
                    className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    Save edits
                  </button>
                )}
                <button
                  onClick={() => setConfirming("reject")}
                  disabled={busy || stale}
                  className="rounded-xl border border-rose-200 bg-white px-4 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50 flex items-center gap-2"
                >
                  <XCircle className="h-4 w-4" />
                  Reject
                </button>
                <button
                  onClick={() => setConfirming("approve")}
                  disabled={busy || (!onSaveAndSend && dirty) || !draft.apollo_sequence_id || !draft.assigned_mailbox_id}
                  title={
                    !draft.apollo_sequence_id
                      ? "Set the Apollo sequence id before sending"
                      : !draft.assigned_mailbox_id
                      ? "No mailbox assigned"
                      : dirty && !onSaveAndSend
                      ? "Save edits first"
                      : dirty
                      ? "Save your edits, enroll in Apollo sequence, and send first email"
                      : "Enroll in Apollo sequence + send first email"
                  }
                  className="rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-500 disabled:opacity-50 flex items-center gap-2"
                >
                  <Send className="h-4 w-4" />
                  {dirty && onSaveAndSend ? "Save & send" : "Approve & send"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// --------------------------------------------------------------------------
// Engaged — sent leads ranked by engagement score (clicks > opens, recent > old)
// --------------------------------------------------------------------------

// Priority = RECENT high intent with NO reply. A lead that replied moves to the inbox flow, so
// it's dropped here (no duplicate). "Recent" = showed interest (open/click) within 96h; stale
// interest ages off on its own so the list stays a short, actionable set.
const HIGH_INTENT_WINDOW_MS = 96 * 60 * 60 * 1000;
function isHot(l: SdrEngagementLead): boolean {
  if (l.priority_eligible !== true || l.replies > 0 || !["enrolled", "sent"].includes(l.send_status || "")) return false; // replied → handled in inbox
  const ts = l.last_intent_at ? new Date(l.last_intent_at).getTime() : NaN;
  if (!Number.isFinite(ts) || ts > Date.now() || Date.now() - ts > HIGH_INTENT_WINDOW_MS) return false; // not recent
  return l.opens >= 3 || l.clicks > 0;
}

// Priority "dismissed" / "seen" state.
//
// The server is the source of truth (`/api/sdr/priority/state`, keyed on the JWT's user id),
// so a rep's dismissals follow them between machines. localStorage stays as a synchronous
// read-through cache, because both sets are read during render and inside the badge's
// interval — an async read there would flash the badge on every poll.
//
// The cache keys are namespaced PER USER. That matters on its own: the old global keys meant
// two people sharing a browser shared each other's dismissals, and that half of the bug is now
// fixed even when the network is down and the server never answers.
//
// Server writes are fire-and-forget. A failed write costs this device's copy of one dismissal
// on the next login, and never blocks or breaks the UI.
const PRIORITY_DISMISS_KEY = "sdr.priority.dismissed";
const PRIORITY_SEEN_KEY = "sdr.priority.seen";

function priorityKey(base: string): string {
  const id = sdrApi.getUser()?.id;
  return id ? `${base}.${id}` : base;
}

function loadSet(base: string): Set<string> {
  try {
    const key = priorityKey(base);
    const raw = localStorage.getItem(key);
    if (raw !== null) return new Set(JSON.parse(raw));
    // One-time carry-over from the old un-namespaced key, so the four people already using
    // this do not watch every dismissed item reappear the first time they load after deploy.
    // Whoever loads first inherits the shared pre-existing set, which is the same state they
    // had yesterday; from then on each user's copy diverges as it should.
    if (key !== base) {
      const legacy = localStorage.getItem(base);
      if (legacy !== null) {
        localStorage.setItem(key, legacy);
        return new Set(JSON.parse(legacy));
      }
    }
    return new Set();
  } catch {
    return new Set();
  }
}
function saveSet(base: string, s: Set<string>) {
  try {
    localStorage.setItem(priorityKey(base), JSON.stringify([...s]));
  } catch {
    /* localStorage unavailable — state just won't persist on this device */
  }
}

function loadDismissed(): Set<string> {
  return loadSet(PRIORITY_DISMISS_KEY);
}
function saveDismissed(s: Set<string>) {
  saveSet(PRIORITY_DISMISS_KEY, s);
}
function loadSeen(): Set<string> {
  return loadSet(PRIORITY_SEEN_KEY);
}

// Pull the server's copy and union it into the local cache. Union rather than replace so a
// dismissal made offline is not silently undone by a stale server read.
async function syncPriorityStateFromServer(): Promise<{ dismissed: Set<string>; seen: Set<string> } | null> {
  try {
    const remote = await sdrApi.priorityState();
    const dismissed = loadDismissed();
    const seen = loadSeen();
    remote.dismissed.forEach((id) => dismissed.add(id));
    remote.seen.forEach((id) => seen.add(id));
    saveSet(PRIORITY_DISMISS_KEY, dismissed);
    saveSet(PRIORITY_SEEN_KEY, seen);
    return { dismissed, seen };
  } catch {
    return null; // offline or 401 — the local cache is still correct for this device
  }
}

// Mark a priority lead seen and notify the badge to recompute live (no refetch).
function markPrioritySeen(id: string) {
  try {
    const s = loadSeen();
    if (s.has(id)) return;
    s.add(id);
    saveSet(PRIORITY_SEEN_KEY, s);
    window.dispatchEvent(new Event("sdr:priority-seen"));
  } catch {
    /* localStorage unavailable — badge just won't persist as cleared */
  }
  void sdrApi.setPriorityState(id, "seen").catch(() => {});
}

function EngagedView({ pushToast }: { pushToast: (kind: "success" | "error", text: string) => void }) {
  const [summary, setSummary] = useState<SdrEngagementSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [detailLeadId, setDetailLeadId] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<Set<string>>(loadDismissed);

  function dismiss(id: string) {
    setDismissed((prev) => {
      const next = new Set(prev);
      next.add(id);
      saveDismissed(next);
      return next;
    });
    void sdrApi.setPriorityState(id, "dismissed").catch(() => {});
  }
  function restoreDismissed() {
    setDismissed(() => {
      const empty = new Set<string>();
      saveDismissed(empty);
      return empty;
    });
    void sdrApi.clearPriorityState("dismissed").catch(() => {});
  }

  const load = useCallback(() => {
    sdrApi
      .engagementSummary()
      .then(setSummary)
      .catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    const tick = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      load();
    };
    const onVisible = () => { if (!document.hidden) load(); };
    load();
    const interval = setInterval(tick, QUEUE_POLL_MS);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  // Pull this user's dismissals from the server once on mount, so a dismissal made on their
  // laptop is already applied when they open the tab on another machine. Best-effort: on any
  // failure the local cache stands and the UI is unchanged.
  useEffect(() => {
    let stop = false;
    void syncPriorityStateFromServer().then((s) => {
      if (!stop && s) {
        setDismissed(new Set(s.dismissed));
        window.dispatchEvent(new Event("sdr:priority-seen")); // let the badge pick up remote `seen`
      }
    });
    return () => { stop = true; };
  }, []);

  if (error)
    return <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>;
  if (!summary) return <div className="text-center text-slate-400 py-12">Loading…</div>;

  const visible = summary.leads.filter((l) => !dismissed.has(l.draft_id));
  const hiddenCount = summary.leads.length - visible.length;
  const hot = visible.filter(isHot);

  return (
    <div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
        <StatTile label="Current sent projects" value={summary.leads.length} icon={<Send className="h-4 w-4" />} tone="indigo" />
        <StatTile label="Priority projects" value={hot.length} icon={<Flame className="h-4 w-4" />} tone="rose" />
        <StatTile
          label="Clicks · 96h"
          value={summary.leads.reduce((a, l) => a + l.clicks, 0)}
          icon={<MousePointerClick className="h-4 w-4" />}
          tone="emerald"
        />
        <StatTile
          label="Replies · 96h"
          value={summary.leads.reduce((a, l) => a + l.replies, 0)}
          icon={<Reply className="h-4 w-4" />}
          tone="emerald"
        />
      </div>

      <p className="mb-4 text-xs text-slate-500">
        One current recipient per project. Counts use attributed messages in the last 96 hours; unknown and historical-recipient activity is excluded.
        Opens and clicks are engagement signals, not confirmed interest. Dismiss hides this draft for you; it does not complete a task or stop outreach.
        {summary.leads.some(l => l.priority_exclusion) && ` ${summary.leads.filter(l => l.priority_exclusion).length} projects are excluded from Priority because outreach is held, provider state is unverified, a reply is recorded, or the send is inactive.`}
      </p>
      {summary.leads.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-12 text-center">
          <Flame className="h-8 w-8 text-slate-300 mx-auto mb-3" />
          <div className="text-sm font-semibold text-slate-700">No verified current sent projects</div>
          <p className="text-xs text-slate-500 mt-1">
            Current CRM projects appear here once their sent messages and recipients can be verified.
          </p>
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
            <div className="text-sm font-semibold text-slate-900">Recent engagement</div>
            <div className="flex items-center gap-3">
              {hiddenCount > 0 && (
                <button
                  onClick={restoreDismissed}
                  className="text-xs font-medium text-slate-400 hover:text-brand-600"
                  title="Restore dismissed priority items"
                >
                  {hiddenCount} dismissed · restore
                </button>
              )}
              <div className="text-xs text-slate-400">3+ attributed opens or a click in 96h · no recorded reply</div>
            </div>
          </div>
          {hot.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-slate-500">
              No current projects meet the engagement criteria. Check Follow-ups for other work.
            </div>
          ) : (
          <ul className="divide-y divide-slate-100">
            {hot.map((l) => (
              <li
                key={l.draft_id}
                onClick={() => { markPrioritySeen(l.draft_id); setDetailLeadId(l.pipedrive_lead_id); }}
                className={cn("px-4 py-3 flex items-center gap-3 cursor-pointer hover:bg-brand-50/40", isHot(l) && "bg-amber-50/50")}
              >
                {isHot(l) ? (
                  <Flame className="h-4 w-4 text-amber-500 flex-shrink-0" />
                ) : (
                  <span className="w-4 flex-shrink-0" />
                )}
                <span className={cn("text-xs font-semibold px-2 py-0.5 rounded-full ring-1 ring-inset", TRIGGER_COLORS[l.trigger_type])}>
                  {l.trigger_type}
                </span>
                {l.send_status && (
                  <span className={cn("text-xs font-semibold px-2 py-0.5 rounded-full", SEND_STATUS_COLORS[l.send_status] || "bg-slate-100 text-slate-600")}>
                    {l.send_status}
                  </span>
                )}
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium text-slate-900 truncate">
                    {l.lead_title || `Lead #${l.pipedrive_lead_id}`}
                  </div>
                  <div className="text-xs text-slate-500 truncate">{l.contact_email_snapshot}</div>
                </div>
                <div className="flex items-center gap-3 text-xs text-slate-600 flex-shrink-0">
                  <span className="flex items-center gap-1" title="Opens">
                    <Eye className="h-3.5 w-3.5 text-slate-400" /> {l.opens}
                  </span>
                  <span className="flex items-center gap-1" title="Clicks">
                    <MousePointerClick className="h-3.5 w-3.5 text-slate-400" /> {l.clicks}
                  </span>
                  <span className="flex items-center gap-1" title="Replies">
                    <Reply className="h-3.5 w-3.5 text-slate-400" /> {l.replies}
                  </span>
                  <span className="text-slate-400 w-16 text-right" title="Last activity">
                    {formatRelative(l.last_event_at)}
                  </span>
                  <span className="font-mono font-semibold text-slate-900 w-12 text-right" title="Engagement score">
                    {l.score.toFixed(1)}
                  </span>
                </div>
                <a
                  href={pipedriveLeadUrl(l.pipedrive_lead_id)}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  title="Open lead in Pipedrive"
                  className="text-slate-400 hover:text-brand-600 flex-shrink-0"
                >
                  <ExternalLink className="h-4 w-4" />
                </a>
                <button
                  onClick={(e) => { e.stopPropagation(); dismiss(l.draft_id); }}
                  title="Dismiss from priority"
                  className="text-slate-300 hover:text-rose-500 flex-shrink-0"
                >
                  <XCircle className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
          )}
        </div>
      )}

      {detailLeadId && (
        <LeadDetailDrawer
          leadId={detailLeadId}
          onClose={() => setDetailLeadId(null)}
          onChanged={load}
          pushToast={pushToast}
        />
      )}
    </div>
  );
}

// --------------------------------------------------------------------------
// Dashboard
// --------------------------------------------------------------------------

function StatTile({
  label,
  value,
  icon,
  tone,
}: {
  label: string;
  value: number;
  icon: React.ReactNode;
  tone: "indigo" | "emerald" | "slate" | "rose";
}) {
  const tones: Record<string, string> = {
    indigo: "bg-brand-50 text-brand-700",
    emerald: "bg-emerald-50 text-emerald-700",
    slate: "bg-slate-50 text-slate-700",
    rose: "bg-rose-50 text-rose-700",
  };
  return (
    <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</span>
        <span className={cn("h-7 w-7 rounded-lg inline-flex items-center justify-center", tones[tone])}>{icon}</span>
      </div>
      <div className="text-2xl font-semibold text-slate-900 mt-1">{value}</div>
    </div>
  );
}

// --------------------------------------------------------------------------
// Inbox (Gmail per .co mailbox)
// --------------------------------------------------------------------------

function emailFromHeader(s: string | null | undefined): string {
  if (!s) return "";
  const m = s.match(/<([^>]+)>/);
  return (m ? m[1] : s).trim();
}

type OverviewThread = SdrInboxThread & { mailbox: string; to?: string | null; openable?: boolean; outreached?: boolean; direction?: "in" | "out"; lastOutbound?: boolean; kind?: "sdr" | "permit"; permit?: { operator_key: string; contact_name: string | null }; handled?: boolean; attribution?: "unresolved"; quiet?: "old" | "automatic" | "no_action" | "answered" };

// A thread is "waiting on us" when the lead replied and our latest message isn't the last
// one in the thread — unless a rep manually marked it handled, or the server found it quiet:
// older than 30 days, an automatic reply, a reply filed as needing no action, or answered
// later from another mailbox (lib/sdrInboxOverview.js applyReplyTriage). Used for the Inbox
// badge, the bell and the Needs-reply filter.
function needsReply(t: OverviewThread): boolean {
  return t.direction === "in" && t.openable === true && t.lastOutbound !== true && t.handled !== true && !t.quiet && !isTeamSender(t.from);
}

function nameFromHeader(s: string | null | undefined): string {
  if (!s) return "";
  const m = s.match(/^\s*"?([^"<]+?)"?\s*</);
  return (m ? m[1] : emailFromHeader(s)).trim();
}

// Pull every email address out of a header value ("A <a@x>, b@y" → ["a@x","b@y"]).
function parseEmails(s: string | null | undefined): string[] {
  if (!s) return [];
  return String(s)
    .split(/[,;\n]+/)
    .map((part) => emailFromHeader(part.trim()).toLowerCase())
    .filter((e) => e.includes("@"));
}
function uniqueEmails(list: string[]): string[] {
  return [...new Set(list.filter(Boolean))];
}
function isEmail(s: string): boolean {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s.trim());
}

// Small "copy this address" affordance — used on message senders so a rep can grab a
// contact's email in one click.
function CopyEmailButton({
  email,
  pushToast,
  className,
}: {
  email: string | null | undefined;
  pushToast: (kind: "success" | "error", msg: string) => void;
  className?: string;
}) {
  const addr = emailFromHeader(email);
  if (!addr || !addr.includes("@")) return null;
  return (
    <button
      type="button"
      title={`Copy ${addr}`}
      onClick={(e) => {
        e.stopPropagation();
        navigator.clipboard?.writeText(addr).then(
          () => pushToast("success", `Copied ${addr}`),
          () => pushToast("error", "Couldn't copy to clipboard"),
        );
      }}
      className={cn("inline-flex items-center text-slate-400 hover:text-brand-700", className)}
    >
      <Copy className="h-3.5 w-3.5" />
    </button>
  );
}

// Render an email message body. When the message carries real HTML, render it inside a
// sandboxed iframe so it looks like the actual email (fonts, signatures, layout) while
// staying safe: sandbox without `allow-scripts` neutralizes any JS in the email; we keep
// `allow-same-origin` only so we can measure the content height and auto-size the frame.
// Plain-text messages fall back to the pre-wrapped text view.
function MessageBody({ html, body, title = "Email message" }: { html?: string | null; body?: string; title?: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(0);
  const readOnlyPreview = document.documentElement.dataset.sdrPreview === "read-only";
  const original = (html || "").trim();
  const defaultStyle = "html,body{margin:0;padding:0}body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.5;color:#1e293b;word-break:break-word;overflow-wrap:anywhere}img{max-width:100%;height:auto}a{color:#1d4ed8}blockquote{margin:0 0 0 .5rem;padding-left:.75rem;border-left:2px solid #e2e8f0;color:#64748b}table{max-width:100%}";
  const srcDoc = original ? (readOnlyPreview
    ? previewEmailDocument(original, defaultStyle)
    : `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>${defaultStyle}</style></head><body>${original}</body></html>`) : "";

  useEffect(() => {
    const frame = ref.current;
    if (!frame || !srcDoc) return;
    let observer: ResizeObserver | undefined;
    const measure = () => {
      const doc = frame.contentDocument;
      if (!doc?.body) return;
      setHeight(Math.min(doc.body.scrollHeight + 8, 1400));
    };
    const loaded = () => {
      observer?.disconnect();
      measure();
      if (frame.contentDocument?.body) {
        observer = new ResizeObserver(measure);
        observer.observe(frame.contentDocument.body);
      }
    };
    frame.addEventListener("load", loaded);
    loaded();
    return () => { frame.removeEventListener("load", loaded); observer?.disconnect(); };
  }, [srcDoc]);

  if (!original) {
    return <div className="overflow-hidden whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-800">{body?.trim() || "(no text)"}</div>;
  }
  return <iframe ref={ref} title={title} sandbox={readOnlyPreview ? "allow-same-origin" : "allow-same-origin allow-popups"} srcDoc={srcDoc} className="w-full border-0" style={{ height: height ? `${height}px` : "120px" }} />;
}

function InboxView({
  user,
  pushToast,
  pending,
  onConsumed,
  onOpenLead,
}: {
  user: SdrUser;
  pushToast: (kind: "success" | "error", msg: string) => void;
  pending?: { threadId?: string; mailbox?: string; leadId?: string } | null;
  onConsumed?: () => void;
  onOpenLead?: (leadId: string) => void;
}) {
  const [accounts, setAccounts] = useState<SdrInboxAccount[] | null>(null);
  const [view, setView] = useState<"outreach" | "mailbox">("outreach");
  const [mailbox, setMailbox] = useState<string | null>(null);
  const [needsOnly, setNeedsOnly] = useState(false);
  const [searchQ, setSearchQ] = useState("");
  const [threads, setThreads] = useState<OverviewThread[] | null>(null);
  const [coverage, setCoverage] = useState<InboxCoverage | null>(null);
  const [loading, setLoading] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [openMailbox, setOpenMailbox] = useState<string | null>(null);
  const [thread, setThread] = useState<SdrInboxMessage[] | null>(null);
  // A failed thread read used to leave "Loading…" up forever behind an error toast.
  const [threadError, setThreadError] = useState<string | null>(null);
  const openRequest = useRef(0);
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  // Gmail-style composer: null = collapsed (show Reply/Reply all/Forward buttons).
  const [composeMode, setComposeMode] = useState<"reply" | "replyAll" | "forward" | null>(null);
  const [to, setTo] = useState("");
  const [cc, setCc] = useState("");
  const [bcc, setBcc] = useState("");
  const [subject, setSubject] = useState("");
  const [showCc, setShowCc] = useState(false);
  const [showBcc, setShowBcc] = useState(false);

  useEffect(() => {
    sdrApi
      .getInboxAccounts()
      .then((d) => {
        setAccounts(d.accounts);
        setMailbox((cur) => cur ?? d.accounts.find((a) => a.connected)?.email ?? null);
      })
      .catch((e) => pushToast("error", e.message));
  }, [pushToast]);

  // Reloading the list keeps the open conversation: a second accounts read (or a refresh) used to
  // clear a thread opened from a follow-up link, leaving an unrelated list and no conversation.
  const loadList = useCallback((fresh = false) => {
    setLoading(true);
    const p =
      view === "outreach"
        ? sdrApi.getInboxOverview(fresh).then((d) => { setCoverage(d.coverage); return d.threads as OverviewThread[]; })
        : mailbox
          ? sdrApi.getInboxThreads(mailbox).then((d) => { setCoverage(d.coverage || null); return (d.threads as OverviewThread[]).map((t) => ({ ...t, mailbox: mailbox })); })
          : Promise.resolve([] as OverviewThread[]);
    p.then(setThreads)
      .catch((e) => pushToast("error", e.message))
      .finally(() => setLoading(false));
  }, [view, mailbox, pushToast]);

  useEffect(() => {
    if (accounts) loadList();
  }, [accounts, loadList]);

  const resetComposer = () => {
    setComposeMode(null);
    setReply("");
    setTo("");
    setCc("");
    setBcc("");
    setSubject("");
    setShowCc(false);
    setShowBcc(false);
  };

  // Switching mailbox or view used to leave the previous conversation open on the right.
  const closeThread = () => {
    openRequest.current++;
    setOpenId(null);
    setOpenMailbox(null);
    setThread(null);
    setThreadError(null);
    resetComposer();
  };
  const changeView = (next: "outreach" | "mailbox") => {
    if (next !== view) closeThread();
    setView(next);
  };
  const changeMailbox = (next: string) => {
    if (next !== mailbox) closeThread();
    setMailbox(next);
  };

  const openThread = (id: string, mb: string) => {
    const request = ++openRequest.current;
    setOpenId(id);
    setOpenMailbox(mb);
    setThread(null);
    setThreadError(null);
    resetComposer();
    sdrApi
      .getInboxThread(id, mb)
      .then((d) => {
        if (request !== openRequest.current) return;
        setThread(d.messages);
        setThreads((prev) => prev?.map((t) => (t.id === id && t.mailbox === mb ? { ...t, unread: false } : t)) ?? prev);
      })
      .catch((e: Error & { status?: number }) => {
        if (request !== openRequest.current) return;
        setThreadError(e.status === 429 ? e.message : "This conversation could not be loaded. Try again, or open the project in Pipedrive.");
      });
  };

  // Mark a thread handled / not-needing-reply (or undo). Optimistic local flag for instant
  // feedback; on success fire the shared refresh so the bell + tab badge recount.
  const markHandled = (t: OverviewThread, handled: boolean) => {
    if (!t.id) return;
    setThreads((prev) => prev?.map((x) => (x.id === t.id ? { ...x, handled } : x)) ?? prev);
    sdrApi
      .setInboxHandled(t.id, handled, t.mailbox)
      .then(() => window.dispatchEvent(new Event("sdr:inbox-refresh")))
      .catch((e) => {
        pushToast("error", e.message);
        setThreads((prev) => prev?.map((x) => (x.id === t.id ? { ...x, handled: !handled } : x)) ?? prev);
      });
  };

  // A jump-to-thread request from the bell or the lead drawer. The bell hands us a
  // thread id + mailbox directly; the drawer only knows the lead, so we resolve it against
  // the loaded overview (forcing the outreach view, which is where lead threads live).
  useEffect(() => {
    if (!pending || !accounts) return; // wait until the view is mounted + accounts loaded
    if (pending.threadId && pending.mailbox) {
      openThread(pending.threadId, pending.mailbox);
      onConsumed?.();
      return;
    }
    if (pending.leadId) {
      if (view !== "outreach") { setView("outreach"); return; } // wait for the outreach list to load
      const match = (threads || []).find((t) => t.lead?.lead_id === pending.leadId && t.openable !== false && t.id);
      if (match) {
        openThread(match.id, match.mailbox);
        onConsumed?.();
      } else if (threads) {
        // Overview loaded but this lead has no openable thread (e.g. the reply was logged but
        // the Gmail thread isn't in the recent window). Tell the user instead of hanging.
        pushToast("error", "No inbox thread found for this lead yet");
        onConsumed?.();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, threads, view, accounts]);

  const connect = (mb: string) => {
    sdrApi
      .startInboxOAuth(mb)
      .then((d) => {
        window.location.href = d.url;
      })
      .catch((e) => pushToast("error", e.message));
  };

  // Open the composer in a given mode and pre-fill recipients + subject the way Gmail does.
  const startCompose = (mode: "reply" | "replyAll" | "forward") => {
    if (!thread || !thread.length) return;
    const self = (openMailbox || "").toLowerCase();
    // The reply is sent in the Gmail thread, so its subject comes from the last Gmail message.
    const last = [...thread].reverse().find((m) => m.source !== "pipedrive") || thread[thread.length - 1];
    // Reply targets the most recent message that ISN'T from us or a teammate (the counterparty),
    // including one they sent to a teammate's .com address.
    const counterpart = [...thread].reverse().find((m) => emailFromHeader(m.from).toLowerCase() !== self && !isTeamSender(m.from)) || last;
    const base = (last?.subject || "").replace(/^(re|fwd?):\s*/i, "").trim();
    const notSelf = (list: string[]) => list.filter((e) => e !== self);

    if (mode === "reply") {
      setTo(emailFromHeader(counterpart?.from));
      setCc("");
      setBcc("");
      setSubject(`Re: ${base}`);
      setShowCc(false);
      setShowBcc(false);
    } else if (mode === "replyAll") {
      const toList = uniqueEmails(notSelf([emailFromHeader(counterpart?.from), ...parseEmails(counterpart?.to)]));
      const ccList = uniqueEmails(notSelf(parseEmails(counterpart?.cc))).filter((e) => !toList.includes(e));
      setTo(toList.join(", "));
      setCc(ccList.join(", "));
      setBcc("");
      setSubject(`Re: ${base}`);
      setShowCc(ccList.length > 0);
      setShowBcc(false);
    } else {
      setTo("");
      setCc("");
      setBcc("");
      setSubject(`Fwd: ${base}`);
      setShowCc(false);
      setShowBcc(false);
    }
    setReply("");
    setComposeMode(mode);
  };

  const doSend = () => {
    if (!openId || !openMailbox || !composeMode) return;
    const recipients = parseEmails(to);
    if (!recipients.length) {
      pushToast("error", "Add at least one recipient");
      return;
    }
    const bad = [...parseEmails(to), ...parseEmails(cc), ...parseEmails(bcc)].find((e) => !isEmail(e));
    if (bad) {
      pushToast("error", `Invalid email address: ${bad}`);
      return;
    }
    if (composeMode !== "forward" && !reply.trim()) {
      pushToast("error", "Write a message before sending");
      return;
    }
    setSending(true);
    sdrApi
      .composeInboxThread(openId, { mailbox: openMailbox, mode: composeMode, to, cc, bcc, subject, body: reply })
      .then(() => {
        pushToast("success", composeMode === "forward" ? "Forwarded" : "Sent");
        resetComposer();
        openThread(openId, openMailbox);
        loadList();
        window.dispatchEvent(new Event("sdr:inbox-refresh")); // drop the Inbox tab badge live
      })
      .catch((e) => pushToast("error", e.message))
      .finally(() => setSending(false));
  };

  if (!accounts) return <div className="p-8 text-sm text-slate-400">Loading inbox…</div>;
  const coverageSummary = inboxCoverageSummary(coverage);
  const openInList = !!openId && (threads || []).some((t) => t.id === openId && t.mailbox === openMailbox);
  const connected = accounts.filter((a) => a.connected);
  const unconnected = accounts.filter((a) => !a.connected);
  const needCount = (threads || []).filter(needsReply).length;
  // Needs-reply threads always float to the top; the toggle hides everything else.
  const searchNeedle = searchQ.trim().toLowerCase();
  const displayThreads = (needsOnly ? (threads || []).filter(needsReply) : threads || [])
    .filter((t) => {
      if (!searchNeedle) return true;
      return [t.from, t.to, t.subject, t.snippet, t.mailbox, t.lead?.lead_title, t.permit?.contact_name]
        .some((v) => (v || "").toLowerCase().includes(searchNeedle));
    })
    .slice()
    .sort((a, b) => Number(needsReply(b)) - Number(needsReply(a)));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-sm">
          <button
            onClick={() => changeView("outreach")}
            className={cn("rounded-md px-3 py-1 font-medium", view === "outreach" ? "bg-white text-brand-700 shadow-sm" : "text-slate-500 hover:text-slate-700")}
          >
            Outreach
          </button>
          <button
            onClick={() => changeView("mailbox")}
            className={cn("rounded-md px-3 py-1 font-medium", view === "mailbox" ? "bg-white text-brand-700 shadow-sm" : "text-slate-500 hover:text-slate-700")}
          >
            By mailbox
          </button>
        </div>
        {view === "mailbox" && connected.length > 1 && (
          <select
            value={mailbox ?? ""}
            onChange={(e) => changeMailbox(e.target.value)}
            className="rounded-lg border border-slate-300 px-2 py-1 text-sm"
          >
            {connected.map((a) => (
              <option key={a.email} value={a.email}>
                {a.email}
              </option>
            ))}
          </select>
        )}
        <button
          onClick={() => loadList(true)}
          title="Refresh"
          aria-label="Refresh inbox"
          className="rounded-lg border border-slate-300 p-1.5 text-slate-500 hover:bg-slate-50"
        >
          <RefreshCw className="h-4 w-4" />
        </button>
        <button
          onClick={() => setNeedsOnly((v) => !v)}
          title="Threads where a lead replied and you haven't answered yet"
          className={cn(
            "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-sm font-medium",
            needsOnly
              ? "border-cta-300 bg-cta-50 text-cta-700"
              : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50",
          )}
        >
          <Reply className="h-4 w-4" /> Needs reply
          {needCount > 0 && (
            <span className="rounded-full bg-cta-500 px-1.5 text-[11px] font-semibold text-white">{needCount}</span>
          )}
        </button>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            aria-label="Search inbox conversations"
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            placeholder="Search sender, subject, project…"
            className="w-56 rounded-lg border border-slate-300 bg-white pl-8 pr-2.5 py-1 text-sm focus:border-brand-400 focus:outline-none"
          />
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          {/* Offer a reconnect only when this mailbox actually failed to read (not on a Google rate limit). */}
          {view === "mailbox" && mailbox && connected.some(account => account.email === mailbox) &&
            coverage?.mailboxes.some((box) => box.mailbox.toLowerCase() === mailbox.toLowerCase() && box.status === "error" && box.issue !== "google_limit") && (
            <button
              onClick={() => connect(mailbox)}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-brand-300 bg-brand-50 px-3 py-2 text-sm font-medium text-brand-700 hover:bg-brand-100"
              title="Reconnect this Gmail account to grant the current inbox permissions"
            >
              <Mail className="h-4 w-4" /> Reconnect {mailbox}
            </button>
          )}
          {unconnected.map((a) => (
            <button
              key={a.email}
              onClick={() => connect(a.email)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-brand-300 bg-brand-50 px-2.5 py-1 text-sm font-medium text-brand-700 hover:bg-brand-100"
            >
              <Mail className="h-4 w-4" /> Connect {a.email}
            </button>
          ))}
        </div>
      </div>
      <p className="text-xs text-slate-500">
        {view === "outreach"
          ? "Outreach across every connected mailbox — sends and replies, SDR leads and TX05 permit operators. Open one to see the full thread and reply."
          : "Everything in this mailbox's inbox."}
      </p>

      {coverageSummary && (
        <div role="status" className={cn("rounded-lg border px-3 py-2 text-sm", coverageSummary.tone === "warning" ? "border-amber-200 bg-amber-50 text-amber-900" : "border-slate-200 bg-slate-50 text-slate-600")}>
          <p>{coverageSummary.headline}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs">
            {coverageSummary.notes.map((note) => <li key={note} className="break-words">{note}</li>)}
          </ul>
        </div>
      )}
      {connected.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
          No mailbox connected yet. Connect {user.role === "admin" ? "a mailbox" : "your mailbox"} above to read and reply here.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
          <div className="max-h-[420px] min-w-0 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200 lg:max-h-[calc(100vh-260px)]">
            {loading ? (
              <div className="p-6 text-sm text-slate-400">Loading…</div>
            ) : !displayThreads.length ? (
              <div className="p-6 text-sm text-slate-400">
                {searchNeedle ? `No conversations match “${searchQ.trim()}”.` : needsOnly ? "No loaded threads waiting on a reply." : view === "outreach" ? "No outreach sends or replies in loaded threads." : "No loaded messages."}
              </div>
            ) : (
              displayThreads.map((t) => (
                <button
                  key={`${t.mailbox}:${t.id}`}
                  // Ledger-sourced sends have no Gmail thread to open (openable === false).
                  onClick={() => { if (t.openable !== false && t.id) openThread(t.id, t.mailbox); }}
                  className={cn(
                    "block w-full px-3 py-2.5 text-left",
                    t.openable === false ? "cursor-default" : "hover:bg-slate-50",
                    openId === t.id && openMailbox === t.mailbox && "bg-brand-50",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={cn("truncate text-sm text-slate-800", t.unread && "font-semibold")}>
                      {/* Show the counterparty: their From on a reply, the To on a send. */}
                      {(t.direction === "out" ? nameFromHeader(t.to) : nameFromHeader(t.from)) || "(unknown)"}
                    </span>
                    <span className="shrink-0 text-xs text-slate-400">
                      {t.date ? formatRelative(new Date(t.date).toISOString()) : ""}
                    </span>
                  </div>
                  <div className={cn("truncate text-sm text-slate-600", t.unread && "font-medium text-slate-800")}>
                    {t.subject || "(no subject)"}
                  </div>
                  <div className="truncate text-xs text-slate-400">{displayTitle(t.snippet || "")}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    {needsReply(t) && (
                      <span className="inline-block rounded bg-cta-100 px-1.5 py-0.5 text-[11px] font-semibold text-cta-700">
                        Needs reply
                      </span>
                    )}
                    {/* Handled toggle — only on inbound reply threads (the ones that flag as
                        needs-reply). Marking handled drops it off the badge/count; undo restores. */}
                    {t.direction === "in" && t.openable === true && t.lastOutbound !== true && (
                      <span
                        role="button"
                        tabIndex={0}
                        onClick={(e) => { e.stopPropagation(); markHandled(t, !t.handled); }}
                        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); markHandled(t, !t.handled); } }}
                        title={t.handled ? "Mark as needing reply again" : "Mark handled — drops it off the needs-reply list"}
                        className={cn(
                          "inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium",
                          t.handled
                            ? "bg-slate-100 text-slate-500 hover:bg-slate-200"
                            : "bg-emerald-50 text-emerald-700 hover:bg-emerald-100",
                        )}
                      >
                        {t.handled ? "✓ Handled · undo" : "Mark handled"}
                      </span>
                    )}
                    {view === "outreach" && t.direction && (
                      <span className={cn(
                        "inline-block rounded px-1.5 py-0.5 text-[11px] font-medium",
                        t.direction === "in" ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500",
                      )}>
                        {t.direction === "in" ? "↩ Reply" : "→ Sent"}
                      </span>
                    )}
                    {t.kind === "permit" && (
                      <span className="inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-700">
                        Permit{t.permit?.contact_name ? ` · ${t.permit.contact_name}` : ""}
                      </span>
                    )}
                    {t.attribution === "unresolved" && <span className="text-xs text-amber-700">Project attribution needs review</span>}
                    {t.lead && (
                      onOpenLead && t.lead.lead_id ? (
                        <span
                          role="button"
                          tabIndex={0}
                          onClick={(e) => { e.stopPropagation(); onOpenLead(t.lead!.lead_id); }}
                          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); onOpenLead(t.lead!.lead_id); } }}
                          title="Open lead details"
                          className="inline-block cursor-pointer rounded bg-brand-100 px-1.5 py-0.5 text-[11px] text-brand-700 hover:bg-brand-200 hover:underline"
                        >
                          {t.lead.lead_title || "Linked lead"}
                        </span>
                      ) : (
                        <span className="inline-block rounded bg-brand-100 px-1.5 py-0.5 text-[11px] text-brand-700">
                          {t.lead.lead_title || "Linked lead"}
                        </span>
                      )
                    )}
                    {view === "outreach" && (
                      <span className="inline-block rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500">
                        {t.mailbox.split("@")[0]}
                      </span>
                    )}
                  </div>
                </button>
              ))
            )}
          </div>

          <div className="min-w-0 overflow-hidden rounded-xl border border-slate-200 p-4">
            {!openId ? (
              <div className="text-sm text-slate-400">Select a conversation to read and reply.</div>
            ) : threadError ? (
              <div role="alert" className="space-y-3 text-sm text-slate-700">
                <p className="font-medium text-slate-900">Couldn't load this project's conversation.</p>
                <p>{threadError}</p>
                <button
                  onClick={() => openMailbox && openThread(openId, openMailbox)}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  <RefreshCw className="h-4 w-4" /> Try again
                </button>
              </div>
            ) : !thread ? (
              <div className="text-sm text-slate-400">Loading this conversation…</div>
            ) : (
              <div className="space-y-3">
                {!loading && threads && !openInList && (
                  <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    Opened from a link. This conversation ({openMailbox}) is not in the list on the left.
                  </p>
                )}
                {thread.map((m) => {
                  const mine = !!openMailbox && emailFromHeader(m.from) === openMailbox;
                  const ours = mine || (m.source === "pipedrive" && isTeamSender(m.from));
                  return (
                    <div
                      key={m.id}
                      className={cn(
                        "rounded-lg border p-3",
                        ours ? "ml-6 border-brand-200 bg-brand-50/60" : "mr-6 border-slate-100 bg-white",
                      )}
                    >
                      {m.via && (
                        <p className="mb-2 inline-block rounded bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">{m.via}</p>
                      )}
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <span className="shrink-0 font-medium text-slate-700">{mine ? "You" : nameFromHeader(m.from)}</span>
                          {emailFromHeader(m.from) && emailFromHeader(m.from) !== nameFromHeader(m.from) && (
                            <span className="break-all text-slate-500">&lt;{emailFromHeader(m.from)}&gt;</span>
                          )}
                          <CopyEmailButton email={m.from} pushToast={pushToast} className="shrink-0" />
                        </div>
                        <span className="shrink-0 text-slate-400">{m.date ? new Date(m.date).toLocaleString() : ""}</span>
                      </div>
                      <dl className="mb-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1 border-b border-slate-100 pb-2 text-xs">
                        <dt className="text-slate-500">To</dt><dd className="break-all text-slate-700">{m.to || "(recipient unavailable)"}</dd>
                        {m.cc && <><dt className="text-slate-500">Cc</dt><dd className="break-all text-slate-700">{m.cc}</dd></>}
                        <dt className="text-slate-500">Subject</dt><dd className="break-words font-medium text-slate-800">{m.subject || (m.source === "pipedrive" && !m.bodyAvailable ? "(subject not available)" : "(no subject)")}</dd>
                      </dl>
                      {m.source === "pipedrive" && !m.bodyAvailable ? (
                        <p className="text-xs italic text-slate-500">Body not available.</p>
                      ) : (
                        <MessageBody html={m.html} body={m.body} title={m.subject || "Email message"} />
                      )}
                    </div>
                  );
                })}
                {composeMode ? (
                  <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-700">
                        {composeMode === "forward" ? (
                          <Forward className="h-4 w-4" />
                        ) : composeMode === "replyAll" ? (
                          <ReplyAll className="h-4 w-4" />
                        ) : (
                          <Reply className="h-4 w-4" />
                        )}
                        {composeMode === "forward" ? "Forward" : composeMode === "replyAll" ? "Reply all" : "Reply"}
                      </div>
                      <button onClick={resetComposer} title="Discard" className="text-slate-400 hover:text-slate-700">
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="w-14 shrink-0 text-xs font-medium text-slate-500">To</label>
                      <input
                        value={to}
                        onChange={(e) => setTo(e.target.value)}
                        placeholder="name@company.com, …"
                        className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm focus:border-brand-400 focus:outline-none"
                      />
                      <div className="flex shrink-0 gap-2 text-xs font-medium text-brand-700">
                        {!showCc && <button onClick={() => setShowCc(true)} className="hover:underline">Cc</button>}
                        {!showBcc && <button onClick={() => setShowBcc(true)} className="hover:underline">Bcc</button>}
                      </div>
                    </div>
                    {showCc && (
                      <div className="flex items-center gap-2">
                        <label className="w-14 shrink-0 text-xs font-medium text-slate-500">Cc</label>
                        <input
                          value={cc}
                          onChange={(e) => setCc(e.target.value)}
                          placeholder="cc@company.com"
                          className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm focus:border-brand-400 focus:outline-none"
                        />
                      </div>
                    )}
                    {showBcc && (
                      <div className="flex items-center gap-2">
                        <label className="w-14 shrink-0 text-xs font-medium text-slate-500">Bcc</label>
                        <input
                          value={bcc}
                          onChange={(e) => setBcc(e.target.value)}
                          placeholder="bcc@company.com"
                          className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm focus:border-brand-400 focus:outline-none"
                        />
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <label className="w-14 shrink-0 text-xs font-medium text-slate-500">Subject</label>
                      <input
                        value={subject}
                        onChange={(e) => setSubject(e.target.value)}
                        className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm focus:border-brand-400 focus:outline-none"
                      />
                    </div>
                    <textarea
                      value={reply}
                      onChange={(e) => setReply(e.target.value)}
                      rows={composeMode === "forward" ? 5 : 6}
                      placeholder={composeMode === "forward" ? "Add a note (optional)…" : "Write your reply…"}
                      className="w-full rounded-lg border border-slate-300 p-2.5 text-sm focus:border-brand-400 focus:outline-none"
                    />
                    {composeMode === "forward" && (
                      <p className="text-xs text-slate-400">The original message is included below your note.</p>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-md bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-700 ring-1 ring-brand-200">
                        <Mail className="h-3.5 w-3.5 shrink-0" />
                        Sending from {openMailbox}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={resetComposer}
                          className="rounded-lg px-3 py-1.5 text-sm font-medium text-slate-500 hover:bg-slate-100"
                        >
                          Cancel
                        </button>
                        <button
                          onClick={doSend}
                          disabled={sending}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-brand-700 px-3.5 py-1.5 text-sm font-semibold text-white hover:bg-brand-800 disabled:opacity-50"
                        >
                          <Send className="h-4 w-4" /> {sending ? "Sending…" : composeMode === "forward" ? "Forward" : "Send"}
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                    <button
                      onClick={() => startCompose("reply")}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Reply className="h-4 w-4" /> Reply
                    </button>
                    <button
                      onClick={() => startCompose("replyAll")}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <ReplyAll className="h-4 w-4" /> Reply all
                    </button>
                    <button
                      onClick={() => startCompose("forward")}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Forward className="h-4 w-4" /> Forward
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// --------------------------------------------------------------------------
// Mailboxes
// --------------------------------------------------------------------------

// Per-mailbox sending signature: rendered preview + admin edit (writes to Apollo + DB).
function MailboxSignature({ mailbox, isAdmin }: { mailbox: SdrMailbox; isAdmin: boolean }) {
  const [editing, setEditing] = useState(false);
  const [html, setHtml] = useState(mailbox.signature_html ?? "");
  const [current, setCurrent] = useState(mailbox.signature_html ?? "");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const save = () => {
    setSaving(true);
    setMsg(null);
    sdrApi
      .updateMailboxSignature(mailbox.id, html)
      .then(() => {
        setCurrent(html);
        setMsg("Saved to Apollo");
        setEditing(false);
      })
      .catch((e) => setMsg(`Failed: ${(e as Error).message}`))
      .finally(() => setSaving(false));
  };

  return (
    <div className="mt-2 border-t border-slate-100 pt-2">
      <div className="mb-1 flex items-center justify-between">
        <span className="text-[10px] font-medium uppercase tracking-wide text-slate-400">Signature</span>
        {isAdmin && !editing && (
          <button
            onClick={() => {
              setHtml(current);
              setEditing(true);
            }}
            className="text-[11px] font-semibold text-brand-700 hover:text-brand-800"
          >
            Edit
          </button>
        )}
      </div>
      {editing ? (
        <div className="space-y-1.5">
          <textarea
            value={html}
            onChange={(e) => setHtml(e.target.value)}
            rows={5}
            className="w-full rounded-lg border border-slate-200 px-2 py-1.5 font-mono text-[11px] text-slate-700 focus:border-brand-400 focus:outline-none"
          />
          <div className="flex items-center gap-2">
            <button
              onClick={save}
              disabled={saving}
              className="rounded-lg bg-brand-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
            >
              {saving ? "Saving…" : "Save"}
            </button>
            <button onClick={() => setEditing(false)} className="text-xs text-slate-500 hover:text-slate-700">
              Cancel
            </button>
            {msg && <span className="text-[11px] text-slate-500">{msg}</span>}
          </div>
        </div>
      ) : current ? (
        <div className="rounded-lg border border-slate-100 bg-white px-2 py-1.5">
          <MessageBody html={current} title="Sender signature" />
        </div>
      ) : (
        <div className="text-[11px] text-slate-400">No signature set{isAdmin ? " — click Edit to add one." : "."}</div>
      )}
      {!editing && msg && <div className="mt-1 text-[11px] text-slate-500">{msg}</div>}
    </div>
  );
}

function MailboxesView({ user }: { user: SdrUser }) {
  const [mailboxes, setMailboxes] = useState<SdrMailbox[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [settings, setSettings] = useState<SdrSettings | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await sdrApi.listMailboxes();
      setMailboxes(d.mailboxes);
    } catch (e) {
      setError((e as Error).message);
    }
    try {
      const s = await sdrApi.getSettings();
      setSettings(s.settings);
    } catch {
      /* settings are best-effort */
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function saveSettings(patch: Partial<SdrSettings>) {
    setSavingSettings(true);
    setSettings((prev) => (prev ? { ...prev, ...patch } : prev)); // optimistic
    try {
      const r = await sdrApi.updateSettings(patch);
      setSettings(r.settings);
    } catch (e) {
      setError((e as Error).message);
      await load();
    } finally {
      setSavingSettings(false);
    }
  }

  async function sync() {
    setSyncing(true);
    setSyncError(null);
    try {
      await sdrApi.syncMailboxesFromApollo();
      await load();
    } catch (e) {
      setSyncError((e as Error).message);
    } finally {
      setSyncing(false);
    }
  }

  async function toggleActive(m: SdrMailbox) {
    // optimistic flip, then reconcile
    setMailboxes((prev) => prev?.map((x) => (x.id === m.id ? { ...x, active: !m.active } : x)) ?? prev);
    try {
      await sdrApi.setMailboxActive(m.id, !m.active);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      await load();
    }
  }

  if (error)
    return <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>;

  return (
    <div>
      {user.role === "admin" && <SenderVerification />}
      {user.role === "admin" && settings && (
        <div className="mb-4 rounded-2xl border border-slate-200 bg-white p-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-sm font-semibold text-slate-900">Auto-outreach</div>
              <p className="mt-0.5 text-xs text-slate-500 max-w-xl">
                When on, the system fills each active mailbox's daily cap with the highest lead-score leads (fresh, with a
                trigger), rotating senders. {settings.auto_outreach_mode === "send"
                  ? "Sends automatically (still capped by the warmup ramp + dedup)."
                  : "Drafts land in the Queue for approval before anything sends."}{" "}
                Stale queued drafts auto-clear if the contact gets emailed in Pipedrive.
              </p>
            </div>
            <button
              onClick={() => saveSettings({ auto_outreach_enabled: !settings.auto_outreach_enabled })}
              disabled={savingSettings}
              role="switch"
              aria-checked={settings.auto_outreach_enabled}
              className={cn(
                "relative h-6 w-11 flex-shrink-0 rounded-full transition-colors disabled:opacity-50",
                settings.auto_outreach_enabled ? "bg-cta-500" : "bg-slate-300",
              )}
              title={settings.auto_outreach_enabled ? "Turn auto-outreach off" : "Turn auto-outreach on"}
            >
              <span
                className={cn(
                  "absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform",
                  settings.auto_outreach_enabled && "translate-x-5",
                )}
              />
            </button>
          </div>
          <div className="mt-3 flex items-center gap-2 text-xs">
            <span className="text-slate-400">Mode:</span>
            {(["queue", "send"] as const).map((mode) => (
              <button
                key={mode}
                onClick={() => saveSettings({ auto_outreach_mode: mode })}
                disabled={savingSettings}
                title={mode === "send" ? "Enrolls automatically (no human step), still capped by the warmup ramp + dedup" : "Drafts land in the Queue for approval before sending"}
                className={cn(
                  "rounded-full border px-2.5 py-0.5 font-medium transition-colors disabled:opacity-50",
                  settings.auto_outreach_mode === mode
                    ? mode === "send"
                      ? "border-cta-300 bg-cta-50 text-cta-700"
                      : "border-brand-300 bg-brand-50 text-brand-700"
                    : "border-slate-200 text-slate-500 hover:bg-slate-50",
                )}
              >
                {mode === "queue" ? "Draft to Queue" : "Auto-send"}
              </button>
            ))}
          </div>
          {settings.auto_outreach_enabled && settings.auto_outreach_mode === "send" && (
            <p className="mt-2 text-[11px] text-cta-700">
              Auto-send is on — eligible leads enroll automatically during business hours, capped by each mailbox's warmup ramp.
            </p>
          )}
        </div>
      )}

      {user.role === "admin" && settings && (
        <div className="mb-4 rounded-2xl border border-slate-200 bg-white p-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-sm font-semibold text-slate-900">Contact cooldown</div>
              <p className="mt-0.5 max-w-xl text-xs text-slate-500">
                Don't email the same contact again within this many days, even for a different project. One estimator is
                often the contact on many bids, so this keeps us from hitting one inbox repeatedly and hurting sender
                reputation. A new project to that contact is allowed once the cooldown passes. Admins can override per lead.
              </p>
            </div>
            <div className="flex flex-shrink-0 items-center gap-1.5">
              <button
                onClick={() => saveSettings({ contact_cooldown_days: Math.max(0, (settings.contact_cooldown_days ?? 14) - 1) })}
                disabled={savingSettings}
                className="h-7 w-7 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                title="Fewer days"
              >
                −
              </button>
              <input
                type="number"
                min={0}
                max={365}
                value={settings.contact_cooldown_days ?? 14}
                onChange={(e) => setSettings((s) => (s ? { ...s, contact_cooldown_days: Number(e.target.value) } : s))}
                onBlur={(e) => saveSettings({ contact_cooldown_days: Math.min(365, Math.max(0, Math.round(Number(e.target.value) || 0))) })}
                className="w-14 rounded-lg border border-slate-200 px-2 py-1 text-center text-sm focus:border-brand-400 focus:outline-none"
              />
              <button
                onClick={() => saveSettings({ contact_cooldown_days: Math.min(365, (settings.contact_cooldown_days ?? 14) + 1) })}
                disabled={savingSettings}
                className="h-7 w-7 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                title="More days"
              >
                +
              </button>
              <span className="text-xs text-slate-400">days</span>
            </div>
          </div>
        </div>
      )}

      {user.role === "admin" && (
        <div className="flex items-center justify-end gap-3 mb-3">
          {syncError && <span className="text-xs text-rose-600">Sync failed: {syncError}</span>}
          <button
            onClick={sync}
            disabled={syncing}
            className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-600 hover:text-slate-900 hover:bg-slate-50 flex items-center gap-2 disabled:opacity-50"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", syncing && "animate-spin")} />
            Re-sync from Apollo
          </button>
        </div>
      )}

      {!mailboxes && <div className="text-center text-slate-400 py-12">Loading…</div>}

      {mailboxes && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {mailboxes.map((m) => (
            <div
              key={m.id}
              className={cn(
                "rounded-2xl border bg-white p-4",
                m.active ? "border-slate-200" : "border-slate-200 bg-slate-50 opacity-60",
              )}
            >
              <div className="flex items-center justify-between mb-2">
                <div className="font-semibold text-slate-900 text-sm">{m.email}</div>
                <div className="flex items-center gap-2">
                  {!m.active && (
                    <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-200 text-slate-600">
                      Disabled
                    </span>
                  )}
                  {m.active && (
                    <span
                      className={cn(
                        "text-xs font-semibold px-2 py-0.5 rounded-full",
                        mailboxStatus(m).tone === "amber"
                          ? "bg-amber-100 text-amber-700"
                          : mailboxStatus(m).tone === "emerald"
                          ? "bg-emerald-100 text-emerald-700"
                          : "bg-slate-100 text-slate-600",
                      )}
                    >
                      {mailboxStatus(m).label}
                    </span>
                  )}
                  {user.role === "admin" && (
                    <button
                      onClick={() => toggleActive(m)}
                      title={m.active ? "Disable this sender" : "Enable this sender"}
                      className={cn(
                        "text-xs font-semibold px-2 py-0.5 rounded-full border transition-colors",
                        m.active
                          ? "border-slate-200 text-slate-500 hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200"
                          : "border-emerald-200 text-emerald-700 bg-emerald-50 hover:bg-emerald-100",
                      )}
                    >
                      {m.active ? "Disable" : "Enable"}
                    </button>
                  )}
                </div>
              </div>
              {/* Emails delivered today (same count as the Dashboard), then new starts vs the warmup-ramped cap */}
              <div className="mb-2 rounded-lg bg-slate-50 px-3 py-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-600">Emails sent today</span>
                  <span className="font-mono font-semibold text-slate-800">{m.delivered_today ?? "—"}</span>
                </div>
                <div className="mb-2 text-[11px] text-slate-500">All steps sent by Apollo from this mailbox, same as the Dashboard.</div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-600">{(m.bid_sent_today ?? 0) > 0 ? "New contacts and bid follow-ups today" : "New contacts started today"}</span>
                  <span className={cn("font-mono font-semibold", (m.sent_today ?? 0) >= (m.daily_cap ?? 0) ? "text-rose-600" : "text-slate-800")}>
                    {m.sent_today ?? 0} / {m.daily_cap ?? 0}
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className={cn("h-full rounded-full", (m.sent_today ?? 0) >= (m.daily_cap ?? 0) ? "bg-rose-500" : "bg-brand-500")}
                    style={{ width: `${Math.min(100, ((m.sent_today ?? 0) / Math.max(1, m.daily_cap ?? 1)) * 100)}%` }}
                  />
                </div>
                {(m.bid_sent_today ?? 0) > 0 && (
                  <div className="mt-1 text-[11px] text-slate-500">
                    Includes {m.bid_sent_today} bid invite follow-up{m.bid_sent_today === 1 ? "" : "s"}, which count against the same cap.
                  </div>
                )}
                <div className="mt-1 text-[11px] text-slate-400">
                  {(m.warmup_day ?? 0) >= 30 || (m.daily_cap != null && m.daily_cap >= m.daily_send_limit)
                    ? `Active · ${m.daily_send_limit}/day limit`
                    : `Warmup day ${m.warmup_day ?? "—"} · ramping to ${m.daily_send_limit}/day`}
                </div>
                {/* A held-back mailbox otherwise looks like the ramp stalled for no reason. */}
                {m.bounce_rate != null && m.bounce_rate >= BOUNCE_WARN_RATE && (
                  <div className={cn("mt-1 text-[11px] font-medium", m.bounce_rate >= BOUNCE_HIGH_RATE ? "text-rose-600" : "text-amber-600")}>
                    Held back: {m.bounce_count} of the last {m.bounce_sent} sends bounced ({(m.bounce_rate * 100).toFixed(1)}%).
                    The cap climbs again once that drops under {(BOUNCE_WARN_RATE * 100).toFixed(0)}%.
                  </div>
                )}
              </div>
              <dl className="text-xs text-slate-500 space-y-0.5">
                <div className="flex justify-between"><dt>Today's cap (ramp)</dt><dd className="font-mono text-slate-700">{m.daily_cap ?? "—"}/day</dd></div>
                <div className="flex justify-between"><dt>Warmup target</dt><dd className="font-mono text-slate-700">{m.daily_send_limit}/day</dd></div>
                {m.apollo_daily_limit != null && m.apollo_daily_limit !== m.daily_send_limit && (
                  <div className="text-[11px] font-medium text-amber-600">
                    Apollo's limit for this mailbox is {m.apollo_daily_limit}/day, the app's is {m.daily_send_limit}/day. Apollo sends at most its own limit.
                  </div>
                )}
                <div className="flex justify-between">
                  <dt>Bounce rate (14d)</dt>
                  <dd className={cn("font-mono", m.bounce_rate != null && m.bounce_rate >= BOUNCE_WARN_RATE ? "text-rose-600" : "text-slate-700")}>
                    {m.bounce_rate == null ? "—" : `${(m.bounce_rate * 100).toFixed(1)}%`}
                  </dd>
                </div>
                {m.deliverability_score != null && (
                  <div className="flex justify-between gap-2"><dt>Apollo health score</dt><dd className="text-right font-mono text-slate-700">{healthScoreText(m)}</dd></div>
                )}
                <div className="flex justify-between"><dt>Apollo ID</dt><dd className="font-mono text-slate-700 truncate ml-2">{m.apollo_mailbox_id?.slice(0, 12) || "(unlinked)"}</dd></div>
              </dl>
              {m.deliverability_score != null && (
                <p className="mt-2 text-xs text-slate-500">The health score does not measure inbox or spam-folder placement.</p>
              )}
              <MailboxSignature mailbox={m} isAdmin={user.role === "admin"} />
            </div>
          ))}
          {mailboxes.length === 0 && (
            <div className="col-span-full rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              No mailboxes visible.
              {user.role === "admin"
                ? " Try clicking 'Re-sync from Apollo'."
                : " You may not have a mailbox connected yet — ask Derek to set one up."}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// --------------------------------------------------------------------------
// Messaging — editable first-touch drafts + the live Apollo sequences in one place.
// --------------------------------------------------------------------------

const TRIGGER_ORDER: SdrTriggerType[] = ["AGC", "LBA", "CM", "PB"];

function MessagingView({ user, pushToast }: { user: SdrUser; pushToast: (k: "success" | "error", t: string) => void }) {
  const [templates, setTemplates] = useState<Record<SdrTriggerType, SdrFirstTouchTemplate> | null>(null);
  const [sequences, setSequences] = useState<SdrSequence[] | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A representative signature for the preview only. Apollo appends each sender's own
  // signature at send time; we show one (dc@ if present, else the first non-empty) so
  // the preview reads as a full email.
  const [sampleSig, setSampleSig] = useState<string>("");
  const isAdmin = user.role === "admin";

  const [allSequencesOpen, setAllSequencesOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [sequenceError, setSequenceError] = useState<string | null>(null);
  const [signatureError, setSignatureError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    Promise.allSettled([
      sdrApi.getFirstTouchTemplates(), sdrApi.listSequences(), sdrApi.listMailboxes(),
    ]).then(([ft, sq, mb]) => {
      if (!active) return;
      setError(ft.status === "rejected" ? "Opening templates could not be loaded. Retry the connection." : null);
      if (ft.status === "fulfilled") {
        setTemplates(ft.value.templates);
        setDrafts(previous => Object.keys(previous).length ? previous : Object.fromEntries(Object.entries(ft.value.templates).map(([t, value]) => [t, value.body])));
      }
      setSequences(sq.status === "fulfilled" ? sq.value.sequences : []);
      setSequenceError(sq.status === "rejected" || sq.value.coverage === "partial" ? "Some sequence details could not be verified. Retry the connection before editing follow-ups." : null);
      if (mb.status === "fulfilled") {
        const boxes = mb.value.mailboxes;
        const withSig = boxes.find(b => b.email.startsWith("dc@") && b.signature_html) || boxes.find(b => b.signature_html);
        setSampleSig(withSig?.signature_html || "");
      }
      setSignatureError(mb.status === "rejected" ? "Sender signatures could not be loaded. Samples currently show the message body only." : null);
    });
    return () => { active = false; };
  }, [reloadKey]);

  const seqByTrigger = useMemo(() => {
    const m: Record<string, SdrSequence> = {};
    for (const s of sequences || []) {
      const tr = SEQUENCE_LABEL[s.id];
      if (tr) m[tr] = s;
    }
    return m;
  }, [sequences]);

  async function save(t: SdrTriggerType) {
    setSaving(t);
    try {
      const r = await sdrApi.updateFirstTouchTemplate(t, drafts[t]);
      setTemplates((prev) => (prev ? { ...prev, [t]: r.template } : prev));
      pushToast("success", `${t} step 1 saved`);
    } catch (e) {
      pushToast("error", (e as Error).message);
    } finally {
      setSaving(null);
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-xs text-slate-500">
        Each lead type has an opening email and follow-ups. The opening email fills in the contact and project details.
        The preview uses sample details and a sample sender signature. Apollo adds each assigned sender's signature when sending.
        {isAdmin ? " Save your edits to update the template." : " Admins can edit these templates."}
      </p>
      {(error || sequenceError || signatureError) && <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        {[error, sequenceError, signatureError].filter(Boolean).join(" ")}
        <button type="button" onClick={() => setReloadKey(key => key + 1)} className="ml-3 min-h-11 underline">Retry connection</button>
      </div>}
      {!templates || !sequences ? (
        <div className="py-8 text-center text-slate-400">{error ? "Opening templates are unavailable. Sequence records can still be reviewed below." : "Loading…"}</div>
      ) : (
        TRIGGER_ORDER.filter((t) => templates[t]).map((t) => {
          const dirty = drafts[t] !== templates[t].body;
          const seq = seqByTrigger[t];
          const followups = seq
            ? [...seq.steps]
                .sort((a, b) => (a.position ?? 1e9) - (b.position ?? 1e9))
                .filter(step => step.position === null || step.position > 1) // First-step wrapper is previewed below.
            : [];
          return (
            <div key={t} className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
              <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
                <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset", TRIGGER_COLORS[t])}>{t}</span>
                <span className="text-sm font-semibold text-slate-900">{TRIGGER_LABELS[t]}</span>
                {seq && (
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset",
                      seq.active ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-slate-100 text-slate-500 ring-slate-200",
                    )}
                  >
                    {seq.active===null ? "Unverified" : seq.active ? "Active" : "Paused"}
                  </span>
                )}
                <span className="text-xs text-slate-500">
                  {seq?.num_steps != null ? `· ${seq.num_steps} configured ${seq.num_steps === 1 ? "step" : "steps"}` : "· Step count unavailable"}
                </span>
              </div>
              {(!seq || seq.coverage === "partial") && <p className="px-4 py-3 text-sm text-amber-800">Follow-up configuration is unavailable. The opening draft below remains editable.</p>}
              {!!seq?.omitted_steps?.length && <p className="px-4 py-3 text-sm text-slate-600">{seq.omitted_steps.length} configured step(s) have no email preview, including tasks or missing templates. Check the sequence in Apollo.</p>}
              <ul className="divide-y divide-slate-100">
                {/* Step 1 — the editable first-touch (day 0) */}
                <li className="px-4 py-3">
                  <div className="mb-1.5 flex items-center gap-2">
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">Step 1</span>
                    <span className="text-[11px] text-slate-400">Opening email · personalized for each lead</span>
                    {isAdmin && (
                      <button
                        onClick={() => save(t)}
                        disabled={!dirty || saving === t}
                        className={cn(
                          "ml-auto rounded-lg px-3 py-1 text-xs font-semibold transition-colors",
                          dirty ? "bg-cta-500 text-white hover:bg-cta-600" : "bg-slate-100 text-slate-400",
                        )}
                      >
                        {saving === t ? "Saving…" : dirty ? "Save" : "Saved"}
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
                    <div>
                      <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-slate-400">Message text · keep the placeholders</div>
                      <textarea
                        value={drafts[t] ?? ""}
                        onChange={(e) => setDrafts((d) => ({ ...d, [t]: e.target.value }))}
                        readOnly={!isAdmin}
                        rows={9}
                        className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-700 focus:border-brand-400 focus:outline-none"
                      />
                    </div>
                    <div>
                      <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-slate-400">Email sample · example contact and sender</div>
                      <div className="min-h-[180px] rounded-lg border border-slate-200 bg-white px-3 py-2">
                        <MessageBody html={firstTouchPreview(drafts[t] ?? "", sampleSig)} title="Template email sample" />
                      </div>
                    </div>
                  </div>
                </li>
                {/* Steps 2+ — the live Apollo follow-ups */}
                {followups.map((step, i) => (
                  <SequenceStepEditor
                    key={step.template_id || i}
                    seqName={seq.name}
                    step={step}
                    stepNumber={step.position ?? i + 2}
                    isAdmin={isAdmin}
                    pushToast={pushToast}
                  />
                ))}
              </ul>
            </div>
          );
        })
      )}
      {sequences && <details onToggle={event => setAllSequencesOpen(event.currentTarget.open)} className="rounded-2xl border border-slate-200 bg-white p-4">
        <summary className="min-h-11 cursor-pointer text-sm font-semibold text-slate-900">All Apollo sequences ({sequences.length})</summary>
        <p className="mb-3 text-sm text-slate-600">Includes sequences outside the four lead types above. Active means Apollo permits activity; it does not prove emails were sent.</p>
        {!sequences.length && <p className="text-sm text-slate-600">No verified sequence records are available.</p>}
        {allSequencesOpen && sequences.map(seq => <SequenceCatalogPreview key={seq.id} sequence={seq} />)}
      </details>}

    </div>
  );
}

function SequenceCatalogPreview({sequence:seq}:{sequence:SdrSequence}) {
  const [open,setOpen]=useState(false);
  return <details onToggle={event=>setOpen(event.currentTarget.open)} className="border-t border-slate-100 py-3">
    <summary className="min-h-11 cursor-pointer text-sm font-medium text-slate-900">{seq.name.replaceAll("\u2014", ":")} · {seq.active===null ? "Unverified" : seq.active ? "Active" : "Paused"} · {seq.num_steps ?? "Unknown"} configured {seq.num_steps===1?"step":"steps"}</summary>
    {open && <>
      {seq.active && /test|do not activate/i.test(seq.name) && <p className="my-2 text-sm text-amber-800">This test sequence is active. Review its intended recipients and sending settings in Apollo.</p>}
      {seq.coverage === "partial" && <p className="my-2 text-sm text-amber-800">Some sequence details are unavailable.</p>}
      {seq.steps.map((step,index) => <div key={`${step.template_id}-${index}`} className="my-3 rounded-xl border border-slate-100 p-3">
        <p className="mb-2 text-sm font-medium">Step {step.position ?? index+1} · {step.subject || "Same conversation subject"}</p>
        <MessageBody html={step.body_html} title={`${seq.name}: step ${step.position ?? index+1}`} />
      </div>)}
      {!!seq.omitted_steps?.length && <p className="text-sm text-slate-600">{seq.omitted_steps.length} additional configured step(s) have no email preview.</p>}
    </>}
  </details>;
}


// Re-append the tracking pixel <img> if the visual editor stripped it on edit.
// The pixel is a trailing, display:none <img> pointing at /api/sdr/track/open/...
// If the original had one and the edited HTML lost it, put the original back.
function preservePixel(originalHtml: string, editedHtml: string): string {
  const pixelRe = /<img\b[^>]*\/api\/sdr\/track\/open\/[^>]*>/i;
  const origMatch = originalHtml.match(pixelRe);
  if (!origMatch) return editedHtml; // nothing to preserve
  if (pixelRe.test(editedHtml)) return editedHtml; // pixel survived
  // Re-append the original pixel (and the styled marker comment if it was present).
  const marker = /<!--\s*swppp-styled\s*-->/i.test(originalHtml) ? "<!--swppp-styled-->" : "";
  return editedHtml + marker + origMatch[0];
}

const RTE_COLORS: { label: string; value: string }[] = [
  { label: "Brand blue", value: "#1a5276" },
  { label: "Black", value: "#1f2937" },
  { label: "Slate", value: "#64748b" },
  { label: "Red", value: "#b91c1c" },
  { label: "Green", value: "#15803d" },
];

const RTE_FONTS = ["Georgia", "Arial", "Times New Roman"];

function RichTextEditor({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (html: string) => void;
  disabled?: boolean;
}) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const [showSource, setShowSource] = useState(false);
  // Keep the last known original HTML (with pixel) so preservePixel can restore it.
  const originalRef = useRef(value);

  // Imperatively sync innerHTML only when the incoming value differs from the
  // live DOM — never on every render (that would move the caret).
  useEffect(() => {
    originalRef.current = value;
    const el = editorRef.current;
    if (el && !showSource && el.innerHTML !== value) {
      el.innerHTML = value;
    }
  }, [value, showSource]);

  const exec = (command: string, arg?: string) => {
    if (disabled) return;
    const el = editorRef.current;
    if (el) el.focus();
    document.execCommand(command, false, arg);
    if (el) onChange(preservePixel(originalRef.current, el.innerHTML));
  };

  const handleInput = () => {
    const el = editorRef.current;
    if (el) onChange(preservePixel(originalRef.current, el.innerHTML));
  };

  const btn =
    "px-2 py-1 rounded text-xs font-semibold border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed";

  if (document.documentElement.dataset.sdrPreview === "read-only") {
    return <div className="mt-1 rounded-lg border border-slate-200 bg-white p-3"><MessageBody html={value} title="Sequence email preview" /></div>;
  }
  return (
    <div className="mt-1">
      {!disabled && !showSource && (
        <div className="flex flex-wrap items-center gap-1 rounded-t-lg border border-b-0 border-slate-200 bg-slate-50 px-2 py-1.5">
          <button type="button" className={cn(btn, "font-bold")} title="Bold" onClick={() => exec("bold")}>
            B
          </button>
          <button type="button" className={cn(btn, "italic")} title="Italic" onClick={() => exec("italic")}>
            I
          </button>
          <button type="button" className={cn(btn, "underline")} title="Underline" onClick={() => exec("underline")}>
            U
          </button>

          <span className="mx-1 h-4 w-px bg-slate-300" />

          {RTE_COLORS.map((c) => (
            <button
              key={c.value}
              type="button"
              title={`Text color — ${c.label}`}
              onClick={() => exec("foreColor", c.value)}
              className="h-5 w-5 rounded border border-slate-300"
              style={{ backgroundColor: c.value }}
            />
          ))}

          <span className="mx-1 h-4 w-px bg-slate-300" />

          <select
            title="Font family"
            defaultValue={RTE_FONTS[0]}
            onChange={(e) => exec("fontName", e.target.value)}
            className="rounded border border-slate-200 bg-white px-1.5 py-1 text-xs text-slate-700"
          >
            {RTE_FONTS.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>

          <span className="mx-1 h-4 w-px bg-slate-300" />

          <button type="button" className={btn} title="Bulleted list" onClick={() => exec("insertUnorderedList")}>
            • List
          </button>
          <button
            type="button"
            className={btn}
            title="Insert link"
            onClick={() => {
              const url = window.prompt("Link URL:");
              if (url) exec("createLink", url);
            }}
          >
            Link
          </button>

          <span className="mx-1 h-4 w-px bg-slate-300" />

          <button
            type="button"
            className={cn(btn, "font-mono")}
            title="Toggle HTML source"
            onClick={() => setShowSource(true)}
          >
            {"</> Source"}
          </button>
        </div>
      )}

      {showSource && !disabled ? (
        <div>
          <div className="flex items-center justify-between rounded-t-lg border border-b-0 border-slate-200 bg-slate-50 px-2 py-1.5">
            <span className="text-[11px] font-semibold text-slate-500">HTML source</span>
            <button
              type="button"
              className={cn(btn, "font-mono")}
              title="Back to visual editor"
              onClick={() => setShowSource(false)}
            >
              Visual
            </button>
          </div>
          <textarea
            value={value}
            onChange={(e) => onChange(preservePixel(originalRef.current, e.target.value))}
            rows={10}
            className={cn(
              "w-full rounded-b-lg border border-slate-200 px-3 py-2 text-xs font-mono text-slate-800",
              "focus:outline-none focus:ring-2 focus:ring-brand-200 focus:border-brand-400",
            )}
          />
        </div>
      ) : (
        <div
          ref={editorRef}
          contentEditable={!disabled}
          onInput={handleInput}
          suppressContentEditableWarning
          // Default to the brand face (Georgia) so an unstyled template renders the same
          // as a fully-styled one — fixes "one Georgia/blue, one bare white".
          style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
          className={cn(
            "min-h-[180px] w-full overflow-auto border border-slate-200 px-3 py-2 text-sm text-slate-800",
            "focus:outline-none focus:ring-2 focus:ring-brand-200 focus:border-brand-400",
            "rounded-b-lg",
            disabled
              ? "rounded-lg bg-slate-50 text-slate-500 cursor-not-allowed opacity-70"
              : "bg-white",
          )}
        />
      )}
    </div>
  );
}

function SequenceStepEditor({
  seqName,
  step,
  stepNumber,
  isAdmin,
  pushToast,
}: {
  seqName: string;
  step: SdrSequenceStep;
  stepNumber: number;
  isAdmin: boolean;
  pushToast: (kind: "success" | "error", text: string) => void;
}) {
  // Loaded baseline — updated after a successful save so dirty resets.
  const [baseline, setBaseline] = useState({ subject: step.subject, body_html: step.body_html });
  const [subject, setSubject] = useState(step.subject);
  const [bodyHtml, setBodyHtml] = useState(step.body_html);
  const [saving, setSaving] = useState(false);

  const dirty = subject !== baseline.subject || bodyHtml !== baseline.body_html;
  const readOnly = !isAdmin;

  const handleSave = async () => {
    if (!isAdmin || !dirty || saving) return;

    if (
      !window.confirm(
        "⚠️ You're editing a LIVE Apollo sequence that sends to real prospects. Continue?",
      )
    )
      return;

    const typed = window.prompt(
      'Type SAVE to push this change to the live sequence "' + seqName + '":',
    );
    if (typed !== "SAVE") {
      pushToast("error", "Save cancelled — type SAVE to confirm.");
      return;
    }

    setSaving(true);
    try {
      await sdrApi.updateSequenceTemplate(step.template_id, {
        subject,
        body_html: bodyHtml,
      });
      setBaseline({ subject, body_html: bodyHtml });
      pushToast("success", "Sequence step saved to Apollo");
    } catch (e) {
      const err = e as Error & { status?: number };
      if (err.status === 403) {
        pushToast("error", "Forbidden — admins only can edit sequences.");
      } else {
        pushToast("error", err.message);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <li className="px-4 py-4 space-y-2">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
          Step {stepNumber}
        </span>
        {step.step_type && (
          <span className="text-[10px] text-slate-400 font-mono">{step.step_type === "auto_email" ? "Automatic email" : step.step_type.replaceAll("_", " ")}</span>
        )}
        {dirty && !readOnly && (
          <span className="text-[10px] font-semibold text-amber-600">unsaved changes</span>
        )}
      </div>

      <label className="block">
        <span className="text-xs font-medium text-slate-500">Subject</span>
        <input
          type="text"
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          disabled={readOnly || saving}
          className={cn(
            "mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800",
            "focus:outline-none focus:ring-2 focus:ring-brand-200 focus:border-brand-400",
            (readOnly || saving) && "bg-slate-50 text-slate-500 cursor-not-allowed",
          )}
        />
      </label>

      <label className="block">
        <span className="text-xs font-medium text-slate-500">Body</span>
        <RichTextEditor value={bodyHtml} onChange={setBodyHtml} disabled={!isAdmin || saving} />
      </label>

      <p className="text-xs text-slate-500">
        Keep the personalization placeholders. They are filled for each lead; the assigned sender's signature is added when sending.
      </p>

      {!readOnly && (
        <div className="flex justify-end">
          <button
            onClick={handleSave}
            disabled={!dirty || saving}
            className={cn(
              "flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-semibold transition-colors",
              !dirty || saving
                ? "bg-slate-100 text-slate-400 cursor-not-allowed"
                : "bg-brand-600 text-white hover:bg-brand-700",
            )}
          >
            {saving && <RefreshCw className="h-4 w-4 animate-spin" />}
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      )}
    </li>
  );
}
