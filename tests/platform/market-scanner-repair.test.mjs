/*
 * Market Scanner repair (31 Dec 2026): one regression test per root cause.
 *
 *  1. Volatility counts did not reconcile ("0 high · 6 normal · 0 low" on 12 markets): stale analyses were
 *     counted, unmeasured markets were not shown, and the class came from fixed 1.3× / 0.7× cut-offs.
 *  2. A read that never settled held one of the two analysis slots for good (no deadline).
 *  3. store.scanNow had no overlap guard (only the header button did).
 *  4. canAnalyze ignored the timeframe: stock indices (Yahoo D1) were never analysed on any timeframe.
 *  5. A STRONG / VALID setup past its entry window still counted as an active opportunity.
 *  6. The opportunities card gave no reason when it showed 0; there was no opportunities list.
 *  7. Indicator votes used EMA 20/50/200 only (brief: EMA 9/21/50/200 and SMA 20/50/200).
 *  8. SCAN NOW replayed cached failures instead of reading them again.
 *  9. No diagnostics with reconciled totals.
 * Pure model and store tests; no network.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { volatilityState, VOLATILITY_METHOD as CANONICAL_METHOD, VOLATILITY_BASELINE } from '../../src/sniperdashboardmodel.js';
import { buildAnalysis } from '../../src/signalanalyzermodel.js';
import { analyzeTimeframe } from '../../server/lib/analyzer.js';
import { emaSeries } from '../../server/lib/indicators.js';
import { atrAligned } from '../../server/lib/indicatorseries.js';
import { INSTRUMENTS } from '../../server/lib/symbols.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'scanner-repair-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, [
  `export * from ${JSON.stringify(join(root, 'src/scanner/setupscore.ts'))};`,
  `export * from ${JSON.stringify(join(root, 'src/scanner/model.ts'))};`,
  `export { ScannerStore, ANALYSIS_DEADLINE_MS } from ${JSON.stringify(join(root, 'src/scanner/store.ts'))};`
].join('\n'));
const out = join(dir, 'scanner.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'neutral', outfile: out, logLevel: 'silent', nodePaths: [join(root, 'node_modules')] });
const S = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const NOW = Date.UTC(2026, 11, 15, 9, 0, 0);
const H = 3600;

/** Candles whose true range is `range(i)`; closes flat so the range is the only thing that moves. */
function candlesWithRanges(n, range, base = 1.1) {
  const out = [];
  for (let i = 0; i < n; i++) { const r = range(i); out.push({ time: i * H, open: base, high: base + r / 2, low: base - r / 2, close: base }); }
  return out;
}
const lastAtr = c => atrAligned(c, 14).filter(Number.isFinite).at(-1);

/* ------------------------------------------------------- 1. volatility */

test('volatility: the class is the percentile of ATR within its own history, not a fixed multiplier', () => {
  /* Ranges grow 0.5 % per candle: the newest ATR is the highest of its last 100 — clearly high for this market —
     but only ~1.2× the 50-candle median true range, so the old 1.3× rule called it NORMAL. */
  const rising = candlesWithRanges(260, i => 0.001 * (1.005 ** i));
  const v = volatilityState(rising, lastAtr(rising));
  assert.equal(v.label, 'ELEVATED');
  assert.ok(v.percentile >= 99, `percentile ${v.percentile}`);
  assert.equal(v.baseline, VOLATILITY_BASELINE);
  assert.ok(v.ratio > 0.7 && v.ratio < 1.3, `ratio ${v.ratio} sits inside the old NORMAL band`);
  const falling = candlesWithRanges(260, i => 0.004 * (0.995 ** i));
  assert.equal(volatilityState(falling, lastAtr(falling)).label, 'SUBDUED');
  /* A cycle: the newest ATR sits mid-distribution. */
  const cyc = candlesWithRanges(260, i => 0.001 * (1 + 0.5 * Math.sin(i / 9)));
  const mid = volatilityState(cyc, lastAtr(cyc));
  assert.ok(['NORMAL', 'ELEVATED', 'SUBDUED'].includes(mid.label));
  assert.equal(mid.label, mid.percentile >= 200 / 3 ? 'ELEVATED' : mid.percentile <= 100 / 3 ? 'SUBDUED' : 'NORMAL', 'class follows the terciles');
  assert.equal(v.method, CANONICAL_METHOD);
  assert.equal(S.VOLATILITY_METHOD, CANONICAL_METHOD, 'scanner shows the canonical method');
});

