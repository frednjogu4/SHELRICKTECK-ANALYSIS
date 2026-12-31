/*
 * Signal engine repair: regression tests for the root causes found in the Signals investigation.
 *
 * 1. An INVALID_DATA analysis (e.g. one malformed provider candle) reaching buildSignal with a WAIT scan threw
 *    a TypeError inside refreshAnalysis; busy stayed true forever ("Analyzing…", button disabled, no polling).
 * 2. refreshAnalysis had no deadline and no finally: a candle read or scan that never answered froze the page.
 * 3. The seven-timeframe loader waited on all seven series without a deadline.
 * 4. The hosted scanner waited on every in-browser market read without a deadline, and one failed scan chunk
 *    on the website discarded the results of every other chunk.
 * 5. /api/history/candles refused every stock index (PC server and Worker) with a bare unknown_symbol.
 *
 * No test opens a real network connection; every provider is a stub. Nothing here can place an order.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { analyzeTimeframe } from '../../server/lib/analyzer.js';
import { withDeadline, retryDelayMs, mapBounded, isDeadlineError, DEADLINE_CODE } from '../../src/asyncguard.js';
import {
  buildAnalysis, buildSignal, summaryCards, evidenceRecord, deviceRecord, assessment, analyticalDecision, signalValidity,
  usableAnalysis, providerFamily, SA_DECISIONS, SA_DEADLINES
} from '../../src/signalanalyzermodel.js';
import { loadMultiTimeframeAnalysis, buildMultiTimeframeAnalysis, SA_MTF_KEYS } from '../../src/signalanalyzermtfmodel.js';
import { mountSignalAnalyzer } from '../../src/signalanalyzer.js';
import { createHostedScanner, CLOUD_SCAN_TIMEOUT_MS } from '../../src/hostedscan.js';
import { dailyHistoryCandles } from '../../server/lib/indices.js';
import { createReadOnlyWorker } from '../../cloudflare/worker.js';
import { createApp, configFromEnv, authenticatedFetch } from '../../server/tests/helpers/authenticated-api.mjs';
import { createStore } from '../../server/lib/store.js';
import { DERIV_SYMBOLS, createCandleFetcher } from '../../server/lib/derivfeed.js';
import { derivCandleRows } from './helpers/market-fixtures.mjs';

const root = new URL('../../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const html = read('index.html');
const main = read('src/main.js');
const NOW = Date.UTC(2026, 11, 15, 9, 0, 0);
const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const never = () => new Promise(() => {});

/** Closed candles ending at the last boundary before `nowMs`. `bearish` mirrors the bullish fixture exactly. */
function series(count, gran, { nowMs = NOW, base = 1.08, step = 0.0009, drift = 0.00004, bearish = false } = {}) {
  if (bearish) { step = -step; drift = -drift; }
  const endSec = Math.floor(nowMs / 1000 / gran) * gran;
  const out = []; let p = base;
  for (let i = count - 1; i >= 0; i--) {
    const o = p, c = p + Math.sin(i / 5) * step + drift, wick = Math.abs(step) / 3;
    out.push({ time: endSec - i * gran, open: o, high: Math.max(o, c) + wick, low: Math.min(o, c) - wick, close: c });
    p = c;
  }
  return out;
}
const history = (candles, source = 'Deriv public candles') => ({ source, candles });
const reading = (extra = {}) => ({ symbol: 'EUR/USD', signal: 'BUY', confidence: 72, entry: 1.1, stop_loss: 1.095, tp1: 1.11, tp2: 1.12,
  aster: { publishable: true }, votes: '1m +3 BUY · 5m +4 BUY · 1h +3 BUY', bias: 'BULLISH', source: 'Deriv public candles', tf: 'MTF 1m/5m/1h',
  latest_candle_time: NOW / 1000 - 90, ...extra });
const invalidCandles = () => series(300, 3600).map((c, i) => (i === 150 ? { ...c, high: c.low - 0.01 } : c));
const analysisOf = (candles, nowMs = NOW, source) => buildAnalysis({ symbol: 'EUR/USD', timeframe: 'H1', history: history(candles, source), analyze: analyzeTimeframe, nowMs });

/* ------------------------------------------------------------------ bounded async helpers */
test('withDeadline settles normally, rejects with DEADLINE_EXCEEDED when late, and turns a synchronous throw into a rejection', async () => {
  assert.equal(await withDeadline(async () => 7, 200, 'x'), 7);
  const late = await withDeadline(never, 20, 'Candle history').catch((e) => e);
  assert.equal(late.code, DEADLINE_CODE); assert.ok(isDeadlineError(late));
  assert.match(late.message, /Candle history did not answer within 1 s/);
  await assert.rejects(withDeadline(() => { throw new Error('sync boom'); }, 100), /sync boom/);
  let cleared = 0;
  await withDeadline(async () => 1, 50, 'x', { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => { cleared++; clearTimeout(id); } });
  assert.equal(cleared, 1, 'the deadline timer is always cleared');
});

test('retry backoff doubles from the base and is capped at the normal cadence', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 9].map((n) => retryDelayMs(n, 5000, 60000)), [5000, 10000, 20000, 40000, 60000, 60000]);
  assert.equal(retryDelayMs(0, 5000, 60000), 60000);
});

test('mapBounded runs at most `limit` tasks at once and keeps every other result when one fails', async () => {
  let active = 0, peak = 0;
  const out = await mapBounded(['A', 'B', 'C', 'D', 'E'], 2, async (s) => {
    active++; peak = Math.max(peak, active); await settle(5); active--;
    if (s === 'C') throw new Error('C failed');
    return s.toLowerCase();
  });
  assert.equal(peak, 2);
  assert.deepEqual(out.map((r) => r.status), ['fulfilled', 'fulfilled', 'rejected', 'fulfilled', 'fulfilled']);
  assert.equal(out[4].value, 'e');
});

