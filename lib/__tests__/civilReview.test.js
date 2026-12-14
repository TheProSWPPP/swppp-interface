import { it, expect, vi, afterEach, beforeEach } from "vitest";
import { mkdtemp, writeFile, readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  civilReviewQueue,
  planLink,
  registerCivilReview,
} from "../civilReview.js";

let dir, root, source, order, build, load, queue, now;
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
const options = () => ({ root, load, build, clock: () => now });
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "review-"));
  now = 1800000000000;
  root = join(dir, "root");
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
  expect(await readdir(root)).toEqual([]);
  expect(load).not.toHaveBeenCalled();
  expect(build).not.toHaveBeenCalled();
});
it("handles late uploads, retries, restarts and repeated enrollment without editing order or PDF", async () => {
  await queue.enroll(order);
  await queue.tick();
  expect(await queue.status("new")).toEqual({ state: "waiting" });
  await queue.capture("new", source);
  await Promise.all([queue.tick(), queue.tick()]);
  const a = await queue.status("new");
  expect(a.state).toBe("ready");
  expect(build.mock.calls[0][0].order).not.toHaveProperty("staff");
  order = { ...order, folderLink: "generated folder" };
  queue = civilReviewQueue(options());
  await queue.enroll(order);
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
  await queue.enroll(order);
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
  await queue.enroll(order);
  expect(await queue.status("new")).toBeNull();
  order = null;
  expect(await queue.status("new")).toBeNull();
});
it("keeps the newest simultaneous upload and ignores an old link", async () => {
  const newer = join(dir, "next.pdf");
  await writeFile(newer, "%PDF-1.6 next");
  await queue.enroll(order);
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
  await queue.enroll(order);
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
    folderLink: "https://www.dropbox.com/home" + encodeURI(folder),
  };
  const bridge = {
    configured: () => true,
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
  await queue.enroll(order);
  await queue.tick();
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
  await queue.enroll(order);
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
it("starts disabled, refuses public storage and only selects live orders", async () => {
  const app = { get: vi.fn(), post: vi.fn() };
  const pool = { query: vi.fn(async () => ({ rows: [{ data: order }] })) };
  expect(registerCivilReview(app, { pool, env: {} })).toBeNull();
  expect(
    registerCivilReview(app, {
      pool,
      env: {
        CIVIL_REVIEW_ENABLED: "true",
        CIVIL_REVIEW_DIR: join(process.cwd(), "dist", "unsafe"),
      },
    }),
  ).toBeNull();
  const hooks = registerCivilReview(app, {
    pool,
    env: { CIVIL_REVIEW_ENABLED: "true", CIVIL_REVIEW_DIR: root },
  });
  try {
    await hooks.enroll(order);
    await hooks.capture(order.id, source);
    expect(pool.query).toHaveBeenCalled();
    for (const [sql, params] of pool.query.mock.calls) {
      expect(sql).toBe(
        "SELECT data FROM projects WHERE id = $1 AND archived = FALSE",
      );
      expect(params).toEqual(["new"]);
    }
  } finally {
    hooks.stop();
  }
});
it("takes a review-only PDF for a waiting enrollment without replacing a ready report", async () => {
  const body = [Buffer.from(contents)];
  expect(await queue.supply("new", body)).toBe(false);
  await queue.enroll(order);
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
