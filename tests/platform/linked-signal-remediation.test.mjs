import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createSignalLease,signalLeaseState,signalTime} from '../../src/signallease.js';
const main=readFileSync(new URL('../../src/main.js',import.meta.url),'utf8');
const fn=main.slice(main.indexOf('async function preValidateManualTicketDirection('),main.indexOf('\nconst sniperPeakEquityByAccount'));
const reading=()=>({symbol:'EUR/USD',signal:'SELL',confidence:87,entry:10,stop_loss:11,tp1:8,ts:Date.now(),tf:'5m',source:'Exness MT5',revision:'one'});
function setup(scan){const r=reading(),lease=createSignalLease(r);const context={selectedSignalLease:lease,signalLeaseState,revokedSignalLeases:new Set(),state:{mktScan:{[r.symbol]:r}},scanSignalsPreferred:scan,getOrStampEnvelopeForSymbol(){}};vm.createContext(context);vm.runInContext(fn+';this.check=preValidateManualTicketDirection;',context);return {context,r,lease};}
test('typed timestamps and unknown confidence never acquire invented values',()=>{
 for(const v of [[],[1800000000],{},true,false,null,undefined])assert.equal(signalTime(v),null);
 for(const v of [[],{},false,' ',Infinity,-1,101])assert.equal(createSignalLease({...reading(),confidence:v}).strength,null);
 assert.equal(createSignalLease({...reading(),confidence:0}).strength,0);
 assert.equal(createSignalLease({...reading(),source:''}).complete,false);
});
test('lease identity binds provider ID to symbol, revision, timeframe and original levels; duplicate render is stable',()=>{
 const r={...reading(),signalId:'provider-id'};const first=createSignalLease(r);
 assert.equal(first.id,createSignalLease({...r}).id);
 for(const patch of [{symbol:'XAU/USD'},{revision:'two'},{tf:'1m'},{stop_loss:12},{source:'other'}])assert.notEqual(first.id,createSignalLease({...r,...patch}).id);
 assert.equal(Object.isFrozen(first),true);
});
test('WAIT, empty, wrong-symbol and provider errors revoke once; a later direction match never reactivates history',async()=>{
 for(const outcome of ['WAIT','empty','wrong-symbol','error']){
  let recovered=false;const f=setup(async()=>{if(recovered)return [f.r];if(outcome==='error')throw Error('offline');return outcome==='empty'?[]:[{...f.r,signal:outcome==='WAIT'?'WAIT':'SELL',symbol:outcome==='wrong-symbol'?'XAU/USD':'EUR/USD'}];});
  assert.equal((await f.context.check('EUR/USD','SELL')).ok,false,outcome);recovered=true;
  assert.equal((await f.context.check('EUR/USD','SELL')).ok,false,outcome);assert.equal(f.context.revokedSignalLeases.has(f.lease.id),true);
 }
});
test('source or malformed protection cannot borrow a valid original lease',async()=>{
 for(const patch of [{source:'other provider'},{entry:true},{tp1:12},{analysis_status:'INCOMPLETE'}]){
  const f=setup(async()=>[{...f.r,...patch}]);assert.equal((await f.context.check('EUR/USD','SELL')).ok,false);
 }
});
test('late recheck cannot attach to a different selection, renew expiry or rewrite confidence',async()=>{
 let resolve;const f=setup(()=>new Promise(r=>resolve=r));const pending=f.context.check('EUR/USD','SELL');
 const second=createSignalLease({...f.r,revision:'two'});f.context.selectedSignalLease=second;resolve([f.r]);assert.equal((await pending).ok,false);
 const good=setup(async()=>[{...good.r,confidence:50}]);const expires=good.lease.expiresAtMs;
 const report=await good.context.check('EUR/USD','SELL');assert.equal(report.ok,true);assert.equal(report.executionAuthorized,false);assert.equal(good.lease.expiresAtMs,expires);assert.equal(good.lease.strength,87);
});

test('provider rechecks reject missing, malformed, future, stale and regressed source times permanently',async()=>{
 for(const stamp of [null,undefined,true,[],{},' ',Date.now()+60000,Date.now()-300001,Date.now()-1000]){
  const f=setup(async()=>[{...f.r,ts:stamp}]);const report=await f.context.check('EUR/USD','SELL');
  assert.equal(report.ok,false,String(stamp));assert.equal(f.context.revokedSignalLeases.has(f.lease.id),true);
 }
});
