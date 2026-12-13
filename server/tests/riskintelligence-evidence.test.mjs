import test from 'node:test';import assert from 'node:assert/strict';
import {analyzeRiskIntelligence} from '../lib/riskintelligence.js';
const now=1800000000000;
const series=()=>Array.from({length:240},(_,i)=>({time:now/1000-(240-i)*300,open:1,high:2,low:.5,close:1+i*.001,volume:100}));
test('strict candle metrics reject bool, string, array, null and nonfinite normalized OHLC/time evidence',()=>{
 assert.equal(analyzeRiskIntelligence({candles:series(),nowMs:now}).ok,true);
 for(const field of ['open','high','low','close','time'])for(const value of [true,false,'1',[1],null,NaN,Infinity]){
  const candles=series();candles[0][field]=value;const r=analyzeRiskIntelligence({candles,nowMs:now});assert.equal(r.ok,false,field+':'+String(value));assert.equal(r.metrics,null);
 }
});
test('future candle series cannot be clamped into fresh evidence or acquire measured metrics',()=>{
 const candles=series().map(c=>({...c,time:c.time+86400}));const r=analyzeRiskIntelligence({candles,nowMs:now});assert.equal(r.ok,false);assert.equal(r.reason,'FUTURE_CANDLE_SERIES');assert.equal(r.metrics,null);
});
