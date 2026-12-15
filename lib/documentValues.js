// Display and dispatch copies only. Never normalize a stored order as a side effect of reading it.
export function documentValue(value) {
  if (typeof value !== 'string') return value;
  // Strip only recognized staff annotations. Keep the actual operator, including
  // its capitalization and any legitimate parenthetical qualifiers.
  const clean = value
    .replace(/\[\s*VERIFY\s+(?:M[SC]\s*4|RECEIVING WATER|SCOPE)\s*\]/gi, '')
    .replace(/^\s*(?:VERIFY\s+M[SC]\s*4\b\s*[:–—-]?\s*)+/i, '')
    .replace(/\s*\((?:operator and jurisdiction require staff verification|nearest EPA-assessed water downstream; staff must confirm the receiving water|inferred)\)\s*$/i, '')
    .replace(/^\s*MS4 recipient not identified\s*$/i, '');
  return clean === value ? value : clean.trim();
}

// All PDF text fields reject an explicit operator tag, even on a renamed template.
export function pdfText(name, value) {
  if (typeof value !== "string") return value;
  if (["ms4Operator", "waterSegment", "endangeredSpecies"].includes(name)) return documentValue(value);
  return /\[\s*verify\s+m[sc]\s*4\s*\]/i.test(value)
    ? value.replace(/\[\s*verify\s+m[sc]\s*4\s*\]/gi, "").trim() : value;
}

export function generationPayload(project) {
  const payload = { ...project };
  for (const key of ['waterway', 'ms4Operator', 'endangeredSpecies']) {
    if (typeof payload[key] === 'string') payload[key] = documentValue(payload[key]);
  }
  for (const key of ["projectDescription", "sequenceActivities", "specialRequirements", "swpppProjectDescription", "soilData"]) {
    if (typeof payload[key] === "string") payload[key] = pdfText(key, payload[key]);
  }
  return payload;
}

// Optional explicit mapping from Job Order AcroForm fields back to order fields when staff opts in.
export const JOB_ORDER_TO_PROJECT_FIELD = {
  customer: "companyName",
  contact: "contactName",
  phone: "phone",
  email: "email",
  customerAddress: "customerAddress",
  project: "projectName",
  projectAddress: "projectAddress",
  soilComposition: "soilData",
  endangeredSpecies: "endangeredSpecies",
  waterSegment: "waterway",
  ms4Operator: "ms4Operator",
  projectCounty: "county",
};
