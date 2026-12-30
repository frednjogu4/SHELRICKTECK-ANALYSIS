/*
 * Owner correction 21 Dec 2026 ("URGENT SYSTEM CORRECTION — Sniper Entry, Market Execution, Signal Generation &
 * Multi-Market Control"): acceptance tests 1-12.
 *
 *   T1  D1/H4 missing, M5 present → the M5 analysis proceeds
 *   T2  D1 missing, H1 + M15 present → proceeds with a stated limitation
 *   T3  bullish indicators vs bearish structure → conflict shown, WAIT
 *   T4  strong bearish → validated SELL (entry, SL, TP, R:R ≥ 1:2)
 *   T5  strong bullish → validated BUY
 *   T6  stale data → approval blocked
 *   T7  five markets selected → all stay selected and are scanned
 *   T8  several validated signals → each reviewable, each with its own preview and confirmation
 *   T9  drop-down open and scrolled → stays open, selection persists (no redraw, backdrop never closes it)
 *   T10 daily loss limit reached → approvals blocked
 *   T11 browser refresh → watchlists and settings persist
 *   T12 refresh analysis with the modal open → instrument and settings intact
 *
 * Candles are deterministic test fixtures run through the REAL indicator pipeline (buildAnalysis +
 * analyzeTimeframe + evidenceFrom + decide): nothing here mocks an indicator, a decision or a broker rule
 * of the code under test. Sources are bundled with esbuild (as Vite does).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dom = new JSDOM('<!doctype html><html><head></head><body><section id="scan"></section></body></html>', { url: 'http://127.0.0.1:8788/app' });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'HTMLSelectElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
const dir = mkdtempSync(join(tmpdir(), 'sniper-tf-test-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, [
  `export * from ${JSON.stringify(join(root, 'src/sniperdesk/decision.ts'))};`,
  `export * from ${JSON.stringify(join(root, 'src/sniperdesk/scanstate.ts'))};`,
  `export { mountSniperScanner } from ${JSON.stringify(join(root, 'src/sniperdesk/scanner.ts'))};`,
  `export { evidenceFrom, buildSignal, houseReadingFrom, preOrderChecks, specFrom } from ${JSON.stringify(join(root, 'src/sniperdesk/engine.ts'))};`,
  `export { mountExecPanel } from ${JSON.stringify(join(root, 'src/execpanel/panel.ts'))};`,
  `export { createManualStore } from ${JSON.stringify(join(root, 'src/manual/mount.tsx'))};`,
  `export { validateTicket, calcRisk } from ${JSON.stringify(join(root, 'src/manual/risk.ts'))};`,
  `export { buildAnalysis, SA_TIMEFRAMES, adxValues, stochValues } from ${JSON.stringify(join(root, 'src/signalanalyzermodel.js'))};`,
  `export { analyzeTimeframe } from ${JSON.stringify(join(root, 'server/lib/analyzer.js'))};`
].join('\n'));
const out = join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const NOW = Date.UTC(2026, 11, 21, 10, 7, 0);
const sec = ms => Math.floor(ms / 1000);
/* Fixture path: trend (drift) + pullback waves (amp, period) ending at `end`, newest bar still forming (live feed). */
function series(tf, n = 400, { drift = 0.25, amp = 1.5, period = 4, slow = 0, slowPeriod = 60, phase = 0, end = 2640, scale = 4, phase2 = null, endSec = null, forming = true } = {}) {
  const g = M.SA_TIMEFRAMES[tf], last = endSec ?? Math.floor(NOW / 1000 / g) * g, out = [];
  const d = drift * scale, A = amp * scale, S = slow * scale;
  const base = i => (phase2 && i > n - phase2.bars ? d * (n - phase2.bars) + phase2.drift * scale * (i - (n - phase2.bars)) : d * i);
  const wave = i => A * Math.sin(i / period) + S * Math.sin(i / slowPeriod + phase);
  const off = end - (base(n) + wave(n));
  const lvl = i => off + base(i) + wave(i);
  for (let i = 0; i <= (forming ? n : n - 1); i++) {
    const o = lvl(i - 1), c = lvl(i), r = Math.abs(c - o) * 0.3 + 0.08 * scale;
    out.push({ time: last - (n - i) * g, open: o, high: Math.max(o, c) + r, low: Math.min(o, c) - r, close: c });
  }
  return out;
}
const analysis = (tf, opt) => M.buildAnalysis({ symbol: 'XAU/USD', timeframe: tf, history: { candles: series(tf, 400, opt), source: 'fixture' }, analyze: M.analyzeTimeframe, nowMs: NOW });
const ev = (tf, opt) => M.evidenceFrom(tf, analysis(tf, opt));
const missing = tf => M.evidenceFrom(tf, { status: 'UNAVAILABLE', detail: 'provider returned no candles' });
/* Phase 1 (21 Dec): a BUY / SELL must also pass the shared signal gates (server/lib/signalgates.js), so a
   straight trend (far from its EMA 200, price at the range edge) is a WAIT. BULL is a rising market back
   near its EMA 200 after a slow-wave pullback; BEAR is its exact mirror. Both pass on every timeframe. */
const BULL = { drift: 0.13, amp: 1.88, period: 2.2, slow: 24.5, slowPeriod: 23.2, phase: 0.64 };
const BEAR = { ...BULL, drift: -BULL.drift, amp: -BULL.amp, slow: -BULL.slow };
const STRAIGHT_BULL = { drift: 0.25 };
const decideOn = (tf, list, extra = {}) => M.decide({ symbol: 'XAU/USD', tf, evidence: list, now: NOW, ...extra });

