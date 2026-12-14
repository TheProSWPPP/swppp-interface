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

// Source: https://www2.census.gov/geo/docs/reference/state.txt
const stateCodes: Record<string, [string, string]> = {
  "01": ["AL", "Alabama"],
  "02": ["AK", "Alaska"],
  "04": ["AZ", "Arizona"],
  "05": ["AR", "Arkansas"],
  "06": ["CA", "California"],
  "08": ["CO", "Colorado"],
  "09": ["CT", "Connecticut"],
  "10": ["DE", "Delaware"],
  "11": ["DC", "District of Columbia"],
  "12": ["FL", "Florida"],
  "13": ["GA", "Georgia"],
  "15": ["HI", "Hawaii"],
  "16": ["ID", "Idaho"],
  "17": ["IL", "Illinois"],
  "18": ["IN", "Indiana"],
  "19": ["IA", "Iowa"],
  "20": ["KS", "Kansas"],
  "21": ["KY", "Kentucky"],
  "22": ["LA", "Louisiana"],
  "23": ["ME", "Maine"],
  "24": ["MD", "Maryland"],
  "25": ["MA", "Massachusetts"],
  "26": ["MI", "Michigan"],
  "27": ["MN", "Minnesota"],
  "28": ["MS", "Mississippi"],
  "29": ["MO", "Missouri"],
  "30": ["MT", "Montana"],
  "31": ["NE", "Nebraska"],
  "32": ["NV", "Nevada"],
  "33": ["NH", "New Hampshire"],
  "34": ["NJ", "New Jersey"],
  "35": ["NM", "New Mexico"],
  "36": ["NY", "New York"],
  "37": ["NC", "North Carolina"],
  "38": ["ND", "North Dakota"],
  "39": ["OH", "Ohio"],
  "40": ["OK", "Oklahoma"],
  "41": ["OR", "Oregon"],
  "42": ["PA", "Pennsylvania"],
  "44": ["RI", "Rhode Island"],
  "45": ["SC", "South Carolina"],
  "46": ["SD", "South Dakota"],
  "47": ["TN", "Tennessee"],
  "48": ["TX", "Texas"],
  "49": ["UT", "Utah"],
  "50": ["VT", "Vermont"],
  "51": ["VA", "Virginia"],
  "53": ["WA", "Washington"],
  "54": ["WV", "West Virginia"],
  "55": ["WI", "Wisconsin"],
  "56": ["WY", "Wyoming"],
  "60": ["AS", "American Samoa"],
  "66": ["GU", "Guam"],
  "69": ["MP", "Northern Mariana Islands"],
  "72": ["PR", "Puerto Rico"],
  "74": ["UM", "U.S. Minor Outlying Islands"],
  "78": ["VI", "U.S. Virgin Islands"],
};
export function countyConflict(project: Project) {
  const state = project.state?.trim().toLowerCase();
  const code = String(project.countyFips || "").trim();
  if (!state || !/^\d{5}$/.test(code)) return;
  const entry = stateCodes[code.slice(0, 2)];
  if (entry && !entry.some((name) => name.toLowerCase() === state)) return entry[1];
}

const sources = {
  fayette: {
    label: "LFUCG GIS · Fayette County PVA",
    url: "https://services1.arcgis.com/Mg7DLdfYcSWIaDnu/ArcGIS/rest/services/Parcel/FeatureServer/0",
    format: "geojson",
  },
  florida: {
    label: "Florida DOR · Statewide parcels",
    url: "https://services9.arcgis.com/Gh9awoU677aKree0/arcgis/rest/services/Florida_Statewide_Cadastral/FeatureServer/0",
    format: "geojson",
  },
  texas: {
    label: "TxGIO · Texas StratMap",
    url: "https://feature.geographic.texas.gov/arcgis/rest/services/Parcels/stratmap_land_parcels_48_most_recent/MapServer",
    format: "image",
  },
} as const;
export type ParcelSource = (typeof sources)[keyof typeof sources];