/* ------------------------------------------------------------------ root cause 1: model exceptions */
test('an INVALID_DATA analysis never throws in the signal model (it used to freeze the page)', () => {
  const a = analysisOf(invalidCandles());
  assert.equal(a.status, 'INVALID_DATA');
  assert.equal(usableAnalysis(a), false);
  for (const r of [reading({ signal: 'WAIT' }), reading(), reading({ signal: 'SELL' }), null]) {
    const s = buildSignal(a, r, NOW);
    assert.equal(s.status, 'DATA UNAVAILABLE');
    assert.doesNotThrow(() => summaryCards(a, s, NOW));
    assert.doesNotThrow(() => evidenceRecord(a, s, [], NOW));
    assert.equal(deviceRecord(a, s), null, 'an invalid analysis is never recorded in history');
    assert.match(assessment(a, s, []), /No assessment/);
  }
  const d = analyticalDecision(a, buildSignal(a, reading({ signal: 'WAIT' }), NOW));
  assert.equal(d.state, 'DATA UNAVAILABLE'); assert.match(d.reason, /failed validation/);
});

/* ------------------------------------------------------------------ decision engine */
test('decision: a validated BUY needs a confirmed scan AND agreement of the timeframe', () => {
  const a = analysisOf(series(400, 3600));
  assert.equal(a.direction, 'BULLISH');
  const d = analyticalDecision(a, buildSignal(a, reading(), NOW));
  assert.equal(d.state, 'BUY'); assert.match(d.reason, /passed its gates/);
  assert.ok(SA_DECISIONS.includes(d.state));
});

test('decision: a validated SELL on a bearish timeframe; a SELL scan on a bullish timeframe is WAIT with the conflict named', () => {
  const down = analysisOf(series(400, 3600, { bearish: true }));
  assert.equal(down.direction, 'BEARISH');
  const sell = reading({ signal: 'SELL', entry: 1.1, stop_loss: 1.105, tp1: 1.09, tp2: 1.08 });
  assert.equal(analyticalDecision(down, buildSignal(down, sell, NOW)).state, 'SELL');
  const up = analysisOf(series(400, 3600));
  const conflict = analyticalDecision(up, buildSignal(up, sell, NOW));
  assert.equal(conflict.state, 'WAIT'); assert.match(conflict.reason, /contradict|bullish/i);
});

test('decision: WAIT explains why; the timeframe alone is never promoted to BUY or SELL', () => {
  const a = analysisOf(series(400, 3600));
  const wait = analyticalDecision(a, buildSignal(a, reading({ signal: 'WAIT' }), NOW));
  assert.equal(wait.state, 'WAIT'); assert.match(wait.reason, /no aligned setup/);
  const noScan = analyticalDecision(a, buildSignal(a, { symbol: 'EUR/USD', error: 'FEED_ERROR', detail: 'The validated scan did not respond.' }, NOW));
  assert.equal(noScan.state, 'WAIT'); assert.match(noScan.reason, /single timeframe alone is not a BUY or SELL/);
  const ungated = analyticalDecision(a, buildSignal(a, reading({ aster: { publishable: false } }), NOW));
  assert.equal(ungated.state, 'WAIT', 'a BUY that failed its quality gates is not a BUY');
});

test('decision: INSUFFICIENT DATA, STALE, DATA UNAVAILABLE and ERROR are explicit states', () => {
  const few = analysisOf(series(40, 3600));
  assert.equal(analyticalDecision(few, buildSignal(few, reading(), NOW)).state, 'INSUFFICIENT DATA');
  const old = analysisOf(series(400, 3600, { nowMs: NOW - 3 * 86400e3 }));
  assert.equal(old.stale, true);
  assert.equal(analyticalDecision(old, buildSignal(old, reading(), NOW)).state, 'STALE');
  const feed = { status: 'UNAVAILABLE', reason: 'FEED_ERROR', engine: 'NOT_RUN', symbol: 'EUR/USD', timeframe: 'H1', detail: 'Candle history could not be read.' };
  assert.equal(analyticalDecision(feed, buildSignal(feed, null, NOW)).state, 'DATA UNAVAILABLE');
  const failed = { status: 'UNAVAILABLE', reason: 'ANALYSIS_ERROR', engine: 'ERROR', symbol: 'EUR/USD', timeframe: 'H1', detail: 'boom' };
  assert.equal(analyticalDecision(failed, null).state, 'ERROR');
});

test('a confirmation never combines two providers\' candles', () => {
  assert.equal(providerFamily('Exness MT5 local candles'), 'Exness MT5');
  assert.equal(providerFamily('Deriv public feed, read by this browser'), 'Deriv');
  assert.equal(providerFamily('yahoo-public-daily'), 'Yahoo Finance');
  const deriv = analysisOf(series(400, 3600));
  const s = buildSignal(deriv, reading({ source: 'Exness MT5 local candles' }), NOW);
  assert.equal(s.status, 'WATCH'); assert.equal(s.confirmed, false);
  assert.match(s.confirmation, /Exness MT5 candles, this timeframe read Deriv candles/);
  assert.equal(analyticalDecision(deriv, s).state, 'WAIT');
});

