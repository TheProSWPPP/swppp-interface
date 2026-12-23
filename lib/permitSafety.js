// Reviewed TXR05 cohorts. An operator can have multiple permits and different
// addresses in Brevo and Apollo. Neither provider alone establishes eligibility.
export const renewalLists = [15,17,18,20,21,22,23];
export const renewalHold = 'TXR050000 outreach is on hold. Verify current coverage, exclusions across Brevo and .co, and the renewal date before releasing a campaign.';
function stop() { throw Object.assign(Error(renewalHold),{status:409,code:'permit_review_required'}); }
export function checkRenewalCampaign(campaign, extraLists=[]) {
  const lists=campaign?.recipients?.lists ?? campaign?.recipients?.listIds;
  if (!Array.isArray(lists) || !Array.isArray(extraLists) || !(lists.length || extraLists.length)) stop();
  if ([...lists,...extraLists].some(l=>!Number.isSafeInteger(Number(l?.id??l)) || [...renewalLists,24,26].includes(Number(l?.id??l)))) stop();
  if (/TXR\s*05|MSGP|industrial (?:storm\s*water|permit)|multi[- ]sector general permit/i.test(
    [campaign.name,campaign.subject,campaign.htmlContent,campaign.previewText].join(' '))) stop();
}
export function checkRenewalCopy(tpl) {
  const text=[tpl?.subject,tpl?.body_html,tpl?.body].join(' ').replace(/<[^>]*>/g,' ').replace(/&nbsp;/g,' ');
  if (/running without stormwater coverage|your .{0,80}permit has expired|nov(?:ember)?\.?\s+12\b|11[/-]12(?:[/-](?:20)?26)?\b/i.test(text)) stop();
}
// A renewal contact is released with the reviewed permit, and only while its company holds that permit.
export const renewalReleased = `e.renewal_released_at<=now() AND EXISTS(SELECT FROM permit_facilities f
  WHERE f.operator_key=e.operator_key AND f.external_permit_nmbr=e.renewal_permit AND f.master_permit='TXR050000')`;
// Only the automatic sender passes released:true. Manual drafts keep the hold.
export async function checkPermitOperator(db,key,email,tpl,{released=false}={}) {
  checkRenewalCopy(tpl);
  const {rows:[r]}=await db.query(`SELECT
    (SELECT bool_or(master_permit='TXR050000') FROM permit_facilities WHERE operator_key=$1)
       AND NOT ($3 AND EXISTS(SELECT FROM permit_operator_email e WHERE e.operator_key=$1
         AND lower(trim(e.email))=lower(trim($2)) AND ${renewalReleased})) AS renewal,
    EXISTS(SELECT FROM permit_operator_email WHERE operator_key=$1 AND lower(trim(email))=lower(trim($2))
       AND nb_result='valid' AND nb_checked_at BETWEEN now()-interval '30 days' AND now()) AS fresh,
    EXISTS(SELECT FROM permit_sends s LEFT JOIN permit_operator_email e USING(operator_key)
       LEFT JOIN permit_drafts d ON s.draft_id=d.id WHERE s.status<>'failed' AND
       (s.operator_key=$1 OR lower(trim(e.email))=lower(trim($2)) OR lower(trim(d.email))=lower(trim($2)))) AS prior`,[key,email,released]);
  if(r?.renewal!==false || !r.fresh || r.prior) stop();
}
