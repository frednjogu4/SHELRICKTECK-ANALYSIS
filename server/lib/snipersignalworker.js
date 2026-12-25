import {randomUUID} from 'node:crypto';
import {INSTRUMENTS} from './symbols.js';
import {SIGNAL_TIMEFRAMES,evaluateSniperSignal,advanceSniperSignal,reversedBySignal} from './snipersignalstrategy.js';

export const SIGNAL_CATALOG=Object.freeze(INSTRUMENTS.map(i=>({symbol:i.s,name:i.n,supported:!!i.deriv,source:i.deriv?'Deriv public candles':null})));
export const DEFAULT_SIGNAL_CONFIG=Object.freeze({enabled:true,symbols:SIGNAL_CATALOG.filter(i=>i.supported).map(i=>i.symbol),timeframes:Object.keys(SIGNAL_TIMEFRAMES),intervalMs:30000});
export function validateSignalConfig(input,catalog=SIGNAL_CATALOG){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['enabled','symbols','timeframes','intervalMs'].includes(k))
  ||typeof input.enabled!=='boolean'||!Array.isArray(input.symbols)||!input.symbols.length||input.symbols.length>100
  ||!Array.isArray(input.timeframes)||!input.timeframes.length||input.timeframes.length>6
  ||!Number.isInteger(input.intervalMs)||input.intervalMs<10000||input.intervalMs>3600000)throw Error('INVALID_SIGNAL_CONFIGURATION');
 const symbols=[...new Set(input.symbols)],timeframes=[...new Set(input.timeframes)];
 if(symbols.some(s=>!catalog.some(i=>i.symbol===s&&i.supported))||timeframes.some(t=>!Object.hasOwn(SIGNAL_TIMEFRAMES,t)))throw Error('UNSUPPORTED_SIGNAL_SCOPE');
 return {enabled:input.enabled,symbols,timeframes,intervalMs:input.intervalMs};
}
/** Two bounded read-only worker lanes, independent of browser lifetime.
 * Durable fencing at every commit; no broker, credentials or execution callbacks.
 */
export function createSniperSignalWorker({store,fetchHistory,catalog=SIGNAL_CATALOG,now=Date.now,
 timeoutMs=12000,setTimeoutImpl=setTimeout,clearTimeoutImpl=clearTimeout,setIntervalImpl=setInterval,clearIntervalImpl=clearInterval}={}) {
 const owner=randomUUID();let epoch=null,launched=false,closed=false,running=false,timer=null,heartbeat=null;
 let phase='OFF',reason=null,lastCycleCompletedAt=null,cycle=0,previousClock=now(),wakeAtNext=false;const pending=new Set();
 // Counted since this process started (not persisted): repeat detections the store refused, and reads without usable data.
 const counters={startedAt:now(),duplicatesPrevented:0,unavailableReads:0,lastSignalCreatedAt:null};
 const status=()=>({mode:'SIGNALS_ONLY',executionEnabled:false,phase,reason,running,inFlight:pending.size,cycle,lastCycleCompletedAt,
  config:store.settings(),catalog,timeframes:SIGNAL_TIMEFRAMES,jobs:store.diagnostics(),counters:{...counters}});
 const schedule=delay=>{if(!launched||closed||timer!==null||running||pending.size)return;timer=setTimeoutImpl(()=>{timer=null;void tick();},delay);timer?.unref?.();};
 const configValue=()=>{const {revision,...value}=store.settings();return {revision,...validateSignalConfig(value,catalog)};};
 const current=revision=>!closed&&epoch!==null&&store.settings().revision===revision&&store.settings().enabled;
 async function read(symbol,timeframe){
  let deadline;
  const request=Promise.resolve().then(()=>fetchHistory(symbol,timeframe,260));pending.add(request);
  request.finally(()=>{pending.delete(request);if(!running&&!closed){const d=wakeAtNext?0:store.settings().intervalMs;wakeAtNext=false;schedule(d);}}).catch(()=>{});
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
   const jobs=config.symbols.flatMap(symbol=>config.timeframes.map(timeframe=>({symbol,timeframe})));let cursor=0;
   await Promise.all(Array.from({length:Math.min(2,jobs.length)},async()=>{
    while(current(revision)&&!timedOut&&cursor<jobs.length){
     const {symbol,timeframe}=jobs[cursor++];let checked;
     try{
      const history=await read(symbol,timeframe);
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
     const committed=store.commit({owner,epoch,revision,updates,signal:checked.signal||null,
      job:{symbol,timeframe,checkedAt:now(),code:checked.code,source:checked.ok?SIGNAL_CATALOG.find(i=>i.symbol===symbol)?.source||'Configured read-only provider':null,
       candleCloseAt:checked.closeAt||null,available:checked.ok===true}});
     if(checked.signal){if(committed&&committed.created)counters.lastSignalCreatedAt=now();else counters.duplicatesPrevented++;}
     if(!checked.ok)counters.unavailableReads++;
    }
   }));
   if(!current(revision)){phase='RECONFIGURED';return false;}
   if(timedOut){phase='DRAINING';reason='PROVIDER_TIMEOUT_NO_OVERLAPPING_RETRY';}
   else {phase='WAITING';lastCycleCompletedAt=now();}
   return !timedOut;
  }catch(error){
   phase='PAUSED';reason=['SIGNAL_LEASE_LOST','SIGNAL_CONFIGURATION_CHANGED','INVALID_SIGNAL_CONFIGURATION','UNSUPPORTED_SIGNAL_SCOPE'].includes(error.message)?error.message:'SIGNAL_STORAGE_OR_WORKER_FAILURE';
   return false;
  }finally{running=false;if(wakeAtNext){wakeAtNext=false;schedule(0);}else schedule(config?.intervalMs||30000);}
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
