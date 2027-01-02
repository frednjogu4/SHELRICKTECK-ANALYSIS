/* Canonical read-only Signal Analyzer: model, indicator maths, mounted controller and page wiring. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { analyzeTimeframe } from '../../server/lib/analyzer.js';
import { emaSeries, sma, rsi, macd, bollingerBands } from '../../server/lib/indicators.js';
import {
  SA_TIMEFRAMES, SA_STATUSES, SA_LEVEL_NOTICE, rsiSeries, macdSeries, bollingerSeries, smaSeries, indicatorSeries, chartData,
  buildAnalysis, buildSignal, summaryCards, indicatorRows, confirmationCount, assessment, historyRows, deviceRecord,
  healthSummary, formatEat, confidenceClass, structureOf
} from '../../src/signalanalyzermodel.js';
import { mountSignalAnalyzer } from '../../src/signalanalyzer.js';

const root = new URL('../../', import.meta.url);
const read = p => readFileSync(new URL(p, root), 'utf8');
const NOW = Date.UTC(2026, 11, 15, 9, 0, 0);
const close = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(b));

function series(count, gran, { endSec = Math.floor(NOW / 1000 / gran) * gran, base = 1.08, step = 0.0009, drift = 0.00004 } = {}) {
  const out = []; let p = base;
  for (let i = count - 1; i >= 0; i--) {
    const o = p, c = p + Math.sin(i / 5) * step + drift;
    out.push({ time: endSec - i * gran, open: o, high: Math.max(o, c) + step / 3, low: Math.min(o, c) - step / 3, close: c });
    p = c;
  }
  return out;
}
const buy = (extra = {}) => ({ symbol: 'EUR/USD', signal: 'BUY', confidence: 72, entry: 1.1, stop_loss: 1.095, tp1: 1.11, tp2: 1.12,
  aster: { publishable: true }, votes: '1m +3 BUY · 5m +4 BUY · 1h +3 BUY', bias: 'BULLISH', source: 'Deriv public candles', tf: 'MTF 1m/5m/1h',
  latest_candle_time: NOW / 1000 - 90, ...extra });

/* ---------------- indicator maths ---------------- */
test('indicator series match the app indicator library value for value (EMA, RSI, MACD, Bollinger)', () => {
  const candles = series(400, 3600);
  const closes = candles.map(c => c.close);
  const ind = indicatorSeries(candles);
  for (const period of [9, 20, 50, 200]) {
    const lib = emaSeries(closes, period);
    const ours = ind['ema' + period];
    assert.equal(ours.filter(v => v === null).length, period - 1, `EMA ${period} starts at candle ${period}`);
    lib.forEach((v, i) => assert.ok(close(ours[period - 1 + i], v), `EMA ${period} index ${i}`));
  }
  for (const period of [50, 200]) {
    const ours = smaSeries(closes, period);
    assert.equal(ours.filter(v => v === null).length, period - 1, `SMA ${period} warm-up`);
    for (const end of [period, period + 1, 400]) assert.ok(close(ours[end - 1], sma(closes.slice(0, end), period)), `SMA ${period} at ${end}`);
  }
  for (const end of [15, 40, 199, 400]) {
    const slice = closes.slice(0, end);
    assert.ok(close(rsiSeries(closes)[end - 1], rsi(slice)), `RSI at ${end}`);
    const m = macd(slice); const ms = macdSeries(closes);
    if (m) { assert.ok(close(ms.line[end - 1], m.line)); assert.ok(close(ms.signal[end - 1], m.signal)); assert.ok(close(ms.histogram[end - 1], m.histogram)); }
    const b = bollingerBands(slice); const bs = bollingerSeries(closes);
    if (b) { assert.ok(close(bs.upper[end - 1], b.upper)); assert.ok(close(bs.mid[end - 1], b.mid)); assert.ok(close(bs.lower[end - 1], b.lower)); }
  }
  assert.equal(rsiSeries(closes)[13], null, 'RSI(14) needs 15 closes');
  assert.equal(macdSeries(closes).signal[32], null, 'MACD signal needs 34 closes');
  assert.notEqual(macdSeries(closes).signal[33], null);
  assert.equal(rsiSeries(new Array(30).fill(1.1))[29], 50, 'flat market RSI is 50, as in the library');
});

