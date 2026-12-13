import "./order-detail-navigation.css";
import "./order-detail-sections.css";
import OrderFieldControl, { OrderMapLink } from "./OrderFieldControl";
import OrderDocumentModal from "./OrderDocumentModal";
import { listProjectDocuments, type ProjectDropboxFile } from "../lib/projectDocumentsApi";
import { focusOrderSection } from "../orderSectionFocus";
import { OrderHeaderAlerts } from "./OrderHeaderAlerts";
import { orderFiles, documentReviewNote } from "../orderFiles";
import {changedProjectFields,reconcileProjectSave,preserveDirtyBaseline,mergeConflictResolution,type ProjectSaver} from '../projectPersistence';
import { useState, useEffect, useRef } from "react";
import type { Project } from "../data";
import { isOrderOptionSelected } from "../orderOptions";
import { finishBeforeStart, formatDueDate } from "../documentQueue";
import { OrderLookupWarnings, OrderReviewStatus } from './OrderReviewStatus';
import {
  getOrderEnvironmentReview,
  recordedAreaText,
  hasRecordedAcreage,
  invalidateChangedPlanVerification,
  changedVerificationSources,
  approveDisabledReason,
  readOrderVersionPreference,
  writeOrderVersionPreference,
  guardPlanVerification,
  planScanCanFillArea,
  orderActionConfirmation,
  planSourcesChanged,
} from '../orderReview';
import { environmentLookupReview, boundedReviewNote } from '../environmentLookupReview';
import { prepareRetriggerSave, requestProjectRetrigger, type LookupProvenance } from '../projectRetrigger';
import {
  ArrowLeft,
  CheckCircle,
  CheckCircle2,
  FileText,
  ExternalLink,
  Map,
  Loader2,
  Calendar,
  AlertTriangle,
  DollarSign,
  CreditCard,
  ClipboardList,
  ShieldCheck,
  Building,
  User,
  FileCode,
  FolderOpen,
  Trello,
  XCircle,
  Edit2,
  Zap,
  Printer,
  Globe,
  Upload,
  Sparkles,
} from "lucide-react";
import {
  cn,
  parseCoordinate,
  formatWaterwayUrl,
  toDateInputFormat,
  fromDateInputFormat,
} from "../utils";
import {
  getAvailableDocumentLink,
  getDocumentsForTemplate,
  getTemplateColor,
  getTemplateName,
  getTemplateDocLink,
  isAutomatedDocument,
} from "../templates";

interface ProjectDetailProps {
  project: Project;
  onBack: () => void;
  onUpdate: ProjectSaver;
  onDelete: () => void;
  onSyncExternalProject?: (updated: Project) => void;
}

