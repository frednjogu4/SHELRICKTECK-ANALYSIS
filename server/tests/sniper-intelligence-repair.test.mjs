import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeCandles } from '../lib/sniperintelligence/candles.js';
import { sourceHealth } from '../lib/sniperintelligence/sources.js';
import { proposalLifecycle, proposalTimestamp } from '../lib/sniperintelligence/proposal.js';
import { evaluateWorkflow, manualApproval } from '../lib/sniperintelligence/workflow.js';
import { evaluateSmartMoney } from '../lib/sniperintelligence/strategy.js';
import { createSniperIntelligenceService } from '../lib/sniperintelligence/service.js';
import { createMemoryIntelligenceJournal, openIntelligenceJournal } from '../lib/sniperintelligence/journal.js';
import { mt5Diagnostics } from '../lib/mt5health.js';
import { safeCode } from '../lib/sniperintelligence/health.js';
import { createModelAdapter } from '../lib/sniperintelligence/models.js';
import { mountSniperIntelligenceApi } from '../sniperintelligenceapi.js';
import express from 'express';
import { once } from 'node:events';
import { intelligenceCandles, intelligenceInput } from './helpers/sniper-intelligence-fixtures.mjs';

const candles = intelligenceCandles(), NOW = (candles.at(-1).time + 900) * 1000;
const opts = { timeframe: 'M15', granularitySec: 900, symbol: 'TEST', now: NOW, verified: true, source: 'fixture verified candles' };
const model = role => ({ role, status: 'AVAILABLE', vote: 'APPROVE', direction: 'BUY', confidence: 0.8, evidence: [], risks: [], conflicts: [], identity: `fixture:${role}`, model: `fixture-${role}` });
const account = () => ({ trusted: true, equity: 10000, dayStartEquity: 10000, dailyLoss: 0, freeMargin: 9000, currency: 'USD', timestamp: NOW, positions: 0, pendingOrders: 0, dailyOrders: 0, consecutiveLosses: 0, exposureNotional: 0, symbolExposure: {} });
const instrument = { contractSize: 1, lotStep: 0.01, minUnits: 0.01, maxUnits: 100, conversionRate: 1, currency: 'USD', marginPerUnit: 1, tickSize: 0.01, stopsLevel: 2 };
const quote = () => ({ bid: 104.74, ask: 104.76, timestamp: NOW, roundTripCostPerUnit: 0.01, slippagePerUnit: 0.01 });
const book = () => ({ timestamp: NOW, bids: [[104.74, 100], [104.7, 50]], asks: [[104.76, 100], [104.8, 50]] });
const news = () => ({ verified: true, blocked: false, timestamp: NOW });
const input = (over = {}) => intelligenceInput({ now: NOW, account: account(), quote: quote(), instrument, book: book(), news: news(), ...over });
const proposal = () => evaluateSmartMoney(input()).setups.find(s => s.direction === 'BUY').proposal;

test('AI candle provenance rejects whole corrupt series and never fabricates a successful verification', () => {
  const valid = normalizeCandles(candles, { ...opts, fetchedAt: NOW - 1000 });
  assert.equal(valid.rejected, null); assert.equal(valid.candles.length, candles.length); assert.equal(valid.lastSuccessfulAt, NOW - 1000);
  assert.equal(normalizeCandles(candles, { ...opts, verified: false }).lastSuccessfulAt, null);
  assert.equal(normalizeCandles([...candles, candles.at(-1)], opts).rejected, 'DUPLICATE_CANDLES');
  assert.equal(normalizeCandles([candles[1], candles[0], ...candles.slice(2)], opts).rejected, 'UNORDERED_CANDLES');
  assert.equal(normalizeCandles(candles.filter((_, i) => i !== 12), opts).gapCount, 1);
  assert.equal(normalizeCandles(candles.map((c, i) => i === 12 ? { ...c, high: c.low - 1 } : c), opts).rejected, 'INVALID_OHLC');
  assert.equal(normalizeCandles(candles.map((c, i) => i === 12 ? { ...c, time: c.time + 1 } : c), opts).rejected, 'CANDLE_ALIGNMENT');
  assert.equal(normalizeCandles(candles.map((c, i) => i === 12 ? { ...c, time: NOW / 1000 + 900 } : c), opts).rejected, 'FUTURE_CANDLE');
  assert.equal(normalizeCandles([{ ...candles[0], time: new Date(candles[0].time * 1000).toISOString() }], opts).candles.length, 1);
  assert.equal(normalizeCandles(candles.map(({ volume, ...c }) => c), opts).candles[0].volume, null);
  assert.equal(normalizeCandles(candles.map(c => ({ ...c, volume: 0 })), { ...opts, volumeUnavailable: true }).candles[0].volume, null);
  assert.equal(normalizeCandles(candles.map(c => ({ ...c, volume: 0 })), opts).candles[0].volume, 0);
});

