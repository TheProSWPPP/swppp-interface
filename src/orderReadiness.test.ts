import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { GenerationOutput, Project } from "./data";
import OrderReadiness from "./components/OrderReadiness";
import { deliveryChecks, inputChecks, knownTemplate, preparationNote } from "./orderReadiness";
import { getOrderEnvironmentReview } from "./orderReview";
import { getTemplateName, STATE_TEMPLATES } from "./templates";
import { orderFiles } from "./orderFiles";

const pending = {
  status: "Pending Review",
  stateTemplateName: "Kentucky",
  state: "KY",
  county: "Fayette",
  projectAddress: "1 Main, Lexington, KY",
  projectStartDate: "2026-12-01",
  projectFinishDate: "2027-01-01",
  projectDescription: "Site improvements",
  sequenceActivities: "Grading",
  email: "test@example.invalid",
  landDisturbanceArea: 0,
  plansUploaded: true,
  waterway: "Creek",
  soilData: "Loam",
  endangeredSpecies: "Bat",
  ms4Operator: "City",
  environmentLookupStatus: {
    waterway: "complete",
    soil: "complete",
    species: "complete",
    ms4: "approved-order-input",
  },
} as Project;
function checks(fields: Partial<Project> = {}) {
  const p = { ...pending, ...fields };
  return inputChecks(p, getOrderEnvironmentReview(p));
}
const generated: Project = { ...pending, status: "Generated" };
const folder = ["job_order", "cover_letter", "site_notice"].map((documentKey) => ({ documentKey }));
function withOutput(outcome: GenerationOutput["outcome"]): Project {
  return {
    ...generated,
    generationState: "current",
    generation: {
      schemaVersion: 1,
      runId: "test",
      approvedAt: "2026-12-01",
      contextDigest: "test",
      events: [],
      outputs: { job_order: { documentKey: "job_order", outcome } },
    },
  };
}
describe("document readiness", () => {
  it("uses the current fields, with no gaps on a complete order including zero acreage", () => {
    expect(checks()).toEqual([]);
    const issues = checks({
      projectDescription: " ",
      sequenceActivities: "",
      county: "",
      landDisturbanceArea: "See plans" as unknown as number,
      projectFinishDate: "2026-01-01",
    });
    expect(issues.map((i) => i.label)).toEqual([
      "Project county",
      "Disturbed acreage",
      "Project description",
      "Sequence of activities",
      "Finish precedes start",
    ]);
    expect(issues.every((i) => !i.required)).toBe(true);
  });
  it("separates approval holds from advisory checks and honors manual routing", () => {
    const fields = {
      plansUploaded: false,
      environmentLookupNotes: { overall: "State check: order says KY, address geocodes to OH" },
    };
    expect(
      checks(fields)
        .filter((i) => i.required)
        .map((i) => i.target),
    ).toEqual(["order-verify-plans", "order-input-state"]);
    expect(checks({ ...fields, isIndustrial: true }).some((i) => i.required)).toBe(false);
    expect(
      checks({
        ...fields,
        plansUploaded: true,
        state: "OH",
        projectAddress: "1 Main, Columbus, OH 43215",
      }).some((i) => i.required),
    ).toBe(false);
  });
  it("links to a single lookup or groups multiple without repeating warning text", () => {
    expect(checks({ ms4Operator: "" })).toEqual([
      { label: "MS4 operator", target: "order-field-ms4", required: false },
    ]);
    expect(checks({ ms4Operator: "", waterway: "" })).toEqual([
      { label: "Waterbodies, MS4 operator", target: "order-environment", required: false },
    ]);
  });
  it("counts types, never totals unrelated PDFs or chooses between two job orders", () => {
    const files = [...folder, folder[0], { documentKey: "other" }];
    const copy = structuredClone(files);
    expect(deliveryChecks(generated, files)).toEqual({
      matches: 2,
      total: 3,
      issues: [
        { name: "SWPPP", reason: "Check with OPS" },
        { name: "Job Order PDF", reason: "Choose from 2 PDFs" },
      ],
    });
    expect(files).toEqual(copy);
  });
  it.each(["failed", "review_required", "not_configured"] as const)(
    "keeps %s visible despite an older matching PDF",
    (outcome) => {
      const p = withOutput(outcome);
      expect(deliveryChecks(p, folder).matches).toBe(2);
      expect(deliveryChecks(p, folder).issues.map((i) => i.name)).toContain("Job Order PDF");
      expect(
        deliveryChecks({ ...p, generationState: "stale" }, folder).issues.map((i) => i.name),
      ).not.toContain("Job Order PDF");
    },
  );
  it("does not claim files are missing on failed, disabled or unsupported folder access", () => {
    expect(deliveryChecks(generated, null).issues).toEqual([]);
    expect(deliveryChecks(generated, []).issues).toHaveLength(4);
    expect(deliveryChecks(withOutput("produced"), []).issues.at(-1)?.reason).toBe("Check recorded output");
    expect(
      deliveryChecks({ ...generated, jobOrderLink: "https://example.invalid/job.pdf" }, null).issues.at(-1)
        ?.reason,
    ).toBe("Check recorded link");
  });
  it("uses template-specific manual items and a single universal job order", () => {
    for (const template of STATE_TEMPLATES) {
      const files = orderFiles({ ...generated, stateTemplateId: template.id });
      expect(files.targets.filter((n) => n.startsWith("Job Order"))).toEqual(["Job Order PDF"]);
    }
    expect(
      deliveryChecks({ ...generated, stateTemplateName: "South Carolina" }, folder).issues,
    ).toContainEqual({ name: "NOI", reason: "Check manually" });
    const unknown = "6a3af4930441bb47d86bf975";
    expect(knownTemplate({ ...generated, stateTemplateId: unknown })).toBe(false);
    expect(getTemplateName(unknown)).toBeUndefined();
  });
  it("does not infer delivery from status, hides missing-file guesses while loading and flags hard copies", () => {
    const project = { ...generated, needHardCopy: "Yes" };
    const review = getOrderEnvironmentReview(project);
    const render = (folder: "ready" | "loading" | "error" | "missing") =>
      renderToStaticMarkup(createElement(OrderReadiness, { project, review, folder, files: [] }));
    expect(render("loading")).not.toContain("No matching PDF");
    expect(render("error")).toContain("Couldn’t load the Dropbox file list");
    expect(render("missing")).toContain("Couldn’t confirm the Dropbox folder for this order");
    expect(render("missing")).not.toContain("ready for review");
    expect(render("ready")).toContain("<b>Hard copy</b><span>Requested</span>");
    expect(render("ready")).not.toContain("Ready to deliver");
  });
});

