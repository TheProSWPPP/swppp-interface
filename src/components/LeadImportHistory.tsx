import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, ExternalLink } from "lucide-react";
import { getJobRows, type JobRowsResponse, type LeadImportJob, type LeadImportRow } from "../lib/leadUploadApi";
import { pipedriveLeadUrl } from "../lib/sdrApi";

const PAGE_SIZE = 25;
type HistoryFilter = "all" | "rejected";

function storedValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "Missing";
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}

function sourceValue(row: LeadImportRow, names: string[]): string {
  const entries = Object.entries(row.raw_data || {});
  for (const name of names) {
    const found = entries.find(([key]) => key.toLowerCase().replace(/[\s_-]/g, "") === name.toLowerCase().replace(/[\s_-]/g, ""));
    if (found && found[1] !== null && found[1] !== undefined && found[1] !== "") return storedValue(found[1]);
  }
  return "Missing";
}

function StoredFields({ title, values }: { title: string; values: Record<string, unknown> | null }) {
  const entries = Object.entries(values || {});
  return (
    <div className="min-w-0 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <h4 className="mb-2 text-xs font-semibold text-slate-700">{title}</h4>
      {entries.length === 0 ? <p className="text-sm text-slate-500">Missing</p> : (
        <dl className="space-y-2 text-sm">
          {entries.map(([key, value]) => (
            <div key={key} className="min-w-0">
              <dt className="font-medium text-slate-600 break-words">{key}</dt>
              <dd className="text-slate-900 break-all whitespace-pre-wrap">{storedValue(value)}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

const RESULT: Record<LeadImportRow["status"], string> = {
  pending: "Not checked yet",
  cleaned: "Ready, not sent yet",
  approved: "Approved, waiting to be sent",
  rejected: "Left out",
  uploaded: "Sent to Pipedrive",
  error: "Had a problem",
};
const JOB_STATUS: Record<LeadImportJob["status"], string> = {
  uploaded: "waiting to start",
  cleaning: "tidying project names",
  ready: "ready for review",
  uploading: "sending to Pipedrive",
  done: "finished",
  error: "stopped with a problem",
};

export function StoredRow({ row, expanded, onToggle }: { row: LeadImportRow; expanded: boolean; onToggle: () => void }) {
  return (
    <li className="min-w-0 rounded-lg border border-slate-200 p-3">
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 text-sm text-slate-900">
          <p className="font-semibold break-words">Row {row.row_index + 1} · {sourceValue(row, ["Project Title", "Project Name", "Project"])}</p>
          <p className="mt-1 break-words">Name in the file: {sourceValue(row, ["Name", "Contact Name", "Contact"])}</p>
          <p className="break-all">Email in the file: {sourceValue(row, ["Email", "Contact Email"])}</p>
          <p className="break-words">Company in the file: {sourceValue(row, ["Winning Bidder", "Company", "Company Name", "Organization", "Org"])}</p>
          <p className="mt-1 break-all"><strong className="font-semibold">{RESULT[row.status] ?? row.status}</strong>{row.pipedrive_lead_id ? <> · <a href={pipedriveLeadUrl(row.pipedrive_lead_id)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-brand-700 underline-offset-2 hover:underline">Open in Pipedrive <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /></a></> : row.status === "uploaded" ? " · Pipedrive lead number not recorded" : ""}</p>
          {row.lookup_message && <p className="mt-1 break-words">{row.lookup_message}</p>}
          {row.error_message && <p className="mt-1 text-red-700 break-words">Problem: {row.error_message}</p>}
        </div>
        <button type="button" aria-expanded={expanded} aria-label={`${expanded ? "Hide" : "Show"} all columns for row ${row.row_index + 1}`}
          onClick={onToggle} className="inline-flex min-h-11 shrink-0 items-center gap-1 self-start rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-brand-500">
          {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}{expanded ? "Hide all columns" : "Show all columns"}
        </button>
      </div>
      {expanded && (
        <div className="mt-3 grid min-w-0 gap-3 md:grid-cols-2">
          <StoredFields title="As it was in the file" values={row.raw_data} />
          <StoredFields title="After tidying" values={row.cleaned_data} />
        </div>
      )}
    </li>
  );
}

export default function LeadImportHistory({ job }: { job: LeadImportJob }) {
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState<HistoryFilter>("all");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [requestGeneration, setRequestGeneration] = useState(0);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [result, setResult] = useState<{ key: string; data: JobRowsResponse } | null>(null);
  const [requestError, setRequestError] = useState<{ key: string; message: string } | null>(null);
  const requestKey = JSON.stringify([job.id, page, filter, search, requestGeneration]);
  const data = result?.key === requestKey ? result.data : null;
  const error = requestError?.key === requestKey ? requestError.message : null;

  useEffect(() => {
    let current = true;
    getJobRows(job.id, { page, page_size: PAGE_SIZE, filter, search })
      .then((response) => {
        if (!current) return;
        setRequestError(null);
        setResult({ key: requestKey, data: response });
      })
      .catch((cause: unknown) => {
        if (!current) return;
        setResult(null);
        setRequestError({ key: requestKey, message: cause instanceof Error ? cause.message : "Rows unavailable" });
      });
    return () => { current = false; };
  }, [job.id, page, filter, search, requestGeneration, requestKey]);

  const beginRequest = () => {
    setResult(null);
    setRequestError(null);
    setRequestGeneration((value) => value + 1);
    setExpandedId(null);
  };
  const changeFilter = (next: HistoryFilter) => {
    beginRequest();
    setFilter(next);
    setPage(0);
  };
  const submitSearch = (event: React.FormEvent) => {
    event.preventDefault();
    beginRequest();
    setSearch(searchInput.trim());
    setPage(0);
  };
  const totalPages = data ? Math.max(1, Math.ceil(data.filtered_count / PAGE_SIZE)) : 1;

  return (
    <section aria-label="Rows in this import" className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
      <h2 className="text-lg font-semibold text-slate-900">
        {job.status === "error" ? "This import stopped with a problem" : "What happened to each row"}
      </h2>
      <p className="mt-1 text-sm text-slate-700 break-all">{job.filename} · {JOB_STATUS[job.status] ?? job.status}</p>
      {job.error_message && <p className="mt-2 rounded-lg border border-red-200 bg-red-50 p-2 text-sm text-red-800 break-words">{job.error_message}</p>}
      <p className="mt-3 text-sm text-slate-600">
        This shows what happened when the file was imported. Changes made in Pipedrive since then are not shown here.
      </p>

      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <form onSubmit={submitSearch} className="flex min-w-0 flex-1 flex-wrap gap-2">
          <label className="min-w-0 flex-1 text-sm text-slate-700">
            Search these rows
            <input value={searchInput} onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Project title, city, state" className="mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500" />
          </label>
          <button type="submit" className="min-h-11 self-end rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-brand-500">Search</button>
        </form>
        <div className="flex gap-2" role="group" aria-label="Which rows to show">
          {(["all", "rejected"] as const).map((option) => (
            <button key={option} type="button" aria-pressed={filter === option} onClick={() => changeFilter(option)}
              className={`min-h-11 rounded-lg border px-3 py-2 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-brand-500 ${filter === option ? "border-brand-600 bg-brand-50 text-brand-800" : "border-slate-300 text-slate-700 hover:bg-slate-50"}`}>
              {option === "all" ? "All" : "Left out"}
            </button>
          ))}
        </div>
      </div>

      {error ? (
        <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <p>{/\b(401|403)\b/.test(error) ? "You don't have access to these rows." : "These rows could not be loaded."}</p>
          <button type="button" onClick={beginRequest} className="mt-2 min-h-11 rounded-lg border border-red-300 px-3 py-2 font-medium focus:outline-none focus:ring-2 focus:ring-brand-500">Try again</button>
        </div>
      ) : !data ? (
        <p role="status" className="mt-4 text-sm text-slate-600">Loading rows…</p>
      ) : (
        <>
          <p className="mt-4 text-sm text-slate-600">{data.summary.total} rows in this import · {data.filtered_count} shown here</p>
          {data.summary.total === 0 ? (
            <p className="mt-4 rounded-lg bg-slate-50 p-3 text-sm text-slate-600">No rows were kept for this import.</p>
          ) : data.filtered_count === 0 ? (
            <p className="mt-4 rounded-lg bg-slate-50 p-3 text-sm text-slate-600">No rows match this filter or search.</p>
          ) : data.rows.length === 0 ? (
            <p className="mt-4 rounded-lg bg-slate-50 p-3 text-sm text-slate-600">No rows on this page. Go to a previous page.</p>
          ) : (
            <ol className="mt-3 space-y-2">
              {data.rows.map((row) => (
                <StoredRow key={row.id} row={row} expanded={expandedId === row.id} onToggle={() => setExpandedId(expandedId === row.id ? null : row.id)} />
              ))}
            </ol>
          )}
          <div className="mt-4 flex items-center justify-between gap-3 text-sm text-slate-600">
            <button type="button" disabled={page === 0} onClick={() => { beginRequest(); setPage((value) => Math.max(0, value - 1)); }}
              className="min-h-11 rounded-lg border border-slate-300 px-3 py-2 disabled:cursor-not-allowed disabled:opacity-40 focus:outline-none focus:ring-2 focus:ring-brand-500">Previous</button>
            <span>Page {page + 1} of {totalPages}</span>
            <button type="button" disabled={page + 1 >= totalPages || data.rows.length === 0} onClick={() => { beginRequest(); setPage((value) => value + 1); }}
              className="min-h-11 rounded-lg border border-slate-300 px-3 py-2 disabled:cursor-not-allowed disabled:opacity-40 focus:outline-none focus:ring-2 focus:ring-brand-500">Next</button>
          </div>
        </>
      )}
    </section>
  );
}
