/*
 * Market Scanner (src/scanner/**, React + TypeScript): the shared setup score,
 * readings validation, filters, history and the mounted terminal.
 *
 * The TypeScript sources are bundled with esbuild (as Vite does) and imported
 * here, so these tests exercise the exact code that ships in dist/.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';
import { maStrategy } from '../../server/lib/mastrategy.js';

const root = fileURLToPath(new URL('../../', import.meta.url));

/* One DOM for the whole file: React reads `window` / `document` when it is first imported. */
const dom = new JSDOM('<!doctype html><html><head></head><body><div id="root"></div></body></html>', { url: 'https://scanner.test/', pretendToBeVisual: true });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = false;

const dir = mkdtempSync(join(tmpdir(), 'scanner-test-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, [
  `export * from ${JSON.stringify(join(root, 'src/scanner/setupscore.ts'))};`,
  `export * from ${JSON.stringify(join(root, 'src/scanner/model.ts'))};`,
  `export * from ${JSON.stringify(join(root, 'src/scanner/history.ts'))};`,
  `export * from ${JSON.stringify(join(root, 'src/scanner/priceaction.ts'))};`,
  `export { mountMarketScanner } from ${JSON.stringify(join(root, 'src/scanner/mount.tsx'))};`,
  `export { ScannerStore } from ${JSON.stringify(join(root, 'src/scanner/store.ts'))};`
].join('\n'));
const out = join(dir, 'scanner.mjs');
await build({
  entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')]
});
const S = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

/* ------------------------------------------------------------- fixtures */

const NOW = Date.UTC(2026, 11, 15, 9, 0, 0); /* a Tuesday, London session */

function reading(over = {}) {
  return S.validReading({
    symbol: 'EUR/USD', signal: 'BUY', bias: 'bullish', confidence: 74, entry: 1.1, stop_loss: 1.0985, tp1: 1.10225, tp2: 1.104,
    votes: '1m +3 BUY · 5m +3 BUY · 1h +2 BUY', mtf_signal: 'BUY_CONFIRMED', data_source: 'Deriv public candles', tf: 'MTF 1m/5m/1h',
    ts: NOW - 30000, latest_candle_time: Math.floor((NOW - 60000) / 1000), ...over
  }, over.symbol || 'EUR/USD');
}

/* A rising H1 series: higher highs and higher lows, the last candle a bullish close above the prior high. */
function risingChart(n = 60, base = 1.09, step = 0.0002) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const o = base + i * step, c = o + step * 0.8;
    pts.push({ t: NOW - (n - i) * 3600000, o, h: c + step * 0.2, l: o - step * 0.2, c });
  }
  return pts;
}

function analysis(over = {}) {
  return {
    status: 'AVAILABLE', symbol: 'EUR/USD', timeframe: 'H1', stale: false, price: 1.1, digits: 5, analysedAt: NOW - 1000,
    trend: 'UPTREND', direction: 'BULLISH', biasScore: 3, ema20: 1.0995, ema50: 1.098, ema200: 1.095, rsi: 61,
    macd: { line: 0.0004, signal: 0.0002, histogram: 0.0002 }, atr: 0.001, bb: { upper: 1.102, mid: 1.099, lower: 1.096 },
    volatility: { label: 'NORMAL', ratio: 1 }, structure: 'HIGHER_HIGHS', support: [1.098], resistance: [1.103], chart: risingChart(), ...over
  };
}

const clear = { phase: 'clear', detail: '' };
const fresh = { price: 1.1002, at: NOW - 5000, changePct: 0.1 };

/* ------------------------------------------------------------- score */

test('the weighted score uses the agreed weights and class bands', () => {
  assert.deepEqual({ ...S.SCORE_WEIGHTS }, { htf: 20, priceAction: 20, setup: 20, indicators: 15, entry: 15, conditions: 10 });
  assert.equal(Object.values(S.SCORE_WEIGHTS).reduce((a, b) => a + b, 0), 100);
  const bands = [[100, 'STRONG'], [80, 'STRONG'], [79, 'VALID'], [70, 'VALID'], [69, 'WEAK'], [50, 'WEAK'], [49, 'NO TRADE'], [0, 'NO TRADE'], [null, 'NO TRADE']];
  for (const [score, cls] of bands) assert.equal(S.classify(score), cls, String(score));
  assert.equal(S.classify(95, ['Risk check failed']), 'NO TRADE', 'a failed critical or risk check overrides any score');
});

