import {commandAssessment} from './snipercommandmodel.js';
const steps={M1:60,M5:300,M15:900,H1:3600,H4:14400,D1:86400};
/** Display candidates only. Durable records never become canonical MTF readings or orders. */
export function overviewCandidates({symbols,readings={},signals=[],backend=false,now=Date.now()}) {
 const allowed=new Set(symbols),byMarket=new Map();
 if(backend){
  for(const s of signals){
   const step=steps[s?.timeframe],at=s?.lastEvaluatedAt;
   if(!s||!allowed.has(s.symbol)||!step||!['BUY','SELL'].includes(s.side)||!['ACTIVE','TP1_OBSERVED'].includes(s.status)||s.mode!=='SIGNALS_ONLY'||s.executionEligible!==false||typeof s.source!=='string'||!s.source.trim())continue;
   if(![s.candleCloseAt,s.expiresAt,at,s.entry,s.stop_loss,s.tp1,s.tp2,s.rr].every(Number.isFinite)||s.candleCloseAt>now||at<s.candleCloseAt||at>now||now-at>(step*2+60)*1000||s.expiresAt<=now||s.rr<2)continue;
   if(Math.min(s.entry,s.stop_loss,s.tp1,s.tp2)<=0||(s.side==='BUY'?!(s.stop_loss<s.entry&&s.entry<s.tp1&&s.tp1<s.tp2):!(s.tp2<s.tp1&&s.tp1<s.entry&&s.entry<s.stop_loss)))continue;
   const measuredRR=Math.abs(s.tp1-s.entry)/Math.abs(s.entry-s.stop_loss);if(measuredRR<2)continue;
   const item={symbol:s.symbol,side:s.side,score:0,at:s.candleCloseAt,timeframe:s.timeframe,source:'Continuous signal service'};
   const old=byMarket.get(s.symbol);if(!old||item.at>old.at)byMarket.set(s.symbol,item);
  }
 }else{
  for(const symbol of allowed){
   const a=commandAssessment(readings instanceof Map?readings.get(symbol):readings[symbol],now);
   if(a.available&&['BUY','SELL'].includes(a.signal)&&a.rr>=2&&a.entry!==null)
    byMarket.set(symbol,{symbol,side:a.signal,score:a.score,at:a.at*1000,timeframe:'M1/M5/H1',source:'Automatic market scanner'});
  }
 }
 return [...byMarket.values()].sort((a,b)=>b.score-a.score||b.at-a.at||a.symbol.localeCompare(b.symbol));
}

/** Independent, bounded chart presentation timer. No scan, order, or authority method. */
export function createOverviewRotation({getCandidates,getSelected,isActive,isBusy=()=>false,onSelect,onState=()=>{},now=Date.now,intervalMs=8000,setTimeoutImpl=setTimeout,clearTimeoutImpl=clearTimeout}){
 if(![getCandidates,getSelected,isActive,isBusy,onSelect,onState,now].every(f=>typeof f==='function')||!Number.isFinite(intervalMs)||intervalMs<5000)throw Error('INVALID_OVERVIEW_ROTATION');
 let following=true,disposed=false,busy=false,timer=null,generation=0,due=now()+intervalMs,wasActive=false,reason='WAITING_FOR_SCANNER';
 const cancel=()=>{if(timer!==null)clearTimeoutImpl(timer);timer=null;};
 function state(){const list=getCandidates();return {following,active:isActive()===true,busy:busy||isBusy(),count:list.length,index:list.findIndex(c=>c.symbol===getSelected()),current:list.find(c=>c.symbol===getSelected())||null,reason,intervalMs};}
 const emit=()=>{if(!disposed)onState(state());};
 function arm(delay){cancel();timer=setTimeoutImpl(()=>{timer=null;sync();},delay);}
 async function pick(candidate){
  busy=true;const g=++generation;due=now()+intervalMs;reason='FOLLOWING_SIGNALS';emit();
  const current=()=>!disposed&&following&&isActive()===true&&g===generation&&getSelected()===candidate.symbol&&getCandidates().some(c=>c.symbol===candidate.symbol);
  try{await onSelect(candidate,{isCurrent:current});}catch{reason='CHART_UNAVAILABLE';}
  finally{busy=false;if(!disposed){due=now()+intervalMs;sync();}}
 }
 function sync(){
  if(disposed)return;cancel();
  const active=isActive()===true;
  if(!active||!following){if(wasActive&&!active)generation++;wasActive=active;due=now()+intervalMs;reason=!following?'MANUAL_PAUSE':'WAITING_FOR_SCANNER';emit();return;}
  if(!wasActive){wasActive=true;due=now()+intervalMs;}
  const list=getCandidates();
  if(!list.length){reason='NO_FRESH_SIGNALS';emit();return;}
  if(busy||isBusy()){reason='READING_CHART';emit();arm(1000);return;}
  const index=list.findIndex(c=>c.symbol===getSelected());
  if(index<0){void pick(list[0]);return;}
  if(now()>=due){due=now()+intervalMs;if(list.length>1){void pick(list[(index+1)%list.length]);return;}}
  reason=list.length===1?'ONE_FRESH_SIGNAL':'FOLLOWING_SIGNALS';emit();arm(Math.max(1,due-now()));
 }
 return {sync,status:state,pause(){following=false;generation++;sync();},resume(){following=true;due=now()+intervalMs;sync();},next(){following=true;due=now();sync();},dispose(){disposed=true;generation++;cancel();}};
}