export function parcelSource(project: Project, [lat, lon]: SitePoint): ParcelSource | undefined {
  const state = project.state?.trim() || "";
  const county = String(project.countyFips || "").trim();
  const matches = (name: RegExp, prefix: string) =>
    (state ? name.test(state) : county.startsWith(prefix)) && (!county || county.startsWith(prefix));
  if (matches(/^(TX|Texas)$/i, "48") && lat >= 25.8 && lat <= 36.51 && lon >= -106.66 && lon <= -93.5)
    return sources.texas;
  if (matches(/^(FL|Florida)$/i, "12") && lat >= 24.39 && lat <= 31.01 && lon >= -87.65 && lon <= -79.95)
    return sources.florida;
  if (
    matches(/^(KY|Kentucky)$/i, "21") &&
    (county ? county === "21067" : /^Fayette( County)?$/i.test(project.county || "")) &&
    lat >= 37.84 &&
    lat <= 38.24 &&
    lon >= -84.68 &&
    lon <= -84.26
  )
    return sources.fayette;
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

// Request only the visible extent. Texas publishes transparent boundaries
// through the map export service in the same projection as the Leaflet map.
export function parcelImage(
  source: ParcelSource,
  extent: [number, number, number, number],
  width: number,
  height: number,
) {
  return (
    source.url +
    "/export?" +
    new URLSearchParams({
      bbox: extent.join(","),
      bboxSR: "3857",
      imageSR: "3857",
      size: [width, height].join(","),
      format: "png32",
      transparent: "true",
      f: "image",
    })
  );
}
export function parcelQuery(source: ParcelSource, west: number, south: number, east: number, north: number) {
  const params = new URLSearchParams({
    geometry: [west, south, east, north].map((n) => n.toFixed(5)).join(","),
    geometryType: "esriGeometryEnvelope",
    inSR: "4326",
    outSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
    returnGeometry: "true",
    outFields: "OBJECTID",
    f: "geojson",
    resultRecordCount: "2000",
    geometryPrecision: "6",
  });
  return source.url + "/query?" + params;
}

type Reference = { topic: string; label: string; pin: [number, number]; image: string };
export type Sheet = { page: number; image: string; refs: Reference[] };

// Read only the inert data block of the private versioned review. No report
// scripts, links or markup enter the order page. Pins are page fractions.
export function readReview(html: string) {
  const block = html.match(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/);
  if (!block) throw Error();
  const data = JSON.parse(block[1]);
  if (!Array.isArray(data.maps)) throw Error();
  const jpeg = (value: unknown) => typeof value === "string" && value.startsWith("data:image/jpeg;base64,");
  const maps: Sheet[] = data.maps.slice(0, 6).flatMap((sheet: Sheet) => {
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

  const surface = data.surface;
  const hasTerrain =
    Array.isArray(surface?.points) &&
    surface.points.length >= 3 &&
    Array.isArray(surface.tri) &&
    surface.tri.length > 0 &&
    surface.tri.every(
      (face: unknown) =>
        Array.isArray(face) &&
        face.length === 3 &&
        new Set(face).size === 3 &&
        face.every(
          (i) =>
            Number.isInteger(i) &&
            i >= 0 &&
            Array.isArray(surface.points[i]) &&
            surface.points[i].length >= 3 &&
            surface.points[i].slice(0, 3).every(Number.isFinite),
        ),
    );
  return { maps, hasTerrain };
}

export type PinGroup = { x: number; y: number; ids: number[] };

// Clamp buttons inside the sheet, then merge colliding targets. Keep the
// original pin fractions for the exact label when focusing or zooming.
export function pinGroups(refs: Sheet["refs"], width: number, height: number) {
  const groups: PinGroup[] = [];
  const place = (fraction: number, length: number) => Math.max(23, Math.min(length - 23, fraction * length));
  refs.forEach(({ pin }, i) => {
    const x = place(pin[0], width),
      y = place(pin[1], height);
    const group = groups.find((g) => Math.abs(x - g.x) < 52 && Math.abs(y - g.y) < 52);
    if (group) group.ids.push(i);
    else groups.push({ x, y, ids: [i] });
  });
  return groups;
}