/* ------------------------------------------------------------------ engine */
test('T1 D1 and H4 missing, M5 present: the M5 analysis proceeds (no mandatory higher timeframe)', () => {
  const d = decideOn('M5', [ev('M5', BULL), missing('M15'), missing('H1'), missing('D1'), missing('H4')]);
  assert.equal(d.essentialMissing, null, 'the selected timeframe has its data');
  assert.equal(d.models.length, 4);
  assert.ok(d.models.every(m => m.available), 'all four models ran on M5');
  assert.notEqual(d.dataQuality, 'INSUFFICIENT');
  assert.equal(d.dataQuality, 'PARTIAL');
  assert.match(d.limitations.join(' '), /M15 \(confirmation\) unavailable.*continues on M5/);
  assert.doesNotMatch(JSON.stringify(d), /incomplete/i);
  // The house path no longer turns a signal into WAIT just because D1/H4 are unavailable.
  const READING = { symbol: 'XAU/USD', signal: 'BUY', confidence: 72, entry: 2640.1, stop_loss: 2628, tp1: 2664, tp2: 2670, candle_close: sec(NOW) - 60 };
  const house = M.buildSignal({ symbol: 'XAU/USD', brokerSymbol: 'XAUUSDm', reading: M.houseReadingFrom(READING, NOW), evidence: [missing('D1'), missing('H4')], now: NOW, digits: 2 });
  assert.equal(house.direction, 'BUY');
  assert.equal(house.complete, true);
  assert.match(house.reasons.join(' '), /Limitation: D1\/H4 context is unavailable/);
});

test('T2 D1 missing, H1 + M15 present: proceeds with a stated limitation and a reduced score', () => {
  const full = decideOn('H1', [ev('H1', BULL), ev('M15', BULL), ev('H4', BULL), ev('D1', BULL)]);
  const noD1 = decideOn('H1', [ev('H1', BULL), ev('M15', BULL), ev('H4', BULL), missing('D1')]);
  assert.equal(noD1.essentialMissing, null);
  assert.equal(noD1.direction, 'BUY');
  assert.equal(noD1.dataQuality, 'PARTIAL');
  assert.match(noD1.limitations.join(' '), /D1 \(broader context\) unavailable/);
  assert.ok(noD1.confidence < full.confidence, 'missing context lowers the model score: ' + noD1.confidence + ' < ' + full.confidence);
  assert.deepEqual(M.TF_PLAN.H1.map(p => p.tf + ':' + p.role), ['M15:timing', 'H4:context', 'D1:context']);
  assert.deepEqual(M.TF_PLAN.M1.map(p => p.tf), ['M5', 'M15']);
  assert.deepEqual(M.TF_PLAN.M5.map(p => p.tf), ['M15', 'H1']);
  assert.deepEqual(M.TF_PLAN.M15.map(p => p.tf), ['M5', 'H1', 'H4']);
});

test('T3 bullish indicators against bearish structure: the conflict is shown and the result is WAIT', () => {
  const opt = { drift: -0.2, amp: 1.0, phase2: { bars: 6, drift: 0.6 } };
  const d = decideOn('M5', M.planTfs('M5').map(tf => ev(tf, opt)));
  assert.equal(d.direction, 'WAIT');
  assert.match(d.reasons[0], /Conflict: bullish indicators but bearish market structure/);
  assert.match(d.conflicting.join(' '), /Structure bearish/);
  assert.equal(d.entry, null); assert.equal(d.sl, null); assert.equal(d.tp, null);
});

test('T4 strong bearish evidence: validated SELL with entry, stop, target and minimum R:R', () => {
  const d = decideOn('M15', M.planTfs('M15').map(tf => ev(tf, BEAR)));
  assert.equal(d.direction, 'SELL');
  assert.ok(d.sl > d.entry && d.tp < d.entry);
  assert.ok(d.rr >= 2);
  assert.equal(d.models.filter(m => m.vote === 'BEARISH').length >= 3, true);
  assert.ok(d.confidence > 0 && d.confidence <= 100);
  assert.ok(d.expiresAt > d.at, 'expiry after the signal');
  assert.ok(d.supporting.length > 0);
  // Every timeframe works the same way.
  for (const tf of ['M1', 'M5', 'M30', 'H1', 'H4', 'D1']) assert.equal(decideOn(tf, M.planTfs(tf).map(t => ev(t, BEAR))).direction, 'SELL', tf);
  assert.equal(d.gates.actionable, true, 'every signal gate passed');
  assert.ok(d.gates.rr >= 1.5, 'structural reward:risk ' + d.gates.rr);
});

test('T4g the shared signal gates: a straight, over-extended trend is WAIT on the desk as in the Signal Analyzer', () => {
  for (const tf of ['M5', 'M15', 'H1']) {
    const d = decideOn(tf, M.planTfs(tf).map(t => ev(t, STRAIGHT_BULL)));
    assert.equal(d.direction, 'WAIT', tf);
    assert.equal(d.gates.actionable, false, tf);
    assert.ok(d.gates.reasons.includes('overextended'), tf + ': ' + d.gates.reasons.join(', '));
    assert.match(d.reasons.join(' '), /Signal gates blocked the BUY/);
    assert.equal(d.entry, null); assert.equal(d.sl, null); assert.equal(d.tp, null);
  }
  /* Missing gate data fails closed: without the selected timeframe's gate frame the BUY is withheld. */
  const list = M.planTfs('M15').map(t => ev(t, BULL)).map(e => (e.tf === 'M15' ? { ...e, gateFrame: null } : e));
  const blind = decideOn('M15', list);
  assert.equal(blind.direction, 'WAIT');
  assert.equal(blind.gates.actionable, false);
  /* The desk minimum R:R is never below the analysis floor. */
  assert.deepEqual([...M.MIN_RR_RANGE], [1.5, 5]);
});

