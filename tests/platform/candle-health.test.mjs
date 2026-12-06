import test from 'node:test';
import assert from 'node:assert/strict';
import {CANDLE_TIMEFRAMES,candleDiagnostic,requestCandleEvidence} from '../../src/candlehealth.js';
import {inspectSniperTimeframe} from '../../src/sniperindicatorproof.js';
const history=async()=>({candles:[]});

test('all six historical timeframes are routed with exact seconds and explicit provenance',async()=>{
 for(const [timeframe,seconds]of Object.entries(CANDLE_TIMEFRAMES)){
  let args;const result=await requestCandleEvidence({symbol:'TEST',timeframe,mt5:false,fetchPublicCandles:async(...a)=>{args=a;return [];}});
  assert.deepEqual(args,['TEST',seconds,260]);assert.equal(result.health.returnedCount,0);assert.match(result.source,/not broker availability/);
 }
});
test('H4 selected MT5 transport failure is not silently replaced with public data or quotes',async()=>{
 let fallback=0;
 await assert.rejects(requestCandleEvidence({symbol:'TEST',timeframe:'H4',mt5:true,
  bridgeHistory:async()=>{throw Object.assign(Error('PRIVATE broker details'),{code:'CANDLE_HISTORY_INSUFFICIENT'});},
  fetchPublicCandles:async()=>{fallback++;return [];}}),e=>{
   assert.equal(e.code,'CANDLE_HISTORY_INSUFFICIENT');assert.equal(e.candleHealth.source,'Exness MT5 local candles');assert.equal(e.candleHealth.timeframe,'H4');assert.doesNotMatch(e.message,/PRIVATE/);return true;
  });assert.equal(fallback,0);
});
test('late history after account switch is discarded, even when request returned candles',async()=>{
 let scope='one';await assert.rejects(requestCandleEvidence({symbol:'TEST',timeframe:'H4',mt5:true,getScope:()=>scope,
  bridgeHistory:async()=>{scope='two';return {candles:[]};}}),{code:'ACCOUNT_CHANGED'});
});
test('no synthetic candles for absent provider series',async()=>{
 await assert.rejects(requestCandleEvidence({symbol:'TEST',timeframe:'H4',mt5:true,bridgeHistory:async()=>({})}),{code:'CANDLE_HISTORY_UNAVAILABLE'});
});
test('arbitrary exception text and forged source cannot leak through chart diagnostics',()=>{
 const d=candleDiagnostic({code:'<PRIVATE>',message:'PASSWORD TOKEN',candleHealth:{source:'PASSWORD',returnedCount:-1}},{source:'PASSWORD',timeframe:'__proto__',requestedCount:260});
 assert.equal(d.code,'CANDLE_PROVIDER_UNAVAILABLE');assert.equal(d.source,'Selected candle provider');assert.equal(d.timeframe,'UNKNOWN');assert.equal(d.returnedCount,null);assert.doesNotMatch(JSON.stringify(d),/PASSWORD|TOKEN|PRIVATE/);
});
test('structured timeout is distinct from unknown provider failure',async()=>{
 for(const e of [Object.assign(Error(),{code:'BRIDGE_RESPONSE_TIMEOUT'}),Object.assign(Error(),{name:'TimeoutError'})]){
  await assert.rejects(requestCandleEvidence({symbol:'TEST',timeframe:'H4',mt5:true,bridgeHistory:async()=>{throw e;}}),{code:'CANDLE_REQUEST_TIMEOUT'});
 }
});
test('unsupported historical timeframe never calls a provider',async()=>{
 let called=false;await assert.rejects(requestCandleEvidence({symbol:'TEST',timeframe:'bad',mt5:true,bridgeHistory:async()=>{called=true;return history();}}),{code:'CANDLE_TIMEFRAME_UNSUPPORTED'});assert.equal(called,false);
});
test('D1 evidence uses real UTC epochs, excludes forming bar and validates the whole supplied series',()=>{
 const now=1800000000,step=86400,end=Math.floor(now/step)*step;
 // Explicit synthetic arithmetic fixtures, not broker candles.
 const rows=Array.from({length:260},(_,i)=>({time:end-(259-i)*step,open:100+i,high:102+i,low:99+i,close:101+i,volume:0}));
 const p=inspectSniperTimeframe('SYNTHETIC','D1',rows,now);assert.equal(p.status,'AVAILABLE');assert.equal(p.latestClosedAt,end-step);assert.equal(p.count,259);
 const bad=rows.map((r,i)=>i===259?{...r,high:0}:r);assert.equal(inspectSniperTimeframe('SYNTHETIC','D1',bad,now).status,'UNAVAILABLE');
});
