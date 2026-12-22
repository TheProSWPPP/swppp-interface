import {displayTitle} from '../../lib/displayText';

const events:Record<string,string>={
  email_sent:'Email sent',
  email_opened:'Opened the email',
  email_clicked:'Clicked a link in the email',
  email_replied:'Reply received',
  reply_received:'Reply received',
  email_bounced:'Email bounced',
  email_unsubscribed:'Unsubscribed',
  high_intent:'Opened the email 3 or more times',
};
export const eventLabel=(type:string)=>events[type]||type.replaceAll('_',' ').replace(/^./,letter=>letter.toUpperCase());

// Pipedrive task notes carry encoded characters and a tracking mark that mean nothing to staff.
export const activityNote=(note?:string|null)=>displayTitle(String(note||'').replace(/\[SDR reply action [^\]]*\]/g,'')).replace(/\s+/g,' ').trim()||null;

/** Several opens in a row are one line with a count, so replies and calls are not buried. */
export function foldRepeats<T extends {kind:string;label:string}>(items:T[]):(T&{times:number})[]{
  const out:(T&{times:number})[]=[];
  for(const item of items){
    const last=out[out.length-1];
    if(last&&item.kind==='event'&&last.kind==='event'&&last.label===item.label)last.times++;
    else out.push({...item,times:1});
  }
  return out;
}

const badAddress=['invalid','disposable','spamtrap','abuse','do_not_mail','hard_fail'];
export function emailCheckLabel(status?:string|null,flag?:string|null){
  const value=(status||'').toLowerCase();
  if(flag==='email_bad'||badAddress.includes(value))return 'Bad address';
  if(value==='bounced')return 'Bounced';
  if(value==='valid'||value==='ok')return 'Confirmed';
  return 'Not fully confirmed';
}