test('volatility: scale-free (each market judged by itself) and the source holds no fixed cut-off', () => {
  const c = candlesWithRanges(260, i => 0.001 * (1 + 0.4 * Math.sin(i / 7)));
  const big = c.map(k => ({ ...k, open: k.open * 50000, high: k.high * 50000, low: k.low * 50000, close: k.close * 50000 }));
  const a = volatilityState(c, lastAtr(c)), b = volatilityState(big, lastAtr(big));
  assert.equal(a.label, b.label); assert.equal(a.percentile, b.percentile);
  const src = readFileSync(join(root, 'src/sniperdashboardmodel.js'), 'utf8');
  const fn = src.slice(src.indexOf('export function volatilityState'), src.indexOf('export function marketAnalysis'));
  assert.doesNotMatch(fn, /ratio\s*>=\s*1\.3|ratio\s*<=\s*0\.7/, 'the old fixed thresholds are gone');
});

test('volatility: never substituted — missing ATR, short history, flat or malformed candles are UNAVAILABLE', () => {
  const c = candlesWithRanges(260, () => 0.001);
  assert.equal(volatilityState(c, null).label, 'UNAVAILABLE');
  assert.equal(volatilityState(c, 0).label, 'UNAVAILABLE');
  assert.equal(volatilityState(c.slice(0, 40), 0.001).label, 'UNAVAILABLE', 'fewer than 30 prior ATR values');
  assert.match(volatilityState(c.slice(0, 40), 0.001).detail, /baseline/);
  const flat = candlesWithRanges(260, () => 0);
  assert.equal(volatilityState(flat, 0.001).label, 'UNAVAILABLE');
  const bad = c.map((k, i) => (i === 250 ? { ...k, high: k.low - 1 } : k));
  assert.equal(volatilityState(bad, 0.001).label, 'UNAVAILABLE', 'high below low: rejected, not repaired');
  assert.equal(volatilityState(c, 0.001).ratio !== undefined, true);
});

test('volatility: buildAnalysis carries the percentile class and an EMA 21 equal to the shared EMA', () => {
  const gran = 3600, end = Math.floor(NOW / 1000 / gran) * gran;
  const candles = []; let p = 1.08;
  for (let i = 399; i >= 0; i--) { const o = p, c = p + Math.sin(i / 5) * 0.0009 + 0.00004; candles.push({ time: end - i * gran, open: o, high: Math.max(o, c) + 0.0003, low: Math.min(o, c) - 0.0003, close: c }); p = c; }
  const a = buildAnalysis({ symbol: 'EUR/USD', timeframe: 'H1', history: { source: 'Deriv public candles', candles }, analyze: analyzeTimeframe, nowMs: NOW });
  assert.equal(a.status, 'AVAILABLE');
  assert.ok(['ELEVATED', 'NORMAL', 'SUBDUED'].includes(a.volatility.label));
  assert.equal(typeof a.volatility.percentile, 'number');
  const closes = candles.filter(c => c.time * 1000 + gran * 1000 <= NOW).map(c => c.close);
  const ref = emaSeries(closes, 21).at(-1);
  assert.ok(Math.abs(a.ema21 - ref) < 1e-12, `ema21 ${a.ema21} vs ${ref}`);
});

/* ----------------------------------------------- rows and reconciliation */

