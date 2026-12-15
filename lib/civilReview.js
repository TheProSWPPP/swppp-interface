import {
  civilBucket,
  civilStore,
  insertWithCivilReview,
} from "./civilReviewStorage.js";
import { tmpdir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createReadStream, constants } from "node:fs";
import {
  chown,
  copyFile,
  mkdtemp,
  rm,
  writeFile,
  lstat,
} from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  classifyDropboxFile,
  resolveProjectFolder,
} from "./projectDocuments.js";

const exec = promisify(execFile);
const digest = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const engine = fileURLToPath(
  new URL("../tools/civil-review/report.py", import.meta.url),
);
const limit = 300 * 1024 * 1024;
const identity = (p) => digest([String(p.id), p.createdAt]);
const locator = (p, fromFolder = false) =>
  digest([p.civilDrawingsLink || "", fromFolder ? p.folderLink || "" : null]);
const fields = (p) =>
  Object.fromEntries(
    [
      "projectName",
      "projectAddress",
      "landDisturbanceArea",
      "projectDescription",
      "sequenceActivities",
    ].map((k) => [k, p[k] ?? null]),
  );
const revision = (p, source) =>
  digest([1, identity(p), source.locator, source.pdf, fields(p)]);
const safe = async (task) => {
  try {
    return await task();
  } catch {
    console.warn("[civil review] Separate review unavailable.");
    return null;
  }
};
async function fingerprint(file) {
  const h = createHash("sha256");
  let size = 0;
  for await (const chunk of createReadStream(file)) {
    if (!size && chunk.subarray(0, 5).toString() !== "%PDF-")
      throw Error("Invalid PDF");
    size += chunk.length;
    if (size > limit) throw Error("Large PDF");
    h.update(chunk);
  }
  if (!size) throw Error("Empty PDF");
  return h.digest("hex");
}
async function render({ order, pdf, output, python }) {
  const args = [engine, pdf, output];
  const dropRoot = process.platform === "linux" && process.getuid?.() === 0;
  if (dropRoot) {
    await chown(pdf, 65534, 65534);
    await chown(dirname(pdf), 65534, 65534);
  }
  const run = exec(python, args, {
    ...(dropRoot ? { uid: 65534, gid: 65534 } : {}),
    cwd: dirname(pdf),
    timeout: 240000,
    killSignal: "SIGKILL",
    maxBuffer: 65536,
    env: {
      PATH: process.env.PATH,
      LANG: "C.UTF-8",
      PYTHONPATH: join(dirname(engine), "vendor"),
      PYTHONDONTWRITEBYTECODE: "1",
      OPENBLAS_NUM_THREADS: "1",
      OMP_NUM_THREADS: "1",
    },
  });
  run.child.stdin.on("error", () => {});
  run.child.stdin.end(JSON.stringify(order));
  await run;
}
export function planLink(raw) {
  try {
    const url = new URL(raw);
    if (
      url.protocol !== "https:" ||
      url.port ||
      url.username ||
      url.password ||
      !["www.dropbox.com", "dropbox.com"].includes(url.hostname) ||
      !/^\/(scl\/fi|s)\/[^/]+\/[^/]+\.pdf$/i.test(url.pathname)
    )
      return null;
    url.searchParams.set("dl", "1");
    return url;
  } catch {
    return null;
  }
}
async function saveStream(file, body) {
  async function* bounded() {
    let bytes = 0;
    for await (const chunk of body) {
      bytes += chunk.length;
      if (bytes > limit) throw Error("Large PDF");
      yield chunk;
    }
  }
  await writeFile(file, bounded(), { mode: 0o600, flag: "wx" });
}
async function download(url, file) {
  const signal = AbortSignal.timeout(90000);
  for (let i = 0; i < 6; i++) {
    if (
      url.protocol !== "https:" ||
      url.port ||
      url.username ||
      url.password ||
      !/(^|\.)(dropbox\.com|dropboxusercontent\.com)$/.test(url.hostname)
    )
      throw Error("Unsupported host");
    const r = await fetch(url, { method: "GET", redirect: "manual", signal });
    if (r.status >= 300 && r.status < 400 && r.headers.has("location")) {
      await r.body?.cancel();
      url = new URL(r.headers.get("location"), url);
      continue;
    }
    if (!r.ok || !r.body || Number(r.headers.get("content-length")) > limit) {
      await r.body?.cancel();
      throw Error("Unavailable");
    }
    await saveStream(file, r.body);
    return;
  }
  throw Error("Too many redirects");
}