test('reward to risk comes only from ordered engine levels', () => {
  assert.equal(S.rewardRisk('BUY', 100, 98.5, 102.25), 1.5);
  assert.equal(S.rewardRisk('SELL', 100, 101.5, 97.75), 1.5);
  assert.equal(S.rewardRisk('BUY', 100, 101, 102), null, 'stop on the wrong side');
  assert.equal(S.rewardRisk('SELL', 100, 101, 102), null, 'target on the wrong side');
  assert.equal(S.rewardRisk('WAIT', 100, 99, 101), null);
  assert.equal(S.rewardRisk('BUY', null, 99, 101), null);
});

test('an aligned BUY scores every component within its weight and the total is their sum', () => {
  const s = S.setupScore({ reading: reading(), analysis: analysis(), h4: analysis({ timeframe: 'H4' }), d1: analysis({ timeframe: 'D1' }), calendar: clear, quote: fresh, nowMs: NOW });
  assert.deepEqual(s.overrides, []);
  assert.equal(s.side, 'BUY');
  assert.equal(s.rr, 1.5);
  assert.equal(s.components.length, 6);
  for (const c of s.components) assert.ok(c.points >= 0 && c.points <= c.weight, `${c.key} ${c.points}/${c.weight}`);
  assert.equal(s.score, s.components.reduce((a, c) => a + c.points, 0));
  const by = Object.fromEntries(s.components.map(c => [c.key, c.points]));
  assert.equal(by.htf, 20, 'H4 and D1 uptrends');
  assert.equal(by.setup, 8 + 4 + 6, 'ordered levels, R:R 1.5, engine confirmed');
  assert.equal(by.conditions, 10, 'calendar clear and normal volatility');
  assert.equal(by.entry, 15, 'H1 agrees and the live price is within 0.5 ATR of the entry');
  assert.ok(s.score >= 70, `aligned setup grades VALID or better (${s.score})`);
  assert.equal(s.cls, S.classify(s.score));
});

test('failed critical or risk checks force NO TRADE whatever the score', () => {
  const base = { reading: reading(), analysis: analysis(), h4: analysis(), d1: analysis(), calendar: clear, quote: fresh, nowMs: NOW };
  const cases = [
    ['news stand-aside', { calendar: { phase: 'aside', detail: 'USD CPI at 16:30 EAT' } }, /stand-aside|CPI/],
    ['selected timeframe against the side', { analysis: analysis({ direction: 'BEARISH', trend: 'DOWNTREND' }) }, /Critical confirmation failed/],
    ['live price past the stop', { quote: { price: 1.098, at: NOW - 1000, changePct: 0 } }, /past the stop/],
    ['reward below risk', { reading: reading({ tp1: 1.1005 }) }, /below the 1:1\.5 analysis minimum/],
    ['levels inconsistent', { reading: reading({ stop_loss: 1.101 }) }, /missing or inconsistent/],
    ['stale timeframe', { analysis: analysis({ stale: true }) }, /stale/],
    ['engine WAIT', { reading: reading({ signal: 'WAIT', wait_reason: 'MTF_CONFLICT' }) }, /WAIT/]
  ];
  for (const [name, over, why] of cases) {
    const s = S.setupScore({ ...base, ...over });
    assert.equal(s.cls, 'NO TRADE', name);
    assert.ok(s.overrides.some(o => why.test(o)), `${name}: ${s.overrides.join(' | ')}`);
  }
});

test('no validated reading, or a daily-only index reading, is not graded at all', () => {
  const none = S.setupScore({ reading: null, analysis: analysis(), h4: null, d1: null, calendar: clear, nowMs: NOW });
  assert.equal(none.score, null); assert.equal(none.cls, 'NO TRADE');
  const daily = S.setupScore({ reading: S.validReading({ symbol: 'US30', signal: 'WAIT', mtf_signal: 'DAILY_CONTEXT_ONLY', model: 'technical-daily' }, 'US30'), analysis: null, h4: null, d1: null, calendar: clear, nowMs: NOW });
  assert.equal(daily.score, null); assert.match(daily.summary, /Daily context only/);
  const broken = S.setupScore({ reading: S.validReading({ symbol: 'EUR/USD', error: 'STALE_DATA', detail: 'candles 82 min old' }, 'EUR/USD'), analysis: analysis(), h4: null, d1: null, calendar: clear, nowMs: NOW });
  assert.equal(broken.score, null); assert.match(broken.summary, /82 min old/);
});

