import {describe,it,expect} from "vitest";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import type {AIContentItem} from "../data";
import AIContentList from "./AIContentList";
import AIContentDetail from "./AIContentDetail";
import {articleStage,articleLink,articleNote,matchingPublishedArticle} from "./articleStatus";

const item=(id:string,data:Partial<AIContentItem>={}):AIContentItem=>({
  id,keyword:id,type:"spoke",status:"draft",createdAt:"2026-10-12T13:00:00Z",updatedAt:"2026-12-01T10:00:00Z",...data
});
const noop=()=>{};
const list=(items:AIContentItem[])=>renderToStaticMarkup(createElement(AIContentList,{
  items,allItems:items,statesWithPillar:new Set<string>(),statusFilter:"",onSelect:noop,onCreate:noop,onBulkDelete:noop,onBulkGenerate:noop
}));
const detail=(item:AIContentItem)=>renderToStaticMarkup(createElement(AIContentDetail,{
  item,allItems:[item],onBack:noop,onGenerate:noop,onDelete:noop,onUpdate:noop
}));
const checkedAt="2026-12-16T22:57:11Z";
const draft=item("Earlier",{title:"Soil &amp; water",wordpressPostId:112,wordpressUrl:"https://proswppp.com/?p=112&preview=true"});
const topic=item("Charleston",{status:"queued"});

describe("All articles",()=>{
  it("shows saved topics, scheduled posts, drafts and live articles together",()=>{
    const html=list([topic,draft,item("Future",{wordpressPostId:4,wordpressCheck:{state:"scheduled",scheduledAt:"2099-12-23T12:00:00Z",checkedAt}}),
      item("Live",{status:"published",wordpressUrl:"https://proswppp.com/live/"})]);
    for(const text of ["All statuses (4)","Saved topic (1)","Writing has not been requested","Scheduled (1)","Draft (1)","Published (1)","Soil &amp; water","WP #112","https://proswppp.com/live/"]) expect(html).toContain(text);
    expect(html).not.toContain("Not started");
  });
  it("uses the editor from the list and details without relying on preview links",()=>{
    for(const html of [list([draft]),detail(draft),detail({...draft,wordpressUrl:undefined})]){
      expect(html).toContain("wp-admin/post.php?post=112&amp;action=edit");
      expect(html).not.toMatch(/preview=true|Generate article|Publish now/);
    }
  });
  it("keeps unavailable and trashed posts out of draft actions",()=>{
    for(const state of ["unavailable","trash"] as const){
      const row={...draft,wordpressCheck:{state,checkedAt}};
      for(const html of [list([row]),detail(row)]){
        expect(html).toContain(state==="trash"?"post_status=trash":"edit.php?s=");
        expect(html).not.toMatch(/post.php\?post=112|preview=true|Generate article/);
      }
    }
  });
  it("suggests a single same-title published article for a missing ID without relinking it",()=>{
    const missing={...draft,wordpressCheck:{state:"unavailable" as const,checkedAt}};
    const live=item("Live",{status:"published",title:"Soil  & WATER",wordpressPostId:321,wordpressUrl:"https://proswppp.com/soil/"});
    expect(articleLink(missing)?.href).toContain("s=Soil%20%26%20water");
    expect(list([missing,live])).toContain("Possible title match in details");
    const html=renderToStaticMarkup(createElement(AIContentDetail,{
      item:missing,allItems:[missing,live],onBack:noop,onGenerate:noop,onDelete:noop,onUpdate:noop
    }));
    expect(html).toContain("Published post #321 has the same title");
    expect(html).toContain("Compare article");
    expect(html).toContain("Search WordPress");
    expect(matchingPublishedArticle(draft,[live])).toBeUndefined();
    expect(matchingPublishedArticle(missing,[live,{...live,wordpressPostId:654}])).toBeUndefined();
    expect(matchingPublishedArticle(missing,[{...live,wordpressUrl:"https://other.invalid"}])).toBeUndefined();
    expect(missing.wordpressPostId).toBe(112);
  });
  it("distinguishes a brief from pending, writing and held work",()=>{
    const rows=[topic,item("Waiting",{status:"queued",metadata:{writer:{state:"pending"}}}),item("Writing",{status:"generating"}),item("Review",{status:"queued",writerHold:"Confirm post"})];
    expect(rows.map(r=>articleStage(r))).toEqual(["topic","waiting","generating","check"]);
    expect(detail(topic)).toContain("Generate article");
    for(const row of rows.slice(1))expect(detail(row)).not.toContain("Generate article");
  });
  it("requires a fresh public check when a scheduled time passes",()=>{
    const row={...draft,wordpressCheck:{state:"scheduled" as const,checkedAt,scheduledAt:"2026-12-18T11:00:00Z"}};
    expect(articleStage(row,Date.parse(checkedAt))).toBe("scheduled");
    expect(articleStage(row,Date.parse("2026-12-19"))).toBe("check");
    expect(articleNote(row,"check")).toContain("Sync published posts");
    expect(articleStage({...row,status:"published"})).toBe("published");
  });
  it("offers a saved post or WordPress search for ambiguous results",()=>{
    const held={status:"failed",writerHold:"Verify the saved draft"} as const;
    const html=list([item("Williamson",{...held,wordpressPostId:14037}),item("Fort Bend",held)]);
    expect(html).toContain("post=14037");
    expect(html).toContain("edit.php?s=Fort%20Bend");
    expect(html).not.toContain("Retry generation");
    expect(articleLink(item("Missing"))?.label).toBe("Search WordPress");
    expect(articleLink(item("Unsafe",{status:"published",wordpressUrl:"https://other.invalid"}))).toBeUndefined();
  });
});
