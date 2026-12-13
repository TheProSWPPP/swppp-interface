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
