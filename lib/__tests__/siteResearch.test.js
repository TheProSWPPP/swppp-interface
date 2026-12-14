import { it, expect, vi, afterEach } from "vitest";
import {
  wetlandsView,
  registerSiteResearch,
  screenPoint,
  compareAddress,
  researchPoint,
} from "../siteResearch.js";
const project = Object.freeze({
  id: "order-12345",
  latitude: "38.02",
  longitude: "84.50 W",
  projectName: "PRIVATE",
  planAnalysisRaw: {
    siteAddress: "100 Main Drive, Lexington, KY",
    evidence: { siteAddress: { verified: "text", quote: "100 Main Drive" } },
  },
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it("only allows usable geographic coordinates", () => {
  expect(researchPoint(project)).toEqual([38.02, -84.5]);
  for (const longitude of ["+84W", "84E", "-84N", "-85text", null, "0"])
    expect(researchPoint({ ...project, longitude })).toBeUndefined();
});
it("distinguishes no result, a provider failure and unavailable coverage", async () => {
  const fetch = vi.fn(async (url) =>
    url.includes("Wetlands") ? new Response("", { status: 503 }) : Response.json({ features: [] }),
  );
  vi.stubGlobal("fetch", fetch);
  expect((await screenPoint([30, -97])).results).toEqual({ soil: [], flood: [], wetlands: false, ms4: null });
  expect(fetch).toHaveBeenCalledTimes(3);
  for (const [url, opts] of fetch.mock.calls) {
    expect(url).not.toContain("PRIVATE");
    expect(url).not.toContain("order-");
    expect(opts.credentials).toBe("omit");
    expect(opts.redirect).toBe("error");
  }
});
it("requires a supported address and unambiguous parcels", async () => {
  const fetch = vi.fn(async (url) =>
    Response.json({
      features: url.includes("Address_Point")
        ? [{ geometry: { coordinates: [-84.51, 38.01] }, properties: { ADDRESS: "100 MAIN DR" } }]
        : [{ properties: { OBJECTID: 44 } }],
    }),
  );
  vi.stubGlobal("fetch", fetch);
  const point = researchPoint(project);
  expect(
    await compareAddress(
      { ...project, planAnalysisRaw: { siteAddress: "100 Main Drive, Lexington, KY" } },
      point,
    ),
  ).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  expect(await compareAddress(project, point)).toMatchObject({ point: [38.01, -84.51], same: true });
});
it("warms a read-only cache for new enrollments without sending order content", async () => {
  vi.useFakeTimers();
  const fetch = vi.fn(async () => Response.json({ features: [] }));
  vi.stubGlobal("fetch", fetch);
  const app = { get: vi.fn() };
  const pool = {
    query: vi.fn(async (sql) => ({ rows: sql.includes("enrolled_at") ? [project] : [{ data: project }] })),
  };
  const stop = registerSiteResearch(app, pool, { automatic: true });
  try {
    await vi.advanceTimersByTimeAsync(61000);
    expect(fetch).toHaveBeenCalledTimes(4);
    const res = { set: vi.fn(), json: vi.fn(), sendStatus: vi.fn() };
    await app.get.mock.calls[0][1]({ params: { id: project.id }, query: {} }, res);
    expect(res.json).toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(pool.query.mock.calls.every(([sql]) => /^SELECT /.test(sql))).toBe(true);
  } finally {
    stop();
  }
});

it("restricts the wetland overlay to public data in a bounded viewport", async () => {
  const fetch = vi.fn(async () => Response.json({ features: [] }));
  vi.stubGlobal("fetch", fetch);
  for (const extent of ["-90,25,-80,32", "bad", "-84,38,-84,38", "-84,38,-83.9,38.01&outFields=*"]) {
    expect(await wetlandsView(extent)).toBeNull();
  }
  expect(fetch).not.toHaveBeenCalled();
  expect(await wetlandsView("-84.51,38.02,-84.49,38.04")).toEqual({
    type: "FeatureCollection",
    features: [],
  });
  expect(new URL(fetch.mock.calls[0][0]).hostname).toBe("fwspublicservices.wim.usgs.gov");
});