test('optional market sources distinguish absence, unverified data, stale data and invalid depth', () => {
  assert.equal(sourceHealth('order-book', null, { now: NOW }).code, 'ORDER_BOOK_UNAVAILABLE');
  assert.equal(sourceHealth('funding', null, { now: NOW }).code, 'FUNDING_UNAVAILABLE');
  assert.equal(sourceHealth('derivatives', null, { now: NOW, configured: true }).code, 'DERIVATIVES_UNAVAILABLE');
  assert.equal(sourceHealth('order-book', book(), { now: NOW, configured: true }).status, 'DEGRADED');
  assert.equal(sourceHealth('order-book', { ...book(), verified: true }, { now: NOW, configured: true }).status, 'HEALTHY');
  assert.equal(sourceHealth('order-book', { ...book(), verified: true, asks: [[104.7, 10]] }, { now: NOW, configured: true }).code, 'CROSSED_ORDER_BOOK');
  assert.equal(sourceHealth('order-book', { ...book(), verified: true, timestamp: NOW - 16000 }, { now: NOW, configured: true }).status, 'STALE');
  assert.equal(sourceHealth('funding', { fundingRate: 0.02, timestamp: NOW, verified: true }, { now: NOW, instrument: 'EUR/USD', configured: true }).status, 'HEALTHY');
  assert.equal(sourceHealth('funding', { fundingRate: 0.02, timestamp: NOW, verified: true, symbol: 'XAU/USD' }, { now: NOW, instrument: 'EUR/USD', configured: true }).code, 'INSTRUMENT_NOT_SUPPORTED');
});

test('unverified candles never reach model calls and model identities stay independent', async () => {
  const calls = [];
  const models = { call: async (role, request) => { calls.push({ role, request }); return model(role); } };
  const unverified = await evaluateWorkflow({ input: input({ verified: false }), models, now: () => NOW });
  assert.equal(unverified.reason, 'MARKET_DATA_UNVERIFIED'); assert.equal(unverified.proposal, null); assert.equal(calls.length, 0);
  const verified = await evaluateWorkflow({ input: input(), models, now: () => NOW, policy: { mode: 'manual' } });
  assert.equal(verified.proposalState, 'VALIDATED'); assert.equal(calls.length, 2); assert.deepEqual(calls.map(c => c.role), ['A', 'B']); assert.equal(calls[0].request.market, calls[1].request.market); assert.equal(Object.hasOwn(calls[1].request, 'A'), false);
  const duplicate = await evaluateWorkflow({ input: input(), models: { call: async role => model(role === 'A' ? 'A' : 'A') }, now: () => NOW, policy: { mode: 'manual' } });
  assert.equal(duplicate.reason, 'MODEL_SELF_APPROVAL'); assert.equal(duplicate.proposalState, 'REJECTED');
});

test('proposal lifecycle and manual approval use ISO or numeric timestamps and a live default clock', () => {
  const now = Date.now(), p = { ...proposal(), createdAt: new Date(now - 1000).toISOString(), expiresAt: new Date(now + 60000).toISOString(), validated: true };
  assert.equal(proposalTimestamp(p.createdAt), now - 1000); assert.equal(proposalTimestamp(p.expiresAt), now + 60000);
  assert.equal(proposalLifecycle({ proposal: p, now, features: { missing: [] }, comparison: { ok: true }, risk: { ok: true } }).state, 'VALIDATED');
  assert.equal(proposalLifecycle({ proposal: p, now: now + 60001, features: { missing: [] }, comparison: { ok: true }, risk: { ok: true } }).state, 'EXPIRED');
  assert.equal(proposalLifecycle({ proposal: { ...p, expiresAt: p.createdAt }, now }).state, 'REJECTED');
  const decision = { id: 'manual-1', status: 'MANUAL_REVIEW', proposalState: 'VALIDATED', proposal: p, comparison: { ok: true }, risk: { ok: true } };
  assert.equal(manualApproval(decision, { operator: 'fixture', policy: { mode: 'manual' } }).ok, true);
  assert.equal(manualApproval(decision, { operator: 'fixture', policy: { mode: 'manual' }, now: () => now + 60001 }).code, 'PROPOSAL_EXPIRED');
});