test('a stale quote is never used for the entry check', () => {
  const s = S.setupScore({ reading: reading(), analysis: analysis(), h4: analysis(), d1: analysis(), calendar: clear, quote: { price: 1.1002, at: NOW - 10 * 60000, changePct: 0 }, nowMs: NOW });
  const entry = s.components.find(c => c.key === 'entry');
  assert.equal(entry.points, 9, 'only the timeframe agreement counts');
  assert.match(entry.detail, /no fresh live price/);
});

/* ------------------------------------------------------------- readings and rows */

test('engine readings are validated, never filled in', () => {
  assert.equal(S.validReading({ symbol: 'GBP/USD', signal: 'BUY' }, 'EUR/USD'), null, 'a reading for another market is refused');
  const r = reading();
  assert.equal(r.ok, true); assert.equal(r.tp3, null, 'the engine has no TP3: none is invented');
  const odd = S.validReading({ symbol: 'EUR/USD', signal: 'MAYBE', entry: -1, stop_loss: 'x' }, 'EUR/USD');
  assert.equal(odd.ok, false); assert.equal(odd.side, 'WAIT'); assert.equal(odd.entry, null); assert.equal(odd.stopLoss, null);
  assert.equal(S.validReading({ symbol: 'EUR/USD', signal: 'BUY', confidence: 140 }, 'EUR/USD').confidence, null);
});

test('scanner preserves source-backed per-timeframe strategy and records only the matching timeframe', () => {
  const strategy = maStrategy(Array.from({ length: 60 }, (_, i) => 1 + i / 100));
  const r = reading({ maStrategy: strategy, maStrategyTimeframe: 'M5', maStrategies: { m5: strategy, h1: strategy, m15: { direction: 'SELL' } } });
  assert.deepEqual(r.maStrategy, strategy); assert.equal(r.maStrategyTimeframe, 'M5'); assert.deepEqual(r.maStrategies, { M5: strategy, H1: strategy });
  const record = S.recordSetups([], [obs(r)], NOW).records[0];
  assert.deepEqual(record.maStrategy, strategy);
  assert.equal(S.recordSetups([], [{ ...obs(r), timeframe: 'M15' }], NOW).records[0].maStrategy, undefined);
  assert.equal(S.validReading({ signal: 'WAIT', maStrategy: { direction: 'BUY' } }, 'EUR/USD').maStrategy, undefined);
  const stale = S.validReading({ signal: 'WAIT', error: 'STALE_DATA', maStrategy: strategy, maStrategyTimeframe: 'M5', maStrategies: { m5: strategy } }, 'EUR/USD');
  assert.equal(stale.maStrategy.reason, 'STALE_DATA'); assert.equal(stale.maStrategies.M5.direction, 'HOLD');
  assert.equal(S.validReading({ signal: 'WAIT', error: 'FEED_ERROR', maStrategy: strategy, maStrategyTimeframe: 'M5' }, 'EUR/USD').maStrategy, undefined);
  const storage = value => ({ getItem: () => JSON.stringify(value) });
  assert.deepEqual(S.loadHistory(storage([record]))[0].maStrategy, strategy);
  assert.equal(S.loadHistory(storage([{ ...record, maStrategy: { direction: 'BUY' } }]))[0].maStrategy, undefined);
});

test('the universe is the 12 agreed markets plus silver, the other catalogue FX pairs and UK100, and a market missing from the catalogue is left out', () => {
  assert.deepEqual(S.SCANNER_UNIVERSE.map(u => u.display), ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY', 'GBPJPY', 'AUDUSD', 'US30', 'NAS100', 'US500', 'GER40', 'BTCUSD', 'ETHUSD',
    'XAGUSD', 'USDCHF', 'USDCAD', 'NZDUSD', 'EURJPY', 'EURGBP', 'UK100']);
  assert.equal(new Set(S.SCANNER_UNIVERSE.map(u => u.symbol)).size, S.SCANNER_UNIVERSE.length, 'no duplicate market');
  const u = S.buildUniverse([{ s: 'EUR/USD', n: 'Euro / US Dollar', d: 5, deriv: 'frxEURUSD' }, { s: 'US30', n: 'Wall Street 30', d: 1 }, { s: 'R_100', n: 'Volatility 100', d: 2 }]);
  assert.deepEqual(u.map(i => i.symbol), ['EUR/USD', 'US30']);
  assert.equal(u[0].publicFeed, true); assert.equal(u[1].publicFeed, false, 'index CFDs are live only through Exness MT5');
});

