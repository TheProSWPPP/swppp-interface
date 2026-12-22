import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { Project } from "../data";
import ProjectDetail from "./ProjectDetail";

const render = (more: Partial<Project>) =>
  renderToStaticMarkup(createElement(ProjectDetail, {
    project: {
      id: "p", projectName: "Synthetic", status: "Pending Review", plansUploaded: true, state: "Texas", stateTemplateName: "Texas Small",
      landDisturbanceArea: 4.85, specialRequirements: "Estimated Area Disturbed: 1 - 5 Acres",
      planAnalysisRaw: { estimatedDisturbedArea: { value: 4.85 }, evidence: { estimatedDisturbedArea: { confidence: "low" } } }, ...more,
    } as unknown as Project,
    onBack: () => {}, onUpdate: () => {}, onDelete: () => {},
  }));
const button = (html: string, label: string) => html.match(/<button\b(?:(?!<\/button>).)*<\/button>/gs)?.find((b) => b.includes(label));

it("asks staff to confirm a rough acreage before approval", () => {
  const html = render({});
  expect(button(html, "4.85 acres is correct")).toBeDefined();
  expect(button(html, "Confirm the acreage to approve")).toBeDefined();
  expect(button(html, "Approve &amp; Generate")).toMatch(/\sdisabled=""/);
  expect(html).toContain("The drawings scan is only a rough estimate. 4.85 acres is close to 5 acres");
});

it("opens approval once confirmed", () => {
  const html = render({ acreageConfirmed: { scan: "", acres: 4.85, drawings: "" } });
  expect(button(html, "is correct")).toBeUndefined();
  expect(button(html, "Approve &amp; Generate")).not.toMatch(/\sdisabled=""/);
  expect(html).toContain("Acreage confirmed");
  expect(html).not.toContain("Rough estimate from the drawings scan.");
});

it("offers the scan result when the order has no number", () => {
  const html = render({ landDisturbanceArea: "See Civil Drawings" as unknown as number });
  expect(html).toContain("The order says &quot;See Civil Drawings&quot;. The drawings scan found 4.85 acres.");
  expect(html).not.toContain("Enter an exact number");
  expect(button(html, "4.85 acres is correct")).toBeDefined();
  expect(button(html, "Approve &amp; Generate")).toMatch(/\sdisabled=""/);
});

it("leaves clear acreage and industrial orders alone", () => {
  const clear = { estimatedDisturbedArea: { value: 3 }, evidence: { estimatedDisturbedArea: { confidence: "low" } } };
  expect(render({ landDisturbanceArea: 3, planAnalysisRaw: clear })).not.toContain("Check the drawings");
  const industrial = render({ isIndustrial: true });
  expect(button(industrial, "is correct")).toBeUndefined();
  expect(button(industrial, "Confirm Manual Processing")).not.toMatch(/\sdisabled=""/);
});

it("shows the package size that matches the acreage", () => {
  expect(render({ landDisturbanceArea: 10.41, planAnalysisRaw: undefined })).toContain("Texas Large");
  expect(render({ landDisturbanceArea: 2 })).toContain("Texas Small");
});

it("offers both numbers when the scan and the order differ", () => {
  const html = render({ landDisturbanceArea: 4.2, planAnalysisRaw: { estimatedDisturbedArea: { value: 7 }, evidence: { estimatedDisturbedArea: { confidence: "high" } } } });
  expect(html).toContain("The order says 4.2 acres, but the drawings scan found 7.");
  for (const label of ["4.2 acres is correct", "7 acres is correct"]) expect(button(html, label)).toBeDefined();
});

it("tells staff to reopen a generated order, where the acreage is locked", () => {
  const html = render({ status: "Generated" });
  expect(html).toContain("To confirm or correct it, use “Reopen for review”.");
  expect(button(html, "is correct")).toBeUndefined();
});

it("names the other county next to the county field", () => {
  const p = { county: "Travis", projectDescription: "A site in Hays County." };
  expect(render(p)).toContain("names a different county: Hays.");
  expect(render(p)).toContain("Check county (description says Hays)");
  expect(render({ ...p, projectDescription: "A site in Travis County." })).not.toContain("names a different county");
});

it("puts the checklist and the approve button first until the order is approved", () => {
  const at = (html: string, id: string) => html.indexOf(`id="order-${id}"`);
  const open = render({});
  expect(at(open, "actions")).toBeLessThan(at(open, "documents"));
  expect(open.split('id="order-actions"')[1].split("</section>")[0]).toContain("Before generation");
  expect(open).toContain("This order needs 6 documents");
  for (const status of ["Generated", "Ready", "Manual Processing"] as const) {
    const html = render({ status });
    expect(at(html, "documents")).toBeLessThan(at(html, "actions"));
    expect(html.match(/aria-label="Document readiness"/g)).toHaveLength(1);
  }
});
