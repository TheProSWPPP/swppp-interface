import { JOB_ORDER_TO_PROJECT_FIELD, documentValue, pdfText } from "./documentValues.js";
export { JOB_ORDER_TO_PROJECT_FIELD };
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { promisify } from "node:util";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRef, PDFTextField, StandardFonts } from "pdf-lib";
import { projectGenerationView } from "./projectGenerationResults.js";

const execFileAsync = promisify(execFile);
const DROPBOX_ROOT_PREFIX = "/Working Customer SWPPP/";
const MAX_PDF_BYTES = 20 * 1024 * 1024;
const CACHE_TTL_MS = 2 * 60 * 1000;
const CACHE_MAX_ENTRIES = 16;
const MAX_CONCURRENT_RENDERS = 3;
let activeRenders = 0;

const SYNC_ALLOWED_STATUSES = new Set([
  "",
  "New",
  "Pending Review",
  "Processing",
  "Generation Incomplete",
  "Generation Failed",
]);
const VERIFICATION_SOURCE_FIELDS = new Set([
  "projectAddress",
  "latitude",
  "longitude",
  "state",
  "county",
  "city",
  "civilDrawingsLink",
  "folderLink",
]);

export const JOB_ORDER_FIELD_LABELS = {
  customer: "Customer",
  dueDate: "Due Date",
  contact: "Contact",
  phone: "Phone",
  email: "Email",
  customerAddress: "Customer Address",
  project: "Project",
  projectAddress: "Project Address",
  startDate: "Start Date",
  finishDate: "Finish Date",
  majorActivities: "Sequence of Major Activities",
  areaDisturbed: "Estimated Total Area Disturbed",
  projectDescription: "Project Description",
  coordinates: "Coordinates",
  soilComposition: "Soil Composition",
  endangeredSpecies: "Endangered Species",
  waterSegment: "Water Segment (ID)",
  ms4Operator: "MS4 Operator",
  projectCounty: "Project County",
};

export function dropboxFolderPathFromUrl(folderLink) {
  if (typeof folderLink !== "string" || !folderLink.trim()) return null;
  let url;
  try {
    url = new URL(folderLink.trim());
  } catch {
    return null;
  }
  if (!["dropbox.com", "www.dropbox.com"].includes(url.hostname.toLowerCase())) return null;
  if (!url.pathname.startsWith("/home/")) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(url.pathname.slice("/home".length));
  } catch {
    return null;
  }
  if (!decoded.startsWith(DROPBOX_ROOT_PREFIX)) return null;
  if (/[\u0000-\u001f\\]/.test(decoded)) return null;
  const segs = decoded.split("/");
  if (segs.some((s) => s === ".." || s === ".")) return null;
  const trimmed = decoded.replace(/\/+$/, "");
  if (trimmed.length <= DROPBOX_ROOT_PREFIX.length) return null;
  return trimmed;
}

export function classifyDropboxFile(filename) {
  const lower = String(filename || "").toLowerCase();
  if (!lower.endsWith(".pdf")) return "non_pdf";
  if (/\bjo\b|jo prep|job[\s_-]*order/i.test(lower)) return "job_order";
  if (/\bcsn\b|site[\s_-]*notice/i.test(lower)) return "site_notice";
  if (/\bcl\b|cover[\s_-]*letter/i.test(lower)) return "cover_letter";
  if (/\bswppp\b|\bswp3\b/i.test(lower)) return "swppp";
  if (/\bnoi\b/i.test(lower)) return "noi";
  if (/\bnot\b/i.test(lower)) return "not";
  return "other";
}

function humanizeFieldName(name) {
  if (Object.hasOwn(JOB_ORDER_FIELD_LABELS, name)) return JOB_ORDER_FIELD_LABELS[name];
  return String(name || "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (m) => m.toUpperCase())
    .trim();
}

function hasXfaForm(doc) {
  try {
    const acro = doc.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict);
    return Boolean(acro && acro.has(PDFName.of("XFA")));
  } catch {
    return false;
  }
}

