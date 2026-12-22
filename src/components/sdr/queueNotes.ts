import type {SdrDraft,SdrSettings} from '../../lib/sdrApi';

// "235 awaiting review" next to "Auto-send is on" reads like a contradiction. Say why in one sentence.
export function autoSendQueueNote(settings:Pick<SdrSettings,'auto_outreach_enabled'|'auto_outreach_mode'>|null|undefined,awaiting:number) {
  if(!settings||awaiting<=0)return null;
  if(settings.auto_outreach_enabled&&settings.auto_outreach_mode==='send')
    return `Auto-send is on. Review ${awaiting===1?'this draft':`these ${awaiting} drafts`} individually and check the recipient and prior contact history.`;
  if(settings.auto_outreach_enabled)
    return `Auto-outreach is set to "Draft to Queue", so new drafts wait here until someone sends or skips them.`;
  return null;
}

type QueueDraft = Pick<SdrDraft,'status'|'enrollment_status'>;
export function isHeld(d:QueueDraft) {
  return d.status==='pending' && (d.enrollment_status==='review'||d.enrollment_status==='exhausted');
}
export function bulkEligible(d:QueueDraft) {
  return ['pending','approved','edited'].includes(d.status) && !d.enrollment_status;
}
// Open drafts in the order staff work them: what needs a yes or no, what the system stopped, what retries alone.
export function queueGroups<T extends QueueDraft>(drafts:T[]) {
  const ready:T[]=[],held:T[]=[],retrying:T[]=[];
  for(const draft of drafts)(isHeld(draft)?held:bulkEligible(draft)?ready:retrying).push(draft);
  return [
    {id:'ready',title:'Ready to approve',note:'Open a draft, read it, then approve or reject it.',drafts:ready},
    {id:'held',title:'Held for review',note:'The system stopped these before sending. Each one says what to check.',drafts:held},
    {id:'retrying',title:'Retrying automatically',note:'Nothing to do. The system tries these again on its own.',drafts:retrying},
  ].filter(group=>group.drafts.length>0);
}
export function draftStatusLabel(d:QueueDraft) {
  if(isHeld(d))return 'held';
  if(d.status==='sent')return 'in sequence';
  if(d.status==='pending')return d.enrollment_status?'retrying':'to approve';
  return d.status;
}
const reasons:Record<string,string> = {
  soft_address_review:'Verify the address or find another contact. Automatic retries have stopped.',
  shared_address_review:'Another draft uses this address. Check both leads and Apollo before contacting anyone.',
  draft_revision_changed:'The draft changed after the previous attempt. Check its current contents and Apollo history.',
  provider_operation_requires_review:'Check previous Apollo activity before taking action.',
  soft_cap_reached:'Waiting for the unconfirmed address limit or the current batch to clear.',
  soft_bounce_guard:'Waiting for fresh delivery data and acceptable bounce rates.',
  email_unconfirmed:'Verify the recipient address before continuing.',
  capacity:'Waiting for available sending capacity.',
  crm_unverified:'Pipedrive lead could not be verified.',
  enrollment_uncertain:'The previous sending result is unconfirmed.',
  contact_changed:'The project contact changed.',
  draft_stale:'Draft context changed or was edited.',
};
export function enrollmentNote(category?:string|null) {
  return category && Object.hasOwn(reasons,category) ? reasons[category] : category?.replaceAll('_',' ');
}
