import type { Project } from "../data";

export interface ProjectDropboxFile {
  id: string;
  name: string;
  rev: string;
  size: number;
  serverModified: string;
  documentKey: string;
  editableCandidate: boolean;
}

export interface PdfAcroField {
  name: string;
  label: string;
  value: string;
  reviewTextRemoved?: boolean;
  multiline: boolean;
  readOnly: boolean;
  richText: boolean;
  editable: boolean;
  pageIndex: number;
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
}

export interface InspectedPdfDocument {
  file: {
    id: string;
    name: string;
    pathDisplay?: string;
    rev: string;
    size: number;
    serverModified: string;
    documentKey: string;
  };
  pageCount: number;
  hasAcroForm: boolean;
  editable: boolean;
  fields: PdfAcroField[];
}

export interface SavePdfResult {
  ok?: boolean;
  savedToDropbox?: boolean;
  noChanges?: boolean;
  conflict?: boolean;
  error?: string;
  appliedFields?: string[];
  file?: InspectedPdfDocument["file"];
  fields?: PdfAcroField[];
  latest?: InspectedPdfDocument;
  orderSync?: {
    attempted: boolean;
    invalidatedVerification?: boolean;
    ok: boolean;
    updatedFields?: string[];
    error?: string;
    project?: Project;
  };
}

export class MissingDropboxFolder extends Error {}

export async function listProjectDocuments(
  projectId: string,
  signal?: AbortSignal,
): Promise<{ configured: boolean; folderPath?: string | null; folderUrl?: string | null; restricted?: boolean; files: ProjectDropboxFile[] }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/documents`, {
    credentials: "include",
    signal,
  });
  const data = await res.json();
  if (res.status === 404 && data.code === "folder_not_found") throw new MissingDropboxFolder();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export async function inspectProjectDocument(
  projectId: string,
  fileName: string,
  { fresh = false, signal }: { fresh?: boolean; signal?: AbortSignal } = {},
): Promise<InspectedPdfDocument> {
  const qs = new URLSearchParams({ file: fileName });
  if (fresh) qs.set("fresh", "1");
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/documents/inspect?${qs.toString()}`, {
    credentials: "include",
    signal,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export function projectDocumentPageUrl(projectId: string, fileName: string, page: number, rev: string): string {
  const qs = new URLSearchParams({ file: fileName, page: String(page), rev, preview: "3" });
  return `/api/projects/${encodeURIComponent(projectId)}/documents/page?${qs.toString()}`;
}

export function projectDocumentRawUrl(projectId: string, fileName: string, rev: string): string {
  const qs = new URLSearchParams({ file: fileName, rev, copy: "clean" });
  return `/api/projects/${encodeURIComponent(projectId)}/documents/raw?${qs.toString()}`;
}

export async function saveProjectDocument(
  projectId: string,
  payload: {
    file: string;
    fileId: string;
    syncOnly?: boolean;
    baseRev: string;
    fields: Record<string, string>;
    syncOrderFields?: boolean;
    orderExpectedValues?: Record<string, unknown>;
  },
): Promise<SavePdfResult> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/documents/save`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as SavePdfResult;
  if (res.status === 409 && data.conflict) {
    return { ...data, ok: false, conflict: true };
  }
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function draftKey(projectId: string, fileName: string, rev: string): string {
  return `swppp.pdfDraft:${projectId}:${fileName}:${rev}`;
}

export function readPdfDraft(projectId: string, fileName: string, rev: string): Record<string, string> | null {
  try {
    const raw = window.localStorage?.getItem(draftKey(projectId, fileName, rev));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function writePdfDraft(projectId: string, fileName: string, rev: string, values: Record<string, string>): boolean {
  try {
    if (Object.keys(values).length === 0) {
      window.localStorage?.removeItem(draftKey(projectId, fileName, rev));
    } else {
      window.localStorage?.setItem(draftKey(projectId, fileName, rev), JSON.stringify(values));
    }
    return true;
  } catch {
    return false;
  }
}

export function clearPdfDraft(projectId: string, fileName: string, rev: string): void {
  try {
    window.localStorage?.removeItem(draftKey(projectId, fileName, rev));
  } catch {
    // Ignore
  }
}
