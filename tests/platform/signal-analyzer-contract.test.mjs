/*
 * Complete Signal Analyzer integration refix — shared data-contract scenarios.
 *
 * These scenarios exercise the one read-only analysis contract
 * (server/lib/analysiscontract.js) through the single-timeframe evaluator, the
 * Signal Analyzer and seven-timeframe models, and the mounted UI. A corrupt,
 * duplicated, out-of-order or stale series must never be repaired, sorted,
 * resampled or presented as current. All candles below are deterministic
 * fixtures; no network or broker path is touched.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import {
  ANALYSIS_TIMEFRAMES, EVIDENCE_CATEGORIES, validateAnalysisSnapshot, validateIndicatorOutputs, evidenceCategory
} from '../../server/lib/analysiscontract.js';
import { evaluateSingleTimeframe, closedCandles } from '../../server/lib/tfevaluation.js';
import { analyzeTimeframe } from '../../server/lib/analyzer.js';
import {
  SA_TIMEFRAMES, buildAnalysis, buildSignal, SA_CONFIDENCE_RULE
} from '../../src/signalanalyzermodel.js';
import { buildMultiTimeframeAnalysis, SA_MTF_KEYS } from '../../src/signalanalyzermtfmodel.js';
import { mountSignalAnalyzer } from '../../src/signalanalyzer.js';
import { RELEASE_POLICY } from '../../src/releasepolicy.js';

const NOW = Date.UTC(2026, 11, 15, 9, 0, 0);
const DEFS = [
  ['M1', '1m', 60], ['M5', '5m', 300], ['M15', '15m', 900],
  ['M30', '30m', 1800], ['H1', '1h', 3600], ['H4', '4h', 14400], ['D1', '1d', 86400],
];

function series(count, gran, { endSec = Math.floor(NOW / 1000 / gran) * gran, base = 1.08, step = 0.0009, drift = 0.00004 } = {}) {
  const out = [];
  let p = base;
  for (let i = count - 1; i >= 0; i--) {
    const open = p, close = p + Math.sin(i / 5) * step + drift;
    out.push({ time: endSec - i * gran, open, high: Math.max(open, close) + step / 3, low: Math.min(open, close) - step / 3, close, volume: 100 + (i % 20) });
    p = close;
  }
  return out;
}
const envelope = (candles, extra = {}) => ({ source: 'Deriv verified candle feed', fetched_at: new Date(NOW).toISOString(), candles, ...extra });
const mtfHistories = (count = 241) => Object.fromEntries(DEFS.map(([canonical, , gran]) => [canonical, envelope(series(count, gran))]));
const check = (history, timeframe = 'M5', extra = {}) => validateAnalysisSnapshot({
  symbol: 'EUR/USD', timeframe, history, nowMs: NOW, minClosed: 30, ...extra,
});
const settle = () => new Promise(resolve => setTimeout(resolve, 30));

/* 1 — Valid data */
test('S1 valid data: a closed-candle snapshot, aligned indicators and a bounded quality score', () => {
  const gran = ANALYSIS_TIMEFRAMES.M5;
  const raw = series(241, gran);
  const snap = check(envelope(raw), 'M5');
  assert.equal(snap.ok, true);
  assert.equal(snap.category, EVIDENCE_CATEGORIES.CONSISTENT);
  assert.equal(snap.closedCount, 240, 'the still-forming candle is excluded');
  assert.equal(snap.formingCount, 1);
  assert.equal(snap.candles.at(-1).time, raw.at(-2).time);
  assert.equal(snap.ageMs, 0);
  assert.equal(snap.stale, false);
  assert.equal(snap.feedLive, true);
  assert.ok(snap.source && snap.fetchedAtMs > 0 && snap.analysisTimeMs > 0);
  const evaluated = evaluateSingleTimeframe(snap.candles, '5m');
  assert.equal(evaluated.available, true);
  for (const key of ['ema9', 'ema20', 'ema50', 'ema200', 'sma50', 'sma200', 'rsi', 'atr']) assert.ok(Number.isFinite(evaluated.indicators[key]), key);
  assert.ok(evaluated.score >= 0 && evaluated.score <= 100);
  const analysis = buildAnalysis({ symbol: 'EUR/USD', timeframe: 'M5', history: envelope(raw), analyze: analyzeTimeframe, nowMs: NOW });
  assert.equal(analysis.status, 'AVAILABLE');
  assert.equal(analysis.evidenceCategory, EVIDENCE_CATEGORIES.CONSISTENT);
  assert.equal(analysis.candleCount, 240);
  assert.match(SA_CONFIDENCE_RULE, /quality score, not a probability of profit/);
});

