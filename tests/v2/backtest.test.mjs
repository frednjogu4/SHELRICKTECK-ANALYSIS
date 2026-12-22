import test from 'node:test';
import assert from 'node:assert/strict';
import {runBacktest,exitOnBar} from '../../server/v2/backtest.js';
import {validateHistory,historicalSnapshot} from '../../server/v2/history.js';
import {config} from '../../server/v2/config.js';
import {checkRisk} from '../../server/v2/risk.js';
import {syntheticSnapshot} from '../../server/v2/fixtures.js';
import {analyze} from '../../server/v2/signals.js';

function history(count=300){
  const anchor=1704067200,frames={};
  for(const tf of ['M1','H1','H4']){
    const sec=config.timeframes[tf],start=tf==='M1'?anchor:anchor-240*sec;
    const length=tf==='M1'?count:242+Math.ceil(count*60/sec);
    frames[tf]=Array.from({length},(_,i)=>({time:start+i*sec,open:100,high:100.01,low:99.99,close:100,spread:0.0002,volume:1}));
  }
  return {schema:'sniper-history-v1',synthetic:true,source:'TEST_FIXTURE',pair:'XAUUSD',frames,
    costs:{unitValueUsd:1,unitStep:0.001,minimumUnits:0.001,maximumUnits:10000,commissionPerUnitUsd:0.001,slippagePrice:0.0001}};
}
function strategy(s){const c=s.frames.M1.at(-1);return {direction:'BUY',entry:c.close+c.spread/2,sl:99.9,tp1:100.4,tp2:100.6,atr:1,confidence:8,confirmations:['TREND','STRUCTURE_BREAK','CLOSED_TRIGGER'],candleState:'CLOSED',candleTime:c.time,reason:'TEST_ONLY'};}
for(const [name,change] of [
 ['missing spread',h=>delete h.frames.M1[2].spread],['bad OHLC',h=>h.frames.M1[2].low=101],['reordered history',h=>h.frames.M1.reverse()],['duplicate candle',h=>h.frames.M1[2].time=h.frames.M1[1].time],['missing costs',h=>delete h.costs],['false source label',h=>h.synthetic=false],['unknown pair',h=>h.pair='UNKNOWN'],['short history',h=>h.frames.H4=h.frames.H4.slice(0,3)]
])test('backtest rejects '+name,()=>{const h=history();change(h);assert.throws(()=>runBacktest(h));});
test('snapshots expose only closed past bars on every timeframe',()=>{const h=history(),now=(h.frames.M1[0].time+60)*1000;const s=historicalSnapshot(h,'M1',now);for(const [tf,rows]of Object.entries(s.frames))assert.ok(rows.every(r=>(r.time+config.timeframes[tf])*1000<=now));assert.equal(s.frames.M1.length,1);});
test('default strategy performs actual calculations without scripted profit or fabricated trades',()=>{const r=runBacktest(history());assert.equal(r.strategy,'V2_CLOSED_CANDLE_CONFLUENCE');assert.equal(r.inSample.trades.length,0);assert.equal(r.outOfSample.metrics.winRate,null);assert.equal(r.realEligible,false);assert.equal(r.brokerDemoEvidence,false);assert.equal(r.syntheticInput,true);assert.equal(r.statisticalCriteriaMet,false);});
test('trade construction uses next bar open, SL first if both touched, risk <=0.25%, and three-loss halt',()=>{const h=history();for(const r of h.frames.M1){r.high=100.6;r.low=99.8;}const result=runBacktest(h,{strategy});const trades=result.inSample.trades;assert.equal(trades.length,3);for(const t of trades){assert.equal(t.openedAt,t.signalCandleTime+60);assert.equal(t.reason,'SL_BOTH_HIT_STOP_FIRST');assert.ok(t.netUsd<0);assert.ok(t.plannedRiskUsd<=25);}assert.ok(result.inSample.rejections.LOSS_STREAK_HALT>0);assert.equal(result.strategy,'CUSTOM_TEST_ONLY');assert.equal(result.realEligible,false);});
test('changing later data cannot change earlier decisions or trades',()=>{const h=history(400),changed=structuredClone(h);for(const r of changed.frames.M1.slice(350)){r.high=120;r.close=110;}const a=runBacktest(h,{strategy}),b=runBacktest(changed,{strategy});assert.deepEqual(a.inSample,b.inSample);const before=h.frames.M1[350].time;assert.deepEqual(a.outOfSample.decisions.filter(d=>d.candleTime<before),b.outOfSample.decisions.filter(d=>d.candleTime<before));});
test('gaps never become same-candle or deferred entries',()=>{const h=history();h.frames.M1.splice(1,1);const r=runBacktest(h,{strategy});assert.equal(r.inSample.rejections.CANDLE_GAP,1);assert.ok(r.inSample.trades.every(t=>t.openedAt===t.signalCandleTime+60));});
test('cost stress is computed, not assigned; OOS has fresh account state',()=>{const h=history();for(const r of h.frames.M1)r.high=100.5;const r=runBacktest(h,{strategy});assert.ok(r.outOfSample.trades.length>0);assert.ok(r.doubleCost.metrics.netUsd<r.outOfSample.metrics.netUsd);assert.equal(r.outOfSample.trades[0].plannedRiskUsd<=25,true);assert.equal(r.assumptions.entry,'NEXT_CONTIGUOUS_BAR_OPEN');});
test('adverse stop gap executes at worse opening price, not a guaranteed SL price',()=>{const p={sign:1,entry:100,sl:99,tp1:102,tp2:103,units:1,timeframe:'M1'};const t=exitOnBar(p,{time:1,open:95,high:96,low:94,close:95,spread:0.2},{unitValueUsd:1,commissionPerUnitUsd:0.1,slippagePrice:0.1});assert.ok(t.exit<95);assert.ok(t.netUsd<-5);});
test('short exit direction, costs and both-hit conservatism are symmetric',()=>{const p={sign:-1,entry:100,sl:101,tp1:98,tp2:97,units:1,timeframe:'M1'};const t=exitOnBar(p,{time:1,open:100,high:102,low:97,close:100,spread:0.2},{unitValueUsd:1,commissionPerUnitUsd:0.1,slippagePrice:0.1});assert.equal(t.reason,'SL_BOTH_HIT_STOP_FIRST');assert.ok(t.netUsd<-1);});
for(const [name,change]of [['NaN confidence',a=>a.signal.confidence=NaN],['infinite confidence',a=>a.signal.confidence=Infinity],['fractional exposure',a=>a.positions=0.5],['fractional losses',a=>a.consecutiveLosses=0.5]])test('risk fails closed on '+name,()=>{const f=syntheticSnapshot();const a={signal:analyze(f),quote:f.quote,equity:10000,dayStartEquity:10000,dailyLoss:0,positions:0,consecutiveLosses:0,stopped:false};change(a);assert.equal(checkRisk(a).ok,false);});
test('historical cost objects cannot smuggle credential fields into reports',()=>{const h=history();h.costs.apiKey='NOT_A_REAL_SECRET';assert.throws(()=>runBacktest(h),/HISTORY_COST_SCHEMA/);});
test('private CLI writes a fsynced report and durable audit, and missing data never falls back to synthetic fixtures',async()=>{
 const {mkdtempSync,writeFileSync,readFileSync,rmSync}=await import('node:fs');
 const {tmpdir}=await import('node:os');const {join,resolve}=await import('node:path');const {spawnSync}=await import('node:child_process');
 const {EventJournal}=await import('../../server/v2/journal.js');const dir=mkdtempSync(join(tmpdir(),'v2-research-'));
 try{
  const input=join(dir,'history.json');writeFileSync(input,JSON.stringify(history()));
  const script=resolve('scripts/backtest-sniper-v2.mjs'),guard=resolve('scripts/test-network-guard.mjs');
  const run=spawnSync(process.execPath,['--import',guard,script,input],{cwd:dir,encoding:'utf8'});assert.equal(run.status,0,run.stderr);
  const summary=JSON.parse(run.stdout),report=JSON.parse(readFileSync(join(dir,summary.report)));
  assert.equal(summary.syntheticInput,true);assert.equal(report.kind,'HISTORICAL_MODELED_BACKTEST');assert.equal(report.realEligible,false);
  const bad=spawnSync(process.execPath,['--import',guard,script,join(dir,'missing-private-history.json')],{cwd:dir,encoding:'utf8'});assert.equal(bad.status,1);assert.doesNotMatch(bad.stderr,/missing-private-history/);
  const invalidTimeframe=spawnSync(process.execPath,['--import',guard,script,input,'PRIVATE_ARGUMENT_MUST_NOT_BE_LOGGED'],{cwd:dir,encoding:'utf8'});assert.equal(invalidTimeframe.status,2);assert.doesNotMatch(invalidTimeframe.stderr,/PRIVATE_ARGUMENT_MUST_NOT_BE_LOGGED/);
  const journal=new EventJournal(join(dir,'server/data/sniper-v2/research/backtests.sqlite'));
  try{assert.equal(journal.all('BACKTEST_REQUESTED').length,1);assert.equal(journal.all('BACKTEST_COMPLETED').length,1);assert.equal(journal.all('BACKTEST_FAILED').length,1);}finally{journal.close();}
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('default confluence engine produces a computed trade from a labeled fixture, without injected signals',()=>{
 const snap=syntheticSnapshot(),h=history();
 h.frames={};for(const tf of ['M1','H1','H4'])h.frames[tf]=snap.frames[tf].map(r=>({...r,spread:0.004}));
 // Suppress incidental earlier breakout/trigger patterns to isolate the last bar.
 for(const row of h.frames.M1.slice(0,-1))row.high+=0.1;
 const signal=analyze({...snap,frames:h.frames});assert.equal(signal.direction,'BUY');
 const last=h.frames.M1.at(-1);h.frames.M1.push({time:last.time+60,open:signal.entry,close:signal.entry,high:signal.tp1+0.01,low:signal.entry-0.01,spread:0.004,volume:1});
 const result=runBacktest(h);assert.equal(result.strategy,'V2_CLOSED_CANDLE_CONFLUENCE');assert.equal(result.outOfSample.trades.length,1);
 const t=result.outOfSample.trades[0];assert.equal(t.reason,'TP1');assert.equal(t.openedAt,t.signalCandleTime+60);assert.ok(Math.abs(t.netUsd-((t.exit-t.entry)*h.costs.unitValueUsd-h.costs.commissionPerUnitUsd)*t.units)<1e-9);assert.equal(result.syntheticInput,true);assert.equal(result.realEligible,false);
});
test('declared historical exports remain unverified evidence, never broker DEMO or REAL authority',()=>{const h=history();h.source='MT5_EXPORT';h.synthetic=false;const r=runBacktest(h);assert.equal(r.sourceIndependentlyVerified,false);assert.equal(r.brokerDemoEvidence,false);assert.equal(r.realEligible,false);});
test('simulated re-entry continues after the daily loss limit with per-trade risk and SL exits intact',()=>{
 const h=history();h.frames.M1.forEach((r,i)=>{if(i%2){r.high=100.5;r.low=99.99;}else{r.high=100.01;r.low=99.8;}});
 const r=runBacktest(h,{strategy});
 for(const segment of [r.inSample,r.outOfSample]){
  const losses=-segment.trades.filter(t=>t.netUsd<0).reduce((s,t)=>s+t.netUsd,0);
  assert.ok(losses>100,'the fixture exceeds the former 1% daily loss budget');
  assert.ok(segment.trades.some(t=>t.dailyLossBeforeUsd>=100),'a new position opens after the daily limit was already exceeded');
  assert.ok(segment.trades.some(t=>t.reason==='SL'||t.reason==='SL_BOTH_HIT_STOP_FIRST'),'individual stops still close positions');
  assert.equal(segment.rejections.DAILY_LOSS_HALT,undefined);
  let equity=10000;
  for(const t of segment.trades){
   assert.ok(Math.abs(t.equityBeforeUsd-equity)<1e-7);
   assert.ok(Math.abs(t.riskBudgetUsd-equity*0.0025)<1e-7,'daily room does not reduce the per-trade budget');
   assert.ok(t.plannedRiskUsd<=equity*0.0025+1e-9);
   equity+=t.netUsd;
  }
 }
 assert.equal(r.assumptions.dailyLoss,'REENTRY_ALLOWED_AFTER_LIMIT');
});

for(const [name,change]of [['unknown STOP',a=>delete a.stopped],['missing signal time',a=>delete a.signal.timestamp],['NaN signal time',a=>a.signal.timestamp=NaN],['NaN clock',a=>a.now=NaN],['fabricated confirmations',a=>a.signal.confirmations=['ONE','TWO','THREE']]])test('risk rejects '+name,()=>{const f=syntheticSnapshot();const a={signal:analyze(f),quote:f.quote,equity:10000,dayStartEquity:10000,dailyLoss:0,positions:0,consecutiveLosses:0,stopped:false};change(a);assert.equal(checkRisk(a).ok,false);});

test('historical data rejects physically nonpositive bid prices and future/open exported bars',()=>{const wide=history();wide.frames.M1[1].spread=300;assert.throws(()=>runBacktest(wide),/HISTORY_BAR_INVALID/);const future=history();future.source='MT5_EXPORT';future.synthetic=false;const shift=Math.ceil(Date.now()/1000/86400)*86400;for(const rows of Object.values(future.frames))for(const row of rows)row.time+=shift;assert.throws(()=>runBacktest(future),/HISTORY_FUTURE_OR_OPEN_BAR/);});
test('nonfinite modeled settlement fails instead of serializing false null profits',()=>{assert.throws(()=>exitOnBar({sign:-1,entry:100,sl:101,tp1:98,tp2:97,units:1e308,timeframe:'M1'},{time:1,open:1000,high:1001,low:999,close:1000,spread:0.2},{unitValueUsd:1e308,commissionPerUnitUsd:0,slippagePrice:0}),/BACKTEST_NUMERIC_OVERFLOW/);});