test('chart data keeps the real candle timestamps and OHLC, aligned with every indicator', () => {
  const candles = series(300, 900);
  const pts = chartData(candles, 120);
  assert.equal(pts.length, 120);
  assert.equal(pts.at(-1).t, candles.at(-1).time * 1000);
  assert.equal(pts[0].t, candles[180].time * 1000);
  for (let i = 1; i < pts.length; i++) assert.equal(pts[i].t - pts[i - 1].t, 900000, 'one candle per granularity, none invented');
  assert.deepEqual([pts.at(-1).o, pts.at(-1).h, pts.at(-1).l, pts.at(-1).c], [candles.at(-1).open, candles.at(-1).high, candles.at(-1).low, candles.at(-1).close]);
  assert.ok(close(pts.at(-1).ema9, emaSeries(candles.map(c => c.close), 9).at(-1)));
  assert.ok(close(pts.at(-1).ema200, emaSeries(candles.map(c => c.close), 200).at(-1)));
  assert.ok(close(pts.at(-1).sma50, sma(candles.map(c => c.close), 50)));
  assert.ok(close(pts.at(-1).sma200, sma(candles.map(c => c.close), 200)));
  assert.deepEqual(chartData([], 120), []);
});

/* ---------------- analysis ---------------- */
test('analysis uses closed candles only, marks stale data and never invents values', () => {
  const gran = SA_TIMEFRAMES.H1;
  const a = buildAnalysis({ symbol: 'EUR/USD', timeframe: 'H1', history: { source: 'Deriv public candles', candles: series(400, gran) }, analyze: analyzeTimeframe, nowMs: NOW });
  assert.equal(a.status, 'AVAILABLE'); assert.equal(a.engine, 'OK');
  assert.equal(a.candleCount, 399, 'the forming candle is dropped');
  for (const k of ['price', 'ema9', 'ema20', 'ema50', 'ema200', 'sma50', 'sma200', 'rsi', 'atr']) assert.ok(Number.isFinite(a[k]), k);
  assert.ok(a.fib && Number.isFinite(a.fib.fib618), 'Fibonacci levels come from the same closed candles');
  assert.ok(a.support.every(v => v <= a.price) && a.resistance.every(v => v >= a.price), 'support below, resistance above the reference price');
  assert.equal(a.analysedAt, (series(400, gran).at(-2).time + gran) * 1000, 'analysis time = close time of the last closed candle');
  const short = buildAnalysis({ symbol: 'EUR/USD', timeframe: 'H1', history: { candles: series(120, gran) }, analyze: analyzeTimeframe, nowMs: NOW });
  assert.equal(short.ema200, null, 'EMA 200 unavailable with fewer than 200 candles');
  assert.equal(short.sma200, null, 'SMA 200 unavailable with fewer than 200 candles');
  assert.ok(Number.isFinite(short.sma50));
  assert.match(indicatorRows(short).find(r => r.key === 'ema200').value, /Unavailable \(needs 200 closed candles/);
  assert.match(indicatorRows(short).find(r => r.key === 'sma200').value, /Unavailable \(needs 200 closed candles/);
  const old = buildAnalysis({ symbol: 'EUR/USD', timeframe: 'H1', history: { candles: series(400, gran, { endSec: NOW / 1000 - 5 * 86400 }) }, analyze: analyzeTimeframe, nowMs: NOW });
  assert.equal(old.status, 'STALE'); assert.equal(old.stale, true);
  /* Owner report 21 Dec 2026: Monday 03:12 UTC. The newest finished D1 candle is Friday's (the market was closed for
   * the weekend), but Monday's candle is forming, so the feed is live and the analysis is current, not STALE. */
  const DAY = 86400, monday = Date.UTC(2026, 11, 21, 3, 12) / 1000, fridayOpen = Date.UTC(2026, 11, 18) / 1000;
  const closedDays = series(300, DAY, { endSec: fridayOpen }), lastClose = closedDays.at(-1).close;
  const daily = closedDays.concat([{ time: Date.UTC(2026, 11, 21) / 1000, open: lastClose, high: lastClose + 0.001, low: lastClose - 0.001, close: lastClose }]);
  const weekend = buildAnalysis({ symbol: 'XAU/USD', timeframe: 'D1', history: { candles: daily }, analyze: analyzeTimeframe, nowMs: monday * 1000 });
  assert.equal(weekend.status, 'AVAILABLE', 'a weekend gap with a live feed is not stale');
  assert.equal(weekend.lastCandleOpen, fridayOpen * 1000, 'the latest finished candle is still Friday\'s');
  const dead = buildAnalysis({ symbol: 'XAU/USD', timeframe: 'D1', history: { candles: daily.slice(0, -1) }, analyze: analyzeTimeframe, nowMs: monday * 1000 });
  assert.equal(dead.status, 'STALE', 'without a current candle the same history is still stale');
  for (const history of [null, { candles: [] }, { candles: series(10, gran) }]) {
    const u = buildAnalysis({ symbol: 'EUR/USD', timeframe: 'H1', history, analyze: analyzeTimeframe, nowMs: NOW });
    assert.equal(u.status, 'UNAVAILABLE'); assert.equal(u.price, undefined); assert.equal(u.chart, undefined);
  }
  assert.equal(buildAnalysis({ symbol: 'EUR/USD', timeframe: 'H3', history: {}, analyze: analyzeTimeframe, nowMs: NOW }).reason, 'BAD_TIMEFRAME');
  assert.deepEqual(Object.keys(SA_TIMEFRAMES), ['M1', 'M5', 'M15', 'M30', 'H1', 'H2', 'H4', 'D1']);
});

test('signal status: ANALYSIS COMPLETE needs a validated setup AND timeframe confirmation; confidence only when current', () => {
  const up = buildAnalysis({ symbol: 'EUR/USD', timeframe: 'H1', history: { candles: series(400, 3600, { drift: 0.0004 }) }, analyze: analyzeTimeframe, nowMs: NOW });
  const mirror = series(400, 3600, { drift: 0.0004 }).map(c => ({ time: c.time, open: 2.5 - c.open, close: 2.5 - c.close, high: 2.5 - c.low, low: 2.5 - c.high }));
  const down = buildAnalysis({ symbol: 'EUR/USD', timeframe: 'H1', history: { candles: mirror }, analyze: analyzeTimeframe, nowMs: NOW });
  assert.equal(up.direction, 'BULLISH'); assert.equal(down.direction, 'BEARISH');
  const ok = buildSignal(up, buy(), NOW);
  assert.equal(ok.status, 'ANALYSIS COMPLETE'); assert.equal(ok.confidence, 72); assert.equal(ok.confirmed, true);
  const contra = buildSignal(down, buy(), NOW);
  assert.equal(contra.status, 'WATCH'); assert.match(contra.confirmation, /contradicts/);
  assert.equal(buildSignal(up, buy({ signal: 'WAIT', entry: null }), NOW).status, 'WAIT');
  assert.equal(buildSignal(up, buy({ aster: { publishable: false } }), NOW).status, 'WATCH');
  const stale = buildSignal({ ...up, stale: true }, buy(), NOW);
  assert.equal(stale.status, 'DATA UNAVAILABLE'); assert.equal(stale.confidence, null, 'no confidence on stale data');
  const noScan = buildSignal(up, { symbol: 'EUR/USD', error: 'FEED_ERROR' }, NOW);
  assert.equal(noScan.status, 'DATA UNAVAILABLE'); assert.equal(noScan.confidence, null);
  const cards = summaryCards(up, noScan, NOW);
  assert.equal(cards.confidence.value, 'Unavailable'); assert.equal(cards.confidence.pct, 0);
  const good = summaryCards(up, ok, NOW);
  assert.equal(good.confidence.value, '72%'); assert.equal(good.confidence.cls, 'Moderate'); assert.equal(good.time.freshness, 'FRESH');
  assert.equal(summaryCards({ ...up, stale: true }, stale, NOW).time.freshness, 'STALE');
  assert.equal(summaryCards(null, null, NOW).time.freshness, 'UNKNOWN');
  assert.deepEqual([confidenceClass(80), confidenceClass(65), confidenceClass(40), confidenceClass(null)], ['High', 'Moderate', 'Low', 'Unavailable']);
  for (const s of [ok, contra, stale, noScan]) assert.ok(SA_STATUSES.includes(s.status));
  assert.match(assessment(up, ok, indicatorRows(up)), /Informational only/);
  assert.doesNotMatch(assessment(up, ok, indicatorRows(up)), /\b(buy now|sell now|enter|place)\b/i);
});

test('indicator table badges follow the values; confirmation counts only directional indicators', () => {
  const a = buildAnalysis({ symbol: 'EUR/USD', timeframe: 'H1', history: { candles: series(400, 3600, { drift: 0.0004 }) }, analyze: analyzeTimeframe, nowMs: NOW });
  const rows = indicatorRows(a);
  assert.deepEqual(rows.map(r => r.key), ['rsi', 'macd', 'atr', 'ema9', 'ema20', 'ema50', 'maStrategy', 'ema200', 'sma50', 'sma200', 'sar', 'bb', 'fib', 'volKind', 'volImbalance', 'volProfile', 'fvg', 'mallahGrade', 'mallahSequence', 'mallahPoi']);
  /* Volume Analysis Engine rows (30 Dec 2026): this history carries no volume, so the kind row
     must say so honestly instead of inventing a profile. */
  assert.equal(rows.find(r => r.key === 'volKind').badge.label, 'Unavailable');
  /* Mallah Unified rows (additive diagnostics): present on a full history, never counted as confirmations. */
  assert.ok(rows.find(r => r.key === 'mallahGrade').value.length > 0);
  assert.deepEqual(confirmationCount(rows), confirmationCount(rows.filter(r => !r.key.startsWith('mallah'))));
  assert.match(rows.find(r => r.key === 'volKind').detail, /fewer than half|no traded volume|no usable volume/);
  assert.equal(rows.find(r => r.key === 'maStrategy').badge.label, a.maStrategy.direction === 'BUY' ? 'BUY (+1)' : a.maStrategy.direction === 'SELL' ? 'SELL (−1)' : 'HOLD (0)');
  const ema20 = rows.find(r => r.key === 'ema20');
  assert.equal(ema20.badge.label, a.price > a.ema20 ? 'Bullish' : 'Bearish');
  const m = rows.find(r => r.key === 'macd');
  assert.equal(m.badge.label, a.macd.histogram > 0 ? 'Bullish' : 'Bearish');
  const c = confirmationCount(rows);
  assert.equal(c.available, 8); assert.equal(c.bull + c.bear <= 8, true);
  assert.deepEqual(indicatorRows({ status: 'UNAVAILABLE' }), []);
  assert.match(structureOf(series(60, 60, { drift: 0.001 })), /Higher highs/);
});

test('history merges service rows and device records, validates, filters, and never calls an analysis a transaction', () => {
  const service = [
    { id: 's1', symbol: 'XAU/USD', timeframe: 'M5', side: 'BUY', status: 'TP1_OBSERVED', candleCloseAt: NOW - 3600e3 },
    { id: 's2', symbol: 'EUR/USD', timeframe: 'M15', side: 'SELL', status: 'INVALIDATED', candleCloseAt: NOW - 7200e3 },
    { id: 'bad', symbol: '<b>', timeframe: 'M5', side: 'BUY', candleCloseAt: NOW }
  ];
  const a = buildAnalysis({ symbol: 'EUR/USD', timeframe: 'H1', history: { candles: series(400, 3600) }, analyze: analyzeTimeframe, nowMs: NOW });
  const rec = deviceRecord(a, buildSignal(a, buy(), NOW));
  const view = historyRows({ serviceRows: service, deviceRows: [rec, rec, { id: 'x', symbol: 'EUR/USD' }] });
  assert.equal(view.total, 3); assert.equal(view.rejected, 2);
  assert.deepEqual(view.rows.map(r => r.timeframe), ['H1', 'M5', 'M15'], 'newest first, service timeframes normalised');
  assert.equal(view.rows.find(r => r.id === 'service:s1').validation[0], 'TP1 reference observed (not a fill)');
  assert.match(view.rows[0].validation[0], /Not validated/);
  assert.equal(historyRows({ serviceRows: service }, { direction: 'BEARISH' }).rows.length, 1);
  assert.equal(historyRows({ serviceRows: service }, { symbol: 'XAU/USD' }).rows.length, 1);
  assert.equal(historyRows({ serviceRows: service }, { timeframe: 'M15' }).rows.length, 1);
  for (const r of view.rows) assert.doesNotMatch(JSON.stringify(r), /\b(trade|order|fill(?!\))|filled|executed|profit)\b/i);
});

test('system health is operational only when every real check passed', () => {
  const ok = { state: 'OPERATIONAL' }, conn = { state: 'CONNECTED' };
  assert.equal(healthSummary({ engine: ok, market: conn, database: conn, app: ok }).overall, 'OPERATIONAL');
  assert.equal(healthSummary({ engine: ok, market: { state: 'WARNING' }, database: conn, app: ok }).overall, 'WARNING');
  assert.equal(healthSummary({ engine: ok, market: conn, database: { state: 'UNAVAILABLE' }, app: ok }).overall, 'WARNING');
  assert.equal(healthSummary({ engine: { state: 'ERROR' }, market: conn, database: conn, app: ok }).overall, 'ERROR');
  assert.equal(healthSummary({ engine: { state: 'CHECKING' }, market: conn, database: conn, app: ok }).overall, 'CHECKING');
  assert.equal(formatEat(Date.UTC(2026, 10, 23, 11, 45, 32)), '2026-11-23 14:45:32 EAT');
  assert.equal(formatEat(null), 'Unknown');
});

/* ---------------- mounted controller ---------------- */
function fixture(options = {}) {
  const world = { hidden: false, historyStatus: 200, hosted: false, storage: null, ...options };
  const html = read('index.html');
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
    scan: async symbols => { calls.push(['scan', symbols.join()]); return world.scanResult ?? [buy({ source: '<img src=x onerror=alert(1)>' })]; },
    candles: async (symbol, g, count) => { calls.push(['candles', symbol, g, count]); if (world.candleError) throw new Error(world.candleError); return { source: 'Deriv public candles', candles: world.candleRows ?? series(400, g, { drift: 0.0004 }) }; },
    analyze: analyzeTimeframe,
    request: async (path, options = {}) => {
      calls.push(['request', options.method || 'GET', path]);
      if (path.startsWith('/api/sniper/signals/history')) return { ok: world.historyStatus === 200, status: world.historyStatus, json: async () => ({ signals: [{ id: 'h1', symbol: 'XAU/USD', timeframe: 'M5', side: 'BUY', status: 'ACTIVE', candleCloseAt: NOW - 600e3 }] }) };
      if (path === '/api/sniper/signals/status' && world.hosted) return { ok: false, status: 404, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ ok: true, runtime: 'local' }) };
    },
    user: () => 'Fred Njogu', isHosted: async () => world.hosted, now: () => now, storage: world.storage,
    timers: { setInterval: fn => { intervals.push(fn); return intervals.length; }, clearInterval: id => { intervals[id - 1] = null; } }
  });
  const q = k => doc.querySelector(`[data-sa="${k}"]`);
  return { world, dom, doc, controller, calls, intervals, q, tick: () => intervals.forEach(fn => fn?.()), advance: ms => { now += ms; } };
}
const settle = () => new Promise(r => setTimeout(r, 30));

