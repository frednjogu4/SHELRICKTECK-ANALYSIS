import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AGENTS, MODEL_ROLES, strategyConfig } from '../lib/sniperintelligence/contract.js';
import { createSignalGraph, addInstrumentGraph } from '../lib/sniperintelligence/graph.js';
import { evaluateSmartMoney, detectFvg } from '../lib/sniperintelligence/strategy.js';
import { normalizeCandles, atrAt } from '../lib/sniperintelligence/market.js';
import { hostedRefusal } from '../lib/hostedguard.js';
import { PATTERN_CATALOG, recognizePatterns } from '../lib/sniperintelligence/patterns.js';
import { runIndependentAgents, runDerivativesIntelligence, runOrderBookIntelligence } from '../lib/sniperintelligence/agents.js';
import { checkIntelligenceRisk, riskConfig } from '../lib/sniperintelligence/risk.js';
import { compareModels, createModelAdapter } from '../lib/sniperintelligence/models.js';
import { evaluateWorkflow, manualApproval } from '../lib/sniperintelligence/workflow.js';
import { createMemoryIntelligenceJournal, openIntelligenceJournal } from '../lib/sniperintelligence/journal.js';
import { createExecutionGateway, createPaperAdapter } from '../lib/sniperintelligence/execution.js';
import { createMonitor } from '../lib/sniperintelligence/monitor.js';
import { backtestIntelligence } from '../lib/sniperintelligence/backtest.js';
import { createSniperIntelligenceService } from '../lib/sniperintelligence/service.js';
import { intelligenceCandles, intelligenceInput } from './helpers/sniper-intelligence-fixtures.mjs';

const candles=intelligenceCandles(),NOW=(candles.at(-1).time+900)*1000;
const account=(over={})=>({trusted:true,equity:10000,dayStartEquity:10000,dailyLoss:0,freeMargin:9000,currency:'USD',timestamp:NOW,positions:0,pendingOrders:0,dailyOrders:0,consecutiveLosses:0,exposureNotional:0,symbolExposure:{},...over});
const instrument={contractSize:1,lotStep:0.01,minUnits:0.01,maxUnits:100,conversionRate:1,currency:'USD',marginPerUnit:1,tickSize:0.01,stopsLevel:2};
const quote=(over={})=>({bid:104.74,ask:104.76,timestamp:NOW,roundTripCostPerUnit:0.01,slippagePerUnit:0.01,...over});
const book={timestamp:NOW,bids:[[104.74,100],[104.7,50]],asks:[[104.76,100],[104.8,50]]};
const news={verified:true,blocked:false,provider:'fixture',timestamp:NOW};
const input=(over={})=>intelligenceInput({now:NOW,account:account(),quote:quote(),instrument,book,news,...over});
const proposal=()=>evaluateSmartMoney(input()).setups.find(s=>s.direction==='BUY').proposal;
const model=(role,over={})=>({role,status:'AVAILABLE',vote:'APPROVE',direction:'BUY',confidence:0.8,evidence:['fixture evidence'],risks:[],conflicts:[],identity:`fixture:${role}`,model:`model-${role}`,provider:'fixture',...over});
const models=(over={})=>({call:async(role,request)=>{over.calls?.push({role,request});return model(role,over[role]||{});},status:()=>MODEL_ROLES.map(r=>({...r,configured:false,available:false,verified:false}))});

// Six independently operating agents and traceable outputs.
test('six agents are distinct, traceable and fail closed on missing data',async()=>{
  assert.equal(AGENTS.length,6);assert.equal(new Set(AGENTS.map(a=>a.id)).size,6);
  const agents=await runIndependentAgents(input());assert.deepEqual(Object.keys(agents),AGENTS.map(a=>a.id));
  for(const a of Object.values(agents)){assert.ok(a.id&&a.name&&a.status);assert.ok(Array.isArray(a.evidence));assert.equal(a.at,NOW);}
  assert.equal(agents['opportunity-strategy'].status,'AVAILABLE');assert.ok(agents['opportunity-strategy'].proposal);assert.equal(agents['risk-supervisor'].risk.ok,true);
  const empty=await runIndependentAgents({candles:[],now:NOW});assert.equal(empty['market-structure'].status,'UNAVAILABLE');assert.equal(empty['opportunity-strategy'].status,'WAIT');assert.equal(empty['risk-supervisor'].executionAuthorized,undefined);
  const bad={...input()};Object.defineProperty(bad,'scout',{get(){throw Error('agent failed');}});const failed=await runIndependentAgents(bad);assert.equal(failed['equity-scout'].reason,'AGENT_FAILURE');
});