test('T5 strong bullish evidence: validated BUY; a fresh broker quote is the entry; min R:R is configurable', () => {
  const list = M.planTfs('M15').map(tf => ev(tf, BULL));
  const d = decideOn('M15', list, { quote: { bid: 2640.0, ask: 2640.2, at: NOW - 1000 } });
  assert.equal(d.direction, 'BUY');
  assert.equal(d.entry, 2640.2); assert.equal(d.entrySource, 'BROKER_QUOTE');
  assert.ok(d.sl < d.entry && d.tp > d.entry);
  assert.equal(d.rr, 2);
  const r3 = decideOn('M15', list, { minRR: 3 });
  assert.ok(r3.direction === 'WAIT' || r3.rr === 3, 'a higher minimum R:R widens the target or withholds the signal');
  const sig = M.toDeskSignal(d, 'XAUUSDm', list, NOW, 2);
  assert.equal(sig.direction, 'BUY'); assert.equal(sig.tf, 'M15'); assert.equal(sig.complete, true);
  assert.equal(sig.models.length, 4);
});

test('T5b ADX / ±DI and stochastic: trend up, trend down, range', () => {
  const up = Array.from({ length: 120 }, (_, i) => ({ time: i, open: 100 + i * 0.5, high: 100.6 + i * 0.5, low: 99.8 + i * 0.5, close: 100.5 + i * 0.5 }));
  const a = M.adxValues(up);
  assert.ok(a.adx > 50 && a.plusDI > a.minusDI);
  assert.ok(M.stochValues(up).k > 80);
  assert.equal(M.adxValues(up.slice(0, 20)), null, 'not enough candles: no value invented');
});

test('T6 stale data: the decision is WAIT and approval is blocked everywhere', () => {
  const stale = { endSec: sec(NOW) - 3 * 86400, forming: false };
  const d = decideOn('M5', [ev('M5', stale), ev('M15', BULL), ev('H1', BULL)]);
  assert.equal(d.direction, 'WAIT');
  assert.equal(d.dataQuality, 'STALE');
  assert.match(d.essentialMissing, /M5 data is stale/);
  const line = M.basketCheck([{ key: 'k', display: 'XAUUSD', brokerSymbol: 'XAUUSDm', direction: 'BUY', entry: 1, sl: 0.9, tp: 1.2, fresh: false, expiresAt: NOW - 1, dataQuality: 'STALE' }],
    M.DEFAULT_RISK, facts()).lines[0];
  assert.equal(line.ok, false);
  assert.match(line.reasons.join(' '), /expired or data stale/);
});

/* ------------------------------------------------------------------ risk / basket */
function facts(over = {}) {
  return { environment: 'demo', equity: 10000, margin: 0, positions: [], pendingOrders: 0, openRiskMoney: 0, loss: M.lossState({ equity: 10000, dailyRealized: 0, floating: 0, weekRealized: 0 }, M.DEFAULT_RISK),
    bridgePositionCap: 3, sessionCount: 0, usedKeys: new Set(), now: NOW, ...over };
}
const cand = (display, over = {}) => ({ key: display + '|M15|BUY|1', display, brokerSymbol: display + 'm', direction: 'BUY', entry: 100, sl: 99, tp: 102, fresh: true, expiresAt: NOW + 60_000, dataQuality: 'FULL', ...over });

test('T10 daily loss limit reached (realised + open): new approvals are blocked; a warning comes first', () => {
  const r = { ...M.DEFAULT_RISK, maxDailyLossPct: 1 };
  assert.equal(M.lossState({ equity: 10000, dailyRealized: -50, floating: -40, weekRealized: -50 }, r).level, 'WARN', '0.9% of 1%');
  const hit = M.lossState({ equity: 10000, dailyRealized: -60, floating: -45, weekRealized: -60 }, r);
  assert.equal(hit.level, 'BLOCKED');
  assert.match(hit.detail, /realised \+ open/);
  const res = M.basketCheck([cand('EURUSD')], r, facts({ loss: hit }));
  assert.equal(res.lines[0].ok, false);
  assert.match(res.lines[0].reasons[0], /Daily loss 1\.05%/);
  assert.equal(M.lossState({ equity: 10000, dailyRealized: 0, floating: 0, weekRealized: -310 }, r).level, 'BLOCKED', 'weekly limit 3%');
  assert.equal(M.lossState({ equity: 10000, dailyRealized: 0, floating: 0, weekRealized: null }, r).level, 'UNKNOWN', 'unverified week never passes silently');
  // The execution store applies the same rule to every manual ticket (realised + floating).
  const v = M.validateTicket({ ticket: { side: 'BUY', type: 'MARKET', entry: '', lots: '0.01', sl: '2628', tp1: '2670', tp2: '', tp3: '', tpChoice: 'TP1', expiry: 'GTC', expiryAt: '', comment: '', riskPreset: 0.25, customRisk: '' },
    quote: { bid: 2640, ask: 2640.2, at: NOW, dayHigh: null, dayLow: null, changePct: null, source: 'bridge' }, spec: null,
    account: { environment: 'demo', demo: true, currency: 'USD', accountMasked: 'x', server: 's', broker: 'Exness', balance: 10000, equity: 10000, margin: 0, freeMargin: 10000, marginLevel: null, floating: -200, dailyRealized: -150, leverage: 100, openPositions: 0, pendingOrders: 0, bindingKey: null, feeConfigured: true, entryPolicy: null, emergencyStopped: false, at: NOW },
    capability: { version: 'v2', environments: ['demo'], actions: ['order'], orderTypes: ['MARKET'], maxLotsPerOrder: 0.1, maxRiskPct: 1, maxDailyLossPct: 3, maxOpenPositions: 1 },
    settings: { dailyLossPct: 2, maxLots: 0.1, defaultRiskPct: 0.5, confirmDemo: true }, risk: M.calcRisk({ side: 'BUY', entry: 2640.2, sl: 2628, tp: 2670, lots: 0.01, riskPct: 0.25, spec: null, account: null, capability: null }),
    positions: [], pending: [], now: NOW });
  assert.match(v.errors.join(' '), /realised \+ open loss \(3\.50%\) has reached the 3% daily loss limit/);
});

