import {it,expect,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {scheduleRefresh,refreshInterval} from '../sdrRefreshSchedule.js';

it.each([['crm','account'],['orders','company']])('avoids replaying %s on startup',async(job,scope)=>{
 const pool={query:vi.fn(async()=>({rows:[{age_ms:'3600000.50'}]}))};
 const work=vi.fn(), timers={setTimeout:vi.fn(),setInterval:vi.fn()};
 await scheduleRefresh(pool,job,work,timers);
 expect(pool.query).toHaveBeenCalledWith(expect.stringContaining("status='complete'"),[job,scope]);
 expect(timers.setTimeout).toHaveBeenCalledWith(expect.any(Function),5*3600000);
 expect(work).not.toHaveBeenCalled();
 timers.setTimeout.mock.calls[0][0]();
 expect(work).toHaveBeenCalledTimes(1);
 expect(timers.setInterval).toHaveBeenCalledWith(work,refreshInterval);
});
it.each([[null,30000],[refreshInterval,30000],[-1,refreshInterval],['failed',refreshInterval]])('handles checkpoint age %s without a synchronous run',async(age_ms,expected)=>{
 const pool={query:async()=>{if(age_ms==='failed')throw Error('offline');return {rows:[{age_ms}]};}};
 const work=vi.fn();
 expect(await scheduleRefresh(pool,'crm',work,{setTimeout:vi.fn()})).toBe(expected);
 expect(work).not.toHaveBeenCalled();
});
it('does not prune, expire or switch a sequence after a skipped CRM job',async()=>{
 const source=readFileSync(new URL('../../server.js',import.meta.url),'utf8');
 const start=source.indexOf('  const runSync = () =>');
 const code=source.slice(start,source.indexOf('  if (process.env.SDR_JOB_OBSERVABILITY_ENABLED',start));
 const touch=vi.fn(),log=vi.fn();
 const run=new Function('trackSdrJob','pruneStaleQueuedDrafts','autoSwitchEnabled','console','pool',code+';return runSync();');
 await run(async()=>({skipped:'concurrent_run'}),touch,touch,{log,error:log},{});
 expect(touch).not.toHaveBeenCalled();
 expect(log).not.toHaveBeenCalled();
});
