import { lockMailboxBudget } from './mailboxBudget.js';
import { assertOutsideBrevo } from './campaignSpacing.js';
import {readDecisionContext,canonicalDraftRevision,crmIdentity} from './sdrChangeJournal.js';
import {getOutreachControls} from './sdrOutreachControls.js';
import {evaluateOutreachInvariants} from './sdrOutreachPolicy.js';
import {getPolicyRollout,observeOutreachPolicy} from './sdrPolicyRollout.js';
import * as pd from './pipedriveClient.js';
import {getSequenceDetail} from './apolloClient.js';
import {FIELD_KEYS,resolveTriggerType} from './pipedriveSync.js';
import {bidInviteLeadFor,bidInviteRefusal} from './bidInviteGuard.js';
import {recentBidInviteSendAt,THREE_DAYS_MS} from './lastOutbound.js';
const id=crmIdentity;
const email=v=>String(v||'').trim().toLowerCase();
const chicagoTime=d=>new Date(d).toLocaleString('en-US',{timeZone:'America/Chicago',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
export const bidInviteTooRecent=bidAt=>{const after=new Date(+new Date(bidAt)+THREE_DAYS_MS);return Object.assign(new Error(`A bid invite follow-up went to this address on ${chicagoTime(bidAt)} (Chicago time). Nobody gets two emails from us within 3 days, so send this after ${chicagoTime(after)}.`),{code:'bid_invite_sent_last_3_days',status:409,preserveDraft:true,retryAt:after.toISOString()});};
const blocked=code=>Object.assign(new Error('Outreach needs current contact and cadence review'),{code,status:409,preserveDraft:true});
export async function assertSendSafety(db,draft,{companyId,actionKey=`draft:${draft.id}:${draft.revision}`,phase='preflight',policyConfig,
 recordDecision,readContext=readDecisionContext,readControls=getOutreachControls,getLead=pd.getLead,getPerson=pd.getPerson,
 getMailbox=async id=>(await db.query('SELECT email,apollo_mailbox_id FROM sdr_mailboxes WHERE id=$1 AND active=TRUE',[id])).rows[0],getSequence=getSequenceDetail,readBidInvite=bidInviteLeadFor,readRecentBidSend=recentBidInviteSendAt,now=new Date()}={}) {
 if(!companyId)throw blocked('outreach_company_unverified');
 // Only this phase runs once on the dedicated provider lock connection before reservation.
 if(phase==='locked_preflight')await lockMailboxBudget(db,draft.assigned_mailbox_id,{emails:[draft.contact_email_snapshot]});
 else await assertOutsideBrevo(db,[draft.contact_email_snapshot]);
 // A bid-sheet contact (lead or person) never enters a cold sequence, whatever the review or policy mode.
 if(await readBidInvite(db,{leadId:draft.pipedrive_lead_id,personId:draft.contact_id_snapshot,emails:[draft.contact_email_snapshot]}))throw bidInviteRefusal();
 // Nobody gets two emails from us within 3 days across every sequence: a bid invite follow-up to
 // this address in the last 72 hours holds the cold enrolment, even once the bid lead is archived.
 const bidAt=await readRecentBidSend(db,{email:draft.contact_email_snapshot,now});
 if(bidAt)throw bidInviteTooRecent(bidAt);
 const context=await readContext(db,draft.pipedrive_lead_id,{companyId,draftId:draft.id});
 const config=policyConfig||await getPolicyRollout(db,{companyId,leadId:draft.pipedrive_lead_id});
 let invariant={outcome:'allow',reasonCodes:[]};
 try {
  const controls=await readControls(db,{...context,draftId:draft.id,channel:'email',serviceId:draft.metadata?.service_id});
  context.sequenceCadence='standard';
  if(context.cadence==='award_only'){
   let sequence;try{sequence=await getSequence(context.sequenceId);}catch{throw blocked('sequence_cadence_unverified');}
   context.sequenceCadence=Array.isArray(sequence?.emailer_steps)&&sequence.emailer_steps.length===1&&sequence.emailer_steps[0].type==='auto_email'?'award_only':'unverified';
  }
  invariant=evaluateOutreachInvariants({context,controls});
  if(invariant.outcome!=='allow')throw blocked(invariant.reasonCodes[0]);
  if(context.companyId!==String(companyId))throw blocked('outreach_company_unverified');
  if(context.draftId!==id(draft.id)||!canonicalDraftRevision(draft.revision)||canonicalDraftRevision(context.draftRevision)!==canonicalDraftRevision(draft.revision))throw blocked('draft_revision_changed');
  const mailbox=await getMailbox(draft.assigned_mailbox_id);
  if(!mailbox?.email||!mailbox.apollo_mailbox_id||email(mailbox.email)!==email(draft.metadata?.sender_email)
   ||id(mailbox.apollo_mailbox_id)!==id(draft.metadata?.sender_provider_id))throw blocked('sender_context_changed');
  if(id(draft.contact_id_snapshot)!==context.personId||id(draft.org_id_snapshot)!==context.organizationId||email(draft.contact_email_snapshot)!==email(context.recipientEmail)
    ||id(draft.assigned_mailbox_id)!==context.mailboxId||id(draft.apollo_sequence_id)!==context.sequenceId||draft.trigger_type!==context.trigger)throw blocked('draft_recipient_context_changed');
  let lead,person;
  try{lead=await getLead(context.leadId);person=await getPerson(context.personId);}catch{throw blocked('crm_unverified');}
  const currentEmail=Array.isArray(person?.email)?(person.email.find(e=>e.primary)||person.email[0])?.value:person?.primary_email;
  if(id(lead?.id)!==context.leadId||lead.is_archived!==false||id(lead.person_id)!==context.personId||id(lead.organization_id)!==context.organizationId
    ||id(person?.id)!==context.personId||id(person?.org_id)!==id(context.personOrganizationId)||email(currentEmail)!==email(context.recipientEmail)||String(lead[FIELD_KEYS.STAGE]||'')!==context.stage)throw blocked('crm_context_changed');
  if(!context.overrideDecisionId&&resolveTriggerType(lead,lead[FIELD_KEYS.STAGE])!==context.trigger)throw blocked('crm_trigger_changed');
 } catch(error) {
  invariant={outcome:'hold',reasonCodes:[...new Set([...invariant.reasonCodes,error.code||'safety_check_unverified'])]};
 }
 const decision=await observeOutreachPolicy(db,{context,config,actionKey,phase,invariantDecision:invariant,recordDecision,
  reviewedDraftContextHash:draft.metadata?.reviewed_outreach_context_hash});
 if(decision.outcome!=='allow')throw blocked(decision.reasonCodes[0]);
 return {...context,draftId:draft.id,channel:'email',serviceId:draft.metadata?.service_id,
  policyRollout:{config,actionKey,reviewedDraftContextHash:draft.metadata?.reviewed_outreach_context_hash}};
}
