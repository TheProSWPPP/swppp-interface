import type { SitePoint } from "./siteMap";
import { layers } from "../lib/gisLayers.js";
export type Layer = keyof typeof layers;
export type Finding = Record<string, string>;
export type Research = {
  point: SitePoint;
  checked: string;
  results: Record<Layer, Finding[] | false | null>;
};
export type Comparison = { point: SitePoint; source: string; address: string; same: boolean | null };
export type Boundary = { page: number; ring: [number, number][] };
export const names = {
  water: "Waterways",
  soil: "Soils",
  flood: "Flood zones",
  wetlands: "Wetlands",
  ms4: "MS4",
  boundary: "Site limits",
  parcels: "Parcels",
};
export const sources = {
  soil: ["USDA soils · Esri", "https://www.arcgis.com/home/item.html?id=d4c54647dd4c4405a9f4f0bc9fd351e9"],
  flood: ["FEMA flood data · Esri", "https://msc.fema.gov/portal/home"],
  wetlands: [
    "US Fish & Wildlife Service",
    "https://www.fws.gov/program/national-wetlands-inventory/web-mapping-services",
  ],
  ms4: [
    "Kentucky Division of Water",
    "https://www.arcgis.com/home/item.html?id=40edaabe10e546948aa223bf05700046",
  ],
  water: ["USGS surface water", "https://www.usgs.gov/programs/national-geospatial-program/national-map"],
};
export function describe(key: Layer, row: Finding) {
  if (key === "soil")
    return [row.muname || row.MUSYM, row.drclassdcd, row.hydgrpdcd && "Group " + row.hydgrpdcd]
      .filter(Boolean)
      .join(" · ");
  if (key === "ms4") return [row.Permittee || row.Name, row.KPDES].filter(Boolean).join(" · ");
  if (key === "flood")
    return [
      row.FLD_ZONE && "Zone " + row.FLD_ZONE,
      row.ZONE_SUBTY,
      row.SFHA_TF === "T" && "Special flood hazard area",
    ]
      .filter(Boolean)
      .join(" · ");
  return [row.WETLAND_TYPE, row.ATTRIBUTE].filter(Boolean).join(" · ");
}
export function feet(a: SitePoint, b: SitePoint) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((a[0] - b[0]) * rad) / 2) ** 2 +
    Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(((a[1] - b[1]) * rad) / 2) ** 2;
  return Math.round(41804520 * Math.asin(Math.min(1, Math.sqrt(h))));
}
export function segments(value: string) {
  return value
    .split(/[,;\n]\s*(?=[A-Za-z])/)
    .filter(Boolean)
    .map((s) => {
      const m = s.trim().match(/^(.+?)\s*\(([A-Za-z]{2}[- ][A-Za-z0-9._-]+)\)(?:\s+([YN]))?$/i);
      return m ? { name: m[1], code: m[2], flag: m[3] } : { name: s };
    });
}
export function layerQuery(key: Layer, bounds: number[]) {
  const [base, fields] = layers[key];
  if (key === "wetlands")
    return (
      "/api/site-layers/wetlands?" +
      new URLSearchParams({ extent: bounds.map((v) => v.toFixed(6)).join(",") })
    );
  return (
    base +
    "/query?" +
    new URLSearchParams({
      f: "geojson",
      where: "1=1",
      geometry: bounds.map((v) => v.toFixed(6)).join(","),
      geometryType: "esriGeometryEnvelope",
      inSR: "4326",
      outSR: "4326",
      spatialRel: "esriSpatialRelIntersects",
      outFields: fields,
      geometryPrecision: "6",
      maxAllowableOffset: "0.000015",
    })
  );
}
