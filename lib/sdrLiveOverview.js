import { mailboxBounceHealth } from './sendRamp.js';

export async function readLiveOverview(pool,{preview=false}={}) {
 const [drafts,leads,senders,recent,trend]=await Promise.all([
 pool.query(`SELECT count(*) FILTER(WHERE d.status='pending')::int pending,
   count(*) FILTER(WHERE d.status='pending' AND a.status IN ('review','exhausted'))::int held,
   count(*) FILTER(WHERE d.status='pending' AND a.status IN ('pending','running'))::int automatic,
   count(*) FILTER(WHERE d.status='approved')::int ready,
   count(*) FILTER(WHERE d.status='failed' AND d.updated_at>=now()-interval '7 days')::int failed
   FROM sdr_drafts d LEFT JOIN sdr_enrollment_attempts a ON a.draft_id=d.id`),
 pool.query(`SELECT count(*)::int total,count(*) FILTER(WHERE outreach_status='clear')::int eligible,
   count(*) FILTER(WHERE outreach_status='clear' AND COALESCE(is_customer,FALSE)=FALSE AND email_verify_status='valid' AND COALESCE(email_flag,'')<>'email_bad')::int valid_eligible,
   count(*) FILTER(WHERE outreach_status='clear' AND COALESCE(is_customer,FALSE)=FALSE AND email_verify_status IN ('soft','catch_all','unknown') AND COALESCE(email_flag,'')<>'email_bad')::int soft_eligible,
   count(*) FILTER(WHERE outreach_status='clear' AND (email_flag='email_bad' OR email_verify_status IN ('invalid','disposable','bounced')))::int bad_eligible,
   count(*) FILTER(WHERE outreach_status='clear' AND COALESCE(is_customer,FALSE)=FALSE AND (email_verify_status IS NULL OR email_verify_status NOT IN ('valid','soft','catch_all','unknown')))::int unverified_eligible,
   count(*) FILTER(WHERE outreach_status='clear' AND COALESCE(is_customer,FALSE)=TRUE AND COALESCE(crm_status,'active')='active')::int customer_manual_needed
   FROM sdr_lead_state`),
 pool.query(`SELECT count(*)::int total,count(*) FILTER(WHERE active)::int active,count(*) FILTER(WHERE active AND (owner_user_id IS NULL OR apollo_mailbox_id IS NULL))::int incomplete,COALESCE(sum(daily_send_limit) FILTER(WHERE active),0)::int daily_capacity FROM sdr_mailboxes`),
 pool.query(`SELECT count(*)::int count FROM sdr_sends WHERE sent_at>=now()-interval '7 days'`),
 pool.query(`SELECT day::date::text date,count(s.id)::int count FROM generate_series((now() AT TIME ZONE 'America/Chicago')::date-13,(now() AT TIME ZONE 'America/Chicago')::date,interval '1 day') day LEFT JOIN sdr_sends s ON (s.sent_at AT TIME ZONE 'America/Chicago')::date=day::date GROUP BY day ORDER BY day`)]);
 const queue={...drafts.rows[0],failedDays:7},sender=senders.rows[0];
 const lead={total:leads.rows[0].total,eligible:leads.rows[0].eligible};
 const unverifiedEligible=Number(leads.rows[0].unverified_eligible||0);
 const leadPool=leads.rows[0].valid_eligible!==undefined ? {
   eligible: Number(lead.eligible||0),
   valid: Number(leads.rows[0].valid_eligible||0),
   soft: Number(leads.rows[0].soft_eligible||0),
   bad: Number(leads.rows[0].bad_eligible||0),
   unverified: Math.max(0, Number(lead.eligible||0) - Number(leads.rows[0].valid_eligible||0) - Number(leads.rows[0].soft_eligible||0) - Number(leads.rows[0].bad_eligible||0) - Number(leads.rows[0].customer_manual_needed||0)),
   ...(leads.rows[0].customer_manual_needed!==undefined ? { customerManualNeeded: Number(leads.rows[0].customer_manual_needed||0) } : {}),
   dailyCapacity: Number(sender.daily_capacity||0),
 } : undefined;
 let highBounce=[];
 try {
   const healthMap=await mailboxBounceHealth(pool);
   if (healthMap && healthMap.size) {
     const {rows:mbRows}=await pool.query(`SELECT id, email FROM sdr_mailboxes WHERE active = TRUE`);
     for (const mb of mbRows||[]) {
       const h=healthMap.get(mb.id);
       const sent=Number(h?.sent||0), bounced=Number(h?.bounced||0);
       const rate=sent>=10?bounced/sent:0;
       if (rate >= 0.04) highBounce.push({email:mb.email,rate});
     }
   }
 } catch {}
 const actions=[];
 if(highBounce.length) actions.push({id:'mailbox-bounce',title:'Check mailbox bounce rate',description:`${highBounce.map(b=>`${b.email} (${(b.rate*100).toFixed(1)}%)`).join(', ')} exceeded 4% over the last 14 days.`,count:highBounce.length,target:'mailboxes',severity:'warning'});
 if(queue.failed) actions.push({id:'failures',title:'Review recent failed drafts',description:'Check the error before retrying. Currently failed drafts updated within the last 7 days.',count:queue.failed,target:'queue-failed',severity:'warning'});
 if(sender.incomplete) actions.push({id:'sender-setup',title:'Check sender setup',description:'Active senders are missing an owner or Apollo connection.',count:sender.incomplete,target:'mailboxes',severity:'warning'});
 if(lead.eligible>=50 && unverifiedEligible/lead.eligible>=0.5) actions.push({id:'lead-verification',title:'Fresh leads need email verification',description:`${unverifiedEligible.toLocaleString()} of ${lead.eligible.toLocaleString()} fresh leads do not have a confirmed valid email yet.`,count:unverifiedEligible,target:'leads',severity:'warning'});
 if(queue.held) actions.push({id:'held',title:'Drafts held for review',description:'Check the recipient and Apollo history before taking action. Automatic retries are stopped.',count:queue.held,target:'queue-held',severity:'warning'});
 if(queue.automatic) actions.push({id:'automatic',title:'Automatic checks in progress',description:'These drafts are queued for automatic checks. No staff action is needed yet.',count:queue.automatic,target:'queue',severity:'info'});
 const pending = queue.pending - (queue.held || 0) - (queue.automatic || 0);
 if(pending>0) actions.push({id:'pending',title:'Review pending drafts',description:'Check the recipient, message and send history.',count:pending,target:'queue',severity:'info'});
 return {collectedAt:new Date().toISOString(),preview,queue,leads:lead,...(leadPool?{leadPool}:{}),senders:sender,recentEnrollments:{count:recent.rows[0].count,days:7},actions,trend:trend.rows,note:`Enrollment records show contacts added to sequences, not emails delivered. ${preview?'Changes are disabled in this live preview.':''}`};
}