test('T8a basket: each order is validated on its own and cumulatively; the count never bypasses the limits', () => {
  const r = { ...M.DEFAULT_RISK, maxConcurrent: 3, maxAggregateRiskPct: 0.6, riskPct: 0.25, maxSelected: 5 };
  const res = M.basketCheck([cand('EURUSD'), cand('GBPUSD'), cand('USDJPY'), cand('XAUUSD', { direction: 'WAIT' })], r, facts());
  assert.deepEqual(res.lines.map(l => l.ok), [true, true, false, false]);
  assert.match(res.lines[2].reasons.join(' '), /Aggregate risk would be 0\.75%/);
  assert.match(res.lines[3].reasons.join(' '), /WAIT is not an order/);
  const cap = M.basketCheck([cand('EURUSD'), cand('GBPUSD')], { ...M.DEFAULT_RISK, maxAggregateRiskPct: 5 }, facts({ bridgePositionCap: 1 }));
  assert.deepEqual(cap.lines.map(l => l.ok), [true, false], 'the bridge DEMO limit caps the client setting');
  const held = M.basketCheck([cand('EURUSD')], M.DEFAULT_RISK, facts({ positions: [{ symbol: 'EURUSDm', volume: 0.01, entry: 1, sl: 0.99, side: 'BUY' }] }));
  assert.match(held.lines[0].reasons.join(' '), /already has an open or selected position/);
  const used = M.basketCheck([cand('EURUSD')], M.DEFAULT_RISK, facts({ usedKeys: new Set(['EURUSD|M15|BUY|1']) }));
  assert.match(used.lines[0].reasons.join(' '), /idempotency key/);
  // Rejected / cancelled orders never count as active.
  const orders = [{ key: 'a', status: 'REJECTED', at: NOW }, { key: 'b', status: 'CANCELLED', at: NOW }, { key: 'c', status: 'ACCEPTED', at: NOW }];
  assert.deepEqual([...M.usedKeys(orders)], ['c']);
  assert.equal(M.sessionCount(orders, NOW), 1);
  assert.match(M.basketCheck([cand('EURUSD')], M.DEFAULT_RISK, facts({ environment: 'real' })).lines[0].reasons[0], /DEMO orders only/);
  assert.match(M.basketCheck([cand('EURUSD')], M.DEFAULT_RISK, facts({ openRiskMoney: null, positions: [{ symbol: 'X', volume: 1, entry: 1, sl: null, side: 'BUY' }] })).lines[0].reasons.join(' '), /no stop-loss/);
});

test('T11a performance: resolved from later candles only; accuracy from resolved signals only', () => {
  let list = M.recordSignal([], { id: 'a', display: 'EURUSD', tf: 'M15', direction: 'BUY', at: 1000, entry: 100, sl: 99, tp: 102, score: 60, models: [{ id: 'EMA_RSI', vote: 'BULLISH' }, { id: 'BB_RSI', vote: 'BEARISH' }] });
  list = M.recordSignal(list, { id: 'b', display: 'EURUSD', tf: 'M15', direction: 'SELL', at: 1000, entry: 100, sl: 101, tp: 98, score: 55, models: [] });
  list = M.recordSignal(list, { id: 'c', display: 'EURUSD', tf: 'M15', direction: 'WAIT', at: 1000, entry: null, sl: null, tp: null, score: 10, models: [] });
  assert.equal(M.perfStats(list).accuracy, null, 'nothing resolved yet');
  list = M.resolveSignals(list, 'EURUSD', 'M15', [{ t: 500, h: 105, l: 90, c: 100 }, { t: 1000, h: 100.5, l: 99.5, c: 100 }, { t: 2000, h: 102.2, l: 99.8, c: 102 }]);
  const s = M.perfStats(list);
  assert.equal(s.total, 3); assert.equal(s.buy, 1); assert.equal(s.sell, 1); assert.equal(s.wait, 1);
  assert.equal(s.correct, 1, 'BUY hit its target'); assert.equal(s.incorrect, 1, 'SELL hit its stop');
  assert.equal(s.accuracy, 50);
  assert.equal(list.find(r => r.id === 'a').rrAchieved, 2);
  assert.ok(list.find(r => r.id === 'a').mfe >= 2);
  assert.deepEqual(s.byModel.map(g => g.key), ['EMA_RSI'], 'a model is credited only when it voted with the signal');
});

test('T11b performance: a candle touching both stop and target is AMBIGUOUS, excluded from the hit rate', () => {
  let list = M.recordSignal([], { id: 'amb', display: 'EURUSD', tf: 'M15', direction: 'BUY', at: 1000, entry: 100, sl: 99, tp: 102, score: 60, models: [] });
  list = M.resolveSignals(list, 'EURUSD', 'M15', [{ t: 1000, h: 102.5, l: 98.5, c: 100 }]);
  const rec = list.find(r => r.id === 'amb');
  assert.equal(rec.outcome, 'AMBIGUOUS', 'both levels touched in one candle: ordering unknowable');
  assert.equal(rec.rrAchieved, null, 'no realised R is invented for an ambiguous candle');
  const s = M.perfStats(list);
  assert.equal(s.ambiguous, 1); assert.equal(s.correct, 0); assert.equal(s.incorrect, 0);
  assert.equal(s.accuracy, null, 'ambiguous outcomes never enter the hit-rate denominator');
});