test('funding is context only; displayed order-book depth is never executed volume',()=>{
  const d=runDerivativesIntelligence({now:NOW,derivatives:{fundingRate:0.02,fundingChange:0.01,openInterest:1000,longShortRatio:3,timestamp:NOW}});assert.equal(d.status,'AVAILABLE');assert.equal(d.direction,null);assert.equal(d.crowded,true);assert.match(d.evidence[0].note,/never a standalone/);
  const b=runOrderBookIntelligence({now:NOW,book,candles});assert.equal(b.book.available,true);assert.equal(b.book.bidDepth,150);assert.equal(b.book.askDepth,150);assert.match(b.book.note,/not executed volume/);assert.equal(b.evidence.find(e=>e.id==='volume').value.available,true);
});

// SMC: strict sequence, inverse direction, invalidation and no premature entry.
test('bullish and inverse bearish Sweep → CHoCH → FVG are independently confirmed',()=>{
  for(const mirror of [false,true]){const c=intelligenceCandles({mirror}),direction=mirror?'SELL':'BUY';const r=evaluateSmartMoney(input({candles:c,higherTimeframe:{direction,range:{low:80,high:140}},now:(c.at(-1).time+900)*1000}));const s=r.setups.find(x=>x.direction===direction);assert.equal(s.status,'CONFIRMED',s.reason);assert.equal(s.choch.kind,'CHoCH');assert.ok(s.sweep.index<s.choch.index&&s.choch.index<=s.fvg.index&&s.fvg.index<s.entryConfirmation.index);assert.equal(s.fvg.candles.length,3);assert.ok(s.proposal.stopLoss<s.proposal.entry===!mirror);assert.ok(s.proposal.riskToReward>=2);assert.ok(s.proposal.invalidation.length>=2);}
  const early=intelligenceCandles({confirm:false});const r=evaluateSmartMoney(input({candles:early,now:(early.at(-1).time+900)*1000}));assert.equal(r.setups.find(s=>s.direction==='BUY').status,'WAIT');assert.equal(r.setups.find(s=>s.direction==='BUY').proposal,null);
  const missing=evaluateSmartMoney(input({higherTimeframe:{direction:'BUY'}}));assert.equal(missing.setups.find(s=>s.direction==='BUY').reason,'HIGHER_TIMEFRAME_RANGE_UNVERIFIED');
});

test('candle close is strict and FVG formation ATR is independent of future volatility',()=>{
  const c=intelligenceCandles();const last=c.at(-1),now=(last.time+900)*1000;
  assert.equal(normalizeCandles(c,{granularitySec:900,now:now-1}).candles.length,32);
  assert.equal(normalizeCandles(c,{granularitySec:900,now}).candles.length,33);
  assert.equal(normalizeCandles(c,{granularitySec:900,now,allowCurrent:true}).candles.length,33);
  const incomplete=c.map((row,i)=>i===32?{...row,closed:false}:row);assert.equal(normalizeCandles(incomplete,{granularitySec:900,now}).candles.length,32);
  assert.equal(evaluateSmartMoney(input({candles:c,now:now-1})).setups.find(s=>s.direction==='BUY').status,'WAIT');
  const gap=detectFvg(c,'BUY',30,30,strategyConfig(),null)[0];assert.ok(gap);assert.equal(gap.sizeAtr,gap.size/atrAt(c,29));
  const future=c.map((row,i)=>i>30?{...row,open:row.open+100,close:row.close+100,high:row.high+100,low:row.low+100}:row);
  const futureGap=detectFvg(future,'BUY',30,30,strategyConfig(),null)[0];assert.equal(futureGap.sizeAtr,gap.sizeAtr);
});

