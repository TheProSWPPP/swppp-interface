import type { Project, ProjectStatus } from "./data";
import { getAvailableDocumentLink } from "./templates";
import { toDateInputFormat } from "./utils";

// One status grouping for the Documents tiles AND the project list, so a tile count always
// equals what the list shows under the same filter. Before this, the "Completed" tile counted
// only "Complete" while 430 projects sat in "Ready" (documents done) and were counted nowhere.
export type DocumentGroup = "new" | "review" | "progress" | "ready";

export const DOCUMENT_GROUPS: { key: DocumentGroup; label: string }[] = [
  { key: "new", label: "New requests" },
  { key: "review", label: "Needs review" },
  { key: "progress", label: "Being prepared" },
  { key: "ready", label: "Generated / ready" },
];

export function documentGroup(status: ProjectStatus | string | undefined): DocumentGroup {
  switch (status) {
    case "Pending Review":
    case "Generation Incomplete":
    case "Generation Failed":
      return "review";
    case "Processing":
    case "Manual Processing":
    case "Approved for Generation":
      return "progress";
    case "Ready":
    case "Complete":
    case "Generated":
      return "ready";
    default:
      return "new";
  }
}

export function documentGroupLabel(group: DocumentGroup): string {
  return DOCUMENT_GROUPS.find((g) => g.key === group)!.label;
}

// Plain status words for the list badge; failed attempts retain their exact status.
export function documentStatusLabel(status: ProjectStatus | string | undefined): string {
  switch (status) {
    case "Approved for Generation":
      return "Being prepared";
    case "Processing":
      return "Being prepared";
    case "Manual Processing":
      return "Being prepared by hand";
    case "Ready":
    case "Complete":
      return "Documents ready";
    case "Generated":
      return "Generated";
    case "Generation Incomplete":
      return "Generation Incomplete";
    case "Generation Failed":
      return "Generation Failed";
    case "Pending Review":
      return "Pending review";
    default:
      return "New request";
  }
}

// A review filter only. Do not mark historical jobs complete or automatically retry them.
function olderThanThirtyDays(p: Partial<Project>, now: Date) {
  const due = parseWallDate(p.dueDate);
  const cutoff = new Date(now);
  cutoff.setHours(0, 0, 0, 0);
  cutoff.setDate(cutoff.getDate() - 30);
  return !!due && due < cutoff;
}

export function historicalApproval(p: Pick<Project, "status"> & Partial<Project>, now = new Date()) {
  return p.status === "Approved for Generation" && p.generationState === "legacy" && olderThanThirtyDays(p, now);
}

export function countDocumentGroups(projects: Pick<Project, "status">[]): Record<DocumentGroup, number> {
  const counts: Record<DocumentGroup, number> = { new: 0, review: 0, progress: 0, ready: 0 };
  for (const p of projects) counts[historicalApproval(p) ? "review" : documentGroup(p.status)]++;
  return counts;
}

// Due dates arrive as "2026-10-29 10:29:00", "2026-10-29" or "10/29/26". They are wall-clock
// values with no time zone, so parse the parts directly instead of letting Date guess.
export function parseWallDate(value: string | undefined | null): Date | null {
  if (!value) return null;
  const s = String(value).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    const d = new Date(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0);
    return isNaN(d.getTime()) || d.getMonth() !== +m[2] - 1 ? null : d;
  }
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  if (m) {
    const year = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    const d = new Date(year, +m[1] - 1, +m[2]);
    return isNaN(d.getTime()) || d.getMonth() !== +m[1] - 1 ? null : d;
  }
  return null;
}