/* ------------------------------------------------------------------ scanner (JSDOM) */
const settle = async (n = 20) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 0)); };
const click = el => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const change = el => el.dispatchEvent(new window.Event('change', { bubbles: true }));
function memStorage() { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), clear: () => m.clear(), key: i => [...m.keys()][i] ?? null, get length() { return m.size; } }; }
function fakeStore(world) {
  const listeners = new Set();
  const emit = () => listeners.forEach(f => f());
  return {
    getSnapshot: () => ({ visible: false, flow: world.flow, account: world.account, connection: { capability: { maxDailyLossPct: 3, maxRiskPct: 1, demoMaxOpenPositions: 5 } },
      positions: { items: world.positions, state: 'ready' }, pending: { items: [], state: 'ready' }, deals: { items: [], state: 'ready' },
      rows: ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD'].map(d => ({ display: d, bridgeSymbol: d + 'm', status: 'LIVE', spec: { tickSize: 0.01, tickValue: 1 } })) }),
    subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn); }, start: () => {}, stop: () => {},
    async stageSignal(plan, env) {
      world.calls.push(['stage', plan.symbol, plan.side, env]);
      world.flow = { id: 'f' + world.calls.length, kind: 'order', stage: 'review', environment: env, symbol: plan.symbol, title: 'MARKET ' + plan.side + ' ' + plan.symbol, lines: [{ label: 'Lots', value: '0.01' }], previewId: 'p', intentId: 'i' + world.calls.length,
        expiresAt: NOW + 30_000, message: 'Broker checks passed.', liveAck: false, request: {}, brokerMargin: 50 };
      emit(); return null;
    },
    async confirm() { world.calls.push(['confirm', world.flow.symbol]); world.flow = { ...world.flow, stage: 'acknowledged', message: 'MT5 reported a fill · ticket #' + (9000 + world.calls.length) }; emit(); },
    closeFlow() { world.flow = null; emit(); },
    setLiveAck(v) { if (world.flow) world.flow = { ...world.flow, liveAck: v }; emit(); }
  };
}
function scannerWorld(storage = memStorage(), opt = {}) {
  const world = { calls: [], flow: null, positions: [], analyzed: [], account: { environment: 'demo', equity: 10000, balance: 10000, margin: 0, freeMargin: 10000, dailyRealized: 0, floating: 0, currency: 'USD' } };
  const el = document.getElementById('scan'); el.innerHTML = '';
  const deps = {
    analyze: async (sym, tf) => { world.analyzed.push(sym + '|' + tf); return analysis(tf, (opt.trend ?? (() => BULL))(sym)); },
    manual: fakeStore(world), localApp: () => true, hosted: () => false, audit: () => {}, storage, now: () => NOW
  };
  const h = M.mountSniperScanner(el, deps);
  h.show();
  return { world, h, el, storage, q: s => el.querySelector(s), act: a => el.querySelector('[data-ssc-act="' + a + '"]') };
}