test('mounted page renders cards, chart, indicators, signal, history and health from verified data as text, with GET-only requests', async () => {
  const f = fixture();
  try {
    await f.controller.start(); await settle(); await settle();
    assert.equal(f.q('cardStatus').textContent, 'ANALYSIS COMPLETE');
    assert.equal(f.q('cardDirection').textContent, 'Bullish');
    assert.equal(f.q('cardConfidence').textContent, '72%');
    assert.equal(f.q('cardFreshness').textContent, 'FRESH');
    assert.match(f.q('cardTime').textContent, /^\d{4}-\d\d-\d\d \d\d:\d\d EAT$/);
    assert.equal(f.q('chart').querySelectorAll('[data-candle]').length, 120, 'candles drawn');
    const seriesDrawn = new Set([...f.q('chart').querySelectorAll('[data-series]')].map(n => n.dataset.series));
    for (const s of ['ema9', 'ema20', 'ema50', 'ema200', 'sma50', 'sma200', 'bbUpper', 'bbLower', 'bb-fill', 'rsi', 'macd', 'macdSignal', 'macd-hist', 'reference']) assert.ok(seriesDrawn.has(s), s + ' drawn');
    assert.match(f.q('chartSource').textContent, /Deriv public candles · 399 validated closed H1 candles/);
    assert.equal(f.q('chartMsg').hidden, true);
    assert.equal(f.q('indRows').querySelectorAll('tr').length, 20, '13 classic + 4 Volume + 3 Mallah Unified rows');
    assert.match(f.q('indRows').textContent, /Mallah Unified grade/);
    assert.equal(f.q('sigStatus').textContent, 'ANALYSIS COMPLETE');
    assert.match(f.q('sigRef').textContent, /^BUY reference 1\.10000/);
    assert.match(f.q('sigNotice').textContent, /not an order/);
    assert.equal(f.doc.querySelector('img'), null, 'provider text is never parsed as HTML');
    assert.match(f.q('sigNotice').textContent, /<img src=x/);
    assert.equal(f.q('historyRows').querySelectorAll('tr').length, 2, 'service row + this analysis');
    assert.equal(f.q('hOverall').textContent, 'All systems operational');
    assert.equal(f.q('systemStatusText').textContent, 'System Online');
    assert.equal(f.q('user').textContent, 'Fred Njogu'); assert.equal(f.q('avatar').textContent, 'FN');
    assert.match(f.q('clock').textContent, /EAT$/);
    const requests = f.calls.filter(c => c[0] === 'request');
    assert.ok(requests.length >= 3);
    for (const [, method, path] of requests) { assert.equal(method, 'GET'); assert.match(path, /^\/api\/(health|sniper\/signals\/(status|history\?limit=100))$/); }
    assert.deepEqual(f.calls.find(c => c[0] === 'candles'), ['candles', 'EUR/USD', 3600, 400]);
  } finally { f.controller.dispose(); f.dom.window.close(); }
});

