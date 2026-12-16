import {useState} from "react";
import {ArrowUpRight, Search, FileText, ChevronRight, CircleCheck, Clock, PenLine, TriangleAlert} from "lucide-react";
import {displayTitle} from "../lib/displayText";
import type {AIContentItem} from "../data";
import "./articleReview.css";

const sections = [
  {id:"draft",label:"Drafts to review",icon:FileText,description:"Open a draft in WordPress to edit or publish it. These are the latest saved results."},
  {id:"failed",label:"Needs attention",icon:TriangleAlert,description:"Check the saved work before retrying. Select a title to see the last error."},
  {id:"writing",label:"Writer queue",icon:PenLine,description:"The writer processes one request at a time. Waiting articles start automatically."},
  {id:"queued",label:"Not started",icon:Clock,description:"These topics have no active writing request. Open a topic to review the brief and start writing."},
  {id:"published",label:"Published",icon:CircleCheck,description:"Articles recorded as published. Open the public page to check the result."},
] as const;
export type Section = typeof sections[number]["id"];
export function articleSection(item:AIContentItem):Section {
  if(item.status==="generating" || (item.status==="queued" && item.metadata?.writer?.state==="pending")) return "writing";
  if(item.status==="queued" && item.writerHold) return "failed";
  return item.status;
}
const timestamp=(item:AIContentItem)=>{
  if(item.status==="draft") return item.generatedAt || item.createdAt;
  if(item.status==="published") return item.publishedAt || item.createdAt;
  return item.metadata?.writer?.queuedAt || item.updatedAt || item.createdAt;
};
export function reviewRows(items:AIContentItem[],section:Section,search:string) {
  const q=search.trim().toLowerCase();
  return items.filter(i=>articleSection(i)===section &&
    displayTitle([i.title,i.keyword,i.state,i.wordpressPostId,i.writerHold].join(" ")).toLowerCase().includes(q))
    .sort((a,b)=>{
      if(section==="writing" && a.status!==b.status) return a.status==="generating"?-1:1;
      const diff=Date.parse(timestamp(b))-Date.parse(timestamp(a));
      return section==="writing"?-diff:diff;
    });
}
const day=new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",year:"numeric"});
function destination(item:AIContentItem) {
  if(item.status==="draft" || item.status==="failed"){
    if(item.wordpressPostId) return {href:`https://proswppp.com/wp-admin/post.php?post=${item.wordpressPostId}&action=edit`,label:item.status==="draft"?"Review draft":"Check post"};
    if(item.writerHold) return {href:`https://proswppp.com/wp-admin/edit.php?s=${encodeURIComponent(item.keyword)}`,label:"Search WordPress"};
  }
  if(item.status==="published" && item.wordpressUrl?.startsWith("https://proswppp.com/")) return {href:item.wordpressUrl,label:"View page"};
}

export function ArticleReview({items,section,onSection,onSelect,search,onSearch}:{
  items:AIContentItem[],section:Section,onSection:(s:Section)=>void,onSelect:(i:AIContentItem)=>void,
  search:string,onSearch:(s:string)=>void
}) {
  const [limit,setLimit]=useState(12);
  const current=sections.find(s=>s.id===section)!;
  const rows=reviewRows(items,section,search);
  return <section className="article-review" aria-label="Article review">
    <div className="article-sections">
      {sections.map(s=><button type="button" key={s.id} data-section={s.id} aria-pressed={section===s.id}
        onClick={()=>{onSection(s.id);setLimit(12);onSearch("");}}>
        <s.icon size={18} aria-hidden/><span>{s.label}</span>
        <b>{items.filter(i=>articleSection(i)===s.id).length}</b>
      </button>)}
    </div>
    <div className="article-paper">
      <header>
        <div><h2>{current.label}</h2><p>{current.description}</p></div>
        <label><Search size={16} aria-hidden/><input type="search" value={search} aria-label="Search current articles"
          placeholder="Title, state or post ID" onChange={e=>{onSearch(e.target.value);setLimit(12);}} /></label>
      </header>
      <ol>
        {rows.slice(0,limit).map(item=>{
          const link=destination(item);
          const title=displayTitle(item.title || item.keyword);
          const time=Date.parse(timestamp(item));
          const note=section==="failed" ? item.writerHold || "Review the error and retry from the article." :
            section==="writing" ? (item.status==="generating"?"Writing now":"Waiting for writer") : null;
          return <li key={item.id}>
            <button type="button" className="article-open" onClick={()=>onSelect(item)}>
              <span className="article-meta">{[item.state,item.type,item.wordCount?item.wordCount.toLocaleString()+" words":"",item.wordpressPostId?"WP #"+item.wordpressPostId:""].filter(Boolean).join("  ·  ")}</span>
              <strong>{title}</strong>
              {note && <span className="article-note">{note}</span>}
            </button>
            {Number.isFinite(time) && <time dateTime={timestamp(item)}>{day.format(time)}</time>}
            {link?<a aria-label={link.label+" for "+title} href={link.href} rel="noreferrer" target="_blank">{link.label}<ArrowUpRight size={15}/></a>:
              <button type="button" className="article-action" onClick={()=>onSelect(item)}>View details<ChevronRight size={15}/></button>}
          </li>;
        })}
      </ol>
      <footer aria-live="polite">
        {!rows.length ? (search?"No matching articles.":section==="writing"?"The writer is idle. No articles are waiting.":"No articles in this section.") :
          `Showing ${Math.min(limit,rows.length)} of ${rows.length}`}
        {limit<rows.length && <button type="button" onClick={()=>setLimit(n=>n+12)}>Show more</button>}
      </footer>
    </div>
  </section>;
}
