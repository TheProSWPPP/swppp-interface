import { describe, expect, it, vi } from "vitest";
import { previewImportBids } from "../bidImportPreview.js";
import { groupBids, reviewToken } from "../bidReview.js";
import { planFromCsv } from "../bidInviteCsvPreview.js";

const now = new Date("2026-12-18T13:00:00Z");
const email = "sam@builders.test";
const other = "alias@office.test";
const base = { Stage:"Bid Invite", Name:"Sam Lee", Email:email, "Winning Bidder":"Builders", "Lead Origin":"Bid Invite: BC",
  "Bid Date":"2026-12-15", "Project Title":"North Depot", "City + State":"Austin, TX" };
const group = rows => groupBids(rows.map((over,i) => ({ id:String(i), job_id:"job",row_index:i+2,
  raw_data:{ ...base, ...over },status:"cleaned" })), [{person_email:email,resolved_email:other}], "job");
const preview = (rows, extra) => previewImportBids(group(rows), { now, isCustomerCompany:async()=>null, ...extra });

describe("bid import preview", () => {
  it("applies the same calendar cutoff to cleaned rows and uploaded CSV dates", async () => {
    const [g] = await preview([{Start:"10/23/26"}, {"Project Title":"South Depot", Start:"11/18/26"},
      {"Project Title":"Park",Start:"invalid"}, {"Project Title":"City Hall","Bid Date":"08/01/26"}]);
    expect(g.projects[0].skip).toMatch(/30 days/);
    expect(g.projects[1].messages).toHaveLength(1);
    expect(g.projects[1].note).toMatch(/30-day/);
    expect(g.projects[2].skip).toMatch(/start date/);
    expect(g.projects[3].skip).toMatch(/predates/);
    const text = 'Company,Contact Name,Primary Email,Phone,Bid Date,Project Title,Quick Link,Platform,Project Start Date\nBuilders,Sam Lee,sam@builders.test,,09/07/2026,Depot Office,,BC,10/23/26';
    const result = await planFromCsv([{name:'file.csv', text}], {now});
    expect(result.samples).toEqual([]);
    expect(result.holds.start_date_passed).toBe(1);
  });

  it("uses the cleaned draft, keeps aliases spaced, and leaves approval data intact", async () => {
    const groups = group([{}, {Email:other,"Project Title":"City Hall"}]);
    const token = reviewToken(groups);
    const [g] = await previewImportBids(groups, { now, isCustomerCompany:async()=>null });
    expect(reviewToken(groups)).toBe(token);
    expect(g.projects[0].messages[0].bodyText).toContain("Sam, did y'all win this North Depot over in Austin?");
    expect(g.projects[0].startDate).toBeNull();
    const times = g.projects.flatMap(p=>p.messages.map(m=>Date.parse(m.sendAt))).sort((a,b)=>a-b);
    expect(times.length).toBe(6);
    for(let i=1;i<times.length;i++) expect(times[i]-times[i-1]).toBeGreaterThanOrEqual(48*3600000);
  });

  it("limits customers and unknown companies to one example and suppresses replies and repeats", async () => {
    for (const isCustomerCompany of [async()=>true, undefined, async()=>{throw Error("down")}]) {
      const [g] = await preview([{},{}], {isCustomerCompany});
      expect(g.projects[0].messages).toHaveLength(1);
      expect(g.projects[0].note).toMatch(/Customer/);
      expect(g.projects[1].skip).toMatch(/repeat/);
    }
    const lookup = vi.fn();
    const [g] = await preview([{}], {isCustomerCompany:lookup,replies:new Set([other])});
    expect(lookup).not.toHaveBeenCalled();
    expect(g.projects[0].skip).toMatch(/reply/);
  });

  it("respects the last outgoing email on a linked CRM address, including weekends", async () => {
    const groups = groupBids([{ id:"a", job_id:"job",row_index:0,raw_data:base,status:"cleaned" }], [
      { person_email:email, pipedrive_person_id:"p" },
      { person_email:other, pipedrive_person_id:"p", last_outgoing_mail_time: "2026-12-17T14:00:00Z" }
    ], "job");
    const [g] = await previewImportBids(groups, { now });
    expect(g.projects[0].messages[0].sendAt.slice(0,10)).toBe("2026-12-21");
  });

  it("moves a second contact at the same company to the next open day", async () => {
    const rows = await preview([{}, {Email:"pat@builders.test","Project Title":"School"}]);
    expect(rows.map(g=>g.projects[0].messages[0].sendAt.slice(0,10)).sort()).toEqual(["2026-12-18","2026-12-21"]);
  });
});
