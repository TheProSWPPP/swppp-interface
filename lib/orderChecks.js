const number = (value) =>
  (typeof value === "number" || (typeof value === "string" && value.trim() !== "")) && Number.isFinite(Number(value)) && Number(value) >= 0
    ? Number(value)
    : null;

// Size answers offered by the order form. Intake writes the customer's answer into the special requirements.
const FORM_SIZES = new Map([
  ["less than 1 acre", { fits: (acres) => acres < 1, size: "Small" }],
  ["1 - 5 acres", { fits: (acres) => acres >= 1 && acres <= 5, size: "Small" }],
  ["more than 5 acres", { fits: (acres) => acres > 5, size: "Large" }],
]);
const sizeAnswer = (project) =>
  project?.acreageAnswer ?? /Estimated Area Disturbed:[ \t]*([^\r\n]+)/i.exec(String(project?.specialRequirements ?? ""))?.[1].trim();

// Every acreage the drawings scans found, once each. A number is a rough estimate unless each scan that gave it was
// confident or read a printed label.
function scans(project) {
  const found = [...(project?.acreageScans ?? [])];
  const area = project?.planAnalysisRaw?.estimatedDisturbedArea;
  const acres = number(area?.value);
  if (acres !== null) {
    const confidence = project.planAnalysisRaw.evidence?.estimatedDisturbedArea?.confidence ?? null;
    const rough = !(["high", "medium"].includes(confidence) || (confidence === null && area.method === "explicit_label"));
    const same = found.findIndex((scan) => scan.acres === acres);
    if (same < 0) found.push({ acres, rough });
    else found[same] = { acres, rough: rough || found[same].rough };
  }
  return found;
}

// What a new scan writes on the order. Earlier results stay, so a second scan cannot settle a doubt by itself.
export const scanFields = (project, analysis) => ({ acreageScans: scans(project), planAnalysisRaw: analysis });

// What a person confirms: this acreage, after this scan, for these drawings. Each scan has its own id, so a confirmation
// given before a new scan, also one of a replacement PDF with the same result, never applies again.
export const acreageReview = (project) => ({
  scan: project.planAnalysisRaw?._scan ?? "", acres: number(project.landDisturbanceArea), drawings: project.civilDrawingsLink ?? "",
});
export function confirmsAcreage(given, project) {
  const now = acreageReview(project);
  return now.acres !== null && scans(project).length > 0 && Object.keys(now).every((key) => given?.[key] === now[key]);
}

// Required filings change at 1 and 5 acres. When a scan exists and the acreage on the order is missing, on another side
// of those lines than a scan or the customer, or rough and close to them, a person has to confirm it. The package size
// stays open while that is needed, or while the acreage contradicts the customer.
export function acreageCheck(project) {
  const found = scans(project);
  const acres = number(project.landDisturbanceArea);
  const answer = sizeAnswer(project);
  const chosen = FORM_SIZES.get(answer?.toLowerCase());
  const text = (value) => `${value} ${value === 1 ? "acre" : "acres"}`;
  const band = (value) => (value >= 1) + (value >= 5);
  const near = (value) => [1, 5].find((line) => Math.abs(value - line) <= line * 0.2);
  const values = [acres, ...found.map((scan) => scan.acres)].filter((value) => value !== null);
  const isRough = found.some((scan) => scan.rough);
  const close = isRough ? [acres, ...found.filter((scan) => scan.rough).map((scan) => scan.acres)].find((value) => value !== null && near(value)) : undefined;
  const other = [...found].reverse().find((scan) => band(scan.acres) !== band(acres));
  const confirmed = confirmsAcreage(project.acreageConfirmed, project);
  const contradicts = acres !== null && !confirmed && !!chosen && !chosen.fits(acres);
  // The reason staff read next to the acreage. The hold adds what to do, for messages shown elsewhere.
  let why = "";
  if (!found.length) why = "";
  else if (acres === null) {
    // Customers often write words here, such as "See Civil Drawings".
    const words = typeof project.landDisturbanceArea === "string" && /[a-z]/i.test(project.landDisturbanceArea) && project.landDisturbanceArea.trim();
    why = `${words ? `The order says "${words}".` : "The order has no acreage number."} The drawings scan found ${text(found[found.length - 1].acres)}.`;
  }
  else if (!confirmed) {
    if (contradicts) why = `The order says ${text(acres)}, but the customer chose "${answer}".`;
    else if (other) why = `The order says ${text(acres)}, but the drawings scan found ${other.acres}.`;
    else if (close !== undefined) why = `The drawings scan is only a rough estimate. ${text(close)} is close to ${text(near(close))}, where the required documents change.`;
  }
  const hold = why && `${why} Check the drawings and confirm the acreage before approving.`;
  // The numbers staff can pick with one click: the one on the order, then the newest scans.
  const choices = [...new Set([acres, ...found.map((scan) => scan.acres).reverse()])].filter((value) => value !== null).slice(0, 3);
  // Package sizes that are still possible while the size is open.
  const doubt = isRough && values.some((value) => near(value) === 5);
  const sizes = ["Large", "Small"].filter((size) =>
    doubt || chosen?.size === size || values.some((value) => (value >= 5 ? "Large" : "Small") === size));
  return { estimated: !confirmed && found.some((scan) => scan.rough && scan.acres === acres), confirmed, why, hold, choices, open: !!hold || contradicts, sizes };
}

