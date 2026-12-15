import { it, expect, vi, afterEach, beforeEach } from "vitest";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  civilReviewQueue,
  planLink,
  registerCivilReview,
} from "../civilReview.js";

let dir, store, enroll, source, order, build, load, queue, now;
const contents = "%PDF-1.6 original";
const direct = "https://www.dropbox.com/scl/fi/ab/plan.pdf?rlkey=x&dl=0";
const folder = "/Working Customer SWPPP/Site";
const file = {
  tag: "file",
  name: "Site_Civil.pdf",
  rev: "r1",
  size: 20,
  pathDisplay: folder + "/Site_Civil.pdf",
};
const options = () => ({ store, build, clock: () => now });
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "review-"));
  now = 1800000000000;

  source = join(dir, "plan.pdf");
  await writeFile(source, contents, { flag: "wx" });
  order = Object.freeze({
    id: "new",
    createdAt: "2026-01-01",
    projectAddress: "A",
    projectName: "Site",
    staff: "private",
  });
  load = vi.fn(async (id) => (id === order?.id ? order : null));
  build = vi.fn(async ({ order, pdf, output }) =>
    writeFile(
      output,
      order.projectAddress + " " + (await readFile(pdf, "utf8")),
      { flag: "wx" },
    ),
  );
  const blobs = new Map();
  let created, plan, ready;
  enroll = (p) => {
    created ??= p.createdAt;
  };
  store = {
    async get(id) {
      if (!created) return;
      const p = await load(id);
      if (p?.createdAt === created) return { p, plan, ready, stamp: "1" };
    },
    async list() {
      return created ? ["new"] : [];
    },
    async record(id, stamp, next) {
      if (plan?.token >= next.token) return false;
      plan = next;
      return true;
    },
    async finish(id, stamp, token, v) {
      ready = v;
    },
    objects: {
      async put(k, f) {
        if (!blobs.has(k)) blobs.set(k, await readFile(f));
      },
      async read(k) {
        return [blobs.get(k)];
      },
    },
  };
  queue = civilReviewQueue(options());
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(dir, { recursive: true, force: true });
});