export async function inspectPdfDocument(pdfBuffer, { allowEdit = false } = {}) {
  const doc = await PDFDocument.load(pdfBuffer, { ignoreEncryption: false });
  const pages = doc.getPages();
  const pageCount = pages.length;

  // Detect XFA forms before calling getForm() because pdf-lib strips XFA on getForm().
  if (hasXfaForm(doc)) {
    return { pageCount, hasAcroForm: false, hasXfa: true, editable: false, fields: [] };
  }

  const pageRefMap = new Map();
  const annotToPageMap = new Map();
  pages.forEach((p, idx) => {
    const mediaBox = p.getMediaBox();
    const rotation = p.getRotation().angle % 360;
    const geometrySafe = rotation === 0 && mediaBox.x === 0 && mediaBox.y === 0 && mediaBox.width > 0 && mediaBox.height > 0;
    pageRefMap.set(p.ref, {
      index: idx,
      width: mediaBox.width,
      height: mediaBox.height,
      geometrySafe,
    });
    const annots = p.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
    if (annots) {
      for (let i = 0; i < annots.size(); i++) {
        const ref = annots.get(i);
        if (ref instanceof PDFRef) {
          annotToPageMap.set(ref, idx);
        }
        const dict = annots.lookup(i);
        if (dict) annotToPageMap.set(dict, idx);
      }
    }
  });

  const fields = [];
  let hasAcroForm = false;
  try {
    const form = doc.getForm();
    const rawFields = form.getFields();
    hasAcroForm = rawFields.length > 0;

    for (const field of rawFields) {
      if (!(field instanceof PDFTextField)) continue;
      const name = field.getName();
      let value = "";
      try {
        value = field.getText() ?? "";
      } catch {
        value = "";
      }
      let multiline = false;
      let readOnly = false;
      let richText = false;
      try { multiline = field.isMultiline(); } catch {}
      try { readOnly = field.isReadOnly(); } catch {}
      try { richText = field.isRichFormatted(); } catch {}

      const widgets = field.acroField.getWidgets();
      const singleWidget = widgets.length === 1;
      const widget = widgets[0];
      let pageIndex = -1;
      let leftPct = 0;
      let topPct = 0;
      let widthPct = 0;
      let heightPct = 0;
      let geometrySafe = false;

      if (widget) {
        const pRef = widget.P();
        let pageInfo = pRef ? pageRefMap.get(pRef) : undefined;
        if (!pageInfo) {
          const mappedIdx = annotToPageMap.get(widget.dict) ?? annotToPageMap.get(field.ref);
          if (mappedIdx !== undefined && pages[mappedIdx]) {
            pageInfo = pageRefMap.get(pages[mappedIdx].ref);
          }
        }
        if (pageInfo) {
          const rect = widget.getRectangle();
          pageIndex = pageInfo.index;
          geometrySafe = pageInfo.geometrySafe;
          leftPct = +((rect.x / pageInfo.width) * 100).toFixed(2);
          topPct = +(((pageInfo.height - rect.y - rect.height) / pageInfo.height) * 100).toFixed(2);
          widthPct = +((rect.width / pageInfo.width) * 100).toFixed(2);
          heightPct = +((rect.height / pageInfo.height) * 100).toFixed(2);
        }
      }

      fields.push({
        name,
        label: humanizeFieldName(name),
        value,
        multiline,
        readOnly,
        richText,
        editable: Boolean(allowEdit && !readOnly && !richText && singleWidget && pageIndex >= 0 && geometrySafe),
        pageIndex: pageIndex >= 0 ? pageIndex : 0,
        leftPct,
        topPct,
        widthPct,
        heightPct,
      });
    }
  } catch {
    hasAcroForm = false;
  }

  fields.sort((a, b) => a.pageIndex - b.pageIndex || a.topPct - b.topPct || a.leftPct - b.leftPct);
  const editable = Boolean(allowEdit && fields.some((f) => f.editable));
  return { pageCount, hasAcroForm, hasXfa: false, editable, fields };
}

// A legacy Job Order may contain staff notes in the actual AcroForm text.
// Give the editor and rendered page the same clean baseline. The downloaded
// bytes remain authoritative for revision checks, explicit edits and sync.
function previewFields(fields) {
  return fields.map(field => {
    const value = pdfText(field.name, field.value);
    return value === field.value ? field : { ...field, value, reviewTextRemoved: true };
  });
}

function previewInspection(inspection) {
  return { ...inspection, fields: previewFields(inspection.fields) };
}

function staffNoteCorrections(fields) {
  const corrections = previewFields(fields).filter(f => f.reviewTextRemoved);
  if (corrections.some(f => !f.editable)) {
    throw Object.assign(new Error("A protected PDF field contains a staff note. Ask OPS for a clean copy."), { status: 422 });
  }
  return Object.fromEntries(corrections.map(f => [f.name, f.value]));
}

export async function jobOrderPreviewBuffer(buffer) {
  const { fields } = await inspectPdfDocument(buffer, { allowEdit: true });
  const corrections = staffNoteCorrections(fields);
  if (!Object.keys(corrections).length) return buffer;
  return (await applyPdfFieldEdits(buffer, corrections)).buffer;
}

