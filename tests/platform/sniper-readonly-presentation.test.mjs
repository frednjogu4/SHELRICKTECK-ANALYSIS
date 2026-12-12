import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {installReadOnlyControls} from '../../src/releasepolicy.js';
import {systemStatus} from '../../src/systemstatus.js';
import {readOnlyDiagnosticLines,verifiedMt5Account,explicitDerivMode,readOnlyDiagnosticRequest} from '../../src/readonlydiagnostics.js';
import {mountSupervisorGate} from '../../src/supervisorgate.js';
import {inspectSniperTimeframe,collectSniperIndicatorProof,SNIPER_EVIDENCE_TIMEFRAMES} from '../../src/sniperindicatorproof.js';
import {createApp,configFromEnv} from '../../server/app.js';
import {createReadOnlyWorker} from '../../cloudflare/worker.js';
const html=readFileSync(new URL('../../index.html',import.meta.url),'utf8');
const now=1800000000;
const account={ts:now,terminal_connected:true,identity_verified:true,environment:'real',server:'Exness-MOCK',password:'PRIVATE_PASSWORD',login:'PRIVATE_LOGIN',token:'PRIVATE_TOKEN'};
/* With manual execution authorised, the operator's own entry/close controls are
 * LIVE. What must stay locked is everything that would trade WITHOUT a human
 * click, plus the controls for features this release does not implement. */
