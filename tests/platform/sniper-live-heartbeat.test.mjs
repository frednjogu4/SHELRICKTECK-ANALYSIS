/*
 * Sniper Desk automatic 5-second heartbeat, live signal classification, alert dedupe and UI.
 *
 * Covers the owner's acceptance criteria on real source (bundled with esbuild as Vite does):
 *   - 5-second refresh without manual clicking; single timer, single-flight, no duplicate scans;
 *   - market data freshness (LIVE / DELAYED / STALE / CONNECTION LOST), never cached-as-live;
 *   - BUY / SELL / WAIT / STRONG / INVALIDATED / EXPIRED derived from measurable evidence only;
 *   - stale data cannot produce an executable signal; failed symbols do not stop other instruments;
 *   - scanner recovers after temporary connection failure; alerts fire once per event;
 *   - multiple independent signals ranked; duplicate setups prevented;
 *   - compact four-section live terminal wires manual execution to the existing DEMO review,
 *     and STOP ALL blocks scan and execution.
 *
 * No broker is contacted; quotes and analysis are deterministic in-test fakes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const NOW = Date.UTC(2026, 11, 24, 10, 0, 0);

const html = `<!doctype html><html><head></head><body>
<section id="root" data-se-root data-lc-root>
  <div class="lc-bar"><i data-lc="dot"></i><span data-lc="heartbeat"></span><span data-lc="freshness"></span><span data-lc="connection"></span><span data-lc="lastUpdate"></span></div>
  <section data-lc-sec="overview">
    <b data-lc="broker"></b><b data-lc="mode"></b><b data-lc="balance"></b><b data-lc="equity"></b>
    <b data-lc="freeMargin"></b><b data-lc="floating"></b><b data-lc="positions"></b><b data-lc="spread"></b>
    <b data-lc="dataFreshness"></b><b data-lc="lastUpdateFull"></b><b data-lc="brokerHealth"></b><b data-lc="heartbeatAge"></b>
  </section>
  <section data-lc-sec="signals"><div data-lc="counts"></div><table><tbody data-lc="signalRows"></tbody></table><div data-lc="signalDetail"></div></section>
  <section data-lc-sec="scanner"><select data-lc="tf"></select><input data-lc="search"><input data-lc="maxSpread"><table><tbody data-lc="marketRows"></tbody></table><div data-lc="scannerDiag"></div></section>
  <section data-lc-sec="execution"><span data-lc="execMode"></span>
    <button data-lc-act="manualBuy">MANUAL BUY</button><button data-lc-act="manualSell">MANUAL SELL</button>
    <button data-lc-act="openOrders">Order review</button><button data-lc-act="stopAll">STOP ALL</button>
    <div data-lc="execFacts"></div><div data-lc="execNote"></div>
  </section>
  <div class="lc-alerts"><input type="checkbox" data-lc="sound"><input type="checkbox" data-lc="desktop"><button data-lc-act="enableDesktop"></button><ul data-lc="alertFeed"></ul></div>
</section><section id="scan"></section></body></html>`;
const dom = new JSDOM(html, { url: 'http://127.0.0.1:8788/app', pretendToBeVisual: true });
Object.defineProperty(dom.window.document, 'hidden', { value: false, configurable: true });
Object.defineProperty(dom.window.document, 'visibilityState', { value: 'visible', configurable: true });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'HTMLSelectElement', 'Element', 'Node', 'Event', 'MouseEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
const dir = mkdtempSync(join(tmpdir(), 'sniper-live-test-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, [
  `export * from ${JSON.stringify(join(root, 'src/sniperdesk/live.ts'))};`,
  `export { mountSniperScanner } from ${JSON.stringify(join(root, 'src/sniperdesk/scanner.ts'))};`,
  `export { mountSniperLiveCentre } from ${JSON.stringify(join(root, 'src/sniperdesk/livecentre.ts'))};`,
  `export { decide, planTfs } from ${JSON.stringify(join(root, 'src/sniperdesk/decision.ts'))};`,
  `export { evidenceFrom, buildSignal, houseReadingFrom } from ${JSON.stringify(join(root, 'src/sniperdesk/engine.ts'))};`,
  `export { buildAnalysis, SA_TIMEFRAMES } from ${JSON.stringify(join(root, 'src/signalanalyzermodel.js'))};`,
  `export { analyzeTimeframe } from ${JSON.stringify(join(root, 'server/lib/analyzer.js'))};`
].join('\n'));
const out = join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const sec = ms => Math.floor(ms / 1000);
const decision = (over = {}) => ({
  symbol: 'XAU/USD', tf: 'M15', engine: 'sniper-tf-models-v1', direction: 'BUY', score: 76, confidence: 74,
  dataQuality: 'FULL', essentialMissing: null, models: [], structure: { bias: 'BULLISH', detail: 'BOS bullish 2 bars ago', swingLows: [], swingHighs: [] },
  context: [{ tf: 'M5', role: 'timing', status: 'AVAILABLE', vote: 'BULLISH', agrees: true, detail: 'uptrend' },
    { tf: 'H1', role: 'context', status: 'AVAILABLE', vote: 'BULLISH', agrees: true, detail: 'uptrend' },
    { tf: 'H4', role: 'context', status: 'AVAILABLE', vote: 'BULLISH', agrees: true, detail: 'uptrend' }],
  supporting: ['M5 entry timing agrees (uptrend).', 'H1 broader context agrees (uptrend).', 'H4 broader context agrees (uptrend).', 'EMA 20/50/200 + RSI 14 bullish: Price > EMA20 > EMA50, with EMA 200 · RSI 58 confirms.'],
  conflicting: [], limitations: [], reasons: [], entry: 2400, entrySource: 'BROKER_QUOTE', sl: 2390, tp: 2420, tp2: 2435, rr: 2, minRR: 2, atr: 4, price: 2400,
  at: NOW - 60_000, expiresAt: NOW + 14 * 60_000, fresh: true, house: null, gates: { actionable: true }, ...over
});
const quote = (over = {}) => ({ bid: 2400, ask: 2400.2, point: 0.01, digits: 2, time_msc: NOW - 1000, ...over });
const view = (display, over = {}) => {
  const d = decision({ symbol: display.slice(0, 3) + '/' + display.slice(3), ...(over.decision ?? {}) });
  return { display, symbol: d.symbol, category: 'BUY', side: 'BUY', executable: true, decision: d, price: 2400.2, entry: d.entry, sl: d.sl, tp1: d.tp, tp2: d.tp2,
    rr: d.rr, confidence: d.confidence, timeframe: d.tf, mtf: 'M5 ▲ H1 ▲ H4 ▲', spreadPoints: 20, quoteFreshness: 'LIVE',
    signalAt: d.at, expiresAt: d.expiresAt, ageMs: 60_000, reasons: d.supporting, rejectReasons: [], setupKey: M.setupKey(d, display), ...over };
};
const sellView = (display, over = {}) => view(display, {
  category: 'SELL', side: 'SELL', confidence: 76, price: 2399.5, entry: 2400,
  decision: decision({ direction: 'SELL', score: -76, confidence: 76, entry: 2400, sl: 2410, tp: 2380, tp2: 2365, structure: { bias: 'BEARISH', detail: 'BOS bearish' } }),
  ...over
});
const settle = async (n = 5) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 0)); };

/* ------------------------------------------------------------------ pure core */
test('L1 quote freshness and spread come only from a valid broker quote', () => {
  const live = M.quoteFrom(quote(), 'XAUUSD', NOW);
  assert.equal(live.freshness, 'LIVE');
  assert.equal(live.spread, 0.2);
  assert.equal(live.spreadPoints, 20);
  assert.equal(M.quoteFrom(quote({ time_msc: NOW - 30_000 }), 'XAUUSD', NOW).freshness, 'DELAYED');
  assert.equal(M.quoteFrom(quote({ time_msc: NOW - 600_000 }), 'XAUUSD', NOW).freshness, 'STALE');
  assert.equal(M.quoteFrom(quote({ time_msc: NOW + 60_000 }), 'XAUUSD', NOW).freshness, 'STALE');
  assert.equal(M.quoteFrom(quote({ bid: 2401, ask: 2400 }), 'XAUUSD', NOW).freshness, 'UNAVAILABLE');
  assert.equal(M.quoteFrom({}, 'XAUUSD', NOW).freshness, 'UNAVAILABLE');
  const batch = M.quoteBatchFrom({ quotes: [{ requested_symbol: 'XAU/USD', ...quote() }, { requested_symbol: 'EUR/USD', bid: 1.1, ask: 1.1001, point: 0.0001, time_msc: NOW - 1000 }] }, ['XAUUSD', 'EURUSD'], NOW);
  assert.equal(batch.get('XAUUSD')?.freshness, 'LIVE');
  assert.equal(batch.get('EURUSD')?.spreadPoints, 1);
});

