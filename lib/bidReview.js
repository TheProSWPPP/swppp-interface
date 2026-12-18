import {createHash} from 'node:crypto';
const norm = value => String(value ?? '').toLowerCase().trim().replace(/\s+/g,' ');
const conflict = message => Object.assign(Error(message),{status:409});

// Independent of the upload job's lifetime. Removing a CSV must not remove a cold-mail hold.
export async function ensureBidReview(db) {
  await db.query(`CREATE TABLE IF NOT EXISTS bid_import_holds (
    email text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE IF NOT EXISTS bid_import_history (
    row_id uuid PRIMARY KEY, job_id uuid NOT NULL, raw_data jsonb NOT NULL,
    cleaned_data jsonb, created_at timestamptz NOT NULL DEFAULT now())`);
}

export function groupBids(rows, people, jobId) {
  const parent=new Map();
  function root(key) {
    let k=key;
    while (parent.has(k)) k=parent.get(k);
    if(k!==key) parent.set(key,k);
    return k;
  }
  for(const person of people) {
    const keys=[person.person_email,person.resolved_email].map(norm).filter(Boolean);
    if(person.pipedrive_person_id) keys.push('#'+person.pipedrive_person_id);
    for(const key of keys.slice(1)) {
      const a=root(keys[0]),b=root(key);
      if(a!==b) parent.set(b,a);
    }
  }
  const groups=new Map();
  for(const row of rows) {
    const data={...row.raw_data,...row.cleaned_data};
    const email=norm(data.Email || data['Primary Email']);
    const key=email ? root(email) : 'missing:'+row.id;
    if(!groups.has(key)) groups.set(key,{name:data.Name || data['Contact Name'],emails:new Set(),projects:[],seen:new Set(),alerts:new Set()});
    const group=groups.get(key);
    if(email) group.emails.add(email);
    const title=data['Project Title'], date=data['Bid Date'], source=data['Lead Origin'];
    const identity=JSON.stringify([row.raw_data['Project Title'] || title,date,data['City + State'],data.City,data.State].map(norm));
    const current=row.job_id===jobId && row.status==='cleaned';
    const reason=!current ? null : !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(email) ? 'Check email'
      : !norm(title) ? 'Missing project'
      : !/^bid invite\b/i.test(norm(source)) || norm(data.Stage)!=='bid invite' ? 'Check origin and stage'
      : group.seen.has(identity) ? 'Possible repeat bid' : null;
    group.projects.push({title,date,source,current,reason,row:row.row_index,status:row.status,
      ...(current ? {email, name:data.Name || data['Contact Name'], company:data['Winning Bidder'] || data.Company,
        address:data['City + State'], start:data.Start || row.raw_data.Start || data['Start Date'] || data['Project Start Date'] || ''} : {})});
    // A second staged file is visible but cannot block both files from being the first approval.
    if(current || row.status!=='cleaned') group.seen.add(identity);
  }
  for (const p of people) for(const key of [p.person_email,p.resolved_email].map(norm).filter(Boolean))
  {
    const group=groups.get(root(key));
    if(!group) continue;
    group.emails.add(key);
    if(p.active_draft) group.alerts.add('Open SDR draft');
    if(p.trigger_override || p.trigger_type) group.alerts.add('CRM trigger on file');
    if(p.prior) group.alerts.add('Past outreach');
    const sentAt = +new Date(p.last_outgoing_mail_time);
    if(sentAt > (group.lastOutbound || 0)) group.lastOutbound = sentAt;
  }
  return [...groups.values()].filter(g=>g.projects.some(p=>p.current))
    .map(g=>({name:g.name,lastOutbound:g.lastOutbound,emails:[...g.emails].sort(),alerts:[...g.alerts].sort(),projects:g.projects}))
    .sort((a,b)=>Number(b.projects.some(p=>p.reason))-Number(a.projects.some(p=>p.reason)) || b.projects.length-a.projects.length);
}

export async function bidReview(c,id) {
  const {rows}=await c.query(`SELECT r.id,r.job_id,r.row_index,r.status,r.raw_data,r.cleaned_data
    FROM lead_import_rows r JOIN lead_import_jobs j ON j.id=r.job_id
    WHERE j.kind='bid_sheet' AND r.status IN ('cleaned','approved','uploaded','error')
      AND NOT EXISTS(SELECT FROM bid_import_history h WHERE h.row_id=r.id)
    UNION ALL SELECT row_id,job_id,NULL,'imported',raw_data,cleaned_data FROM bid_import_history
    ORDER BY row_index,id`);
  rows.sort((a,b)=>Number(a.status==='cleaned')-Number(b.status==='cleaned'));
  const people=await c.query(`SELECT l.pipedrive_person_id,l.person_email,l.resolved_email,l.trigger_override,l.trigger_type,l.last_outgoing_mail_time,
    EXISTS(SELECT FROM sdr_drafts d WHERE d.pipedrive_lead_id=l.pipedrive_lead_id AND d.status IN ('pending','approved','edited')) active_draft,
    EXISTS(SELECT FROM sdr_sends s WHERE s.pipedrive_lead_id=l.pipedrive_lead_id) prior
    FROM sdr_lead_state l
    WHERE person_email IS NOT NULL OR resolved_email IS NOT NULL`);
  return groupBids(rows,people.rows,id);
}

export const reviewToken=groups=>createHash('sha256').update(JSON.stringify(groups)).digest('hex');

export async function approveImport(c,id,reviewed) {
  const {rows:[job]}=await c.query('SELECT * FROM lead_import_jobs WHERE id=$1 FOR UPDATE',[id]);
  if(job?.status!=='ready') throw conflict('This file is no longer ready for approval.');
  if(job.kind==='bid_sheet') {
    await c.query('SELECT pg_advisory_xact_lock(194286134)');
    const locked=await c.query('SELECT status FROM lead_import_rows WHERE job_id=$1 FOR UPDATE',[id]);
    if(locked.rows.some(r=>!['cleaned','rejected'].includes(r.status))) throw conflict('Finish reviewing this file first.');
    const groups=await bidReview(c,job.id);
    if(!groups.length || groups.some(g=>g.projects.some(p=>p.reason))) throw conflict('Resolve flagged bids first. No upload started.');
    if(reviewed!==reviewToken(groups)) throw conflict('Reload and review the current bids and Pipedrive automations before approval.');
    await c.query(`INSERT INTO bid_import_holds(email) SELECT DISTINCT unnest($1::text[]) ON CONFLICT DO NOTHING`,[groups.flatMap(g=>g.emails)]);
    await c.query(`INSERT INTO bid_import_history(row_id,job_id,raw_data,cleaned_data)
      SELECT id,job_id,raw_data,cleaned_data FROM lead_import_rows WHERE job_id=$1 AND status='cleaned'`,[id]);
  }
  const updated=await c.query("UPDATE lead_import_rows SET status='approved',updated_at=now() WHERE job_id=$1 AND status='cleaned'",[id]);
  if(!updated.rowCount) throw conflict('No rows ready for upload.');
  await c.query("UPDATE lead_import_jobs SET status='uploading',updated_at=now() WHERE id=$1",[id]);
}