// Selective plain-text AcroForm update: updates ONLY changed plain-text fields and their
// individual appearances, preserving rich-text fields, existing annotations, and all other fields.
export async function applyPdfFieldEdits(pdfBuffer, fieldUpdates) {
  if (!fieldUpdates || typeof fieldUpdates !== "object" || Array.isArray(fieldUpdates)) {
    throw Object.assign(new Error("Field updates must be an object"), { status: 400 });
  }
  const entries = Object.entries(fieldUpdates);
  if (!entries.length) {
    throw Object.assign(new Error("No field changes provided"), { status: 400 });
  }

  const doc = await PDFDocument.load(pdfBuffer, { ignoreEncryption: false });
  if (hasXfaForm(doc)) {
    throw Object.assign(new Error("XFA PDF forms must be edited in Dropbox"), { status: 400 });
  }
  const form = doc.getForm();
  const font = await doc.embedFont(StandardFonts.Helvetica);

  const applied = {};
  for (const [name, rawVal] of entries) {
    if (typeof rawVal !== "string") {
      throw Object.assign(new Error(`Field "${name}" must be text`), { status: 400 });
    }
    if (rawVal.length > 4000) {
      throw Object.assign(new Error(`Field "${name}" exceeds maximum length`), { status: 400 });
    }
    let field;
    try {
      field = form.getField(name);
    } catch {
      throw Object.assign(new Error(`Unknown PDF field "${name}"`), { status: 400 });
    }
    if (!(field instanceof PDFTextField)) {
      throw Object.assign(new Error(`Field "${name}" is not a text field`), { status: 400 });
    }
    if (field.isReadOnly()) {
      throw Object.assign(new Error(`Field "${name}" is read-only`), { status: 400 });
    }
    if (field.isRichFormatted()) {
      throw Object.assign(new Error(`Field "${name}" uses rich formatting and must be edited in Dropbox`), { status: 400 });
    }
    if (field.acroField.getWidgets().length !== 1) {
      throw Object.assign(new Error(`Field "${name}" has repeated widgets and must be edited in Dropbox`), { status: 400 });
    }
    const sanitized = rawVal.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
    const before = field.getText() ?? "";
    if (before === sanitized) continue;
    field.setText(sanitized);
    field.updateAppearances(font);
    applied[name] = sanitized;
  }

  if (!Object.keys(applied).length) {
    return { buffer: pdfBuffer, applied };
  }

  const savedBytes = await doc.save({ updateFieldAppearances: false });
  const savedBuffer = Buffer.from(savedBytes);

  // Round-trip integrity verification before uploading to Dropbox.
  const verifyDoc = await PDFDocument.load(savedBuffer, { ignoreEncryption: false });
  const verifyForm = verifyDoc.getForm();
  for (const [name, expectedText] of Object.entries(applied)) {
    const readBack = verifyForm.getTextField(name).getText() ?? "";
    if (readBack !== expectedText) {
      throw Object.assign(new Error(`PDF verification mismatch on field "${name}"`), { status: 500 });
    }
  }

  return { buffer: savedBuffer, applied };
}

