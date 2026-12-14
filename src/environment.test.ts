import { it, expect } from "vitest";
import { feet, layerQuery, describe, segments } from "./environment";
it("compares pins and keeps raw water flags separate from impairment findings", () => {
  expect(feet([38.027145, -84.507635], [38.028583, -84.508453])).toBe(575);
  expect(segments("Wolf Run 0.0 to 4.3 (KY-2046) Y, Town Branch (KY-1897) Y")).toEqual([
    { name: "Wolf Run 0.0 to 4.3", code: "KY-2046", flag: "Y" },
    { name: "Town Branch", code: "KY-1897", flag: "Y" },
  ]);
  expect(segments("Unnamed stream")).toEqual([{ name: "Unnamed stream" }]);
});
it("restricts the MS4 fields to area and permit details", () => {
  const query = new URL(layerQuery("ms4", [-85, 38, -84, 39]));
  expect(query.searchParams.get("outFields")).toBe("Name,Permittee,KPDES");
  expect(query.searchParams.get("geometryType")).toBe("esriGeometryEnvelope");
  expect(describe("soil", { muname: "Test", drclassdcd: "Well drained", hydgrpdcd: "B" })).toBe(
    "Test · Well drained · Group B",
  );
});