const inst = sym => S.buildUniverse([{ s: sym, n: sym, d: 5, deriv: 'x' }])[0];
const fresh = { price: 1.1, at: NOW - 1000, changePct: 0.1 };
const clear = { phase: 'clear', detail: '' };
function analysis(over = {}) {
  return {
    status: 'AVAILABLE', symbol: 'EUR/USD', timeframe: 'H1', stale: false, price: 1.1, digits: 5, analysedAt: NOW - 1000,
    trend: 'UPTREND', direction: 'BULLISH', biasScore: 3, ema9: 1.0999, ema21: 1.0996, ema20: 1.0995, ema50: 1.098, ema200: 1.095,
    sma20: 1.0994, sma50: 1.0981, sma200: 1.0952, rsi: 61, macd: { line: 0.0004, signal: 0.0002, histogram: 0.0002 }, atr: 0.001,
    bb: { upper: 1.102, mid: 1.099, lower: 1.096 }, volatility: { label: 'NORMAL', ratio: 1, percentile: 50 }, structure: 'HIGHER_HIGHS',
    support: [1.098], resistance: [1.103], chart: [], ...over
  };
}
function row(sym, { signal = 'BUY', an = analysis({ symbol: sym }), expiresAt = null, raw } = {}) {
  return S.buildRow({
    inst: inst(sym), quote: fresh, market: { label: 'OPEN', tone: 'good', detail: '' }, pinned: false,
    raw: raw === undefined ? { symbol: sym, signal, bias: signal === 'SELL' ? 'bearish' : 'bullish', confidence: 74, entry: 1.1, stop_loss: signal === 'SELL' ? 1.1015 : 1.0985, tp1: signal === 'SELL' ? 1.09775 : 1.10225, mtf_signal: `${signal}_CONFIRMED`, ts: NOW - 30000, latest_candle_time: Math.floor((NOW - 60000) / 1000) } : raw,
    cell: { kind: 'wait', text: '', title: '', retry: false, live: null, liveText: '', source: 'test' },
    analysis: an, h4: an ? { ...an, timeframe: 'H4' } : null, d1: an ? { ...an, timeframe: 'D1' } : null, loading: false, calendar: clear, nowMs: NOW, expiresAt
  });
}

test('overview: every market in exactly one volatility, signal and direction bucket; stale analyses are not measured', () => {
  const rows = [
    row('EUR/USD', { an: analysis({ symbol: 'EUR/USD', volatility: { label: 'ELEVATED', ratio: 1.5 } }) }),
    row('GBP/USD', { signal: 'WAIT', an: analysis({ symbol: 'GBP/USD', volatility: { label: 'NORMAL', ratio: 1 }, direction: 'NEUTRAL' }) }),
    row('USD/JPY', { signal: 'SELL', an: analysis({ symbol: 'USD/JPY', volatility: { label: 'SUBDUED', ratio: 0.5 }, direction: 'BEARISH' }) }),
    row('AUD/USD', { an: analysis({ symbol: 'AUD/USD', stale: true, status: 'STALE', volatility: { label: 'ELEVATED', ratio: 2 } }) }),
    row('GBP/JPY', { an: null }),
    row('EUR/JPY', { raw: null, an: { status: 'UNAVAILABLE', symbol: 'EUR/JPY', timeframe: 'H1', detail: 'HTTP 429 Too Many Requests' } })
  ];
  const o = S.overview(rows);
  const v = o.volatility;
  assert.deepEqual([v.elevated, v.normal, v.subdued, v.unavailable], [1, 1, 1, 3], 'stale ELEVATED is not counted as measured');
  assert.equal(v.elevated + v.normal + v.subdued + v.unavailable, o.total);
  assert.equal(o.bullish + o.bearish + o.wait + o.noReading, o.total);
  assert.equal(o.tf.up + o.tf.down + o.tf.flat + o.tf.unmeasured, o.total);
  assert.equal(rows[3].volatility, null);
});