export async function renderPdfPagePng(pdfBuffer, pageNumber = 1, { dpi = 150 } = {}) {
  const page = Math.floor(Number(pageNumber));
  if (!Number.isInteger(page) || page < 1) {
    throw Object.assign(new Error("Invalid page number"), { status: 400 });
  }
  const doc = await PDFDocument.load(pdfBuffer, { ignoreEncryption: false });
  if (page > doc.getPageCount()) {
    throw Object.assign(new Error(`Page ${page} exceeds document length (${doc.getPageCount()})`), { status: 400 });
  }
  if (activeRenders >= MAX_CONCURRENT_RENDERS) {
    throw Object.assign(new Error("PDF renderer is busy; retry shortly"), { status: 503 });
  }

  const safeDpi = Math.max(72, Math.min(200, Math.floor(Number(dpi) || 150)));
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "swppp-pdf-page-"));
  const inPdf = path.join(tmpDir, "doc.pdf");
  const outPng = path.join(tmpDir, "page.png");
  activeRenders += 1;
  try {
    await fs.writeFile(inPdf, pdfBuffer);
    await execFileAsync(
      "gs",
      [
        "-dSAFER",
        "-dBATCH",
        "-dNOPAUSE",
        "-sDEVICE=png16m",
        `-r${safeDpi}`,
        `-dFirstPage=${page}`,
        `-dLastPage=${page}`,
        `-sOutputFile=${outPng}`,
        inPdf,
      ],
      { timeout: 25000, maxBuffer: 4 * 1024 * 1024 },
    );
    return await fs.readFile(outPng);
  } finally {
    activeRenders = Math.max(0, activeRenders - 1);
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

// Keep the identity outside projects.data. A rename must not invalidate plan
// verification or change the baseline used for concurrent order edits.
export const folderIdentitySchema = `
  CREATE TABLE IF NOT EXISTS project_dropbox_folders (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    original_path TEXT NOT NULL,
    folder_id TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (project_id, original_path)
  );
  CREATE TABLE IF NOT EXISTS project_dropbox_job_previews (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    original_path TEXT NOT NULL,
    folder_id TEXT NOT NULL,
    file_id TEXT NOT NULL UNIQUE,
    PRIMARY KEY (project_id, original_path)
  );
  CREATE TABLE IF NOT EXISTS project_dropbox_folder_holds (
    folder_id TEXT PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`;

// Older imports stored "#1 New Job Orders" literally. Only use this form as
// a lookup key for a verified ID. Never authorize a folder by guessing its name.
export function legacyFolderKey(link) {
  const prefix = "https://www.dropbox.com/home";
  if (typeof link !== "string" || !link.startsWith(prefix + DROPBOX_ROOT_PREFIX + "#1 New Job Orders/")) return null;
  const path = link.slice(prefix.length);
  if (/[?%]/.test(path) || path.trim() !== path || !folderUrl(path)) return null;
  return path;
}


const validId = value => typeof value === "string" && /^id:[a-zA-Z0-9_-]{10,128}$/.test(value);
function folderUrl(path) {
  if (typeof path !== "string" || !path.startsWith(DROPBOX_ROOT_PREFIX) ||
      path.slice(1).split("/").some(part => !part || part === "." || part === "..")) return null;
  const url = "https://www.dropbox.com/home" + path.split("/").map(encodeURIComponent).join("/");
  return dropboxFolderPathFromUrl(url) === path ? url : null;
}

function missingFolder() {
  return Object.assign(new Error("Dropbox could not find this project's folder."), {
    status: 404, code: "folder_not_found",
  });
}

export async function rememberGeneratedFolder(pool, bridge, project) {
  const path = dropboxFolderPathFromUrl(project.folderLink);
  if (!bridge.configured() || !path || project.status !== "Generated" || !folderUrl(path)) return;
  const folder = await bridge.folderMetadata({ folderPath: path });
  if (folder?.tag !== "folder" || !validId(folder.id) || folder.pathDisplay !== path) throw missingFolder();
  // A repeated callback can confirm the same association, never replace it.
  // Never turn a verified, single-file preview into whole-folder access.
  const result = await pool.query(`INSERT INTO project_dropbox_folders (project_id,original_path,folder_id)
    SELECT id,$2,$3 FROM projects WHERE id=$1 AND archived=FALSE
      AND data->>'folderLink'=$4 AND data->>'status'='Generated'
      AND NOT EXISTS (SELECT 1 FROM project_dropbox_job_previews WHERE folder_id=$3 OR project_id=$1)
      AND NOT EXISTS (SELECT 1 FROM project_dropbox_folder_holds WHERE folder_id=$3)
    ON CONFLICT DO NOTHING RETURNING folder_id`, [project.id, path, folder.id, project.folderLink]);
  if (result.rowCount) return true;
  // A folder reused for another job is no longer safe for either full listing.
  // Use a fresh statement so a concurrent unique-index winner is visible here.
  const hold = await pool.query(`INSERT INTO project_dropbox_folder_holds (folder_id)
    SELECT f.folder_id FROM project_dropbox_folders f JOIN projects p ON p.id=$1
    WHERE f.folder_id=$2 AND f.project_id<>p.id AND p.archived=FALSE
      AND p.data->>'folderLink'=$3 AND p.data->>'status'='Generated'
    ON CONFLICT DO NOTHING RETURNING folder_id`, [project.id, folder.id, project.folderLink]);
  if (hold.rowCount) console.warn("Dropbox folder needs a shared-file review for project", project.id);
  return false;
}

export function createDropboxBridgeClient({ webhookUrl, secret, fetchImpl = fetch } = {}) {
  const cache = new Map();

  function cacheGet(key) {
    const hit = cache.get(key);
    if (!hit) return null;
    if (Date.now() - hit.at > CACHE_TTL_MS) {
      cache.delete(key);
      return null;
    }
    return hit.value;
  }

  function cacheSet(key, value) {
    if (cache.size >= CACHE_MAX_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest) cache.delete(oldest);
    }
    cache.set(key, { at: Date.now(), value });
  }

  function invalidatePath(filePath) {
    const prefix = `${filePath}::`;
    for (const k of cache.keys()) {
      if (k === filePath || k.startsWith(prefix)) cache.delete(k);
    }
  }

  async function callBridge(payload) {
    if (!webhookUrl || !secret) {
      throw Object.assign(new Error("Dropbox document bridge is not configured"), { status: 503 });
    }
    const res = await fetchImpl(webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-SWPPP-Dropbox-Secret": secret,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(35000),
    });
    const text = await res.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = { ok: false, error: text.slice(0, 200) }; }
    return { status: res.status, data };
  }

  return {
    configured: () => Boolean(webhookUrl && secret),
    async folderMetadata({ itemId, folderPath }) {
      const { status, data } = await callBridge(itemId
        ? { action: "locate", itemId }
        : { action: "folder_identity", folderPath });
      if (status === 404 && data.error === "path/not_found/") throw missingFolder();
      if (status >= 400 || !data.ok) throw Object.assign(new Error("Dropbox lookup failed"), { status: 502 });
      return data.item;
    },
    async listFolder(folderPath) {
      const { status, data } = await callBridge({ action: "list_folder", folderPath });
      if (status === 404 && data.error === "path/not_found/") throw missingFolder();
      if (status >= 400 || !data.ok) {
        throw Object.assign(new Error(data.error || `Dropbox folder error (HTTP ${status})`), { status: status >= 400 ? status : 502 });
      }
      return data.entries || [];
    },
    async downloadPdf(filePath, { bypassCache = false, expectedRev = "" } = {}) {
      const cacheKey = expectedRev ? `${filePath}::${expectedRev}` : filePath;
      if (!bypassCache && expectedRev) {
        const cached = cacheGet(cacheKey);
        if (cached && cached.file?.rev === expectedRev) return cached;
      }
      const { status, data } = await callBridge({ action: "download", filePath });
      if (status >= 400 || !data.ok || !data.pdfBase64 || !data.file?.rev) {
        throw Object.assign(new Error(data.error || `Dropbox download error (HTTP ${status})`), { status: status >= 400 ? status : 502 });
      }
      const buffer = Buffer.from(data.pdfBase64, "base64");
      if (buffer.length > MAX_PDF_BYTES) {
        throw Object.assign(new Error("PDF exceeds 20 MB preview limit"), { status: 413 });
      }
      if (buffer.subarray(0, 5).toString("ascii") !== "%PDF-") {
        throw Object.assign(new Error("Downloaded file is not a valid PDF"), { status: 502 });
      }
      const result = { file: data.file, buffer };
      cacheSet(`${filePath}::${data.file.rev}`, result);
      return result;
    },
    async uploadPdf(filePath, rev, pdfBuffer) {
      const { status, data } = await callBridge({
        action: "upload",
        filePath,
        rev,
        pdfBase64: pdfBuffer.toString("base64"),
      });
      invalidatePath(filePath);
      if (status === 409 || data.conflict) {
        return { ok: false, conflict: true, error: data.error || "File was modified in Dropbox since you opened it." };
      }
      if (status >= 400 || !data.ok) {
        throw Object.assign(new Error(data.error || `Dropbox upload error (HTTP ${status})`), { status: status >= 400 ? status : 502 });
      }
      return { ok: true, file: data.file };
    },
    invalidatePath,
  };
}

