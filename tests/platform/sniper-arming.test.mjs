import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {checkSniperArming,createSniperArmSession} from '../../src/sniperarming.js';
const now=1800000000000;
const good={now,local:true,identity:{connected:true,broker:'mt5',brokerLabel:'Exness MT5',accountId:'masked',environment:'demo',authKey:'mt5:bound:demo',syncTsSec:now/1000},
 account:{sniper_arming_supported:true,sniper_entry_contract:'guarded-sniper-v1',journal_account_key:'opaque-binding',pending_orders_count:0,entry_quality_policy:'protected-entry-v1',entry_fee_configured:true,equity:1000,margin_free:900,daily_realized_pl:0},
 snapshot:{at:now,failed:false,positions:[]},permissions:{schema:'mt5-permissions-v1',freshness:'CURRENT',observed_at:now/1000,terminal_connected:true,identity_verified:true,terminal_trade_allowed:true,terminal_tradeapi_disabled:false,account_trade_allowed:true,account_trade_expert:true}};
test('DEMO supports session arming only; REAL must use manual review',()=>{
 const input=structuredClone(good),before=structuredClone(input);
 assert.equal(checkSniperArming(input).ok,true);assert.deepEqual(input,before);
 assert.match(checkSniperArming(input).reason,/provider evidence is verified per intent/);
 const real=checkSniperArming({...good,identity:{...good.identity,environment:'real'}});
 assert.equal(real.ok,false);assert.match(real.reason,/REAL automation is disabled/);
});
test('all independent account, bridge, permission, policy and freshness blockers fail closed',()=>{
 const invalid=[{local:false},{identity:{...good.identity,connected:false}},{identity:{...good.identity,authKey:''}},
  {identity:{...good.identity,environment:'unknown'}},{identity:{...good.identity,broker:'deriv'}},
  {identity:{...good.identity,syncTsSec:(now-45001)/1000}},
  ...['sniper_arming_supported','sniper_entry_contract','journal_account_key','entry_quality_policy','entry_fee_configured','pending_orders_count','equity','margin_free','daily_realized_pl'].map(k=>({account:{...good.account,[k]:null}})),
  {account:{...good.account,sniper_arming_supported:false}},{account:{...good.account,equity:'1000'}},
  {account:{...good.account,pending_orders_count:-1}},{account:{...good.account,daily_realized_pl:-10}},
  {permissions:null},{permissions:{...good.permissions,freshness:'BUSY'}},
  {permissions:{...good.permissions,observed_at:(now-45001)/1000}},
  ...['terminal_connected','identity_verified','terminal_trade_allowed','account_trade_allowed','account_trade_expert'].map(k=>({permissions:{...good.permissions,[k]:false}})),
  {permissions:{...good.permissions,terminal_tradeapi_disabled:true}},
  {snapshot:{...good.snapshot,at:now-45001}},{snapshot:{...good.snapshot,at:now+1}},
  {snapshot:{...good.snapshot,positions:null}},{snapshot:{...good.snapshot,failed:true}}];
 for(const patch of invalid){const result=checkSniperArming({...good,...patch});assert.equal(result.ok,false,JSON.stringify(patch));assert.ok(result.reason);}
});
test('arming needs explicit confirmation; disarm and new session never inherit it',async()=>{
 const session=createSniperArmSession(),check=()=>checkSniperArming(good);
 assert.equal(session.matches(check()),false);
 assert.equal((await session.request(check,async()=>false)).ok,false);
 assert.equal(session.matches(check()),false);
 assert.equal((await session.request(check,async()=>true)).ok,true);
 assert.equal(session.matches(check()),true);
 assert.equal(createSniperArmSession().matches(check()),false);
 session.disarm();assert.equal(session.matches(check()),false);
});
test('STOP, account/environment/broker binding changes and stale permissions during confirmation invalidate arming',async()=>{
 for(const mutation of ['stop','identity','binding','environment','stale']){
  const session=createSniperArmSession();let input=structuredClone(good);
  const result=await session.request(()=>checkSniperArming(input),async()=>{
   if(mutation==='stop')session.disarm();
   if(mutation==='identity')input.identity.authKey='different';
   if(mutation==='binding')input.account.journal_account_key='different-server-binding';
   if(mutation==='environment'){input.identity.environment='real';input.identity.authKey='mt5:bound:real';}
   if(mutation==='stale')input.now+=45001;
   return true;
  });assert.equal(result.ok,false,mutation);assert.equal(session.matches(checkSniperArming(input)),false);
 }
});
test('application separates DEMO session arming from locked automatic closes and REAL automation',()=>{
 const main=readFileSync('src/main.js','utf8'),html=readFileSync('index.html','utf8');
 assert.match(main,/const AUTOMATION_REPAIR_LOCK = true/);
 assert.match(html,/Arm DEMO Sniper/);
 const handler=main.slice(main.indexOf("  $('#sniperExecToggle')?.addEventListener"),main.indexOf("  $('#sniperNetTargetPrimary')"));
 assert.match(handler,/sniperArmSession.request\(sniperArmingCheck/);
 assert.match(handler,/Confirm DEMO arming/);
 assert.doesNotMatch(handler,/enableAutoTrade\(|placeBridgeOrder\(/);
 const entry=main.slice(main.indexOf('async function executeSupervisedSniperEntry'),main.indexOf('async function runDynamicProfitTargetWatcher'));
 assert.match(entry,/ident.environment!=='demo'/);
 assert.match(entry,/newsEvidenceTrusted: false/);
});
