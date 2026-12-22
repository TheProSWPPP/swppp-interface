import { SuiteBanner } from "./SuiteBanner";
import { isTeamSender } from "./sdr/teamSender";
import {DraftReplacementReview} from './sdr/DraftReplacementReview';
import {previewEmailDocument, firstTouchPreview} from '../lib/sdrPreviewEmail';
import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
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
  Loader2,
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
import {queueGroups,draftStatusLabel, autoSendQueueNote, bulkEligible, enrollmentNote, isHeld } from "./sdr/queueNotes";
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
import { useWindowKeys } from "./sdr/useWindowKeys";
import { activityNote, emailCheckLabel, eventLabel, foldRepeats } from "./sdr/leadActivity";
import SdrWorkspace from "./sdr/dashboard/SdrWorkspace";
import { readSdrPlace, sdrPlaceHash, isSdrLink, NURTURE_TABS, type SdrTab, type NurtureTab, type SdrPlace } from "./sdr/sdrTabs";
import { loadReplyDrafts, saveReplyDrafts, keepWritten, hasReplyText, replyDraftKey, type ReplyDraft, type ReplyDrafts, type ReplyMode } from "./sdr/replyDrafts";
import SenderVerification from "./sdr/dashboard/SenderVerification";

import RecentRepliesInbox from "./sdr/dashboard/RecentRepliesInbox";
import type { ReplyContext } from "../lib/sdrOperationsApi";
const SdrDashboard = lazy(() => import("./sdr/dashboard/SdrDashboard"));

type OutreachLane = "cold" | "nurture";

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
  contacted_stale: { label: "Contact emailed", cls: "bg-slate-100 text-slate-600 ring-slate-200" },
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