export function buildOrderSyncPatch({ applied, project, orderExpectedValues }) {
  if (!orderExpectedValues || typeof orderExpectedValues !== "object" || Array.isArray(orderExpectedValues)) {
    throw Object.assign(new Error("Order sync requires client baseline expectations"), { status: 400 });
  }
  if (!SYNC_ALLOWED_STATUSES.has(String(project.status || ""))) {
    throw Object.assign(
      new Error(`Order status "${project.status}" is locked; reopen the order for review before syncing PDF changes.`),
      { status: 409 },
    );
  }
  const patch = {};
  const expected = {};
  let touchesVerificationSource = false;

  for (const [pdfKey, val] of Object.entries(applied)) {
    if (!Object.hasOwn(JOB_ORDER_TO_PROJECT_FIELD, pdfKey)) continue;
    const orderKey = JOB_ORDER_TO_PROJECT_FIELD[pdfKey];
    if (!orderKey) continue;
    if (!Object.hasOwn(orderExpectedValues, orderKey)) {
      throw Object.assign(new Error(`Missing expected value for order field "${orderKey}"`), { status: 400 });
    }
    if (['ms4Operator', 'waterway', 'endangeredSpecies'].includes(orderKey) && documentValue(val) !== val) {
      throw Object.assign(new Error("Remove staff review text before syncing this field."), { status: 400 });
    }
    patch[orderKey] = val;
    expected[orderKey] = orderExpectedValues[orderKey] ?? null;
    if (VERIFICATION_SOURCE_FIELDS.has(orderKey)) touchesVerificationSource = true;
  }

  if (!Object.keys(patch).length) return null;

  // Always lock status so an order cannot be approved concurrently while syncing.
  if (!Object.hasOwn(orderExpectedValues, "status")) {
    throw Object.assign(new Error('Missing expected value for order field "status"'), { status: 400 });
  }
  patch.status = project.status;
  expected.status = orderExpectedValues.status ?? null;

  // Invalidate civil plan verification whenever a verification source field changes via PDF sync.
  if (touchesVerificationSource) {
    if (!Object.hasOwn(orderExpectedValues, "plansUploaded")) {
      throw Object.assign(new Error('Missing expected value for order field "plansUploaded"'), { status: 400 });
    }
    expected.plansUploaded = orderExpectedValues.plansUploaded ?? null;
    if (project.plansUploaded) {
      patch.plansUploaded = false;
    }
  }

  return { patch, expected, invalidatedVerification: Boolean(touchesVerificationSource && project.plansUploaded) };
}

