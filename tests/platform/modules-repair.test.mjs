import test from 'node:test';
import assert from 'node:assert/strict';
import {bootModuleApp} from '../helpers/module-app.mjs';
import {sniperSignalEvidence,brokerConnectionView,safeBrokerDiagnostics} from '../../src/moduleevidence.js';
import {sniperEntryReadiness} from '../../src/sniperreadiness.js';
const signal=()=>({symbol:'EUR/USD',source:'Exness MT5 local candles',data_source:'Exness MT5 local candles · EURUSD',signal:'BUY',mtf_signal:'BUY_CONFIRMED',entry:1.1,stop_loss:1.09,tp1:1.12,tf:'MTF 1m/5m/1h',latest_candle_time:Date.now()/1000-10});
const forbidden=frames=>frames.filter(m=>['order','close','place_pending','cancel_pending','preview_order'].includes(m.type));
test('actual app: both navigation routes, unique IDs, symbol/search/detail/timeframe/filter/monitor controls initialize',async()=>{
 const f=await bootModuleApp();try{
  for(const view of ['automation','sniper']){f.d.querySelector('.nav-item[data-view="'+view+'"]').click();assert.equal(f.d.querySelector('.view.active').id,'view-'+view);}
  const ids=[...f.d.querySelectorAll('#view-automation [id], #view-sniper [id]')].map(e=>e.id);assert.equal(new Set(ids).size,ids.length);
  f.d.getElementById('sniperPickerToggle').click();
  const search=f.d.getElementById('sniperMarketSearch');search.value='EUR/USD';search.dispatchEvent(new f.w.Event('input'));
  const watch=f.d.querySelector('[data-sniper-watch="EUR/USD"]');assert.ok(watch);watch.click();
  f.qa.state.mktScan['EUR/USD']=signal();f.d.querySelector('[data-sniper-view="EUR/USD"]').click();
  assert.match(f.d.getElementById('sniperSelectedDetail').textContent,/VERIFIED/);
  const tf=f.d.getElementById('sniperTimeframe');tf.value='1h';tf.dispatchEvent(new f.w.Event('change'));
  assert.match(f.d.getElementById('sniperSelectedDetail').textContent,/WAIT.*timeframe/);
  f.d.getElementById('sniperMonitorToggle').click();assert.match(f.d.getElementById('sniperMonitorToggle').textContent,/Stop/);f.d.getElementById('sniperMonitorToggle').click();assert.match(f.d.getElementById('sniperMonitorToggle').textContent,/Start/);
  const scope=f.d.getElementById('sniperMarketScope');scope.value='FOREX';scope.dispatchEvent(new f.w.Event('change'));f.d.getElementById('sniperSaveRulesBtn').click();assert.equal(JSON.parse(f.w.localStorage.getItem('aurum_sniper_v2')).marketScope,'FOREX');
  f.d.getElementById('sniperRefreshMarkets').click();await f.flush();assert.equal(f.d.getElementById('sniperRefreshMarkets').disabled,false);
  assert.deepEqual(forbidden(f.frames),[]);assert.deepEqual(f.errors,[]);
 }finally{f.close();}
});
test('actual app: stale/future/invalid/unconfirmed setup never displays current entry levels',async()=>{
 const f=await bootModuleApp();try{f.qa.setSymbol('EUR/USD');for(const patch of [{latest_candle_time:Date.now()/1000-3600},{latest_candle_time:Date.now()/1000+1},{mtf_signal:'UNCONFIRMED'},{stop_loss:null},{fallback:true}]){
  f.qa.state.mktScan['EUR/USD']={...signal(),...patch};f.qa.renderSniperSelectedDetail();const text=f.d.getElementById('sniperSelectedDetail').textContent;assert.match(text,/WAIT|UNKNOWN|BLOCKED/);assert.doesNotMatch(text,/ENTRY REFERENCE/);
 }}finally{f.close();}
});
test('actual app: same authenticated broker projection, independent permissions, readiness quote only, disconnect clears stale status',async()=>{
 const f=await bootModuleApp();try{
  await f.connect();f.d.querySelector('[data-view="automation"]').click();assert.match(f.d.getElementById('sniperSupDetail').textContent,/Authenticated EXNESS/);
  assert.match(f.d.getElementById('mt5Status').textContent,/authenticated/);
  f.qa.state.mktScan['EUR/USD']=signal();f.qa.setSymbol('EUR/USD');
  f.frames.length=0;f.d.getElementById('sniperEntryCheckBtn').click();await f.flush();
  assert.ok(f.qa.preparation());assert.equal(f.qa.preparation().entryAuthorized,false);assert.ok(f.frames.some(m=>m.type==='quote'&&m.symbols?.[0]==='EUR/USD'));assert.equal(f.frames.filter(m=>m.type==='login').length,0);
  const text=f.d.getElementById('sniperEntryReadiness').textContent;for(const name of ['Quote freshness','Spread / stop distance','Order-specific margin','Monetary stop risk','Permission: terminal_tradeapi_disabled'])assert.ok(text.includes(name));
  f.qa.setPermissions({...f.permissions(),terminal_tradeapi_disabled:true,account_trade_expert:false});
  f.d.getElementById('sniperEntryCheckBtn').click();await f.flush();assert.match(f.d.getElementById('sniperEntryReadiness').textContent,/BLOCKED · Permission: terminal_tradeapi_disabled/);
  f.qa.clearMt5AuthView();assert.doesNotMatch(f.d.getElementById('sniperSupDetail').textContent,/Authenticated EXNESS|Connected to EXNESS/);assert.match(f.d.getElementById('sniperEntryReadiness').textContent,/UNKNOWN/);assert.equal(f.qa.preparation(),null);
  assert.deepEqual(forbidden(f.frames),[]);
 }finally{f.close();}
});
test('actual app: pending evidence unavailable fails snapshot; late failed refresh cannot poison new session',async()=>{
 const f=await bootModuleApp();try{await f.connect();f.setResponder((m,old)=>m.type==='pending_orders'?{type:'error',message:'Pending exposure unavailable'}:old(m));assert.equal(await f.qa.refreshMt5Snapshot(),false);assert.equal(f.qa.state.mt5SnapshotFailed,true);
 f.setResponder((m,old)=>m.type==='account'?null:old(m));
 const oldRefresh=f.qa.refreshMt5Snapshot();await f.flush();f.qa.clearMt5AuthView();
 f.qa.state.broker={type:'mt5',account:{environment:'real',journal_account_key:'new-binding'}};f.qa.setSnapshotFailed(false);
 f.replyLater('account',{type:'error',message:'Late old-account failure'});await oldRefresh;
 assert.equal(f.qa.state.mt5SnapshotFailed,false,'old failure cannot poison the replacement session');
 assert.equal(f.qa.state.broker.account.journal_account_key,'new-binding');assert.deepEqual(forbidden(f.frames),[]);
 }finally{f.close();}
});
test('actual app: programmatic arming/auto-close events cannot enable automation or submit any order',async()=>{
 const f=await bootModuleApp();try{await f.connect();for(const id of ['sniperExecToggle','autoProfitCloseChk']){const el=f.d.getElementById(id);assert.equal(el.disabled,true);el.checked=true;el.dispatchEvent(new f.w.Event('change'));assert.equal(el.checked,false);}
 assert.equal((await f.qa.executeSupervisedSniperEntry({symbol:'EUR/USD'})).status,'halted');await f.qa.runDynamicProfitTargetWatcher();assert.deepEqual(forbidden(f.frames),[]);
 const stored=JSON.stringify({...f.w.localStorage});assert.doesNotMatch(stored,/MOCK-PASSWORD-ONLY|MOCK-TOKEN-ONLY/);assert.deepEqual(f.errors,[]);
 }finally{f.close();}
});
test('evidence projection: no transport/auth contradiction, source suffix supported, secrets dropped',()=>{
 assert.equal(brokerConnectionView({broker:{type:'mt5',account:{environment:'demo',login:'12345678',server:'Exness-Mock',currency:'USD',terminal_connected:true,identity_verified:true,ts:Date.now()/1000}},transport:'error'}).authenticated,false);
 const view=brokerConnectionView({broker:{type:'mt5',account:{environment:'demo',login:'12345678',server:'Exness-Mock',currency:'USD',terminal_connected:true,identity_verified:true,ts:Date.now()/1000}},transport:'connected'});assert.match(view.mt5Label,/••••5678/);assert.doesNotMatch(view.mt5Label,/12345678/);
 assert.equal(sniperSignalEvidence(signal()).ok,true);
 assert.deepEqual(safeBrokerDiagnostics({password:'SECRET',token:'SECRET',apiKey:'SECRET',status:'failed',binding:{bound:true,account_masked:'12345678'}}),{status:'failed',binding:{bound:true,account_masked:'••••5678',requested_account_matches:undefined,requested_server_matches:undefined}});
});
test('readiness table reports unavailable/future/restricted evidence explicitly without authorization',()=>{
 for(const permissions of [null,{schema:'mt5-permissions-v1',freshness:'CURRENT',observed_at:Date.now()/1000+1},{schema:'mt5-permissions-v1',freshness:'REFRESH_FAILED',observed_at:Date.now()/1000}]){
  const r=sniperEntryReadiness({permissions});assert.equal(r.ready,false);assert.equal(r.entryAuthorized,false);assert.equal(r.autoCloseAuthorized,false);assert.equal(r.checks.find(c=>c.name==='MT5 permissions').status,'UNKNOWN');
  for(const name of ['Order-specific margin','Monetary stop risk / net reward','Quote freshness'])assert.equal(r.checks.find(c=>c.name===name).status,'UNKNOWN');
 }
});

