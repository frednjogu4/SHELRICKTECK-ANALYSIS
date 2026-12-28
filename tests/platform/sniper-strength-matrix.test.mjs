/*
 * Timeframe Strength Matrix on Sniper Entry (src/strategy/matrix.ts,
 * matrixmount.tsx, MatrixCard.tsx), bundled with esbuild as Vite does.
 * Checks: seven timeframes loaded independently for the selected instrument,
 * genuine H3 from H1, one request per served timeframe, the rows equal the
 * Strategy Builder engine's output, N/A (never a guess) when a timeframe is
 * missing, the boundary-aware cache, settings shared with Strategy Builder,
 * instrument changes never showing one market's readings under another's
 * name, refresh only while Sniper Entry is open and visible, no execution
 * path, and the static wiring in index.html / main.js.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
const dom = new JSDOM('<!doctype html><html><head></head><body><div class="sd"><section id="sdMatrix"><div id="sniperStrengthMatrixRoot"></div></section></div></body></html>', { url: 'http://127.0.0.1:8788/app', pretendToBeVisual: true });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = false;

const dir = mkdtempSync(join(tmpdir(), 'strength-matrix-'));
const entry = join(dir, 'entry.ts');
const src = (p) => JSON.stringify(join(root, 'src/strategy', p));
writeFileSync(entry, [
  `export * from ${src('matrix.ts')};`,
  `export { mountStrengthMatrix, MATRIX_AUTO_MS } from ${src('matrixmount.tsx')};`,
  `export { analyze } from ${src('engine.ts')};`,
  `export { DEFAULT_CONFIG, configVersion } from ${src('config.ts')};`,
  `export { STORAGE_KEYS, TFS, TF_SEC } from ${src('types.ts')};`,
  `export { RAW_CACHE_SEC } from ${src('store.ts')};`
].join('\n'));
const out = join(dir, 'm.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const NOW = Math.floor(Date.UTC(2026, 10, 24, 10, 7, 30) / 1000); /* Tuesday, London session */
const settle = (ms = 15) => new Promise(r => setTimeout(r, ms));
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const dailyBreak = t => new Date(t * 1000).getUTCHours() === 21;
function rows(g, n, { now = NOW, base = 2640, seed = 3 } = {}) {
  const r = rng(seed + g), outRows = [], times = [];
  for (let t = Math.floor(now / g) * g; times.length < n; t -= g) if (g > 3600 || !dailyBreak(t)) times.push(t);
  times.reverse();
  let p = base;
  for (const t of times) { const o = p, c = +(o * (1 + (r() - 0.49) * 0.004)).toFixed(5); outRows.push({ time: t, open: o, high: +(Math.max(o, c) * 1.001).toFixed(5), low: +(Math.min(o, c) * 0.999).toFixed(5), close: c }); p = c; }
  return outRows;
}
function fakeCandles({ fail = () => false, source = 'deriv-public', clock = () => NOW } = {}) {
  const calls = [];
  return {
    calls,
    candles: async (symbol, g, n) => {
      calls.push([symbol, g, n]);
      if (fail(symbol, g)) throw new Error('history unavailable');
      return { source: typeof source === 'function' ? source(g) : source, candles: rows(g, n, { now: clock(), base: symbol === 'EUR/USD' ? 1.08 : 2640, seed: symbol.length }) };
    }
  };
}
const memStorage = (init = {}) => { const m = new Map(Object.entries(init)); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; };

/* ------------------------------------------------------------------ model */

