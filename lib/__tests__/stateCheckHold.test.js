import {verificationSnapshot} from '../planVerification.js';
import {describe,it,expect} from 'vitest';
import {stateCheckHold} from '../stateCheckHold.js';
import {updateProject} from '../projectGenerationResults.js';
// Invented fixtures only.
const flagged={id:'9',projectName:'Fixture Plant',status:'Pending Review',state:'Ohio',projectAddress:'100 Sample Way Exampleton, OH 43000',
 environmentLookupNotes:{overall:'State check: order says OH, address (ZIP 43000) geocodes to NV; confirm before approving. Location is approximate (geocoded from the submitted project address).'}};
const fakePool=start=>{let row=start;return {row:()=>row,async connect(){return {async query(sql,params){
 if(sql.startsWith('SELECT data'))return {rows:[{data:row,archived:false}]};
 if(sql.startsWith('UPDATE projects SET'))row=params[2];
 return {rows:[]};},release(){}};}};};
describe('state check hold',()=>{
 it('holds an order whose typed state differs from the geocoded state',()=>{
  expect(stateCheckHold(flagged)).toMatch(/order says OH.*geocodes to NV/);
 });
 it('holds when only the State field or only the address was corrected, or the State field is blank',()=>{
  expect(stateCheckHold({...flagged,state:'Nevada'})).not.toBe('');
  expect(stateCheckHold({...flagged,projectAddress:'100 Sample Way Exampleton, NV 89000'})).not.toBe('');
  expect(stateCheckHold({...flagged,state:'',projectAddress:'100 Sample Way Exampleton, NV 89000'})).not.toBe('');
 });
 it('releases once a person corrects both the State field and the address state (name or code)',()=>{
  expect(stateCheckHold({...flagged,state:'Nevada',projectAddress:'100 Sample Way Exampleton, NV 89000'})).toBe('');
  expect(stateCheckHold({...flagged,state:'NV',projectAddress:'100 Sample Way, Exampleton, Nevada 89000'})).toBe('');
 });
 it('ignores orders without a state check note, including the short note variant',()=>{
  expect(stateCheckHold({...flagged,environmentLookupNotes:{overall:'Location is approximate (geocoded from the submitted project address).'}})).toBe('');
  expect(stateCheckHold({...flagged,environmentLookupNotes:null})).toBe('');
  expect(stateCheckHold({...flagged,environmentLookupNotes:{overall:'State check: order says OH, address geocodes to NV; confirm before approving.'}})).not.toBe('');
 });
 it('blocks approval and regeneration at the server without dispatching, but allows other saves',async()=>{
  const pool=fakePool(flagged);
  await expect(updateProject(pool,'9',{status:'Approved for Generation'},{expectedValues:{status:'Pending Review'},enabled:true})).rejects.toMatchObject({status:409,code:'state_check_hold'});
  expect(pool.row().status).toBe('Pending Review');
  const regen=fakePool({...flagged,status:'Generated'});
  await expect(updateProject(regen,'9',{status:'Approved for Generation'},{enabled:true})).rejects.toMatchObject({code:'state_check_hold'});
  expect((await updateProject(pool,'9',{status:'Manual Processing'})).trigger).toBe(true);
  const fixed=fakePool(flagged);
  expect((await updateProject(fixed,'9',{phone:'555-0100'})).trigger).toBe(false);
  await updateProject(fixed,'9',{state:'Nevada',projectAddress:'100 Sample Way Exampleton, NV 89000'});
  await updateProject(fixed,'9',{plansUploaded:true},{expectedValues:verificationSnapshot(fixed.row())});
  const result=await updateProject(fixed,'9',{status:'Approved for Generation'},{expectedValues:verificationSnapshot(fixed.row()),enabled:true});
  expect(result.trigger).toBe(true);
  expect(fixed.row().status).toBe('Approved for Generation');
 });
});
