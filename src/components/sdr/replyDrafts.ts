// Half-written replies, kept per conversation until they are sent or discarded.
// sessionStorage: survives Refresh, ends with the browser tab, and is separate for each person.
export type ReplyMode='reply'|'replyAll'|'forward';
export type ReplyDraft={mode:ReplyMode;to:string;cc:string;bcc:string;subject:string;body:string;showCc:boolean;showBcc:boolean};
export type ReplyDrafts=Record<string,ReplyDraft>;

export const replyDraftKey=(mailbox:string,threadId:string)=>`${mailbox.toLowerCase()}:${threadId}`;
export const hasReplyText=(draft:ReplyDraft|undefined)=>Boolean(draft&&(draft.body.trim()||(draft.mode==='forward'&&draft.to.trim())));
export const keepWritten=(drafts:ReplyDrafts):ReplyDrafts=>Object.fromEntries(Object.entries(drafts).filter(([,draft])=>hasReplyText(draft)));

const storageKey=(userId:string)=>`sdr.replyDrafts.${userId}`;
const isDraft=(value:unknown):value is ReplyDraft=>{
  const draft=value as ReplyDraft|null;
  return Boolean(draft)&&['reply','replyAll','forward'].includes(draft!.mode)
    &&[draft!.to,draft!.cc,draft!.bcc,draft!.subject,draft!.body].every(field=>typeof field==='string');
};

export function loadReplyDrafts(userId:string,storage:Pick<Storage,'getItem'>=sessionStorage):ReplyDrafts{
  try{
    const saved=JSON.parse(storage.getItem(storageKey(userId))||'{}') as Record<string,unknown>;
    return Object.fromEntries(Object.entries(saved).filter((entry):entry is [string,ReplyDraft]=>isDraft(entry[1])));
  }catch{return {};}
}
export function saveReplyDrafts(userId:string,drafts:ReplyDrafts,storage:Pick<Storage,'setItem'|'removeItem'>=sessionStorage){
  try{
    const written=keepWritten(drafts);
    if(Object.keys(written).length)storage.setItem(storageKey(userId),JSON.stringify(written));
    else storage.removeItem(storageKey(userId));
  }catch{/* storage blocked or full: drafts still last while the Inbox is open */}
}