test('service expiry is journaled once and no AI order path can route demo or real orders', async () => {
  let now = NOW; const journal = createMemoryIntelligenceJournal();
  const service = createSniperIntelligenceService({ env: { SNIPER_INTELLIGENCE_MONITOR: 'false' }, journal, clock: () => now, models: { call: async role => model(role), status: () => [] }, feed: { fetchCandles: async () => ({ candles, source: 'fixture verified candles', verified: true }) } });
  const result = await service.analyze({ symbol: 'TEST', timeframe: 'M15', higherTimeframe: { direction: 'BUY', range: { low: 80, high: 140 } } });
  assert.equal(result.status, 200); assert.equal(result.body.status, 'WAIT'); assert.equal(result.body.executionAuthorized, false);
  const p = { ...proposal(), createdAt: NOW, expiresAt: NOW + 1000, validated: true };
  const id = 'fixture-expiry'; journal.append({ decisionId: id, type: 'PROPOSAL_CREATED', proposal: p, at: NOW }); journal.append({ decisionId: id, type: 'DECISION_OUTCOME', status: 'MANUAL_REVIEW', approved: false, at: NOW }); journal.append({ decisionId: id, type: 'PROPOSAL_STATE', proposalId: p.id, state: 'VALIDATED', validated: true, reasons: [], at: NOW });
  now += 1001; assert.equal(service.decision(id).proposalState, 'EXPIRED'); assert.equal(service.decision(id).status, 'WAIT'); assert.equal(journal.list({ decisionId: id }).filter(e => e.type === 'PROPOSAL_STATE' && e.state === 'EXPIRED').length, 1);
  assert.equal((await service.execute()).status, 403); assert.equal((await service.gateway.execute()).code, 'EXECUTION_DISABLED'); assert.equal((await service.gateway.reconcile()).code, 'EXECUTION_DISABLED');
  service.close();
});

test('AI status freshness follows the requested candle timeframe and does not retain healthy market evidence', async () => {
  for (const [timeframe, sec] of [['M15', 900], ['H2', 7200], ['H4', 14400], ['D1', 86400]]) {
    let now = NOW; const start = Math.floor(now / 1000 / sec) * sec - 80 * sec;
    const rows = Array.from({ length: 80 }, (_, i) => { const p = 100 + i * 0.1; return { time: start + i * sec, open: p - 0.05, high: p + 0.2, low: p - 0.2, close: p, volume: null }; });
    const service = createSniperIntelligenceService({ env: { SNIPER_INTELLIGENCE_MONITOR: 'false' }, journal: createMemoryIntelligenceJournal(), clock: () => now, models: { status: () => [], call: async () => null }, feed: { fetchCandles: async () => ({ candles: rows, source: 'fixture verified candles', verified: true }) } });
    const result = await service.analyze({ symbol: 'TEST', timeframe, higherTimeframe: { direction: 'BUY', range: { low: 80, high: 140 } } });
    assert.equal(result.body.dataVerified, true); assert.equal(service.status().components.market.status, 'HEALTHY'); assert.equal(service.status().components.structure.status, 'HEALTHY');
    now += 6 * 60000; assert.equal(service.status().components.market.status, 'HEALTHY'); assert.equal(service.status().lastAnalysisVerified, true);
    now += sec * 2000 + 120000; const status = service.status(); assert.equal(status.components.market.status, 'STALE'); assert.equal(status.components.structure.status, 'STALE'); assert.equal(status.lastAnalysisVerified, false); assert.equal(status.components.indicators.status, 'STALE'); assert.equal(status.components.database.status, 'DEGRADED'); assert.equal(status.components.scanner.status, 'UNAVAILABLE');
    const stale = await service.analyze({ symbol: 'TEST', timeframe, higherTimeframe: { direction: 'BUY', range: { low: 80, high: 140 } } }); assert.equal(stale.body.reason, 'MARKET_DATA_STALE'); assert.equal(stale.body.dataVerified, false); service.close();
  }
});