test('18 chart patterns are explicit, configurable and never authorize an order',()=>{
  assert.equal(Object.keys(PATTERN_CATALOG).length,18);assert.equal(Object.values(PATTERN_CATALOG).filter(x=>x.direction==='BUY').length,9);assert.equal(Object.values(PATTERN_CATALOG).filter(x=>x.direction==='SELL').length,9);
  const base=1766012400,rows=[{time:base,open:100,high:101,low:99,close:99.5},{time:base+900,open:100.5,high:101,low:99,close:99.4},{time:base+1800,open:99.3,high:101,low:99,close:100.7}];
  const hit=recognizePatterns({candles:rows,granularitySec:900,timeframe:'M15',now:(base+2700)*1000,config:{enabled:['bullish_engulfing']}}).patterns.find(p=>p.key==='bullish_engulfing');assert.ok(hit);assert.equal(hit.executionAuthorized,false);for(const k of ['timeframe','boundaries','structure','breakout','volume','invalidation','entry','stopLoss','takeProfit','riskToReward','detectedAt'])assert.ok(Object.hasOwn(hit,k),k);
  assert.equal(recognizePatterns({candles:rows,granularitySec:900,now:(base+2700)*1000,config:{enabled:[]}}).patterns.length,0);
});

// Graph: real counts, correlation, dedupe, conflicts and stale evidence.
test('signal graph measures active sources and never treats correlated indicators as independent',()=>{
  let now=NOW;const graph=createSignalGraph({now:()=>now,maxAgeMs:1000,maxSources:3});
  assert.equal(graph.registerSource({id:'price',kind:'price',instrument:'TEST',correlationGroup:'price-derived'}),true);
  assert.equal(graph.registerSource({id:'indicator',kind:'indicators',instrument:'TEST',correlationGroup:'price-derived'}),true);
  assert.equal(graph.registerSource({id:'funding',kind:'funding',instrument:'TEST',correlationGroup:'funding'}),true);
  assert.equal(graph.registerSource({id:'overflow',kind:'news'}),false);assert.equal(graph.registerSource({id:'price',kind:'price',instrument:'TEST',provider:'fixture'}),true);
  graph.observe('price',{timestamp:now,direction:'BUY',value:1,reliability:1,verified:true,evidenceId:'same'});graph.observe('indicator',{timestamp:now,direction:'BUY',value:1,reliability:0.8,verified:true,evidenceId:'same'});graph.observe('funding',{timestamp:now,direction:'SELL',value:1,reliability:1,verified:true});
  assert.equal(graph.snapshot().activeSources,3);assert.equal(graph.contributions().duplicates,1);assert.equal(graph.contributions().independentConfirmations,2);assert.equal(graph.contributions().conflicting,true);now+=1001;assert.equal(graph.snapshot().activeSources,0);assert.equal(graph.snapshot().staleSources.length,3);
  const template=createSignalGraph({now:()=>NOW});addInstrumentGraph(template,'TEST',['M15']);assert.ok(template.snapshot().configuredSources>0);assert.equal(template.snapshot().activeSources,0);assert.equal(template.snapshot().referenceIsNotActiveCount,true);
});