test('opportunities: an expired STRONG/VALID setup is EXPIRED, not active, and the empty list says why', () => {
  const live = row('EUR/USD', { expiresAt: NOW + 60000 });
  assert.ok(live.status === 'STRONG' || live.status === 'VALID', `fixture is a setup: ${live.status} ${live.score.summary}`);
  const gone = row('EUR/USD', { expiresAt: NOW - 1 });
  assert.equal(gone.status, 'EXPIRED');
  assert.match(gone.statusDetail, /entry window closed/);
  assert.deepEqual(S.activeOpportunities([live]).map(r => r.inst.symbol), ['EUR/USD']);
  assert.deepEqual(S.activeOpportunities([gone]), []);
  const o = S.overview([gone]);
  assert.equal(o.opportunities, 0); assert.equal(o.expired, 1); assert.match(o.opportunitiesWhy, /expired/);
  const allWait = S.overview([row('EUR/USD', { signal: 'WAIT' }), row('GBP/USD', { signal: 'WAIT' })]);
  assert.equal(allWait.opportunities, 0); assert.match(allWait.opportunitiesWhy, /WAIT on all 2/);
  assert.match(S.overview([row('EUR/USD', { raw: null })]).opportunitiesWhy, /No current engine reading/);
  assert.equal(S.overview([live]).opportunitiesWhy, '');
});

test('indicators: eight reads (RSI, MACD, EMA 9/21, EMA 50/200, SMA 20/50/200); one crossover alone cannot carry a setup', () => {
  const v = S.indicatorVotes(analysis());
  assert.equal(S.INDICATOR_READS, 8); assert.equal(v.available, 8); assert.equal(v.bull, 8);
  assert.ok(v.detail.some(d => d.startsWith('EMA 9/21')) && v.detail.some(d => d.startsWith('SMA 200')));
  const onlyCross = analysis({ rsi: null, macd: { line: null, signal: null, histogram: null }, ema50: null, ema200: null, sma20: null, sma50: null, sma200: null });
  const c = S.indicatorVotes(onlyCross); assert.equal(c.available, 1); assert.equal(c.bull, 1);
  const r = row('EUR/USD', { an: onlyCross });
  assert.ok(r.score.components.find(x => x.key === 'indicators').points <= 2, 'one of eight reads is worth at most 2 of 15');
  /* The engine decides BUY/SELL; a bullish crossover with a WAIT reading is never a setup. */
  const wait = row('EUR/USD', { signal: 'WAIT' });
  assert.ok(!['STRONG', 'VALID'].includes(wait.status));
});

test('failure codes come from the read error, never a secret', () => {
  assert.equal(S.failureCode('No answer within 45 s; the read was abandoned'), 'TIMEOUT');
  assert.equal(S.failureCode('HTTP 429 Too Many Requests'), 'RATE_LIMITED');
  assert.equal(S.failureCode('Candle 12 is out of order'), 'INVALID_DATA');
  assert.equal(S.failureCode('Deriv socket closed'), 'PROVIDER_ERROR');
});

/* -------------------------------------------------------------- store */

const CATALOGUE = INSTRUMENTS.map(I => ({ s: I.s, n: I.n, d: I.d, ...(I.deriv ? { deriv: I.deriv } : {}) }));
const INDICES = ['US30', 'NAS100', 'SPX500', 'GER40', 'UK100'];
function deps(over = {}) {
  const calls = { scan: 0, analyze: [] };
  const d = {
    instruments: CATALOGUE,
    quote: () => fresh,
    market: () => ({ label: 'OPEN', tone: 'good', detail: '' }),
    reading: s => ({ symbol: s, signal: 'WAIT', bias: 'neutral', confidence: 30, ts: NOW - 30000, data_source: 'Deriv public candles' }),
    signalCell: () => ({ kind: 'wait', text: 'Wait', title: '', retry: false, live: null, liveText: '', source: 'test' }),
    scanState: () => ({ busy: false, lastAt: NOW - 30000, failed: false, lastOkAt: NOW - 30000, lastMs: 4200 }),
    scanNow: () => { calls.scan += 1; },
    /* The Command Centre rule (src/main.js commandCanAnalyze): indices D1 only. */
    canAnalyze: (s, tf) => (INDICES.includes(s) ? tf === undefined || tf === 'D1' : true),
    analyze: async (s, tf, opts) => { calls.analyze.push([s, tf, !!opts?.retry]); return analysis({ symbol: s, timeframe: tf }); },
    connection: () => ({ backend: { state: 'CONNECTED', detail: '' }, feed: { state: 'CONNECTED', detail: '', lastTickAt: NOW }, mode: 'WEB', broker: 'Deriv' }),
    calendar: () => clear,
    lease: () => ({ expiresAt: NOW + 300000 }),
    notify: () => {}, openSignalAnalyzer: () => {},
    storage: null, now: () => NOW,
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 5)), clearTimeout: id => clearTimeout(id),
    ...over
  };
  return { d, calls };
}
const tick = (ms = 20) => new Promise(r => setTimeout(r, ms));

