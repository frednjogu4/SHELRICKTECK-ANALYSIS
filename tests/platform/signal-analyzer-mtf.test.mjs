import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { analyzeTimeframe } from '../../server/lib/analyzer.js';
import { computeMultiTimeframeConfluence } from '../../src/supervisor.js';
import { mountSignalAnalyzer } from '../../src/signalanalyzer.js';
import {
  SA_MTF_CANDLE_COUNT,
  buildMultiTimeframeAnalysis,
  loadMultiTimeframeAnalysis,
  mtfDetailRows,
  formatMtfCountdown,
} from '../../src/signalanalyzermtfmodel.js';

const NOW = Date.UTC(2026, 11, 15, 9, 0, 0);
const DEFS = [
  ['M1', '1m', 60], ['M5', '5m', 300], ['M15', '15m', 900],
  ['M30', '30m', 1800], ['H1', '1h', 3600], ['H4', '4h', 14400], ['D1', '1d', 86400],
];
const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');

function series(count, gran, endSec = Math.floor(NOW / 1000 / gran) * gran) {
  const out = [];
  let price = 1.08;
  for (let i = count - 1; i >= 0; i--) {
    const open = price;
    const close = price + Math.sin(i / 5) * 0.0009 + 0.00004;
    out.push({
      time: endSec - i * gran,
      open,
      high: Math.max(open, close) + 0.0003,
      low: Math.min(open, close) - 0.0003,
      close,
      volume: 100 + (i % 20),
    });
    price = close;
  }
  return out;
}

function histories(count = 241) {
  return Object.fromEntries(DEFS.map(([canonical, , gran]) => [canonical, {
    source: 'Deriv verified candle feed',
    candles: series(count, gran),
  }]));
}

test('seven direct timeframe series produce bounded confluence and the full requested indicator set', () => {
  const result = buildMultiTimeframeAnalysis({ symbol: 'EUR/USD', histories: histories(), nowMs: NOW });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'AVAILABLE');
  assert.equal(result.validity, 'VALID');
  assert.equal(result.freshCount, 7);
  assert.equal(result.complete, true);
  assert.deepEqual(result.frames.map(frame => frame.timeframe), ['1m', '5m', '15m', '30m', '1h', '4h', '1D']);
  assert.ok(result.qualityScore >= 0 && result.qualityScore <= 100);
  assert.ok(result.buyConfluence >= 0 && result.buyConfluence <= 100);
  assert.ok(result.sellConfluence >= 0 && result.sellConfluence <= 100);
  assert.match(result.formulaNote, /NOT a probability of profit/);
  for (const frame of result.frames) {
    assert.equal(frame.available, true, frame.timeframe);
    assert.equal(frame.candleCount, 240, 'the forming candle is excluded');
    assert.equal(frame.stale, false);
    assert.deepEqual(frame.indicators.maStrategy, frame.maStrategy);
    for (const key of ['ema9', 'ema20', 'ema50', 'ema200', 'sma50', 'sma200', 'rsi', 'atr']) {
      assert.ok(Number.isFinite(frame.indicators[key]), `${frame.timeframe} ${key}`);
    }
    assert.ok(Number.isFinite(frame.indicators.macd.histogram));
    assert.ok(Number.isFinite(frame.indicators.bb.upper));
    assert.ok(Number.isFinite(frame.indicators.fib.fib618));
    assert.match(frame.indicators.fib.structure, /BULLISH_HH_HL|BEARISH_LH_LL|RANGING/);
  }
  const labels = mtfDetailRows(result.frames[0]).map(row => row.label);
  for (const label of ['EMA 9 / 20 / 50 / 200', 'EMA 20/50 strategy', 'SMA 50 / 200', 'RSI (14)', 'MACD (12, 26, 9)', 'Bollinger (20, 2)', 'ATR (14)', 'Fibonacci retracement', 'Swing & HH/HL structure']) {
    assert.ok(labels.includes(label), label);
  }
});

test('changing only the forming candle cannot change any seven-timeframe result', () => {
  const beforeHistories = histories();
  const before = buildMultiTimeframeAnalysis({ symbol: 'EUR/USD', histories: beforeHistories, nowMs: NOW });
  const afterHistories = histories();
  for (const history of Object.values(afterHistories)) {
    const forming = history.candles[history.candles.length - 1];
    forming.open = 9000;
    forming.high = 9100;
    forming.low = 8900;
    forming.close = 9050;
  }
  const after = buildMultiTimeframeAnalysis({ symbol: 'EUR/USD', histories: afterHistories, nowMs: NOW });
  assert.deepEqual(after, before);
});