// Independent model review and approval policy.
test('dual review is independent; conflicts, unavailable models and self-approval block',async()=>{
  const calls=[],journal=createMemoryIntelligenceJournal(),graph=createSignalGraph({now:()=>NOW});
  const r=await evaluateWorkflow({input:input(),models:models({calls}),graph,journal,policy:{mode:'manual',minModelConfidence:0.6},now:()=>NOW,id:()=> 'decision-1'});
  assert.equal(r.status,'MANUAL_REVIEW');assert.equal(r.approved,false);assert.equal(r.executionAuthorized,false);assert.equal(calls.length,2);assert.equal(calls[1].request.market,calls[0].request.market);assert.equal(calls[1].request.proposal,calls[0].request.proposal);assert.equal(Object.hasOwn(calls[1].request,'A'),false);
  assert.equal(manualApproval(r,{operator:'operator',policy:{mode:'manual'},journal,now:()=>NOW,killSwitch:()=>true}).code,'EMERGENCY_STOP');assert.equal(manualApproval(r,{operator:'operator',policy:{mode:'manual'},journal,now:()=>NOW,killSwitch:()=>{throw Error('not connected');}}).code,'KILL_SWITCH_UNVERIFIED');assert.equal(journal.list({decisionId:'decision-1'}).some(e=>e.type==='MANUAL_APPROVAL'),false);
  assert.equal(manualApproval(r,{operator:'operator',policy:{mode:'manual'},journal,now:()=>NOW}).ok,true);assert.ok(journal.list({decisionId:'decision-1'}).some(e=>e.type==='MANUAL_APPROVAL'));
  const conflict=await evaluateWorkflow({input:input(),models:models({B:{conflicts:['material conflict']}}),graph,now:()=>NOW});assert.equal(conflict.status,'NO_TRADE');assert.equal(conflict.reason,'MATERIAL_CONFLICT');
  const unavailable=await evaluateWorkflow({input:input(),models:{call:async()=>({status:'UNAVAILABLE'})},graph,now:()=>NOW});assert.equal(unavailable.status,'WAIT');assert.equal(unavailable.reason,'MODEL_UNAVAILABLE');
  assert.equal(compareModels(model('A'),model('B',{identity:'fixture:A',model:'model-A'}),proposal()).code,'MODEL_SELF_APPROVAL');
  const killed=await evaluateWorkflow({input:input(),models:models(),graph,killSwitch:()=>true,now:()=>NOW});assert.equal(killed.status,'NO_TRADE');assert.equal(killed.reason,'EMERGENCY_STOP');
});

test('model identifiers, pricing and capabilities must be verified; probes are explicit',async()=>{
  const env={SNIPER_MODEL_A_PROVIDER:'openai-compatible',SNIPER_MODEL_A_MODEL:'fixture-A',SNIPER_MODEL_A_API_KEY:'test',SNIPER_MODEL_A_BASE_URL:'https://models.example/v1',SNIPER_MODEL_A_CAPABILITIES:'text,json',SNIPER_MODEL_A_INPUT_USD_PER_M:'1',SNIPER_MODEL_A_OUTPUT_USD_PER_M:'2',SNIPER_MODEL_A_PRICING_SOURCE:'https://models.example/pricing',SNIPER_MODEL_A_PRICING_CHECKED_AT:'2026-12-25',SNIPER_MODEL_A_PRICING_VERIFIED:'true',SNIPER_MODEL_A_PROBE:'true'};
  let calls=0;const fetchImpl=async(url,opts)=>{calls++;if(String(url).includes('/models/'))return Response.json({id:'fixture-A'});return Response.json({choices:[{message:{content:JSON.stringify({vote:'APPROVE',direction:'BUY',confidence:0.8,evidence:[],risks:[],conflicts:[]})}}]});};
  const adapter=createModelAdapter({env,fetchImpl,now:()=>NOW});assert.equal((await adapter.verify('A')).reason,'MODEL_CAPABILITY_PROBE_REQUIRED');assert.equal((await adapter.verify('A',{force:true,capabilityProbe:true})).available,true);assert.equal(calls,3);assert.equal((await adapter.call('A',{market:{},proposal:proposal()})).status,'AVAILABLE');
  const noPrice=createModelAdapter({env:{...env,SNIPER_MODEL_A_PRICING_VERIFIED:'false'},fetchImpl,now:()=>NOW});assert.equal((await noPrice.verify('A')).reason,'MODEL_PRICING_UNVERIFIED');
  assert.equal(createModelAdapter({env:{}}).status()[0].verified,false);
});

