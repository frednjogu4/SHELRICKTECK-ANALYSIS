import {randomUUID} from 'node:crypto';
import {INSTRUMENTS} from './symbols.js';
import {SIGNAL_TIMEFRAMES,evaluateSniperSignal,advanceSniperSignal,reversedBySignal,validatedSignalCandles} from './snipersignalstrategy.js';
import {evaluateTrendSignal,validateTrendConfig,TREND_DEFAULT_CONFIG,TREND_TIMEFRAMES,higherTimeframes,TREND_STRATEGY} from './trendengine.js';
import {canonicalTimeframe} from './signalcontract.js';

export const SIGNAL_CATALOG=Object.freeze(INSTRUMENTS.map(i=>({symbol:i.s,name:i.n,supported:!!i.deriv,source:i.deriv?'Deriv public candles':null})));
export const DEFAULT_SIGNAL_CONFIG=Object.freeze({enabled:true,symbols:SIGNAL_CATALOG.filter(i=>i.supported).map(i=>i.symbol),timeframes:Object.keys(SIGNAL_TIMEFRAMES),intervalMs:30000,trend:TREND_DEFAULT_CONFIG});
export function validateSignalConfig(input,catalog=SIGNAL_CATALOG){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['enabled','symbols','timeframes','intervalMs','trend'].includes(k))
  ||typeof input.enabled!=='boolean'||!Array.isArray(input.symbols)||!input.symbols.length||input.symbols.length>100
  ||!Array.isArray(input.timeframes)||!input.timeframes.length||input.timeframes.length>7
  ||!Number.isInteger(input.intervalMs)||input.intervalMs<10000||input.intervalMs>3600000)throw Error('INVALID_SIGNAL_CONFIGURATION');
 const symbols=[...new Set(input.symbols)];
 // Shared-contract aliases ('1H', 'h1', '15m', …) normalize to canonical
 // identifiers here, so every consumer sees one timeframe vocabulary.
 const timeframes=[...new Set(input.timeframes.map((t)=>canonicalTimeframe(t)))];
 if(symbols.some(s=>!catalog.some(i=>i.symbol===s&&i.supported))||timeframes.some(t=>!t||!Object.hasOwn(SIGNAL_TIMEFRAMES,t)))throw Error('UNSUPPORTED_SIGNAL_SCOPE');
 // MEGA PRO trend lane (§8 trend engine): optional for older stored payloads; the
 // normalized trend config is always present in the validated shape. Invalid
 // trend values throw INVALID_TREND_CONFIGURATION like every other bad field.
 return {enabled:input.enabled,symbols,timeframes,intervalMs:input.intervalMs,trend:validateTrendConfig(input.trend)};
}
/** Two bounded read-only worker lanes, independent of browser lifetime.
 * Durable fencing at every commit; no broker, credentials or execution callbacks.
 */