export function civilReviewQueue({
  store,
  python = "python3",
  bridge,
  build = render,
  clock = Date.now,
}) {
  const { objects } = store;
  let running = false,
    sequence = 0;
  // Assign order at request start, before any async copy or fetch.
  function nextToken() {
    sequence = Math.max(sequence + 1, clock());
    return String(sequence).padStart(13, "0") + "-" + randomUUID();
  }
  const attempts = new Map(),
    pending = new Set();
  async function current(id) {
    const row = await store.get(String(id));
    if (!row || String(row.p?.id) !== String(id)) return null;
    const { p, plan } = row;
    const source =
      plan && plan.locator === locator(p, plan.fromFolder) ? plan : null;
    const rev = source ? revision(p, source) : null;
    const at = identity(p);
    return {
      ...row,
      at,
      source,
      rev,
      key: digest([at, locator(p, true), fields(p), rev]),
      report: rev && at + "/" + rev + ".html",
      complete: !!rev && row.ready === rev,
    };
  }
  async function acquire(
    ctx,
    write,
    { token = nextToken(), manual = false, fromFolder = false } = {},
  ) {
    const { at, p } = ctx;
    const dir = await mkdtemp(join(tmpdir(), "civil-upload-"));
    const tmp = join(dir, "input.pdf");
    try {
      await write(tmp);
      const pdf = await fingerprint(tmp);
      const plan = { token, pdf, locator: locator(p, fromFolder), fromFolder };
      await objects.put(at + "/" + pdf + ".pdf", tmp);
      for (let i = 0; i < 3; i++) {
        const now = await current(p.id);
        if (
          !now ||
          now.at !== at ||
          locator(now.p, fromFolder) !== plan.locator ||
          (!manual && now.source) ||
          now.plan?.token >= token
        )
          return false;
        if (await store.record(p.id, now.stamp, plan)) {
          attempts.delete(at);
          return true;
        }
      }
      throw Error("Order changed during upload");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  async function capture(id, file, sourceLink) {
    const token = nextToken();
    const ctx = await current(id);
    if (!ctx || (sourceLink && sourceLink !== ctx.p.civilDrawingsLink)) return;
    return acquire(ctx, (tmp) => copyFile(file, tmp, constants.COPYFILE_EXCL), {
      token,
      manual: true,
    });
  }
  // Staff can supply a missing plan without invoking the order-editing analysis flow.
  async function supply(id, body) {
    const token = nextToken();
    const ctx = await current(id);
    if (!ctx || ctx.complete) return false;
    return acquire(ctx, (tmp) => saveStream(tmp, body), {
      token,
      manual: true,
    });
  }
  async function locate(ctx) {
    const url = planLink(ctx.p.civilDrawingsLink);
    if (url) return acquire(ctx, (tmp) => download(url, tmp));
    const token = nextToken();
    if (!bridge?.configured() || !ctx.p.folderLink) return;
    const path = await bridge.resolvePlanFolder(ctx.p);
    if (!path) return;
    const files = (await bridge.listFolder(path)).filter(
      (f) =>
        f.tag === "file" &&
        typeof f.name === "string" &&
        !/[\\/]/.test(f.name) &&
        classifyDropboxFile(f.name.replaceAll("_", " ")) === "other" &&
        /\b(civil|grading|drawings?|plan set|site plan)\b/i.test(
          f.name.replaceAll("_", " "),
        ),
    );
    if (files.length !== 1) return;
    const [f] = files;
    if (
      !f.rev ||
      !f.pathDisplay ||
      f.pathDisplay !== path + "/" + f.name ||
      !f.size ||
      f.size > 20 * 1024 * 1024
    )
      return;
    await acquire(
      ctx,
      async (tmp) => {
        const { file, buffer } = await bridge.downloadPdf(f.pathDisplay, {
          expectedRev: f.rev,
        });
        if (
          file?.rev !== f.rev || (f.id && file.id !== f.id) ||
          (file.pathDisplay && file.pathDisplay !== f.pathDisplay)
        )
          throw Error("Dropbox file changed");
        await writeFile(tmp, buffer, { flag: "wx", mode: 0o600 });
      },
      { token, fromFolder: true },
    );
  }
  async function run(id) {
    let ctx = await current(id);
    if (!ctx) return;
    const key = ctx.at;
    if (ctx.complete)
      return store.finish(id, ctx.stamp, ctx.source.token, ctx.rev);
    const prev = attempts.get(ctx.at);
    if (prev?.key === ctx.key && prev.next > clock()) return;
    if (pending.has(ctx.at)) return;
    pending.add(ctx.at);
    try {
      if (!ctx.source) {
        await locate(ctx);
        ctx = await current(id);
        if (!ctx) return;
        if (!ctx.source) {
          attempts.set(ctx.at, { key: ctx.key, next: clock() + 900000 });
          return;
        }
      }
      if (ctx.complete) return;
      const dir = await mkdtemp(join(tmpdir(), "civil-render-"));
      const pdf = join(dir, "plan.pdf"),
        output = join(dir, "report.html");
      try {
        await saveStream(
          pdf,
          await objects.read(ctx.at + "/" + ctx.source.pdf + ".pdf"),
        );
        if ((await fingerprint(pdf)) !== ctx.source.pdf)
          throw Error("Changed input");
        await build({ order: fields(ctx.p), pdf, output, python });
        const latest = await current(id);
        if (!latest || latest.rev !== ctx.rev) return;
        const file = await lstat(output);
        if (
          !file.isFile() ||
          file.nlink !== 1 ||
          !file.size ||
          file.size > 32 * 1024 * 1024
        )
          throw Error("Invalid report");
        await objects.put(ctx.report, output);
        await store.finish(id, latest.stamp, latest.source.token, ctx.rev);
        attempts.delete(ctx.at);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    } catch {
      console.warn("[civil review] Review pending retry.");
      if (ctx)
        attempts.set(ctx.at, {
          key: ctx.key,
          next: clock() + 900000,
          error: true,
        });
    } finally {
      pending.delete(key);
    }
  }
  async function tick() {
    if (running) return;
    running = true;
    try {
      for (const id of await store.list()) await safe(() => run(id));
    } finally {
      running = false;
    }
  }
  async function status(id, version) {
    const ctx = await current(id);
    if (!ctx) return null;
    if (ctx.complete) {
      if (!version) return { state: "ready", version: ctx.rev };
      if (ctx.rev !== version) return null;
      const chunks = [];
      let bytes = 0;
      for await (const chunk of await objects.read(ctx.report)) {
        bytes += chunk.length;
        if (bytes > 32 * 1024 * 1024) throw Error("Oversized report");
        chunks.push(chunk);
      }
      const html = Buffer.concat(chunks).toString("utf8");
      if ((await current(id))?.rev !== version) return null;
      return { html };
    }
    if (version) return null;
    const last = attempts.get(ctx.at);
    return {
      state:
        last?.key === ctx.key && last.error
          ? "retry"
          : ctx.source || pending.has(ctx.at)
            ? "processing"
            : "waiting",
    };
  }
  // Only release the exact source of a completed, current review. Check
  // again after the object read so a replacement cannot race the request.
  async function original(id, version, send) {
    const ctx = await current(id);
    if (!ctx?.complete || ctx.rev !== version) return false;
    const dir = await mkdtemp(join(tmpdir(), "civil-preview-"));
    const path = join(dir, "source.pdf");
    try {
      await writeFile(path, await objects.read(ctx.at + "/" + ctx.source.pdf + ".pdf"), { flag: "wx" });
      if ((await fingerprint(path)) !== ctx.source.pdf) throw Error("Source changed");
      const latest = await current(id);
      if (!latest?.complete || latest.rev !== version) return false;
      await send(path);
      return true;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  return { capture, supply, tick, status, original };
}

export function registerCivilReview(
  app,
  { pool, bridge, env = process.env, objects },
) {
  const enabled = env.CIVIL_REVIEW_ENABLED === "true" && pool;
  const q = enabled
    ? civilReviewQueue({
        store: civilStore(pool, objects ?? civilBucket(env)),
        python: env.CIVIL_REVIEW_PYTHON || "python3",
        bridge: bridge && {
          ...bridge,
          async resolvePlanFolder(project) {
            const match = await resolveProjectFolder(pool, bridge, project.id, {
              forPlans: true, expectedLink: project.folderLink,
            });
            return match?.folderPath;
          },
        },
      })
    : null;
  app.get("/api/projects/:id/civil-review/source", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    res.set("X-Content-Type-Options", "nosniff");
    res.set("Content-Security-Policy", "sandbox; default-src 'none'");
    const { version } = req.query;
    if (typeof version !== "string" || !/^[a-f0-9]{64}$/.test(version)) return res.sendStatus(400);
    try {
      const sent = q && await q.original(req.params.id, version, path => new Promise((resolve,reject) => {
        res.type("application/pdf").set("Content-Disposition", 'attachment; filename="drawing.pdf"');
        res.sendFile(path, { cacheControl:false, acceptRanges:false }, err => err ? reject(err) : resolve());
      }));
      if (!sent) res.sendStatus(404);
    } catch {
      if (!res.headersSent) res.sendStatus(503);
      else res.destroy();
    }
  });
  app.get("/api/projects/:id/civil-review", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    const version = req.query.version;
    if (version !== undefined && !/^[a-f0-9]{64}$/.test(String(version)))
      return res.sendStatus(400);
    // Distinguish an unavailable status service from a confirmed absent review.
    let result;
    try {
      result = q && (await q.status(req.params.id, version));
    } catch {
      return res.sendStatus(503);
    }
    if (!result) return version ? res.sendStatus(404) : res.status(204).end();
    if (!version) return res.json(result);
    if (req.query.boundary === "1") {
      const data = result.html.match(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/);
      try {
        return res.json({ boundary: data && JSON.parse(data[1]).boundary || null });
      } catch {
        return res.sendStatus(503);
      }
    }
    res.set(
      "Content-Security-Policy",
      "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
    );
    res.set("Referrer-Policy", "no-referrer");
    res.type("html").send(result.html);
  });
  if (!q) return null;
  app.post("/api/projects/:id/civil-review/plan", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (
      req.get("X-Civil-Review") !== "plan" ||
      (req.get("Sec-Fetch-Site") && req.get("Sec-Fetch-Site") !== "same-origin")
    )
      return res.sendStatus(403);
    if (!req.is("application/pdf")) return res.sendStatus(415);
    if (Number(req.get("Content-Length")) > limit) return res.sendStatus(413);
    const saved = await safe(() => q.supply(req.params.id, req));
    return res.sendStatus(saved ? 202 : saved === null ? 422 : 409);
  });
  const timer = setInterval(() => safe(q.tick), 60000);
  timer.unref();
  return {
    insertSql: insertWithCivilReview,
    capture: (...args) => safe(() => q.capture(...args)),
    stop: () => clearInterval(timer),
  };
}