test('instrument select, timeframe pills, Analyze, filters and View All all work', async () => {
  const f = fixture();
  try {
    await f.controller.start(); await settle(); await settle();
    const pills = [...f.q('timeframes').querySelectorAll('button')].map(b => b.textContent);
    assert.deepEqual(pills, ['M1', 'M5', 'M15', 'M30', 'H1', 'H2', 'H4', 'D1']);
    f.q('timeframes').querySelector('[data-tf="M15"]').click(); await settle(); await settle();
    assert.equal(f.q('timeframes').querySelector('[aria-pressed="true"]').dataset.tf, 'M15');
    assert.deepEqual(f.calls.filter(c => c[0] === 'candles').at(-1), ['candles', 'EUR/USD', 900, 400]);
    assert.equal(f.q('chartTimeframe').textContent, 'M15');
    const sel = f.q('symbol'); sel.value = 'XAU/USD'; sel.dispatchEvent(new f.dom.window.Event('change')); await settle(); await settle();
    assert.deepEqual(f.calls.filter(c => c[0] === 'candles').at(-1), ['candles', 'XAU/USD', 900, 400]);
    assert.equal(f.q('chartSymbol').textContent, 'XAU/USD');
    const before = f.calls.filter(c => c[0] === 'scan').length;
    f.q('analyze').click(); await settle(); await settle();
    assert.equal(f.calls.filter(c => c[0] === 'scan').length, before + 1, 'Analyze Market refreshes');
    const dir = f.q('filterDirection'); dir.value = 'BEARISH'; dir.dispatchEvent(new f.dom.window.Event('change'));
    assert.match(f.q('historyEmpty').textContent, /No analyses match/);
    dir.value = ''; dir.dispatchEvent(new f.dom.window.Event('change'));
    const all = f.q('historyAll'); assert.equal(all.disabled, true, 'View All has nothing more to show with few rows');
    assert.equal(f.controller.select('XAU/USD'), true); assert.equal(f.controller.select('NOPE'), false);
  } finally { f.controller.dispose(); f.dom.window.close(); }
});

