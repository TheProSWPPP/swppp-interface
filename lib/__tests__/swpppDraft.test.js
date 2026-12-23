import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { acresOf, activityHeadings, checkSwpppTemplate, controlsFrom, fillSwpppTemplate, monthYear, parseWaterbodies, splitAddress, swpppDraftPlan, toDms } from "../swpppDraft.js";
import { LINES, order, swpppTemplate } from "./helpers/swpppTemplate.js";

const now = new Date("2026-12-23T18:00:00Z");
const fill = (changes, template = swpppTemplate()) => {
  const made = fillSwpppTemplate(template, order(changes), { now }), files = unzipSync(new Uint8Array(made.file)), xml = strFromU8(files["word/document.xml"]);
  const paragraphs = [...xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)].map(([paragraph]) => ({
    text: paragraph.replace(/<w:br\/>/g, "\n").replace(/<w:tab\/>/g, "\t").replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"), yellow: /w:highlight/.test(paragraph), xml: paragraph,
  }));
  const find = (start) => paragraphs.find((item) => item.text.startsWith(start));
  return { ...made, files, xml, paragraphs, find, text: paragraphs.map((item) => item.text).join("\n") };
};

describe("filling the template", () => {
  it("fills every blank, keeps the look and leaves other lines and files alone", () => {
    const draft = fill();
    expect(draft.name).toBe("Sample Clinic SWPPP_Draft.docm");
    expect(draft.text).not.toMatch(/<[A-Z]\w+>/);
    expect(draft.paragraphs[0]).toMatchObject({ text: "Sample Clinic", yellow: false });
    expect(draft.paragraphs[0].xml).toContain("<w:b/>");
    expect(draft.paragraphs[1].text).toBe("Sampleton, TX");
    expect(draft.find("December 23, 2026")).toBeTruthy();
    expect(draft.find("Location:").text).toBe("Location: 100 Test Road");
    expect(draft.find("Latitude").text).toBe("Latitude: 32° 30’ 00” N");
    expect(draft.find("i. Site Preparation").text).toBe("i. Site Preparation\nii. Utilities\niii. Paving");
    expect(draft.find("Keep this line")).toMatchObject({ yellow: true });
    expect([...draft.files["word/media/logo.bin"]]).toEqual([1, 2, 3]);
  });

  it("marks what a person must check and clears the marks on the rest", () => {
    const draft = fill();
    expect(draft.checks).toEqual(["Coordinates", "Sheet numbers", "Soils", "Waterbody and MS4 operator", "Best management practices"]);
    for (const start of ["Latitude", "Longitude", "Cover Sheet", "Erosion Control Plan", "• Sample Clay and Demo Loam", "The closest classified", "a.\t"]) expect(draft.find(start)?.yellow, start).toBe(true);
    for (const start of ["This project consists", "This project is intended", "The total area estimated", "The Whooping Crane"]) expect(draft.find(start)?.yellow, start).toBe(false);
    // Word needs the highlight before the underline.
    const kept = fill({ projectDescription: "Short" }).find("Short.").xml;
    expect(kept.indexOf("w:highlight")).toBeLessThan(kept.indexOf("<w:u "));
  });

  it("marks text the plan reading filled in until someone edits it", () => {
    const { checks } = fill({ aiFilledFields: ["projectDescription", "sequenceActivities", "landDisturbanceArea"] });
    expect(checks).toEqual(expect.arrayContaining(["Project description", "Major activities", "Disturbed acres"]));
  });

  it("uses the small-site wording under 5 acres and the large-site wording from 5", () => {
    const small = fill({ landDisturbanceArea: "0.8 acres" }), large = fill({ landDisturbanceArea: "10.4" });
    expect(small.text).toContain("is 0.80 Acre.");
    expect(small.text).toContain("An NOI is not required for this project.");
    expect(small.text).not.toContain("Notice of Intent");
    expect(large.text).toContain("is 10.40 Acres.");
    expect(large.text).toContain("An NOI Acknowledgement shall be included");
    expect(large.text).toContain("Construction Site Notice\nNotice of Intent\nDewatering Inspection Form");
    for (const draft of [small, large]) expect(draft.text).toContain("Post the Construction Site Notice at the entrance.");
    expect((large.xml.match(/w14:paraId/g) || []).length).toBe(LINES.length);
    for (const area of ["4.6", "5.4"]) expect(fill({ landDisturbanceArea: area }).checks).toContain("Disturbed acres (close to the 5-acre line)");
  });

  it("marks a site that may still need an NOI, a shortened contractor name and a short description", () => {
    const marked = (changes, start) => { const draft = fill(changes); return [draft.checks.length - 5, draft.find(start).yellow]; };
    expect(marked({}, "The total area disturbed")).toEqual([0, false]);
    for (const specialRequirements of ["Turnkey", "Client asked for an NOI"]) expect(marked({ specialRequirements }, "The total area disturbed")).toEqual([1, true]);
    expect(marked({ specialRequirements: "Turnkey", landDisturbanceArea: "12" }, "An NOI Acknowledgement")).toEqual([0, false]);
    expect(marked({ companyName: "Example" }, "Example")).toEqual([1, true]);
    expect(marked({ projectDescription: "Parking lot work." }, "Parking lot work.")).toEqual([1, true]);
    expect(fill({ companyName: "Example Builders, LLC ." }).text).toContain("\nExample Builders, LLC\n");
  });

  it("says what is missing instead of guessing", () => {
    const draft = fill({ landDisturbanceArea: "unknown", waterway: "", ms4Operator: "", endangeredSpecies: "", soilData: "", sequenceActivities: "", projectDescription: "", latitude: "", projectStartDate: "soon", county: "" });
    for (const note of ["[acres]", "[look up the waterbody]", "[look up the MS4 operator", "[look up the species]", "[look up the soils]", "[list the major activities]", "[project description]", "[latitude]", "[start date]", "[NOI needed or not"]) expect(draft.text).toContain(note);
    expect(draft.checks).toEqual(expect.arrayContaining(["Disturbed acres", "Coordinates", "Start and finish dates", "Endangered species", "Major activities", "Project description"]));
  });

  it("adds the owner from the plans in yellow and leaves the lines empty without one", () => {
    const draft = fill({ planAnalysisRaw: JSON.stringify({ ownerName: "Sample District", ownerAddress: "300 School Lane, Sampleton, Texas 75001 (from cover sheet)", exhibitSheets: { siteMap: ["C1.0", "C2.0"], erosionControl: ["C5.0"] } }) });
    expect(draft.text).toContain("Owner : Sample District\nAddress: 300 School Lane\nSampleton, TX 75001");
    expect(draft.find("Owner").yellow).toBe(true);
    expect(draft.text).toContain("Site Plan (Ref Sheets C1.0, C2.0)\nErosion Control Plan & Details (Ref Sheet C5.0)");
    expect(fill().text).toContain("Owner : ____________\nAddress: ____________\n____________");
    expect(fill({ planAnalysisRaw: "not json" }).text).toContain("Owner : ____________");
  });

  it("treats order text as text, never as a blank or as Word code", () => {
    const draft = fill({ projectName: "<ProjectName> & <CustomerName> </w:t>", companyName: "A < B" });
    expect(draft.paragraphs[0].text).toBe("<ProjectName> & <CustomerName> </w:t>");
    expect(draft.xml).toContain("&lt;ProjectName&gt; &amp; ");
    expect(draft.name).toBe("-ProjectName- & -CustomerName- -w-t- SWPPP_Draft.docm");
  });

  it("names the file after the kind of Word file it was given", () => {
    expect(fill({}, swpppTemplate(LINES, "vnd.openxmlformats-officedocument.wordprocessingml.document")).name).toBe("Sample Clinic SWPPP_Draft.docx");
  });
});