/* 2 — Missing data */
test('S2 missing data: an empty or absent feed is UNAVAILABLE, never substituted', () => {
  for (const history of [null, {}, envelope([])]) {
    const snap = check(history);
    assert.equal(snap.ok, false);
    assert.equal(snap.category, EVIDENCE_CATEGORIES.UNAVAILABLE);
    const analysis = buildAnalysis({ symbol: 'EUR/USD', timeframe: 'M5', history, analyze: analyzeTimeframe, nowMs: NOW });
    assert.equal(analysis.status, 'UNAVAILABLE');
    assert.equal(analysis.evidenceCategory, EVIDENCE_CATEGORIES.UNAVAILABLE);
    assert.equal(analysis.price, undefined);
  }
  const failed = check({ status: 'error', detail: 'provider timeout' });
  assert.equal(failed.code, 'FEED_ERROR');
  assert.match(failed.detail, /provider timeout/);
});

/* 3 — Duplicated candles */
test('S3 duplicated candle timestamps reject the whole series instead of collapsing rows', () => {
  const raw = series(120, 300);
  const dup = [...raw.slice(0, 61), { ...raw[60] }, ...raw.slice(61)];
  const snap = check(envelope(dup));
  assert.equal(snap.ok, false);
  assert.equal(snap.code, 'INVALID_CANDLES');
  assert.equal(snap.category, EVIDENCE_CATEGORIES.INVALID);
  assert.match(snap.detail, /duplicate/i);
  assert.equal(evaluateSingleTimeframe(dup, '5m').available, false);
  const analysis = buildAnalysis({ symbol: 'EUR/USD', timeframe: 'M5', history: envelope(dup), analyze: analyzeTimeframe, nowMs: NOW });
  assert.equal(analysis.evidenceCategory, EVIDENCE_CATEGORIES.INVALID);
});

/* 4 — Out-of-order candles */
test('S4 out-of-order timestamps reject the series; nothing is sorted', () => {
  const raw = series(120, 300);
  const swapped = [...raw.slice(0, 40), raw[41], raw[40], ...raw.slice(42)];
  const snap = check(envelope(swapped));
  assert.equal(snap.ok, false);
  assert.equal(snap.category, EVIDENCE_CATEGORIES.INVALID);
  assert.match(snap.detail, /out of order/i);
  assert.equal(evaluateSingleTimeframe(swapped, '5m').available, false);
});

/* 5 — Incomplete / session gaps */
test('S5 incomplete history and session gaps are reported; no candles are invented', () => {
  const short = check(envelope(series(12, 300)));
  assert.equal(short.ok, true);
  assert.equal(short.category, EVIDENCE_CATEGORIES.INSUFFICIENT);
  assert.equal(short.code, 'INSUFFICIENT_HISTORY');
  assert.match(short.detail, /at least 30/);

  const gap = series(120, 300);
  gap.splice(60, 20); // a 21-period session break, aligned to the 5m grid
  const snap = check(envelope(gap));
  assert.equal(snap.ok, true);
  assert.ok(snap.gaps >= 1);
  assert.equal(snap.alignmentErrors, 0);
  assert.equal(snap.candles.length, snap.returnedCount - snap.formingCount);
  const mtf = buildMultiTimeframeAnalysis({ symbol: 'EUR/USD', histories: { ...mtfHistories(), M5: envelope(gap) }, nowMs: NOW });
  assert.match(mtf.issues.join(' '), /session gap\(s\); no candles were invented/);
});