// Called by the server on every order update. Editing the notes does not remove the customer's size answer, and a
// confirmation is kept only while everything it was given for is the same.
export function carryAcreageReview(current, next) {
  const answer = sizeAnswer(current);
  if (answer && sizeAnswer(next) !== answer) next.acreageAnswer = answer;
  const given = next.acreageConfirmed;
  if (given == null) return;
  const valid = confirmsAcreage(given, next);
  if (!valid && JSON.stringify(given) !== JSON.stringify(current.acreageConfirmed))
    throw Object.assign(new Error("The acreage, the drawings or the drawings scan changed. Check the acreage again before approving."), {
      status: 409, code: "acreage_check_hold", conflicts: ["acreageConfirmed"],
    });
  next.acreageConfirmed = valid ? acreageReview(next) : null;
}

const plain = (name) =>
  name.toLowerCase().replace(/\s+(county|parish)$/, "").replace(/\bsaint\b/g, "st").replace(/[^a-z]/g, "");
const noAccents = (value) => String(value ?? "").normalize("NFD").replace(/\p{M}/gu, "").trim();
export const sameCounty = (a, b) => plain(noAccents(a)) === plain(noAccents(b));
// Capitalised words that can stand before a county name without being part of it.
const LEAD = /^(?:in|at|of|the|near|within|and|for|from|to|by|on|along|through|central|(?:north|south)(?:east|west)?|paving|grading|clearing|drilling|widening|resurfacing|building|constructing|serving|including)$/i;

const endsSentence = (word) => /[.,;:]$/.test(word) && !/^(?:st|ste|ft)\.$/i.test(word);

// The county named in the project description, when it is not the county on the order.
export function describedCounty(project) {
  const county = plain(noAccents(project?.county));
  if (!county) return "";
  const named = [];
  // The one parish in our states with small words in its name is read as one word. A county road is a road.
  const text = noAccents(project.projectDescription).replace(/John the Baptist/gi, "John_the_Baptist");
  for (const [, before] of text.matchAll(/((?:[\w.,;:'-]+\s+){1,5})(?:County|COUNTY|county|Parish|PARISH|parish)\b(?!\s+(?:[Rr]oad|ROAD|[Rr]d|RD|[Ll]ine)\b)/g)) {
    const words = before.trim().split(/\s+/);
    // The name is the run of capitalised words before "County". The order's own name can also hold small words.
    const starts = (i) => i === 0 || !/^[A-Z]/.test(words[i - 1]) || LEAD.test(words[i - 1]) || endsSentence(words[i - 1]);
    if (words.some((_, i) => starts(i) && plain(words.slice(i).join(" ")) === county)) return "";
    let start = words.length - 1;
    while (!starts(start)) start--;
    if (/^[A-Z]/.test(words[start]) && !LEAD.test(words[start])) named.push(words.slice(start).join(" ").replace(/_/g, " "));
  }
  return named[0] ?? "";
}

// SWPPP drafts are for Texas construction orders received from December 23, 2026 on (midnight in Chicago). Earlier plans stay as they are.
export const canDraftSwppp = (project) =>
  project?.state === "Texas" && project.isIndustrial !== true && String(project.createdAt ?? "") >= "2026-12-23T06:00:00.000Z";