test('signal validity: re-evaluated at the next close, withdrawn as STALE after two periods', () => {
  const a = analysisOf(series(400, 3600));
  const v = signalValidity(a);
  assert.equal(v.nextCloseAt, a.analysedAt + 3600e3);
  assert.equal(v.staleAt, a.analysedAt + 7200e3 + 60000);
  assert.equal(signalValidity(null), null);
});

/* ------------------------------------------------------------------ mounted Signal Analyzer */
function mount(world = {}, deadlines = { candles: 60, scan: 60, mtfFrame: 60, health: 60, retryBase: 5000 }) {
  const start = html.indexOf('<section class="view" id="view-signals"');
  const dom = new JSDOM(`<body>${html.slice(start, html.indexOf('<!-- ======= SNIPER ALERTS ======= -->', start))}</body>`, { url: 'http://127.0.0.1:8788/app' });
  const doc = dom.window.document;
  Object.defineProperty(doc, 'hidden', { configurable: true, get: () => false });
  const calls = [], intervals = [];
  let now = NOW;
  const controller = mountSignalAnalyzer({
    root: doc.getElementById('signalAnalyzer'),
    instruments: [{ s: 'EUR/USD', n: 'Euro' }, { s: 'XAU/USD', n: 'Gold spot' }],
    scan: async (symbols) => { calls.push(['scan', symbols.join()]); return world.scan ? world.scan(symbols) : [reading({ symbol: symbols[0] })]; },
    candles: async (symbol, g, count) => { calls.push(['candles', symbol, g]); return world.candles ? world.candles(symbol, g, count) : history(series(400, g, { nowMs: now })); },
    mtfCandles: world.mtfCandles || null,
    analyze: world.analyze || analyzeTimeframe,
    request: world.request || (async () => ({ ok: true, status: 200, json: async () => ({ ok: true, runtime: 'local', signals: [] }) })),
    isHosted: world.isHosted || (async () => false),
    now: () => now, storage: world.storage !== undefined ? world.storage : null, deadlines,
    timers: { setInterval: (fn) => { intervals.push(fn); return intervals.length; }, clearInterval: (id) => { intervals[id - 1] = null; } }
  });
  const q = (k) => doc.querySelector(`[data-sa="${k}"]`);
  const ready = () => q('analyze').disabled === false && doc.getElementById('signalAnalyzer').getAttribute('aria-busy') === 'false';
  return { dom, doc, controller, calls, q, ready, tick: () => intervals.forEach((fn) => fn?.()), advance: (ms) => { now += ms; }, close: () => { controller.dispose(); dom.window.close(); } };
}

test('the old freeze: malformed candles plus a WAIT scan now complete with an explicit state and a usable button', async () => {
  const f = mount({ candles: () => history(invalidCandles()), scan: () => [reading({ signal: 'WAIT' })] });
  try {
    await f.controller.start(); await settle(); await settle();
    assert.ok(f.ready(), 'busy, aria-busy and the Analyze Market button are reset');
    assert.equal(f.q('cardDecision').textContent, 'DATA UNAVAILABLE');
    assert.match(f.q('sigDecisionReason').textContent, /failed validation/);
    assert.equal(f.q('chart').querySelectorAll('[data-candle]').length, 0, 'no chart from invalid candles');
  } finally { f.close(); }
});

test('provider timeout: a candle read that never answers ends at its deadline and the page recovers', async () => {
  const f = mount({ candles: never });
  try {
    await f.controller.start();
    assert.equal(f.q('analyze').disabled, true, 'busy while reading');
    await settle(150);
    assert.ok(f.ready());
    assert.equal(f.q('cardStatus').textContent, 'DATA UNAVAILABLE');
    assert.match(f.q('chartMsg').textContent, /did not answer within/);
    assert.match(f.q('refreshState').textContent, /Automatic retry 1 in 5 s/);
  } finally { f.close(); }
});

test('scanner timeout: the analysis still shows; the decision is WAIT because the validated scan did not answer', async () => {
  const f = mount({ scan: never });
  try {
    await f.controller.start(); await settle(150);
    assert.ok(f.ready());
    assert.equal(f.q('cardDirection').textContent, 'Bullish', 'the timeframe reading is shown');
    assert.equal(f.q('cardDecision').textContent, 'WAIT');
    assert.match(f.q('sigDecisionReason').textContent, /validated scan is unavailable .*did not answer within/);
  } finally { f.close(); }
});

test('promise rejection inside the engine is reported as ERROR, never a stuck page', async () => {
  const f = mount({ scan: () => { throw new Error('scan exploded'); }, analyze: () => { throw new Error('engine exploded'); } });
  try {
    await f.controller.start(); await settle(); await settle();
    assert.ok(f.ready());
    assert.notEqual(f.q('cardStatus').textContent, 'LOADING');
    assert.match(f.q('sigDecision').textContent, /ERROR|INSUFFICIENT DATA|DATA UNAVAILABLE/);
  } finally { f.close(); }
});

test('UI recovery and bounded retries: failures back off 5 s then 10 s; the next success replaces the error', async () => {
  let fail = true;
  const f = mount({ candles: (s, g) => { if (fail) throw new Error('provider offline'); return history(series(400, g)); } });
  try {
    await f.controller.start(); await settle(); await settle();
    const reads = () => f.calls.filter((c) => c[0] === 'candles').length;
    assert.equal(reads(), 1);
    f.advance(4000); f.tick(); await settle();
    assert.equal(reads(), 1, 'no retry before the 5 s backoff');
    f.advance(1500); f.tick(); await settle(); await settle();
    assert.equal(reads(), 2, 'first automatic retry after 5 s');
    assert.match(f.q('refreshState').textContent, /Automatic retry 2 in 10 s/);
    fail = false;
    f.advance(10500); f.tick(); await settle(); await settle();
    assert.equal(reads(), 3);
    assert.equal(f.q('cardDecision').textContent, 'BUY');
    assert.doesNotMatch(f.q('refreshState').textContent, /failed|retry/i);
  } finally { f.close(); }
});