test('retry actual app: Connect card click retains authoritative label, disconnect removes visible setups',async()=>{
 const f=await bootModuleApp();try{
  f.d.querySelector('[data-view="automation"]').click();
  for(const id of ['mt5AccountMode','exnessAccountMode'])f.d.getElementById(id).value='demo';
  for(const [id,value] of Object.entries({mt5Login:'1234',mt5Pass:'MOCK-PASSWORD-ONLY',mt5Server:'Exness-Mock',mt5Token:'MOCK-TOKEN-ONLY'}))f.d.getElementById(id).value=value;
  const button=f.d.querySelector('.conn-btn[data-conn="mt5"]');button.click();
  for(let n=0;n<80&&button.disabled;n++)await f.flush();
  assert.equal(button.disabled,false);assert.equal(button.textContent,'Disconnect');assert.match(f.d.getElementById('mt5Status').textContent,/authenticated.*••••1234/);
  f.d.querySelector('[data-view="sniper"]').click();f.d.getElementById('sniperPickerToggle').click();
  await new Promise(r=>setTimeout(r,400));
  f.qa.state.mktScan['EUR/USD']=signal();f.d.querySelector('[data-sniper-watch="EUR/USD"]').click();f.d.querySelector('[data-sniper-view="EUR/USD"]').click();
  assert.ok(f.d.querySelector('#sniperSignalList table'));
  button.click();await f.flush();assert.equal(button.textContent,'Connect bridge');
  assert.equal(f.d.querySelector('#sniperSignalList table'),null);assert.doesNotMatch(f.d.getElementById('sniperSelectedDetail').textContent,/ENTRY REFERENCE/);
  assert.deepEqual(forbidden(f.frames),[]);assert.deepEqual(f.errors,[]);
 }finally{f.close();}
});
test('retry actual app: rendered levels and alerts expire without monitoring or another interaction',async()=>{
 const f=await bootModuleApp();try{
  f.d.querySelector('[data-view="sniper"]').click();f.d.getElementById('sniperPickerToggle').click();await new Promise(r=>setTimeout(r,400));
  f.qa.state.mktScan['EUR/USD']=signal();f.d.querySelector('[data-sniper-watch="EUR/USD"]').click();f.d.querySelector('[data-sniper-view="EUR/USD"]').click();
  assert.match(f.d.getElementById('sniperSelectedDetail').textContent,/ENTRY REFERENCE/);assert.ok(f.d.querySelector('#sniperSignalList table'));
  const now=f.w.Date.now();f.w.Date.now=()=>now+301000;await new Promise(r=>setTimeout(r,2200));
  assert.match(f.d.getElementById('sniperSelectedDetail').textContent,/WAIT.*Stale signal/);assert.equal(f.d.querySelector('#sniperSignalList table'),null);
  assert.equal(f.d.getElementById('sniperMonitorToggle').textContent,'Start monitoring');assert.deepEqual(forbidden(f.frames),[]);assert.deepEqual(f.errors,[]);
 }finally{f.close();}
});
test('retry actual app: read-only refresh surfaces actual failure and clears it on recovery',async()=>{
 const f=await bootModuleApp();try{await f.connect();
  let fail=true;f.setResponder((m,old)=>fail&&['pending_orders','diagnostics'].includes(m.type)?{type:'error',message:m.type==='diagnostics'?'Terminal diagnostics unavailable':'Pending exposure unavailable'}:old(m));
  assert.equal(await f.qa.refreshMt5Snapshot(true),false);await f.qa.refreshMt5Permissions();
  assert.match(f.d.getElementById('brokerRefreshStatus').textContent,/Pending exposure unavailable/);assert.match(f.d.getElementById('mt5PermissionStatus').textContent,/Terminal diagnostics unavailable/);
  fail=false;assert.equal(await f.qa.refreshMt5Snapshot(),true);await f.flush();await f.qa.refreshMt5Permissions();
  assert.equal(f.d.getElementById('brokerRefreshStatus').textContent,'');assert.doesNotMatch(f.d.getElementById('mt5PermissionStatus').textContent,/Refresh error/);assert.deepEqual(forbidden(f.frames),[]);
 }finally{f.close();}
});
test('retry projection: Deriv PAT schema uses masked verified account ID',()=>{
 const r=brokerConnectionView({broker:{type:'deriv',accountId:'CR12345678',verifiedAt:Date.now(),environment:'demo',account:{account_id:'CR12345678',currency:'USD'}}});
 assert.match(r.derivLabel,/••••5678/);assert.doesNotMatch(r.derivLabel,/UNKNOWN|CR12345678/);
});
test('retry actual app: mocked local Deriv PAT card connects/disconnects with masked schema identity',async()=>{
 const f=await bootModuleApp();try{
  const primary={account_id:'CR12345678',account_type:'demo',currency:'USD',balance:1000};
  f.w.fetch=async(path)=>new Response(JSON.stringify(String(path).includes('/api/deriv/pat/session')?{sid:'MOCK-SESSION',verifiedAt:Date.now(),expiresAt:Date.now()+1800000,primary,accounts:[primary],environment:'demo',limits:{}}:{error:'offline QA'}),{status:String(path).includes('/api/deriv/pat/session')?200:503,headers:{'content-type':'application/json'}});
  f.d.querySelector('[data-view="automation"]').click();f.d.getElementById('derivToken').value='MOCK-DERIV-SECRET';f.d.getElementById('derivApp').value='MOCK-APP';
  const button=f.d.querySelector('.conn-btn[data-conn="deriv"]');button.click();for(let n=0;n<80&&button.disabled;n++)await f.flush();
  assert.equal(button.textContent,'Disconnect');assert.match(f.d.getElementById('derivStatus').textContent,/••••5678/);assert.doesNotMatch(f.d.getElementById('derivStatus').textContent,/UNKNOWN|CR12345678/);
  assert.doesNotMatch(JSON.stringify({...f.w.localStorage}),/MOCK-DERIV-SECRET/);
  button.click();await f.flush();assert.equal(button.textContent,'Connect Deriv');assert.match(f.d.getElementById('derivStatus').textContent,/not authenticated/);assert.deepEqual(forbidden(f.frames),[]);assert.deepEqual(f.errors,[]);
 }finally{f.close();}
});
