import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const main=readFileSync(new URL('../../src/main.js',import.meta.url),'utf8');
const functions=main.slice(main.indexOf('function demoDailyLossOverrideActive('),main.indexOf('function automationSnapshotCheck()'));
function setup(){
  const ident={connected:true,broker:'mt5',environment:'demo',accountId:'123',authKey:'mt5:123:demo'};
  const inputs=Array.from({length:2},()=>({checked:false,disabled:false,closest:()=>({classList:{toggle(){}}})}));
  const audits=[];
  const ctx=vm.createContext({mt5DemoDailyLossOverrideKey:null,getActiveBrokerIdentity:()=>ident,
    $$:()=>inputs,askConfirm:async()=>true,recordPlatformAudit:(...a)=>audits.push(a)});
  vm.runInContext(functions,ctx);
  return{ctx,ident,inputs,audits};
}
test('DEMO bypass defaults off and requires explicit consent; it cannot arm Sniper or send an order',async()=>{
  const {ctx,inputs,audits}=setup();
  assert.equal(ctx.demoDailyLossOverrideActive(),false);
  inputs[0].checked=true;await ctx.changeDemoDailyLossOverride({target:inputs[0]});
  assert.equal(ctx.demoDailyLossOverrideActive(),true);
  assert.ok(inputs.every(i=>i.checked));assert.equal(audits.length,1);
  assert.doesNotMatch(functions,/placeBridgeOrder|placeBridgePendingOrder|execEnabled\s*=/);
  assert.equal(setup().ctx.demoDailyLossOverrideActive(),false,'reload starts with the normal loss cap');
});
test('cancel, REAL/Deriv accounts and account changes cannot receive the DEMO bypass',async()=>{
  for(const mode of ['cancel','real','deriv','changed']){
    const {ctx,ident,inputs}=setup();
    if(mode==='real')ident.environment='real';
    if(mode==='deriv')ident.broker='deriv';
    ctx.askConfirm=async()=>{if(mode==='changed')ident.authKey='mt5:456:demo';return mode!=='cancel';};
    inputs[0].checked=true;await ctx.changeDemoDailyLossOverride({target:inputs[0]});
    assert.equal(ctx.demoDailyLossOverrideActive(),false,mode);
  }
});
test('changing accounts permanently clears the session override; unchecking either control clears both',async()=>{
  const {ctx,ident,inputs}=setup();inputs[0].checked=true;await ctx.changeDemoDailyLossOverride({target:inputs[0]});
  ident.authKey='mt5:456:demo';ctx.paintDemoDailyLossOverride();
  ident.authKey='mt5:123:demo';assert.equal(ctx.demoDailyLossOverrideActive(),false);
  inputs[1].checked=true;await ctx.changeDemoDailyLossOverride({target:inputs[1]});
  inputs[0].checked=false;await ctx.changeDemoDailyLossOverride({target:inputs[0]});
  assert.ok(inputs.every(i=>!i.checked));assert.equal(ctx.demoDailyLossOverrideActive(),false);
});
test('preview and order transports send an explicit override only for DEMO',()=>{
  const text=readFileSync(new URL('../../src/bridge.js',import.meta.url),'utf8');
  for(const [start,end] of [['previewBridgeOrder','placeBridgeOrder'],['placeBridgeOrder','closeBridgeOrder']]){
    const fn=text.slice(text.indexOf('export function '+start+'('),text.indexOf('\nexport function '+end+'(')).replace('export ','');
    const send=vm.runInNewContext('('+fn+')',{verifiedOrderEnvironment:()=>true,frame:p=>p});
    const base={symbol:'EURUSD',side:'BUY',volume:100,lots:0.01,direct:true,manualConfirmed:true,intentId:'overrideIntent12345678'};
    assert.equal(send({...base,environment:'demo'}).demo_daily_loss_override,undefined);
    assert.equal(send({...base,environment:'demo',demoDailyLossOverride:true}).demo_daily_loss_override,true);
    assert.equal(send({...base,environment:'real',demoDailyLossOverride:true}).demo_daily_loss_override,undefined);
  }
});
