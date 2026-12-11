import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {EventEmitter} from 'node:events';
import express from 'express';
import {createSimulationStore,createSimulationAdapter,createSimulationLoop,validSimulationSignal,SIMULATION_CONTRACT} from '../lib/snipersimulation.js';
import {mountSniperSimulationApi} from '../snipersimulationruntime.js';
import {assertDerivPublicRequest,PUBLIC_DATA_SCOPE} from '../lib/publicdatascope.js';
import {fetchTickByCode,createCandleFetcher,derivRequest} from '../lib/derivfeed.js';
import {RELEASE_POLICY} from '../lib/releasepolicy.js';
import {PublicFeed} from '../v2/data.js';

function fixture(t) {
 const dir=mkdtempSync(join(tmpdir(),'sniper-sim-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 let time=1800000000000,price=100,quoteAge=0,allow=true,symbols=true,signalEnabled=true;
 const path=join(dir,'simulation.sqlite'),clock=()=>time;
 const store=createSimulationStore(path,{now:clock});
 const signal={id:'analytical-signal-1',symbol:'EUR/USD',timeframe:'M1',side:'BUY',status:'ACTIVE',source:'Deriv public candles',createdAt:time-1000,expiresAt:time+60000,entry:100,stop_loss:99,tp1:102.5,evidence:{breakoutConfirmed:true}};
 const signals={settings:()=>({enabled:signalEnabled,symbols:['EUR/USD']}),open:()=>[signal]};
 const feed={fetchActiveSymbols:async()=>symbols?[{code:'frxEURUSD',open:true,suspended:false}]:[],fetchTickByCode:async code=>({code,quote:price,epoch:(time-quoteAge)/1000})};
 const adapter=createSimulationAdapter({store,signals,feed,now:clock});
 const opts={store,adapter,now:clock,authorize:async()=>allow,schedule:()=>1,unschedule(){},scannerStatus:()=>({phase:'WAITING',config:{enabled:signalEnabled}})};
 const loop=createSimulationLoop(opts);t.after(()=>loop.close());
 return {dir,path,store,signals,feed,signal,adapter,opts,loop,clock,
  setTime:v=>{time=v;},setPrice:v=>{price=v;},setAge:v=>{quoteAge=v;},setAllow:v=>{allow=v;},setCatalog:v=>{symbols=v;},setScanner:v=>{signalEnabled=v;},
  start:()=>loop.start({consent:'SIMULATION_ONLY'})};
}
test('public-data authorization is separate from account/financial scope',async()=>{
 assert.equal(PUBLIC_DATA_SCOPE.derivPublicData,true);
 for(const p of [{ping:1},{active_symbols:'brief'},{ticks:'frxEURUSD'},{ticks_history:'frxEURUSD',style:'candles'}])assert.doesNotThrow(()=>assertDerivPublicRequest(p));
 for(const p of [{authorize:'not-a-token'},{buy:'contract'},{sell:1},{proposal:1},{ticks:'frxEURUSD',authorize:'x'},{balance:1}])assert.throws(()=>assertDerivPublicRequest(p),{code:'PUBLIC_DATA_REQUEST_DENIED'});
 await assert.rejects(()=>derivRequest({authorize:'not-a-token'}),{code:'PUBLIC_DATA_REQUEST_DENIED'});
 await assert.rejects(()=>derivRequest({ping:1},1,'wss://example.invalid'),/PUBLIC_ENDPOINT_REQUIRED/);
 assert.equal(RELEASE_POLICY.executionAvailable,false);assert.equal(RELEASE_POLICY.realExecution,false);
});
for(const [label,patch] of [
 ['WAIT',s=>s.side='WAIT'],['expired',s=>s.expiresAt=1],['future',s=>s.createdAt=1800000000001],
 ['stale signal',s=>s.createdAt-=400000],['wrong source',s=>s.source='browser'],['unknown market',s=>s.symbol='UNKNOWN'],
 ['missing breakout',s=>s.evidence={}],['wrong stop',s=>s.stop_loss=101],['insufficient RR',s=>s.tp1=100.5],['invalid price',s=>s.entry=NaN],
 ['inactive',s=>s.status='INVALIDATED'],['unsupported timeframe',s=>s.timeframe='M2']
])test('signal validation rejects '+label,t=>{const f=fixture(t);patch(f.signal);assert.equal(validSimulationSignal(f.signal,f.clock()),false);});
test('all eight adapter methods registered with explicit simulation evidence',async t=>{
 const f=fixture(t);for(const m of ['context','catalogue','scan','prepare','enter','position','close','settlement'])assert.equal(typeof f.adapter[m],'function');
 assert.equal(f.adapter.contract,SIMULATION_CONTRACT);assert.equal((await f.adapter.context()).brokerVerification,'UNVERIFIED');
 assert.equal(f.loop.status().accountMode,'UNKNOWN');assert.throws(()=>f.loop.start({binding:{environment:'real'},consent:'SIMULATION_ONLY'}),/CONSENT/);
 assert.throws(()=>f.loop.start({}),/CONSENT/);
});
test('durable simulation entry, mark, exit, settlement and duplicate suppression',async t=>{
 const f=fixture(t);f.start();assert.equal(await f.loop.tick(),true);
 let s=f.loop.status();assert.equal(s.market,'CONNECTED');assert.equal(s.active.brokerFill,false);assert.ok(s.active.riskUsd<=10.021);assert.ok(s.active.units*s.active.entryPrice<=10001);
 assert.equal(f.store.history().filter(e=>e.type==='SIMULATED_ENTRY').length,1);
 f.setPrice(102.6);await f.loop.tick();s=f.loop.status();assert.equal(s.completedCycles,1);assert.equal(s.active,null);assert.ok(s.sessionProfitUsd>0);assert.equal(s.brokerVerification,'UNVERIFIED');
 await f.loop.tick();assert.equal(f.loop.status().active,null);assert.equal(f.store.history().filter(e=>e.type==='SIMULATED_ENTRY').length,1);
 const settled=f.store.history().find(e=>e.type==='SIMULATED_SETTLEMENT').payload;assert.equal(settled.brokerFill,false);assert.ok(settled.simulatedNetUsd>0);
});
for(const [label,setup] of [['stale',f=>f.setAge(15001)],['future',f=>f.setAge(-1)],['NaN',f=>f.setPrice(NaN)],['entry drift',f=>f.setPrice(101)],['catalogue unavailable',f=>f.setCatalog(false)],['scanner disabled',f=>f.setScanner(false)]])test('no entry when '+label,async t=>{
 const f=fixture(t);setup(f);f.start();assert.equal(await f.loop.tick(),false);assert.equal(f.loop.status().active,null);assert.equal(f.loop.status().market,'DISCONNECTED');
});
test('transient data failure retries reads and settles only after fresh reconnect',async t=>{
 const f=fixture(t);f.setAge(20000);f.start();await f.loop.tick();assert.equal(f.loop.status().active,null);
 f.setAge(0);await f.loop.tick();assert.ok(f.loop.status().active);
 f.setPrice(98.9);f.setAge(20000);await f.loop.tick();assert.equal(f.loop.status().completedCycles,0);
 f.setAge(0);await f.loop.tick();assert.equal(f.loop.status().completedCycles,1);assert.ok(f.loop.status().sessionProfitUsd<0);
});
test('authorization denial and revocation halt entry and settlement without release override',async t=>{
 const f=fixture(t);f.setAllow(false);f.start();await f.loop.tick();assert.equal(f.loop.status().enabled,false);assert.equal(f.loop.status().active,null);
 f.setAllow(true);f.start();await f.loop.tick();f.setAllow(false);f.setPrice(103);await f.loop.tick();assert.ok(f.loop.status().active);assert.equal(f.loop.status().completedCycles,0);assert.equal(f.loop.status().enabled,false);
});
test('missing adapter/authorization cannot start; broker contract cannot substitute',t=>{
 const f=fixture(t);
 for(const extra of [{adapter:null},{authorize:null},{adapter:{...f.adapter,contract:'sniper-loop-v1'}},{adapter:{...f.adapter,close:null}}]){
  const l=createSimulationLoop({...f.opts,...extra});assert.equal(l.status().available,false);assert.throws(()=>l.start({consent:'SIMULATION_ONLY'}),/MISSING/);
 }
});
test('restart preserves open ledger, pauses entries, resumes explicitly without duplicate',async t=>{
 const f=fixture(t);f.start();await f.loop.tick();const id=f.loop.status().active.id;f.loop.close();
 const store=createSimulationStore(f.path,{now:f.clock});const adapter=createSimulationAdapter({store,signals:f.signals,feed:f.feed,now:f.clock});
 const loop=createSimulationLoop({...f.opts,store,adapter});t.after(()=>loop.close());
 assert.equal(loop.status().enabled,false);assert.equal(loop.status().active.id,id);assert.equal(await loop.tick(),false);
 loop.start({consent:'SIMULATION_ONLY'});f.setPrice(103);await loop.tick();assert.equal(loop.status().completedCycles,1);assert.equal(loop.status().active,null);
});
test('crash lease takeover fenced, same live owner cannot be stolen',t=>{
 const f=fixture(t);const other=createSimulationStore(f.path,{now:f.clock});t.after(()=>other.close());
 assert.throws(()=>other.update('ATTEMPT',s=>{s.enabled=true;}),/ALREADY_OWNED/);
 f.setTime(f.clock()+30001);other.update('SIMULATION_RECOVERY',s=>{s.enabled=false;});assert.throws(()=>f.start(),/ALREADY_OWNED/);
});
test('SQLite audit/state rollback together and unrelated database is rejected',t=>{
 const f=fixture(t);const old=f.store.history().length;
 assert.throws(()=>f.store.update('INVALID',s=>{s.sessionProfitUsd=NaN;}),/NONFINITE/);assert.equal(f.store.history().length,old);assert.equal(f.store.load().sessionProfitUsd,0);
 const path=join(f.dir,'unrelated.sqlite');writeFileSync(path,'not a SQLite database');assert.throws(()=>createSimulationStore(path));
});
test('stop during prepare invalidates the generation before durable entry',async t=>{
 const f=fixture(t);let resolve,entered=false;const original=f.adapter.prepare;
 f.adapter.prepare=async s=>{entered=true;await new Promise(r=>{resolve=r;});return original(s);};
 f.start();const pending=f.loop.tick();while(!entered)await new Promise(r=>setImmediate(r));f.loop.stop();resolve();await pending;
 assert.equal(f.loop.status().active,null);assert.equal(f.loop.status().enabled,false);
});
test('public ticks reject missing/future/stale timestamps and wrong symbol',async()=>{
 for(const tick of [{quote:1},{quote:-1,epoch:Date.now()/1000},{quote:1,epoch:1},{quote:1,epoch:Math.floor(Date.now()/1000)+10},{quote:1,epoch:Math.floor(Date.now()/1000),symbol:'other'}])await assert.rejects(()=>fetchTickByCode('frxEURUSD',{requestImpl:async()=>tick}));
 const t=await fetchTickByCode('frxEURUSD',{requestImpl:async()=>({quote:1.1,epoch:Math.floor(Date.now()/1000),symbol:'frxEURUSD'})});assert.equal(t.quote,1.1);
});
test('V2 reconnect clears cached market/account authority and resends public reads only',()=>{
 let pending,cleared=0;class Socket extends EventEmitter{constructor(){super();this.readyState=1;}send(raw){assertDerivPublicRequest(JSON.parse(raw));}terminate(){cleared++;}}
 const feed=new PublicFeed({journal:{append(){}},appId:'123',Socket,clock:()=>1800000000000});feed.start();feed.socket.emit('open');assert.equal(feed.status,'CONNECTED');feed.quotes.test={};feed.drop('TEST_DISCONNECT');assert.equal(feed.status,'DISCONNECTED');assert.deepEqual(feed.quotes,{});assert.ok(cleared);feed.stop();
});
test('API reports unavailable/errors truthfully; STOP blocks only start, history remains read-only',async t=>{
 let stopped=false;const f=fixture(t),app=express();app.use(express.json());mountSniperSimulationApi(app,f.loop,{stopped:()=>stopped});
 const server=app.listen(0,'127.0.0.1');t.after(()=>new Promise(r=>server.close(r)));await new Promise(r=>server.once('listening',r));const url='http://127.0.0.1:'+server.address().port;
 let r=await fetch(url+'/api/sniper/simulation');assert.equal(r.headers.get('cache-control'),'no-store');assert.equal((await r.json()).brokerVerification,'UNVERIFIED');
 r=await fetch(url+'/api/sniper/simulation/start',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});assert.equal(r.status,409);
 stopped=true;r=await fetch(url+'/api/sniper/simulation/start',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({consent:'SIMULATION_ONLY'})});assert.equal(r.status,503);
 r=await fetch(url+'/api/sniper/simulation/stop',{method:'POST'});assert.equal(r.status,200);assert.equal((await r.json()).data.enabled,false);
 r=await fetch(url+'/api/sniper/simulation/history');assert.equal((await r.json()).mode,'SIMULATION');
});
test('one-shot public socket ping/early close/error resolve or fail promptly; new call reconnects',async()=>{
 let mode='ping',sockets=0;
 class Socket extends EventEmitter {
  constructor(url){super();sockets++;assert.equal(url,'wss://api.derivws.com/trading/v1/options/ws/public');queueMicrotask(()=>this.emit('open'));}
  send(raw){assertDerivPublicRequest(JSON.parse(raw));queueMicrotask(()=>mode==='ping'?this.emit('message',JSON.stringify({ping:'pong'})):mode==='close'?this.emit('close'):this.emit('error',Error('provider unavailable')));}
  close(){}
 }
 const request=()=>derivRequest({ping:1},100,undefined,{WebSocketImpl:Socket});
 assert.equal((await request()).ping,'pong');mode='close';await assert.rejects(request,/DISCONNECTED/);mode='error';await assert.rejects(request,/unavailable/);mode='ping';await request();assert.equal(sockets,4);
});
test('simulation registration remains behind existing operator authentication and origin checks',async t=>{
 const {createApp,configFromEnv}=await import('../app.js');
 const f=fixture(t);const app=createApp({store:{},config:{...configFromEnv({}),localApiToken:'test-local-operator-token'},simulationService:f.loop});
 const server=app.listen(0,'127.0.0.1');t.after(()=>new Promise(r=>server.close(r)));await new Promise(r=>server.once('listening',r));const url='http://127.0.0.1:'+server.address().port;
 let r=await fetch(url+'/api/sniper/simulation');assert.equal(r.status,401);
 r=await fetch(url+'/api/sniper/simulation/start',{method:'POST',headers:{'content-type':'application/json','origin':'https://untrusted.invalid','x-aurum-local-api-token':'test-local-operator-token'},body:JSON.stringify({consent:'SIMULATION_ONLY'})});assert.equal(r.status,403);
 assert.equal(f.loop.status().enabled,false);
 r=await fetch(url+'/api/sniper/simulation',{headers:{'x-aurum-local-api-token':'test-local-operator-token'}});assert.equal(r.status,200);assert.equal((await r.json()).executionMode,'SIMULATION');
});
test('cloud/Render cannot instantiate a local simulation runtime',async()=>{
 const {createSniperSimulationRuntime}=await import('../snipersimulationruntime.js');
 for(const env of [{RENDER:'true'},{RENDER_SERVICE_ID:'service'},{SHELRICKTECK_RUNTIME:'render-readonly'}])assert.throws(()=>createSniperSimulationRuntime({env,signalService:{store:{}}}),/LOCAL_RUNTIME_REQUIRED/);
});
test('signal expiry settles an open simulation at a new observed quote, not an invented target',async t=>{
 const f=fixture(t);f.start();await f.loop.tick();f.setTime(f.clock()+61000);await f.loop.tick();
 assert.equal(f.loop.status().active,null);assert.equal(f.loop.status().completedCycles,1);assert.ok(f.loop.status().sessionProfitUsd<0);
 await f.loop.tick();assert.equal(f.loop.status().active,null);
});
test('concurrent processing cannot enter a signal twice',async t=>{
 const f=fixture(t);f.start();await Promise.all([f.loop.tick(),f.loop.tick(),f.loop.tick()]);
 assert.equal(f.store.history().filter(e=>e.type==='SIMULATED_ENTRY').length,1);assert.equal(f.store.load().used.length,1);
});
