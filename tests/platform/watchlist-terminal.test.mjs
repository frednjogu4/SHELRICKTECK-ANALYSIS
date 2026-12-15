/*
 * Watchlist terminal (src/watch/**, React + TypeScript): universe and symbol
 * resolution, the list document (migration, CRUD, import / export,
 * validation), edge-triggered de-duplicated price alerts, the row model
 * (broker bid / ask, daily figures, filters, sorting, movers), the store
 * against fake app dependencies (old pins, cross-tab alert claims, exact
 * broker mapping, cloud sync) and the mounted UI. The sources are bundled
 * with esbuild (as Vite does), so the shipped code is tested.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');

const dom = new JSDOM('<!doctype html><html><head></head><body><section id="view-watch" class="view active"><div id="watchlistRoot"></div><div id="watchLegacy"><div id="watchChips"></div></div><div id="watchTvWrap"></div></section></body></html>', { url: 'http://127.0.0.1:8788/app', pretendToBeVisual: true });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = false;

const dir = mkdtempSync(join(tmpdir(), 'watch-test-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, [
  `export * from ${JSON.stringify(join(root, 'src/watch/universe.ts'))};`,
  `export * from ${JSON.stringify(join(root, 'src/watch/lists.ts'))};`,
  `export * from ${JSON.stringify(join(root, 'src/watch/alerts.ts'))};`,
  `export { buildWRow, filterRows, sortRows, summary, movers, marketState, trendStrength, momentum, sparkline, DEFAULT_FILTERS } from ${JSON.stringify(join(root, 'src/watch/model.ts'))};`,
  `export { WatchStore, parseBrokerQuote, DOC_KEY, FIRED_KEY, SCAN_WAIT_MS, ANALYSIS_CYCLE_MS } from ${JSON.stringify(join(root, 'src/watch/store.ts'))};`,
  `export { mountWatchlist } from ${JSON.stringify(join(root, 'src/watch/mount.tsx'))};`,
  `export { EMPTY_RUNTIME, DEFAULT_SETTINGS, CORE_LIST_ID, FAVOURITES_LIST_ID } from ${JSON.stringify(join(root, 'src/watch/types.ts'))};`
].join('\n'));
const out = join(dir, 'watch.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
const { INSTRUMENTS, WATCHLIST_DEFAULTS } = await import(pathToFileURL(join(root, 'server/lib/symbols.js')).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

/* ------------------------------------------------------------- fixtures */
const NOW = Date.UTC(2026, 11, 15, 9, 30, 0); // Tuesday 09:30 UTC
const U = M.buildUniverse(INSTRUMENTS);
const inst = (d) => U.find(i => i.display === d);
const CORE = ['EURUSD', 'GBPUSD', 'USDJPY', 'GBPJPY', 'AUDUSD', 'USDCAD', 'USDCHF', 'NZDUSD', 'XAUUSD', 'XAGUSD', 'US30', 'NAS100', 'US500', 'GER40', 'UK100', 'USOIL', 'UKOIL', 'BTCUSD', 'ETHUSD'];

/** A closed-candle analysis of the app's shape (src/scanner/types.ts TfAnalysis) with chart bars. */
function analysis(symbol, timeframe, closes, { trend = 'UPTREND', direction = 'BULLISH', rsiSeries = null, ema20 = null, ema50 = null, atr = 0.001, start = NOW - closes.length * 3600_000 } = {}) {
  const sec = { M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400 }[timeframe] * 1000;
  const t0 = timeframe === 'H1' ? start : NOW - closes.length * sec - sec;
  const chart = closes.map((c, i) => ({ t: t0 + i * sec, o: c, h: c * 1.001, l: c * 0.999, c,
    rsi: rsiSeries ? rsiSeries[i] : 55, ema20: ema20 ? ema20[i] : c, ema50: ema50 ? ema50[i] : c * 0.999, macdHist: 0.0001 * (i - closes.length / 2) }));
  const last = closes[closes.length - 1];
  return { status: 'AVAILABLE', symbol, timeframe, price: last, digits: 5, trend, direction, rsi: rsiSeries ? rsiSeries[rsiSeries.length - 1] : 55,
    ema20: last, ema50: last * 0.999, ema200: last * 0.99, macd: { line: 0.0002, signal: 0.0001, histogram: 0.0001 }, atr: last * atr,
    bb: { upper: last * 1.01, mid: last, lower: last * 0.99 }, volatility: { label: 'NORMAL', ratio: 1 }, structure: 'Higher highs and higher lows',
    support: [last * 0.99], resistance: [last * 1.01], chart, candleCount: closes.length, analysedAt: NOW, stale: false };
}

function memStorage() {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), clear: () => m.clear(), key: i => [...m.keys()][i] ?? null, get length() { return m.size; }, _m: m };
}