test('L1b batched bridge quotes map Exness suffixed symbols and report unresolved instruments', () => {
  const parsed = M.quoteBatchFrom({
    quotes: [{ symbol: 'XAUUSDm', requested_symbol: 'XAUUSDm', bid: 2400, ask: 2400.2, point: 0.01, time_msc: NOW - 1000 }],
    unresolved: [{ requested: 'EURUSDm', message: 'No current tick for MT5 symbol EURUSDm' }]
  }, ['XAUUSD', 'EURUSD'], NOW, ['XAUUSDm', 'EURUSDm']);
  assert.equal(parsed.get('XAUUSD')?.freshness, 'LIVE');
  assert.equal(parsed.get('XAUUSD')?.spreadPoints, 20);
  assert.equal(parsed.get('EURUSD')?.freshness, 'UNAVAILABLE');
  assert.match(parsed.get('EURUSD')?.error ?? '', /No current tick/);
});

test('L2 STRONG / BUY / SELL / WAIT / INVALIDATED / EXPIRED come from measurable evidence', () => {
  const q = M.quoteFrom(quote(), 'XAUUSD', NOW);
  assert.equal(M.signalCategory(decision(), { now: NOW, quote: q }).category, 'STRONG_BUY');
  assert.equal(M.signalCategory(decision({ confidence: 58 }), { now: NOW, quote: q }).category, 'BUY');
  assert.equal(M.signalCategory(decision({ direction: 'SELL', score: -76, confidence: 76, entry: 2400, sl: 2410, tp: 2380, tp2: 2365 }), { now: NOW, quote: M.quoteFrom(quote({ bid: 2400, ask: 2400.2 }), 'XAUUSD', NOW) }).category, 'STRONG_SELL');
  assert.equal(M.signalCategory(decision(), { now: NOW, quote: M.quoteFrom(quote({ time_msc: NOW - 30_000 }), 'XAUUSD', NOW) }).executable, false, 'delayed quote cannot produce an executable signal');
  assert.equal(M.signalCategory(decision(), { now: NOW, quote: q, maxSpreadPoints: 10 }).executable, false, 'spread over limit blocks execution');
  assert.equal(M.signalCategory(decision(), { now: NOW, quote: q, stopped: true }).executable, false, 'STOP ALL blocks execution');
  assert.equal(M.signalCategory(decision(), { now: NOW, quote: q, minRR: 3 }).executable, false, 'below minimum R:R blocks execution');
  const invalid = M.signalCategory(decision({ sl: 2401 }), { now: NOW, quote: q });
  assert.equal(invalid.category, 'INVALIDATED');
  assert.equal(invalid.executable, false);
  assert.match(invalid.rejectReasons[0], /price observation, not a broker fill/);
  assert.equal(M.signalCategory(decision({ fresh: false }), { now: NOW, quote: q }).category, 'EXPIRED');
  assert.equal(M.signalCategory(decision(), { now: NOW + 15 * 60_000, quote: q }).category, 'EXPIRED');
  assert.equal(M.signalCategory(decision({ direction: 'WAIT', reasons: ['No valid setup.'] }), { now: NOW, quote: q }).category, 'WAIT');
  // Missing essential data is its own outcome: not WAIT (data exists, no setup) and not EXPIRED (no signal ever existed).
  const unav = M.signalCategory(decision({ direction: 'WAIT', essentialMissing: 'M15 data unavailable: no candles returned.', dataQuality: 'INSUFFICIENT', reasons: ['M15 data unavailable: no candles returned.'], fresh: false, entry: null, sl: null, tp: null }), { now: NOW, quote: q });
  assert.equal(unav.category, 'UNAVAILABLE', 'essential data missing -> DATA UNAVAILABLE');
  assert.equal(unav.side, null); assert.equal(unav.executable, false);
  assert.match(unav.rejectReasons[0], /M15 data unavailable/);
  assert.equal(M.signalCategory(null, { now: NOW, quote: q }).category, 'UNAVAILABLE', 'no analysis returned -> DATA UNAVAILABLE, not WAIT');
});

