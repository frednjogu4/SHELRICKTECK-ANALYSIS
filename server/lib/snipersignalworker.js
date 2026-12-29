import {randomUUID} from 'node:crypto';
import {SIGNAL_TIMEFRAMES,evaluateSniperSignal,advanceSniperSignal,reversedBySignal,validatedSignalCandles} from './snipersignalstrategy.js';
import {evaluateTrendSignal,validateTrendConfig,TREND_DEFAULT_CONFIG,TREND_TIMEFRAMES,higherTimeframes,TREND_STRATEGY} from './trendengine.js';
import {canonicalTimeframe,signalResultClassification} from './signalcontract.js';
import {buildSignalCatalog,resolveSignalProvider} from './universalregistry.js';

/* Provider-aware signal catalogue. `supported` previously meant only
 * "has a Deriv code" (`supported: !!i.deriv`), which silently excluded the
 * index CFDs (US30, NAS100, SPX500, US100, GER40), oil and stocks. Support
 * is now provider-specific: an instrument is supported when it has at least
 * one exact provider mapping (Deriv, Yahoo, Twelve Data, Finnhub or Alpha
 * Vantage — see lib/universalregistry.js). Deriv restrictions themselves are
 * unchanged: instruments without a Deriv code are never sent to Deriv; each
 * job resolves symbol -> provider -> supported timeframe -> candles. */
export const SIGNAL_CATALOG=buildSignalCatalog();
export const DEFAULT_SIGNAL_CONFIG=Object.freeze({enabled:true,symbols:SIGNAL_CATALOG.filter(i=>i.supported&&i.configured).map(i=>i.symbol),timeframes:Object.keys(SIGNAL_TIMEFRAMES),intervalMs:30000,trend:TREND_DEFAULT_CONFIG});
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
/** Bounded read-only worker lanes, independent of browser lifetime.
 * Durable fencing at every commit; no broker, credentials or execution callbacks.
 * Jobs are provider-aware: a bounded overall lane pool plus a per-provider
 * concurrency gate, and a provider timeout only stalls that provider's
 * remaining jobs this cycle — jobs for other providers/markets continue
 * independently and every job records a standardised result (§6 vocabulary). */
