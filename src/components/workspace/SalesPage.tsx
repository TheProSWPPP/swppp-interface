import { SuiteBanner } from "../SuiteBanner";
import {useState,useMemo} from 'react';
import {ChartNoAxesCombined,ArrowRight,RefreshCw,CalendarDays,ChevronDown,Info} from 'lucide-react';
import type {SdrUser} from '../../lib/sdrApi';
import type {MetricsQuery} from '../../lib/sdrMetricsApi';
import SalesTrend from './SalesTrend';
import DateRangeFilter from './DateRangeFilter';
import {changeTone,salesAmount} from './salesChartData';
import './sales.css';
import {defaultWindow,shiftDate,defaultMonthPeriod,comparisonWindow as monthComparisonWindow} from '../sdr/dashboard/metricDisplay';
import {monthWindow} from '../sdr/dashboard/salesMonths';
import '../sdr/dashboard/dashboard.css';
import {useWorkspaceMetrics} from './useWorkspaceMetrics';
import {comparisonWindow,changeText} from '../../lib/salesComparison';
import {salesCards,salesSourceOf,orderSummaryLines,ORDERS_DEFINITION} from './salesLabels';
export default function SalesPage({user,onOpenSdr}:{user:SdrUser|null;onOpenSdr:()=>void}){
 // Opens on this month so far (complete days through yesterday), or last month on the 1st,
 // so the current month is included by default instead of only finished months.
 const [query,setQuery]=useState<MetricsQuery>(()=>defaultMonthPeriod().window);
 const [period,setPeriod]=useState<string>(()=>defaultMonthPeriod().period==='month'?'month':'1');
 const [custom,setCustom]=useState({from:query.from,through:shiftDate(query.to,-1)});
 const [dateError,setDateError]=useState('');
 // While the orders source is validated, admins can switch to the CRM (won Pipedrive deals) number.
 const [crmView,setCrmView]=useState(false);
 const withSource=useMemo(()=>(q:MetricsQuery):MetricsQuery=>crmView?{...q,salesSource:'pipedrive'}:q,[crmView]);
 const currentQuery=useMemo(()=>withSource(query),[query,withSource]);
 const {data,history,error,loading,refresh:refreshCurrent}=useWorkspaceMetrics(currentQuery,user?.role==='admin');
 const previousQuery=useMemo(()=>{
  if(period.startsWith('year:')){const year=Number(query.from.slice(0,4))-1;return withSource({from:String(year)+query.from.slice(4),to:String(Number(query.to.slice(0,4))-1)+query.to.slice(4)});}
  if(period==='month')return withSource(monthComparisonWindow(query,'month'));
  return withSource(comparisonWindow(query));
 },[query,period,withSource]);
 const previous=useWorkspaceMetrics(previousQuery,user?.role==='admin');
 const monthBaselineQuery=useMemo(()=>{
  const start=query.from.slice(0,8)+'01';const date=new Date(start+'T12:00:00Z');date.setUTCMonth(date.getUTCMonth()-1);
  return withSource({from:date.toISOString().slice(0,10),to:start});
 },[query.from,withSource]);
 const monthBaseline=useWorkspaceMetrics(monthBaselineQuery,user?.role==='admin'&&period.startsWith('year:'));
 const monthStart=monthWindow(defaultWindow().to,1).to;
 const showInProgress=period!=='custom'&&query.to===monthStart;
 const inProgressQuery=useMemo(()=>withSource({from:monthStart,to:shiftDate(defaultWindow().to,1)}),[monthStart,withSource]);
 const inProgress=useWorkspaceMetrics(inProgressQuery,user?.role==='admin'&&showInProgress);
 const refresh=()=>{refreshCurrent();previous.refresh();monthBaseline.refresh();inProgress.refresh();};
 const freshness=data?.company_sales?.freshness;
 const firstYear=Number(history?.history_from?.slice(0,4)||defaultWindow().to.slice(0,4));
 const thisYear=Number(defaultWindow().to.slice(0,4));
 const hasCompleteMonth=!defaultWindow().to.startsWith(`${thisYear}-01`);
 const latestMonthLabel=new Date(shiftDate(monthWindow(defaultWindow().to,1).to,-1)+'T12:00:00Z').toLocaleDateString('en-US',{month:'short'});
 const years=Array.from({length:Math.max(1,thisYear-firstYear+1)},(_,index)=>thisYear-index);
 const comparisonLabel=period.startsWith('year:')?'same months last year':period==='month'?'same days last month':'previous period';
 const monthToDate=defaultMonthPeriod().period==='month'?defaultMonthPeriod().window:null;
 const applyMonth=(from:string,to:string)=>{setQuery({from,to});setCustom({from,through:shiftDate(to,-1)});setPeriod('custom');setDateError('');};
 const selectPeriod=(value:string)=>{
  setPeriod(value);setDateError('');if(value==='custom')return;
  if(value==='month'){if(!monthToDate){setDateError('No full days this month yet. Try Last month.');return;}setQuery(monthToDate);setCustom({from:monthToDate.from,through:shiftDate(monthToDate.to,-1)});return;}
  const window=value.startsWith('year:')?{from:Number(value.slice(5))===firstYear&&history?.history_from?history.history_from:value.slice(5)+'-01-01',to:Number(value.slice(5))===thisYear?monthWindow(defaultWindow().to,1).to:String(Number(value.slice(5))+1)+'-01-01'}:monthWindow(defaultWindow().to,Number(value));if(window.from>=window.to){setDateError('No complete months are available for this year yet.');return;}setQuery(window);setCustom({from:window.from,through:shiftDate(window.to,-1)});
 };
 const applyCustom=()=>{
  const today=defaultWindow().to;
  if(!custom.from||!custom.through||custom.from>custom.through||custom.through>=today||(history?.history_from&&custom.from<history.history_from)){setDateError('Choose a valid range ending before today.');return;}
  const to=shiftDate(custom.through,1);
  if((Date.parse(to)-Date.parse(custom.from))/86400000>366){setDateError('Choose a range of 366 days or fewer.');return;}
  setDateError('');setPeriod('custom');setQuery({from:custom.from,to});
 };
 const labelDate=(date:string)=>new Date(date+'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'America/Chicago'});
 const rangeLabel=`${labelDate(query.from)} – ${labelDate(shiftDate(query.to,-1))}${period==='month'?' · this month, through yesterday':''}`;
 const source=salesSourceOf(data);
 const cards=salesCards(source);
 const orderLines=orderSummaryLines(data,value=>salesAmount(value,true));
 const showSourceToggle=Boolean(data)&&(source==='orders'||crmView);
 const warnings=data?.company_sales?.date_warnings||[];
 const held=data?.company_sales?.date_review;
 const qualityMessage=held?.count?`${held.count} bulk-updated deals (${salesAmount(held.value,true)}) excluded pending sale-date review. Shown totals cover the remaining dated records.`:warnings.length?`${warnings.map(w=>new Date(w.month+'-15T12:00:00Z').toLocaleDateString('en-US',{month:'short',year:'numeric'})).join(', ')} sale dates need review. Affected comparisons are withheld.`:data?.metrics.company_won_deals.state==='partial'?'Selected dates include incomplete history. Totals may be understated.':null;
 return <div className="workspace-sales sales-page">
  <SuiteBanner title="Sales" className="sales-page-heading" actions={user?.role==='admin' && (
    <div className="sales-heading-actions">{freshness&&<span className={`sales-freshness is-${freshness.state}`}>{freshness.state==='fresh'?'Updated':freshness.state==='stale'?'Not updated since':'Update time unknown'}{freshness.last_complete_at&&` ${new Date(freshness.last_complete_at).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',timeZone:'America/Chicago'})} CT`}</span>}<button className="workspace-button sales-refresh" onClick={refresh} disabled={loading}><RefreshCw size={16}/>{loading?'Refreshing…':'Refresh'}</button></div>
  )}>
    {user?.role==='admin' ? rangeLabel : 'Company sales and order history'}
  </SuiteBanner>
  {user?.role!=='admin'?<div className="workspace-notice sales-access"><ChartNoAxesCombined size={28} aria-hidden="true"/><div><h2>{user?'Company sales require administrator access':'Sign in to view company sales'}</h2><p>{user?'Your outreach reporting is available in SDR.':'Choose your SDR account to continue.'}</p></div><button className="workspace-button workspace-button-primary" onClick={onOpenSdr}>Open SDR<ArrowRight size={17}/></button></div>:<>
   <section className="sales-period-panel" aria-label="Reporting dates"><div className="sales-filter-bar"><div className="sales-period-shortcuts" role="group" aria-label="Reporting period">{[...(monthToDate?[{value:'month',label:'This month'}]:[]),{value:'1',label:'Last month'},{value:'3',label:'3 months'},{value:'12',label:'12 months'}].map(item=><button key={item.value} aria-pressed={period===item.value} onClick={()=>selectPeriod(item.value)}>{item.label}</button>)}</div><label className="sales-year-select"><CalendarDays size={16} aria-hidden="true"/><span className="sr-only">Year or custom dates</span><select value={period.startsWith('year:')||period==='custom'?period:''} onChange={event=>selectPeriod(event.target.value)}><option value="" disabled>Year / custom</option>{years.map(year=><option key={year} value={`year:${year}`} disabled={year===thisYear&&!hasCompleteMonth}>{year}{year===thisYear?hasCompleteMonth?` through ${latestMonthLabel}`:' · no complete months':''}</option>)}<option value="custom">Custom dates</option></select></label><span className="sales-currency-note">USD · Chicago time</span>{showSourceToggle&&<button className="workspace-button sales-source-toggle" aria-pressed={crmView} onClick={()=>setCrmView(value=>!value)}>{crmView?'Show orders':'Pipedrive deals (CRM)'}</button>}</div>
   <details className="sales-date-adjustment" key={period} open={period==='custom'}><summary>Adjust dates<ChevronDown size={16} aria-hidden="true"/></summary><DateRangeFilter value={custom} onChange={setCustom} onApply={applyCustom} latest={shiftDate(defaultWindow().to,-1)} earliest={history?.history_from||undefined}/></details></section>

   {dateError&&<p className="workspace-error" role="alert">{dateError}</p>}
   {error?<div className="workspace-error" role="alert">Sales could not be loaded. <button onClick={refresh}>Retry sales</button></div>:loading?<div className="sales-loading" role="status"><span/>Loading sales for this period…</div>:data&&<>
    <div className="sales-summary" aria-label="Sales totals">{cards.map(card=>{
     const metric=data.metrics[card.key],prior=previous.data?.metrics[card.key];
     const comparison=changeText(metric,prior,card.currency);
     return <article key={card.key} className={`sales-summary-item is-${card.key}`}><div className="sales-summary-label"><h2>{card.label}</h2><span title={card.detail} tabIndex={0} role="img" aria-label={card.detail}><Info size={15} aria-hidden="true"/></span></div><strong>{salesAmount(metric.state==='unavailable'?null:metric.value,card.currency)}</strong><div className="sales-summary-comparison">{previous.loading?<span>Loading comparison…</span>:previous.error?<button onClick={previous.refresh}>Retry comparison</button>:<><span className={`sales-change is-${changeTone(metric,prior||{value:null,state:'unavailable'})}`} title={comparison}>{comparison.startsWith('Comparison unavailable')?metric.reason==='crm_sales_dates_need_review'||prior?.reason==='crm_sales_dates_need_review'?'Sale dates need review':'Nothing complete to compare with':comparison}</span>{!comparison.startsWith('Comparison unavailable')&&comparison!=='No valued sales to compare'&&<span>vs. {comparisonLabel}</span>}</>}</div>{metric.state==='partial'&&!qualityMessage&&<small>Some values are missing</small>}</article>;
    })}</div>
    {orderLines.length>0&&<p className="sales-order-lines">{orderLines.join(' ')}</p>}
    {source!=='orders'&&data.company_sales?.valued&&data.company_sales.valued.of>0&&data.company_sales.valued.count<data.company_sales.valued.of&&<p className="sales-order-lines">{data.company_sales.valued.of-data.company_sales.valued.count} of {data.company_sales.valued.of} won deals have $0 entered in Pipedrive. Average sale uses the {data.company_sales.valued.count} priced {data.company_sales.valued.count===1?'deal':'deals'}.</p>}
    {qualityMessage&&<div className="sales-quality-note"><Info size={16}/><span>{held?.count?`${held.count} deals (${salesAmount(held.value,true)}) left out until their sale dates are checked.`:warnings.length?'Some sale dates need review, so those comparisons are hidden.':'Some history is missing, so totals may be too low.'}</span><a href="#sales-data-quality" onClick={event=>{event.preventDefault();const details=document.getElementById('sales-data-quality') as HTMLDetailsElement|null;if(details){details.open=true;details.scrollIntoView({block:'start'});details.querySelector('summary')?.focus();}}}>Details</a></div>}
    <SalesTrend key={`${query.from}:${query.to}`} data={data} inProgress={showInProgress?inProgress.data||undefined:undefined} previous={previous.data||undefined} comparisonLabel={comparisonLabel} comparisonLoading={previous.loading} monthBaseline={period.startsWith('year:')?monthBaseline.data||undefined:undefined} onOpenMonth={applyMonth}/>
    <details id="sales-data-quality" className="sales-data-details"><summary>Data notes <span>{data.test_data?.excluded_deals??'Unknown'} test {source==='orders'?'orders':'deals'} excluded</span></summary><div>{qualityMessage&&<p>{qualityMessage}</p>}{source==='orders'?<><p>{ORDERS_DEFINITION}</p><p>Orders history starts {data.company_sales?.history_from||'on an unverified date'}. Orders are dated by the day the website intake received them, or by the Trello card date when that is missing.</p></>:<><p>Each included won Pipedrive deal counts once by its CRM ID. Separate deals for the same project may still require duplicate review. Company totals include every channel. Revenue includes known USD values; average sale divides that value by valued wins. Payment collection is separate.</p><p>Available CRM history starts {data.company_sales?.history_from||'on an unverified date'}. {data.company_sales?.reconstructed_dates||0} imported sale dates were reconstructed from CRM close dates. Original provider timestamps are preserved.</p></>}{warnings.length>0&&<p>{warnings.map(w=>`${w.month}: ${w.count} older deals were marked won together`).join('; ')}. These bulk updates do not establish original sale dates. Flagged deals are held out of dated totals; affected comparisons are withheld.</p>}<p>Confirmed test deals excluded: {data.test_data?.excluded_deals??'unavailable'}. Deals without individual test review: {data.test_data?.unreviewed_deals??'unavailable'}. Unmarked test records may still need review.</p><p>Last complete collection: {freshness?.last_complete_at?new Date(freshness.last_complete_at).toLocaleString('en-US',{timeZone:'America/Chicago'}):'unverified'} (Chicago). Complete collection verifies available CRM records, not every original sale date or sales missing from the CRM.</p><p>Comparisons require complete periods and usable dates. Partial months, missing values and zero baselines are handled separately. SDR attribution remains in SDR reporting.</p></div></details>
   </>}
  </>}
 </div>;
}
