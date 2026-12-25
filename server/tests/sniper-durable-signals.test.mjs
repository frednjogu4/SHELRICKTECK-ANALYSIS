import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createSniperSignalStore} from '../lib/snipersignalstore.js';
import {createSniperSignalWorker,validateSignalConfig} from '../lib/snipersignalworker.js';
import {evaluateSniperSignal,advanceSniperSignal,SIGNAL_TIMEFRAMES} from '../lib/snipersignalstrategy.js';
import {createApp,configFromEnv} from '../app.js';
import {createStore} from '../lib/store.js';
import {spawnSync} from 'node:child_process';
import {consumeSignalEvents} from '../../src/snipersignalstream.js';
const NOW=1800000030000;
const SOURCE='SYNTHETIC ACCEPTANCE FIXTURE — NOT LIVE';
const catalog=['EUR/USD','GBP/USD'].map(symbol=>({symbol,supported:true,source:SOURCE}));
const defaults={enabled:true,symbols:catalog.map(c=>c.symbol),timeframes:['M1','M5'],intervalMs:10000};
function candles(timeframe='M1',now=NOW,side='BUY'){
 const step=SIGNAL_TIMEFRAMES[timeframe],end=Math.floor(now/1000/step)*step,sign=side==='BUY'?1:-1;
 return Array.from({length:260},(_,i)=>{const p=(side==='BUY'?100:250)+sign*(i*.1+i*i*.001+Math.sin(i/4)*.01);return {time:end-(259-i)*step,open:p-sign*.04,high:p+.08,low:p-.08,close:p+sign*.04,volume:0};});
}
const evaluate=(more={})=>evaluateSniperSignal({symbol:'EUR/USD',timeframe:'M1',candles:candles(),source:SOURCE,now:NOW,...more});
function fixture({fetchHistory,settings=defaults,workerOptions={}}={}){
 const dir=mkdtempSync(join(tmpdir(),'sniper-signals-test-')),path=join(dir,'private.sqlite');let clock=NOW;
 const store=createSniperSignalStore(path,{defaults:settings,now:()=>clock});
 const calls=[];const worker=createSniperSignalWorker({...workerOptions,store,catalog,now:()=>clock,fetchHistory:fetchHistory||(async(symbol,tf)=>{calls.push([symbol,tf]);return {candles:candles(tf,clock),source:SOURCE};})});
 return {dir,path,store,worker,calls,setTime:v=>clock=v,close:async()=>{await worker.close();store.close();rmSync(dir,{recursive:true,force:true});}};
}
for(const side of ['BUY','SELL'])for(const timeframe of Object.keys(SIGNAL_TIMEFRAMES))test('real strategy on synthetic '+side+' '+timeframe+' closed breakout, projected RR >=2, no execution',()=>{
 const r=evaluate({timeframe,candles:candles(timeframe,NOW,side)});assert.equal(r.code,'VALID_SETUP');assert.equal(r.signal.side,side);assert.ok(r.signal.rr>=2);assert.equal(r.signal.mode,'SIGNALS_ONLY');assert.equal(r.signal.executionEligible,false);assert.ok(r.signal.candleCloseAt<=NOW);assert.match(r.signal.evidence.targets,/MODEL_PROJECTION/);
});
for(const [name,change]of [
 ['stale',rows=>rows.map(c=>({...c,time:c.time-3600}))],
 ['future',rows=>rows.map((c,i)=>i===259?{...c,time:c.time+60}:c)],
 ['duplicate timestamp',rows=>rows.map((c,i)=>i===5?{...c,time:rows[4].time}:c)],
 ['invalid OHLC',rows=>rows.map((c,i)=>i===5?{...c,high:0}:c)],
 ['missing OHLC',rows=>rows.map((c,i)=>i===5?{...c,close:null}:c)],
 ['unaligned timestamps',rows=>rows.map(c=>({...c,time:c.time+1}))],
 ['too short',rows=>rows.slice(-30)],
])test(name+' never produces a signal',()=>{const r=evaluate({candles:change(candles())});assert.equal(r.ok,false);assert.equal(r.signal,undefined);});
test('consolidation/no breakout is WAIT/no persisted synthetic replacement',()=>{
 const rows=candles().map(c=>({...c,open:100,high:101,low:99,close:100}));const r=evaluate({candles:rows});assert.equal(r.code,'NO_SETUP');assert.equal(r.signal,null);
});
test('missing provenance fails closed',()=>assert.equal(evaluate({source:''}).code,'SOURCE_UNAVAILABLE'));
test('ambiguous same-bar stop and target is never called a fill or profit',()=>{
 const s=evaluate().signal,step=60000;
 const update=advanceSniperSignal(s,[{time:s.candleCloseAt/1000,low:s.stop_loss-1,high:s.tp2+1}],NOW+step);
 assert.equal(update.status,'AMBIGUOUS');assert.match(update.reason,/SAME_BAR/);
});
test('history gap is unverifiable, not an inferred target outcome',()=>{
 const s=evaluate().signal;assert.equal(advanceSniperSignal(s,[{time:s.candleCloseAt/1000+60,low:s.entry,high:s.tp2}],NOW+120000).status,'UNVERIFIABLE');
});
test('TP1 and then TP2 are reference observations, not broker fills',()=>{
 const s=evaluate().signal;
 const first=advanceSniperSignal(s,[{time:s.candleCloseAt/1000,low:s.entry,high:s.tp1}],NOW+60000);assert.equal(first.status,'TP1_OBSERVED');
 const second=advanceSniperSignal({...s,...first},[{time:s.candleCloseAt/1000+60,low:s.entry,high:s.tp2}],NOW+120000);assert.equal(second.status,'TP2_OBSERVED');assert.match(second.reason,/NOT_A_FILL/);
});
test('activation: disabled config keeps worker OFF; enabling + wake() starts real cycles (no duplicate start)',async()=>{
 const f=fixture({settings:{enabled:false,symbols:catalog.map(c=>c.symbol),timeframes:['M1'],intervalMs:10000}});
 try{
  assert.equal(await f.worker.tick(),false);assert.equal(f.worker.status().phase,'OFF');assert.equal(f.calls.length,0,'no reads while OFF');
  const {revision,...cfg}=f.store.settings();const saved=f.store.configure({...cfg,enabled:true,intervalMs:10000},revision);f.worker.wake();
  assert.equal(await f.worker.tick(),true,'first enabled cycle runs');
  const st=f.worker.status();assert.equal(st.config.enabled,true);assert.ok(['WAITING','SCANNING'].includes(st.phase),'phase '+st.phase);assert.ok(Number.isFinite(st.lastCycleCompletedAt));
  assert.ok(f.calls.length>0,'provider reads happened after activation');
  f.worker.start();f.worker.start();assert.equal(await f.worker.tick(),true,'repeat start() calls do not break or duplicate the worker');
 }finally{await f.close();}
});
test('worker scans every enabled pair, continues after signals, deduplicates and preserves simultaneous signals',async()=>{
 const f=fixture();try{
  assert.equal(await f.worker.tick(),true);assert.equal(f.calls.length,4);assert.equal(f.store.history().length,4);
  await f.worker.tick();assert.equal(f.calls.length,8);assert.equal(f.store.history().length,4);
  f.setTime(NOW+60000);await f.worker.tick();assert.equal(f.calls.length,12);assert.ok(f.store.history().length>4);
  assert.equal(f.worker.status().mode,'SIGNALS_ONLY');assert.equal(f.worker.status().phase,'WAITING');
 }finally{await f.close();}
});
test('history and exact event cursors survive database close/reopen, without dropping prior signals',async()=>{
 const f=fixture();try{await f.worker.tick();const old=f.store.snapshot();await f.worker.close();f.store.close();
  const reopened=createSniperSignalStore(f.path,{defaults});assert.deepEqual(reopened.snapshot(),old);assert.equal(reopened.events(0).length,old.cursor);reopened.close();
 }finally{rmSync(f.dir,{recursive:true,force:true});}
});
test('SQLite leases fence simultaneous processes/connections, expired workers and stale configuration',async()=>{
 const f=fixture();const other=createSniperSignalStore(f.path,{defaults,now:()=>NOW+30000});try{
  const epoch=f.store.acquire('old-owner');assert.equal(f.store.acquire('different-owner'),null);
  const newer=other.acquire('new-owner');assert.ok(newer>epoch);
  assert.throws(()=>f.store.commit({owner:'old-owner',epoch,revision:1,signal:evaluate().signal}),/LEASE_LOST/);
  assert.equal(f.store.history().length,0);
  const saved=other.configure({...defaults,timeframes:['M5']});
  assert.throws(()=>other.commit({owner:'new-owner',epoch:newer,revision:1,signal:evaluate().signal}),/CONFIGURATION_CHANGED/);
  assert.throws(()=>other.configure(defaults,saved.revision-1),/CONFIGURATION_CONFLICT/);
 }finally{other.close();await f.close();}
});
test('transaction rollback cannot publish events without matching durable signals',async()=>{
 const f=fixture();try{const epoch=f.store.acquire('owner');
  assert.throws(()=>f.store.commit({owner:'owner',epoch,revision:1,signal:{...evaluate().signal,entry:1n}}));
  assert.equal(f.store.history().length,0);assert.equal(f.store.watermark(),0);
 }finally{await f.close();}
});
test('provider disconnection is explicit, scanning recovers without fabricating signals',async()=>{
 let down=true;const f=fixture({fetchHistory:async(_s,tf)=>{if(down)throw Error('SYNTHETIC private error detail');return {candles:candles(tf),source:SOURCE};}});
 try{await f.worker.tick();assert.equal(f.store.history().length,0);assert.ok(f.store.diagnostics().every(j=>j.code==='PROVIDER_UNAVAILABLE'));assert.doesNotMatch(JSON.stringify(f.worker.status()),/private error/);
  down=false;await f.worker.tick();assert.equal(f.store.history().length,4);
 }finally{await f.close();}
});
test('configuration change while provider is disconnected/in flight fences late publication',async()=>{
 let resolve;const f=fixture({settings:{...defaults,symbols:['EUR/USD'],timeframes:['M1']},fetchHistory:()=>new Promise(r=>resolve=r)});
 try{const run=f.worker.tick();while(!resolve)await Promise.resolve();f.store.configure({...defaults,enabled:false});resolve({candles:candles(),source:SOURCE});await run;assert.equal(f.store.history().length,0);assert.equal(f.store.events(0).length,1);
 }finally{await f.close();}
});
test('malformed or unsupported scope and execution options cannot enter scanner configuration',()=>{
 for(const change of [{symbols:['US30']},{timeframes:['H2']},{intervalMs:1},{enabled:'true'},{executionEnabled:true},{symbols:[]}])assert.throws(()=>validateSignalConfig({...defaults,...change},catalog));
});
test('corrupt persistent database is retained, never reset to empty',()=>{
 const dir=mkdtempSync(join(tmpdir(),'sniper-corrupt-test-')),path=join(dir,'signals.sqlite'),original=Buffer.from('SYNTHETIC CORRUPT DATABASE');writeFileSync(path,original);
 try{assert.throws(()=>createSniperSignalStore(path,{defaults}));assert.deepEqual(readFileSync(path),original);}finally{rmSync(dir,{recursive:true,force:true});}
});
test('authenticated APIs, multi-signal snapshot, paginated history, durable SSE replay and revocation',async()=>{
 const f=fixture(),token='synthetic-local-test-token';const config={...configFromEnv({}),localApiToken:token};
 const app=createApp({store:createStore(join(f.dir,'legacy.json')),config,signalService:f});
 const server=await new Promise(r=>{const s=app.listen(0,'127.0.0.1',()=>r(s));});const base='http://127.0.0.1:'+server.address().port;
 const req=(path,options={})=>fetch(base+'/api/sniper/signals'+path,{...options,headers:{'x-aurum-local-api-token':token,...options.headers}});
 const abort=new AbortController();let stream;
 try{
  assert.equal((await fetch(base+'/api/sniper/signals/snapshot')).status,401);
  assert.equal((await req('/snapshot',{headers:{origin:'https://untrusted.invalid'}})).status,403);
  await f.worker.tick();const snapshot=await (await req('/snapshot')).json();assert.equal(snapshot.signals.length,4);assert.equal(snapshot.mode,'SIGNALS_ONLY');
  const page=await(await req('/history?limit=2')).json();assert.equal(page.signals.length,2);assert.ok(page.nextBefore);assert.equal((await(await req('/history?before='+page.nextBefore+'&limit=2')).json()).signals.length,2);
  assert.equal((await req('/history?limit=501')).status,400);assert.equal((await req('/events?after=nan')).status,400);
  const response=await req('/events?after=0',{signal:abort.signal});const received=[];
  stream=consumeSignalEvents(response,event=>{if(event.seq!==null)received.push(event);if(received.length===4)abort.abort();},{signal:abort.signal});
  await stream;assert.equal(received.length,4);assert.deepEqual(received.map(e=>e.seq),[1,2,3,4]);
  const headers={'content-type':'application/json','if-match':'1'};
  const saved=await req('/config',{method:'POST',headers,body:JSON.stringify({...defaults,enabled:false})});assert.equal(saved.status,200);
  assert.equal((await req('/config',{method:'POST',headers,body:JSON.stringify(defaults)})).status,409);
  assert.equal((await req('/config',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(defaults)})).status,428);
  const rev=(await(await req('/status')).json()).config.revision;
  assert.equal((await req('/config',{method:'POST',headers:{...headers,'if-match':String(rev)},body:JSON.stringify({...defaults,execute:true})})).status,400);
  assert.equal((await req('/history')).status,200,'pause does not erase history');
 }finally{abort.abort();await stream?.catch(()=>{});server.closeAllConnections();await new Promise(r=>server.close(r));await f.close();}
});
test('automatic backend timer cycles continue without any browser or per-signal start action',async()=>{
 let seq=0;const timers=new Map();const f=fixture({workerOptions:{setTimeoutImpl:(fn,ms)=>{timers.set(++seq,{fn,ms});return seq;},clearTimeoutImpl:id=>timers.delete(id)}});
 const advance=async ms=>{const entry=[...timers].find(([,v])=>v.ms===ms);assert.ok(entry);timers.delete(entry[0]);entry[1].fn();for(let i=0;i<300;i++)await Promise.resolve();};
 try{f.worker.start();await advance(0);assert.equal(f.store.history().length,4);assert.equal(f.calls.length,4);await advance(10000);assert.equal(f.calls.length,8);assert.equal(f.store.history().length,4);assert.equal(f.worker.status().phase,'WAITING');}finally{await f.close();}
});
test('hung reads time out, retain their two slots, and cannot multiply requests or publish late signals',async()=>{
 let seq=0;const timers=new Map(),resolvers=[];let calls=0;
 const f=fixture({fetchHistory:()=>{calls++;return new Promise(r=>resolvers.push(r));},workerOptions:{setTimeoutImpl:(fn,ms)=>{timers.set(++seq,{fn,ms});return seq;},clearTimeoutImpl:id=>timers.delete(id)}});
 try{const run=f.worker.tick();for(let i=0;i<50;i++)await Promise.resolve();assert.equal(calls,2);
  for(const [,timer]of [...timers])if(timer.ms===12000)timer.fn();await run;
  assert.equal(f.worker.status().phase,'DRAINING');assert.equal(f.worker.status().inFlight,2);assert.equal(await f.worker.tick(),false);assert.equal(calls,2);
  resolvers.forEach(r=>r({candles:candles(),source:SOURCE}));for(let i=0;i<50;i++)await Promise.resolve();assert.equal(f.store.history().length,0);assert.equal(f.worker.status().inFlight,0);
 }finally{await f.close();}
});
test('storage failure pauses publication without leaking details or reporting synthetic success',async()=>{
 const f=fixture(),commit=f.store.commit;try{f.store.commit=()=>{throw Error('SYNTHETIC private filesystem error');};await f.worker.tick();assert.equal(f.worker.status().phase,'PAUSED');assert.equal(f.store.history().length,0);assert.equal(f.store.watermark(),0);assert.doesNotMatch(JSON.stringify(f.worker.status()),/private filesystem/);}finally{f.store.commit=commit;await f.close();}
});
test('an abrupt writer process exit is recovered through lease takeover without replay duplicates',async()=>{
 const f=fixture();try{await f.worker.close();f.store.close();
  const storeUrl=new URL('../lib/snipersignalstore.js',import.meta.url).href;
  const signal=evaluate().signal;
  const child=spawnSync(process.execPath,['--input-type=module','-e',`import {createSniperSignalStore} from ${JSON.stringify(storeUrl)};const store=createSniperSignalStore(process.argv[1],{defaults:${JSON.stringify(defaults)},now:()=>${NOW}});const epoch=store.acquire('synthetic-crashed-owner');store.commit({owner:'synthetic-crashed-owner',epoch,revision:1,signal:${JSON.stringify(signal)}});process.exit(0);`,f.path],{encoding:'utf8'});
  assert.equal(child.status,0,child.stderr);
  const reopened=createSniperSignalStore(f.path,{defaults,now:()=>NOW+30000});try{const epoch=reopened.acquire('synthetic-recovery');assert.ok(epoch);reopened.commit({owner:'synthetic-recovery',epoch,revision:1,signal});assert.equal(reopened.history().length,1);assert.equal(reopened.events(0).length,1);}finally{reopened.close();}
 }finally{rmSync(f.dir,{recursive:true,force:true});}
});
test('signal expiration publishes independently of a slow/full scan cycle through the lease heartbeat',async()=>{
 let heartbeat;const f=fixture({settings:{...defaults,intervalMs:3600000},workerOptions:{setTimeoutImpl:()=>1,clearTimeoutImpl:()=>{},setIntervalImpl:fn=>{heartbeat=fn;return 1;},clearIntervalImpl:()=>{}}});
 try{f.worker.start();await f.worker.tick();assert.equal(f.store.open().length,4);const calls=f.calls.length;
  for(let i=1;i<=40;i++){f.setTime(NOW+i*5000);heartbeat();}
  assert.equal(f.calls.length,calls,'no new market scan needed for expiry');assert.equal(f.store.history().filter(s=>s.status==='EXPIRED').length,2);
  assert.ok(f.store.events(4).every(e=>e.type==='signal.updated'));
 }finally{await f.close();}
});
test('large SSE reset snapshots flush under backpressure instead of reconnecting forever with a truncated frame',async()=>{
 const f=fixture(),token='synthetic-large-stream-test';const owner='synthetic-large-owner',epoch=f.store.acquire(owner);
 for(let i=0;i<100;i++)f.store.commit({owner,epoch,revision:1,signal:{...evaluate().signal,candleCloseAt:NOW-i*60000,status:'EXPIRED',evidence:{notice:'SYNTHETIC LARGE SNAPSHOT',pad:'x'.repeat(2000)}}});
 const app=createApp({store:createStore(join(f.dir,'legacy.json')),config:{...configFromEnv({}),localApiToken:token},signalService:f});
 const server=await new Promise(r=>{const s=app.listen(0,'127.0.0.1',()=>r(s));});
 try{const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/sniper/signals/events?after=999999',{headers:{'x-aurum-local-api-token':token},signal:AbortSignal.timeout(5000)});const events=[];
  await consumeSignalEvents(response,event=>events.push(event));assert.equal(events[0].type,'reset');assert.equal(events[0].data.signals.length,100);assert.equal(events[0].seq,100);
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r));await f.close();}
});
test('missing built-in SQLite capability fails before touching storage and does not break importable diagnostics',()=>{
 const original=process.getBuiltinModule;
 try{process.getBuiltinModule=()=>undefined;assert.throws(()=>createSniperSignalStore('must-not-be-created.sqlite',{defaults}),/SIGNAL_SQLITE_RUNTIME_UNAVAILABLE/);assert.equal(typeof createApp,'function');}
 finally{process.getBuiltinModule=original;}
});
test('alert centre endpoints: recorded readings, revisions/:id history, stats, duplicate counters, auth and id validation',async()=>{
 const f=fixture(),token='synthetic-local-test-token';const config={...configFromEnv({}),localApiToken:token};
 const app=createApp({store:createStore(join(f.dir,'legacy.json')),config,signalService:f});
 const server=await new Promise(r=>{const s=app.listen(0,'127.0.0.1',()=>r(s));});const base='http://127.0.0.1:'+server.address().port;
 const req=(path,options={})=>fetch(base+'/api/sniper/signals'+path,{...options,headers:{'x-aurum-local-api-token':token,...options.headers}});
 try{
  await f.worker.tick();
  const sig=f.store.history()[0];
  /* the engine records the values it decided on, for the alert detail */
  const r=sig.evidence.readings;
  assert.ok(r&&Number.isFinite(r.rsi)&&Number.isFinite(r.ema20)&&Number.isFinite(r.ema50)&&Number.isFinite(r.atr)&&r.macd&&Number.isFinite(r.macd.histogram));
  assert.ok(r.breakout&&Number.isFinite(r.breakout.close)&&r.swing&&r.swing.bars===10);
  assert.equal(r.volume,null,'no volume is invented');
  assert.match(sig.evidence.notice,/Analytical reference only/);
  /* a second cycle on the same candles is refused as a duplicate and counted */
  await f.worker.tick();
  assert.equal(f.store.history().length,4);
  assert.ok(f.worker.status().counters.duplicatesPrevented>=4);
  assert.equal((await fetch(base+'/api/sniper/signals/stats')).status,401);
  const stats=await(await req('/stats')).json();
  assert.equal(stats.mode,'SIGNALS_ONLY');assert.equal(stats.total,4);assert.equal(stats.revisions,4);
  assert.equal(Object.values(stats.byStatus).reduce((a,b)=>a+b,0),4);
  const revs=await(await req('/revisions/'+sig.id)).json();
  assert.equal(revs.id,sig.id);assert.equal(revs.revisions.length,1);assert.equal(revs.revisions[0].type,'signal.created');assert.equal(revs.revisions[0].data.revision,1);
  assert.equal((await req('/revisions/not-a-signal-id')).status,400);
  assert.equal((await req('/revisions/'+'0'.repeat(64))).status,200);
  assert.deepEqual((await(await req('/revisions/'+'0'.repeat(64))).json()).revisions,[]);
  assert.ok(!('executionEnabled' in stats)||stats.executionEnabled===false);
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r));await f.close();}
});
