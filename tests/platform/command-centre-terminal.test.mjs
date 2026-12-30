/*
 * Market Command Centre (src/command/**, React + TypeScript): the watchlist
 * universe, indicator parity with the engine, session clocks across DST, the
 * documented rules (trend, matrix, opportunities, sentiment, risk), honest
 * system health, and the mounted terminal with its network discipline.
 *
 * The TypeScript sources are bundled with esbuild (as Vite does) and imported
 * here, so these tests exercise the exact code that ships in dist/.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';
import { INSTRUMENTS } from '../../server/lib/symbols.js';
import * as SI from '../../server/lib/indicators.js';
import { chartData, buildAnalysis } from '../../src/signalanalyzermodel.js';
import { analyzeTimeframe } from '../../server/lib/analyzer.js';

const root = fileURLToPath(new URL('../../', import.meta.url));

const dom = new JSDOM('<!doctype html><html><head></head><body><section id="view-overview"><div id="root"></div><div id="commandLegacy"><div id="ccBestBlock"><div id="ovBest">best pick</div></div><div id="ccProviderBlock">provider</div><div id="ccPortfolioBlock"><span id="pfBalance">Not connected</span></div></div></section></body></html>', { url: 'https://command.test/', pretendToBeVisual: true });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = false;

const dir = mkdtempSync(join(tmpdir(), 'command-test-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, [
  `export * from ${JSON.stringify(join(root, 'src/command/model.ts'))};`,
  `export * from ${JSON.stringify(join(root, 'src/command/indicators.ts'))};`,
  `export * from ${JSON.stringify(join(root, 'src/command/sessions.ts'))};`,
  `export * from ${JSON.stringify(join(root, 'src/command/universe.ts'))};`,
  `export * from ${JSON.stringify(join(root, 'src/command/health.ts'))};`,
  `export { CommandStore, analysisExpiry, START_DELAY_MS, CYCLE_MS } from ${JSON.stringify(join(root, 'src/command/store.ts'))};`,
  `export { QUICK_NAV } from ${JSON.stringify(join(root, 'src/command/components/Monitors.tsx'))};`,
  `export { mountCommandCentre } from ${JSON.stringify(join(root, 'src/command/mount.tsx'))};`,
  `export { validReading } from ${JSON.stringify(join(root, 'src/scanner/model.ts'))};`
].join('\n'));
const out = join(dir, 'command.mjs');
await build({
  entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')]
});
const C = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

/* ------------------------------------------------------------- fixtures */

const NOW = Date.UTC(2026, 11, 15, 9, 0, 0); /* Tuesday 09:00 UTC = 12:00 EAT, London open */
const H = 3600000;

/** Deterministic candles (seconds) with a gentle wave and drift. */
function candles(n, { base = 1.1, step = 0.0004, sec = 3600, end = Math.floor(NOW / 1000 / 3600) * 3600 - 3600, drift = 0.00005, volume = false } = {}) {
  const out = [];
  let prev = base;
  for (let i = 0; i < n; i++) {
    const t = end - (n - 1 - i) * sec;
    const c = base + drift * i + Math.sin(i / 5) * step * 4;
    const o = prev;
    const h = Math.max(o, c) + step * (1 + (i % 3) * 0.5);
    const l = Math.min(o, c) - step * (1 + (i % 4) * 0.4);
    out.push(volume ? { time: t, open: o, high: h, low: l, close: c, volume: 100 + i } : { time: t, open: o, high: h, low: l, close: c });
    prev = c;
  }
  return out;
}

function analysisFor(symbol, tf, over = {}) {
  const gran = { M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400 }[tf];
  const end = Math.floor(NOW / 1000 / gran) * gran - gran;
  const list = candles(300, { sec: gran, end, drift: over.drift ?? 0.00005 });
  const a = buildAnalysis({ symbol, timeframe: tf, history: { candles: list, source: 'Fixture candles' }, analyze: analyzeTimeframe, nowMs: NOW });
  return { ...a, ...over.patch };
}

const near = (a, b, tol = 1e-9) => (a === null && b === null) || (a !== null && b !== null && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)));

/* ------------------------------------------------------------- universe */