test('L3 duplicate setups are prevented and independent instruments rank by quality', () => {
  const a = view('XAUUSD'), dup = view('XAUUSD');
  const b = view('EURUSD', { category: 'STRONG_BUY', side: 'BUY', confidence: 88, price: 2400.2, decision: decision({ confidence: 88 }) });
  const c = view('GBPUSD', { category: 'WAIT', side: 'WAIT', executable: false, confidence: 30 });
  const ranked = M.rankLiveSignals([c, a, dup, b]);
  assert.equal(ranked.length, 3, 'same instrument/direction/timeframe/setup appears once');
  assert.deepEqual(ranked.map(x => x.display), ['EURUSD', 'XAUUSD', 'GBPUSD']);
  const sell = view('USDJPY', { category: 'STRONG_SELL', side: 'SELL', confidence: 95, decision: decision({ direction: 'SELL', confidence: 95 }) });
  assert.equal(M.rankLiveSignals([sell, c])[0].display, 'USDJPY', 'BUY/SELL categories rank before WAIT');
});

test('L4 alertDiff fires each signal, price, disconnection and rejection event once', () => {
  const prev = new Map();
  const first = M.alertDiff({ previous: prev, current: [view('XAUUSD'), sellView('EURUSD')], now: NOW, connectionLost: true });
  assert.deepEqual(first.map(x => x.kind).sort(), ['BROKER_DISCONNECTED', 'NEW_BUY', 'NEW_SELL']);
  const map = new Map([view('XAUUSD'), sellView('EURUSD')].map(v => [v.display, v]));
  const seen = new Set(first.map(x => x.key));
  const repeat = M.alertDiff({ previous: map, current: [view('XAUUSD'), sellView('EURUSD')], now: NOW + 5000, connectionLost: true, seenKeys: seen });
  assert.equal(repeat.length, 0, 'no repeated alert for the same setup event');
  const tp = M.alertDiff({ previous: map, current: [view('XAUUSD', { price: 2421 }), view('EURUSD', { price: 2399 })], now: NOW + 5000, seenKeys: seen });
  assert.ok(tp.some(x => x.kind === 'TP1_REACHED' && x.display === 'XAUUSD'), 'TP1 observation emitted');
  for (const x of tp) seen.add(x.key);
  const repeatTp = M.alertDiff({ previous: map, current: [view('XAUUSD', { price: 2421 })], now: NOW + 10_000, seenKeys: seen });
  assert.equal(repeatTp.filter(x => x.kind === 'TP1_REACHED').length, 0, 'TP1 alert does not repeat every heartbeat');
  const invalidated = M.alertDiff({ previous: map, current: [view('XAUUSD', { category: 'INVALIDATED', side: null, executable: false, price: 2389 })], now: NOW + 5000, seenKeys: seen });
  assert.ok(invalidated.some(x => x.kind === 'INVALIDATED'), 'invalidation emitted');
  const expired = M.alertDiff({ previous: map, current: [view('EURUSD', { category: 'EXPIRED', side: null, executable: false })], now: NOW + 5000, seenKeys: seen });
  assert.ok(expired.some(x => x.kind === 'EXPIRED'), 'expiry emitted');
  const rej = M.alertDiff({ previous: map, current: [], now: NOW, rejection: { display: 'XAUUSD', detail: 'SPREAD_ABOVE_LIMIT' } });
  assert.equal(rej.filter(x => x.kind === 'EXECUTION_REJECTION').length, 1);
});

