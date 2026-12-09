import {isInteractiveAdmin,readReplyActionBacklog,dismissReplyAction,REPLY_ACTION_KINDS} from './sdrReplyActionBacklog.js';
const ALLOWED_FILTERS=new Set(['kind','limit','offset']);
const VALID_KINDS=new Set(REPLY_ACTION_KINDS);
export function registerSdrReplyActionBacklogRoutes(app,{pool,companyId,resolveVisibleMailboxes,read=readReplyActionBacklog,dismiss=dismissReplyAction}={}){
 app.get('/api/sdr/health/reply-actions',async(req,res)=>{
  res.set('Cache-Control','no-store');
  if(!req.sdrUser?.sub)return res.status(401).json({error:'unauthorized'});
  if(!isInteractiveAdmin(req.sdrUser))return res.status(403).json({error:'admin_required'});
  const q=req.query||{};
  if(Object.keys(q).some(k=>!ALLOWED_FILTERS.has(k)))return res.status(400).json({error:'unsupported_filter'});
  const kind=q.kind===undefined?null:String(q.kind);
  if(kind!==null&&!VALID_KINDS.has(kind))return res.status(400).json({error:'unsupported_filter'});
  const limit=q.limit===undefined?50:Number(q.limit);
  const offset=q.offset===undefined?0:Number(q.offset);
  if(!Number.isSafeInteger(limit)||limit<1||limit>100||!Number.isSafeInteger(offset)||offset<0)return res.status(400).json({error:'unsupported_filter'});
  if(!companyId)return res.status(503).json({error:'backlog_unavailable'});
  try{return res.json(await read(pool,{companyId,viewer:req.sdrUser,resolveVisibleMailboxes,...(kind?{kind}:{}),...(q.limit!==undefined?{limit}:{}),...(q.offset!==undefined?{offset}:{})}));}
  catch(error){return res.status(error.code==='admin_required'?403:503).json({error:error.code==='admin_required'?'admin_required':'backlog_unavailable'});}
 });
 app.post?.('/api/sdr/health/reply-actions/:id/dismiss',async(req,res)=>{
  res.set('Cache-Control','no-store');
  if(!req.sdrUser?.sub)return res.status(401).json({error:'unauthorized'});
  if(!isInteractiveAdmin(req.sdrUser))return res.status(403).json({error:'admin_required'});
  try{return res.json(await dismiss(pool,{id:req.params?.id,viewer:req.sdrUser,resolveVisibleMailboxes}));}
  catch(error){const code=error.code==='admin_required'?403:error.code==='not_dismissable'?409:503;return res.status(code).json({error:code===403?'admin_required':code===409?'not_dismissable':'dismiss_unavailable'});}
 });
}
