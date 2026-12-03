import {addressOf,htmlToText} from './sdrReplyTask.js';
import {wholeSecondUtc} from './pipedriveObservationClient.js';
import {reminderHash} from './sdrInternalReplyReminders.js';
const subject=s=>String(s||'').replace(/^(?:(?:re|fw|fwd):\s*)+/i,'').trim().toLowerCase();
const addresses=v=>Array.isArray(v)?v.map(x=>addressOf(x.email_address||x.email||x)).filter(Boolean):(String(v||'').match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/ig)||[]).map(x=>x.toLowerCase());
const incomplete=()=>{throw Error('reminder_source_incomplete');};
function recipients(value){
 // Reject a partially readable list: the missing addressee could be the buyer.
 const entries=Array.isArray(value)?value:[value];
 const parsed=[];
 const part=/\s*(?:(?:"(?:\\.|[^"\\])*"|[^,<>"@;]*)\s*<\s*([^<>\s@,;]+@[^<>\s@,;]+)\s*>|([^<>\s@,;]+@[^<>\s@,;]+))\s*(,|;|$)/gy;
 for(const entry of entries){
  const raw=typeof entry==='string'?entry:entry?.email_address||entry?.email;
  if(typeof raw!=='string'||!raw.trim())return incomplete();
  part.lastIndex=0;
  while(part.lastIndex<raw.length){
   const match=part.exec(raw);
   if(!match||(match[3]&&part.lastIndex===raw.length))return incomplete();
   const email=match[1]||match[2];
   const [local,domain]=email.split('@');
   const labels=domain.split('.');
   if(email.length>254||local.length>64||!local.split('.').every(atom=>/^[a-z0-9!#$%&'*+\/=?^_\x60{|}~-]+$/i.test(atom))||
      labels.length<2||!labels.every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)))return incomplete();
   parsed.push(email.toLowerCase());
  }
 }
 if(!parsed.length)return incomplete();
 return parsed;
}
function sentFlag(flag){
 if(flag===true||flag===1)return true;
 if(flag===false||flag===0)return false;
 return incomplete();
}
function requiredTime(value){
 const match=typeof value==='string'&&value.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/);
 if(!match)return incomplete();
 const wall=match[1]+'T'+match[2];
 const utc=new Date(wall+'Z');
 if(!Number.isFinite(+utc)||utc.toISOString().slice(0,19)!==wall)return incomplete();
 const time=Date.parse(wall+(match[3]||'')+(match[4]||'Z'));
 if(!Number.isFinite(time))return incomplete();
 return time;
}
export function isStaffNote(content){
 const text=htmlToText(content).trim();
 if(!text||/^(?:\[Auto\]|Outreach |\[SDR|<b>Outreach)/i.test(String(content||'')))return false;
 if(/^\d+ opens recorded for outreach to /i.test(text)&&/\[SDR open alert [\da-f-]{36}\]$/i.test(text))return false;
 if(/^\d+ opens recorded for outreach to (?:[^\s@]+@[^\s@]+|the recipient)\. Opens do not identify who opened or confirm interest; review the conversation and existing restrictions before following up\.\s+Open in interface: https?:\/\/[^\s]+\/#\/sdr\?lead=[a-z\d-]+$/i.test(text))return false;
 return !/^<b>No Bid Conf sent \(\d{1,2}\/\d{1,2} lead run\)\.<\/b>/i.test(String(content).trim());
}
export function createInternalReminderClient({token,companyId,getThread,fetchImpl=fetch,ownerTokenFor=id=>process.env[`PIPEDRIVE_API_TOKEN_USER_${id}`]}){
 if(!token||String(companyId)!=='13105180')throw Error('reminder_company_configuration');
 async function request(path,query={},credential=token,api='/v1'){
  const u=new URL('https://api.pipedrive.com'+api+path);for(const [k,v]of Object.entries(query))u.searchParams.set(k,String(v));
  const r=await fetchImpl(u,{method:'GET',headers:{'x-api-token':credential},signal:AbortSignal.timeout(12000)});
  if(!r.ok)throw Error('reminder_source_unavailable');const j=await r.json();if(j?.success!==true)throw Error('reminder_source_unavailable');return j;
 }
 async function page(path,query,start,limit,credential){
  const r=await request(path,{...query,start,limit},credential),p=r.additional_data?.pagination;
  if(p?.start!==start||p.limit!==limit||typeof p.more_items_in_collection!=='boolean')return incomplete();
  const data=r.data===null&&!p.more_items_in_collection?[]:r.data;
  if(!Array.isArray(data)||data.length>limit||data.some(x=>!x||typeof x!=='object'))return incomplete();
  if(start>0&&!data.length)return incomplete();
  if(p.more_items_in_collection&&(!data.length||p.next_start!==start+data.length))return incomplete();
  return {rows:data.map(x=>x.data||x),next:p.more_items_in_collection?p.next_start:null};
 }
 async function list(path,query={},credential=token){
  if(path==='/users'){
   const r=await request(path,{limit:100},credential);
   if(!Array.isArray(r.data)||r.data.length>=100||r.additional_data?.pagination?.more_items_in_collection===true)return incomplete();
   return r.data;
  }
  const rows=[],seen=new Set();let start=0;
  for(let n=0;n<10;n++){
   const result=await page(path,query,start,100,credential);
   for(const item of result.rows){
    if(item.id==null&&(start>0||result.next!==null))return incomplete();
    if(item.id!=null){
     const id=String(item.id);if(seen.has(id))return incomplete();seen.add(id);
    }
    rows.push(item);
   }
   if(result.next===null)return rows;
   start=result.next;
  }
  return incomplete();
 }
 async function threadRows(threadId,credential,metadata){
  const path='/mailbox/mailThreads/'+encodeURIComponent(threadId);
  const thread=metadata||(await request(path,{},credential)).data;
  const items=await request(path+'/mailMessages',{},credential);
  const rows=items.data,paging=items.additional_data?.pagination;
  // This endpoint normally returns all messages without pagination.
  if(String(thread?.id)!==String(threadId)||!Number.isSafeInteger(thread.message_count)||!Array.isArray(rows)||
     (paging&&(paging.start!==0||paging.more_items_in_collection!==false))||rows.length!==thread.message_count||
     rows.some(x=>!x?.id||String(x.mail_thread_id)!==String(threadId))||
     new Set(rows.map(x=>String(x.id))).size!==rows.length)return incomplete();
  return rows;
 }
 const taskRead=async id=>{if(!/^\d+$/.test(String(id)))throw Error('reminder_task_identity');const t=(await request('/activities/'+id)).data;if(String(t?.id)!==String(id)||typeof t.done!=='boolean'||!Number(t.user_id))throw Error('reminder_task_identity');return t;};
 return {
  async validateIdentity(){const me=(await request('/users/me')).data;if(String(me?.company_id)!==String(companyId)||me.company_domain!=='proswpppllc')throw Error('reminder_company_mismatch');},
  users:()=>list('/users'),
  async inspect(row){
   const task=await taskRead(row.external_id);
   if(!String(task.note||'').includes(`[SDR reply action ${row.id}]`)||String(task.lead_id||'')!==String(row.payload?.leadId||''))throw Error('reminder_task_identity');
   const snapshot={id:task.id,done:task.done,user:task.user_id,due:task.due_date,time:task.due_time,note:task.note,subject:task.subject,lead:task.lead_id,person:task.person_id};
   if(task.done)return {task,handled:true,reason:'task_completed',fingerprint:reminderHash(snapshot)};
   let original,messages;
   if(row.source==='gmail'){
    const thread=await getThread(row.mailbox_email,row.thread_id);if(!Array.isArray(thread?.messages))throw Error('reminder_conversation_unavailable');messages=thread.messages;
    original=messages.find(m=>m.id===row.source_message_id);
   }else if(row.source==='pipedrive'){
    const m=(await request('/mailbox/mailMessages/'+encodeURIComponent(row.source_message_id),{include_body:1})).data;
    if(!m||String(m.id)!==String(row.source_message_id)||!m.mail_thread_id)throw Error('reminder_conversation_unavailable');
    const raw=await threadRows(m.mail_thread_id,token);
    if(!raw.some(x=>String(x.id)===String(m.id)))return incomplete();
    const map=x=>({...x,from:addresses(x.from)[0],to:x.to,receivedAt:new Date(requiredTime(x.message_time)).toISOString(),lastOutbound:sentFlag(x.sent_flag)});
    original=map(m);messages=raw.map(map);
   }else throw Error('reminder_source_unsupported');
   if(!original||original.lastOutbound===true||addressOf(original.from)!==String(row.from_email).toLowerCase())throw Error('reminder_reply_identity');
   const at=requiredTime(original.receivedAt),buyer=addressOf(original.from);
   const newer=messages.filter(m=>{
    if(requiredTime(m.receivedAt)<=at)return false;
    if(typeof m.lastOutbound!=='boolean')return incomplete();
    if(m.lastOutbound)recipients(m.to);
    else if(!addressOf(m.from))return incomplete();
    return true;
   });
   const answered=newer.some(m=>m.lastOutbound&&recipients(m.to).includes(buyer));
   const newerBuyer=newer.some(m=>!m.lastOutbound&&addressOf(m.from)===buyer);
   let handled=answered||newerBuyer,reason=answered?'later_reply':newerBuyer?'newer_buyer_message':null;
   const context=[];
   async function hasCompletedActivity(field,id,credential){
    const query={[field]:id,done:true,updated_since:wholeSecondUtc(at),limit:100};
    const seen=new Set();
    for(let page=0;page<10;page++){
     const {data,additional_data}=await request('/activities',query,credential,'/api/v2');
     const next=additional_data?.next_cursor;
     if(!Array.isArray(data)||data.length>query.limit||(next!==null&&(typeof next!=='string'||!next||!data.length||seen.has(next))))return incomplete();
     for(const a of data){
      if(!a?.id||a.done!==true||String(a[field])!==String(id))return incomplete();
      if(String(a.id)===String(task.id)||a.type==='deadline'||/^Outreach step \d+ sent to /i.test(a.subject||''))continue;
      if(field==='person_id'){
       if(!['lead_id','deal_id','project_id'].every(key=>Object.hasOwn(a,key)))return incomplete();
       if(a.lead_id||a.deal_id||a.project_id)continue;
      }
      if(requiredTime(a.marked_as_done_time)>at)return true;
     }
     if(next===null)return false;
     seen.add(next);query.cursor=next;
    }
    return incomplete();
   }
   async function hasLeadActivity(credential){
    const lead=(await request('/leads/'+encodeURIComponent(task.lead_id),{},credential)).data;
    if(!lead||String(lead.id)!==String(task.lead_id)||lead.is_archived!==false)throw Error('reminder_lead_unavailable');
    const notes=await list('/notes',{lead_id:task.lead_id},credential);
    return notes.some(n=>isStaffNote(n.content)&&requiredTime(n.add_time)>at)||
     await hasCompletedActivity('lead_id',task.lead_id,credential);
   }
   if(task.lead_id&&await hasLeadActivity(token)){handled=true;reason='staff_activity_recorded';}
   const taskLead=String(task.lead_id||'');
   async function visibleContact(credential){
    let personId=task.person_id;
    if(!personId){
     const search=await request('/persons/search',{term:buyer,fields:'email',exact_match:true,start:0,limit:100},credential);
     const paging=search.additional_data?.pagination,items=search.data?.items;
     if(!Array.isArray(items)||paging?.start!==0||paging.more_items_in_collection!==false||items.length>1)throw Error('reminder_person_ambiguous');
     personId=items[0]?.item?.id;
     if(items.length&&!personId)return incomplete();
     if(!personId&&!taskLead)throw Error('reminder_person_unavailable');
    }
    const details=new Map();
    async function answer(m,thread){
     const time=requiredTime(m.message_time);
     if(time<=at||!sentFlag(m.sent_flag))return false;
     const to=recipients(m.to);
     if(!to.includes(buyer))return false;
     const mailLead=String(m.lead_id||'');
     if(!mailLead&&!thread&&m.mail_thread_id){
      const id=String(m.mail_thread_id);
      if(!details.has(id))details.set(id,(await request('/mailbox/mailThreads/'+encodeURIComponent(id),{},credential)).data);
      thread=details.get(id);
      if(String(thread?.id)!==id||!Object.hasOwn(thread,'lead_id'))return incomplete();
     }
     const threadLead=String(thread?.lead_id||'');
     if(threadLead&&mailLead&&threadLead!==mailLead)return incomplete();
     const linked=mailLead||threadLead;
     if(linked)return linked===taskLead;
     if(!m.subject||!original.subject||(!thread&&!m.mail_thread_id&&subject(m.subject)!==subject(original.subject)))return incomplete();
     return subject(m.subject)===subject(original.subject);
    }
    if(personId){
     if(await hasCompletedActivity('person_id',personId,credential)){
      const person=(await request('/persons/'+encodeURIComponent(personId),{},credential)).data;
      if(String(person?.id)!==String(personId)||!Array.isArray(person.email))return incomplete();
      if(person.email.some(e=>addressOf(e.value)===buyer))return 'staff_activity_recorded';
     }
     const mails=await list('/persons/'+encodeURIComponent(personId)+'/mailMessages',{},credential);
     for(const m of mails)if(await answer(m))return 'visible_crm_reply';
    }
    if(!taskLead)return false;
    // Person mail can omit an entire lead-linked thread. Scan the visible sent
    // folder back to the inbound time, checking its newest-first ordering.
    let start=0,previous=Infinity;
    const seen=new Set();
    for(let n=0;n<20;n++){
     const result=await page('/mailbox/mailThreads',{folder:'sent'},start,500,credential);
     for(const thread of result.rows){
      const time=requiredTime(thread.last_message_sent_timestamp);
      if(!thread.id||seen.has(String(thread.id))||time>previous||!Object.hasOwn(thread,'lead_id'))return incomplete();
      seen.add(String(thread.id));previous=time;
      if(time<=at||String(thread.lead_id||'')!==taskLead)continue;
      for(const m of await threadRows(thread.id,credential,thread))if(await answer(m,thread))return 'visible_crm_reply';
     }
     if(result.next===null||previous<=at)return false;
     start=result.next;
    }
    return incomplete();
   }
   if(!handled){reason=await visibleContact(token)||null;handled=Boolean(reason);}
   if(!handled){
    const ownerToken=ownerTokenFor(task.user_id);
    if(ownerToken){
     const me=(await request('/users/me',{},ownerToken)).data;
     if(String(me?.company_id)!==String(companyId)||me.company_domain!=='proswpppllc'||String(me.id)!==String(task.user_id)||me.active_flag!==true)throw Error('reminder_owner_identity');
     if(ownerToken!==token&&task.lead_id&&await hasLeadActivity(ownerToken)){handled=true;reason='staff_activity_recorded';}
     if(ownerToken!==token&&!handled){reason=await visibleContact(ownerToken)||null;handled=Boolean(reason);}
    }
   }
   return {task,original:{...original,body:htmlToText(original.body||'')},handled,reason,context,
    fingerprint:reminderHash({...snapshot,originalId:original.id,subject:original.subject,body:original.body,newer:newer.map(m=>m.id),handled,reason})};
  },
 };
}
