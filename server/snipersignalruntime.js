import {join} from 'node:path';
import {createSniperSignalStore} from './lib/snipersignalstore.js';
import {createSniperSignalWorker} from './lib/snipersignalworker.js';
import {createCandleFetcher} from './lib/derivfeed.js';
import {timeframeSeconds} from './lib/signalcontract.js';
import {buildSignalCatalog,buildUniversalRegistry,resolveSignalProvider} from './lib/universalregistry.js';
import {createProviderAdapters,createProviderHealth,providerError} from './lib/marketproviders.js';
import {SIGNAL_TIMEFRAMES} from './lib/snipersignalstrategy.js';
import {buildMarketCoverage} from './lib/marketcoverage.js';

/** Node service lifecycle only. No dependency on broker sessions or execution adapters.
 *
 * Provider-aware fetching: each job resolves symbol -> provider (in the
 * universal preference order, restricted to providers configured on this
 * server that publish the timeframe) -> candles. If the preferred provider
 * fails, the next provider for that same symbol/timeframe is tried within
 * the same job; a failure in one provider never blocks other providers or
 * markets. Credentials stay on the server (env only, passed to adapters). */
export function createSniperSignalRuntime({env=process.env,root=process.cwd(),fetchImpl=globalThis.fetch,fetchCandlesByCode=null}={}){
 const initiallyEnabled=String(env.AURUM_SIGNAL_SCANNER_ENABLED||'true').toLowerCase()!=='false';
 const catalog=buildSignalCatalog({env});
 const health=createProviderHealth();
 // Dedicated uncached Deriv reads: UI TTL caches cannot turn a prior candle into a fresh one.
 const derivFeed=createCandleFetcher({ttlOverrideMs:0,maxActive:2});
 const adapters=createProviderAdapters({env,fetchImpl,fetchCandlesByCode:fetchCandlesByCode||derivFeed.fetchCandlesByCode});
 const catalogBySymbol=new Map(catalog.map(i=>[i.symbol,i]));
 const defaultSymbols=catalog.filter(i=>i.supported&&i.configured).map(i=>i.symbol);
 const defaults={enabled:initiallyEnabled,symbols:defaultSymbols,timeframes:Object.keys(SIGNAL_TIMEFRAMES),intervalMs:30000};
 const store=createSniperSignalStore(env.AURUM_SIGNAL_DATABASE||join(root,'server','data','sniper-signals.sqlite'),
  {defaults});
 if(!initiallyEnabled&&store.settings().enabled){const {revision,...config}=store.settings();store.configure({...config,enabled:false});}
 async function fetchProviderCandles(symbol,timeframe,count,resolved){
  const entry=catalogBySymbol.get(symbol);
  // Ordered candidates that publish this timeframe and are configured here
  // (catalogue order is already provider-preference order).
  const candidates=(entry?.providers||[])
   .filter(p=>p.timeframes.includes(timeframe)&&(p.configured||p.status==='LISTED'||p.status==='UNVERIFIED'));
  const ordered=[];
  const preferredFirst=resolved&&!resolved.unsupported?resolved.provider:null;
  const seen=new Set();
  const push=(pid,psym,etype)=>{
   if(!pid||seen.has(pid))return;seen.add(pid);
   const adapter=adapters[pid];if(!adapter||adapter.configured===false)return;
   ordered.push({provider:pid,providerSymbol:psym,endpointType:etype||null,adapter});
  };
  if(preferredFirst){
   const p=(entry.providers||[]).find(x=>x.provider===preferredFirst);
   push(preferredFirst,p?.providerSymbol||resolved.providerSymbol,resolved.endpointType);
  }
  for(const p of candidates)push(p.provider,p.providerSymbol||p.code,p.endpointType);
  if(!ordered.length){
   // Legacy/unknown shape: preserve the previous Deriv-only behaviour for
   // symbols the universal catalogue does not describe.
   const candles=await derivFeed.fetchCandles(symbol,timeframeSeconds(timeframe),count,0,{acrossClosures:true});
   return {candles,source:'Deriv public candles',provider:'deriv-public'};
  }
  let lastError=null;
  for(const cand of ordered){
   health.attempt(cand.provider,Date.now());
   try{
    const out=await cand.adapter.fetchCandles({providerSymbol:cand.providerSymbol,timeframe,count,signal:undefined,endpointType:cand.endpointType});
    health.success(cand.provider,Date.now());
    return {...out,provider:cand.provider,providerSymbol:cand.providerSymbol};
   }catch(error){
    const code=typeof error?.code==='string'?error.code:'PROVIDER_ERROR';
    health.failure(cand.provider,Date.now(),code);
    lastError=error;
    if(code==='TIMEFRAME_NOT_SUPPORTED')continue;
    // A failed provider never blocks the next provider for this job.
    continue;
   }
  }
  throw lastError||providerError('PROVIDER_ERROR',ordered[0]?.provider||null);
 }
 const worker=createSniperSignalWorker({store,catalog,fetchProviderCandles,
  onProviderHealth:(id,event,code,at)=>{/* worker-level stats are exposed via status(); runtime fetch health is tracked above */}});
 function coverage(){
  const registry=buildUniversalRegistry({env,providerHealth:health.snapshot()});
  return buildMarketCoverage({registry,jobs:worker.status().jobs,providerHealth:health.snapshot(),nowMs:Date.now()});
 }
 return {store,worker,catalog,adapters,providerHealth:()=>health.snapshot(),coverage,status:()=>worker.status(),start:()=>worker.start(),stop:()=>worker.stop(),async close(){await worker.close();store.close();}};
}
