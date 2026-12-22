import {planSourcesChanged} from "./orderReview";
import type {Project} from './data';
import {lookupSourceFields,validateLookupMetadata,type LookupProvenance} from './projectRetrigger';
export type ProjectPatch = Partial<Project> & {id:string};
export type ProjectSaver = (patch:ProjectPatch,expected?:Record<string,unknown>) => Promise<Project | void> | Project | void;
const serverFields = new Set(['id','generation','generationState','generationRunId','generationContextDigest','runId','contextDigest','environmentLookupStatus','environmentLookupNotes','generationNote','planAnalysisSummary','planAnalysisDate','planAnalysisRaw','acreageScans','acreageAnswer']);
const equal = (a:unknown,b:unknown) => JSON.stringify(a??null)===JSON.stringify(b??null);
export function changedProjectFields(base:Project,current:Project,provenance?:LookupProvenance){
 const patch:ProjectPatch={id:base.id},expected:Record<string,unknown>={};
 for(const key of Object.keys(current) as (keyof Project)[]){if(!serverFields.has(key)&&!equal(base[key],current[key])){(patch as Record<string,unknown>)[key]=current[key]??null;expected[key]=base[key]??null;}}
 if(provenance){
  const metadata=validateLookupMetadata(provenance.metadata);
  // The server checks expected values only for fields included in the patch.
  // Keep unchanged lookup inputs in this atomic write so another tab cannot
  // approve or relocate the project while an older lookup is being saved.
  for(const key of lookupSourceFields){
   (patch as Record<string,unknown>)[key]=current[key]??null;
   expected[key]=base[key]??null;
  }
  Object.assign(patch,metadata);
  for(const key of ['environmentLookupStatus','environmentLookupNotes'] as const){
   if(!Object.hasOwn(provenance.expected,key))throw new Error('Missing expected lookup history');
   expected[key]=provenance.expected[key]??null;
  }
 }
 return {patch,expected};
}
export async function requestProjectSave(patch:ProjectPatch,expected?:Record<string,unknown>):Promise<Project>{
 const response=await window.fetch(`/api/projects/${patch.id}`,{method:'PUT',headers:{'Content-Type':'application/json'},credentials:'include',body:JSON.stringify({...patch,...(expected?{__expectedValues:expected}:{})})});
 const data=await response.json();
 if(!response.ok)throw Object.assign(new Error(data.error||`HTTP ${response.status}`),{conflicts:data.conflicts,project:data.project});
 return data;
}
export function reconcileProjectSave(current:Project,submitted:Project,server:Project,beforeSubmit:Project=submitted){
 const merged={...server};
 for(const key of Object.keys(current) as (keyof Project)[]){if(!serverFields.has(key)&&!equal(current[key],beforeSubmit[key]))(merged as unknown as Record<string,unknown>)[key]=current[key];}
 return merged;
}
export function preserveDirtyBaseline(current:Project,base:Project,latest:Project){
 const next={...latest};
 for(const key of Object.keys(current) as (keyof Project)[]){if(!serverFields.has(key)&&!equal(current[key],base[key]))(next as unknown as Record<string,unknown>)[key]=base[key];}
 return next;
}
export function mergeConflictResolution(current:Project,base:Project,server:Project,conflicts:string[]=[]){
 const conflictSet=new Set(conflicts);
 const form:Project={...server};
 const baseline:Project={...server};
 for(const key of Object.keys(current) as (keyof Project)[]){
  if(serverFields.has(key)||conflictSet.has(key))continue;
  if(!equal(current[key],base[key])){
   (form as unknown as Record<string,unknown>)[key]=current[key];
  }
 }
 // Never replay a local sign-off against someone else's changed site.
 if(planSourcesChanged(base,server)) form.plansUploaded=server.plansUploaded;
 if(planSourcesChanged(server,form) && form.plansUploaded) form.plansUploaded=false;
 return {form,baseline};
}
