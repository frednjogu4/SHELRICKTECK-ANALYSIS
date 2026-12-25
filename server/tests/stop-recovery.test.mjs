import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createKillSwitch } from '../lib/killswitch.js';
import { createApp, configFromEnv } from '../app.js';
import { createStore } from '../lib/store.js';

test('API STOP is independent of release availability, absent by default and durable until explicit recovery',()=>{
 const dir=mkdtempSync(join(tmpdir(),'supervisor-stop-'));try{
  const storage=join(dir,'stop.json'),k=createKillSwitch({storage,env:{}});
  assert.equal(k.isTradingKilled(),false);k.setTradingKilled(true);assert.equal(createKillSwitch({storage,env:{}}).isTradingKilled(),true);
  const proof=k.reviewStopRecovery('operator',1000);assert.equal(k.releaseStopRecovery({operator:'operator',reviewId:proof.reviewId,confirmed:true,now:1001}).ok,true);
  assert.equal(k.isTradingKilled(),false);assert.equal(createKillSwitch({storage,env:{}}).isTradingKilled(),false);
  writeFileSync(storage,'corrupt');assert.equal(createKillSwitch({storage,env:{}}).isTradingKilled(),true);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('direct unkeyed reset cannot clear an active STOP; reviewed recovery still works without a configured key',()=>{
 const k=createKillSwitch({env:{}});assert.equal(k.setTradingKilled(false).ok,true,'already off is a harmless no-op');
 k.setTradingKilled(true);assert.equal(k.setTradingKilled(false).code,'FRESH_STOP_RELEASE_CONFIRMATION_REQUIRED');assert.equal(k.isTradingKilled(),true);
 const proof=k.reviewStopRecovery('operator',1000);
 assert.equal(k.releaseStopRecovery({operator:'operator',reviewId:proof.reviewId,confirmed:true,now:1001}).ok,true);assert.equal(k.isTradingKilled(),false);
});

test('API recovery challenge requires same operator, fresh clock, explicit confirmation and no newer STOP',()=>{
 for(const mode of ['different','expired','future','unconfirmed','newstop','unknown']){
  const k=createKillSwitch({env:{}});k.setTradingKilled(true);const proof=k.reviewStopRecovery('operator',1000);
  if(mode==='newstop')k.setTradingKilled(true);
  const result=k.releaseStopRecovery({operator:mode==='different'?'another':'operator',reviewId:mode==='unknown'?'invalid':proof.reviewId,
   confirmed:mode!=='unconfirmed',now:mode==='expired'?32000:mode==='future'?999:1001});
  assert.equal(result.ok,false,mode);assert.equal(k.isTradingKilled(),true,mode);
 }
});
async function withApi(env, run) {
 const dir=mkdtempSync(join(tmpdir(),'stop-http-')), token='mock-stop-api-token';
 const killSwitch=createKillSwitch({env});
 const app=createApp({store:createStore(join(dir,'store.json')),config:configFromEnv({AURUM_LOCAL_API_TOKEN:token}),
  feed:{symbols:{},fetchCandles:async()=>[]},killSwitch});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port;
 const call=async(path,body,headers={})=>{
  const init={headers:{'x-aurum-local-api-token':token,...headers}};
  if(body!==undefined){init.method='POST';init.headers['content-type']='application/json';init.body=JSON.stringify(body);}
  const r=await fetch(base+path,init);return {status:r.status,body:await r.json()};
 };
 try{await run(call);}finally{await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true});}
}

test('HTTP cannot reset STOP through the legacy route without a fresh review, including when no key is configured',async()=>{
 await withApi({},async call=>{
  const route='/api/ctl/killswitch';
  assert.equal((await call(route)).body.enabled,false);
  assert.equal((await call(route,{})).status,400);
  assert.equal((await call(route,{on:true})).status,200);
  for(const path of [route,route+'/release']){
   const response=await call(path,{on:false,confirmed:true});
   assert.equal(response.status,409,path);assert.equal(response.body.code,'FRESH_STOP_RELEASE_CONFIRMATION_REQUIRED');assert.equal(response.body.enabled,true);
  }
  let proof=(await call(route+'/review-release',{})).body;
  assert.equal(proof.ok,true);
  assert.equal((await call(route,{on:false,reviewId:proof.reviewId,confirmed:false})).status,409);
  proof=(await call(route+'/review-release',{})).body;
  assert.deepEqual((await call(route,{on:false,reviewId:proof.reviewId,confirmed:true})).body,{ok:true,enabled:false});
  assert.equal((await call(route,{on:true})).status,200);
  proof=(await call(route+'/review-release',{})).body;
  assert.deepEqual((await call(route+'/release',{reviewId:proof.reviewId,confirmed:true})).body,{ok:true,enabled:false});
 });
});

test('HTTP preserves the configured diagnostics key after fresh review and never clears STOP on a wrong key',async()=>{
 await withApi({AURUM_DIAG_KEY:'mock-owner-key'},async call=>{
  const route='/api/ctl/killswitch';await call(route,{on:true});
  assert.equal((await call(route,{on:false}, {'x-aurum-diag':'mock-owner-key'})).status,409);
  let proof=(await call(route+'/review-release',{})).body;
  assert.equal((await call(route,{on:false,reviewId:proof.reviewId,confirmed:true},{'x-aurum-diag':'wrong'})).status,403);
  assert.equal((await call(route)).body.enabled,true);
  assert.equal((await call(route+'/release',{reviewId:proof.reviewId,confirmed:true},{'x-aurum-diag':'mock-owner-key'})).status,409,'wrong-key attempt consumed its proof');
  proof=(await call(route+'/review-release',{})).body;
  assert.equal((await call(route+'/release',{reviewId:proof.reviewId,confirmed:true},{'x-aurum-diag':'mock-owner-key'})).status,200);
  assert.equal((await call(route)).body.enabled,false);
  assert.equal((await call(route+'/release',{reviewId:proof.reviewId,confirmed:true},{'x-aurum-diag':'mock-owner-key'})).status,409,'successful proof is one-use too');
 });
});

test('API recovery preserves diagnostics-key policy and one-use challenge; failure never clears STOP',()=>{
 const k=createKillSwitch({env:{AURUM_DIAG_KEY:'test-owner-key'}});k.setTradingKilled(true);
 const proof=k.reviewStopRecovery('operator',1000);
 assert.equal(k.releaseStopRecovery({operator:'operator',reviewId:proof.reviewId,confirmed:true,now:1001}).ok,false);assert.equal(k.isTradingKilled(),true);
 assert.equal(k.releaseStopRecovery({operator:'operator',reviewId:proof.reviewId,confirmed:true,diagKey:'test-owner-key',now:1001}).ok,false);
 const second=k.reviewStopRecovery('operator',1002);assert.equal(k.releaseStopRecovery({operator:'operator',reviewId:second.reviewId,confirmed:true,diagKey:'test-owner-key',now:1003}).ok,true);
 assert.equal(k.isTradingKilled(),false);
});