export async function resolveProjectFolder(pool, bridgeClient, projectId, { forPlans = false, expectedLink } = {}) {
  if (!pool) throw Object.assign(new Error("Database unavailable"), { status: 503 });
  const r = await pool.query(`SELECT p.data, f.folder_id, f.original_path, f.file_id,
      (EXISTS (SELECT 1 FROM project_dropbox_folder_holds h WHERE h.folder_id=f.folder_id)
       OR EXISTS (SELECT 1 FROM project_dropbox_job_previews j WHERE j.folder_id=f.folder_id)) AS shared
    FROM projects p
    LEFT JOIN (
      SELECT project_id, original_path, folder_id, NULL::text AS file_id FROM project_dropbox_folders
      UNION ALL
      SELECT project_id, original_path, folder_id, file_id FROM project_dropbox_job_previews
    ) f ON f.project_id=p.id
    WHERE p.id=$1 AND p.archived=FALSE`, [projectId]);
  if (!r.rows.length) throw Object.assign(new Error("Project not found"), { status: 404 });
  const project = r.rows[0].data;
  if (forPlans && expectedLink !== project.folderLink) return null;
  const savedPath = legacyFolderKey(project.folderLink) || dropboxFolderPathFromUrl(project.folderLink);
  if (!savedPath) return null;
  const bindings = r.rows.filter(row => row.original_path === savedPath);
  const [binding] = bindings;
  const restricted = binding?.file_id != null;
  if (bindings.length !== 1 || !validId(binding.folder_id) ||
      (restricted ? !validId(binding.file_id) : binding.shared)) {
    if (forPlans) return null;
    throw missingFolder();
  }
  if (restricted && forPlans) return null;
  const item = await bridgeClient.folderMetadata({ itemId: binding.folder_id });
  if (item?.tag !== "folder" || item.id !== binding.folder_id || !folderUrl(item.pathDisplay)) throw missingFolder();
  return { project, folderPath: item.pathDisplay, restricted, binding };
}

