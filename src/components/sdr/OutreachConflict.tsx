import {useCallback,useEffect,useRef,useState} from 'react';
import {cn} from '../../utils';
import {sdrApi,type OutreachControlsResponse,type OutreachDecision,type OutreachControl} from '../../lib/sdrApi';

const button='rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 disabled:opacity-50';
export function OutreachConflictPanel({data,userId,isAdmin,evidence,onEvidence,onDecision,busy}:{data:OutreachControlsResponse;userId:string;isAdmin:boolean;evidence:string;onEvidence:(value:string)=>void;onDecision:(control:OutreachControl,decision:OutreachDecision)=>void;busy:boolean}) {
 const [acknowledged,setAcknowledged]=useState<string[]>([]);
 const canDecide=(control:OutreachControl)=>control.canResolveOnProject===true&&(isAdmin||userId===control.owner_id);
 const held=data.controls.length>0||data.applicationActionsBlocked;
 const scheduledLabel=data.providerStopStatus==='confirmed'?'Scheduled emails are stopped':data.providerStopStatus==='unresolved'?'Scheduled emails may still go out':'Scheduled emails not checked';
 const contactDiffers=Boolean(data.provider?.recipientEmail&&data.context.recipientEmail&&data.provider.recipientEmail.toLowerCase()!==data.context.recipientEmail.toLowerCase());
 const facts=<>
  <p className="text-xs text-slate-600">{scheduledLabel}.{data.providerStopStatus!=='confirmed'&&' Look in Apollo to be sure.'}</p>
  {!data.context.complete&&<p className="text-xs text-slate-600">Nobody has confirmed this contact's role on the project yet.</p>}
  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs text-slate-600"><dt>Contact on this project</dt><dd className="[overflow-wrap:anywhere]">{data.context.recipientEmail||'No email'}</dd><dt>Last email went to</dt><dd className="[overflow-wrap:anywhere]">{data.provider?.recipientEmail||'No email sent yet'}</dd>{data.proposedContractor&&<><dt>Suggested contractor</dt><dd>{data.proposedContractor}</dd></>}</dl>
 </>;
 return <>
  <p className="text-sm font-medium text-slate-700">{data.applicationActionsBlocked?'On hold: this app will not send emails for this project.':held?'The hold below does not cover the current contact or draft.':'No hold on this project.'}</p>
  {contactDiffers&&<p role="alert" className="text-sm font-semibold text-amber-800">The contact on this project is not the person we last emailed. Check who is getting the emails before you change anything.</p>}
  {held?facts:<details className="text-xs text-slate-600"><summary className="cursor-pointer font-semibold text-slate-700">Contact and email details</summary><div className="mt-2 space-y-2">{facts}</div></details>}
  {data.controls.length>0&&<>{data.controls.some(canDecide)&&<label className="block text-xs font-semibold text-slate-600">What did you check?<textarea value={evidence} onChange={event=>onEvidence(event.target.value)} rows={2} className="mt-1 block w-full rounded border border-slate-300 bg-white p-2 font-normal" placeholder="What you checked, where, and who confirmed it"/></label>}<ul className="space-y-3">{data.controls.map(control=>{
   const owns=canDecide(control);const readOnly=control.canResolveOnProject!==true;const stale=control.context_hash!==data.context.contextHash;const acknowledgementKey=`${control.id}:${control.version}:${data.context.contextHash}`;const reviewed=acknowledged.includes(acknowledgementKey);
   return <li key={control.id} className="rounded border border-slate-200 bg-white p-3"><p className="text-sm text-slate-800">{control.reason}</p><p className="mt-1 text-xs text-slate-500">Applies to: {control.scope_kind==='lead'?'this project':control.scope_id}{control.channel?` · ${control.channel}`:''} · Owner: {control.owner_id===userId?'you':control.owner_id}</p>
    {readOnly&&<p className="mt-2 text-xs text-slate-600">This hold covers more than this project, so it cannot be released here. Ask its owner.</p>}
    {!readOnly&&stale&&<p className="mt-2 text-xs text-amber-800">The contact or project changed after this hold was set. Read the details above before you decide.</p>}
    {owns&&stale&&<label className="mt-2 flex items-center gap-2 text-xs text-slate-700"><input type="checkbox" checked={reviewed} onChange={event=>setAcknowledged(previous=>event.target.checked?[...previous,acknowledgementKey]:previous.filter(key=>key!==acknowledgementKey))}/>I checked the current contact and project</label>}
    {owns&&<div className="mt-2 flex flex-wrap gap-2">{([['keep_held','Keep on hold'],['keep_contact_with_verified_role','Keep this contact'],['review_replacement','Look for another contact'],['release','Release this hold']] as const).map(([decision,label])=><button key={decision} type="button" className={button} disabled={busy||!evidence.trim()||(stale&&!reviewed)} onClick={()=>onDecision(control,decision)}>{label}</button>)}</div>}
   </li>;
  })}</ul></>}
  {Boolean(data.proposals?.length)&&<details className="text-xs text-slate-600"><summary className="cursor-pointer font-semibold">Suggested Pipedrive changes ({data.proposals!.length})</summary><p className="mt-2">Suggestions only. Pipedrive still has the current values.</p><ul className="mt-2 space-y-2">{data.proposals!.map(proposal=><li key={proposal.id} className="rounded border border-slate-200 bg-white p-2"><p>{proposal.entity} {proposal.entity_id} · {proposal.reason}</p><dl>{Object.entries(proposal.proposed_fields).map(([field,value])=><div key={field} className="mt-1 break-words"><dt className="font-semibold">{field}</dt><dd>{typeof value==='string'?value:JSON.stringify(value)}</dd></div>)}</dl></li>)}</ul></details>}
  {data.controls.length>0&&<p className="text-xs text-slate-500">None of these buttons sends an email or restarts one. Other holds stay in place.</p>}
 </>;
}

export default function OutreachConflict({leadId,userId,isAdmin,onChanged}:{leadId:string;userId:string;isAdmin:boolean;onChanged?:()=>void}) {
 const generation=useRef(0);
 const invalidate=useCallback(()=>{generation.current++;},[]);
 const [data,setData]=useState<OutreachControlsResponse|null>(null);
 const [error,setError]=useState<string|null>(null);
 const [busy,setBusy]=useState(false);
 const [loading,setLoading]=useState(true);
 const [evidence,setEvidence]=useState('');const [reason,setReason]=useState('');
 const [role,setRole]=useState('');const [cadence,setCadence]=useState<'standard'|'award_only'>('award_only');const [reviewEvidence,setReviewEvidence]=useState('');
 const load=useCallback(async()=>{
  const request=++generation.current;setLoading(true);setError(null);
  try{const current=await sdrApi.outreachControls(leadId);if(request===generation.current){setData(current);setRole(current.context.projectRole||'');setCadence(current.context.cadence==='standard'?'standard':'award_only');}}
  catch(cause){if(request===generation.current){setData(null);setError((cause as Error).message);}}
  finally{if(request===generation.current)setLoading(false);}
 },[leadId]);
 useEffect(()=>{setData(null);setEvidence('');setReason('');setReviewEvidence('');void load();return invalidate;},[load,invalidate]);
 async function perform(action:()=>Promise<unknown>) {
  setBusy(true);setError(null);
  try{await action();setEvidence('');setReason('');setReviewEvidence('');await load();onChanged?.();}
  catch(cause){const err=cause as Error&{status?:number};setError(err.status===409?'Something changed while you were reading. Refresh and look again. The hold is still on.':err.message);}
  finally{setBusy(false);}
 }
 return <section aria-label="Outreach hold" className={cn('mt-5 space-y-3 rounded-xl border p-4',data?.controls.length||data?.applicationActionsBlocked?'border-amber-300 bg-amber-50/60':'border-slate-200')}>
  <div className="flex items-center justify-between"><h3 className="text-sm font-semibold text-slate-800">Outreach hold</h3><button type="button" className={button} disabled={busy||loading} onClick={()=>void load()}>Refresh</button></div>
  {loading&&<p role="status" className="text-sm text-slate-500">Checking for holds…</p>}
  {error&&<p role="alert" className="text-sm text-amber-800">{data?error:`Could not check for holds. ${error}`}</p>}
  {data&&!loading&&<>
   <OutreachConflictPanel data={data} userId={userId} isAdmin={isAdmin} evidence={evidence} onEvidence={setEvidence} busy={busy} onDecision={(control,decision)=>void perform(()=>sdrApi.resolveOutreachControl(leadId,control.id,{expectedVersion:control.version,decision,evidence,contextHash:data.context.contextHash}))}/>
   <details className="border-t border-slate-200 pt-3"><summary className="cursor-pointer text-xs font-semibold text-slate-700">Confirm this contact's role</summary><div className="mt-3 space-y-2">
    <label className="block text-xs text-slate-600">Role on this project<input value={role} onChange={event=>setRole(event.target.value)} className="mt-1 block w-full rounded border border-slate-300 bg-white p-2" placeholder="Example: estimator for this project"/></label>
    <label className="block text-xs text-slate-600">When to email<select value={cadence} onChange={event=>setCadence(event.target.value as 'standard'|'award_only')} className="ml-2 rounded border border-slate-300 bg-white p-2"><option value="award_only">Only after the project is awarded</option><option value="standard">On the normal schedule</option></select></label>
    <label className="block text-xs text-slate-600">How do you know?<textarea rows={2} value={reviewEvidence} onChange={event=>setReviewEvidence(event.target.value)} className="mt-1 block w-full rounded border border-slate-300 bg-white p-2"/></label>
    <button type="button" className={button} disabled={busy||!role.trim()||!reviewEvidence.trim()} onClick={()=>void perform(()=>sdrApi.reviewOutreach(leadId,{contextHash:data.context.contextHash,projectRole:role.trim(),cadence,evidence:reviewEvidence.trim()}))}>Save</button><p className="text-xs text-slate-500">Saving does not send anything.</p>
   </div></details>
   <details className="border-t border-slate-200 pt-3"><summary className="cursor-pointer text-xs font-semibold text-slate-700">Put this project on hold</summary><div className="mt-3 space-y-2"><label className="block text-xs text-slate-600">Reason<textarea rows={2} value={reason} onChange={event=>setReason(event.target.value)} className="mt-1 block w-full rounded border border-slate-300 bg-white p-2"/></label><button type="button" className={button} disabled={busy||!reason.trim()} onClick={()=>void perform(()=>sdrApi.holdOutreach(leadId,reason,data.context.contextHash))}>Put on hold</button><p className="text-xs text-slate-500">Emails already scheduled in Apollo can still go out.</p></div></details>
  </>}
 </section>;
}
