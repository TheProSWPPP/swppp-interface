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
  expect(button(html, "I checked the drawings: 4.85 acres is correct")).toBeDefined();
  expect(button(html, "Approve &amp; Generate")).toMatch(/\sdisabled=""/);
  expect(html).toContain("The drawings scan was a rough estimate, and 4.85 acres is close to 5 acres");
});

it("opens approval once confirmed and keeps the estimate label", () => {
  const html = render({ acreageConfirmed: { scan: "", acres: 4.85, drawings: "" } });
  expect(button(html, "I checked the drawings")).toBeUndefined();
  expect(button(html, "Approve &amp; Generate")).not.toMatch(/\sdisabled=""/);
  expect(html).toContain("Rough estimate from the drawings scan.");
});

it("asks for a number when the scan has one and the order does not", () => {
  const html = render({ landDisturbanceArea: "See Civil Drawings" as unknown as number });
  expect(html).toContain("the order has no acreage number");
  expect(button(html, "I checked the drawings")).toBeUndefined();
  expect(button(html, "Approve &amp; Generate")).toMatch(/\sdisabled=""/);
});

it("leaves clear acreage and industrial orders alone", () => {
  const clear = { estimatedDisturbedArea: { value: 3 }, evidence: { estimatedDisturbedArea: { confidence: "low" } } };
  expect(render({ landDisturbanceArea: 3, planAnalysisRaw: clear })).not.toContain("acreage on the drawings before approving");
  const industrial = render({ isIndustrial: true });
  expect(button(industrial, "I checked the drawings")).toBeUndefined();
  expect(button(industrial, "Confirm Manual Processing")).not.toMatch(/\sdisabled=""/);
});

it("shows the package size that matches the acreage", () => {
  expect(render({ landDisturbanceArea: 10.41, planAnalysisRaw: undefined })).toContain("Texas Large");
  expect(render({ landDisturbanceArea: 2 })).toContain("Texas Small");
});
