import {beforeAll,beforeEach,afterAll,describe,it,expect} from 'vitest';
import {reportingTestDb} from './reportingTestDb.js';
import {readStoredCoThreads,_comSubjectCache} from '../sdrComConversation.js';
import {storedComReplyThreads,markReplyState} from '../sdrInboxOverview.js';

// Invented fixtures only. buyer.test / vendor.test are outside parties; proswppp.co/.com are ours.
const H=3600000,D=24*H;
const now=new Date('2026-12-01T15:00:00Z');
const iso=ms=>new Date(ms).toISOString();
const ago=days=>now.getTime()-days*D;
const parse=s=>{const m=String(s||'').match(/<([^>]+)>/);return (m?m[1]:String(s||'')).trim().toLowerCase();};
const classifyInbound=(from)=>/mailer-daemon/i.test(from||'')?'bounce':null;
const admin={sub:'u-admin',role:'admin'};

const db=reportingTestDb('stored_com_threads');
describe.skipIf(!db)('older .co threads with a recent .com message (Postgres)',()=>{
 beforeAll(async()=>{await db.setup();await db.pool.query(`
  CREATE TABLE sdr_conversation_messages(provider text,account_key text,provider_message_id text,provider_thread_id text,internet_message_id text,
   from_address text,to_addresses jsonb DEFAULT '[]',cc_addresses jsonb DEFAULT '[]',occurred_at timestamptz,direction text,person_id text,
   pipedrive_lead_id text,pipedrive_deal_id text,link_evidence text);
  CREATE TABLE sdr_lead_state(pipedrive_lead_id text,person_email text,pipedrive_person_id bigint,crm_company_id text,lead_title text);
  CREATE TABLE permit_operator_email(email text,contact_name text,operator_key text);
  CREATE TABLE sdr_reply_messages(provider_message_id text,thread_id text,mailbox_email text,received_at timestamptz,pipedrive_lead_id text,link_status text,reply_kind text,intent text);
  CREATE TABLE sdr_message_facts(provider text,thread_id text,mailbox_email text,pipedrive_lead_id text,link_status text,is_test boolean);
  CREATE TABLE sdr_crm_snapshots(company_id text,entity text,entity_id text,access_status text,lifecycle text,is_test boolean);
  CREATE TABLE sdr_inbox_reply_log(gmail_message_id text,thread_id text,intent text);
  CREATE TABLE sdr_inbox_handled(thread_id text,mailbox_email text,handled_at timestamptz);
  CREATE TABLE sdr_outreach_log(pipedrive_lead_id text,source text,sent_at timestamptz,subject text,external_ref text);`);});
 afterAll(()=>db.close());
 beforeEach(()=>db.pool.query('TRUNCATE sdr_conversation_messages,sdr_lead_state,permit_operator_email,sdr_reply_messages,sdr_message_facts,sdr_crm_snapshots,sdr_inbox_reply_log,sdr_inbox_handled,sdr_outreach_log'));
 const add=(provider,account,id,thread,{at,from,to=[],cc=[],dir})=>db.pool.query(`INSERT INTO sdr_conversation_messages(provider,account_key,provider_message_id,provider_thread_id,from_address,to_addresses,cc_addresses,occurred_at,direction)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[provider,account,id,thread,from,JSON.stringify(to),JSON.stringify(cc),iso(at),dir]);
 const lead=(id,email)=>db.pool.query(`INSERT INTO sdr_lead_state VALUES($1,$2,NULL,'co','Project '||$1)`,[id,email]);
 const run=async({loaded=[],user=admin,boxes=['rep@proswppp.co'],pipedrive=null}={})=>{
  const found=await storedComReplyThreads(db.pool,loaded,{mailboxes:boxes,user,companyId:'co',visibleMailboxes:boxes,classifyInbound,parseEmailAddr:parse,pipedrive,now});
  await markReplyState(db.pool,found.replyThreads,{classifyInbound,now,user,companyId:'co',visibleMailboxes:boxes});
  return found;
 };
 // An outreach thread on .co from 60 days ago (only our message), and the buyer's answer at our .com address.
 const seed=async({answerDays=2,answerFrom='Pat <pat@buyer.test>'}={})=>{
  await lead('lead-a','pat@buyer.test');
  await add('gmail','rep@proswppp.co','g1','t-old',{at:ago(60),from:'rep@proswppp.co',to:['Pat <pat@buyer.test>'],dir:'out'});
  await add('pipedrive','pd','p1','pd-1',{at:ago(answerDays),from:answerFrom,to:['Rep <rep@proswppp.com>'],dir:'in'});
 };

 it('adds the older thread from stored rows, and it needs a reply',async()=>{
  await seed();
  const {replyThreads,repliedLeads}=await run();
  expect(replyThreads.map(t=>[t.mailbox,t.id,t.stored,t.openable])).toEqual([['rep@proswppp.co','t-old',true,true]]);
  const [t]=replyThreads;
  expect([t.lastOutbound,t.quiet??null,t.handled,t.from,t.comLatest.direction]).toEqual([false,null,false,'Pat <pat@buyer.test>','in']);
  expect(t.messages.map(m=>m.id)).toEqual(['g1','pipedrive:p1']);
  expect([...repliedLeads]).toEqual([]); // no verified project link: attribution stays unresolved
  expect(t.attribution).toBe('unresolved');
 });
 it('takes the project from the .com messages Pipedrive linked to it, and the subject from stored data',async()=>{
  await seed();
  await db.pool.query("UPDATE sdr_conversation_messages SET pipedrive_lead_id='lead-a' WHERE provider='pipedrive'");
  await db.pool.query("INSERT INTO sdr_outreach_log VALUES('lead-a','pipedrive',$1,'Re: Site plan for Elm St','pd-1')",[iso(ago(3))]);
  const pipedrive={getMailMessage:async()=>{throw new Error('must not read');}};
  const {replyThreads,repliedLeads}=await run({pipedrive});
  const [t]=replyThreads;
  expect([t.subject,t.lead,t.attribution]).toEqual(['Re: Site plan for Elm St',{lead_id:'lead-a',lead_title:'Project lead-a'},undefined]);
  expect([...repliedLeads]).toEqual(['lead-a']);
  // a link Pipedrive itself reports as conflicting keeps it for review
  await db.pool.query("UPDATE sdr_conversation_messages SET link_evidence='conflict:source_observations' WHERE provider='pipedrive'");
  expect((await run({pipedrive})).replyThreads[0].attribution).toBe('unresolved');
 });
 it('with no stored subject, reads it once from the Pipedrive Mail API (read only, cached)',async()=>{
  await seed();
  _comSubjectCache.clear();
  let reads=0;
  const pipedrive={getMailMessage:async id=>{reads++;return {id,subject:'Re: Grading permit'};}};
  expect((await run({pipedrive})).replyThreads[0].subject).toBe('Re: Grading permit');
  expect((await run({pipedrive})).replyThreads[0].subject).toBe('Re: Grading permit');
  expect(reads).toBe(1);
  _comSubjectCache.clear();
  expect((await run({pipedrive:{getMailMessage:async()=>{throw new Error('down');}}})).replyThreads[0].subject).toBe(null);
 });
 it('leaves out a thread the inbox read already listed',async()=>{
  await seed();
  expect((await run({loaded:[{mailbox:'REP@proswppp.co',id:'t-old'}]})).replyThreads).toEqual([]);
 });
 it('a .com answer older than 30 days adds nothing',async()=>{
  await seed({answerDays:31});
  expect((await run()).replyThreads).toEqual([]);
 });
 it('only our own .com message (no answer from them) adds nothing',async()=>{
  await lead('lead-a','pat@buyer.test');
  await add('gmail','rep@proswppp.co','g1','t-old',{at:ago(60),from:'rep@proswppp.co',to:['pat@buyer.test'],dir:'out'});
  await add('pipedrive','pd','p1','pd-1',{at:ago(2),from:'Rep <rep@proswppp.com>',to:['pat@buyer.test'],dir:'out'});
  expect((await run()).replyThreads).toEqual([]);
 });
 it('a sender with no .co thread, or a thread with no lead, stays out',async()=>{
  await add('pipedrive','pd','p9','pd-9',{at:ago(1),from:'sales@vendor.test',to:['rep@proswppp.com'],dir:'in'});
  await add('gmail','rep@proswppp.co','g7','t-vendor',{at:ago(50),from:'rep@proswppp.co',to:['ops@vendor.test'],dir:'out'});
  await add('pipedrive','pd','p8','pd-8',{at:ago(1),from:'ops@vendor.test',to:['rep@proswppp.com'],dir:'in'});
  expect((await run()).replyThreads).toEqual([]);
 });
 it('the .com answer belongs to the newer .co thread, so the older one is not added twice',async()=>{
  await seed();
  await add('gmail','rep@proswppp.co','g2','t-new',{at:ago(10),from:'rep@proswppp.co',to:['pat@buyer.test'],dir:'out'});
  expect((await run()).replyThreads.map(t=>t.id)).toEqual(['t-new']);
  expect((await run({loaded:[{mailbox:'rep@proswppp.co',id:'t-new'}]})).replyThreads).toEqual([]);
 });
 it('same Needs-reply rules: answered later, handled, no-action',async()=>{
  await seed();
  await add('pipedrive','pd','p2','pd-1',{at:ago(1),from:'Rep <rep@proswppp.com>',to:['pat@buyer.test'],dir:'out'});
  expect((await run()).replyThreads[0].lastOutbound).toBe(true);
  await db.pool.query("DELETE FROM sdr_conversation_messages WHERE provider_message_id='p2'");
  await db.pool.query("INSERT INTO sdr_inbox_handled VALUES('t-old','rep@proswppp.co',$1)",[iso(ago(1))]);
  expect((await run()).replyThreads[0].handled).toBe(true);
 });
 it('only the mailboxes passed in (connected and visible to the user)',async()=>{
  await seed();
  expect((await run({boxes:['other@proswppp.co']})).replyThreads).toEqual([]);
  expect((await run({boxes:['other@proswppp.co','rep@proswppp.co']})).replyThreads.map(t=>t.id)).toEqual(['t-old']);
 });
 it('reads stored rows only: participants, cc and order come from the stored headers',async()=>{
  await seed();
  await add('gmail','rep@proswppp.co','g0','t-old',{at:ago(61),from:'rep@proswppp.co',to:['Pat <pat@buyer.test>, Lee <lee@buyer.test>'],cc:['Sam <sam@buyer.test>'],dir:'out'});
  const [t]=await readStoredCoThreads(db.pool,{mailboxes:['rep@proswppp.co'],since:ago(30),until:now});
  expect([t.id,t.messageCount,t.participants,t.ccParticipants,t.messages.map(m=>m.id)]).toEqual(
   ['t-old',2,['rep@proswppp.co','pat@buyer.test','lee@buyer.test'],['sam@buyer.test'],['g0','g1']]);
 });
});
