import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {once} from 'node:events';
import WebSocket from 'ws';
import {createApp,configFromEnv} from '../app.js';
import {createStore} from '../lib/store.js';
import {attachDerivWs} from '../derivproxy.js';

const TOKEN='mock-release-test-local-token';
test('production default rejects every HTTP mutation including case/trailing-slash aliases before broker I/O',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'aurum-release-'));let brokerCalls=0;
 const fail=()=>{brokerCalls++;throw new Error('Broker I/O forbidden');};
 const app=createApp({store:createStore(join(dir,'store.json')),config:configFromEnv({AURUM_LOCAL_API_TOKEN:TOKEN}),
 feed:{symbols:{},fetchCandles:fail},derivConn:{request:fail,health:()=>({state:'not_configured'})},patDeps:{fetchImpl:fail,wsImpl:class{constructor(){fail();}}}});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port;
 try{
  for(const path of ['/api/deriv/order','/api/deriv/confirm','/api/deriv/close','/api/deriv/fill','/api/deriv/pat/confirm','/api/deriv/pat/close','/api/risk/fill','/API/DERIV/PAT/CONFIRM/']){
   const r=await fetch(base+path,{method:'POST',headers:{'content-type':'application/json','x-aurum-local-api-token':TOKEN},body:'{}'});
   assert.equal(r.status,403,path);assert.equal((await r.json()).error,'RELEASE_EXECUTION_UNAVAILABLE');
  }
  assert.equal(brokerCalls,0);
  const policy=await fetch(base+'/api/release-policy',{headers:{'x-aurum-local-api-token':TOKEN}});assert.equal(policy.status,200);assert.equal((await policy.json()).executionAvailable,false);
  const unauthorized=await fetch(base+'/api/deriv/pat/confirm',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});assert.equal(unauthorized.status,401);
 }finally{await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true});}
});

test('authenticated Deriv socket refuses raw/mixed/unknown mutation payloads and malformed objects',async()=>{
 let calls=0;const server=createServer();
 const conn={wsOpen:true,on:()=>{},_send:()=>{calls++;},forget:()=>{},health:()=>({state:'not_configured'})};
 const wss=attachDerivWs(server,conn,{localApiToken:TOKEN,trustedOrigins:[]});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const ws=new WebSocket('ws://127.0.0.1:'+server.address().port+'/api/deriv',{headers:{'x-aurum-local-api-token':TOKEN}});await once(ws,'open');
 try{
  for(const payload of [{buy:'mock',price:1},{sell:1},{ticks:'frxEURUSD',buy:'mock'},{transfer_between_accounts:1},null,[]]){
   const answer=once(ws,'message');ws.send(JSON.stringify(payload));const [raw]=await answer;const result=JSON.parse(String(raw));assert.ok(result.error);
  }
  assert.equal(calls,0);
  const answer=once(ws,'message');ws.send(JSON.stringify({ping:1,req_id:'read-ping'}));const [raw]=await answer;assert.equal(JSON.parse(String(raw)).req_id,'read-ping');assert.equal(calls,0);
 }finally{ws.terminate();wss.close();await new Promise(r=>server.close(r));}
});

test('emergency STOP survives a new service instance, corrupt state fails closed, explicit wrong-key recovery is rejected',async()=>{
 const {createKillSwitch}=await import('../lib/killswitch.js');
 const {writeFileSync}=await import('node:fs');
 const dir=mkdtempSync(join(tmpdir(),'aurum-stop-')),storage=join(dir,'stop.json'),env={AURUM_DIAG_KEY:'MOCK-OWNER-KEY'};
 try{
  const first=createKillSwitch({storage,env});assert.equal(first.isTradingKilled(),false);assert.equal(first.setTradingKilled(true).ok,true);
  const restarted=createKillSwitch({storage,env});assert.equal(restarted.isTradingKilled(),true);
  assert.equal(restarted.setTradingKilled(false,'wrong').ok,false);assert.equal(createKillSwitch({storage,env}).isTradingKilled(),true);
  writeFileSync(storage,'not-json');assert.equal(createKillSwitch({storage,env}).isTradingKilled(),true);
  // Existing explicit keyed recovery remains a separate operation, never startup.
  const owner=createKillSwitch({storage,env});assert.equal(owner.setTradingKilled(false,env.AURUM_DIAG_KEY).ok,true);assert.equal(createKillSwitch({storage,env}).isTradingKilled(),false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
