import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  X,
  ExternalLink,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  FileText,
  RefreshCw,
} from "lucide-react";
import type { Project } from "../data";
import { getOrderEnvironmentReview } from "../orderReview";
import {
  clearPdfDraft,
  inspectProjectDocument,
  projectDocumentPageUrl,
  projectDocumentRawUrl,
  readPdfDraft,
  saveProjectDocument,
  writePdfDraft,
  type InspectedPdfDocument,
  type PdfAcroField,
} from "../lib/projectDocumentsApi";

interface OrderDocumentModalProps {
  project: Project;
  fileName: string;
  folderLink?: string;
  onClose: () => void;
  onOrderSynced?: (updated: Project) => void;
}

const PDF_FIELD_TO_ENV_CHECK: Record<string, "waterway" | "soil" | "species" | "ms4"> = {
  waterSegment: "waterway",
  soilComposition: "soil",
  endangeredSpecies: "species",
  ms4Operator: "ms4",
};

const ORDER_SYNC_EXPECTED_KEYS: (keyof Project)[] = [
  "status",
  "plansUploaded",
  "companyName",
  "contactName",
  "phone",
  "email",
  "customerAddress",
  "projectName",
  "projectAddress",
  "soilData",
  "endangeredSpecies",
  "waterway",
  "ms4Operator",
  "county",
];

const SYNC_LOCKED_STATUSES = new Set([
  "Approved for Generation",
  "Generated",
  "Ready",
  "Complete",
  "Manual Processing",
]);