// "Oct 29, 2026" or "Oct 29, 2026, 10:29 AM". Unreadable input is shown as typed, never hidden.
export function formatDueDate(value: string | undefined | null, showExplicitTime = false): string {
  const d = parseWallDate(value);
  if (!d) return value ? String(value) : "No due date";
  const day = d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  if (d.getHours() === 0 && d.getMinutes() === 0 && !(showExplicitTime && /[T ]\d{2}:\d{2}/.test(value ?? ""))) return day;
  return `${day}, ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
}

// Date only, e.g. "Oct 26, 2026", for received dates.
export function formatDay(value: string | undefined | null): string {
  const d = parseWallDate(value);
  return d ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : value ? String(value) : "Unknown";
}

export function dueState(value: string | undefined | null, now = new Date()): "overdue" | "tomorrow" | "upcoming" | "unknown" {
  const d = parseWallDate(value);
  if (!d) return "unknown";
  if (d.getTime() < now.getTime()) return "overdue";
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return d.toDateString() === tomorrow.toDateString() ? "tomorrow" : "upcoming";
}

// True when both dates are readable and the finish is before the start. Stored data is not changed.
export function finishBeforeStart(start: string | undefined, finish: string | undefined): boolean {
  const a = toDateInputFormat(start), b = toDateInputFormat(finish);
  return !!a && !!b && b < a;
}

export const DOCUMENT_PAGE_SIZE = 25;

export function visibleSlice<T>(items: T[], shown: number): { items: T[]; remaining: number } {
  const n = Math.max(0, Math.min(items.length, shown));
  return { items: items.slice(0, n), remaining: items.length - n };
}

export const DAILY_REVIEW_DAYS = 14;
// Orders with no document folder stay in daily work longer, so a stuck order is not hidden once it is late.
export const DAILY_UNFINISHED_DAYS = 60;
export type QueueSort = "due" | "newest" | "name";
export type QueueFilter = "daily" | "older" | "all" | "historical" | DocumentGroup;

export function projectQueue(projects: Project[], query: string, filter: QueueFilter, sort: QueueSort, now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  // Include today and the previous N-1 calendar days, even across daylight saving changes.
  const firstDay = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1);
  const terms = query.toLowerCase().trim().split(/\s+/);
  const hits = projects.filter(p => {
    const text = [p.projectName, p.companyName, p.email, p.contactName, p.projectAddress, p.city, p.state, p.id]
      .join(" ").toLowerCase();
    return terms.every(term => text.includes(term));
  });
  const counts = { daily: 0, older: 0, all: hits.length, historical: 0, new: 0, review: 0, progress: 0, ready: 0 };
  const rows = [];
  for (const project of hits) {
    const historical = historicalApproval(project, now);
    const group = historical ? "review" : documentGroup(project.status);
    counts[group]++;
    if (historical) counts.historical++;
    // A failed run still needs attention, regardless of the original deadline.
    // Keep requests with unknown receipt dates visible until staff can place them.
    const received = parseWallDate(project.dateReceived);
    const older = historical || (project.status === "Pending Review" && !!received &&
      received < firstDay(getAvailableDocumentLink(project.folderLink) ? DAILY_REVIEW_DAYS : DAILY_UNFINISHED_DAYS));
    const workload = group === "ready" ? null : older ? "older" : "daily";
    if (workload) counts[workload]++;
    if (filter !== "all" && filter !== group && filter !== workload && !(filter === "historical" && historical)) continue;
    const due = parseWallDate(project.dueDate);
    // Keep today's work first. Older dates run backwards so last week's work
    // stays ahead of the historical backlog. Unknown dates always come last.
    const bucket = !due ? 2 : due.getTime() < start ? 1 : 0;
    rows.push({ project, historical, group, due, received, bucket });
  }
  rows.sort((a, b) => {
    if (sort === "name") return (a.project.projectName || "").localeCompare(b.project.projectName || "", "en", {numeric:true, sensitivity:"base"});
    // Stable sort preserves the API's latest-first arrival order for same-day requests.
    if (sort === "newest") {
      if (!a.received || !b.received) return Number(!!b.received) - Number(!!a.received);
      return b.received.getTime() - a.received.getTime();
    }
    return a.bucket - b.bucket || (a.bucket === 1 ? -1 : 1) * ((a.due?.getTime() ?? 0) - (b.due?.getTime() ?? 0));
  });
  return { rows, counts };
}
