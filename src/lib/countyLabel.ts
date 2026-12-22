// "Tarrant" -> "Tarrant County". Louisiana has parishes and Alaska boroughs, so a full name stays as it is.
export function countyLabel(county: string | null | undefined, state?: string | null): string {
  const name = String(county ?? "").trim();
  if (!name || /\b(county|parish|borough|census area|municipality|city)$/i.test(name)) return name;
  return `${name} ${/^(la|louisiana)$/i.test(String(state ?? "").trim()) ? "Parish" : "County"}`;
}