test('the watchlist is the 19 markets of the brief, mapped onto the catalogue; markets without a provider stay listed as such', () => {
  const w = C.buildWatchlist(INSTRUMENTS);
  assert.deepEqual(w.map(i => i.display), ['EURUSD', 'GBPUSD', 'USDJPY', 'GBPJPY', 'AUDUSD', 'USDCAD', 'USDCHF', 'NZDUSD', 'XAUUSD', 'XAGUSD', 'US30', 'NAS100', 'US500', 'GER40', 'UK100', 'USOIL', 'UKOIL', 'BTCUSD', 'ETHUSD']);
  const by = Object.fromEntries(w.map(i => [i.display, i]));
  assert.equal(by.US500.symbol, 'SPX500');
  assert.equal(by.XAUUSD.symbol, 'XAU/USD');
  for (const oil of ['USOIL', 'UKOIL']) {
    assert.equal(by[oil].symbol, null, oil + ' has no provider in this app');
    assert.match(by[oil].unavailableReason, /No price or candle provider/);
  }
  assert.equal(by.EURUSD.publicFeed, true);
  assert.equal(by.US30.publicFeed, false, 'index CFDs have no public feed (Exness MT5 on the PC only)');
  assert.deepEqual(w.map(i => i.category).filter((c, i, a) => a.indexOf(c) === i), ['Forex', 'Metals', 'Indices', 'Commodities', 'Crypto']);
  assert.deepEqual([...C.MATRIX_SYMBOLS], ['XAU/USD', 'EUR/USD', 'GBP/USD', 'NAS100']);
});

/* ------------------------------------------------------------- indicators */

test('indicator series equal the engine formulas on the same candles (EMA, RSI, MACD, Bollinger, ATR)', () => {
  const list = candles(320);
  const closes = list.map(c => c.close);
  for (const p of [20, 50, 200]) {
    const ours = C.emaSeries(closes, p), theirs = SI.emaSeries(closes, p);
    assert.equal(ours.length, closes.length);
    const last = ours[ours.length - 1];
    assert.ok(near(last, Array.isArray(theirs) ? theirs[theirs.length - 1] : theirs, 1e-12), 'EMA' + p);
    assert.ok(near(last, SI.ema(closes, p), 1e-12), 'EMA' + p + ' vs ema()');
  }
  const rsi = C.rsiSeries(closes);
  assert.ok(near(rsi[rsi.length - 1], SI.rsi(closes, 14), 1e-9), 'RSI 14');
  const m = C.macdSeries(closes), sm = SI.macd(closes);
  assert.ok(near(m.line[m.line.length - 1], sm.line ?? sm.macd, 1e-9), 'MACD line');
  assert.ok(near(m.histogram[m.histogram.length - 1], sm.histogram, 1e-9), 'MACD histogram');
  const bb = C.bollingerSeries(closes), sb = SI.bollingerBands(closes, 20, 2);
  assert.ok(near(bb.upper[bb.upper.length - 1], sb.upper, 1e-9) && near(bb.lower[bb.lower.length - 1], sb.lower, 1e-9), 'Bollinger 20/2');
  const atr = C.atrSeries(list.map(c => ({ h: c.high, l: c.low, c: c.close })));
  assert.ok(near(atr[atr.length - 1], SI.atr(list, 14), 1e-9), 'Wilder ATR 14');
});

test('chart bars built here carry the same per-bar values as the analyzer chart (signalanalyzermodel chartData)', () => {
  const list = candles(320);
  const ours = C.barsFromCandles(list, 120), theirs = chartData(list, 120);
  assert.equal(ours.length, 120);
  assert.equal(theirs.length, 120);
  for (const k of ['t', 'o', 'h', 'l', 'c', 'ema20', 'ema50', 'ema200', 'bbUpper', 'bbMid', 'bbLower', 'rsi', 'macd', 'macdSignal', 'macdHist']) {
    for (let i = 0; i < 120; i += 17) assert.ok(near(ours[i][k] ?? null, theirs[i][k] ?? null, 1e-9), k + ' at ' + i);
  }
  assert.equal(ours[0].v, null, 'no volume is invented when the provider sends none');
  assert.equal(C.barsFromCandles(candles(40, { volume: true }), 10)[9].v, 139);
});

test('weekly bars are aggregated from finished daily candles only (Monday 00:00 UTC weeks, the open week dropped)', () => {
  const nowSec = Date.UTC(2026, 11, 16, 12) / 1000; /* Wednesday */
  const days = [];
  for (let d = 0; d < 21; d++) {
    const t = Date.UTC(2026, 10, 30) / 1000 + d * 86400; /* from Monday 30 Nov */
    days.push({ time: t, open: 10 + d, high: 12 + d, low: 9 + d, close: 11 + d });
  }
  const weeks = C.weeklyFromDaily(days.filter(c => c.time < nowSec), nowSec);
  assert.equal(weeks.length, 2, 'the week of 14 Dec is still open and is not drawn');
  assert.deepEqual(weeks[0], { time: Date.UTC(2026, 10, 30) / 1000, open: 10, high: 18, low: 9, close: 17 });
  assert.deepEqual(weeks[1], { time: Date.UTC(2026, 11, 7) / 1000, open: 17, high: 25, low: 16, close: 24 });
});