test('loading and unavailable states: no candles, no chart, no confidence; failures keep the last valid analysis', async () => {
  const f = fixture({ candleError: 'Deriv public WebSocket connection failed', scanResult: [], historyStatus: 503, hosted: true });
  try {
    assert.equal(f.q('chartMsg').hidden, false);
    await f.controller.start(); await settle(); await settle();
    assert.equal(f.q('cardStatus').textContent, 'DATA UNAVAILABLE');
    assert.equal(f.q('cardConfidence').textContent, 'Unavailable');
    assert.equal(f.q('cardFreshness').textContent, 'UNKNOWN');
    assert.equal(f.q('chart').childNodes.length, 0, 'no fabricated candles');
    assert.match(f.q('chartMsg').textContent, /^Chart unavailable — Candle history could not be read \(Deriv public WebSocket connection failed\)/);
    assert.equal(f.q('hMarket').textContent, 'Unavailable');
    assert.equal(f.q('hDb').textContent, 'Unavailable'); assert.match(f.q('hDbDetail').textContent, /PC app/);
    assert.notEqual(f.q('hOverall').textContent, 'All systems operational');
    assert.match(f.q('historyEmpty').textContent, /No analyses recorded yet/);
  } finally { f.controller.dispose(); f.dom.window.close(); }
  const g = fixture();
  try {
    await g.controller.start(); await settle(); await settle();
    const time = g.q('cardTime').textContent, candles = g.q('chart').querySelectorAll('[data-candle]').length;
    g.world.candleError = 'provider timeout';
    g.q('analyze').click(); await settle(); await settle();
    assert.equal(g.q('cardTime').textContent, time, 'only valid data replaces what is shown');
    assert.equal(g.q('chart').querySelectorAll('[data-candle]').length, candles);
    assert.match(g.q('refreshState').textContent, /Latest refresh failed: .*provider timeout.* Showing the previous analysis/);
    assert.equal(g.q('hMarket').textContent, 'Unavailable', 'the failed check is still reported');
  } finally { g.controller.dispose(); g.dom.window.close(); }
});

