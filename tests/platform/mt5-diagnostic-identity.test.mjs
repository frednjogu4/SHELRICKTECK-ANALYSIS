import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFileSync} from 'node:fs';
import {verifiedMt5Account} from '../../src/readonlydiagnostics.js';
const s=readFileSync(new URL('../../src/main.js',import.meta.url),'utf8');
const fn=s.slice(s.indexOf('function getActiveBrokerIdentity()'),s.indexOf('\nfunction demoDailyLossOverrideActive('));
function setup(){const account={environment:'demo',ts:Date.now()/1000,terminal_connected:true,identity_verified:true,login:'PRIVATE12345678',currency:'USD',balance:100,equity:99,margin_free:90,journal_account_key:'isolated-fixture-fingerprint'};const state={broker:{type:'mt5',account}};const ctx={state,verifiedMt5Account,bridge:{bridgeStatus:()=>({status:'connected'})},isCloudflareReadonlyMode:()=>false,buildAccountAuthKey:(...x)=>x.join(':')};vm.createContext(ctx);vm.runInContext(fn+';this.read=getActiveBrokerIdentity;',ctx);return {ctx,account,state};}
test('actual MT5 diagnostic identity is masked, source-fresh and fails closed after socket loss, future or stale evidence',()=>{
 for(const mutate of [f=>f.account.ts-=46,f=>f.account.ts+=1,f=>f.account.identity_verified=false,f=>f.state.mt5SnapshotFailed=true,f=>f.ctx.isCloudflareReadonlyMode=()=>true,f=>f.ctx.bridge.bridgeStatus=()=>({status:'not_running'})]){
  const f=setup();assert.equal(f.ctx.read().connected,true);assert.equal(f.ctx.read().accountId,'••••5678');mutate(f);assert.equal(f.ctx.read().connected,false);
 }
});
test('unknown financials cannot become zero or USD and a masked display ID cannot become an account binding',()=>{
 const f=setup();f.account.balance=null;f.account.equity=true;f.account.margin_free='90';assert.equal(f.ctx.read().balance,null);assert.equal(f.ctx.read().equity,null);assert.equal(f.ctx.read().freeMargin,null);
 f.account.balance=100;delete f.account.currency;delete f.account.journal_account_key;const out=f.ctx.read();assert.equal(out.balance,null);assert.equal(out.currency,null);assert.equal(out.authKey,null);assert.ok(!out.accountId.includes('PRIVATE'));
});