test('duplicate request prevention: one read per symbol and timeframe while a request is in flight', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const f = mount({ candles: async (s, g) => { await gate; return history(series(400, g)); } }, { candles: 5000, scan: 5000, mtfFrame: 5000, health: 5000, retryBase: 5000 });
  try {
    await f.controller.start(); await settle();
    f.q('analyze').click(); f.q('analyze').click(); void f.controller.refresh();
    await settle();
    assert.equal(f.calls.filter((c) => c[0] === 'candles').length, 1);
    release(); await settle(); await settle();
    assert.ok(f.ready());
  } finally { f.close(); }
});

test('an older response never overwrites a newer selection', async () => {
  let releaseEur;
  const eurGate = new Promise((r) => { releaseEur = r; });
  const f = mount({ candles: async (s, g) => { if (s === 'EUR/USD') await eurGate; return history(series(400, g, { base: s === 'XAU/USD' ? 2400 : 1.08, step: s === 'XAU/USD' ? 2 : 0.0009 })); } },
    { candles: 5000, scan: 5000, mtfFrame: 5000, health: 5000, retryBase: 5000 });
  try {
    await f.controller.start(); await settle();
    assert.equal(f.controller.select('XAU/USD'), true);
    await settle(); await settle();
    assert.equal(f.controller.snapshot().analysis.symbol, 'XAU/USD');
    releaseEur(); await settle(); await settle();
    assert.equal(f.controller.snapshot().analysis.symbol, 'XAU/USD', 'the late EUR/USD answer was discarded');
    assert.equal(f.q('chartSymbol').textContent, 'XAU/USD');
  } finally { f.close(); }
});

test('switching timeframe refreshes the matching analysis and never shows the old one as current', async () => {
  const f = mount();
  try {
    await f.controller.start(); await settle(); await settle();
    f.q('timeframes').querySelector('[data-tf="M15"]').click();
    assert.equal(f.q('cardStatus').textContent, 'LOADING', 'the H1 reading is withdrawn at once');
    await settle(); await settle();
    assert.deepEqual(f.calls.filter((c) => c[0] === 'candles').at(-1), ['candles', 'EUR/USD', 900]);
    assert.match(f.q('sigValidity').textContent, /re-evaluated at the next close/);
  } finally { f.close(); }
});

test('browser navigation: dispose stops every request; a fresh mount on the same page works', async () => {
  const f = mount();
  await f.controller.start(); await settle(); await settle();
  f.controller.dispose();
  const before = f.calls.length;
  f.advance(120000); f.tick(); await settle();
  assert.equal(f.calls.length, before, 'no request after dispose');
  f.dom.window.close();
  const g = mount();
  try { await g.controller.start(); await settle(); await settle(); assert.equal(g.q('cardDecision').textContent, 'BUY'); }
  finally { g.close(); }
});

test('the health panel names the origin actually in use, not a hard-coded port', async () => {
  const f = mount();
  try {
    await f.controller.start(); await settle(); await settle();
    assert.match(f.q('hAppDetail').textContent, /http:\/\/127\.0\.0\.1:8788/);
  } finally { f.close(); }
  assert.doesNotMatch(read('src/signalanalyzer.js'), /127\.0\.0\.1:8788/);
});

/* ------------------------------------------------------------------ seven timeframes */
test('missing timeframe: one series that never answers fails alone at its deadline; the six others are evaluated', async () => {
  const result = await loadMultiTimeframeAnalysis({
    symbol: 'EUR/USD', nowMs: NOW, count: 240, frameDeadlineMs: 50,
    fetchHistory: ({ timeframe, granularity }) => (timeframe === 'H4' ? never() : Promise.resolve(history(series(240, granularity))))
  });
  const h4 = result.frames.find((f) => f.canonical === 'H4');
  assert.equal(h4.available, false); assert.match(h4.reason, /4H candle history did not answer within|did not answer within/);
  assert.equal(result.frames.filter((f) => f.available).length, 6);
  assert.equal(result.ok, false, 'no aggregate without all seven');
  assert.equal(result.buyConfluence, null);
});

test('conflicting timeframes are shown even when the aggregate is withheld', () => {
  const histories = {};
  for (const [key, canonical] of Object.entries(SA_MTF_KEYS)) {
    const gran = { '1m': 60, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '4h': 14400, '1d': 86400 }[key];
    if (key === '1d') continue; // one feed missing: partial evidence
    histories[canonical] = history(series(240, gran, { bearish: ['1m', '5m', '15m'].includes(key) }));
  }
  const model = buildMultiTimeframeAnalysis({ symbol: 'EUR/USD', histories, nowMs: NOW });
  assert.equal(model.ok, false);
  assert.deepEqual(model.frames.map((f) => f.available ? f.direction : 'NONE'), ['SELL', 'SELL', 'SELL', 'BUY', 'BUY', 'BUY', 'NONE']);
  assert.match(model.conflicts.join(' '), /Current timeframes disagree: 1m SELL .*30m BUY/);
  assert.equal(model.buyConfluence, null, 'the aggregate stays withheld');
  assert.equal(buildMultiTimeframeAnalysis({ symbol: 'EUR/USD', histories: Object.fromEntries(Object.entries(SA_MTF_KEYS).filter(([k]) => k !== '1d').map(([k, c]) => [c, history(series(240, { '1m': 60, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '4h': 14400 }[k]))])), nowMs: NOW }).conflicts.length, 0, 'no conflict is invented when the frames agree');
});