test('freshness is withdrawn when the shown analysis ages past two candle periods', async () => {
  const f = fixture();
  try {
    await f.controller.start(); await settle(); await settle();
    assert.equal(f.q('cardFreshness').textContent, 'FRESH');
    assert.equal(f.q('cardConfidence').textContent, '72%');
    f.world.hidden = true;             // the clock still ticks, no refresh is requested
    f.advance(3 * 3600e3); f.tick(); await settle();
    assert.equal(f.q('cardFreshness').textContent, 'STALE');
    assert.equal(f.q('cardStatus').textContent, 'DATA UNAVAILABLE');
    assert.equal(f.q('cardConfidence').textContent, 'Unavailable', 'no confidence on stale data');
    assert.equal(f.q('hMarket').textContent, 'Warning');
  } finally { f.controller.dispose(); f.dom.window.close(); }
});

test('polling runs once a minute only while the view is open and the tab is visible', async () => {
  const f = fixture();
  try {
    await f.controller.start(); await settle(); await settle();
    const scans = () => f.calls.filter(c => c[0] === 'scan').length;
    assert.equal(scans(), 1);
    f.advance(30000); f.tick(); await settle();
    assert.equal(scans(), 1);
    f.advance(31000); f.tick(); await settle(); await settle();
    assert.equal(scans(), 2);
    f.controller.stop();
    assert.equal(f.intervals.filter(Boolean).length, 0, 'timer cleared when leaving the Signal Analyzer');
    f.advance(120000); f.tick(); await settle();
    assert.equal(scans(), 2);
  } finally { f.controller.dispose(); f.dom.window.close(); }
  const hidden = fixture({ hidden: true });
  try {
    await hidden.controller.start(); await settle();
    assert.equal(hidden.calls.filter(c => c[0] === 'scan').length, 0, 'no request while the tab is hidden');
  } finally { hidden.controller.dispose(); hidden.dom.window.close(); }
});