test('L5 scanDue is single-flight, backoff-aware and never storms on current readings', () => {
  const base = { now: NOW + 30_000, lastScanAt: NOW, inFlight: false, reviewOpen: false, stopped: false, selected: 5, minMs: 15_000 };
  assert.equal(M.scanDue({ ...base, expired: 0, failed: 0, stale: 0 }).run, false, 'current readings need no rescan');
  assert.equal(M.scanDue({ ...base, expired: 1, now: NOW + 10_000 }).run, false, 'backoff respected');
  assert.equal(M.scanDue({ ...base, expired: 1 }).run, true, 'expired candle triggers incremental analysis');
  assert.equal(M.scanDue({ ...base, expired: 1, inFlight: true }).run, false, 'single-flight');
  assert.equal(M.scanDue({ ...base, expired: 1, reviewOpen: true }).run, false, 'no scan during order review');
  assert.equal(M.scanDue({ ...base, expired: 1, stopped: true }).run, false, 'STOP ALL blocks scan');
  assert.equal(M.scanDue({ ...base, failed: 1, now: NOW + 20_000, failureStreak: 2 }).run, false, 'failure backoff');
});

test('L6 TP2 is a measured structural level only, never invented', () => {
  function series(tf, n = 400, { drift = 0.13, amp = 1.88, period = 2.2, slow = 24.5, slowPeriod = 23.2, phase = 0.64, end = 2640 } = {}) {
    const g = M.SA_TIMEFRAMES[tf], last = Math.floor(NOW / 1000 / g) * g, out = [];
    const d = drift * 4, A = amp * 4, S = slow * 4, base = i => d * i, wave = i => A * Math.sin(i / period) + S * Math.sin(i / slowPeriod + phase);
    const off = end - (base(n) + wave(n)), lvl = i => off + base(i) + wave(i);
    for (let i = 0; i <= n; i++) { const o = lvl(i - 1), c = lvl(i), r = Math.abs(c - o) * 0.3 + 0.32; out.push({ time: last - (n - i) * g, open: o, high: Math.max(o, c) + r, low: Math.min(o, c) - r, close: c }); }
    return out;
  }
  const ev = tf => M.evidenceFrom(tf, M.buildAnalysis({ symbol: 'XAU/USD', timeframe: tf, history: { candles: series(tf, 400), source: 'fixture' }, analyze: M.analyzeTimeframe, nowMs: NOW }));
  const d = M.decide({ symbol: 'XAU/USD', tf: 'M15', evidence: M.planTfs('M15').map(ev), now: NOW });
  assert.ok(d.tp2 === null || d.tp2 > d.tp, 'TP2, when present, is always beyond TP1');
  assert.equal(d.tp2 !== null, d.direction === 'BUY', 'TP2 only published for an executable BUY with a qualifying structural level');
});