const stillLocked=['#sniperExecToggle','#autoProfitCloseChk','[data-loop="stop"]','[data-supervisor="review"]','[data-supervisor="release"]'];
for(const environment of ['real','demo','unknown'])test(`${environment}: automation and unimplemented controls stay locked while manual entry is live`,()=>{
 const dom=new JSDOM(html);const doc=dom.window.document;const dispose=installReadOnlyControls(doc);
 try{
  let mutations=0;
  for(const selector of stillLocked)for(const node of doc.querySelectorAll(selector)){
   assert.equal(node.disabled,true,selector);
   assert.ok(node.hidden||node.closest('[hidden]'),selector+' hidden before interaction');
   for(const type of ['click','change','input']){
    node.addEventListener(type,()=>mutations++);
    node.dispatchEvent(new dom.window.Event(type,{bubbles:true,cancelable:true}));
   }
  }
  assert.equal(mutations,0,'a locked control must never reach a handler');
  assert.equal(doc.querySelector('[data-analysis="run"]').disabled,false);
  assert.equal(doc.getElementById('sniperStopAllBtn').disabled,false,'emergency STOP stays available');
  const s=systemStatus({now,transport:'connected',account:{...account,environment}});
  assert.equal(s.mode,environment==='unknown'?null:environment);
  // The release no longer forces 'UNAVAILABLE'. With manual execution open the
  // status panel says UNKNOWN: authorised does NOT mean an order is in flight or
  // that readiness is proven. It must never claim the release is closed.
  assert.equal(s.execution,'UNKNOWN');
  assert.notEqual(s.execution,'UNAVAILABLE');
 }finally{dispose();dom.window.close();}
});
test('unknown, stale, future and socket-only identities cannot disclose mode or balances',()=>{
 for(const a of [null,{...account,identity_verified:false},{...account,ts:now-46},{...account,ts:now+1},{...account,environment:'unknown'}]){
  const s=systemStatus({now,transport:'connected',account:a});
  assert.equal(s.mode,null);assert.equal(s.balance,null);assert.equal(verifiedMt5Account(a,'connected',false,now),false);
 }
 assert.equal(verifiedMt5Account(account,'connected',false,now),true);
 for(const a of [{},{loginid:'VR123'},{account_type:'demo'},{is_virtual:'false'}])assert.equal(explicitDerivMode(a),null);
 assert.equal(explicitDerivMode({is_virtual:0}),'real');assert.equal(explicitDerivMode({is_virtual:1}),'demo');
});
test('dynamic order, close, pending-cancel and position-target controls are locked without disabling read-only retrieval',async()=>{
 const dom=new JSDOM('<button id="pendingRefreshBtn"></button><button id="histSyncBrokerBtn"></button>');const doc=dom.window.document;
 const dispose=installReadOnlyControls(doc);
 try{
  doc.body.insertAdjacentHTML('beforeend','<button data-close-mt5-ticket="MOCK"></button><button data-cancel-pending="MOCK"></button><input data-pos-target="MOCK"><button data-readonly-execution>Order</button>');
  await new Promise(r=>setTimeout(r,0));
  // Manual close/cancel controls are LIVE with manual execution authorised;
  // the net-profit-target control stays locked because automatic closures are
  // not part of this release.
  for(const node of doc.querySelectorAll('[data-pos-target]'))assert.ok(node.disabled&&node.hidden,'data-pos-target stays locked');
  for(const node of doc.querySelectorAll('[data-close-mt5-ticket],[data-cancel-pending]'))assert.ok(!node.disabled&&!node.hidden,'manual close/cancel is live');
  for(const id of ['pendingRefreshBtn','histSyncBrokerBtn'])assert.equal(doc.getElementById(id).disabled,false);
 }finally{dispose();dom.window.close();}
});
test('supervisor read-only instance never reviews, signs off or releases STOP even via synthetic dispatch',async()=>{
 const dom=new JSDOM('<div id="root">'+['state','connection','reason','result','checks'].map(n=>`<div data-supervisor="${n}"></div>`).join('')+['verify','review','release'].map(n=>`<button data-supervisor="${n}"></button>`).join('')+'</div>');
 const calls=[];let released=0;
 const c=mountSupervisorGate({readOnly:true,root:dom.window.document.getElementById('root'),context:()=>({connected:true,binding:'MOCK',browserPaused:true}),command:async stage=>{calls.push(stage);return {schema:'supervisor-gate-v1',observed_at:now,stop_latched:true,connection:'CONNECTED',checks:[]};},api:async()=>({enabled:true}),confirm:async()=>true,onStopReleased:()=>released++,now:()=>now});
 try{
  await c.refresh();
  for(const name of ['review','release'])dom.window.document.querySelector(`[data-supervisor="${name}"]`).dispatchEvent(new dom.window.Event('click'));
  await new Promise(r=>setTimeout(r,0));assert.deepEqual(calls,['status']);assert.equal(released,0);
  assert.match(dom.window.document.body.textContent,/EMERGENCY STOP/);
 }finally{c.dispose();dom.window.close();}
});
test('diagnostic projection excludes credentials, raw IDs and arbitrary errors; cloud never claims local MT5',()=>{
 const s=systemStatus({now,account,transport:'connected'});
 const local=readOnlyDiagnosticLines({status:s,account,pageBuild:'b123',reading:{error:'PRIVATE_TOKEN',detail:'PRIVATE_PASSWORD'}}).join('\n');
 assert.doesNotMatch(local,/PRIVATE_PASSWORD|PRIVATE_LOGIN|"token"/);
 const cloud=readOnlyDiagnosticLines({status:s,account,hosted:true,pageBuild:'b123'}).join('\n');
 assert.match(cloud,/no local Windows MT5 access/);assert.match(cloud,/Account type: UNKNOWN/);assert.doesNotMatch(cloud,/Exness-MOCK/);
});
const rows=(seconds,count=260)=>Array.from({length:count},(_,i)=>{const close=100+i*.1;return {time:Math.floor(now/seconds)*seconds-(count-1-i)*seconds,open:close-.05,high:close+.1,low:close-.1,close,volume:0};});
for(const [tf,seconds]of Object.entries(SNIPER_EVIDENCE_TIMEFRAMES))test(`${tf}: 200-period, Wilder and price/level evidence comes from fresh closed candles only`,()=>{
 const proof=inspectSniperTimeframe('MOCK',tf,rows(seconds),now);
 assert.equal(proof.status,'AVAILABLE');assert.ok(proof.count>=200);assert.ok(proof.latestClosedAt+seconds<=now);
 for(const key of ['ema20','ema50','ema200','sma50','sma200','rsi','atr'])assert.ok(Number.isFinite(proof.indicators[key]),key);
 assert.ok(proof.indicators.macd);assert.ok(proof.indicators.bb);assert.ok(proof.levels);assert.match(proof.volume,/UNAVAILABLE/);
});
test('stale, missing, malformed, nonmonotonic and future evidence never fabricate indicators',()=>{
 const bad=rows(60);bad[20].close=true;
 const duplicate=rows(60);duplicate[20].time=duplicate[19].time;
 for(const input of [[],bad,duplicate,rows(60).map(c=>({...c,time:c.time-86400})),rows(60).map(c=>({...c,time:c.time+86400}))]){
  const p=inspectSniperTimeframe('MOCK','M1',input,now);assert.equal(p.status,'UNAVAILABLE');assert.equal(p.indicators,undefined);
 }
 const short=inspectSniperTimeframe('MOCK','M1',rows(60,120),now);assert.equal(short.indicators.ema200,null);
});
test('unsupported M15/H4 are explicit unavailable, without changing shared signal decisions',async()=>{
 const p=await collectSniperIndicatorProof({symbol:'MOCK',now,fetchCandles:async tf=>{if(['M15','H4'].includes(tf))throw new Error('PRIVATE_PASSWORD');return rows(SNIPER_EVIDENCE_TIMEFRAMES[tf]);}});
 assert.equal(p.timeframes.filter(t=>t.status==='UNAVAILABLE').length,2);assert.equal(p.signal,undefined);assert.doesNotMatch(JSON.stringify(p),/PRIVATE/);
});
test('Node and Worker independently reject Deriv mutations while MT5-only execution is authorised; health exposes runtime',async()=>{
 const config={...configFromEnv({}),localApiToken:'MOCK_LOCAL_TOKEN'};
 const app=createApp({config,store:{statsToday:()=>({cost:0})},feed:{symbols:{}}});
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
 const worker=createReadOnlyWorker({log:()=>{}});
 try{
  const origin=`http://127.0.0.1:${server.address().port}`;
  // Execution is authorised for MT5 only. The Deriv order routes must still be
  // refused, and the health payload must report the scope so a client cannot
  // mistake "release open" for "every venue open".
  const health=await fetch(origin+'/api/health').then(r=>r.json());assert.equal(health.runtime,'local');
  assert.equal(health.release_policy.executionAvailable,true);
  assert.deepEqual(health.release_policy.executionScope,['mt5']);
  for(const path of ['/api/deriv/order','/api/deriv/close','/api/deriv/confirm','/api/deriv/pat/close']){
   const r=await fetch(origin+path,{method:'POST',headers:{'content-type':'application/json','x-aurum-local-api-token':config.localApiToken},body:'{}'});
   assert.equal(r.status,403,path);
   const cloud=await worker.fetch(new Request('https://mock.workers.dev'+path,{method:'POST',headers:{'content-type':'application/json'},body:'{}'}),{});assert.equal(cloud.status,403,path);
  }
  // The Sniper LOOP is automation. It is refused too, but by the automation gate
  // rather than the release gate: it must never start without a verified adapter.
  {
   const r=await fetch(origin+'/api/sniper/loop/start',{method:'POST',headers:{'content-type':'application/json','x-aurum-local-api-token':config.localApiToken},body:'{}'});
   assert.ok([403,409,503].includes(r.status),'sniper loop start refused, got '+r.status);
   const cloud=await worker.fetch(new Request('https://mock.workers.dev/api/sniper/loop/start',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}),{});
   assert.equal(cloud.status,403,'the hosted Worker has no execution path at all');
  }
 }finally{await new Promise(resolve=>server.close(resolve));}
});

