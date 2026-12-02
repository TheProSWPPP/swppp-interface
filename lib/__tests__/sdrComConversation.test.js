import {beforeAll,beforeEach,afterAll,describe,it,expect,vi} from 'vitest';
import {reportingTestDb} from './reportingTestDb.js';
import {externalAddresses,viaLabel,matchComMessages,interleave,comMessagesForThread,_comBodyCache} from '../sdrComConversation.js';
import {markReplyState} from '../sdrInboxOverview.js';

// Invented fixtures only. buyer.test / other.test are customers; proswppp.co/.com are ours.
const H=3600000;
const T0=Date.parse('2026-11-30T19:00:00Z');
const iso=ms=>new Date(ms).toISOString();
const com=(id,{at,from,to=[],cc=[],lead=null,person=null,internet=null,evidence=null})=>({id:String(id),thread_id:'pd-1',internet_message_id:internet,
  from_address:from,to_addresses:to,cc_addresses:cc,occurred_at:iso(at),direction:/proswppp/.test(from)?'out':'in',person_id:person,
  pipedrive_lead_id:lead,pipedrive_deal_id:null,link_evidence:lead?evidence||'pipedrive:explicit-thread-or-message-id':evidence});
const coThread=(over={})=>({key:0,mailbox:'rep@proswppp.co',id:'g-1',addresses:['pat@buyer.test','lee@buyer.test'],firstAt:T0,leadId:null,messageIds:new Set(),...over});

describe('addresses and labels',()=>{
 it('keeps only external, non-system addresses',()=>{
  expect(externalAddresses(['"Buyer, Pat" <Pat@Buyer.test>','rep@proswppp.co','Rep <rep@proswppp.com>','no-reply@buyer.test','lee@buyer.test'])).toEqual(['pat@buyer.test','lee@buyer.test']);
 });
 it('names the staff address for sent and received .com mail',()=>{
  expect(viaLabel({from_address:'Rep <rep@proswppp.com>',to_addresses:['pat@buyer.test']})).toBe('Sent from rep@proswppp.com (via Pipedrive)');
  expect(viaLabel({from_address:'pat@buyer.test',to_addresses:['Rep <rep@proswppp.com>'],cc_addresses:['x@proswppp.co']})).toBe('Received at rep@proswppp.com (via Pipedrive)');
 });
});

