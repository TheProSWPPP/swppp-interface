import {isInteractiveAdmin,readReplyActionBacklog,dismissReplyAction} from './sdrReplyActionBacklog.js';
export function registerSdrReplyActionBacklogRoutes(app,{pool,companyId,resolveVisibleMailboxes,read=readReplyActionBacklog,dismiss=dismissReplyAction}={}){
 app.get('/api/sdr/health/reply-actions',async(req,res)=>{
  res.set('Cache-Control','no-store');
  if(!req.sdrUser?.sub)return res.status(401).json({error:'unauthorized'});
  if(!isInteractiveAdmin(req.sdrUser))return res.status(403).json({error:'admin_required'});
  if(Object.keys(req.query||{}).length)return res.status(400).json({error:'unsupported_filter'});
  if(!companyId)return res.status(503).json({error:'backlog_unavailable'});
  try{return res.json(await read(pool,{companyId,viewer:req.sdrUser,resolveVisibleMailboxes}));}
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
