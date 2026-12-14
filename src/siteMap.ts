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

// Census state codes and 2024 cartographic boundary file extents, rounded to 0.001°.
// https://www2.census.gov/geo/docs/reference/state.txt
// https://www2.census.gov/geo/tiger/GENZ2024/shp/cb_2024_us_state_500k.zip
const stateCodes: Record<string, [string, string, number[]]> = {
  "01": ["AL", "Alabama", [-88.473, 30.223, -84.889, 35.008]],
  "02": ["AK", "Alaska", [-179.147, 51.216, 179.778, 71.388]],
  "04": ["AZ", "Arizona", [-114.817, 31.332, -109.045, 37.004]],
  "05": ["AR", "Arkansas", [-94.618, 33.004, -89.641, 36.5]],
  "06": ["CA", "California", [-124.41, 32.534, -114.131, 42.009]],
  "08": ["CO", "Colorado", [-109.06, 36.992, -102.042, 41.003]],
  "09": ["CT", "Connecticut", [-73.728, 40.98, -71.787, 42.051]],
  "10": ["DE", "Delaware", [-75.789, 38.451, -75.049, 39.839]],
  "11": ["DC", "District of Columbia", [-77.12, 38.792, -76.909, 38.995]],
  "12": ["FL", "Florida", [-87.635, 24.521, -80.031, 31.001]],
  "13": ["GA", "Georgia", [-85.605, 30.358, -80.84, 35.001]],
  "15": ["HI", "Hawaii", [-178.335, 18.91, -154.807, 28.402]],
  "16": ["ID", "Idaho", [-117.243, 41.988, -111.044, 49.001]],
  "17": ["IL", "Illinois", [-91.513, 36.97, -87.495, 42.508]],
  "18": ["IN", "Indiana", [-88.098, 37.772, -84.785, 41.761]],
  "19": ["IA", "Iowa", [-96.639, 40.376, -90.14, 43.501]],
  "20": ["KS", "Kansas", [-102.052, 36.993, -94.588, 40.003]],
  "21": ["KY", "Kentucky", [-89.572, 36.497, -81.965, 39.147]],
  "22": ["LA", "Louisiana", [-94.043, 28.929, -88.817, 33.019]],
  "23": ["ME", "Maine", [-71.084, 42.978, -66.95, 47.46]],
  "24": ["MD", "Maryland", [-79.488, 37.912, -75.049, 39.723]],
  "25": ["MA", "Massachusetts", [-73.508, 41.238, -69.928, 42.887]],
  "26": ["MI", "Michigan", [-90.418, 41.696, -82.413, 48.239]],
  "27": ["MN", "Minnesota", [-97.239, 43.499, -89.494, 49.384]],
  "28": ["MS", "Mississippi", [-91.655, 30.175, -88.098, 34.996]],
  "29": ["MO", "Missouri", [-95.775, 35.996, -89.099, 40.614]],
  "30": ["MT", "Montana", [-116.049, 44.358, -104.04, 49.001]],
  "31": ["NE", "Nebraska", [-104.054, 40.0, -95.308, 43.002]],
  "32": ["NV", "Nevada", [-120.006, 35.002, -114.04, 42.002]],
  "33": ["NH", "New Hampshire", [-72.557, 42.697, -70.611, 45.305]],
  "34": ["NJ", "New Jersey", [-75.56, 38.929, -73.894, 41.357]],
  "35": ["NM", "New Mexico", [-109.05, 31.332, -103.002, 37.0]],
  "36": ["NY", "New York", [-79.762, 40.496, -71.856, 45.016]],
  "37": ["NC", "North Carolina", [-84.322, 33.842, -75.461, 36.588]],
  "38": ["ND", "North Dakota", [-104.049, 45.935, -96.555, 49.001]],
  "39": ["OH", "Ohio", [-84.82, 38.403, -80.519, 41.977]],
  "40": ["OK", "Oklahoma", [-103.003, 33.616, -94.431, 37.002]],
  "41": ["OR", "Oregon", [-124.566, 41.992, -116.464, 46.291]],
  "42": ["PA", "Pennsylvania", [-80.52, 39.72, -74.69, 42.27]],
  "44": ["RI", "Rhode Island", [-71.863, 41.146, -71.121, 42.019]],
  "45": ["SC", "South Carolina", [-83.354, 32.038, -78.547, 35.215]],
  "46": ["SD", "South Dakota", [-104.058, 42.48, -96.437, 45.945]],
  "47": ["TN", "Tennessee", [-90.31, 34.983, -81.647, 36.678]],
  "48": ["TX", "Texas", [-106.646, 25.837, -93.508, 36.501]],
  "49": ["UT", "Utah", [-114.053, 36.998, -109.041, 42.002]],
  "50": ["VT", "Vermont", [-73.438, 42.727, -71.465, 45.017]],
  "51": ["VA", "Virginia", [-83.675, 36.541, -75.242, 39.466]],
  "53": ["WA", "Washington", [-124.763, 45.544, -116.916, 49.002]],
  "54": ["WV", "West Virginia", [-82.645, 37.201, -77.72, 40.639]],
  "55": ["WI", "Wisconsin", [-92.888, 42.492, -86.805, 47.081]],
  "56": ["WY", "Wyoming", [-111.055, 40.995, -104.052, 45.006]],
  "60": ["AS", "American Samoa", [-171.09, -14.549, -168.143, -11.047]],
  "66": ["GU", "Guam", [144.618, 13.234, 144.957, 13.654]],
  "69": ["MP", "Northern Mariana Islands", [144.886, 14.11, 146.065, 20.553]],
  "72": ["PR", "Puerto Rico", [-67.945, 17.883, -65.221, 18.516]],
  "74": ["UM", "U.S. Minor Outlying Islands", []],
  "78": ["VI", "U.S. Virgin Islands", [-65.085, 17.675, -64.566, 18.416]],
};
function countyCode(project: Project) {
  const code = String(project.countyFips || "").trim();
  return /^\d{4}$/.test(code) ? code.padStart(5, "0") : code;
}
export function countyConflict(project: Project) {
  const state = project.state?.trim().toLowerCase();
  const code = countyCode(project);
  if (!state || !/^\d{5}$/.test(code)) return;
  const entry = stateCodes[code.slice(0, 2)];
  if (entry && entry[0].toLowerCase() !== state && entry[1].toLowerCase() !== state) return entry[1];
}
// A coarse outlier check only. Allow for near-border and coastal coordinates.
export function outsideState(project: Project, [lat, lon]: SitePoint) {
  const state = project.state?.trim().toLowerCase();
  if (!state) return false;
  const entry = Object.values(stateCodes).find(
    ([ab, name]) => ab.toLowerCase() === state || name.toLowerCase() === state,
  );
  if (!entry?.[2].length) return false;
  const [west, south, east, north] = entry[2];
  return lon < west - 0.02 || lon > east + 0.02 || lat < south - 0.02 || lat > north + 0.02;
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
  const county = countyCode(project);
  const matches = (name: RegExp, prefix: string) =>
    (state ? name.test(state) : county.startsWith(prefix)) && (!county || county.startsWith(prefix));
  if (matches(/^(TX|Texas)$/i, "48") && lat >= 25.8 && lat <= 36.51 && lon >= -106.66 && lon <= -93.5)
    return sources.texas;
  if (matches(/^(FL|Florida)$/i, "12") && lat >= 24.39 && lat <= 31.01 && lon >= -87.65 && lon <= -79.95)
    return sources.florida;
  if (
    matches(/^(KY|Kentucky)$/i, "21") &&
    (county ? county === "21067" : /^Fayette( County)?$/i.test(project.county?.trim() || "")) &&
    lat >= 37.84 &&
    lat <= 38.24 &&
    lon >= -84.68 &&
    lon <= -84.26
  )
    return sources.fayette;
}

