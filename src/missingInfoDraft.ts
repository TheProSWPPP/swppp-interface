import { hasPlanSource, hasRecordedAcreage, isIntakeOrder } from "../lib/orderIntake.js";
import type { Project } from "./data";
import { finishBeforeStart } from "./documentQueue";
import { toDateInputFormat } from "./utils";

function displayText(value: string | undefined) {
  const clean = String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return /\[verify\b|\(inferred\)|^(?:n\/a|none|unknown|tbd|test|-+)$/i.test(clean) ? "" : clean;
}

// Customer requests use a narrow allowlist. Staff flags, internal notes, links,
// lookup outcomes and plan-analysis text never enter the message.
export function missingInfoDraft(p: Project) {
  if (!isIntakeOrder(p)) return null;
  const asks: string[] = [];
  if (!p.projectAddress?.trim()) asks.push("The project site address or a map pin");
  const start = toDateInputFormat(p.projectStartDate, true);
  const finish = toDateInputFormat(p.projectFinishDate, true);
  if ((!start && !finish) || finishBeforeStart(start, finish))
    asks.push("The planned start and finish dates");
  else if (!start) asks.push("The planned start date");
  else if (!finish) asks.push("The planned finish date");

  // A plan link or folder needs staff inspection first. A missing sign-off
  // alone is never evidence that the customer owes us drawings or site details.
  const requestPlans = !p.isIndustrial && !hasPlanSource(p);
  if (requestPlans) {
    asks.push("The latest civil drawings, as a PDF or a share link");
    if (!p.projectDescription?.trim() && !p.swpppProjectDescription?.trim())
      asks.push("A short description of the work");
    if (!p.sequenceActivities?.trim())
      asks.push("The main construction activities in the order they’ll happen");
    if (!hasRecordedAcreage(p.landDisturbanceArea) && !/drawings|plans/i.test(String(p.landDisturbanceArea)))
      asks.push("The exact area to be disturbed, in acres");
  }
  if (!asks.length) return null;
  const project = displayText(p.projectName);
  const first = displayText(p.contactName).split(" ")[0];
  const greeting = /^[\p{L}][\p{L}'’-]{0,30}$/u.test(first) ? "Hi " + first + "," : "Hello,";
  const subject = project ? "SWPPP details for " + project : "Details for your SWPPP order";
  const intro = "We’re reviewing " + (project ? "the order for " + project : "your SWPPP order") + ".";
  const request =
    asks.length === 1
      ? "Could you send us " + asks[0][0].toLowerCase() + asks[0].slice(1) + "?"
      : "Could you send us the following?\n\n" + asks.map((x) => "- " + x).join("\n");
  const body = [
    greeting,
    intro + " " + request,
    asks.length > 1 && requestPlans
      ? "If any of these details are on the plans, a sheet number is enough."
      : "",
    "Thank you,\nPro SWPPP",
  ]
    .filter(Boolean)
    .join("\n\n");
  return { subject, body, recipient: displayText(p.email) };
}