function row(symbol, over = {}) {
  const inst = S.buildUniverse([{ s: symbol, n: symbol, d: 5, deriv: 'x' }])[0];
  return S.buildRow({
    inst, quote: fresh, market: { label: 'OPEN', tone: 'good', detail: '' }, pinned: false,
    raw: { symbol, signal: 'BUY', bias: 'bullish', confidence: 70, entry: 1.1, stop_loss: 1.0985, tp1: 1.10225, mtf_signal: 'BUY_CONFIRMED', ts: NOW },
    cell: { kind: 'buy', text: 'Buy 70%', title: '', retry: false, live: null, liveText: '', source: 'test' },
    analysis: analysis({ symbol }), h4: analysis({ symbol }), d1: analysis({ symbol }), loading: false, calendar: clear, nowMs: NOW, ...over
  });
}

test('rows: stale data is shown as STALE and carries no direction', () => {
  const stale = row('EUR/USD', { raw: { symbol: 'EUR/USD', error: 'STALE_DATA', data_state: 'stale', detail: 'old candles' }, cell: { kind: 'wait', text: 'Wait', title: '', retry: false, live: null, liveText: '', source: '' } });
  assert.equal(stale.status, 'STALE');
  assert.equal(S.rowDirection(stale), 'WAIT');
  const staleTf = row('EUR/USD', { analysis: analysis({ stale: true }) });
  assert.equal(staleTf.status, 'STALE');
  const missing = row('EUR/USD', { raw: null, cell: { kind: 'unavailable', text: 'Unavailable', title: 'feed down', retry: true, live: null, liveText: '', source: '' } });
  assert.equal(missing.status, 'UNAVAILABLE');
  assert.equal(row('EUR/USD',{raw:null,analysis:analysis({status:'INVALID_DATA'})}).status,'INVALID_DATA');
  assert.equal(row('EUR/USD',{raw:null,analysis:analysis({status:'STALE',stale:true})}).status,'STALE');
  assert.equal(row('EUR/USD',{raw:{symbol:'EUR/USD',error:'DUPLICATE_CANDLES'}}).status,'INVALID_DATA');
});

test('filters: asset class, instrument, direction, minimum confidence and R:R narrow the table at once', () => {
  const rows = [row('EUR/USD'), row('BTC/USD'), row('XAU/USD', { raw: { symbol: 'XAU/USD', signal: 'WAIT', bias: 'neutral', ts: NOW } })];
  const f = (over) => S.applyFilters(rows, { ...S.DEFAULT_FILTERS, ...over }).map(r => r.inst.symbol);
  assert.deepEqual(f({}), ['EUR/USD', 'BTC/USD', 'XAU/USD']);
  assert.deepEqual(f({ assetClasses: ['Crypto'] }), ['BTC/USD']);
  assert.deepEqual(f({ instruments: ['XAU/USD'] }), ['XAU/USD']);
  assert.deepEqual(f({ direction: 'WAIT' }), ['XAU/USD']);
  assert.deepEqual(f({ direction: 'BUY' }), ['EUR/USD', 'BTC/USD']);
  assert.deepEqual(f({ minRR: 2 }), [], 'engine R:R is 1.5');
  assert.deepEqual(f({ minConfidence: 101 }), []);
  assert.deepEqual(f({ search: 'btc' }), ['BTC/USD']);
  const bad = S.sanitizeFilters({ timeframe: 'H7', direction: 'LONG', minConfidence: 900, instruments: ['EUR/USD', 'FAKE'] }, ['EUR/USD']);
  assert.equal(bad.timeframe, 'H1'); assert.equal(bad.direction, 'ALL'); assert.equal(bad.minConfidence, 100); assert.deepEqual(bad.instruments, ['EUR/USD']);
  /* Phase 1 (SIG-03): 0 still means "any"; a set minimum is never below the 1.5 analysis floor. */
  assert.equal(S.sanitizeFilters({ minRR: 0 }, []).minRR, 0);
  assert.equal(S.sanitizeFilters({ minRR: 1 }, []).minRR, 1.5);
  assert.equal(S.sanitizeFilters({ minRR: 2 }, []).minRR, 2);
});

