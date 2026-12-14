import { layers } from "./gisLayers.js";
// Public GIS lookups stay separate from the order and its generation pipeline.
// Only point coordinates or a validated street address go to a fixed public service.
const county = "https://services1.arcgis.com/Mg7DLdfYcSWIaDnu/arcgis/rest/services/";
const fayette = ([lat, lon]) => lat >= 37.84 && lat <= 38.24 && lon >= -84.68 && lon <= -84.26;
export function researchPoint(p) {
  const parse = (v, axis) => {
    const m = String(v ?? "")
      .trim()
      .match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*°?\s*([NSEW]?)$/i);
    if (!m) return NaN;
    const d = m[2].toUpperCase();
    if (d && (!axis.includes(d) || (/^[+-]/.test(m[1]) && m[1].startsWith("-") !== "SW".includes(d))))
      return NaN;
    return d && "SW".includes(d) ? -Math.abs(Number(m[1])) : Number(m[1]);
  };
  const lat = parse(p.latitude, "NS"),
    lon = parse(p.longitude, "WE");
  if (
    !(
      (lat >= 24 && lat <= 50 && lon >= -125 && lon <= -66) ||
      (lat >= 50 && lat <= 72.5 && lon >= -180 && lon <= -129) ||
      (lat >= 18 && lat <= 23 && lon >= -161 && lon <= -154) ||
      (lat >= 17 && lat <= 19 && lon >= -68 && lon <= -64)
    )
  )
    return;
  return [lat, lon];
}
async function json(url) {
  const r = await fetch(url, {
    signal: AbortSignal.timeout(16000),
    redirect: "error",
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
  if (!r.ok) throw Error();
  const text = await r.text();
  if (text.length > 500000) throw Error();
  return JSON.parse(text);
}
async function query([url, fields], args) {
  const data = await json(
    url +
      "/query?" +
      new URLSearchParams({ f: "geojson", where: "1=1", outFields: fields, outSR: "4326", ...args }),
  );
  if (!Array.isArray(data.features) || data.exceededTransferLimit || data.properties?.exceededTransferLimit)
    throw Error();
  return data.features;
}
async function at(point, layer) {
  const f = await query(layer, {
    geometry: point[1] + "," + point[0],
    geometryType: "esriGeometryPoint",
    inSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
    returnGeometry: "false",
  });
  return f.map((item) =>
    Object.fromEntries(
      layer[1].split(",").map((key) => [
        key,
        String(item.properties[key] ?? "")
          .trim()
          .slice(0, 160),
      ]),
    ),
  );
}
export async function screenPoint(point) {
  const entries = await Promise.all(
    Object.entries(layers).map(async ([name, layer]) => {
      if (
        name === "ms4" &&
        !(point[0] >= 36.49 && point[0] < 39.16 && point[1] >= -89.59 && point[1] <= -81.96)
      )
        return [name, null];
      try {
        return [name, await at(point, layer)];
      } catch {
        return [name, false];
      }
    }),
  );
  return { point, checked: new Date().toISOString(), results: Object.fromEntries(entries) };
}
const streetSuffix = {
  drive: "DR",
  road: "RD",
  street: "ST",
  lane: "LN",
  boulevard: "BLVD",
  court: "CT",
  avenue: "AVE",
  parkway: "PKWY",
  circle: "CIR",
  place: "PL",
};
function street(s) {
  const parts = s.split(",")[0].trim().toUpperCase().replaceAll(".", "").split(/\s+/);
  const last = parts.pop();
  return [...parts, streetSuffix[last?.toLowerCase()] || last].join(" ");
}
export async function compareAddress(p, point) {
  const raw = p.planAnalysisRaw,
    proof = raw?.evidence?.siteAddress;
  const address = raw?.siteAddress;
  if (
    proof?.verified !== "text" ||
    typeof address !== "string" ||
    !/^\d{1,7}[a-z]? [a-z0-9 ,.'-]{3,145}$/i.test(address) ||
    !address.includes(",") ||
    !String(proof.quote || "")
      .toUpperCase()
      .includes(address.split(",")[0].toUpperCase())
  )
    return null;
  let other, source;
  const key = street(address);
  if (fayette(point) && /\bLEXINGTON\b/i.test(address) && /^[0-9]+ [A-Z0-9 .-]+$/.test(key)) {
    const [num, ...words] = key.split(" ");
    const found = await query([county + "Address_Point/FeatureServer/0", "ADDRESS"], {
      where: "STADD=" + num + " AND STFULLNAME='" + words.join(" ") + "'",
      returnGeometry: "true",
    });
    const matches = found.filter((f) => street(f.properties.ADDRESS) === key);
    if (matches.length === 1) {
      other = matches[0].geometry.coordinates;
      source = "Lexington address points";
    }
  }
  if (!other) {
    const data = await json(
      "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?" +
        new URLSearchParams({ address, benchmark: "Public_AR_Current", format: "json" }),
    );
    const matches = data.result.addressMatches.filter((row) => street(row.matchedAddress) === key);
    if (matches.length !== 1) return null;
    const { x, y } = matches[0].coordinates;
    other = [x, y];
    source = "US Census address estimate";
  }
  const dest = researchPoint({ latitude: other[1], longitude: other[0] });
  if (!dest) return null;
  let same = null;
  if (fayette(point) && fayette(dest)) {
    try {
      const rows = await Promise.all(
        [point, dest].map((pt) => at(pt, [county + "Parcel/FeatureServer/0", "OBJECTID"])),
      );
      if (rows.every((r) => r.length === 1 && r[0].OBJECTID))
        same = rows[0][0].OBJECTID === rows[1][0].OBJECTID;
    } catch {
      /* Leave the parcel comparison unknown. */
    }
  }
  return { point: dest, source, same, address };
}
// The NWI server does not consistently grant browser CORS access.
// Accept only a small geographic viewport and never forward caller headers or URLs.
export async function wetlandsView(extent) {
  if (typeof extent !== "string" || !/^(-?\d{1,3}(?:\.\d{1,6})?,){3}-?\d{1,3}(?:\.\d{1,6})?$/.test(extent))
    return null;
  const [west, south, east, north] = extent.split(",").map(Number);
  if (
    east <= west ||
    north <= south ||
    east - west > 0.2 ||
    north - south > 0.2 ||
    !researchPoint({ latitude: (south + north) / 2, longitude: (west + east) / 2 })
  )
    return null;
  const features = await query(layers.wetlands, {
    geometry: extent,
    geometryType: "esriGeometryEnvelope",
    inSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
    geometryPrecision: "6",
    maxAllowableOffset: "0.000015",
  });
  return { type: "FeatureCollection", features };
}
export function registerSiteResearch(app, pool, { automatic = false } = {}) {
  const cache = new Map();
  function run(key, fn) {
    const old = cache.get(key);
    if (old && old.until > Date.now()) return old.task;
    if (cache.size >= 400) cache.delete(cache.keys().next().value);
    const item = { until: Date.now() + 6 * 3600000, task: Promise.resolve().then(fn) };
    cache.set(key, item);
    item.task.then(
      (data) => {
        if (!data || Object.values(data.results || {}).includes(false)) item.until = 0;
      },
      () => cache.delete(key),
    );
    return item.task;
  }
  const screen = (point) => run("layers" + point, () => screenPoint(point));
  app.get("/api/site-research/:id", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!pool) return res.sendStatus(503);
    try {
      const { rows } = await pool.query("SELECT data FROM projects WHERE id=$1 AND archived=FALSE", [
        req.params.id,
      ]);
      const p = rows[0]?.data;
      if (!p) return res.sendStatus(404);
      const point = researchPoint(p);
      if (!point) return res.status(204).end();
      if (req.query.compare === "1") {
        const key = JSON.stringify([
          point,
          p.planAnalysisRaw?.siteAddress,
          p.planAnalysisRaw?.evidence?.siteAddress,
        ]);
        const match = await run(key, () => compareAddress(p, point));
        return res.json({ point, match });
      }
      return res.json(await screen(point));
    } catch {
      return res.sendStatus(503);
    }
  });
  app.get("/api/site-layers/wetlands", async (req, res) => {
    res.set("Cache-Control", "private, max-age=120");
    try {
      const data = await wetlandsView(req.query.extent);
      if (!data) return res.sendStatus(400);
      res.json(data);
    } catch {
      res.sendStatus(503);
    }
  });
  if (!pool || !automatic) return;
  // Warm the same read-only cache for newly enrolled orders after coordinates arrive.
  const since = new Date();
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const { rows } = await pool.query(
        `SELECT p.data->>'latitude' AS latitude,p.data->>'longitude' AS longitude
       FROM civil_review_jobs j JOIN projects p ON p.id=j.project_id
       WHERE j.enrolled_at >= $1 AND j.enrolled_at > now()-interval '6 hours' AND p.archived=FALSE
       AND p.data->>'createdAt'=j.created_at_value ORDER BY j.enrolled_at DESC`,
        [since],
      );
      for (const row of rows) {
        const point = researchPoint(row);
        if (point) await screen(point);
      }
    } catch {
      console.warn("[site research] Public screening temporarily unavailable.");
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(tick, 60000);
  timer.unref();
  return () => clearInterval(timer);
}
