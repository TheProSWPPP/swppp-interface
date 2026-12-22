import {expect,it} from 'vitest';
import {autoSendQueueNote,isHeld,bulkEligible,enrollmentNote,queueGroups,draftStatusLabel} from './queueNotes';
it('explains why drafts wait while auto-send is on, in one sentence',()=>{
  const note=autoSendQueueNote({auto_outreach_enabled:true,auto_outreach_mode:'send'},235);
  expect(note).toContain('Review these 235 drafts individually');
  expect(autoSendQueueNote({auto_outreach_enabled:true,auto_outreach_mode:'send'},1)).toContain('Review this draft');
  expect(autoSendQueueNote({auto_outreach_enabled:true,auto_outreach_mode:'queue'},4)).toMatch(/Draft to Queue/);
  expect(autoSendQueueNote({auto_outreach_enabled:false,auto_outreach_mode:'send'},4)).toBeNull();
  expect(autoSendQueueNote({auto_outreach_enabled:true,auto_outreach_mode:'send'},0)).toBeNull();
  expect(autoSendQueueNote(null,3)).toBeNull();
});
it('excludes held and automatic work from bulk approvals',()=>{
  for(const enrollment_status of ['pending','running','review','exhausted','accepted'] as const){
    const d={status:'pending' as const,enrollment_status};
    expect(bulkEligible(d)).toBe(false);
    expect(isHeld(d)).toBe(['exhausted','review'].includes(enrollment_status));
  }
  expect(bulkEligible({status:'pending'})).toBe(true);
  expect(enrollmentNote('shared_address_review')).toContain('both leads');
  expect(enrollmentNote('soft_bounce_guard')).toContain('bounce rates');
});
it('puts drafts that need a decision before the ones the system is handling, and loses none',()=>{
  const drafts=[{id:1,status:'pending',enrollment_status:'pending'},{id:2,status:'pending',enrollment_status:'review'},{id:3,status:'pending'},{id:4,status:'edited'}] as const;
  const groups=queueGroups([...drafts]);
  expect(groups.map(group=>[group.id,group.drafts.map(draft=>draft.id)])).toEqual([['ready',[3,4]],['held',[2]],['retrying',[1]]]);
  expect(queueGroups([])).toEqual([]);
  expect(drafts.map(draft=>draftStatusLabel(draft))).toEqual(['retrying','held','to approve','edited']);
});
