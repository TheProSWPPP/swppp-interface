import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import MissingInfoDraft from "./components/MissingInfoDraft";
import { missingInfoDraft } from "./missingInfoDraft";
import type { Project } from "./data";

const p = {
  status: "Pending Review",
  id: "demo",
  projectName: "Pine Grove",
  contactName: "Jamie Doe",
  email: "jamie@example.invalid",
  projectAddress: "1 Main",
  projectStartDate: "2026-01-01",
  projectFinishDate: "2026-11-01",
  specialRequirements: "INTERNAL_ONLY",
  ms4Operator: "[VERIFY MS4] private",
  generationNote: "DO NOT COPY",
  environmentLookupNotes: { overall: "LOOKUP_NOTE" },
  county: "",
  state: "",
  landDisturbanceArea: 0,
} as Project;
describe("customer request drafts", () => {
  it("only includes customer questions, without touching or copying internal data", () => {
    const source = structuredClone(p);
    const draft = missingInfoDraft(p)!;
    expect(draft.subject).toContain(p.projectName);
    expect(draft.body).toContain("Hi Jamie,");
    expect(draft.body).toContain("latest civil drawings");
    expect(draft.body).toContain("description");
    expect(draft.body).toContain("activities");
    expect(draft.body).not.toMatch(
      /INTERNAL_ONLY|MS4|LOOKUP_NOTE|DO NOT COPY|county|dates|address|in acres|jamie@/i,
    );
    expect(p).toEqual(source);
  });
  it.each([
    { plansUploaded: true },
    { civilDrawingsLink: "https://example.invalid" },
    { folderLink: "https://example.invalid/folder" },
    { planAnalysisDate: "2026-01-01" },
    { planAnalysisRaw: { summary: "reviewed" } },
    { isIndustrial: true },
  ])("does not ask for drawings or plan details when staff should check first %o", (fields) => {
    expect(missingInfoDraft({ ...p, ...fields })).toBeNull();
    const draft = missingInfoDraft({ ...p, ...fields, projectAddress: " " })!;
    expect(draft.body).toContain("site address");
    expect(draft.body).not.toMatch(/drawings|description|activities|in acres/);
  });
  it("respects existing descriptions and activity details while asking for exact acreage for ranges", () => {
    const draft = missingInfoDraft({
      ...p,
      landDisturbanceArea: "1 - 5 Acres" as unknown as number,
      swpppProjectDescription: "Existing",
      sequenceActivities: "Grading",
    })!;
    expect(draft.body).toContain("exact area");
    expect(draft.body).not.toMatch(/activities|description/);
  });
  it("asks for only the missing date and normalizes multi-line project names", () => {
    const draft = missingInfoDraft({
      ...p,
      projectName: "One\nRoad",
      contactName: "-",
      plansUploaded: true,
      projectStartDate: "",
    })!;
    expect(draft.subject).not.toMatch(/\n/);
    expect(draft.body).toMatch(/Hello,[\s\S]*planned start date\?/);
    expect(draft.body).not.toContain("finish");
  });
  it.each(["Generated", "Ready", "Complete", "Approved for Generation", "Manual Processing"] as const)(
    "never solicits information for %s",
    (status) => {
      expect(missingInfoDraft({ ...p, status })).toBeNull();
    },
  );
  it("offers no address to copy when the order has none", () => {
    const html = renderToStaticMarkup(createElement(MissingInfoDraft, { project: { ...p, email: "" }, pending: false }));
    expect(html).toContain("No email on file");
    expect(html).not.toContain("Copy email address");
  });
  it("has editing and copying only, without any submit or outbound link", () => {
    const html = renderToStaticMarkup(createElement(MissingInfoDraft, { project: p, pending: false }));
    expect(html).toContain("Copy message");
    expect(html).toContain("Copy subject");
    expect(html).toContain("Copy email address");
    expect(html).toContain("Nothing is sent from here.");
    expect(html).not.toMatch(/mailto:|type="submit"|href=|action=|>Send</);
  });
});