describe("checking a new template", () => {
  it("accepts the known blanks and refuses missing, unknown and finished files", () => {
    expect(() => checkSwpppTemplate(swpppTemplate())).not.toThrow();
    expect(() => checkSwpppTemplate(swpppTemplate(LINES.filter((item) => !item.includes("SoilComposition"))))).toThrow("is missing: SoilComposition");
    expect(() => checkSwpppTemplate(swpppTemplate([...LINES, LINES[0].replace(/Name/, "Phone")]))).toThrow("does not know: <ProjectPhone>");
    expect(() => checkSwpppTemplate(swpppTemplate(LINES.filter((item) => !item.includes(">Construction Site Notice"))))).toThrow("Construction Site Notice line");
    expect(() => checkSwpppTemplate(fill().file)).toThrow("is missing");
    expect(() => checkSwpppTemplate(Buffer.from("not a zip"))).toThrow();
  });
});

describe("reading order fields", () => {
  it.each([
    ["100 Test Road Sampleton, TX 75001", "", "100 Test Road", "Sampleton, TX 75001"], ["41 N. Demo Parkway, Suite 12 Mock Lakes, TX 75000", "", "41 N. Demo Parkway, Suite 12", "Mock Lakes, TX 75000"],
    ["22 FM 9001 Sampleton, TX 75001-1234", "", "22 FM 9001", "Sampleton, TX 75001-1234"], ["35 US 900 E Mockville, TX 75002", "", "35 US 900 E", "Mockville, TX 75002"], ["PO Box 12 Los Demos, TX 75003", "", "PO Box 12", "Los Demos, TX 75003"],
    ["12 Main St St. Example, TX 75001", "", "12 Main St", "St. Example, TX 75001"], ["88 Quiet Hollow Sampleton, TX 75001", "Sampleton", "88 Quiet Hollow", "Sampleton, TX 75001"], ["1 Demo Drive Mockville Mockville, TX 75002", "", "1 Demo Drive", "Mockville, TX 75002"],
    ["9 Demo Street, Mockville, TX, TX 75002", "", "9 Demo Street", "Mockville, TX 75002"], ["9 Demo Street Mockville, TX-DAL 75002", "", "9 Demo Street", "Mockville, TX 75002"],
    ["Same as billing address (77 E. Demo Street, Ste. 3, Mockville, TX, 75002, US) Mockville, TX 75002", "", "77 E. Demo Street, Ste. 3", "Mockville, TX 75002"],
  ])("splits %s", (address, city, street, place) => { expect(splitAddress(address, city)).toEqual({ street, place, sure: true }); });

  it.each([["88 Quiet Hollow Sampleton, TX 75001", "88 Quiet Hollow Sampleton", "TX 75001"], ["FM 9002 Sample County, TX 75001", "FM 9002 Sample County", "TX 75001"], ["Highway 900 & Quiet Mockville, TX 75002", "Highway 900 & Quiet Mockville", "TX 75002"], ["somewhere", "somewhere", ""], ["", "", ""]])(
    "does not guess the city in '%s'", (address, street, place) => { expect(splitAddress(address)).toEqual({ street, place, sure: false }); });

  it("reads acres, dates and coordinates", () => {
    expect(["1,250.5 acres", "0", "", "about 3", "4 Acre"].map((landDisturbanceArea) => acresOf({ landDisturbanceArea }))).toEqual([1250.5, null, null, null, 4]);
    expect(monthYear("7/4/27")?.label).toBe("July 2027");
    expect([monthYear("13/01/27"), monthYear("2027-01-01")]).toEqual([null, null]);
    expect([toDms("29.999999", "lat"), toDms("-97.5", "lon"), toDms("", "lat"), toDms("x", "lat")]).toEqual(["30° 00’ 00” N", "-97° 30’ 00” W", null, null]);
    const dated = (projectStartDate, projectFinishDate) => swpppDraftPlan(order({ projectStartDate, projectFinishDate }), { now }).checks.includes("Start and finish dates");
    expect([dated("12/01/26", "01/15/27"), dated("1/5/27", "10/30/31")]).toEqual([false, false]);
    expect([dated("12/20/27", "01/15/27"), dated("11/30/26", "12/20/27"), dated("01/15/27", "02/01/36")]).toEqual([true, true, true]);
  });

  it("lists at most two waterbodies, one per segment, the impaired one first", () => {
    expect(parseWaterbodies("Sample Creek (TX-0001_02) N, Demo River (Lower) (TX-0002_01) Y, Sample Creek (TX-0001_03) N").list).toEqual([{ name: "Demo River (Lower)", segment: "0002", impaired: true }, { name: "Sample Creek", segment: "0001", impaired: false }]);
    expect(parseWaterbodies("[VERIFY RECEIVING WATER] Sample Creek (TX-0001_02) Y")).toEqual({ flagged: true, list: [{ name: "Sample Creek", segment: "0001", impaired: true }] });
    expect(fill({ waterway: "Sample Creek (TX-0001_02) N, Demo River (TX-0002_01) Y" }).text).toContain("waterbodies to this site are Demo River and Sample Creek, TCEQ Segment 0002 and 0001. These waterbodies are both indicated as being impaired and not impaired, respectively.");
  });

  it("writes the operator and species sentences", () => {
    expect(fill().text).toContain("The MS4 Operator is The City of Sampleton.");
    expect(fill({ ms4Operator: "Sample County" }).text).toContain("The MS4 Operator is Sample County.");
    expect(fill({ ms4Operator: "", environmentLookupStatus: { ms4: "no-operator-found" } }).text).toContain("not located within a regulated MS4 area.");
    expect(fill({ endangeredSpecies: "No qualifying species" }).text).toContain("There is no Endangered Species noted as occurring in Sample County.");
    expect(fill({ endangeredSpecies: "demo bird, sample bat, and mock toad" }).text).toContain("The Demo Bird, Sample Bat, and Mock Toad Endangered Species are noted");
    expect(fill({ endangeredSpecies: "Sample Sea Turtle" }).checks).toContain("Endangered species");
  });

  it("keeps the activity headings and says which usual controls were not on the plans", () => {
    expect(activityHeadings("1. Clearing\n2. Grading\n3. Paving")).toEqual(["Clearing", "Grading", "Paving"]);
    expect(activityHeadings("Clearing:\n- remove trees\n- haul\n\nGrading\n- cut")).toEqual(["Clearing", "Grading"]);
    expect(activityHeadings(null)).toEqual([]);
    expect(controlsFrom(order({ planAnalysisSummary: "Silt fencing, a rock filter dam and a sediment basin" }))).toEqual(["Stabilized Construction Entrance [not seen on the plans: keep or delete]", "Silt Fence", "Inlet Protection Barriers [not seen on the plans: keep or delete]", "Concrete Washout Area [not seen on the plans: keep or delete]", "Rock Filter Dam", "Sediment Basin"]);
  });
});