test('store: all 19 markets listed from the real catalogue; diagnostics reconcile; indices are analysed on D1', async () => {
  const { d, calls } = deps();
  const store = new S.ScannerStore(d); store.setAutomation({ autoScan: false }); store.start(); await tick(60);
  const snap = store.getSnapshot();
  assert.equal(snap.rows.length, S.SCANNER_UNIVERSE.length);
  assert.deepEqual(snap.missing, []);
  assert.ok(calls.analyze.some(([s, tf]) => s === 'US30' && tf === 'D1'), 'indices get their D1 analysis');
  assert.ok(!calls.analyze.some(([s, tf]) => INDICES.includes(s) && tf !== 'D1'), 'never an intraday request the server refuses');
  assert.equal(store.analysisState('US30', 'H1'), 'unsupported');
  const dg = S.diagnostics({ rows: snap.rows, timeframe: 'H1', state: s => store.analysisState(s, 'H1'), missing: snap.missing, failures: snap.failures, scan: snap.scan });
  assert.deepEqual(dg.reconciled, { analysis: true, signals: true, volatility: true, configured: true });
  assert.equal(dg.analysis.unsupported, INDICES.length);
  assert.equal(dg.analysis.analysed, S.SCANNER_UNIVERSE.length - INDICES.length);
  assert.equal(dg.scanMs, 4200);
  assert.ok(dg.notListed.some(n => n.symbol === 'WTI') && dg.notListed.some(n => n.symbol === 'AAPL'), 'unsupported markets are named, not hidden');
  store.dispose();
});

test('store: a market missing from the catalogue is reported as missing, and totals still reconcile', async () => {
  const { d } = deps({ instruments: CATALOGUE.filter(i => i.s !== 'XAG/USD') });
  const store = new S.ScannerStore(d); store.setAutomation({ autoScan: false }); store.start(); await tick(40);
  const snap = store.getSnapshot();
  assert.deepEqual(snap.missing, ['XAG/USD']);
  const dg = S.diagnostics({ rows: snap.rows, timeframe: 'H1', state: s => store.analysisState(s, 'H1'), missing: snap.missing, failures: [], scan: snap.scan });
  assert.equal(dg.listed + dg.missing.length, dg.configured); assert.equal(dg.reconciled.configured, true);
  store.dispose();
});

test('store: a read that never settles is abandoned at the deadline, logged as TIMEOUT, and frees its slot', async () => {
  const timers = [];
  const { d, calls } = deps({
    instruments: CATALOGUE.filter(i => ['EUR/USD', 'GBP/USD'].includes(i.s)), concurrency: 1,
    setTimeout: (fn, ms) => { if (ms === S.ANALYSIS_DEADLINE_MS) { timers.push(fn); return timers.length; } return setTimeout(fn, 1); },
    clearTimeout: id => { if (typeof id === 'number' && id <= timers.length) timers[id - 1] = null; else clearTimeout(id); },
    analyze: (s, tf, opts) => { calls.analyze.push([s, tf, !!opts?.retry]); return s === 'EUR/USD' && tf === 'H1' ? new Promise(() => {}) : Promise.resolve(analysis({ symbol: s, timeframe: tf })); }
  });
  const store = new S.ScannerStore(d); store.setAutomation({ autoScan: false }); store.start(); await tick();
  assert.equal(calls.analyze.length, 1, 'one slot, held by the hung read');
  assert.equal(store.analysisState('EUR/USD', 'H1'), 'loading');
  timers[0](); await tick(40);
  assert.equal(store.analysisState('EUR/USD', 'H1'), 'failed');
  const f = store.getSnapshot().failures;
  assert.equal(f.length, 1); assert.equal(f[0].code, 'TIMEOUT'); assert.equal(f[0].symbol, 'EUR/USD'); assert.equal(f[0].timeframe, 'H1');
  assert.ok(calls.analyze.length > 1, 'the queue moved on');
  store.dispose();
});

