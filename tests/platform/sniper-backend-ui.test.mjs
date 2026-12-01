import test from 'node:test';
import assert from 'node:assert/strict';
import {bootModuleApp} from '../helpers/module-app.mjs';
async function ready(f){
 f.setResponder((m,old)=>{
  if(m.type==='account')return {...old(m),sniper_arming_supported:true,sniper_entry_contract:'guarded-sniper-v1',sniper_backend_contract:'demo-sniper-v1'};
  const reply=(stage,data,status)=>({type:'sniper_result',ok:true,request_id:'MOCK-REQUEST-'+stage,stage,status,code:status,data});
  if(m.type==='sniper_arm')return reply('arm',{arm_id:'MOCK-ARM-ONLY',binding:'mock-binding',expires_at:Date.now()/1000+1800},'ARMED_DEMO');
  if(m.type==='sniper_scan')return reply('scan',{candidates:[{ok:true,candidate_id:'MOCK-CANDIDATE',signal:{symbol:'EURUSD',side:'BUY',candle_close:Date.now()/1000}}]},'SCANNED');
  if(m.type==='sniper_preview')return reply('preview',{intent_id:'snp_MOCK_INTENT_123456789',preview:{symbol:'EURUSD',side:'BUY',lots:.01,sl:1.09,tp:1.12,risk_amount:1,currency:'USD'}},'AWAITING_DEMO_CONFIRMATION');
  if(m.type==='sniper_execute')return reply('execute',{status:'EXECUTED',ack:{deal:9001}},'EXECUTED');
  if(m.type==='sniper_disarm')return reply('disarm',{},'DISARMED');
  return old(m);
 });await f.connect();
}
async function arm(f){f.d.getElementById('sniperExecToggle').click();await f.flush();f.d.querySelector('.cbYes').click();await f.flush();assert.equal(f.d.getElementById('sniperExecToggle').checked,true);}
async function preview(f){f.d.getElementById('sniperBackendStart').click();await f.flush();f.d.getElementById('sniperBackendStop').click();f.d.getElementById('sniperBackendPreview').click();await f.flush();}
test('actual module UI submits only opaque backend intent after separate arm and per-entry confirmation',async()=>{
 const f=await bootModuleApp();try{
  await ready(f);await arm(f);assert.equal(f.frames.filter(m=>m.type==='sniper_execute').length,0);
  await preview(f);assert.match(f.d.getElementById('sniperBackendResult').textContent,/AWAITING_DEMO_CONFIRMATION/);
  f.d.getElementById('sniperBackendExecute').click();await f.flush();assert.equal(f.frames.filter(m=>m.type==='sniper_execute').length,0);
  f.d.querySelector('.cbYes').click();await f.flush();
  const exec=f.frames.filter(m=>m.type==='sniper_execute');assert.equal(exec.length,1);assert.equal(exec[0].intent_id,'snp_MOCK_INTENT_123456789');assert.equal(exec[0].binding,'mock-binding');assert.equal(exec[0].confirmed_demo,true);assert.equal(exec[0].signal_context,undefined);assert.equal(exec[0].news_clear,undefined);
  assert.match(f.d.getElementById('sniperBackendResult').textContent,/EXECUTED/);
  f.d.getElementById('sniperBackendExecute').click();await f.flush();assert.equal(f.frames.filter(m=>m.type==='sniper_execute').length,1);
  assert.equal(f.w.localStorage.getItem('aurum_sniper_v2').includes('MOCK-ARM'),false);assert.deepEqual(f.errors,[]);
 }finally{f.close();}
});
test('backend rejection is exact; STOP during confirmation and REAL/hosted state never submit',async()=>{
 const f=await bootModuleApp();try{
  await ready(f);await arm(f);
  f.setResponder((m,old)=>m.type==='sniper_preview'?{type:'sniper_result',ok:false,request_id:'MOCK-REJECT',stage:'preview',status:'REJECTED',code:'NEWS_STALE_OR_INCOMPLETE'}:old(m));
  await preview(f);assert.match(f.d.getElementById('sniperBackendResult').textContent,/NEWS_STALE_OR_INCOMPLETE/);
  f.qa.state.broker.account.environment='real';f.d.getElementById('sniperBackendStart').click();await f.flush();f.d.getElementById('sniperBackendStop').click();assert.match(f.d.getElementById('sniperBackendResult').textContent,/SCANNING_STOPPED/);
  assert.equal(f.frames.filter(m=>m.type==='sniper_execute').length,0);
  assert.deepEqual(f.errors,[]);
 }finally{f.close();}
 const g=await bootModuleApp();try{await ready(g);await arm(g);await preview(g);g.d.getElementById('sniperBackendExecute').click();await g.flush();g.qa.triggerEmergencyStopAll('QA');g.d.querySelector('.cbYes').click();await g.flush();assert.equal(g.frames.filter(m=>m.type==='sniper_execute').length,0);assert.deepEqual(g.errors,[]);}finally{g.close();}
 const h=await bootModuleApp({hosted:true});try{h.d.getElementById('sniperBackendStart').click();await h.flush();assert.equal(h.frames.filter(m=>m.type?.startsWith('sniper_')).length,0);assert.match(h.d.getElementById('sniperBackendResult').textContent,/DEMO_BACKEND_REQUIRED/);}finally{h.close();}
});