/* ------------------------------------------------------------------ mounted scanner + live terminal */
function world(over = {}) {
  let t = NOW;
  const intervals = [], quoteCalls = [], alerts = [];
  const flags = { stopped: Boolean(over.stopped) };
  const storage = new Map();
  const quoteReply = over.quoteReply ?? (() => ({ quotes: [{ requested_symbol: 'XAU/USD', ...quote(), time_msc: t - 1000 }, { requested_symbol: 'EUR/USD', bid: 1.1000, ask: 1.1002, point: 0.0001, time_msc: t - 1000 }] }));
  const analyze = async (sym, tf) => ({ status: 'AVAILABLE', symbol: sym, timeframe: tf, direction: 'BULLISH', trend: 'UPTREND', rsi: 60, atr: 4, ema20: 2390, ema50: 2380, ema200: 2350,
    bb: { upper: 2410, lower: 2370, mid: 2390 }, macd: { histogram: 0.5 }, supports: [2380], resistances: [2430], structure: 'Higher highs', closedAt: NOW - 60_000, analysedAt: NOW - 60_000,
    chart: Array.from({ length: 60 }, (_, i) => ({ t: NOW - (60 - i) * 60_000, o: 2390 + i * 0.2, h: 2391 + i * 0.2, l: 2389 + i * 0.2, c: 2390 + i * 0.2, rsi: 60, macd: 0.4, macdSignal: 0.1, macdHist: 0.3, bbUpper: 2410, bbLower: 2370, bbMid: 2390 })) });
  const manual = {
    getSnapshot: () => ({ flow: null, execLog: [], account: { environment: 'demo', equity: 10000, balance: 10000, margin: 0, freeMargin: 9500, dailyRealized: 0, floating: 0, currency: 'USD' },
      connection: { capability: { maxDailyLossPct: 1, maxRiskPct: 0.25, demoMaxOpenPositions: 3, maxLotsPerOrder: 0.1 } },
      positions: { items: [], state: 'ready' }, pending: { items: [], state: 'ready' }, deals: { items: [], state: 'ready' },
      rows: [{ display: 'XAUUSD', bridgeSymbol: 'XAUUSDm', status: 'READY', spec: { tickSize: 0.01, tickValue: 1, volumeStep: 0.01, volumeMin: 0.01, volumeMax: 100 } }] }),
    subscribe: () => () => {}, start() {}, stop() {}, stageSignal: async () => null, confirm: async () => {}, closeFlow() {}, setLiveAck() {}
  };
  const scanner = M.mountSniperScanner(dom.window.document.getElementById('scan'), {
    analyze, quotes: syms => { quoteCalls.push(syms); return Promise.resolve(quoteReply(syms)); },
    manual, localApp: () => true, hosted: () => false, audit: () => {},
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    clearInterval: id => { intervals[id - 1] = null; },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) },
    now: () => t, stopped: () => flags.stopped,
    onAlerts: events => alerts.push(...events)
  });
  const centre = M.mountSniperLiveCentre(dom.window.document.getElementById('root'), {
    scanner: () => scanner, now: () => t, storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) },
    onTab: tab => { centre.tab = tab; }, stopAll: () => { centre.stopped = true; },
    notify: (title, body, opts) => alerts.push({ title, body, opts }),
    enableDesktopAlerts: () => { centre.desktopRequested = true; }, desktopPermission: () => 'default'
  });
  return { scanner, centre, intervals, quoteCalls, alerts, flags, now: () => t, advance: ms => { t += ms; }, setNow: ms => { t = ms; }, storage };
}

