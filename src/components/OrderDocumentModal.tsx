import { documentValue, JOB_ORDER_TO_PROJECT_FIELD } from "../../lib/documentValues.js";
import "./order-document-modal.css";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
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
  navigationGuard: RefObject<null | (() => boolean)>;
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
  "folderLink",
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
  if (!trimmed) return "This field is empty in the PDF.";
  if (field.reviewTextRemoved && currentValue === field.value) {
    return field.name === "ms4Operator" ? "Confirm the operator for this site." : "Confirm this value for the site.";
  }
  if (/^\[VERIFY\b/i.test(trimmed)) return "Enter the value without staff instructions.";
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
  onClose, navigationGuard,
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
  const [layout, setLayout] = useState<"split" | "page" | "fields">("split");
  const [syncOrderFields, setSyncOrderFields] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<{ tone: "ok" | "warn" | "error"; text: string } | null>(null);
  const [conflictLatest, setConflictLatest] = useState<InspectedPdfDocument | null>(null);
  const [draftRestored, setDraftRestored] = useState(false);
  const [draftSavedOk, setDraftSavedOk] = useState(true);
  const [pinnedPendingNames, setPinnedPendingNames] = useState<string[]>([]);
  const [imgError, setImgError] = useState(false);
  const [imgNonce, setImgNonce] = useState(0);
  const [shownPage, setShownPage] = useState("");
  const pages = useRef<HTMLDivElement>(null);
  const nextPage = useRef<HTMLImageElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const [unsynced, setUnsynced] = useState<Record<string,string> | null>(null);
  const [choices, setChoices] = useState<Record<string, "mine" | "latest">>({});
  const [orderBaseline, setOrderBaseline] = useState<Record<string, unknown>>(() => {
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
        map[pdfKey] = `${check.name} · ${check.label}`;
      }
    }
    return map;
  }, [project]);

  const loadDocument = (fresh = false) => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    setConflictLatest(null);
    setSaveNotice(null);
    inspectProjectDocument(project.id, fileName, { fresh, signal: controller.signal })
      .then((inspected) => {
        setDoc(inspected);
        setPage(1);
        setLayout("split");
        const baseMap = Object.fromEntries(inspected.fields.map((f) => [f.name, f.value]));
        const savedDraft = inspected.editable ? readPdfDraft(project.id, fileName, inspected.file.rev) : null;
        if (savedDraft) {
          const merged = { ...baseMap };
          let restoredAny = false;
          for (const f of inspected.fields) {
            if (f.editable && typeof savedDraft[f.name] === "string" && savedDraft[f.name] !== baseMap[f.name]) {
              const text = savedDraft[f.name];
              const value = ["ms4Operator","waterSegment","endangeredSpecies"].includes(f.name) ? documentValue(text) : text;
              merged[f.name] = value;
              if (value !== baseMap[f.name]) restoredAny = true;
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
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.current?.focus({preventScroll:true});
    return () => {
      document.body.style.overflow = overflow;
      previous?.focus({preventScroll:true});
    };
  }, []);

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

  // Preview-only cleanup is never a dirty edit, even when saving another field.
  // An explicit choice applies only to the current revision, never to a restored draft.
  const hasStaffNotes = doc?.fields.some(f => f.reviewTextRemoved);
  const changedCount = Object.keys(changedFields).length;
  const cleanupOnly = Boolean(hasStaffNotes && !changedCount && doc?.editable);
  const canLeave = () => {
    if (saving) return false;
    if (unsynced) return confirm("Dropbox is saved but the order is still different. Leave without syncing the order?");
    return !changedCount || draftSavedOk || confirm("Local storage is unavailable. Leave and lose these PDF edits?");
  };
  const close = () => { if (canLeave()) onClose(); };
  useEffect(() => {
    navigationGuard.current = canLeave;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); close(); return; }
      if ((event.key === "ArrowRight" || event.key === "ArrowLeft") && zoom <= 100 &&
        !(event.target as HTMLElement).matches?.("input,textarea")) {
        goToPage(page + (event.key === "ArrowRight" ? 1 : -1));
        return;
      }
      if (event.key !== "Tab" || !dialog.current) return;
      const items = [...dialog.current.querySelectorAll<HTMLElement>("button:not(:disabled), a[href], input:not(:disabled), textarea:not(:disabled), [tabindex='0']")]
        .filter(el => el.tabIndex >= 0 && el.getClientRects().length);
      const first = items[0], last = items.at(-1);
      if (!items.includes(document.activeElement as HTMLElement) || document.activeElement === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (saving || unsynced || (changedCount && !draftSavedOk)) { e.preventDefault(); e.returnValue = ""; }
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      navigationGuard.current = null;
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("beforeunload", beforeUnload);
    };
  });
  const goToPage = (next: number) => {
    if (!doc || !Number.isInteger(next) || next < 1 || next > doc.pageCount || next === page) return;
    setPage(next);
    setImgError(false);
    pages.current?.scrollTo({ top: 0 });
  };
  const reveal = (name: string) => {
    requestAnimationFrame(() => {
      const field = dialog.current?.querySelector<HTMLElement>('[data-pdf-field="' + CSS.escape(name) + '"]');
      const panel = field?.closest(".pdf-scroll");
      if (!panel || !field) return;
      const box = field.getBoundingClientRect(), view = panel.getBoundingClientRect();
      if (box.top < view.top + 20 || box.bottom > view.bottom - 42 || box.left < view.left || box.right > view.right) {
        field.scrollIntoView({block:"center",inline:"center"});
      }
    });
  };
  const selectField = (field: PdfAcroField) => {
    setActiveField(field.name);
    setPage(field.pageIndex + 1);
    reveal(field.name);
  };
  const compare = conflictLatest ? Object.entries(changedFields).flatMap(([name,mine]) => {
    const latest = conflictLatest.fields.find(f => f.name === name);
    const old = doc?.fields.find(f => f.name === name);
    if (latest?.editable && (latest.value === old?.value || latest.value === mine)) return [];
    return [{ name, label: old?.label || name, mine, latest }];
  }) : [];
  const locked = Boolean(saving || unsynced || conflictLatest);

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
    if (locked) return;
    setValues((prev) => ({ ...prev, [name]: nextVal }));
    setSaveNotice(null);
  };

  const handleSave = async (retry = false) => {
    if (!doc || !doc.editable || saving || conflictLatest || (retry ? !unsynced : (!changedCount && !cleanupOnly) || unsynced)) return;
    const clean = !retry && cleanupOnly;
    if (clean && !confirm("Remove staff notes from this Dropbox PDF? The order record will stay unchanged.")) return;
    setSaving(true);
    setSaveNotice(null);
    setConflictLatest(null);
    try {
      const fields = retry && unsynced ? unsynced : clean
        ? Object.fromEntries(doc.fields.filter(f => f.reviewTextRemoved).map(f => [f.name, f.value]))
        : changedFields;
      const wantSync = !clean && (retry || syncOrderFields) && !orderLockedForSync;
      let expected = orderBaseline;
      if (retry) {
        if (!wantSync) throw Error("The order is locked. Reopen for review to change it.");
        const r = await fetch('/api/projects/' + encodeURIComponent(project.id), {cache:'no-store'});
        if (!r.ok) throw Error("Could not check the current order. Try again.");
        const latest = await r.json() as Project;
        if (latest.status !== orderBaseline.status || latest.folderLink !== orderBaseline.folderLink)
          throw Error("The order status or folder changed. Reopen the order.");
        const changes = Object.entries(fields).map(([name,value]) => {
          const key = JOB_ORDER_TO_PROJECT_FIELD[name] as keyof Project;
          return (doc.fields.find(f=>f.name===name)?.label || name) + ": " + (latest[key] || "(blank)") + " → " + (value || "(blank)");
        });
        if (!confirm("Update only the order using these saved PDF values?\n\n" + changes.join("\n"))) return;
        expected = Object.fromEntries(ORDER_SYNC_EXPECTED_KEYS.map(key => [key, latest[key] ?? null]));
      }
      const res = await saveProjectDocument(project.id, {
        file: doc.file.name,
        fileId: doc.file.id,
        baseRev: doc.file.rev,
        syncOnly: retry,
        fields,
        syncOrderFields: wantSync,
        ...(wantSync ? { orderExpectedValues: expected } : {}),
      });
      if (res.conflict && res.latest) {
        if (retry) throw Error("The PDF changed again. Reopen the document and review the current values.");
        setChoices({});
        setConflictLatest(res.latest);
        setSaveNotice({
          tone: "warn",
          text: res.error || "This PDF changed in Dropbox while you were editing. Your edits are kept.",
        });
        return;
      }
      if ((retry || res.savedToDropbox) && res.file && res.fields) {
        clearPdfDraft(project.id, fileName, doc.file.rev);
        const nextValues = Object.fromEntries(res.fields.map((f) => [f.name, f.value]));
        setDoc({ ...doc, file: res.file, fields: res.fields });
        setValues(nextValues);
        setPinnedPendingNames(
          res.fields.filter((f) => Boolean(fieldReviewReason(f, nextValues[f.name] ?? "", envReasons))).map((f) => f.name),
        );
        setImgError(false);
        setDraftRestored(false);
        if (res.orderSync?.attempted && !res.orderSync.ok) {
          const remaining = Object.fromEntries(Object.keys(fields)
            .filter(name => Object.hasOwn(JOB_ORDER_TO_PROJECT_FIELD, name))
            .map(name => [name,nextValues[name]]));
          setUnsynced(remaining);
          setSaveNotice({tone:"warn",text:"Dropbox saved. The order was not updated. " + (res.orderSync.error || "Check the latest values.")});
          return;
        }
        setUnsynced(null);
        const updated = res.orderSync?.project;
        if (updated && res.orderSync?.ok) {
          // Advance only our own successful writes. Other concurrent edits still need review.
          const keys = [...(res.orderSync.updatedFields || []), ...(res.orderSync.invalidatedVerification ? ["plansUploaded"] : [])];
          setOrderBaseline(old => ({ ...old, ...Object.fromEntries(keys.map(k => [k, updated[k as keyof Project] ?? null])) }));
          onOrderSynced?.(updated);
        }
        setSaveNotice({tone:"ok",text: updated
          ? "PDF and matching order fields saved." + (res.orderSync?.invalidatedVerification ? " Verify the civil plans again." : "")
          : "Saved to Dropbox. The order was not changed."});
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
    if (compare.some(c => !choices[c.name])) return;
    const oldChanges = { ...changedFields };
    clearPdfDraft(project.id, fileName, doc.file.rev);
    const merged: Record<string, string> = Object.fromEntries(conflictLatest.fields.map((f) => [f.name, f.value]));
    for (const [k, v] of Object.entries(oldChanges)) {
      const target = conflictLatest.fields.find((f) => f.name === k);
      if (target?.editable && choices[k] !== "latest") merged[k] = v;
    }
    setDoc(conflictLatest);
    setImgError(false);
    setPage(1);
    setValues(merged);
    setPinnedPendingNames(
      conflictLatest.fields.filter((f) => Object.hasOwn(oldChanges, f.name) || Boolean(fieldReviewReason(f, merged[f.name] ?? "", envReasons))).map((f) => f.name),
    );
    setConflictLatest(null);
    setSaveNotice({
      tone: "warn",
      text: "Your choices are in. Check them, then save to Dropbox.",
    });
  };

  const pageFields = useMemo(() => {
    if (!doc) return [] as PdfAcroField[];
    return doc.fields.filter((f) => f.pageIndex === page - 1);
  }, [doc, page]);

  const pageUrl = doc ? `${projectDocumentPageUrl(project.id, doc.file.name, page, doc.file.rev)}${imgNonce ? `&r=${imgNonce}` : ""}` : "";
  const pageLoading = !imgError && shownPage !== pageUrl;

  const sidebarFields = tab === "pending" ? pendingFields : (doc?.fields ?? []);

  const modalContent = (
    <div
      ref={dialog} tabIndex={-1}
      className="order-pdf fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 sm:p-5 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={`Document viewer: ${fileName}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="pdf-window flex h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap lg:flex-nowrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <FileText className="h-5 w-5 shrink-0 text-brand-600" />
            <div className="min-w-0">
              <h3 className="truncate text-sm font-bold text-slate-900" title={fileName}>{fileName}</h3>
              {doc && <div className="pdf-meta flex flex-wrap items-center gap-x-2 text-xs text-slate-600 mt-0.5" title={`Dropbox revision ${doc.file.rev}`}>
                <span className="font-semibold text-brand-700">{doc.editable ? "You can edit this PDF" : "View only"}</span>
                {formatDropboxModified(doc.file.serverModified) && <span className={changedCount ? "hidden sm:inline" : ""}>Updated {formatDropboxModified(doc.file.serverModified)}</span>}
                {changedCount > 0 && <span className="text-amber-800">
                  {changedCount === 1 ? "1 edit" : `${changedCount} edits`} not in Dropbox yet
                </span>}
              </div>}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => loadDocument(true)}
              disabled={loading || locked || changedCount > 0}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              title="Get the latest version from Dropbox"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Reload
            </button>
            {doc && !loading && !loadError && <a
              href={projectDocumentRawUrl(project.id, fileName, doc.file.rev)}
              title="Open the saved PDF without staff flags. Unsaved edits are excluded."
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              {hasStaffNotes ? "Clean PDF" : "Open PDF"} <ExternalLink className="h-3 w-3" />
            </a>}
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
              onClick={close}
              disabled={saving}
              aria-label="Close document preview"
              className="inline-flex items-center justify-center rounded-lg p-1.5 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900 disabled:opacity-40"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {hasStaffNotes && !loading && !loadError && (
          <p role="status" className="pdf-clean-note">
            {doc?.editable
              ? "This PDF has staff notes in it. “Clean PDF” opens a copy without them. Saving here removes them from the Dropbox file."
              : "This PDF has staff notes in it. “Clean PDF” opens a copy without them."}
          </p>
        )}
        {doc?.editable && !loading && !loadError && (
          <div className="pdf-layout" role="group" aria-label="PDF layout">
            {(["page", "split", "fields"] as const).map(mode =>
              <button type="button" key={mode} aria-pressed={layout === mode}
                onClick={() => { setLayout(mode); if (mode !== "fields" && activeField) reveal(activeField); }}>
                {mode === "page" ? "PDF" : mode === "split" ? "Split view" : "Fields"}
              </button>)}
          </div>
        )}
        {/* Body */}
        {loading ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-slate-500">
            <Loader2 className="h-7 w-7 animate-spin text-brand-600" />
            <p className="text-sm font-medium">Opening the PDF from Dropbox…</p>
          </div>
        ) : loadError || !doc ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <AlertTriangle className="h-8 w-8 text-amber-500" />
            <p className="text-sm font-semibold text-slate-900">This PDF could not be opened</p>
            <p className="max-w-md text-xs text-slate-600">{!loadError || /^HTTP \d+$|fetch/i.test(loadError) ? "Dropbox did not answer. Try again, or open the file in Dropbox." : loadError}</p>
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
            data-layout={doc.editable ? layout : "page"}
            className={`pdf-panes grid min-h-0 flex-1 grid-cols-1 ${
              doc.editable ? "lg:grid-cols-[minmax(0,1.45fr)_360px]" : ""
            }`}
          >
            {/* Left pane: Actual rendered PDF canvas with real AcroForm overlays */}
            <div
              className={`flex min-h-0 flex-col bg-slate-100 ${
                doc.editable ? "border-b border-slate-200 lg:border-b-0 lg:border-r" : ""
              }`}
            >
              <div className="pdf-toolbar flex items-center justify-between border-b border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => goToPage(page - 1)}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                    aria-label="Previous page" hidden={doc.pageCount === 1}
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <span className="px-1 font-medium">
                    {doc.pageCount === 1 ? "1 page" : <>Page <input
                      key={page} type="text" inputMode="numeric" aria-label="Go to page" defaultValue={page}
                      onFocus={(e) => e.target.select()}
                      onKeyDown={(e) => { if (e.key === "Enter") goToPage(Number(e.currentTarget.value)); }}
                      onBlur={(e) => { goToPage(Number(e.target.value)); e.target.value = String(page); }}
                    /> of {doc.pageCount}</>}
                  </span>
                  <button
                    type="button"
                    disabled={page >= doc.pageCount}
                    onClick={() => goToPage(page + 1)}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                    aria-label="Next page" hidden={doc.pageCount === 1}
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
                  <button type="button" aria-label="Reset zoom" onClick={() => setZoom(100)}
                    className="w-11 text-center font-mono text-xs">{zoom}%</button>
                  <button
                    type="button"
                    disabled={zoom >= 300}
                    onClick={() => setZoom((z) => Math.min(300, z + 20))}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                    aria-label="Zoom in"
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div ref={pages} tabIndex={0} role="region" aria-label="PDF page" className="pdf-scroll min-h-0 flex-1 overflow-auto p-4">
                <div
                  className="relative mx-auto bg-white shadow-lg ring-1 ring-slate-300/70"
                  style={{
                    width: `${zoom}%`,
                    maxWidth: `${(doc.editable ? 680 : 820) * zoom / 100}px`,
                  }}
                >
                  {imgError ? (
                    <div className="flex flex-col items-center justify-center gap-2 py-24 text-center text-xs text-slate-600">
                      <AlertTriangle className="h-6 w-6 text-amber-500" />
                      <p className="font-medium text-slate-800">Page {page} could not be shown. Try again. If the file changed in Dropbox, close this window and open the PDF again.</p>
                      <button
                        type="button"
                        onClick={() => {
                          setImgError(false);
                          setImgNonce((n) => n + 1);
                        }}
                        className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-semibold text-brand-700 hover:bg-brand-50"
                      >
                        Try again
                      </button>
                    </div>
                  ) : (
                    <img
                      src={pageUrl}
                      alt={`${doc.file.name} page ${page}`}
                      className={`block h-auto w-full select-none ${pageLoading ? "min-h-[60vh] opacity-20" : ""}`}
                      draggable={false}
                      onLoad={() => {
                        setShownPage(pageUrl);
                        if (activeField) reveal(activeField);
                        // Have the next page ready, so turning it is immediate.
                        if (page < doc.pageCount) {
                          nextPage.current = new Image();
                          nextPage.current.src = projectDocumentPageUrl(project.id, doc.file.name, page + 1, doc.file.rev);
                        }
                      }}
                      onError={() => setImgError(true)}
                    />
                  )}
                  {pageLoading && <p role="status" className="absolute left-1/2 top-24 z-30 flex -translate-x-1/2 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-800 shadow-md">
                    <Loader2 className="h-5 w-5 animate-spin text-brand-600" /> Loading page {page}…
                  </p>}
                  {/* The overlay and page share the same preview values. */}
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
                              ? "z-10 border border-dashed border-amber-500 bg-transparent text-transparent hover:bg-white hover:text-slate-950"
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
                          data-pdf-field={f.name}
                          tabIndex={layout === "page" ? undefined : -1}
                          aria-label={f.label}
                          value={val}
                          disabled={locked}
                          onFocus={() => setActiveField(f.name)}
                          onChange={(e) => handleFieldChange(f.name, e.target.value)}
                          style={style}
                          className={`${sharedClass} resize-none`}
                        />
                      ) : (
                        <input
                          key={f.name}
                          type="text"
                          data-pdf-field={f.name}
                          tabIndex={layout === "page" ? undefined : -1}
                          aria-label={f.label}
                          value={val}
                          disabled={locked}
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
            {doc.editable && (
            <div className="flex min-h-0 flex-col bg-white">
                <>
                  <div className="border-b border-slate-200 px-4 py-3 space-y-2">
                    <div className="pdf-tabs" role="group" aria-label="Filter PDF fields">
                      <button
                        type="button"
                        onClick={() => setTab("pending")}
                        aria-pressed={tab === "pending"}
                      >
                        To check ({unresolvedPendingCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => setTab("all")}
                        aria-pressed={tab === "all"}
                      >
                        All fields ({doc.fields.length})
                      </button>
                    </div>
                    {draftRestored && (
                      <p className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                        Your earlier edits are back. They are not in Dropbox yet.
                      </p>
                    )}
                  </div>

                  <div tabIndex={locked ? 0 : undefined} role="region" aria-label="PDF fields" className="pdf-fields min-h-0 flex-1 overflow-y-auto px-4 py-3">
                    {sidebarFields.length === 0 ? (
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-emerald-800 flex items-center gap-2">
                        <CheckCircle2 className="h-4 w-4 shrink-0" />
                        Nothing to check on this PDF.
                      </div>
                    ) : (
                      sidebarFields.map((f) => {
                        const val = values[f.name] ?? "";
                        const reason = fieldReviewReason(f, val, envReasons);
                        const isEdited = f.editable && val !== f.value;
                        const isActive = activeField === f.name;
                        const orderKey = JOB_ORDER_TO_PROJECT_FIELD[f.name] as keyof Project;
                        const recorded = Object.hasOwn(JOB_ORDER_TO_PROJECT_FIELD,f.name) ? project[orderKey] : null;
                        const candidate = typeof recorded === "string" ? documentValue(recorded).trim() : "";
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
                                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">
                                  Check
                                </span>
                              ) : f.richText ? (
                                <span className="rounded-full bg-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                                  Rich text (Dropbox)
                                </span>
                              ) : null}
                            </div>
                            {reason && <p className="mb-2 text-xs text-amber-800">{reason}</p>}
                            {candidate && candidate !== val.trim() && f.editable && !/^\[VERIFY\b/i.test(candidate) && (
                              <div className="my-2 rounded-lg bg-white p-2 text-xs text-slate-700">
                                <p className="break-words">The order says: {candidate}</p>
                                <button type="button" disabled={locked} className="text-brand-700 underline font-semibold" onClick={() => {
                                  if (!confirm("Use this order value for " + f.label + "? Verify it applies to this site.\n\n" + candidate)) return;
                                  selectField(f);
                                  handleFieldChange(f.name,candidate);
                                }}>Use order value</button>
                              </div>
                            )}
                            {f.multiline ? (
                              <textarea
                                id={`pdf-field-${f.name}`}
                                rows={2}
                                value={val}
                                disabled={!f.editable || locked}
                                onFocus={() => selectField(f)}
                                onClick={() => selectField(f)}
                                onChange={(e) => handleFieldChange(f.name, e.target.value)}
                                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-brand-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500"
                              />
                            ) : (
                              <input
                                id={`pdf-field-${f.name}`}
                                type="text"
                                value={val}
                                disabled={!f.editable || locked}
                                onFocus={() => selectField(f)}
                                onClick={() => selectField(f)}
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
                    <div className="pdf-footer space-y-2.5 border-t border-slate-200 bg-slate-50 px-4 py-3">
                      {cleanupOnly && !unsynced ? (
                        <p className="text-xs text-slate-600">This changes the PDF only. The order stays the same.</p>
                      ) : orderLockedForSync ? (
                        <p className="text-[11px] text-slate-500">
                          Saves to the PDF only. To change the order too, use “Reopen for review”.
                        </p>
                      ) : (
                        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={syncOrderFields}
                            disabled={locked}
                            onChange={(e) => setSyncOrderFields(e.target.checked)}
                            className="rounded border-slate-300 text-brand-600 disabled:opacity-50"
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
                        </div>
                      )}
                      {unsynced && <div className="text-xs space-y-1">
                        <p className="break-words">Not updated in the order yet: {Object.keys(unsynced).map(n => doc.fields.find(f => f.name === n)?.label).join(", ")}</p>
                        <button disabled={saving} onClick={() => void handleSave(true)} className="underline font-semibold text-brand-700">Update the order</button>
                        <button disabled={saving} onClick={() => {setUnsynced(null);setSaveNotice({tone:"warn",text:"Saved to Dropbox. The order was not changed."});}} className="ml-2 underline">Keep PDF only</button>
                      </div>}
                      {conflictLatest && (
                        <div className="space-y-2 text-xs">
                          {compare.map(({name,label,mine,latest}) => <fieldset key={name}>
                            <legend className="font-semibold">{label}: which one is correct?</legend>
                            {(["latest","mine"] as const).map(choice => <label key={choice} className="flex min-h-11 items-center gap-2 break-words">
                              <input type="radio" name={"pick-"+name} disabled={choice==="mine" && !latest?.editable} checked={choices[name]===choice} onChange={()=>setChoices(prev=>({...prev,[name]:choice}))} />
                              {choice==="mine" ? "My edit: " + (mine || "(empty)") : "In Dropbox: " + (latest?.value || "(empty or removed)")}
                            </label>)}
                          </fieldset>)}
                          <button type="button" disabled={compare.some(c=>!choices[c.name])} onClick={handleReapplyAfterConflict} className="w-full rounded-lg bg-brand-600 px-3 font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50">Use my choices</button>
                        </div>
                      )}
                      {!conflictLatest && <button
                        type="button"
                        onClick={() => void handleSave()}
                        disabled={locked || (!changedCount && !cleanupOnly)}
                        className={`flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${cleanupOnly
                          ? "border border-slate-300 bg-white text-brand-700 hover:bg-slate-50"
                          : "bg-brand-600 text-white shadow-sm hover:bg-brand-700"}`}
                      >
                        {saving ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" /> {unsynced ? "Checking order…" : "Saving to Dropbox…"}
                          </>
                        ) : (
                          cleanupOnly ? "Remove staff notes from Dropbox PDF" : `Save to Dropbox${changedCount > 0 ? ` (${changedCount})` : ""}`
                        )}
                      </button>}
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
