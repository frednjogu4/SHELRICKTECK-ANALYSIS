import test from 'node:test';
import assert from 'node:assert/strict';
import {bootModuleApp} from '../helpers/module-app.mjs';
const orders=f=>f.frames.filter(m=>['order','order_preview','close','pending','cancel_pending'].includes(m.type));
async function ready(f){
 f.setResponder((m,old)=>m.type==='account'?{...old(m),sniper_arming_supported:true,sniper_entry_contract:'guarded-sniper-v1'}:old(m));
 await f.connect();
}
test('actual app: DEMO session arming requires confirmation; no scan or order starts; STOP revokes it',async()=>{
 const f=await bootModuleApp();try{
  await ready(f);const toggle=f.d.getElementById('sniperExecToggle');assert.equal(toggle.disabled,false);assert.equal(toggle.checked,false);
  toggle.click();await f.flush();assert.match(f.d.querySelector('.cbT').textContent,/DEMO/);assert.equal(toggle.checked,false);
  f.d.querySelector('.cbYes').click();await f.flush();assert.equal(toggle.checked,true);assert.match(f.d.getElementById('sniperRuntimeStatus').textContent,/ARMED.*trusted news/);
  assert.equal(f.d.getElementById('autoProfitCloseChk').disabled,true);assert.deepEqual(orders(f),[]);
  const persisted=JSON.parse(f.w.localStorage.getItem('aurum_sniper_v2'));assert.equal(persisted.execEnabled,false);assert.equal(persisted.authorizedKey,'');assert.equal(persisted.autoProfitCloseEnabled,false);
  f.qa.triggerEmergencyStopAll('QA');await f.flush();assert.equal(toggle.checked,false);assert.equal(toggle.disabled,true);assert.deepEqual(orders(f),[]);
  assert.deepEqual(f.errors,[]);await new Promise(r=>setTimeout(r,300));
 }finally{f.close();}
});
test('actual app: switching to REAL disarms DEMO; manual REAL review never sends an order',async()=>{
 const f=await bootModuleApp();try{
  await ready(f);const toggle=f.d.getElementById('sniperExecToggle');toggle.click();await f.flush();f.d.querySelector('.cbYes').click();await f.flush();assert.equal(toggle.checked,true);
  f.qa.state.broker.account.environment='real';f.qa.syncSniperUiControls();assert.equal(toggle.checked,false);assert.equal(toggle.disabled,true);
  f.qa.setSymbol('EUR/USD');f.qa.state.mktScan['EUR/USD']={symbol:'EUR/USD',signal:'BUY',mtf_signal:'BUY_CONFIRMED',source:'Exness MT5 local candles',latest_candle_time:Date.now()/1000,entry:1.1,stop_loss:1.09,tp1:1.12};
  f.d.getElementById('sniperManualReviewBtn').click();await f.flush();assert.match(f.d.querySelector('.cbT').textContent,/REAL/);f.d.querySelector('.cbYes').click();await f.flush();
  assert.match(f.d.getElementById('sniperManualReviewSummary').textContent,/REVIEW ACKNOWLEDGED.*REAL.*NO ORDER SENT/);assert.deepEqual(orders(f),[]);
  f.d.getElementById('sniperManualReviewBtn').click();await f.flush();f.qa.triggerEmergencyStopAll('QA');f.d.querySelector('.cbYes').click();await f.flush();assert.match(f.d.getElementById('sniperManualReviewSummary').textContent,/REVIEW NOT CONFIRMED/);assert.deepEqual(orders(f),[]);
  assert.deepEqual(f.errors,[]);await new Promise(r=>setTimeout(r,300));
 }finally{f.close();}
});