test('trendline joins the two latest swing lows of a rising series and refuses a falling pair', () => {
  const bars = [];
  for (let i = 0; i < 40; i++) { const c = 100 + i * 0.5 + (i % 8 < 4 ? -(i % 4) : (i % 4) - 3); bars.push({ t: i, o: c, h: c + 1, l: c - 1, c }); }
  const up = C.trendline(bars, 'up');
  assert.ok(up && up.i2 > up.i1 && up.p2 > up.p1);
  const mirror = bars.map(b => ({ ...b, o: 300 - b.o, h: 300 - b.l, l: 300 - b.h, c: 300 - b.c }));
  assert.equal(C.trendline(mirror, 'up'), null);
  assert.ok(C.trendline(mirror, 'down'));
});

/* ------------------------------------------------------------- sessions */

test('session hours follow each city\'s local clock, so DST moves them in EAT', () => {
  const at = (iso) => Date.parse(iso);
  const def = id => C.SESSION_DEFS.find(d => d.id === id);
  /* London winter (GMT): 08:00 local = 11:00 EAT; summer (BST): 08:00 local = 10:00 EAT. */
  const winter = C.sessionState(def('LONDON'), at('2026-12-15T09:00:00Z'));
  assert.equal(winter.status, 'OPEN');
  assert.equal(C.eatClock(winter.window.open), '11:00');
  assert.equal(winter.utcOffset, 'UTC+0');
  const summer = C.sessionState(def('LONDON'), at('2026-07-14T09:00:00Z'));
  assert.equal(C.eatClock(summer.window.open), '10:00');
  assert.equal(summer.utcOffset, 'UTC+1');
  /* New York winter (EST): 08:00 local = 16:00 EAT. */
  const ny = C.sessionState(def('NEW_YORK'), at('2026-12-15T09:00:00Z'));
  assert.equal(ny.status, 'CLOSED');
  assert.equal(C.eatClock(ny.window.open), '16:00');
  assert.equal(ny.countdownMs, 4 * H);
  /* Sydney in December is on AEDT (UTC+11). */
  assert.equal(C.sessionState(def('SYDNEY'), at('2026-12-15T09:00:00Z')).utcOffset, 'UTC+11');
  /* Saturday: the FX week is closed. */
  const sat = C.sessionStates(at('2026-12-19T12:00:00Z'));
  assert.ok(sat.every(s => s.status === 'WEEKEND'));
  assert.match(C.dominantSession(sat), /weekend/i);
  assert.equal(C.dominantSession(C.sessionStates(at('2026-12-15T14:00:00Z'))), 'London / New York overlap');
});

/* ------------------------------------------------------------- rules */

const wl = C.buildWatchlist(INSTRUMENTS);
const inst = d => wl.find(i => i.display === d);
const quote = (price, at = NOW - 5000) => ({ price, bid: null, ask: null, at });
function row(display, { tfs = {}, reading = null, cell = null, price = 1.1, at, loading = false, supported } = {}) {
  return C.buildRow({ inst: inst(display), supported, quote: quote(price, at), tfs, reading, cell, favourite: false, loading, now: NOW });
}
const fake = (trend, direction, over = {}) => ({ status: 'AVAILABLE', symbol: 'X', timeframe: 'H1', trend, direction, biasScore: direction === 'BULLISH' ? 4 : direction === 'BEARISH' ? -4 : 0, rsi: 60, macd: { line: 0, signal: 0, histogram: direction === 'BEARISH' ? -0.1 : 0.1 }, atr: 0.001, price: 1.1, volatility: { label: 'NORMAL', ratio: 1 }, chart: [], ...over });

test('market trend: two agreeing timeframes of D1 / H4 / H1 set it, otherwise sideways; nothing read is unknown', () => {
  assert.equal(C.marketTrend({ D1: fake('UPTREND'), H4: fake('UPTREND'), H1: fake('DOWNTREND') }).trend, 'BULLISH');
  assert.equal(C.marketTrend({ D1: fake('DOWNTREND'), H4: fake('CONSOLIDATION'), H1: fake('DOWNTREND') }).trend, 'BEARISH');
  assert.equal(C.marketTrend({ D1: fake('UPTREND'), H4: fake('DOWNTREND'), H1: fake('CONSOLIDATION') }).trend, 'SIDEWAYS');
  assert.equal(C.marketTrend({}).trend, 'UNKNOWN');
  assert.equal(C.marketTrend({ H1: { status: 'UNAVAILABLE', symbol: 'X', timeframe: 'H1' } }).trend, 'UNKNOWN');
});

