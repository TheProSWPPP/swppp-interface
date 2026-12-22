import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import LeadImportHistory, { StoredRow } from "./LeadImportHistory";
import type { LeadImportJob, LeadImportRow } from "../lib/leadUploadApi";

const job: LeadImportJob = {
  id: "synthetic-done", filename: "synthetic.csv", status: "done",
  total_rows: 3, cleaned_rows: 2, uploaded_rows: 1, error_message: null,
  created_at: "2026-10-08T10:00:00Z", updated_at: "2026-10-08T10:01:00Z",
};

describe("recorded import history", () => {
  it("retains the stored MBT company and never substitutes cleaned values for absent source data", () => {
    const row: LeadImportRow = {
      id: "row-1", row_index: 0, status: "rejected", pipedrive_lead_id: null,
      raw_data: { "Project Title": "Raw project", "Winning Bidder": "Raw contractor" },
      cleaned_data: { "Project Title": "Clean project", Company: "Clean company" },
      error_message: null, updated_at: "2026-10-08T10:00:00Z",
    };
    const html = renderToStaticMarkup(createElement(StoredRow, { row, expanded: true, onToggle: () => {} }));
    expect(html).toContain("Company in the file: Raw contractor");
    expect(html).toContain("Email in the file: Missing");
    expect(html).toContain("Left out");
    expect(html).not.toContain("Open in Pipedrive");
    const sent = renderToStaticMarkup(createElement(StoredRow, { row: { ...row, status: "uploaded", pipedrive_lead_id: "11111111-2222-3333-4444-555555555555" }, expanded: false, onToggle: () => {} }));
    expect(sent).toMatch(/<a href="[^"]*11111111-2222-3333-4444-555555555555"[^>]*>Open in Pipedrive/);
    expect(html).toContain("After tidying");
    expect(html).toContain("Clean company");
  });

  it("escapes stored row strings and shows absent cleaned fields as missing", () => {
    const row: LeadImportRow = {
      id: "row-2", row_index: 1, status: "error", pipedrive_lead_id: null,
      raw_data: { "Project Title": "<script>alert(1)</script>", Email: null },
      cleaned_data: null, error_message: "Source parse failed", lookup_message: "Waiting for Apollo lead credits.",
      updated_at: "2026-10-08T10:00:00Z",
    };
    const html = renderToStaticMarkup(createElement(StoredRow, { row, expanded: true, onToggle: () => {} }));
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain("Email in the file: Missing");
    expect(html).toContain("Problem: Source parse failed");
    expect(html).toContain("Waiting for Apollo lead credits.");
    expect(html).toMatch(/After tidying<\/h4><p[^>]*>Missing<\/p>/);
  });

  it("identifies stored evidence limits before any row request", () => {
    const html = renderToStaticMarkup(createElement(LeadImportHistory, { job }));
    expect(html).toContain("What happened to each row");
    expect(html).toContain("synthetic.csv");
    expect(html).toContain("Changes made in Pipedrive since then are not shown here");
    expect(html).not.toMatch(/<a\b|href=|>Approve<|>Delete<|>Restore</);
  });

  it("labels a failed job as partial and keeps row review available", () => {
    const html = renderToStaticMarkup(createElement(LeadImportHistory, { job: { ...job, status: "error", error_message: "Partial import" } }));
    expect(html).toContain("This import stopped with a problem");
    expect(html).toContain("Partial import");
    expect(html).toContain("Left out");
    expect(html).toContain("Search these rows");
  });
});