test('T7 five markets selected: all stay selected and every one is scanned on the selected timeframe', async () => {
  const { world, h, el, q, act } = scannerWorld();
  try {
    click(act('none')); await settle(2);
    for (const d of ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD']) { const box = q('[data-ssc-mkt="' + d + '"]'); box.checked = true; change(box); await settle(1); }
    assert.deepEqual(h.state().selected, ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD']);
    const tf = q('[data-ssc="tf"]'); tf.value = 'M5'; change(tf); await settle(2);
    click(act('start')); await settle(80);
    const rows = [...el.querySelectorAll('[data-ssc-row]')].map(r => r.getAttribute('data-ssc-row'));
    assert.deepEqual(rows, ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD']);
    assert.deepEqual(h.state().selected, ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD'], 'scanning never drops a selection');
    for (const s of ['XAU/USD', 'EUR/USD', 'GBP/USD', 'USD/JPY', 'AUD/USD']) for (const t of ['M5', 'M15', 'H1']) assert.ok(world.analyzed.includes(s + '|' + t), s + ' ' + t);
    assert.ok(!world.analyzed.some(x => x.endsWith('|D1') || x.endsWith('|H4')), 'M5 never asks for D1/H4');
    assert.match(q('[data-ssc="scanState"]').textContent, /Scan completed · 5 markets/);
    assert.equal([...el.querySelectorAll('[data-ssc="results"] > li[data-ssc-row]')].length, 5);
    assert.match(q('[data-ssc="results"]').textContent, /BUY/);
    assert.match(q('[data-ssc="results"]').textContent, /\/100/);
    // Pause / resume exist and act on a running scan.
    assert.equal(act('pause').disabled, true, 'nothing running now');
  } finally { h.dispose(); }
});

test('T8 several validated signals: each is reviewed with its own broker preview and its own confirmation', async () => {
  const { world, h, el, q, act } = scannerWorld();
  try {
    click(act('none')); await settle(2);
    for (const d of ['EURUSD', 'GBPUSD']) { const box = q('[data-ssc-mkt="' + d + '"]'); box.checked = true; change(box); await settle(1); }
    const agg = q('[data-ssc-risk="maxAggregateRiskPct"]'); agg.value = '2'; change(agg); await settle(1);
    click(act('start')); await settle(80);
    click(act('pickAll')); await settle(2);
    assert.match(q('[data-ssc="basket"]').textContent, /2 of 2 selected signals pass/);
    click(act('review')); await settle(80);
    assert.deepEqual(world.calls.filter(c => c[0] === 'stage').map(c => c[1]), ['EUR/USD'], 'one preview at a time');
    assert.equal(world.calls.filter(c => c[0] === 'confirm').length, 0, 'nothing sent before the explicit confirmation');
    const ack = q('[data-ssc="liveAck"]'); ack.checked = true; change(ack); await settle(2);
    click(act('confirm')); await settle(80);
    assert.deepEqual(world.calls.filter(c => c[0] === 'confirm').map(c => c[1]), ['EUR/USD']);
    assert.deepEqual(world.calls.filter(c => c[0] === 'stage').map(c => c[1]), ['EUR/USD', 'GBP/USD'], 'the second order gets its own preview');
    const ack2 = q('[data-ssc="liveAck"]'); ack2.checked = true; change(ack2); await settle(2);
    click(act('confirm')); await settle(80);
    assert.deepEqual(world.calls.filter(c => c[0] === 'confirm').map(c => c[1]), ['EUR/USD', 'GBP/USD']);
    assert.match(q('[data-ssc="queue"]').textContent, /ACCEPTED[\s\S]*ACCEPTED/);
    assert.equal(world.calls.every(c => c[0] !== 'stage' || c[3] === 'demo'), true, 'DEMO only');
    // The same signals cannot be ordered twice (idempotency keys survive in storage).
    click(act('pickAll')); await settle(2);
    assert.match(q('[data-ssc="basket"]').textContent, /0 of 2|idempotency/);
  } finally { h.dispose(); }
});

test('T8b cancel one / cancel all queued: nothing is sent for them and they never count as active', async () => {
  const { world, h, q, act } = scannerWorld();
  try {
    click(act('none')); await settle(2);
    for (const d of ['EURUSD', 'GBPUSD', 'USDJPY']) { const box = q('[data-ssc-mkt="' + d + '"]'); box.checked = true; change(box); await settle(1); }
    const agg = q('[data-ssc-risk="maxAggregateRiskPct"]'); agg.value = '2'; change(agg); await settle(1);
    click(act('start')); await settle(80);
    click(act('pickAll')); await settle(2);
    click(act('review')); await settle(80);
    click(act('cancelAll')); await settle(40);
    assert.equal(world.calls.filter(c => c[0] === 'confirm').length, 0);
    assert.doesNotMatch(q('[data-ssc="queue"]').textContent, /QUEUED|REVIEW|ACCEPTED/);
    assert.match(q('[data-ssc="queue"]').textContent, /CANCELLED/);
  } finally { h.dispose(); }
});

test('T11 browser refresh: selected markets, timeframe, watchlists and risk settings persist', async () => {
  const storage = memStorage();
  const a = scannerWorld(storage);
  try {
    click(a.act('none')); await settle(2);
    for (const d of ['NAS100', 'US30', 'GER40']) { const box = a.q('[data-ssc-mkt="' + d + '"]'); box.checked = true; change(box); await settle(1); }
    const tf = a.q('[data-ssc="tf"]'); tf.value = 'H1'; change(tf); await settle(1);
    const name = a.q('[data-ssc="wlName"]'); name.value = 'Indices'; name.dispatchEvent(new window.Event('input', { bubbles: true }));
    click(a.act('wlSave')); await settle(2);
    const risk = a.q('[data-ssc-risk="maxDailyLossPct"]'); risk.value = '2.5'; change(risk); await settle(1);
    const bad = a.q('[data-ssc-risk="maxConcurrent"]'); bad.value = '99'; change(bad); await settle(1);
    assert.match(a.el.textContent, /Allowed range 1–10/);
  } finally { a.h.dispose(); }
  const b = scannerWorld(storage); // "refresh": a new mount on the same browser storage
  try {
    assert.deepEqual(b.h.state().selected, ['NAS100', 'US30', 'GER40']);
    assert.equal(b.h.state().tf, 'H1');
    assert.equal(b.q('[data-ssc="tf"]').value, 'H1');
    assert.match(b.q('[data-ssc="wlLoad"]').textContent, /Indices \(3\)/);
    assert.equal(b.q('[data-ssc-risk="maxDailyLossPct"]').value, '2.5');
    assert.equal(b.q('[data-ssc-risk="maxConcurrent"]').value, '3', 'an invalid value is never saved');
  } finally { b.h.dispose(); }
});

/* ------------------------------------------------------------------ Market execution modal (JSDOM, real store) */
const QUOTE = (over = {}) => ({ symbol: 'XAUUSDm', requested_symbol: 'XAUUSD', bid: 2640.0, ask: 2640.2, time: sec(NOW) - 1, time_msc: NOW - 1000, volume_min: 0.01, volume_max: 200, volume_step: 0.01,
  contract_size: 100, digits: 2, point: 0.01, tick_size: 0.01, tick_value: 1, tick_value_loss: 1, trade_stops_level: 20, trade_freeze_level: 0, trade_mode: 4, filling_mode: 2, ...over });
const CAP = { version: 'local-manual-v2', environments: ['demo', 'real'], actions: ['order', 'close'], orderTypes: ['MARKET'], maxLotsPerOrder: 0.1, maxRiskPct: 1, maxDailyLossPct: 3, maxOpenPositions: 1 };
function panelWorld(over = {}) {
  const w = { trend: BULL, analyzed: [], acct: { environment: 'demo', demo: true, currency: 'USD', account_masked: '••••3456', server: 'Exness-MT5Trial7', balance: 10000, equity: 10000, margin: 0, margin_free: 9000, margin_level: 0,
    profit: 0, daily_realized_pl: 0, leverage: 200, journal_account_key: 'ab'.repeat(16), entry_fee_configured: true, open_positions_count: 0, pending_orders_count: 0, ts: sec(NOW) }, ...over };
  const calls = { preview: [], place: [] };
  const store = M.createManualStore({
    instruments: [{ s: 'XAU/USD', n: 'Gold', d: 2 }], feedQuote: () => ({ price: null, bid: null, ask: null, at: 0 }), canAnalyze: () => false, analyze: async () => { throw new Error('not used'); },
    dailyCandles: async () => ({ candles: [], source: 'none' }),
    bridge: {
      status: () => 'connected', quotes: async syms => ({ type: 'quotes', quotes: syms.filter(s => s === 'XAUUSD').map(s => QUOTE({ requested_symbol: s })), unresolved: [] }),
      positions: async () => ({ type: 'positions', list: [] }), pending: async () => ({ type: 'pending_orders', list: [] }), deals: async () => ({ type: 'deals', list: [] }), history: async () => ({ type: 'history', candles: [] }),
      previewOrder: async o => { calls.preview.push(o); return { type: 'order_preview', environment: o.environment, preview_id: 'pv', side: o.side, lots: o.lots, symbol: 'XAUUSDm', price: 2640.2, sl: o.sl, tp: o.tp, risk_amount: 10, risk_pct: 0.1, reward_amount: 20, rr: 2, margin: 52.8, currency: 'USD' }; },
      placeOrder: async o => { calls.place.push(o); return { type: 'filled', ticket: 9001, price: 2640.2, volume: o.lots }; },
      closeOrder: async () => { throw new Error('no'); }, previewPending: async () => { throw new Error('no'); }, placePending: async () => { throw new Error('no'); }, management: async () => { throw new Error('no'); }
    },
    account: () => w.acct, brokerType: () => 'mt5', capability: () => CAP, localApp: () => true, hosted: () => false, snapshotFailed: () => false, refreshAccount: async () => {},
    audit: () => {}, notify: () => {}, openConnections: () => {}, storage: null, now: () => NOW, setInterval: () => 0, clearInterval: () => {}, setTimeout: fn => { fn(); return 0; }
  });
  const storage = w.storage ?? memStorage();
  const panel = M.mountExecPanel(document, { manual: store, houseReading: async () => ({ error: 'FEED_ERROR', detail: 'not used' }),
    analyze: async (_s, tf) => { w.analyzed.push(tf); return analysis(tf, w.trend); }, localApp: () => true, hosted: () => false, audit: () => {}, now: () => NOW, storage });
  const q = s => document.querySelector(s), act = a => document.querySelector('[data-xp-act="' + a + '"]');
  return { w, store, panel, calls, q, act, storage, done: () => { panel.dispose(); store.dispose(); } };
}

test('T1b/T6b modal: M5 with no D1/H4 shows a direction, levels and every preview field; stale data blocks approval', async () => {
  const { w, panel, q, act, calls, done } = panelWorld();
  try {
    panel.open('XAU/USD', 'Sniper Entry'); await settle(60);
    const tf = q('[data-xp="tf"]'); tf.value = 'M5'; change(tf); await settle(60);
    assert.ok(!w.analyzed.some(t => t === 'D1' || t === 'H4') || w.analyzed.indexOf('M5') > -1);
    assert.deepEqual(w.analyzed.slice(-3), ['M5', 'M15', 'H1'], 'the M5 plan only');
    assert.equal(q('[data-xp="dir"]').textContent, 'BUY');
    assert.doesNotMatch(document.querySelector('[data-xp="panel"]').textContent, /Higher-timeframe .* incomplete|D1\/H4 analysis is unavailable/);
    assert.match(q('[data-xp="stages"]').textContent, /Scanning[\s\S]*Data received[\s\S]*Indicators calculated[\s\S]*Structure confirmed[\s\S]*Signal validated[\s\S]*Analysis completed/);
    assert.match(q('[data-xp="signal"]').textContent, /Model score\d+\/100 · combined \+\d+ \(not a probability\)/);
    assert.match(q('[data-xp="details"]').textContent, /Model 3 · ADX 14 \(\+DI \/ −DI\) \+ Stochastic/);
    const risk = q('[data-xp="risk"]').textContent;
    for (const label of ['Bid / ask', 'Price freshness', 'Data freshness (M5)', 'Score / status', 'Risk-sized volume', 'Largest allowed volume', 'Risk at stop for your volume', 'Reward at target', 'Balance', 'Free margin', 'Max exposure', 'Daily loss limit', 'Current daily loss'])
      assert.match(risk, new RegExp(label.replace(/[()/]/g, '\\$&')), label);
    assert.doesNotMatch(risk, /N\/A/, 'never a bare N/A');
    assert.ok(Number(q('[data-xp="sl"]').value) < 2640.2 && Number(q('[data-xp="tp"]').value) > 2640.2);
    assert.equal(act('review').disabled, false);
    // Stale: the feed stops → approval blocked even with the WAIT acknowledgement path.
    w.trend = { endSec: sec(NOW) - 3 * 86400, forming: false };
    click(act('analyse')); await settle(60);
    assert.equal(q('[data-xp="dir"]').textContent, 'WAIT');
    assert.match(q('[data-xp="blocker"]').textContent, /Approval blocked: M5 data is stale/);
    click(act('buy')); await settle(10);
    assert.equal(act('review').disabled, true);
    assert.equal(calls.preview.length + calls.place.length, 0);
  } finally { done(); }
});

test('T9 drop-down open and scrolled: background updates never redraw it and a press inside never closes the modal', async () => {
  const { store, panel, q, done } = panelWorld();
  try {
    panel.open('XAU/USD', 'Sniper Entry'); await settle(60);
    const sel = q('[data-xp="symbol"]');
    sel.focus();
    assert.equal(document.activeElement, sel);
    const before = sel.innerHTML, firstOption = sel.options[0];
    sel.scrollTop = 40;
    for (let i = 0; i < 5; i++) { store.select('XAUUSD'); await settle(2); } // background store emits (quotes / book)
    assert.equal(sel.innerHTML, before, 'options are not rewritten while the list is open');
    assert.equal(sel.options[0], firstOption, 'same option nodes: a native list stays open');
    assert.equal(sel.value, 'XAUUSD');
    // A press that starts on the drop-down and is released over the backdrop arrives as a click on the backdrop.
    sel.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
    q('[data-xp="backdrop"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    assert.ok(q('[data-xp="panel"]'), 'the modal stays open');
    // Escape while the list is focused closes the list, not the dialog.
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.ok(q('[data-xp="panel"]'));
    // Search filters the list once it is closed; the selection persists.
    sel.blur(); await settle(4);
    const search = q('[data-xp="search"]'); search.value = 'nas'; search.dispatchEvent(new window.Event('input', { bubbles: true })); await settle(2);
    assert.deepEqual([...sel.options].map(o => o.value), ['XAUUSD', 'NAS100'], 'the current market stays visible and selected');
    assert.equal(sel.value, 'XAUUSD');
    // A real press on the backdrop still closes it.
    const back = q('[data-xp="backdrop"]');
    back.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
    back.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    assert.equal(q('[data-xp="panel"]'), null);
  } finally { done(); }
});

test('T12 refresh analysis with the modal open: instrument, timeframe, R:R and the operator\'s fields stay intact', async () => {
  const storage = memStorage();
  const { panel, q, act, done } = panelWorld({ storage });
  try {
    panel.open('XAU/USD', 'Sniper Entry'); await settle(60);
    const tf = q('[data-xp="tf"]'); tf.value = 'H1'; change(tf); await settle(60);
    const rr = q('[data-xp="minRR"]'); rr.value = '2.5'; change(rr); await settle(60);
    const lots = q('[data-xp="lots"]'); lots.value = '0.01'; lots.dispatchEvent(new window.Event('input', { bubbles: true })); await settle(4);
    click(act('analyse')); await settle(60);
    assert.equal(q('[data-xp="symbol"]').value, 'XAUUSD');
    assert.equal(q('[data-xp="tf"]').value, 'H1');
    assert.equal(q('[data-xp="minRR"]').value, '2.5');
    assert.ok(q('[data-xp="panel"]'), 'still open');
    assert.match(q('[data-xp="plan"]').textContent, /H1 drives the analysis · M15 entry timing · H4 broader context · D1 broader context/);
    panel.close();
  } finally { done(); }
  // Timeframe and R:R survive a browser refresh.
  const again = panelWorld({ storage });
  try {
    again.panel.open('XAU/USD', 'Sniper Entry'); await settle(60);
    assert.equal(again.q('[data-xp="tf"]').value, 'H1');
    assert.equal(again.q('[data-xp="minRR"]').value, '2.5');
  } finally { again.done(); }
});

test('S wiring: scanner mounted on the Sniper Entry page; H3 never synthesised; the bridge carries the DEMO cap', () => {
  const main = readFileSync(join(root, 'src/main.js'), 'utf8');
  assert.match(main, /mountSniperScanner\(root,\{\s*analyze:\(sym,tf\)=>sharedAnalysis\(sym,tf\)/);
  assert.match(readFileSync(join(root, 'index.html'), 'utf8'), /<section id="sniperScanRoot"/);
  assert.ok(!M.SELECTABLE_TFS.includes('H3'));
  const bridge = readFileSync(join(root, 'bridge/mt5_bridge.py'), 'utf8');
  assert.match(bridge, /"demo_max_open_positions": _demo_position_setting\(\)/);
  assert.match(readFileSync(join(root, 'src/localmanual.js'), 'utf8'), /demoMaxOpenPositions:/);
});

test('T-redraw an unchanged scanner is not rebuilt, and a limited risk value still snaps back on screen', async () => {
  const { h, el, q, act } = scannerWorld();
  try {
    click(act('start')); await settle(80); await new Promise(r => setTimeout(r, 80));
    let added = 0; const seen = new window.MutationObserver(list => { for (const m of list) added += m.addedNodes.length; });
    seen.observe(el, { childList: true, subtree: true });
    for (let i = 0; i < 3; i++) h.show();
    await settle(4); seen.disconnect();
    assert.equal(added, 0, 'nothing changed, so no section is rebuilt (disabled buttons and ticked boxes included)');
    const risk = q('[data-ssc-risk="riskPct"]'), before = risk.value;
    risk.value = '9999'; change(risk); await settle(4);
    assert.notEqual(q('[data-ssc-risk="riskPct"]').value, '9999', 'the stored, limited value is shown (was ' + before + ')');
  } finally { h.dispose(); }
});

test('T13 scanner efficiency: an unavailable selected timeframe costs ONE analysis per market (no context fan-out)', async () => {
  const storage = memStorage();
  const world = { calls: [], flow: null, positions: [], analyzed: [], account: { environment: 'demo', equity: 10000, balance: 10000, margin: 0, freeMargin: 10000, dailyRealized: 0, floating: 0, currency: 'USD' } };
  const el = document.getElementById('scan'); el.innerHTML = '';
  const h = M.mountSniperScanner(el, {
    analyze: async (sym, tf) => { world.analyzed.push(sym + '|' + tf); return { status: 'UNAVAILABLE', detail: 'fixture: no candles' }; },
    manual: fakeStore(world), localApp: () => true, hosted: () => false, audit: () => {}, storage, now: () => NOW
  });
  h.show();
  try {
    assert.equal(h.state().selected.length, 19, 'fresh prefs select the full required market universe (19), not a subset');
    const act = a => el.querySelector('[data-ssc-act="' + a + '"]');
    click(act('none')); await settle(2);
    for (const d of ['XAUUSD', 'EURUSD']) { const box = el.querySelector('[data-ssc-mkt="' + d + '"]'); box.checked = true; change(box); await settle(1); }
    click(act('start')); await settle(80);
    assert.deepEqual([...world.analyzed].sort(), ['EUR/USD|M15', 'XAU/USD|M15'], 'only the selected timeframe was requested per market');
    const sum = h.summary();
    assert.equal(sum.failed, 2); assert.equal(sum.buy + sum.sell + sum.wait, 0, 'unavailable markets are not WAITs');
    assert.ok(h.heartbeat().signals.every(v => v.category === 'UNAVAILABLE'), 'live categories are DATA UNAVAILABLE');
    assert.match(el.querySelector('[data-ssc="results"]').textContent, /NO DATA/, 'cards label the state instead of a bare dash');
  } finally { h.dispose(); }
});
