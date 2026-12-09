import {sdrReadRequest} from './sdrReadRequest';
import {sdrFetch} from './sdrApi';
export type ReplyActionBacklogData={state:'available';coverage:'partial';checkedAt:string;total:number;failed:number;requiresReview:number;unverified:number;oldestCreatedAt:string|null;limit:number;groups:{kind:string;count:number}[];items:{id:string;kind:string;status:string;createdAt:string;updatedAt:string|null;retryAt:string|null;attempts:number;requiresReview:boolean;reason:string|null;projectStatus:'verified'|'unverified';dismissable?:boolean;currentStoredLink?:'verified'|'ambiguous'|'unlinked'|'unknown';recordedReply?:{kind:'human'|'auto'|'bounce'|'unknown';intent:string|null;receivedAt:string|null;recordedAt:string|null}}[]};
export const getReplyActionBacklog=(signal?:AbortSignal,params?:{kind?:string;limit?:number;offset?:number})=>{
  const qs=new URLSearchParams();
  if(params?.kind)qs.set('kind',params.kind);
  if(params?.limit)qs.set('limit',String(params.limit));
  if(params?.offset)qs.set('offset',String(params.offset));
  const suffix=qs.toString()?`?${qs.toString()}`:'';
  return sdrReadRequest<ReplyActionBacklogData>(`/api/sdr/health/reply-actions${suffix}`,signal);
};
export const dismissReplyAction=(id:string)=>sdrFetch<{id:string;status:'skipped'}>(`/api/sdr/health/reply-actions/${encodeURIComponent(id)}/dismiss`,{method:'POST'});
