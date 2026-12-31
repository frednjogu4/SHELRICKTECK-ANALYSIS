/*
 * Market Command Centre — signal integrity (src/command/store.ts and its wiring in src/main.js):
 *   - per-timeframe provider coverage: stock indices without a Deriv market are analysed on D1 (Yahoo daily,
 *     served by both the Worker and the PC server) and reported UNSUPPORTED on intraday frames, instead of the
 *     whole market being UNSUPPORTED;
 *   - a timeframe analysis that never settles cannot hold an analysis slot for good (deadline);
 *   - an analysis that is overdue for a re-read is shown as STALE, never as a current reading;
 *   - REFRESH re-reads failed series at once instead of replaying a cached failure.
 *
 * The TypeScript store is bundled with esbuild (as Vite does), so this is the code that ships in dist/.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { INSTRUMENTS, DERIV_CODE_MAP, PROVIDER_SYMBOLS } from '../../server/lib/symbols.js';
import { buildAnalysis } from '../../src/signalanalyzermodel.js';
import { analyzeTimeframe } from '../../server/lib/analyzer.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'command-signals-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, `export { CommandStore, ANALYSIS_DEADLINE_MS, STALE_GRACE_MS, START_DELAY_MS, CYCLE_MS, FAILED_TTL_MS } from ${JSON.stringify(join(root, 'src/command/store.ts'))};\n`);
const out = join(dir, 'store.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, logLevel: 'silent', nodePaths: [join(root, 'node_modules')] });
const C = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const NOW = Date.UTC(2026, 11, 15, 9, 0, 0); /* Tuesday 09:00 UTC */
const GRAN = { M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400 };

function candles(n, sec, end) {
  const list = [];
  let prev = 1.1;
  for (let i = 0; i < n; i++) {
    const c = 1.1 + 0.00005 * i + Math.sin(i / 5) * 0.0016;
    list.push({ time: end - (n - 1 - i) * sec, open: prev, high: Math.max(prev, c) + 0.0005, low: Math.min(prev, c) - 0.0005, close: c });
    prev = c;
  }
  return list;
}
function analysisFor(symbol, tf, nowMs) {
  const g = GRAN[tf];
  const end = Math.floor(nowMs / 1000 / g) * g - g;
  return { ...buildAnalysis({ symbol, timeframe: tf, history: { candles: candles(300, g, end), source: 'Fixture candles' }, analyze: analyzeTimeframe, nowMs }), symbol };
}

/** The Command Centre's coverage rule, evaluated from the real src/main.js function. */
const main = readFileSync(join(root, 'src/main.js'), 'utf8');
function extract(name) {
  const start = main.indexOf('function ' + name + '(');
  assert.ok(start >= 0, name + ' exists in src/main.js');
  let depth = 0, i = main.indexOf('{', start);
  for (; i < main.length; i++) { if (main[i] === '{') depth++; else if (main[i] === '}' && --depth === 0) break; }
  return main.slice(start, i + 1);
}
const bySym = Object.fromEntries(INSTRUMENTS.map((I) => [I.s, I]));
function coverage(brokerType = null) {
  const state = { broker: brokerType ? { type: brokerType } : null };
  return new Function('bySym', 'state', 'DERIV_CODE_MAP', 'PROVIDER_SYMBOLS', extract('commandCanAnalyze') + '\nreturn commandCanAnalyze;')(bySym, state, DERIV_CODE_MAP, PROVIDER_SYMBOLS);
}

function harness(over = {}) {
  let now = NOW;
  const timers = [];
  const calls = [];
  const deps = {
    instruments: INSTRUMENTS,
    quote: (s) => (bySym[s]?.deriv ? { price: 1.1, bid: null, ask: null, at: now - 2000 } : { price: null, bid: null, ask: null, at: 0 }),
    reading: () => null,
    signalCell: () => null,
    scanState: () => ({ busy: false, lastAt: NOW - 1000, failed: false }),
    scanNow: () => undefined,
    canAnalyze: coverage(),
    analyze: (s, tf, options) => { calls.push({ key: s + '|' + tf, options }); return Promise.resolve(analysisFor(s, tf, now)); },
    dailyCandles: () => Promise.resolve({ candles: candles(400, 86400, Math.floor(NOW / 86400000) * 86400 - 86400), source: 'Fixture daily' }),
    lease: () => ({ expiresAt: null }),
    setupScore: () => null,
    calendar: () => ({ entries: [], source: 'Fixture', fetchedAt: NOW, error: '' }),
    loadCalendar: () => undefined,
    news: () => ({ items: null, error: '' }),
    loadNews: () => undefined,
    headlineMarkets: () => [],
    feed: () => ({ status: 'live', detail: '', lastTickAt: now - 1000 }),
    broker: () => ({ hosted: true, transport: 'DISCONNECTED', broker: 'DISCONNECTED', mode: null, snapshotAt: null, execution: 'UNAVAILABLE', releaseCode: 'ANALYSIS_ONLY' }),
    probe: () => Promise.resolve({ ok: true, status: 200, body: {}, ms: 1, error: '' }),
    hosted: () => true,
    buildId: () => null,
    pinned: () => false,
    togglePin: () => undefined,
    openSignalAnalyzer: () => undefined,
    storage: null,
    now: () => now,
    setTimeout: (fn, ms) => { const t = { fn, at: now + ms, done: false }; timers.push(t); return t; },
    clearTimeout: (t) => { if (t) t.done = true; },
    ...over
  };
  const run = (ms) => { now += ms; for (const t of timers.filter((x) => !x.done && x.at <= now)) { t.done = true; t.fn(); } };
  return { deps, calls, run, timers, advance: (ms) => { now += ms; } };
}
const settle = async (n = 20) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 2)); };

