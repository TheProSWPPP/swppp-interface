// The only entry point for enrollment is a successful project INSERT. All later
// work receives a read function; the review process has no order writer.
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  createReadStream,
  constants,
  realpathSync,
  mkdirSync,
  statSync,
} from "node:fs";
import {
  mkdir,
  readFile,
  readdir,
  link,
  unlink,
  writeFile,
  copyFile,
  stat,
  chmod,
} from "node:fs/promises";
import { isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  classifyDropboxFile,
  dropboxFolderPathFromUrl,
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
async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}
async function publish(temp, final) {
  try {
    await link(temp, final);
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  } finally {
    await unlink(temp).catch(() => {});
  }
}
async function put(file, value) {
  const temp = file + "." + randomUUID() + ".tmp";
  await writeFile(temp, JSON.stringify(value), { mode: 0o600, flag: "wx" });
  await publish(temp, file);
}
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
  const run = exec(python, args, {
    timeout: 240000,
    killSignal: "SIGKILL",
    maxBuffer: 65536,
    env: {
      PATH: process.env.PATH,
      LANG: "en_US.UTF-8",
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
  root,
  python = "python3",
  load,
  bridge,
  build = render,
  clock = Date.now,
}) {
  if (!root || !isAbsolute(root) || resolve(root) === "/")
    throw Error("Private review directory required");
  const folder = (id) => join(root, digest(String(id)));
  let running = false,
    sequence = 0;
  // Assign order at request start, before any async copy or fetch.
  function nextToken() {
    sequence = Math.max(sequence + 1, clock());
    return String(sequence).padStart(13, "0") + "-" + randomUUID();
  }
  const attempts = new Map(),
    pending = new Set();
  async function enroll(project) {
    if (!project.id || !project.createdAt) return;
    const at = folder(project.id);
    await mkdir(at, { recursive: true, mode: 0o700 });
    await put(join(at, "enrolled.json"), {
      id: String(project.id),
      identity: identity(project),
    });
  }
  async function current(id) {
    const at = folder(id);
    const enrollment = await readJson(join(at, "enrolled.json"));
    if (!enrollment || enrollment.id !== String(id)) return null;
    const p = await load(id);
    if (!p || identity(p) !== enrollment.identity) return null;
    const copies = (await readdir(at))
      .filter((n) => /^plan-\d{13}-[\da-f-]+\.json$/.test(n))
      .sort()
      .reverse();
    const latest = copies.length ? await readJson(join(at, copies[0])) : null;
    const source =
      latest && latest.locator === locator(p, latest.fromFolder)
        ? latest
        : null;
    const rev = source ? revision(p, source) : null;
    return {
      p,
      at,
      source,
      rev,
      key: digest([identity(p), locator(p, true), fields(p), rev]),
      report: rev && join(at, rev + ".html"),
    };
  }
  async function acquire(
    ctx,
    write,
    { token = nextToken(), manual = false, fromFolder = false } = {},
  ) {
    const { at, p } = ctx;
    const tmp = join(at, token + ".part");
    try {
      await write(tmp);
      await chmod(tmp, 0o600);
      const pdf = await fingerprint(tmp);
      const now = await current(p.id);
      if (
        !now ||
        locator(now.p, fromFolder) !== locator(p, fromFolder) ||
        (!manual && now.source)
      )
        return;
      await publish(tmp, join(at, pdf + ".pdf"));
      await put(join(at, "plan-" + token + ".json"), {
        pdf,
        locator: locator(p, fromFolder),
        fromFolder,
      });
      attempts.delete(at);
      return true;
    } finally {
      await unlink(tmp).catch(() => {});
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
    if (!ctx || (await exists(ctx.report))) return false;
    return acquire(ctx, (tmp) => saveStream(tmp, body), {
      token,
      manual: true,
    });
  }
  async function locate(ctx) {
    const url = planLink(ctx.p.civilDrawingsLink);
    if (url) return acquire(ctx, (tmp) => download(url, tmp));
    const token = nextToken();
    const path = dropboxFolderPathFromUrl(ctx.p.folderLink);
    if (!path || !bridge?.configured()) return;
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
          file?.rev !== f.rev ||
          (file.pathDisplay && file.pathDisplay !== f.pathDisplay)
        )
          throw Error("Dropbox file changed");
        await writeFile(tmp, buffer, { flag: "wx", mode: 0o600 });
      },
      { token, fromFolder: true },
    );
  }
  async function exists(file) {
    if (!file) return false;
    try {
      return (await stat(file)).size > 0;
    } catch (e) {
      if (e.code === "ENOENT") return false;
      throw e;
    }
  }
  async function run(id) {
    let ctx = await current(id);
    if (!ctx || (await exists(ctx.report))) return;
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
      if (await exists(ctx.report)) return;
      const pdf = join(ctx.at, ctx.source.pdf + ".pdf");
      if ((await fingerprint(pdf)) !== ctx.source.pdf)
        throw Error("Changed input");
      const output = join(ctx.at, randomUUID() + ".tmp");
      try {
        await build({ order: fields(ctx.p), pdf, output, python });
        const latest = await current(id);
        if (!latest || latest.rev !== ctx.rev) return;
        const size = (await stat(output)).size;
        if (!size || size > 32 * 1024 * 1024)
          throw Error("Invalid report size");
        await chmod(output, 0o600);
        await publish(output, ctx.report);
        attempts.delete(ctx.at);
      } finally {
        await unlink(output).catch(() => {});
      }
    } catch {
      if (ctx)
        attempts.set(ctx.at, {
          key: ctx.key,
          next: clock() + 900000,
          error: true,
        });
    } finally {
      pending.delete(folder(id));
    }
  }
  async function tick() {
    if (running) return;
    running = true;
    try {
      await mkdir(root, { recursive: true, mode: 0o700 });
      for (const token of await readdir(root)) {
        if (!/^[a-f0-9]{64}$/.test(token)) continue;
        await safe(async () => {
          const entry = await readJson(join(root, token, "enrolled.json"));
          if (entry && digest(entry.id) === token) await run(entry.id);
        });
      }
    } finally {
      running = false;
    }
  }
  async function status(id, version) {
    const ctx = await current(id);
    if (!ctx) return null;
    if (await exists(ctx.report)) {
      if (!version) return { state: "ready", version: ctx.rev };
      if (ctx.rev !== version) return null;
      const html = await readFile(ctx.report, "utf8");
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
  return { enroll, capture, supply, tick, status };
}

// Require a private, persistent directory outside the web root.
function privateDirectory(dir) {
  if (!dir || !isAbsolute(dir) || resolve(dir) === "/") return false;
  const appRoot = fileURLToPath(new URL("../", import.meta.url));
  const insideApp = (path) =>
    path === resolve(appRoot) || path.startsWith(resolve(appRoot) + sep);
  if (insideApp(resolve(dir))) return false;
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const real = realpathSync(dir);
    const info = statSync(real);
    return (
      real !== "/" &&
      !insideApp(real) &&
      info.isDirectory() &&
      !(info.mode & 0o077)
    );
  } catch {
    return false;
  }
}