test('seven timeframes load independently for the selected instrument; H3 is built from H1, never requested', async () => {
  const d = fakeCandles();
  const r = await M.loadMatrixSeries(d, 'EUR/USD', M.DEFAULT_CONFIG, NOW);
  assert.deepEqual(Object.keys(r.series).sort(), ['D1', 'H1', 'H3', 'H4', 'M1', 'M15', 'M5']);
  assert.deepEqual(d.calls.map(c => c[1]).sort((a, b) => a - b), [60, 300, 900, 3600, 14400, 86400], 'one request per served timeframe');
  assert.ok(d.calls.every(c => c[0] === 'EUR/USD'), 'every request is for the selected instrument');
  for (const tf of M.TFS) for (let i = 1; i < r.series[tf].candles.length; i++) assert.equal((r.series[tf].candles[i].t - r.series[tf].candles[i - 1].t) % M.TF_SEC[tf], 0, tf + ' aligned to its own period');
  assert.equal(r.series.H3.derived.from, 'H1');
  assert.ok(r.series.H3.candles.every(c => c.t % 10800 === 0), 'H3 candles start on 3-hour boundaries');
  assert.equal(r.feed, 'Deriv public candles');
  assert.match(r.sources.H3, /aggregated from closed H1/);
  assert.match(r.sources.M5, /Deriv public candles · via the app server/);
  assert.equal(r.note, null);
});

test('rows are exactly the Strategy Builder engine output, reproducible, with weights totalling 100', async () => {
  const v1 = await M.buildMatrix(fakeCandles(), 'XAU/USD', null, NOW);
  const v2 = await M.buildMatrix(fakeCandles(), 'XAU/USD', null, NOW);
  assert.equal(v1.hash, v2.hash, 'same candles + settings → same analysis');
  const load = await M.loadMatrixSeries(fakeCandles(), 'XAU/USD', M.DEFAULT_CONFIG, NOW);
  const a = M.analyze({ series: load.series, config: M.DEFAULT_CONFIG, nowSec: NOW, price: null, sample: false, symbol: 'XAU/USD' });
  assert.deepEqual(v1.rows.map(r => r.tf), ['D1', 'H4', 'H3', 'H1', 'M15', 'M5', 'M1']);
  for (const r of v1.rows) {
    const t = a.tfs[r.tf];
    assert.deepEqual([r.dir, r.bull, r.bear, r.strength, r.coverage, r.trend, r.confirmation], [t.dir, t.bull, t.bear, t.strength, t.coverage, t.trend, t.confirmation], r.tf);
    assert.equal(r.components.length, 7);
    if (r.bull !== null) assert.ok(r.bull + r.bear <= 100, 'bull and bear are separate shares');
  }
  assert.equal(v1.rows.reduce((s, r) => s + r.weight, 0), 100);
  assert.deepEqual([v1.overall.classification, v1.overall.bull, v1.overall.bear], [a.overall.classification, a.overall.bull, a.overall.bear]);
  assert.equal(v1.symbol, 'XAU/USD');
  assert.equal(v1.configVersion, M.configVersion(M.DEFAULT_CONFIG));
});

test('a missing timeframe shows N/A and counts toward neither side; nothing is fabricated', async () => {
  const v = await M.buildMatrix(fakeCandles({ fail: (s, g) => g === 900 }), 'XAU/USD', null, NOW);
  const m15 = v.rows.find(r => r.tf === 'M15');
  assert.equal(m15.status, 'UNAVAILABLE');
  assert.equal(m15.dir, 'INSUFFICIENT');
  assert.equal(m15.bull, null); assert.equal(m15.strength, null); assert.equal(m15.structure, null); assert.equal(m15.lastBreak, null);
  assert.equal(m15.momentum, 'UNAVAILABLE');
  assert.match(m15.reason, /XAU\/USD M15: history unavailable/);
  assert.equal(m15.source, null);
  for (const r of v.rows.filter(r => r.tf !== 'M15')) assert.equal(r.status, 'OK', r.tf + ' still analysed on its own data');
  assert.ok(v.overall.coverage <= 90, 'weighted coverage drops by the missing weight');
  /* H1 missing → H3 missing too (never replaced by H4) */
  const noH1 = await M.buildMatrix(fakeCandles({ fail: (s, g) => g === 3600 }), 'XAU/USD', null, NOW);
  assert.equal(noH1.rows.find(r => r.tf === 'H3').status, 'UNAVAILABLE');
  assert.match(noH1.rows.find(r => r.tf === 'H3').reason, /built from H1/);
  /* everything missing → INSUFFICIENT DATA, no direction forced */
  const none = await M.buildMatrix(fakeCandles({ fail: () => true }), 'OIL/USD', null, NOW);
  assert.equal(none.overall.classification, 'INSUFFICIENT DATA');
  assert.equal(none.overall.bull, null);
  assert.ok(none.rows.every(r => r.bull === null && r.dir === 'INSUFFICIENT'));
  assert.equal(none.feed, 'Unavailable');
});