/* 6 — Invalid OHLC */
test('S6 invalid OHLC or volume rejects the entire snapshot with INVALID evidence', () => {
  for (const mutate of [
    c => ({ ...c, high: 0 }),
    c => ({ ...c, low: c.high + 1 }),
    c => ({ ...c, open: NaN }),
    c => ({ ...c, close: -1 }),
    c => ({ ...c, volume: -5 }),
    c => ({ ...c, time: 'not-a-timestamp' }),
  ]) {
    const raw = series(80, 300);
    raw[10] = mutate(raw[10]);
    const snap = check(envelope(raw));
    assert.equal(snap.ok, false, JSON.stringify(mutate.toString()));
    assert.equal(snap.category, EVIDENCE_CATEGORIES.INVALID);
    assert.equal(evaluateSingleTimeframe(raw, '5m').available, false);
  }
});

/* 7 — Stale data and provider outages */
test('S7 stale candles and provider outages are not presented as current', () => {
  const old = series(120, 300, { endSec: Math.floor(NOW / 1000 / 300) * 300 - 6 * 3600 });
  const snap = check(envelope(old));
  assert.equal(snap.ok, true);
  assert.equal(snap.stale, true);
  assert.equal(snap.category, EVIDENCE_CATEGORIES.STALE);
  assert.ok(snap.ageMs > snap.staleThresholdMs);
  const analysis = buildAnalysis({ symbol: 'EUR/USD', timeframe: 'M5', history: envelope(old), analyze: analyzeTimeframe, nowMs: NOW });
  assert.equal(analysis.status, 'STALE');
  const signal = buildSignal(analysis, { symbol: 'EUR/USD', signal: 'BUY', confidence: 80 }, NOW);
  assert.equal(signal.status, 'DATA UNAVAILABLE');
  assert.equal(signal.confidence, null);

  /* A live forming candle proves the feed is alive across a weekend gap. */
  const day = 86400, monday = Date.UTC(2026, 11, 21, 3, 12) / 1000, fridayOpen = Date.UTC(2026, 11, 18) / 1000;
  const closedDays = series(300, day, { endSec: fridayOpen });
  const forming = { time: Date.UTC(2026, 11, 21) / 1000, open: closedDays.at(-1).close, high: closedDays.at(-1).close + 0.001, low: closedDays.at(-1).close - 0.001, close: closedDays.at(-1).close };
  const live = check(envelope([...closedDays, forming]), 'D1', { nowMs: monday * 1000 });
  assert.equal(live.stale, false);
  assert.equal(live.feedLive, true);
  assert.ok(live.gaps >= 1);
});

/* 8 — Invalid indicator outputs */
test('S8 invalid indicator outputs and cross-instrument / cross-timeframe payloads are rejected', () => {
  assert.deepEqual(validateIndicatorOutputs({ ema20: 1.1, rsi: 101, atr: -1, macd: { line: 0.1, signal: NaN } }, ['ema20']).invalid.sort(),
    ['atr_range', 'macd', 'rsi_range']);
  assert.equal(validateIndicatorOutputs({ ema9: null, ema20: 1.1, rsi: 50 }, ['ema9']).ok, false, 'a required warm-up value is invalid');
  assert.equal(check(envelope(series(80, 300), { symbol: 'XAU/USD' })).code, 'SYMBOL_MISMATCH');
  assert.equal(check(envelope(series(80, 300), { instrument: 'GBP/USD' })).code, 'SYMBOL_MISMATCH');
  assert.equal(check(envelope(series(80, 300), { granularity: 60 })).code, 'TIMEFRAME_MISMATCH');
  assert.equal(check(envelope(series(80, 300), { fetched_at: 'not-a-date' })).code, 'INVALID_SOURCE_TIME');
  assert.equal(check(envelope(series(80, 300), { fetched_at: new Date(NOW + 120000).toISOString() })).code, 'INVALID_SOURCE_TIME');
});

/* 9 — Conflicting timeframe evidence */
test('S9 conflicting timeframe evidence is visible and never folded into a single aggregate score', () => {
  const up = mtfHistories();
  const result = buildMultiTimeframeAnalysis({ symbol: 'EUR/USD', histories: up, nowMs: NOW });
  assert.equal(result.ok, true);
  assert.equal(result.evidenceCategory, EVIDENCE_CATEGORIES.CONFLICTING);
  assert.ok(result.conflicts.length, 'opposing timeframe votes are listed');
  assert.ok(result.conflicts.some(line => /disagreed with|withheld by gates/i.test(line)), result.conflicts.join(' '));
  assert.equal(evidenceCategory({ conflicts: result.conflicts }), EVIDENCE_CATEGORIES.CONFLICTING);
  assert.ok(result.issues.join(' ') === '' || result.detail, 'issues remain explicit');
});