test('L7 scanner owns ONE 5-second timer, batches quotes and paints four separated sections', async () => {
  const w = world();
  try {
    w.scanner.show();
    assert.equal(w.intervals.length, 1, 'no conflicting timers');
    assert.equal(w.intervals[0].ms, M.HEARTBEAT_MS);
    assert.equal(M.HEARTBEAT_MS, 5000);
    await settle(20);
    assert.ok(w.quoteCalls.length >= 1, 'automatic quote refresh without clicking');
    assert.ok(w.quoteCalls[0].length >= 1, 'one batched quote request for the selected markets');
    w.centre.paint();
    const q = sel => dom.window.document.querySelector(sel);
    for (const sec of ['overview', 'signals', 'scanner', 'execution']) assert.ok(q('[data-lc-sec="' + sec + '"]'), sec + ' section');
    assert.match(q('[data-lc="heartbeat"]').textContent, /5s heartbeat · tick/);
    assert.equal(q('[data-lc="freshness"]').textContent, 'LIVE MARKET DATA');
    assert.equal(q('[data-lc="mode"]').textContent, 'DEMO');
    assert.equal(q('[data-lc="balance"]').textContent, '10,000.00 USD');
    assert.equal(q('[data-lc="freeMargin"]').textContent, '9,500.00 USD');
    assert.equal(q('[data-lc="execMode"]').textContent, 'DEMO · CONFIRM EACH ORDER');
    assert.match(q('[data-lc="scannerDiag"]').textContent, /last successful scan/);
    // One 5-second tick later, the heartbeat counter advances without duplicate timers.
    const before = w.scanner.heartbeat().tick;
    await w.intervals[0].fn();
    assert.equal(w.intervals.length, 1);
    assert.equal(w.scanner.heartbeat().tick, before + 1);
  } finally { w.centre.dispose(); w.scanner.dispose(); }
});

