import {describe,it,expect} from 'vitest';
import * as mod from '../sdrInternalReplyReminderClient.js';
const row={external_id:'39093',id:'action-1',source:'gmail',source_message_id:'msg',mailbox_email:'pm@proswppp.co',thread_id:'thread',received_at:'2026-11-10T12:10:00Z',from_email:'cody@buyer.test',pipedrive_lead_id:'lead-1',payload:{leadId:'lead-1'}};
function fixture(change={}){
 const calls=[];const task={id:39093,user_id:22,done:false,lead_id:'lead-1',person_id:44,due_date:'2026-11-10',note:'[SDR reply action action-1]',subject:'Reply received: Cody',...change.task};
 const thread={messages:[{id:'msg',from:'Cody <cody@buyer.test>',to:'pm@proswppp.co',body:'Please send the proposal',subject:'Pavilion',receivedAt:row.received_at},...(change.later||[])]};
 const fetchImpl=async (url,options)=>{const owner=options.headers['x-api-token']==='owner';calls.push(String(url));const path=new URL(url).pathname;let data;
  if(path.endsWith('/users/me'))data=owner?{id:22,active_flag:true,company_id:13105180,company_domain:'proswpppllc',...change.ownerIdentity}:{company_id:change.company||13105180,company_domain:'proswpppllc'};
  else if(path.endsWith('/users'))data=[{id:22,email:'pm@proswppp.com',active_flag:true},{id:11,email:'dc@proswppp.com',active_flag:true}];
  else if(path.includes('/activities/39093'))data=task;
  else if(path==='/api/v2/activities'){
   const q=new URL(url).searchParams;
   const scope=q.has('lead_id')?'lead':'person';
   const page=change.activityPage?.(scope,q,owner)||{data:[],additional_data:{next_cursor:null}};
   return {ok:true,json:async()=>({success:true,...page})};
  }
  else if(path==='/v1/persons/44')data={id:44,email:[{value:change.personEmail||row.from_email}]};
  else if(path==='/v1/persons/search')data={items:change.personSearch||[]};
  else if(path==='/v1/persons/44/mailMessages'){
   if(change.mailPages)return {ok:true,json:async()=>change.mailPages[Number(new URL(url).searchParams.get('start'))]};
   if(owner&&change.ownerMailResponse)return {ok:true,json:async()=>change.ownerMailResponse};
   if(change.mailResponse)return {ok:true,json:async()=>change.mailResponse};
   data=(owner?change.ownerMails:change.mails)||[];
  }
  else if(path==='/v1/mailbox/mailMessages/msg')data=change.pdMessage;
  else if(path==='/v1/mailbox/mailThreads/thread')data={id:'thread',message_count:change.threadCount??(change.threadMessages||[change.pdMessage]).length};
  else if(path==='/v1/mailbox/mailThreads/thread/mailMessages')data=change.threadMessages||[change.pdMessage];
  else if(path==='/v1/mailbox/mailThreads'){
   if(change.sentPages)return {ok:true,json:async()=>change.sentPages[Number(new URL(url).searchParams.get('start'))]};
   data=(owner?change.ownerSent:change.sent)||[];
  }
  else if(path==='/v1/mailbox/mailThreads/linked')data=(owner?change.ownerDetails:change.details)||null;
  else if(path==='/v1/mailbox/mailThreads/linked/mailMessages')data=change.sentMessages||[];
  else if(path==='/v1/notes')data=(owner?change.ownerNotes:change.notes)||[];
  else if(path.includes('/leads/'))data={id:'lead-1',is_archived:false,person_id:44};
  else data=[];
  return {ok:true,json:async()=>({success:true,data,additional_data:{pagination:{start:Number(new URL(url).searchParams.get('start')||0),limit:Number(new URL(url).searchParams.get('limit')||100),more_items_in_collection:!!change.incomplete}}})};
 };
 const client=mod.createInternalReminderClient({companyId:'13105180',token:'fixture',getThread:async()=>thread,fetchImpl,ownerTokenFor:id=>change.ownerKey&&id===22?'owner':null});
 return {client,calls,task};
}
describe('internal reminder source checks',()=>{
 it('uses current task assignee and verified company identity',async()=>{
  const {client}=fixture();await client.validateIdentity();const c=await client.inspect(row);
  expect(c.task.user_id).toBe(22);expect(c.handled).toBe(false);expect(c.original.body).toBe('Please send the proposal');
 });
 it('rejects another company before reading tasks',async()=>{
  const {client}=fixture({company:7});await expect(client.validateIdentity()).rejects.toThrow('company');
 });
 it('rejects a task that no longer belongs to the recorded reply action',async()=>{
  const {client}=fixture({task:{note:'Another task'}});await expect(client.inspect(row)).rejects.toThrow('identity');
 });
 it('does not call internal forwarding a buyer response',async()=>{
  const {client}=fixture({later:[{id:'forward',from:'pm@proswppp.co',to:'pm@proswppp.com',lastOutbound:true,receivedAt:'2026-11-11T12:00:00Z',subject:'Pavilion'}]});
  expect((await client.inspect(row)).handled).toBe(false);
 });
 it('suppresses after a later outgoing email to this buyer in the same project thread',async()=>{
  const {client}=fixture({later:[{id:'answer',from:'pm@proswppp.co',to:'cody@buyer.test',lastOutbound:true,receivedAt:'2026-11-11T12:00:00Z',subject:'Re: Pavilion'}]});
  expect((await client.inspect(row)).handled).toBe(true);
 });
 it('holds incomplete CRM reads rather than assuming nobody handled it',async()=>{
  const {client}=fixture({incomplete:true});await expect(client.inspect(row)).rejects.toThrow('incomplete');
 });
 it('holds a reassigned project link',async()=>{
  const {client}=fixture({task:{lead_id:'different'}});await expect(client.inspect(row)).rejects.toThrow('identity');
 });
});

