/* Read-only event risk advisor. Conditional macro scenarios are not a forecast
 * of an unpublished result, a calibrated probability, or an entry authority. */
import { scheduledNewsCurrency } from './schedulednews.js';
import { marketsForCurrency, STAND_ASIDE } from './newsimpact.js';
import { createSignalLease, signalLeaseState, signalTime } from './signallease.js';
export const NEWS_MAX_AGE_MS=45*60000;
const localFormatters=new Map();
const renderedModels=new WeakMap();
export function localNewsTime(ms,timeZone=Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC') {
  try{
    if(!localFormatters.has(timeZone)){if(localFormatters.size>=8)localFormatters.clear();localFormatters.set(timeZone,new Intl.DateTimeFormat('en-GB',{timeZone,dateStyle:'medium',timeStyle:'long',hour12:false}));}
    return localFormatters.get(timeZone).format(ms)+' · '+timeZone;
  }
  catch{return new Date(ms).toISOString()+' · UTC';}
}
export function newsCountdown(releaseAtMs,nowMs=Date.now()) {
  const sec=Math.ceil(Math.abs(releaseAtMs-nowMs)/1000),h=Math.floor(sec/3600),m=Math.floor(sec%3600/60),s=sec%60;
  return (releaseAtMs>nowMs?'In ':releaseAtMs===nowMs?'Release now ':'Released ')+[h,m,s].map(n=>String(n).padStart(2,'0')).join(':')+(releaseAtMs<nowMs?' ago':'');
}
function scenarios(currency,title) {
  if(currency!=='USD')return ['No calibrated directional model for this event. Use verified actual-versus-consensus data and fresh instrument-specific confirmation after release.'];
  const markets='XAU/USD SELL, EUR/USD SELL, USD/JPY BUY';
  const opposite='XAU/USD BUY, EUR/USD BUY, USD/JPY SELL';
  if(/FOMC|interest rate|rate decision|federal funds|powell/i.test(title))return [
    `IF policy/guidance is more hawkish than priced AND USD/yields strengthen: watch ${markets}.`,
    `IF policy/guidance is more dovish than priced AND USD/yields weaken: watch ${opposite}.`,
    'A speech or unchanged rate alone cannot establish a surprise. Statement, projections and press conference may reverse the first move.'
  ];
  if(/CPI|PCE|inflation|payroll|NFP|employment|unemployment|jobless|GDP|retail sales/i.test(title))return [
    `IF the combined release is USD-positive relative to consensus AND USD/yields confirm: watch ${markets}.`,
    `IF the combined release is USD-negative relative to consensus AND USD/yields confirm: watch ${opposite}.`,
    'Higher unemployment/jobless claims are not interpreted like higher payrolls. Mixed components, revisions and safe-haven demand can reverse these relationships. US indices can move either way.'
  ];
  return ['Direction unknown: event timing does not identify the surprise or market positioning. No event-specific BUY/SELL model is validated.'];
}
export function buildPreNewsAdvisories({entries,fetchedAtMs,source='',readings=[],nowMs=Date.now(),timeZone}={}) {
  const fetched=signalTime(fetchedAtMs),age=fetched?nowMs-fetched:null;
  const fresh=Array.isArray(entries)&&!!source&&age!=null&&age>=0&&age<=NEWS_MAX_AGE_MS;
  const sourceStatus=!Array.isArray(entries)?'UNAVAILABLE':!fetched||!source?'UNKNOWN':age<0?'UNKNOWN':fresh?'CURRENT SCHEDULE':'STALE';
  const sourceNote=fresh?'Schedule source is recent; exact outcomes and provider agreement are not verified.':'Schedule unavailable, unverified or older than 45 minutes. No automatic pre-news alert or entry suggestion is authorized.';
  const dedupe=new Map(),occurrences=new Map();
  for(const event of Array.isArray(entries)?entries:[]){
    const t=signalTime(event?.t);if(!t)continue;
    const base=JSON.stringify([scheduledNewsCurrency(event),String(event.event||'Scheduled release').slice(0,200),new Date(t).toISOString().slice(0,10)]);
    if(!occurrences.has(base))occurrences.set(base,new Set());occurrences.get(base).add(t);
  }
  for(const event of Array.isArray(entries)?entries:[]) {
    const releaseAtMs=signalTime(event?.t),currency=scheduledNewsCurrency(event);
    if(!releaseAtMs||!currency||!['High','Medium','Low'].includes(event.impact)||releaseAtMs<nowMs-STAND_ASIDE.afterMin*60000||releaseAtMs>nowMs+48*3600000)continue;
    const title=String(event.event||'Scheduled release').slice(0,200),baseId=JSON.stringify([currency,title,new Date(releaseAtMs).toISOString().slice(0,10)]);
    const id=occurrences.get(baseId)?.size>1?JSON.stringify([baseId,releaseAtMs]):baseId;
    const minutes=(releaseAtMs-nowMs)/60000,phase=minutes>STAND_ASIDE.beforeMin?'PREVIEW':minutes>0?'PRE-RELEASE': 'POST-RELEASE';
    const avoid=event.impact==='High'&&minutes<=STAND_ASIDE.beforeMin&&minutes>=-STAND_ASIDE.afterMin;
    const markets=marketsForCurrency(currency);
    const technical=[];
    for(const symbol of ['XAU/USD','EUR/USD','USD/JPY']) {
      if(!markets.includes(symbol))continue;
      const reading=readings.filter(r=>r?.symbol===symbol).sort((a,b)=>(signalTime(b.ts??b.generatedAtMs)||0)-(signalTime(a.ts??a.generatedAtMs)||0))[0];
      const lease=createSignalLease(reading||{}),validity=signalLeaseState(lease,{nowMs});
      technical.push({symbol,direction:validity.valid?lease.direction:'UNKNOWN',score:validity.valid?lease.strength:null,source:lease.source,generatedAtMs:lease.generatedAtMs,status:validity.status});
    }
    const risk=event.impact==='High'?'HIGH':event.impact==='Medium'?'ELEVATED':'LOWER, NOT ZERO';
    const advisor=fresh?(avoid?'WAIT — avoid new entries during the high-impact exclusion window.':phase==='POST-RELEASE'?'WAIT — verify the actual release, spreads, liquidity and a fresh broker-matched setup.':'WAIT — no validated pre-release position; current technical bias is not a prediction of the news outcome.'):'WAIT — calendar freshness is not verified.';
    const forecast=String(event.forecast??'').slice(0,80)||'Unavailable',previous=String(event.previous??'').slice(0,80)||'Unavailable';
    const item={id,title,currency,impact:event.impact,risk,releaseAtMs,localTime:localNewsTime(releaseAtMs,timeZone),countdown:newsCountdown(releaseAtMs,nowMs),markets,phase,avoid,advisor,
      direction:'WAIT',directionConfidencePct:null,confidenceNote:'Uncalibrated — no defensible news-direction probability is available.',forecast,previous,actual:'Not verified by this feed',technical,scenarios:scenarios(currency,title),source,sourceFetchedAtMs:fetched,sourceStatus,sourceNote,fresh};
    // Excludes the ticking clock and provider fetch time: unchanged data is not a new prediction.
    item.revision=JSON.stringify([releaseAtMs,item.impact,forecast,previous,fresh,phase,technical.map(t=>[t.symbol,t.direction,t.score,t.status])]);
    dedupe.set(id,item);
  }
  return {sourceStatus,sourceNote,sourceFetchedAtMs:fetched,items:[...dedupe.values()].sort((a,b)=>a.releaseAtMs-b.releaseAtMs)};
}
export function preNewsText(item) {
  return `${item.title} · ${item.impact} impact · ${item.localTime} · ${item.countdown}. Affected: ${item.markets.join(', ')}. Risk: ${item.risk}. Pre-News Position Advisor: ${item.advisor} Direction confidence: unavailable (uncalibrated). Forecast: ${item.forecast}; previous: ${item.previous}; actual: ${item.actual}. Conditional post-release scenarios (NOT predictions): ${item.scenarios.join(' ')} Technical context only: ${item.technical.map(t=>`${t.symbol} ${t.direction}${t.score==null?'':` ${t.score}% technical score`}`).join('; ')||'Unavailable'}. Source: ${item.source} · ${item.sourceStatus}.`;
}
// State belongs to the caller; persisted revision records survive refresh without
// rewriting notification history. No orders are created by any news alert.
export function selectPreNewsUpdates(items,state={},nowMs=Date.now()) {
  const updates=[];
  for(const item of items) {
    const left=item.releaseAtMs-nowMs;
    if(!item.fresh||item.impact==='Low'||left>30*60000||left<0)continue;
    const milestone=item.impact==='Medium'?5:left<=5*60000?5:left<=15*60000?15:30;
    if(item.impact==='Medium'&&left>5*60000)continue;
    const previous=Object.hasOwn(state,item.id)?state[item.id]:null;
    if(previous?.revision===item.revision&&previous?.milestone===milestone)continue;
    if(previous&&nowMs-previous.atMs<60000&&previous.milestone===milestone)continue;
    updates.push({item,milestone,updated:!!previous});
    Object.defineProperty(state,item.id,{value:{revision:item.revision,milestone,atMs:nowMs,releaseAtMs:item.releaseAtMs},enumerable:true,writable:true,configurable:true});
  }
  for(const key of Object.keys(state))if(!Number.isFinite(state[key]?.releaseAtMs)||state[key].releaseAtMs<nowMs-86400000)delete state[key];
  return updates;
}
export function renderPreNews(container,model,{goldOnly=false}={}) {
  if(!container)return;
  const shown=model.items.filter(i=>!goldOnly||i.markets.includes('XAU/USD')).slice(0,8);
  const key=JSON.stringify([model.sourceStatus,model.sourceNote,model.sourceFetchedAtMs,shown.map(i=>[i.id,i.revision,i.localTime])]);
  if(renderedModels.get(container)===key&&container.childElementCount){
    for(const clock of container.querySelectorAll('[data-pre-news-clock]')){const item=shown.find(i=>i.id===clock.dataset.preNewsClock);if(item)clock.textContent=item.countdown;}
    return;
  }
  renderedModels.set(container,key);
  const doc=container.ownerDocument,expanded=new Set([...container.querySelectorAll('details[open]')].map(d=>d.dataset.eventId));container.replaceChildren();
  const text=(tag,value,cls='')=>{const e=doc.createElement(tag);e.textContent=value;e.className=cls;return e;};
  container.append(text('p',model.sourceStatus+' · '+model.sourceNote,'tiny muted'));
  const items=shown;
  if(!items.length)container.append(text('p',model.sourceStatus==='CURRENT SCHEDULE'?'No timed matching releases in the next 48 hours / recent release window in this source.':'Upcoming releases are unknown; no empty-calendar claim is made.','tiny faint'));
  for(const item of items) {
    const card=doc.createElement('article');card.className='pre-news-card';
    const time=text('p',item.localTime+' · ','tiny mono'),clock=text('span',item.countdown);clock.dataset.preNewsClock=item.id;time.append(clock);
    card.append(text('h3',item.title+' · '+item.impact+' impact'),time,text('p','Affected: '+item.markets.join(', '),'tiny muted'),text('p','Pre-News Position Advisor: '+item.advisor,'tiny'),text('p','Risk: '+item.risk+' · Direction confidence: unavailable (uncalibrated).','tiny faint'));
    const detail=doc.createElement('details');detail.dataset.eventId=item.id;detail.open=expanded.has(item.id);const summary=text('summary','Conditional scenarios, technical context & source');detail.append(summary);
    for(const scenario of item.scenarios)detail.append(text('p',scenario,'tiny'));
    detail.append(text('p',`Consensus: ${item.forecast} · Previous: ${item.previous} · Actual: ${item.actual}`,'tiny muted'));
    detail.append(text('p','Technical context (NOT news prediction): '+item.technical.map(t=>`${t.symbol} ${t.direction}${t.score==null?'':` — ${t.score}% technical score`}`).join('; '),'tiny'));
    detail.append(text('p',item.source+' · Source read: '+(item.sourceFetchedAtMs?new Date(item.sourceFetchedAtMs).toISOString():'Unknown')+' · '+item.sourceStatus,'tiny faint'));
    card.append(detail);container.append(card);
  }
}
