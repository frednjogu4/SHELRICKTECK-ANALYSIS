import {join} from 'node:path';
import {createSniperSignalStore} from './lib/snipersignalstore.js';
import {createSniperSignalWorker,DEFAULT_SIGNAL_CONFIG} from './lib/snipersignalworker.js';
import {createCandleFetcher} from './lib/derivfeed.js';
import {timeframeSeconds} from './lib/signalcontract.js';

/** Node service lifecycle only. No dependency on broker sessions or execution adapters. */
export function createSniperSignalRuntime({env=process.env,root=process.cwd()}={}){
 const initiallyEnabled=String(env.AURUM_SIGNAL_SCANNER_ENABLED||'true').toLowerCase()!=='false';
 const store=createSniperSignalStore(env.AURUM_SIGNAL_DATABASE||join(root,'server','data','sniper-signals.sqlite'),
  {defaults:{...DEFAULT_SIGNAL_CONFIG,enabled:initiallyEnabled}});
 if(!initiallyEnabled&&store.settings().enabled){const {revision,...config}=store.settings();store.configure({...config,enabled:false});}
 // Dedicated uncached reads: UI TTL caches cannot turn a prior candle into a fresh one.
 const feed=createCandleFetcher({ttlOverrideMs:0,maxActive:2});
 const worker=createSniperSignalWorker({store,fetchHistory:async(symbol,timeframe,count)=>({
  candles:await feed.fetchCandles(symbol,timeframeSeconds(timeframe),count,0,{acrossClosures:true}),
  source:'Deriv public candles'})});
 return {store,worker,status:()=>worker.status(),start:()=>worker.start(),stop:()=>worker.stop(),async close(){await worker.close();store.close();}};
}
