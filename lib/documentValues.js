// Display and dispatch copies only. Never normalize a stored order as a side effect of reading it.
export function documentValue(value) {
  if (typeof value !== 'string') return value;
  return value
    .replace(/^\s*(?:\[VERIFY\s+(?:MS4|RECEIVING WATER|SCOPE)\]\s*)+/i, '')
    .replace(/\s*\((?:operator and jurisdiction require staff verification|nearest EPA-assessed water downstream; staff must confirm the receiving water|inferred)\)\s*$/i, '')
    .replace(/^MS4 recipient not identified$/i, '');
}

export function generationPayload(project) {
  const payload = { ...project };
  for (const key of ['waterway', 'ms4Operator', 'endangeredSpecies']) {
    if (typeof payload[key] === 'string') payload[key] = documentValue(payload[key]);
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
