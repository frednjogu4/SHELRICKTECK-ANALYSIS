import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoSniperUI} from '../../src/demosniperui.js';
function fixture(){
 let clock=1800000000,view;
 const permissions={freshness:'CURRENT',observed_at:clock,terminal_connected:true,identity_verified:true,terminal_trade_allowed:true,terminal_tradeapi_disabled:false,account_trade_allowed:true,account_trade_expert:true};
 const c={executionAvailable:true,hosted:false,connected:true,broker:'mt5',environment:'demo',binding:'MOCK-BINDING',stopped:false,snapshotAt:clock,snapshotFailed:false,positions:[],permissions,
 account:{sniper_backend_contract:'demo-sniper-v1',pending_orders_count:0,entry_quality_policy:'protected-entry-v1',entry_fee_configured:true,equity:1000,margin_free:900,daily_realized_pl:0},
 symbol:'EUR/USD',symbolAllowed:true,selectionKey:'MOCK-SELECTION',usd:10,lots:.01,targetUsd:3};
 const calls=[],confirms=[];let confirm=async(...args)=>{confirms.push(args);return true;};
 let responder=async(stage)=>({type:'sniper_result',ok:true,stage,request_id:'MOCK-REQUEST-'+stage,code:stage.toUpperCase(),status:stage==='execute'?'EXECUTED':stage.toUpperCase(),data:
 stage==='arm'?{arm_id:'MOCK-ARM',binding:c.binding,expires_at:clock+1800}:
 stage==='scan'?{candidates:[{ok:true,candidate_id:'MOCK-CANDIDATE'}]}:
 stage==='preview'?{intent_id:'snp_MOCK_123456789',preview:{symbol:'EURUSD',side:'BUY',lots:.01,sl:1.09,tp:1.12,risk_amount:1,currency:'USD'}}:
 stage==='monitor'?{positions:[{ticket:91,symbol:'EURUSD',costs_verified:true,net_profit:2.5,target_usd:null}],closures:[]}:{}});
 const controller=createDemoSniperUI({context:()=>c,command:async(stage,payload)=>{calls.push({stage,payload});return responder(stage,payload);},confirm:(...args)=>confirm(...args),render:v=>view=v,now:()=>clock});
 return {c,calls,confirms,controller,view:()=>view,setConfirm:fn=>confirm=fn,setResponder:fn=>responder=fn,advance:seconds=>clock+=seconds};
}
test('DEMO arm is distinct from execution; only an opaque preview ID can be explicitly executed once',async()=>{
 const f=fixture();f.controller.refresh();assert.equal(f.view().connected,true);assert.equal(f.view().armed,false);
 await f.controller.toggleArm(true);assert.equal(f.view().armed,true);assert.equal(f.calls.some(c=>c.stage==='execute'),false);
 await f.controller.review();assert.equal(f.view().canExecute,true);
 await f.controller.execute();assert.equal(f.view().last.status,'EXECUTED');assert.equal(f.confirms.length,2);
 const submitted=f.calls.filter(c=>c.stage==='execute');assert.equal(submitted.length,1);assert.deepEqual(submitted[0].payload,{intent_id:'snp_MOCK_123456789',confirmed_demo:true,binding:'MOCK-BINDING',arm_id:'MOCK-ARM'});
 await f.controller.execute();assert.equal(f.calls.filter(c=>c.stage==='execute').length,1);
});
test('REAL, hosted, Deriv, unknown permissions, fees, risk and stale snapshots never arm or send',async()=>{
 const changes=[c=>c.environment='real',c=>c.hosted=true,c=>c.broker='deriv',c=>c.connected=false,c=>c.permissions.terminal_tradeapi_disabled=true,c=>c.account.entry_fee_configured=false,c=>c.account.pending_orders_count=null,c=>c.account.daily_realized_pl=-11,c=>c.snapshotAt-=46];
 for(const change of changes){const f=fixture();change(f.c);await f.controller.toggleArm(true);assert.equal(f.view().armed,false);assert.equal(f.calls.length,0);assert.equal(f.confirms.length,0);}
});
test('backend news rejection is exact, never a browser-cleared READY or entry',async()=>{
 const f=fixture();await f.controller.toggleArm(true);
 f.setResponder(async stage=>stage==='scan'?{ok:true,status:'SCANNED',data:{candidates:[{ok:true,candidate_id:'MOCK'}]}}:{ok:false,status:'REJECTED',code:'NEWS_SIGNING_KEY_REQUIRED'});
 await f.controller.review();assert.equal(f.view().last.code,'NEWS_SIGNING_KEY_REQUIRED');assert.equal(f.view().canExecute,false);assert.equal(f.calls.filter(c=>c.stage==='execute').length,0);
});
test('STOP/disarm/account change during confirmation never submit an entry',async()=>{
 for(const mode of ['stop','disarm','account','market']){
  const f=fixture();await f.controller.toggleArm(true);await f.controller.review();
  let release;f.setConfirm(()=>new Promise(resolve=>release=resolve));const executing=f.controller.execute();await Promise.resolve();
  if(mode==='stop'){f.c.stopped=true;f.controller.stop();}
  if(mode==='disarm')await f.controller.toggleArm(false);
  if(mode==='account'){f.c.binding='OTHER';f.controller.refresh();}
  if(mode==='market')f.c.selectionKey='OTHER';
  release(true);await executing;assert.equal(f.calls.filter(c=>c.stage==='execute').length,0,mode);
 }
});
test('late arm response cannot restore authorization after STOP',async()=>{
 const f=fixture();let release;
 f.setResponder(stage=>stage==='arm'?new Promise(resolve=>release=resolve):Promise.resolve({ok:true,status:'DISARMED',data:{}}));
 const arming=f.controller.toggleArm(true);await Promise.resolve();await Promise.resolve();
 f.c.stopped=true;f.controller.stop();release({ok:true,status:'ARMED_DEMO',data:{arm_id:'LATE',binding:'MOCK-BINDING',expires_at:1800001800}});await arming;
 assert.equal(f.view().armed,false);assert.ok(f.calls.some(c=>c.stage==='disarm'));
});
test('ticket targets require distinct confirmation and disabling clears target without placing/closing an order',async()=>{
 const f=fixture();await f.controller.toggleArm(true);await f.controller.refreshPositions();
 for(const amount of [2,3,4,5,10,4.25]){f.c.targetUsd=amount;await f.controller.target(true);assert.equal(f.view().targetEnabled,true);assert.equal(f.calls.at(-1).payload.ticket,91);assert.equal(f.calls.at(-1).payload.target_usd,amount);}
 await f.controller.target(false);assert.equal(f.view().targetEnabled,false);assert.equal(f.calls.at(-1).stage,'target_clear');assert.equal(f.view().armed,true);
 assert.equal(f.calls.some(c=>['order','close','execute'].includes(c.stage)),false);
});
test('selection/expiry invalidate preview and transport uncertainty is never retried or called EXECUTED',async()=>{
 const f=fixture();await f.controller.toggleArm(true);await f.controller.review();f.advance(31);assert.equal(f.controller.isArmed(),true);await f.controller.execute();assert.equal(f.calls.some(c=>c.stage==='execute'),false);
 f.c.snapshotAt+=31;f.c.permissions.observed_at+=31;await f.controller.review();f.setResponder(async()=>{throw new Error('timeout');});await f.controller.execute();assert.equal(f.view().last.status,'OUTCOME_UNVERIFIED');assert.match(f.view().last.detail,/No automatic retry/);await f.controller.execute();assert.equal(f.calls.filter(c=>c.stage==='execute').length,1);
});
test('history remains inspectable during STOP, while execution stays blocked',async()=>{
 const f=fixture();f.c.stopped=true;await f.controller.history();assert.equal(f.calls.at(-1).stage,'history');await f.controller.toggleArm(true);assert.equal(f.calls.some(c=>c.stage==='arm'),false);
});
