import {expect,it} from 'vitest';
import {readLiveOverview} from '../sdrLiveOverview.js';
const pool=({pending=0,eligible=0,held=0,automatic=0}={})=>({query:async sql=>({rows:sql.includes('FROM sdr_drafts')?[{pending,held,automatic,ready:0,failed:0}]
 :sql.includes('FROM sdr_lead_state')?[{total:eligible,eligible}]:sql.includes('FROM sdr_mailboxes')?[{total:1,active:1,incomplete:0}]
 :sql.includes('generate_series')?[]:[{count:0}]})});
it('lists pending drafts with a short line and no CRM-status lead row',async()=>{
 const result=await readLiveOverview(pool({pending:4,eligible:3558}));
 expect(result.actions).toEqual([{id:'pending',title:'Review pending drafts',description:'Check the recipient, message and send history.',count:4,target:'queue',severity:'info'}]);
 expect(result.leads).toEqual({total:3558,eligible:3558});
});
it('separates stopped drafts from automatic work and staff review',async()=>{
 const result=await readLiveOverview(pool({pending:12,held:7,automatic:4}));
 expect(result.actions.map(a=>[a.id,a.count])).toEqual([['held',7],['automatic',4],['pending',1]]);
});
it('surfaces high mailbox bounce rates and high unverified-lead share in Needs attention',async()=>{
 const richPool={query:async sql=>{
  if(sql.includes('FROM sdr_drafts')) return {rows:[{pending:0,ready:0,failed:0}]};
  if(sql.includes('FROM sdr_lead_state')) return {rows:[{total:100,eligible:100,valid_eligible:20,soft_eligible:15,bad_eligible:10,unverified_eligible:65}]};
  if(sql.includes('sdr_engagement_events')) return {rows:[{mailbox_id:'mb-1',sent:56,bounced:3}]};
  if(sql.includes('SELECT id, email FROM sdr_mailboxes')) return {rows:[{id:'mb-1',email:'pm@proswppp.co'}]};
  if(sql.includes('FROM sdr_mailboxes')) return {rows:[{total:4,active:4,incomplete:0,daily_capacity:100}]};
  if(sql.includes('generate_series')) return {rows:[]};
  return {rows:[{count:0}]};
 }};
 const result=await readLiveOverview(richPool);
 expect(result.actions.map(a=>a.id)).toEqual(['mailbox-bounce','lead-verification']);
 expect(result.actions[0]).toMatchObject({id:'mailbox-bounce',severity:'warning',target:'mailboxes',count:1});
 expect(result.actions[0].description).toContain('pm@proswppp.co');
 expect(result.actions[0].description).toContain('5.4%');
 expect(result.actions[1]).toMatchObject({id:'lead-verification',severity:'warning',target:'leads',count:65});
 expect(result.leadPool).toEqual({eligible:100,valid:20,soft:15,bad:10,unverified:55,dailyCapacity:100});
});
