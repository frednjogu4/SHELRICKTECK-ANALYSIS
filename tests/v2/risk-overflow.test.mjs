import test from 'node:test';
import assert from 'node:assert/strict';
import {checkRisk} from '../../server/v2/risk.js';
import {syntheticSnapshot} from '../../server/v2/fixtures.js';
import {analyze} from '../../server/v2/signals.js';
function args(){const s=syntheticSnapshot();return {signal:analyze(s),quote:s.quote,equity:10000,dayStartEquity:10000,dailyLoss:0,positions:0,consecutiveLosses:0,stopped:false};}
test('synthetic risk refuses monetary overflow; even a valid model never authorizes broker execution',()=>{
 const valid=checkRisk(args());assert.equal(valid.ok,true);assert.equal(valid.executionAuthorized,false);assert.ok(Number.isFinite(valid.units));
 const overflow=checkRisk({...args(),equity:1e308,dayStartEquity:1e308});assert.equal(overflow.ok,false);assert.equal(overflow.executionAuthorized,false);
});
test('simulation risk preserves protected loss, daily, exposure and three-loss boundaries for both sides',()=>{
 for(const side of ['BUY','SELL']){
  const a=args();if(side==='SELL'){const e=a.signal.entry;a.signal={...a.signal,direction:'SELL',sl:2*e-a.signal.sl,tp1:2*e-a.signal.tp1,tp2:2*e-a.signal.tp2};}
  for(const patch of [{equity:null},{equity:true},{positions:1},{positions:.5},{dailyLoss:100},{consecutiveLosses:3},{stopped:null}])assert.equal(checkRisk({...a,...patch}).ok,false);
  const r=checkRisk(a);assert.equal(r.ok,true);assert.ok(r.plannedLoss<=a.equity*.0025);assert.ok(r.netRR>=2);assert.equal(r.executionAuthorized,false);
 }
});
