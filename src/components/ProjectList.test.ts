import { projectQueue } from "../documentQueue";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Project, ProjectStatus } from "../data";
import ProjectList from "./ProjectList";

const make = (i: number, status: ProjectStatus): Project =>
  ({
    id: `p${i}`,
    projectName: `Project ${i}`,
    email: `buyer${i}@example.invalid`,
    status,
    dateReceived: "2026-10-01",
    dueDate: "2026-10-29 10:29:00",
    specialRequirements: "",
    latitude: "",
    longitude: "",
    soilData: "",
    endangeredSpecies: "",
    waterway: "",
    landDisturbanceArea: 0,
  }) as Project;

const render = (projects: Project[]) =>
  renderToStaticMarkup(
    createElement(ProjectList, {
      projects,
      onSelectProject: () => {},
      onDeleteProject: () => {},
      onBulkDeleteProjects: () => {},
    }),
  );

describe("ProjectList", () => {
  const projects = [
    ...Array.from({ length: 30 }, (_, i) => make(i, "Ready")),
    ...Array.from({ length: 4 }, (_, i) => make(100 + i, "Approved for Generation")),
    make(200, "Pending Review"),
  ];

  it("opens on all projects in received order even when due dates disagree", () => {
    const html = render([
      { ...make(1, "Pending Review"), dateReceived: "11/30/26", dueDate: "2026-12-30" },
      { ...make(2, "Generated"), dateReceived: "2026-12-11 13:15:00", dueDate: "2026-12-01" },
      { ...make(3, "Ready"), dateReceived: "2026-12-11 15:00:00", dueDate: "2026-12-05" },
      { ...make(4, "Pending Review"), dateReceived: "unknown", dueDate: "2026-12-10" },
    ]);
    expect(html).toContain('<option value="newest" selected="">Newest first</option>');
    expect([...html.matchAll(/data-project-id="([^"]+)"/g)].map((m) => m[1])).toEqual([
      "p3",
      "p2",
      "p1",
      "p4",
    ]);
  });

  it("filter counts include every listed status", () => {
    const html = render(projects);
    expect(html).toContain('aria-label="Generated / ready (30)"');
    expect(html).toContain('aria-label="Being prepared (4)"');
    expect(html).toContain('aria-label="Needs review (1)"');
    expect(html).toContain('aria-label="New requests (0)"');
  });

  it("renders one page of projects with a plain show-more control", () => {
    const html = render(projects);
    expect(html.match(/data-project-id=/g)?.length).toBe(25);
    expect(html).toContain("Showing 25 of 35 projects");
    expect(html).toContain("Show 10 more");
    expect(html).toContain("Due Oct 29, 2026, 10:29 AM");
  });

  it("has no show-more control when everything fits", () => {
    expect(render(projects.slice(0, 5))).not.toContain("more</button>");
  });

  it("shows generated orders and distinct failed attempts under matching tab and filter labels", () => {
    const html = render([
      make(1, "Generated"),
      make(2, "Generation Incomplete"),
      make(3, "Generation Failed"),
      make(4, "Pending Review"),
    ]);
    expect(html).toContain('aria-label="Generated / ready (1)"');
    expect(html).toContain('aria-label="Needs review (3)"');
    expect(html).toContain('<option value="ready">Generated / ready (1)</option>');
    expect(html).toContain('<option value="review">Needs review (3)</option>');
    expect(html).toContain(">Generation Incomplete</span>");
    expect(html).toContain(">Generation Failed</span>");
    expect(html).toContain(">Pending review</span>");
  });
});

