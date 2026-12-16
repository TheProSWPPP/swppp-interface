import {describe,it,expect} from "vitest";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import type {AIContentItem} from "../data";
import {ArticleReview,articleSection,reviewRows,type Section} from "./ArticleReview";

const item=(id:string,data:Partial<AIContentItem>={}):AIContentItem=>({
  id,keyword:id,type:"spoke",status:"draft",createdAt:"2026-10-12T13:00:00Z",updatedAt:"2026-12-01T10:00:00Z",...data
});
const drafts=[
  item("Earlier",{generatedAt:"2026-12-01",wordpressPostId:112}),
  item("Latest",{title:"Soil &amp; water",state:"Texas",generatedAt:"2026-12-16",wordpressPostId:14080}),
];
const show=(section:Section,items:AIContentItem[])=>renderToStaticMarkup(createElement(ArticleReview,
  {items,section,onSection:()=>{},onSelect:()=>{},search:"",onSearch:()=>{}}));

describe("Article review",()=>{
  it("uses completion date and supports title, post ID and state searches",()=>{
    for(const search of ["","14080","soil & water","texas"]) expect(reviewRows(drafts,"draft",search)[0].id).toBe("Latest");
    expect(drafts[0].id).toBe("Earlier");
  });
  it("distinguishes unstarted topics from requested and active work",()=>{
    const rows=[item("Unstarted",{status:"queued"}),item("Waiting",{status:"queued",metadata:{writer:{state:"pending"}}}),item("Writing",{status:"generating"})];
    expect(rows.map(articleSection)).toEqual(["queued","writing","writing"]);
    expect(reviewRows(rows,"writing","").map(r=>r.id)).toEqual(["Writing","Waiting"]);
    expect(show("writing",rows.slice(0,1))).toContain("writer is idle");
  });
  it("links drafts to the exact editor, with no publication or generation controls",()=>{
    const html=show("draft",drafts);
    expect(html).toContain("wp-admin/post.php?post=14080&amp;action=edit");
    expect(html).not.toMatch(/Generate article|Publish now/);
  });
  it("offers a saved post or WordPress search for ambiguous results",()=>{
    const held={status:"failed",writerHold:"Verify the saved draft"} as const;
    const html=show("failed",[item("Williamson",{...held,wordpressPostId:14037}),item("Fort Bend",held)]);
    expect(html).toContain("post=14037");
    expect(html).toContain("edit.php?s=Fort%20Bend");
    expect(html).not.toContain("Retry generation");
  });
  it("keeps live and held posts out of draft review",()=>{
    expect(reviewRows([...drafts,item("Public",{status:"published"}),item("Hold",{status:"failed"})],"draft","")).toHaveLength(2);
    expect(show("published",[item("Unsafe",{status:"published",wordpressUrl:"https://other.invalid"})])).not.toContain("other.invalid");
  });
});
