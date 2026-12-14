import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Project } from "./data";
import ProjectMap from "./components/ProjectMap";
import { OrderMapLink } from "./components/OrderFieldControl";
import {
  readReview,
  parcelSource,
  parcelImage,
  countyConflict,
  pinGroups,
  parcelQuery,
  siteContext,
  sitePoint,
} from "./siteMap";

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
    expect(markup).toContain("Drainage plan");
    expect(markup).toContain("Check the site address");
    expect(markup).not.toContain("The pin uses");
    expect(renderToStaticMarkup(createElement(OrderMapLink, { latitude, longitude }))).not.toContain("href");
  });

  it("limits the parcel source to the matching county and location", () => {
    expect(parcelSource(project, [38.02, -84.5])?.label).toContain("Fayette");
    expect(parcelSource({ ...project, state: "Ohio" }, [38.02, -84.5])).toBeUndefined();
    expect(parcelSource(project, [39, -84.5])).toBeUndefined();
    const query = new URL(parcelQuery(parcelSource(project, [38.02, -84.5])!, -84.6, 38, -84.4, 38.2));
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
      readReview('<script type="application/json" id="data">' + JSON.stringify({ maps }) + "</script>"),
    ).toEqual({ maps: [sheet], hasTerrain: false });
    expect(() => readReview("<script>bad()</script>")).toThrow();
  });

  it("uses state-specific sources with bounded and anonymous map requests", () => {
    const tx = parcelSource({ ...project, state: "Texas", countyFips: "48453" }, [30.27, -97.74])!;
    expect(tx.format).toBe("image");
    const request = new URL(parcelImage(tx, [10, 20, 30, 40], 600, 400));
    expect(request.hostname).toBe("feature.geographic.texas.gov");
    expect(request.searchParams.get("bboxSR")).toBe("3857");
    expect(request.searchParams.get("size")).toBe("600,400");
    const fl = parcelSource({ ...project, state: "FL", countyFips: "12095" }, [28.5, -81.4])!;
    expect(fl.format).toBe("geojson");
    expect(fl.label).toContain("Florida");
    expect(parcelSource({ ...project, state: "FL", countyFips: "42091" }, [28.5, -81.4])).toBeUndefined();
    expect(parcelSource({ ...project, state: "TX" }, [40, -75])).toBeUndefined();
    expect(parcelSource({ ...project, state: "Ohio", countyFips: "21067" }, [38.02, -84.5])).toBeUndefined();
  });

  it("flags mismatched state and county without substituting a location", () => {
    const wrong = { ...project, state: "Florida", countyFips: "42091" };
    expect(countyConflict(wrong)).toBe("Pennsylvania");
    expect(countyConflict({ ...wrong, state: "PA" })).toBeUndefined();
    expect(countyConflict({ ...wrong, countyFips: "" })).toBeUndefined();
    expect(renderToStaticMarkup(createElement(ProjectMap, { project: wrong }))).toContain("Pennsylvania");
  });

  it("only advertises terrain with a valid surface", () => {
    const parse = (surface: unknown) =>
      readReview(
        '<script type="application/json" id="data">' + JSON.stringify({ maps: [], surface }) + "</script>",
      ).hasTerrain;
    const points = [
      [1, 2, 3],
      [2, 4, 5],
      [1, 1, 1],
    ];
    expect(parse({ points, tri: [[0, 1, 2]] })).toBe(true);
    for (const bad of [
      null,
      {},
      { points, tri: [] },
      { points, tri: [[0, 1, 4]] },
      { points, tri: [[1, 1, 2]] },
    ])
      expect(parse(bad)).toBe(false);
  });

  it("groups close labels without hiding any or changing the PDF positions", () => {
    const pins: [number, number][] = [
      [0, 0],
      [0.01, 0.01],
      [1, 1],
      [0.5, 0.5],
      [1, 1],
      [0.91, 0.87],
    ];
    const refs = pins.map((pin) => ({ pin, topic: "Access", image: "", label: "" }));
    for (const width of [200, 281, 640, 1024, 1800]) {
      const height = width / 2;
      const groups = pinGroups(refs, width, height);
      expect(groups.flatMap((g) => g.ids).sort()).toEqual([0, 1, 2, 3, 4, 5]);
      for (const g of groups) {
        expect(g.x >= 22 && g.x <= width - 22 && g.y >= 22 && g.y <= height - 22).toBe(true);
        for (const other of groups)
          if (g !== other)
            expect(Math.max(Math.abs(g.x - other.x), Math.abs(g.y - other.y))).toBeGreaterThanOrEqual(52);
      }
    }
    expect(refs[0].pin).toEqual([0, 0]);
  });
});
