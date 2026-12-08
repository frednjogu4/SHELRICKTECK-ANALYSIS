import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeMarket} from '../../server/v2/market-analysis.js';
import {planDemoTrade} from '../../server/v2/trade-plan.js';
import {snapshot,now} from './market-fixture.mjs';
// All account/MT5 objects below are FAKE fixtures, not broker acceptance evidence.
function input(){
 const s=snapshot();s.source='MT5_LOCAL';s.synthetic=false;s.quote.bid=Math.floor(s.quote.bid*1000)/1000;s.quote.ask=Math.ceil(s.quote.ask*1000)/1000;
 const signal=analyzeMarket(s,'M1',now),binding={login:'fixture-demo-123',server:'EXACT-DEMO-SERVER',broker:'EXNESS_MT5'};
 return {signal,quote:{...s.quote,symbol:s.symbol,brokerSymbol:s.brokerSymbol,source:s.source,synthetic:false,binding},now,
  account:{...binding,product:'MT5_CFD',mode:'DEMO',at:now,currency:'USD',balance:10000,equity:10000,freeMargin:9000,dayStartEquity:10000,positions:0,pendingOrders:0,consecutiveLosses:0,dailyLoss:0,reservedRisk:0,permissions:'ALLOWED',reconciled:true},
  expectedIdentity:{...binding},stop:{latched:false,generation:4,at:now},news:{status:'CLEAR',source:'FAKE_CALENDAR',at:now,validUntil:now+60000},
  spec:{binding,symbol:s.brokerSymbol,at:now,tradeAllowed:true,currency:'USD',tickSize:0.001,tickValueLoss:0.1,tickValueProfit:0.1,contractSize:100,volumeMin:0.01,volumeMax:10,volumeStep:0.01,notionalPerLot:10000,stopsDistance:0.01},
  margin:{binding,symbol:s.brokerSymbol,direction:signal.direction,currency:'USD',brokerCalculated:true,perLot:200,at:now,entry:s.quote.ask},
  costs:{binding,currency:'USD',at:now,roundTripCommissionPerLot:0.1,swapReservePerLot:0,slippagePrice:0.0001}};
}
test('verified-shape fake broker evidence yields only a DEMO monetary plan, never send authority',()=>{const p=planDemoTrade(input());assert.equal(p.ok,true,p.reason);assert.equal(p.executionAuthorized,false);assert.equal(p.mode,'DEMO_PLAN_ONLY');assert.ok(p.estimatedRisk<=25&&p.estimatedMargin<=4500&&p.notionalExposure<=10000);assert.ok(p.netRiskReward.every(r=>r>=2));assert.equal(p.targets.length,3);assert.ok(p.volume>=0.01);});
for(const [name,mutate,reason] of [
 ['REAL account',i=>i.account.mode='REAL','REAL_OR_UNKNOWN_ACCOUNT_FORBIDDEN'],['unknown mode',i=>delete i.account.mode,'REAL_OR_UNKNOWN_ACCOUNT_FORBIDDEN'],
 ['login mismatch',i=>i.account.login='other','ACCOUNT_IDENTITY_MISMATCH'],['exact server mismatch',i=>i.account.server='OTHER-SERVER','ACCOUNT_IDENTITY_MISMATCH'],
 ['Deriv unsupported product',i=>{i.account.broker='DERIV';i.expectedIdentity.broker='DERIV';},'BROKER_PRODUCT_NOT_IMPLEMENTED'],
 ['old financials',i=>i.account.at-=10001,'ACCOUNT_FINANCIALS_UNVERIFIED'],['permission off',i=>i.account.permissions='UNKNOWN','PERMISSION_OR_RECONCILIATION_UNVERIFIED'],
 ['unreconciled positions',i=>i.account.reconciled=false,'PERMISSION_OR_RECONCILIATION_UNVERIFIED'],['latched STOP',i=>i.stop.latched=true,'STOP_UNKNOWN_OR_LATCHED'],
 ['unknown STOP',i=>delete i.stop,'STOP_UNKNOWN_OR_LATCHED'],['stale news',i=>i.news.at-=60001,'NEWS_RISK_UNVERIFIED'],['no news',i=>delete i.news,'NEWS_RISK_UNVERIFIED'],
 ['loosened entry risk',i=>i.settings={riskPercent:0.5},'RISK_POLICY_CANNOT_BE_LOOSENED'],['loosened RR',i=>i.settings={minNetRR:1.2},'RISK_POLICY_CANNOT_BE_LOOSENED'],
 ['unknown option',i=>i.settings={override:true},'RISK_POLICY_CANNOT_BE_LOOSENED'],['open position',i=>i.account.positions=1,'EXPOSURE_LIMIT'],['pending exposure',i=>i.account.pendingOrders=1,'EXPOSURE_LIMIT'],
 ['three consecutive losses',i=>i.account.consecutiveLosses=3,'THREE_LOSS_HALT'],['daily cap',i=>i.account.dailyLoss=100,'DAILY_LOSS_LIMIT'],
 ['reserved daily risk',i=>i.account.reservedRisk=100,'DAILY_LOSS_LIMIT'],['missing losses',i=>delete i.account.dailyLoss,'LOSS_HISTORY_UNVERIFIED'],
 ['synthetic signal',i=>i.signal.synthetic=true,'SIGNAL_UNVERIFIED_OR_STALE'],['stale signal',i=>i.signal.signalTimestamp-=10001,'SIGNAL_UNVERIFIED_OR_STALE'],
 ['different quote instrument',i=>i.quote.symbol='BTCUSD','QUOTE_UNVERIFIED_OR_STALE'],['quote account mismatch',i=>i.quote.binding={login:'other'},'QUOTE_UNVERIFIED_OR_STALE'],
 ['spread spike',i=>i.quote.ask+=1,'SPREAD_OR_PRICE_MOVED'],['reversed SL',i=>i.signal.stopLoss=i.signal.entry+1,'INVALID_DIRECTIONAL_LEVELS'],
 ['missing contract value',i=>i.spec.tickValueLoss=null,'CONTRACT_SPEC_UNVERIFIED'],['wrong monetary currency',i=>i.spec.currency='EUR','CONTRACT_SPEC_UNVERIFIED'],
 ['different specification identity',i=>i.spec.binding={login:'other'},'CONTRACT_SPEC_UNVERIFIED'],['missing costs',i=>delete i.costs,'COSTS_UNVERIFIED'],
 ['unverified margin',i=>i.margin.brokerCalculated=false,'BROKER_MARGIN_UNVERIFIED'],['wrong margin side',i=>i.margin.direction='SELL','BROKER_MARGIN_UNVERIFIED'],
 ['min lot exceeds budget',i=>i.spec.volumeMin=2,'BROKER_MINIMUM_EXCEEDS_BUDGET'],['huge commission net RR',i=>i.costs.roundTripCommissionPerLot=10000,'NET_RR_BELOW_MINIMUM']
])test('planner fails closed: '+name,()=>{const i=input();mutate(i);const p=planDemoTrade(i);assert.equal(p.ok,false);assert.equal(p.reason,reason);assert.equal(p.executionAuthorized,false);});
test('tighter settings reduce size; minimum lot is never exempted from risk',()=>{const a=input(),b=input();b.settings={riskPercent:0.1};const p=planDemoTrade(a),q=planDemoTrade(b);assert.equal(q.ok,true,q.reason);assert.ok(q.volume<=p.volume);assert.ok(q.estimatedRisk<=10);});
test('no mutation of account, STOP or input evidence',()=>{const i=input(),copy=structuredClone(i);planDemoTrade(i);assert.deepEqual(i,copy);});

test('malformed planning inputs fail closed rather than throwing',()=>{for(const input of [null,[],true,'bad'])assert.equal(planDemoTrade(input).ok,false);const i=input();i.settings=null;assert.equal(planDemoTrade(i).ok,false);});
test('broker price tick quantization is reflected in risk and targets',()=>{const i=input(),p=planDemoTrade(i);assert.equal(p.ok,true,p.reason);for(const price of [p.stopLoss,...p.targets])assert.ok(Math.abs(price/i.spec.tickSize-Math.round(price/i.spec.tickSize))<1e-6);assert.ok(p.stopLoss<=i.signal.stopLoss);assert.ok(p.targets[0]>=i.signal.tp1);});
test('off-grid quote cannot become an order plan',()=>{const i=input();i.quote.ask+=0.0001;assert.equal(planDemoTrade(i).reason,'PRICE_GRID_UNVERIFIED');});
