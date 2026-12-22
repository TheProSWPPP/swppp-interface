import {expect,it} from 'vitest';
import {activityNote,emailCheckLabel,eventLabel,foldRepeats} from './leadActivity';
it('names email events in plain words and never shows a raw code',()=>{
 expect(eventLabel('email_opened')).toBe('Opened the email');
 expect(eventLabel('reply_received')).toBe('Reply received');
 expect(eventLabel('meeting_booked')).toBe('Meeting booked');
});
it('cleans a task note without losing its words',()=>{
 expect(activityNote('From Pat &lt;pat@buyer.test&gt;,  please call.\n[SDR reply action 1b0f-aa]')).toBe('From Pat <pat@buyer.test>, please call.');
 expect(activityNote('[SDR reply action 1b0f-aa]')).toBeNull();expect(activityNote(null)).toBeNull();
});
it('counts only opens that follow each other, and never folds sends or calls',()=>{
 const row=(kind:string,label:string,at:number)=>({kind,label,at});
 const rows=foldRepeats([row('event','Opened',5),row('event','Opened',4),row('pd_activity','Call',3),row('event','Opened',2),row('send','Sent',1),row('send','Sent',0)]);
 expect(rows.map(r=>[r.label,r.times,r.at])).toEqual([['Opened',2,5],['Call',1,3],['Opened',1,2],['Sent',1,1],['Sent',1,0]]);
});
it('never calls a refused address confirmed',()=>{
 expect(emailCheckLabel('valid')).toBe('Confirmed');expect(emailCheckLabel('valid','email_bad')).toBe('Bad address');
 for(const bad of ['invalid','spamtrap','hard_fail'])expect(emailCheckLabel(bad)).toBe('Bad address');
 for(const unsure of ['soft','catch_all','unknown',null])expect(emailCheckLabel(unsure)).toBe('Not fully confirmed');
});
