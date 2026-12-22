// The open SDR screen lives in the address (#/sdr?tab=queue), so Refresh and Back return to it.
export const COLD_TABS=['dashboard','leads','queue','engaged','inbox','followups','linkedin','mailboxes','templates','sequences','permits','team'] as const;
export const NURTURE_TABS=['campaigns','lists','contacts','automations'] as const;
export type SdrTab=typeof COLD_TABS[number];
export type NurtureTab=typeof NURTURE_TABS[number];
export type SdrPlace={lane:'cold';tab:SdrTab}|{lane:'nurture';tab:NurtureTab};

const paramsOf=(hash:string)=>new URLSearchParams(hash.split('?').slice(1).join('?'));

// null means the address names no screen this person can open.
export function readSdrPlace(hash:string,isAdmin:boolean):SdrPlace|null{
  if(!/^#\/?(sdr)?(\?|$)/.test(hash))return null;
  const tab=paramsOf(hash).get('tab');
  if(tab==='team'&&!isAdmin)return null;
  if((COLD_TABS as readonly (string|null)[]).includes(tab))return {lane:'cold',tab:tab as SdrTab};
  if((NURTURE_TABS as readonly (string|null)[]).includes(tab))return {lane:'nurture',tab:tab as NurtureTab};
  return null;
}

export const sdrPlaceHash=(tab:string)=>`#/sdr?tab=${encodeURIComponent(tab)}`;

// Links from emails and Pipedrive carry their own target and are handled where they are opened.
export function isSdrLink(hash:string){
  const params=paramsOf(hash);
  return ['lead','inboxLead','thread','connected','error'].some(name=>params.has(name));
}