/* 10 — Missing timeframe feeds */
test('S10 missing or invalid timeframe feeds withdraw the aggregate and never resample', () => {
  const missing = mtfHistories();
  delete missing.H4;
  const partial = buildMultiTimeframeAnalysis({ symbol: 'EUR/USD', histories: missing, nowMs: NOW });
  assert.equal(partial.ok, false);
  assert.equal(partial.qualityScore, null);
  assert.equal(partial.evidenceCategory, EVIDENCE_CATEGORIES.UNAVAILABLE);
  assert.equal(partial.freshCount, 6);
  assert.equal(partial.frames.find(f => f.key === '4h').status, 'UNAVAILABLE');

  const corrupt = mtfHistories();
  corrupt.M15.candles[4].high = 0;
  const invalid = buildMultiTimeframeAnalysis({ symbol: 'EUR/USD', histories: corrupt, nowMs: NOW });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.evidenceCategory, EVIDENCE_CATEGORIES.INVALID);
  assert.equal(invalid.frames.find(f => f.key === '15m').evidenceCategory, EVIDENCE_CATEGORIES.INVALID);

  const stale = mtfHistories();
  stale.M1.candles = stale.M1.candles.map(c => ({ ...c, time: c.time - 600 }));
  const staleResult = buildMultiTimeframeAnalysis({ symbol: 'EUR/USD', histories: stale, nowMs: NOW });
  assert.equal(staleResult.ok, false);
  assert.equal(staleResult.evidenceCategory, EVIDENCE_CATEGORIES.STALE);
});

/* 11 & 12 — Market switching, repeated refreshes, API failure and recovery (mounted UI) */
function fixture(options = {}) {
  const world = { hidden: false, candleError: '', scanError: '', status: 200, ...options };
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  const start = html.indexOf('<section class="view" id="view-signals"');
  const end = html.indexOf('<!-- ======= SNIPER ALERTS ======= -->', start);
  const dom = new JSDOM(`<body>${html.slice(start, end)}</body>`, { url: 'http://127.0.0.1:8788/app' });
  const doc = dom.window.document;
  Object.defineProperty(doc, 'hidden', { configurable: true, get: () => world.hidden });
  const calls = [], intervals = [];
  let now = NOW;
  const controller = mountSignalAnalyzer({
    root: doc.getElementById('signalAnalyzer'),
    instruments: [{ s: 'EUR/USD', n: 'Euro' }, { s: 'XAU/USD', n: 'Gold spot' }],
    scan: async (symbols) => {
      calls.push(['scan', symbols.join()]);
      if (world.scanError) throw new Error(world.scanError);
      return [{ symbol: symbols[0], signal: 'BUY', confidence: 72, entry: 1.1, stop_loss: 1.095, tp1: 1.11, tp2: 1.12,
        aster: { publishable: true }, votes: '1m +3 BUY', bias: 'BULLISH', source: 'Deriv public candles', tf: 'MTF', latest_candle_time: now / 1000 - 90 }];
    },
    candles: async (symbol, g) => {
      calls.push(['candles', symbol, g]);
      if (world.candleError) throw new Error(world.candleError);
      return envelope(series(400, g, { drift: 0.0004 }));
    },
    mtfCandles: async (symbol, tf, gran) => {
      calls.push(['mtfCandles', symbol, tf]);
      return envelope(series(241, gran));
    },
    analyze: analyzeTimeframe,
    request: async (path) => ({ ok: world.status === 200, status: world.status, json: async () => ({ ok: true, signals: [] }) }),
    now: () => now,
    storage: null,
    timers: { setInterval: fn => { intervals.push(fn); return intervals.length; }, clearInterval: id => { intervals[id - 1] = null; } },
  });
  const q = key => doc.querySelector(`[data-sa="${key}"]`);
  return { world, dom, doc, controller, calls, intervals, q, tick: () => intervals.forEach(fn => fn?.()), advance: ms => { now += ms; } };
}