/* ---------------- page wiring and read-only guarantees ---------------- */
test('exactly one Signal Analyzer page and nav entry; old tools and ticket paths are gone', () => {
  const html = read('index.html');
  assert.equal((html.match(/id="view-signals"/g) || []).length, 1);
  assert.equal((html.match(/class="nav-item[^"]*" data-view="signals"/g) || []).length, 1);
  for (const legacy of ['sigGrid', 'refreshSigs', 'sigStamp', 'azSymbol', 'azRun', 'azUse', 'azHistBody', 'fxaPair', 'fxaAnalyze', 'mtfMatrixGrid', 'mtfTradeBtn', 'patRun', 'playbook', 'suRun', 'btRun', 'cldLoad', 'azBudget', 'azExposure'])
    assert.ok(!html.includes(`id="${legacy}"`), legacy + ' removed');
  const start = html.indexOf('<section class="view" id="view-signals"');
  const view = html.slice(start, html.indexOf('<!-- ======= SNIPER ALERTS ======= -->', start));
  assert.match(view, /SHELRICKTECK ANALYSIS/); assert.match(view, /Professional Market Intelligence/);
  assert.match(view, /Advanced market analysis and signal detection/);
  /* 21 Dec gates brief: the only "ticket" allowed here is the informational Review Ticket of the signal-gates
     panel (src/signalreviewpanel.js, permanently labelled "not an order"). It has no order-window path. */
  assert.doesNotMatch(view.replace(/Review Ticket|Review ticket \(informational\)/g, ''), /data-goto="trade"|Ticket|data-side|placeOrder|One-Click|1-Click/i);
  assert.match(view, /INFORMATIONAL SIGNAL — NOT AN ORDER OR TRADE AUTHORIZATION\./);
  const buttons = [...view.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map(m => m[1].replace(/<[^>]+>/g, '').trim());
  for (const label of buttons) assert.doesNotMatch(label, /\b(buy|sell|place|execute|submit|close position|modify|order)\b/i, label);
  for (const color of ['#0A0E16', '#10151F', '#141A26', '#1A2130', '#E0B45C', '#2ECC8F', '#F0616D']) assert.ok(html.includes(color), color);
});

test('Signal Analyzer modules have no broker, order, ticket or HTML-injection path', () => {
  for (const file of ['src/signalanalyzer.js', 'src/signalanalyzermodel.js', 'src/signalanalyzermtfmodel.js']) {
    const src = read(file);
    assert.doesNotMatch(src, /from '\.\/(bridge|localmanual|exnessdemoauto|demosniperui|sniperengine|derivws|derivproxy)\.js'/);
    assert.doesNotMatch(src, /innerHTML|insertAdjacentHTML|outerHTML|eval\(|new Function/);
    assert.doesNotMatch(src, /method:\s*'(POST|PUT|PATCH|DELETE)'/);
    assert.doesNotMatch(src, /\/api\/(mt5|deriv|orders?|trade|execute|positions|local-manual)/);
    assert.doesNotMatch(src, /goto\('trade'\)|orderSL|orderTP|placeOrder/);
  }
  assert.doesNotMatch(read('src/signalanalyzermodel.js'), /from '\.\/supervisor\.js'/, 'the single-timeframe read-only model stays independent of trade supervision');
  const main = read('src/main.js');
  const execViews = main.match(/const EXEC_PANEL_VIEWS=new Set\(\[([^\]]+)\]\)/);
  assert.ok(execViews && !execViews[1].includes("'signals'"), 'the global market-execution button has no Signal Analyzer entry path');
  assert.match(main, /if\(view==='signals'\)void signalAnalyzerController\.start\(\); else signalAnalyzerController\.stop\(\);/);
  assert.match(main, /case 'signals': initSignalAnalyzer\(\); break;/);
  for (const gone of ['function azAnalyze', 'function azUseSetup', 'function runForexAnalyst', 'function evaluateAndRenderMtfMatrix', 'function renderSignals', "$('#btRun')", "$('#suRun')", 'runPatternScan', "getElementById('cldLoad')", 'function loadPipelineFlow'])
    assert.ok(!main.includes(gone), gone + ' removed from main.js');
  assert.match(main, /async function scanSignals\(\)\{\n  state\.scanStatus='loading';/, 'the background scan still runs for the Command Centre and alerts');
});