test('missing, corrupt and stale direct feeds never get resampled and withdraw the aggregate score', () => {
  const missing = histories();
  delete missing.H4;
  const partial = buildMultiTimeframeAnalysis({ symbol: 'EUR/USD', histories: missing, nowMs: NOW });
  assert.equal(partial.frames.length, 7);
  assert.equal(partial.freshCount, 6);
  assert.equal(partial.ok, false);
  assert.equal(partial.qualityScore, null);
  assert.equal(partial.buyConfluence, null);
  assert.equal(partial.frames.find(frame => frame.key === '4h').status, 'UNAVAILABLE');

  const directOnly = computeMultiTimeframeConfluence({ '1m': missing.M1.candles }, { resample: false });
  assert.equal(directOnly.frames.find(frame => frame.key === '5m').available, false);
  const withResampling = computeMultiTimeframeConfluence({ '1m': missing.M1.candles });
  assert.equal(withResampling.frames.find(frame => frame.key === '5m').available, true);

  const corrupt = histories();
  corrupt.M15.candles[4].high = 0;
  const invalid = buildMultiTimeframeAnalysis({ symbol: 'EUR/USD', histories: corrupt, nowMs: NOW });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.qualityScore, null);
  assert.match(invalid.frames.find(frame => frame.key === '15m').reason, /invalid prices/i);

  const stale = histories();
  stale.M1.candles = stale.M1.candles.map(candle => ({ ...candle, time: candle.time - 600 }));
  const staleResult = buildMultiTimeframeAnalysis({ symbol: 'EUR/USD', histories: stale, nowMs: NOW });
  assert.equal(staleResult.ok, false);
  assert.equal(staleResult.qualityScore, null);
  assert.equal(staleResult.frames.find(frame => frame.key === '1m').validity, 'STALE');
  const staleFrame = staleResult.frames.find(frame => frame.key === '1m');
  assert.equal(staleFrame.maStrategy.reason, 'STALE_DATA'); assert.deepEqual(staleFrame.indicators.maStrategy, staleFrame.maStrategy);
  assert.equal(staleResult.freshCount, 6);
});

test('a current forming daily candle proves feed freshness across a market closure', () => {
  const input = histories();
  const previousCloseOpen = Math.floor(NOW / 1000) - 2 * 86400 - 3600;
  const closed = series(240, 86400, previousCloseOpen);
  const forming = series(1, 86400, Math.floor(NOW / 1000))[0];
  input.D1.candles = [...closed, forming];
  const result = buildMultiTimeframeAnalysis({ symbol: 'EUR/USD', histories: input, nowMs: NOW });
  const daily = result.frames.find(frame => frame.key === '1d');
  assert.equal(daily.stale, false, 'the current raw candle proves the provider is not dead');
  assert.equal(daily.validity, 'VALID');
  assert.ok(NOW - daily.lastCloseAt > 86400000 + 30000, 'the last finished daily candle is across the closure');
  assert.equal(result.ok, true);
});

