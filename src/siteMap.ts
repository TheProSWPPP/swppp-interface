import type { Project } from "./data";

export type SitePoint = [number, number];

function coordinate(value: unknown, axis: "lat" | "lon") {
  const match = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*°?\s*([NSEW]?)$/i.exec(String(value ?? "").trim());
  if (!match) return null;
  const direction = match[2].toUpperCase();
  if (direction && !(axis === "lat" ? "NS" : "EW").includes(direction)) return null;
  const negative = direction === "S" || direction === "W";
  if (direction && (negative ? match[1].startsWith("+") : match[1].startsWith("-"))) return null;
  const number = Number(match[1]);
  if (!number || Math.abs(number) > (axis === "lat" ? 85.05112878 : 180)) return null;
  return negative ? -Math.abs(number) : number;
}

export function sitePoint(latitude: unknown, longitude: unknown): SitePoint | null {
  const lat = coordinate(latitude, "lat");
  const lon = coordinate(longitude, "lon");
  if (lat === null || lon === null) return null;
  // Broad US coverage check, not a jurisdiction or property boundary test.
  const covered =
    (lat >= 24 && lat <= 50 && lon >= -125 && lon <= -66) ||
    (lat >= 50 && lat <= 72.5 && (lon <= -129 || lon >= 170)) ||
    (lat >= 18 && lat <= 23 && lon >= -161 && lon <= -154) ||
    (lat >= 17 && lat <= 19 && lon >= -68 && lon <= -64) ||
    (lat >= 13 && lat <= 21 && lon >= 144 && lon <= 147) ||
    (lat >= -15 && lat <= -10 && lon >= -172 && lon <= -168);
  return covered ? [lat, lon] : null;
}

export function parcelCoverage(project: Project, [lat, lon]: SitePoint) {
  // Only enable a county source for orders in that jurisdiction.
  return (
    (project.countyFips === "21067" ||
      (/^(KY|Kentucky)$/i.test(project.state || "") && /^Fayette( County)?$/i.test(project.county || ""))) &&
    lat >= 37.84 &&
    lat <= 38.24 &&
    lon >= -84.68 &&
    lon <= -84.26
  );
}

export function siteContext(project: Project) {
  const raw = project.planAnalysisRaw;
  const locationNote = project.environmentLookupNotes?.overall || "";
  const approximate = /geocod|approximate/i.test(locationNote);
  const evidence = raw?.evidence?.siteAddress;
  const street = (value: unknown) =>
    typeof value === "string" ? value.trim().match(/^(\d+)\s+/)?.[1] : undefined;
  const saved = street(project.projectAddress);
  const drawing = street(raw?.siteAddress);
  const page = evidence?.page;
  const conflict =
    saved &&
    drawing &&
    saved !== drawing &&
    evidence?.verified === "text" &&
    typeof evidence.quote === "string" &&
    new RegExp("\\b" + drawing + "\\b").test(evidence.quote)
      ? {
          address: String(raw?.siteAddress).slice(0, 180),
          page: Number.isInteger(page) && page > 0 ? page : null,
        }
      : null;
  const sheets: { page: number; sheet: string; title: string }[] = [];
  if (Array.isArray(raw?.sheetIndex)) {
    for (const row of raw.sheetIndex) {
      if (!Number.isInteger(row?.page) || row.page <= 0 || typeof row.title !== "string") continue;
      if (
        !/erosion|grading|drainage|site[_ ]plan|stormwater|sediment|construction entrance|bmp\b/i.test(
          row.kind + " " + row.title,
        )
      )
        continue;
      sheets.push({
        page: row.page,
        sheet: typeof row.sheet === "string" ? row.sheet.slice(0, 40) : "",
        title: row.title.slice(0, 160),
      });
    }
  }
  return { approximate, conflict, sheets };
}

export const parcelsURL =
  "https://services1.arcgis.com/Mg7DLdfYcSWIaDnu/ArcGIS/rest/services/Parcel/FeatureServer/0";
export function parcelQuery(west: number, south: number, east: number, north: number) {
  const params = new URLSearchParams({
    geometry: [west, south, east, north].map((n) => n.toFixed(5)).join(","),
    geometryType: "esriGeometryEnvelope",
    inSR: "4326",
    outSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
    returnGeometry: "true",
    outFields: "OBJECTID",
    f: "geojson",
    resultRecordCount: "1000",
    geometryPrecision: "6",
  });
  return parcelsURL + "/query?" + params;
}

type Reference = { topic: string; label: string; pin: [number, number]; image: string };
export type Sheet = { page: number; image: string; refs: Reference[] };

// Read only the inert data block of the private versioned review. No report
// scripts, links or markup enter the order page. Pins are page fractions.
export function readSheets(html: string): Sheet[] {
  const block = html.match(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/);
  if (!block) throw Error();
  const data = JSON.parse(block[1]);
  if (!Array.isArray(data.maps)) throw Error();
  const jpeg = (value: unknown) => typeof value === "string" && value.startsWith("data:image/jpeg;base64,");
  return data.maps.slice(0, 6).flatMap((sheet: Sheet) => {
    if (!Number.isInteger(sheet?.page) || sheet.page < 1 || !jpeg(sheet.image) || !Array.isArray(sheet.refs))
      return [];
    const refs = sheet.refs.filter(
      (r) =>
        typeof r?.topic === "string" &&
        typeof r.label === "string" &&
        jpeg(r.image) &&
        Array.isArray(r.pin) &&
        r.pin.length === 2 &&
        r.pin.every((n) => Number.isFinite(n) && n >= 0 && n <= 1),
    );
    return refs.length ? [{ page: sheet.page, image: sheet.image, refs }] : [];
  });
}
