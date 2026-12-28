import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { registerSwpppDraftRoutes } from "../swpppDraftRoutes.js";
import { LINES, order, swpppTemplate } from "./helpers/swpppTemplate.js";

let server, base, templates, projects;
const pool = { query: vi.fn(async (sql, values) => {
  if (sql.startsWith("INSERT INTO swppp_templates")) { templates.push({ name: values[0], file: values[1], uploaded_at: "2026-12-23T00:00:00.000Z" }); return { rows: [templates.at(-1)] }; }
  if (sql.includes("FROM swppp_templates")) return { rows: templates.slice(-1) };
  if (sql.includes("FROM projects")) return { rows: projects.filter((item) => item.id === values[0]).map((data) => ({ data })) };
  throw new Error(`Unexpected query: ${sql}`);
}) };

beforeAll(async () => {
  const app = express();
  registerSwpppDraftRoutes(app, { pool });
  await new Promise((ready) => { server = app.listen(0, "127.0.0.1", ready); });
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => new Promise((done) => server.close(done)));
beforeEach(() => { templates = []; projects = [order(), order({ id: "2", state: "Ohio" }), order({ id: "3", isIndustrial: true })]; pool.query.mockClear(); });

const get = async (path) => { const res = await fetch(base + path); return { status: res.status, body: await res.json() }; };
const put = async (file, name = "Base 2026.docm") => { const res = await fetch(`${base}/api/swppp-templates/texas?name=${encodeURIComponent(name)}`, { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: file }); return { status: res.status, body: await res.json() }; };

describe("SWPPP draft routes", () => {
  it("stays off until a base file is added, then returns a Word file and writes nothing", async () => {
    expect((await get("/api/swppp-templates/texas")).body).toEqual({ ready: false });
    expect((await get("/api/projects/1/swppp-draft")).status).toBe(409);
    expect((await put(swpppTemplate())).body).toEqual({ ready: true, name: "Base 2026.docm", uploadedAt: "2026-12-23T00:00:00.000Z" });
    pool.query.mockClear();
    const { status, body } = await get("/api/projects/1/swppp-draft");
    expect(status).toBe(200);
    expect(body.name).toBe("Sample Clinic SWPPP_Draft.docm");
    expect(body.checks).toContain("Soils");
    expect(Buffer.from(body.file, "base64").subarray(0, 2).toString()).toBe("PK");
    expect(pool.query.mock.calls.every(([sql]) => sql.startsWith("SELECT"))).toBe(true);
  });

  it("is only for Texas construction orders that exist", async () => {
    await put(swpppTemplate());
    expect([(await get("/api/projects/2/swppp-draft")).status, (await get("/api/projects/3/swppp-draft")).status, (await get("/api/projects/9/swppp-draft")).status]).toEqual([409, 409, 404]);
  });

  it("leaves orders from before December 23, 2026 alone", async () => {
    await put(swpppTemplate());
    projects = [order(), order({ id: "4", createdAt: "2026-12-23T05:59:59.999Z" }), order({ id: "5", createdAt: undefined })];
    expect([(await get("/api/projects/1/swppp-draft")).status, (await get("/api/projects/4/swppp-draft")).status, (await get("/api/projects/5/swppp-draft")).status]).toEqual([200, 409, 409]);
  });

  it("keeps the current base file when a new one is wrong, and says why", async () => {
    await put(swpppTemplate());
    const missing = await put(swpppTemplate(LINES.filter((item) => !item.includes("SoilComposition"))));
    expect(missing).toEqual({ status: 422, body: { error: "This file was not saved. The SWPPP template is missing: SoilComposition." } });
    expect((await put(Buffer.from("hello"))).body.error).toBe("This file was not saved. It is not a Word file this app can read.");
    expect((await put(swpppTemplate(), "base.pdf")).status).toBe(400);
    expect(templates).toHaveLength(1);
  });

  it("reports a failure without details and works without a database", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    pool.query.mockRejectedValueOnce(new Error("secret host refused"));
    expect(await get("/api/projects/1/swppp-draft")).toEqual({ status: 500, body: { error: "The draft could not be made." } });
    log.mockRestore();
    const routes = {}, app = { get: (path, handler) => { routes[path] = handler; }, put: () => {} }, res = { json: vi.fn() };
    registerSwpppDraftRoutes(app, { pool: null });
    await routes["/api/swppp-templates/texas"]({}, res);
    expect(res.json).toHaveBeenCalledWith({ ready: false });
  });
});