test('coverage per timeframe: Deriv markets everywhere, stock indices on D1/W1 only, MT5 everywhere', () => {
  const can = coverage();
  for (const tf of ['M5', 'M15', 'M30', 'H1', 'H4', 'D1']) assert.equal(can('XAU/USD', tf), true, 'XAU/USD ' + tf);
  for (const s of ['US30', 'NAS100', 'SPX500', 'GER40', 'UK100']) {
    assert.equal(can(s), true, s + ' has at least one analysable timeframe');
    assert.equal(can(s, 'D1'), true, s + ' D1 comes from Yahoo daily');
    assert.equal(can(s, 'W1'), true, s + ' W1 is built from D1');
    for (const tf of ['M5', 'M15', 'M30', 'H1', 'H4']) assert.equal(can(s, tf), false, s + ' ' + tf + ' has no free intraday source');
  }
  assert.equal(can('USOIL'), false, 'not in the instrument catalogue');
  assert.equal(can('NOPE', 'D1'), false);
  const mt5 = coverage('mt5');
  assert.equal(mt5('NAS100', 'H1'), true, 'an MT5 terminal serves intraday index candles');
  /* The rule matches what the servers actually answer: both serve index D1 from Yahoo and refuse intraday with 422. */
  const worker = readFileSync(join(root, 'cloudflare/worker.js'), 'utf8');
  const app = readFileSync(join(root, 'server/app.js'), 'utf8');
  assert.match(worker, /if \(granularity !== 86400\) return responseJson\(\{ error: 'intraday_unavailable'/);
  assert.match(app, /if \(g !== 86400\) return res\.status\(422\)\.json\(\{ error: 'intraday_unavailable'/);
  assert.match(main, /canAnalyze:commandCanAnalyze,/);
});

test('a hosted Command Centre analyses NAS100 on D1, reports its intraday frames UNSUPPORTED, and never requests them', async () => {
  const f = harness();
  const store = new C.CommandStore(f.deps);
  try {
    store.start();
    store.selectChart('NAS100');
    f.run(C.START_DELAY_MS);
    await settle(60);
    const asked = f.calls.map((c) => c.key);
    assert.ok(asked.includes('NAS100|D1'), 'NAS100 D1 is requested');
    assert.ok(asked.includes('US30|D1') && asked.includes('GER40|D1'), 'watchlist indices get their D1 core frame');
    assert.ok(!asked.some((k) => /^(NAS100|US30|SPX500|GER40|UK100)\|(M5|M15|M30|H1|H4)$/.test(k)), 'no intraday index request: ' + asked.filter((k) => /^(NAS100|US30)/.test(k)).join(','));
    assert.equal(store.analysisState('NAS100', 'D1'), 'ready');
    assert.equal(store.analysisState('NAS100', 'H1'), 'unsupported');
    const snap = store.getSnapshot();
    const nas = snap.rows.find((r) => r.inst.symbol === 'NAS100');
    assert.notEqual(nas.dataStatus, 'UNSUPPORTED', 'the market is not unsupported: its D1 analysis exists');
    assert.equal(nas.tfs.D1.status, 'AVAILABLE');
    assert.equal(nas.loading, false, 'unsupported intraday frames do not keep the row loading forever');
    /* The selected chart (H1 by default) explains the daily-only coverage instead of a generic "no provider". */
    assert.equal(snap.chart.state, 'unsupported');
    assert.match(snap.chart.detail, /only daily candles/);
    store.setChartTf('D1');
    await settle();
    assert.equal(store.getSnapshot().chart.state, 'ready');
  } finally { store.dispose(); }
});

test('an analysis that never settles is abandoned at the deadline and does not freeze the queue', async () => {
  const hung = new Set(['XAU/USD|H1', 'XAU/USD|D1']);
  const f = harness();
  const base = f.deps.analyze;
  f.deps.analyze = (s, tf, o) => (hung.has(s + '|' + tf) ? (f.calls.push({ key: s + '|' + tf, options: o }), new Promise(() => {})) : base(s, tf, o));
  const store = new C.CommandStore(f.deps);
  try {
    store.start();
    f.run(C.START_DELAY_MS);
    await settle(40);
    const before = f.calls.length;
    assert.deepEqual(f.calls.slice(0, 2).map((c) => c.key).sort(), ['XAU/USD|D1', 'XAU/USD|H1'].sort(), 'both slots are held by the hung reads');
    assert.equal(before, 2, 'nothing else can start while both slots are held');
    f.run(C.ANALYSIS_DEADLINE_MS);
    await settle(60);
    assert.equal(store.analysisState('XAU/USD', 'H1'), 'failed');
    assert.match(store.analysis('XAU/USD', 'H1').detail, /Candle history could not be read/);
    assert.ok(f.calls.length > 10, 'the queue moved on after the deadline (' + f.calls.length + ' reads)');
  } finally { store.dispose(); }
});

test('an analysis overdue for a re-read is reported STALE, not as a current reading', async () => {
  const f = harness();
  const store = new C.CommandStore(f.deps);
  try {
    store.start();
    f.run(C.START_DELAY_MS);
    await settle(60);
    assert.equal(store.analysis('EUR/USD', 'H1').status, 'AVAILABLE');
    /* The page is left: nothing is re-read. Two hours later the cached H1 analysis is two candles behind. */
    store.stop();
    f.advance(2 * 3600_000);
    const a = store.analysis('EUR/USD', 'H1');
    assert.equal(a.status, 'STALE');
    assert.match(a.detail, /shown as stale/);
    store.refresh(); /* start() does the same on return, before any re-read answers */
    const row = store.getSnapshot().rows.find((r) => r.inst.symbol === 'EUR/USD');
    assert.equal(row.tfs.H1.status, 'STALE', 'the watchlist row carries the stale state too');
    /* D1 is still within its candle (+ grace): unchanged. */
    assert.equal(store.analysis('EUR/USD', 'D1').status, 'AVAILABLE');
    /* Coming back re-reads it, and the fresh analysis is current again. */
    store.start();
    f.run(0);
    await settle(80);
    assert.equal(store.analysis('EUR/USD', 'H1').status, 'AVAILABLE');
  } finally { store.dispose(); }
});

test('REFRESH asks for a new read of failed series only (retry bypasses the shared failure cache)', async () => {
  let fail = true;
  const f = harness();
  const base = f.deps.analyze;
  f.deps.analyze = (s, tf, o) => (s === 'GBP/USD' && tf === 'H1' && fail ? (f.calls.push({ key: s + '|' + tf, options: o }), Promise.reject(new Error('Deriv did not answer'))) : base(s, tf, o));
  const store = new C.CommandStore(f.deps);
  try {
    store.start();
    f.run(C.START_DELAY_MS);
    await settle(60);
    assert.equal(store.analysisState('GBP/USD', 'H1'), 'failed');
    fail = false;
    f.calls.length = 0;
    await store.refreshNow();
    await settle(80);
    const gbp = f.calls.find((c) => c.key === 'GBP/USD|H1');
    assert.deepEqual(gbp?.options, { retry: true }, 'the failed series is re-read with retry');
    const eur = f.calls.find((c) => c.key === 'EUR/USD|H1');
    assert.ok(eur && eur.options === undefined, 'a successful series is not forced');
    assert.equal(store.analysisState('GBP/USD', 'H1'), 'ready');
  } finally { store.dispose(); }
});

test('sharedAnalysis replays a cached failure normally but re-reads it on retry; successes and reads in flight stay shared', async () => {
  let reads = 0, outcome = 'fail';
  const scannerAnalysis = () => { reads++; return outcome === 'fail' ? Promise.reject(new Error('no answer')) : Promise.resolve({ status: 'AVAILABLE' }); };
  const make = new Function('scannerAnalysis', 'SA_TIMEFRAMES', 'sharedAnalyses',
    extract('sharedAnalysisExpiry') + '\n' + extract('sharedAnalysis') + '\nreturn sharedAnalysis;');
  const shared = make(scannerAnalysis, { H1: 3600 }, new Map());
  await shared('EUR/USD', 'H1').catch(() => null);
  await shared('EUR/USD', 'H1').catch(() => null);
  assert.equal(reads, 1, 'a failure is cached for a minute');
  outcome = 'ok';
  assert.equal((await shared('EUR/USD', 'H1', { retry: true })).status, 'AVAILABLE');
  assert.equal(reads, 2, 'retry re-reads the failed series');
  await shared('EUR/USD', 'H1', { retry: true });
  assert.equal(reads, 2, 'retry never forces a re-read of a cached success');
});