/* ------------------------------------------------------------------ scanners */
test('hosted scanner: multiple markets at once; one market that never answers is bounded and the others are kept', async () => {
  const asked = [];
  const scanner = createHostedScanner({
    fetchCandles: (symbol, granularity, count) => (symbol === 'GBP/USD' ? never() : Promise.resolve(series(count, granularity, { nowMs: Date.now() }))),
    cloudScan: async (symbols) => { asked.push(...symbols); return new Map(symbols.map((s) => [s, { symbol: s, error: 'FEED_ERROR', detail: 'cloud unavailable in test' }])); },
    marketDeadlineMs: 60
  });
  const started = Date.now();
  const rows = await scanner.scan(['EUR/USD', 'GBP/USD', 'XAU/USD']);
  assert.ok(Date.now() - started < 2000, 'the scan is bounded');
  assert.deepEqual(rows.map((r) => r.symbol), ['EUR/USD', 'GBP/USD', 'XAU/USD']);
  assert.ok(!rows[0].error && !rows[2].error, 'healthy markets keep their readings');
  assert.ok(rows[1].error, 'the slow market is an explicit failure');
  assert.match(rows[1].detail, /did not answer within/);
  assert.deepEqual(asked, ['GBP/USD'], 'only the failed market is asked of the cloud');
});

test('website scan: one failed chunk no longer discards the chunks that answered', async () => {
  const cut = (from, to) => { const a = main.indexOf(from), b = main.indexOf(to, a); assert.ok(a >= 0 && b > a); return main.slice(a, b); };
  let n = 0;
  const ctx = { isCloudflareReadonlyMode: () => true, HOSTED_SCAN_CHUNK: 2, Map, Date, Promise, Error, String,
    api: async (_p, { body }) => { n++; if (n === 2) return { ok: false, status: 503, json: async () => ({ detail: 'busy' }) };
      return { ok: true, status: 200, json: async () => ({ results: body.symbols.map((symbol) => ({ symbol, signal: 'WAIT' })) }) }; } };
  vm.createContext(ctx);
  vm.runInContext(cut('const pcScanInflight', '/* ---- Cloud viewer') + ';this.scan=apiSignalScan;', ctx);
  const found = await ctx.scan(['A', 'B', 'C', 'D', 'E']);
  assert.equal(found.get('A').signal, 'WAIT'); assert.equal(found.get('E').signal, 'WAIT');
  assert.equal(found.get('C').error, 'FEED_ERROR'); assert.match(found.get('C').detail, /busy/);
  n = 1; ctx.api = async () => ({ ok: false, status: 503, json: async () => ({ detail: 'all down' }) });
  await assert.rejects(ctx.scan(['A', 'B']), /all down/, 'only a total failure throws');
});

