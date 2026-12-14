import {verificationSnapshot} from '../planVerification.js';
import {beforeAll,beforeEach,afterAll,describe,it,expect} from 'vitest';
import {reportingTestDb} from './reportingTestDb.js';
import {updateProject,mergePlanAnalysis,mutateProject,applyResultEvent,projectContextDigest,recordGenerationDispatchFailure} from '../projectGenerationResults.js';
const db=reportingTestDb('project_results');
it('generated status writes do not dispatch, while explicit reapproval dispatches once and preserves concurrent staff edits',async()=>{
 let row={id:'1',projectName:'Fixture',state:'Texas',plansUploaded:true,status:'Ready',phone:'Staff update',generation:{runId:'prior-run'}};
 const pool={async connect(){return {async query(sql,params){
  if(sql.startsWith('SELECT data'))return {rows:[{data:row,archived:false}]};
  if(sql.startsWith('UPDATE projects SET'))row=params[2];
  return {rows:[]};
 },release(){}};}};
 const generated=await updateProject(pool,'1',{status:'Generated'},{expectedValues:{status:'Ready'},enabled:true});
 expect(generated.trigger).toBe(false);
 expect(generated.project.generation.runId).toBe('prior-run');
 expect(row.phone).toBe('Staff update');
 const approval=await updateProject(pool,'1',{status:'Approved for Generation'},{expectedValues:verificationSnapshot(row),enabled:true});
 expect(approval.trigger).toBe(true);
 expect(approval.project.generation.runId).not.toBe('prior-run');
 const duplicate=await updateProject(pool,'1',{status:'Approved for Generation'},{enabled:true});
 expect(duplicate.trigger).toBe(false);
 expect(duplicate.project.generation.runId).toBe(approval.project.generation.runId);
 expect(row.phone).toBe('Staff update');
});