it('compares bare UTC CRM times against Gmail timestamps independently of host time zone',async()=>{
 const {client}=fixture({mails:[{sent_flag:1,message_time:'2026-11-10 12:20:00',to:'cody@buyer.test',lead_id:'lead-1',subject:'Pavilion'}]});
 expect((await client.inspect(row)).handled).toBe(true);
});
it('normalizes original Pipedrive timestamps to UTC',async()=>{
 const {client}=fixture({pdMessage:{id:'msg',mail_thread_id:'thread',sent_flag:false,from:[{email_address:'cody@buyer.test'}],to:[{email_address:'pm@proswppp.co'}],message_time:'2026-11-10 12:10:00',subject:'Pavilion',body:'Proposal please'}});
 expect(+new Date((await client.inspect({...row,source:'pipedrive'})).original.receivedAt)).toBe(+new Date('2026-11-10T12:10:00Z'));
});

const emptyMailResponse={success:true,data:null,additional_data:{pagination:{start:0,limit:100,more_items_in_collection:false}}};
it('inspects an open task when Pipedrive explicitly confirms an empty person mail list',async()=>{
 const {client}=fixture({mailResponse:emptyMailResponse});
 const result=await client.inspect(row);
 expect(result.handled).toBe(false);
 expect(result.task.id).toBe(39093);
 expect(result.original.body).toBe('Please send the proposal');
});
it.each([
 ['missing data',{success:true,additional_data:emptyMailResponse.additional_data}],
 ['malformed data',{...emptyMailResponse,data:{}}],
 ['failed response',{...emptyMailResponse,success:false}],
 ['missing pagination',{success:true,data:null}],
 ['missing completion',{...emptyMailResponse,additional_data:{pagination:{start:0,limit:100}}}],
 ['more pages',{...emptyMailResponse,additional_data:{pagination:{start:0,limit:100,more_items_in_collection:true}}}],
 ['later page',{...emptyMailResponse,additional_data:{pagination:{start:100,limit:100,more_items_in_collection:false}}}],
 ['wrong limit',{...emptyMailResponse,additional_data:{pagination:{start:0,limit:0,more_items_in_collection:false}}}],
])('still holds the task for %s in the person mail response',async(_name,mailResponse)=>{
 const {client}=fixture({mailResponse});
 await expect(client.inspect(row)).rejects.toThrow(/reminder_source_/);
});
it('retains a visible staff-answer suppression when the CRM person mail list is empty',async()=>{
 const {client}=fixture({mailResponse:emptyMailResponse,later:[{id:'answer',from:'pm@proswppp.co',to:'cody@buyer.test',lastOutbound:true,receivedAt:'2026-11-11T12:00:00Z',subject:'Re: Pavilion'}]});
 expect((await client.inspect(row)).reason).toBe('later_reply');
});

