import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Project } from "./data";
import ProjectMap from "./components/ProjectMap";
import { OrderMapLink } from "./components/OrderFieldControl";
import { readSheets, parcelCoverage, parcelQuery, siteContext, sitePoint } from "./siteMap";

const project = Object.freeze<Project>({
  status: "Generated",
  projectName: "Test",
  email: "",
  dateReceived: "",
  dueDate: "",
  specialRequirements: "",
  soilData: "",
  endangeredSpecies: "",
  waterway: "",
  landDisturbanceArea: 1,
  trelloLink: "",
  jobOrderLink: "",
  folderLink: "",
  invoiceLink: "",
  id: "local-only",
  latitude: "38.02",
  longitude: "-84.5",
  projectAddress: "10 Example St",
  county: "Fayette",
  state: "Kentucky",
  environmentLookupNotes: { overall: "Geocoded from street address" },
  planAnalysisRaw: {
    siteAddress: "20 Example St",
    evidence: { siteAddress: { verified: "text", page: 1, quote: "20 Example St" } },
    sheetIndex: [{ title: "Drainage plan", sheet: "C3", page: 5 }, { title: "Cover", page: 1 }, null],
  },
});

describe("read-only site map", () => {
  it("parses signed and directional coordinates without rounding", () => {
    expect(sitePoint("38.123456° N", "84.4 W")).toEqual([38.123456, -84.4]);
    expect(sitePoint(61, -150)).toEqual([61, -150]);
    expect(sitePoint(21, -157)).toEqual([21, -157]);
    expect(sitePoint(18, -66)).toEqual([18, -66]);
  });

  it.each([
    ["", ""],
    ["0", "0"],
    ["38°W", "-84"],
    ["38", "84"],
    ["-38 N", "-84"],
    ["38", "+84W"],
    ["38x", "-84"],
    ["55.378051", "-3.435973"],
  ])("withholds both maps for %s / %s", (latitude, longitude) => {
    const markup = renderToStaticMarkup(
      createElement(ProjectMap, { project: { ...project, latitude, longitude } }),
    );
    expect(markup).toContain("Review coordinates");
    expect(markup).not.toContain("site-window");
    expect(renderToStaticMarkup(createElement(OrderMapLink, { latitude, longitude }))).not.toContain("href");
  });

  it("limits the parcel source to the matching county and location", () => {
    expect(parcelCoverage(project, [38.02, -84.5])).toBe(true);
    expect(parcelCoverage({ ...project, state: "Ohio" }, [38.02, -84.5])).toBe(false);
    expect(parcelCoverage(project, [39, -84.5])).toBe(false);
    const query = new URL(parcelQuery(-84.6, 38, -84.4, 38.2));
    expect(query.searchParams.get("outFields")).toBe("OBJECTID");
    expect(query.searchParams.get("geometryType")).toBe("esriGeometryEnvelope");
    expect(query.href).not.toContain(project.id);
  });

  it("keeps the original pin and flags a different street number with text evidence", () => {
    const before = JSON.stringify(project);
    expect(siteContext(project)).toEqual({
      approximate: true,
      conflict: { address: "20 Example St", page: 1 },
      sheets: [{ title: "Drainage plan", sheet: "C3", page: 5 }],
    });
    expect(JSON.stringify(project)).toBe(before);
    expect(siteContext({ ...project, projectAddress: "20 Example Street" }).conflict).toBeNull();
    expect(
      siteContext({ ...project, planAnalysisRaw: { siteAddress: "20 Example St" } }).conflict,
    ).toBeNull();
  });

  it("accepts only page-relative labels and embedded drawing images", () => {
    const image = "data:image/jpeg;base64,QQ==";
    const label = { topic: "Inlet", label: "Drawing note", pin: [0.5, 0.2], image };
    const sheet = { page: 2, image, refs: [label] };
    const maps = [
      {
        ...sheet,
        refs: [label, { ...label, pin: [38, -84] }, { ...label, image: "https://example.com/image" }],
      },
      { ...sheet, page: 0 },
      { ...sheet, image: "javascript:alert()" },
    ];
    expect(
      readSheets('<script type="application/json" id="data">' + JSON.stringify({ maps }) + "</script>"),
    ).toEqual([sheet]);
    expect(() => readSheets("<script>bad()</script>")).toThrow();
  });
});