test('PC scan and history reads are bounded; the analyzer reads one provider per analysis', () => {
  assert.match(main, /withDeadline\(\(\)=>exnessSignalFor\(I\),EXNESS_MARKET_DEADLINE_MS/);
  assert.match(main, /api\('\/api\/history\/candles',\{method:'POST',body:[^\n]*timeoutMs:HISTORY_TIMEOUT_MS\}\)/);
  assert.match(main, /finally\{mktScanBusy=false;\}/, 'the Markets scanner lock is always released');
  const wiring = main.slice(main.indexOf('function initSignalAnalyzer()'), main.indexOf('function paintSniperSizingHelp()'));
  assert.match(wiring, /mtfCandles: \(symbol, timeframe, granularity, count\) => analyzerHistory\(symbol, timeframe, granularity, count\)/);
  assert.match(wiring, /return await analyzerHistory\(symbol, timeframe, granularity, count\)/);
  assert.ok(SA_DEADLINES.candles > 0 && SA_DEADLINES.scan > 0 && SA_DEADLINES.mtfFrame > 0);
});

/* ------------------------------------------------------------------ index history: PC server and Worker parity */
function yahooChart({ days = 260, nowMs = Date.now() } = {}) {
  const today = Math.floor(nowMs / 86400e3) * 86400;
  const timestamp = [], open = [], high = [], low = [], close = [], volume = [];
  let p = 39000;
  for (let i = days - 1; i >= 0; i--) {
    const day = today - i * 86400;
    timestamp.push(i === 0 ? Math.floor(nowMs / 1000) - 60 : day + 14.5 * 3600); // the current bar carries the latest trade time
    const o = p, c = p + Math.sin(i / 7) * 120 + 15;
    open.push(o); close.push(c); high.push(Math.max(o, c) + 40); low.push(Math.min(o, c) - 40); volume.push(1e6);
    p = c;
  }
  return { chart: { result: [{ meta: { regularMarketTime: Math.floor(nowMs / 1000) - 60, currentTradingPeriod: { regular: { start: today + 14.5 * 3600, end: today + 21 * 3600 } } }, timestamp, indicators: { quote: [{ open, high, low, close, volume }] } }] } };
}

test('daily index bars are keyed to their trading date and pass the shared candle contract', () => {
  const raw = yahooChart().chart.result[0];
  const rows = raw.timestamp.map((t, i) => ({ time: t, open: raw.indicators.quote[0].open[i], high: raw.indicators.quote[0].high[i], low: raw.indicators.quote[0].low[i], close: raw.indicators.quote[0].close[i], volume: 1e6 }));
  const daily = dailyHistoryCandles(rows, 400);
  assert.ok(daily.every((c) => c.time % 86400 === 0));
  assert.equal(daily.at(-1).close, rows.at(-1).close, 'prices untouched');
  const a = buildAnalysis({ symbol: 'US30', timeframe: 'D1', history: { source: 'yahoo-public-daily', instrument: 'US30', granularity: 86400, candles: daily }, analyze: analyzeTimeframe, nowMs: Date.now() });
  assert.ok(['AVAILABLE', 'STALE'].includes(a.status), a.detail);
  assert.equal(a.candleCount, daily.length - 1, 'the current day is still forming and excluded');
});

test('local/Cloudflare parity: both serve index D1 from the same source and refuse intraday with the same reason', async () => {
  const chart = yahooChart();
  const yahoo = async (url) => {
    if (!String(url).startsWith('https://query1.finance.yahoo.com/')) throw new Error('unexpected upstream ' + url);
    return new Response(JSON.stringify(chart), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  /* Cloudflare Worker */
  const worker = createReadOnlyWorker({ requestImpl: async () => { throw new Error('deriv offline'); }, fetchImpl: yahoo, log: () => {} });
  const allow = { limit: async () => ({ success: true }) };
  const env = { ASSETS: { fetch: async () => new Response('x') }, AURUM_SIGNAL_LIMITER: allow, AURUM_MARKET_LIMITER: allow };
  const wpost = (body) => worker.fetch(new Request('https://aurum.example/api/history/candles', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), env);
  /* PC server (documented Express entrypoint: server/app.js createApp) with the PRODUCTION symbol map, which lists
     the index CFDs with no Deriv code: an index must reach the Yahoo branch, never Deriv. */
  assert.ok('US30' in DERIV_SYMBOLS && !DERIV_SYMBOLS.US30, 'fixture premise: US30 is catalogued without a Deriv code');
  const folder = mkdtempSync(join(tmpdir(), 'aurum-index-history-'));
  const realFetch = globalThis.fetch;
  globalThis.fetch = (url, init) => (String(url).startsWith('https://query1.finance.yahoo.com/') ? yahoo(url) : realFetch(url, init));
  const config = Object.assign(configFromEnv({ ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '', PERPLEXITY_API_KEY: '' }), { apiKey: '', backtestRatePerMin: 1000 });
  const server = createApp({ store: createStore(join(folder, 'store.json')), config, feed: { symbols: DERIV_SYMBOLS, fetchCandles: async () => { throw new Error('an index must never be sent to Deriv'); } } }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const ppost = (body) => authenticatedFetch('http://127.0.0.1:' + server.address().port + '/api/history/candles', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try {
    for (const post of [wpost, ppost]) {
      const d1 = await post({ sym: 'US30', granularity: 86400, count: 400, across_closures: true });
      assert.equal(d1.status, 200);
      const j = await d1.json();
      assert.equal(j.source, 'yahoo-public-daily'); assert.equal(j.instrument, 'US30'); assert.equal(j.granularity, 86400);
      assert.ok(j.candles.length >= 200 && j.candles.every((c) => c.time % 86400 === 0));
      const h1 = await post({ sym: 'US30', granularity: 3600, count: 400 });
      assert.equal(h1.status, 422);
      const e = await h1.json();
      assert.equal(e.error, 'intraday_unavailable'); assert.match(e.detail, /only D1 \(Yahoo Finance daily\)/);
      const unknown = await post({ sym: 'NOPE', granularity: 3600 });
      assert.equal(unknown.status, 400); assert.equal((await unknown.json()).error, 'unknown_symbol');
    }
    const [w, p] = await Promise.all([wpost({ sym: 'US30', granularity: 86400, count: 300 }).then((r) => r.json()), ppost({ sym: 'US30', granularity: 86400, count: 300 }).then((r) => r.json())]);
    assert.deepEqual(w.candles, p.candles, 'the PC app and the website return identical candles for the same upstream data');
  } finally {
    globalThis.fetch = realFetch;
    await new Promise((r) => { server.close(r); server.closeAllConnections?.(); });
    rmSync(folder, { recursive: true, force: true });
  }
});

test('local/Cloudflare parity: an incoherent provider series is refused whole by both runtimes, by the same validator', async () => {
  const kinds = {
    OHLC_INCONSISTENT: (rows) => rows.map((r, i) => (i === 60 ? { ...r, high: r.low * 0.99 } : r)),
    DUPLICATE_TIMES: (rows) => rows.map((r, i) => (i === 61 ? { ...r, epoch: rows[60].epoch } : r)),
    OUT_OF_ORDER: (rows) => rows.map((r, i) => (i === 60 ? rows[61] : i === 61 ? rows[60] : r))
  };
  for (const [code, corrupt] of Object.entries(kinds)) {
    const provider = async (payload) => ({ candles: corrupt(derivCandleRows({ count: payload.count, granularity: payload.granularity, base: 1.2 })) });
    const worker = createReadOnlyWorker({ requestImpl: provider, log: () => {} });
    const allow = { limit: async () => ({ success: true }) };
    const wr = await worker.fetch(new Request('https://aurum.example/api/history/candles', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sym: 'EUR/USD', granularity: 3600, count: 120 }) }),
      { ASSETS: { fetch: async () => new Response('x') }, AURUM_MARKET_LIMITER: allow, AURUM_SIGNAL_LIMITER: allow });
    const folder = mkdtempSync(join(tmpdir(), 'aurum-invalid-history-'));
    const config = Object.assign(configFromEnv({ ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '', PERPLEXITY_API_KEY: '' }), { apiKey: '', backtestRatePerMin: 1000 });
    const fetcher = createCandleFetcher({ requestImpl: async (payload) => (await provider(payload)).candles });
    const server = createApp({ store: createStore(join(folder, 'store.json')), config, feed: { symbols: DERIV_SYMBOLS, fetchCandles: fetcher.fetchCandles } }).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    try {
      const pr = await authenticatedFetch('http://127.0.0.1:' + server.address().port + '/api/history/candles', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sym: 'EUR/USD', granularity: 3600, count: 120 }) });
      /* Both refuse at the provider boundary with the same validator (validatePublicCandles -> strictCandleSeries);
         each runtime keeps its established error vocabulary. */
      const w = await wr.json(), p = await pr.json();
      assert.equal(wr.status, 502, 'Worker ' + code); assert.equal(pr.status, 502, 'PC server ' + code);
      assert.equal(w.error, 'live_data_unavailable'); assert.match(w.detail, /Public candle history contains invalid/);
      assert.equal(p.error, 'feed_unavailable');
      assert.equal(w.candles, undefined); assert.equal(p.candles, undefined, 'no candle is published from an incoherent series');
    } finally {
      await new Promise((r) => { server.close(r); server.closeAllConnections?.(); });
      rmSync(folder, { recursive: true, force: true });
    }
  }
});

