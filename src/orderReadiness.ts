import { acreageCheck, describedCounty } from "../lib/orderChecks.js";
import { stateCheckHold } from "../lib/stateCheckHold.js";
import type { Project } from "./data";
import { finishBeforeStart, parseWallDate } from "./documentQueue";
import type { ProjectDropboxFile } from "./lib/projectDocumentsApi";
import { documentReviewNote, orderFiles } from "./orderFiles";
import { hasRecordedAcreage, type OrderEnvironmentReview } from "./orderReview";
import { STATE_TEMPLATES, isAutomatedDocument, noiNote } from "./templates";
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
  else if (describedCounty(p)) add("County differs from the description", "order-field-county");
  const acreageHold = !p.isIndustrial && !!acreageCheck(p).hold;
  if (!hasRecordedAcreage(p.landDisturbanceArea)) add("Disturbed acreage", "order-input-landDisturbanceArea", acreageHold);
  else if (acreageHold) add("Confirm acreage", "order-input-landDisturbanceArea", true);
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

const planReview = "Remaining package documents need OPS review: SWPPP.";
const environmentalReview = "Environmental lookup notes need staff review.";

// Remove only the standard notices that already have a visible status elsewhere.
// Never edit the stored generation note, or hide additional instructions.
export function preparationNote(project: Project, planShown: boolean, environmentShown: boolean) {
  let note = documentReviewNote(project.generationNote);
  if (!note || !planShown) return note;
  if (note === planReview) return undefined;
  if (note.startsWith(planReview + " ") || note.startsWith(planReview + "\n")) {
    note = note.slice(planReview.length).trim();
  }
  return environmentShown && note === environmentalReview ? undefined : note;
}

// The SWPPP is a separate staff task, not part of the automated PDF count.
// A matching filename can predate a failed run or a change to the order.
export function deliveryChecks(p: Project, folder: Pick<ProjectDropboxFile, "documentKey">[] | null) {
  const { targets, keys, jobLink } = orderFiles(p);
  const outputs = p.generationState === "current" ? p.generation?.outputs : undefined;
  const issues: { name: string; reason: string }[] = [];
  let total = 0;
  let matches = 0;
  for (const name of targets) {
    const key = keys[name];
    const receipt = outputs?.[key];
    const count = folder?.filter((f) => f.documentKey === key).length;
    const automated = isAutomatedDocument(name);
    if (automated) total++;
    let reason = "";
    if (receipt && receipt.outcome !== "produced") {
      reason = {
        failed: "Generation failed",
        not_configured: "Not configured",
        review_required: key === "swppp" ? "Awaiting OPS review" : "Staff review requested",
      }[receipt.outcome];
    } else if (count && count > 1) reason = "Choose from " + count + " PDFs";
    else if (!count) {
      if (receipt?.outcome === "produced") reason = "Check recorded output";
      else if (key === "job_order" && jobLink) reason = "Check recorded link";
      else if (key === "swppp" && folder !== null) {
        reason = documentReviewNote(p.generationNote)?.startsWith(planReview) && p.generationState !== "stale"
          ? "Awaiting OPS review" : "Check with OPS";
      } else if (!automated && key !== "swppp") reason = "Check manually";
      else if (folder !== null) reason = "Check Dropbox for this PDF";
    }
    if (!reason) reason = noiNote(p, name);
    if (reason) issues.push({ name, reason });
    else if (automated && count === 1) matches++;
  }
  return { issues, matches, total };
}