export function createSniperSignalWorker({store,fetchHistory,fetchProviderCandles=null,catalog=SIGNAL_CATALOG,now=Date.now,
 timeoutMs=12000,concurrency=2,providerConcurrency={},onProviderHealth=null,
 setTimeoutImpl=setTimeout,clearTimeoutImpl=clearTimeout,setIntervalImpl=setInterval,clearIntervalImpl=clearInterval}={}) {
 const owner=randomUUID();let epoch=null,launched=false,closed=false,running=false,timer=null,heartbeat=null;
 let phase='OFF',reason=null,lastCycleCompletedAt=null,cycle=0,previousClock=now(),wakeAtNext=false;const pending=new Set();
 let consecutiveFailures=0,lastFailedScanAt=null,lastError=null,nextScanAt=null;
 const counters={startedAt:now(),duplicatesPrevented:0,unavailableReads:0,unsupportedReads:0,lastSignalCreatedAt:null,trendSignalsCreated:0,trendErrors:0};
 const catalogBySymbol=new Map(catalog.map(i=>[i.symbol,i]));
 const laneLimit=Number.isInteger(concurrency)&&concurrency>=1?concurrency:2;
 const providerLimit=id=>{const v=providerConcurrency[id]??providerConcurrency.default;return Number.isInteger(v)&&v>=1?v:2;};
 const providerGates=new Map();
 const providerStats=new Map();
 const recordProvider=(id,ok,code=null)=>{
  if(!providerStats.has(id))providerStats.set(id,{requests:0,successes:0,failures:0,consecutiveFailures:0,lastAttemptAt:null,lastSuccessAt:null,lastError:null,lastErrorAt:null});
  const s=providerStats.get(id);s.requests++;
  if(ok){s.successes++;s.consecutiveFailures=0;s.lastSuccessAt=now();}
  else{s.failures++;s.consecutiveFailures++;s.lastError=code||'PROVIDER_ERROR';s.lastErrorAt=now();}
  try{onProviderHealth?.(id,ok?'success':'failure',code,now());}catch{}
 };
 async function withProviderSlot(id,fn){
  if(!providerGates.has(id))providerGates.set(id,{active:0,waiters:[]});
  const gate=providerGates.get(id),limit=providerLimit(id);
  while(gate.active>=limit)await new Promise(r=>gate.waiters.push(r));
  gate.active++;
  try{return await fn();}
  finally{gate.active--;gate.waiters.shift()?.();}
 }
 const status=()=>{const config=store.settings(),jobs=store.diagnostics();
  const byClassification={};for(const j of jobs){const c=j.classification||signalResultClassification({ok:j.available===true,code:j.code});byClassification[c]=(byClassification[c]||0)+1;}
  return {mode:'SIGNALS_ONLY',executionEnabled:false,phase,reason,running,scanActive:running,inFlight:pending.size,cycle,
   enabled:config.enabled,lastCycleCompletedAt,lastSuccessfulScanAt:lastCycleCompletedAt,lastFailedScanAt,lastError,
   nextScanAt:timer!==null?nextScanAt:null,consecutiveFailures,
   providerStatus:{jobs:jobs.length,availableJobs:jobs.filter(j=>j.available===true).length,
    lastCheckedAt:jobs.reduce((m,j)=>Math.max(m,Number(j.checkedAt)||0),0)||null,unavailableReads:counters.unavailableReads,
    byClassification,providers:Object.fromEntries([...providerStats.entries()].map(([k,v])=>[k,{...v}]))},
   providers:Object.fromEntries([...providerStats.entries()].map(([k,v])=>[k,{...v}])),
   config,catalog,timeframes:SIGNAL_TIMEFRAMES,jobs,counters:{...counters}};};
 const schedule=delay=>{if(!launched||closed||timer!==null||running||pending.size)return;nextScanAt=now()+delay;timer=setTimeoutImpl(()=>{timer=null;nextScanAt=null;void tick();},delay);timer?.unref?.();};
 const configValue=()=>{const {revision,...value}=store.settings();return {revision,...validateSignalConfig(value,catalog)};};
 const current=revision=>!closed&&epoch!==null&&store.settings().revision===revision&&store.settings().enabled;
 async function read(symbol,timeframe,resolved){
  const providerId=resolved?.provider||'configured';
  return withProviderSlot(providerId,async()=>{
   let deadline,settled=false;
   const request=Promise.resolve().then(()=>fetchProviderCandles?fetchProviderCandles(symbol,timeframe,260,resolved):fetchHistory(symbol,timeframe,260,resolved));
   pending.add(request);
   request.finally(()=>{pending.delete(request);if(!running&&!closed){const base=store.settings().intervalMs;const d=wakeAtNext?0:(consecutiveFailures>0?base*Math.min(8,2**consecutiveFailures):base);wakeAtNext=false;schedule(d);}}).catch(()=>{});
   try{
    const out=await Promise.race([request,new Promise((_,reject)=>{deadline=setTimeoutImpl(()=>reject(Error('SIGNAL_READ_TIMEOUT')),timeoutMs);})]);
    if(!settled){settled=true;recordProvider(providerId,true);}
    return out;
   }catch(error){
    if(!settled){settled=true;recordProvider(providerId,false,error.message==='SIGNAL_READ_TIMEOUT'?'PROVIDER_TIMEOUT':(typeof error?.code==='string'?error.code:'PROVIDER_UNAVAILABLE'));}
    throw error;
   }finally{if(deadline!==undefined)clearTimeoutImpl(deadline);}
  });
 }
 const expire=revision=>{
  const at=now(),updates=store.open().filter(s=>s.expiresAt<=at).map(s=>({...s,status:'EXPIRED',reason:'LIFETIME_ENDED_NO_TRADE_OUTCOME_INFERRED'}));
  if(updates.length)store.commit({owner,epoch,revision,updates});
 };
 async function tick(){
  if(closed||running||pending.size)return false;
  running=true;reason=null;let revision,config;
  const timedOutProviders=new Set();let anyOk=false;
  try{
   const at=now();if(at<previousClock){phase='CLOCK_UNSAFE';reason='CLOCK_MOVED_BACKWARDS';return false;}previousClock=at;
   config=configValue();revision=config.revision;
   if(!config.enabled){phase='OFF';return false;}
   epoch=store.acquire(owner);if(epoch===null){phase='STANDBY';reason='ANOTHER_WORKER_OWNS_LEASE';return false;}
   phase='SCANNING';cycle++;
   expire(revision);
   const cycleCache=new Map();
   const jobs=config.symbols.flatMap(symbol=>config.timeframes.map(timeframe=>({symbol,timeframe})));let cursor=0;
   const makeJob=(symbol,timeframe,checked,history,resolved,entry)=>{
    const classification=signalResultClassification({signal:typeof checked.signal==='string'?checked.signal:null,side:checked.side||checked.signal?.side||checked.direction||checked.signal?.direction||null,ok:checked.ok,code:checked.code});
    const lastCandle=checked.closed&&checked.closed.length?checked.closed.at(-1):(Array.isArray(history?.candles)&&history.candles.length?history.candles.at(-1):null);
    const checkedAt=now();
    return {symbol,timeframe,checkedAt,analysisTimestamp:checkedAt,code:checked.code,classification,result:classification,reason:checked.code,
     assetClass:entry?.assetClass||null,category:entry?.category||null,exchange:entry?.exchange||resolved?.exchange||null,
     provider:resolved?.unsupported?null:(resolved?.provider||history?.provider||null),
     providerSymbol:resolved?.unsupported?null:(resolved?.providerSymbol||null),
     source:checked.ok?(history?.source||resolved?.source||entry?.source||'Configured read-only provider'):null,
     candleCloseAt:checked.closeAt||null,lastCandleTimestamp:checked.closeAt||null,lastCandleTime:lastCandle?Number(lastCandle.time)||null:null,
     candleCount:Array.isArray(checked.closed)?checked.closed.length:(Array.isArray(history?.candles)?history.candles.length:0),
     dataQuality:{status:checked.ok?'VALID':classification==='STALE_DATA'?'STALE':classification==='UNSUPPORTED'?'UNSUPPORTED':'UNAVAILABLE',
      candleCount:Array.isArray(checked.closed)?checked.closed.length:(Array.isArray(history?.candles)?history.candles.length:0),
      lastCandleTimestamp:checked.closeAt||null},
     indicators:checked.signal?.evidence?.readings||checked.readings||null,
     available:checked.ok===true};
   };
   await Promise.all(Array.from({length:Math.min(laneLimit,jobs.length)},async()=>{
    while(current(revision)&&cursor<jobs.length){
     const {symbol,timeframe}=jobs[cursor++];let checked,history=null;
     const entry=catalogBySymbol.get(symbol);
     const resolved=resolveSignalProvider(entry,timeframe);
     if(resolved.unsupported){
      checked={ok:false,code:resolved.code};
      if(!current(revision))return;
      const job=makeJob(symbol,timeframe,checked,null,resolved,entry);
      store.commit({owner,epoch,revision,updates:[],job});
      cycleCache.set(symbol+'|'+timeframe,{historyCandles:null,source:null,checked,job});
      counters.unsupportedReads++;counters.unavailableReads++;
      continue;
     }
     if(timedOutProviders.has(resolved.provider)){
      checked={ok:false,code:'PROVIDER_TIMEOUT'};
      if(!current(revision))return;
      const job=makeJob(symbol,timeframe,checked,null,resolved,entry);
      job.reason='PROVIDER_TIMEOUT_EARLIER_THIS_CYCLE';
      store.commit({owner,epoch,revision,updates:[],job});
      cycleCache.set(symbol+'|'+timeframe,{historyCandles:null,source:null,checked,job});
      counters.unavailableReads++;
      continue;
     }
     try{
      history=await read(symbol,timeframe,resolved);
      if(!current(revision))return;
      checked=evaluateSniperSignal({symbol,timeframe,candles:history?.candles,source:history?.source,now:now(),alignment:resolved.alignment||'utc'});
      if(checked.ok)anyOk=true;
     }catch(error){
      if(error.message==='SIGNAL_READ_TIMEOUT')timedOutProviders.add(resolved.provider);
      const code=error.message==='SIGNAL_READ_TIMEOUT'?'PROVIDER_TIMEOUT':(typeof error?.code==='string'&&error.code?error.code:'PROVIDER_UNAVAILABLE');
      checked={ok:false,code};
     }
     if(!current(revision))return;
     const updates=checked.ok?store.open(symbol,timeframe).map(s=>{const patch=advanceSniperSignal(s,checked.closed,now());return patch?{...s,...patch}:null;}).filter(Boolean):[];
     if(checked.ok&&checked.signal){
      // Judge reversals on the state after this candle: a stop or target reached first keeps its own outcome.
      const touched=new Map(updates.map(u=>[u.id,u]));
      for(const r of reversedBySignal(store.open(symbol,timeframe).map(s=>touched.get(s.id)||s),checked.signal,now()))touched.set(r.id,{...r,lastEvaluatedAt:checked.closeAt});
      updates.splice(0,updates.length,...touched.values());
     }
     const job=makeJob(symbol,timeframe,checked,history,resolved,entry);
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
         const entry=catalogBySymbol.get(symbol);
         const run=()=>evaluateTrendSignal({symbol,timeframe:sigTf,candles:base.historyCandles,source:base.source,now:now(),config:tcfg,htfCandles,spread:null,lastSignalCloseAt:lastTrend||null});
         let evald=run();
         const missing=htfNeeded.filter(tf=>!Object.hasOwn(htfCandles,tf));
         const baseResolved=resolveSignalProvider(entry,sigTf);
         if(evald.decision&&evald.decision.crossover&&missing.length&&!baseResolved.unsupported&&!timedOutProviders.has(baseResolved.provider)){
          for(const tf of missing){
           if(!current(revision))break;
           try{const htfResolved=resolveSignalProvider(entry,tf);if(htfResolved.unsupported){continue;}
            if(timedOutProviders.has(htfResolved.provider))break;
            const hist=await read(symbol,tf,htfResolved);if(!current(revision))break;
            const vc=validatedSignalCandles(symbol,tf,hist?.candles,now(),TREND_TIMEFRAMES,htfResolved.alignment||'utc');
            if(vc.ok){htfCandles[tf]=vc.closed;const prev=cycleCache.get(symbol+'|'+tf);cycleCache.set(symbol+'|'+tf,{historyCandles:hist?.candles??null,source:hist?.source??null,checked:vc,job:prev?prev.job:null});}
           }catch(error){if(error.message==='SIGNAL_READ_TIMEOUT'){const r=resolveSignalProvider(entry,tf);if(!r.unsupported)timedOutProviders.add(r.provider);break;}}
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
   if(timedOutProviders.size&&!anyOk){phase='DRAINING';reason='PROVIDER_TIMEOUT_NO_OVERLAPPING_RETRY';consecutiveFailures++;lastFailedScanAt=now();lastError={code:reason,at:lastFailedScanAt};return false;}
   if(timedOutProviders.size){phase='WAITING';reason='PROVIDER_TIMEOUT_PARTIAL:'+[...timedOutProviders].sort().join(',');lastCycleCompletedAt=now();consecutiveFailures=0;return true;}
   phase='WAITING';lastCycleCompletedAt=now();consecutiveFailures=0;
   return true;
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