const aliases: Record<string, string> = {
  north: "n",
  south: "s",
  east: "e",
  west: "w",
  northwest: "nw",
  northeast: "ne",
  southwest: "sw",
  southeast: "se",
  street: "st",
  saint: "st",
  road: "rd",
  avenue: "ave",
  drive: "dr",
  boulevard: "blvd",
  highway: "hwy",
  parkway: "pkwy",
  court: "ct",
  lane: "ln",
  circle: "cir",
  terrace: "ter",
  place: "pl",
  trail: "trl",
  route: "rte",
  expressway: "expy",
};
function tokens(value: string) {
  return value
    .toLowerCase()
    .replace(/['’.]/g, "")
    .replace(/\s*-\s*/g, "-")
    .split(/[^a-z0-9-]+/)
    .filter(Boolean)
    .map((t) => (Object.hasOwn(aliases, t) ? aliases[t] : t.replace(/^0+(?=\d)/, "")));
}
function street(value: unknown) {
  if (typeof value !== "string") return;
  const [number, ...words] = tokens(value.split(",")[0]);
  if (!/^\d+[a-z]?(?:-\d+[a-z]?)?$/.test(number) || !words.length) return;
  const suffix = words.findIndex(
    (t, i) => i > 0 && /^(st|rd|ave|dr|blvd|pkwy|ct|ln|cir|ter|pl|trl|expy)$/.test(t),
  );
  return { number, words: suffix >= 0 ? words.slice(0, suffix + 1) : words };
}
export function siteContext(project: Project) {
  const raw = project.planAnalysisRaw;
  const locationNote = project.environmentLookupNotes?.overall || "";
  const approximate =
    project.environmentLookupStatus?.coordinates === "inferred" || /geocod|approximate/i.test(locationNote);
  const evidence = raw?.evidence?.siteAddress;
  const saved = street(project.projectAddress);
  const drawing = street(raw?.siteAddress);
  const page = evidence?.page;
  const quote = typeof evidence?.quote === "string" ? tokens(evidence.quote) : [];
  // Compare only supported address tokens. City/ZIP omissions and common street abbreviations are benign.
  const different =
    saved &&
    drawing &&
    (saved.number !== drawing.number ||
      saved.words.some((w, i) => drawing.words[i] !== undefined && drawing.words[i] !== w));
  const supported =
    drawing &&
    quote.some(
      (token, i) =>
        token === drawing.number && drawing.words.slice(0, 2).every((w, j) => quote[i + j + 1] === w),
    );
  const conflict =
    different && supported && evidence?.verified === "text"
      ? {
          address: String(raw?.siteAddress).slice(0, 180),
          page: Number.isInteger(page) && page > 0 ? page : null,
        }
      : null;
  const sheets: { page: number; sheet: string; title: string }[] = [];
  if (Array.isArray(raw?.sheetIndex)) {
    for (const row of raw.sheetIndex) {
      if (!Number.isInteger(row?.page) || row.page <= 0) continue;
      const title = typeof row.title === "string" ? row.title.trim() : "";
      if (
        !/erosion|grading|drainage|site[_ ]plan|storm[ _-]*water|sediment|construction entrance|swp(?:ppp?|3)|bmps?\b|storm pollution prevention/i.test(
          row.kind + " " + title,
        )
      )
        continue;
      sheets.push({
        page: row.page,
        sheet: typeof row.sheet === "string" ? row.sheet.slice(0, 40) : "",
        title: title.slice(0, 160) || "SWPPP sheet",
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
  if (!(width > 0 && height > 0)) throw Error("Empty parcel viewport");
  const scale = Math.min(1, 4096 / Math.max(width, height));
  return (
    source.url +
    "/export?" +
    new URLSearchParams({
      bbox: extent.join(","),
      bboxSR: "3857",
      imageSR: "3857",
      size: [width, height].map((n) => Math.max(1, Math.round(n * scale))).join(","),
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
  const pages = Number.isInteger(data.pages) && data.pages > 0 ? data.pages : undefined;
  const warnings: string[] = Array.isArray(data.warnings)
    ? data.warnings.filter((w: unknown) => typeof w === "string" && w.trim())
    : [];
  if (maps.length !== data.maps.length)
    warnings.push("Some drawing references could not be displayed. Check the original PDF.");
  return { maps, hasTerrain, pages, warnings };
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
