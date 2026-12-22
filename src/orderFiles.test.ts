import {describe, expect, it} from "vitest";
import type {GenerationOutput, Project} from "./data";
import {orderFiles} from "./orderFiles";
import {deliveryChecks} from "./orderReadiness";
import {EITHER_NOI, getDocumentsForTemplate} from "./templates";

const oldFile = "https://example.invalid/prior.pdf";
const url = "https://example.invalid/current.pdf";
const record = (documentKey:string, outcome:GenerationOutput["outcome"], link?:string) => ({documentKey, outcome, url:link});
function order(state:Project["generationState"], outputs: Record<string,GenerationOutput>) {
  return {stateTemplateName:"Oklahoma", jobOrderLink:oldFile, generationState:state, generation:{outputs}} as Project;
}

it("lists the documents for the package size that generation uses", () => {
  const files = (stateTemplateName: string, landDisturbanceArea: unknown) =>
    orderFiles({ stateTemplateName, landDisturbanceArea } as Project).targets;
  for (const state of ["Arkansas", "Louisiana", "Mississippi", "Texas"])
    for (const saved of ["Small", "Large"]) {
      expect(files(`${state} ${saved}`, 5)).toEqual(files(`${state} Large`, null));
      expect(files(`${state} ${saved}`, 4.99)).toEqual(files(`${state} Small`, null));
      expect(files(`${state} ${saved}`, "10.41")).toEqual(files(`${state} Large`, null));
    }
  expect(files("Texas Small", 10.41)).toEqual(expect.arrayContaining(["NOI", "NOT"]));
  expect(files("Texas Large", "See Civil Drawings")).toEqual(files("Texas Large", null));
  expect(files("Florida", 40)).toEqual(files("Florida", null));
});

it("lists every possible document while the acreage is in doubt, and one package once confirmed", () => {
  const full = (name: string) => getDocumentsForTemplate(name);
  for (const state of ["Arkansas", "Louisiana", "Mississippi", "Texas"])
    for (const saved of ["Small", "Large"])
      for (const acres of [4.65, 5.25]) {
        const order = {
          stateTemplateName: `${state} ${saved}`, landDisturbanceArea: acres,
          planAnalysisRaw: { estimatedDisturbedArea: { value: acres }, evidence: { estimatedDisturbedArea: { confidence: "low" } } },
        } as unknown as Project;
        const either = (name: string) => (state === "Mississippi" && name.includes("NOI") ? EITHER_NOI : name);
        expect(orderFiles(order).targets).toEqual(expect.arrayContaining([...full(`${state} Small`), ...full(`${state} Large`)].map(either)));
        const size = acres >= 5 ? "Large" : "Small";
        expect(orderFiles({ ...order, acreageConfirmed: { scan: "", acres, drawings: "" } }).targets).toEqual([...full(`${state} ${size}`), "Job Order PDF"]);
      }
});

it("counts one Mississippi NOI once and keeps asking which one applies until the size is confirmed", () => {
  const held = {
    stateTemplateName: "Mississippi Small", landDisturbanceArea: 4.65, planAnalysisRaw: { estimatedDisturbedArea: { value: 4.65 } },
    generationState: "current", generation: { outputs: { noi: record("noi", "produced", url) } },
  } as unknown as Project;
  const names = (p: Project) => deliveryChecks(p, [{ documentKey: "noi" }]).issues.map((issue) => issue.name);
  expect(orderFiles(held).targets.filter((name) => name.includes("NOI"))).toEqual([EITHER_NOI]);
  expect(orderFiles(held).count).toBe(1);
  expect(names(held)).toContain(EITHER_NOI);
  const confirmed = { ...held, acreageConfirmed: { scan: "", acres: 4.65, drawings: "" } };
  expect(orderFiles(confirmed).targets).toContain("Small Construction NOI");
  expect(names(confirmed).filter((name) => name.includes("NOI"))).toEqual([]);
});

it("does not accept the other Mississippi NOI after the size is corrected", () => {
  const p = { stateTemplateName: "Mississippi Large", landDisturbanceArea: 3 } as unknown as Project;
  const issue = (project: Project) => deliveryChecks(project, [{ documentKey: "noi" }]).issues.find(({ name }) => name.includes("NOI"));
  expect(issue(p)).toEqual({ name: "Small Construction NOI", reason: "Check that the PDF is this type of NOI" });
  expect(issue({ ...p, landDisturbanceArea: 8 })).toBeUndefined();
});

it("keeps the saved filings while the acreage is missing or contradicts the customer", () => {
  const p = (landDisturbanceArea: unknown, value: unknown, answer = "", confidence = "high") => ({
    stateTemplateName: "Texas Large", landDisturbanceArea, specialRequirements: "Estimated Area Disturbed: " + answer,
    planAnalysisRaw: { estimatedDisturbedArea: { value }, evidence: { estimatedDisturbedArea: { confidence } } },
  }) as unknown as Project;
  for (const order of [p(null, 3), ...["4.65 acres", null, -1, true].map((value) => p(4.65, value, "More than 5 Acres")), { ...p(4.65, 0, "More than 5 Acres"), planAnalysisRaw: undefined }])
    expect(orderFiles(order).targets).toEqual(expect.arrayContaining(["NOI", "NOT"]));
  expect(orderFiles(p(3, 3, "1 - 5 Acres")).targets).not.toContain("NOI");
});

it("does not add large-site filings to a small site that is only close to 1 acre", () => {
  const order = { stateTemplateName: "Texas Small", landDisturbanceArea: 0.9, planAnalysisRaw: { estimatedDisturbedArea: { value: 0.9 } } } as unknown as Project;
  expect(orderFiles(order).targets).not.toContain("NOI");
});

describe("opt-in order file records", () => {
  it("matches template-specific receipts and counts only usable links", () => {
    const files=orderFiles(order("current", {noi:record("noi","produced",url),not:record("not","produced","#"),job_order:record("job_order","failed")}));
    expect(files.keys["NOI PDF Form"]).toBe("noi");
    expect(files.count).toBe(1);
    expect(files.jobLink).toBeUndefined();
  });
  it("uses a current job receipt before the order link, including receipts outside the template", () => {
    const files=orderFiles(order("current",{job_order:record("job_order","produced",url),site_notice:record("site_notice","review_required")}));
    expect(files.count).toBe(1);
    expect(files.jobLink).toBe(url);
    expect(files.targets).toContain("Construction Site Notice");
  });
  it("keeps earlier results separate from independently recorded links", () => {
    const files=orderFiles(order("stale",{job_order:record("job_order","produced",url)}));
    expect(files.jobLink).toBe(oldFile);
    expect(files.count).toBe(1);
    expect(files.earlier[0].link).toBe(url);
  });
  it("maps Mississippi Small Construction NOI without duplicating the NOI row", () => {
    const msProject = {
      stateTemplateName: "Mississippi Small",
      generationState: "current",
      generation: { outputs: { noi: record("noi", "produced", url) } },
    } as unknown as Project;
    const files = orderFiles(msProject);
    expect(files.keys["Small Construction NOI"]).toBe("noi");
    expect(files.targets.filter((t) => /\bNOI\b/i.test(t))).toHaveLength(1);
    expect(files.count).toBe(1);
  });
});
