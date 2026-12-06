import {currentFallbackReading,LIVE_MAX_AGE_SEC} from './hostedscan.js';
import {inspectSniperTimeframe,SNIPER_EVIDENCE_TIMEFRAMES} from './sniperindicatorproof.js';
import {emaSeries,sma,bollingerBands} from '../server/lib/indicators.js';
export const COMMAND_TIMEFRAMES=Object.freeze(Object.keys(SNIPER_EVIDENCE_TIMEFRAMES));
export const COMMAND_DEFAULTS=Object.freeze(['XAU/USD','EUR/USD','GBP/USD','USD/JPY','US100','US30','GER40']);
const numeric=v=>typeof v==='number'&&Number.isFinite(v);
export function normalizeCommandWatchlist(value,supported){
 const allowed=new Set(supported);return [...new Set((Array.isArray(value)?value:COMMAND_DEFAULTS).filter(s=>typeof s==='string'&&allowed.has(s)))].slice(0,30);
}
export function commandAssessment(reading,now=Date.now()){
 const r=reading?currentFallbackReading(reading,now):null;
 const available=!!r&&!r.error&&['BUY','SELL','WAIT'].includes(r.signal)&&numeric(r.latest_candle_time)&&r.latest_candle_time>0&&now/1000>=r.latest_candle_time&&now/1000-r.latest_candle_time<=LIVE_MAX_AGE_SEC;
 const signal=available?r.signal:'WAIT',confidence=available&&numeric(r.confidence)&&r.confidence>=0&&r.confidence<=100?r.confidence:null;
 const entry=r?.entry,sl=r?.stop_loss,tp=r?.tp1;
 const plan=available&&signal!=='WAIT'&&[entry,sl,tp].every(numeric)&&Math.min(entry,sl,tp)>0&&
  (signal==='BUY'?sl<entry&&entry<tp:tp<entry&&entry<sl);
 const rr=plan?Math.abs(tp-entry)/Math.abs(entry-sl):null;
 const validated=plan&&rr>=2;
 const proof=r?.indicator_proof?.timeframes||[];
 const m5=available?proof.find(p=>p.timeframe==='M5'&&p.status==='AVAILABLE'&&numeric(p.latestClosedAt)&&now/1000>=p.latestClosedAt&&now/1000-p.latestClosedAt<=660):null;
 const trend=m5?.trend||'UNAVAILABLE';
 const structure=m5?.levels&&Array.isArray(m5.levels.support)&&Array.isArray(m5.levels.resistance)?'SWING LEVEL CONTEXT':'UNAVAILABLE';
 const confirmation=available&&typeof r.mtf_signal==='string'?r.mtf_signal:'UNVERIFIED';
 const alignment=/^(BUY|SELL)_CONFIRMED$/.test(confirmation)?40:/LEAN/.test(confirmation)?20:0;
 const score=available?Math.round(30+alignment+(confidence===null?0:confidence*.3)):null;
 return {symbol:r?.symbol||reading?.symbol||null,available,signal,confidence,quality:!available?'DATA UNAVAILABLE':signal==='WAIT'?'NO CONFIRMED SETUP':validated?'REFERENCE PLAN VALIDATED':'REFERENCE PLAN UNAVAILABLE',
  trend,structure,confirmation,score,rankingReason:available?`Fresh evidence 30 + MTF alignment ${alignment} + confluence ${confidence===null?'unavailable (0)':(confidence*.3).toFixed(1)}. Analytical ranking, not a probability.`:'Insufficient, stale or unavailable evidence; not ranked.',
  reason:available?(r.wait_detail||r.rationale||'Shared deterministic candle analysis; no execution authorization.'):'Fresh verified candle evidence is unavailable. Wait for data; no values inferred.',
  conflict:!available?'Data availability prevents confirmation.':signal==='WAIT'?'Timeframes may conflict or not meet confluence rules.':!validated?'Entry/SL/target ordering or minimum analytical RR 2 is unverified.':'No additional conflict supplied; this is not a news or execution clearance.',
  source:typeof r?.data_source==='string'?r.data_source:typeof r?.source==='string'?r.source:'Unavailable',
  at:available?r.latest_candle_time:null,entry:validated?entry:null,sl:validated?sl:null,target:validated?tp:null,rr:validated?rr:null,reading:r};
}
export function commandChartEvidence(symbol,timeframe,rows,now=Date.now()/1000){
 const proof=inspectSniperTimeframe(symbol,timeframe,rows,now);
 if(proof.status!=='AVAILABLE')return {...proof,rows:[],lines:[]};
 const seconds=SNIPER_EVIDENCE_TIMEFRAMES[timeframe];
 const closed=rows.filter(c=>Number(c.time)+seconds<=now).map(c=>({...c,time:Number(c.time),open:Number(c.open),high:Number(c.high),low:Number(c.low),close:Number(c.close)}));
 const closes=closed.map(c=>c.close),lines=[];
 for(const [name,period,color]of [['EMA 20',20,'#e0b45c'],['EMA 50',50,'#80a7f5'],['EMA 200',200,'#b198ef']]){
  const series=emaSeries(closes,period);if(series)lines.push({name,color,points:series.map((value,i)=>({time:closed[i+period-1].time,value}))});
 }
 const smas=[],upper=[],mid=[],lower=[];
 for(let i=19;i<closed.length;i++){
  const subset=closes.slice(0,i+1),bb=bollingerBands(subset);
  if(bb){upper.push({time:closed[i].time,value:bb.upper});mid.push({time:closed[i].time,value:bb.mid});lower.push({time:closed[i].time,value:bb.lower});}
  if(i>=49)smas.push({time:closed[i].time,value:sma(subset,50)});
 }
 lines.push({name:'SMA 50',color:'#c7cdd8',points:smas},{name:'BB upper',color:'#50657f',points:upper},{name:'BB middle',color:'#50657f',points:mid},{name:'BB lower',color:'#50657f',points:lower});
 const last=closed.at(-1),atr=proof.indicators.atr;
 const atrPercent=numeric(atr)&&last.close>0?atr/last.close*100:null;
 return {...proof,rows:closed,lines,price:last.close,atrPercent,volatility:atrPercent===null?'UNAVAILABLE':atrPercent<.1?'QUIET':atrPercent<.5?'MODERATE':'ELEVATED'};
}
/** Public display projection; never project raw accounts, credentials, tokens or arbitrary backend errors. */
export function commandSystemModel({status={},hosted=false,apiRuntime=null,deriv=null,now=Date.now()/1000}={}){
 const mt5=!hosted&&status.broker==='CONNECTED'&&['real','demo'].includes(status.mode)&&numeric(status.snapshotAt)&&now>=status.snapshotAt&&now-status.snapshotAt<=45;
 const derivFresh=deriv?.authenticated===true&&numeric(deriv.observedAt)&&now>=deriv.observedAt&&now-deriv.observedAt<=45&&['real','demo'].includes(deriv.environment);
 const apiKnown=['local','cloudflare-readonly'].includes(apiRuntime?.runtime);
 return {runtime:hosted?'CLOUDFLARE':'LOCAL',build:typeof status.buildId==='string'&&/^[\w.-]{1,64}$/.test(status.buildId)?status.buildId:'UNKNOWN',
  broker:mt5?'Exness MT5':derivFresh?'Deriv':'No verified broker',mode:mt5?status.mode.toUpperCase():derivFresh?deriv.environment.toUpperCase():'UNKNOWN',
  authentication:mt5||derivFresh?'VERIFIED':'UNVERIFIED',bridge:hosted?'LOCAL ONLY':status.transport||'UNKNOWN',
  api:apiRuntime?.ok===true?'AVAILABLE':'UNAVAILABLE',agreement:!apiKnown?'UNVERIFIED':apiRuntime.runtime===(hosted?'cloudflare-readonly':'local')&&apiRuntime.analysisOnly===true?'MATCH':'MISMATCH',
  snapshotAt:mt5?status.snapshotAt:derivFresh?deriv.observedAt:null,stop:status.emergencyStop||'UNKNOWN'};
}