function fakeDeps(over = {}) {
  const calls = { analyze: [], brokerQuotes: [], notify: [], legacyWrites: [], nav: [], put: [], logAlert: [] };
  const timers = [];
  const state = { now: NOW, pins: WATCHLIST_DEFAULTS.map(w => ({ ...w })), quotes: {}, analyses: {}, broker: false, hosted: false, brokerAnswer: null, cloud: { configured: false, signedIn: false, email: '' }, remote: null };
  const deps = {
    instruments: INSTRUMENTS,
    quote: sym => state.quotes[sym] ?? { price: null, bid: null, ask: null, at: 0 },
    reading: () => null,
    signalCell: () => null,
    scanState: () => ({ busy: false, lastAt: NOW - 1000, failed: false }),
    canAnalyze: sym => !!INSTRUMENTS.find(i => i.s === sym && i.deriv),
    analyze: (sym, tf) => { calls.analyze.push(sym + '|' + tf); const a = state.analyses[sym + '|' + tf]; return a ? Promise.resolve(a) : Promise.reject(new Error('no history')); },
    dailyCandles: () => Promise.resolve({ candles: [], source: 'test' }),
    feed: () => ({ status: 'live', detail: '', lastTickAt: NOW }),
    brokerConnected: () => state.broker,
    brokerLabel: () => 'MT5 test',
    brokerQuotes: names => { calls.brokerQuotes.push([...names]); return Promise.resolve(state.brokerAnswer ? state.brokerAnswer(names) : { quotes: [], unresolved: [] }); },
    brokerSearch: q => Promise.resolve({ names: ['US30Cash', 'XAUUSDm', 'XTIUSD'].filter(n => n.toLowerCase().replace(/[^a-z0-9]/g, '').includes(String(q).toLowerCase().replace(/[^a-z0-9]/g, ''))) }),
    hosted: () => state.hosted,
    legacyPins: () => state.pins.map(w => w.id),
    legacyRaw: () => state.pins,
    legacyTvOnly: () => state.pins.filter(w => !INSTRUMENTS.find(i => i.s === w.id)).map(w => w.id),
    setLegacyPins: ids => { calls.legacyWrites.push([...ids]); const by = new Map(state.pins.map(w => [w.id, w])); state.pins = ids.map(id => by.get(id) ?? { id, n: id, tv: '', live: true }); },
    notify: (title, body, o) => calls.notify.push({ title, body, ...o }),
    notifyExternal: () => Promise.resolve({ ok: false, detail: 'not configured' }),
    externalStatus: () => ({ available: false, detail: 'not configured' }),
    logAlert: (t, b) => calls.logAlert.push(t + ' ' + b),
    browserPermission: () => 'default',
    requestBrowserPermission: () => Promise.resolve('denied'),
    cloud: { status: () => state.cloud, get: () => Promise.resolve(state.remote ?? { ok: true, doc: null }), put: doc => { calls.put.push(doc); return Promise.resolve({ ok: true }); } },
    nav: { chart: t => calls.nav.push(['chart', t]), scanner: t => calls.nav.push(['scanner', t]), signals: t => calls.nav.push(['signals', t]), analysis: t => calls.nav.push(['analysis', t]), manual: t => calls.nav.push(['manual', t]), sniper: t => calls.nav.push(['sniper', t]), gold: t => calls.nav.push(['gold', t]), command: () => calls.nav.push(['command']), portfolio: () => calls.nav.push(['portfolio']) },
    isSniperWatched: () => false,
    storage: memStorage(),
    subscribeStorage: () => () => {},
    now: () => state.now,
    setTimeout: (fn, ms) => { const t = { fn, ms, done: false }; timers.push(t); return t; },
    clearTimeout: t => { if (t) t.done = true; },
    random: (() => { let x = 1; return () => ((x = (x * 16807) % 2147483647) / 2147483647); })(),
    ...over
  };
  const runTimers = (max = 50) => { for (let i = 0; i < max; i++) { const t = timers.find(x => !x.done); if (!t) return; t.done = true; t.fn(); } };
  return { deps, calls, state, timers, runTimers };
}
const tick = () => new Promise(r => setTimeout(r, 0));
async function settle(n = 6) { for (let i = 0; i < n; i++) await tick(); }

/* ------------------------------------------------------------- universe & symbols */
test('universe: the 19 markets of the brief first, in their asset classes, one row per market', () => {
  assert.deepEqual(U.filter(i => i.core).map(i => i.display), CORE);
  const cls = Object.fromEntries(U.filter(i => i.core).map(i => [i.display, i.asset]));
  for (const d of CORE.slice(0, 8)) assert.equal(cls[d], 'Forex');
  assert.equal(cls.XAUUSD, 'Metals'); assert.equal(cls.XAGUSD, 'Metals');
  for (const d of ['US30', 'NAS100', 'US500', 'GER40', 'UK100']) assert.equal(cls[d], 'Indices');
  assert.equal(cls.USOIL, 'Commodities'); assert.equal(cls.UKOIL, 'Commodities');
  assert.equal(cls.BTCUSD, 'Crypto'); assert.equal(cls.ETHUSD, 'Crypto');
  assert.equal(inst('US500').symbol, 'SPX500', 'US500 is the catalogue SPX500');
  assert.equal(inst('USOIL').symbol, null, 'no oil provider in the catalogue: listed, never estimated');
  assert.match(inst('USOIL').unavailableReason, /No price or candle provider/);
  assert.ok(!U.some(i => i.display === 'US100' || i.display === 'SPX500' || i.display === 'NASDAQ'), 'aliases of a core market never become a second row');
  assert.equal(new Set(U.map(i => i.display)).size, U.length, 'no duplicate instrument');
  assert.ok(U.some(i => i.display === 'EURJPY' && !i.core), 'the rest of the catalogue follows');
});

test('symbol resolution: app symbols, old pins and broker names with suffixes map to one instrument', () => {
  assert.equal(M.resolveId(U, 'EUR/USD'), 'EURUSD');
  assert.equal(M.resolveId(U, 'NASDAQ'), 'NAS100');
  assert.equal(M.resolveId(U, 'US100'), 'NAS100');
  assert.equal(M.resolveId(U, 'SPX500'), 'US500');
  assert.equal(M.resolveId(U, 'XAUUSDm'), 'XAUUSD');
  assert.equal(M.resolveId(U, 'US30Cash'), 'US30');
  assert.equal(M.resolveId(U, 'USTEC'), 'NAS100');
  assert.equal(M.resolveId(U, 'XTIUSD'), 'USOIL');
  assert.equal(M.resolveId(U, 'DE40'), 'GER40');
  assert.equal(M.resolveId(U, 'ZZZZ'), null);
  assert.equal(M.resolveId(U, '<script>'), null);
  assert.equal(M.brokerMatch(U, 'EURUSD.r'), 'EURUSD');
});

/* ------------------------------------------------------------- list document */
test('first run migrates the old pins into Favourites without duplicates and keeps TradingView-only pins', () => {
  const { doc, legacyOnly } = M.initialDoc(U, WATCHLIST_DEFAULTS, NOW);
  assert.deepEqual(doc.lists.map(l => l.id), ['core', 'favourites']);
  assert.deepEqual(doc.lists[0].symbols, CORE);
  assert.deepEqual(doc.lists[1].symbols, ['NAS100', 'US30', 'US500'], 'NAS100 / NASDAQ / US100 are one market');
  assert.deepEqual(legacyOnly, []);
  const custom = M.initialDoc(U, [{ id: 'EUR/USD' }, { id: 'TVC:WEIRD' }], NOW);
  assert.deepEqual(custom.doc.lists[1].symbols, ['EURUSD']);
  assert.deepEqual(custom.legacyOnly, ['TVC:WEIRD']);
});