test('a directional reading whose TP1 reward:risk is under the 1.5 analysis floor is NO TRADE', () => {
  const base = { analysis: analysis(), h4: analysis(), d1: analysis(), calendar: clear, quote: fresh, nowMs: NOW };
  const thin = S.setupScore({ ...base, reading: reading({ tp1: 1.1018 }) }); /* reward 0.0018 / risk 0.0015 = 1.2 */
  assert.equal(thin.rr, 1.2);
  assert.equal(thin.cls, 'NO TRADE');
  assert.ok(thin.overrides.some(o => /below the 1:1\.5 analysis minimum/.test(o)), thin.overrides.join(' | '));
  const ok = S.setupScore({ ...base, reading: reading() }); /* the engine's own 1.5 */
  assert.equal(ok.rr, 1.5);
  assert.ok(!ok.overrides.some(o => /analysis minimum/.test(o)));
});

/* ------------------------------------------------------------- price action */

test('stochastic matches a hand calculation', () => {
  const pts = Array.from({ length: 20 }, (_, i) => ({ t: i, o: 10 + i, h: 11 + i, l: 9 + i, c: 10.5 + i }));
  const st = S.stochastic(pts);
  /* Each 14-candle window: high = 11+i, low = 9+(i-13), close = 10.5+i → (14.5 / 15) × 100. */
  const expected = (14.5 / 15) * 100;
  assert.ok(Math.abs(st.k - expected) < 1e-9 && Math.abs(st.d - expected) < 1e-9, JSON.stringify(st));
  assert.equal(S.stochastic(pts.slice(0, 10)), null, 'too few candles: nothing is estimated');
  assert.deepEqual(S.stochastic(Array.from({ length: 20 }, (_, i) => ({ t: i, o: 1, h: 1, l: 1, c: 1 }))), { k: 50, d: 50 });
});

/* ------------------------------------------------------------- history */

function obs(r, over = {}) { return { reading: r, timeframe: 'H1', digits: 5, score: 72, cls: 'VALID', expiresAt: NOW + 300000, ...over }; }

test('history records each setup once, invalidates withdrawn ones and simulates TP / SL from fresh prices only', () => {
  const r = reading();
  let h = S.recordSetups([], [obs(r)], NOW);
  assert.equal(h.added.length, 1); assert.equal(h.records[0].status, 'ACTIVE');
  h = S.recordSetups(h.records, [obs(r)], NOW + 60000);
  assert.equal(h.added.length, 0, 'the same setup on the next scan is not a new signal');
  assert.equal(h.records.length, 1);

  /* No fresh price: nothing moves. */
  let f = S.followPrices(h.records, () => null, NOW + 120000);
  assert.equal(f.records[0].status, 'ACTIVE');
  f = S.followPrices(h.records, () => 1.1023, NOW + 120000);
  assert.equal(f.records[0].status, 'SIM_TP'); assert.match(f.records[0].note, /simulated, not a fill/);
  f = S.followPrices(h.records, () => 1.0984, NOW + 120000);
  assert.equal(f.records[0].status, 'SIM_SL');
  f = S.followPrices(h.records, () => 1.1001, NOW + 25 * 3600000);
  assert.equal(f.records[0].status, 'EXPIRED');

  const w = S.recordSetups(h.records, [obs(reading({ signal: 'WAIT' }))], NOW + 60000);
  assert.equal(w.records[0].status, 'INVALIDATED'); assert.match(w.records[0].note, /WAIT/);

  assert.equal(S.recordSetups([], [obs(reading({ ts: null, latest_candle_time: null }))], NOW).added.length, 0, 'an undated setup is not recorded');
  assert.equal(S.recordSetups([], [obs(reading({ signal: 'WAIT' }))], NOW).added.length, 0, 'a WAIT is not a setup');
});

test('history persists in storage and malformed records are dropped on load', () => {
  const mem = new Map();
  const storage = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)) };
  const h = S.recordSetups([], [obs(reading())], NOW);
  assert.equal(S.saveHistory(storage, h.records), true);
  assert.ok(mem.has(S.HISTORY_KEY));
  assert.deepEqual(S.loadHistory(storage), h.records);
  mem.set(S.HISTORY_KEY, JSON.stringify([...h.records, { id: 'x', symbol: 1 }, null, 'junk']));
  assert.equal(S.loadHistory(storage).length, 1);
  mem.set(S.HISTORY_KEY, '{not json');
  assert.deepEqual(S.loadHistory(storage), []);
});

