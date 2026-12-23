import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {readFile} from 'node:fs/promises';
import {reportingTestDb} from './reportingTestDb.js';
import {approveAndSendPermitDraft,sendPermitToOperator} from '../permitDrafts.js';
import {runPermitAutoOutreach} from '../permitAuto.js';
import {findEmailsForPromoted} from '../permitEmailFind.js';
import {setOutreachControl} from '../sdrOutreachControls.js';
import * as apollo from '../apolloClient.js';
import {listOrganizations} from '../pipedriveClient.js';
vi.mock('../apolloClient.js',()=>({matchContactByEmail:vi.fn(),getContact:vi.fn(),updateContactCustomFields:vi.fn(),addContactsToSequence:vi.fn()}));
vi.mock('../pipedriveClient.js',()=>({listOrganizations:vi.fn()}));
vi.mock('../sendRamp.js',()=>({dailyCap:()=>100,mailboxBounceHealth:async()=>new Map()}));
const db=reportingTestDb('permit_provider');
const mailbox={id:'mailbox',email:'rep@example.test',apollo_mailbox_id:'sender',permit_enabled:true,daily_send_limit:100};
const op={operator_key:'operator',operator_name:'Synthetic Facility',email:'recipient@example.test'};
const tpl={apollo_sequence_id:'permit-campaign',subject:'Synthetic subject',body_html:'Synthetic body'};
describe.skipIf(!db)('permit writers share SDR provider protections',()=>{
 beforeAll(async()=>{
  await db.setup();
  await db.pool.query(`CREATE TABLE sdr_sends(id text,draft_id text,pipedrive_lead_id text,apollo_contact_id text,apollo_sequence_id text,status text,mailbox_id text,sent_at timestamptz,next_send_at timestamptz,current_step int,step_status text);
  CREATE TABLE sdr_drafts(id text,contact_email_snapshot text);
  CREATE TABLE sdr_lead_state(pipedrive_lead_id text,pipedrive_person_id text,person_email text,lead_origin text,crm_status text);
  CREATE TABLE permit_sends(id bigserial,operator_key text,apollo_contact_id text,apollo_sequence_id text,mailbox_id text,status text,draft_id text,sent_at timestamptz DEFAULT now());
  CREATE TABLE sdr_settings(id int,contact_cooldown_days int);INSERT INTO sdr_settings VALUES(1,14);CREATE TABLE sdr_message_facts(provider text,direction text,provider_status text,prospect_email text,occurred_at timestamptz,human_reply boolean,sequence_step int,mailbox_email text,campaign_id text);
  CREATE TABLE permit_facilities(operator_key text,master_permit text,external_permit_nmbr text,score numeric,expiration_date date,state text,operator_name text);
  INSERT INTO permit_facilities VALUES('operator','non-renewal');
  CREATE TABLE permit_operator_email(operator_key text PRIMARY KEY,email text,nb_result text,nb_checked_at timestamptz,renewal_released_at timestamptz,renewal_permit text,operator_name text,contact_name text,title text,domain text,apollo_org_id text);
  INSERT INTO permit_operator_email VALUES('operator','recipient@example.test','valid',now());
  CREATE TABLE permit_outreach(operator_key text,status text,channel text,note text,created_at timestamptz DEFAULT now());
  CREATE TABLE permit_engine_settings(id int,active bool,auto_send_enabled bool);
  CREATE TABLE permit_msgp_template(id int,subject text,body_html text,expired_subject text,expired_body_html text,expiry_switch_at timestamptz,apollo_sequence_id text);
  CREATE TABLE sdr_mailboxes(id text,email text,apollo_mailbox_id text,permit_enabled bool,warmup_started_at timestamptz,daily_send_limit int,active boolean DEFAULT true,permit_signature text,permit_daily_cap int);
  CREATE TABLE permit_drafts(id text,operator_key text,email text,subject text,body text,apollo_sequence_id text,assigned_mailbox_id text,status text,approved_at timestamptz,sent_at timestamptz,updated_at timestamptz,apollo_contact_id text,reject_reason text);`);
  for (const name of ['sdr-provider-operations','sdr-outreach-controls']) await db.pool.query(await readFile(new URL(`../../migrations/2026-10-07-${name}.sql`,import.meta.url),'utf8'));
  await db.pool.query(await readFile(new URL('../../migrations/2026-10-10-sdr-enrollment-phases.sql',import.meta.url),'utf8'));
 });
 afterAll(async()=>await db.close());
 afterEach(()=>vi.unstubAllEnvs());
 beforeEach(async()=>{
  vi.clearAllMocks();vi.stubEnv('APOLLO_API_KEY','synthetic');vi.stubEnv('SDR_CRM_COMPANY_ID','company');
  apollo.matchContactByEmail.mockResolvedValue({id:'contact',contact:{id:'contact',email:op.email}});apollo.getContact.mockResolvedValue({id:'contact',contact_campaign_statuses:[]});apollo.addContactsToSequence.mockResolvedValue({contacts:[{id:'contact'}]});
  await db.pool.query(`TRUNCATE sdr_sends,sdr_drafts,sdr_lead_state,sdr_message_facts,permit_sends,permit_outreach,permit_engine_settings,sdr_mailboxes,permit_drafts,sdr_provider_membership_observations,sdr_provider_operations,sdr_outreach_control_decisions,sdr_outreach_controls;
  INSERT INTO permit_engine_settings VALUES(1,true); INSERT INTO sdr_mailboxes VALUES('mailbox','rep@example.test','sender',true,NULL,100);
  INSERT INTO permit_drafts(id,operator_key,email,subject,body,apollo_sequence_id,assigned_mailbox_id,status,updated_at) VALUES('draft','operator','recipient@example.test','subject','body','permit-campaign','mailbox','approved',now());`);
 });
 for(const mode of ['manual','automatic']) {
  const send=()=>mode==='manual'?approveAndSendPermitDraft(db.pool,'draft'):sendPermitToOperator(db.pool,op,mailbox,tpl);
  it(`${mode}: accepted contact response stays unresolved without a generation receipt`,async()=>{
   await send();
   expect((await db.pool.query('SELECT state,reason FROM sdr_provider_operations')).rows).toEqual([{state:'unresolved',reason:'accepted_generation_unverified'}]);
   expect(apollo.updateContactCustomFields).toHaveBeenCalledTimes(1);
  });
  it(`${mode}: a paused shared SDR campaign blocks permit copy and enrollment`,async()=>{
   apollo.getContact.mockResolvedValue({id:'contact',contact_campaign_statuses:[{emailer_campaign_id:'sdr-campaign',status:'paused'}]});
   await expect(send()).rejects.toMatchObject({code:'external_membership_requires_review'});
   expect(apollo.updateContactCustomFields).not.toHaveBeenCalled();expect(apollo.addContactsToSequence).not.toHaveBeenCalled();
  });
  it(`${mode}: global recipient hold blocks permit writes`,async()=>{
   await setOutreachControl(db.pool,{companyId:'company',leadId:null,scope:{kind:'recipient',id:op.email},channel:'email',reason:'recipient restriction',contextHash:'hash',actor:{accountId:'rep'}});
   await expect(send()).rejects.toMatchObject({code:'outreach_held'});
   expect(apollo.updateContactCustomFields).not.toHaveBeenCalled();expect(apollo.addContactsToSequence).not.toHaveBeenCalled();
  });
  it(`${mode}: writes the live swppp_track field and never asks Apollo to add a contact active elsewhere`,async()=>{
   await send();
   const fields=apollo.updateContactCustomFields.mock.calls[0][1];
   expect(Object.keys(fields)).toContain('6a3b065762456a00208db22b');
   expect(Object.keys(fields)).not.toContain('6a32559593e27d000c4ee92f');
   const options=apollo.addContactsToSequence.mock.calls[0][3];
   expect(options?.sequence_active_in_other_campaigns).toBeUndefined();
  });
  it(`${mode}: a Bid Invite contact never gets permit cold email`,async()=>{
   await db.pool.query("INSERT INTO sdr_lead_state VALUES('bid-lead','p1','Recipient@Example.test','Bid Invite: BuildingConnected','active')");
   await expect(send()).rejects.toMatchObject({code:'bid_invite_warm_lead'});
   expect(apollo.matchContactByEmail).not.toHaveBeenCalled();expect(apollo.updateContactCustomFields).not.toHaveBeenCalled();
  });
  it(`${mode}: an address already in an SDR cold sequence is not emailed again`,async()=>{
   await db.pool.query("INSERT INTO sdr_drafts VALUES('sdr-draft','recipient@example.test');INSERT INTO sdr_sends(id,draft_id,pipedrive_lead_id,apollo_contact_id,status) VALUES('s1','sdr-draft','lead','other-contact','enrolled')");
   await expect(send()).rejects.toMatchObject({code:'cold_history'});
   expect(apollo.matchContactByEmail).not.toHaveBeenCalled();
  });
  it(`${mode}: an address Apollo already emailed is not emailed again`,async()=>{
   await db.pool.query("INSERT INTO sdr_message_facts(provider,direction,provider_status,prospect_email,occurred_at) VALUES('apollo','out','completed','recipient@example.test',now()-interval '200 days')");
   await expect(send()).rejects.toMatchObject({code:'cold_history'});
   expect(apollo.matchContactByEmail).not.toHaveBeenCalled();
  });
  it(`${mode}: unexplained removal of an earlier permit enrollment never restarts`,async()=>{
   await db.pool.query("INSERT INTO permit_sends(operator_key,apollo_contact_id,apollo_sequence_id,status) VALUES('earlier-project','contact','old','enrolled')");
   await expect(send()).rejects.toMatchObject({code:'external_membership_requires_review'});
   expect(apollo.updateContactCustomFields).not.toHaveBeenCalled();
  });
 }
 it('automatic: someone who replied in the last six months is left to staff',async()=>{
  await db.pool.query("INSERT INTO sdr_message_facts(provider,direction,prospect_email,occurred_at,human_reply) VALUES('apollo','in','recipient@example.test',now()-interval '10 days',true)");
  await expect(sendPermitToOperator(db.pool,op,mailbox,tpl)).rejects.toMatchObject({code:'recent_reply'});
  expect(apollo.matchContactByEmail).not.toHaveBeenCalled();
 });
 describe('TXR05 renewal release',()=>{
  const copy={...tpl,subject:'{{permit}} Texas industrial stormwater renewal',body_html:'Did {{operator}} already get {{permit}} renewed before February 9, 2027?'};
  const send=(contact=op)=>sendPermitToOperator(db.pool,contact,mailbox,copy);
  const sql=text=>db.pool.query(text);
  const release=()=>sql("UPDATE permit_operator_email SET renewal_released_at=now()-interval '1 hour',renewal_permit='TXR05ZZ99'");
  const outreach=status=>db.pool.query("INSERT INTO permit_outreach(operator_key,status,channel,created_at) VALUES('operator',$1,'email','2026-07-08')",[status]);
  const held=async(promise,code='permit_review_required')=>{await expect(promise).rejects.toMatchObject({code});expect(apollo.addContactsToSequence).not.toHaveBeenCalled();};
  const reset="DELETE FROM permit_operator_email WHERE operator_key<>'operator';DELETE FROM permit_facilities WHERE external_permit_nmbr='TXR05ZZ11' OR operator_key='late';UPDATE permit_operator_email SET renewal_released_at=NULL,renewal_permit=NULL;";
  beforeEach(()=>sql(`${reset}UPDATE permit_facilities SET operator_key='operator',master_permit='TXR050000',external_permit_nmbr='TXR05ZZ99';
   UPDATE permit_operator_email SET nb_checked_at=now(),operator_name='Synthetic Facility',domain='example.test';TRUNCATE permit_msgp_template;`));
  afterAll(()=>sql(`${reset}UPDATE permit_facilities SET operator_key='operator',master_permit='non-renewal'`));
  it('holds every contact that was not released',async()=>{
   await held(send());
   await outreach('emailed');await held(send(),'already_contacted');
  });
  it('a release counts only with a reviewed permit the company still holds',async()=>{
   await release();await sql('UPDATE permit_operator_email SET renewal_permit=NULL');await held(send());
   await release();await sql("UPDATE permit_facilities SET operator_key='new-owner'");await held(send());
  });
  it('sends one email after the July one, and never a second',async()=>{
   await outreach('emailed');await release();
   await send();
   await expect(send()).rejects.toMatchObject({code:'already_contacted'});
   expect(apollo.addContactsToSequence).toHaveBeenCalledTimes(1);
  });
  it.each(['mailed','replied','skipped'])('an earlier %s record still blocks a released contact',async status=>{
   await outreach(status);await release();await held(send(),'already_contacted');
  });
  it('an earlier .co send, another address or an old address check still blocks',async()=>{
   await release();
   await held(send({...op,email:'other@example.test'}));
   await sql("INSERT INTO permit_sends(operator_key,status) VALUES('operator','enrolled')");await held(send());
   await sql("TRUNCATE permit_sends;UPDATE permit_operator_email SET nb_checked_at=now()-interval '31 days'");await held(send());
  });
  it('a contact Apollo returns with another address, or none, is not emailed',async()=>{
   await release();
   for(const contact of [{id:'other',email:'other@example.test'},{id:'other'}]) {
    apollo.matchContactByEmail.mockResolvedValue({id:'other',created:true,contact});
    await held(send(),'apollo_address_mismatch');expect(apollo.updateContactCustomFields).not.toHaveBeenCalled();
   }
   apollo.matchContactByEmail.mockResolvedValue({id:'contact',created:true,contact:{id:'contact',email:'Recipient@Example.test'}});
   await send();expect(apollo.addContactsToSequence).toHaveBeenCalledTimes(1);
  });
  it("a customer tagged under the permit holder's own name is not emailed under the reviewed name",async()=>{
   vi.stubEnv('PIPEDRIVE_API_TOKEN','synthetic');
   listOrganizations.mockResolvedValue({data:[{id:1,name:'DOE, JANE',label:1}],pagination:{more_items_in_collection:false}});
   await sql(`INSERT INTO permit_facilities VALUES('doe jane','TXR050000','TXR05ZZ11');INSERT INTO permit_operator_email(operator_key,email,nb_result,nb_checked_at,renewal_released_at,renewal_permit)
    VALUES('doe jane','recipient@example.test','valid',now(),now()-interval '1 hour','TXR05ZZ11')`);
   await held(send({...op,operator_key:'doe jane',operator_name:'Jane Doe'}),'existing_customer');
   expect(apollo.matchContactByEmail).not.toHaveBeenCalled();
  });
  it('a stored draft stays held after a release',async()=>{
   await release();await held(approveAndSendPermitDraft(db.pool,'draft'));
  });
  it('the address search keeps a contact that was added while it ran',async()=>{
   await sql("INSERT INTO permit_facilities(operator_key,operator_name,state,score) VALUES('late','Late Facility','TX',1)");
   vi.stubGlobal('fetch',vi.fn(async()=>{await sql("INSERT INTO permit_operator_email(operator_key,email) VALUES('late','reviewed@example.test')");return new Response('{"organizations":[]}');}));
   try { await findEmailsForPromoted(db.pool,{operatorKeys:['late']}); } finally { vi.unstubAllGlobals(); }
   expect((await sql("SELECT email FROM permit_operator_email WHERE operator_key='late'")).rows).toEqual([{email:'reviewed@example.test'}]);
  });
  it('the automatic sender emails released contacts only, with the reviewed permit and the current text',async()=>{
   await outreach('emailed');
   await sql("UPDATE permit_engine_settings SET auto_send_enabled=true;INSERT INTO permit_facilities VALUES('operator','TXR050000','TXR05ZZ11',9)");
   await sql("INSERT INTO permit_msgp_template(id,subject,body_html,apollo_sequence_id) VALUES(1,'your TXR050000 stormwater permit expires Aug 13','is set to expire on August 13, 2026','permit-campaign')");
   expect(await runPermitAutoOutreach(db.pool)).toEqual({skipped:'no_template'});
   await db.pool.query('UPDATE permit_msgp_template SET expired_subject=$1,expired_body_html=$2',[copy.subject,copy.body_html]);
   expect(await runPermitAutoOutreach(db.pool)).toMatchObject({sent:0,candidates:0});
   await release();
   expect(await runPermitAutoOutreach(db.pool)).toMatchObject({sent:1,errorCount:0});
   expect(Object.values(apollo.updateContactCustomFields.mock.calls[0][1])).toContain('TXR05ZZ99 Texas industrial stormwater renewal');
   expect(await runPermitAutoOutreach(db.pool)).toMatchObject({sent:0,candidates:0});
  });
 });
});
