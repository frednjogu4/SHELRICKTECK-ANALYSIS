import test from 'node:test';
import assert from 'node:assert/strict';
import {createPatModule} from '../lib/derivpat.js';
const account={account_id:'MOCK-DEMO',account_type:'demo',currency:'USD'};
const fixture=()=>{let now=100000,status=200;const requests=[];const api=createPatModule({now:()=>now,sessionTtlMs:1000,fetchImpl:async(url,options)=>{requests.push(url);return {ok:status===200,status,json:async()=>status===200?{data:[account]}:{message:'REDACT_ME'}};}});return {api,requests,advance:()=>now+=1001,revoke:()=>status=401};};
test('PAT expiry and token revocation invalidate session without reconnect/replay',async()=>{
 for(const expiry of [true,false]){const f=fixture(),s=await f.api.createSession('MOCK-TOKEN','MOCK-APP');assert.equal(f.api.has(s.sid),true);if(expiry)f.advance();else f.revoke();await assert.rejects(f.api.verify(s.sid),e=>['no_session','bad_pat'].includes(e.code));assert.equal(f.api.has(s.sid),false);}
});
test('PAT bound account cannot switch via frontend accountId or unknown identity defaults',async()=>{
 const f=fixture(),s=await f.api.createSession('MOCK-TOKEN','MOCK-APP');
 await assert.rejects(f.api.quote(s.sid,{accountId:'MOCK-OTHER'}),e=>e.code==='account_mismatch');assert.equal(f.requests.length,1,'mismatched account never reaches OTP');
 const api=createPatModule({fetchImpl:async()=>({ok:true,json:async()=>({data:[{account_id:'MISSING-EVIDENCE'}]})})});await assert.rejects(api.createSession('MOCK-TOKEN','MOCK-APP'),e=>e.code==='identity_unverified');
});
test('REAL PAT session cannot send a buy or close even via direct module calls',async()=>{
 const api=createPatModule({fetchImpl:async()=>({ok:true,json:async()=>({data:[{...account,account_type:'real'}]})})});const s=await api.createSession('MOCK-TOKEN','MOCK-APP');
 await assert.rejects(api.confirm(s.sid,{},{}),e=>e.code==='real_execution_disabled');await assert.rejects(api.close(s.sid,1),e=>e.code==='real_execution_disabled');
});

test('PAT OTP refuses off-provider, credentials, insecure, wrong-mode and missing-OTP URLs before socket construction',async()=>{
 for(const url of ['wss://evil.example/trading/v1/options/ws/demo?otp=MOCK','ws://api.derivws.com/trading/v1/options/ws/demo?otp=MOCK','wss://api.derivws.com/trading/v1/options/ws/real?otp=MOCK','wss://user:pass@api.derivws.com/trading/v1/options/ws/demo?otp=MOCK','wss://api.derivws.com:444/trading/v1/options/ws/demo?otp=MOCK','wss://api.derivws.com/trading/v1/options/ws/demo']){
  let sockets=0;const api=createPatModule({wsImpl:class{constructor(){sockets++;}},fetchImpl:async(path)=>({ok:true,status:200,json:async()=>String(path).includes('/otp')?{websocket_url:url}:{data:[account]}})});
  const {sid}=await api.createSession('MOCK-TOKEN','MOCK-APP');await assert.rejects(api.portfolio(sid,account.account_id));assert.equal(sockets,0);
 }
});