test('list operations: create, rename, duplicate, reorder, default, delete — built-ins protected, names unique', () => {
  let doc = M.initialDoc(U, [], NOW).doc;
  let r = M.createList(doc, '  Scalping  <b>', ['EURUSD', 'EURUSD', 'XAUUSD'], 'wl_a', NOW);
  assert.ok(r.ok); doc = r.value;
  const l = doc.lists.find(x => x.id === 'wl_a');
  assert.equal(l.name, 'Scalping b', 'markup characters are stripped');
  assert.deepEqual(l.symbols, ['EURUSD', 'XAUUSD']);
  assert.equal(M.createList(doc, 'scalping b', [], 'wl_b', NOW).ok, false, 'names are unique, case-insensitive');
  assert.equal(M.createList(doc, '   ', [], 'wl_b', NOW).ok, false);
  assert.equal(M.renameList(doc, 'core', 'X', NOW).ok, false);
  assert.equal(M.deleteList(doc, 'favourites', NOW).ok, false);
  doc = M.renameList(doc, 'wl_a', 'Gold & FX', NOW).value;
  doc = M.addSymbol(doc, 'wl_a', 'GBPJPY', NOW).value;
  assert.equal(M.addSymbol(doc, 'wl_a', 'GBPJPY', NOW).ok, false, 'no duplicate inside a list');
  doc = M.moveSymbol(doc, 'wl_a', 'GBPJPY', 0, NOW).value;
  assert.deepEqual(doc.lists.find(x => x.id === 'wl_a').symbols, ['GBPJPY', 'EURUSD', 'XAUUSD']);
  doc = M.duplicateList(doc, 'wl_a', 'wl_c', NOW).value;
  assert.equal(doc.lists.find(x => x.id === 'wl_c').name, 'Gold & FX copy');
  doc = M.setDefaultList(doc, 'wl_c', NOW).value;
  doc = M.deleteList(doc, 'wl_c', NOW).value;
  assert.equal(doc.defaultListId, 'core', 'deleting the default list falls back to Core');
  assert.equal(M.toggleFavourite(doc, 'BTCUSD', NOW).lists[1].symbols.includes('BTCUSD'), true);
});

test('import / export: round trip, merge by name, unknown symbols reported, malformed files refused', () => {
  let doc = M.initialDoc(U, [], NOW).doc;
  doc = M.createList(doc, 'Swing', ['EURUSD', 'XAUUSD'], 'wl_s', NOW).value;
  doc = M.upsertAlert(doc, { id: 'al_1', display: 'XAUUSD', kind: 'PRICE_ABOVE', threshold: 2500, tf: null, repeat: 'REARM', createdAt: NOW, active: true, note: '', history: [] }, NOW).value;
  const text = M.exportDoc(doc, NOW);
  const parsed = JSON.parse(text);
  assert.equal(parsed.format, 'shelricktech-watchlists');
  assert.deepEqual(parsed.alerts[0].history, [], 'exports carry rules, not trigger history');
  let fresh = M.initialDoc(U, [], NOW).doc;
  let n = 0;
  const r = M.importText(U, fresh, text, NOW, () => 'imp_' + n++);
  assert.ok(r.ok);
  assert.equal(r.value.addedLists, 1); assert.equal(r.value.mergedLists, 2);
  assert.equal(r.value.addedAlerts, 1);
  assert.deepEqual(r.value.doc.lists.find(l => l.name === 'Swing').symbols, ['EURUSD', 'XAUUSD']);
  const again = M.importText(U, r.value.doc, text, NOW, () => 'imp_' + n++);
  assert.equal(again.value.addedSymbols, 0, 'importing twice adds nothing');
  assert.equal(again.value.addedAlerts, 0, 'no identical duplicate alert');
  const plain = M.importText(U, fresh, 'EURUSD, XAUUSDm\nFAKE1 US30Cash', NOW, () => 'p' + n++);
  assert.deepEqual(plain.value.doc.lists.find(l => l.name === 'Imported').symbols, ['EURUSD', 'XAUUSD', 'US30']);
  assert.deepEqual(plain.value.dropped, ['FAKE1']);
  assert.equal(M.importText(U, fresh, '{"format":"other"}', NOW, () => 'x').ok, false);
  assert.equal(M.importText(U, fresh, '', NOW, () => 'x').ok, false);
});

test('sanitiseDoc: damaged or hostile documents never put unknown symbols, duplicates or bad alerts in the app', () => {
  const d = M.sanitiseDoc(U, { lists: [{ id: 'core', name: 'Hacked', symbols: ['EURUSD'] }, { id: 'x"><img', name: 'bad', symbols: [] }, { id: 'ok_1', name: 'A', symbols: ['EURUSD', 'EUR/USD', 'NOPE', 42] }, { id: 'ok_1', name: 'dup', symbols: [] }],
    alerts: [{ id: 'a1', display: 'EURUSD', kind: 'PRICE_ABOVE', threshold: 1.1 }, { id: 'a1', display: 'EURUSD', kind: 'PRICE_BELOW', threshold: 1 }, { id: 'a2', display: 'EURUSD', kind: 'DROP_TABLE' }, { id: 'a3', display: 'NOPE', kind: 'PRICE_ABOVE' }],
    settings: { refreshMs: 1, columns: { bid: false, evil: true }, widths: { bid: 9999 } }, defaultListId: 'missing' }, NOW);
  assert.equal(d.lists.find(l => l.id === 'core').name, 'Hacked', 'stored names are kept; the built-in flag is recomputed');
  assert.equal(d.lists.find(l => l.id === 'core').builtIn, true);
  assert.ok(d.lists.some(l => l.id === 'core') && d.lists.some(l => l.id === 'favourites'));
  assert.ok(!d.lists.some(l => l.id.includes('<')));
  assert.deepEqual(d.lists.find(l => l.id === 'ok_1').symbols, ['EURUSD']);
  assert.equal(d.lists.filter(l => l.id === 'ok_1').length, 1);
  assert.deepEqual(d.alerts.map(a => a.id), ['a1']);
  assert.equal(d.settings.refreshMs, 2000); assert.equal(d.settings.columns.bid, false); assert.equal('evil' in d.settings.columns, false); assert.equal(d.settings.widths.bid, undefined);
  assert.equal(d.defaultListId, 'core');
  assert.equal(M.sanitiseDoc(U, 'garbage', NOW).lists.length, 2);
});

/* ------------------------------------------------------------- alerts */
const rule = (over = {}) => ({ id: 'r1', display: 'EURUSD', kind: 'PRICE_ABOVE', threshold: 1.1, tf: null, repeat: 'REARM', createdAt: NOW - 60_000, active: true, note: '', history: [], ...over });
const inp = (over = {}) => ({ price: 1.09, change: 0.1, priorHigh: null, priorLow: null, dayKey: '2026-12-15', bars: null, digits: 5, ...over });

