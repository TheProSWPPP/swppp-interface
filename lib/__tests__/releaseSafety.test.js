import {beforeAll,afterAll,it,expect,vi,describe} from 'vitest';
import {reportingTestDb} from './reportingTestDb.js';
import {transaction,enqueueArticle,runWriter,promoteWordpress,articleHold,syncPublicArticles} from '../articleQueue.js';
import {approveImport,bidReview,ensureBidReview,reviewToken} from '../bidReview.js';
import {bidInviteLeadFor} from '../bidInviteGuard.js';
import {checkRenewalCampaign,checkPermitOperator,checkRenewalCopy,renewalLists} from '../permitSafety.js';
import {mailboxBounceHealth} from '../sendRamp.js';

it('blocks permit lists, clones, stale copy and unknown recipients',()=>{
  const campaign={recipients:{lists:[4]},name:'General'};
  expect(()=>checkRenewalCampaign(campaign)).not.toThrow();
  for(const id of renewalLists) {
    expect(()=>checkRenewalCampaign({recipients:{lists:[{id}]}})).toThrow();
    expect(()=>checkRenewalCampaign(campaign,[String(id)])).toThrow();
  }
  expect(()=>checkRenewalCampaign({})).toThrow();
  expect(()=>checkRenewalCampaign({...campaign,subject:'TXR050000'})).toThrow();
  expect(()=>checkRenewalCopy({body_html:'November <b>12</b>'})).toThrow();
});
it.each([{renewal:true,fresh:true},{renewal:false,fresh:false},{renewal:false,fresh:true,prior:true},{}])('holds unsafe operators %o',async r=>{
  await expect(checkPermitOperator({query:async()=>({rows:[r]})},'k','a@b.test',{})).rejects.toMatchObject({status:409});
});
it('does not promote on WordPress failure or delete source draft',async()=>{
  const live={wordpress_post_id:1,status:'published',version:1,wordpress_url:'url'};
  const draft={wordpress_post_id:2,status:'draft',version:2};
  const env={WP_USER:'fixture',WP_APP_PASSWORD:'fixture'};
  const request=vi.fn(async(url,options)=>{
    if(options.method==='POST') return {ok:false,status:502};
    const id=url.includes('posts/2')?2:1;
    return {ok:true,json:async()=>({id,status:id===1?'publish':'draft',link:'url',title:{raw:'Title'},content:{raw:'body'+id}})};
  });
  await expect(promoteWordpress(live,draft,{},request)).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
  await expect(promoteWordpress(live,draft,env,request)).rejects.toThrow(/502/);
  expect(request.mock.calls.map(c=>c[1].method)).toEqual(['GET','GET','POST']);
});
const db=reportingTestDb('release_safety');
describe.skipIf(!db)('local concurrency checks',()=>{
  const pool=db?.pool;
  beforeAll(async()=>{
    await db.setup();
    await ensureBidReview(pool);
    await pool.query(`CREATE TABLE ai_content(id text PRIMARY KEY,status text,wordpress_post_id int,wordpress_url text,
      error_message text,metadata jsonb,updated_at timestamptz,published_at timestamptz);
      INSERT INTO ai_content(id,status,wordpress_post_id) VALUES('a','queued',NULL),('b','queued',NULL),('c','queued',NULL),('wp','failed',2);
      CREATE TABLE lead_import_jobs(id uuid PRIMARY KEY,status text,kind text,updated_at timestamptz);
      CREATE TABLE lead_import_rows(id uuid DEFAULT gen_random_uuid(),job_id uuid,row_index int,status text,raw_data jsonb,cleaned_data jsonb,updated_at timestamptz);
      CREATE TABLE sdr_lead_state(pipedrive_person_id text,pipedrive_lead_id text,person_email text,resolved_email text,lead_origin text,crm_status text,trigger_override text,trigger_type text,last_outgoing_mail_time timestamptz);
      CREATE TABLE sdr_drafts(pipedrive_lead_id text,status text);
      INSERT INTO sdr_lead_state VALUES('7','1','ky@test.test',NULL,NULL,NULL),('7','2','kyle@test.test',NULL,NULL,NULL);
      CREATE TABLE sdr_sends(mailbox_id text,pipedrive_lead_id text,sent_at timestamptz);
      CREATE TABLE sdr_engagement_events(pipedrive_lead_id text,event_type text,occurred_at timestamptz);
      CREATE TABLE permit_sends(id text,operator_key text,status text,mailbox_id text,sent_at timestamptz);
      INSERT INTO sdr_sends VALUES('b','1',now());
      INSERT INTO permit_sends VALUES('1','op','bounced','b',now()),('2','op','bounced','b',now()),('3','old','bounced','b',now()-interval '100 days')`);
  });
  afterAll(()=>db.close());
  it('counts shared mailbox bounces in window once per operator',async()=>{
    expect((await mailboxBounceHealth(pool,{mailboxId:'b'})).get('b')).toEqual({sent:2,bounced:1});
  });
  it('serializes competing requests and quarantines unconfirmed attempts',async()=>{
    const queue=id=>transaction(pool,c=>enqueueArticle(c,id));
    const dispatch=vi.fn(async()=>({ok:true}));
    await runWriter(pool,dispatch);
    expect(dispatch).not.toHaveBeenCalled();
    const res=await Promise.all([queue('a'),queue('a')]);
    expect(res.map(r=>r.status).sort()).toEqual(['queued','skipped']);
    await queue('b');
    expect((await queue('wp')).status).toBe('skipped');
    await Promise.all([runWriter(pool,dispatch),runWriter(pool,dispatch)]);
    expect(dispatch).toHaveBeenCalledTimes(1);
    await pool.query("UPDATE ai_content SET status='draft' WHERE id='a'");
    await expect(runWriter(pool,async()=>({ok:false,status:504}))).rejects.toThrow();
    expect(articleHold((await pool.query("SELECT * FROM ai_content WHERE id='b'")).rows[0])).toMatch(/WordPress/);
    await runWriter(pool,dispatch);
    expect(dispatch).toHaveBeenCalledTimes(1);
    const changed=await syncPublicArticles(pool,[{id:2,link:'https://proswppp.com/example',date_gmt:'2026-01-01T00:00:00'}]);
    expect(changed.rows).toEqual([{id:'wp'}]);
  });
  it('groups seven projects across aliases and serializes repeated file approval',async()=>{
    const ids=(await pool.query("INSERT INTO lead_import_jobs SELECT gen_random_uuid(),'ready','bid_sheet',now() FROM generate_series(1,2) RETURNING id")).rows.map(r=>r.id);
    for(const id of ids) for(let i=0;i<7;i++) await pool.query(`INSERT INTO lead_import_rows(job_id,row_index,status,raw_data)
      VALUES($1,$2,'cleaned',$3)`,[id,i,{Name:'Kyle',Email:i<3?'KYLE@test.test':'ky@test.test','Project Title':'Bid '+i,'Lead Origin':'Bid Invite: BC',Stage:'Bid Invite'}]);
    const g=await bidReview(pool,ids[0]);
    expect(g).toHaveLength(1);
    expect(g[0].projects.filter(p=>p.current)).toHaveLength(7);
    await expect(transaction(pool,c=>approveImport(c,ids[0],false))).rejects.toThrow();
    const revisions=await Promise.all(ids.map(async id=>reviewToken(await bidReview(pool,id))));
    await expect(transaction(pool,c=>approveImport(c,ids[0],'stale'))).rejects.toThrow(/Reload/);
    const results=await Promise.allSettled(ids.map((id,i)=>transaction(pool,c=>approveImport(c,id,revisions[i]))));
    expect(results.filter(x=>x.status==='fulfilled')).toHaveLength(1);
    expect((await pool.query('SELECT * FROM bid_import_history')).rowCount).toBe(7);
    vi.stubEnv('DATABASE_URL','fixture');
    try { expect(await bidInviteLeadFor(pool,{personId:'7'})).toBe('bid_import_hold'); }
    finally {vi.unstubAllEnvs();}
  });
});

it('matches facilities to the same operator even when Brevo and .co use different addresses',async()=>{
  const {reviewRenewals}=await import('../permitReview.js');
  const db={query:async()=>({rows:['A','B'].map(permit=>({permit,operator_key:'one',email:'other@site.test',enrolled:true}))})};
  const page=async id=>id===15 ? {count:3,contacts:['A','B','C'].map(PERMIT=>({email:'contact@site.test',attributes:{PERMIT},emailBlacklisted:true}))} : {count:0,contacts:[]};
  const r=await reviewRenewals(db,page);
  expect(r.groups).toHaveLength(1);
  expect(r.groups[0].flags).toEqual(expect.arrayContaining(['Prior .co enrollment','Brevo blocked']));
  expect(r.unresolved).toEqual(['C']);
  expect(r.eligible).toBe(0);
});