test('M15 and slower are reused only until their candle closes (max 180 s); M5 / M1 always re-read; failures and other instruments are never reused', async () => {
  const d = fakeCandles();
  const cache = new Map();
  await M.loadMatrixSeries(d, 'XAU/USD', M.DEFAULT_CONFIG, NOW, cache);
  assert.equal(d.calls.length, 6);
  await M.loadMatrixSeries(d, 'XAU/USD', M.DEFAULT_CONFIG, NOW + 60, cache);
  assert.deepEqual(d.calls.slice(6).map(c => c[1]).sort((a, b) => a - b), [60, 300], 'NOW+60 is inside the same M15 candle');
  const m15Boundary = Math.ceil((NOW + 61) / 900) * 900;
  const before = d.calls.length;
  await M.loadMatrixSeries(d, 'XAU/USD', M.DEFAULT_CONFIG, m15Boundary + 1, cache);
  assert.ok(d.calls.slice(before).some(c => c[1] === 900), 'M15 re-read after its candle closed');
  const b2 = d.calls.length;
  await M.loadMatrixSeries(d, 'XAU/USD', M.DEFAULT_CONFIG, m15Boundary + 1 + M.RAW_CACHE_SEC, cache);
  assert.ok(d.calls.slice(b2).some(c => c[1] === 86400), 'D1 re-read once the cache window passes');
  const b3 = d.calls.length;
  await M.loadMatrixSeries(d, 'EUR/USD', M.DEFAULT_CONFIG, m15Boundary + 2 + M.RAW_CACHE_SEC, cache);
  assert.equal(d.calls.slice(b3).filter(c => c[0] === 'EUR/USD').length, 6, 'cache is per instrument');
  let n = 0;
  const flaky = { candles: async (s, g, c) => { if (g === 14400 && n++ === 0) throw new Error('down'); return { source: 'deriv-public', candles: rows(g, c) }; } };
  const c2 = new Map();
  const first = await M.loadMatrixSeries(flaky, 'XAU/USD', M.DEFAULT_CONFIG, NOW, c2);
  assert.equal(first.series.H4.status, 'UNAVAILABLE');
  const second = await M.loadMatrixSeries(flaky, 'XAU/USD', M.DEFAULT_CONFIG, NOW + 30, c2);
  assert.equal(second.series.H4.status, 'OK', 'a failed read is not cached');
});

test('uses the Strategy Builder settings when saved, the defaults otherwise, and labels feeds honestly', async () => {
  const custom = { ...M.DEFAULT_CONFIG, tfWeights: { D1: 30, H4: 20, H3: 15, H1: 15, M15: 10, M5: 5, M1: 5 } };
  const st = memStorage({ [M.STORAGE_KEYS.config]: JSON.stringify({ config: custom, audit: [] }) });
  const v = await M.buildMatrix(fakeCandles(), 'XAU/USD', st, NOW);
  assert.equal(v.configVersion, M.configVersion(M.matrixConfig(st).config));
  assert.notEqual(v.configVersion, M.configVersion(M.DEFAULT_CONFIG));
  assert.equal(v.rows.find(r => r.tf === 'D1').weight, 30);
  const broken = M.matrixConfig(memStorage({ [M.STORAGE_KEYS.config]: '{not json' }));
  assert.equal(broken.config, M.DEFAULT_CONFIG);
  assert.match(broken.note, /could not be read/);
  assert.equal(M.feedOf('Deriv public feed, read by this browser'), 'Deriv public candles');
  const mixed = await M.loadMatrixSeries(fakeCandles({ source: g => (g >= 3600 ? 'deriv-public' : 'Some other vendor') }), 'XAU/USD', M.DEFAULT_CONFIG, NOW);
  assert.match(mixed.note, /different feeds/);
});