test('price alert fires once per crossing: never for a level already crossed, never on repeats, stale data or reconnects; re-arms after reset', () => {
  let rt = M.EMPTY_RUNTIME;
  let r = M.evaluateAlert(rule(), inp({ price: 1.12 }), rt, NOW);
  assert.equal(r.fire, null, 'already true when first observed: waits for a reset');
  rt = r.runtime;
  r = M.evaluateAlert(rule(), inp({ price: 1.13 }), rt, NOW + 1000); assert.equal(r.fire, null); rt = r.runtime;
  r = M.evaluateAlert(rule(), inp({ price: 1.09 }), rt, NOW + 2000); assert.equal(r.fire, null); rt = r.runtime;
  r = M.evaluateAlert(rule(), inp({ price: null }), rt, NOW + 3000); assert.equal(r.fire, null, 'stale or missing price: nothing'); assert.equal(r.runtime.prev, false, 'the last observation is kept'); rt = r.runtime;
  r = M.evaluateAlert(rule(), inp({ price: 1.1 }), rt, NOW + 4000); assert.ok(r.fire, 'false → true fires'); assert.match(r.fire.detail, /1\.10000 ≥ 1\.10000/); rt = r.runtime;
  r = M.evaluateAlert(rule(), inp({ price: 1.105 }), rt, NOW + 5000); assert.equal(r.fire, null, 'staying above does not repeat'); rt = r.runtime;
  r = M.evaluateAlert(rule(), inp({ price: 1.105 }), rt, NOW + 6000); assert.equal(r.fire, null, 'same poll again: nothing'); rt = r.runtime;
  r = M.evaluateAlert(rule(), inp({ price: 1.099 }), rt, NOW + 7000); rt = r.runtime;
  r = M.evaluateAlert(rule(), inp({ price: 1.101 }), rt, NOW + 8000); assert.ok(r.fire, 'after a reset the next crossing fires again');
  assert.equal(M.evaluateAlert(rule({ active: false }), inp({ price: 2 }), { ...rt, prev: false }, NOW).fire, null, 'paused alerts never fire');
});

test('daily alerts fire at most once per UTC day and direction; day-break uses closed H1 candles only', () => {
  let rt = { ...M.EMPTY_RUNTIME, prev: false };
  const pct = rule({ kind: 'PCT_CHANGE', threshold: 1 });
  let r = M.evaluateAlert(pct, inp({ change: 1.2 }), rt, NOW); assert.ok(r.fire); rt = r.runtime;
  r = M.evaluateAlert(pct, inp({ change: 0.5 }), rt, NOW + 1); rt = r.runtime;
  r = M.evaluateAlert(pct, inp({ change: 1.3 }), rt, NOW + 2); assert.equal(r.fire, null, 'same day and direction: once');
  const bars = [0, 1, 2, 3, 4, 5, 6, 7, 8].map(i => ({ t: Date.UTC(2026, 11, 15, i), o: 1, h: 1.1 + i * 0.001, l: 1.0, c: 1.05 }));
  const range = M.priorDayRange(bars, NOW);
  assert.equal(range.high, 1.108, 'the 09:00 candle is still open at 09:30 and is excluded');
  rt = { ...M.EMPTY_RUNTIME, prev: false };
  r = M.evaluateAlert(rule({ kind: 'DAY_HIGH_BREAK' }), inp({ price: 1.109, priorHigh: range.high }), rt, NOW);
  assert.ok(r.fire); assert.match(r.fire.key, /:hi:2026-12-15$/);
});

test('indicator alerts read closed candles: RSI, EMA 20/50 cross and ATR fire once per candle, never for candles before the alert existed', () => {
  const mk = (rsi, e20, e50, atr, t) => ({ t, o: 1, h: 1, l: 1, c: 1, rsi, ema20: e20, ema50: e50, atr });
  const T = NOW - 3 * 3600_000;
  const bars = [mk(68, 1, 1.01, 0.001, T), mk(71, 1.02, 1.01, 0.02, T + 3600_000)];
  const fresh = (kind, threshold) => M.evaluateAlert(rule({ kind, threshold, tf: 'H1', createdAt: T - 1 }), inp({ bars }), M.EMPTY_RUNTIME, NOW);
  assert.ok(fresh('RSI_ABOVE', 70).fire);
  assert.ok(fresh('EMA_CROSS_UP', null).fire);
  assert.ok(fresh('ATR_ABOVE', 1).fire, 'ATR 2% of price > 1%');
  assert.equal(fresh('RSI_BELOW', 30).fire, null);
  const late = M.evaluateAlert(rule({ kind: 'RSI_ABOVE', threshold: 70, tf: 'H1', createdAt: NOW }), inp({ bars }), M.EMPTY_RUNTIME, NOW);
  assert.equal(late.fire, null, 'a crossing on a candle that closed before the alert was created is not reported');
  const r1 = fresh('RSI_ABOVE', 70);
  const r2 = M.evaluateAlert(rule({ kind: 'RSI_ABOVE', threshold: 70, tf: 'H1', createdAt: T - 1 }), inp({ bars }), r1.runtime, NOW + 5000);
  assert.equal(r2.fire, null, 'the same candle is reported once');
  assert.equal(M.evaluateAlert(rule({ kind: 'RSI_ABOVE', threshold: 70, tf: 'H1' }), inp({ bars: null }), M.EMPTY_RUNTIME, NOW).fire, null);
});

test('alert validation and trigger history', () => {
  const known = d => !!inst(d);
  assert.deepEqual(M.validateAlert({ display: 'EURUSD', kind: 'PRICE_ABOVE', threshold: 1.1, tf: null }, known), []);
  assert.ok(M.validateAlert({ display: 'NOPE', kind: 'PRICE_ABOVE', threshold: 1.1, tf: null }, known).length);
  assert.ok(M.validateAlert({ display: 'EURUSD', kind: 'RSI_ABOVE', threshold: 120, tf: 'H1' }, known).length);
  assert.ok(M.validateAlert({ display: 'EURUSD', kind: 'PRICE_BELOW', threshold: null, tf: null }, known).length);
  let doc = M.initialDoc(U, [], NOW).doc;
  doc = M.upsertAlert(doc, rule({ repeat: 'ONCE' }), NOW).value;
  assert.equal(M.upsertAlert(doc, rule({ id: 'r2', repeat: 'ONCE' }), NOW).ok, false, 'identical active rule refused');
  const trig = { at: NOW, value: 1.1, key: 'r1:px:1', detail: 'x' };
  doc = M.recordTrigger(doc, 'r1', trig, NOW);
  doc = M.recordTrigger(doc, 'r1', trig, NOW);
  assert.equal(doc.alerts[0].history.length, 1, 'one history entry per occurrence key');
  assert.equal(doc.alerts[0].active, false, 'ONCE alerts pause after firing');
});