test('supervisor API adapter parses JSON, preserves true STOP and rejects every mutation route',async()=>{
 const calls=[];
 const request=async(path,options)=>{calls.push([path,options.method]);return new Response(JSON.stringify({enabled:true,password:'PRIVATE'}),{headers:{'content-type':'application/json'}});};
 assert.deepEqual(await readOnlyDiagnosticRequest(request,'/api/ctl/killswitch'),{enabled:true});
 for(const [path,options]of [['/api/ctl/killswitch/release',{}],['/api/ctl/killswitch',{method:'POST'}]])await assert.rejects(readOnlyDiagnosticRequest(request,path,options),/READ_ONLY/);
 assert.deepEqual(calls,[['/api/ctl/killswitch','GET']]);
});

test('account switch waits for refreshed identity and discards superseded responses without editing stored data',async()=>{
 const {runInNewContext}=await import('node:vm');
 const source=readFileSync(new URL('../../src/main.js',import.meta.url),'utf8');
 const start=source.indexOf('async function switchDerivAccount(accountId){'),end=source.indexOf('\nfunction renderPatAccounts()',start);
 assert.ok(start>=0&&end>start);
 let resolve;const original={type:'deriv',mode:'pat_server',environment:'real',accountId:'MOCK_OLD',account:{account_type:'real'}};
 const state={broker:original,balance:12};let saves=0;
 const context={state,readOnlyAccountRevision:0,Date,patRefreshAccounts:()=>new Promise(r=>resolve=r),
  invalidateReadOnlyAccountPresentation:()=>{context.readOnlyAccountRevision++;state.readOnlyIdentityPending=true;},
  updateAccountTopBar(){},save(){saves++;},updateSessionInfo(){},renderPortfolio(){},renderPatAccounts(){},updateTradeHeader(){},toast(){},notify(){}};
 const change=runInNewContext(source.slice(start,end)+';switchDerivAccount',context);
 const first=change('MOCK_NEW');await Promise.resolve();
 assert.equal(state.readOnlyIdentityPending,true);assert.equal(original.accountId,'MOCK_OLD');assert.equal(saves,0);
 resolve([{account_id:'MOCK_NEW',account_type:'demo',balance:25}]);await first;
 assert.equal(original.environment,'demo');assert.equal(state.readOnlyIdentityPending,false);assert.equal(saves,1);
 const second=change('MOCK_OLD');await Promise.resolve();context.readOnlyAccountRevision++;
 resolve([{account_id:'MOCK_OLD',account_type:'real',balance:999}]);await second;
 assert.equal(original.accountId,'MOCK_NEW');assert.equal(state.balance,25);assert.equal(saves,1);
 const third=change('MOCK_BAD');await Promise.resolve();resolve([{account_id:'MOCK_BAD',balance:999}]);await third;
 assert.equal(state.readOnlyIdentityPending,true);assert.equal(original.accountId,'MOCK_NEW');assert.equal(saves,1);
});