/* ------------------------------------------------------------- mounted terminal */

const CATALOGUE = [
  ['XAU/USD', 2, 'frxXAUUSD'], ['EUR/USD', 5, 'frxEURUSD'], ['GBP/USD', 5, 'frxGBPUSD'], ['USD/JPY', 3, 'frxUSDJPY'], ['GBP/JPY', 3, 'frxGBPJPY'],
  ['AUD/USD', 5, 'frxAUDUSD'], ['US30', 1], ['NAS100', 1], ['SPX500', 1], ['GER40', 1], ['BTC/USD', 2, 'cryBTCUSD'], ['ETH/USD', 2, 'cryETHUSD'], ['R_100', 2, 'R_100']
].map(([s, d, deriv]) => ({ s, n: s, d, ...(deriv ? { deriv } : {}) }));

function deps(over = {}) {
  const calls = { scan: 0, analyze: 0, notify: [] };
  const mem = new Map();
  const d = {
    instruments: CATALOGUE,
    quote: s => (s.startsWith('EUR') ? fresh : { price: null, at: 0, changePct: null }),
    market: () => ({ label: 'OPEN', tone: 'good', detail: '' }),
    reading: s => (s === 'EUR/USD' ? { symbol: s, signal: 'BUY', bias: 'bullish', confidence: 74, entry: 1.1, stop_loss: 1.0985, tp1: 1.10225, tp2: 1.104, mtf_signal: 'BUY_CONFIRMED', ts: NOW - 30000, data_source: 'Deriv public candles' }
      : ['US30', 'NAS100', 'SPX500', 'GER40'].includes(s) ? { symbol: s, signal: 'WAIT', mtf_signal: 'DAILY_CONTEXT_ONLY', model: 'technical-daily', data_source: 'Yahoo Finance public daily data' }
      : { symbol: s, signal: 'WAIT', bias: 'neutral', confidence: 30, ts: NOW - 30000, data_source: 'Deriv public candles' }),
    signalCell: s => ({ kind: s === 'EUR/USD' ? 'buy' : 'wait', text: s === 'EUR/USD' ? 'Buy 74%' : 'Wait', title: '', retry: false, live: null, liveText: '', source: 'Deriv public candles' }),
    scanState: () => ({ busy: false, lastAt: NOW - 30000, failed: false }),
    scanNow: () => { calls.scan += 1; },
    canAnalyze: s => !['US30', 'NAS100', 'SPX500', 'GER40'].includes(s),
    analyze: async (s, tf) => { calls.analyze += 1; return analysis({ symbol: s, timeframe: tf }); },
    connection: () => ({ backend: { state: 'CONNECTED', detail: '' }, feed: { state: 'CONNECTED', detail: '', lastTickAt: NOW - 1000 }, mode: 'WEB', broker: 'Deriv' }),
    calendar: () => clear,
    lease: () => ({ expiresAt: NOW + 300000 }),
    notify: (title, body, kind) => calls.notify.push({ title, body, kind }),
    openSignalAnalyzer: () => {},
    storage: { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) },
    now: () => NOW,
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    clearTimeout: id => clearTimeout(id),
    ...over
  };
  return { d, calls };
}

const text = el => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
const tick = () => new Promise(r => setTimeout(r, 20));