/* ------------------------------------------------------------- row model */
test('rows: MT5 bid / ask / spread when fresh, public last price otherwise, nothing fabricated', () => {
  const eur = inst('EURUSD');
  const h1 = analysis('EUR/USD', 'H1', Array.from({ length: 33 }, (_, i) => 1.08 + i * 0.0001), { start: Date.UTC(2026, 11, 14, 0) });
  const base = { inst: eur, reading: null, cell: null, favourite: false, loading: false, alerts: 0, listIndex: 0, now: NOW, tfs: { H1: h1, H4: analysis('EUR/USD', 'H4', [1, 1.01]), D1: analysis('EUR/USD', 'D1', [1, 1.01]) } };
  const broker = { symbol: 'EURUSDm', bid: 1.08410, ask: 1.08422, at: NOW - 500, point: 0.00001, digits: 5, tradeMode: 4, dayHigh: 1.0850, dayLow: 1.0790, changePct: 0.21 };
  const r = M.buildWRow({ ...base, quote: { price: 1.0841, bid: null, ask: null, at: NOW - 1000 }, broker });
  assert.equal(r.bid, 1.0841); assert.equal(r.ask, 1.08422); assert.equal(r.quoteSource, 'MT5');
  assert.equal(r.spreadPts, 12, '(ask − bid) / point');
  assert.equal(r.high, 1.085); assert.equal(r.change, 0.21); assert.match(r.dailyBasis, /MT5 broker day statistics/);
  assert.equal(r.market, 'OPEN');
  const pub = M.buildWRow({ ...base, quote: { price: 1.0841, bid: null, ask: null, at: NOW - 1000 }, broker: { ...broker, at: NOW - 120_000 } });
  assert.equal(pub.bid, null, 'a stale MT5 quote is not shown as bid'); assert.equal(pub.spreadPts, null); assert.equal(pub.last, 1.0841);
  assert.ok(pub.change !== null, 'daily change from closed H1 candles'); assert.match(pub.dailyBasis, /H1|daily close/);
  const none = M.buildWRow({ ...base, tfs: {}, quote: { price: null, bid: null, ask: null, at: 0 }, broker: null });
  assert.equal(none.last, null); assert.equal(none.change, null); assert.equal(none.base.rsi, null); assert.equal(none.base.trend, 'UNKNOWN'); assert.equal(none.market, 'NO QUOTE');
  const oil = M.buildWRow({ ...base, inst: inst('USOIL'), tfs: {}, quote: { price: null, bid: null, ask: null, at: 0 }, broker: null });
  assert.equal(oil.market, 'NO PROVIDER'); assert.equal(oil.base.signal, 'NO PROVIDER');
  const oilMt5 = M.buildWRow({ ...base, inst: inst('USOIL'), tfs: {}, quote: { price: null, bid: null, ask: null, at: 0 }, broker: { ...broker, symbol: 'XTIUSD', bid: 70.1, ask: 70.14, point: 0.01 } });
  assert.equal(oilMt5.market, 'OPEN', 'on the PC, a real MT5 quote for oil is shown'); assert.equal(oilMt5.spreadPts, 4); assert.equal(oilMt5.base.trend, 'UNKNOWN', 'no candles: no trend invented');
});

test('market state: weekend closed for FX / metals / indices, crypto open; stale after 60 s; broker trade mode 0 disabled', () => {
  const sat = Date.UTC(2026, 11, 19, 12);
  assert.equal(M.marketState(inst('EURUSD'), true, sat - 1000, null, sat).state, 'CLOSED');
  assert.equal(M.marketState(inst('BTCUSD'), true, sat - 1000, null, sat).state, 'OPEN');
  assert.equal(M.marketState(inst('EURUSD'), false, NOW - 90_000, null, NOW).state, 'STALE');
  assert.equal(M.marketState(inst('EURUSD'), true, NOW, { tradeMode: 0, symbol: 'EURUSDm' }, NOW).state, 'BROKER DISABLED');
});

test('filters, sorting (unknowns last), summary and movers', () => {
  const mk = (d, change, trend, sig, vol, atrPct, idx) => ({ display: d, inst: inst(d), listIndex: idx, change, last: change === null ? null : 1, lastAt: NOW, atrPct, brokerSymbol: null, spreadPts: null, bid: null, ask: null, high: null, low: null, spark: null,
    strength: trend === 'BULLISH' || trend === 'BEARISH' ? { agree: 3, read: 3, emaAtr: idx, score: 30 + idx } : null,
    base: { trend, signal: sig, vol, volRatio: null, rsi: null, loading: false } });
  const rows = [mk('EURUSD', 0.5, 'BULLISH', 'BUY', 'LOW', 0.1, 0), mk('XAUUSD', -1.2, 'BEARISH', 'SELL', 'HIGH', 0.9, 1), mk('BTCUSD', null, 'UNKNOWN', 'SCANNING', 'UNKNOWN', null, 2), mk('US30', 2.0, 'BULLISH', 'WAIT', 'MODERATE', 0.4, 3)];
  assert.deepEqual(M.filterRows(rows, { ...M.DEFAULT_FILTERS, tab: 'Metals' }).map(r => r.display), ['XAUUSD']);
  assert.deepEqual(M.filterRows(rows, { ...M.DEFAULT_FILTERS, signal: 'BUY' }).map(r => r.display), ['EURUSD']);
  assert.deepEqual(M.filterRows(rows, { ...M.DEFAULT_FILTERS, signal: 'OTHER' }).map(r => r.display), ['BTCUSD']);
  assert.deepEqual(M.filterRows(rows, { ...M.DEFAULT_FILTERS, query: 'gold' }).map(r => r.display), ['XAUUSD']);
  assert.deepEqual(M.filterRows(rows, { ...M.DEFAULT_FILTERS, query: 'crypto' }).map(r => r.display), ['BTCUSD']);
  assert.deepEqual(M.filterRows(rows, { ...M.DEFAULT_FILTERS, vol: 'HIGH', trend: 'BEARISH' }).map(r => r.display), ['XAUUSD']);
  assert.deepEqual(M.sortRows(rows, 'change', 'desc').map(r => r.display), ['US30', 'EURUSD', 'XAUUSD', 'BTCUSD']);
  assert.deepEqual(M.sortRows(rows, 'change', 'asc').map(r => r.display), ['XAUUSD', 'EURUSD', 'US30', 'BTCUSD'], 'unknown last both ways');
  const s = M.summary(rows, 2);
  assert.equal(s.bullish, 2); assert.equal(s.bearish, 1); assert.equal(s.trendRead, 3); assert.equal(s.topMover.display, 'US30'); assert.equal(s.activeAlerts, 2);
  const mv = M.movers(rows);
  assert.deepEqual(mv.gainers.map(r => r.display), ['US30', 'EURUSD']);
  assert.deepEqual(mv.losers.map(r => r.display), ['XAUUSD']);
  assert.deepEqual(mv.volatile.map(r => r.display), ['XAUUSD', 'US30', 'EURUSD']);
  assert.equal(mv.trends[0].display, 'US30');
});