test('release observer ignores unrelated chart repaint work but restores every tampered automation lock',async()=>{
 // A manual control (#order) is live now, so the tamper test uses a control that
 // must stay locked in every release state: the Sniper automation arm switch.
 const dom=new JSDOM('<button id="sniperExecToggle">Arm</button><button data-readonly-execution id="order">Order</button><section id="chart"></section>');
 const doc=dom.window.document;let scans=0;const query=doc.querySelectorAll.bind(doc);doc.querySelectorAll=(...args)=>{scans++;return query(...args);};
 const dispose=installReadOnlyControls(doc);
 try{
  await new Promise(r=>setTimeout(r,0));const baseline=scans;
  const chart=doc.getElementById('chart');chart.hidden=true;chart.textContent='fresh candle';
  await new Promise(r=>setTimeout(r,0));assert.equal(scans,baseline,'read-only chart changes must not scan all execution selectors');
  const order=doc.getElementById('sniperExecToggle');order.disabled=false;order.hidden=false;order.removeAttribute('inert');
  await new Promise(r=>setTimeout(r,0));assert.ok(order.disabled&&order.hidden&&order.hasAttribute('inert'),'tampering is undone');
  // The live manual control is left alone: no scan, no forced re-lock.
  const manual=doc.getElementById('order');assert.ok(!manual.hidden,'a live manual control stays usable');
 }finally{dispose();dom.window.close();}
});
