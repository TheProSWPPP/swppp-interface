import { acreageCheck, describedCounty } from "./orderChecks.js";
import { stateCheckHold } from "./stateCheckHold.js";

const filled = (value) => typeof value === "string" && value.trim() !== "";

// Shared by the list projection and in-memory full orders returned after staff edits.
// These strings are for staff only. They are never used as customer copy.
export function isIntakeOrder(p) {
  return ["New", "", "Processing", "Pending Review", "Generation Failed", "Generation Incomplete"].includes(
    p.status,
  );
}

export function hasPlanSource(p) {
  return !!(
    p.plansUploaded ||
    filled(p.civilDrawingsLink) ||
    filled(p.folderLink) ||
    p.planAnalysisDate ||
    p.planAnalysisSummary ||
    p.planAnalysisRaw
  );
}

export function hasRecordedAcreage(value) {
  return (
    (typeof value === "number" || typeof value === "string") &&
    String(value).trim() !== "" &&
    Number.isFinite(Number(value)) &&
    Number(value) >= 0
  );
}

export function queueReview(p) {
  if (!isIntakeOrder(p)) return [];
  const checks = [];
  if (p.status === "Generation Failed" || p.status === "Generation Incomplete")
    checks.push("Review generation results");
  if (!p.isIndustrial && !p.plansUploaded) checks.push(hasPlanSource(p) ? "Verify plans" : "Locate plans");
  if (!p.isIndustrial && stateCheckHold(p)) checks.push("Resolve state mismatch");
  else if (!filled(p.state)) checks.push("Check state");
  if (!filled(p.projectAddress)) checks.push("Add site address");
  if (!filled(p.county) || describedCounty(p)) checks.push("Check county");
  if (!hasRecordedAcreage(p.landDisturbanceArea) || (!p.isIndustrial && acreageCheck(p).hold))
    checks.push("Confirm acreage");
  if (!filled(p.projectDescription)) checks.push("Add description");
  if (!filled(p.sequenceActivities)) checks.push("Add activity sequence");
  if (!filled(p.projectStartDate) || !filled(p.projectFinishDate)) checks.push("Check dates");
  if (!filled(p.email)) checks.push("Find contact email");
  const statuses = p.environmentLookupStatus;
  if (
    ["ms4", "soil", "species", "waterway", "overall", "coordinates", "county"].some(
      (key) => statuses?.[key] && !["complete", "approved-order-input"].includes(statuses[key]),
    )
  )
    checks.push("Review site data");
  return checks;
}
