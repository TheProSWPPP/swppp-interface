import {beforeAll,beforeEach,afterAll,describe,it,expect} from 'vitest';
import {reportingTestDb} from './reportingTestDb.js';
import {applyReplyTriage,automaticHeaders,matchReplyThreads} from '../sdrInboxOverview.js';
import {classifyInbound} from '../inboxReplyWatch.js';

const now=new Date('2026-12-02T18:00:00Z');
const daysAgo=n=>new Date(now.getTime()-n*86400000).toISOString();
const thread=(id,{at=daysAgo(2),from='Pat Buyer <pat@buyer.test>',headers={},lastOutbound=false}={})=>({id,mailbox:'rep@seller.test',direction:'in',openable:true,
  from,receivedAt:at,lastOutbound,lastMessageId:`${id}-m2`,messages:[{id:`${id}-m1`,lastOutbound:true},{id:`${id}-m2`,from,receivedAt:at,lastOutbound,...headers}]});

describe('automatic mail headers',()=>{
 it('reads Auto-Submitted, X-Autoreply and Precedence',()=>{
  expect(automaticHeaders({autoSubmitted:'auto-replied'})).toBe(true);
  expect(automaticHeaders({autoSubmitted:'auto-generated'})).toBe(true);
  expect(automaticHeaders({autoSubmitted:'no'})).toBe(false);
  expect(automaticHeaders({xAutoreply:'yes'})).toBe(true);
  for(const p of ['auto_reply','bulk','junk','Bulk'])expect(automaticHeaders({precedence:p})).toBe(true);
  expect(automaticHeaders({precedence:'list'})).toBe(false);
  expect(automaticHeaders(null)).toBe(false);expect(automaticHeaders({})).toBe(false);
 });
 it('classifyInbound treats a header-marked message as automatic but keeps a bounce a bounce',()=>{
  const departure='Jordan is no longer with the company, please contact Sam instead';
  expect(classifyInbound('Jordan <jordan@buyer.test>','Re: Project',departure)).toBeNull();
  expect(classifyInbound('Jordan <jordan@buyer.test>','Re: Project',departure,{autoSubmitted:'auto-replied'})).toBe('auto');
  expect(classifyInbound('Mail Delivery Subsystem <mailer-daemon@buyer.test>','Undeliverable','',{autoSubmitted:'auto-replied'})).toBe('bounce');
  expect(classifyInbound('Pat <pat@buyer.test>','Re: Project','Yes, send pricing',{autoSubmitted:'no',precedence:''})).toBeNull();
 });
});

const db=reportingTestDb('reply_triage');
describe.skipIf(!db)('Needs reply triage (Postgres)',()=>{
 beforeAll(async()=>{await db.setup();await db.pool.query(`
  CREATE TABLE sdr_reply_messages(thread_id text,mailbox_email text,received_at timestamptz,reply_kind text,intent text);
  CREATE TABLE sdr_inbox_reply_log(gmail_message_id text,thread_id text,intent text);
  CREATE TABLE sdr_conversation_messages(direction text,occurred_at timestamptz,to_addresses jsonb,cc_addresses jsonb);
  CREATE TABLE sdr_lead_state(pipedrive_lead_id text,person_email text,lead_title text,crm_company_id text);
  CREATE TABLE permit_operator_email(email text,contact_name text,operator_key text);`);});
 afterAll(()=>db.close());
 beforeEach(()=>db.pool.query('TRUNCATE sdr_reply_messages,sdr_inbox_reply_log,sdr_conversation_messages,sdr_lead_state,permit_operator_email'));
 const triage=threads=>applyReplyTriage(db.pool,threads,{now,isAutomatic:automaticHeaders});

 it('leaves a recent, unanswered, unclassified reply counted',async()=>{
  const [t]=await triage([thread('fresh')]);expect(t.quiet).toBeUndefined();
 });
 it('drops replies older than 30 days',async()=>{
  const [t]=await triage([thread('old',{at:daysAgo(31)})]);expect(t.quiet).toBe('old');
 });
 it('drops header-marked automatic replies',async()=>{
  const [t]=await triage([thread('auto',{headers:{autoSubmitted:'auto-replied'}})]);expect(t.quiet).toBe('automatic');
 });
 it('drops a reply the classifier filed as no-action, only when that is the latest buyer message',async()=>{
  await db.pool.query("INSERT INTO sdr_reply_messages VALUES('closed','rep@seller.test',$1,'human','not_interested'),('later','rep@seller.test',$2,'human','no_action'),('keen','rep@seller.test',$1,'human','question')",[daysAgo(2),daysAgo(5)]);
  const [closed,later,keen]=await triage([thread('closed'),thread('later',{at:daysAgo(2)}),thread('keen')]);
  expect(closed.quiet).toBe('no_action');expect(later.quiet).toBeUndefined();expect(keen.quiet).toBeUndefined();
 });
 it('reads the older reply log label for the same Gmail message',async()=>{
  await db.pool.query("INSERT INTO sdr_inbox_reply_log VALUES('legacy-m2','legacy','in_house')");
  expect((await triage([thread('legacy')]))[0].quiet).toBe('no_action');
 });
 it('drops a reply answered later from any recorded mailbox, including a cc and a .com reply',async()=>{
  await db.pool.query(`INSERT INTO sdr_conversation_messages VALUES
   ('out',$1,'["Pat Buyer <pat@buyer.test>"]','[]'),
   ('out',$1,'["someone@else.test"]','["Lee <lee@buyer.test>"]'),
   ('out',$2,'["kim@buyer.test"]','[]'),
   ('in',$1,'["alex@buyer.test"]','[]'),
   ('out',$1,'["mpat@buyer.test"]','[]')`,[daysAgo(1),daysAgo(3)]);
  const threads=await triage([thread('a'),thread('b',{from:'lee@buyer.test'}),thread('c',{from:'Kim <kim@buyer.test>'}),thread('d',{from:'alex@buyer.test'}),thread('e',{from:'pat@buyer.test',at:daysAgo(0.5)})]);
  expect(threads.map(t=>t.quiet??null)).toEqual(['answered','answered',null,null,null]);
 });
 it('By-mailbox matching marks only lead or permit threads as replies',async()=>{
  await db.pool.query("INSERT INTO sdr_lead_state VALUES('lead','pat@buyer.test','Project','co');INSERT INTO permit_operator_email VALUES('op@permit.test','Op','op-key')");
  const t=(id,from)=>({id,mailbox:'rep@seller.test',from,participants:[from.match(/<(.+)>/)?.[1]||from]});
  const {replyThreads}=await matchReplyThreads(db.pool,[t('lead','Pat <pat@buyer.test>'),t('permit','op@permit.test'),t('google','Google <no-reply@accounts.google.test>')],{sub:'u',role:'admin'},new Map(),
   {companyId:'co',classifyInbound:()=>null,parseEmailAddr:v=>v});
  expect(replyThreads.map(r=>[r.id,r.kind,r.direction,r.attribution??null])).toEqual([['lead','sdr','in','unresolved'],['permit','permit','in',null]]);
 });
});