export function registerCivilReview(app, { pool, bridge, env = process.env }) {
  const enabled =
    env.CIVIL_REVIEW_ENABLED === "true" &&
    pool &&
    privateDirectory(env.CIVIL_REVIEW_DIR);
  if (env.CIVIL_REVIEW_ENABLED === "true" && !enabled)
    console.warn(
      "[civil review] Disabled. Check PostgreSQL and private review directory permissions.",
    );
  const q = enabled
    ? civilReviewQueue({
        root: env.CIVIL_REVIEW_DIR,
        python: env.CIVIL_REVIEW_PYTHON || "python3",
        bridge,
        async load(id) {
          const result = await pool.query(
            "SELECT data FROM projects WHERE id = $1 AND archived = FALSE",
            [id],
          );
          return result.rows[0]?.data;
        },
      })
    : null;
  app.get("/api/projects/:id/civil-review", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    const version = req.query.version;
    if (version !== undefined && !/^[a-f0-9]{64}$/.test(String(version)))
      return res.sendStatus(400);
    const result = q && (await safe(() => q.status(req.params.id, version)));
    if (!result) return version ? res.sendStatus(404) : res.status(204).end();
    if (!version) return res.json(result);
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
    enroll: (project) => safe(() => q.enroll(project)),
    capture: (...args) => safe(() => q.capture(...args)),
    stop: () => clearInterval(timer),
  };
}