function stripMarkdown(text: string): string {
  return text
    .replace(/^#{1,6}\s+/gm, "")       // ## headings
    .replace(/\*\*(.+?)\*\*/g, "$1")   // **bold**
    .replace(/\*(.+?)\*/g, "$1")       // *italic*
    .replace(/^[-*]\s+/gm, "")         // - bullet or * bullet at line start (keep numbered)
    .replace(/__(.+?)__/g, "$1")       // __bold__
    .replace(/_(.+?)_/g, "$1")         // _italic_
    .trim();
}

export default function ProjectDetail({
  project,
  onBack,
  onUpdate: persistProject,
  onDelete,
  onSyncExternalProject,
}: ProjectDetailProps) {
  const [newVersion, setNewVersion] = useState<boolean>(() => readOrderVersionPreference());
  const toggleVersion = () => {
    setNewVersion((showing) => {
      const next = !showing;
      writeOrderVersionPreference(next);
      return next;
    });
  };
  const [verificationResetFields, setVerificationResetFields] = useState<string[]>([]);
  const [dropboxFiles, setDropboxFiles] = useState<ProjectDropboxFile[]>([]);
  const [dropboxConfigured, setDropboxConfigured] = useState(false);
  const [dropboxLoading, setDropboxLoading] = useState(false);
  const [previewFileName, setPreviewFileName] = useState<string | null>(null);
  const geoReqId = useRef(0);
  const PlanResult = newVersion ? "details" : "div";
  const [isGenerating, setIsGenerating] = useState(false);
  const [isRetriggering, setIsRetriggering] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const selectedDrawing = useRef<File | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  function selectDrawing(file: File | null) {
    selectedDrawing.current = file;
    setUploadedFile(file);
  }
  const [savedToast, setSavedToast] = useState(false);
  const [savedEnvironmental, setSavedEnvironmental] = useState<Partial<Project>>({});
  const [formData, setFormData] = useState<Project>(project);
  const historicalArea = newVersion ? recordedAreaText(formData.landDisturbanceArea) : "";
  const currentForm = useRef(project);
  const baseline = useRef(project);
  const saving = useRef(false);
  const saveCompletion = useRef<Promise<void> | null>(null);
  const [saveError, setSaveError] = useState("");
  const [conflictProject, setConflictProject] = useState<Project | null>(null);
  const [conflictFields, setConflictFields] = useState<string[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  currentForm.current = formData;

  const onUpdate = async (submitted: Project, provenance?: LookupProvenance) => {
    if (saving.current) {
      setSaveError("A save is still in progress. Wait for it to finish, then try this action again.");
      return false;
    }
    const {patch, expected} = changedProjectFields(baseline.current, submitted, provenance);
    if (Object.keys(patch).length === 1) return true;
    const savedFields = newVersion ? ['id', ...['latitude', 'longitude', 'county', 'soilData', 'waterway', 'endangeredSpecies', 'ms4Operator'].filter(field => Object.hasOwn(patch, field))] : [];
    if (newVersion) guardPlanVerification(baseline.current, submitted, patch, expected);
    const beforeSubmit = currentForm.current;
    saving.current = true;
    let releaseSave: () => void = () => {};
    saveCompletion.current = new Promise<void>(resolve => { releaseSave = resolve; });
    setIsSaving(true);
    setSaveError("");
    setSavedToast(false);
    try {
      const authoritative = await persistProject(patch, expected);
      if (!authoritative) throw new Error("The project save was not confirmed");
      baseline.current = authoritative;
      currentForm.current = reconcileProjectSave(currentForm.current, submitted, authoritative, beforeSubmit);
      setFormData((current) => reconcileProjectSave(current, submitted, authoritative, beforeSubmit));
      setConflictProject(null);
      setConflictFields([]);
      setSaveError("");
      if (newVersion) setSavedEnvironmental(Object.fromEntries(savedFields.map(field => [field, authoritative[field as keyof Project]])));
      setSavedToast(true);
      setTimeout(() => setSavedToast(false), 2000);
      return true;
    } catch (error) {
      const failure = error as Error & {conflicts?: string[]; project?: Project};
      setSaveError(failure.conflicts?.length ? `Changed by someone else: ${failure.conflicts.join(", ")}. Your edits are kept.` : failure.message.startsWith("State check failed:") ? failure.message : "Save failed. Your edits are kept.");
      setConflictProject(failure.project || null);
      setConflictFields(Array.isArray(failure.conflicts) ? failure.conflicts : []);
      return false;
    } finally {
      saving.current = false;
      saveCompletion.current = null;
      releaseSave();
      setIsSaving(false);
    }
  };

  const flushPendingSave = async (): Promise<boolean> => {
    if (saveCompletion.current) {
      await saveCompletion.current;
    }
    if (isApproved) return true;
    const { patch } = changedProjectFields(baseline.current, currentForm.current);
    if (Object.keys(patch).length <= 1) return true;
    return await currentSave.current(currentForm.current);
  };

  const handleBack = async () => {
    if (isLeaving) return;
    const hasPending = !isApproved && (saving.current || Object.keys(changedProjectFields(baseline.current, currentForm.current).patch).length > 1);
    if (!hasPending) {
      onBack();
      return;
    }
    setIsLeaving(true);
    try {
      const ok = await flushPendingSave();
      if (ok && mounted.current) onBack();
    } finally {
      if (mounted.current) setIsLeaving(false);
    }
  };

  const saveOnBlur = () => {
    // An in-flight save reconciles newer edits and schedules their autosave.
    if (!saving.current) void onUpdate(currentForm.current);
  };

  const currentSave = useRef(onUpdate);
  currentSave.current = onUpdate;

  const isPending =
    project.status === "Pending Review" || project.status === "New";

  const isApproved =
    project.status === "Approved for Generation" ||
    project.status === "Generated" ||
    project.status === "Ready" ||
    project.status === "Complete";
  const isGenerated = project.status === "Generated";
  const isGenerationProblem = project.status === "Generation Incomplete" || project.status === "Generation Failed";
  const isManual = project.status === "Manual Processing";
  const isNew = project.status === "New";

  const canApprove =
    project.status === "Pending Review" ||
    isGenerationProblem ||
    project.status === "Processing" ||
    project.status === "";

  const files = newVersion ? orderFiles(project) : undefined;
  const documentTargets = files?.targets ?? [
    ...getDocumentsForTemplate(project.stateTemplateId || project.stateTemplateName),
    "Job Order PDF",
  ];
  const documentKeys: Record<string, string> = files?.keys ?? {SWPPP:"swppp", "Job Cover Letter":"cover_letter", "Construction Site Notice":"site_notice", NOI:"noi", "NOI (IDEM)":"noi", NOT:"not", "Job Order PDF":"job_order"};
  const currentResults = project.generationState === "current" ? project.generation?.outputs : undefined;
  const recordedFileCount = files?.count ?? documentTargets.filter(doc => currentResults?.[documentKeys[doc]]?.outcome === "produced" || (doc === "Job Order PDF" && !currentResults?.job_order && getAvailableDocumentLink(project.jobOrderLink))).length;
  const jobOrderFileLink = files ? files.jobLink : getAvailableDocumentLink(project.jobOrderLink);
  const documentFolderLink = getAvailableDocumentLink(project.folderLink);

  useEffect(() => {
    if (!documentFolderLink) {
      setDropboxFiles([]);
      setDropboxConfigured(false);
      return;
    }
    const controller = new AbortController();
    setDropboxLoading(true);
    listProjectDocuments(project.id, controller.signal)
      .then((res) => {
        setDropboxConfigured(Boolean(res.configured));
        setDropboxFiles(Array.isArray(res.files) ? res.files : []);
        setDropboxLoading(false);
      })
      .catch((err) => {
        if (err?.name === "AbortError") return;
        setDropboxFiles([]);
        setDropboxLoading(false);
      });
    return () => controller.abort();
  }, [project.id, documentFolderLink]);
  const review = newVersion ? getOrderEnvironmentReview(formData) : undefined;
  const environmentalSaveHint = (field: keyof Project) =>
    newVersion && savedToast && savedEnvironmental.id === project.id && Object.hasOwn(savedEnvironmental, field) && savedEnvironmental[field] === formData[field]
      ? <p className="order-env-saved" role="status">Saved to order</p> : null;
  const environmentalFieldNote = (field: keyof Project) => {
    const check = review?.checks.find(item => item.field === field);
    return check && !check.resolved ? <p className="order-env-concern">{check.detail}</p> : null;
  };
  const lookupWarnings = environmentLookupReview(project.environmentLookupStatus, project.environmentLookupNotes);
  const generationNote = newVersion ? documentReviewNote(project.generationNote) : boundedReviewNote(project.generationNote);

  useEffect(() => {
    const previous = baseline.current;
    setFormData(current => {
      if (project.id !== previous.id) return project;
      const next = reconcileProjectSave(current, previous, project);
      if (newVersion && current.plansUploaded !== previous.plansUploaded) {
        return invalidateChangedPlanVerification(current, next);
      }
      return next;
    });
    baseline.current = project.id === previous.id
      ? preserveDirtyBaseline(currentForm.current, previous, project)
      : project;
  }, [project, newVersion]);

  useEffect(() => {
    if (isApproved || isSaving || saveError) return;
    const timer = setTimeout(() => { void currentSave.current(currentForm.current); }, 1000);
    return () => clearTimeout(timer);
  }, [formData, isApproved, isSaving, saveError]);

  // Warn before closing or reloading the browser tab while edits are unsaved
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isApproved) return;
      const dirty = saving.current || Object.keys(changedProjectFields(baseline.current, currentForm.current).patch).length > 1;
      if (dirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isApproved]);

  // Automatic County and City Extraction (guarded against stale responses & user edits)
  useEffect(() => {
    if (
      !formData.latitude ||
      !formData.longitude ||
      (formData.county && formData.city) ||
      isApproved
    )
      return;

    const lat = parseCoordinate(formData.latitude);
    const lon = parseCoordinate(formData.longitude);

    if (lat === "0" || lon === "0") return;

    const reqId = ++geoReqId.current;
    const requestedLat = formData.latitude;
    const requestedLon = formData.longitude;
    const controller = new AbortController();

    const timer = setTimeout(() => {
      fetch(
        `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}&zoom=10`,
        { signal: controller.signal },
      )
        .then((res) => res.json())
        .then((data) => {
          if (!mounted.current || geoReqId.current !== reqId) return;
          const live = currentForm.current;
          if (live.latitude !== requestedLat || live.longitude !== requestedLon) return;
          if (!data?.address) return;
          const nextCounty = !live.county && data.address.county
            ? data.address.county.replace(" County", "")
            : undefined;
          const nextCity = !live.city
            ? (data.address.city ||
                data.address.town ||
                data.address.village ||
                data.address.municipality ||
                data.address.hamlet)
            : undefined;
          if (!nextCounty && !nextCity) return;
          // Apply passive geocoding enrichment without clearing manual plan verification
          setFormData((prev) => {
            if (prev.latitude !== requestedLat || prev.longitude !== requestedLon) return prev;
            return {
              ...prev,
              ...(nextCounty && !prev.county ? { county: nextCounty } : {}),
              ...(nextCity && !prev.city ? { city: nextCity } : {}),
            };
          });
        })
        .catch((err) => {
          if (err?.name !== "AbortError") console.error("Location lookup failed:", err);
        });
    }, 1000); // Debounce to avoid hitting rate limits

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [formData.latitude, formData.longitude, isApproved]);

  const handleChange = (field: keyof Project, value: any) => {
    if (!conflictProject) setSaveError("");
    if (field === "plansUploaded" && value) setVerificationResetFields([]);
    setFormData((prev) => {
      const updated = { ...prev, [field]: value };
      // Clear AI badge when user manually edits a field
      if (prev.aiFilledFields?.includes(field as string)) {
        updated.aiFilledFields = prev.aiFilledFields.filter((f) => f !== field);
      }
      if (!newVersion) return updated;
      const next = invalidateChangedPlanVerification(prev, updated);
      if (prev.plansUploaded && !next.plansUploaded && field !== "plansUploaded") {
        const changed = changedVerificationSources(prev, updated);
        if (changed.length) setVerificationResetFields(changed);
      }
      return next;
    });
  };

  const toggleBMP = (bmp: string) => {
    const current = formData.bestManagementPractices || [];
    const updated = current.includes(bmp)
      ? current.filter((b) => b !== bmp)
      : [...current, bmp];
    handleChange("bestManagementPractices", updated);
  };

  const bmps = [
    "Stabilized Construction Entrance",
    "Silt Fence",
    "Inlet Protection Barriers",
    "Hay Bales",
    "Filter Mats",
    "Gabions",
  ];

  const handleApprove = async () => {
    if (saveCompletion.current) await saveCompletion.current;
    const live = currentForm.current;
    const missingFields: string[] = [];
    if (!live.landDisturbanceArea) missingFields.push("Disturbed Area");
    if (!live.projectAddress) missingFields.push("Project Address");
    if (!live.projectDescription) missingFields.push("Project Description");
    const warning = missingFields.length
      ? `\n\nNote: The following fields are empty:\n• ${missingFields.join("\n• ")}\n\nProceed anyway?`
      : "";
    if (newVersion && (saving.current || isGenerating || isRetriggering || isAnalyzing || (!live.plansUploaded && !live.isIndustrial))) return;
    if (!confirm(newVersion ? orderActionConfirmation(live, 'approve') : `Approve "${live.projectName}" for document generation?${warning}`)) return;
    setIsGenerating(true);
    try {
      await onUpdate({
        ...currentForm.current,
        status: currentForm.current.isIndustrial
          ? "Manual Processing"
          : "Approved for Generation",
      });
    } finally {
      setIsGenerating(false);
    }
  };

  const handleAccept = () => {
    onUpdate({
      ...formData,
      status: "Pending Review",
    });
  };

  const handleCancelGeneration = () => {
    if (confirm(isGenerated
      ? "Reopen for review and reset status to Pending Review? Existing files remain available."
      : "Cancel generation and reset status to Pending Review? Existing files remain available.")) {
      onUpdate({
        ...formData,
        ...(newVersion ? { plansUploaded: false } : {}),
        status: "Pending Review",
      });
    }
  };

  const handleGenerateAgain = async () => {
    if (saveCompletion.current) await saveCompletion.current;
    if (newVersion && (saving.current || isGenerating || isRetriggering || isAnalyzing || currentForm.current.status !== 'Generated')) return;
    if (!confirm(newVersion ? orderActionConfirmation(currentForm.current, 'regenerate') : "Start a new document generation run? Existing files remain available; review the new output receipts before using them.")) return;
    setIsGenerating(true);
    try {
      await onUpdate({ ...currentForm.current, status: "Approved for Generation" });
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDelete = () => {
    if (confirm("Are you sure you want to delete this project?")) {
      onDelete();
    }
  };

  const handleRetrigger = async () => {
    const preserveGeneratedInputs = ["Generated", "Ready", "Complete"].includes(currentForm.current.status);
    const refreshMessage = preserveGeneratedInputs
      ? "Check environmental data? Existing generation inputs and PDFs will be kept; only lookup notes will be saved. Reopen for review to apply new lookup values."
      : "Refresh environmental data (soil, waterbodies, endangered species, MS4)? This does not regenerate PDFs. An order being prepared will return to Pending Review. Continue?";
    if (
      !confirm(
        refreshMessage,
      )
    )
      return;

    setIsRetriggering(true);
    const lookupBase = baseline.current;
    const requested = currentForm.current;

    try {
      // Prepare data with Customer Details and Project Details fields
      const retriggerData = {
        projectName: formData.projectName,
        email: formData.email,
        dateReceived: formData.dateReceived,
        stateTemplateId: formData.stateTemplateId,
        stateTemplateName: formData.stateTemplateName,
        // Customer Details
        companyName: formData.companyName,
        contactName: formData.contactName,
        phone: formData.phone,
        customerAddress: formData.customerAddress,
        // Project Details
        projectAddress: formData.projectAddress,
        city: formData.city,
        projectStartDate: formData.projectStartDate,
        projectFinishDate: formData.projectFinishDate,
        civilDrawingsLink: formData.civilDrawingsLink,
        projectDescription: formData.projectDescription,
        sequenceActivities: formData.sequenceActivities,
        specialRequirements: formData.specialRequirements,
        landDisturbanceArea: formData.landDisturbanceArea,
      };

      const result = await requestProjectRetrigger(retriggerData);
      if (saveCompletion.current) await saveCompletion.current;
      const prepared = prepareRetriggerSave(lookupBase, requested, currentForm.current, result);
      const saved = await onUpdate(newVersion ? invalidateChangedPlanVerification(currentForm.current, prepared.submitted) : prepared.submitted, prepared.provenance);
      if (!saved) {
        alert("Lookup results could not be saved. Your edits are kept; review the save error before trying again.");
        return;
      }
      alert(prepared.keptGenerationInputs
        ? "Lookup notes saved. Generation inputs and existing PDFs were kept. Reopen for review to apply new environmental values."
        : result.failed
        ? "Lookup failed or was incomplete. Review notes were saved; existing information was kept where results were unavailable."
        : prepared.needsReview
          ? "Environmental data saved with review notes. Verify the updated information."
          : "Environmental data saved. Review the updated information.");
    } catch (error) {
      console.error("Environmental data refresh failed:", error);
      alert(error instanceof Error && error.message === "Project processing began during the lookup. Wait for it to finish, then check environmental data again."
        ? error.message
        : "Environmental data refresh failed. Please check your connection.");
    } finally {
      setIsRetriggering(false);
    }
  };

  const handleAnalyzePlans = async () => {
    if (!uploadedFile && !formData.civilDrawingsLink) {
      alert("Please add a Civil Drawings link or upload a PDF first.");
      return;
    }
    setIsAnalyzing(true);
    try {
      let response: Response;
      if (uploadedFile) {
        const formPayload = new FormData();
        formPayload.append("file", uploadedFile);
        formPayload.append("companyName", formData.companyName || "");
        formPayload.append("projectName", formData.projectName || "");
        response = await fetch(`/api/projects/${project.id}/analyze-plans`, {
          method: "POST",
          body: formPayload,
        });
      } else {
        response = await fetch(`/api/projects/${project.id}/analyze-plans`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            civilDrawingsLink: formData.civilDrawingsLink,
            companyName: formData.companyName,
            projectName: formData.projectName,
          }),
        });
      }
      if (response.ok) {
        const analysis = await response.json();
        const raw = analysis.data || analysis;
        const updates: Partial<Project> = {
          planAnalysisSummary: raw.summary || "",
          planAnalysisDate: new Date().toISOString(),
          planAnalysisRaw: raw,
        };
        const filledFields: string[] = [];

        // Fill if there is no acreage number yet (empty or text like "See Civil Drawings"); never overwrite a number
        if (planScanCanFillArea(formData.landDisturbanceArea, newVersion) && raw.estimatedDisturbedArea?.value != null && raw.estimatedDisturbedArea.value !== "N/A") {
          const rawArea = raw.estimatedDisturbedArea.value;
          const parsed = newVersion ? (hasRecordedAcreage(rawArea) ? Number(rawArea) : NaN) : parseFloat(rawArea);
          if (Number.isFinite(parsed)) { updates.landDisturbanceArea = parsed; filledFields.push("landDisturbanceArea"); }
        }
        if (!formData.soilData && raw.soilComposition && raw.soilComposition !== "N/A") {
          updates.soilData = raw.soilComposition;
          filledFields.push("soilData");
        }
        if (!formData.waterway && raw.nearestWaterbody && raw.nearestWaterbody !== "N/A") {
          updates.waterway = raw.nearestWaterbody;
          filledFields.push("waterway");
        }
        // Fill if empty only — human-entered fields, never overwrite
        if (!formData.projectDescription && raw.projectDescription && raw.projectDescription !== "N/A") {
          updates.projectDescription = stripMarkdown(raw.projectDescription);
          filledFields.push("projectDescription");
        }
        if (!formData.sequenceActivities && raw.sequenceOfActivities && raw.sequenceOfActivities !== "N/A") {
          updates.sequenceActivities = stripMarkdown(raw.sequenceOfActivities);
          filledFields.push("sequenceActivities");
        }
        // Coordinate validation: only accept valid decimal degrees
        if (!formData.latitude && raw.latitude && raw.latitude !== "N/A") {
          const lat = parseFloat(raw.latitude);
          if (!isNaN(lat) && lat >= -90 && lat <= 90) {
            updates.latitude = String(lat);
            filledFields.push("latitude");
          }
        }
        if (!formData.longitude && raw.longitude && raw.longitude !== "N/A") {
          const lng = parseFloat(raw.longitude);
          if (!isNaN(lng) && lng >= -180 && lng <= 180) {
            updates.longitude = String(lng);
            filledFields.push("longitude");
          }
        }
        // Contact: only use if it looks like a person name, not an entity
        if (!formData.contactName && (raw.contactPerson || raw.ownerName)) {
          const val = (raw.contactPerson && raw.contactPerson !== "N/A") ? raw.contactPerson
            : (raw.ownerName && raw.ownerName !== "N/A") ? raw.ownerName : null;
          if (val && !/\b(city|county|district|LLC|Inc|Corp|department|authority|MUD|ISD)\b/i.test(val)) {
            updates.contactName = val;
            filledFields.push("contactName");
          }
        }
        if (!formData.phone && raw.ownerPhone && raw.ownerPhone !== "N/A") {
          updates.phone = raw.ownerPhone;
          filledFields.push("phone");
        }
        if (!formData.customerAddress && raw.ownerAddress && raw.ownerAddress !== "N/A") {
          updates.customerAddress = raw.ownerAddress;
          filledFields.push("customerAddress");
        }
        // Date validation: only accept MM/DD/YY format
        if (!formData.projectStartDate && raw.projectStartDate && raw.projectStartDate !== "N/A") {
          const d = raw.projectStartDate;
          if (/^\d{2}\/\d{2}\/\d{2}$/.test(d)) {
            updates.projectStartDate = d;
            filledFields.push("projectStartDate");
          } else {
            // Try to parse and reformat common alternatives
            const parsed = new Date(d);
            if (!isNaN(parsed.getTime())) {
              const mm = String(parsed.getMonth() + 1).padStart(2, "0");
              const dd = String(parsed.getDate()).padStart(2, "0");
              const yy = String(parsed.getFullYear()).slice(-2);
              updates.projectStartDate = `${mm}/${dd}/${yy}`;
              filledFields.push("projectStartDate");
            }
          }
        }
        if (!formData.projectFinishDate && raw.projectFinishDate && raw.projectFinishDate !== "N/A") {
          const d = raw.projectFinishDate;
          if (/^\d{2}\/\d{2}\/\d{2}$/.test(d)) {
            updates.projectFinishDate = d;
            filledFields.push("projectFinishDate");
          } else {
            const parsed = new Date(d);
            if (!isNaN(parsed.getTime())) {
              const mm = String(parsed.getMonth() + 1).padStart(2, "0");
              const dd = String(parsed.getDate()).padStart(2, "0");
              const yy = String(parsed.getFullYear()).slice(-2);
              updates.projectFinishDate = `${mm}/${dd}/${yy}`;
              filledFields.push("projectFinishDate");
            }
          }
        }
        if (!formData.projectAddress && raw.siteAddress && raw.siteAddress !== "N/A") {
          updates.projectAddress = raw.siteAddress;
          filledFields.push("projectAddress");
        }
        if (!formData.endangeredSpecies && raw.endangeredSpecies && raw.endangeredSpecies !== "N/A") {
          updates.endangeredSpecies = raw.endangeredSpecies;
          filledFields.push("endangeredSpecies");
        }

        if (saveCompletion.current) await saveCompletion.current;
        if (!mounted.current) return;
        const current = currentForm.current;
        if (selectedDrawing.current !== uploadedFile || formData.id !== current.id || planSourcesChanged(formData, current) || formData.status !== current.status) {
          alert("Order or drawing details changed during analysis. Review the order and analyze the current plans again.");
          return;
        }
        const applicable = filledFields.filter(field => current[field as keyof Project] === formData[field as keyof Project]);
        for (const field of filledFields) {
          if (!applicable.includes(field)) delete updates[field as keyof Project];
        }
        updates.aiFilledFields = Array.from(new Set([...(current.aiFilledFields || []), ...applicable]));
        const updatedForm = { ...current, ...updates };
        const submitted = newVersion ? invalidateChangedPlanVerification(current, updatedForm) : updatedForm;
        setFormData(submitted);
        const saved = await onUpdate(submitted);
        if (saved && selectedDrawing.current === uploadedFile) selectDrawing(null);
      } else {
        const err = await response.json().catch(() => ({}));
        alert(err.error || "Analysis failed. Please check the civil drawings link and try again.");
      }
    } catch (error) {
      console.error("Plan analysis failed:", error);
      alert("Error analyzing plans. Please check your connection and try again.");
    } finally {
      setIsAnalyzing(false);
    }
  };

  const AiBadge = ({ field }: { field: string }) =>
    formData.aiFilledFields?.includes(field) ? (
      <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-violet-600 bg-violet-50 border border-violet-200 rounded px-1 py-0.5 ml-1.5 align-middle leading-none">
        <Sparkles className="h-2.5 w-2.5" />AI Civil Drawings
      </span>
    ) : null;

  const startInputDay = toDateInputFormat(formData.projectStartDate, newVersion);
  const finishInputDay = toDateInputFormat(formData.projectFinishDate, newVersion);
  const invalidProjectDates = finishBeforeStart(startInputDay, finishInputDay);

  const hasUnsavedChanges = !isApproved && Object.keys(changedProjectFields(baseline.current, formData).patch).length > 1;
  const approveHint = approveDisabledReason({
    isGenerating,
    isRetriggering,
    isSaving,
    isAnalyzing,
    newVersion,
    plansUploaded: formData.plansUploaded,
    isIndustrial: formData.isIndustrial,
    verificationResetFields,
  });

  return (
    <>
    {saveError && <div role="alert" className="sticky top-2 z-30 mx-6 mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 shadow-md">
      {saveError}
      {conflictProject && conflictFields.length > 0 && <button className="ml-3 underline font-semibold" onClick={() => {
        const resolved = mergeConflictResolution(currentForm.current, baseline.current, conflictProject, conflictFields);
        baseline.current = resolved.baseline;
        currentForm.current = resolved.form;
        setFormData(resolved.form);
        setConflictProject(null);
        setConflictFields([]);
        setSaveError("");
      }}>Keep my other edits &amp; use latest</button>}
      {conflictProject && <button className="ml-3 underline font-medium" onClick={() => {
        baseline.current = conflictProject;
        currentForm.current = conflictProject;
        setFormData(conflictProject);
        setConflictProject(null);
        setConflictFields([]);
        setSaveError("");
      }}>{conflictFields.length > 0 ? "Discard all my edits" : "Use latest values"}</button>}
    </div>}
    {/* Auto-save toast */}
    {savedToast && (
      <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2 bg-slate-900 text-white text-sm font-medium px-4 py-2.5 rounded-xl shadow-xl animate-in fade-in slide-in-from-bottom-2">
        <CheckCircle2 className="h-4 w-4 text-emerald-400" />
        Saved
      </div>
    )}
    <div className={cn("bg-white shadow-sm rounded-2xl border border-slate-200 overflow-hidden",newVersion && "order-detail-new")}>
      {/* Header */}
      <div className="order-detail-header px-4 py-4 sm:px-6 sm:py-5 border-b border-slate-100 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 sm:gap-4">
          <button
            aria-label="Back to orders"
            onClick={() => void handleBack()}
            disabled={isLeaving}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 disabled:opacity-50 transition-colors"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 sm:gap-3">
              {isPending ? (
                <div className="relative min-w-0 max-w-full group/title">
                  <input
                    type="text"
                    aria-label="Project name"
                    value={formData.projectName || ""}
                    onChange={(e) =>
                      handleChange("projectName", e.target.value)
                    }
                    onBlur={saveOnBlur}
                    onKeyDown={(e) => e.key === "Enter" && onUpdate(formData)}
                    className="w-full min-w-0 max-w-full text-xl font-bold text-slate-900 leading-tight bg-transparent border-none p-0 focus:ring-0 focus:outline-none sm:min-w-[200px]"
                  />
                  <Edit2 className="h-3 w-3 text-slate-400 absolute -right-4 top-1/2 -translate-y-1/2 opacity-0 group-hover/title:opacity-100 transition-opacity pointer-events-none" />
                  <div className="absolute bottom-0 left-0 w-full h-px bg-slate-200 scale-x-0 group-hover/title:scale-x-100 transition-transform origin-left" />
                </div>
              ) : (
                <h3 className="min-w-0 break-words text-xl font-bold text-slate-900 leading-tight">
                  {project.projectName}
                </h3>
              )}
              {(project.stateTemplateId || project.stateTemplateName) && (
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold border shadow-sm transition-all",
                    getTemplateColor(
                      project.stateTemplateId || project.stateTemplateName,
                    ),
                  )}
                >
                  <FileCode className="h-3 w-3" />
                  {getTemplateName(
                    project.stateTemplateId || project.stateTemplateName,
                  )}
                </span>
              )}
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-2">
                  {isOrderOptionSelected(project["24hrTurnaround"]) && (
                    <span
                      className="p-1 rounded-full bg-red-50 text-red-600 border border-red-100 shadow-sm"
                      title="24hr Turnaround Required"
                    >
                      <Zap className="h-3.5 w-3.5" />
                    </span>
                  )}
                  {isOrderOptionSelected(project.needHardCopy) && (
                    <span
                      className="p-1 rounded-full bg-amber-50 text-amber-600 border border-amber-100 shadow-sm"
                      title="Hard Copy Needed"
                    >
                      <Printer className="h-3.5 w-3.5" />
                    </span>
                  )}
                  {isOrderOptionSelected(project.certifiedInspection) && (
                    <span
                      className="p-1 rounded-full bg-blue-50 text-blue-600 border border-blue-100 shadow-sm"
                      title="Certified Inspection Required"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                    </span>
                  )}
                  {isOrderOptionSelected(project.eportalAccess) && (
                    <span
                      className="p-1 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-100 shadow-sm"
                      title="E-Portal Access Required"
                    >
                      <Globe className="h-3.5 w-3.5" />
                    </span>
                  )}
                </div>
                <span
                  className={cn(
                    "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium border",
                    project.status === "Approved for Generation"
                      ? "bg-purple-50 text-purple-700 border-purple-200"
                      : project.status === "Generated"
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : isGenerationProblem
                          ? "bg-amber-50 text-amber-700 border-amber-200"
                          : project.status === "Complete"
                            ? "bg-green-50 text-green-700 border-green-200"
                            : project.status === "Manual Processing"
                              ? "bg-orange-50 text-orange-700 border-orange-200"
                              : project.status === "Ready"
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                : project.status === "New"
                                  ? "bg-slate-100 text-slate-700 border-slate-200"
                                  : "bg-brand-50 text-brand-700 border-brand-200",
                  )}
                >
                  {project.status || "Draft"}
                </span>
                {(project.status === "Approved for Generation" ||
                  isGenerated ||
                  project.status === "Manual Processing" ||
                  project.status === "Ready") && (
                  <button
                    onClick={handleCancelGeneration}
                    disabled={isSaving}
                    className="inline-flex items-center gap-1 text-[10px] font-bold text-red-600 hover:text-red-700 bg-red-50 hover:bg-red-100 px-2 py-0.5 rounded-full border border-red-200 transition-colors uppercase tracking-tight"
                    title={isGenerated ? "Reopen for review; existing files remain" : "Cancel Generation & Reset"}
                  >
                    <XCircle className="h-3 w-3" />
                    {isGenerated ? "Reopen for review" : "Cancel"}
                  </button>
                )}
              </div>
            </div>
            {newVersion && formData.projectAddress && <p className="order-header-address">{formData.projectAddress}</p>}
            <p className="text-sm text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5">
              <span className="min-w-0 break-all">{project.email}</span>
              <span className="hidden h-1 w-1 rounded-full bg-slate-300 sm:block" />
              <span className="flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5" />
                Due {formatDueDate(project.dueDate, newVersion)}
              </span>
            </p>
            {newVersion && <OrderHeaderAlerts project={formData} />}
          </div>
        </div>
        <button type="button" className="order-version-toggle" onClick={toggleVersion}>
          {newVersion ? "Old version" : "New version"}
        </button>
      </div>
      {newVersion && <nav className="order-section-nav" aria-label="Order sections">
        {Object.entries({"order-project":"Project details","order-environment":"Environmental","order-actions":"Actions","order-documents":"Documents"}).map(([id,label]) =>
          <button type="button" key={id} onClick={() => focusOrderSection(id)}>{label}</button>)}
      </nav>}

      <div className="order-detail-body grid grid-cols-1 lg:grid-cols-3 gap-8 p-6 lg:p-8 bg-slate-50/50">
        {/* Main Data Column */}
        <div className="lg:col-span-2 space-y-6">
          {/* Customer Details */}
          <section id="order-customer" aria-labelledby="order-customer-heading" tabIndex={newVersion ? -1 : undefined} className="order-sheet bg-white border border-slate-200 rounded-xl p-6 shadow-sm">
            <h4 id="order-customer-heading" className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-6 flex items-center gap-2">
              <User className="h-4 w-4" /> Customer Details
            </h4>
            <div className="order-field-grid grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-2">
                <label htmlFor="order-input-companyName" className="text-sm font-medium text-slate-700">
                  Company Name
                </label>
                <OrderFieldControl
                  newVersion={newVersion}
                  id="order-input-companyName"
                  type="text"
                  value={formData.companyName || ""}
                  onChange={(e) => handleChange("companyName", e.target.value)}
                  onBlur={saveOnBlur}
                  className="w-full text-sm border-slate-200 rounded-lg px-3 py-2 shadow-sm focus:border-brand-500 focus:ring-brand-500 transition-all"
                  disabled={isApproved}
                />
              </div>
              <div className="space-y-2">
                <label htmlFor="order-input-contactName" className="text-sm font-medium text-slate-700">
                  Contact Name<AiBadge field="contactName" />
                </label>
                <OrderFieldControl
                  newVersion={newVersion}
                  id="order-input-contactName"
                  type="text"
                  value={formData.contactName || ""}
                  onChange={(e) => handleChange("contactName", e.target.value)}
                  onBlur={saveOnBlur}
                  className="w-full text-sm border-slate-200 rounded-lg px-3 py-2 shadow-sm focus:border-brand-500 focus:ring-brand-500 transition-all"
                  disabled={isApproved}
                />
              </div>
              <div className="space-y-2">
                <label htmlFor="order-input-phone" className="text-sm font-medium text-slate-700">
                  Phone<AiBadge field="phone" />
                </label>
                <OrderFieldControl
                  newVersion={newVersion}
                  id="order-input-phone"
                  type="text"
                  value={formData.phone || ""}
                  onChange={(e) => handleChange("phone", e.target.value)}
                  onBlur={saveOnBlur}
                  className="w-full text-sm border-slate-200 rounded-lg px-3 py-2 shadow-sm focus:border-brand-500 focus:ring-brand-500 transition-all"
                  disabled={isApproved}
                />
              </div>
              <div className="space-y-2">
                <label htmlFor="order-input-customerAddress" className="text-sm font-medium text-slate-700">
                  Customer Address<AiBadge field="customerAddress" />
                </label>
                <OrderFieldControl
                  newVersion={newVersion}
                  id="order-input-customerAddress"
                  type="text"
                  value={formData.customerAddress || ""}
                  onChange={(e) =>
                    handleChange("customerAddress", e.target.value)
                  }
                  onBlur={saveOnBlur}
                  className="w-full text-sm border-slate-200 rounded-lg px-3 py-2 shadow-sm focus:border-brand-500 focus:ring-brand-500 transition-all"
                  disabled={isApproved}
                />
              </div>
              <div className="space-y-2">
                <label htmlFor="order-input-email" className="text-sm font-medium text-slate-700">
                  Email
                </label>
                <OrderFieldControl
                  newVersion={newVersion}
                  id="order-input-email"
                  type="email"
                  value={formData.email || ""}
                  onChange={(e) => handleChange("email", e.target.value)}
                  onBlur={saveOnBlur}
                  className="w-full text-sm border-slate-200 rounded-lg px-3 py-2 shadow-sm focus:border-brand-500 focus:ring-brand-500 transition-all"
                  disabled={isApproved}
                />
              </div>
            </div>
            {review && <OrderReviewStatus project={project} review={review} />}
          </section>

          {/* Project Details */}
          <section id="order-project" aria-labelledby="order-project-heading" tabIndex={newVersion ? -1 : undefined} className="order-sheet bg-white border border-slate-200 rounded-xl p-6 shadow-sm">
            <h4 id="order-project-heading" className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-6 flex items-center gap-2">
              <Building className="h-4 w-4" /> Project Details
            </h4>
            <div className="order-project-fields space-y-6">
              <div className="order-field-grid grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="md:col-span-2 space-y-2">
                  <label htmlFor="order-input-projectAddress" className="text-sm font-medium text-slate-700">
                    Project Address<AiBadge field="projectAddress" />
                  </label>
                  <OrderFieldControl
                    newVersion={newVersion}
                    id="order-input-projectAddress"
                    type="text"
                    value={formData.projectAddress || ""}
                    onChange={(e) =>
                      handleChange("projectAddress", e.target.value)
                    }
                    onBlur={saveOnBlur}
                    className="w-full text-sm border-slate-200 rounded-lg px-3 py-2 shadow-sm focus:border-brand-500 focus:ring-brand-500 transition-all"
                    disabled={isApproved}
                  />
                </div>
                <div className="space-y-2">
                  <label htmlFor="order-input-projectStartDate" className="text-sm font-medium text-slate-700">
                    Start Date<AiBadge field="projectStartDate" />
                  </label>
                  <OrderFieldControl
                    newVersion={newVersion}
                    id="order-input-projectStartDate"
                    rawDate={formData.projectStartDate}
                    type="date"
                    value={startInputDay}
                    onChange={(e) =>
                      handleChange(
                        "projectStartDate",
                        fromDateInputFormat(e.target.value, newVersion),
                      )
                    }
                    onBlur={saveOnBlur}
                    className="w-full text-sm border-slate-200 rounded-lg px-3 py-2 shadow-sm focus:border-brand-500 focus:ring-brand-500 transition-all"
                    disabled={isApproved}
                  />
                </div>
                <div className="space-y-2">
                  <label htmlFor="order-input-projectFinishDate" className="text-sm font-medium text-slate-700">
                    Finish Date<AiBadge field="projectFinishDate" />
                  </label>
                  <OrderFieldControl
                    newVersion={newVersion}
                    id="order-input-projectFinishDate"
                    rawDate={formData.projectFinishDate}
                    type="date"
                    value={finishInputDay}
                    onChange={(e) =>
                      handleChange(
                        "projectFinishDate",
                        fromDateInputFormat(e.target.value, newVersion),
                      )
                    }
                    onBlur={saveOnBlur}
                    className="w-full text-sm border-slate-200 rounded-lg px-3 py-2 shadow-sm focus:border-brand-500 focus:ring-brand-500 transition-all"
                    disabled={isApproved}
                    aria-describedby={invalidProjectDates ? "finish-before-start" : undefined}
                  />
                </div>
                {invalidProjectDates && (
                  <p id="finish-before-start" role="status" className="md:col-span-2 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                    <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                    The finish date is before the start date. Check both dates against the plans before generating documents.
                  </p>
                )}
                <div className="order-drawings md:col-span-2 space-y-3">
                  <label htmlFor="order-input-civilDrawingsLink" className="text-sm font-medium text-slate-700">
                    Civil Drawings Link (from Web Order)
                  </label>
                  <div className="flex gap-2">
                    <OrderFieldControl
                      newVersion={newVersion}
                      id="order-input-civilDrawingsLink"
                      type="text"
                      value={formData.civilDrawingsLink || ""}
                      onChange={(e) =>
                        handleChange("civilDrawingsLink", e.target.value)
                      }
                      onBlur={saveOnBlur}
                      placeholder="https://dropbox.com/path/to/drawings..."
                      className="flex-1 text-sm border-slate-200 rounded-lg px-3 py-2 shadow-sm focus:border-brand-500 focus:ring-brand-500 transition-all"
                      disabled={isApproved}
                    />
                    {(newVersion ? getAvailableDocumentLink(formData.civilDrawingsLink) : formData.civilDrawingsLink) && (
                      <a
                        href={formData.civilDrawingsLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:text-brand-600 hover:border-brand-300 transition-colors"
                        title="Open link"
                      >
                        <ExternalLink className="h-4 w-4" />
                      </a>
                    )}
                  </div>

                  {/* Dropbox link quality warning */}
                  {formData.civilDrawingsLink && !formData.civilDrawingsLink.includes("dl=1") && formData.civilDrawingsLink.includes("dropbox.com") && (
                    <p className="text-[11px] text-amber-600 flex items-center gap-1.5 mt-1">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      Shared Dropbox links may not be directly downloadable. Use "Upload PDF directly" for best results.
                    </p>
                  )}

                  {/* AI Plan Analysis */}
                  <div className="order-plan-analysis rounded-lg border border-slate-200 p-4 mt-1 space-y-3">
                      {/* File Upload */}
                      <div className="order-upload flex items-center gap-2">
                        <label className="flex items-center gap-2 px-3 py-2 text-sm border border-dashed border-slate-300 rounded-lg cursor-pointer hover:border-violet-400 hover:text-violet-600 transition-colors">
                          <Upload className="h-4 w-4 text-slate-400" />
                          <span className="text-slate-500">
                            {uploadedFile ? uploadedFile.name : "Upload PDF (max 1 GB)"}
                          </span>
                          <input
                            type="file"
                            accept="application/pdf"
                            className="hidden"
                            onChange={(e) => {
                              const file = e.target.files?.[0] ?? null;
                              selectDrawing(file);
                              if (newVersion && file && formData.plansUploaded) {
                                setVerificationResetFields(["Civil Drawings PDF"]);
                                handleChange("plansUploaded", false);
                              }
                            }}
                            disabled={isApproved}
                          />
                        </label>
                        {uploadedFile && (
                          <button
                            onClick={() => selectDrawing(null)}
                            className="p-1.5 rounded text-slate-400 hover:text-red-500 transition-colors"
                            title="Remove file"
                          >
                            <XCircle className="h-4 w-4" />
                          </button>
                        )}
                      </div>

                      {/* Analyze Button */}
                      <button
                        onClick={handleAnalyzePlans}
                        disabled={isAnalyzing || isApproved || (!formData.civilDrawingsLink && !uploadedFile)}
                        className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg text-white bg-violet-600 hover:bg-violet-700 disabled:opacity-50 disabled:cursor-not-allowed shadow-sm shadow-violet-600/20 transition-colors"
                      >
                        {isAnalyzing ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Analyzing... (1-3 min for large plan sets)
                          </>
                        ) : (
                          <>
                            <Sparkles className="h-4 w-4" />
                            Analyze Civil Plans
                          </>
                        )}
                      </button>

                      {/* Analysis Result */}
                      {formData.planAnalysisSummary ? (
                        <PlanResult open={newVersion || undefined} className="order-plan-result rounded-lg border border-violet-200 bg-violet-50/50 p-4 space-y-3">
                          {newVersion && <summary>Recorded plan analysis</summary>}
                          <h5 className="text-xs font-bold text-violet-700 uppercase tracking-wider flex items-center gap-1.5">
                            <Sparkles className="h-3.5 w-3.5" />
                            AI Plan Analysis
                            {formData.planAnalysisDate && (
                              <span className="ml-auto text-[10px] font-normal text-violet-400 normal-case tracking-normal">
                                {new Date(formData.planAnalysisDate).toLocaleDateString()}
                              </span>
                            )}
                          </h5>
                          <p className="text-sm text-slate-600 leading-relaxed">
                            {formData.planAnalysisSummary}
                          </p>
                          {/* Field extraction results */}
                          {formData.planAnalysisRaw && (
                            <div className="pt-2 border-t border-violet-100 space-y-3">
                              {/* Short fields grid */}
                              <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                                {([
                                  {
                                    label: "Disturbed Area",
                                    key: "estimatedDisturbedArea",
                                    val: formData.planAnalysisRaw.estimatedDisturbedArea?.value ? `${formData.planAnalysisRaw.estimatedDisturbedArea.value} ac` : null,
                                    sub: formData.planAnalysisRaw.estimatedDisturbedArea?.method === "explicit_label"
                                      ? null
                                      : formData.planAnalysisRaw.estimatedDisturbedArea?.details || null,
                                  },
                                  {
                                    label: "Total Project Area",
                                    key: "totalProjectArea",
                                    val: formData.planAnalysisRaw.totalProjectArea?.value ? `${formData.planAnalysisRaw.totalProjectArea.value} ac` : null,
                                    sub: formData.planAnalysisRaw.totalProjectArea?.method === "explicit_label"
                                      ? null
                                      : formData.planAnalysisRaw.totalProjectArea?.details || null,
                                  },
                                  { label: "Owner", val: formData.planAnalysisRaw.ownerName, key: "ownerName" },
                                  { label: "Site Address", val: formData.planAnalysisRaw.siteAddress, key: "siteAddress" },
                                  { label: "Phone", val: formData.planAnalysisRaw.ownerPhone, key: "ownerPhone" },
                                  { label: "Contact", val: formData.planAnalysisRaw.contactPerson, key: "contactPerson" },
                                  { label: "Email", val: formData.planAnalysisRaw.ownerEmail, key: "ownerEmail" },
                                  { label: "Start Date", val: formData.planAnalysisRaw.projectStartDate, key: "projectStartDate" },
                                  { label: "Finish Date", val: formData.planAnalysisRaw.projectFinishDate, key: "projectFinishDate" },
                                  { label: "Waterway", val: formData.planAnalysisRaw.nearestWaterbody, key: "nearestWaterbody" },
                                ] as { label: string; val: string | null; sub?: string | null; key?: string }[]).map(({ label, val, sub, key }) => {
                                  const found = val && val !== "N/A" && val !== "null";
                                  const ev = key ? formData.planAnalysisRaw?.evidence?.[key] : null;
                                  const estimated = found && (ev ? ev.confidence === "low" : !!sub);
                                  return (
                                    <div key={label} className="text-[11px] min-w-0">
                                      <div className="flex items-baseline gap-1">
                                        <span className={found ? "text-emerald-500" : "text-slate-300"}>{found ? "✓" : "✗"}</span>
                                        <span className="text-slate-400 shrink-0">{label}:</span>
                                        <span className={cn("truncate", found ? "text-slate-700" : "text-slate-300")}>{found ? val : "not found"}</span>
                                        {estimated && (
                                          <span className="text-amber-500 shrink-0" title={sub || ev?.quote || ""}>⚠ estimated</span>
                                        )}
                                      </div>
                                      {found && ev?.quote && (
                                        <div className="pl-3 text-[10px] text-slate-400 truncate" title={`Page ${ev.page}${ev.sheet ? `, sheet ${ev.sheet}` : ""}: "${ev.quote}"`}>
                                          {ev.sheet ? `Sheet ${ev.sheet}` : `Page ${ev.page}`}: "{ev.quote}"
                                          {ev.verified === "text" && <span className="text-emerald-500"> · matches PDF text</span>}
                                          {ev.verified === "not_in_text" && <span className="text-amber-500"> · check sheet</span>}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                              {formData.planAnalysisRaw.exhibitSheets && (
                                <div className="text-[11px] text-slate-500">
                                  <span className="text-slate-400">Exhibit sheets:</span>{" "}
                                  {[
                                    ["Site map", formData.planAnalysisRaw.exhibitSheets.siteMap],
                                    ["Erosion control", formData.planAnalysisRaw.exhibitSheets.erosionControl],
                                  ]
                                    .filter(([, v]) => Array.isArray(v) && v.length)
                                    .map(([k, v]) => `${k} ${(v as string[]).join(", ")}`)
                                    .join(" · ") || "not found"}
                                </div>
                              )}
                              {/* Long text fields — show actual content */}
                              {[
                                { label: "Soil Data", val: formData.planAnalysisRaw.soilComposition },
                                { label: "Waterbody Impairment", val: formData.planAnalysisRaw.waterbodyImpairment },
                                { label: "Endangered Species", val: formData.planAnalysisRaw.endangeredSpecies },
                                { label: "Historical Places", val: formData.planAnalysisRaw.historicalPlacesNotes },
                                { label: "Project Description", val: formData.planAnalysisRaw.projectDescription },
                                { label: "Sequence of Activities", val: formData.planAnalysisRaw.sequenceOfActivities },
                              ].map(({ label, val }) => {
                                const clean = val ? stripMarkdown(val) : val;
                                const found = clean && clean !== "N/A" && clean !== "null";
                                return (
                                  <div key={label} className="text-[11px]">
                                    <div className="flex items-center gap-1 mb-0.5">
                                      <span className={found ? "text-emerald-500" : "text-slate-300"}>{found ? "✓" : "✗"}</span>
                                      <span className="text-slate-500 font-semibold">{label}</span>
                                    </div>
                                    {found ? (
                                      <p className="text-slate-600 leading-relaxed whitespace-pre-line pl-3 border-l-2 border-violet-100">
                                        {clean}
                                      </p>
                                    ) : (
                                      <p className="text-slate-300 pl-3">not found</p>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                          {/* Empty state hint when many fields not found */}
                          {(() => {
                            const raw = formData.planAnalysisRaw;
                            if (!raw) return null;
                            const notFoundCount = [raw.ownerName, raw.ownerPhone, raw.siteAddress, raw.projectStartDate, raw.projectFinishDate, raw.soilComposition, raw.nearestWaterbody]
                              .filter(v => !v || v === "N/A" || v === "null").length;
                            return notFoundCount >= 4 ? (
                              <p className="text-[10px] text-amber-500 flex items-center gap-1.5 pt-1">
                                <AlertTriangle className="h-3 w-3 shrink-0" />
                                Many fields not found — this may be a scanned/image PDF. Text-based PDFs yield better results.
                              </p>
                            ) : null;
                          })()}
                          {/* Token usage */}
                          {formData.planAnalysisRaw?._usage && (
                            <div className="flex items-center gap-1.5 pt-2 border-t border-violet-100 text-[10px] text-violet-400">
                              <Zap className="h-3 w-3 shrink-0" />
                              <span>
                                {formData.planAnalysisRaw._usage.pdfPages != null && (
                                  <>{formData.planAnalysisRaw._usage.pdfPages}pp · </>
                                )}
                                {formData.planAnalysisRaw._usage.inputTokens.toLocaleString()} in
                                {" / "}
                                {formData.planAnalysisRaw._usage.outputTokens.toLocaleString()} out
                                {formData.planAnalysisRaw._usage.thoughtsTokens > 0 && ` / ${formData.planAnalysisRaw._usage.thoughtsTokens.toLocaleString()} thinking`}
                                {" — "}
                                ~${formData.planAnalysisRaw._usage.estimatedCostUSD.toFixed(5)} total
                              </span>
                            </div>
                          )}
                        </PlanResult>
                      ) : (
                        <div className="order-plan-empty rounded-lg border border-violet-200 bg-violet-50/50 p-4 space-y-2">
                          <h5 className="text-xs font-bold text-violet-700 uppercase tracking-wider flex items-center gap-1.5">
                            <Sparkles className="h-3.5 w-3.5" />
                            AI Plan Analysis
                          </h5>
                          <p className="text-sm text-slate-500">
                            Gemini will analyze civil drawings and auto-fill disturbed area, coordinates, soil, waterway, project description, activities, owner info, and more.
                          </p>
                        </div>
                      )}
                  </div>
                </div>
              </div>
              <div className="space-y-2">
                <label htmlFor="order-input-projectDescription" className="text-sm font-medium text-slate-700">
                  Project Description<AiBadge field="projectDescription" />
                </label>
                <OrderFieldControl
                  multiline
                  newVersion={newVersion}
                  id="order-input-projectDescription"
                  value={formData.projectDescription || ""}
                  onChange={(e) =>
                    handleChange("projectDescription", e.target.value)
                  }
                  onBlur={saveOnBlur}
                  rows={3}
                  className="w-full text-sm border-slate-200 rounded-lg px-3 py-2 shadow-sm focus:border-brand-500 focus:ring-brand-500"
                  disabled={isApproved}
                />
              </div>

              <div className="space-y-2">
                <label htmlFor="order-input-sequenceActivities" className="text-sm font-medium text-slate-700">
                  Sequence of Major Activities<AiBadge field="sequenceActivities" />
                </label>
                <OrderFieldControl
                  multiline
                  newVersion={newVersion}
                  id="order-input-sequenceActivities"
                  value={formData.sequenceActivities || ""}
                  onChange={(e) =>
                    handleChange("sequenceActivities", e.target.value)
                  }
                  onBlur={saveOnBlur}
                  rows={6}
                  className="w-full text-sm border-slate-200 rounded-lg px-3 py-2 shadow-sm focus:border-brand-500 focus:ring-brand-500 font-mono"
                  placeholder="e.g., Site prep, utilities, paving, construction, landscaping..."
                  disabled={isApproved}
                />
              </div>

              <div className="space-y-2 pt-4 border-t border-slate-100">
                <label htmlFor="order-input-specialRequirements" className="text-sm font-medium text-slate-700 flex items-center gap-2">
                  <ClipboardList className="h-4 w-4 text-slate-400" />
                  Notes / Special Requirements
                </label>
                <OrderFieldControl
                  multiline
                  newVersion={newVersion}
                  id="order-input-specialRequirements"
                  value={formData.specialRequirements || ""}
                  onChange={(e) =>
                    handleChange("specialRequirements", e.target.value)
                  }
                  onBlur={saveOnBlur}
                  rows={4}
                  className="w-full text-sm border-slate-200 rounded-lg px-3 py-2 shadow-sm focus:border-brand-500 focus:ring-brand-500 bg-slate-50/50"
                  placeholder="Additional notes from job order..."
                  disabled={isApproved}
                />
              </div>

              <div className="space-y-2">
                <label htmlFor="order-input-landDisturbanceArea" className="text-sm font-medium text-slate-700">
                  Est. Acres Disturbed<AiBadge field="landDisturbanceArea" />
                </label>
                <OrderFieldControl
                  newVersion={newVersion}
                  id="order-input-landDisturbanceArea"
                  type="number"
                  value={historicalArea && !isApproved ? "" : formData.landDisturbanceArea ?? ""}
                  onChange={(e) =>
                    handleChange(
                      "landDisturbanceArea",
                      e.target.value === "" ? null : parseFloat(e.target.value),
                    )
                  }
                  onBlur={saveOnBlur}
                  className="w-full text-sm border-slate-200 rounded-lg px-3 py-2 shadow-sm focus:border-brand-500 focus:ring-brand-500 transition-all"
                  placeholder="e.g., 2.5"
                  disabled={isApproved}
                />
                {historicalArea && !isApproved && <p className="text-sm text-amber-800">
                  Recorded acreage: {historicalArea}. Enter an exact number to replace it.
                </p>}
              </div>
            </div>
            {review && <OrderReviewStatus project={project} review={review} />}
          </section>

          {/* Location & Environmental */}
          <section id="order-environment" aria-labelledby="order-environment-heading" tabIndex={newVersion ? -1 : undefined} className="order-sheet bg-white border border-slate-200 rounded-xl p-6 shadow-sm">
            <h4 id="order-environment-heading" className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-6 flex items-center gap-2">
              <Map className="h-4 w-4" /> Location & Environmental
            </h4>
            {review ? <OrderLookupWarnings review={review} /> : lookupWarnings.length > 0 && (
              <div role="note" aria-label="Lookup review" className="mb-6 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm leading-relaxed text-amber-900">
                <p className="font-semibold flex items-center gap-2"><AlertTriangle className="h-4 w-4 shrink-0" />Lookup review</p>
                <ul className="mt-1 space-y-1 list-disc pl-5">
                  {lookupWarnings.map((warning, index) => <li key={index} className="break-words">{warning}</li>)}
                </ul>
              </div>
            )}
            <div className="order-field-grid grid grid-cols-1 md:grid-cols-2 gap-x-12 gap-y-8">
              <div id="order-field-coordinates" tabIndex={newVersion ? -1 : undefined} className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-medium text-slate-700">
                    Coordinates
                    {(formData.aiFilledFields?.includes("latitude") || formData.aiFilledFields?.includes("longitude")) && (
                      <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-violet-600 bg-violet-50 border border-violet-200 rounded px-1 py-0.5 ml-1.5 align-middle leading-none">
                        <Sparkles className="h-2.5 w-2.5" />AI Civil Drawings
                      </span>
                    )}
                  </label>
                  <OrderMapLink latitude={formData.latitude} longitude={formData.longitude} newVersion={newVersion} />
                </div>
                <div className="order-coordinate-pair flex gap-2">
                  {newVersion && <label htmlFor="order-input-latitude">Latitude</label>}
                  <OrderFieldControl
                    newVersion={newVersion}
                    id="order-input-latitude"
                    aria-label="Latitude"
                    type="text"
                    value={formData.latitude || ""}
                    onChange={(e) => handleChange("latitude", e.target.value)}
                    onBlur={saveOnBlur}
                    className="flex-1 text-sm border-slate-200 rounded-lg px-3 py-2 shadow-sm focus:border-brand-500 focus:ring-brand-500 transition-all"
                    placeholder="Lat"
                    disabled={isApproved}
                  />
                  {newVersion && <label htmlFor="order-input-longitude">Longitude</label>}
                  <OrderFieldControl
                    newVersion={newVersion}
                    id="order-input-longitude"
                    aria-label="Longitude"
                    type="text"
                    value={formData.longitude || ""}
                    onChange={(e) => handleChange("longitude", e.target.value)}
                    onBlur={saveOnBlur}
                    className="flex-1 text-sm border-slate-200 rounded-lg px-3 py-2 shadow-sm focus:border-brand-500 focus:ring-brand-500 transition-all"
                    placeholder="Long"
                    disabled={isApproved}
                  />
                </div>
                  {environmentalSaveHint("latitude") || environmentalSaveHint("longitude")}
              </div>

              <div className="space-y-3">
                <label htmlFor="order-input-state" className="text-sm font-medium text-slate-700">
                  State (full name)
                </label>
                <OrderFieldControl
                  newVersion={newVersion}
                  id="order-input-state"
                  type="text"
                  value={formData.state || ""}
                  onChange={(e) => handleChange("state", e.target.value)}
                  onBlur={saveOnBlur}
                  className="w-full text-sm border-slate-200 rounded-lg px-3 py-2 shadow-sm focus:border-brand-500 focus:ring-brand-500 transition-all"
                  placeholder="e.g., Arkansas, Texas, Florida"
                  disabled={isApproved}
                />
              </div>

              <div id="order-field-county" tabIndex={newVersion ? -1 : undefined} className="space-y-3">
                <label htmlFor="order-input-county" className="text-sm font-medium text-slate-700">
                  County
                </label>
                <OrderFieldControl
                  newVersion={newVersion}
                  id="order-input-county"
                  type="text"
                  value={formData.county || ""}
                  onChange={(e) => handleChange("county", e.target.value)}
                  onBlur={saveOnBlur}
                  className="w-full text-sm border-slate-200 rounded-lg px-3 py-2 shadow-sm focus:border-brand-500 focus:ring-brand-500 transition-all"
                  disabled={isApproved}
                />
                  {environmentalSaveHint("county")}
              </div>

              <div className="space-y-3">
                <label htmlFor="order-input-city" className="text-sm font-medium text-slate-700">
                  City
                </label>
                <OrderFieldControl
                  newVersion={newVersion}
                  id="order-input-city"
                  type="text"
                  value={formData.city || ""}
                  onChange={(e) => handleChange("city", e.target.value)}
                  onBlur={saveOnBlur}
                  className="w-full text-sm border-slate-200 rounded-lg px-3 py-2 shadow-sm focus:border-brand-500 focus:ring-brand-500 transition-all"
                  placeholder="e.g., Chalmette"
                  disabled={isApproved}
                />
              </div>

              {getTemplateName(
                project.stateTemplateId || project.stateTemplateName,
              )?.includes("Texas") && (
                <div className="space-y-2">
                  <label htmlFor="order-input-tceqSegment" className="text-sm font-medium text-slate-700">
                    TCEQ Segment
                  </label>
                  <OrderFieldControl
                    newVersion={newVersion}
                    id="order-input-tceqSegment"
                    type="text"
                    value={formData.tceqSegment || ""}
                    onChange={(e) =>
                      handleChange("tceqSegment", e.target.value)
                    }
                    onBlur={saveOnBlur}
                    className="w-full text-sm border-slate-200 rounded-lg px-3 py-2 shadow-sm focus:border-brand-500 focus:ring-brand-500 transition-all"
                    disabled={isApproved}
                  />
                </div>
              )}

              <div id="order-field-ms4" tabIndex={newVersion ? -1 : undefined} className="space-y-2">
                <label htmlFor="order-input-ms4Operator" className="text-sm font-medium text-slate-700">
                  MS4 Operator
                </label>
                <OrderFieldControl
                  newVersion={newVersion}
                  id="order-input-ms4Operator"
                  type="text"
                  value={formData.ms4Operator || ""}
                  onChange={(e) => handleChange("ms4Operator", e.target.value)}
                  onBlur={saveOnBlur}
                  className="w-full text-sm border-slate-200 rounded-lg px-3 py-2 shadow-sm focus:border-brand-500 focus:ring-brand-500 transition-all"
                  disabled={isApproved}
                />
                  {environmentalSaveHint("ms4Operator")}
                  {environmentalFieldNote("ms4Operator")}
              </div>

              <div id="order-field-waterway" tabIndex={newVersion ? -1 : undefined} className="md:col-span-2 space-y-2">
                <div className="flex items-center justify-between">
                  <label htmlFor="order-input-waterway" className="text-sm font-medium text-slate-700">
                    Contributing Waterbodies<AiBadge field="waterway" />
                  </label>
                  <a
                    href={formatWaterwayUrl(formData.projectAddress || "")}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs text-brand-600 hover:text-brand-800 flex items-center hover:underline"
                  >
                    View Source <ExternalLink className="h-3 w-3 ml-1" />
                  </a>
                </div>
                <OrderFieldControl
                  newVersion={newVersion}
                  id="order-input-waterway"
                  type="text"
                  value={formData.waterway || ""}
                  onChange={(e) => handleChange("waterway", e.target.value)}
                  onBlur={saveOnBlur}
                  className="w-full text-sm border-slate-200 rounded-lg px-3 py-2 shadow-sm focus:border-brand-500 focus:ring-brand-500 transition-all"
                  disabled={isApproved}
                />
                  {environmentalSaveHint("waterway")}
                  {environmentalFieldNote("waterway")}
              </div>

              <div className="order-soil-species md:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-6">
                <div id="order-field-soil" tabIndex={newVersion ? -1 : undefined} className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label htmlFor="order-input-soilData" className="text-sm font-medium text-slate-700">
                      Soil Data<AiBadge field="soilData" />
                    </label>
                    <a
                      href="https://websoilsurvey.nrcs.usda.gov/app/WebSoilSurvey.aspx"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs text-brand-600 hover:text-brand-800 flex items-center hover:underline"
                    >
                      View Source <ExternalLink className="h-3 w-3 ml-1" />
                    </a>
                  </div>
                  <OrderFieldControl
                    multiline
                    newVersion={newVersion}
                    id="order-input-soilData"
                    value={formData.soilData || ""}
                    onChange={(e) => handleChange("soilData", e.target.value)}
                    onBlur={saveOnBlur}
                    className="w-full text-sm border-slate-200 rounded-lg px-3 py-2 shadow-sm focus:border-brand-500 focus:ring-brand-500 min-h-[80px]"
                    disabled={isApproved}
                  />
                  {environmentalSaveHint("soilData")}
                  {environmentalFieldNote("soilData")}
                </div>

                <div id="order-field-species" tabIndex={newVersion ? -1 : undefined} className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label htmlFor="order-input-endangeredSpecies" className="text-sm font-medium text-slate-700">
                      Endangered Species<AiBadge field="endangeredSpecies" />
                    </label>
                    <a
                      href={`https://ecos.fws.gov/ecp/report/species-listings-by-current-range-county?fips=${
                        formData.countyFips || ""
                      }`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs text-brand-600 hover:text-brand-800 flex items-center hover:underline"
                    >
                      View Source <ExternalLink className="h-3 w-3 ml-1" />
                    </a>
                  </div>
                  <OrderFieldControl
                    multiline
                    newVersion={newVersion}
                    id="order-input-endangeredSpecies"
                    value={formData.endangeredSpecies || ""}
                    onChange={(e) =>
                      handleChange("endangeredSpecies", e.target.value)
                    }
                    onBlur={saveOnBlur}
                    className="w-full text-sm border-slate-200 rounded-lg px-3 py-2 shadow-sm focus:border-brand-500 focus:ring-brand-500 min-h-[80px]"
                    disabled={isApproved}
                  />
                  {environmentalSaveHint("endangeredSpecies")}
                  {environmentalFieldNote("endangeredSpecies")}
                </div>
              </div>
            </div>
            {review && <OrderReviewStatus project={project} review={review} />}
          </section>

          {/* SWPPP Specifics */}
          <section id="order-swppp" aria-labelledby="order-swppp-heading" tabIndex={newVersion ? -1 : undefined} className="order-sheet bg-white border border-slate-200 rounded-xl p-6 shadow-sm relative overflow-hidden group/swppp">
            <div className="order-coming-badge absolute inset-0 bg-slate-50/40 backdrop-blur-[1px] z-10 flex items-center justify-center opacity-0 group-hover/swppp:opacity-100 transition-opacity">
              <span className="bg-slate-900 text-white text-[10px] font-bold px-2 py-1 rounded uppercase tracking-widest shadow-xl">
                Coming Soon
              </span>
            </div>
            <div className="order-coming-content opacity-40 pointer-events-none grayscale">
              <h4 id="order-swppp-heading" className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-6 flex items-center gap-2">
                <ShieldCheck className="h-4 w-4" /> SWPPP Specifics
              </h4>
              <div className="order-field-grid grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                  <label className="text-sm font-medium text-slate-700">
                    NOI Acknowledgement
                  </label>
                  <div className="flex flex-col gap-2">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="noiType"
                        checked={formData.noiType === "Large"}
                        onChange={() => handleChange("noiType", "Large")}
                        className="text-brand-600 focus:ring-brand-500"
                        disabled={newVersion || isApproved}
                      />
                      <span className="text-sm text-slate-600">
                        Large Construction Site
                      </span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="noiType"
                        checked={formData.noiType === "Small"}
                        onChange={() => handleChange("noiType", "Small")}
                        className="text-brand-600 focus:ring-brand-500"
                        disabled={newVersion || isApproved}
                      />
                      <span className="text-sm text-slate-600">
                        Small Construction Site
                      </span>
                    </label>
                  </div>
                </div>

                <div className="md:col-span-2 space-y-4 pt-4 border-t border-slate-100">
                  <div className="space-y-2">
                    <label htmlFor="order-input-swppp-swpppProjectDescription" className="text-sm font-medium text-slate-700">
                      SWPPP Document Description
                    </label>
                    <OrderFieldControl
                      multiline
                      newVersion={newVersion}
                      id="order-input-swppp-swpppProjectDescription"
                      value={formData.swpppProjectDescription || ""}
                      onChange={(e) =>
                        handleChange("swpppProjectDescription", e.target.value)
                      }
                      rows={3}
                      className="w-full text-sm border-slate-200 rounded-lg px-3 py-2 shadow-sm focus:border-brand-500 focus:ring-brand-500 bg-slate-50/30"
                      placeholder="This description will appear in the SWPPP document..."
                      disabled={newVersion || isApproved}
                    />
                  </div>

                  <div className="space-y-2">
                    <label htmlFor="order-input-swppp-sequenceActivities" className="text-sm font-medium text-slate-700">
                      Sequence of Major Activities
                    </label>
                    <OrderFieldControl
                      multiline
                      newVersion={newVersion}
                      id="order-input-swppp-sequenceActivities"
                      value={formData.sequenceActivities || ""}
                      onChange={(e) =>
                        handleChange("sequenceActivities", e.target.value)
                      }
                      rows={6}
                      className="w-full text-sm border-slate-200 rounded-lg px-3 py-2 shadow-sm focus:border-brand-500 focus:ring-brand-500 font-mono bg-slate-50/30"
                      disabled={newVersion || isApproved}
                    />
                  </div>
                </div>

                <div className="md:col-span-2 space-y-3">
                  <label className="text-sm font-medium text-slate-700 flex items-center gap-2">
                    <ClipboardList className="h-4 w-4 text-slate-400" /> Best
                    Management Practices
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {bmps.map((bmp) => (
                      <label
                        key={bmp}
                        className="flex items-center gap-2 cursor-pointer p-2 rounded hover:bg-slate-50 border border-transparent hover:border-slate-100"
                      >
                        <input
                          type="checkbox"
                          checked={
                            formData.bestManagementPractices?.includes(bmp) ||
                            false
                          }
                          onChange={() => toggleBMP(bmp)}
                          className="rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                          disabled={true}
                        />
                        <span className="text-sm text-slate-600">{bmp}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            </div>
            {review && <OrderReviewStatus project={project} review={review} />}
          </section>
        </div>

        {/* Sidebar Column */}
        <div className="space-y-6">
          {/* Quick Resources */}
          <section id="order-links" aria-labelledby="order-links-heading" tabIndex={newVersion ? -1 : undefined} className="order-sheet bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
            <h4 id="order-links-heading" className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] mb-3">
              {newVersion && <FolderOpen className="h-4 w-4" />} Quick Links
            </h4>
            <div className="flex flex-col gap-1">
              {[
                { href: newVersion ? documentFolderLink : project.folderLink, icon: FolderOpen, label: "Dropbox Folder" },
                { href: jobOrderFileLink, icon: FileText, label: "Job Order PDF" },
                { href: newVersion ? getAvailableDocumentLink(project.civilDrawingsLink) : project.civilDrawingsLink, icon: FileCode, label: "Civil Drawings" },
                { href: newVersion ? getAvailableDocumentLink(project.invoiceLink) : project.invoiceLink, icon: CreditCard, label: "Invoice" },
                { href: newVersion ? getAvailableDocumentLink(project.trelloLink) : project.trelloLink, icon: Trello, label: "Trello Card" },
              ].map(({ href, icon: Icon, label }) =>
                href ? (
                  <a
                    key={label}
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm text-slate-600 hover:text-brand-600 hover:bg-brand-50 transition-colors group"
                  >
                    <Icon className="h-4 w-4 text-slate-400 group-hover:text-brand-500 shrink-0" />
                    <span className="flex-1 truncate">{label}</span>
                    <ExternalLink className="h-3 w-3 text-slate-300 group-hover:text-brand-400 shrink-0" />
                  </a>
                ) : (
                  <div
                    key={label}
                    className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm text-slate-300 cursor-not-allowed"
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="flex-1 truncate">{label}</span>
                    {newVersion && <small>Unavailable</small>}
                  </div>
                )
              )}
            </div>
            {review && <OrderReviewStatus project={project} review={review} />}
          </section>

          {/* Actions Card */}
          <section id="order-actions" aria-labelledby="order-actions-heading" tabIndex={newVersion ? -1 : undefined}
            className={cn(
              "order-sheet rounded-xl border p-6 shadow-sm transition-all relative overflow-hidden",
              isApproved
                ? "bg-white border-green-200 ring-1 ring-green-500/10"
                : isManual
                  ? "bg-white border-orange-200 ring-1 ring-orange-500/10"
                  : isNew
                    ? "bg-white border-slate-200"
                    : "bg-white border-brand-200 ring-1 ring-brand-500/10",
            )}
          >
            {/* Status Indicator Bar */}
            <div
              className={cn(
                "absolute top-0 left-0 w-full h-1",
                isApproved
                  ? "bg-green-500"
                  : isManual
                    ? "bg-orange-500"
                    : isNew
                      ? "bg-slate-500"
                      : "bg-brand-500",
              )}
            />

            <div className="flex items-center justify-between gap-2 mb-2">
              <h4 id="order-actions-heading" className="text-sm font-bold text-slate-900 uppercase tracking-wider">
                Status & Actions
              </h4>
              {!isApproved && (
                <span
                  role="status"
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium border",
                    isSaving
                      ? "bg-blue-50 text-blue-700 border-blue-200"
                      : hasUnsavedChanges
                        ? "bg-amber-50 text-amber-800 border-amber-200"
                        : savedToast
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-slate-50 text-slate-500 border-slate-200",
                  )}
                >
                  {isSaving ? "Saving..." : hasUnsavedChanges ? "Unsaved changes" : "Saved"}
                </span>
              )}
            </div>
            {!review && <p className="text-sm text-slate-500 mb-6 leading-relaxed">
              {isGenerated
                ? "Automated generation recorded. Check individual file links and review notes below; the full package and delivery still need separate review."
                : isApproved
                  ? "Approval recorded. Check individual file links below."
                  : isGenerationProblem
                    ? "Generation needs review. Check output details below, then retry when ready."
                    : isManual
                      ? "Marked for manual processing. Handled outside system."
                      : isNew
                        ? "Review request details. Accept to process or delete if invalid."
                        : "Review accuracy. Approve to trigger generation."}
            </p>}

            <div className="space-y-4">
              {!isApproved && !isManual && (
                <div className="space-y-3">
                  {newVersion && !getAvailableDocumentLink(formData.civilDrawingsLink) && !documentFolderLink && (
                    <p className="text-sm text-slate-600">No drawings or folder link is recorded. Obtain the civil plans separately before verifying them.</p>
                  )}
                  <label className="flex items-center p-3 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer hover:border-brand-300 transition-colors">
                    <input
                      type="checkbox"
                      checked={formData.plansUploaded || false}
                      onChange={(e) =>
                        handleChange("plansUploaded", e.target.checked)
                      }
                      className="h-4 w-4 text-brand-600 rounded border-slate-300 focus:ring-brand-500"
                    />
                    <span className="ml-3 text-sm font-medium text-slate-700 leading-tight">
                      {newVersion && !documentFolderLink ? "I have obtained and verified the civil plans for this order" : "I have verified civil plans are in the dropbox folder"}
                    </span>
                  </label>

                  <label className="flex items-center p-3 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer hover:border-brand-300 transition-colors">
                    <input
                      type="checkbox"
                      checked={formData.isIndustrial || false}
                      onChange={(e) =>
                        handleChange("isIndustrial", e.target.checked)
                      }
                      className="h-4 w-4 text-brand-600 rounded border-slate-300 focus:ring-brand-500"
                    />
                    <span className="ml-3 text-sm font-medium text-slate-700">
                      Is Industrial Project?
                    </span>
                  </label>
                </div>
              )}

              {isNew && (
                <div className="grid grid-cols-2 gap-3">
                  <button
                    onClick={handleDelete}
                    className="flex items-center justify-center px-4 py-2.5 border border-red-200 text-sm font-medium rounded-lg text-red-700 bg-white hover:bg-red-50 hover:border-red-300 transition-all shadow-sm"
                  >
                    Delete
                  </button>
                  <button
                    onClick={handleAccept}
                    disabled={isSaving}
                    className="flex items-center justify-center px-4 py-2.5 border border-transparent text-sm font-medium rounded-lg text-white bg-slate-900 hover:bg-slate-800 transition-all shadow-sm shadow-slate-900/10"
                  >
                    Accept
                  </button>
                </div>
              )}

              {canApprove && !isApproved && !isNew && (
                <>
                  <button
                    onClick={handleRetrigger}
                    disabled={isRetriggering || isSaving}
                    className="w-full flex items-center justify-center px-4 py-2.5 border border-amber-300 text-sm font-medium rounded-lg text-amber-900 bg-amber-50 hover:bg-amber-100 hover:border-amber-400 disabled:opacity-70 disabled:cursor-not-allowed transition-all shadow-sm"
                  >
                    {isRetriggering ? (
                      <>
                        <Loader2 className="animate-spin -ml-1 mr-2 h-4 w-4" />
                        Refreshing environmental data...
                      </>
                    ) : (
                      <>
                        <Loader2 className="-ml-1 mr-2 h-4 w-4" />
                        Refresh environmental data (Soil, Waterbodies, Endangered, MS4)
                      </>
                    )}
                  </button>

                  <button
                    onClick={handleApprove}
                    disabled={
                      isGenerating || isRetriggering || isSaving || (newVersion && isAnalyzing) ||
                      (!formData.plansUploaded && !formData.isIndustrial)
                    }
                    className="w-full flex items-center justify-center px-4 py-2.5 border border-transparent text-sm font-medium rounded-lg text-white bg-brand-600 hover:bg-brand-700 focus:ring-4 focus:ring-brand-500/20 disabled:opacity-70 disabled:cursor-not-allowed transition-all shadow-md shadow-brand-600/20"
                  >
                    {isGenerating ? (
                      <>
                        <Loader2 className="animate-spin -ml-1 mr-2 h-4 w-4" />
                        Processing...
                      </>
                    ) : (
                      <>
                        <CheckCircle className="-ml-1 mr-2 h-4 w-4" />
                        {formData.isIndustrial
                          ? "Confirm Manual Processing"
                          : "Approve & Generate"}
                      </>
                    )}
                  </button>
                  {approveHint && (
                    <p className="text-xs text-slate-600 leading-relaxed" role="status">
                      {approveHint}
                    </p>
                  )}
                </>
              )}

              {(isApproved || isManual) && (
                <>
                  {!newVersion && <div
                    className={cn(
                      "flex items-center justify-center p-3 rounded-lg border font-medium text-sm",
                      isManual
                        ? "bg-orange-50 text-orange-700 border-orange-200"
                        : "bg-green-50 text-green-700 border-green-200",
                    )}
                  >
                    {isManual ? (
                      <>
                        <AlertTriangle className="h-4 w-4 mr-2" /> Manual
                        Processing
                      </>
                    ) : (
                      <>
                        <CheckCircle className="h-4 w-4 mr-2" /> {isGenerated ? "Generated" : project.status === "Ready" ? "Ready" : "Approved"}
                      </>
                    )}
                  </div>}

                  <button
                    onClick={handleRetrigger}
                    disabled={isRetriggering || isSaving}
                    className="w-full flex items-center justify-center px-4 py-2.5 border border-amber-300 text-sm font-medium rounded-lg text-amber-900 bg-amber-50 hover:bg-amber-100 hover:border-amber-400 disabled:opacity-70 disabled:cursor-not-allowed transition-all shadow-sm"
                  >
                    {isRetriggering ? (
                      <>
                        <Loader2 className="animate-spin -ml-1 mr-2 h-4 w-4" />
                        Refreshing environmental data...
                      </>
                    ) : (
                      <>
                        <Loader2 className="-ml-1 mr-2 h-4 w-4" />
                        Refresh environmental data (Soil, Waterbodies, Endangered, MS4)
                      </>
                    )}
                  </button>

                  {isGenerated && (
                    <button
                      onClick={handleGenerateAgain}
                      disabled={isGenerating || isRetriggering || isSaving}
                      className="w-full flex items-center justify-center px-4 py-2.5 border border-transparent text-sm font-medium rounded-lg text-white bg-brand-600 hover:bg-brand-700 disabled:opacity-70 disabled:cursor-not-allowed transition-all shadow-sm"
                    >
                      {isGenerating ? "Starting generation..." : "Generate again"}
                    </button>
                  )}
                </>
              )}
            </div>
            {review && <OrderReviewStatus project={project} review={review} />}
          </section>

          {/* Generated Documents Links */}
          <section id="order-documents" aria-labelledby="order-documents-heading" tabIndex={newVersion ? -1 : undefined} className="order-sheet space-y-3">
            <h4 id="order-documents-heading" className="text-xs font-bold text-slate-400 uppercase tracking-wider flex items-center gap-2">
              <FileText className="h-4 w-4" /> Documents to be Generated
            </h4>
            <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
              <p className="text-sm font-semibold text-slate-800">
                {recordedFileCount} of {documentTargets.length} file links recorded
              </p>
              <p className="text-xs leading-relaxed text-slate-600">
                Project status and folder links do not confirm document contents or customer delivery.
              </p>
              {project.generationState === "stale" && <p className="text-xs text-amber-800">Earlier inputs · results need a new review.</p>}
              {generationNote && <p role="note" aria-label="Document review" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm leading-relaxed text-amber-900 break-words"><span className="font-semibold">Document review: </span>{generationNote}</p>}
              {documentFolderLink && (
                <a
                  href={documentFolderLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-brand-700 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2"
                >Check project folder<ExternalLink className="h-4 w-4" /></a>
              )}
              {dropboxConfigured && (dropboxLoading || dropboxFiles.length > 0) && (
                <div className="pt-2 border-t border-slate-100 space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Dropbox PDFs ({dropboxFiles.length})
                  </p>
                  {dropboxLoading ? (
                    <p className="text-xs text-slate-500 flex items-center gap-1.5">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> Checking Dropbox folder...
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {dropboxFiles.map((df) => (
                        <div
                          key={df.id || df.name}
                          className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-2"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-xs font-medium text-slate-800" title={df.name}>
                              {df.name}
                            </p>
                            <p className="text-[10px] text-slate-500">
                              {df.editableCandidate ? "Editable Job Order PDF" : "PDF Preview"}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setPreviewFileName(df.name)}
                            className="shrink-0 rounded-md border border-brand-200 bg-white px-2.5 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50"
                          >
                            {df.editableCandidate ? "Preview & Edit" : "Preview"}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="space-y-2">
              {documentTargets.map((doc) => {
                const automated =
                  isAutomatedDocument(doc) || doc === "Job Order PDF";
                const isManualTarget = !automated;
                const isProjectReady = project.status === "Ready";

                const receipt = currentResults?.[documentKeys[doc]];
                const docLink = receipt?.outcome === "produced"
                  ? getAvailableDocumentLink(receipt.url)
                  : receipt ? undefined : doc === "Job Order PDF" ? jobOrderFileLink : undefined;

                const isClickable = !!docLink;
                const Row = isClickable ? "a" : "div";
                const templateLink = getTemplateDocLink(
                  project.stateTemplateId || project.stateTemplateName,
                  doc,
                );

                return (
                  <div
                    key={doc}
                    className={cn(
                      "flex flex-col border rounded-xl transition-all overflow-hidden",
                      isClickable
                        ? "bg-white border-slate-200 shadow-sm"
                        : "bg-slate-50 border-slate-200 opacity-80",
                    )}
                  >
                    <Row
                      {...(docLink
                        ? { href: docLink, target: "_blank", rel: "noopener noreferrer" }
                        : {})}
                      className={cn(
                        "flex items-center p-3 group relative",
                        isClickable ? "cursor-pointer" : "cursor-default",
                      )}
                    >
                      <div
                        className={cn(
                          "h-8 w-8 rounded-lg flex items-center justify-center mr-3 transition-colors",
                          isClickable
                            ? "bg-brand-50 text-brand-600 group-hover:bg-brand-100"
                            : "bg-slate-200 text-slate-500",
                        )}
                      >
                        <FileText className="h-4 w-4" />
                      </div>
                      <div className="flex flex-col">
                        <span
                          className={cn(
                            "text-sm font-medium transition-colors",
                            isClickable
                              ? "text-slate-700 group-hover:text-brand-600"
                              : "text-slate-500",
                          )}
                        >
                          {doc}{" "}
                          {automated &&
                            !isManualTarget &&
                            doc !== "Job Order PDF" &&
                            "(Automated)"}
                        </span>
                        {isManualTarget && !receipt && (
                          <span className="text-[10px] text-orange-600 font-bold uppercase tracking-tight">
                            Manual - Pending Automation
                          </span>
                        )}
                        {receipt && receipt.outcome !== "produced" && (
                          <span className="text-xs font-medium text-slate-700">
                            {{failed:"Output failed",not_configured:"Not configured",review_required:"Needs review"}[receipt.outcome]}
                          </span>
                        )}
                        <span className="text-xs leading-relaxed text-slate-600">
                          {receipt ? receipt.outcome === "produced" ? newVersion && !docLink ? "File produced · Link unavailable" : "Provider file recorded" : receipt.reason : isClickable ? "File link recorded" : "Output unverified · File link unavailable"}
                        </span>
                        {automated && !receipt && !isClickable && project.status === "Approved for Generation" && (
                          <span className="text-xs leading-relaxed text-slate-600">
                            Approval recorded
                          </span>
                        )}
                        {automated && !receipt && !isApproved && !isGenerationProblem && !isClickable && !isProjectReady && (
                          <span className="text-[10px] text-slate-400 font-bold uppercase tracking-tight">
                            Awaiting Approval
                          </span>
                        )}
                      </div>
                      {isClickable && (
                        <ExternalLink className="h-3 w-3 ml-auto text-slate-400 group-hover:text-brand-400" />
                      )}
                    </Row>

                    {templateLink && (
                      <div className="px-3 pb-2 flex justify-end">
                        <a
                          href={templateLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[10px] font-bold text-brand-500 hover:text-brand-700 flex items-center gap-1 bg-brand-50/50 px-2 py-0.5 rounded-full transition-colors"
                        >
                          View Template Doc
                          <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                      </div>
                    )}
                  </div>
                );
              })}
              {files && files.earlier.length > 0 && <details className="rounded-lg border border-slate-200 p-3 text-sm">
              <summary className="cursor-pointer font-semibold">{project.generationState === "stale" ? "Results from earlier inputs" : "Results with unverified inputs"}</summary>
              <ul className="mt-2 space-y-2">{files.earlier.map(({name, receipt, link}) =>
                <li key={name}>{link ? <a className="text-brand-700 underline" href={link} target="_blank" rel="noopener noreferrer">{name} · Open earlier file</a> :
                  <span>{name} · {receipt.reason || (receipt.outcome === "produced" ? "File produced without a link" : receipt.outcome.replace(/_/g, " "))}</span>}</li>)}</ul>
            </details>}
          </div>
          </section>

          {/* Financials */}
          <section id="order-financials" aria-labelledby="order-financials-heading" tabIndex={newVersion ? -1 : undefined} className="order-sheet rounded-xl border border-slate-200 bg-slate-50/50 p-6 shadow-sm relative overflow-hidden group">
            <div className="order-coming-badge absolute inset-0 bg-slate-50/40 backdrop-blur-[1px] z-10 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
              <span className="bg-slate-900 text-white text-[10px] font-bold px-2 py-1 rounded uppercase tracking-widest shadow-xl">
                Coming Soon
              </span>
            </div>
            <div className="order-coming-content opacity-40 pointer-events-none grayscale">
              <h4 id="order-financials-heading" className="text-sm font-bold text-slate-900 uppercase tracking-wider mb-4 flex items-center gap-2">
                <DollarSign className="h-4 w-4" /> Financials
              </h4>
              <div className="space-y-4">
                <div className="space-y-2">
                  <label htmlFor="order-input-invoiceTotal" className="text-sm font-medium text-slate-700">
                    Invoice Total
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                      <span className="text-slate-500 sm:text-sm">$</span>
                    </div>
                    <input
                      id="order-input-invoiceTotal"
                      type="number"
                      value={newVersion ? (formData.invoiceTotal ?? "") : (formData.invoiceTotal || "")}
                      className="pl-7 w-full text-sm border-slate-200 rounded-lg px-3 py-2 shadow-sm"
                      placeholder="0.00"
                      readOnly
                    />
                  </div>
                </div>
                {(newVersion ? getAvailableDocumentLink(project.invoiceLink) : project.invoiceLink) ? (
                  <a
                    href={project.invoiceLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full flex items-center justify-center px-4 py-2.5 border border-slate-200 text-sm font-medium rounded-lg text-slate-700 bg-white shadow-sm hover:bg-slate-50 transition-colors"
                  >
                    <CreditCard className="-ml-1 mr-2 h-4 w-4" />
                    View Invoice
                  </a>
                ) : (
                  <button disabled={newVersion} className="w-full flex items-center justify-center px-4 py-2.5 border border-slate-200 text-sm font-medium rounded-lg text-slate-700 bg-white shadow-sm">
                    <CreditCard className="-ml-1 mr-2 h-4 w-4" />
                    Generate on QuickBooks
                  </button>
                )}
              </div>
            </div>
            {review && <OrderReviewStatus project={project} review={review} />}
          </section>
        </div>
      </div>
    </div>
    {previewFileName && (
      <OrderDocumentModal
        project={formData}
        fileName={previewFileName}
        folderLink={documentFolderLink}
        onClose={() => setPreviewFileName(null)}
        onOrderSynced={(updated) => {
          const prevBase = baseline.current;
          const reconciled = reconcileProjectSave(currentForm.current, prevBase, updated);
          baseline.current = preserveDirtyBaseline(currentForm.current, prevBase, updated);
          currentForm.current = reconciled;
          setFormData(reconciled);
          onSyncExternalProject?.(updated);
        }}
      />
    )}
    </>
  );
}
