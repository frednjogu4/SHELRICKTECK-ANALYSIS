import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {createDemoSniperUI} from '../../src/demosniperui.js';
const main=readFileSync(new URL('../../src/main.js',import.meta.url),'utf8');
const adapter=main.slice(main.indexOf('function initializeRestoredDemoSniper()'),main.indexOf('function syncSniperUiControls()'));
const identity=main.slice(main.indexOf('function getActiveBrokerIdentity()'),main.indexOf('function demoDailyLossOverrideActive('));
function setup(){
 const dom=new JSDOM(readFileSync(new URL('../../index.html',import.meta.url),'utf8'));
 const now=Date.now()/1000,calls=[];
 const account={environment:'demo',account:'••••1523',journal_account_key:'MOCK_BINDING_123456',terminal_connected:true,identity_verified:true,ts:now,
 sniper_backend_contract:'demo-sniper-v1',entry_quality_policy:'protected-entry-v1',entry_fee_configured:true,pending_orders_count:0,equity:1000,margin_free:900,daily_realized_pl:0};
 const state={broker:{type:'mt5',account},mt5LastSnapshotAt:now*1000,mt5SnapshotFailed:false,mt5LivePositions:[]};
 let paints=0,stageStatus='connected',acknowledge;
 dom.window.document.querySelector('#sniperDemoAcknowledgeRestart').addEventListener=(_event,fn)=>acknowledge=fn;
 const context=vm.createContext({RELEASE_POLICY:{executionAvailable:true,reason:"Isolated mocked engine test"},document:dom.window.document,$:s=>dom.window.document.querySelector(s),state,createDemoSniperUI,
 sniperStopGeneration:0,sniperDemoUI:null,sniperSelectedSymbol:'EUR/USD',bySym:{'EUR/USD':{s:'EUR/USD'}},sniperMarketAllowed:()=>true,isCloudflareReadonlyMode:()=>false,
 sniperExecConfig:{sizingMode:'fixed_lots',fixedUsd:10,fixedLots:.01,netProfitTargetUsd:3,marketScope:'ALL'},
 mt5PermissionReport:{freshness:'CURRENT',observed_at:now,terminal_connected:true,identity_verified:true,terminal_trade_allowed:true,terminal_tradeapi_disabled:false,account_trade_allowed:true,account_trade_expert:true},mt5PermissionRefreshFailed:false,
 bridge:{bridgeStatus:()=>({status:stageStatus}),sniperCommand:async(stage,payload)=>{calls.push({stage,payload});return {ok:true,status:stage.toUpperCase(),request_id:'MOCK_REQUEST',data:stage==='arm'?{arm_id:'MOCK_SECRET_ARM',binding:account.journal_account_key,expires_at:now+1800}:stage==='scan'?{candidates:[{ok:true,candidate_id:'MOCK_CANDIDATE'}]}:stage==='preview'?{intent_id:'snp_MOCK_1234567890',preview:{symbol:'EURUSD',side:'BUY',lots:.01,sl:1.1,tp:1.2,risk_amount:1,currency:'USD'}}:{positions:[],closures:[]}};}},
 api:async()=>({enabled:false}),saveSniperExecConfig:()=>{},syncSniperUiControls:()=>{},toast:()=>{},readMt5Identity:()=>({login:'MOCK_LOGIN_1523'}),buildAccountAuthKey:(...args)=>args.join(':'),askConfirm:async()=>true,updateAccountTopBar:()=>paints++,refreshMt5Snapshot:async()=>true});
 vm.runInContext(identity+adapter,context);context.initializeRestoredDemoSniper();
 return {context,state,calls,$:context.$,dom,paints:()=>paints,disconnect:()=>stageStatus='disconnected',acknowledge:()=>acknowledge()};
}
test('the restored lifecycle name is a read-only analysis entry point: it cannot arm, preview or execute',()=>{
 assert.match(adapter,/NOT the old DEMO execution adapter/);
 assert.match(adapter,/mountSniperDashboard\(/);
 assert.doesNotMatch(adapter,/createDemoSniperUI\(|sniperCommand\(|toggleArm\(|placeBridgeOrder\(/);
 assert.match(main,/initializeRestoredDemoSniper\(\); \/\/ Legacy lifecycle name; read-only analysis ONLY\./);
});
test('restored controls use fresh account/permission evidence and masked display identity',{skip:'superseded: the restored DEMO execution adapter (arm/preview/execute) was removed in d8fefd5; initializeRestoredDemoSniper() is now a read-only analysis entry point (see the test above)'},async()=>{
 const f=setup();try{
  assert.equal(f.$('#sniperExecToggle').disabled,false);
  assert.match(f.$('#sniperAuthBadge').textContent,/CONNECTED · NOT ARMED/);
  assert.equal(f.context.getActiveBrokerIdentity().accountId,'••••1523');
  await f.context.sniperDemoUI.toggleArm(true);
  assert.equal(f.$('#sniperExecToggle').checked,true);assert.equal(f.$('#sniperDemoExecute').disabled,true);
  await f.context.sniperDemoUI.review();assert.equal(f.$('#sniperDemoExecute').disabled,false);
  assert.equal(f.calls.find(c=>c.stage==='preview').payload.lots,.01);
  assert.doesNotMatch(f.$('#sniperDemoEvidence').textContent,/MOCK_SECRET_ARM|MOCK_LOGIN/);
  assert.ok(f.paints()>0);
  f.disconnect();f.context.sniperDemoUI.refresh();assert.equal(f.$('#sniperExecToggle').checked,false);assert.equal(f.$('#sniperDemoExecute').disabled,true);
 }finally{f.dom.window.close();}
});
test('same restored interface makes REAL read-only, and stale account evidence cannot look connected',{skip:'superseded: the restored DEMO execution adapter (arm/preview/execute) was removed in d8fefd5; initializeRestoredDemoSniper() is now a read-only analysis entry point (see the test above)'},()=>{
 const f=setup();try{
  f.state.broker.account.environment='real';f.context.sniperDemoUI.refresh();assert.equal(f.$('#sniperExecToggle').disabled,true);assert.match(f.$('#sniperSupDetail').textContent,/REAL_EXECUTION_DISABLED/);
  f.state.broker.account.ts-=46;f.context.sniperDemoUI.refresh();assert.equal(f.context.getActiveBrokerIdentity().connected,false);assert.match(f.$('#sniperAuthBadge').textContent,/BROKER NOT VERIFIED/);
  assert.equal(f.calls.length,0);
 }finally{f.dom.window.close();}
});

test('owner restart acknowledgement never clears backend STOP, arms or sends; repeated STOP during consent keeps local latch',{skip:'superseded: the restored DEMO execution adapter (arm/preview/execute) was removed in d8fefd5; initializeRestoredDemoSniper() is now a read-only analysis entry point (see the test above)'},async()=>{
 for(const mode of ['halted','killed','missing','stop-during-consent','restarted']){
  const f=setup();try{
   f.context.sniperExecConfig.emergencyHalted=true;
   f.state.broker.account.emergency_stopped=mode==='halted'?true:mode==='missing'?undefined:false;
   f.context.api=async()=>({enabled:mode==='killed'});
   f.context.askConfirm=async()=>{if(mode==='stop-during-consent')f.context.sniperStopGeneration++;return true;};
   await f.acknowledge();
   assert.equal(f.context.sniperExecConfig.emergencyHalted,mode!=='restarted',mode);
   assert.equal(f.context.sniperDemoUI.isArmed(),false);assert.equal(f.calls.length,0);
  }finally{f.dom.window.close();}
 }
});