// Central risk and controlled execution.
test('risk hard caps, fresh evidence, sizing and emergency stop cannot be overridden',()=>{
  const p=proposal(),r=checkIntelligenceRisk({proposal:p,account:account(),quote:quote(),instrument,book,news,now:NOW,mode:'ANALYSIS'});assert.equal(r.ok,true,r.reason);assert.equal(r.executionAuthorized,false);assert.ok(r.units>0&&r.notional<=1000);assert.ok(r.plannedRisk<=25);
  assert.equal(checkIntelligenceRisk({proposal:p,account:account(),quote:quote(),instrument,book,news,now:NOW,stopped:true}).reason,'EMERGENCY_STOP');
  assert.equal(checkIntelligenceRisk({proposal:p,account:account({dailyLoss:100}),quote:quote(),instrument,book,news,now:NOW}).reason,'DAILY_LOSS_HALT');
  assert.equal(checkIntelligenceRisk({proposal:p,account:account(),quote:quote({timestamp:NOW-120000}),instrument,book,news,now:NOW}).reason,'QUOTE_UNVERIFIED');
  assert.equal(checkIntelligenceRisk({proposal:p,account:account({timestamp:NOW-120000}),quote:quote(),instrument,book,news,now:NOW}).reason,'ACCOUNT_EVIDENCE_UNVERIFIED');
  assert.equal(checkIntelligenceRisk({proposal:p,account:account(),quote:quote(),instrument,book:{...book,asks:[[104.76,0.1]]},news,now:NOW}).reason,'MINIMUM_LIQUIDITY');
  assert.equal(checkIntelligenceRisk({proposal:p,account:account(),quote:quote(),instrument,book:{...book,timestamp:NOW-16000},news,now:NOW}).reason,'MINIMUM_LIQUIDITY');
  assert.equal(checkIntelligenceRisk({proposal:p,account:account(),quote:quote(),instrument,book,news,positions:[{symbol:p.symbol}],now:NOW}).reason,'DUPLICATE_ORDER');
  const cfg=riskConfig({maxRiskPct:10,maxDailyLossPct:10,maxPositions:99,maxSpreadStopRatio:1,maxOrderNotional:999999});assert.equal(cfg.maxRiskPct,0.25);assert.equal(cfg.maxDailyLossPct,1);assert.equal(cfg.maxPositions,1);assert.equal(cfg.maxSpreadStopRatio,0.2);assert.equal(cfg.maxOrderNotional,1000);
});

test('execution gateway independently rechecks, deduplicates, reconciles and blocks live without authority',async()=>{
  const journal=createMemoryIntelligenceJournal(),adapter=createPaperAdapter({clock:()=>NOW});const d=await evaluateWorkflow({input:input(),models:models(),graph:createSignalGraph({now:()=>NOW}),journal,policy:{mode:'automatic',minModelConfidence:0.6},now:()=>NOW,id:()=> 'exec-1'});assert.equal(d.status,'APPROVED');
  const gateway=createExecutionGateway({journal,adapter,policy:{paperEnabled:true},risk:riskConfig(),clock:()=>NOW});const args={decision:d,mode:'PAPER',account:account(),quote:quote(),instrument,book,news};const first=await gateway.execute(args);assert.equal(first.ok,true,first.code);assert.equal(first.ack.synthetic,true);assert.ok(first.ack.costs>0);assert.equal((await gateway.execute(args)).code,'DUPLICATE_ORDER');assert.equal((await gateway.reconcile(d.proposal.id)).status,'FILLED');
  const live=createExecutionGateway({journal,adapter:{mode:'LIVE',send:()=>{throw Error('must not send');}},policy:{paperEnabled:true},release:{executionAvailable:true,automaticEntries:true,realExecution:true},env:{SNIPER_LIVE_ADMIN_TOKEN:'secret'},clock:()=>NOW});assert.equal((await live.execute({...args,mode:'LIVE'})).code,'ADMIN_AUTHORIZATION_REQUIRED');assert.equal((await live.execute({...args,mode:'LIVE',adminAuthorization:'secret'})).code,'DURABLE_JOURNAL_REQUIRED');
});

