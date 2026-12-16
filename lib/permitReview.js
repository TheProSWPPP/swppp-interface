import {renewalLists} from './permitSafety.js';
const address = v => String(v||'').trim().toLowerCase();

// A review inventory only. Never return an audience suitable for provider enrollment.
export async function reviewRenewals(db, listContacts) {
  const members=[], blocked=new Set(), customers=new Set();
  for(const id of [...renewalLists,5]) {
    let count,offset=0;
    do {
      const page=await listContacts(id,{limit:200,offset});
      count ??= page.count;
      if(!Number.isSafeInteger(count) || count!==page.count || count>50000 ||
        !Array.isArray(page.contacts) || (!page.contacts.length && count>offset)) throw Error('Incomplete Brevo list. Retry the review.');
      for(const row of page.contacts) {
        const email=address(row.email);
        if(email && row.emailBlacklisted) blocked.add(email);
        if(id===5) { if(email) customers.add(email); continue; }
        members.push({email,permit:String(row.attributes?.PERMIT||'').trim().toUpperCase()});
      }
      offset+=page.contacts.length;
    } while(offset<count);
    if(offset!==count) throw Error('Brevo list changed during review.');
  }
  const {rows}=await db.query(`SELECT upper(trim(f.external_permit_nmbr)) permit,f.operator_key,
    lower(trim(e.email)) email,e.nb_result='valid' AND e.nb_checked_at BETWEEN now()-interval '30 days' AND now() fresh,
    EXISTS(SELECT FROM permit_sends s WHERE s.operator_key=f.operator_key) enrolled,
    EXISTS(SELECT FROM permit_outreach o WHERE o.operator_key=f.operator_key AND o.status IN ('replied','skipped','mailed','emailed')) prior
    FROM permit_facilities f LEFT JOIN permit_operator_email e USING(operator_key)
    WHERE f.master_permit='TXR050000'`);
  const index=new Map(), operators=new Map();
  for(const row of rows) {
    if(!row.operator_key || !row.permit) continue;
    if(!index.has(row.permit)) index.set(row.permit,new Set());
    index.get(row.permit).add(row.operator_key);
    if(!operators.has(row.operator_key)) operators.set(row.operator_key,{permits:new Set(),emails:new Set(),flags:new Set(['Verify facility coverage'])});
    const group=operators.get(row.operator_key);
    if(row.enrolled) group.flags.add('Prior .co enrollment');
    if(row.prior) group.flags.add('Prior contact or suppression');
    if(!row.fresh) group.flags.add('Recheck email');
    if(row.email) group.emails.add(row.email);
  }
  const unresolved=new Set(),byEmail=new Map();
  for(const {email,permit} of members) {
    const keys=index.get(permit);
    if(!email || keys?.size!==1) {unresolved.add(permit || 'No permit number');continue;}
    const group=operators.get([...keys][0]);
    group.permits.add(permit);
    if(!group.emails.has(email)) group.flags.add('Check alternate address');
    group.emails.add(email);
  }
  for(const group of operators.values()) for(const email of group.emails) {
    if(blocked.has(email)) group.flags.add('Brevo blocked');
    if(customers.has(email)) group.flags.add('Past customer');
    if(byEmail.has(email) && byEmail.get(email)!==group) {
      group.flags.add('Shared address');
      byEmail.get(email).flags.add('Shared address');
    }
    byEmail.set(email,group);
  }
  const groups=[...operators].filter(([,g])=>g.permits.size).map(([key,g])=>({
    key,permits:[...g.permits],addresses:g.emails.size,flags:[...g.flags]
  }));
  return {groups,unresolved:[...unresolved],eligible:0};
}
