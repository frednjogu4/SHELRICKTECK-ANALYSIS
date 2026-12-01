import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {checkSniperArming,createSniperArmSession} from '../../src/sniperarming.js';
const now=1800000000000;
const good={now,local:true,identity:{connected:true,broker:'mt5',brokerLabel:'Exness MT5',accountId:'masked',environment:'demo',authKey:'mt5:bound:demo',syncTsSec:now/1000},
 account:{sniper_arming_supported:true,sniper_entry_contract:'guarded-sniper-v1',journal_account_key:'opaque-binding',pending_orders_count:0,entry_quality_policy:'protected-entry-v1',entry_fee_configured:true,equity:1000,margin_free:900,daily_realized_pl:0},
 snapshot:{at:now,failed:false,positions:[]},permissions:{schema:'mt5-permissions-v1',freshness:'CURRENT',observed_at:now/1000,terminal_connected:true,identity_verified:true,terminal_trade_allowed:true,terminal_tradeapi_disabled:false,account_trade_allowed:true,account_trade_expert:true}};
test('DEMO and REAL support session arming, not entry or auto-close authorization; inputs unchanged',()=>{
 for(const environment of ['demo','real']){
  const input=structuredClone({...good,identity:{...good.identity,environment}}),before=structuredClone(input);
  const result=checkSniperArming(input);assert.equal(result.ok,true);assert.match(result.reason,/no automated orders can pass/);
  assert.equal(result.entryAuthorized,undefined);assert.deepEqual(input,before);
 }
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
const main=readFileSync('src/main.js','utf8');
function fixture(){
 let handler,confirmations=0,scans=0;const events=[];
 const control={checked:true,disabled:false};
 const ctx={mt5SnapshotEpoch:1,sniperExecConfig:{execEnabled:false,authorizedKey:'',autoProfitCloseEnabled:false},
  sniperArmSession:createSniperArmSession(),getActiveBrokerIdentity:()=>good.identity,sniperArmingCheck:()=>checkSniperArming(good),
  $:()=>({addEventListener:(_event,fn)=>{handler=fn;}}),askConfirm:async()=>{confirmations++;return true;},state:{user:'test'},
  saveSniperExecConfig(){},recordPlatformAudit:(...e)=>events.push(e),syncSniperUiControls(){},paintSniperRuntimeStatus(){},toast(){},
  readRulesFromInputs(){},atTimer:null,enableAutoTrade(){scans++;}};
 vm.createContext(ctx);const start=main.indexOf("  $('#sniperExecToggle')?.addEventListener('change'");
 vm.runInContext(main.slice(start,main.indexOf("\n  $('#sniperNetTargetPrimary')",start)),ctx);
 return {ctx,control,events,run:()=>handler({target:control}),counts:()=>({confirmations,scans})};
}
test('actual toggle handler confirms then arms, starts scans once, disarms without broker orders or auto-close',async()=>{
 const f=fixture();await f.run();assert.equal(f.ctx.sniperExecConfig.execEnabled,true);
 assert.equal(f.ctx.sniperExecConfig.autoProfitCloseEnabled,false);assert.equal(f.control.disabled,false);
 assert.deepEqual(f.counts(),{confirmations:1,scans:1});assert.equal(f.events[0][1],'ARMED_FOR_ACCOUNT');
 f.control.checked=false;await f.run();assert.equal(f.ctx.sniperExecConfig.execEnabled,false);assert.equal(f.ctx.sniperExecConfig.authorizedKey,'');
 assert.equal(f.ctx.sniperArmSession.matches(checkSniperArming(good)),false);
});
test('actual toggle handler refuses blocked evidence without confirmation or scans',async()=>{
 const f=fixture();f.ctx.sniperArmingCheck=()=>({ok:false,reason:'Auth-test mode'});await f.run();
 assert.equal(f.ctx.sniperExecConfig.execEnabled,false);assert.equal(f.control.disabled,false);
 assert.deepEqual(f.counts(),{confirmations:0,scans:0});
});
test('actual toggle handles cancellation, connection epoch changes, STOP and thrown confirmation safely',async()=>{
 for(const outcome of ['cancel','disconnect','stop','throw']){
  const f=fixture();f.ctx.askConfirm=async()=>{
   if(outcome==='cancel')return false;
   if(outcome==='disconnect')f.ctx.mt5SnapshotEpoch++;
   if(outcome==='stop'){f.ctx.sniperArmSession.disarm();f.ctx.sniperExecConfig.emergencyHalted=true;}
   if(outcome==='throw')throw Error('UI unavailable');
   return true;
  };
  await f.run();assert.equal(f.ctx.sniperExecConfig.execEnabled,false,outcome);
  assert.equal(f.control.disabled,false);assert.equal(f.counts().scans,0);
  if(outcome==='stop')assert.equal(f.ctx.sniperExecConfig.emergencyHalted,true);
 }
});
test('actual armed check revokes changed/stale evidence and never auto-resumes',async()=>{
 const f=fixture();await f.run();f.ctx.sniperArmingCheck=()=>({ok:false,reason:'Permission stale'});
 f.ctx.isCloudflareReadonlyMode=()=>false;
 const start=main.indexOf('function isSniperExecutionArmedNow()');
 const check=vm.runInContext('('+main.slice(start,main.indexOf('\n/* ---------- 1.',start)).trim()+')',f.ctx);
 assert.equal(check(),false);assert.equal(f.ctx.sniperExecConfig.execEnabled,false);
 f.ctx.sniperArmingCheck=()=>checkSniperArming(good);assert.equal(check(),false);
});
test('persisted preferences cannot carry execution authority or auto-close state',()=>{
 let stored;const ctx={sniperExecConfig:{execEnabled:true,autoProfitCloseEnabled:true,authorizedKey:'secret-session',authorizedBy:'test',authorizedAt:'now',fixedLots:0.01},SNIPER_CFG_STORAGE_KEY:'test',localStorage:{setItem:(_k,v)=>stored=JSON.parse(v)}};
 const start=main.indexOf('function saveSniperExecConfig()');
 vm.runInNewContext(main.slice(start,main.indexOf('\nfunction getActiveBrokerIdentity',start))+'\nsaveSniperExecConfig();',ctx);
 assert.equal(stored.execEnabled,false);assert.equal(stored.authorizedKey,'');assert.equal(stored.autoProfitCloseEnabled,false);assert.equal(stored.fixedLots,0.01);
 assert.equal(ctx.sniperExecConfig.execEnabled,true,'saving preferences does not itself arm or disarm the session');
});