test('SQLite journal persists decisions and idempotency; hash chain is auditable',()=>{
  const dir=mkdtempSync(join(tmpdir(),'sniper-intelligence-'));const path=join(dir,'journal.sqlite');let j=openIntelligenceJournal(path);j.append({decisionId:'d',type:'DECISION_OUTCOME',at:NOW,status:'WAIT'});j.append({decisionId:'d',type:'MODEL_A_ANALYSIS',at:NOW});j.reserve('key','d',{mode:'PAPER'});j.close();j=openIntelligenceJournal(path);const events=j.list({decisionId:'d'});assert.equal(events.length,2);assert.equal(events[0].previousHash,events[1].hash);assert.equal(j.intent('key').decisionId,'d');assert.equal(j.reserve('key','d',{}).created,false);j.close();rmSync(dir,{recursive:true,force:true});
});

// Continuous monitoring and realistic replay.
test('monitor reports configured but unavailable stocks/oil without inventing connections',async()=>{
  let saved;const monitor=createMonitor({symbols:['EUR/USD','AAPL','USOIL'],clock:()=>NOW,staleMs:60000,storage:{put:(_k,v)=>{saved=v;},get:()=>saved},fetchQuote:async s=>s==='EUR/USD'?{price:1.1,timestamp:NOW,provider:'fixture',verified:true}:null,fetchCandles:async s=>s==='EUR/USD'?{candles,source:'fixture'}:null});const r=await monitor.tick();assert.equal(r.configured,3);assert.equal(r.connected,1);assert.equal(r.rows.find(x=>x.symbol==='AAPL').category,'stock');assert.equal(r.rows.find(x=>x.symbol==='USOIL').category,'oil');assert.equal(r.rows.find(x=>x.symbol==='AAPL').connection,'UNAVAILABLE');assert.equal(r.rows.find(x=>x.symbol==='USOIL').provider,null);assert.equal(saved,r);assert.equal((await monitor.load()).cycle,1);
});

test('service graph merges verified monitor observations without fabricating supplied-candle evidence',async()=>{
  const journal=createMemoryIntelligenceJournal(),service=createSniperIntelligenceService({env:{SNIPER_INTELLIGENCE_MONITOR:'false',SNIPER_MONITOR_SYMBOLS:'EUR/USD'},journal,clock:()=>NOW,models:models(),feed:{fetchCandles:async()=>({candles,source:'fixture',verified:true})},quoteProvider:async()=>({price:1.1,timestamp:NOW,verified:true})});
  assert.equal(service.graph().activeSources,0);await service.tick();const g=service.graph();assert.equal(g.activeSources,2);assert.ok(g.sources.find(s=>s.id==='EUR/USD|M15|price').active);assert.ok(g.sources.find(s=>s.id==='EUR/USD|M15|volatility').active);assert.equal(service.status().graph.activeSources,2);
  const r=await service.analyze({symbol:'TEST',timeframe:'M15',candles,higherTimeframe:{direction:'BUY',range:{low:80,high:140}}});assert.equal(r.body.graph.sources.find(s=>s.id==='TEST|M15|price').active,false);assert.equal(r.body.graph.sources.find(s=>s.id==='TEST|agent:market-structure').active,false);service.close();
});

test('hosted boundary allows deterministic analysis/backtest but refuses changes',()=>{
  for(const path of ['/api/sniper/intelligence/analyze','/api/sniper/intelligence/backtest'])assert.equal(hostedRefusal({method:'POST',path}),null);
  for(const path of ['/api/sniper/intelligence/models/verify','/api/sniper/intelligence/decisions/x/approve','/api/sniper/intelligence/execute','/api/sniper/intelligence/reconcile'])assert.equal(hostedRefusal({method:'POST',path}),'HOSTED_READ_ONLY');
  assert.equal(hostedRefusal({method:'GET',path:'/api/sniper/intelligence/status'}),null);
});