test('AI health keeps scanner, agent and monitor diagnostics explicit and sanitizes unknown codes', () => {
  for (const code of ['INTELLIGENCE_NOT_STARTED', 'AGENT_UNAVAILABLE', 'MONITOR_START_FAILED', 'NOT_RUN_NO_PROPOSAL', 'MULTIPLE_FORMING_CANDLES']) assert.equal(safeCode(code), code);
  assert.equal(safeCode('sensitive-provider-message', null), null);
});

test('AI mounted health registers scanner/API/worker evidence for an injected service', async () => {
  const service=createSniperIntelligenceService({env:{SNIPER_INTELLIGENCE_MONITOR:'false'},journal:createMemoryIntelligenceJournal(),clock:()=>NOW,models:{status:()=>[],call:async()=>null}}),app=express();
  let scanner=null,phase='OFF';app.locals.marketIntelligence={peekStatus:()=>scanner};
  const signalService={worker:{status:()=>({phase,lastCycleCompletedAt:Date.now()})}};
  mountSniperIntelligenceApi(app,{service,signalService,env:{}});
  assert.equal(service.status().components.scanner.status,'UNAVAILABLE'); assert.equal(service.status().components.api.code,'API_NOT_CHECKED'); assert.equal(service.status().components.worker.status,'DISABLED'); assert.equal(service.status().components.database.status,'DEGRADED');
  scanner={enabled:false,recentScans:[]}; assert.equal(service.status().components.scanner.status,'DISABLED');
  scanner={enabled:true,recentScans:[{status:'COMPLETED',stats:{providerFailures:0,invalid:0,timeouts:0}}],lastAttemptAt:new Date().toISOString(),lastSuccessfulScan:{finishedAt:new Date().toISOString()}}; assert.equal(service.status().components.scanner.status,'HEALTHY');
  scanner.recentScans[0].stats.providerFailures=1;assert.equal(service.status().components.scanner.status,'DEGRADED');
  phase='PAUSED';assert.equal(service.status().components.worker.status,'UNAVAILABLE');phase='WAITING';assert.equal(service.status().components.worker.status,'HEALTHY');
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');try{const url='http://127.0.0.1:'+server.address().port+'/api/sniper/intelligence/status';assert.equal((await fetch(url)).status,200);assert.equal(service.status().components.api.status,'HEALTHY');assert.equal((await (await fetch(url)).json()).components.api.status,'HEALTHY');}finally{await new Promise(r=>server.close(r));service.close();}
});

test('model status and call evidence require independent verification and expose failures', async () => {
  const env={SNIPER_MODEL_A_PROVIDER:'openai',SNIPER_MODEL_A_MODEL:'fixture-a',SNIPER_MODEL_A_API_KEY:'fixture-key',SNIPER_MODEL_A_CAPABILITIES:'text,json',SNIPER_MODEL_A_INPUT_USD_PER_M:'1',SNIPER_MODEL_A_OUTPUT_USD_PER_M:'2',SNIPER_MODEL_A_PRICING_SOURCE:'https://example.com/pricing',SNIPER_MODEL_A_PRICING_CHECKED_AT:new Date(NOW).toISOString(),SNIPER_MODEL_A_PRICING_VERIFIED:'true'};
  const calls=[];const adapter=createModelAdapter({env,now:()=>NOW,fetchImpl:async(url)=>{calls.push(url);return new Response(JSON.stringify(String(url).includes('/models/')?{id:'fixture-a',capabilities:['text','json']}:{choices:[{message:{content:JSON.stringify({vote:'APPROVE',direction:'BUY',confidence:0.8,evidence:[],risks:[],conflicts:[]})}}]}),{status:200,headers:{'content-type':'application/json'}});}});
  assert.equal(adapter.status()[0].verified,false);assert.equal((await adapter.verify('A')).available,true);assert.equal(adapter.status()[0].verified,true);const value=await adapter.call('A',{market:{symbol:'TEST'}});assert.equal(value.status,'AVAILABLE');assert.equal(value.verified,true);assert.equal(value.health.status,'HEALTHY');assert.equal(calls.length,2);
  const failed=createModelAdapter({env,now:()=>NOW,fetchImpl:async()=>new Response('{}',{status:401})});assert.equal((await failed.verify('A')).reason,'MODEL_API_ACCESS_DENIED');assert.equal(failed.status()[0].verified,false);assert.equal(failed.status()[0].health.status,'UNAVAILABLE');
});