it("never loads or enrolls an existing project from an upload, read or tick", async () => {
  await queue.capture("new", source);
  await queue.tick();
  expect(await queue.status("new")).toBeNull();
  expect(await store.list()).toEqual([]);
  expect(load).not.toHaveBeenCalled();
  expect(build).not.toHaveBeenCalled();
});
it("handles late uploads, retries, restarts and repeated enrollment without editing order or PDF", async () => {
  enroll(order);
  await queue.tick();
  expect(await queue.status("new")).toEqual({ state: "waiting" });
  await queue.capture("new", source);
  await Promise.all([queue.tick(), queue.tick()]);
  const a = await queue.status("new");
  expect(a.state).toBe("ready");
  expect(build.mock.calls[0][0].order).not.toHaveProperty("staff");
  order = { ...order, folderLink: "generated folder" };
  queue = civilReviewQueue(options());
  enroll(order);
  await queue.capture("new", source);
  await queue.tick();
  expect(await queue.status("new")).toEqual(a);
  expect(await queue.status("new", a.version)).toEqual({
    html: "A " + contents,
  });
  expect(build).toHaveBeenCalledTimes(1);
  expect(await readFile(source, "utf8")).toBe(contents);
});
it("discards in-flight stale builds and refuses superseded, archived and reused IDs", async () => {
  enroll(order);
  await queue.capture("new", source);
  build.mockImplementationOnce(async ({ output }) => {
    await writeFile(output, "stale");
    order = { ...order, projectAddress: "B" };
  });
  await queue.tick();
  expect((await queue.status("new")).state).toBe("processing");
  await queue.tick();
  const a = await queue.status("new");
  expect((await queue.status("new", a.version)).html).toBe("B " + contents);
  order = { ...order, sequenceActivities: "staff edit" };
  expect(await queue.status("new", a.version)).toBeNull();
  await queue.tick();
  const b = await queue.status("new");
  expect(b.version).not.toBe(a.version);
  expect(await queue.status("new", a.version)).toBeNull();
  load.mockResolvedValueOnce(order).mockResolvedValueOnce(null);
  expect(await queue.status("new", b.version)).toBeNull();
  order = { ...order, createdAt: "different" };
  enroll(order);
  expect(await queue.status("new")).toBeNull();
  order = null;
  expect(await queue.status("new")).toBeNull();
});
it("keeps the newest simultaneous upload and ignores an old link", async () => {
  const newer = join(dir, "next.pdf");
  await writeFile(newer, "%PDF-1.6 next");
  enroll(order);
  await Promise.all([
    queue.capture("new", source),
    queue.capture("new", newer),
  ]);
  await queue.capture("new", source, direct);
  await queue.tick();
  const a = await queue.status("new");
  expect((await queue.status("new", a.version)).html).toBe("A %PDF-1.6 next");
  order = { ...order, civilDrawingsLink: direct };
  expect(await queue.status("new", a.version)).toBeNull();
});
it("backs off a broken worker and retries without order writes", async () => {
  enroll(order);
  await queue.capture("new", source);
  build.mockRejectedValueOnce(Error("offline"));
  await queue.tick();
  await queue.tick();
  expect(await queue.status("new")).toEqual({ state: "retry" });
  expect(build).toHaveBeenCalledTimes(1);
  now += 900000;
  await queue.tick();
  expect((await queue.status("new")).state).toBe("ready");
});
it("downloads only an unambiguous civil plan and checks Dropbox revision", async () => {
  order = {
    ...order,
    folderLink: "https://www.dropbox.com/home/Working%20Customer%20SWPPP/Old",
  };
  const bridge = {
    configured: () => true,
    resolvePlanFolder: vi.fn(async () => folder),
    listFolder: vi
      .fn()
      .mockResolvedValueOnce([file, { ...file, name: "Grading.pdf" }])
      .mockResolvedValue([file, { ...file, name: "SWPPP_Plan_Set.pdf" }]),
    downloadPdf: vi
      .fn()
      .mockResolvedValueOnce({
        file: { ...file, rev: "changed" },
        buffer: Buffer.from(contents),
      })
      .mockResolvedValue({ file, buffer: Buffer.from(contents) }),
  };
  queue = civilReviewQueue({ ...options(), bridge });
  enroll(order);
  await queue.tick();
  expect(bridge.listFolder).toHaveBeenCalledWith(folder);
  expect(bridge.downloadPdf).not.toHaveBeenCalled();
  now += 900000;
  await queue.tick();
  expect(build).not.toHaveBeenCalled();
  now += 900000;
  await queue.tick();
  expect(bridge.downloadPdf).toHaveBeenCalledWith(file.pathDisplay, {
    expectedRev: "r1",
  });
  expect((await queue.status("new")).state).toBe("ready");
  order = { ...order, folderLink: "other" };
  expect((await queue.status("new")).state).toBe("waiting");
});
it("only follows supported Dropbox sources and never follows an external redirect", async () => {
  expect(planLink(direct).searchParams.get("dl")).toBe("1");
  for (const bad of [
    "https://example.org/a.pdf",
    "https://www.dropbox.com.evil.example/s/a/b.pdf",
    "https://www.dropbox.com/scl/fo/key/folder",
    "http://www.dropbox.com/s/a/b.pdf",
  ])
    expect(planLink(bad)).toBeNull();
  order = { ...order, civilDrawingsLink: direct };
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.redirect("https://example.org/blocked"))
    .mockResolvedValueOnce(new Response(contents));
  vi.stubGlobal("fetch", fetch);
  enroll(order);
  await queue.tick();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(await queue.status("new")).toEqual({ state: "retry" });
  now += 900000;
  await queue.tick();
  expect((await queue.status("new")).state).toBe("ready");
  expect(fetch.mock.calls.every(([, opts]) => opts.method === "GET")).toBe(
    true,
  );
});
it("starts disabled and refuses missing private storage", async () => {
  const app = { get: vi.fn(), post: vi.fn() };
  const pool = { query: vi.fn() };
  expect(registerCivilReview(app, { pool, env: {} })).toBeNull();
  expect(() =>
    registerCivilReview(app, { pool, env: { CIVIL_REVIEW_ENABLED: "true" } }),
  ).toThrow("bucket settings missing");
  expect(pool.query).not.toHaveBeenCalled();
});
it("never marks a failed bucket write as captured", async () => {
  enroll(order);
  store.objects.put = vi.fn().mockRejectedValue(Error("bucket offline"));
  await expect(queue.capture("new", source)).rejects.toThrow("bucket offline");
  expect(await queue.status("new")).toEqual({ state: "waiting" });
});
it("takes a review-only PDF for a waiting enrollment without replacing a ready report", async () => {
  const body = [Buffer.from(contents)];
  expect(await queue.supply("new", body)).toBe(false);
  enroll(order);
  await expect(queue.supply("new", [Buffer.from("not pdf")])).rejects.toThrow(
    "Invalid PDF",
  );
  expect(await queue.supply("new", body)).toBe(true);
  await queue.tick();
  const previous = await queue.status("new");
  expect(previous.state).toBe("ready");
  expect(await queue.supply("new", [Buffer.from("%PDF-1.6 another")])).toBe(
    false,
  );
  expect(await queue.status("new")).toEqual(previous);
});

it("returns a temporary failure when the review status cannot be checked", async () => {
  const app = { get: vi.fn(), post: vi.fn() };
  const pool = { query: vi.fn().mockRejectedValue(Error("offline")) };
  const service = registerCivilReview(app, {
    pool,
    objects: {},
    env: { CIVIL_REVIEW_ENABLED: "true" },
  });
  try {
    const handler = app.get.mock.calls.find(([path])=>path.endsWith("/civil-review"))[1];
    const res = { set: vi.fn(), sendStatus: vi.fn() };
    await handler({ query: {}, params: { id: "new" } }, res);
    expect(res.sendStatus).toHaveBeenCalledWith(503);
  } finally {
    service.stop();
  }
});

it("serves only the current verified PDF and removes the temporary copy",async()=>{
 const send=vi.fn();
 expect(await queue.original("new","a".repeat(64),send)).toBe(false);
 enroll(order);await queue.capture("new",source);await queue.tick();
 const {version}=await queue.status("new");
 let path;
 expect(await queue.original("new",version,async file=>{
   path=file;
   expect(await readFile(file,"utf8")).toBe(contents);
 })).toBe(true);
 await expect(readFile(path)).rejects.toMatchObject({code:"ENOENT"});
 const read=store.objects.read;
 store.objects.read=async key=>{
   order={...order,civilDrawingsLink:direct};
   return read(key);
 };
 expect(await queue.original("new",version,send)).toBe(false);
 expect(send).not.toHaveBeenCalled();
});