it.each([
 ['3 opens recorded for outreach to buyer.<br />[SDR open alert 9d8b4467-ba97-4643-afe9-11af15b8eb05]',false],
 ['<b>No Bid Conf sent (11/27 lead run).</b> CMD 11/27 shows a bidding stage.',false],
 ['No Bid Conf sent after my call. Buyer wants pricing tomorrow.',true],
 ['3 opens recorded for outreach to buyer. I called and agreed a date.',true],
])('recognizes the source of a dated lead note: %s',async(content,handled)=>{
 const {client}=fixture({notes:[{add_time:'2026-11-11 12:00:00',content}]});
 expect((await client.inspect(row)).handled).toBe(handled);
});

const buyerAnswer={sent_flag:1,message_time:'2026-11-18 17:20:00',to:'cody@buyer.test',lead_id:'lead-1',subject:'Re: Pavilion'};
it('finds a later buyer answer visible only to the current owner',async()=>{
 const {client}=fixture({ownerKey:true,ownerMails:[buyerAnswer]});
 expect((await client.inspect(row)).reason).toBe('visible_crm_reply');
});
it('finds a human note visible only to the owner',async()=>{
 const {client}=fixture({ownerKey:true,ownerNotes:[{add_time:'2026-11-18 17:20:00',content:'Called buyer and agreed on a date.'}]});
 expect((await client.inspect(row)).reason).toBe('staff_activity_recorded');
});
it.each([{id:88},{company_id:17},{company_domain:'elsewhere'},{active_flag:false}])('holds a configured owner identity mismatch %o',async ownerIdentity=>{
 await expect(fixture({ownerKey:true,ownerIdentity}).client.inspect(row)).rejects.toThrow('owner_identity');
});
it('holds incomplete owner mail even after complete shared history',async()=>{
 await expect(fixture({ownerKey:true,ownerMailResponse:{success:true,data:[],additional_data:{}}}).client.inspect(row)).rejects.toThrow('incomplete');
});
it('keeps the task open when same-subject mail explicitly belongs to a different project',async()=>{
 expect((await fixture({mails:[{...buyerAnswer,lead_id:'different'}]}).client.inspect(row)).handled).toBe(false);
});

it('holds a Pipedrive thread whose returned messages do not reconcile with the thread count',async()=>{
 const {client}=fixture({pdMessage:{id:'msg',mail_thread_id:'thread'},threadCount:2});
 await expect(client.inspect({...row,source:'pipedrive'})).rejects.toThrow('incomplete');
});