test('scanner store reuses unchanged candles, supports H2 and retries invalid/stale evidence', async () => {
  let now=NOW, mode='valid'; const calls=[];
  const { d }=deps({ instruments:CATALOGUE.filter(i=>i.s==='EUR/USD'), concurrency:1, now:()=>now, setTimeout:()=>0, clearTimeout:()=>{}, analyze:async(s,tf)=>{calls.push([s,tf]);return mode==='invalid'&&tf==='H2'?{status:'INVALID_DATA',symbol:s,timeframe:tf,detail:'fixture invalid'}:mode==='stale'&&tf==='H2'?analysis({symbol:s,timeframe:tf,stale:true}):analysis({symbol:s,timeframe:tf});} });
  const store=new S.ScannerStore(d); store.setAutomation({autoScan:false}); store.start(); await tick();
  assert.equal(store.getSnapshot().analysesPending,0); assert.ok(calls.some(x=>x[1]==='H1'));
  store.setFilters({timeframe:'H2'}); await tick(); assert.equal(calls.filter(x=>x[1]==='H2').length,1);
  await store.scanNow(); await tick(); assert.equal(calls.filter(x=>x[1]==='H2').length,1,'same candle reused even without a snapshot');
  now+=7200000; mode='invalid'; await store.scanNow(); await tick(); assert.equal(calls.filter(x=>x[1]==='H2').length,2); assert.equal(store.analysis('EUR/USD','H2').status,'INVALID_DATA');
  mode='stale'; await store.scanNow(); await tick(); assert.equal(calls.filter(x=>x[1]==='H2').length,3); assert.equal(store.analysis('EUR/USD','H2').stale,true);
  mode='valid'; await store.scanNow(); await tick(); assert.equal(calls.filter(x=>x[1]==='H2').length,4); assert.equal(store.analysis('EUR/USD','H2').status,'AVAILABLE');
  store.dispose();
});

test('mounted: the 12 markets, real values only, no order controls, and the analysis panel', async () => {
  const host = document.createElement('div'); document.body.appendChild(host);
  const { d } = deps(), strategy = maStrategy(Array.from({ length: 60 }, (_, i) => 1 + i / 100));
  const rawReading = d.reading;
  d.reading = s => s === 'EUR/USD' ? { ...rawReading(s), maStrategy: strategy, maStrategyTimeframe: 'M5', maStrategies: { m5: strategy, h1: strategy } } : rawReading(s);
  const ctl = S.mountMarketScanner(host, d);
  try {
    ctl.start(); await tick(); ctl.refresh(); await tick();
    assert.match(text(host.querySelector('h1')), /MARKET SCANNER/);
    assert.match(text(host), /Real-Time Market Intelligence & Opportunity Detection/);
    const rows = host.querySelectorAll('#mktBody tr');
    assert.equal(rows.length, 12, 'R_100 is in the catalogue but not in the scanner universe');
    assert.deepEqual([...rows].map(r => r.querySelector('td[data-msig]').dataset.msig), ['XAU/USD', 'EUR/USD', 'GBP/USD', 'USD/JPY', 'GBP/JPY', 'AUD/USD', 'US30', 'NAS100', 'SPX500', 'GER40', 'BTC/USD', 'ETH/USD']);
    assert.match(text(host.querySelector('#mktBody td[data-msig="SPX500"]').closest('tr')), /US500/, 'SPX500 is shown as US500');
    for (const b of host.querySelectorAll('button')) assert.doesNotMatch(b.textContent, /^\s*(Trade|Buy now|Sell now|Place order|Execute)\s*$/i, 'no order controls on the scanner');
    const usd = host.querySelector('#mktBody td[data-msig="US30"]').closest('tr');
    assert.match(text(usd), /DAILY ONLY/);
    const gbp = host.querySelector('#mktBody td[data-msig="GBP/USD"]').closest('tr');
    assert.match(text(gbp.querySelector('td[data-label="Price"]')), /—/, 'no live quote: no price is shown');
    assert.match(text(host.querySelector('td[data-msig="EUR/USD"]')), /Buy 74%/);

    /* History records the setup with its final score, the one the table shows, not a score taken before the analyses arrived. */
    const hist = [...host.querySelectorAll('#msxHistoryBody tr')].find(tr => /EURUSD/.test(text(tr)));
    assert.ok(hist, 'the EUR/USD BUY setup is recorded');
    assert.match(text(hist.querySelector('[data-label="EMA 20/50 strategy"]')), /BUY \(\+1\)/);
    const tableScore = text(host.querySelector('#mktBody td[data-msig="EUR/USD"]').closest('tr').querySelector('td[data-label="Confidence"]')).match(/\d+/)[0];
    assert.match(text(hist), new RegExp(tableScore + '\\s*(STRONG|VALID|WEAK)'), text(hist));

    host.querySelector('#mktBody [data-view-analysis="EUR/USD"]').click(); await tick();
    const panel = host.ownerDocument.getElementById('msxPanel');
    assert.ok(panel, 'View Analysis opens the intelligence panel');
    assert.match(text(panel), /Trend/); assert.match(text(panel), /Momentum/); assert.match(text(panel), /Volatility/); assert.match(text(panel), /Price action/); assert.match(text(panel), /Multi-timeframe/);
    assert.match(text(panel), /EMA 20\/50 strategy/);
    assert.match(text(panel.querySelector('[data-mtf="M5"]')), /BUY \(\+1\)/);
    assert.match(text(panel.querySelector('[data-mtf="H1"]')), /BUY \(\+1\)/);
    const preview = panel.querySelector('#msxPreview');
    assert.match(text(preview), /Entry/); assert.match(text(preview), /TP3\s*Not provided by the engine/);
    assert.match(text(preview), /not an order/);
  } finally { ctl.dispose(); host.remove(); }
});

