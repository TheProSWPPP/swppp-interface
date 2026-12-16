export type LeadImportStatus =
  | "uploaded"
  | "cleaning"
  | "ready"
  | "uploading"
  | "done"
  | "error";

/** Which upload button created a job. null/absent = created before the two buttons existed. */
export type LeadUploadKind = "bid_sheet" | "project_list";

export interface LeadImportJob {
  id: string;
  filename: string;
  kind?: LeadUploadKind | null;
  status: LeadImportStatus;
  total_rows: number | null;
  cleaned_rows: number;
  uploaded_rows: number;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface UploadResult {
  job_id: string;
  status: LeadImportStatus;
  kind?: LeadUploadKind | null;
  /** Which sheet the server read this as. "unknown" means it was passed through untouched. */
  source?: "cmd" | "bid-aggregator" | "unknown";
  /** Columns renamed onto the canonical shape (aggregator sheet only). */
  renamed?: string[];
  /** Columns the server filled in because the sheet lacks them. */
  injected?: string[];
  /** Bid invites only: rows per Lead Origin value, e.g. {"Bid Invite: BuildingConnected": 12}. */
  platforms?: Record<string, number>;
  /** Bid invites only: how many bid dates were read, were missing, or fall before the cut-off date. */
  bidDates?: { parsed: number; missing: number; beforeFloor: number };
  /** Plain-English notes about the file, e.g. rows with no readable bid date. */
  warnings?: string[];
}

export async function uploadLeadsCsv(file: File, kind?: LeadUploadKind): Promise<UploadResult> {
  const fd = new FormData();
  fd.append("file", file);
  if (kind) fd.append("kind", kind);
  const res = await fetch("/api/leads/upload", {
    method: "POST",
    credentials: "include",
    body: fd,
  });
  if (!res.ok) {
    if (res.status === 413) {
      throw new Error(
        "That file is too large to upload. Try splitting it into smaller batches (a few thousand rows each).",
      );
    }
    const text = (await res.text().catch(() => "")).trim();
    // Server error pages come back as HTML — don't dump raw markup at the user.
    const isHtml = text.startsWith("<") || /<html|<!doctype/i.test(text);
    let clean = !text || isHtml ? "" : text;
    // The server answers refusals as {"error": "..."}; show the sentence, not the JSON.
    if (clean.startsWith("{")) {
      try {
        const msg = (JSON.parse(clean) as { error?: unknown }).error;
        if (typeof msg === "string" && msg) clean = msg;
      } catch { /* not JSON after all; show it as is */ }
    }
    throw new Error(clean || `Upload failed (${res.status}). Please try again.`);
  }
  return res.json();
}

export async function getLeadImportStatus(jobId: string): Promise<LeadImportJob> {
  const res = await fetch(`/api/leads/upload/${jobId}/status`, { credentials: "include" });
  if (!res.ok) throw new Error(`Status fetch failed: ${res.status}`);
  return res.json();
}

export async function listRecentLeadImports(): Promise<LeadImportJob[]> {
  const res = await fetch("/api/leads/upload", { credentials: "include" });
  if (!res.ok) throw new Error(`Recent imports fetch failed: ${res.status}`);
  return res.json();
}

export type LeadImportRowStatus =
  | "pending"
  | "cleaned"
  | "approved"
  | "rejected"
  | "uploaded"
  | "error";

export interface LeadImportRow {
  lookup_message?: string | null;
  id: string;
  row_index: number;
  raw_data: Record<string, unknown>;
  cleaned_data: Record<string, unknown> | null;
  status: LeadImportRowStatus;
  pipedrive_lead_id: string | null;
  error_message: string | null;
  updated_at: string;
}

export interface JobRowsResponse {
  rows: LeadImportRow[];
  page: number;
  page_size: number;
  filtered_count: number;
  summary: {
    total: number;
    approved: number;
    rejected: number;
    review: number;
  };
}

export async function getJobRows(
  jobId: string,
  opts: { page?: number; page_size?: number; filter?: "all" | "review" | "rejected"; search?: string } = {},
): Promise<JobRowsResponse> {
  const params = new URLSearchParams();
  if (opts.page != null) params.set("page", String(opts.page));
  if (opts.page_size != null) params.set("page_size", String(opts.page_size));
  if (opts.filter) params.set("filter", opts.filter);
  if (opts.search) params.set("search", opts.search);
  const qs = params.toString();
  const res = await fetch(`/api/leads/upload/${jobId}/rows${qs ? "?" + qs : ""}`, { credentials: "include" });
  if (!res.ok) throw new Error(`Rows fetch failed: ${res.status}`);
  return res.json();
}

export async function patchJobRow(
  jobId: string,
  rowId: string,
  patch: { cleaned_data?: Record<string, unknown>; status?: LeadImportRowStatus },
): Promise<LeadImportRow> {
  const res = await fetch(`/api/leads/upload/${jobId}/rows/${rowId}`, {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`Patch failed: ${res.status}`);
  return res.json();
}

export async function approveJob(jobId: string,reviewed=""): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/leads/upload/${jobId}/approve`, {
    headers:{"Content-Type":"application/json"}, body:JSON.stringify({reviewed}),
    method: "POST",
    credentials: "include",
  });
  if (!res.ok) throw new Error((await res.json().catch(()=>({}))).error || `Approve failed: ${res.status}`);
  return res.json();
}

export async function deleteJob(jobId: string): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/leads/upload/${jobId}`, {
    method: "DELETE",
    credentials: "include",
  });
  if (!res.ok) throw new Error(`Delete failed: ${res.status}`);
  return res.json();
}

// "1425 / 1454" on a finished import needs a reason next to it: the gap is rows that were
// left out (rejected while cleaning or not approved), which the recorded-rows view lists.
export function notUploadedNote(job: Pick<LeadImportJob, "status" | "total_rows" | "uploaded_rows">): string | null {
  if (job.status !== "done" || job.total_rows == null) return null;
  const missing = job.total_rows - job.uploaded_rows;
  if (missing <= 0) return null;
  return `${missing.toLocaleString("en-US")} ${missing === 1 ? "row was" : "rows were"} left out and not sent to Pipedrive. Open “View recorded rows” and choose Rejected to see which.`;
}
