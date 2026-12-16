import { displayTitle } from "../lib/displayText";
import type { AIContentItem } from "../data";

export const articleLabels = {
  draft: "Draft", scheduled: "Scheduled", published: "Published",
  topic: "Saved topic", waiting: "Waiting for writer", generating: "Writing",
  check: "Check WordPress", trash: "In Trash", failed: "Writing failed",
};
export type ArticleStage = keyof typeof articleLabels;

export function articleStage(item: AIContentItem, now = Date.now()): ArticleStage {
  const check = item.wordpressCheck;
  if (item.status === "draft") {
    if (!Number.isSafeInteger(item.wordpressPostId) || Number(item.wordpressPostId) <= 0) return "check";
    if (check?.state === "trash") return "trash";
    if (check?.state === "unavailable") return "check";
    if (check?.state === "scheduled") return Date.parse(check.scheduledAt || "") > now ? "scheduled" : "check";
    return "draft";
  }
  if (item.status === "queued" && item.metadata?.writer?.state === "pending") return "waiting";
  if ((item.status === "queued" || item.status === "failed") && (item.writerHold || item.wordpressPostId || item.wordpressUrl)) return "check";
  return item.status === "queued" ? "topic" : item.status;
}

export function articleNote(item: AIContentItem, stage = articleStage(item)) {
  if (stage === "topic") return "Writing has not been requested.";
  if (stage === "trash") return "WordPress listed this post in Trash.";
  if (stage === "scheduled") return new Date(item.wordpressCheck!.scheduledAt!).toLocaleString("en-US", {
    month:"short", day:"numeric", year:"numeric", hour:"numeric", minute:"2-digit", timeZone:"America/Chicago", timeZoneName:"short",
  });
  if (stage === "check") {
    if (item.wordpressCheck?.state === "unavailable") return "WordPress could not find this post ID. Search by title before recreating it.";
    if (item.wordpressCheck?.state === "scheduled") return "The scheduled date passed. Sync published posts to check.";
    return item.writerHold && item.status !== "draft" ? item.writerHold : "Check for an existing post before writing again.";
  }
}

export function articleLink(item: AIContentItem, stage = articleStage(item)) {
  const admin = "https://proswppp.com/wp-admin/";
  if (stage === "published" && item.wordpressUrl?.startsWith("https://proswppp.com/"))
    return {href:item.wordpressUrl, label:"View article"};
  if (stage === "trash") return {href:admin+"edit.php?post_status=trash",label:"Open Trash"};
  if (stage === "check" && (item.wordpressCheck?.state === "unavailable" || !Number.isSafeInteger(item.wordpressPostId) || Number(item.wordpressPostId) <= 0))
    return {href:admin+"edit.php?s="+encodeURIComponent(displayTitle(item.title || item.keyword)),label:"Search WordPress"};
  if (["draft","scheduled","check","published"].includes(stage) && Number.isSafeInteger(item.wordpressPostId) && Number(item.wordpressPostId)>0)
    return {href:admin+"post.php?post="+item.wordpressPostId+"&action=edit",label:stage==="draft"?"Edit draft":"Open editor"};
}

export function matchingPublishedArticle(item: AIContentItem, articles: AIContentItem[]) {
  if (item.status !== "draft" || item.wordpressCheck?.state !== "unavailable") return;
  const normalize = (title?: string) => displayTitle(title || "").trim().replace(/\s+/g, " ").toLowerCase();
  const title = normalize(item.title);
  if (!title) return;
  const matches = articles.filter(candidate =>
    candidate.status === "published" && candidate.wordpressPostId !== item.wordpressPostId &&
    Number.isSafeInteger(candidate.wordpressPostId) && Number(candidate.wordpressPostId) > 0 &&
    candidate.wordpressUrl?.startsWith("https://proswppp.com/") && normalize(candidate.title) === title
  );
  return matches.length === 1 ? matches[0] : undefined;
}