const linkedThread={id:'linked',message_count:1,lead_id:'lead-1',last_message_sent_timestamp:'2026-11-18T17:20:00Z'};
const changedSubject={...buyerAnswer,id:'mail-2',lead_id:null,mail_thread_id:'linked',subject:'New subject',sent_flag:true};
it('finds a boolean outbound with a changed subject through owner-visible thread metadata',async()=>{
 expect((await fixture({ownerKey:true,ownerMails:[changedSubject],ownerDetails:linkedThread}).client.inspect(row)).reason).toBe('visible_crm_reply');
});
it('finds a same-project buyer reply in a lead-linked sent thread absent from person mail',async()=>{
 expect((await fixture({sent:[linkedThread],sentMessages:[changedSubject]}).client.inspect(row)).reason).toBe('visible_crm_reply');
});
it('checks the owner sent folder separately using that owner credential',async()=>{
 expect((await fixture({ownerKey:true,ownerSent:[linkedThread],sentMessages:[changedSubject]}).client.inspect(row)).reason).toBe('visible_crm_reply');
});
it('keeps an internal forward in a lead-linked thread eligible for a check',async()=>{
 expect((await fixture({sent:[linkedThread],sentMessages:[{...changedSubject,to:'staff@proswppp.com'}]}).client.inspect(row)).handled).toBe(false);
});
it('accepts a boolean sent flag in the original Pipedrive thread even if the subject changed',async()=>{
 const inbound={id:'msg',mail_thread_id:'thread',sent_flag:false,from:'cody@buyer.test',message_time:'2026-11-10 12:10:00',subject:'Pavilion'};
 const outbound={...changedSubject,mail_thread_id:'thread'};
 const {client}=fixture({pdMessage:inbound,threadMessages:[inbound,outbound]});
 expect((await client.inspect({...row,source:'pipedrive'})).reason).toBe('later_reply');
});
it.each([{sent_flag:'invalid'},{message_time:'not recorded'}])('holds malformed person mail that could change the decision %o',async changes=>{
 await expect(fixture({mails:[{...buyerAnswer,...changes}]}).client.inspect(row)).rejects.toThrow('incomplete');
});
it('holds a nonempty first page that starts after zero',async()=>{
 await expect(fixture({mailResponse:{success:true,data:[buyerAnswer],additional_data:{pagination:{start:10,limit:100,more_items_in_collection:false}}}}).client.inspect(row)).rejects.toThrow('incomplete');
});
it('holds a sent listing with an unreliable cutoff order',async()=>{
 const older={...linkedThread,id:'old',lead_id:null,last_message_sent_timestamp:'2026-10-12T00:00:00Z'};
 await expect(fixture({sent:[older,{...linkedThread,lead_id:null}]}).client.inspect(row)).rejects.toThrow('incomplete');
});
it('still scans lead-linked sent mail after an explicitly empty exact person search',async()=>{
 const {client}=fixture({task:{person_id:null},personSearch:[],sent:[linkedThread],sentMessages:[changedSubject]});
 expect((await client.inspect(row)).reason).toBe('visible_crm_reply');
});
it('continues a short sent page using its verified offset before deciding',async()=>{
 const sentPages=[
  {success:true,data:[{...linkedThread,id:'unrelated',lead_id:'another-lead'}],additional_data:{pagination:{start:0,limit:500,more_items_in_collection:true,next_start:1}}},
  {success:true,data:[linkedThread],additional_data:{pagination:{start:1,limit:500,more_items_in_collection:false}}}
 ];
 expect((await fixture({sentPages,sentMessages:[changedSubject]}).client.inspect(row)).reason).toBe('visible_crm_reply');
});

const paged=(start,limit,rows,next)=>({success:true,data:rows,additional_data:{pagination:{
 start,limit,more_items_in_collection:next!=null,next_start:next
}}});
it.each(['mailPages','sentPages'])('holds when %s promises a continuation that returns empty',async key=>{
 const sent=key==='sentPages', limit=sent?500:100;
 const first=sent?{...linkedThread,lead_id:'other'}:{...buyerAnswer,id:'first',lead_id:'other'};
 const pages=[paged(0,limit,[first],1),paged(1,limit,[],null)];
 await expect(fixture({[key]:pages}).client.inspect(row)).rejects.toThrow('incomplete');
});
it('holds repeated person mail across pages',async()=>{
 const mail={...buyerAnswer,id:'same',lead_id:'other'};
 const mailPages=[paged(0,100,[mail],1),paged(1,100,[mail],null)];
 await expect(fixture({mailPages}).client.inspect(row)).rejects.toThrow('incomplete');
});
it.each([{message_time:'2026-11-31 12:00:00'},{to:null},{to:'unreadable'},{to:[{email_address:'rep@company.test'},{email_address:'unreadable'}]},{to:'staff@company.test, unreadable'}])('holds malformed later native mail %o',async changes=>{
 const inbound={id:'msg',mail_thread_id:'thread',sent_flag:false,from:'cody@buyer.test',message_time:'2026-11-10 12:10:00'};
 const outbound={...changedSubject,mail_thread_id:'thread',...changes};
 await expect(fixture({pdMessage:inbound,threadMessages:[inbound,outbound]}).client.inspect({...row,source:'pipedrive'})).rejects.toThrow('incomplete');
});

