import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {describeMt5ConnectionError,formatMt5ConnectionError} from '../../src/mt5connection.js';

test('broker rejections containing network-like words retain their actual cause',()=>{
 for(const message of ['Account blocked by broker','Market closed','Login refused','Bridge timeout from connector','IDENTITY_BOUND']){
  const error={message,bridgeResponse:true,loginSubmitted:true,diagnostics:{password:'DO_NOT_RENDER'}};
  const r=describeMt5ConnectionError(error);assert.equal(r.kind,'bridge_reply');assert.equal(r.message,message);
  const text=formatMt5ConnectionError(error);assert.doesNotMatch(text,/DO_NOT_RENDER|Bridge not reachable/);
 }
});
test('uncertain authentication outcome never becomes an assertion of an offline bridge',()=>{
 for(const message of ['bridge closed','bridge timeout','Failed to fetch']){
  const r=describeMt5ConnectionError({message,loginSubmitted:true});
  assert.equal(r.kind,'auth_outcome_unknown');assert.match(r.help,/not automatically resubmitted/);
 }
});
test('health protocol response and transport failure are distinguished',()=>{
 assert.equal(describeMt5ConnectionError({connectionStage:'health',bridgeHealthState:'protocol'}).kind,'protocol');
 const r=describeMt5ConnectionError({connectionStage:'health',bridgeHealthState:'unreachable',message:'Bridge not reachable'});
 assert.equal(r.kind,'transport');assert.match(r.help,/START_MT5_AUTH_TEST/);assert.match(r.help,/8788/);
 assert.doesNotMatch(r.help,/Insecure content.*Allow|pause VPN|disable antivirus/);
});
test('unclassified validation or restriction text is not presented as a known network failure',()=>{
 for(const message of ['Trading blocked pending verification','Invalid account','MT5 initialization failed','Operation closed']){
  const r=describeMt5ConnectionError({message});assert.equal(r.kind,'request');assert.equal(r.message,message);
 }
});
test('actual connection-doctor click never reads or sends filled broker login fields',async()=>{
 const main=readFileSync('src/main.js','utf8');
 const start=main.indexOf("{ const bb=document.getElementById('bridgeTestBtn');");
 const end=main.indexOf("$('#guestBtn').onclick",start);
 let click,call;const box={innerHTML:'',classList:{remove(){}}};
 const context={document:{getElementById(id){
  if(id==='bridgeTestBtn')return {addEventListener(event,fn){click=fn;}};
  if(id==='bridgeDoctor')return box;
  if(id==='mt5Url')return {value:'ws://127.0.0.1:8788'};
  if(id==='mt5Token')return {value:'LOCAL_TEST_SECRET'};
  throw new Error('Unexpected field read: '+id);
 }},bridge:{localBridgeWs:()=>assert.fail('URL is filled'),async diagnoseBridge(...args){call=args;return [{ok:true,name:'Health',detail:'Pong'}];}},escHtml:String};
 vm.createContext(context);vm.runInContext(main.slice(start,end),context);await click();
 assert.equal(call[0],'ws://127.0.0.1:8788');assert.equal(call[1],'LOCAL_TEST_SECRET');assert.equal(call[2],null);
 assert.doesNotMatch(box.innerHTML,/LOCAL_TEST_SECRET/);assert.match(box.innerHTML,/No broker login or orders/);
});

test('health requires pong and does not call an arbitrary service reply a running bridge',async()=>{
 const original={WebSocket:globalThis.WebSocket,fetch:globalThis.fetch};
 const sent=[];
 class WS{
  constructor(){queueMicrotask(()=>this.onopen?.());}
  send(raw){const request=JSON.parse(raw);sent.push(request);queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({id:request.id,type:'not_the_bridge'})}));}
  close(){}
 }
 globalThis.WebSocket=WS;globalThis.fetch=async()=>{throw new Error('Offline test');};
 try{
  const bridge=await import('../../src/bridge.js?protocol-health-test');
  const r=await bridge.healthBridge('ws://127.0.0.1:8788','LOCAL_TEST_SECRET');
  assert.equal(r.ok,false);assert.equal(r.state,'protocol');
  assert.ok(sent.length>0);assert.ok(sent.every(m=>m.type==='ping'&&m.password===undefined&&m.token===undefined));
 }finally{Object.assign(globalThis,original);}
});

test('retry connection doctor rejects unrelated protocol and never infers a network cause',async()=>{
 const original={WebSocket:globalThis.WebSocket,fetch:globalThis.fetch};const sent=[];
 try{
  let valid=false,invalidAuth=false;
  globalThis.WebSocket=class{
   constructor(){queueMicrotask(()=>this.onopen?.());}
   send(raw){const m=JSON.parse(raw);sent.push(m);queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({id:m.id,type:valid?(m.type==='ping'?'pong':invalidAuth?'unrelated_protocol':'auth_ok'):'unrelated_protocol'})}));}close(){}
  };
  globalThis.fetch=async()=>({ok:true,status:200,text:async()=>'HTTP service',json:async()=>({type:'unrelated_protocol'})});
  const bridge=await import('../../src/bridge.js?retry-doctor');
  let steps=await bridge.diagnoseBridge('ws://127.0.0.1:8788','MOCK-TOKEN-ONLY',null);
  assert.equal(steps.find(x=>x.name==='Trading socket').ok,false);assert.notEqual(steps.find(x=>x.name==='Bridge token').ok,true);
  valid=true;steps=await bridge.diagnoseBridge('ws://127.0.0.1:8788','MOCK-TOKEN-ONLY',null);
  assert.equal(steps.find(x=>x.name==='Trading socket').ok,true);assert.equal(steps.find(x=>x.name==='Bridge token').ok,true);assert.equal(steps.find(x=>x.name==='MT5 login').ok,null);
  invalidAuth=true;steps=await bridge.diagnoseBridge('ws://127.0.0.1:8788','MOCK-TOKEN-ONLY',null);
  assert.equal(steps.find(x=>x.name==='Bridge token').ok,false);
  assert.ok(sent.every(m=>['ping','auth'].includes(m.type)));assert.doesNotMatch(JSON.stringify(steps),/MOCK-TOKEN-ONLY|antivirus is intercepting|must be running|Nothing else is broken/);
 }finally{Object.assign(globalThis,original);}
});
test('retry errors render bounded redacted message only, not diagnostic payloads',async()=>{
 const {safeBrokerError}=await import('../../src/moduleevidence.js');
 const text=safeBrokerError({message:'Account 12345678 failed token=SUPERSECRET password="two words" XLOCALX',diagnostics:{password:'DO_NOT_RENDER'}},{secrets:['XLOCALX']});
 assert.match(text,/••••5678/);assert.doesNotMatch(text,/SUPERSECRET|two words|XLOCALX|12345678|DO_NOT_RENDER/);assert.ok(safeBrokerError({message:'x'.repeat(1000)}).length<=400);
});