test('persisted proposal expiry is reconstructed and journaled once across service reopen', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sniper-intelligence-expiry-')), path = join(dir, 'journal.sqlite'); let journal = openIntelligenceJournal(path), service = null;
  try {
    const p = { ...proposal(), createdAt: NOW, expiresAt: NOW + 1000, validated: true }, id = 'persisted-expiry';
    journal.append({ decisionId: id, type: 'PROPOSAL_CREATED', proposal: p, at: NOW }); journal.append({ decisionId: id, type: 'PROPOSAL_STATE', proposalId: p.id, state: 'VALIDATED', validated: true, reasons: [], at: NOW }); journal.append({ decisionId: id, type: 'DECISION_OUTCOME', status: 'MANUAL_REVIEW', approved: false, at: NOW }); journal.close(); journal = openIntelligenceJournal(path);
    service = createSniperIntelligenceService({ env: { SNIPER_INTELLIGENCE_MONITOR: 'false' }, journal, clock: () => NOW + 1001 }); assert.equal(service.decision(id).proposalState, 'EXPIRED'); assert.equal(service.decision(id).proposal.confidence, null); service.close(); journal.close(); journal = openIntelligenceJournal(path);
    service = createSniperIntelligenceService({ env: { SNIPER_INTELLIGENCE_MONITOR: 'false' }, journal, clock: () => NOW + 2000 }); assert.equal(service.decision(id).status, 'WAIT'); assert.equal(journal.list({ decisionId: id }).filter(e => e.type === 'PROPOSAL_STATE' && e.state === 'EXPIRED').length, 1);
  } finally { service?.close(); journal.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('MT5 diagnostics separate process, heartbeat, terminal and explicit account binding', () => {
  const at = NOW, key = 'a'.repeat(32), process = { pid: 123, instance_id: 'fixture-123', started_at: '2026-12-25T00:00:00Z' };
  const raw = { connected: true, verified: true, heartbeat: at / 1000, terminalConnected: true, process, account: { identityVerified: true, accountKey: key, accountMasked: '••••3210', server: 'ExnessDemo', timestamp: at } };
  const current = mt5Diagnostics(raw, { now: at, expectedKey: key, expectedServer: 'ExnessDemo' });
  assert.equal(current.process.status, 'HEALTHY'); assert.equal(current.heartbeat.status, 'HEALTHY'); assert.equal(current.account.status, 'HEALTHY'); assert.equal(current.binding.status, 'HEALTHY'); assert.equal(current.accountKey, key); assert.equal(current.accountMasked, '••••3210');
  const unbound = mt5Diagnostics(raw, { now: at }); assert.equal(unbound.binding.code, 'MT5_ACCOUNT_NOT_BOUND');
  const changed = mt5Diagnostics({ connected: false, verified: false, code: 'MT5_ACCOUNT_CHANGED', heartbeat: at / 1000, process }, { now: at, expectedKey: key }); assert.equal(changed.gateway.status, 'HEALTHY'); assert.equal(changed.binding.code, 'MT5_ACCOUNT_CHANGED'); assert.equal(changed.identity.code, 'MT5_ACCOUNT_CHANGED');
  const stale = mt5Diagnostics({ ...raw, heartbeat: (at - 60000) / 1000, terminalConnected: false }, { now: at, expectedKey: key }); assert.equal(stale.heartbeat.code, 'MT5_HEARTBEAT_STALE'); assert.equal(stale.terminal.code, 'MT5_TERMINAL_DISCONNECTED');
  const mismatch = mt5Diagnostics({ ...raw, process: { ...process, pid: 456 } }, { now: at, previous: current }); assert.equal(mismatch.process.code, 'MT5_PROCESS_MISMATCH');
  const unsafe = mt5Diagnostics({ ...raw, account: { ...raw.account, server: 'token=secret' } }, { now: at }); assert.equal(unsafe.serverName, null); assert.equal(unsafe.server.status, 'UNAVAILABLE');
});
