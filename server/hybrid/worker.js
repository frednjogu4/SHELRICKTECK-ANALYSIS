import {setTimeout as delay} from 'node:timers/promises';
import {createCloudPool} from './database.js';
import {createCloudScanner,cloudScanScope} from './scanner.js';
import {createCandleFetcher} from '../lib/derivfeed.js';
import {SIGNAL_TIMEFRAMES} from '../lib/snipersignalstrategy.js';

if(process.env.SHELRICKTECK_RUNTIME!=='render-readonly'||!['staging','production'].includes(process.env.SHELRICKTECK_ENVIRONMENT)
 ||(process.env.SHELRICKTECK_ENVIRONMENT==='production'&&process.env.SHELRICKTECK_PRODUCTION_APPROVED!=='READ_ONLY_REVIEWED'))throw Error('WORKER_RUNTIME_NOT_APPROVED');
const pool=createCloudPool(),scope=cloudScanScope(process.env);
const version=await pool.query('SELECT version FROM shelrickteck_cloud.schema_version');
if(version.rows.length!==1||version.rows[0].version!==1){await pool.end();throw Error('CLOUD_SCHEMA_NOT_READY');}
const provider=createCandleFetcher({ttlOverrideMs:0,maxActive:2}),scanner=createCloudScanner({pool,scope,fetchHistory:async(symbol,timeframe,count)=>({source:'Deriv public candles',candles:await provider.fetchCandles(symbol,SIGNAL_TIMEFRAMES[timeframe],count,0,{acrossClosures:true})})});
let stopped=false;const controller=new AbortController();
const stop=()=>{stopped=true;controller.abort();const timer=setTimeout(()=>process.exit(1),15000);timer.unref();void scanner.close().catch(()=>{});};
process.once('SIGTERM',stop);process.once('SIGINT',stop);
console.log('SHELRICKTECK PostgreSQL fenced analytical worker started. Paper OFF/unavailable; no broker commands.');
try{while(!stopped){try{await scanner.tick();}catch{console.error('CLOUD_SCAN_CYCLE_UNAVAILABLE');}if(!stopped)await delay(15000,undefined,{signal:controller.signal}).catch(()=>{});}}
finally{await scanner.close().catch(()=>{});await pool.end();}