describe('matching .com messages to a .co thread',()=>{
 const none={projects:new Map(),coThreads:[]};
 it('matches by exact external address (including a cc), from shortly before the first message on',()=>{
  const rows=[com(1,{at:T0-2*H,from:'rep@proswppp.com',to:['lee@buyer.test']}),com(2,{at:T0-30*H,from:'rep@proswppp.com',to:['pat@buyer.test']}),
   com(3,{at:T0+40*H,from:'Pat <pat@buyer.test>',to:['rep@proswppp.com'],cc:['x@buyer.test']}),com(4,{at:T0+41*H,from:'rep@proswppp.com',to:['sam@other.test'],cc:['lee@buyer.test']}),
   com(5,{at:T0+42*H,from:'rep@proswppp.com',to:['patrick@buyer.test']})];
  expect(matchComMessages([coThread()],{...none,messages:rows}).get(0).map(r=>r.id)).toEqual(['1','3','4']);
 });
 it('drops a message linked to another project, and needs the project link when the address is on several',()=>{
  const projects=new Map([['pat@buyer.test',new Map([['lead-a',null]])],['lee@buyer.test',new Map([['lead-a',null],['lead-b',null]])]]);
  const rows=[com(1,{at:T0+H,from:'pat@buyer.test',to:['rep@proswppp.com'],lead:'lead-b'}),com(2,{at:T0+2*H,from:'pat@buyer.test',to:['rep@proswppp.com']}),
   com(3,{at:T0+3*H,from:'lee@buyer.test',to:['rep@proswppp.com']}),com(4,{at:T0+4*H,from:'lee@buyer.test',to:['rep@proswppp.com'],lead:'lead-a'}),
   com(5,{at:T0+5*H,from:'pat@buyer.test',to:['rep@proswppp.com'],lead:'lead-b',evidence:'conflict:source_observations'})];
  // Thread with no verified project: pat's only project (lead-a) stands in for it.
  expect(matchComMessages([coThread({addresses:['pat@buyer.test']})],{projects,coThreads:[],messages:rows}).get(0).map(r=>r.id)).toEqual(['2','5']);
  expect(matchComMessages([coThread({addresses:['lee@buyer.test'],leadId:'lead-a'})],{projects,coThreads:[],messages:rows}).get(0).map(r=>r.id)).toEqual(['4']);
 });
 it('drops a message linked to a different Pipedrive person',()=>{
  const projects=new Map([['pat@buyer.test',new Map([['lead-a','11']])]]);
  const rows=[com(1,{at:T0+H,from:'pat@buyer.test',to:['rep@proswppp.com'],person:'12'}),com(2,{at:T0+2*H,from:'pat@buyer.test',to:['rep@proswppp.com'],person:'11'})];
  expect(matchComMessages([coThread({leadId:'lead-a'})],{projects,coThreads:[],messages:rows}).get(0).map(r=>r.id)).toEqual(['2']);
 });
 it('gives each .com message to the newest .co thread that started before it, once',()=>{
  const later={mailbox:'other@proswppp.co',id:'g-2',addresses:['pat@buyer.test'],first_at:iso(T0+48*H)};
  const rows=[com(1,{at:T0+20*H,from:'pat@buyer.test',to:['rep@proswppp.com']}),com(2,{at:T0+60*H,from:'pat@buyer.test',to:['rep@proswppp.com']})];
  expect(matchComMessages([coThread()],{projects:new Map(),coThreads:[later],messages:rows}).get(0).map(r=>r.id)).toEqual(['1']);
 });
 it('skips a copy of a Gmail message and, for a rep, mail none of their addresses was on',()=>{
  const rows=[com(1,{at:T0+H,from:'pat@buyer.test',to:['rep@proswppp.com'],internet:'<abc@buyer.test>'}),com(2,{at:T0+2*H,from:'pat@buyer.test',to:['boss@proswppp.com']})];
  expect(matchComMessages([coThread({messageIds:new Set(['abc@buyer.test'])})],{...none,messages:rows}).get(0).map(r=>r.id)).toEqual(['2']);
  expect(matchComMessages([coThread()],{...none,messages:rows},{visibleLocals:new Set(['rep'])}).get(0).map(r=>r.id)).toEqual(['1']);
 });
 it('interleaves by time and keeps Gmail order on ties',()=>{
  const g=[{id:'a',receivedAt:iso(T0)},{id:'b',receivedAt:iso(T0+2*H)}];
  expect(interleave(g,[{id:'c',receivedAt:iso(T0+H)},{id:'d',receivedAt:iso(T0+2*H)}]).map(m=>m.id)).toEqual(['a','c','b','d']);
 });
});