it('accepts a quoted display name with a comma in a complete list',async()=>{
 const later=[{id:'reply',lastOutbound:true,to:'"Buyer, Cody" <cody@buyer.test>, PM <pm@company.test>',receivedAt:'2026-11-18T17:20:00Z'}];
 expect((await fixture({later}).client.inspect(row)).reason).toBe('later_reply');
});

describe.each(['shared person','owner person','lead-linked sent','original thread'])('recipient integrity in %s history',route=>{
 it.each([[{email_address:'staff@company.test'},{email_address:'unreadable'}],['cody@..'],['a..b@buyer.test'],[{email_address:'staff@company.test'},{email_address:'Kate@buyer.test'}]].map(to=>({to})))('holds unreadable $to',async({to})=>{
  const mail={...changedSubject,to};
  const inbound={id:'msg',mail_thread_id:'thread',sent_flag:false,from:'cody@buyer.test',message_time:'2026-11-10 12:10:00'};
  const byRoute={
   'shared person':{mails:[mail]},'owner person':{ownerKey:true,ownerMails:[mail]},
   'lead-linked sent':{sent:[linkedThread],sentMessages:[mail]},
   'original thread':{pdMessage:inbound,threadMessages:[inbound,{...mail,mail_thread_id:'thread'}]},
  };
  const source=route==='original thread'?{...row,source:'pipedrive'}:row;
  await expect(fixture(byRoute[route]).client.inspect(source)).rejects.toThrow('incomplete');
 });
});

const completed={id:72,lead_id:'lead-1',person_id:44,deal_id:null,project_id:null,done:true,type:'call',subject:'Discussed pricing',marked_as_done_time:'2026-11-10T12:11:00Z'};
function activityFixture(activity,scope='lead',over={}){
 return fixture({...over,activityPage:(which,q,owner)=>{
  expect(q.get('done')).toBe('true');
  expect(q.get('updated_since')).toBe('2026-11-10T12:10:00Z');
  const include=which===scope&&(!over.ownerKey||owner);
  return {data:include?[activity]:[],additional_data:{next_cursor:null}};
 }});
}
it.each(['call','meeting','email','task','contact_attempt'])('suppresses after a completed project %s',async type=>{
 expect((await activityFixture({...completed,type}).client.inspect(row)).reason).toBe('staff_activity_recorded');
});
it('finds a call saved only on the confirmed buyer, including in the owner view',async()=>{
 expect((await activityFixture({...completed,lead_id:null},'person',{ownerKey:true}).client.inspect(row)).reason).toBe('staff_activity_recorded');
});
it.each([
 [{...completed,marked_as_done_time:row.received_at},'lead',{}],
 [{...completed,type:'email',subject:'Outreach step 2 sent to buyer@example.org'},'lead',{}],
 [{...completed,lead_id:'another-lead'},'person',{}],
 [{...completed,lead_id:null,deal_id:5},'person',{}],
 [{...completed,lead_id:null},'person',{personEmail:'other@example.org'}],
])('ignores activity outside the buyer follow-up',async(a,scope,change)=>{
 expect((await activityFixture(a,scope,change).client.inspect(row)).handled).toBe(false);
});
it('checks the next activity page before sending',async()=>{
 const {client}=fixture({activityPage:(_,q)=>q.has('cursor')?{data:[completed],additional_data:{next_cursor:null}}:
  {data:[{...completed,id:11,marked_as_done_time:row.received_at}],additional_data:{next_cursor:'page2'}}});
 expect((await client.inspect(row)).reason).toBe('staff_activity_recorded');
});
it('holds the reminder if activity history is incomplete',async()=>{
 const {client}=fixture({activityPage:()=>({data:[],additional_data:{}})});
 await expect(client.inspect(row)).rejects.toThrow('incomplete');
});
