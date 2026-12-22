import { SurveyPrint } from "./SurveyHeader";
import { useEffect, useMemo, useRef, useState } from "react";
import { queueReview } from "../../lib/orderIntake.js";
import {
  ListTodo,
  Archive,
  ArrowDownWideNarrow,
  ChevronRight,
  Search,
  X,
  Inbox,
  ListChecks,
} from "lucide-react";
import {
  DAILY_REVIEW_DAYS,
  DAILY_UNFINISHED_DAYS,
  DOCUMENT_GROUPS,
  DOCUMENT_PAGE_SIZE,
  documentStatusLabel,
  formatDay,
  formatDueDate,
  projectQueue,
  visibleSlice,
  type QueueFilter,
  type QueueSort,
} from "../documentQueue";
import type { Project } from "../data";
import { isOrderOptionSelected } from "../orderOptions";
import { getTemplateName } from "../templates";
import "./project-queue.css";

interface ProjectListProps {
  projects: Project[];
  onSelectProject: (project: Project) => void;
  onDeleteProject: (projectId: string) => void;
  onBulkDeleteProjects: (projectIds: string[]) => void;
  searchQuery?: string;
  onSearchQueryChange?: (value: string) => void;
  statusFilter?: QueueFilter;
  onStatusFilterChange?: (value: QueueFilter) => void;
  sort?: QueueSort;
  onSortChange?: (value: QueueSort) => void;
  shown?: number;
  onShownChange?: (updater: number | ((prev: number) => number)) => void;
}

const filters = [
  { key: "all", label: "All" },
  { key: "daily", label: "Daily work" },
  { key: "older", label: "Older review" },
  ...DOCUMENT_GROUPS,
  { key: "historical", label: "Past approvals" },
] as const;
const monthDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });
function QueueReview({ project }: { project: Project & { queueReview?: string[] } }) {
  // List summaries omit the narratives. Only recompute from a full order after a staff edit.
  const checks =
    project.queueReview ?? (Object.hasOwn(project, "specialRequirements") ? queueReview(project) : []);
  if (!checks.length) return null;
  return (
    <span className="queue-review-line">
      <ListTodo size={15} aria-hidden="true" />
      <span>
        <span className="sr-only">Staff checks. </span>
        {checks.join(" · ")}
      </span>
    </span>
  );
}

function OrderOptions({ project: p }: { project: Project }) {
  const options = [
    [p.needHardCopy, "Hard Copy"],
    [p.certifiedInspection, "Certified"],
    [p.eportalAccess, "E-Portal"],
  ].filter(([value]) => isOrderOptionSelected(value));
  return options.length ? (
    <span className="queue-options">
      {options.map(([, label]) => (
        <span key={label}>{label}</span>
      ))}
    </span>
  ) : null;
}

