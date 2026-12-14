// Exercise the same worker and PDF reader without database access or order data.
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { civilReviewQueue } from "../../lib/civilReview.js";

const pdf = await PDFDocument.create();
pdf.addPage().drawText("Disturbed area: 2.00 acres", { x: 40, y: 640 });
const p = { id: "runtime-check", createdAt: "test", landDisturbanceArea: 1 };
const files = new Map();
let plan, ready;
const store = {
  objects: {
    async put(key, path) {
      files.set(key, await readFile(path));
    },
    async read(key) {
      return [files.get(key)];
    },
  },
  async get() {
    return { p, stamp: "1", plan, ready };
  },
  async list() {
    return [p.id];
  },
  async record(id, stamp, input) {
    plan = input;
    return true;
  },
  async finish(id, stamp, token, version) {
    ready = version;
  },
};
const q = civilReviewQueue({
  store,
  python: process.env.CIVIL_REVIEW_PYTHON || "python3",
});
await q.supply(p.id, [Buffer.from(await pdf.save())]);
await q.tick();
const status = await q.status(p.id);
assert.equal(status.state, "ready");
const { html } = await q.status(p.id, status.version);
assert.ok(
  html.includes("Different value") && html.includes("data:image/jpeg;base64,"),
);
assert.ok(
  !html.includes("OCR unavailable") && !html.includes("OCR stopped early"),
);
console.log("Civil review runtime check passed");