export function registerProjectDocumentRoutes(app, { pool, bridgeClient, updateProject }) {
  async function loadProject(projectId) {
    const resolved = await resolveProjectFolder(pool, bridgeClient, projectId);
    if (!resolved) return { folderPath: null, pdfFiles: [] };
    const { project, folderPath, restricted, binding } = resolved;
    const entries = await bridgeClient.listFolder(folderPath);
    const pdfFiles = entries.filter(e => e.tag === "file" && typeof e.name === "string" && /[.]pdf$/i.test(e.name) &&
      !/[\\/]/.test(e.name) && (typeof e.pathDisplay === "string" &&
        e.pathDisplay.toLowerCase() === (folderPath + "/" + e.name).toLowerCase()) &&
      (!restricted || e.id === binding.file_id));
    if (restricted && pdfFiles.length !== 1) throw missingFolder();
    return { project, folderPath, pdfFiles, restricted };
  }

  async function resolveAuthorizedPdf(projectId, requestedName) {
    const { project, folderPath, pdfFiles, restricted } = await loadProject(projectId);
    if (!folderPath) throw missingFolder();
    if (!requestedName) return { project, folderPath, pdfFiles, match: null };
    const clean = String(requestedName).trim();
    const match = pdfFiles.find((e) => e.name === clean);
    if (!match) {
      throw Object.assign(new Error("Requested PDF was not found in this order's Dropbox folder"), { status: 404 });
    }
    if (Number(match.size || 0) > MAX_PDF_BYTES) {
      throw Object.assign(new Error("PDF exceeds 20 MB preview limit"), { status: 413 });
    }
    return { project, folderPath, pdfFiles, match, restricted };
  }

  async function downloadListed(match, bypassCache = false) {
    const result = await bridgeClient.downloadPdf(match.pathDisplay, {
      ...(bypassCache ? { bypassCache } : {}), expectedRev: match.rev,
    });
    if (result.file.id !== match.id || result.file.rev !== match.rev) {
      throw Object.assign(new Error("The Dropbox file changed. Reload the document."), { status: 409 });
    }
    return result;
  }

  app.get("/api/projects/:id/documents", async (req, res) => {
    try {
      if (!bridgeClient?.configured()) {
        return res.json({ configured: false, files: [] });
      }
      const { folderPath, pdfFiles, restricted } = await loadProject(req.params.id);
      const files = pdfFiles
        .map((e) => {
          const documentKey = restricted ? "job_order" : classifyDropboxFile(e.name);
          return {
            id: e.id,
            name: e.name,
            rev: e.rev,
            size: e.size,
            serverModified: e.serverModified,
            documentKey,
            editableCandidate: !restricted && documentKey === "job_order",
          };
        })
        .sort((a, b) => (a.documentKey === "job_order" ? -1 : b.documentKey === "job_order" ? 1 : a.name.localeCompare(b.name)));
      res.json({ configured: true, folderPath, folderUrl: restricted ? null : folderUrl(folderPath), restricted, files });
    } catch (err) {
      if (err.code === "folder_not_found") return res.status(404).json({ code: err.code, error: err.message });
      res.status(err.status || 500).json({ error: "Unable to list project documents" });
    }
  });

  app.get("/api/projects/:id/documents/inspect", async (req, res) => {
    try {
      const { match, restricted } = await resolveAuthorizedPdf(req.params.id, req.query.file);
      if (!match) return res.status(400).json({ error: "Missing file query parameter" });
      const documentKey = restricted ? "job_order" : classifyDropboxFile(match.name);
      const bypassCache = req.query.fresh === "1" || req.query.fresh === "true";
      const { file, buffer } = await downloadListed(match, bypassCache);
      const inspected = await inspectPdfDocument(buffer, { allowEdit: !restricted && documentKey === "job_order" });
      res.json({
        file: { ...file, documentKey },
        pageCount: inspected.pageCount,
        hasAcroForm: inspected.hasAcroForm,
        editable: inspected.editable,
        fields: previewFields(inspected.fields),
      });
    } catch (err) {
      res.status(err.status || 500).json({ error: err.status ? err.message : "Unable to inspect document" });
    }
  });

  app.get("/api/projects/:id/documents/page", async (req, res) => {
    try {
      const { match, restricted } = await resolveAuthorizedPdf(req.params.id, req.query.file);
      if (!match) return res.status(400).json({ error: "Missing file query parameter" });
      const pageNum = parseInt(String(req.query.page || "1"), 10);
      const bypassCache = req.query.fresh === "1";
      const { file, buffer } = await downloadListed(match, bypassCache);
      if (req.query.rev && req.query.rev !== file.rev) {
        return res.status(409).json({error: "Dropbox revision changed. Reload the document."});
      }
      const preview = restricted || classifyDropboxFile(match.name) === "job_order" ? await jobOrderPreviewBuffer(buffer) : buffer;
      const png = await renderPdfPagePng(preview, pageNum);
      const etag = `"${crypto.createHash("sha1").update(`preview-v3:${file.rev}:${pageNum}`).digest("hex")}"`;
      res.setHeader("Content-Type", "image/png");
      res.setHeader("Cache-Control", "private, max-age=120");
      res.setHeader("ETag", etag);
      res.send(png);
    } catch (err) {
      res.status(err.status || 500).json({ error: err.status ? err.message : "Unable to render PDF page" });
    }
  });

  app.get("/api/projects/:id/documents/raw", async (req, res) => {
    try {
      const { match, restricted } = await resolveAuthorizedPdf(req.params.id, req.query.file);
      if (!match) return res.status(400).json({ error: "Missing file query parameter" });
      const { file, buffer } = await downloadListed(match);
      if (req.query.rev && req.query.rev !== file.rev) {
        return res.status(409).json({error: "Dropbox revision changed. Reload the document."});
      }
      const copy = restricted || classifyDropboxFile(match.name) === "job_order"
        ? await jobOrderPreviewBuffer(buffer) : buffer;
      res.setHeader("Cache-Control", "private, no-store");
      const safeName = String(file.name || "document.pdf").replace(/["\r\n\\]/g, "_");
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `inline; filename="${safeName.replace(/[^ -~]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(safeName).replace(/['()*]/g, c => "%" + c.charCodeAt(0).toString(16))}`);
      res.send(copy);
    } catch (err) {
      res.status(err.status || 500).json({ error: err.status ? err.message : "Unable to download PDF" });
    }
  });

  app.post("/api/projects/:id/documents/save", async (req, res) => {
    try {
      const { file: requestedName, baseRev, fields, syncOrderFields, orderExpectedValues } = req.body || {};
      if (!requestedName || !baseRev || !fields) {
        return res.status(400).json({ error: "Missing file, baseRev, or fields" });
      }
      const { project, match, restricted } = await resolveAuthorizedPdf(req.params.id, requestedName);
      if (restricted) return res.status(403).json({ error: "Shared-folder job orders are read-only." });
      if (orderExpectedValues && Object.hasOwn(orderExpectedValues, 'folderLink') && orderExpectedValues.folderLink !== project.folderLink) {
        return res.status(409).json({error:"The project folder changed. Reopen the order."});
      }
      if (req.body.fileId && match.id !== req.body.fileId) {
        return res.status(409).json({error:"This file was replaced. Reopen the document before editing."});
      }
      const documentKey = classifyDropboxFile(match.name);
      if (documentKey !== "job_order") {
        return res.status(400).json({ error: "In-app editing is currently enabled only for Job Order PDFs." });
      }

      // Always pull fresh live bytes from Dropbox before editing so external edits are never clobbered.
      const live = await bridgeClient.downloadPdf(match.pathDisplay, { bypassCache: true });
      if (live.file.id !== match.id) return res.status(409).json({ error: "The Dropbox file was replaced. Reload the document." });
      if (live.file.rev !== baseRev) {
        const latest = await inspectPdfDocument(live.buffer, { allowEdit: true });
        return res.status(409).json({
          conflict: true,
          error: "This PDF was updated in Dropbox since you opened it. Your draft is kept — review the latest values below.",
          latest: { file: { ...live.file, documentKey }, ...previewInspection(latest) },
        });
      }

      const retrySync = req.body.syncOnly === true;
      const inspection = await inspectPdfDocument(live.buffer, { allowEdit: true });
      const names = Object.keys(fields);
      if (!names.length || !inspection.editable || names.some(name =>
        !inspection.fields.some(f => f.editable && f.name === name))) {
        return res.status(400).json({error: "Only editable Job Order fields can be saved."});
      }
      if (names.some(k => typeof fields[k] !== "string" || pdfText(k, fields[k]) !== fields[k] ||
          /\[\s*VERIFY\b/i.test(fields[k]) || (k === "ms4Operator" && /\bverify\s+m[sc]\s*4\b/i.test(fields[k])))) {
        return res.status(400).json({error: "Keep staff review instructions out of document fields."});
      }
      if (retrySync && (!updateProject || !syncOrderFields || names.some(k =>
        !Object.hasOwn(JOB_ORDER_TO_PROJECT_FIELD,k) ||
        inspection.fields.find(f => f.name === k).value !== fields[k]))) {
        return res.status(409).json({error: "The saved PDF values changed. Reopen the document and review them."});
      }
      // A retry only copies values re-read from that exact Dropbox revision. It never uploads.
      // Clean legacy notes only during an explicit revision-checked PDF save.
      // Implicit PDF cleanup must never be treated as a staff edit to the order.
      const { buffer: editedBuffer, applied } = retrySync
        ? {buffer: live.buffer, applied: Object.fromEntries(inspection.fields.filter(f => names.includes(f.name)).map(f => [f.name, f.value]))}
        : await applyPdfFieldEdits(live.buffer, { ...staffNoteCorrections(inspection.fields), ...fields });
      if (!Object.keys(applied).length) {
        return res.json({ ok: true, savedToDropbox: false, noChanges: true, file: { ...live.file, documentKey } });
      }

      const refreshedInspection = retrySync ? inspection : await inspectPdfDocument(editedBuffer, { allowEdit: true });
      if (!retrySync && refreshedInspection.fields.some(f => pdfText(f.name, f.value) !== f.value)) {
        return res.status(422).json({error: "Staff notes must stay outside the PDF."});
      }
      const uploaded = retrySync ? {file: live.file} : await bridgeClient.uploadPdf(match.pathDisplay, baseRev, editedBuffer);
      if (uploaded.conflict) {
        const refreshed = await bridgeClient.downloadPdf(match.pathDisplay, { bypassCache: true });
        const latest = await inspectPdfDocument(refreshed.buffer, { allowEdit: true });
        return res.status(409).json({
          conflict: true,
          error: "Another edit saved to Dropbox just before yours. Your draft is kept — review the latest values below.",
          latest: { file: { ...refreshed.file, documentKey }, ...previewInspection(latest) },
        });
      }

      let orderSync = { attempted: false, ok: false, updatedFields: [] };
      if (syncOrderFields === true && updateProject) {
        try {
          const explicit = Object.fromEntries(Object.entries(applied).filter(([key]) => Object.hasOwn(fields, key)));
          const syncSpec = buildOrderSyncPatch({ applied: explicit, project, orderExpectedValues });
          if (syncSpec) {
            // Do not sync the old folder's PDF into a project that has since moved.
            syncSpec.patch.folderLink = project.folderLink;
            syncSpec.expected.folderLink = orderExpectedValues.folderLink ?? project.folderLink;
            orderSync.attempted = true;
            const updated = await updateProject(pool, req.params.id, syncSpec.patch, {
              expectedValues: syncSpec.expected,
            });
            orderSync.ok = true;
            orderSync.updatedFields = Object.keys(syncSpec.patch).filter((k) => k !== "status" && k !== "plansUploaded" && k !== "folderLink");
            orderSync.invalidatedVerification = syncSpec.invalidatedVerification;
            orderSync.project = projectGenerationView(updated.project);
          }
        } catch (syncErr) {
          orderSync.attempted = true;
          orderSync.ok = false;
          orderSync.conflict = syncErr?.status === 409;
          orderSync.error = syncErr?.message || "Could not update order fields";
        }
      }

      res.json({
        ok: true,
        savedToDropbox: !retrySync,
        appliedFields: Object.keys(applied),
        file: { ...uploaded.file, documentKey },
        fields: previewFields(refreshedInspection.fields),
        orderSync,
      });
    } catch (err) {
      res.status(err.status || 500).json({ error: err.status ? err.message : "Unable to save PDF to Dropbox" });
    }
  });
}