test('store: SCAN NOW never overlaps itself and re-reads failed series instead of replaying the failure', async () => {
  let release; let fail = true;
  const { d, calls } = deps({
    instruments: CATALOGUE.filter(i => i.s === 'EUR/USD'),
    scanNow: () => { calls.scan += 1; return new Promise(r => { release = r; }); },
    analyze: async (s, tf, opts) => { calls.analyze.push([s, tf, !!opts?.retry]); return fail && tf === 'H1' ? { status: 'UNAVAILABLE', symbol: s, timeframe: tf, detail: 'Deriv socket closed' } : analysis({ symbol: s, timeframe: tf }); }
  });
  const store = new S.ScannerStore(d); store.setAutomation({ autoScan: false }); store.start(); await tick();
  assert.equal(store.analysisState('EUR/USD', 'H1'), 'failed');
  assert.equal(store.getSnapshot().failures[0].code, 'PROVIDER_ERROR');
  fail = false;
  const a = store.scanNow(), b = store.scanNow();
  await tick();
  assert.equal(calls.scan, 1, 'the second press joins the running scan');
  assert.equal(store.getSnapshot().scan.busy, true);
  assert.ok(calls.analyze.some(([s, tf, retry]) => s === 'EUR/USD' && tf === 'H1' && retry), 'the failed H1 read is retried, bypassing the shared failure cache');
  release(); await Promise.all([a, b]); await tick();
  assert.equal(store.getSnapshot().scan.busy, false);
  assert.equal(store.analysisState('EUR/USD', 'H1'), 'ready');
  const c = store.scanNow(); await tick(); assert.equal(calls.scan, 2, 'a new scan starts once the first has finished');
  release(); await c;
  store.dispose();
});

test('wiring: the scanner uses the Command Centre coverage rule and reports scan duration', () => {
  const main = readFileSync(join(root, 'src/main.js'), 'utf8');
  const at = main.indexOf('marketScanner=mountMarketScanner(root,{');
  const block = main.slice(at, at + 3000);
  assert.match(block, /canAnalyze:\(sym,tf\)=>commandCanAnalyze\(sym,tf\)/);
  assert.match(block, /lastMs:mktScanMs\|\|null/);
  assert.doesNotMatch(block, /canAnalyze:sym=>\{const I=bySym\[sym\];return !!I&&\(!!I\.deriv/, 'the old index-blind rule is gone');
  /* Each universe market is a real catalogue instrument. */
  const known = new Set(INSTRUMENTS.map(i => i.s));
  for (const u of S.SCANNER_UNIVERSE) assert.ok(known.has(u.symbol), `${u.symbol} is in the app catalogue`);
  for (const n of S.SCANNER_NOT_LISTED) assert.ok(!S.SCANNER_UNIVERSE.some(u => u.symbol === n.symbol), `${n.symbol} is not listed`);
});

test('rendering: new panels render feed text as text only (no raw HTML injection)', () => {
  for (const f of ['OpportunitiesPanel.tsx', 'DiagnosticsPanel.tsx', 'Metrics.tsx']) {
    const src = readFileSync(join(root, 'src/scanner/components', f), 'utf8');
    assert.doesNotMatch(src, /dangerouslySetInnerHTML|innerHTML/, f);
  }
});