test('broker quote parsing accepts only a positive two-sided quote', () => {
  assert.equal(M.parseBrokerQuote({ symbol: 'EURUSDm', bid: 1.1, ask: 1.09 }, NOW), null);
  assert.equal(M.parseBrokerQuote({ symbol: 'EURUSDm', bid: 0, ask: 1.09 }, NOW), null);
  const q = M.parseBrokerQuote({ symbol: 'EURUSDm', bid: 1.1, ask: 1.1001, time: NOW / 1000 - 2, point: 0.00001, digits: 5, trade_mode: 4, day_high: 1.2, day_low: 0, price_change_pct: 0.3 }, NOW);
  assert.equal(q.at, NOW - 2000); assert.equal(q.dayLow, null, 'a zero day low is not a price'); assert.equal(q.changePct, 0.3);
});

/* ------------------------------------------------------------- store */
test('store: old pins ↔ Favourites stay in sync both ways and a US100 pin is never rewritten', async () => {
  const f = fakeDeps();
  const s = new M.WatchStore(f.deps);
  assert.deepEqual(s.getSnapshot().doc.lists[1].symbols, ['NAS100', 'US30', 'US500']);
  assert.ok(f.deps.storage.getItem(M.DOC_KEY), 'migrated document stored under its own key (old key untouched)');
  s.toggleFavourite('XAUUSD');
  assert.deepEqual(f.state.pins.map(w => w.id), ['NAS100', 'NASDAQ', 'US30', 'SPX500', 'US100', 'XAU/USD'], 'existing pins kept as they are, new one appended');
  /* Command Centre star removes US30 and adds EUR/USD in the old list. */
  f.state.pins = f.state.pins.filter(w => w.id !== 'US30').concat([{ id: 'EUR/USD', n: 'EUR/USD', tv: '', live: true }]);
  s.start(); f.runTimers(3); await settle();
  const fav = s.getSnapshot().doc.lists[1].symbols;
  assert.ok(fav.includes('EURUSD') && !fav.includes('US30'));
  /* Removing NAS100 in the old list keeps it as a Favourite while US100 / NASDAQ still point at it. */
  f.state.pins = f.state.pins.filter(w => w.id !== 'NAS100');
  s.refreshNow(); f.runTimers(3); await settle();
  assert.ok(s.getSnapshot().doc.lists[1].symbols.includes('NAS100'));
  s.toggleFavourite('NAS100');
  assert.ok(!f.state.pins.some(w => ['NAS100', 'US100'].includes(w.id)), 'unpinning the market removes every alias pin');
  assert.ok(!f.state.pins.some(w => w.id === 'NASDAQ'), 'NASDAQ (TradingView Nasdaq-100) is the same market and goes too');
  assert.ok(f.state.pins.some(w => w.id === 'SPX500'), 'other pins untouched');
  s.dispose();
});

test('store: an alert occurrence notifies once across two tabs sharing storage, and reloads do not repeat it', async () => {
  const storage = memStorage();
  const a = fakeDeps({ storage }), b = fakeDeps({ storage });
  for (const f of [a, b]) f.state.quotes['EUR/USD'] = { price: 1.09, bid: null, ask: null, at: NOW - 500 };
  const s1 = new M.WatchStore(a.deps);
  assert.deepEqual(s1.saveAlert({ display: 'EURUSD', kind: 'PRICE_ABOVE', threshold: 1.1, tf: null, repeat: 'REARM', note: 'breakout', active: true }), []);
  const s2 = new M.WatchStore(b.deps);
  assert.equal(s2.getSnapshot().doc.alerts.length, 1, 'the second tab reads the shared document');
  for (const [f, s] of [[a, s1], [b, s2]]) { f.state.now += 1500; s.onTick(); }
  for (const f of [a, b]) f.state.quotes['EUR/USD'] = { price: 1.1005, bid: null, ask: null, at: NOW + 2500 };
  for (const [f, s] of [[a, s1], [b, s2]]) { f.state.now += 1500; s.onTick(); }
  assert.equal(a.calls.notify.length + b.calls.notify.length, 1, 'one notification for one crossing');
  const n = a.calls.notify[0] ?? b.calls.notify[0];
  assert.match(n.title, /Watchlist alert · EURUSD/); assert.match(n.body, /breakout/); assert.match(n.dedupeKey, /^watch-alert:/);
  for (const [f, s] of [[a, s1], [b, s2]]) { f.state.now += 1500; s.onTick(); }
  assert.equal(a.calls.notify.length + b.calls.notify.length, 1, 'repeated polls stay silent');
  const s3 = new M.WatchStore(fakeDeps({ storage }).deps);
  assert.equal(s3.getSnapshot().doc.alerts[0].history.length, 1, 'trigger history persisted');
  s1.dispose(); s2.dispose(); s3.dispose();
});

test('store: analyses are requested only for what is on screen, an answer for another instrument is discarded', async () => {
  const f = fakeDeps();
  f.state.analyses['EUR/USD|H1'] = { ...analysis('EUR/USD', 'H1', [1.08, 1.081, 1.082]), symbol: 'GBP/USD' };
  const s = new M.WatchStore(f.deps);
  s.start(); f.runTimers(2); await settle();
  assert.ok(f.calls.analyze.includes('EUR/USD|H1'));
  assert.ok(!f.calls.analyze.some(k => k.startsWith('US30|') || k.startsWith('SPX500|')), 'indices without a feed are not requested on the web');
  assert.ok(!f.calls.analyze.some(k => /\|M5$/.test(k) && !['EUR/USD', 'GBP/USD', 'USD/JPY', 'GBP/JPY', 'AUD/USD', 'USD/CAD', 'USD/CHF', 'NZD/USD', 'XAU/USD', 'XAG/USD'].includes(k.split('|')[0])), 'M5 only for the first rows');
  const row = s.getSnapshot().rows.find(r => r.display === 'EURUSD');
  assert.equal(row.base.trend, 'UNKNOWN', 'the GBP/USD answer was not used for EURUSD');
  s.dispose();
});