test('loader requests every timeframe, isolates one failure and uses the completion clock', async () => {
  const input = histories();
  const calls = [];
  let clock = NOW - 5000;
  const result = await loadMultiTimeframeAnalysis({
    symbol: 'EUR/USD',
    nowMs: () => clock,
    fetchHistory: async request => {
      calls.push(request);
      clock += 1000;
      await new Promise(resolve => setTimeout(resolve, 2));
      if (request.timeframe === 'M30') throw new Error('provider timeout');
      return input[request.timeframe];
    },
  });
  assert.deepEqual(calls.map(call => call.timeframe), ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1']);
  assert.ok(calls.every(call => call.count === SA_MTF_CANDLE_COUNT));
  assert.equal(result.generatedAt, NOW + 2000, 'read once after all provider responses settle');
  assert.equal(result.freshCount, 6);
  assert.equal(result.qualityScore, null);
  assert.match(result.frames.find(frame => frame.key === '30m').reason, /provider timeout/);
  assert.equal(formatMtfCountdown(59000), '59s');
  assert.equal(formatMtfCountdown(60000), '1m 00s');
  assert.equal(formatMtfCountdown(3600000), '1h 00m');
});

/* ---------------- mounted read-only panel ---------------- */
function fixture(options = {}) {
  const world = { hidden: false, mtfError: '', ...options };
  const start = html.indexOf('<section class="view" id="view-signals"');
  const end = html.indexOf('<!-- ======= SNIPER ALERTS ======= -->', start);
  const dom = new JSDOM(`<body>${html.slice(start, end)}</body>`, { url: 'http://127.0.0.1:8788/app' });
  const doc = dom.window.document;
  Object.defineProperty(doc, 'hidden', { configurable: true, get: () => world.hidden });
  const calls = [], requestCalls = [], intervals = [];
  const input = histories();
  for (const history of Object.values(input)) history.source = 'Deriv <img src=x onerror=alert(1)> verified feed';
  let now = NOW;
  const controller = mountSignalAnalyzer({
    root: doc.getElementById('signalAnalyzer'),
    instruments: [{ s: 'EUR/USD', n: 'Euro' }, { s: 'XAU/USD', n: 'Gold spot' }],
    scan: async () => [],
    candles: async (symbol, granularity) => ({ source: 'Single timeframe feed', candles: series(400, granularity) }),
    mtfCandles: async (symbol, timeframe) => {
      calls.push({ symbol, timeframe });
      if (world.mtfError === timeframe) throw new Error('mounted provider failure');
      return input[timeframe];
    },
    analyze: analyzeTimeframe,
    request: async (path, requestOptions = {}) => {
      requestCalls.push({ path, method: requestOptions.method || 'GET' });
      return { ok: true, status: 200, json: async () => ({ ok: true, signals: [] }) };
    },
    isHosted: async () => false,
    now: () => now,
    storage: null,
    timers: { setInterval: fn => { intervals.push(fn); return intervals.length; }, clearInterval: id => { intervals[id - 1] = null; } },
  });
  const q = key => doc.querySelector(`[data-sa="${key}"]`);
  return {
    world, dom, doc, controller, calls, requestCalls, q,
    tick: () => intervals.forEach(fn => fn?.()),
    advance: ms => { now += ms; },
  };
}

async function waitFor(check, message = 'condition') {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.fail('Timed out waiting for ' + message);
}

test('mounted panel renders seven cards and safe full detail, evaluates and follows symbol changes', async () => {
  const f = fixture();
  try {
    await f.controller.start();
    await waitFor(() => f.controller.snapshot().mtf?.ok && !f.controller.snapshot().mtfBusy, 'initial seven-timeframe analysis');
    const cards = [...f.q('mtfGrid').querySelectorAll('button[data-mtf-tf]')];
    assert.deepEqual(cards.map(card => card.dataset.mtfTf), ['1m', '5m', '15m', '30m', '1h', '4h', '1d']);
    assert.match(f.q('mtfBuy').textContent, /\d+ \/ 100/);
    assert.match(f.q('mtfQuality').textContent, /^Confluence \d+\/100 — Actionability: (ACTIONABLE|BLOCKED \(reasons: .+\))/);
    const shown = f.controller.snapshot().mtf;
    assert.ok(shown.gates, 'the mounted model carries the gate results');
    if (shown.verdict === 'BUY' || shown.verdict === 'SELL') assert.equal(shown.actionable, true);
    else assert.doesNotMatch(f.q('mtfQuality').textContent, /ACTIONABLE/);
    if (!shown.actionable) assert.doesNotMatch(f.q('mtfVerdict').textContent, /^(BUY|SELL)$/, 'no clean direction when a gate fails');
    assert.match(f.q('mtfNote').textContent, /NOT a probability of profit/);
    assert.match(f.q('rvLabel').textContent, /^INFORMATIONAL SIGNAL — NOT AN ORDER OR TRADE AUTHORIZATION\.$/);
    assert.match(f.q('mtfValidity').textContent, /7\/7 feeds valid · VALID/);
    assert.match(f.q('mtfDetails').textContent, /EMA 9 \/ 20 \/ 50 \/ 200/);
    assert.match(f.q('mtfDetails').textContent, /Fibonacci retracement/);
    assert.equal(f.doc.querySelector('img'), null, 'provider text is never parsed as HTML');
    assert.match(f.q('mtfSource').textContent, /<img src=x/);

    const selectedCard = cards.find(card => card.dataset.mtfTf === '15m');
    selectedCard.focus(); selectedCard.click();
    assert.match(f.q('mtfDetailTitle').textContent, /^15m/);
    assert.equal(f.q('mtfGrid').querySelector('[data-mtf-tf="15m"]').getAttribute('aria-pressed'), 'true');
    f.tick();
    assert.equal(f.q('mtfGrid').querySelector('[data-mtf-tf="15m"]'), selectedCard, 'countdown painting preserves the card node');
    assert.equal(f.doc.activeElement, selectedCard, 'countdown painting preserves keyboard focus');

    const before = f.calls.length;
    f.q('mtfEvaluate').click();
    await waitFor(() => f.calls.length >= before + 7 && !f.controller.snapshot().mtfBusy, 'manual evaluation');
    assert.equal(f.calls.length, before + 7);

    const select = f.q('symbol');
    select.value = 'XAU/USD';
    select.dispatchEvent(new f.dom.window.Event('change'));
    await waitFor(() => f.controller.snapshot().mtf?.symbol === 'XAU/USD' && f.controller.snapshot().mtf.ok && !f.controller.snapshot().mtfBusy, 'symbol change');
    assert.ok(f.calls.slice(-7).every(call => call.symbol === 'XAU/USD'));
    assert.ok(f.requestCalls.every(call => call.method === 'GET'));
    assert.equal(f.controller.snapshot().mtf.frames.length, 7);
  } finally { f.controller.dispose(); f.dom.window.close(); }
});

test('mounted aggregate validity expires on the clock without a hidden-tab refresh', async () => {
  const f = fixture();
  try {
    await f.controller.start();
    await waitFor(() => f.controller.snapshot().mtf?.ok && !f.controller.snapshot().mtfBusy, 'initial analysis');
    const calls = f.calls.length;
    f.world.hidden = true;
    f.advance(91000); // the 1m feed validity is 60s + 30s publication settle
    f.tick();
    assert.equal(f.q('mtfVerdict').textContent, 'STALE');
    assert.equal(f.q('mtfQuality').textContent, 'Confluence —');
    assert.equal(f.q('mtfBuy').textContent, '—');
    assert.match(f.q('mtfValidity').textContent, /6\/7 feeds valid · STALE/);
    assert.match(f.q('mtfGrid').querySelector('[data-mtf-tf="1m"]').textContent, /EMA 20\/50 HOLD \(0\) · stale/);
    f.q('mtfGrid').querySelector('[data-mtf-tf="1m"]').click();
    assert.match(f.q('mtfDetails').textContent, /HOLD \(0\) · stale/);
    assert.equal(f.calls.length, calls, 'no provider request while hidden');
  } finally { f.controller.dispose(); f.dom.window.close(); }
});

test('mounted provider failure leaves its card unavailable and claims no seven-timeframe score', async () => {
  const f = fixture({ mtfError: 'M30' });
  try {
    await f.controller.start();
    await waitFor(() => f.controller.snapshot().mtf && !f.controller.snapshot().mtfBusy, 'partial analysis');
    assert.equal(f.controller.snapshot().mtf.ok, false);
    assert.equal(f.q('mtfQuality').textContent, 'Confluence —');
    assert.equal(f.q('mtfBuy').textContent, '—');
    assert.match(f.q('mtfGrid').querySelector('[data-mtf-tf="30m"]').textContent, /UNAVAILABLE/);
    assert.match(f.q('mtfStatus').textContent, /30m: mounted provider failure/);
    assert.equal(f.q('mtfGrid').querySelectorAll('button').length, 7);
  } finally { f.controller.dispose(); f.dom.window.close(); }
});

test('page and production wiring expose the engine on PC and website without restoring ticket paths', () => {
  assert.match(html, /Multi-Timeframe Signal Strength &amp; Validity Engine/);
  assert.match(html, /1m · 5m · 15m · 30m · 1h · 4h · 1D/);
  assert.doesNotMatch(html, /id="mtfMatrixGrid"|id="mtfTradeBtn"|id="fxaAnalyze"/);
  const main = readFileSync(new URL('../../src/main.js', import.meta.url), 'utf8');
  const start = main.indexOf('function initSignalAnalyzer()');
  const end = main.indexOf('function paintSniperSizingHelp()', start);
  const wiring = main.slice(start, end);
  assert.match(wiring, /mtfCandles:/);
  assert.match(wiring, /bridge\.bridgeHistory\(brokerSym, timeframe, count\)/);
  assert.match(wiring, /instrument: symbol, brokerSymbol:/);
  assert.match(wiring, /historyCandles\(symbol, granularity, count, \{acrossClosures:true\}\)/);
  assert.match(wiring, /!isCloudflareReadonlyMode\(\) && state\.broker\?\.type === 'mt5'/);
});