export function createSniperSignalWorker({store,fetchHistory,catalog=SIGNAL_CATALOG,now=Date.now,
 timeoutMs=12000,setTimeoutImpl=setTimeout,clearTimeoutImpl=clearTimeout,setIntervalImpl=setInterval,clearIntervalImpl=clearInterval}={}) {
 const owner=randomUUID();let epoch=null,launched=false,closed=false,running=false,timer=null,heartbeat=null;
 let phase='OFF',reason=null,lastCycleCompletedAt=null,cycle=0,previousClock=now(),wakeAtNext=false;const pending=new Set();
 let consecutiveFailures=0,lastFailedScanAt=null,lastError=null,nextScanAt=null;
 // Counted since this process started (not persisted): repeat detections the store refused, and reads without usable data.
 const counters={startedAt:now(),duplicatesPrevented:0,unavailableReads:0,lastSignalCreatedAt:null,trendSignalsCreated:0,trendErrors:0};
 const status=()=>{const config=store.settings(),jobs=store.diagnostics();
  return {mode:'SIGNALS_ONLY',executionEnabled:false,phase,reason,running,scanActive:running,inFlight:pending.size,cycle,
   enabled:config.enabled,lastCycleCompletedAt,lastSuccessfulScanAt:lastCycleCompletedAt,lastFailedScanAt,lastError,
   nextScanAt:timer!==null?nextScanAt:null,consecutiveFailures,
   providerStatus:{jobs:jobs.length,availableJobs:jobs.filter(j=>j.available===true).length,
    lastCheckedAt:jobs.reduce((m,j)=>Math.max(m,Number(j.checkedAt)||0),0)||null,unavailableReads:counters.unavailableReads},
   config,catalog,timeframes:SIGNAL_TIMEFRAMES,jobs,counters:{...counters}};};
 const schedule=delay=>{if(!launched||closed||timer!==null||running||pending.size)return;nextScanAt=now()+delay;timer=setTimeoutImpl(()=>{timer=null;nextScanAt=null;void tick();},delay);timer?.unref?.();};
 const configValue=()=>{const {revision,...value}=store.settings();return {revision,...validateSignalConfig(value,catalog)};};
 const current=revision=>!closed&&epoch!==null&&store.settings().revision===revision&&store.settings().enabled;
 async function read(symbol,timeframe){
  let deadline;
  const request=Promise.resolve().then(()=>fetchHistory(symbol,timeframe,260));pending.add(request);
  request.finally(()=>{pending.delete(request);if(!running&&!closed){const base=store.settings().intervalMs;const d=wakeAtNext?0:(consecutiveFailures>0?base*Math.min(8,2**consecutiveFailures):base);wakeAtNext=false;schedule(d);}}).catch(()=>{});
  try{return await Promise.race([request,new Promise((_,reject)=>{deadline=setTimeoutImpl(()=>reject(Error('SIGNAL_READ_TIMEOUT')),timeoutMs);})]);}
  finally{if(deadline!==undefined)clearTimeoutImpl(deadline);}
 }
 const expire=revision=>{
  const at=now(),updates=store.open().filter(s=>s.expiresAt<=at).map(s=>({...s,status:'EXPIRED',reason:'LIFETIME_ENDED_NO_TRADE_OUTCOME_INFERRED'}));
  if(updates.length)store.commit({owner,epoch,revision,updates});
 };
 async function tick(){
  if(closed||running||pending.size)return false;
  running=true;reason=null;let revision,config,timedOut=false;
  try{
   const at=now();if(at<previousClock){phase='CLOCK_UNSAFE';reason='CLOCK_MOVED_BACKWARDS';return false;}previousClock=at;
   config=configValue();revision=config.revision;
   if(!config.enabled){phase='OFF';return false;}
   epoch=store.acquire(owner);if(epoch===null){phase='STANDBY';reason='ANOTHER_WORKER_OWNS_LEASE';return false;}
   phase='SCANNING';cycle++;
   expire(revision);
   const cycleCache=new Map();
   const jobs=config.symbols.flatMap(symbol=>config.timeframes.map(timeframe=>({symbol,timeframe})));let cursor=0;
   await Promise.all(Array.from({length:Math.min(2,jobs.length)},async()=>{
    while(current(revision)&&!timedOut&&cursor<jobs.length){
     const {symbol,timeframe}=jobs[cursor++];let checked,history=null;
     try{
      history=await read(symbol,timeframe);
      if(!current(revision))return;
      checked=evaluateSniperSignal({symbol,timeframe,candles:history?.candles,source:history?.source,now:now()});
     }catch(error){
      if(error.message==='SIGNAL_READ_TIMEOUT')timedOut=true;
      checked={ok:false,code:timedOut?'PROVIDER_TIMEOUT':'PROVIDER_UNAVAILABLE'};
     }
     if(!current(revision))return;
     const updates=checked.ok?store.open(symbol,timeframe).map(s=>{const patch=advanceSniperSignal(s,checked.closed,now());return patch?{...s,...patch}:null;}).filter(Boolean):[];
     if(checked.ok&&checked.signal){
      // Judge reversals on the state after this candle: a stop or target reached first keeps its own outcome.
      const touched=new Map(updates.map(u=>[u.id,u]));
      for(const r of reversedBySignal(store.open(symbol,timeframe).map(s=>touched.get(s.id)||s),checked.signal,now()))touched.set(r.id,{...r,lastEvaluatedAt:checked.closeAt});
      updates.splice(0,updates.length,...touched.values());
     }
     const job={symbol,timeframe,checkedAt:now(),code:checked.code,source:checked.ok?SIGNAL_CATALOG.find(i=>i.symbol===symbol)?.source||'Configured read-only provider':null,
       candleCloseAt:checked.closeAt||null,available:checked.ok===true};
     const committed=store.commit({owner,epoch,revision,updates,signal:checked.signal||null,job});
     cycleCache.set(symbol+'|'+timeframe,{historyCandles:history?.candles??null,source:history?.source??null,checked,job});
     if(checked.signal){if(committed&&committed.created)counters.lastSignalCreatedAt=now();else counters.duplicatesPrevented++;}
     if(!checked.ok)counters.unavailableReads++;
    }
   }));
   /* MEGA PRO trend lane: second pass over this cycle's cached reads (plus bounded
      higher-timeframe fetches only where a fresh crossover exists). Signals commit
      through the same fenced store; open-signal advancement stays owned by the
      lanes above (they advance every strategy), so this pass never double-advances.
      Any trend failure is counted and skipped — it can never pause the breakout lane. */
   if(current(revision)){
    try{
     const tcfg=config.trend;
     if(tcfg&&tcfg.enabled){
      for(const symbol of config.symbols){
       for(const sigTf of tcfg.signalTimeframes){
        if(!current(revision))break;
        try{
         const key=symbol+'|'+sigTf;const base=cycleCache.get(key);
         /* Read economy: the trend lane evaluates only pairs read this cycle.
            Enable a timeframe in the worker scan (config.timeframes) to have the
            trend lane evaluate it — each pair is fetched once per cycle, shared. */
         if(!base)continue;
         if(!base||!current(revision))continue;
         if(!base.checked.ok){store.commit({owner,epoch,revision,job:{...base.job,trend:{state:'HOLD',code:base.checked.code,at:now()}}});continue;}
         const htfNeeded=higherTimeframes(sigTf,tcfg.confirmationTimeframes);const htfCandles={};
         for(const tf of htfNeeded){const c=cycleCache.get(symbol+'|'+tf);if(c&&c.checked.ok)htfCandles[tf]=c.checked.closed;}
         const lastTrend=store.open(symbol,sigTf).filter(s=>s.strategy===TREND_STRATEGY).reduce((m,s)=>Math.max(m,s.candleCloseAt||0),0);
         const run=()=>evaluateTrendSignal({symbol,timeframe:sigTf,candles:base.historyCandles,source:base.source,now:now(),config:tcfg,htfCandles,spread:null,lastSignalCloseAt:lastTrend||null});
         let evald=run();
         const missing=htfNeeded.filter(tf=>!Object.hasOwn(htfCandles,tf));
         if(evald.decision&&evald.decision.crossover&&missing.length&&!timedOut){
          for(const tf of missing){
           if(!current(revision))break;
           try{const hist=await read(symbol,tf);if(!current(revision))break;
            const vc=validatedSignalCandles(symbol,tf,hist?.candles,now(),TREND_TIMEFRAMES);
            if(vc.ok){htfCandles[tf]=vc.closed;const prev=cycleCache.get(symbol+'|'+tf);cycleCache.set(symbol+'|'+tf,{historyCandles:hist?.candles??null,source:hist?.source??null,checked:vc,job:prev?prev.job:null});}
           }catch(error){if(error.message==='SIGNAL_READ_TIMEOUT'){timedOut=true;break;}}
          }
          if(current(revision))evald=run();
         }
         if(!current(revision))break;
         const updates=evald.signal?reversedBySignal(store.open(symbol,sigTf),evald.signal,now()).map(s=>({...s,lastEvaluatedAt:evald.closeAt})):[];
         const trend=evald.decision?{state:evald.decision.state,side:evald.decision.side,strength:evald.decision.strength,crossover:evald.decision.crossover,code:evald.code,at:now()}:{state:'HOLD',code:evald.code,at:now()};
         const committed=store.commit({owner,epoch,revision,updates,signal:evald.signal||null,job:base.job?{...base.job,trend}:undefined});
         if(evald.signal){if(committed&&committed.created){counters.trendSignalsCreated++;counters.lastSignalCreatedAt=now();}else counters.duplicatesPrevented++;}
        }catch(error){counters.trendErrors++;}
       }
       if(!current(revision))break;
      }
     }
    }catch(error){counters.trendErrors++;}
   }
   if(!current(revision)){phase='RECONFIGURED';return false;}
   if(timedOut){phase='DRAINING';reason='PROVIDER_TIMEOUT_NO_OVERLAPPING_RETRY';consecutiveFailures++;lastFailedScanAt=now();lastError={code:reason,at:lastFailedScanAt};}
   else {phase='WAITING';lastCycleCompletedAt=now();consecutiveFailures=0;}
   return !timedOut;
  }catch(error){
   phase='PAUSED';reason=['SIGNAL_LEASE_LOST','SIGNAL_CONFIGURATION_CHANGED','INVALID_SIGNAL_CONFIGURATION','UNSUPPORTED_SIGNAL_SCOPE'].includes(error.message)?error.message:'SIGNAL_STORAGE_OR_WORKER_FAILURE';
   consecutiveFailures++;lastFailedScanAt=now();lastError={code:reason,at:lastFailedScanAt};
   return false;
  }finally{running=false;if(wakeAtNext){wakeAtNext=false;schedule(0);}else{const base=config?.intervalMs||30000;
   // Exponential backoff after consecutive failed cycles (2x, 4x, 8x cap);
   // a completed cycle resets it. Manual wake()/reconfiguration stay immediate.
   schedule(consecutiveFailures>0?base*Math.min(8,2**consecutiveFailures):base);}}
 }
 return {
  status,tick,
  start(){if(closed||launched)return;launched=true;phase='STARTING';
   heartbeat=setIntervalImpl(()=>{if(epoch!==null){try{
    if(!store.renew(owner,epoch)){epoch=null;reason='SIGNAL_LEASE_LOST';}
    else {const config=store.settings();if(config.enabled)expire(config.revision);}
   }catch{epoch=null;reason='SIGNAL_STORAGE_OR_WORKER_FAILURE';}}},5000);heartbeat.unref?.();schedule(0);
  },
  wake(){if(timer!==null)clearTimeoutImpl(timer);timer=null;if(running||pending.size){wakeAtNext=true;return;}schedule(0);},
  stop(){if(!launched)return;launched=false;if(timer!==null)clearTimeoutImpl(timer);timer=null;clearIntervalImpl(heartbeat);heartbeat=null;phase='OFF';if(epoch!==null){try{store.release(owner,epoch);}catch{}epoch=null;}},
  async close(){closed=true;launched=false;if(timer!==null)clearTimeoutImpl(timer);clearIntervalImpl(heartbeat);phase='OFF';
   // Revoke writes immediately. Outstanding provider reads may settle later, but current() rejects them.
   if(epoch!==null)store.release(owner,epoch);epoch=null;
  }
 };
}
