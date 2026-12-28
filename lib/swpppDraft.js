// Fills the Texas SWPPP Word template from an order. Nothing here is stored or sent: it returns a Word file that a
// person checks, finishes and signs. Parts that need a person's judgement stay highlighted in yellow.
import { unzipSync, zipSync, strFromU8, strToU8 } from "fflate";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const text = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const curly = (value) => value.replace(/'/g, "’");
const joinAnd = (list) => list.length < 3 ? list.join(" and ") : `${list.slice(0, -1).join(", ")}, and ${list.at(-1)}`;
const SMALL_WORDS = new Set(["and", "of", "the", "to", "in", "on", "at", "or"]);
const titleCase = (value) => curly(text(value)).split(" ").map((word, index) =>
  index && SMALL_WORDS.has(word.toLowerCase()) ? word.toLowerCase() : word.replace(/(^|[-/(])([a-z])/g, (_, lead, letter) => lead + letter.toUpperCase())).join(" ");

export function acresOf(order) {
  const value = text(order.landDisturbanceArea).replace(/,/g, "").replace(/\s*acres?$/i, "");
  return /^\d+(\.\d+)?$/.test(value) && Number(value) > 0 ? Number(value) : null;
}

export function monthYear(value) {
  const match = text(value).match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/);
  if (!match || match[1] < 1 || match[1] > 12) return null;
  const year = match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]);
  return { label: `${MONTHS[match[1] - 1]} ${year}`, month: year * 12 + Number(match[1]) - 1, time: Date.UTC(year, match[1] - 1, match[2]) };
}

export function toDms(value, axis) {
  const number = Number(text(value));
  if (!text(value) || !Number.isFinite(number)) return null;
  const total = Math.round(Math.abs(number) * 3600), pad = (part) => String(part).padStart(2, "0");
  const letter = axis === "lat" ? (number < 0 ? "S" : "N") : (number < 0 ? "W" : "E");
  return `${number < 0 ? "-" : ""}${Math.floor(total / 3600)}° ${pad(Math.floor(total / 60) % 60)}’ ${pad(total % 60)}” ${letter}`;
}

