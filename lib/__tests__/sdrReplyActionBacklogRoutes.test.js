import {it,expect} from 'vitest';
let api;try{api=await import('../sdrReplyActionBacklogRoutes.js');}catch{api={};}
const admin={sub:'00000000-0000-0000-0000-000000000001',role:'admin'};
function setup(options={}){const routes=[];api.registerSdrReplyActionBacklogRoutes({get:(path,handler)=>routes.push({path,handler})},{pool:{},companyId:'42',resolveVisibleMailboxes:async()=>[],...options});return async(user=admin,query={})=>{const res={code:200,headers:{},set(k,v){this.headers[k]=v;return this;},status(v){this.code=v;return this;},json(v){this.body=v;return this;}};expect(routes).toHaveLength(1);expect(routes[0].path).toBe('/api/sdr/health/reply-actions');await routes[0].handler({sdrUser:user,query},res);return res;};}
it('blocks machine/nonadmin/anonymous and arbitrary query scope before reader',async()=>{let calls=0;const get=setup({read:async()=>{calls++;return {};}});for(const user of [null,{...admin,machine:true},{...admin,role:'sdr'},{...admin,sub:'fake'}])expect((await get(user)).code).toBe(user?403:401);expect((await get(admin,{companyId:'other'})).code).toBe(400);expect(calls).toBe(0);});
it('passes only server scope and never raw failures',async()=>{let seen;const get=setup({read:async(pool,input)=>{seen=input;throw Error('raw customer secret');}});const res=await get();expect(seen.companyId).toBe('42');expect(res.code).toBe(503);expect(res.body).toEqual({error:'backlog_unavailable'});expect(res.headers['Cache-Control']).toBe('no-store');});
it('fails closed missing company and stale database authorization',async()=>{expect((await setup({companyId:''})()).code).toBe(503);expect((await setup({read:async()=>{throw Object.assign(Error(),{code:'admin_required'});}})()).code).toBe(403);});
it('dismiss route is admin-only and maps refusals without raw errors',async()=>{
 const routes=[];api.registerSdrReplyActionBacklogRoutes({get:()=>{},post:(path,handler)=>routes.push({path,handler})},{pool:{},companyId:'42',resolveVisibleMailboxes:async()=>[],dismiss:async(pool,{id})=>{if(id==='gone')throw Object.assign(Error('raw'),{code:'not_dismissable'});if(id==='boom')throw Error('raw secret');return {id,status:'skipped'};}});
 expect(routes[0].path).toBe('/api/sdr/health/reply-actions/:id/dismiss');
 const call=async(user,id)=>{const res={code:200,set(){return this;},status(v){this.code=v;return this;},json(v){this.body=v;return this;}};await routes[0].handler({sdrUser:user,params:{id}},res);return res;};
 expect((await call({...admin,role:'sdr'},'x')).code).toBe(403);expect((await call(null,'x')).code).toBe(401);
 expect((await call(admin,'ok')).body).toEqual({id:'ok',status:'skipped'});
 expect((await call(admin,'gone'))).toMatchObject({code:409,body:{error:'not_dismissable'}});
 expect((await call(admin,'boom'))).toMatchObject({code:503,body:{error:'dismiss_unavailable'}});
});