/* ------------------------------------------------------------------ safety */
test('the repaired modules keep ANALYSIS_ONLY: no order, close, modify or execution path', () => {
  for (const file of ['src/asyncguard.js', 'src/signalanalyzer.js', 'src/signalanalyzermodel.js', 'src/signalanalyzermtfmodel.js']) {
    const src = read(file);
    assert.doesNotMatch(src, /placeOrder|bridgeOrder|order_send|executeTrade|closePosition|sniper_execute|method:\s*['"](POST|PUT|DELETE)['"]/, file);
  }
  assert.match(html, /data-sa="cardDecision"/); assert.match(html, /data-sa="sigDecision"/); assert.match(html, /data-sa="sigValidity"/);
});

/* ------------------------------------------------------------------ residual hardening (master repair, phase 2 residuals) */
const cutMain = (from, to) => { const a = main.indexOf(from), b = main.indexOf(to, a); assert.ok(a >= 0 && b > a, from + ' .. ' + to); return main.slice(a, b); };

test('a hosted-mode check that never answers is bounded: the analyzer still starts its refresh loop', async () => {
  const f = mount({ isHosted: never });
  try {
    await Promise.race([f.controller.start(), settle(2000).then(() => { throw new Error('start() wedged on the hosted check'); })]);
    await settle(); await settle();
    assert.ok(f.calls.some((c) => c[0] === 'candles'), 'the first candle read ran despite the hung hosted check');
    assert.ok(f.ready(), 'busy state resets after the bounded hosted check');
  } finally { f.close(); }
});

test('health reads are deduplicated while in flight (ticks and manual refresh start only one read)', async () => {
  let healthCalls = 0;
  const f = mount({
    request: async (path) => {
      if (path === '/api/health') { healthCalls++; return never(); }
      return { ok: true, status: 200, json: async () => ({ ok: true, signals: [] }) };
    }
  });
  try {
    await f.controller.start();
    f.tick(); f.tick(); f.tick();
    void f.controller.refresh(); void f.controller.refresh();
    await settle(20);
    assert.equal(healthCalls, 1, 'one health read at a time');
  } finally { f.close(); }
});

test('a health answer that lands after stop/start is dropped, never painted over the fresh mount', async () => {
  let releaseStale; const staleGate = new Promise((r) => { releaseStale = r; });
  let healthCalls = 0;
  const f = mount({
    request: async (path) => {
      if (path === '/api/health') {
        healthCalls++;
        if (healthCalls === 1) { await staleGate; return { ok: true, status: 200, json: async () => ({ ok: true, runtime: 'STALEOLD' }) }; }
        return { ok: true, status: 200, json: async () => ({ ok: true, runtime: 'FRESH' }) };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true, signals: [] }) };
    }
  });
  try {
    await f.controller.start(); await settle(10);
    f.controller.stop(); await f.controller.start(); await settle(); await settle();
    assert.match(f.q('hAppDetail').textContent, /FRESH/);
    releaseStale(); await settle();
    assert.doesNotMatch(f.q('hAppDetail').textContent, /STALEOLD/, 'the pre-restart answer is dropped');
    assert.match(f.q('hAppDetail').textContent, /FRESH/);
  } finally { f.close(); }
});

test('a review panel that cannot mount (storage denied) leaves the analyzer working with an inert panel', async () => {
  const denied = { getItem() { throw new Error('storage denied'); }, setItem() {}, removeItem() {} };
  const f = mount({ storage: denied });
  try {
    await f.controller.start(); await settle(); await settle();
    assert.ok(f.ready(), 'the analyzer runs despite the panel mount failure');
    assert.equal(f.q('cardDecision').textContent, 'BUY');
  } finally { f.close(); }
});

test('seven fresh timeframes from two providers: the aggregate is withheld, never published over mixed histories', () => {
  const gran = { '1m': 60, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '4h': 14400, '1d': 86400 };
  const mk = (mt5Key) => {
    const histories = {};
    for (const [key, canonical] of Object.entries(SA_MTF_KEYS)) {
      histories[canonical] = history(series(240, gran[key]), key === mt5Key ? 'Exness MT5 history' : 'Deriv public candles');
    }
    return buildMultiTimeframeAnalysis({ symbol: 'EUR/USD', histories, nowMs: NOW });
  };
  const mixed = mk('4h');
  assert.equal(mixed.frames.every((fr) => fr.available && !fr.stale), true, 'all seven frames fresh and available');
  assert.equal(mixed.ok, false, 'no aggregate over mixed provider histories');
  assert.equal(mixed.buyConfluence, null);
  assert.match(mixed.conflicts.join(' '), /mix provider candle histories/);
  assert.match(mixed.issues.join(' '), /mix provider candle histories/);
  const pure = mk(null);
  assert.equal(pure.ok, true, 'single-provider frames still publish the aggregate');
});