export default function ProjectList(props: ProjectListProps) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<QueueFilter>("all");
  const [sort, setSort] = useState<QueueSort>("newest");
  const [limit, setLimit] = useState(DOCUMENT_PAGE_SIZE);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const search = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [now, setNow] = useState(() => new Date());
  const {
    projects,
    searchQuery = query,
    statusFilter = filter,
    sort: order = sort,
    shown = limit,
    onSearchQueryChange = setQuery,
    onStatusFilterChange = setFilter,
    onSortChange = setSort,
    onShownChange = setLimit,
  } = props;
  const { rows, counts } = useMemo(
    () => projectQueue(projects, searchQuery, statusFilter, order, now),
    [projects, searchQuery, statusFilter, order, now],
  );
  const page = visibleSlice(rows, shown);
  const selection = page.items.filter(({ project }) => selected.includes(project.id));
  const reset = () => {
    setSelected([]);
    setSelecting(false);
    onShownChange(() => DOCUMENT_PAGE_SIZE);
  };
  const changeFilter = (key: QueueFilter) => {
    reset();
    onStatusFilterChange(key);
  };
  const changeQuery = (text: string) => {
    reset();
    if (statusFilter === "daily" && !searchQuery.trim() && text.trim()) onStatusFilterChange("all");
    onSearchQueryChange(text);
  };
  const toggle = (id: string) =>
    setSelected((ids) => (ids.includes(id) ? ids.filter((k) => k !== id) : [...ids, id]));

  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (
        e.key !== "/" ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.defaultPrevented ||
        document.querySelector('[role="dialog"],dialog[open]')
      )
        return;
      if (
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable || e.target.matches("input,textarea,select"))
      )
        return;
      e.preventDefault();
      search.current?.focus();
    };
    document.addEventListener("keydown", shortcut);
    const timer = setInterval(() => {
      if (!dialog.current?.open) setNow(new Date());
    }, 60000);
    return () => {
      document.removeEventListener("keydown", shortcut);
      clearInterval(timer);
    };
  }, []);

  const archive = () => {
    const ids = selection.map(({ project }) => project.id);
    dialog.current?.close();
    if (ids.length === 1) props.onDeleteProject(ids[0]);
    else if (ids.length > 1) props.onBulkDeleteProjects(ids);
    setSelected([]);
    setSelecting(false);
  };
  return (
    <section className="project-queue" aria-label="Project queue">
      <div className="queue-top survey-header">
        <SurveyPrint/>
        <div className="queue-intro">
          <h1>Project queue</h1>
          <p aria-live="polite">{rows.length.toLocaleString("en-US")} {rows.length===1?"project":"projects"}{order==="newest"?" by date received":order==="due"?" by due date":" by name"}</p>
        </div>
        <div className="queue-tools">
          <div className="queue-search">
            <Search size={17} aria-hidden="true" />
            <input
              ref={search}
              type="text"
              aria-label="Search projects"
              placeholder={statusFilter === "daily" ? "Search all projects" : "Search projects"}
              title="Search by project, company, location, contact, email or ID"
              value={searchQuery}
              onChange={(e) => changeQuery(e.target.value)}
            />
            {searchQuery ? (
              <button
                aria-label="Clear project search"
                onClick={() => {
                  changeQuery("");
                  search.current?.focus();
                }}
              >
                <X size={16} />
              </button>
            ) : (
              <kbd aria-hidden="true">/</kbd>
            )}
          </div>
          <div className="queue-sort">
            <ArrowDownWideNarrow size={17} aria-hidden="true" />
            <select
              aria-label="Sort projects"
              value={order}
              onChange={(e) => {
                reset();
                onSortChange(e.target.value as QueueSort);
              }}
            >
              <option value="newest">Newest first</option>
              <option value="due">Due first</option>
              <option value="name">A to Z</option>
            </select>
          </div>
        </div>
      </div>
      <div className="queue-sheet">
        <div className="queue-filterbar">
          <div className="queue-tabs" role="group" aria-label="Filter projects by status">
            {filters
              .filter(({ key }) => key !== "historical")
              .map(({ key, label }) => (
                <button
                  key={key}
                  aria-pressed={statusFilter === key || (statusFilter === "historical" && key === "older")}
                  aria-label={label + " (" + counts[key] + ")"}
                  onClick={() => changeFilter(key)}
                >
                  {label}
                  <span>{counts[key]}</span>
                </button>
              ))}
          </div>
          <select
            className="queue-mobile-filter"
            value={statusFilter}
            aria-label="Filter projects by status"
            onChange={(e) => changeFilter(e.target.value as QueueFilter)}
          >
            {filters.map(({ key, label }) => (
              <option key={key} value={key}>
                {key === "all" ? "All projects" : label} ({counts[key]})
              </option>
            ))}
          </select>
          <button
            className="queue-select"
            aria-pressed={selecting}
            disabled={!rows.length}
            onClick={() => {
              setSelected([]);
              setSelecting(!selecting);
            }}
          >
            <ListChecks size={17} />
            {selecting ? "Cancel" : "Select"}
          </button>
        </div>
        {selecting && (
          <div className="queue-bulk">
            <span aria-live="polite">
              {selection.length ? selection.length + " selected" : "Choose projects to archive"}
            </span>
            <button disabled={!selection.length} onClick={() => dialog.current?.showModal()}>
              <Archive size={16} /> Archive
            </button>
          </div>
        )}
        {statusFilter === "daily" && (
          <p className="queue-hint">
            Pending reviews from the last {DAILY_REVIEW_DAYS} days, or the last {DAILY_UNFINISHED_DAYS} if they have no
            documents yet, plus undated requests and active work. See{" "}
            <button type="button" onClick={() => changeFilter("older")}>
              Older review ({counts.older})
            </button>
            .
          </p>
        )}
        {statusFilter === "older" && (
          <p className="queue-hint">
            Pending reviews received {DAILY_REVIEW_DAYS} or more days ago, or {DAILY_UNFINISHED_DAYS} or more if they have no
            documents yet, plus old approvals over 30 days past due.{" "}
            <button type="button" onClick={() => changeFilter("historical")}>
              Past approvals only ({counts.historical})
            </button>
          </p>
        )}
        {statusFilter === "historical" && (
          <p className="queue-hint">
            Legacy approvals over 30 days past due. Check the original folder and delivery records before
            starting new work.{" "}
            <button type="button" onClick={() => changeFilter("older")}>
              All older reviews
            </button>
          </p>
        )}
        {!rows.length ? (
          <div className="queue-empty">
            <Inbox size={29} />
            <strong>
              {!projects.length
                ? "No projects yet"
                : statusFilter === "daily" && !searchQuery
                  ? "No current work"
                  : "No projects match these filters"}
            </strong>
            {projects.length ? (
              <button
                onClick={() => {
                  changeQuery("");
                  changeFilter("all");
                }}
              >
                Clear filters
              </button>
            ) : (
              <p>New job orders will appear here.</p>
            )}
          </div>
        ) : (
          <>
            <div className="queue-grid queue-head" aria-hidden="true">
              <span>Project</span>
              <span className="queue-location">Location</span>
              <span>Status</span>
              <span className="queue-received">Received{order === "newest" && " ↓"}</span>
              <span>Due</span>
              <span />
            </div>
            {page.items.map(({ project: p, historical, group, due, received, bucket }) => {
              const name = p.projectName || "Untitled project";
              const company =
                p.companyName && !/^n\/?a$/i.test(p.companyName.trim())
                  ? p.companyName
                  : p.contactName || p.email;
              const template = getTemplateName(p.stateTemplateId || p.stateTemplateName);
              const state = p.state || template;
              const location = [p.city, state].filter(Boolean).join(", ") || p.projectAddress;
              const receivedLabel =
                received?.toDateString() === now.toDateString() ? "Today" : formatDay(p.dateReceived);
              const today = due && due.toDateString() === now.toDateString();
              const date = !due
                ? formatDueDate(p.dueDate)
                : due.getFullYear() === now.getFullYear()
                  ? monthDay.format(due)
                  : formatDay(p.dueDate);
              const hasTime = due && /[T ]\d\d:\d\d/.test(p.dueDate || "");
              const active = !historical && group !== "ready";
              const rush = isOrderOptionSelected(p["24hrTurnaround"]);
              const overdue = active && (bucket === 1 || (today && hasTime && due < now));
              const highlight = active && (today || overdue || rush);
              const checked = selected.includes(p.id);
              return (
                <button
                  key={p.id}
                  className="queue-grid queue-row"
                  data-project-id={p.id}
                  aria-pressed={selecting ? checked : undefined}
                  onClick={() => (selecting ? toggle(p.id) : props.onSelectProject(p))}
                >
                  <span className="queue-name">
                    <strong>{name}</strong>
                    <small title={p.email}>
                      {company || "No customer recorded"}
                      <span className="queue-mobile-place">{location && " · " + location}</span>
                    </small>
                    <small className="queue-received-inline">Received {receivedLabel}</small>
                    <OrderOptions project={p} />
                  </span>
                  <span className="queue-location" title={p.projectAddress || location}>
                    {p.city || state || location || "Unknown"}
                    {p.city && state && <small>{state}</small>}
                    {template && state !== template && <small>Template · {template}</small>}
                  </span>
                  <span className={"queue-status queue-" + group}>
                    {historical ? "Check past approval" : documentStatusLabel(p.status)}
                  </span>
                  <span className="queue-received" title={formatDay(p.dateReceived)}>
                    <span className="sr-only">Received </span>
                    {receivedLabel}
                  </span>
                  <span
                    className="queue-due"
                    data-priority={highlight}
                    title={"Due " + formatDueDate(p.dueDate, true)}
                  >
                    {(rush || overdue) && (
                      <span className="queue-priority">
                        {rush && (active ? "24h rush" : "24hr Turnaround")}
                        {rush && overdue && " · "}
                        {overdue && "Overdue"}
                      </span>
                    )}
                    <span className="queue-due-label">Due </span>
                    {today ? "Today" : date}
                    {hasTime && <small>{time.format(due)}</small>}
                  </span>
                  {selecting ? (
                    <span className="queue-check" aria-hidden="true">
                      {checked ? "✓" : ""}
                    </span>
                  ) : (
                    <ChevronRight className="queue-arrow" size={17} />
                  )}
                  <QueueReview project={p} />
                </button>
              );
            })}
          </>
        )}
        <footer className="queue-footer">
          <span aria-live="polite">
            Showing {page.items.length} of {rows.length} projects
          </span>
          {page.remaining > 0 && (
            <button onClick={() => onShownChange((n) => n + DOCUMENT_PAGE_SIZE)}>
              Show {Math.min(DOCUMENT_PAGE_SIZE, page.remaining)} more
            </button>
          )}
        </footer>
      </div>
      <dialog ref={dialog} className="queue-confirm" aria-labelledby="archive-title">
        <h2 id="archive-title">
          Archive {selection.length === 1 ? "this project" : selection.length + " projects"}?
        </h2>
        <ul>
          {selection.map(({ project }) => (
            <li key={project.id}>{project.projectName || project.id}</li>
          ))}
        </ul>
        <p>Restore from Tools → Archive within 30 days. After that, archived projects are permanently deleted.</p>
        <div>
          <button autoFocus onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button disabled={!selection.length} onClick={archive}>
            Archive
          </button>
        </div>
      </dialog>
    </section>
  );
}