test('journal failure never falls back to unaudited local storage',async()=>{
  const service=createSniperIntelligenceService({env:{SNIPER_INTELLIGENCE_MONITOR:'false'},storePath:'/dev/null/sniper.sqlite',clock:()=>NOW});
  for(let i=0;i<2;i++){try{service.status();assert.fail('expected unavailable SQLite');}catch(e){assert.equal(e.code,'SQLITE_UNAVAILABLE');}}
  const hosted=createSniperIntelligenceService({env:{SNIPER_INTELLIGENCE_MONITOR:'false'},hosted:true,storePath:'/dev/null/sniper.sqlite',clock:()=>NOW});assert.equal(hosted.status().journal,'memory');assert.equal(hosted.status().runtime,'hosted-readonly');service.close();hosted.close();
});

test('historical/out-of-sample replay deducts costs and reports no profitability claim',()=>{
  const c=intelligenceCandles();const targetBar={time:c.at(-1).time+900,open:105.2,high:140,low:104.6,close:135,volume:100};const args={candles:[...c,targetBar],higherTimeframe:{direction:'BUY',range:{low:80,high:140}},allowFixedHigherTimeframe:true,symbol:'TEST',timeframe:'M15',granularitySec:900,config:{targetMode:'objective',targetR:5},splitIndex:32,synthetic:true};
  assert.equal(backtestIntelligence({...args,synthetic:null}).synthetic,null);assert.equal(backtestIntelligence({...args,synthetic:false}).synthetic,false);assert.equal(backtestIntelligence(args).dataProvenance,'caller-supplied; not independently verified');assert.ok(backtestIntelligence(args).assumptions.some(x=>x.includes('look-ahead')));
  const guarded=backtestIntelligence({...args,allowFixedHigherTimeframe:false});assert.equal(guarded.metrics.trades,0);assert.equal(guarded.higherTimeframeMode,'unavailable');assert.equal(guarded.lookAheadRisk,false);assert.equal(backtestIntelligence(args).lookAheadRisk,true);assert.equal(backtestIntelligence(args).sample.instrument,'TEST');
  const futureHtf=[{time:c.at(-1).time+7200,open:100,high:140,low:90,close:130},{time:c.at(-1).time+10800,open:130,high:145,low:95,close:140}];assert.equal(backtestIntelligence({...args,higherTimeframe:futureHtf}).metrics.trades,0);
  assert.equal(backtestIntelligence({...args,candles:c}).metrics.trades,0);const confirmation=c.at(-1);const late={...targetBar,open:105.05,high:105.1,low:105,close:105.08};const skipped=backtestIntelligence({...args,candles:[...c,late]});assert.equal(skipped.metrics.trades,0);const zero=backtestIntelligence({...args,costs:{spread:0,commission:0,slippage:0}}),cost=backtestIntelligence({...args,costs:{spread:0.1,commission:1,slippage:0.05}});assert.equal(cost.ok,true);assert.equal(cost.synthetic,true);assert.equal(cost.profitabilityClaim,false);assert.equal(cost.metrics.trades,1);assert.equal(cost.metrics.open,0);assert.equal(cost.trades[0].entryAt,(confirmation.time+1800)*1000);assert.ok(cost.trades[0].entryAt>proposal().createdAt);assert.ok(cost.metrics.costs>0);assert.ok(cost.metrics.net<zero.metrics.net);assert.equal(cost.segments.outOfSample.trades,1);assert.match(cost.warning,/not proof of profitability/);
});

test('service ignores client-supplied account/proposal and journals WAIT decisions',async()=>{
  const journal=createMemoryIntelligenceJournal(),service=createSniperIntelligenceService({env:{SNIPER_INTELLIGENCE_MONITOR:'false'},journal,clock:()=>NOW,models:models(),feed:{fetchCandles:async()=>[]}});const r=await service.analyze({symbol:'TEST',timeframe:'M15',candles:[],proposal:proposal(),account:account(),quote:quote(),instrument});assert.equal(r.body.status,'WAIT');assert.equal(r.body.proposal,null);assert.equal(service.decision(r.body.id).status,'WAIT');assert.equal(service.status().executionAvailable,false);assert.ok(service.journal().list({decisionId:r.body.id}).length>0);service.close();
});