test('matrix cell: analyzer trend vs engine vote; opposition is a conflict (amber), consolidation neutral', () => {
  assert.equal(C.matrixCell(fake('UPTREND', 'BULLISH')), 'BULLISH');
  assert.equal(C.matrixCell(fake('UPTREND', 'NEUTRAL')), 'BULLISH');
  assert.equal(C.matrixCell(fake('UPTREND', 'BEARISH')), 'CONFLICT');
  assert.equal(C.matrixCell(fake('DOWNTREND', 'BULLISH')), 'CONFLICT');
  assert.equal(C.matrixCell(fake('DOWNTREND', 'BEARISH')), 'BEARISH');
  assert.equal(C.matrixCell(fake('CONSOLIDATION', 'BULLISH')), 'NEUTRAL');
  assert.equal(C.matrixCell(null, true), 'LOADING');
  assert.equal(C.matrixCell(null), 'UNAVAILABLE');
  assert.equal(C.alignment(['BULLISH', 'BULLISH', 'BEARISH', 'UNAVAILABLE']).label, '2/3 bullish');
});

test('per-instrument data status: LIVE / STALE / UNAVAILABLE / UNSUPPORTED / PROVIDER_ERROR / LOADING from observed facts only', () => {
  const avail = { H1: fake('UPTREND', 'BULLISH') };
  assert.equal(row('EURUSD', { tfs: avail }).dataStatus, 'LIVE', 'fresh tick + usable analysis');
  assert.equal(row('EURUSD', { tfs: avail, at: NOW - 10 * 60000 }).dataStatus, 'STALE', 'usable analysis but no fresh tick');
  assert.equal(row('EURUSD', {}).dataStatus, 'LOADING', 'fresh tick but analyses not read yet is still loading');
  assert.equal(row('EURUSD', { at: NOW - 10 * 60000 }).dataStatus, 'UNAVAILABLE', 'no fresh tick, no analysis, not loading');
  assert.match(row('EURUSD', { at: NOW - 10 * 60000 }).dataDetail, /no verified data/);
  assert.equal(row('EURUSD', { loading: true }).dataStatus, 'LOADING');
  const failed = { H1: { status: 'UNAVAILABLE', symbol: 'EUR/USD', timeframe: 'H1', detail: 'Deriv candles HTTP 503' } };
  const pe = row('EURUSD', { tfs: failed });
  assert.equal(pe.dataStatus, 'PROVIDER_ERROR', 'a failed provider read is named, never blank');
  assert.match(pe.dataDetail, /503/);
  assert.equal(row('USOIL', {}).dataStatus, 'UNSUPPORTED', 'no provider in the catalogue');
  assert.equal(row('US30', { supported: false }).dataStatus, 'UNSUPPORTED', 'no provider on this surface');
  assert.equal(row('EURUSD', { tfs: avail, supported: false }).dataStatus, 'LIVE', 'observed data wins over the surface flag');
});

test('daily change is measured from the previous UTC daily close (H1 candles), not from page load', () => {
  const bars = [];
  for (let t = NOW - 30 * H; t < NOW; t += H) bars.push({ t, o: 1, h: 1.02, l: 0.99, c: t + H <= Date.UTC(2026, 11, 15) ? 1.0 : 1.01 });
  const d = C.dailyFigures(fake('UPTREND', 'BULLISH', { chart: bars }), 1.02, NOW - 1000, NOW);
  assert.equal(d.ref, 1.0);
  assert.ok(Math.abs(d.change - 2) < 1e-9);
  assert.equal(d.high, 1.02);
  assert.equal(C.dailyFigures(null, 1.02, NOW, NOW).change, null, 'no H1 candles, no change figure');
});

const goodReading = (over = {}) => C.validReading({ symbol: 'EUR/USD', signal: 'BUY', bias: 'bullish', confidence: 72, entry: 1.1, stop_loss: 1.098, tp1: 1.103, tp2: 1.105, votes: '1m +3 BUY · 5m +3 BUY · 1h +2 BUY', data_source: 'Fixture', tf: 'MTF 1m/5m/1h', ts: NOW - 60000, ...over }, over.symbol || 'EUR/USD');
const buyCell = { kind: 'buy', text: 'BUY', title: 'Engine BUY' };