test('L8 stale data cannot generate executable signals; scanner recovers after temporary failure and per-symbol errors are isolated', async () => {
  let failQuotes = false, w;
  w = world({ quoteReply: () => {
    if (failQuotes) throw new Error('bridge timeout');
    return { quotes: [
      { requested_symbol: 'XAU/USD', ...quote(), time_msc: w.now() - 1000 },
      { requested_symbol: 'EURUSD', bid: null, ask: null, point: 0.0001, error: 'no bid/ask', time_msc: NOW - 1000 }
    ] };
  } });
  try {
    w.scanner.show();
    await settle(20);
    const hb1 = w.scanner.heartbeat();
    assert.equal(hb1.connection, 'CONNECTED');
    assert.ok(hb1.failedSymbols['EURUSD'], 'a failed instrument is recorded without stopping the scan');
    assert.equal(hb1.quotes['XAUUSD']?.freshness, 'LIVE');
    assert.equal(hb1.quotes['EURUSD']?.freshness, 'UNAVAILABLE');
    failQuotes = true;
    w.advance(5000); await w.intervals[0].fn(); await settle(10);
    w.advance(5000); await w.intervals[0].fn(); await settle(10);
    const down = w.scanner.heartbeat();
    assert.equal(down.connection, 'CONNECTION_LOST');
    assert.equal(down.stats.liveQuotes, 0);
    assert.ok(down.alerts.some(a => a.kind === 'BROKER_DISCONNECTED'), 'disconnection alert emitted');
    assert.equal(down.signals.filter(s => s.executable).length, 0, 'no executable signal while STALE / CONNECTION LOST');
    w.centre.paint();
    assert.equal(dom.window.document.querySelector('[data-lc="execNote"]').textContent.includes('STALE DATA'), true);
    assert.equal((dom.window.document.querySelector('[data-lc-act="manualBuy"]')).disabled, true);
    failQuotes = false;
    w.advance(5000); await w.intervals[0].fn(); await settle(10);
    assert.equal(w.scanner.heartbeat().connection, 'CONNECTED', 'recovers automatically when quotes return');
  } finally { w.centre.dispose(); w.scanner.dispose(); }
});

test('L9 STOP ALL blocks automatic scans and manual execution; REAL is never auto-enabled', async () => {
  const w = world({ stopped: true });
  try {
    w.scanner.show(); await settle(15);
    assert.equal(w.scanner.heartbeat().stopped, true);
    assert.equal(await w.scanner.stageManual('XAUUSD', 'BUY'), 'EMERGENCY_STOP');
    w.centre.paint();
    assert.equal((dom.window.document.querySelector('[data-lc-act="manualBuy"]')).disabled, true);
    assert.match(dom.window.document.querySelector('[data-lc="execNote"]').textContent, /EMERGENCY STOP ALL/);
    assert.match(dom.window.document.querySelector('[data-lc="execMode"]').textContent, /DEMO/);
    dom.window.document.querySelector('[data-lc-act="stopAll"]').click();
    assert.equal(w.centre.stopped, true, 'STOP ALL button delegates to the existing emergency handler');
  } finally { w.centre.dispose(); w.scanner.dispose(); }
});

test('L10 compact controls mirror the single scanner state; alerts honour sound/desktop preferences and dedupe', async () => {
  const w = world();
  try {
    w.scanner.show(); await settle(20);
    const tf = dom.window.document.querySelector('[data-lc="tf"]');
    tf.value = 'M5'; tf.dispatchEvent(new dom.window.Event('change'));
    assert.equal(w.scanner.state().tf, 'M5', 'the existing scanner owns the timeframe');
    w.scanner.setMaxSpreadPoints(15);
    w.centre.paint();
    assert.equal((dom.window.document.querySelector('[data-lc="maxSpread"]')).value, '15');
    const soundChk = dom.window.document.querySelector('[data-lc="sound"]');
    soundChk.checked = false;
    soundChk.dispatchEvent(new dom.window.Event('change'));
    const desktopChk = dom.window.document.querySelector('[data-lc="desktop"]');
    desktopChk.checked = true;
    desktopChk.dispatchEvent(new dom.window.Event('change'));
    dom.window.document.querySelector('[data-lc-act="enableDesktop"]').click();
    assert.equal(w.centre.desktopRequested, true);
    // A genuinely new event (STOP ALL activated) is delivered with the desktop setting.
    w.flags.stopped = true;
    w.advance(5000); await w.intervals[0].fn(); await settle(10);
    w.centre.paint();
    const notice = w.alerts.filter(a => a.opts);
    assert.ok(notice.length >= 1, 'alert notifications emitted');
    const keys = notice.map(x => x.opts.dedupeKey);
    assert.equal(new Set(keys).size, keys.length, 'no duplicate notification for the same signal event');
    assert.ok(notice.some(x => x.opts.browser === true), 'desktop setting passed to the notification centre');
    // Repainting must not re-deliver the same alert events.
    const count = w.alerts.filter(a => a.opts).length;
    w.centre.paint();
    assert.equal(w.alerts.filter(a => a.opts).length, count, 'no duplicate notification on repaint');
  } finally { w.centre.dispose(); w.scanner.dispose(); }
});
