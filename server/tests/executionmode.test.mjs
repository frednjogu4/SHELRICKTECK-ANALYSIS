import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createExecutionModeService} from '../lib/executionmode.js';
import {createApp,configFromEnv} from '../app.js';
import {createStore} from '../lib/store.js';
const now=1800000000000;
const identity={broker:'EXNESS_MT5',accountId:'isolated-account',server:'ExactDemoServer',mode:'DEMO'};
const release={mode:'DEMO_ONLY',executionAvailable:true,demoExecution:true};
function fixture(patch={}){let reads=0;const account={authenticated:true,connected:true,observedAt:now,identity:{...identity},sessionId:'isolated-session'};
 const service=createExecutionModeService({release,clock:()=>now,expectedIdentity:identity,readAccount:async()=>{reads++;return account;},...patch});return {service,account,reads:()=>reads};}
test('production mode service defaults blocked; legacy generic and REAL flags cannot enable DEMO',async()=>{
 for(const policy of [undefined,{executionAvailable:true,realExecution:true},{...release,mode:'ANALYSIS_ONLY'},{...release,demoExecution:false}]){
  const f=fixture({release:policy});assert.equal((await f.service.verify('MANUAL_ENTRY')).modeEligible,false);assert.equal(f.reads(),0);
 }
});
test('REAL binding is rejected even under a hypothetically open DEMO release before any broker I/O',async()=>{
 const f=fixture({release:{...release,realExecution:true},expectedIdentity:{...identity,mode:'REAL'}});
 const result=await f.service.verify('MANUAL_ENTRY');assert.equal(result.code,'EXACT_DEMO_BINDING_REQUIRED');assert.equal(f.reads(),0);
});
test('Cloudflare and research runtime cannot inspect an execution broker even with open DEMO flags',async()=>{
 for(const runtime of ['cloudflare-readonly','v2-research']){const f=fixture({runtime});assert.equal((await f.service.verify('TARGET_CLOSE')).code,'RUNTIME_READ_ONLY');assert.equal(f.reads(),0);}
});
test('mode verification re-fetches account for every action; reports no execution authorization or private identity',async()=>{
 for(const broker of ['EXNESS_MT5','DERIV']){
  const expected={...identity,broker};const f=fixture({expectedIdentity:expected});f.account.identity.broker=broker;
  for(const action of ['MANUAL_PREVIEW','MANUAL_ENTRY','SNIPER_AUTHORIZE','SNIPER_ENTRY','TARGET_CLOSE']){
   const result=await f.service.verify(action);assert.equal(result.modeEligible,true);assert.equal(result.executionAuthorized,false);
   assert.doesNotMatch(JSON.stringify(result),/isolated-account|ExactDemoServer|isolated-session/);
  }
  assert.equal(f.reads(),5);assert.equal(f.service.status().modeEligible,false);
 }
});
test('missing, stale, future, disconnected and unauthenticated account evidence fails closed',async()=>{
 for(const patch of [{authenticated:false},{authenticated:'true'},{connected:false},{observedAt:null},{observedAt:true},{observedAt:now-10001},{observedAt:now+1},{sessionId:''}]){
  const f=fixture();Object.assign(f.account,patch);assert.equal((await f.service.verify('MANUAL_ENTRY')).modeEligible,false);
 }
});
test('exact broker identity and server cannot be replaced with mode labels, prefixes or client claims',async()=>{
 for(const patch of [{mode:'REAL'},{mode:'demo'},{accountId:'VR-looks-demo'},{server:'exactdemoserver'},{broker:'UNSUPPORTED'}]){
  const f=fixture();Object.assign(f.account.identity,patch);const result=await f.service.verify('SNIPER_ENTRY');assert.equal(result.modeEligible,false);assert.equal(result.code,'ACCOUNT_IDENTITY_OR_MODE_MISMATCH');
 }
});
test('unknown operations including unsupported early exit are denied before broker access',async()=>{
 for(const action of ['EARLY_EXIT','CANCEL','RAW_SEND','manual_entry',null]){const f=fixture();assert.equal((await f.service.verify(action)).code,'UNSUPPORTED_DEMO_OPERATION');assert.equal(f.reads(),0);}
});
test('broker account timeout/error is unavailable, not cached success or retry authorization',async()=>{
 for(const readAccount of [()=>new Promise(()=>{}),()=>{throw Error('private-failure-never-projected');}]){
  const f=fixture({readAccount,timeoutMs:10});const result=await f.service.verify('MANUAL_ENTRY');assert.equal(result.code,'BROKER_ACCOUNT_UNAVAILABLE');assert.equal(result.executionAuthorized,false);assert.doesNotMatch(JSON.stringify(result),/private-failure/);
 }
});
test('late account mode change cannot borrow a preceding valid DEMO check',async()=>{
 const f=fixture();assert.equal((await f.service.verify('MANUAL_PREVIEW')).modeEligible,true);f.account.identity.mode='REAL';assert.equal((await f.service.verify('MANUAL_ENTRY')).modeEligible,false);assert.equal(f.reads(),2);
});
test('actual local status route is authenticated and ignores supplied mode/enable/runtime query flags',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'aurum-demo-mode-'));let brokerCalls=0;
 const fail=()=>{brokerCalls++;throw Error('Broker I/O forbidden');};
 const app=createApp({config:configFromEnv({AURUM_LOCAL_API_TOKEN:'isolated-mode-token'}),store:createStore(join(dir,'fixture.json')),feed:{symbols:{},fetchCandles:fail}});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');const url='http://127.0.0.1:'+server.address().port+'/api/execution-mode?mode=DEMO&demoExecution=true&runtime=local';
 try{
  assert.equal((await fetch(url)).status,401);
  const response=await fetch(url,{headers:{'x-aurum-local-api-token':'isolated-mode-token'}});assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
  const body=await response.json();assert.equal(body.state,'DEMO_BLOCKED');assert.equal(body.executionAuthorized,false);assert.equal(body.realReadOnly,true);assert.equal(body.cloudflareReadOnly,true);assert.equal(brokerCalls,0);
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true});}
});
