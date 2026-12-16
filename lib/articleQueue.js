import {randomUUID} from 'node:crypto';

export function articleHold(row) {
  const safety = row.metadata?.article_generation_safety;
  if (row.status === 'generating') return 'Writing in progress';
  if (!['failed','queued'].includes(row.status)) return 'Already written';
  if (row.metadata?.writer?.state === 'pending') return 'Waiting for writer';
  if (safety?.review_reason) return safety.review_reason;
  if (row.wordpress_post_id || row.wordpress_url || (safety?.stage && safety.stage !== 'failed'))
    return 'Check WordPress drafts, media and Trash before retrying.';
  return null;
}

export async function transaction(db, fn) {
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    const result = await fn(c);
    await c.query('COMMIT');
    return result;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally { c.release(); }
}

export async function enqueueArticle(c, id) {
  const {rows:[row]} = await c.query('SELECT * FROM ai_content WHERE id=$1 FOR UPDATE',[id]);
  const error = row ? articleHold(row) : 'Article not found';
  if (error) return {id,status:'skipped',error};
  await c.query(`UPDATE ai_content SET status='queued', updated_at=now(),
    metadata=coalesce(metadata,'{}') || jsonb_build_object('writer',jsonb_build_object(
      'state','pending','token',$2::text,'queuedAt',clock_timestamp()))
    WHERE id=$1`,[id,randomUUID()]);
  return {id,status:'queued'};
}

const quarantine = `UPDATE ai_content SET status='failed', updated_at=now(),
  error_message='Writer outcome unknown. Check the execution and WordPress before retrying.',
  metadata=coalesce(metadata,'{}') || jsonb_build_object('article_generation_safety',
    coalesce(metadata->'article_generation_safety','{}') || '{"stage":"needs_reconciliation"}'::jsonb)
  WHERE status='generating'`;

// Only explicit staff requests carry writer.pending. Never drain the existing idea backlog.
export async function runWriter(db, dispatch) {
  const row = await transaction(db, async c => {
    if (!(await c.query('SELECT pg_try_advisory_xact_lock(194286133) AS ok')).rows[0].ok) return;
    await c.query(`${quarantine} AND coalesce((metadata#>>'{writer,startedAt}')::timestamptz,updated_at)
      < now()-interval '30 minutes'`);
    if ((await c.query("SELECT 1 FROM ai_content WHERE status='generating' LIMIT 1")).rowCount) return;
    const {rows:[next]} = await c.query(`SELECT * FROM ai_content WHERE status='queued'
      AND metadata#>>'{writer,state}'='pending' AND metadata#>>'{writer,token}' IS NOT NULL
      AND wordpress_post_id IS NULL AND nullif(wordpress_url,'') IS NULL
      AND coalesce(metadata#>>'{article_generation_safety,stage}','failed')='failed'
      AND metadata#>>'{article_generation_safety,review_reason}' IS NULL
      ORDER BY (metadata#>>'{writer,queuedAt}')::timestamptz,id LIMIT 1 FOR UPDATE`);
    if (!next) return;
    await c.query(`UPDATE ai_content SET status='generating',updated_at=now(),
      metadata=jsonb_set(metadata,'{writer}',metadata->'writer' ||
        jsonb_build_object('state','running','startedAt',now())) WHERE id=$1`,[next.id]);
    return next;
  });
  if (!row) return;
  try {
    const response = await dispatch(row);
    if (!response.ok) throw Error('Writer HTTP '+response.status);
  } catch (err) {
    // A lost response can still mean the workflow took ownership. Never POST twice.
    await db.query(`${quarantine} AND id=$1 AND metadata#>>'{writer,token}'=$2
      AND coalesce(metadata#>>'{article_generation_safety,stage}','failed')='failed'`,
      [row.id,row.metadata.writer.token]);
    throw err;
  }
}

export async function promoteWordpress(live, draft, env=process.env, request=fetch) {
  if (!env.WP_USER || !env.WP_APP_PASSWORD) throw Error('Connect WordPress before promoting a draft.');
  const from = draft.wordpress_post_id, to = live?.wordpress_post_id;
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from===to ||
      draft.status!=='draft' || live.status!=='published' || !(draft.version>live.version))
    throw Error('A newer draft and a separate published post are required.');
  async function post(id, body) {
    const r = await request(`https://proswppp.com/wp-json/wp/v2/posts/${id}?context=edit`,{
      method:body?'POST':'GET', redirect:'error', signal:AbortSignal.timeout(20000),
      headers:{'Content-Type':'application/json', Authorization:'Basic '+Buffer.from(env.WP_USER+':'+env.WP_APP_PASSWORD).toString('base64')},
      body:body && JSON.stringify(body)
    });
    if (!r.ok) throw Error('WordPress returned '+r.status+'. Check the live revision before continuing.');
    const data = await r.json();
    if (data.id!==id || data.status!==(id===from?'draft':'publish') || (id===to && data.link!==live.wordpress_url))
      throw Error('WordPress post identity, status or URL changed.');
    return data;
  }
  const input = await post(from);
  const title=input.title?.raw, content=input.content?.raw;
  if (!title?.trim() || !content?.trim()) throw Error('Draft is incomplete.');
  const before = await post(to);
  const matches = data => data.title?.raw===title && data.content?.raw===content;
  if (!matches(before)) await post(to,{title,content});
  if (!matches(await post(to))) throw Error('Could not confirm the published revision. Both versions were retained.');
}

export async function syncPublicArticles(db, posts) {
  const changes = posts.map(p=>({id:p.id,url:p.link,published:p.date_gmt+'Z'}));
  return db.query(`UPDATE ai_content a SET status='published',wordpress_url=p.url,published_at=p.published,
      error_message=NULL,updated_at=now(), metadata=coalesce(metadata,'{}') ||
      jsonb_build_object('article_generation_safety',(coalesce(metadata->'article_generation_safety','{}') - 'review_reason')
        || '{"stage":"verified"}'::jsonb)
    FROM jsonb_to_recordset($1::jsonb) p(id int,url text,published timestamptz)
    WHERE a.wordpress_post_id=p.id AND a.status IN ('draft','failed')
      AND NOT EXISTS(SELECT 1 FROM ai_content b WHERE b.wordpress_post_id=p.id AND a.id<>b.id)
    RETURNING a.id`,[JSON.stringify(changes)]);
}
