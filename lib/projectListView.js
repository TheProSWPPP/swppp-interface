import { queueReview } from "./orderIntake.js";
import { projectGenerationView } from "./projectGenerationResults.js";

const LIST_FIELDS = [
  "id",
  "projectName",
  "companyName",
  "contactName",
  "email",
  "projectAddress",
  "city",
  "state",
  "status",
  "dateReceived",
  "dueDate",
  "stateTemplateId",
  "stateTemplateName",
  "24hrTurnaround",
  "needHardCopy",
  "certifiedInspection",
  "eportalAccess",
  "isIndustrial",
  "plansUploaded",
  "folderLink",
  "jobOrderLink",
  "trelloLink",
  "generationState",
];

// Lightweight projection for the Project Queue list view.
// Strips heavy detail-only blobs (planAnalysisRaw, full generation receipts, long narratives)
// so loading ~700 orders stays fast; opening an order fetches full detail via GET /api/projects/:id.
export function projectListSummary(project) {
  const viewed = projectGenerationView(project);
  const summary = {};
  for (const key of LIST_FIELDS) {
    if (Object.hasOwn(viewed, key)) {
      summary[key] = viewed[key];
    }
  }
  const checks = queueReview(viewed);
  if (checks.length) summary.queueReview = checks;
  return summary;
}
