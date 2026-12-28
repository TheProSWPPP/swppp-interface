// An invented Word file with the same blanks as the real Texas template, split over runs the way Word does it.
import { strToU8, zipSync } from "fflate";

const escape = (value) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const run = (value, look = "") => `<w:r>${look && `<w:rPr>${look}</w:rPr>`}<w:t xml:space="preserve">${escape(value)}</w:t></w:r>`;
const line = (...runs) => `<w:p w14:paraId="0A1B2C3D"><w:pPr><w:jc w:val="left"/></w:pPr>${runs.join("")}</w:p>`;
const bold = "<w:b/>", yellow = '<w:highlight w:val="yellow"/><w:u w:val="single"/>';

export const LINES = [
  line(run("<Project", bold), run("Name>", bold)), line(run(", TX")), line(run("<CustomerName>")), line(run("October 20, 2026")),
  line(run("Construction Site Notice")), line(run("Dewatering Inspection Form")),
  line(run("Cover Sheet with Vicinity Map, Site Plan (Ref Sheets C1, C2)")), line(run("Erosion Control Plan & Details (Ref Sheets C3)")),
  line(run("Location: "), run("<ProjectAddressLine1>")), line(run("<ProjectAddressLine2>")), line(run("<CustomerAddressLine1>")), line(run("<CustomerAddressLine2>")),
  line(run("Latitude: <Latitude>")), line(run("Longitude: <Longitude>")),
  line(run("Owner : ____________")), line(run("Address: ____________")), line(run("____________")),
  line(run("<Project", yellow), run("Description>", yellow)), line(run("<MajorActivities>")), line(run("This project is intended to run from <StartDate> through <FinishDate>.", yellow)),
  line(run("The total area estimated to be disturbed during this project is <EstimateAcres> Acres.")), line(run("<SoilComposition>")),
  line(run("The closest classified waterbody to this site is <ClosestWaterbody>, TCEQ Segment <TCEQSegment>.")), line(run("The <EndangeredSpecies> Endangered Species are noted as occurring in <County> County.")),
  line(run("<NOIAcknowledgement>")), line(run("<BestManagementPractices>")), line(run("Post the Large Construction Site Notice at the entrance.")), line(run("Keep this line as it is.", yellow)),
];

export function swpppTemplate(lines = LINES, kind = "vnd.ms-word.document.macroEnabled") {
  return Buffer.from(zipSync({
    "[Content_Types].xml": strToU8(`<Types><Override PartName="/word/document.xml" ContentType="application/${kind}.main+xml"/></Types>`),
    "word/document.xml": strToU8(`<?xml version="1.0"?><w:document xmlns:w="w" xmlns:w14="w14"><w:body>${lines.join("")}</w:body></w:document>`),
    "word/media/logo.bin": new Uint8Array([1, 2, 3]),
  }));
}

export const order = (changes = {}) => ({
  id: "1", createdAt: "2026-12-23T06:00:00.000Z", state: "Texas", projectName: "Sample Clinic", companyName: "Example Builders", projectAddress: "100 Test Road Sampleton, TX 75001", customerAddress: "200 Demo Street, Suite 5 Mockville, TX 75002",
  county: "Sample County", latitude: "32.5", longitude: "-97.25", projectStartDate: "01/15/27", projectFinishDate: "12/20/27", landDisturbanceArea: "3.2",
  projectDescription: "This project consists of building a sample clinic with parking and utilities. Plans call for grading, storm drain pipe, paving and seeding.", sequenceActivities: "Site Preparation\nClear the site.\n\nUtilities:\nInstall pipes.\n\nPaving\nPave the lot.",
  soilData: "sample clay, demo loam", waterway: "Sample Creek (TX-0001_02) N", ms4Operator: "City of Sampleton", endangeredSpecies: "Whooping Crane", environmentLookupStatus: {}, ...changes,
});