test('S11 market switching and repeated refreshes never show the previous market as current', async () => {
  const f = fixture();
  try {
    await f.controller.start(); await settle(); await settle();
    assert.equal(f.q('cardStatus').textContent, 'ANALYSIS COMPLETE');
    assert.match(f.q('sigSymbol').textContent, /EUR\/USD/);
    const select = f.q('symbol');
    select.value = 'XAU/USD';
    select.dispatchEvent(new f.dom.window.Event('change'));
    await settle(); await settle();
    assert.match(f.q('sigSymbol').textContent, /XAU\/USD/);
    assert.match(f.q('indTf').textContent, /XAU\/USD/);
    assert.equal(f.calls.filter(c => c[0] === 'candles' && c[1] === 'XAU/USD').length >= 1, true);
    f.q('analyze').click();
    await settle(); await settle();
    assert.equal(f.q('cardStatus').textContent, 'ANALYSIS COMPLETE');
  } finally { f.controller.dispose(); f.dom.window.close(); }
});

test('S12 API / feed failures report the outage and recover on the next valid response', async () => {
  const f = fixture();
  try {
    await f.controller.start(); await settle(); await settle();
    assert.equal(f.q('cardStatus').textContent, 'ANALYSIS COMPLETE');
    f.world.candleError = 'provider temporarily unreachable';
    f.q('analyze').click();
    await settle(); await settle();
    assert.equal(f.q('cardStatus').textContent, 'ANALYSIS COMPLETE', 'the last validated analysis stays rather than becoming current-looking data');
    assert.match(f.q('refreshState').textContent, /Latest refresh failed/);
    f.world.candleError = '';
    f.q('analyze').click();
    await settle(); await settle();
    assert.equal(f.q('cardStatus').textContent, 'ANALYSIS COMPLETE');
    assert.doesNotMatch(f.q('refreshState').textContent, /Latest refresh failed/);
  } finally { f.controller.dispose(); f.dom.window.close(); }
});

/* 13 — Frontend / server contract compatibility */
test('S13 frontend, server and bridge share one candle contract and seven timeframe keys', () => {
  assert.deepEqual(Object.keys(SA_TIMEFRAMES).filter(k => k !== 'H2'), Object.keys(ANALYSIS_TIMEFRAMES));
  assert.deepEqual(Object.values(SA_MTF_KEYS), Object.keys(ANALYSIS_TIMEFRAMES));
  assert.equal(closedCandles(series(120, 300), 300, NOW / 1000, { symbol: 'EUR/USD', timeframe: 'M5', history: envelope(series(120, 300)) }).snapshot.source,
    'Deriv verified candle feed');
  const src = readFileSync(new URL('../../src/main.js', import.meta.url), 'utf8');
  assert.match(src, /buildMultiTimeframeAnalysis\(\{ symbol: sym, histories, errors, nowMs: Date\.now\(\) \}\)/);
  assert.match(src, /fetched_at: Number\.isFinite\(Number\(reply\?\.ts\)\)/);
  assert.doesNotMatch(src, /import \{gateConfluence\}/);
  const model = readFileSync(new URL('../../server/lib/snipersignalstrategy.js', import.meta.url), 'utf8');
  assert.match(model, /validateAnalysisSnapshot/);
  const aster = readFileSync(new URL('../../server/lib/asterevidence.js', import.meta.url), 'utf8');
  assert.match(aster, /validateCandleRow/);
  assert.match(aster, /from '\.\/indicators\.js'/);
});

/* 14 — Read-only / production protection */
test('S14 read-only safeguards and production-data protections remain enforced', () => {
  assert.equal(RELEASE_POLICY.mode, 'ANALYSIS_ONLY');
  for (const key of ['executionAvailable', 'automaticEntries', 'automaticClosures', 'realExecution']) assert.equal(RELEASE_POLICY[key], false, key);
  for (const file of ['src/signalanalyzer.js', 'src/signalanalyzermodel.js', 'src/signalanalyzermtfmodel.js', 'server/lib/analysiscontract.js']) {
    const src = readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /method:\s*'(POST|PUT|PATCH|DELETE)'/);
    assert.doesNotMatch(src, /placeOrder|executeOrder|orderSL|orderTP/);
  }
});
