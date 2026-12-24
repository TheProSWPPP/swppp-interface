// USDA's soil service only accepts connections from the US. n8n runs outside it, so its order lookups come here.
const usda = "https://sdmdataaccess.sc.egov.usda.gov/Tabular/post.rest";
const sampleSquare =
  /^POLYGON\(\(-?\d{1,3}\.\d{6} -?\d{1,2}\.\d{6}(?:, -?\d{1,3}\.\d{6} -?\d{1,2}\.\d{6}){4}\)\)$/;
async function ask(fields) {
  const r = await fetch(usda, {
    method: "POST",
    body: new URLSearchParams(fields),
    signal: AbortSignal.timeout(9000),
    redirect: "error",
  });
  if (!r.ok) throw Error("HTTP " + r.status);
  return r.json();
}
// The soils inside the square with their acres, exactly as USDA returns them.
async function soilMapUnits(square) {
  const { id } = await ask({ SERVICE: "aoi", REQUEST: "create", AOICOORDS: square });
  if (!Number.isInteger(id)) throw Error("no area id");
  return ask({
    query: `SELECT mu.mukey, mu.musym, mu.muname, CAST(SUM(p.AreaAcres) AS DECIMAL(10,1)) as total_acres FROM SDA_Get_AoiSoilMapunitPolygon_By_AoiId(${id}) p INNER JOIN mapunit mu ON p.MapUnitKey = mu.mukey GROUP BY mu.mukey, mu.musym, mu.muname ORDER BY total_acres DESC`,
    FORMAT: "JSON",
  });
}
export function registerSoilLookup(app) {
  app.post("/api/soil-map-units", async (req, res) => {
    const square = req.body?.polygon;
    if (!sampleSquare.test(square)) return res.status(400).json({ error: "Invalid soil sample area" });
    try {
      return res.json(await soilMapUnits(square));
    } catch (e) {
      console.warn("[soil lookup] USDA did not answer: " + e.message);
      return res.status(502).json({ error: "USDA soil lookup unavailable" });
    }
  });
}
