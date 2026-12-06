import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {systemStatus, nullableNumber, STATUS_NAMES} from '../../src/systemstatus.js';
import {readWatchlist} from '../../src/watchlist.js';
import {validatePublicCandles} from '../../src/candlevalidation.js';
import {RELEASE_POLICY,installReadOnlyControls} from '../../src/releasepolicy.js';
import {createDemoSniperUI} from '../../src/demosniperui.js';
import {formatMt5Permissions} from '../../src/mt5permissions.js';

const now=1800000000;
const account={ts:now,terminal_connected:true,identity_verified:true,environment:'demo',balance:null,equity:null};
const permissions={freshness:'CURRENT',observed_at:now,terminal_connected:true,identity_verified:true,terminal_trade_allowed:true,terminal_tradeapi_disabled:false,account_trade_allowed:true,account_trade_expert:true};
const status=extra=>systemStatus({now,transport:'connected',account,permissions,...extra});

test('release policy is immutable, analysis-only and independent of terminal permission',()=>{
 assert.equal(RELEASE_POLICY.executionAvailable,false);assert.equal(RELEASE_POLICY.automaticClosures,false);
 assert.throws(()=>RELEASE_POLICY.executionAvailable=true,TypeError);
 const s=status();assert.equal(s.broker,'CONNECTED');assert.equal(s.execution,'UNAVAILABLE');assert.equal(s.permissions,'CONNECTED');
 assert.equal(s.emergencyStop,'UNKNOWN');assert.equal(s.heartbeat,'UNKNOWN');
});
test('socket success never invents account authentication or missing balances',()=>{
 assert.equal(status({account:null}).broker,'UNKNOWN');
 assert.equal(status({account:{...account,identity_verified:null}}).broker,'UNKNOWN');
 for(const value of [null,undefined,'','   ',true,false,NaN,Infinity])assert.equal(nullableNumber(value),null);
 assert.equal(status().balance,null);assert.equal(status().equity,null);
 assert.equal(status({account:{...account,balance:0,equity:0}}).balance,0);
});
test('snapshot stale, failed and disconnected states suppress cached financial values',()=>{
 for(const [extra,expected] of [[{account:{...account,ts:now-46,balance:100}},'STALE'],[{snapshotFailed:true},'ERROR'],[{transport:'not_running'},'DISCONNECTED'],[{transport:'connecting'},'CONNECTING']]){
  const s=status(extra);assert.equal(s.broker,expected);assert.equal(s.balance,null);
 }
});
test('permission freshness and revoked/missing flags fail closed independently of account',()=>{
 for(const [extra,expected] of [[{permissions:{...permissions,observed_at:now-46}},'STALE'],[{permissionFailed:true},'ERROR'],[{permissions:{...permissions,account_trade_expert:false}},'ERROR'],[{permissions:{...permissions,account_trade_expert:null}},'UNKNOWN']]){
  const s=status(extra);assert.equal(s.broker,'CONNECTED');assert.equal(s.permissions,expected);
 }
});
test('STOP and release unavailability never masquerade as disconnect or imply a clear latch',()=>{
 for(const stop of [true,false,null]){const s=status({emergencyStopped:stop});assert.equal(s.broker,'CONNECTED');assert.equal(s.execution,'UNAVAILABLE');assert.equal(s.emergencyStop,stop===true?'LATCHED':stop===false?'CLEAR':'UNKNOWN');}
 const paused=status({browserPaused:true,emergencyStopped:false});assert.equal(paused.browserPaused,true);assert.equal(paused.emergencyStop,'CLEAR','a browser pause cannot latch backend STOP');
 const hosted=status({hosted:true});assert.equal(hosted.broker,'UNAVAILABLE');assert.equal(hosted.transport,'UNAVAILABLE');
});
test('public feed state expires without requiring broker authentication; every state uses documented vocabulary',()=>{
 assert.equal(status({market:'live',lastTickAt:now*1000,account:null}).market,'CONNECTED');
 assert.equal(status({market:'live',lastTickAt:(now-31)*1000}).market,'STALE');
 assert.equal(status({market:'live',lastTickAt:(now+1)*1000}).market,'STALE');
 for(const value of ['idle','live','error','unavailable','connecting','closed'])assert.ok(STATUS_NAMES.includes(status({market:value}).market));
});
test('read model cannot leak raw account identifiers or unknown response fields',()=>{
 const serialized=JSON.stringify(status({account:{...account,login:'SECRET_LOGIN',password:'SECRET_PASSWORD',server:'SECRET_SERVER'}}));
 assert.doesNotMatch(serialized,/SECRET/);
});
test('watchlist preserves empty choice, normalizes and deduplicates without mutating stored data',()=>{
 const rows=[{id:'EUR/USD',n:'Euro',tv:'FX:EURUSD',live:true},{id:'EUR/USD',tv:'FX:EURUSD'},null,{id:'BAD',tv:'javascript:alert(1)'}];
 const original=JSON.stringify(rows),parsed=readWatchlist(rows);
 assert.equal(parsed.entries.length,1);assert.ok(parsed.error);assert.equal(JSON.stringify(rows),original);
 assert.deepEqual(readWatchlist([],rows).entries,[]);assert.ok(readWatchlist({}).error);
 assert.deepEqual(readWatchlist(null,[rows[0]]).entries,[rows[0]]);
});
const bars=[{epoch:100,open:10,high:12,low:9,close:11},{epoch:160,open:11,high:13,low:10,close:12}];
test('public candle history validates exact OHLC without inventing or silently dropping corrupt rows',()=>{
 assert.equal(validatePublicCandles(bars).length,2);
 for(const rows of [[],null,[bars[1],bars[0]],[bars[0],bars[0]],[{...bars[0],open:null}],[{...bars[0],high:8}],[{...bars[0],close:Infinity}],[{...bars[0],epoch:true}]])assert.throws(()=>validatePublicCandles(rows));
 assert.deepEqual(bars[0],{epoch:100,open:10,high:12,low:9,close:11});
});
test('static and dynamically inserted execution controls stay disabled, without disabling read-only refresh',async()=>{
 const dom=new JSDOM('<button id="placeOrderBtn">Order</button><button id="pendingRefreshBtn">Refresh</button>');
 const dispose=installReadOnlyControls(dom.window.document);
 try{
  assert.equal(dom.window.document.querySelector('#placeOrderBtn').disabled,true);
  assert.equal(dom.window.document.querySelector('#pendingRefreshBtn').disabled,false);
  dom.window.document.body.insertAdjacentHTML('beforeend','<button data-cancel-pending="1">Cancel</button>');
  await new Promise(r=>dom.window.setTimeout(r,0));
  const cancel=dom.window.document.querySelector('[data-cancel-pending]');assert.equal(cancel.disabled,true);
  let submitted=false;cancel.addEventListener('click',()=>submitted=true);cancel.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));assert.equal(submitted,false);
 }finally{dispose();dom.window.close();}
});
test('analysis-only Sniper can inspect a candidate during STOP without permissions, arming or previewing',async()=>{
 let view;const calls=[];
 const c={connected:true,broker:'mt5',environment:'real',binding:'mock-binding',stopped:true,executionAvailable:false,
 account:{sniper_backend_contract:'demo-sniper-v1'},symbol:'EUR/USD',symbolAllowed:true};
 const controller=createDemoSniperUI({context:()=>c,command:async(stage)=>{calls.push(stage);return {ok:true,status:'ANALYSIS_ONLY',data:{candidates:[]}};},confirm:()=>assert.fail('No execution consent in analysis release'),render:v=>view=v});
 controller.refresh();assert.equal(view.canArm,false);assert.equal(view.canReview,true);
 await controller.review();assert.deepEqual(calls,['analysis']);assert.equal(view.canExecute,false);
 await controller.toggleArm(true);await controller.execute();await controller.target(true);assert.deepEqual(calls,['analysis']);assert.equal(c.stopped,true);
});
test('release permission descriptions explicitly say unavailable rather than implying authorization',()=>{
 const text=formatMt5Permissions({schema:'mt5-permissions-v1',...permissions,app_automated_entries:'UNAVAILABLE_RELEASE_POLICY',app_automatic_position_management:'UNAVAILABLE_RELEASE_POLICY'},{connected:true,now:now*1000});
 assert.match(text,/UNAVAILABLE — analysis-only release/);assert.match(text,/automatic closures disabled/);assert.match(text,/NOT execution authorization/);
});