test('hosted scanner: a cloud scan that never answers ends in explicit unavailable rows at the cloud deadline', async () => {
  const timers = [];
  let releaseCloud; const cloudGate = new Promise((r) => { releaseCloud = r; });
  let cloudCalls = 0;
  const scanner = createHostedScanner({
    fetchCandles: () => Promise.reject(Object.assign(new Error('offline'), { code: 'ENOTFOUND' })),
    cloudScan: async (symbols) => { cloudCalls++; await cloudGate; return new Map(symbols.map((s) => [s, { symbol: s, error: 'FEED_ERROR', detail: 'late answer' }])); },
    timers: { setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout: () => {} }
  });
  const scanning = scanner.scan(['EUR/USD'], { browser: false });
  await settle(30);
  const cloudTimer = timers.find((t) => t.ms === CLOUD_SCAN_TIMEOUT_MS);
  assert.ok(cloudTimer, 'the cloud read is armed with a deadline');
  cloudTimer.fn();
  const rows = await Promise.race([scanning, settle(2000).then(() => { throw new Error('scan wedged on the cloud read'); })]);
  assert.equal(rows[0].symbol, 'EUR/USD');
  assert.ok(rows[0].error, 'the market is an explicit failure row');
  assert.match(rows[0].detail, /did not answer within/, 'the reason names the deadline');
  releaseCloud(); await settle(30);
  const again = scanner.scan(['EUR/USD'], { browser: false });
  await settle(30);
  assert.equal(cloudCalls, 2, 'the late cloud answer was not cached; the next scan asks again');
  const rows2 = await again;
  assert.equal(rows2[0].symbol, 'EUR/USD');
});

test('PC scan: chunks are issued concurrently and one whole-scan deadline bounds the wait', async () => {
  const issued = [];
  const ctx = { isCloudflareReadonlyMode: () => false, HOSTED_SCAN_CHUNK: 14, Map, Date, Promise, Error, String, setTimeout, clearTimeout,
    api: async (_p, { body }) => {
      const first = body.symbols[0];
      issued.push({ first, at: Date.now() });
      await settle(first === 'S01' ? 180 : 10);
      return { ok: true, status: 200, json: async () => ({ results: body.symbols.map((symbol) => ({ symbol, signal: 'WAIT' })) }) };
    } };
  vm.createContext(ctx);
  vm.runInContext(cutMain('const pcScanInflight', '/* ---- Cloud viewer') + ';this.scan=apiSignalScan; this.deadlineAll=scanAllWithDeadline; this.deadlineMs=PC_SCAN_DEADLINE_MS;', ctx);
  const symbols = Array.from({ length: 20 }, (_, i) => 'S' + String(i + 1).padStart(2, '0'));
  const started = Date.now();
  const found = await ctx.scan(symbols);
  assert.equal(found.size, 20, 'every market answered');
  assert.equal(issued.length, 2, 'two chunks of 14 for twenty markets');
  assert.ok(issued[1].at - issued[0].at < 100, 'the second chunk was issued without waiting for the first');
  assert.ok(Date.now() - started >= 170, 'the scan still waits for the slow chunk inside its deadline');
  assert.ok(ctx.deadlineMs > 30000 && ctx.deadlineMs < 120000, 'the whole-scan deadline is bounded');
  const t0 = Date.now();
  await ctx.deadlineAll([never(), Promise.resolve(1)], 60);
  assert.ok(Date.now() - t0 < 1000, 'the deadline settles the wait instead of hanging on a lost chunk');
});

test('sharedAnalysis: one read while in flight, reuse until expiry, refetch after expiry', async () => {
  let analyses = 0;
  const ctx = { Map, Promise, Error, Date, Number, Math,
    SA_TIMEFRAMES: { M1: 60, M5: 300, H1: 3600 },
    scannerAnalysis: async (sym, tf) => { analyses++; await settle(10); return { status: 'READY', sym, tf }; } };
  vm.createContext(ctx);
  vm.runInContext(cutMain('const sharedAnalyses', '\n/* ====') + ';this.shared=sharedAnalysis; this.entries=sharedAnalyses;', ctx);
  const [a, b] = await Promise.all([ctx.shared('EUR/USD', 'M5'), ctx.shared('EUR/USD', 'M5')]);
  assert.equal(analyses, 1, 'concurrent calls share one analysis');
  assert.equal(a, b);
  const c = await ctx.shared('EUR/USD', 'M5');
  assert.equal(analyses, 1, 'the settled analysis is reused until its expiry');
  assert.equal(c, a);
  ctx.entries.get('EUR/USD|M5').expires = Date.now() - 1;
  await ctx.shared('EUR/USD', 'M5');
  assert.equal(analyses, 2, 'an expired entry is read afresh, never served stale');
});

test('navigation containment: a page that fails to render cannot break goto, and a Signal Analyzer mount failure is contained', () => {
  assert.match(main, /try \{ render\(view\); \}/);
  assert.match(main, /This page failed to load/);
  const wiring = main.slice(main.indexOf('function initSignalAnalyzer()'), main.indexOf('async function analyzerHistory'));
  assert.match(wiring, /Signal Analyzer failed to start/);
  assert.match(wiring, /Signal Analyzer is unavailable/);
});
