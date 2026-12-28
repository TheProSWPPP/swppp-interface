import { spawn } from "node:child_process";
import { afterEach, expect, it, vi } from "vitest";
import { registerSoilLookup } from "../soilLookup.js";

const square =
  "POLYGON((-97.126718 32.563907, -97.124085 32.563907, -97.124085 32.566127, -97.126718 32.566127, -97.126718 32.563907))";
const table = {
  Table: [
    ["372381", "HuB", "Houston Black-Urban land complex, 1 to 4 percent slopes", "14.9"],
    ["372399", "NauB", "Navo-Urban land complex, 1 to 3 percent slopes", "0.1"],
  ],
};
async function ask(polygon) {
  const app = { post: vi.fn() };
  registerSoilLookup(app);
  const res = { status: vi.fn(() => res), json: vi.fn(() => res) };
  await app.post.mock.calls[0][1]({ body: { polygon } }, res);
  return { status: res.status.mock.calls[0]?.[0] ?? 200, body: res.json.mock.calls[0][0] };
}
afterEach(() => vi.unstubAllGlobals());

it("returns USDA's map units for the sample square", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ id: 13693400 }))
    .mockResolvedValueOnce(Response.json(table));
  vi.stubGlobal("fetch", fetch);
  expect(await ask(square)).toEqual({ status: 200, body: table });
  const [area, units] = fetch.mock.calls.map(([, options]) => Object.fromEntries(options.body));
  expect(area).toEqual({ SERVICE: "aoi", REQUEST: "create", AOICOORDS: square });
  expect(units.query).toContain("SDA_Get_AoiSoilMapunitPolygon_By_AoiId(13693400)");
  expect(units.FORMAT).toBe("JSON");
  for (const [url, options] of fetch.mock.calls) {
    expect(url).toBe("https://sdmdataaccess.sc.egov.usda.gov/Tabular/post.rest");
    expect(options).toMatchObject({ method: "POST", redirect: "error" });
  }
});

it("refuses anything that is not a sample square without asking USDA", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  for (const polygon of [
    undefined,
    "",
    "POLYGON((NaN NaN, NaN NaN, NaN NaN, NaN NaN, NaN NaN))",
    "POLYGON((-97.1 32.5, -97.0 32.5, -97.1 32.5))",
    "POLYGON((1 23 45 67 89 1))",
    square + " OR 1=1",
  ])
    expect((await ask(polygon)).status).toBe(400);
  // A long text must not keep the app busy: every order and page waits behind it.
  const started = performance.now();
  expect((await ask("POLYGON((1 " + "1".repeat(100000))).status).toBe(400);
  expect(performance.now() - started).toBeLessThan(500);
  expect(fetch).not.toHaveBeenCalled();
});

it("reports a USDA failure instead of an empty answer", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  for (const replies of [
    [() => Promise.reject(new Error("timed out"))],
    [() => new Response("", { status: 503 })],
    [() => Response.json({})],
    [
      () => Response.json({ id: 1 }),
      () => Response.json({ Message: "An error has occurred." }, { status: 500 }),
    ],
    [() => new Response("<html>maintenance</html>")],
  ]) {
    const fetch = vi.fn();
    for (const reply of replies) fetch.mockImplementationOnce(async () => reply());
    vi.stubGlobal("fetch", fetch);
    expect(await ask(square)).toEqual({ status: 502, body: { error: "USDA soil lookup unavailable" } });
    expect(fetch).toHaveBeenCalledTimes(replies.length);
  }
});

it("needs the app login", async () => {
  const child = spawn(process.execPath, ["server.js"], {
    env: {
      PATH: process.env.PATH,
      PORT: "5193",
      ADMIN_USERNAME: "fixture-admin",
      ADMIN_PASSWORD: "fixture-password",
    },
  });
  try {
    await new Promise((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error("Local server did not start")), 10000);
      child.stdout.on("data", (chunk) => {
        if (!String(chunk).includes("Server running on port")) return;
        clearTimeout(deadline);
        resolve();
      });
    });
    const send = async (headers) =>
      (
        await fetch("http://127.0.0.1:5193/api/soil-map-units", {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body: "{}",
        })
      ).status;
    expect(await send({})).toBe(401);
    expect(await send({ Authorization: "Bearer fixture" })).toBe(401);
    const login = "Basic " + Buffer.from("fixture-admin:fixture-password").toString("base64");
    expect(await send({ Authorization: login })).toBe(400);
  } finally {
    child.kill();
    await new Promise((resolve) => child.once("exit", resolve));
  }
}, 15000);