function fieldReviewReason(
  field: PdfAcroField,
  currentValue: string,
  envReasons: Record<string, string>,
): string | null {
  const trimmed = currentValue.trim();
  if (!trimmed) return "Blank field in PDF";
  if (/^\[VERIFY\b/i.test(trimmed)) return "Contains automated [VERIFY] marker — replace with confirmed value";
  if (envReasons[field.name]) return envReasons[field.name];
  return null;
}

function formatDropboxModified(iso?: string): string {
  if (!iso) return "";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export default function OrderDocumentModal({
  project,
  fileName,
  folderLink,
  onClose,
  onOrderSynced,
}: OrderDocumentModalProps) {
  const [doc, setDoc] = useState<InspectedPdfDocument | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(100);
  const [values, setValues] = useState<Record<string, string>>({});
  const [activeField, setActiveField] = useState<string | null>(null);
  const [tab, setTab] = useState<"pending" | "all">("pending");
  const [syncOrderFields, setSyncOrderFields] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<{ tone: "ok" | "warn" | "error"; text: string } | null>(null);
  const [conflictLatest, setConflictLatest] = useState<InspectedPdfDocument | null>(null);
  const [draftRestored, setDraftRestored] = useState(false);
  const [draftSavedOk, setDraftSavedOk] = useState(true);
  const [pinnedPendingNames, setPinnedPendingNames] = useState<string[]>([]);
  const [imgError, setImgError] = useState(false);
  const [imgNonce, setImgNonce] = useState(0);
  const [orderBaseline] = useState<Record<string, unknown>>(() => {
    const snap: Record<string, unknown> = {};
    for (const key of ORDER_SYNC_EXPECTED_KEYS) {
      snap[key] = project[key] ?? null;
    }
    return snap;
  });
  const orderLockedForSync = SYNC_LOCKED_STATUSES.has(String(project.status || ""));

  const envReasons = useMemo(() => {
    const review = getOrderEnvironmentReview(project);
    const map: Record<string, string> = {};
    for (const [pdfKey, envKey] of Object.entries(PDF_FIELD_TO_ENV_CHECK)) {
      const check = review.checks.find((c) => c.key === envKey);
      if (check && !check.resolved) {
        map[pdfKey] = `Order ${check.name.toLowerCase()} check: ${check.label}`;
      }
    }
    return map;
  }, [project]);

  const loadDocument = (fresh = false) => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    setConflictLatest(null);
    inspectProjectDocument(project.id, fileName, { fresh, signal: controller.signal })
      .then((inspected) => {
        setDoc(inspected);
        setPage(1);
        const baseMap = Object.fromEntries(inspected.fields.map((f) => [f.name, f.value]));
        const savedDraft = inspected.editable ? readPdfDraft(project.id, fileName, inspected.file.rev) : null;
        if (savedDraft) {
          const merged = { ...baseMap };
          let restoredAny = false;
          for (const f of inspected.fields) {
            if (f.editable && typeof savedDraft[f.name] === "string" && savedDraft[f.name] !== baseMap[f.name]) {
              merged[f.name] = savedDraft[f.name];
              restoredAny = true;
            }
          }
          setValues(merged);
          setDraftRestored(restoredAny);
        } else {
          setValues(baseMap);
          setDraftRestored(false);
        }
        const initialPending = inspected.fields
          .filter((f) => Boolean(fieldReviewReason(f, baseMap[f.name] ?? "", envReasons)))
          .map((f) => f.name);
        setPinnedPendingNames(initialPending);
        setImgError(false);
        setActiveField(initialPending[0] ?? inspected.fields[0]?.name ?? null);
        setTab(initialPending.length > 0 ? "pending" : "all");
        setLoading(false);
      })
      .catch((err) => {
        if (err?.name === "AbortError") return;
        setLoadError(err instanceof Error ? err.message : "Could not load Dropbox PDF");
        setLoading(false);
      });
    return () => controller.abort();
  };

  useEffect(() => loadDocument(false), [project.id, fileName]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  const changedFields = useMemo(() => {
    if (!doc) return {} as Record<string, string>;
    const diff: Record<string, string> = {};
    for (const f of doc.fields) {
      if (!f.editable) continue;
      const cur = values[f.name] ?? "";
      if (cur !== f.value) diff[f.name] = cur;
    }
    return diff;
  }, [doc, values]);

  const changedCount = Object.keys(changedFields).length;

  useEffect(() => {
    if (!doc || !doc.editable) return;
    setDraftSavedOk(writePdfDraft(project.id, fileName, doc.file.rev, changedFields));
  }, [project.id, fileName, doc, changedFields]);

  // Keep fields that started pending mounted while typing so focus is never lost mid-keystroke.
  const pendingFields = useMemo(() => {
    if (!doc) return [] as PdfAcroField[];
    const pinnedSet = new Set(pinnedPendingNames);
    return doc.fields.filter(
      (f) => pinnedSet.has(f.name) || Boolean(fieldReviewReason(f, values[f.name] ?? "", envReasons)),
    );
  }, [doc, values, envReasons, pinnedPendingNames]);

  const unresolvedPendingCount = useMemo(() => {
    if (!doc) return 0;
    return doc.fields.filter((f) => Boolean(fieldReviewReason(f, values[f.name] ?? "", envReasons))).length;
  }, [doc, values, envReasons]);

  const handleFieldChange = (name: string, nextVal: string) => {
    if (saving) return;
    setValues((prev) => ({ ...prev, [name]: nextVal }));
    setSaveNotice(null);
  };

  const handleSave = async () => {
    if (!doc || !doc.editable || saving || changedCount === 0) return;
    setSaving(true);
    setSaveNotice(null);
    setConflictLatest(null);
    try {
      const wantSync = syncOrderFields && !orderLockedForSync;
      const res = await saveProjectDocument(project.id, {
        file: doc.file.name,
        baseRev: doc.file.rev,
        fields: changedFields,
        syncOrderFields: wantSync,
        ...(wantSync ? { orderExpectedValues: orderBaseline } : {}),
      });
      if (res.conflict && res.latest) {
        setConflictLatest(res.latest);
        setSaveNotice({
          tone: "warn",
          text: res.error || "This PDF changed in Dropbox while you were editing. Your local edits are preserved.",
        });
        return;
      }
      if (res.savedToDropbox && res.file && res.fields) {
        clearPdfDraft(project.id, fileName, doc.file.rev);
        const nextValues = Object.fromEntries(res.fields.map((f) => [f.name, f.value]));
        setDoc({ ...doc, file: res.file, fields: res.fields });
        setValues(nextValues);
        setPinnedPendingNames(
          res.fields.filter((f) => Boolean(fieldReviewReason(f, nextValues[f.name] ?? "", envReasons))).map((f) => f.name),
        );
        setImgError(false);
        setDraftRestored(false);
        const orderMsg = res.orderSync?.attempted
          ? res.orderSync.ok
            ? ` Also updated ${res.orderSync.updatedFields?.length || 0} order field(s).`
            : ` Note: Dropbox saved, but order sync failed (${res.orderSync.error || "conflict"}).`
          : "";
        if (res.orderSync?.ok && res.orderSync.project && onOrderSynced) {
          onOrderSynced(res.orderSync.project);
        }
        setSaveNotice({
          tone: res.orderSync?.attempted && !res.orderSync.ok ? "warn" : "ok",
          text: `Saved ${res.appliedFields?.length || changedCount} field(s) to Dropbox (rev ${res.file.rev.slice(0, 8)}).${orderMsg}`,
        });
      } else if (res.noChanges) {
        setSaveNotice({ tone: "ok", text: "No changes to save." });
      }
    } catch (err) {
      setSaveNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to save PDF to Dropbox. Your draft is preserved.",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleReapplyAfterConflict = () => {
    if (!conflictLatest || !doc) return;
    const oldChanges = { ...changedFields };
    clearPdfDraft(project.id, fileName, doc.file.rev);
    const merged: Record<string, string> = Object.fromEntries(conflictLatest.fields.map((f) => [f.name, f.value]));
    for (const [k, v] of Object.entries(oldChanges)) {
      const target = conflictLatest.fields.find((f) => f.name === k);
      if (target?.editable) merged[k] = v;
    }
    setDoc(conflictLatest);
    setValues(merged);
    setPinnedPendingNames(
      conflictLatest.fields.filter((f) => Boolean(fieldReviewReason(f, merged[f.name] ?? "", envReasons))).map((f) => f.name),
    );
    setConflictLatest(null);
    setSaveNotice({
      tone: "warn",
      text: "Loaded latest Dropbox revision with your edits reapplied. Review and click Save to Dropbox.",
    });
  };

  const pageFields = useMemo(() => {
    if (!doc) return [] as PdfAcroField[];
    return doc.fields.filter((f) => f.pageIndex === page - 1);
  }, [doc, page]);

  const sidebarFields = tab === "pending" ? pendingFields : (doc?.fields ?? []);

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 sm:p-5 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={`Document viewer: ${fileName}`}
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div className="flex h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <FileText className="h-4 w-4 shrink-0 text-brand-600" />
            <h3 className="truncate text-sm font-bold text-slate-900" title={fileName}>{fileName}</h3>
            {doc && formatDropboxModified(doc.file.serverModified) && (
              <span
                className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-500"
                title={`Dropbox revision ${doc.file.rev}`}
              >
                Updated {formatDropboxModified(doc.file.serverModified)}
              </span>
            )}
            {doc && (
              <span
                title={`Dropbox revision ${doc.file.rev}`}
                className={
                  doc.editable
                    ? "rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700"
                    : "rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600"
                }
              >
                {doc.editable ? "Editable Job Order PDF" : "Read-only Preview"}
              </span>
            )}
            {changedCount > 0 && (
              <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                {draftSavedOk ? `Draft saved locally (${changedCount})` : `Unsaved edits (${changedCount})`}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => loadDocument(true)}
              disabled={loading || saving}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              title="Reload latest bytes from Dropbox"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Reload
            </button>
            <a
              href={projectDocumentRawUrl(project.id, fileName)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              Raw PDF <ExternalLink className="h-3 w-3" />
            </a>
            {folderLink && (
              <a
                href={folderLink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-brand-700 hover:bg-brand-50"
              >
                Dropbox Folder <ExternalLink className="h-3 w-3" />
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              aria-label="Close document preview"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 disabled:opacity-40"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        {loading ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-slate-500">
            <Loader2 className="h-7 w-7 animate-spin text-brand-600" />
            <p className="text-sm font-medium">Loading live PDF from Dropbox...</p>
          </div>
        ) : loadError || !doc ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <AlertTriangle className="h-8 w-8 text-amber-500" />
            <p className="text-sm font-semibold text-slate-900">Couldn't load document preview</p>
            <p className="max-w-md text-xs text-slate-600">{loadError || "Unknown error"}</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => loadDocument(true)}
                className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
              >
                Retry
              </button>
              {folderLink && (
                <a
                  href={folderLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Open in Dropbox
                </a>
              )}
            </div>
          </div>
        ) : (
          <div
            className={`grid min-h-0 flex-1 grid-cols-1 ${
              doc.hasAcroForm ? "lg:grid-cols-[minmax(0,1.45fr)_360px]" : ""
            }`}
          >
            {/* Left pane: Actual rendered PDF canvas with real AcroForm overlays */}
            <div
              className={`flex min-h-0 flex-col bg-slate-100 ${
                doc.hasAcroForm ? "border-b border-slate-200 lg:border-b-0 lg:border-r" : ""
              }`}
            >
              <div className="flex items-center justify-between border-b border-slate-200 bg-white/90 px-3 py-2 text-xs text-slate-600">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                    aria-label="Previous page"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <span className="px-1 font-medium">
                    Page {page} of {doc.pageCount}
                  </span>
                  <button
                    type="button"
                    disabled={page >= doc.pageCount}
                    onClick={() => setPage((p) => Math.min(doc.pageCount, p + 1))}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                    aria-label="Next page"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={zoom <= 80}
                    onClick={() => setZoom((z) => Math.max(80, z - 20))}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                    aria-label="Zoom out"
                  >
                    <ZoomOut className="h-3.5 w-3.5" />
                  </button>
                  <span className="w-10 text-center font-mono text-[11px]">{zoom}%</span>
                  <button
                    type="button"
                    disabled={zoom >= 160}
                    onClick={() => setZoom((z) => Math.min(160, z + 20))}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                    aria-label="Zoom in"
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-auto p-4">
                <div
                  className="relative mx-auto bg-white shadow-lg ring-1 ring-slate-300/70"
                  style={{
                    width: `${zoom}%`,
                    maxWidth: zoom === 100 ? (doc.hasAcroForm ? "680px" : "820px") : "none",
                  }}
                >
                  {imgError ? (
                    <div className="flex flex-col items-center justify-center gap-2 py-24 text-center text-xs text-slate-600">
                      <AlertTriangle className="h-6 w-6 text-amber-500" />
                      <p className="font-medium text-slate-800">Could not render page {page} image.</p>
                      <button
                        type="button"
                        onClick={() => {
                          setImgError(false);
                          setImgNonce((n) => n + 1);
                        }}
                        className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-semibold text-brand-700 hover:bg-brand-50"
                      >
                        Retry page render
                      </button>
                    </div>
                  ) : (
                    <img
                      src={`${projectDocumentPageUrl(project.id, doc.file.name, page, doc.file.rev)}${imgNonce ? `&r=${imgNonce}` : ""}`}
                      alt={`${doc.file.name} page ${page}`}
                      className="block h-auto w-full select-none"
                      draggable={false}
                      onError={() => setImgError(true)}
                    />
                  )}
                  {/* Exact AcroForm overlays — shows ONLY real PDF text, never synthetic tags */}
                  {doc.editable && !imgError &&
                    pageFields.map((f) => {
                      const val = values[f.name] ?? "";
                      const needsReview = Boolean(fieldReviewReason(f, val, envReasons));
                      const isEdited = f.editable && val !== f.value;
                      const isActive = activeField === f.name;
                      if (!f.editable) return null;
                      const sharedClass = [
                        "absolute box-border min-h-0 min-w-0 rounded-[2px] px-1 py-0 text-[10px] text-slate-950 transition-colors focus:outline-none",
                        f.multiline ? "leading-tight" : "leading-none",
                        isActive
                          ? "z-20 border border-brand-600 bg-white shadow-sm ring-1 ring-brand-500/35"
                          : isEdited
                            ? "z-10 border border-emerald-500 bg-emerald-50"
                            : needsReview
                              ? "z-10 border border-dashed border-amber-500 bg-amber-50/45 text-transparent hover:bg-white hover:text-slate-950"
                              : "border border-transparent bg-transparent text-transparent hover:border-brand-400/70 hover:bg-white hover:text-slate-950",
                      ].join(" ");
                      const style = {
                        left: `${f.leftPct}%`,
                        top: `${f.topPct}%`,
                        width: `${f.widthPct}%`,
                        height: `${f.heightPct}%`,
                        minHeight: 0,
                        minWidth: 0,
                      };
                      return f.multiline ? (
                        <textarea
                          key={f.name}
                          aria-label={f.label}
                          value={val}
                          disabled={saving}
                          onFocus={() => setActiveField(f.name)}
                          onChange={(e) => handleFieldChange(f.name, e.target.value)}
                          style={style}
                          className={`${sharedClass} resize-none`}
                        />
                      ) : (
                        <input
                          key={f.name}
                          type="text"
                          aria-label={f.label}
                          value={val}
                          disabled={saving}
                          onFocus={() => setActiveField(f.name)}
                          onChange={(e) => handleFieldChange(f.name, e.target.value)}
                          style={style}
                          className={sharedClass}
                        />
                      );
                    })}
                </div>
              </div>
            </div>

            {/* Right sidebar: shown only for editable AcroForm PDFs */}
            {doc.hasAcroForm && (
            <div className="flex min-h-0 flex-col bg-white">
                <>
                  <div className="border-b border-slate-200 px-4 py-3 space-y-2">
                    <div className="grid grid-cols-2 gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1">
                      <button
                        type="button"
                        onClick={() => setTab("pending")}
                        className={`rounded-md py-1.5 text-xs font-semibold transition-colors ${
                          tab === "pending" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        Pending ({unresolvedPendingCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => setTab("all")}
                        className={`rounded-md py-1.5 text-xs font-semibold transition-colors ${
                          tab === "all" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        All Fields ({doc.fields.length})
                      </button>
                    </div>
                    {draftRestored && (
                      <p className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                        Restored your unsaved local draft for this revision.
                      </p>
                    )}
                  </div>

                  <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-4 py-3">
                    {sidebarFields.length === 0 ? (
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-emerald-800 flex items-center gap-2">
                        <CheckCircle2 className="h-4 w-4 shrink-0" />
                        No pending fields flagged on this PDF.
                      </div>
                    ) : (
                      sidebarFields.map((f) => {
                        const val = values[f.name] ?? "";
                        const reason = fieldReviewReason(f, val, envReasons);
                        const isEdited = f.editable && val !== f.value;
                        const isActive = activeField === f.name;
                        return (
                          <div
                            key={f.name}
                            className={`rounded-xl border p-2.5 transition-colors ${
                              isActive
                                ? "border-brand-500 bg-brand-50/30 ring-1 ring-brand-500/20"
                                : reason
                                  ? "border-amber-200 bg-amber-50/30"
                                  : "border-slate-200 bg-slate-50/60"
                            }`}
                          >
                            <div className="mb-1 flex items-center justify-between gap-2">
                              <label htmlFor={`pdf-field-${f.name}`} className="text-xs font-semibold text-slate-800">
                                {f.label}
                              </label>
                              {isEdited ? (
                                <span className="rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                                  Edited
                                </span>
                              ) : reason ? (
                                <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                  Pending
                                </span>
                              ) : f.richText ? (
                                <span className="rounded-full bg-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                                  Rich text (Dropbox)
                                </span>
                              ) : null}
                            </div>
                            {reason && <p className="mb-1.5 text-[11px] text-amber-800">{reason}</p>}
                            {f.multiline ? (
                              <textarea
                                id={`pdf-field-${f.name}`}
                                rows={2}
                                value={val}
                                disabled={!f.editable || saving}
                                onFocus={() => {
                                  setActiveField(f.name);
                                  setPage(f.pageIndex + 1);
                                }}
                                onChange={(e) => handleFieldChange(f.name, e.target.value)}
                                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-brand-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500"
                              />
                            ) : (
                              <input
                                id={`pdf-field-${f.name}`}
                                type="text"
                                value={val}
                                disabled={!f.editable || saving}
                                onFocus={() => {
                                  setActiveField(f.name);
                                  setPage(f.pageIndex + 1);
                                }}
                                onChange={(e) => handleFieldChange(f.name, e.target.value)}
                                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-brand-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500"
                              />
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>

                  {doc.editable && (
                    <div className="space-y-2.5 border-t border-slate-200 bg-slate-50 px-4 py-3">
                      {orderLockedForSync ? (
                        <p className="text-[11px] text-slate-500">
                          PDF-only save · order is already {project.status}
                        </p>
                      ) : (
                        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={syncOrderFields}
                            disabled={saving}
                            onChange={(e) => setSyncOrderFields(e.target.checked)}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-brand-600 disabled:opacity-50"
                          />
                          Also update matching order fields
                        </label>
                      )}
                      {saveNotice && (
                        <div
                          role="status"
                          className={`rounded-lg border px-2.5 py-2 text-xs ${
                            saveNotice.tone === "ok"
                              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                              : saveNotice.tone === "warn"
                                ? "border-amber-200 bg-amber-50 text-amber-900"
                                : "border-red-200 bg-red-50 text-red-800"
                          }`}
                        >
                          {saveNotice.text}
                          {conflictLatest && (
                            <button
                              type="button"
                              onClick={handleReapplyAfterConflict}
                              className="mt-1.5 block font-semibold underline"
                            >
                              Reapply my edits to latest revision ({conflictLatest.file.rev.slice(0, 8)})
                            </button>
                          )}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleSave()}
                        disabled={saving || changedCount === 0}
                        className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-600 px-3 py-2 text-xs font-semibold text-white shadow-sm hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {saving ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving to Dropbox...
                          </>
                        ) : (
                          `Save to Dropbox${changedCount > 0 ? ` (${changedCount})` : ""}`
                        )}
                      </button>
                    </div>
                  )}
                </>
            </div>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalContent, document.body) : modalContent;
}