test('mounted: a disconnected feed is visible and filters update the table at once', async () => {
  const host = document.createElement('div'); document.body.appendChild(host);
  const { d } = deps({ connection: () => ({ backend: { state: 'CONNECTED', detail: '' }, feed: { state: 'DISCONNECTED', detail: 'price stream closed', lastTickAt: 0 }, mode: 'WEB', broker: 'Deriv' }) });
  const ctl = S.mountMarketScanner(host, d);
  try {
    ctl.start(); await tick(); ctl.refresh(); await tick();
    assert.match(text(host.querySelector('[role="alert"]')), /Data feed disconnected — price stream closed/);
    host.querySelector('[data-filter="asset"] [data-asset="Indices"]').click(); await tick();
    assert.equal(host.querySelectorAll('#mktBody tr').length, 4);
    host.querySelector('[data-filter="asset"] [data-asset="ALL"]').click(); await tick();
    assert.equal(host.querySelectorAll('#mktBody tr').length, 12);
  } finally { ctl.dispose(); host.remove(); }
});

/* ------------------------------------------------------------- shared score on other pages */

test('Signal Analyzer and Sniper show the scanner score as published, and never an old one as current', async () => {
  const { scannerScoreText, SCANNER_SCORE_MAX_AGE_MS } = await import('../../src/scannerscore.js');
  assert.equal(scannerScoreText(null, 'EUR/USD', NOW).state, 'NONE');
  assert.equal(scannerScoreText({ symbol: 'GBP/USD', score: 80, cls: 'STRONG', side: 'BUY', at: NOW }, 'EUR/USD', NOW).state, 'NONE', 'another market\'s score is never shown');
  const valid = scannerScoreText({ symbol: 'EUR/USD', score: 74, cls: 'VALID', side: 'BUY', timeframe: 'H1', at: NOW - 60000 }, 'EUR/USD', NOW);
  assert.equal(valid.state, 'SCORED'); assert.equal(valid.tone, 'gold');
  assert.equal(valid.text, '74/100 VALID · BUY · H1 · 11:59 EAT');
  const blocked = scannerScoreText({ symbol: 'EUR/USD', score: 88, cls: 'NO TRADE', side: 'BUY', timeframe: 'H1', at: NOW, overrides: ['Risk check: inside a stand-aside window.'] }, 'EUR/USD', NOW);
  assert.equal(blocked.state, 'NO TRADE'); assert.match(blocked.text, /^NO TRADE \(88\/100\) — Risk check: inside a stand-aside window\./);
  assert.equal(scannerScoreText({ symbol: 'EUR/USD', score: 74, cls: 'VALID', side: 'BUY', at: NOW - SCANNER_SCORE_MAX_AGE_MS - 1 }, 'EUR/USD', NOW).state, 'OLD');

  const { readFileSync } = await import('node:fs');
  const main = readFileSync(join(root, 'src/main.js'), 'utf8');
  assert.equal((main.match(/scannerScore: sym => \(state\.scannerScores && state\.scannerScores\[sym\]\) \|\| null/g) || []).length, 2, 'both pages read the scores the scanner published');
  assert.match(main, /publishScores:scores=>\{state\.scannerScores=scores;\}/);
  const sniper = readFileSync(join(root, 'src/sniperdashboard.js'), 'utf8');
  assert.match(sniper, /Sniper verifies independently/);
  assert.doesNotMatch(sniper.slice(sniper.indexOf('function paintScannerScore')), /st\.signal\s*=/, 'the scanner score never changes Sniper\'s own status');
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  assert.ok(html.includes('data-sa="sigScanner"') && html.includes('data-sd="signalScanner"'));
});