describe("queue sorting and search", () => {
  const today = new Date(2026, 11, 14, 12);
  const rows = [
    {
      ...make(1, "Pending Review"),
      dueDate: "2026-10-10",
      companyName: "Example Company",
      city: "Lexington",
      state: "Kentucky",
    },
    { ...make(2, "Ready"), dueDate: "2026-12-15 09:00:00", dateReceived: "12/13/26" },
    { ...make(3, "New"), dueDate: "2026-12-14 08:00:00", dateReceived: "12/14/26" },
    { ...make(4, "Approved for Generation"), dueDate: "2026-10-15", generationState: "legacy" as const },
    { ...make(5, "Generated"), dueDate: "unknown" },
  ];
  it("keeps earlier work today visible, then upcoming, recent history and unreadable deadlines", () => {
    const input = structuredClone(rows);
    expect(projectQueue(rows, "", "all", "due", today).rows.map((r) => r.project.id)).toEqual([
      "p3",
      "p2",
      "p4",
      "p1",
      "p5",
    ]);
    expect(rows).toEqual(input);
  });
  it("orders newest and alphabetical independently, preserving arrival order for ties", () => {
    expect(projectQueue(rows, "", "all", "newest", today).rows.map((r) => r.project.id)).toEqual([
      "p3",
      "p2",
      "p1",
      "p4",
      "p5",
    ]);
    expect(projectQueue([...rows].reverse(), "", "all", "name", today).rows.map((r) => r.project.id)).toEqual(
      ["p1", "p2", "p3", "p4", "p5"],
    );
  });
  it("counts search matches before status filtering, and keeps past approvals within review", () => {
    const filtered = projectQueue(rows, "ky LEXINGTON example", "review", "due", today);
    expect(filtered.counts).toEqual({
      daily: 0,
      older: 1,
      all: 1,
      historical: 0,
      new: 0,
      review: 1,
      ready: 0,
      progress: 0,
    });
    expect(filtered.rows[0].project.id).toBe("p1");
    const history = projectQueue(rows, "buyer", "historical", "due", today);
    expect(history.counts).toEqual({
      daily: 1,
      older: 2,
      all: 5,
      historical: 1,
      new: 1,
      review: 2,
      ready: 2,
      progress: 0,
    });
    expect(history.rows.map((r) => r.project.id)).toEqual(["p4"]);
  });
  it("keeps an order without documents in daily work for 60 days", () => {
    const input = [
      { ...make(1, "Pending Review"), dateReceived: "2026-10-16 00:00:00", folderLink: "" },
      { ...make(2, "Pending Review"), dateReceived: "2026-10-15 23:59:59", folderLink: "" },
      { ...make(3, "Pending Review"), dateReceived: "2026-10-16 00:00:00", folderLink: "https://example.invalid/f" },
    ];
    const ids = (tab: "daily" | "older") => projectQueue(input, "", tab, "newest", today).rows.map((r) => r.project.id);
    expect(ids("daily")).toEqual(["p1"]);
    expect(ids("older").sort()).toEqual(["p2", "p3"]);
    for (const folderLink of ["#", "N/A", " ", false, null])
      expect(projectQueue([{ ...input[0], folderLink: folderLink as string }], "", "daily", "newest", today).rows).toHaveLength(1);
  });
  it("uses receipt days for pending reviews, preserving undated orders, failed runs and active jobs", () => {
    const folderLink = "https://example.invalid/f";
    const input = [
      { ...make(1, "Pending Review"), folderLink, dateReceived: "2026-12-01 00:00:00", dueDate: "2026-10-10" },
      { ...make(2, "Pending Review"), folderLink, dateReceived: "2026-11-30 23:59:59", dueDate: "2027-01-02" },
      { ...make(3, "Pending Review"), dateReceived: "unknown", dueDate: "2026-01-01" },
      { ...make(4, "Generation Failed"), dueDate: "2026-01-01" },
      { ...make(5, "Processing"), dueDate: "2026-01-01" },
      { ...make(6, "Approved for Generation"), dueDate: "2026-01-01", generationState: "current" as const },
      { ...make(7, "Pending Review"), dateReceived: "12/14/26", dueDate: "2027-01-01" },
      { ...make(8, "Approved for Generation"), dueDate: "2026-01-01", generationState: "legacy" as const },
      { ...make(9, "Generated"), dueDate: "2026-11-15" },
    ];
    const before = structuredClone(input);
    expect(projectQueue(input, "", "daily", "newest", today).rows.map((r) => r.project.id)).toEqual([
      "p7",
      "p1",
      "p4",
      "p5",
      "p6",
      "p3",
    ]);
    const daily = projectQueue(input, "", "daily", "due", today);
    expect(daily.rows.map((r) => r.project.id).sort()).toEqual(["p1", "p3", "p4", "p5", "p6", "p7"]);
    expect(daily.counts).toMatchObject({ daily: 6, older: 2, all: 9, ready: 1, historical: 1 });
    expect(projectQueue(input, "", "older", "due", today).rows.map((r) => r.project.id)).toEqual([
      "p2",
      "p8",
    ]);
    expect(input).toEqual(before);
  });
});

it("shows staff checks, rush and overdue cues without moving older requests ahead of new ones", () => {
  const items = [
    {
      ...make(1, "Pending Review"),
      dateReceived: "2020-03-01",
      dueDate: "2020-03-04",
      "24hrTurnaround": "Yes",
      queueReview: ["Check county", "Verify plans"],
    },
    { ...make(2, "Generated"), dateReceived: "2020-03-02", dueDate: "2020-03-03" },
  ];
  const html = render(items);
  expect(html.indexOf('data-project-id="p2"')).toBeLessThan(html.indexOf('data-project-id="p1"'));
  expect(html).toContain("Check county · Verify plans");
  expect(html).toContain("24h rush · Overdue");
  expect(html.match(/Overdue/g)).toHaveLength(1);
});