test('store: while the first engine scan runs, analyses wait and are requested within seconds of it finishing', async () => {
  const f = fakeDeps();
  let lastAt = 0;
  f.deps.scanState = () => ({ busy: lastAt === 0, lastAt, failed: false });
  const s = new M.WatchStore(f.deps);
  s.start();
  const first = f.timers.filter(t => !t.done && t.ms === 0);
  first.forEach(t => { t.done = true; t.fn(); });
  await settle();
  assert.equal(f.calls.analyze.length, 0, 'nothing requested before the first scan');
  const retry = f.timers.findLast(t => !t.done && t.ms === M.SCAN_WAIT_MS); /* the UI refresh timer may share the interval; the analysis timer is scheduled last */
  assert.ok(retry, 'a short retry is scheduled, not a full analysis cycle');
  assert.ok(M.SCAN_WAIT_MS <= 5000);
  lastAt = f.state.now;
  retry.done = true; retry.fn(); await settle();
  assert.ok(f.calls.analyze.includes('EUR/USD|H1'), 'requested as soon as the scan is in');
  assert.ok(f.timers.some(t => !t.done && t.ms === M.ANALYSIS_CYCLE_MS), 'then the normal cycle resumes');
  s.dispose();
});

test('store: MT5 quotes only on the PC, mapped exactly; the hosted page never asks the bridge', async () => {
  const f = fakeDeps();
  f.state.broker = true;
  f.state.brokerAnswer = names => ({ quotes: [
    { symbol: 'EURUSDm', requested_symbol: 'EURUSD', bid: 1.0841, ask: 1.0842, time: NOW / 1000, point: 0.00001, digits: 5, trade_mode: 4 },
    { symbol: 'GBPUSDm', requested_symbol: 'USDJPY', bid: 1.27, ask: 1.2701, time: NOW / 1000 }
  ], unresolved: names.includes('USOIL') ? [{ requested: 'USOIL' }] : [] });
  const s = new M.WatchStore(f.deps);
  s.start(); f.runTimers(2); await settle();
  assert.ok(f.calls.brokerQuotes.length >= 1);
  assert.ok(f.calls.brokerQuotes[0].length <= 20, 'batched to the bridge limit');
  const snap = s.getSnapshot();
  assert.equal(snap.rows.find(r => r.display === 'EURUSD').bid, 1.0841);
  assert.equal(snap.rows.find(r => r.display === 'USDJPY').bid, null, 'a quote for another symbol is never shown');
  f.runTimers(2); await settle();
  assert.ok(f.calls.brokerQuotes.flat().includes('XTIUSD'), 'an unresolved name moves on to the next broker alias');
  s.dispose();
  const h = fakeDeps();
  h.state.broker = true; h.state.hosted = true;
  const sh = new M.WatchStore(h.deps);
  sh.start(); h.runTimers(4); await settle();
  assert.equal(h.calls.brokerQuotes.length, 0);
  sh.dispose();
});

test('store: account sync — newer account copy wins, local changes are saved (validated), a missing table is explained', async () => {
  const f = fakeDeps();
  f.state.cloud = { configured: true, signedIn: true, email: 'me@example.com' };
  const remote = M.initialDoc(U, [], NOW + 10_000).doc;
  f.state.remote = { ok: true, doc: { ...remote, lists: [...remote.lists, { id: 'wl_r', name: 'From account', symbols: ['ETHUSD', 'NOPE'] }], updatedAt: NOW + 10_000 } };
  const s = new M.WatchStore(f.deps);
  s.start(); await settle();
  const snap = s.getSnapshot();
  assert.equal(snap.sync.state, 'SYNCED');
  assert.deepEqual(snap.doc.lists.find(l => l.id === 'wl_r').symbols, ['ETHUSD'], 'remote documents are validated too');
  f.state.now += 20_000;
  s.createList('Local');
  f.runTimers(10); await settle();
  assert.ok(f.calls.put.length >= 1); assert.ok(f.calls.put.at(-1).lists.some(l => l.name === 'Local'));
  s.dispose();
  const g = fakeDeps();
  g.state.cloud = { configured: true, signedIn: true, email: 'me@example.com' };
  g.state.remote = { ok: false, error: 'missing_table' };
  const sg = new M.WatchStore(g.deps);
  sg.start(); await settle();
  assert.equal(sg.getSnapshot().sync.state, 'MISSING_TABLE');
  assert.match(sg.getSnapshot().sync.detail, /0004_watchlists\.sql/);
  sg.dispose();
});

test('store: search by name, class and broker symbol shows availability and never duplicates', async () => {
  const f = fakeDeps();
  f.state.broker = true;
  const s = new M.WatchStore(f.deps);
  const gold = await s.search('gold');
  assert.deepEqual(gold.map(h => h.inst.display), ['XAUUSD']);
  const cash = await s.search('US30Cash');
  assert.deepEqual(cash.map(h => h.inst.display), ['US30']);
  assert.equal(cash[0].brokerName, 'US30Cash');
  const oil = await s.search('XTI');
  assert.ok(oil.some(h => h.inst.display === 'USOIL'));
  const all = await s.search('');
  assert.equal(new Set(all.map(h => h.inst.display)).size, all.length);
  s.dispose();
});