// stacked: the age goes under the chip, for narrow table cells.
function OutreachBadge({ status, days, sendStatus, stacked = false }: { status?: string | null; days?: number | null; sendStatus?: string | null; stacked?: boolean }) {
  const eff = effectiveContactStatus(status, sendStatus, days);
  if (!eff || !OUTREACH_BADGE[eff]) return null;
  const { label, cls } = OUTREACH_BADGE[eff];
  const title =
    eff === "clear"
      ? "No prior email to this contact found in Pipedrive"
      : eff === "sequenced"
        ? "In an active Apollo sequence via our interface"
        : `This person was emailed ${typeof days === "number" ? daysAgoLabel(days) : "before"} from Pipedrive. It may have been about another project.`;
  const age = typeof days === "number" && eff !== "clear" && eff !== "sequenced" ? daysAgoLabel(days) : "";
  return (
    <span title={title} className={stacked ? "block" : undefined}>
      <span className={cn("whitespace-nowrap text-xs font-semibold px-2 py-0.5 rounded-full ring-1 ring-inset", cls)}>
        {label}{age && !stacked ? ` · ${age}` : ""}
      </span>
      {age && stacked && <span className="mt-1 block text-xs text-slate-500">{age}</span>}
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
    <div className="fixed right-4 top-20 z-[60] max-w-sm space-y-2" role="status">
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
          <button onClick={() => dismiss(t.id)} aria-label="Close message" className="-my-1.5 -mr-2 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg text-current opacity-70 hover:opacity-100">
            <X className="h-4 w-4" aria-hidden="true" />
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
      <div className="sdr-access sdr-password">
        <SuiteBanner title={pending.display_name}>Enter your password to continue.</SuiteBanner>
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
            aria-label="Password"
            autoComplete="current-password"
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
    <div className="sdr-access">
      <SuiteBanner title="SDR workspace">
        {requirePassword ? "Choose your name, then enter your password." : "Choose your name to open your outreach dashboard."}
      </SuiteBanner>
      {error && (
        <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 flex items-center gap-2">
          <AlertCircle className="h-4 w-4" />
          {error}
        </div>
      )}
      {!users && !error && (
        <div role="status">Loading users…</div>
      )}
      {users?.length === 0 && !error && <p role="status">No SDR accounts are available.</p>}
      {users && (
        <div className="sdr-seats" aria-busy={!!busy}>
          {users.map((u) => (
            <button
              key={u.username}
              onClick={() => onPickUser(u)}
              disabled={!!busy}
              aria-busy={busy === u.username}
            >
              <div className="sdr-initials" aria-hidden="true">
                {initials(u.display_name)}
              </div>
              <div className="flex-1">
                <div className="text-sm font-semibold text-slate-900">{u.display_name}</div>
                {/* No role badge: /api/sdr/auth/users is unauthenticated (it fuels this
                    picker), so publishing `role` announced which seat is the admin to anyone
                    who could reach the page. Everyone recognises their own name without it. */}
                <div className="text-xs text-slate-500">{u.username}</div>
              </div>
              {busy === u.username ? <Loader2 className="motion-safe:animate-spin" size={18} /> : <ChevronRight size={18} />}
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
          <span className="absolute -right-1 -top-1 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-cta-300 px-1 text-[10px] font-bold text-white">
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
  const isAdmin = user.role === "admin";
  // The open screen comes from the address, so Refresh and Back return to it. Emailed links open in cold outreach.
  const [startPlace] = useState<SdrPlace>(() => readSdrPlace(window.location.hash, isAdmin)
    ?? (getLane() === "nurture" && !isSdrLink(window.location.hash) ? { lane: "nurture", tab: "campaigns" } : { lane: "cold", tab: "dashboard" }));
  const [lane, setLane] = useState<OutreachLane>(startPlace.lane);
  const [tab, setTab] = useState<SdrTab>(startPlace.lane === "cold" ? startPlace.tab : "dashboard");
  const [queueInitialFilter,setQueueInitialFilter]=useState<"open"|"failed"|"held">("open");
  const [leadsPreset, setLeadsPreset] = useState<"default" | "fresh" | "bad">("default");
  const [recentRepliesContext, setRecentRepliesContext] = useState<ReplyContext | null>(null);
  const [nurtureTab, setNurtureTab] = useState<NurtureTab>(startPlace.lane === "nurture" ? startPlace.tab : "campaigns");
  const [drillListId, setDrillListId] = useState<number | null>(null);
  // Deep-link from Pipedrive: open this lead's drawer at the console level.
  const [deepLeadId, setDeepLeadId] = useState<string | null>(() => readLeadParam());
  const [inboxLinkNotice,setInboxLinkNotice]=useState<string|null>(null);
  // LinkedIn stays hidden until the server says it is switched on (it is off in production).
  const [linkedinOn,setLinkedinOn]=useState(false);
  const openTabId = useRef<string>(startPlace.tab);
  const openPlace = useCallback((place: SdrPlace) => {
    openTabId.current = place.tab;
    setLane(place.lane);
    if (place.lane === "cold") setTab(place.tab); else setNurtureTab(place.tab);
    const hash = sdrPlaceHash(place.tab);
    if (window.location.hash !== hash) window.location.hash = hash;
  }, []);
  const openTab = useCallback((next: SdrTab) => openPlace({ lane: "cold", tab: next }), [openPlace]);
  const openNurtureTab = useCallback((next: NurtureTab) => openPlace({ lane: "nurture", tab: next }), [openPlace]);
  useEffect(() => {
    const settle = () => {
      const hash = window.location.hash;
      if (isSdrLink(hash) || !/^#\/?sdr(\?|$)/.test(hash)) return;
      const place = readSdrPlace(hash, isAdmin);
      if (place) {
        if (place.tab === openTabId.current) return;
        setRecentRepliesContext(null);
        openPlace(place);
        return;
      }
      // Plain #/sdr is the first screen of the current lane. Name it, so Back stays predictable.
      const home: SdrPlace = (NURTURE_TABS as readonly string[]).includes(openTabId.current) ? { lane: "nurture", tab: "campaigns" } : { lane: "cold", tab: "dashboard" };
      window.history.replaceState(null, "", sdrPlaceHash(home.tab));
      setRecentRepliesContext(null);
      openPlace(home);
    };
    settle();
    window.addEventListener("hashchange", settle);
    return () => window.removeEventListener("hashchange", settle);
  }, [isAdmin, openPlace]);
  useEffect(()=>{let live=true;sdrApi.features().then(f=>{if(!live)return;const on=f?.linkedin===true;setLinkedinOn(on);if(!on&&openTabId.current==='linkedin')openTab('dashboard');},()=>{});return()=>{live=false;};},[openTab]);
  useEffect(() => {
    const onHash = () => setDeepLeadId(readLeadParam());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  function closeDeepLead() {
    setDeepLeadId(null);
    setInboxLinkNotice(null);
    // Drop ?lead= so it doesn't reopen on refresh, and keep the screen behind it.
    window.history.replaceState(null, "", sdrPlaceHash(openTabId.current));
  }

  // Return trip from the Gmail OAuth consent (#/sdr?tab=inbox&connected=… | &error=…).
  useEffect(() => {
    const hash = window.location.hash;
    const qi = hash.indexOf("?");
    if (qi === -1) return;
    const params = new URLSearchParams(hash.slice(qi + 1));
    const connected = params.get("connected");
    const error = params.get("error");
    if (connected) push("success", `Inbox connected: ${connected}`);
    if (error) push("error", `Inbox connect failed: ${error}`);
    if (connected || error) window.history.replaceState(null, "", sdrPlaceHash(openTabId.current));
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
    openTab("inbox");
  }, [openTab]);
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
    setLaneStored(l);
    // re-entering a lane should start fresh — no stale drill-down
    setDrillListId(null);
    openPlace(l === "cold" ? { lane: "cold", tab } : { lane: "nurture", tab: "campaigns" });
  }

  return (
    <div className="sdr-root">
      <ToastStack toasts={toasts} dismiss={dismiss} />
      <SdrWorkspace user={user} lane={lane} active={lane === "cold" ? tab : nurtureTab}
        onLaneChange={switchLane} onSignOut={onSignOut}
        badges={{engaged:hotCount,inbox:inboxNeedsReply}} hidden={linkedinOn?[]:["linkedin"]}
        notifications={<NotificationBell threads={needsReplyThreads} hotLeads={hotLeads} onOpenThread={goInbox} onOpenLead={openHotLead} />}
        onNavigate={(value) => { if(value === "queue") setQueueInitialFilter("open"); if (value === "leads") setLeadsPreset("default"); setRecentRepliesContext(null); if (lane === "cold") openTab(value as SdrTab); else { openNurtureTab(value as NurtureTab); if (value !== "automations") setDrillListId(null); } }}>
      {lane === "cold" ? (
        <>
          {tab === "leads" && <LeadsView key={leadsPreset} initialPreset={leadsPreset} user={user} pushToast={push} onGenerated={() => openTab("queue")} />}
          {tab === "queue" && <QueueView key={queueInitialFilter} initialFilter={queueInitialFilter} user={user} mailboxById={mailboxById} pushToast={push} />}
          {tab === "engaged" && <EngagedView pushToast={push} />}
          {tab === "inbox" && (recentRepliesContext ? <RecentRepliesInbox key={JSON.stringify(recentRepliesContext)} context={recentRepliesContext} onBack={() => { setRecentRepliesContext(null); openTab("dashboard"); }} onOpenThread={goInbox} onOpenProject={setDeepLeadId} /> : <InboxView user={user} pushToast={push} pending={pendingInbox} onConsumed={() => setPendingInbox(null)} onOpenLead={setDeepLeadId} />)}
          {tab === "dashboard" && <Suspense fallback={<div className="py-12 text-center text-sm text-slate-500">Loading dashboard…</div>}><SdrDashboard user={user} onOpenReplies={(context) => { setRecentRepliesContext(context); openTab("inbox"); }} mailboxes={Object.values(mailboxById)} onNavigate={(target) => { setRecentRepliesContext(null); if(target === "queue-held") {setQueueInitialFilter("held");openTab("queue");} else if(target === "queue-failed") {setQueueInitialFilter("failed");openTab("queue");} else if (target === "leads-bad") { setLeadsPreset("bad"); openTab("leads"); } else if (target === "leads-fresh") { setLeadsPreset("fresh"); openTab("leads"); } else if (["leads", "queue", "inbox", "mailboxes", "templates"].includes(target)) {if(target === "queue") setQueueInitialFilter("open"); if(target === "leads") setLeadsPreset("default"); openTab(target as SdrTab);} }} /></Suspense>}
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
              onDrill={(id) => { setDrillListId(id); openNurtureTab("contacts"); }}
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
      <div className={cn("text-3xl font-bold tabular-nums", a.num)}>{value.toLocaleString("en-US")}</div>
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
                  "inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold ring-1 ring-inset",
                  fresh ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-amber-50 text-amber-700 ring-amber-200",
                )}
                title="How recently the interface pulled the latest lead state from Pipedrive"
              >
                {fresh ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> : <AlertCircle className="h-3.5 w-3.5 shrink-0" />}
                <span>{fresh ? "Matches Pipedrive" : "Pipedrive copy is old"} <span className="font-normal">· checked {last ? formatRelative(last) : "at an unknown time"}</span></span>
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
            <table className="w-full min-w-[1060px] border-collapse text-left">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <LeadTh label="Company / Project" sortKey="lead_title" sort={sort} dir={dir} onSort={toggleSort} />
                  <th className="px-2.5 py-3">Contact</th>
                  <LeadTh label="Stage" sortKey="project_stage" also={["Trigger", "trigger_type"]} sort={sort} dir={dir} onSort={toggleSort} />
                  <LeadTh label="Score" sortKey="lead_score" sort={sort} dir={dir} onSort={toggleSort} />
                  <LeadTh label="Value" sortKey="project_value" sort={sort} dir={dir} onSort={toggleSort} />
                  <LeadTh label="Bid date" sortKey="bid_date" also={["Start date", "start_date"]} sort={sort} dir={dir} onSort={toggleSort} />
                  <LeadTh label="Contact status" sortKey="outreach_status" sort={sort} dir={dir} onSort={toggleSort} />
                  <th className="px-2.5 py-3" title="The latest email sent for this project, and who sent it. Emails to the same contact about other projects are not counted.">Last outreach</th>
                  <th className="sticky right-0 bg-slate-50 px-3 py-3 text-right shadow-[-8px_0_8px_-8px_#0f172a26]">Action</th>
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

  // Text typed but not saved. Closing asks first, so a stray click outside loses nothing.
  const typed = useRef(false);
  const close = () => {
    if (typed.current && !window.confirm("Close without saving what you typed?")) return;
    onClose();
  };
  const box = useWindowKeys<HTMLDivElement>(close);
  const reload = () => { typed.current = false; setReloadKey((k) => k + 1); onChanged?.(); };

  async function saveStage() {
    if (!stageEdit || stageEdit === detail?.lead?.project_stage) return;
    setSavingStage(true);
    try {
      const r = await sdrApi.updateLeadStage(leadId, stageEdit);
      pushToast("success", `Stage updated to ${r.project_stage} in Pipedrive${r.trigger_type ? `. Trigger: ${r.trigger_type}` : ""}.`);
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

  // Trigger override: saved in this app only, never in Pipedrive. "" follows the stage again.
  async function setTrigger(value: string) {
    setSavingTrigger(true);
    try {
      const r = await sdrApi.setLeadTrigger(leadId, value);
      pushToast("success", value ? `Trigger set to ${r.trigger_type}.` : "The trigger follows the project stage again.");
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
        label: eventLabel(e.event_type) + (e.mailbox_email ? ` · ${e.mailbox_email}` : ""),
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
        sub: [bits.join(" · "), activityNote(a.note)].filter(Boolean).join(". ") || null,
      });
    }
    return foldRepeats(items.sort((a, b) => (new Date(b.at || 0).getTime()) - (new Date(a.at || 0).getTime())));
  }, [detail]);

  const lead = detail?.lead;
  const checkedEmail = lead?.resolved_email && lead.resolved_email !== lead.person_email ? lead.resolved_email : null;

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
    <>
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40" onClick={close}>
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label="Lead detail"
        tabIndex={-1}
        className="flex h-full w-full max-w-[680px] flex-col bg-white shadow-2xl outline-none"
        onClick={(e) => e.stopPropagation()}
        onInput={(e) => {
          const field = e.target as HTMLInputElement;
          if (field.tagName === "TEXTAREA" || field.type === "text" || field.type === "email") typed.current = field.value.trim() !== "";
        }}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 bg-gradient-to-r from-brand-800 to-brand-600 px-5 py-4 text-white">
          <div className="min-w-0">
            <div className="text-xs font-semibold uppercase tracking-wide text-brand-100">Lead detail</div>
            <h3 className="line-clamp-2 text-lg font-bold" title={lead?.lead_title ? displayTitle(lead.lead_title) : undefined}>{lead ? displayTitle(lead.lead_title || "Untitled project") : error ? "Could not open this lead" : "Loading…"}</h3>
            <a
              href={pipedriveLeadUrl(leadId)}
              target="_blank"
              rel="noreferrer"
              className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-brand-100 hover:text-white"
            >
              Open in Pipedrive <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          <button onClick={close} aria-label="Close" className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-lg text-white/80 hover:bg-white/15 hover:text-white">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {error ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700" role="alert">
              <p>{error}</p>
              <button type="button" onClick={() => setReloadKey((k) => k + 1)} className="mt-2 rounded-lg border border-rose-200 bg-white px-3 py-1.5 font-semibold text-rose-700 hover:bg-rose-100">Try again</button>
            </div>
          ) : !detail ? (
            <div role="status" className="py-12 text-center text-sm text-slate-500">Loading…</div>
          ) : (
            <div className="space-y-5">
              {/* Plain-English Outreach Readiness Banner */}
              {lead && (() => {
                const eff = effectiveContactStatus(lead.outreach_status, lead.send_status, lead.days_since_outgoing);
                const verify = (lead.email_verify_status || "").toLowerCase();
                let tone = "border-emerald-200 bg-emerald-50 text-emerald-900";
                let headline = "Ready for outreach";
                let sub = "The email address is confirmed and a trigger is set.";
                let reply = false;
                if (lead.send_status === "replied") {
                  tone = "border-emerald-200 bg-emerald-50 text-emerald-900";
                  headline = "This contact replied";
                  sub = "Read the reply before you write again.";
                  reply = true;
                } else if (lead.send_status === "unsubscribed") {
                  tone = "border-rose-200 bg-rose-50 text-rose-900";
                  headline = "Unsubscribed";
                  sub = "This contact asked for no more emails.";
                } else if (lead.send_status === "bounced") {
                  tone = "border-rose-200 bg-rose-50 text-rose-900";
                  headline = "The last email bounced";
                  sub = "Check the email address below before you try again.";
                } else if (eff === "sequenced") {
                  tone = "border-sky-200 bg-sky-50 text-sky-900";
                  headline = "Already in sequence";
                  sub = lead.send_status ? `Now: ${SEND_STAGE_LABEL[lead.send_status] || lead.send_status}.` : "Emails are already set up for this lead.";
                } else if (eff === "contacted_recent" || eff === "contacted_stale") {
                  tone = "border-amber-200 bg-amber-50 text-amber-900";
                  headline = eff === "contacted_recent" ? "Contacted recently" : "Contacted before";
                  sub = lead.days_since_outgoing != null ? `Last emailed ${daysAgoLabel(lead.days_since_outgoing)}. It may have been about another project.` : "Pipedrive shows an earlier email to this contact.";
                } else if (lead.email_flag === "email_bad" || verify === "invalid" || verify === "disposable" || !lead.person_email) {
                  tone = "border-rose-200 bg-rose-50 text-rose-900";
                  headline = !lead.person_email ? "Blocked: Missing contact email" : "Blocked: Bad email address";
                  sub = "Fix the contact email below. Outreach opens once the address passes the check.";
                } else if (!lead.trigger_type) {
                  tone = "border-amber-200 bg-amber-50 text-amber-900";
                  headline = "Blocked: No outreach trigger";
                  sub = "Choose a project stage or a trigger below, so the system knows which emails to send.";
                } else if (verify === "soft" || verify === "catch_all" || verify === "unknown") {
                  tone = "border-amber-200 bg-amber-50 text-amber-900";
                  headline = "Email address not fully confirmed";
                  sub = "It could bounce. Automatic outreach sends to these in small batches.";
                } else if (verify !== "valid") {
                  tone = "border-amber-200 bg-amber-50 text-amber-900";
                  headline = "Email address not checked yet";
                  sub = "Check it below, or wait for the automatic check.";
                }
                return (
                  <div className={cn("rounded-xl border px-4 py-3 text-sm", tone)}>
                    <div className="font-semibold">{headline}</div>
                    <div className="mt-0.5">{sub}</div>
                    {reply && (
                      <button type="button" onClick={viewReply} className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 font-semibold text-emerald-800 hover:bg-emerald-100">
                        <Reply className="h-4 w-4" aria-hidden="true" /> Open the reply
                      </button>
                    )}
                  </div>
                );
              })()}

              {/* Snapshot */}
              <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm">
                <DrawerField label="Contact" value={lead?.person_name} />
                <div className="min-w-0">
                  <dt className="text-xs font-medium text-slate-500">Email</dt>
                  <dd className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium text-slate-800">
                    <span className="min-w-0 [overflow-wrap:anywhere]">{lead?.person_email || "—"}</span>
                    {lead?.email_verify_status && !checkedEmail && (
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset",
                          emailVerifyBadgeTone(lead.email_verify_status, lead.email_flag),
                        )}
                      >
                        {emailCheckLabel(lead.email_verify_status, lead.email_flag)}
                      </span>
                    )}
                  </dd>
                </div>
                {checkedEmail && <DrawerField label="Address that was checked" value={`${checkedEmail}${lead?.email_verify_status ? ` (${emailCheckLabel(lead.email_verify_status, lead.email_flag).toLowerCase()})` : ""}`} />}
                <DrawerField
                  label="Trigger"
                  value={
                    lead?.trigger_type
                      ? `${lead.trigger_type} · ${TRIGGER_LABELS[lead.trigger_type] ?? ""}`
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
                  label="Last outreach on this project"
                  value={
                    lead?.outreach_sent_at
                      ? `${formatDate(lead.outreach_sent_at)} · ${lead.outreach_sender_name || lead.outreach_sender_email || lead.outreach_source}`
                      : "None yet"
                  }
                />
                <DrawerField
                  label="Contact last emailed, any project"
                  value={daysAgoLabel(lead?.days_since_outgoing)}
                />
                {lead?.send_sequence_id && (
                  <DrawerField
                    label="Sequence"
                    value={`${SEQUENCE_LABEL[lead.send_sequence_id] || ""} · ${lead.send_status ? SEND_STAGE_LABEL[lead.send_status] || lead.send_status : ""}`}
                  />
                )}
              </dl>

              {/* What staff can change: contact email and stage also write to Pipedrive, the trigger stays in this app. */}
              <div className="space-y-4 rounded-xl border border-slate-200 p-4">
              <div>
                <div className="text-xs font-semibold text-slate-600">Contact email</div>
                <div className="mt-1.5 flex items-center gap-2">
                  <input
                    type="email"
                    aria-label="Contact email"
                    value={emailEdit}
                    onChange={(e) => setEmailEdit(e.target.value)}
                    placeholder="name@company.com"
                    className="min-h-10 min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-800 focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-200"
                  />
                  <button
                    type="button"
                    onClick={saveEmail}
                    disabled={savingEmail || !emailEdit.trim()}
                    className="min-h-10 rounded-lg bg-brand-600 px-3 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-40"
                  >
                    {savingEmail ? "Checking…" : emailEdit.trim().toLowerCase() === (lead?.person_email || "").toLowerCase() ? "Check again" : "Save and check"}
                  </button>
                </div>
                <p className="mt-1.5 text-xs text-slate-500">Also changes the contact in Pipedrive.</p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <div className="text-xs font-semibold text-slate-600">Project stage</div>
                <div className="mt-1.5 flex items-center gap-2">
                  <select
                    aria-label="Project stage"
                    value={stageEdit}
                    onChange={(e) => setStageEdit(e.target.value)}
                    className="min-h-10 min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-medium text-slate-800"
                  >
                    {!stages.some((s) => s.v === stageEdit) && stageEdit && <option value={stageEdit}>{stageEdit}</option>}
                    {stages.map((s) => (
                      <option key={s.v} value={s.v}>{s.v}</option>
                    ))}
                  </select>
                  <button
                    onClick={saveStage}
                    disabled={savingStage || !stageEdit || stageEdit === lead?.project_stage}
                    className="min-h-10 rounded-lg bg-brand-600 px-3 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-40"
                  >
                    {savingStage ? "Saving…" : "Save"}
                  </button>
                </div>
                <p className="mt-1.5 text-xs text-slate-500">Also changes Pipedrive and the trigger.</p>
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-600">Outreach trigger</span>
                  {lead?.trigger_override && (
                    <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-inset ring-amber-200">
                      Set by hand
                    </span>
                  )}
                </div>
                <div className="mt-1.5 flex items-center gap-2">
                  <select
                    aria-label="Outreach trigger"
                    value={lead?.trigger_override || ""}
                    disabled={savingTrigger}
                    onChange={(e) => setTrigger(e.target.value)}
                    className="min-h-10 min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-medium text-slate-800"
                  >
                    <option value="">Follows the stage{lead?.trigger_type && !lead?.trigger_override ? ` (${lead.trigger_type})` : ""}</option>
                    {(["AGC", "LBA", "CM", "PB"] as const).map((t) => (
                      <option key={t} value={t}>{t} · {TRIGGER_LABELS[t]}</option>
                    ))}
                  </select>
                </div>
                <p className="mt-1.5 text-xs text-slate-500">Saves when you choose. Stays in this app, not in Pipedrive.</p>
              </div>
              </div>
              </div>

              {/* Timeline */}
              <div>
                <h4 className="mb-2 text-sm font-semibold text-slate-800">History</h4>
                {timeline.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center text-sm text-slate-500">
                    Nothing sent or logged yet.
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
                          <span className={cn("flex-1 text-sm", t.replied ? "font-semibold text-rose-700" : "text-slate-700")}>{displayTitle(t.label)}{t.times > 1 && <span className="text-slate-500"> · {t.times} times</span>}</span>
                          <span className="whitespace-nowrap text-xs text-slate-500" title={t.at ? new Date(t.at).toLocaleString() : undefined}>{formatRelative(t.at)}</span>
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
          {!error && <OutreachConflict key={`outreach-${leadId}`} leadId={leadId} userId={getUser()?.id||''} isAdmin={getUser()?.role==='admin'} onChanged={reload} />}
          {!error && getUser()?.role === "admin" && <CrmLeadHistory key={leadId} leadId={leadId} />}
        </div>

        {/* Actions footer */}
        {lead && (
          <div className="border-t border-slate-200 px-5 py-3">
            {showActivity ? (
              <ActivityForm
                leadId={leadId}
                onCancel={() => { typed.current = false; setShowActivity(false); }}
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
                      title={alreadyOutreached ? "This lead already got an email from us" : undefined}
                      className={cn(
                        "ml-auto inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold",
                        alreadyOutreached
                          ? "cursor-not-allowed bg-slate-100 text-slate-400"
                          : "bg-cta-500 text-white hover:bg-cta-600",
                      )}
                    >
                      {alreadyOutreached ? "Already contacted" : "Outreach"}
                      {!alreadyOutreached && <ChevronRight className="h-4 w-4" />}
                    </button>
                  );
                })()}
              </div>
            )}
          </div>
        )}
      </div>
    </div>

      {/* Outside the panel, so a click beside the note closes only the note. */}
      {noteOpen && lead && (
        <PipedriveNoteModal
          lead={lead}
          onClose={() => setNoteOpen(false)}
          onSaved={() => { setNoteOpen(false); pushToast("success", "Note added to Pipedrive."); }}
          onError={(msg) => pushToast("error", msg)}
        />
      )}
    </>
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
  const close = () => { if (!content.trim() || window.confirm("Close without saving this note?")) onClose(); };
  const box = useWindowKeys<HTMLDivElement>(close);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={close}>
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label="Add note to Pipedrive"
        tabIndex={-1}
        className="w-full max-w-md outline-none rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-brand-50">
            <StickyNote className="h-5 w-5 text-brand-700" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900">Add note to Pipedrive</h3>
            <p className="text-xs text-slate-500">{lead.lead_title ? displayTitle(lead.lead_title) : "Untitled project"}</p>
          </div>
        </div>

        <textarea
          autoFocus
          aria-label="Note"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          rows={5}
          placeholder="Your name is added to the note."
          className="mt-4 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 placeholder:text-slate-400 focus:border-brand-400 focus:outline-none"
        />

        <div className="mt-4 flex justify-end gap-2">
          <button onClick={close} className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100">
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
  also,
  sort,
  dir,
  onSort,
}: {
  label: string;
  sortKey: LeadSortKey;
  /** A second value shown in the same column, with its own sort button. */
  also?: [label: string, sortKey: LeadSortKey];
  sort: LeadSortKey;
  dir: "asc" | "desc";
  onSort: (k: LeadSortKey) => void;
}) {
  const active = sort === sortKey || sort === also?.[1];
  return (
    <th className="px-2.5 py-1" aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"}>
      {([[label, sortKey], ...(also ? [also] : [])] as [string, LeadSortKey][]).map(([name, key]) => (
        <button
          key={key}
          onClick={() => onSort(key)}
          title={`Sort by ${name.toLowerCase()}`}
          className={cn("flex items-center gap-1 whitespace-nowrap text-left font-semibold hover:text-slate-900", also && "sdr-compact min-h-7", sort === key && "text-brand-700")}
        >
          {name}
          {sort === key ? (
            dir === "asc" ? <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" /> : <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
          )}
        </button>
      ))}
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
    <tr className="group cursor-pointer text-sm hover:bg-brand-50" onClick={onOpen}>
      {/* Company / Project */}
      <td className="px-2.5 py-3.5 align-top">
        <button type="button" onClick={(e) => { stop(e); onOpen(); }} className="sdr-compact text-left font-semibold text-slate-900 underline decoration-transparent underline-offset-4 hover:decoration-slate-400">
          {lead.lead_title || "Untitled lead"}
        </button>
        <a
          href={pipedriveLeadUrl(lead.pipedrive_lead_id)}
          target="_blank"
          rel="noreferrer"
          onClick={stop}
          title="Open this project in Pipedrive"
          className="mt-0.5 flex min-h-6 w-fit items-center gap-1 text-xs font-medium text-slate-500 hover:text-brand-700 hover:underline"
        >
          Pipedrive <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>
      </td>
      {/* Contact */}
      <td className="min-w-[170px] px-2.5 py-3.5 align-top">
        <div className="text-slate-800">{lead.person_name || "—"}</div>
        {lead.person_email && (
          <div className="flex items-center gap-1.5 text-xs text-slate-400">
            <span className="min-w-0 [overflow-wrap:anywhere]">{lead.person_email}</span>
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
      <td className="px-2.5 py-3.5 align-top text-slate-600">
        <span className="block">{lead.project_stage || "—"}</span>
        {lead.trigger_type ? (
          <span
            title={`Trigger: ${TRIGGER_LABELS[lead.trigger_type] ?? lead.trigger_type}`}
            className={cn(
              "mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset",
              TRIGGER_COLORS[lead.trigger_type],
            )}
          >
            {lead.trigger_type}
          </span>
        ) : (
          <span className="text-xs text-slate-500">no trigger</span>
        )}
        {/^\s*bid invite/i.test(lead.lead_origin || "") && (
          <div className="mt-1">
            <span className="inline-block rounded bg-sky-50 px-1.5 py-0.5 text-[11px] font-medium text-sky-700" data-bid-invite-chip>
              {bidInviteChipLabel(lead.lead_origin)}
            </span>
          </div>
        )}
      </td>
      {/* Lead score (Pipedrive) — priority signal */}
      <td className="px-2.5 py-3.5 align-top whitespace-nowrap">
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
      <td className="px-2.5 py-3.5 align-top whitespace-nowrap tabular-nums text-slate-600">
        {lead.project_value == null ? (
          <span className="text-slate-300">—</span>
        ) : (
          <span title="Project value from CMD. Scoring: $5M+ adds 40, $1M+ adds 25, under $500k takes off 20.">
            {formatProjectValue(lead.project_value)}
          </span>
        )}
      </td>
      {/* Bid and start dates */}
      <td className="px-2.5 py-3.5 align-top whitespace-nowrap text-slate-600">
        <span className="block"><span className="inline-block w-10 text-xs text-slate-500">Bid</span>{formatDate(lead.bid_date)}</span>
        <span className="block"><span className="inline-block w-10 text-xs text-slate-500">Start</span>{formatDate(lead.start_date)}</span>
      </td>
      {/* Contact status (+ sequence stage when enrolled via our system) */}
      <td className="px-2.5 py-3.5 align-top">
        <OutreachBadge status={lead.outreach_status} days={lead.days_since_outgoing} sendStatus={lead.send_status} stacked />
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
      {/* Last outreach: when, by whom, and from where. Only OUR system sending counts as "outreached" (lead-level
          truth). Otherwise we only know the Pipedrive owner — shown clearly as owner,
          never as proof this lead was outreached (the contact-level email lives in the
          status badge + "Contact last emailed" column). */}
      {/* The date is the latest real send for THIS lead (sdr_outreach_log), lead-level truth.
          Replaces the person-level "Contact emailed (any deal)" that bled across every lead a
          contact sits on. Person-level signal now lives in the drawer. */}
      <td className="px-2.5 py-3.5 align-top text-slate-600">
        <span className="block whitespace-nowrap" title={lead.outreach_sent_at ? `${formatDate(lead.outreach_sent_at)} · ${lead.outreach_source}` : "No email recorded for this project"}>
          {lead.outreach_sent_at ? daysAgoLabel(daysFromIso(lead.outreach_sent_at)) : <span className="text-slate-500">Not emailed</span>}
        </span>
        {(() => {
          const a = outreachAttribution(lead);
          return a && <span className="block text-xs text-slate-500" title={a.title}>{a.who} · {a.src}</span>;
        })()}
      </td>
      {/* Action */}
      <td className="sticky right-0 bg-white px-2.5 py-3.5 text-right align-top shadow-[-8px_0_8px_-8px_#0f172a26] group-hover:bg-brand-50">
        <div className="inline-flex items-center gap-1.5">
          <button
            onClick={(e) => { stop(e); onNote(); }}
            title="Add a note to this lead in Pipedrive"
            aria-label={`Add a Pipedrive note to ${lead.lead_title || "this lead"}`}
            className="inline-flex min-w-11 items-center justify-center rounded-lg border border-slate-200 bg-white p-2 text-slate-500 hover:bg-slate-50 hover:text-brand-700"
          >
            <StickyNote className="h-4 w-4" />
          </button>
          <button
            onClick={(e) => { stop(e); onOutreach(); }}
            disabled={!hasTrigger || busy || alreadyOutreached}
            title={
              alreadyOutreached
                ? "Already emailed, so it can't be sent again"
                : hasTrigger
                  ? undefined
                  : "Set a Trigger (AGC/LBA/CM/PB) on this lead in Pipedrive first."
            }
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors",
              alreadyOutreached || !hasTrigger
                ? "cursor-not-allowed bg-slate-100 text-slate-500"
                : fresh
                  ? "bg-cta-500 text-white hover:bg-cta-600"
                  : "border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100",
              busy && "opacity-60",
            )}
          >
            {busy ? "Creating…" : alreadyOutreached ? "Emailed" : fresh ? "Outreach" : "Review"}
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
  const box = useWindowKeys<HTMLDivElement>(onCancel);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={onCancel}>
      <div
        ref={box}
        role="alertdialog"
        aria-modal="true"
        aria-label="Contact this lead again?"
        tabIndex={-1}
        className="w-full max-w-md outline-none rounded-2xl border border-amber-200 bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-amber-100">
            <AlertTriangle className="h-5 w-5 text-amber-600" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900">Contact this lead again?</h3>
            <p className="mt-1 text-sm text-slate-600">
              <span className="font-semibold">{lead.lead_title ? displayTitle(lead.lead_title) : "This lead"}</span>{" "}
              {lead.outreach_status === "sequenced" ? "is already getting emails from Apollo" : "was already contacted"}
              {typeof days === "number" ? `, last ${daysAgoLabel(days)}` : ""}. Check it in Pipedrive first.
            </p>
          </div>
        </div>

        <a
          href={pipedriveLeadUrl(lead.pipedrive_lead_id)}
          target="_blank"
          rel="noreferrer"
          className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-100"
        >
          Open in Pipedrive <ExternalLink className="h-4 w-4" />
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
            Contact anyway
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
  initialFilter?: "open" | "failed" | "held";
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
  const [statusFilter, setStatusFilter] = useState<"open" | "all" | "failed" | "held">(initialFilter);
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
    if(statusFilter !== "failed" && statusFilter !== "held") sdrApi.getOutbox().then((o) => {if(epoch===readEpoch.current) setScheduled(o.scheduled);}).catch(() => {});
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
    if(statusFilter === "held") return drafts.filter(isHeld);
    if(statusFilter === "failed") return drafts.filter(d => d.status === "failed");
    if (statusFilter === "open") {
      return drafts.filter((d) => ["pending", "approved", "edited"].includes(d.status));
    }
    return drafts;
  }, [drafts, statusFilter]);

  const counts = useMemo(() => {
    const groups = queueGroups((drafts || []).filter((d) => ["pending", "approved", "edited"].includes(d.status)));
    const size = (id: string) => groups.find((group) => group.id === id)?.drafts.length ?? 0;
    return { pending: size("ready"), held: size("held"), automatic: size("retrying") };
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
      const { draft: saved } = await sdrApi.patchDraft(id, { subject, body }, draft);
      pushToast("success", "Edits saved.");
      await load();
      return saved;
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
    () => filtered.filter(bulkEligible),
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
      <SuiteBanner className="mb-5" title={statusFilter === "held" ? "Held for review" : statusFilter === "failed" ? "Recent failed drafts" : "Outreach queue"}>
        {statusFilter === "failed" ? "First emails that could not be sent." : statusFilter === "held" ? "The system stopped these before sending. Each one says what to check." : statusFilter === "all" ? "Every draft, newest first." : "First emails that need your decision before they go out."}{" "}
        {statusFilter === "all" ? "Shows the latest 200. Older drafts are not listed." : hasMore ? "Shows the latest 250. There are more." : ""}
      </SuiteBanner>
      {drafts && statusFilter !== "failed" && statusFilter !== "held" && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
          <StatTile label="Ready to approve" value={counts.pending} icon={<ListChecks className="h-4 w-4" />} tone="indigo" />
          <StatTile label="Held for review" value={counts.held} icon={<AlertCircle className="h-4 w-4" />} tone="rose" />
          <StatTile label="Retrying automatically" value={counts.automatic} icon={<RefreshCw className="h-4 w-4" />} tone="slate" />
          <StatTile label="Scheduled to send" value={scheduled.length} icon={<Clock className="h-4 w-4" />} tone="emerald" />
        </div>
      )}
      {drafts && statusFilter !== "failed" && autoSendQueueNote(queueSettings, counts.pending) && (
        <p className="-mt-3 mb-6 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">{autoSendQueueNote(queueSettings, counts.pending)}</p>
      )}

      {drafts && statusFilter === "failed" && <p className="mb-4 inline-flex rounded-lg bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-800">{drafts.length} matching failed drafts</p>}

      {/* Scheduled to send — enrolled in Apollo, waiting on the sending schedule / daily cap. Folded:
          nothing here needs a decision, and it used to push the drafts that do below the screen. */}
      {statusFilter !== "failed" && statusFilter !== "held" && scheduled.length > 0 && (
        <details className="group mb-6 overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-2 px-4 py-2.5 hover:bg-slate-50 [&::-webkit-details-marker]:hidden">
            <ChevronRight className="h-4 w-4 text-slate-500 transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden="true" />
            <span className="text-sm font-semibold text-slate-900">Scheduled to send ({scheduled.length})</span>
            <span className="text-xs text-slate-600">Approved emails waiting for their send time. Nothing to do here.</span>
          </summary>
          <ul className="divide-y divide-slate-100 border-t border-slate-100">
            {scheduled.map((s, i) => {
              const row = (
                <>
                  {s.lead?.trigger_type && (
                    <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset", TRIGGER_COLORS[s.lead.trigger_type])} title={TRIGGER_LABELS[s.lead.trigger_type]}>
                      {s.lead.trigger_type}
                    </span>
                  )}
                  {s.step != null && (
                    <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">Email {s.step}</span>
                  )}
                  <span className="min-w-0 flex-1 truncate text-slate-800">
                    {s.lead?.lead_title || s.to_email || "(unknown)"}
                  </span>
                  <span className="hidden min-w-0 truncate text-xs text-slate-500 lg:block">{s.to_email}</span>
                  <span className="hidden shrink-0 text-xs text-slate-500 sm:block" title={`Sent from ${s.from_email || "an unknown mailbox"}`}>from {s.from_email?.split("@")[0]}</span>
                  <span className="shrink-0 text-xs font-medium text-amber-700" title={s.due_at ? `${new Date(s.due_at).toLocaleString("en-US", { timeZone: "America/Chicago" })} CT` : ""}>
                    {s.due_at ? formatRelative(s.due_at) : "soon"}
                  </span>
                </>
              );
              return (
                <li key={i}>
                  {s.lead ? (
                    <button type="button" onClick={() => setDetailLeadId(s.lead!.lead_id)} className="flex w-full items-center gap-3 px-4 py-2 text-left text-sm hover:bg-slate-50 focus-visible:-outline-offset-2">{row}</button>
                  ) : (
                    <div className="flex min-h-11 items-center gap-3 px-4 py-2 text-sm">{row}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </details>
      )}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Which drafts to show">
          <button
            onClick={() => setStatusFilter("open")}
            aria-pressed={statusFilter === "open"}
            className={cn(
              "rounded-xl px-3 py-1.5 text-sm font-semibold",
              statusFilter === "open" ? "bg-brand-100 text-brand-700" : "bg-slate-100 text-slate-600 hover:bg-slate-200",
            )}
          >
            Open
          </button>
          <button type="button" aria-pressed={statusFilter === "held"} onClick={()=>setStatusFilter("held")} className={cn("min-h-11 rounded-xl px-3 py-1.5 text-sm font-semibold",statusFilter === "held" ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-600 hover:bg-slate-200")}>Held for review</button>
          <button type="button" aria-pressed={statusFilter === "failed"} onClick={()=>setStatusFilter("failed")} className={cn("min-h-11 rounded-xl px-3 py-1.5 text-sm font-semibold",statusFilter === "failed" ? "bg-rose-100 text-rose-800" : "bg-slate-100 text-slate-600 hover:bg-slate-200")}>Recent failures</button>
          <button
            onClick={() => setStatusFilter("all")}
            aria-pressed={statusFilter === "all"}
            className={cn(
              "rounded-xl px-3 py-1.5 text-sm font-semibold",
              statusFilter === "all" ? "bg-brand-100 text-brand-700" : "bg-slate-100 text-slate-600 hover:bg-slate-200",
            )}
          >
            All
          </button>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-400">
          <span>Updates by itself every minute</span>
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
            No drafts match this view.
          </p>
        </div>
      )}

      {drafts && filtered.length > 0 && openSelectable.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
          <label className="inline-flex min-h-8 cursor-pointer items-center gap-2 text-xs font-medium text-slate-600 max-lg:min-h-11">
            <input
              type="checkbox"
              checked={selectedDrafts.length > 0 && selectedDrafts.length === openSelectable.length}
              onChange={(e) => setSelectedIds(e.target.checked ? new Set(openSelectable.map((d) => d.id)) : new Set())}
              disabled={!!bulkProgress}
            />
            {selectedDrafts.length > 0 ? `${selectedDrafts.length} selected` : `Select all drafts that are ready to approve (${openSelectable.length})`}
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

      {(statusFilter === "open" ? queueGroups(filtered) : [{ id: "list", title: "", note: "", drafts: filtered }]).map((group) => (
      <section key={group.id} aria-label={group.title || undefined} className="mb-6 space-y-2">
        {group.title && (
          <div className="flex flex-wrap items-baseline gap-x-2 px-1">
            <h2 className="text-base font-semibold text-slate-900">{group.title} ({group.drafts.length})</h2>
            <p className="text-xs text-slate-600">{group.note}</p>
          </div>
        )}
        {group.drafts.map((d) => (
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
            selected={bulkEligible(d) ? selectedIds.has(d.id) : undefined}
            onSelect={bulkEligible(d) ? () => toggleSelect(d.id) : undefined}
            onApprove={onApprove}
            onReject={onReject}
            onSaveEdit={onSaveEdit}
            onSaveAndSend={onSaveAndSend}
            onRefresh={onRefreshFromPipedrive}
            onSetSequenceId={onSetSequenceId}
          />
        ))}
      </section>
      ))}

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
  onSaveEdit: (draft: SdrDraft, subject: string, body: string) => void | Promise<SdrDraft | undefined>;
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
  // Folding a row must not lose what was typed: only reload the text when nothing is unsaved.
  const unsaved = subject !== reviewed.draft.subject || body !== reviewed.draft.body;
  const fieldId = useId();
  async function saveEdits() {
    const saved = await onSaveEdit(draft, subject, body);
    // Our own save is not "someone else changed this draft".
    if (saved) { setReviewed({ draft: { ...draft, ...saved }, mailbox }); setSubject(saved.subject); setBody(saved.body); }
  }
  const canSend = !stale && ["pending", "approved", "edited"].includes(draft.status);
  const leadTitle = (draft.metadata as { pipedrive_lead_title?: string })?.pipedrive_lead_title;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
      <div className="flex items-center hover:bg-slate-50">
        {onSelect && (
          <label className="flex min-h-11 items-center pl-4 pr-3 cursor-pointer">
            <input type="checkbox" className="h-4 w-4" checked={Boolean(selected)} onChange={onSelect} disabled={busy} aria-label={`Select draft for ${draft.contact_email_snapshot}`} />
          </label>
        )}
        <button aria-expanded={expanded} onClick={()=>{if(!expanded&&!unsaved)loadCurrentDraft();onToggle();}} className="flex-1 min-w-0 px-4 py-3 flex items-center gap-3 text-left focus-visible:-outline-offset-2">
        {expanded ? (
          <ChevronDown className="h-4 w-4 text-slate-400 flex-shrink-0" />
        ) : (
          <ChevronRight className="h-4 w-4 text-slate-400 flex-shrink-0" />
        )}
        <span className={cn("text-xs font-semibold px-2 py-0.5 rounded-full ring-1 ring-inset", TRIGGER_COLORS[draft.trigger_type])}>
          {draft.trigger_type}
        </span>
        <span className={cn("text-xs font-semibold px-2 py-0.5 rounded-full", STATUS_COLORS[draft.status])}>
          {draftStatusLabel(draft)}
        </span>
        <OutreachBadge status={draft.outreach_status} days={draft.days_since_outgoing} />
        <div className="flex-1 min-w-0">
          <div className="text-sm font-medium text-slate-900 truncate">
            {leadTitle || `Lead #${draft.pipedrive_lead_id}`}
          </div>
          <div className="text-xs text-slate-500 truncate">
            {draft.contact_email_snapshot} · {TRIGGER_LABELS[draft.trigger_type]} · {formatRelative(draft.created_at)}
          </div>
          {!expanded && isHeld(draft) && enrollmentNote(draft.enrollment_category) && (
            <div className="text-xs text-amber-800 line-clamp-2">{enrollmentNote(draft.enrollment_category)}</div>
          )}
          {!expanded && unsaved && <div className="text-xs font-semibold text-brand-700">Unsaved edits. Open to finish.</div>}
        </div>
      </button>
        <a
          href={pipedriveLeadUrl(draft.pipedrive_lead_id)}
          target="_blank"
          rel="noreferrer"
          title="Open this project in Pipedrive"
          className="flex min-h-11 flex-shrink-0 items-center gap-1 px-4 text-xs text-slate-600 hover:text-brand-700 hover:underline"
        >
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          Pipedrive
        </a>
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
            <label htmlFor={`${fieldId}-subject`} className="text-xs font-semibold text-slate-600">Subject</label>
            <input
              id={`${fieldId}-subject`}
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              disabled={!canSend || busy}
              className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm focus:border-brand-400 focus:outline-none focus:ring-1 focus:ring-brand-400"
            />
          </div>
          <div>
            <label htmlFor={`${fieldId}-body`} className="text-xs font-semibold text-slate-600">Message</label>
            <textarea
              id={`${fieldId}-body`}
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
            {draft.enrollment_status && draft.enrollment_status !== 'accepted' && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
              <strong>{draft.enrollment_status==='pending'?'Waiting for a safe retry':draft.enrollment_status==='running'?'Checking enrollment':draft.enrollment_status==='exhausted'?'Retry limit reached':'Needs review before sending'}</strong>
              <div>{enrollmentNote(draft.enrollment_category)}</div>
              <div>Tried {draft.enrollment_attempts||0} {draft.enrollment_attempts===1?'time':'times'}{draft.enrollment_first_attempt_at?` · First attempt ${new Date(draft.enrollment_first_attempt_at).toLocaleDateString('en-US',{timeZone:'America/Chicago'})}`:''}</div>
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
                aria-label="Reason for rejecting"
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
                    onClick={() => void saveEdits()}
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
        <StatTile label="Projects emailed" value={summary.leads.length} icon={<Send className="h-4 w-4" />} tone="indigo" />
        <StatTile label="Worth a call now" value={hot.length} icon={<Flame className="h-4 w-4" />} tone="rose" />
        <StatTile
          label="Clicks, last 4 days"
          value={summary.leads.reduce((a, l) => a + l.clicks, 0)}
          icon={<MousePointerClick className="h-4 w-4" />}
          tone="emerald"
        />
        <StatTile
          label="Replies, last 4 days"
          value={summary.leads.reduce((a, l) => a + l.replies, 0)}
          icon={<Reply className="h-4 w-4" />}
          tone="emerald"
        />
      </div>

      <div className="mb-4 text-sm text-slate-600">
        <p>People who opened our email 3 or more times, or clicked a link, in the last 4 days and have not replied yet.</p>
        <details>
          <summary className="w-fit cursor-pointer py-2 text-xs underline underline-offset-4">How this list works</summary>
          <ul className="list-disc space-y-0.5 pl-5 text-xs">
            <li>An open or a click is a hint. It does not prove the person is interested.</li>
            <li>Each project counts once, for its current contact. Opens we cannot match to that contact are left out.</li>
            <li>Hide removes a project from your list only. It does not finish a task or stop the emails.</li>
            {summary.leads.some(l => l.priority_exclusion) && <li>{summary.leads.filter(l => l.priority_exclusion).length} projects are left out because outreach is on hold, the sending status could not be confirmed, they already replied, or their emails have stopped.</li>}
          </ul>
        </details>
      </div>
      {summary.leads.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-12 text-center">
          <Flame className="h-8 w-8 text-slate-300 mx-auto mb-3" />
          <div className="text-sm font-semibold text-slate-700">No emailed projects to show</div>
          <p className="text-xs text-slate-500 mt-1">
            Projects appear here once we can confirm the email was sent and who received it.
          </p>
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Worth a call now ({hot.length})</h2>
            <div className="flex items-center gap-3">
              {hiddenCount > 0 && (
                <button
                  onClick={restoreDismissed}
                  className="text-xs font-medium text-brand-700 underline underline-offset-4"
                  title="Put the projects you hid back in this list"
                >
                  Show {hiddenCount} hidden
                </button>
              )}
            </div>
          </div>
          {hot.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-slate-500">
              Nobody to call right now. Check Follow-ups for other work.
            </div>
          ) : (
          <ul className="divide-y divide-slate-100">
            {hot.map((l) => (
              <li
                key={l.draft_id}
                onClick={() => { markPrioritySeen(l.draft_id); setDetailLeadId(l.pipedrive_lead_id); }}
                className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 hover:bg-brand-50/60 sm:flex-nowrap"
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
                  <button type="button" onClick={(e) => { e.stopPropagation(); markPrioritySeen(l.draft_id); setDetailLeadId(l.pipedrive_lead_id); }} className="sdr-compact block max-w-full truncate text-left text-sm font-medium text-slate-900 underline decoration-transparent underline-offset-4 hover:decoration-slate-400">
                    {l.lead_title || `Lead #${l.pipedrive_lead_id}`}
                  </button>
                  <div className="text-xs text-slate-500 truncate">{l.contact_email_snapshot}</div>
                </div>
                <div className="flex items-center gap-3 text-xs text-slate-600 flex-shrink-0">
                  <span className="flex items-center gap-1">
                    <Eye className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" /> {l.opens} {l.opens === 1 ? "open" : "opens"}
                  </span>
                  <span className="flex items-center gap-1">
                    <MousePointerClick className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" /> {l.clicks} {l.clicks === 1 ? "click" : "clicks"}
                  </span>
                  <span className="text-slate-500 text-right" title="Last activity">
                    {formatRelative(l.last_event_at)}
                  </span>
                  <span className="text-right" title="Higher means more opens and clicks, and more recent ones">
                    Score <strong className="font-semibold text-slate-900">{l.score.toFixed(1)}</strong>
                  </span>
                </div>
                <a
                  href={pipedriveLeadUrl(l.pipedrive_lead_id)}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  title="Open this project in Pipedrive"
                  className="inline-flex min-h-11 flex-shrink-0 items-center gap-1 text-xs text-slate-600 hover:text-brand-700 hover:underline"
                >
                  <ExternalLink className="h-4 w-4" aria-hidden="true" /> Pipedrive
                </a>
                <button
                  onClick={(e) => { e.stopPropagation(); dismiss(l.draft_id); }}
                  title="Hide this project from your list"
                  className="min-w-11 flex-shrink-0 rounded-lg px-2 text-xs font-medium text-slate-600 hover:bg-slate-100"
                >
                  Hide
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
    <div className="sdr-stat-tile rounded-2xl border border-slate-200 bg-white px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-slate-600">{label}</span>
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
  const [sendingKey, setSendingKey] = useState<string | null>(null);
  // One composer per conversation. Opening another conversation, leaving the Inbox or pressing
  // Refresh keeps what was written; only Send and Discard remove it.
  const [replyDrafts, setReplyDrafts] = useState<ReplyDrafts>(() => loadReplyDrafts(user.id));
  useEffect(() => { saveReplyDrafts(user.id, replyDrafts); }, [user.id, replyDrafts]);
  const openKey = openId && openMailbox ? replyDraftKey(openMailbox, openId) : null;
  const openKeyRef = useRef<string | null>(null);
  useEffect(() => { openKeyRef.current = openKey; }, [openKey]);
  const composer = openKey ? replyDrafts[openKey] : undefined;
  const sending = sendingKey !== null && sendingKey === openKey;
  const removeDraft = (key: string) => setReplyDrafts((all) => Object.fromEntries(Object.entries(all).filter(([k]) => k !== key)));
  const editDraft = (patch: Partial<ReplyDraft>) => {
    if (!openKey) return;
    setReplyDrafts((all) => all[openKey] ? { ...all, [openKey]: { ...all[openKey], ...patch } } : all);
  };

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

  // Switching mailbox or view used to leave the previous conversation open on the right.
  const closeThread = () => {
    openRequest.current++;
    setOpenId(null);
    setOpenMailbox(null);
    setThread(null);
    setThreadError(null);
    setReplyDrafts(keepWritten);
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
    setReplyDrafts(keepWritten);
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
      .then(() => {
        window.dispatchEvent(new Event("sdr:inbox-refresh"));
        pushToast("success", handled ? "Marked as handled. It no longer counts as needing a reply." : "Back in Needs reply.");
      })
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
  const startCompose = (mode: ReplyMode) => {
    if (!thread || !thread.length || !openKey) return;
    const self = (openMailbox || "").toLowerCase();
    // The reply is sent in the Gmail thread, so its subject comes from the last Gmail message.
    const last = [...thread].reverse().find((m) => m.source !== "pipedrive") || thread[thread.length - 1];
    // Reply targets the most recent message that ISN'T from us or a teammate (the counterparty),
    // including one they sent to a teammate's .com address.
    const counterpart = [...thread].reverse().find((m) => emailFromHeader(m.from).toLowerCase() !== self && !isTeamSender(m.from)) || last;
    const base = (last?.subject || "").replace(/^(re|fwd?):\s*/i, "").trim();
    const notSelf = (list: string[]) => list.filter((e) => e !== self);

    const start: ReplyDraft = { mode, to: "", cc: "", bcc: "", subject: `${mode === "forward" ? "Fwd" : "Re"}: ${base}`, body: "", showCc: false, showBcc: false };
    if (mode === "reply") {
      start.to = emailFromHeader(counterpart?.from);
    } else if (mode === "replyAll") {
      const toList = uniqueEmails(notSelf([emailFromHeader(counterpart?.from), ...parseEmails(counterpart?.to)]));
      const ccList = uniqueEmails(notSelf(parseEmails(counterpart?.cc))).filter((e) => !toList.includes(e));
      start.to = toList.join(", ");
      start.cc = ccList.join(", ");
      start.showCc = ccList.length > 0;
    }
    setReplyDrafts((all) => ({ ...all, [openKey]: start }));
  };

  const discardDraft = () => {
    if (!openKey || !composer) return;
    if (hasReplyText(composer) && !window.confirm("Delete this draft? What you wrote will be lost.")) return;
    removeDraft(openKey);
  };

  const doSend = () => {
    if (!openId || !openMailbox || !openKey || !composer || sendingKey) return;
    const { mode, to, cc, bcc, subject, body } = composer;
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
    if (mode !== "forward" && !body.trim()) {
      pushToast("error", "Write a message before sending");
      return;
    }
    const sentKey = openKey;
    setSendingKey(sentKey);
    sdrApi
      .composeInboxThread(openId, { mailbox: openMailbox, mode, to, cc, bcc, subject, body })
      .then(() => {
        pushToast("success", mode === "forward" ? "Forwarded" : "Sent");
        removeDraft(sentKey);
        // Still reading this conversation: show the sent message. Otherwise leave the open one alone.
        if (openKeyRef.current === sentKey) openThread(openId, openMailbox);
        loadList();
        window.dispatchEvent(new Event("sdr:inbox-refresh")); // drop the Inbox tab badge live
      })
      .catch((e) => pushToast("error", e.message))
      .finally(() => setSendingKey(null));
  };

  if (!accounts) return <div role="status" className="p-8 text-sm text-slate-500">Loading inbox…</div>;
  const coverageSummary = inboxCoverageSummary(coverage);
  const openRow = openId ? (threads || []).find((t) => t.id === openId && t.mailbox === openMailbox) : undefined;
  const openInList = !!openRow;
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
        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-sm" role="group" aria-label="Which conversations to show">
          <button
            onClick={() => changeView("outreach")}
            aria-pressed={view === "outreach"}
            className={cn("rounded-md px-3 py-1 font-medium", view === "outreach" ? "bg-white text-brand-700 shadow-sm" : "text-slate-500 hover:text-slate-700")}
          >
            Outreach
          </button>
          <button
            onClick={() => changeView("mailbox")}
            aria-pressed={view === "mailbox"}
            className={cn("rounded-md px-3 py-1 font-medium", view === "mailbox" ? "bg-white text-brand-700 shadow-sm" : "text-slate-500 hover:text-slate-700")}
          >
            By mailbox
          </button>
        </div>
        {view === "mailbox" && connected.length > 1 && (
          <select
            value={mailbox ?? ""}
            aria-label="Mailbox"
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
          aria-pressed={needsOnly}
          title="Show only conversations where the customer wrote last and nobody has answered"
          className={cn(
            "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-sm font-medium",
            needsOnly
              ? "border-cta-300 bg-cta-50 text-cta-700"
              : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50",
          )}
        >
          <Reply className="h-4 w-4" /> Needs reply
          {needCount > 0 && (
            <span className="rounded-full bg-cta-700 px-1.5 text-[11px] font-semibold text-white">{needCount}</span>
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
          ? "Outreach emails and replies from every connected mailbox. Open one to read it and reply."
          : "Everything in this mailbox's inbox."}
      </p>

      {coverageSummary && (() => {
        const notes = (
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs">
            {coverageSummary.notes.map((note) => <li key={note} className="break-words">{note}</li>)}
          </ul>
        );
        // A problem stays in view. The normal limits are one line until someone asks.
        return coverageSummary.tone === "warning" ? (
          <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"><p>{coverageSummary.headline}</p>{notes}</div>
        ) : (
          <details className="text-sm text-slate-600">
            <summary className="w-fit cursor-pointer py-1 underline underline-offset-4">Which emails are shown here?</summary>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"><p>{coverageSummary.headline}</p>{notes}</div>
          </details>
        );
      })()}
      {connected.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
          No mailbox connected yet. Connect {user.role === "admin" ? "a mailbox" : "your mailbox"} above to read and reply here.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
          <div className="max-h-[420px] min-w-0 divide-y divide-slate-200 overflow-y-auto rounded-xl border border-slate-200 bg-white lg:max-h-[calc(100vh-260px)]">
            {loading ? (
              <div className="p-6 text-sm text-slate-400">Loading…</div>
            ) : !displayThreads.length ? (
              <div className="p-6 text-sm text-slate-400">
                {searchNeedle ? `No conversations match “${searchQ.trim()}”.` : needsOnly ? "No loaded threads waiting on a reply." : view === "outreach" ? "No outreach sends or replies in loaded threads." : "No loaded messages."}
              </div>
            ) : (
              displayThreads.map((t) => {
                const draft = hasReplyText(replyDrafts[replyDraftKey(t.mailbox, t.id)]);
                const waiting = needsReply(t);
                const summary = (
                  <>
                    <span className="flex items-center justify-between gap-2">
                      <span className={cn("truncate text-sm text-slate-800", t.unread && "font-semibold")}>
                        {/* Show the counterparty: their From on a reply, the To on a send. */}
                        {(t.direction === "out" ? nameFromHeader(t.to) : nameFromHeader(t.from)) || "(unknown)"}
                      </span>
                      <span className="shrink-0 text-xs text-slate-500">
                        {t.date ? formatRelative(new Date(t.date).toISOString()) : ""}
                      </span>
                    </span>
                    <span className={cn("block truncate text-sm text-slate-600", t.unread && "font-medium text-slate-800")}>
                      {t.subject || "(no subject)"}
                    </span>
                    <span className="block truncate text-xs text-slate-500">{displayTitle(t.snippet || "")}</span>
                    <span className="mt-1 flex flex-wrap items-center gap-1">
                      {draft && (
                        <span className="inline-block rounded bg-brand-700 px-1.5 py-0.5 text-[11px] font-semibold text-white">Draft not sent</span>
                      )}
                      {waiting ? (
                        <span className="inline-block rounded bg-cta-100 px-1.5 py-0.5 text-[11px] font-semibold text-cta-700">Needs reply</span>
                      ) : t.direction && (
                        <span className={cn(
                          "inline-block rounded px-1.5 py-0.5 text-[11px] font-medium",
                          t.direction === "in" ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-600",
                        )}>
                          {t.direction === "in" ? "↩ Reply" : "→ Sent"}
                        </span>
                      )}
                      {t.kind === "permit" && (
                        <span className="inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-800">
                          Permit{t.permit?.contact_name ? ` · ${t.permit.contact_name}` : ""}
                        </span>
                      )}
                      {t.attribution === "unresolved" && <span className="text-xs text-amber-700" title="This email could belong to more than one project">Project not confirmed</span>}
                      {view === "outreach" && (
                        <span className="inline-block rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600" title={t.mailbox}>
                          {t.mailbox.split("@")[0]}
                        </span>
                      )}
                    </span>
                  </>
                );
                return (
                  <div
                    key={`${t.mailbox}:${t.id}`}
                    className={cn(openId === t.id && openMailbox === t.mailbox && "bg-brand-50 shadow-[inset_3px_0_0_var(--color-brand-600)]")}
                  >
                    {/* Ledger-sourced sends have no Gmail thread to open (openable === false). */}
                    {t.openable !== false && t.id ? (
                      <button
                        type="button"
                        aria-current={openId === t.id && openMailbox === t.mailbox ? "true" : undefined}
                        onClick={() => openThread(t.id, t.mailbox)}
                        className="block w-full px-3 py-2.5 text-left hover:bg-slate-50 focus-visible:-outline-offset-2"
                      >
                        {summary}
                      </button>
                    ) : (
                      <div className="px-3 py-2.5">{summary}</div>
                    )}
                    {(t.lead || waiting || t.handled) && (
                      <div className="-mt-1.5 flex items-center justify-between gap-2 px-3 pb-2">
                        {t.lead && onOpenLead && t.lead.lead_id ? (
                          <button
                            type="button"
                            onClick={() => onOpenLead(t.lead!.lead_id)}
                            title={`Open project: ${t.lead.lead_title || "Linked lead"}`}
                            className="sdr-compact min-h-8 min-w-0 truncate rounded text-left text-xs font-medium text-brand-700 underline decoration-brand-200 underline-offset-4 hover:decoration-brand-700 max-lg:min-h-11"
                          >
                            {t.lead.lead_title || "Linked lead"}
                          </button>
                        ) : (
                          <span className="min-w-0 truncate text-xs text-slate-600">{t.lead ? t.lead.lead_title || "Linked lead" : ""}</span>
                        )}
                        {/* Only where it changes something: a conversation that is waiting, or one already marked. */}
                        {(waiting || t.handled) && (
                          <button
                            type="button"
                            onClick={() => markHandled(t, !t.handled)}
                            title={t.handled ? "Put it back in Needs reply" : "No reply needed. Takes it out of Needs reply."}
                            className="sdr-compact min-h-8 shrink-0 rounded border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 max-lg:min-h-11"
                          >
                            {t.handled ? "Handled · Undo" : "Mark handled"}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          <div className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white p-4">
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
                {composer ? (
                  <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-700">
                      {composer.mode === "forward" ? (
                        <Forward className="h-4 w-4" aria-hidden="true" />
                      ) : composer.mode === "replyAll" ? (
                        <ReplyAll className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Reply className="h-4 w-4" aria-hidden="true" />
                      )}
                      {composer.mode === "forward" ? "Forward" : composer.mode === "replyAll" ? "Reply all" : "Reply"}
                    </div>
                    <fieldset disabled={sending} className="space-y-2">
                      <div className="flex items-center gap-2">
                        <label htmlFor="inbox-reply-to" className="w-14 shrink-0 text-xs font-medium text-slate-600">To</label>
                        <input
                          id="inbox-reply-to"
                          value={composer.to}
                          onChange={(e) => editDraft({ to: e.target.value })}
                          placeholder="name@company.com, …"
                          className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm focus:border-brand-400 focus:outline-none"
                        />
                        <div className="flex shrink-0 gap-1 text-xs font-medium text-brand-700">
                          {!composer.showCc && <button type="button" onClick={() => editDraft({ showCc: true })} className="min-w-11 hover:underline">Cc</button>}
                          {!composer.showBcc && <button type="button" onClick={() => editDraft({ showBcc: true })} className="min-w-11 hover:underline">Bcc</button>}
                        </div>
                      </div>
                      {composer.showCc && (
                        <div className="flex items-center gap-2">
                          <label htmlFor="inbox-reply-cc" className="w-14 shrink-0 text-xs font-medium text-slate-600">Cc</label>
                          <input
                            id="inbox-reply-cc"
                            value={composer.cc}
                            onChange={(e) => editDraft({ cc: e.target.value })}
                            placeholder="cc@company.com"
                            className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm focus:border-brand-400 focus:outline-none"
                          />
                        </div>
                      )}
                      {composer.showBcc && (
                        <div className="flex items-center gap-2">
                          <label htmlFor="inbox-reply-bcc" className="w-14 shrink-0 text-xs font-medium text-slate-600">Bcc</label>
                          <input
                            id="inbox-reply-bcc"
                            value={composer.bcc}
                            onChange={(e) => editDraft({ bcc: e.target.value })}
                            placeholder="bcc@company.com"
                            className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm focus:border-brand-400 focus:outline-none"
                          />
                        </div>
                      )}
                      <div className="flex items-center gap-2">
                        <label htmlFor="inbox-reply-subject" className="w-14 shrink-0 text-xs font-medium text-slate-600">Subject</label>
                        <input
                          id="inbox-reply-subject"
                          value={composer.subject}
                          onChange={(e) => editDraft({ subject: e.target.value })}
                          className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm focus:border-brand-400 focus:outline-none"
                        />
                      </div>
                      <textarea
                        aria-label={composer.mode === "forward" ? "Note to add" : "Your reply"}
                        value={composer.body}
                        onChange={(e) => editDraft({ body: e.target.value })}
                        rows={composer.mode === "forward" ? 5 : 8}
                        placeholder={composer.mode === "forward" ? "Add a note (optional)…" : "Write your reply…"}
                        className="w-full rounded-lg border border-slate-300 p-2.5 text-sm focus:border-brand-400 focus:outline-none"
                      />
                    </fieldset>
                    {composer.mode === "forward" && (
                      <p className="text-xs text-slate-500">The original message is included below your note.</p>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-slate-600">
                        Sending from <strong className="font-semibold text-slate-800">{openMailbox}</strong>
                        {hasReplyText(composer) && !sending && <span className="block">Not sent yet. Your draft is kept if you open something else.</span>}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={discardDraft}
                          disabled={sending}
                          className="rounded-lg px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                        >
                          {hasReplyText(composer) ? "Discard draft" : "Cancel"}
                        </button>
                        <button
                          type="button"
                          onClick={doSend}
                          disabled={sendingKey !== null}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-brand-700 px-3.5 py-1.5 text-sm font-semibold text-white hover:bg-brand-800 disabled:opacity-50"
                        >
                          <Send className="h-4 w-4" /> {sending ? "Sending…" : composer.mode === "forward" ? "Forward" : "Send"}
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
                    {openRow && needsReply(openRow) && (
                      <button
                        type="button"
                        onClick={() => markHandled(openRow, true)}
                        title="No reply needed. Takes it out of Needs reply."
                        className="ml-auto inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium text-slate-700 underline decoration-slate-300 underline-offset-4 hover:decoration-slate-700"
                      >
                        <CheckCircle2 className="h-4 w-4" /> Mark handled
                      </button>
                    )}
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
              onClick={() => {
                // Turning this on in Auto-send mode starts real emails, so one stray click must not do it.
                if (!settings.auto_outreach_enabled && settings.auto_outreach_mode === "send" && !window.confirm("Turn on auto-outreach? The system will start sending first emails to leads by itself.")) return;
                saveSettings({ auto_outreach_enabled: !settings.auto_outreach_enabled });
              }}
              disabled={savingSettings}
              role="switch"
              aria-label="Auto-outreach"
              aria-checked={settings.auto_outreach_enabled}
              className={cn(
                "relative h-6 w-11 flex-shrink-0 rounded-full transition-colors disabled:opacity-50",
                settings.auto_outreach_enabled ? "bg-cta-700" : "bg-slate-400",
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
                onClick={() => {
                  if (settings.auto_outreach_mode === mode) return;
                  if (mode === "send" && settings.auto_outreach_enabled && !window.confirm("Switch to Auto-send? New first emails will go out without anyone approving them.")) return;
                  saveSettings({ auto_outreach_mode: mode });
                }}
                aria-pressed={settings.auto_outreach_mode === mode}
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
                className="min-w-11 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                title="Fewer days"
                aria-label="Fewer days"
              >
                −
              </button>
              <input
                type="number"
                min={0}
                max={365}
                aria-label="Days to wait before emailing the same contact again"
                value={settings.contact_cooldown_days ?? 14}
                onChange={(e) => setSettings((s) => (s ? { ...s, contact_cooldown_days: Number(e.target.value) } : s))}
                onBlur={(e) => saveSettings({ contact_cooldown_days: Math.min(365, Math.max(0, Math.round(Number(e.target.value) || 0))) })}
                className="w-14 rounded-lg border border-slate-200 px-2 py-1 text-center text-sm focus:border-brand-400 focus:outline-none"
              />
              <button
                onClick={() => saveSettings({ contact_cooldown_days: Math.min(365, (settings.contact_cooldown_days ?? 14) + 1) })}
                disabled={savingSettings}
                className="min-w-11 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                title="More days"
                aria-label="More days"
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
              {/* Emails delivered today (same count as the Dashboard), then shared daily capacity */}
              <div className="mb-2 rounded-lg bg-slate-50 px-3 py-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-600">Emails sent today</span>
                  <span className="font-mono font-semibold text-slate-800">{m.delivered_today ?? "—"}</span>
                </div>
                <div className="mb-2 text-[11px] text-slate-500">All steps sent by Apollo from this mailbox, same as the Dashboard.</div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-600">Daily capacity used</span>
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
                <p className="mt-1 text-xs text-slate-500">
                  Apollo follow-ups sent · {m.followups_today ?? 0} <span className="mx-1">/</span> Scheduled today · {m.scheduled_today ?? 0}
                </p>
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
              {m.apollo_daily_limit != null && m.apollo_daily_limit !== m.daily_send_limit && (
                <p className="mt-2 text-xs font-medium text-amber-700">
                  Apollo's limit for this mailbox is {m.apollo_daily_limit}/day, the app's is {m.daily_send_limit}/day. Apollo sends at most its own limit.
                </p>
              )}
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
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-700">Email 1</span>
                    <span className="text-xs text-slate-600">Opening email, filled in for each lead</span>
                    {isAdmin && (
                      <button
                        onClick={() => save(t)}
                        disabled={!dirty || saving === t}
                        className={cn(
                          "ml-auto rounded-lg px-3 py-1 text-xs font-semibold transition-colors",
                          dirty ? "bg-brand-600 text-white hover:bg-brand-700" : "bg-slate-100 text-slate-500",
                        )}
                      >
                        {saving === t ? "Saving…" : dirty ? "Save" : "Saved"}
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
                    <div>
                      <div className="mb-1 text-xs font-medium text-slate-600">Message text (keep the placeholders)</div>
                      <textarea
                        aria-label={`Opening email text for ${TRIGGER_LABELS[t]}`}
                        value={drafts[t] ?? ""}
                        onChange={(e) => setDrafts((d) => ({ ...d, [t]: e.target.value }))}
                        readOnly={!isAdmin}
                        rows={9}
                        className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-700 focus:border-brand-400 focus:outline-none"
                      />
                    </div>
                    <div>
                      <div className="mb-1 text-xs font-medium text-slate-600">How it looks, with a made-up contact and sender</div>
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
              title={`Text color: ${c.label}`}
              onClick={() => exec("foreColor", c.value)}
              aria-label={`Text color: ${c.label}`}
              className="h-7 w-7 rounded border border-slate-300"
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
        <span className="text-xs font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
          Email {stepNumber}
        </span>
        {step.step_type && (
          <span className="text-xs text-slate-600">{step.step_type === "auto_email" ? "Sent automatically" : step.step_type.replaceAll("_", " ")}</span>
        )}
        {dirty && !readOnly && (
          <span className="text-xs font-semibold text-amber-700">Unsaved changes</span>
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