it('records generation dispatch failure only while project stays approved for that run',async()=>{
 let row={id:'1',projectName:'Fixture',state:'Texas',status:'Approved for Generation',generation:{runId:'run-1',outputs:{},events:[]}};
 const pool={async connect(){return {async query(sql,params){
  if(sql.startsWith('SELECT data'))return {rows:[{data:row,archived:false}]};
  if(sql.startsWith('UPDATE projects SET'))row=params[2];
  return {rows:[]};
 },release(){}};}};
 const mismatched=await recordGenerationDispatchFailure(pool,'1',{runId:'other-run',reason:'HTTP 502'});
 expect(mismatched.updated).toBe(false);
 expect(row.status).toBe('Approved for Generation');
 const failed=await recordGenerationDispatchFailure(pool,'1',{runId:'run-1',reason:'HTTP 502'});
 expect(failed.updated).toBe(true);
 expect(row.status).toBe('Generation Failed');
 expect(row.generationNote).toContain('HTTP 502');
 expect(row.generation.dispatchError).toBe('HTTP 502');
 // Once moved off Approved for Generation, a late failure does not overwrite
 row={...row,status:'Generated'};
 const late=await recordGenerationDispatchFailure(pool,'1',{runId:'run-1',reason:'timeout'});
 expect(late.updated).toBe(false);
 expect(row.status).toBe('Generated');
});
(db?describe:describe.skip)('project results local PostgreSQL',()=>{
 const base={id:'1',projectName:'Fixture',state:'Texas',plansUploaded:true,status:'Pending Review',phone:'old'};
 beforeAll(async()=>{await db.setup();await db.pool.query('CREATE TABLE projects(id text PRIMARY KEY,name text,status text,data jsonb,archived boolean DEFAULT false)');});
 beforeEach(async()=>{await db.pool.query('TRUNCATE projects');await db.pool.query('INSERT INTO projects(id,name,status,data) VALUES($1,$2,$3,$4)',['1',base.projectName,base.status,base]);});
 afterAll(()=>db.close());
 const read=async()=> (await db.pool.query("SELECT data FROM projects WHERE id='1'")).rows[0].data;
 const approve=()=>updateProject(db.pool,'1',{status:'Approved for Generation'},{enabled:true,expectedValues:verificationSnapshot(base)});
 const receipt=p=>({eventId:'first',runId:p.generation.runId,contextDigest:p.generation.contextDigest,outputs:[{documentKey:'swppp',outcome:'review_required',reasonCode:'template_review',reason:'Template requires review'}]});
 it('simultaneous approval dispatches once and default-off approval has no run',async()=>{const results=await Promise.allSettled([approve(),approve(),approve()]);expect(results.filter(x=>x.value?.trigger)).toHaveLength(1);expect(results.filter(x=>x.reason?.status===409)).toHaveLength(2);await db.pool.query('UPDATE projects SET data=$1,status=$2',[base,base.status]);expect((await updateProject(db.pool,'1',{status:'Approved for Generation'},{enabled:false,expectedValues:verificationSnapshot(base)})).project.generation).toBeUndefined();});
 it('three independent writers preserve staff, analysis and receipt fields',async()=>{const {project}=await approve();await Promise.all([updateProject(db.pool,'1',{invoiceLink:'https://example.invalid/invoice'},{expectedValues:{invoiceLink:null}}),mergePlanAnalysis(db.pool,'1',{summary:'Analysis',siteAddress:'Fixture'}),mutateProject(db.pool,'1',p=>applyResultEvent(p,receipt(project)))]);const p=await read();expect(p.invoiceLink).toBe('https://example.invalid/invoice');expect(p.planAnalysisSummary).toBe('Analysis');expect(p.generation.outputs.swppp.outcome).toBe('review_required');expect(p.status).toBe('Approved for Generation');});
 it('latest source rejects stale receipt and preserves typed staff data; legacy partial updates cannot replace run',async()=>{const {project}=await approve();await updateProject(db.pool,'1',{state:'Idaho',generation:{runId:'evil'}},{expectedValues:{state:'Texas'}});await expect(mutateProject(db.pool,'1',p=>applyResultEvent(p,receipt(project)))).rejects.toMatchObject({status:409});const p=await read();expect(p.state).toBe('Idaho');expect(p.generation.runId).toBe(project.generation.runId);expect(p.generation.events).toHaveLength(0);await updateProject(db.pool,'1',{status:'Ready',folderLink:'folder'});expect((await read()).generation.runId).toBe(project.generation.runId);});
 it('same field conflict rolls back every update and archived analysis cannot resurrect project',async()=>{await updateProject(db.pool,'1',{phone:'other'});await expect(updateProject(db.pool,'1',{phone:'mine',projectName:'wrong'},{expectedValues:{phone:'old',projectName:'Fixture'}})).rejects.toMatchObject({status:409,conflicts:['phone']});expect((await read()).projectName).toBe('Fixture');await db.pool.query('UPDATE projects SET archived=true');await expect(mergePlanAnalysis(db.pool,'1',{summary:'bad'})).rejects.toMatchObject({status:404});expect((await read()).planAnalysisRaw).toBeUndefined();});
 it('duplicate concurrent receipts only append one event and conflict multi-output rolls back',async()=>{const {project}=await approve();await Promise.all([1,2,3].map(()=>mutateProject(db.pool,'1',p=>applyResultEvent(p,receipt(project)))));expect((await read()).generation.events).toHaveLength(1);await expect(mutateProject(db.pool,'1',p=>applyResultEvent(p,{...receipt(project),eventId:'second',outputs:[{documentKey:'job_order',outcome:'failed',reasonCode:'lookup',reason:'Lookup failed'},{documentKey:'swppp',outcome:'failed',reasonCode:'other',reason:'Other'}]}))).rejects.toMatchObject({status:409});expect((await read()).generation.outputs.job_order).toBeUndefined();await expect(mutateProject(db.pool,'1',()=>{throw new Error('rollback fixture');})).rejects.toThrow('rollback fixture');expect((await read()).generation.events).toHaveLength(1);});
});