describe("document preparation summary", () => {
  const ops = "Remaining package documents need OPS review: SWPPP.";
  const env = "Environmental lookup notes need staff review.";
  const project: Project = { ...generated, generationState: "legacy", generationNote: ops + " " + env, needHardCopy: "Yes" };
  function render(p: Project, files = folder) {
    return renderToStaticMarkup(createElement(OrderReadiness, {
      project: p, review: getOrderEnvironmentReview(p), folder: "ready",
      files: files.map(({ documentKey }, i) => ({
        documentKey, name: documentKey + ".pdf", id: String(i), rev: "1",
        size: 10, serverModified: "", editableCandidate: false,
      })),
    }));
  }
  it("counts automated files separately from the staff plan and printing request", () => {
    const html = render(project);
    expect(html).toContain("Document preparation");
    expect(html).toContain("3 of 3 ready for review");
    expect(html).toContain("Based on Dropbox filenames");
    expect(html).toContain("<b>SWPPP plan</b><span>Awaiting OPS review</span>");
    expect(html).toContain("<b>Hard copy</b><span>Requested</span>");
    expect(html).not.toContain("No matching PDF");
    expect(render(project, [...folder, { documentKey: "swppp" }])).not.toContain("Awaiting OPS review");
    expect(render({ ...project, needHardCopy: "No" })).not.toContain("Hard copy");
  });
  it("shows a count without claiming readiness when a file needs attention or the inputs changed", () => {
    expect(render(project, folder.slice(0, 2))).toContain("2 of 3 matched");
    expect(render(project, [...folder, folder[0]])).toContain("2 of 3 matched");
    expect(render(withOutput("failed"))).toContain("Generation failed");
    expect(render({ ...project, generationState: "stale" })).not.toContain("ready for review");
    expect(render({ ...project, stateTemplateName: "Unknown" })).not.toContain("ready for review");
    expect(render({ ...project, status: "Generation Failed" })).not.toContain("ready for review");
  });
  it("keeps plan output errors and does not infer a review request from a filename alone", () => {
    const p = withOutput("produced");
    p.generation!.outputs.swppp = { documentKey: "swppp", outcome: "failed" };
    expect(render(p, [...folder, { documentKey: "swppp" }])).toContain("<b>SWPPP plan</b><span>Generation failed</span>");
    expect(render(generated)).toContain("Check with OPS");
    expect(render(generated)).not.toContain("Awaiting OPS review");
  });
  it("suppresses only repeated notices and leaves the source intact", () => {
    const original = structuredClone(project);
    expect(preparationNote(project, true, true)).toBeUndefined();
    expect(preparationNote(project, true, false)).toBe(env);
    expect(preparationNote(project, false, true)).toBe(project.generationNote);
    const extra = "Check signed page before delivery.";
    expect(preparationNote({ ...project, generationNote: ops + " " + extra }, true, true)).toBe(extra);
    expect(preparationNote({ ...project, generationNote: extra }, true, true)).toBe(extra);
    expect(project).toEqual(original);
  });
});
