import * as emailVerify from '../emailVerify.js';
import {readFileSync} from 'node:fs';
import {describe,it,expect,vi} from 'vitest';
const source=readFileSync(new URL('../../server.js',import.meta.url),'utf8');
const segment=source.slice(source.indexOf('        const reservation=await reserveEnrollment('),source.indexOf('        enrollResponse = await enrollContact();')+'        enrollResponse = await enrollContact();'.length);
const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
const runSegment=new AsyncFunction('d',`const {client,draft,current,safetyContext,apolloContactId,apolloClient,mailbox,crypto,reserveEnrollment,advanceEnrollmentPhase,recordPreAddRefusal,assertCurrentEnrollment,assertSendSafety,crmLifecycleEnabled,verifyCrmLead,verifiedSoft,claimSoftEnrollment,APOLLO_CF_DRAFT_SUBJECT,APOLLO_CF_DRAFT_BODY,APOLLO_CF_TRACK,APOLLO_CF_ENV,APOLLO_CF_SWPPP,pool,process}=d;let enrollResponse;${segment};return enrollResponse;`);
const setup=()=>{
 const events=[];const refusal=vi.fn(async()=>events.push('refusal'));
 const deps={client:{},pool:{},draft:{id:'draft',subject:'subject',body:'body',metadata:{},pipedrive_lead_id:'lead',apollo_sequence_id:'sequence'},current:{revision:1},safetyContext:{companyId:'42',draftId:'draft',leadId:'lead'},apolloContactId:'contact',mailbox:{apollo_mailbox_id:'mailbox'},crypto:{randomUUID:()=> 'action'},reserveEnrollment:vi.fn(async args=>{events.push('reserve');expect(args.enrollmentMode).toBe('sdr_draft_v1');return {reservationId:'reservation'}}),advanceEnrollmentPhase:vi.fn(async ({nextPhase})=>events.push(nextPhase)),recordPreAddRefusal:refusal,assertCurrentEnrollment:vi.fn(async()=>events.push('guard')),assertSendSafety:vi.fn(async()=>events.push('safety')),crmLifecycleEnabled:()=>true,verifyCrmLead:vi.fn(async()=>({allowed:true})),verifiedSoft:false,claimSoftEnrollment:vi.fn(async()=>{}),APOLLO_CF_DRAFT_SUBJECT:'subject',APOLLO_CF_DRAFT_BODY:'body',APOLLO_CF_TRACK:'track',APOLLO_CF_ENV:null,APOLLO_CF_SWPPP:null,process:{env:{SDR_CRM_COMPANY_ID:'42'}},apolloClient:{updateContactCustomFields:vi.fn(async()=>events.push('fields_call')),addContactsToSequence:vi.fn(async()=>{events.push('add_call');return {contacts:[]}})}};
 return {deps,events,refusal};
};
describe('real approval route provider boundary',()=>{
 it.each(['soft_cap_reached','soft_bounce_guard','soft_address_review'])('blocks provider writes on %s',async code=>{
  const {deps,events,refusal}=setup();deps.verifiedSoft=true;
  const error=Object.assign(Error('hold'),{preserveDraft:true,code});
  deps.claimSoftEnrollment.mockRejectedValue(error);
  deps.reserveEnrollment.mockImplementation(async ({admitSoft})=>admitSoft());
  await expect(runSegment(deps)).rejects.toBe(error);
  expect(deps.claimSoftEnrollment).toHaveBeenCalledWith(deps.client,deps.current);
  expect(events).toEqual([]);expect(refusal).not.toHaveBeenCalled();
 });
 it('marks each network boundary before its call',async()=>{const {deps,events}=setup();await runSegment(deps);expect(events).toEqual(['reserve','guard','safety','fields_started','fields_call','fields_completed','guard','guard','safety','add_started','add_call']);});
 it('records only an explicit returned CRM denial after fields complete',async()=>{const {deps,events,refusal}=setup();deps.verifyCrmLead.mockResolvedValue({allowed:false,reason:'crm_missing',retryable:false});await expect(runSegment(deps)).rejects.toMatchObject({code:'crm_missing'});expect(refusal).toHaveBeenCalledWith(expect.objectContaining({refusal:{kind:'crm_returned_denial',reason:'crm_missing'}}));expect(events).toContain('fields_completed');expect(deps.apolloClient.addContactsToSequence).not.toHaveBeenCalled();});
 it('leaves field uncertainty and generic CRM exceptions blocking',async()=>{for(const point of ['fields','crm']){const {deps,refusal}=setup();if(point==='fields')deps.apolloClient.updateContactCustomFields.mockRejectedValue(Error('timeout'));else deps.verifyCrmLead.mockRejectedValue(Error('transport'));await expect(runSegment(deps)).rejects.toThrow();expect(refusal).not.toHaveBeenCalled();expect(deps.apolloClient.addContactsToSequence).not.toHaveBeenCalled();}});
 it('prevents add after failed durable add marker',async()=>{const {deps,refusal}=setup();deps.advanceEnrollmentPhase.mockImplementation(async ({nextPhase})=>{if(nextPhase==='add_started')throw Error('db unavailable')});await expect(runSegment(deps)).rejects.toThrow('db unavailable');expect(refusal).not.toHaveBeenCalled();expect(deps.apolloClient.addContactsToSequence).not.toHaveBeenCalled();});
 it('prevents add when the completed-fields marker cannot persist',async()=>{const {deps,refusal}=setup();deps.advanceEnrollmentPhase.mockImplementation(async ({nextPhase})=>{if(nextPhase==='fields_completed')throw Error('marker unavailable')});await expect(runSegment(deps)).rejects.toThrow('marker unavailable');expect(refusal).not.toHaveBeenCalled();expect(deps.apolloClient.addContactsToSequence).not.toHaveBeenCalled();});
 // Apollo adds a contact next to a sequence it already finished only when told to. The handler
 // says so for a reservation the guard marked as a follow-on, and for nothing else.
 it('tells Apollo to add next to a finished sequence only for a follow-on reservation',async()=>{
  const plain=setup();await runSegment(plain.deps);
  expect(plain.deps.apolloClient.addContactsToSequence).toHaveBeenCalledTimes(1);
  expect(plain.deps.apolloClient.addContactsToSequence.mock.calls[0]).toEqual(['sequence',['contact'],'mailbox',{sequence_unverified_email:true}]);
  const follow=setup();follow.deps.reserveEnrollment.mockImplementation(async()=>({reservationId:'reservation',followOn:{priorSendId:'send',hop:'LBA>AGC'}}));
  await runSegment(follow.deps);
  expect(follow.deps.apolloClient.addContactsToSequence.mock.calls[0]).toEqual(['sequence',['contact'],'mailbox',{sequence_unverified_email:true,sequence_finished_in_other_campaigns:true}]);
 });
 // The second add (Apollo declined the first for a job change) has no phase step in front of it,
 // so the handler proves a follow-on again itself. The real server.js lines run here.
 it('proves a follow-on again before the job-change add, and does not add when the proof fails',async()=>{
  const from=source.indexOf('          if (emailVerify.canonicalVerdict(verdict.status) === "valid") {');
  const to=source.indexOf('            skipReason = enrollResponse?.skipped_contact_ids?.[apolloContactId];',from);
  expect(from).toBeGreaterThan(0);expect(to).toBeGreaterThan(from);
  const retry=new AsyncFunction('d',`const {emailVerify,verdict,draft,assertCurrentEnrollment,assertFollowOnCurrent,apolloClient,apolloContactId,mailbox,client,reservation}=d;let enrollResponse;${source.slice(from,to)}}return enrollResponse;`);
  const make=()=>{const events=[];return {events,deps:{emailVerify,verdict:{status:'valid'},draft:{apollo_sequence_id:'sequence',contact_email_snapshot:'a@example.test'},apolloContactId:'contact',mailbox:{apollo_mailbox_id:'mailbox'},client:{},
   reservation:{reservationId:'reservation',followOn:{priorSendId:'send',hop:'LBA>AGC'}},assertCurrentEnrollment:async()=>events.push('guard'),
   assertFollowOnCurrent:vi.fn(async()=>events.push('follow_on')),apolloClient:{addContactsToSequence:vi.fn(async()=>{events.push('add');return {contacts:[]};})}}};};
  const uncertain=make();uncertain.deps.verdict.status='soft';await retry(uncertain.deps);expect(uncertain.events).toEqual([]);
  const ok=make();await retry(ok.deps);
  expect(ok.events).toEqual(['guard','follow_on','add']);
  expect(ok.deps.assertFollowOnCurrent).toHaveBeenCalledWith({pool:ok.deps.client,reservation:ok.deps.reservation});
  expect(ok.deps.apolloClient.addContactsToSequence.mock.calls[0][3]).toEqual({sequence_unverified_email:true,sequence_job_change:true,sequence_finished_in_other_campaigns:true});
  const refused=make();refused.deps.assertFollowOnCurrent.mockRejectedValue(Object.assign(new Error('refused'),{code:'follow_on_not_permitted'}));
  await expect(retry(refused.deps)).rejects.toMatchObject({code:'follow_on_not_permitted'});
  expect(refused.deps.apolloClient.addContactsToSequence).not.toHaveBeenCalled();
 });
 it('does not enter add after a terminal-refusal write fails',async()=>{const {deps,refusal}=setup();deps.verifyCrmLead.mockResolvedValue({allowed:false,reason:'crm_missing',retryable:false});refusal.mockRejectedValue(Error('receipt unavailable'));await expect(runSegment(deps)).rejects.toThrow('receipt unavailable');expect(deps.apolloClient.addContactsToSequence).not.toHaveBeenCalled();});
});
const wrapper=source.slice(source.indexOf('      const r = await runAutoOutreach(pool, { mailboxSentToday });'),source.indexOf('    })\n      .catch((e) => console.error("[auto-outreach] run failed:"'));
const runWrapper=new AsyncFunction('outcome',`const pool={},mailboxSentToday=async()=>0,runAutoOutreach=async()=>outcome,enrollAutoDrafts=async()=>({enrolled:0,skipped:0}),recovered={enrolled:0,skipped:0},adopted=0,followOn={created:0,enrolled:0,deferred:0},softBefore=null,softEnrolledToday=async()=>0;${wrapper}`);
it('reports scan ceiling as partial coverage with selected, scanned and refused counts',async()=>{expect(await runWrapper({mode:'queue',created:0,capacity:1,eligible:50,scanned:50,refused:50,scanLimitReached:true,errors:[]})).toMatchObject({coverage:'partial',counts:{capacity:1,selected:50,scanned:50,refused:50,scanLimitReached:1}})});