test('opportunities: only a current, complete, correctly-placed reading with RR ≥ 1 outside a news window is listed', () => {
  const ok = C.opportunities([{ row: row('EURUSD', { reading: goodReading(), cell: buyCell }), expiresAt: NOW + 10 * 60000, setupScore: 81, newsAside: false }], NOW);
  assert.equal(ok.list.length, 1);
  const o = ok.list[0];
  assert.equal(o.side, 'BUY');
  assert.ok(Math.abs(o.rr - 1.5) < 1e-9);
  assert.ok(Math.abs(o.entryLow - 1.0998) < 1e-9 && Math.abs(o.entryHigh - 1.1002) < 1e-9, 'entry zone = entry ± 10% of the stop distance');
  assert.equal(o.ageMs, 60000);
  assert.match(o.justification, /Engine multi-timeframe vote/);
  const cases = [
    [{ reading: goodReading(), cell: { kind: 'stale', text: 'STALE', title: '' } }, {}, /stale/],
    [{ reading: goodReading({ stop_loss: 1.101 }), cell: buyCell }, {}, /wrong side/],
    [{ reading: goodReading({ tp1: 1.101 }), cell: buyCell }, {}, /reward-to-risk/],
    [{ reading: goodReading({ ts: NOW - 20 * 60000 }), cell: buyCell }, {}, /older than 15 minutes/],
    [{ reading: goodReading({ ts: NOW + 5 * 60000 }), cell: buyCell }, {}, /future/],
    [{ reading: goodReading(), cell: buyCell }, { expiresAt: NOW - 1 }, /lease expired/],
    [{ reading: goodReading(), cell: buyCell }, { newsAside: true }, /news window/],
    [{ reading: goodReading({ tp1: undefined }), cell: buyCell }, {}, /incomplete/]
  ];
  for (const [r, extra, why] of cases) {
    const res = C.opportunities([{ row: row('EURUSD', r), expiresAt: null, setupScore: null, newsAside: false, ...extra }], NOW);
    assert.equal(res.list.length, 0, String(why));
    assert.match(res.excluded[0].reason, why);
  }
  const wait = C.opportunities([{ row: row('EURUSD', { reading: goodReading({ signal: 'WAIT' }), cell: { kind: 'wait', text: 'WAIT', title: '' } }), expiresAt: null, setupScore: null, newsAside: false }], NOW);
  assert.equal(wait.directional, 0, 'a WAIT reading is not a directional reading');
});

test('sentiment is the share of D1 / H4 / H1 cells per group, labelled as calculated technical sentiment', () => {
  const rows = [
    row('EURUSD', { tfs: { D1: fake('UPTREND', 'BULLISH'), H4: fake('UPTREND', 'BULLISH'), H1: fake('DOWNTREND', 'BEARISH') } }),
    row('GBPUSD', { tfs: { D1: fake('UPTREND', 'BULLISH'), H4: fake('CONSOLIDATION', 'NEUTRAL'), H1: fake('UPTREND', 'BULLISH') } })
  ];
  const s = C.sentiment('FOREX', rows);
  assert.equal(s.cells, 6);
  assert.equal(s.bullishPct, 67);
  assert.equal(s.bearishPct, 17);
  assert.equal(s.neutralPct, 16);
  assert.equal(s.dominant, 'BULLISH');
  assert.equal(C.sentiment('GOLD', rows).dominant, 'UNKNOWN', 'no reading, no sentiment');
});