// Orders keep the whole address on one line ("12 Main Street Anytown, TX 75000"); the template needs street and city apart.
// When the city cannot be told apart for certain, only the state and ZIP go on the second line and both lines are marked.
const STREET_END = /^(?:st|street|ave|avenue|rd|road|dr|drive|blvd|boulevard|ln|lane|pkwy|parkway|hwy|highway|fwy|freeway|ct|court|cir|circle|pl|place|way|trl|trail|loop|ter|terrace|sq|square|plaza|plz|expy|expressway|tollway)[.,]?$/i;
const LOOSE_END = /^(?:pike|row|run|crossing|xing|bend|cove|cv|path|pass|ridge|point|broadway|spur|center|centre)[.,]?$/i;
const UNIT = /^(?:suite|suit|ste|unit|bldg|building|floor|fl|apt|room|rm|no)[.,]?$/i, UNIT_JOINED = /^(?:#|ste\.?|suite|unit)\s?\d+[a-z]?,?$/i, DIRECTION = /^(?:n|s|e|w|ne|nw|se|sw|north|south|east|west)[.,]?$/i;
function streetWords(words) {
  let cut = 0, loose = 0;
  for (let i = 0; i < words.length - 1; i++) {
    if (cut === i && i && /^st\.?$/i.test(words[i])) break; // "Main St St. Louis"
    if (UNIT.test(words[i]) && /\d|^#|^[a-z]$/i.test(words[i + 1])) { cut = i + 2; i++; if (/^[a-z]$/i.test(words[cut] || "")) { cut++; i++; } continue; }
    if (UNIT_JOINED.test(words[i]) || (i && /^(?:[a-z]{1,3}-)?\d+[a-z]?,?$/i.test(words[i])) || (i && STREET_END.test(words[i]))) { cut = i + 1; if (DIRECTION.test(words[cut] || "") && cut < words.length - 1) { cut++; i++; } }
    else if (i && LOOSE_END.test(words[i])) loose = i + 1;
  }
  return cut || loose;
}
export function splitAddress(address, city) {
  const whole = text(address).replace(/^(?:same as billing address \()?(.+?),\s*([A-Z]{2}),\s*(\d{5}),\s*US\b.*$/i, "$1, $2 $3").replace(/\bTexas\.?,?(?=\s+\d{5}(?:-\d{4})?$)/i, "TX").replace(/([,\s][A-Z]{2})-[A-Z]{3}(?=\s+\d{5}$)/, "$1");
  const match = whole.match(/^(.*?),?\s+([A-Z]{2})\.?,?\s+(\d{5}(?:-\d{4})?)$/) || whole.match(/^(.*?),\s*([A-Z]{2})\.?$/);
  if (!match) return { street: whole, place: "", sure: false };
  const head = match[1].replace(new RegExp(`[,\\s]+${match[2]}\\.?$`), "").replace(/[,\s]+$/, ""), tail = `${match[2]}${match[3] ? ` ${match[3]}` : ""}`, unsure = { street: head, place: tail, sure: false };
  const known = text(city), last = head.lastIndexOf(",") + 1;
  let index = -1;
  if (known && head.length > known.length && head.toLowerCase().endsWith(` ${known.toLowerCase()}`)) index = head.length - known.length;
  else {
    const words = head.slice(last).trim().split(" "), offset = last + (head.slice(last).length - head.slice(last).trimStart().length);
    const cut = streetWords(words);
    if (cut) index = offset + words.slice(0, cut).join(" ").length;
    else if (last && !/\d/.test(head.slice(last))) index = offset;
  }
  const street = index < 0 ? "" : head.slice(0, index).replace(/[,\s]+$/, ""), place = index < 0 ? "" : head.slice(index).trim().replace(/^(.+) \1$/i, "$1");
  if (!street || !place || /\d|[()#]/.test(place) || place.split(" ").length > 4 || /\b(?:texas|suite|ste|county|street|road|drive|highway)\b/i.test(place) || /^(?:and|of|near|between|us|&)(?:\s|$)/i.test(place)) return unsure;
  return { street, place: `${place}, ${tail}`, sure: true };
}

// "Name (TX-0001_03) Y, Name (TX-0001_02) N": reaches of one segment read as one waterbody, impaired ones first.
export function parseWaterbodies(waterway) {
  const flagged = /VERIFY RECEIVING WATER/i.test(waterway || ""), found = [];
  const plain = text(waterway).replace(/\[VERIFY[^\]]*\]\s*/i, "").replace(/\s*\((?:nearest|staff)[^)]*\)\s*$/i, "");
  for (const match of plain.matchAll(/(.+?)\s*\([A-Z]{2}-([0-9A-Z]+)_[0-9A-Z]+\)\s*([YN])(?:,\s*|\s*$)/g)) {
    let name = match[1].trim();
    if ((name.match(/\(/g) || []).length > (name.match(/\)/g) || []).length) name += ")";
    const same = found.find((item) => item.segment === match[2]);
    if (same) same.impaired ||= match[3] === "Y"; else found.push({ name, segment: match[2], impaired: match[3] === "Y" });
  }
  return { flagged, list: found.slice(0, 2).sort((a, b) => Number(b.impaired) - Number(a.impaired)) };
}

function waterSentence(order) {
  const { list } = parseWaterbodies(order.waterway);
  if (!list.length) return `The closest classified waterbody to this site is [look up the waterbody], TCEQ Segment [segment]. This waterbody is [impaired or not impaired]. It is not expected to be adversely affected by this construction activity.`;
  if (list.length === 1) return `The closest classified waterbody to this site is ${curly(list[0].name)}, TCEQ Segment ${list[0].segment}. This waterbody is ${list[0].impaired ? "" : "not "}indicated as being impaired. It is not expected to be adversely affected by this construction activity.`;
  const state = list[0].impaired === list[1].impaired ? `${list[0].impaired ? "" : "not "}indicated as being impaired` : "both indicated as being impaired and not impaired, respectively";
  return `The closest classified waterbodies to this site are ${list.map((item) => curly(item.name)).join(" and ")}, TCEQ Segment ${list.map((item) => item.segment).join(" and ")}. These waterbodies are ${state}. They are not expected to be adversely affected by this construction activity.`;
}

function operatorSentence(order) {
  const name = text(order.ms4Operator), status = order.environmentLookupStatus?.ms4;
  if (name) return `The MS4 Operator is ${/^(city|town|village) of /i.test(name) ? "The " : ""}${name}.`;
  return status === "no-operator-found" ? "This project is not located within a regulated MS4 area." : "The MS4 Operator is [look up the MS4 operator, or say the site is not in a regulated MS4 area].";
}

function speciesSentence(order) {
  const county = text(order.county).replace(/\s+county$/i, "") || "[county]", raw = text(order.endangeredSpecies);
  const rest = "Based on the nature and location of construction activities, no adverse effects to listed species or critical habitat are anticipated. No National Register Historic Places will be adversely affected by this project.";
  if (/^no qualifying species/i.test(raw)) return `There is no Endangered Species noted as occurring in ${county} County. ${rest}`;
  const list = raw.split(/\s*,\s*(?:and\s+)?/).filter(Boolean).map(titleCase);
  return `The ${list.length ? joinAnd(list) : "[look up the species]"} Endangered Species ${list.length > 1 ? "are" : "is"} noted as occurring in ${county} County. Any species noted as occurring in the county were evaluated. ${rest}`;
}

// The plan scan writes each phase as a short heading, then its details. The finished documents keep the headings only.
export function activityHeadings(value) {
  const lines = String(value ?? "").replace(/\r/g, "").split("\n").map((line) => line.trim());
  const blocks = []; let block = [];
  for (const line of [...lines, ""]) { if (line) block.push(line); else if (block.length) { blocks.push(block); block = []; } }
  const clean = (line) => line.replace(/^(?:[ivx]+|\d+|[a-z])[.)]\s+/i, "").replace(/[:.]$/, "").trim();
  const flat = blocks.length === 1 && blocks[0].length > 2 ? blocks[0].filter((line, index, all) => line.length <= 80 && (index % 2 === 0 || all.every((item) => item.length <= 80))) : blocks.map((item) => item[0]);
  return flat.map(clean).filter((line) => line && line.length <= 110);
}

const ROMAN = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii", "xiii", "xiv", "xv", "xvi"];
const CONTROLS = [
  [/construction (?:entrance|exit)|\bSCE\b/i, "Stabilized Construction Entrance"], [/silt fenc|filter fabric fenc|sediment (?:control )?fenc/i, "Silt Fence"],
  [/inlet (?:protect|sediment|filter|barrier)/i, "Inlet Protection Barriers"], [/wash-?\s?out/i, "Concrete Washout Area"],
  [/rock filter dam/i, "Rock Filter Dam"], [/rock (?:check|ditch check)/i, "Rock Check Dam"], [/erosion control logs?|sediment (?:control )?logs?/i, "Erosion Control Logs"],
  [/fiber rolls?|wattles?/i, "Fiber Rolls"], [/filter (?:tube|sock)s?|compost sock/i, "Filter Tube"],
  [/sediment trap/i, "Sediment Trap"], [/sediment(?:ation)? basin/i, "Sediment Basin"], [/diversion (?:dike|berm)/i, "Diversion Dikes"], [/erosion control (?:blanket|mat)/i, "Erosion Control Matting"],
];
const USUAL = 4; // The first four are on most sites, so they are always offered; one the plans do not mention says so.
export function controlsFrom(order) {
  const scan = scanOf(order), words = [order.projectDescription, order.sequenceActivities, order.planAnalysisSummary, scan.summary].map(text).join(" ");
  return CONTROLS.map(([pattern, label], index) => pattern.test(words) ? label : index < USUAL ? `${label} [not seen on the plans: keep or delete]` : "").filter(Boolean);
}

function scanOf(order) {
  try { return (typeof order.planAnalysisRaw === "string" ? JSON.parse(order.planAnalysisRaw) : order.planAnalysisRaw) || {}; } catch { return {}; }
}
const sheetRef = (sheets) => `(Ref Sheet${sheets.length > 1 ? "s" : ""} ${sheets.join(", ")})`;
const sheetList = (value) => (Array.isArray(value) ? value : []).map(text).filter(Boolean);

const decode = (value) => value.replace(/&#(x[0-9a-f]+|\d+);/gi, (_, code) => String.fromCodePoint(Number(/^x/i.test(code) ? `0${code}` : code))).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const encode = (value) => value.replace(/[^\t\n\x20-\uD7FF\uE000-\uFFFD]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const PARAGRAPH = /<w:p(?: [^>]*)?>(?:(?!<w:p[ >])[\s\S])*?<\/w:p>/g, TEXT_NODE = /<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g, HIGHLIGHT = /<w:highlight w:val="[^"]*"\/>/g;
const paragraphText = (xml) => [...xml.matchAll(TEXT_NODE)].map((match) => decode(match[1])).join("");
const textXml = (value) => value.split(/(\t|\n)/).filter((part) => part !== "").map((part) => part === "\t" ? "<w:tab/>" : part === "\n" ? "<w:br/>" : `<w:t xml:space="preserve">${encode(part)}</w:t>`).join("");

// Word splits one sentence over many runs. The new text goes in the run where the old text starts, so it keeps that run's look.
function replaceText(xml, from, to, value) {
  let offset = 0, placed = false;
  return xml.replace(TEXT_NODE, (node, raw) => {
    const current = decode(raw), start = offset, end = offset + current.length; offset = end;
    if (end <= from && !(end === from && !current.length) || start >= to) return node;
    const before = current.slice(0, Math.max(0, from - start)), after = current.slice(Math.min(current.length, to - start)), middle = placed ? "" : textXml(value);
    placed = true;
    return `${before ? textXml(before) : ""}${middle}${after ? textXml(after) : ""}`;
  });
}

const mark = (xml) => xml.replace(/<w:r(?: [^>]*)?>[\s\S]*?<\/w:r>/g, (run) => !/<w:t[ >]/.test(run) ? run
  : /<w:rPr>/.test(run) ? run.replace(/<w:rPr>([\s\S]*?)<\/w:rPr>/, (_, inner) => `<w:rPr>${insertHighlight(inner)}</w:rPr>`) : run.replace(/(<w:r(?: [^>]*)?>)/, '$1<w:rPr><w:highlight w:val="yellow"/></w:rPr>'));
// Word requires run properties in a fixed order; highlight comes before these.
const insertHighlight = (inner) => { const index = inner.search(/<w:(?:u|effect|bdr|shd|fitText|vertAlign|rtl|cs|em|lang|eastAsianLayout|specVanish|oMath)[ />]/); return index < 0 ? `${inner}<w:highlight w:val="yellow"/>` : `${inner.slice(0, index)}<w:highlight w:val="yellow"/>${inner.slice(index)}`; };

export function swpppDraftPlan(order, { now = new Date() } = {}) {
  const acres = acresOf(order), large = acres !== null && acres >= 5, scan = scanOf(order), checks = [];
  const site = splitAddress(order.projectAddress, order.city), customer = splitAddress(order.customerAddress);
  const start = monthYear(order.projectStartDate), finish = monthYear(order.projectFinishDate);
  const datesOk = Boolean(start && finish && finish.time >= start.time && finish.month - start.month < 72 && start.month >= now.getUTCFullYear() * 12 + now.getUTCMonth());
  const today = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", month: "long", day: "numeric", year: "numeric" }).format(now);
  const water = parseWaterbodies(order.waterway), headings = activityHeadings(order.sequenceActivities), controls = controlsFrom(order);
  const map = sheetList(scan.exhibitSheets?.siteMap), erosion = sheetList(scan.exhibitSheets?.erosionControl);
  const need = (ok, label) => { if (!ok) checks.push(label); return !ok; }, fromPlans = (field) => Array.isArray(order.aiFilledFields) && order.aiFilledFields.includes(field);
  const contractor = text(order.companyName).replace(/\s+[.,;]+$/, "");
  // Some smaller sites still need an NOI, for example inside a larger development. The order usually hints at it.
  const asksNoi = /\bNOI\b|notice of intent|turn-?\s?key/i.test([order.message, order.specialRequirements, order.projectName, order.projectDescription].map(text).join(" "));
  const description = text(order.projectDescription), close = acres !== null && acres >= 4.5 && acres < 5.5;
  const flags = {
    contractor: need(contractor.includes(" "), "Contractor name"), site: need(site.sure, "Project address"), customer: need(customer.sure, "Contractor address"), location: need(false, "Coordinates"), dates: need(datesOk, "Start and finish dates"),
    description: need(description.length >= 120 && !fromPlans("projectDescription"), "Project description"), activities: need(headings.length > 2 && !fromPlans("sequenceActivities"), "Major activities"),
    acres: need(acres !== null && !close && !fromPlans("landDisturbanceArea"), close ? "Disturbed acres (close to the 5-acre line)" : "Disturbed acres"),
    noi: need(acres === null || large || !asksNoi, "Whether an NOI is needed (the order mentions NOI or turnkey)"),
    sheets: need(false, "Sheet numbers"), soil: need(false, "Soils"), water: need(false, "Waterbody and MS4 operator"),
    species: need(text(order.endangeredSpecies) && text(order.county) && !/turtle/i.test(order.endangeredSpecies), "Endangered species"), controls: need(false, "Best management practices"),
  };
  const soils = text(order.soilData).split(/\s*,\s*/).filter(Boolean).map(titleCase);
  const place = site.sure ? site.place.replace(/\s+\d{5}(?:-\d{4})?$/, "") : "";
  const ownerName = text(scan.ownerName), ownerAddress = splitAddress(text(scan.ownerAddress).replace(/\s*\([^)]*\)\s*$/, ""));
  if (ownerName) checks.push("Owner");
  return { acres, large, today, checks, water, owner: ownerName ? [ownerName, ownerAddress.street, ownerAddress.place] : [], fields: {
    ProjectName: [text(order.projectName)], CustomerName: [contractor, flags.contractor], ProjectAddressLine1: [site.street, flags.site], ProjectAddressLine2: [site.place || "[city, state and ZIP]", flags.site],
    CustomerAddressLine1: [customer.street, flags.customer], CustomerAddressLine2: [customer.place || "[city, state and ZIP]", flags.customer], Latitude: [toDms(order.latitude, "lat") || "[latitude]", flags.location], Longitude: [toDms(order.longitude, "lon") || "[longitude]", flags.location],
    MajorActivities: [headings.length ? headings.map((line, index) => `${ROMAN[index] || index + 1}. ${line}`).join("\n") : "[list the major activities]", flags.activities],
    StartDate: [start?.label || "[start date]", flags.dates], FinishDate: [finish?.label || "[finish date]", flags.dates], EstimateAcres: [acres === null ? "[acres]" : acres.toFixed(2), flags.acres],
    SoilComposition: [`• ${soils.length ? joinAnd(soils) : "[look up the soils]"}`, true],
    BestManagementPractices: [controls.map((label, index) => `${String.fromCharCode(97 + index)}.\t${label}`).join("\n"), true],
    NOIAcknowledgement: [acres === null ? "[NOI needed or not: depends on the disturbed acres]" : large ? "An NOI Acknowledgement shall be included in the Appendix of this document upon receipt from the TCEQ."
      : "The total area disturbed for this project is less than five acres, as such, it is automatically covered under the TCEQ Construction General Permit TXR150000.  An NOI is not required for this project.", flags.acres || flags.noi],
  }, sentences: {
    description: [description ? `${description.replace(/\.$/, "")}.` : "[project description]", flags.description], water: [`${waterSentence(order)} ${operatorSentence(order)}`, true], species: [speciesSentence(order), flags.species],
    siteMap: [`Cover Sheet with Vicinity Map, Site Plan ${map.length ? sheetRef(map) : "(Ref Sheets [sheet numbers])"}`, true], erosion: [erosion.length ? `Erosion Control Plan & Details ${sheetRef(erosion)}` : "Erosion Control Plan & Standard Details Sheet", true],
  }, place };
}

export function fillSwpppTemplate(template, order, options) {
  const files = unzipSync(new Uint8Array(template)), part = files["word/document.xml"];
  const extension = /macroEnabled/.test(strFromU8(files["[Content_Types].xml"] ?? new Uint8Array())) ? "docm" : "docx"; // Word refuses a file whose name and type differ.
  if (!part) throw new Error("The SWPPP template is not a Word document");
  const plan = swpppDraftPlan(order, options), source = strFromU8(part), used = new Set();
  const whole = [[/^<ProjectDescription>/, "description"], [/^The closest classified waterbod/, "water"], [/^The <EndangeredSpecies>/, "species"], [/^Cover Sheet with\s+Vicinity Map/, "siteMap"], [/^Erosion Control Plan & Details/, "erosion"]];
  const unknown = new Set();
  let coverDone = false, ownerLine = plan.owner.length ? 0 : 3, noticeListed = !plan.large;
  const xml = source.replace(PARAGRAPH, (paragraph) => {
    let current = paragraphText(paragraph), next = paragraph, check = false, touched = false;
    if (!current.trim()) return paragraph;
    if (!noticeListed && /^Construction Site Notice\s*$/.test(current)) { noticeListed = true; return paragraph + replaceText(paragraph, 0, current.length, "Notice of Intent").replace(/ w14:paraId="[^"]*"/, ""); }
    const put = (from, to, value) => { next = replaceText(next, from, to, value); current = paragraphText(next); touched = true; };
    const sentence = whole.find(([pattern]) => pattern.test(current.trim()));
    if (sentence) { const [value, flag] = plan.sentences[sentence[1]]; put(0, current.length, value); check = flag; used.add(sentence[1]); }
    else if (!coverDone && /^,\s*TX\s*$/.test(current)) { put(0, current.length, plan.place || "[city], TX"); check = !plan.place; coverDone = true; }
    else {
      // From the last blank to the first, so text from the order is never read as a blank.
      for (const match of [...current.matchAll(/<([A-Z]\w+)>/g)].reverse()) {
        if (!Object.hasOwn(plan.fields, match[1])) { unknown.add(match[0]); continue; }
        const [value, flag] = plan.fields[match[1]];
        put(match.index, match.index + match[0].length, value || `[${match[1]}]`); check ||= Boolean(flag) || !value; used.add(match[1]);
      }
      if (used.has("EstimateAcres") && plan.acres !== null && plan.acres <= 1 && / Acres\.?\s*$/.test(current)) { const at = current.lastIndexOf(" Acres"); put(at, at + 6, " Acre"); }
      const blank = ownerLine < 3 && [/^Owner\s*:\s*(_+)/, /^Address:\s*(_+)/, /^(_+)\s*$/][ownerLine].exec(current);
      if (blank && (ownerLine || used.has("ProjectName"))) { const value = plan.owner[ownerLine], at = current.indexOf("_"); ownerLine++; if (value) { put(at, at + blank[1].length, value); check = true; } }
      const large = current.indexOf("Large Construction Site Notice"); if (large >= 0) put(large, large + 6, "");
      const dated = current.match(/(?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, 20\d\d\s*$/);
      if (dated && dated.index < 8) { put(dated.index, dated.index + dated[0].trimEnd().length, plan.today); used.add("date"); }
    }
    if (!touched) return paragraph;
    next = next.replace(HIGHLIGHT, "");
    return check ? mark(next) : next;
  });
  const missing = [...Object.keys(plan.fields), ...Object.keys(plan.sentences), "date"].filter((key) => !used.has(key));
  if (!noticeListed) missing.push("the Construction Site Notice line in the contents");
  if (unknown.size) throw new Error(`The SWPPP template has blanks this app does not know: ${[...unknown].join(", ")}`);
  if (missing.length) throw new Error(`The SWPPP template is missing: ${missing.join(", ")}`);
  files["word/document.xml"] = strToU8(xml);
  return { file: Buffer.from(zipSync(files, { level: 6 })), checks: plan.checks, name: `${text(order.projectName).replace(/[\\/:*?"<>|\x00-\x1f]+/g, "-").slice(0, 120) || "Order"} SWPPP_Draft.${extension}` };
}

// Run before a new template is saved. A site over 5 acres uses every part of it.
export const checkSwpppTemplate = (template) => { fillSwpppTemplate(template, { landDisturbanceArea: "10" }); };
