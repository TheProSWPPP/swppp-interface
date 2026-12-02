import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import ProjectDetail from "./components/ProjectDetail";
import ProjectList from "./components/ProjectList";
import { projects } from "./data";

const examples = [
  ["Yes", "No", undefined, true, false, false],
  ["", "yes", " YES ", false, true, true],
  ["No", undefined, "0", false, false, false],
] as const;

it.each(examples)("renders saved order options %s / %s / %s on both screens", (print, inspection, portal, showPrint, showInspection, showPortal) => {
  const project = { ...projects[0], needHardCopy: print, certifiedInspection: inspection, eportalAccess: portal };
  const list = renderToStaticMarkup(createElement(ProjectList, {
    projects: [project], onSelectProject: vi.fn(), onDeleteProject: vi.fn(), onBulkDeleteProjects: vi.fn(),
  }));
  const detail = renderToStaticMarkup(createElement(ProjectDetail, {
    project, onBack: vi.fn(), onDelete: vi.fn(), onUpdate: vi.fn(),
  }));
  expect(list.includes("Hard Copy</span>")).toBe(showPrint);
  expect(list.includes("Certified</span>")).toBe(showInspection);
  expect(list.includes("E-Portal</span>")).toBe(showPortal);
  expect(detail.includes('title="Hard Copy Needed"')).toBe(showPrint);
  expect(detail.includes('title="Certified Inspection Required"')).toBe(showInspection);
  expect(detail.includes('title="E-Portal Access Required"')).toBe(showPortal);
});
