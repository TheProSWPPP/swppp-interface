import { describe, it, expect } from "vitest";
import { projectListSummary } from "../projectListView.js";

describe("projectListSummary", () => {
  it("retains queue display fields and strips heavy detail-only blobs", () => {
    const full = {
      id: "1796767",
      projectName: "Gregg County Agricultural Office",
      companyName: "Hendrix & ARP",
      email: "buyer@example.com",
      projectAddress: "1337 FM 1844, Longview, TX",
      status: "Generated",
      dateReceived: "12/08/26",
      dueDate: "12/11/26",
      stateTemplateName: "Texas",
      "24hrTurnaround": "Yes",
      folderLink: "https://www.dropbox.com/home/Working%20Customer%20SWPPP/%231%20New%20Job%20Orders/Gregg",
      planAnalysisRaw: { huge: "x".repeat(50000) },
      planAnalysisSummary: "Long summary",
      sequenceActivities: "Long sequence",
      generation: { schemaVersion: 1, runId: "r1", contextDigest: "abc", outputs: {}, events: [] },
    };

    const summary = projectListSummary(full);
    expect(summary.id).toBe("1796767");
    expect(summary.projectName).toBe("Gregg County Agricultural Office");
    expect(summary.status).toBe("Generated");
    expect(summary["24hrTurnaround"]).toBe("Yes");
    expect(summary.generationState).toBe("stale");
    expect(summary).not.toHaveProperty("planAnalysisRaw");
    expect(summary).not.toHaveProperty("planAnalysisSummary");
    expect(summary).not.toHaveProperty("generation");
    expect(summary).not.toHaveProperty("sequenceActivities");
  });
});

describe("read-only staff checks", () => {
  const pending = {
    id: "123",
    status: "Pending Review",
    projectName: "Pine Grove",
    state: "KY",
    county: "Fayette",
    projectAddress: "1 Main",
    email: "contact@example.invalid",
    projectDescription: "Never project this narrative",
    sequenceActivities: "Private construction details",
    projectStartDate: "2026-01-01",
    projectFinishDate: "2026-11-01",
    plansUploaded: false,
    landDisturbanceArea: "1 - 5 Acres",
    environmentLookupStatus: { ms4: "inferred" },
    environmentLookupNotes: { ms4: "Private lookup details" },
    civilDrawingsLink: "https://example.invalid/private-drawings",
  };
  it("only projects check labels and never changes the underlying order", () => {
    const orig = structuredClone(pending);
    const summary = projectListSummary(pending);
    expect(summary.queueReview).toEqual(["Verify plans", "Confirm acreage", "Review site data"]);
    expect(JSON.stringify(summary)).not.toMatch(/Private|narrative|private-drawings|inferred/);
    expect(pending).toEqual(orig);
  });
  it("distinguishes no plan link from staff verification and does not trust input labels", () => {
    expect(
      projectListSummary({ ...pending, civilDrawingsLink: "", queueReview: ["fake"] }).queueReview,
    ).toContain("Locate plans");
    expect(
      projectListSummary({
        ...pending,
        plansUploaded: true,
        landDisturbanceArea: 0,
        environmentLookupStatus: {},
      }),
    ).not.toHaveProperty("queueReview");
    expect(projectListSummary({ ...pending, status: "Generated" })).not.toHaveProperty("queueReview");
    expect(projectListSummary({ ...pending, isIndustrial: true }).queueReview).not.toContain("Verify plans");
  });
  it("does not fail the whole list for a malformed legacy field", () => {
    expect(
      projectListSummary({ ...pending, county: 123, sequenceActivities: [], civilDrawingsLink: false })
        .queueReview,
    ).toEqual(expect.arrayContaining(["Check county", "Add activity sequence"]));
  });
});
