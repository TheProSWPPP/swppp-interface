import {describe,it,expect,vi,afterEach,beforeEach} from 'vitest';
import {readFileSync} from 'node:fs';
import {moveLeadOwnerFromDefault,updateLead} from '../pipedriveClient.js';

const DEREK=19499202, SARAH=26444385, TERRY=21352815;
const reply=data=>({ok:true,status:200,text:async()=>JSON.stringify({success:true,data})});
beforeEach(()=>{process.env.PIPEDRIVE_API_TOKEN=process.env.PIPEDRIVE_API_TOKEN||'test-token';});
afterEach(()=>vi.unstubAllGlobals());

describe('moveLeadOwnerFromDefault',()=>{
 const recorder=()=>{const calls=[],confirmed=[],cancelled=[];return {calls,confirmed,cancelled,beforeWrite:async move=>{calls.push(move);return {cancel:async()=>{cancelled.push(move);},confirm:async()=>{confirmed.push(move);}};}};};
 it('moves a lead sitting on Derek to the sending rep, recording the pair before an owner_id-only PATCH',async()=>{
  const order=[];const fetch=vi.fn(async(url,init)=>{order.push(init?.method||'GET');return init?.method==='PATCH'?reply({id:'lead-a',owner_id:SARAH}):reply({id:'lead-a',owner_id:DEREK});});
  vi.stubGlobal('fetch',fetch);
  const rec=recorder();
  const wrapped={beforeWrite:async m=>{order.push('audit');const h=await rec.beforeWrite(m);return {cancel:h.cancel,confirm:async()=>{order.push('confirm');await h.confirm();}};}};
  await expect(moveLeadOwnerFromDefault('lead-a',SARAH,wrapped)).resolves.toEqual({from:DEREK,to:SARAH});
  expect(order).toEqual(['GET','audit','GET','PATCH','confirm']);
  expect(rec.calls).toEqual([{from:DEREK,to:SARAH}]);
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({owner_id:SARAH});
 });
 it('moves an unowned lead and records from as null',async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(reply({id:'lead-a',owner_id:null})).mockResolvedValueOnce(reply({id:'lead-a',owner_id:null})).mockResolvedValueOnce(reply({id:'lead-a',owner_id:SARAH}));
  vi.stubGlobal('fetch',fetch);
  await expect(moveLeadOwnerFromDefault('lead-a',SARAH,recorder())).resolves.toEqual({from:null,to:SARAH});
 });
 it('reads a linked owner object and still never takes a lead off a rep',async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(reply({id:'lead-a',owner_id:{value:TERRY}}));
  vi.stubGlobal('fetch',fetch);
  await expect(moveLeadOwnerFromDefault('lead-a',SARAH,recorder())).resolves.toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
 });
 it('never takes a lead off a rep who already owns it',async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(reply({id:'lead-a',owner_id:TERRY}));
  vi.stubGlobal('fetch',fetch);
  await expect(moveLeadOwnerFromDefault('lead-a',SARAH,recorder())).resolves.toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
 });
 it('leaves the lead alone when the owner field is missing or the lead id does not match',async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(reply({id:'lead-a'})).mockResolvedValueOnce(reply({id:'lead-b',owner_id:DEREK}));
  vi.stubGlobal('fetch',fetch);
  await expect(moveLeadOwnerFromDefault('lead-a',SARAH,recorder())).resolves.toBeNull();
  await expect(moveLeadOwnerFromDefault('lead-a',SARAH,recorder())).resolves.toBeNull();
  expect(fetch).toHaveBeenCalledTimes(2);
 });
 it('writes nothing when the undo record cannot be saved',async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(reply({id:'lead-a',owner_id:DEREK}));
  vi.stubGlobal('fetch',fetch);
  await expect(moveLeadOwnerFromDefault('lead-a',SARAH,{beforeWrite:async()=>{throw new Error('db down');}})).rejects.toThrow('db down');
  expect(fetch).toHaveBeenCalledTimes(1);
 });
 it('calls the move off and removes its record when staff reassign the lead after the record is written',async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(reply({id:'lead-a',owner_id:DEREK})).mockResolvedValueOnce(reply({id:'lead-a',owner_id:TERRY}));
  vi.stubGlobal('fetch',fetch);
  const rec=recorder();
  await expect(moveLeadOwnerFromDefault('lead-a',SARAH,rec)).resolves.toBeNull();
  expect(rec.cancelled).toEqual([{from:DEREK,to:SARAH}]);
  expect(rec.confirmed).toEqual([]);
  expect(fetch.mock.calls.every(c=>(c[1]?.method||'GET')==='GET')).toBe(true);
 });
 it('calls the move off when the deadline expires while the record is written',async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(reply({id:'lead-a',owner_id:DEREK}));
  vi.stubGlobal('fetch',fetch);
  const ctl=new AbortController();const removed=[];
  await expect(moveLeadOwnerFromDefault('lead-a',SARAH,{signal:ctl.signal,beforeWrite:async m=>{ctl.abort();return {cancel:async()=>{removed.push(m);},confirm:async()=>{}};}})).resolves.toBeNull();
  expect(removed).toHaveLength(1);
  expect(fetch).toHaveBeenCalledTimes(1);
 });
 it.each([[{name:'Terry'}],[{value:0,id:TERRY}],[{value:DEREK,id:TERRY}],['19499202'],[-1],[1.5]])('leaves an unreadable owner %j alone',async owner=>{
  const fetch=vi.fn().mockResolvedValueOnce(reply({id:'lead-a',owner_id:owner}));
  vi.stubGlobal('fetch',fetch);
  const rec=recorder();
  await expect(moveLeadOwnerFromDefault('lead-a',SARAH,rec)).resolves.toBeNull();
  expect(rec.calls).toEqual([]);
  expect(fetch).toHaveBeenCalledTimes(1);
 });
 it('reads a linked Derek owner object as Derek',async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(reply({id:'lead-a',owner_id:{value:DEREK,id:DEREK}})).mockResolvedValueOnce(reply({id:'lead-a',owner_id:{value:DEREK}})).mockResolvedValueOnce(reply({id:'lead-a',owner_id:{value:SARAH}}));
  vi.stubGlobal('fetch',fetch);
  await expect(moveLeadOwnerFromDefault('lead-a',SARAH,recorder())).resolves.toEqual({from:DEREK,to:SARAH});
 });
 it('leaves the record pending, never confirmed, when the PATCH fails',async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(reply({id:'lead-a',owner_id:DEREK})).mockResolvedValueOnce(reply({id:'lead-a',owner_id:DEREK}))
   .mockResolvedValueOnce({ok:false,status:429,headers:{get:()=>null},text:async()=>JSON.stringify({success:false,error:'rate'})});
  vi.stubGlobal('fetch',fetch);
  const rec=recorder();
  await expect(moveLeadOwnerFromDefault('lead-a',SARAH,rec)).rejects.toThrow();
  expect(rec.calls).toHaveLength(1);
  expect(rec.confirmed).toEqual([]);
  expect(rec.cancelled).toEqual([]);
 });
 it('leaves the record pending when a 200 reply does not show the new owner',async()=>{
  const html={ok:true,status:200,text:async()=>'<html>maintenance</html>'};
  for(const patch of [html,reply({id:'lead-a',owner_id:DEREK}),reply({id:'lead-b',owner_id:SARAH}),reply({id:'lead-a',owner_id:{value:SARAH,id:TERRY}}),reply({id:'lead-a',owner_id:{value:[SARAH]}})]){
   const fetch=vi.fn().mockResolvedValueOnce(reply({id:'lead-a',owner_id:DEREK})).mockResolvedValueOnce(reply({id:'lead-a',owner_id:DEREK})).mockResolvedValueOnce(patch);
   vi.stubGlobal('fetch',fetch);
   const rec=recorder();
   await expect(moveLeadOwnerFromDefault('lead-a',SARAH,rec)).rejects.toThrow('not confirmed');
   expect(rec.confirmed).toEqual([]);
  }
 });
 it('does nothing when the sender is Derek',async()=>{
  const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
  await expect(moveLeadOwnerFromDefault('lead-a',DEREK,recorder())).resolves.toBeNull();
  expect(fetch).not.toHaveBeenCalled();
 });
 it('refuses to run without an undo recorder',async()=>{
  await expect(moveLeadOwnerFromDefault('lead-a',SARAH)).rejects.toThrow();
 });
 it('leaves the general owner write protected',async()=>{
  const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
  await expect(updateLead('lead-a',{owner_id:SARAH})).rejects.toMatchObject({code:'crm_change_requires_review'});
  expect(fetch).not.toHaveBeenCalled();
 });
});

describe('send path',()=>{
 it('moves the lead owner after a successful send (dropped silently once, 2026-10-07 to 2026-12-05)',()=>{
  const source=readFileSync(new URL('../../server.js',import.meta.url),'utf8');
  const route=source.slice(source.indexOf('app.post("/api/sdr/drafts/:id/approve-and-send"'));
  const handler=route.slice(0,route.indexOf('\napp.'));
  expect(handler).toMatch(/res\.json\(\{\.\.\.result,draft:serializeDraft\(result\.draft\)\}\);\s*\n\s*\/\/[^\n]*\n\s*if\(process\.env\.PIPEDRIVE_API_TOKEN\)void assignOutreachOwner\(draft\.pipedrive_lead_id,mailbox/);
 });
});