const db=reportingTestDb('com_conversation');
describe.skipIf(!db)('combined conversation (Postgres)',()=>{
 const now=new Date(T0+3*24*H);
 beforeAll(async()=>{await db.setup();await db.pool.query(`
  CREATE TABLE sdr_reply_messages(thread_id text,mailbox_email text,received_at timestamptz,reply_kind text,intent text);
  CREATE TABLE sdr_inbox_reply_log(gmail_message_id text,thread_id text,intent text);
  CREATE TABLE sdr_inbox_handled(thread_id text,mailbox_email text,handled_at timestamptz);
  CREATE TABLE sdr_lead_state(pipedrive_lead_id text,person_email text,pipedrive_person_id bigint,crm_company_id text);
  CREATE TABLE sdr_conversation_messages(provider text,account_key text,provider_message_id text,provider_thread_id text,internet_message_id text,
   from_address text,to_addresses jsonb,cc_addresses jsonb,occurred_at timestamptz,direction text,person_id text,pipedrive_lead_id text,pipedrive_deal_id text,link_evidence text);`);});
 afterAll(()=>db.close());
 beforeEach(()=>db.pool.query('TRUNCATE sdr_reply_messages,sdr_inbox_reply_log,sdr_inbox_handled,sdr_lead_state,sdr_conversation_messages'));
 const add=(provider,account,id,thread,{at,from,to=[],cc=[],dir})=>db.pool.query(`INSERT INTO sdr_conversation_messages(provider,account_key,provider_message_id,provider_thread_id,from_address,to_addresses,cc_addresses,occurred_at,direction)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[provider,account,id,thread,from,JSON.stringify(to),JSON.stringify(cc),iso(at),dir]);
 // .co thread: we wrote Pat on day 0, Lee (Pat's colleague) answered on day 1.
 const listed=()=>({id:'g-1',mailbox:'rep@proswppp.co',kind:'sdr',direction:'in',openable:true,from:'Lee <lee@buyer.test>',subject:'Bid',snippet:'Thanks',
  receivedAt:iso(T0+24*H),lastOutbound:false,lastMessageId:'m2',participants:['rep@proswppp.co','pat@buyer.test','lee@buyer.test'],ccParticipants:[],
  messages:[{id:'m1',from:'rep@proswppp.co',to:'pat@buyer.test',receivedAt:iso(T0),lastOutbound:true},{id:'m2',from:'Lee <lee@buyer.test>',to:'rep@proswppp.co',receivedAt:iso(T0+24*H),lastOutbound:false}]});
 const state=async(user={sub:'u',role:'admin'})=>{const t=listed();const frozen=JSON.stringify(t);const [r]=await markReplyState(db.pool,[{...t}],{classifyInbound:()=>null,now,user,companyId:'co',visibleMailboxes:['rep@proswppp.co']});
  expect(JSON.stringify(t)).toBe(frozen);return r;};

 it('a .com reply from us after their .co reply means we are not waiting on them',async()=>{
  await add('pipedrive','pd','p1','pd-1',{at:T0+40*H,from:'Rep <rep@proswppp.com>',to:['lee@buyer.test'],dir:'out'});
  const t=await state();
  expect([t.lastOutbound,t.quiet??null,t.from]).toEqual([true,null,'Rep <rep@proswppp.com>']);
  expect(t.snippet).toBe('Sent from rep@proswppp.com (via Pipedrive)');
 });
 it('their newer .com answer after our .com reply surfaces on the .co thread as Needs reply',async()=>{
  await add('pipedrive','pd','p1','pd-1',{at:T0+40*H,from:'Rep <rep@proswppp.com>',to:['lee@buyer.test'],dir:'out'});
  await add('pipedrive','pd','p2','pd-1',{at:T0+41*H,from:'Lee <lee@buyer.test>',to:['rep@proswppp.com'],cc:['pat@buyer.test'],dir:'in'});
  const t=await state();
  expect([t.lastOutbound,t.quiet??null,t.receivedAt,t.from,t.comLatest.direction]).toEqual([false,null,iso(T0+41*H),'Lee <lee@buyer.test>','in']);
  expect(t.messages.map(m=>m.id)).toEqual(['m1','m2','pipedrive:p1','pipedrive:p2']);
 });
 it('a .com answer to a thread where we wrote last on .co needs a reply; a handled mark before it does not hide it',async()=>{
  await add('pipedrive','pd','p2','pd-1',{at:T0+41*H,from:'Pat <pat@buyer.test>',to:['rep@proswppp.com'],dir:'in'});
  await db.pool.query("INSERT INTO sdr_inbox_handled VALUES('g-1','rep@proswppp.co',$1)",[iso(T0+30*H)]);
  const t=await state();
  expect([t.lastOutbound,t.handled,t.quiet??null]).toEqual([false,false,null]);
 });
 it('a rep does not see a .com message none of their addresses was on',async()=>{
  await add('pipedrive','pd','p2','pd-1',{at:T0+41*H,from:'Pat <pat@buyer.test>',to:['boss@proswppp.com'],dir:'in'});
  expect((await state({sub:'r',role:'sdr'})).comLatest).toBeUndefined();
  expect((await state()).comLatest.direction).toBe('in');
 });
 it('thread view: interleaves .com messages with bodies, and a header line when a body is missing',async()=>{
  _comBodyCache.clear();
  await add('pipedrive','pd','p1','pd-1',{at:T0+40*H,from:'Rep <rep@proswppp.com>',to:['lee@buyer.test'],dir:'out'});
  await add('pipedrive','pd','p2','pd-1',{at:T0+41*H,from:'Lee <lee@buyer.test>',to:['rep@proswppp.com'],dir:'in'});
  const pipedrive={getMailMessage:vi.fn(async id=>id==='p1'?{body:'<p>On it</p>',subject:'Re: Bid'}:Promise.reject(new Error('gone')))};
  const thread={id:'g-1',messages:[{id:'m1',from:'rep@proswppp.co',to:'Pat <pat@buyer.test>',receivedAt:iso(T0)},{id:'m2',from:'lee@buyer.test',to:'rep@proswppp.co',receivedAt:iso(T0+24*H)}]};
  const out=await comMessagesForThread(db.pool,thread,{mailbox:'rep@proswppp.co',companyId:'co',user:{sub:'u',role:'admin'},pipedrive});
  expect(out.map(m=>[m.id,m.via,m.bodyAvailable,m.subject])).toEqual([['pipedrive:p1','Sent from rep@proswppp.com (via Pipedrive)',true,'Re: Bid'],
   ['pipedrive:p2','Received at rep@proswppp.com (via Pipedrive)',false,null]]);
  expect(pipedrive.getMailMessage).toHaveBeenCalledWith('p1',{includeBody:true});
  expect(interleave(thread.messages,out).map(m=>m.id)).toEqual(['m1','m2','pipedrive:p1','pipedrive:p2']);
 });
});