/* ------------------------------------------------------------------ mounted UI */

function mount({ candles = fakeCandles(), symbol = 'XAU/USD', hidden = false, storage = null } = {}) {
  const host = dom.window.document.getElementById('sniperStrengthMatrixRoot');
  const t = { now: NOW * 1000, hidden, symbol };
  const intervals = [];
  const ctrl = M.mountStrengthMatrix(host, {
    candles: candles.candles, symbol: () => t.symbol, storage, now: () => t.now, hidden: () => t.hidden,
    setInterval: fn => { intervals.push(fn); return intervals.length; }, clearInterval: id => { intervals[id - 1] = null; },
    debounceMs: 1
  });
  return { host, t, ctrl, candles, intervals, tick: () => intervals.forEach(fn => fn?.()), q: s => host.querySelector(s), qa: s => [...host.querySelectorAll(s)] };
}

test('mounted matrix: seven rows in order, summary, N/A row, text-only provider strings, no execution control', async () => {
  const f = mount({ candles: fakeCandles({ fail: (s, g) => g === 300, source: '<img src=x onerror=alert(1)> deriv-public' }) });
  try {
    f.ctrl.start(); await settle(40);
    assert.equal(f.q('.sdm').dataset.sdmState, 'READY');
    assert.deepEqual(f.qa('[data-sdm-row]').map(r => r.dataset.sdmRow), ['D1', 'H4', 'H3', 'H1', 'M15', 'M5', 'M1']);
    assert.equal(f.q('[data-sdm="symbol"]').textContent, 'XAU/USD');
    assert.ok(f.q('[data-sdm="overall"]').textContent.length > 3);
    const m5 = f.q('[data-sdm-row="M5"]');
    assert.equal(m5.dataset.status, 'UNAVAILABLE');
    assert.equal(m5.querySelector('[data-sdm-strength]').textContent, 'N/A');
    assert.match(f.host.textContent, /M5: XAU\/USD M5: history unavailable/);
    assert.equal(f.host.querySelector('img'), null, 'provider text is never parsed as HTML');
    assert.match(f.host.textContent, /not a probability of profit and not an instruction/);
    for (const b of f.qa('button')) assert.doesNotMatch(b.textContent, /\b(buy|sell|place|execute|submit|close|modify|order)\b/i, b.textContent);
    /* opening a timeframe shows how it was scored */
    f.q('[data-sdm-row="H1"] .sdm-tf').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); await settle();
    assert.equal(f.q('[data-sdm-row="H1"] .sdm-tf').getAttribute('aria-expanded'), 'true');
    assert.equal(f.qa('#sdm-detail-H1 [data-sdm-component]').length, 7);
  } finally { f.ctrl.dispose(); }
});

test('changing the instrument clears the old readings at once and drops a late answer for the old one', async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  const base = fakeCandles();
  const slow = { calls: base.calls, candles: async (s, g, n) => { if (s === 'XAU/USD') await gate; return base.candles(s, g, n); } };
  const f = mount({ candles: slow });
  try {
    f.ctrl.start(); await settle();
    assert.equal(f.q('.sdm').dataset.sdmState, 'LOADING');
    f.t.symbol = 'EUR/USD'; f.ctrl.setSymbol('EUR/USD'); await settle(40);
    release(); await settle(40);
    assert.equal(f.q('[data-sdm="symbol"]').textContent, 'EUR/USD');
    assert.equal(f.ctrl.snapshot().view.symbol, 'EUR/USD', 'the late XAU/USD answer was dropped');
    assert.ok(base.calls.some(c => c[0] === 'EUR/USD'));
  } finally { f.ctrl.dispose(); }
});

