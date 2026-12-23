import express from "express";
import { canDraftSwppp } from "./orderChecks.js";
import { checkSwpppTemplate, fillSwpppTemplate } from "./swpppDraft.js";

// The Word template belongs to Pro SWPPP and this repository is public, so it is kept in the database and never in the code.
// Every upload is a new row, so an earlier version is still there if a new one turns out wrong.
export const swpppTemplateSchema = `
  CREATE TABLE IF NOT EXISTS swppp_templates (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    state TEXT NOT NULL,
    name TEXT NOT NULL,
    file BYTEA NOT NULL,
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;

const currentTemplate = async (pool, columns) =>
  (await pool.query(`SELECT ${columns} FROM swppp_templates WHERE state = 'Texas' ORDER BY id DESC LIMIT 1`)).rows[0];

export function registerSwpppDraftRoutes(app, { pool }) {
  app.get("/api/swppp-templates/texas", async (_req, res) => {
    try {
      const template = pool && (await currentTemplate(pool, "name, uploaded_at"));
      res.json(template ? { ready: true, name: template.name, uploadedAt: template.uploaded_at } : { ready: false });
    } catch (error) {
      console.error("[swppp-draft] template lookup failed:", error.message);
      res.status(500).json({ error: "The base file could not be checked." });
    }
  });

  app.put("/api/swppp-templates/texas", express.raw({ type: "application/octet-stream", limit: "5mb" }), async (req, res) => {
    const name = String(req.query.name || "").trim().slice(0, 200);
    if (!pool) return res.status(503).json({ error: "Database unavailable" });
    if (!/\.doc[mx]$/i.test(name) || !Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: "Choose a Word file." });
    try {
      checkSwpppTemplate(req.body);
    } catch (error) {
      return res.status(422).json({ error: `This file was not saved. ${/^The SWPPP template/.test(error.message) ? error.message : "It is not a Word file this app can read"}.` });
    }
    try {
      const { rows: [saved] } = await pool.query("INSERT INTO swppp_templates (state, name, file) VALUES ('Texas', $1, $2) RETURNING name, uploaded_at", [name, req.body]);
      res.json({ ready: true, name: saved.name, uploadedAt: saved.uploaded_at });
    } catch (error) {
      console.error("[swppp-draft] template save failed:", error.message);
      res.status(500).json({ error: "The base file could not be saved." });
    }
  });

  // Reads the saved order and returns a Word file. Nothing is stored, sent or put in Dropbox.
  app.get("/api/projects/:id/swppp-draft", async (req, res) => {
    if (!pool) return res.status(503).json({ error: "Database unavailable" });
    try {
      const { rows: [row] } = await pool.query("SELECT data FROM projects WHERE id = $1 AND archived = FALSE", [req.params.id]);
      if (!row) return res.status(404).json({ error: "Order not found." });
      if (!canDraftSwppp(row.data)) return res.status(409).json({ error: "SWPPP drafts are only for Texas construction orders received from December 23, 2026 on." });
      const template = await currentTemplate(pool, "name, file");
      if (!template) return res.status(409).json({ error: "The Texas base file has not been added yet." });
      const draft = fillSwpppTemplate(template.file, row.data);
      res.set("Cache-Control", "no-store").json({ name: draft.name, checks: draft.checks, file: draft.file.toString("base64") });
    } catch (error) {
      console.error("[swppp-draft] draft failed:", error.message);
      res.status(500).json({ error: "The draft could not be made." });
    }
  });
}
