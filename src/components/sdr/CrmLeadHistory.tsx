import {useCallback,useEffect,useRef,useState} from 'react';
import {sdrCrmApi,type CrmObservations} from '../../lib/sdrCrmApi';
import {crmPlainText,crmReadableEvidence,groupCrmNotes} from './crmViewState';
const when=(value:unknown)=>value?new Date(String(value)).toLocaleString():'Unknown';

export default function CrmLeadHistory({leadId}:{leadId:string}) {
  const generation=useRef(0);
  const invalidate=useCallback(()=>{generation.current++;},[]);
  const [history,setHistory]=useState<CrmObservations|null>(null);
  const [loading,setLoading]=useState(false);
  const [opened,setOpened]=useState(false);
  const [error,setError]=useState<string|null>(null);
  const load=useCallback(async()=>{
    const current=++generation.current;
    setLoading(true);setError(null);setHistory(null);
    try {
      const result=await sdrCrmApi.observations(leadId);
      if(current===generation.current)setHistory(result);
    }catch(cause){if(current===generation.current)setError((cause as Error).message);}
    finally{if(current===generation.current)setLoading(false);}
  },[leadId]);
  // A long record most visits do not need, so it is read when someone opens it.
  useEffect(()=>{if(opened)void load();return invalidate;},[opened,load,invalidate]);
  const evidence=crmReadableEvidence(history);
  return <details aria-label="Pipedrive notes and changes" className="mt-4 rounded-xl border border-slate-200 p-4" onToggle={event=>{if(event.target===event.currentTarget&&event.currentTarget.open)setOpened(true);}}>
    <summary className="cursor-pointer text-sm font-semibold text-slate-800">Pipedrive notes and changes</summary>
    <div className="mt-3 space-y-3">
    <div className="flex items-start justify-between gap-3"><p className="text-xs text-slate-500">Copied from Pipedrive. Older items may be missing.</p><button type="button" onClick={()=>void load()} disabled={loading} className="text-xs font-semibold text-brand-600 disabled:opacity-50">Refresh</button></div>
    {loading&&<p role="status" className="text-sm text-slate-500">Loading…</p>}
    {error&&<p role="alert" className="text-sm text-amber-800">Could not load this: {error}</p>}
    {history?.unavailable&&<p role="alert" className="text-sm text-amber-800">{history.unavailable==='permission_denied'?'Pipedrive did not give access, so this is hidden.':'Nothing to show for this lead right now.'}</p>}
    {history&&!history.unavailable&&<>
      <p className="text-xs text-slate-500">Lead in Pipedrive: {history.lead?.lifecycle||'not found'} · last checked {when(history.lead?.observed_at)}</p>
      <details className="text-xs text-slate-500"><summary className="cursor-pointer">What was copied, and when</summary><ul className="mt-1 space-y-1" aria-label="Pipedrive copy status">{history.freshness.scopes.map(scope=><li key={scope.scope}>{scope.scope.replaceAll('_',' ')}: {scope.status} · checked {when(scope.checkedAt)}{scope.errorCategory?` · ${scope.errorCategory}`:''}</li>)}</ul></details>
      <h4 className="text-xs font-semibold text-slate-700">Notes</h4>
      {evidence.notes.length===0?<p className="text-xs text-slate-500">No notes.</p>:groupCrmNotes(evidence.notes).map((group,index)=><div key={String(group.originals[0].id||index)} className="rounded border border-slate-200 p-3"><p className="whitespace-pre-wrap text-sm text-slate-700">{crmPlainText(group.content)}</p>{group.originals.length>1?<details className="mt-2 text-xs text-slate-500"><summary className="cursor-pointer">{group.originals.length} original notes with the same text</summary><ul>{group.originals.map((note,i)=><li key={String(note.id||i)}>Note {String(note.id||'unknown')} · changed {when(note.update_time||note.add_time)}</li>)}</ul></details>:<p className="mt-1 text-xs text-slate-500">changed {when(group.originals[0].update_time||group.originals[0].add_time)}</p>}</div>)}
      <h4 className="text-xs font-semibold text-slate-700">Activities</h4>
      {evidence.activities.length===0?<p className="text-xs text-slate-500">No activities.</p>:evidence.activities.map((activity,index)=><div key={String(activity.id||index)} className="rounded border border-slate-200 p-3"><p className="text-sm font-medium text-slate-700">{crmPlainText(activity.subject)||'Untitled activity'}</p><p className="text-xs text-slate-500">{crmPlainText(activity.type)||'Activity'} · {activity.done?'Done':'Open'} · due {crmPlainText(activity.due_date)||'Unknown'}{activity.type==='email'?' · Activity record, not a send receipt':''}</p>{Boolean(activity.note)&&<p className="mt-1 text-xs text-slate-600">{crmPlainText(activity.note)}</p>}</div>)}
      <h4 className="text-xs font-semibold text-slate-700">Changes</h4>
      {evidence.revisions.length===0?<p className="text-xs text-slate-500">No changes.</p>:<ul className="space-y-2">{evidence.revisions.map((revision,index)=><li key={`${revision.entity}-${revision.entity_id}-${index}`} className="text-xs text-slate-600">{revision.entity} · {revision.action||'Observation'} · source {when(revision.source_at)} · observed {when(revision.observed_at)}{Boolean(revision.data?.content)&&<p className="mt-1 whitespace-pre-wrap">{crmPlainText(revision.data?.content)}</p>}<details className="mt-1"><summary className="cursor-pointer">Technical details</summary><p>Transport: {revision.actor_evidence?.source||'unknown'} · execution: {revision.actor_evidence?.execution||'unknown'} · ownership: {revision.actor_evidence?.ownership==='matched_own_receipt'?'matched application receipt':'external or unknown'}</p><p>Source account: {revision.actor_evidence?.accountId||'unknown'} · event {revision.event_id||'not available'}</p><p>Source read began {when(revision.source_read_started_at)} · read snapshot time {when(revision.observation_source_at)}</p><p>Transport and shared account identity alone do not establish who made the change.</p></details></li>)}</ul>}
      {(history.hasMore?.items||history.hasMore?.revisions)&&<p className="text-xs text-slate-500">Only the newest are shown. The rest are in Pipedrive.</p>}
    </>}
    </div>
  </details>;
}