test('refreshes every 60 s only while Sniper Entry is open and the tab is visible', async () => {
  const f = mount();
  try {
    f.ctrl.start(); await settle(40);
    const reads = () => f.candles.calls.filter(c => c[1] === 60).length;
    assert.equal(reads(), 1);
    f.t.now += 30000; f.tick(); await settle(30);
    assert.equal(reads(), 1, 'no refresh before 60 s');
    f.t.now += 31000; f.tick(); await settle(30);
    assert.equal(reads(), 2, 'refreshes after 60 s');
    f.t.hidden = true; f.t.now += 61000; f.tick(); await settle(30);
    assert.equal(reads(), 2, 'never while the tab is hidden');
    f.t.hidden = false;
    f.ctrl.stop();
    assert.equal(f.intervals.filter(Boolean).length, 0, 'timer cleared when Sniper Entry is left');
    assert.match(f.q('[data-sdm="meta"]').textContent, /Paused/);
    f.t.now += 120000; f.tick(); await settle(30);
    assert.equal(reads(), 2);
    f.ctrl.start(); await settle(40);
    assert.equal(reads(), 3, 'returning to Sniper Entry after the interval refreshes at once');
  } finally { f.ctrl.dispose(); }
  const h = mount({ hidden: true });
  try { h.ctrl.start(); await settle(30); assert.equal(h.candles.calls.length, 0, 'no request while hidden'); } finally { h.ctrl.dispose(); }
});

test('a failed build shows UNAVAILABLE with a retryable refresh, never stale readings', async () => {
  const bad = { calls: [], candles: async () => { throw new Error('history unavailable'); } };
  const f = mount({ candles: bad });
  try {
    f.ctrl.start(); await settle(40);
    assert.equal(f.q('.sdm').dataset.sdmState, 'UNAVAILABLE');
    assert.ok(f.qa('[data-sdm-row]').every(r => r.querySelector('[data-sdm-strength]').textContent === 'N/A'));
    assert.equal(f.q('[data-sdm="refresh"]').disabled, false);
  } finally { f.ctrl.dispose(); }
});

/* ------------------------------------------------------------------ static wiring */

test('index.html, main.js and the matrix modules: one root on Sniper Entry, app history path, no order path', () => {
  const html = read('index.html');
  const start = html.indexOf('<section class="view" id="view-automation"');
  const view = html.slice(start, html.indexOf('<!-- ======= SETTINGS ======= -->', start));
  assert.equal((html.match(/id="sniperStrengthMatrixRoot"/g) || []).length, 1);
  assert.ok(view.includes('id="sniperStrengthMatrixRoot"'), 'the matrix lives on Sniper Entry');
  assert.match(view, /data-sd-jump="sdMatrix">Strength matrix</);
  assert.ok(view.indexOf('id="sdMatrix"') < view.indexOf('id="sdMarket"'), 'the matrix sits above the market card');
  const main = read('src/main.js');
  assert.match(main, /import \{mountStrengthMatrix\} from '\.\/strategy\/matrixmount\.tsx';/);
  assert.match(main, /if\(strengthMatrixController\)\{ if\(view==='automation'&&!sniperCommand\)strengthMatrixController\.start\(\); else strengthMatrixController\.stop\(\); \}/);
  assert.match(main, /candles: \(symbol, granularity, count\) => historyCandles\(symbol, granularity, count, \{acrossClosures:true\}\)/, 'the PC app never opens a browser candle socket for the matrix');
  assert.match(main, /symbolSelect\.addEventListener\('change', \(\) => \{ if \(strengthMatrixController\) strengthMatrixController\.setSymbol\(symbolSelect\.value\); \}\)/);
  for (const file of ['src/strategy/matrix.ts', 'src/strategy/matrixmount.tsx', 'src/strategy/MatrixCard.tsx']) {
    const s = read(file);
    assert.doesNotMatch(s, /from '\.\.\/(bridge|localmanual|exnessdemoauto|demosniperui|sniperengine)\.js'/, file);
    assert.doesNotMatch(s, /innerHTML|dangerouslySetInnerHTML|insertAdjacentHTML|eval\(|new Function/, file);
    assert.doesNotMatch(s, /fetch\(|\/api\/(mt5|orders?|trade|execute|positions)/, file);
  }
  const css = read('src/strategy/matrixstyles.ts');
  assert.match(css, /@media \(max-width:900px\).*sdm-summary/);
  assert.match(css, /@media \(max-width:520px\)/);
  assert.match(css, /\.sdm-scroll\{overflow-x:auto/);
});