test('risk class follows the documented points and bands; too few analyses is INSUFFICIENT DATA', () => {
  const sessions = C.sessionStates(NOW);
  const cal = (entries) => ({ entries, source: 'Fixture', fetchedAt: NOW, error: '' });
  assert.equal(C.riskAssessment([row('EURUSD')], cal([]), sessions, NOW).cls, 'INSUFFICIENT DATA');
  const read = (d) => row(d, { tfs: { H1: fake('UPTREND', 'BULLISH', { chart: [{ t: NOW - H, o: 1.1, h: 1.1005, l: 1.0995, c: 1.1 }] }), D1: fake('UPTREND', 'BULLISH') } });
  const rows = ['EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'XAUUSD', 'BTCUSD'].map(read);
  const calm = C.riskAssessment(rows, cal([]), sessions, NOW);
  assert.equal(calm.factors.find(f => f.id === 'event').points, 0);
  assert.equal(calm.factors.find(f => f.id === 'liquidity').points, 0, 'London is open');
  const quality = calm.factors.find(f => f.id === 'quality').points;
  assert.equal(calm.cls, quality >= 2 ? 'MODERATE RISK' : 'LOW RISK');
  const aside = C.riskAssessment(rows, cal([{ event: 'Rate decision', country: 'USD', impact: 'High', forecast: '', previous: '', t: NOW + 10 * 60000 }]), sessions, NOW);
  assert.equal(aside.factors.find(f => f.id === 'event').points, 3);
  assert.ok(aside.points >= 3);
  assert.notEqual(aside.cls, 'LOW RISK');
  assert.equal(C.riskAssessment(rows, cal(null), sessions, NOW).factors.find(f => f.id === 'event').value, 'Calendar not loaded — proximity unknown');
});

/* ------------------------------------------------------------- health */

const baseHealth = (over = {}) => ({
  now: NOW, hosted: false, buildId: null, frontendErrors: [], api: C.EMPTY_PROBE, sniper: C.EMPTY_PROBE,
  feed: { status: 'live', detail: '', lastTickAt: NOW - 2000 }, analyses: { lastOkAt: NOW - 1000, ok: 10, failed: 0, lastError: '', source: 'Fixture' },
  scan: { busy: false, lastAt: NOW - 30000, failed: false }, broker: { hosted: false, transport: 'DISCONNECTED', broker: 'DISCONNECTED', mode: null, snapshotAt: null, execution: 'UNAVAILABLE', releaseCode: 'ANALYSIS_ONLY' },
  brief: { at: NOW, h1: 10 }, ...over
});

test('system health never claims a connection it did not observe; analysis and execution are separate', () => {
  const local = C.buildHealth(baseHealth());
  const by = Object.fromEntries(local.map(i => [i.id, i]));
  assert.equal(by.websocket.state, 'OPERATIONAL');
  assert.equal(by.api.state, 'CHECKING', 'no probe yet');
  assert.equal(by.exness.state, 'OFFLINE');
  assert.equal(by.mt5.state, 'OFFLINE');
  assert.equal(by.execution.state, 'DISABLED');
  assert.equal(by.exness.group, 'execution');
  assert.equal(by.signals.group, 'analysis');
  const failedApi = C.recordProbe(C.EMPTY_PROBE, { ok: false, status: 503, body: { error: 'DURABLE_SCANNER_UNAVAILABLE' }, ms: 12, error: 'DURABLE_SCANNER_UNAVAILABLE' }, NOW);
  const down = Object.fromEntries(C.buildHealth(baseHealth({ api: failedApi, sniper: failedApi })).map(i => [i.id, i]));
  assert.equal(down.api.state, 'DOWN');
  assert.equal(down.api.latencyMs, 12);
  assert.equal(down.sniper.state, 'DOWN');
  assert.match(down.database.lastError, /DURABLE_SCANNER_UNAVAILABLE/);
  const hosted = Object.fromEntries(C.buildHealth(baseHealth({ hosted: true, broker: { ...baseHealth().broker, hosted: true, transport: 'UNAVAILABLE', broker: 'UNAVAILABLE' } })).map(i => [i.id, i]));
  for (const id of ['exness', 'mt5', 'database', 'sniper']) assert.equal(hosted[id].state, 'NOT_AVAILABLE', id + ' on the website');
  const stale = Object.fromEntries(C.buildHealth(baseHealth({ feed: { status: 'live', detail: '', lastTickAt: NOW - 90000 } })).map(i => [i.id, i]));
  assert.equal(stale.websocket.state, 'DEGRADED', 'an open socket without ticks is not operational');
  const verified = Object.fromEntries(C.buildHealth(baseHealth({ broker: { ...baseHealth().broker, transport: 'CONNECTED', broker: 'CONNECTED', mode: 'demo', snapshotAt: NOW / 1000 } })).map(i => [i.id, i]));
  assert.equal(verified.exness.state, 'OPERATIONAL');
  assert.match(verified.exness.detail, /DEMO/);
});

test('quick navigation targets only views and sections that exist', () => {
  const main = readFileSync(join(root, 'src/main.js'), 'utf8');
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  const meta = main.slice(main.indexOf('const VIEW_META={'), main.indexOf('};', main.indexOf('const VIEW_META={')));
  assert.equal(C.QUICK_NAV.length, 11);
  for (const n of C.QUICK_NAV) {
    assert.match(meta, new RegExp('\\n\\s*' + n.view + ':\\['), n.label + ' → ' + n.view);
    assert.ok(html.includes('id="view-' + n.view + '"'), n.view + ' view exists');
    if (n.section) assert.ok(html.includes('id="' + n.section + '"'), n.section + ' exists');
  }
});

/* ------------------------------------------------------------- mounted terminal */

function makeDeps(over = {}) {
  let now = NOW;
  const timers = [];
  const calls = { analyze: [], probe: [], daily: 0, scan: 0, news: 0, calendar: 0 };
  const readings = {};
  const cells = {};
  let scan = { busy: false, lastAt: 0, failed: false };
  const deps = {
    instruments: INSTRUMENTS,
    quote: (s) => (INSTRUMENTS.find(i => i.s === s)?.deriv ? { price: s === 'XAU/USD' ? 2650.5 : 1.1, bid: null, ask: null, at: now - 3000 } : { price: null, bid: null, ask: null, at: 0 }),
    reading: (s) => readings[s] ?? null,
    signalCell: (s) => cells[s] ?? null,
    scanState: () => scan,
    scanNow: () => { calls.scan++; },
    canAnalyze: (s) => !!INSTRUMENTS.find(i => i.s === s)?.deriv,
    analyze: (s, tf) => { calls.analyze.push(s + '|' + tf); return Promise.resolve({ ...analysisFor(s, tf), symbol: s }); },
    dailyCandles: () => { calls.daily++; return Promise.resolve({ candles: candles(400, { sec: 86400, end: Math.floor(NOW / 86400000) * 86400 - 86400 }), source: 'Fixture daily' }); },
    lease: () => ({ expiresAt: now + 10 * 60000 }),
    setupScore: () => null,
    calendar: () => ({ entries: [], source: 'Fixture calendar', fetchedAt: NOW, error: '' }),
    loadCalendar: () => { calls.calendar++; },
    news: () => ({ items: null, error: '' }),
    loadNews: () => { calls.news++; },
    headlineMarkets: () => [],
    feed: () => ({ status: 'live', detail: '', lastTickAt: now - 2000 }),
    broker: () => ({ hosted: false, transport: 'DISCONNECTED', broker: 'DISCONNECTED', mode: null, snapshotAt: null, execution: 'UNAVAILABLE', releaseCode: 'ANALYSIS_ONLY' }),
    probe: (p) => { calls.probe.push(p); return Promise.resolve({ ok: true, status: 200, body: { ok: true, runtime: 'local', engines: {} }, ms: 7, error: '' }); },
    hosted: () => false,
    buildId: () => null,
    pinned: () => false,
    togglePin: () => {},
    openSignalAnalyzer: (s) => { calls.opened = s; },
    storage: null,
    now: () => now,
    setTimeout: (fn, ms) => { const t = { fn, at: now + ms, done: false }; timers.push(t); return t; },
    clearTimeout: (t) => { if (t) t.done = true; },
    ...over
  };
  const run = (ms) => { now += ms; for (const t of timers.filter(t => !t.done && t.at <= now)) { t.done = true; t.fn(); } };
  return { deps, calls, readings, cells, run, setScan: (s) => { scan = s; }, timers };
}
const settle = () => new Promise(r => setTimeout(r, 30));

test('the mounted Command Centre renders every section from the deps, and its network follows the scan and the view', async () => {
  const host = document.getElementById('root');
  const f = makeDeps();
  const cc = C.mountCommandCentre(host, f.deps);
  try {
    const q = (s) => host.querySelector(s);
    const qa = (s) => [...host.querySelectorAll(s)];
    assert.equal(q('#commandTitle').textContent, 'MARKET COMMAND CENTRE');
    assert.match(host.textContent, /Global Market Intelligence \| AI Analysis \| Real-Time Monitoring/);
    assert.equal(qa('#mccWatch tbody tr[data-symbol]').length, 19);
    assert.match(q('tr[data-symbol="USOIL"]').textContent, /No price or candle provider/);
    assert.equal(document.getElementById('commandLegacy').hidden, true, 'the static blocks were adopted');
    assert.ok(host.contains(document.getElementById('ovBest')) && host.contains(document.getElementById('pfBalance')));
    for (const id of ['mccBrief', 'mccOpps', 'mccSentiment', 'mccMatrix', 'mccRisk', 'mccCalendar', 'mccSessions', 'mccHealth', 'mccNav']) assert.ok(q('#' + id), id);
    assert.equal(qa('.mcc-senti').length, 6);
    assert.equal(qa('.mcc-session').length, 4);
    assert.equal(qa('.mcc-nav-link[data-goto]').length, 11);
    assert.equal([...host.querySelectorAll('button')].some(b => /new order|place order|execute/i.test(b.textContent)), false, 'no order control');

    /* Not shown yet: nothing is requested. */
    assert.equal(f.calls.analyze.length + f.calls.probe.length, 0);
    cc.start();
    f.run(C.START_DELAY_MS - 1);
    assert.equal(f.calls.probe.length, 0, 'passing through the page opens nothing');
    f.run(1);
    await settle();
    assert.deepEqual(f.calls.probe.sort(), ['/api/health', '/api/market/instruments', '/api/market/providers', '/api/operating-mode/status', '/api/platform/status', '/api/sniper/signals/status', '/build.json']);
    assert.equal(f.calls.analyze.length, 0, 'timeframe analyses wait for the first engine scan');
    assert.equal(f.calls.news, 0, 'headlines wait until their panel is on screen');
    assert.ok(q('#mccOpps .mcc-skel'), 'opportunities wait for the first scan instead of saying there are none');

    /* The first scan completes with one valid BUY reading on EUR/USD. */
    f.readings['EUR/USD'] = { symbol: 'EUR/USD', signal: 'BUY', bias: 'bullish', confidence: 72, entry: 1.1, stop_loss: 1.098, tp1: 1.103, tp2: 1.105, votes: '1m +3 BUY', data_source: 'Fixture', tf: 'MTF', ts: NOW };
    f.cells['EUR/USD'] = buyCell;
    for (const s of ['GBP/USD', 'XAU/USD']) { f.readings[s] = { symbol: s, signal: 'WAIT', ts: NOW }; f.cells[s] = { kind: 'wait', text: 'WAIT', title: '' }; }
    f.setScan({ busy: false, lastAt: NOW + 2000, failed: false });
    cc.refresh();
    for (let i = 0; i < 40 && f.calls.analyze.length < 50; i++) await settle();
    const asked = new Set(f.calls.analyze);
    assert.equal(asked.size, f.calls.analyze.length, 'no series is requested twice');
    assert.ok(!f.calls.analyze.some(k => /^(US30|NAS100|SPX500|GER40|UK100)\|/.test(k)), 'no candle request for markets without a provider here');
    assert.ok(!f.calls.analyze.some(k => /\|(M30|M15|M5)$/.test(k) && !/^(XAU\/USD|EUR\/USD|GBP\/USD)\|/.test(k)), 'lower timeframes only for the matrix markets');
    for (let i = 0; i < 60; i++) await settle();
    const eur = q('tr[data-symbol="EURUSD"]');
    assert.match(eur.querySelector('.c-sig').textContent, /BUY/);
    assert.match(eur.querySelector('.c-rsi').textContent, /\d/);
    assert.notEqual(eur.querySelector('.c-trend').textContent, '…');
    assert.equal(eur.querySelector('.c-bid').textContent, '—', 'no bid is invented from a single-price feed');
    const opp = q('[data-opportunity="EURUSD"]');
    assert.ok(opp, 'the valid reading is a top opportunity');
    assert.match(opp.textContent, /1 : 1\.50/);
    assert.match(opp.textContent, /VIEW ANALYSIS/);
    opp.querySelector('.mcc-btn.primary').click();
    assert.equal(f.calls.opened, 'EUR/USD');
    assert.ok(qa('#mccMatrix .mcc-cell.bull, #mccMatrix .mcc-cell.bear, #mccMatrix .mcc-cell.neutral, #mccMatrix .mcc-cell.conflict').length >= 6, 'matrix cells are drawn');
    q('#mccMatrix .mcc-link')?.click();
    await settle();
    assert.match(q('#mccMatrix').textContent, /EMA 20\/50 strategy/);
    assert.match(q('[data-risk-class]').textContent, /RISK|CONDITIONS/);
    assert.ok(q('#mccChart svg'), 'the chart is drawn');
    assert.ok(q('#mccChart svg [data-level="BUY entry"]') || q('#mccChart').textContent.includes('XAUUSD'), 'entry levels follow the selected market');
    assert.equal(q('[data-health="api"]').dataset.state, 'OPERATIONAL');
    assert.equal(q('[data-health="exness"]').dataset.state, 'OFFLINE');

    /* W1 is built from daily candles, once. */
    cc.store().setChartTf('W1');
    for (let i = 0; i < 20; i++) await settle();
    assert.equal(f.calls.daily, 1);
    assert.match(q('#mccChart').textContent, /weekly bars built from D1 candles/);

    /* Leaving the page stops the cycle. */
    cc.stop();
    const pending = f.timers.filter(t => !t.done).length;
    assert.equal(pending, 0, 'no timer left behind');
  } finally {
    cc.dispose();
  }
  assert.equal(document.getElementById('commandLegacy').hidden, false, 'dispose returns the adopted blocks');
});

test('a hosted (cloud) page never probes the PC-only signal service', async () => {
  const host = document.getElementById('root');
  const f = makeDeps({ hosted: () => true });
  const cc = C.mountCommandCentre(host, f.deps);
  try {
    cc.start();
    f.run(C.START_DELAY_MS);
    await settle();
    assert.deepEqual(f.calls.probe, ['/api/health', '/api/platform/status', '/build.json', '/api/market/providers', '/api/market/instruments']);
    assert.equal(host.querySelector('[data-health="sniper"]').dataset.state, 'NOT_AVAILABLE');
  } finally { cc.dispose(); }
});

test('analysis cache lives until the next candle of its timeframe closes', () => {
  assert.equal(C.analysisExpiry('H1', NOW + 50 * 60000), NOW + H + 20000);
  assert.equal(C.analysisExpiry('H1', NOW + 10 * 60000), NOW + 25 * 60000, 'never longer than 15 minutes');
  assert.equal(C.analysisExpiry('M5', NOW + 1000), NOW + 300000 + 20000);
  assert.equal(C.analysisExpiry('D1', NOW), NOW + 15 * 60000, 'capped at 15 minutes');
});
