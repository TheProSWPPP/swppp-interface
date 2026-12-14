import { stateCheckHold } from "../lib/stateCheckHold.js";
import type { Project } from "./data";
import { finishBeforeStart, parseWallDate } from "./documentQueue";
import type { ProjectDropboxFile } from "./lib/projectDocumentsApi";
import { orderFiles } from "./orderFiles";
import { hasRecordedAcreage, type OrderEnvironmentReview } from "./orderReview";
import { STATE_TEMPLATES, isAutomatedDocument } from "./templates";
import { toDateInputFormat } from "./utils";

export function knownTemplate(project: Project) {
  const selection = project.stateTemplateId || project.stateTemplateName;
  return STATE_TEMPLATES.some((t) => t.id === selection || t.name === selection);
}

export function inputChecks(p: Project, review: OrderEnvironmentReview) {
  const checks: { label: string; target: string; required: boolean }[] = [];
  const add = (label: string, target: string, required = false) => checks.push({ label, target, required });
  const stateHold = !p.isIndustrial && !!stateCheckHold(p);
  if (!p.isIndustrial) {
    if (!p.plansUploaded) add("Verify civil plans", "order-actions", true);
    if (stateHold) add("Correct state and site address", "order-input-state", true);
  }
  if (!p.projectAddress?.trim()) add("Project address", "order-input-projectAddress");
  if (!p.state?.trim() && !stateHold) add("Project state", "order-input-state");
  if (!p.county?.trim()) add("Project county", "order-field-county");
  if (!hasRecordedAcreage(p.landDisturbanceArea)) add("Disturbed acreage", "order-input-landDisturbanceArea");
  if (!p.projectDescription?.trim()) add("Project description", "order-input-projectDescription");
  if (!p.sequenceActivities?.trim()) add("Sequence of activities", "order-input-sequenceActivities");
  const start = toDateInputFormat(p.projectStartDate, true);
  const finish = toDateInputFormat(p.projectFinishDate, true);
  if (!parseWallDate(start)) add("Start date", "order-input-projectStartDate");
  if (!parseWallDate(finish)) add("Finish date", "order-input-projectFinishDate");
  if (parseWallDate(start) && parseWallDate(finish) && finishBeforeStart(start, finish))
    add("Finish precedes start", "order-input-projectFinishDate");
  if (!p.email?.trim()) add("Customer email", "order-input-email");
  const unresolved = review.checks.filter((c) => !c.resolved);
  if (unresolved.length || review.siteWarnings.length) {
    const fields: string[] = unresolved.map((c) => c.name);
    if (review.siteWarnings.length) fields.push("site lookup");
    add(
      fields.join(", "),
      fields.length === 1 && unresolved.length ? unresolved[0].target : "order-environment",
    );
  }
  return checks;
}

// Folder matches describe filenames only. A matching PDF can predate a failed run.
export function deliveryChecks(p: Project, folder: Pick<ProjectDropboxFile, "documentKey">[] | null) {
  const { targets, keys, jobLink } = orderFiles(p);
  const outputs = p.generationState === "current" ? p.generation?.outputs : undefined;
  const issues: { name: string; reason: string }[] = [];
  let matches = 0;
  for (const name of targets) {
    const key = keys[name];
    const receipt = outputs?.[key];
    const count = folder?.filter((f) => f.documentKey === key).length;
    if (count) matches++;
    let reason = "";
    if (receipt && receipt.outcome !== "produced") {
      reason = {
        failed: "Generation failed",
        not_configured: "Not configured",
        review_required: "Staff review requested",
      }[receipt.outcome];
    } else if (count && count > 1) reason = "Choose from " + count + " PDFs";
    else if (!count) {
      if (receipt?.outcome === "produced") reason = "Check recorded output";
      else if (key === "job_order" && jobLink) reason = "Check recorded link";
      else if (!isAutomatedDocument(name) && key !== "swppp") reason = "Check manually";
      else if (folder !== null) reason = "No matching PDF";
    }
    if (reason) issues.push({ name, reason });
  }
  return { issues, matches, total: targets.length };
}