/* ------------------------------------------------------------- mounted UI */
test('mounted terminal: header, summary, tabs, live table, detail panel, quick actions (prepare only), dialogs', async () => {
  const f = fakeDeps();
  f.state.quotes['EUR/USD'] = { price: 1.0841, bid: null, ask: null, at: NOW - 500 };
  f.state.analyses['EUR/USD|H1'] = analysis('EUR/USD', 'H1', Array.from({ length: 33 }, (_, i) => 1.08 + i * 0.0001), { start: Date.UTC(2026, 11, 14, 0) });
  f.state.analyses['EUR/USD|H4'] = analysis('EUR/USD', 'H4', [1.07, 1.08]);
  f.state.analyses['EUR/USD|D1'] = analysis('EUR/USD', 'D1', [1.06, 1.08]);
  const root = document.getElementById('watchlistRoot');
  const c = M.mountWatchlist(root, f.deps);
  c.start(); f.runTimers(3); await settle(10); c.refresh();
  const text = () => root.textContent;
  assert.match(text(), /WATCHLIST/); assert.match(text(), /Real-Time Market Monitoring & Instrument Tracking/);
  assert.ok(document.getElementById('watchLegacy').hidden, 'old blocks hidden, still in the page');
  assert.ok(document.getElementById('view-watch').classList.contains('wlx-host'));
  for (const t of ['All', 'Forex', 'Metals', 'Indices', 'Commodities', 'Crypto']) assert.ok([...root.querySelectorAll('[role=tab]')].some(b => b.textContent.startsWith(t)), t);
  const rows = () => [...root.querySelectorAll('tr.wlx-row')];
  assert.equal(rows().length, 19);
  const head = [...root.querySelectorAll('.wlx-table thead th')].map(th => th.textContent.replace(/[▲▼]/g, ''));
  for (const h of ['Symbol', 'Bid', 'Ask', 'Spread', 'Change', 'High', 'Low', 'Trend', 'RSI', 'Volatility', 'Signal', 'Action']) assert.ok(head.includes(h), h);
  const eur = rows().find(r => r.textContent.includes('EURUSD'));
  assert.match(eur.textContent, /1\.08410/, 'live last price'); assert.match(eur.textContent, /Bullish/);
  assert.match(rows().find(r => r.textContent.includes('USOIL')).textContent, /No provider/);
  [...root.querySelectorAll('[role=tab]')].find(b => b.textContent.startsWith('Metals')).click(); await settle();
  assert.deepEqual(rows().map(r => r.querySelector('.wlx-sym b').firstChild.textContent), ['XAUUSD', 'XAGUSD']);
  [...root.querySelectorAll('[role=tab]')].find(b => b.textContent.startsWith('All')).click(); await settle();
  const th = [...root.querySelectorAll('.wlx-th button')].find(b => b.textContent.startsWith('Symbol'));
  th.click(); await settle();
  assert.equal(rows()[0].querySelector('.wlx-sym b').firstChild.textContent, 'AUDUSD', 'sorted by symbol');
  rows().find(r => r.textContent.includes('EURUSD')).click(); await settle(4);
  const detail = root.querySelector('.wlx-detail');
  assert.ok(detail); assert.match(detail.textContent, /Technicals/); assert.match(detail.textContent, /EMA 200/); assert.match(detail.textContent, /Support/);
  assert.match(detail.textContent, /Public stream: last price only/);
  [...detail.querySelectorAll('button')].find(b => b.textContent.includes('Manual Trading')).click();
  assert.deepEqual(f.calls.nav.at(-1)[0], 'manual'); assert.equal(f.calls.nav.at(-1)[1].symbol, 'EUR/USD');
  [...detail.querySelectorAll('button')].find(b => b.textContent.includes('Chart')).click();
  assert.equal(f.calls.nav.at(-1)[0], 'chart');
  [...detail.querySelectorAll('button')].find(b => b.textContent.includes('Create alert')).click(); await settle();
  const dlg = document.querySelector('[role=dialog]');
  assert.ok(dlg && /Create alert/.test(dlg.textContent));
  [...dlg.querySelectorAll('button')].find(b => b.textContent === 'Save alert').click(); await settle();
  assert.match(document.querySelector('[role=dialog]').textContent, /Enter a number/, 'validation shown, nothing saved');
  document.querySelector('[role=dialog] [data-close]').click(); await settle();
  [...root.querySelectorAll('button')].find(b => b.textContent.includes('Add instrument')).click(); await settle(8);
  assert.match(document.querySelector('[role=dialog]').textContent, /Add instrument/);
  document.querySelector('[role=dialog] [data-close]').click(); await settle();
  [...root.querySelectorAll('button')].find(b => b.textContent.includes('Settings')).click(); await settle();
  assert.match(document.querySelector('[role=dialog]').textContent, /Email: not configured/);
  document.querySelector('[role=dialog] [data-close]').click(); await settle();
  c.dispose();
  assert.equal(document.getElementById('watchLegacy').hidden, false);
});

/* ------------------------------------------------------------- integration & safety (static) */
test('wiring: main.js mounts the terminal with the shared pipeline; the old Watchlist hooks are preserved', () => {
  const main = read('src/main.js'), html = read('index.html');
  assert.match(main, /import \{mountWatchlist\} from '\.\/watch\/mount\.tsx'/);
  assert.match(main, /function ensureWatchlistCentre\(\)/);
  assert.match(main, /analyze:sharedAnalysis,[\s\S]{0,2000}brokerQuotes:names=>bridge\.quoteBridge\(names\)/);
  assert.match(main, /case 'watch': renderWatch\(\); refreshWatchCentre\(\); break;/);
  assert.match(main, /if\(watchCentre&&view!=='watch'\)watchCentre\.stop\(\);/);
  assert.match(main, /tickUI\(\); checkStops\(\); watchTick\(\);/);
  assert.match(main, /cloudGetDoc\('watchlist_state'\)/);
  for (const id of ['watchlistRoot', 'watchLegacy', 'watchChips', 'watchLiveGrid', 'watchTvWrap', 'watchWidget', 'watchTvOutlooks']) assert.match(html, new RegExp('id="' + id + '"'), id);
  assert.match(main, /state\.view==='watch'&&tickN%2===0/);
  assert.match(read('tsconfig.json'), /src\/watch\/\*\*\/\*\.tsx/);
});

test('safety: the Watchlist has no order path and the migration is additive with owner-only RLS', () => {
  const files = readdirSync(join(root, 'src/watch'), { recursive: true }).filter(f => /\.(ts|tsx)$/.test(f));
  for (const f of files) {
    const src = read(join('src/watch', f));
    assert.ok(!/placeOrder|placeBridgeOrder|order_send|previewBridgeOrder|placePending|closeOrder|submitOrder/.test(src), f + ' has no order path');
    assert.ok(!/supabase\.co|eyJhbGci|service_role|sk_live/.test(src), f + ' has no credentials');
  }
  const sql = read('supabase/migrations/0004_watchlists.sql');
  assert.match(sql, /create table if not exists public\.watchlist_state/);
  assert.match(sql, /user_id uuid primary key/);
  assert.match(sql, /enable row level security/);
  for (const op of ['select', 'insert', 'update', 'delete']) assert.match(sql, new RegExp('for ' + op + ' to authenticated using \\(user_id = auth\\.uid\\(\\)\\)|for ' + op + ' to authenticated with check \\(user_id = auth\\.uid\\(\\)\\)'), op);
  assert.match(sql, /revoke all on public\.watchlist_state from anon, authenticated/);
  assert.ok(!/drop table|truncate|delete from|alter table public\.(analysis_history|alerts|signals|pattern_events)/i.test(sql), 'no destructive or unrelated change');
  const cloud = read('src/cloud.js');
  assert.match(cloud, /const DOC_TABLES = new Set\(\['watchlist_state'\]\)/);
  assert.match(cloud, /on_conflict=user_id/);
  assert.match(cloud, /user_id: auth\.session\.user\.id/);
});
