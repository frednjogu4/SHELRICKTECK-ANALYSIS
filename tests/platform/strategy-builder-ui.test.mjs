/*
 * Strategy Builder — mounted UI (src/strategy/mount.tsx, StrategyApp, components)
 * with fake app dependencies, plus the static integration with main.js /
 * index.html. Checks: seven panels and the matrix, verified-price-only header,
 * overlays drawn from the same analysis, no candle when a timeframe is
 * unavailable, N/A / INSUFFICIENT DATA states, SAMPLE labelling and isolation,
 * reproducibility check, settings validation + audit, no execution control,
 * responsive layout, and the legacy Gold monitor left intact.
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
const dom = new JSDOM('<!doctype html><html><head></head><body><section id="view-gold" class="view active"><div id="strategyBuilderRoot"></div></section></body></html>', { url: 'http://127.0.0.1:8788/app', pretendToBeVisual: true });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'localStorage']) {
  if (!(key in globalThis) || key === 'window' || key === 'document' || key === 'localStorage') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = false;

const dir = mkdtempSync(join(tmpdir(), 'strategy-ui-'));
const entry = join(dir, 'entry.ts');
const src = (p) => JSON.stringify(join(root, 'src/strategy', p));
writeFileSync(entry, [
  `export { mountStrategyBuilder } from ${src('mount.tsx')};`,
  `export { STORAGE_KEYS, TFS } from ${src('types.ts')};`,
  `export { configVersion, DEFAULT_CONFIG } from ${src('config.ts')};`
].join('\n'));
const out = join(dir, 'ui.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const NOW = Date.UTC(2026, 10, 24, 10, 7, 30);
const settle = (ms = 15) => new Promise(r => setTimeout(r, ms));
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const closedHour = (t) => { const d = new Date(t * 1000), dow = d.getUTCDay(), h = d.getUTCHours(); return dow === 6 || (dow === 0 && h < 23) || (dow === 5 && h >= 21) || h === 21; };
function rows(g, n, nowSec) {
  const r = rng(11 + g), out = [], times = [];
  for (let t = Math.floor(nowSec / g) * g; times.length < n; t -= g) if (g > 3600 || !closedHour(t)) times.push(t);
  times.reverse();
  let p = 2640;
  for (const t of times) { const o = p, c = +(o * (1 + (r() - 0.48) * 0.004)).toFixed(2); out.push({ time: t, open: o, high: +(Math.max(o, c) + r() * 3).toFixed(2), low: +(Math.min(o, c) - r() * 3).toFixed(2), close: c }); p = c; }
  return out;
}
function memStorage() { const m = new Map(); return { m, getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; }
function deps(over = {}) {
  const t = { now: NOW };
  return {
    t,
    source: () => 'deriv',
    deriv: async (g, n) => rows(g, n, Math.floor(t.now / 1000)),
    mt5Symbol: async () => { throw new Error('not connected'); },
    mt5: async () => ({ candles: [] }),
    quote: () => null,
    visible: () => true,
    storage: memStorage(),
    now: () => t.now,
    setInterval: () => 1,
    clearInterval: () => undefined,
    ...over
  };
}
function fresh() { const host = document.getElementById('strategyBuilderRoot'); host.innerHTML = ''; return host; }
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const click = (el) => el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
/* every mounted controller is disposed after its test, also when an assertion fails (no timer left running) */
const live = new Set();
test.afterEach(() => { for (const c of live) c.dispose(); live.clear(); });
async function mounted(d = deps()) {
  const host = fresh();
  const c = M.mountStrategyBuilder(host, d);
  live.add(c);
  c.start();
  await c.refresh();
  await settle();
  return { c, host, d };
}
function setInput(el, value) {
  const proto = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value');
  proto.set.call(el, String(value));
  el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

test('header, seven timeframe panels, overall panel, output and matrix render from live candles', async () => {
  const { c, host } = await mounted();
  assert.match($('.sb-title', host).textContent, /STRATEGY BUILDER\s*\|\s*GOLD \/ USD/);
  assert.equal($('[data-sb-symbol]', host).value, 'XAUUSD');
  assert.deepEqual($$('[data-tf-card]', host).map(e => e.dataset.tfCard), ['D1', 'H4', 'H3', 'H1', 'M15', 'M5', 'M1']);
  assert.deepEqual($$('[data-matrix-row]', host).map(e => e.dataset.matrixRow), ['D1', 'H4', 'H3', 'H1', 'M15', 'M5', 'M1']);
  assert.deepEqual($$('.sb-table thead th', $('[data-testid=sb-matrix]', host)).map(e => e.textContent).slice(0, 7), ['TF', 'Trend', 'Liquidity', 'BOS', 'CHOCH', 'OB / FVG', 'Strength']);
  assert.equal($$('.sb-table thead th', $('[data-testid=sb-matrix]', host)).at(-1).textContent, 'EMA 20/50 strategy');
  assert.match($('[data-matrix-row="M15"]', host).lastElementChild.textContent, /BUY \(\+1\)|SELL \(−1\)|HOLD \(0\)/);
  const a = c.store().getSnapshot().analysis;
  assert.equal($('[data-overall]', host).dataset.overall, a.overall.classification);
  assert.equal($('[data-output]', host).dataset.output, a.output.classification);
  assert.match($('[data-sb-data]', host).textContent, /LIVE · 7 \/ 7/);
  for (const tf of M.TFS) {
    const card = $(`[data-tf-card="${tf}"]`, host), t = a.tfs[tf];
    assert.equal(card.dataset.status, 'OK');
    for (const label of ['Strength', 'Trend', 'Structure', 'Liquidity', 'S / R', 'BOS', 'CHOCH', 'Order blocks', 'FVG', 'Reversal zones', 'Momentum', 'Confirmation', 'Data quality']) assert.ok(card.textContent.includes(label), tf + ' shows ' + label);
    assert.equal($('[data-tf-strength]', card).textContent, t.strength === null ? 'N/A' : `${t.strength}% · ${t.strengthClass}`);
  }
  assert.match($(`[data-tf-card="H3"]`, host).textContent, /Built fromH1 · \d+ full/);
  assert.match($(`[data-tf-card="M1"]`, host).textContent, /SpreadUNAVAILABLE/, 'no spread without a broker bid/ask');
  assert.match(host.textContent, /not a trade instruction/);
  c.dispose();
});

test('price is shown only when a verified, fresh quote exists', async () => {
  const d = deps();
  const { c, host } = await mounted(d);
  assert.equal($('[data-sb-price]', host).textContent, '—');
  assert.match(host.textContent, /no verified quote/);
  d.quote = () => ({ value: 2651.37, at: d.t.now - 3000, source: 'Deriv public tick' });
  c.store().readQuote(); await settle();
  assert.equal($('[data-sb-price]', host).textContent, '2651.37');
  d.quote = () => ({ value: 2651.37, at: d.t.now - 10 * 60_000, source: 'Deriv public tick' });
  c.store().readQuote(); await settle(1100);
  assert.equal($('[data-sb-price]', host).textContent, '—', 'stale quote hidden');
  c.dispose();
});

test('matrix row and card open that timeframe\'s detail; score breakdown explains each component', async () => {
  const { c, host } = await mounted();
  const row = $('[data-matrix-row="M15"]', host);
  click(row); await settle();
  assert.equal($('[data-detail-tf]', host).dataset.detailTf, 'M15');
  assert.equal(row.getAttribute('aria-selected'), 'true');
  click($('[data-tf-card="D1"]', host)); await settle();
  assert.equal($('[data-detail-tf]', host).dataset.detailTf, 'D1');
  const comps = $$('[data-component]', host);
  assert.deepEqual(comps.map(e => e.dataset.component), ['trend', 'structure', 'breaks', 'liquidity', 'zones', 'momentum', 'candle']);
  for (const el of comps) assert.ok(el.textContent.length > 40);
  for (const id of ['sb-structure', 'sb-liquidity', 'sb-ob', 'sb-fvg']) assert.ok($(`[data-testid=${id}]`, host), id);
  assert.ok($$('[data-liq=PDH]', host).length === 1 && $$('[data-liq=PWL]', host).length === 1, 'D1 detail lists PDH / PWL');
  const a = c.store().getSnapshot().analysis;
  for (const e of $$('[data-event]', $('[data-testid=sb-structure]', host))) assert.ok(['CONFIRMED', 'PROVISIONAL'].includes(e.dataset.eventStatus));
  assert.ok(host.textContent.includes(a.tfs.D1.hash));
  c.dispose();
});

test('chart overlays are drawn from the analysis and follow the toggles', async () => {
  const { c, host } = await mounted();
  const s = c.store().getSnapshot();
  const tf = s.chartTf, a = s.analysis, series = s.inputs.series[tf];
  const svg = $('[data-chart-tf]', host);
  assert.equal(svg.dataset.chartTf, tf);
  const shown = Math.min(120, series.candles.length);
  assert.equal($$('[data-candle]', svg).length, shown, 'one drawn candle per loaded closed candle');
  const times = new Set(series.candles.map(x => String(x.t)));
  for (const g of $$('[data-candle]', svg)) assert.ok(times.has(g.dataset.candle));
  const first = series.candles[series.candles.length - shown].t;
  const obs = a.tfs[tf].orderBlocks.filter(o => o.status !== 'INVALIDATED' && o.t >= first);
  for (const r of $$('[data-overlay=ob]', svg)) assert.ok(obs.some(o => String(o.top) === r.dataset.zoneTop && String(o.bottom) === r.dataset.zoneBottom), 'OB rect matches an engine OB');
  const fvgs = a.tfs[tf].fvgs.filter(f => f.status !== 'FILLED' && f.t >= first);
  for (const r of $$('[data-overlay=fvg]', svg)) assert.ok(fvgs.some(f => String(f.top) === r.dataset.zoneTop));
  for (const el of $$('[data-overlay=swings]', svg)) assert.ok(a.tfs[tf].swings.some(sw => String(sw.price) === el.dataset.price));
  for (const el of $$('[data-overlay=breaks]', svg)) assert.ok(a.tfs[tf].events.some(e => String(e.level) === el.dataset.price));
  for (const el of $$('[data-overlay=pdh]', svg)) assert.ok(a.liquidity.some(l => String(l.price) === el.dataset.price));
  assert.ok($$('[data-overlay=swings]', svg).length > 0);
  /* toggle off → gone; on → back */
  const cb = $('[data-overlay-toggle=swings]', host);
  click(cb); await settle();
  assert.equal($$('[data-overlay=swings]', $('[data-chart-tf]', host)).length, 0);
  click($('[data-overlay-toggle=swings]', host)); await settle();
  assert.ok($$('[data-overlay=swings]', $('[data-chart-tf]', host)).length > 0);
  /* timeframe switch */
  click($('[data-chart-tf-btn=H3]', host)); await settle();
  assert.equal($('[data-chart-tf]', host).dataset.chartTf, 'H3');
  assert.equal($$('[data-candle]', $('[data-chart-tf]', host)).length, Math.min(120, s.inputs.series.H3.candles.length));
  for (const o of ['sr', 'swings', 'breaks', 'liquidity', 'ob', 'fvg', 'trendlines', 'ema', 'pdh']) assert.ok($(`[data-overlay-toggle=${o}]`, host), o);
  c.dispose();
});

test('an unavailable timeframe draws no chart and shows N/A; others are unaffected', async () => {
  const d = deps({ deriv: async (g, n) => { if (g === 300) throw new Error('M5 request timed out'); return rows(g, n, Math.floor(NOW / 1000)); } });
  const { c, host } = await mounted(d);
  const card = $('[data-tf-card="M5"]', host);
  assert.equal(card.dataset.status, 'UNAVAILABLE');
  assert.equal($('[data-tf-strength]', card).textContent, 'N/A');
  assert.match($('[data-sb-data]', host).textContent, /6 \/ 7 current/);
  click($('[data-chart-tf-btn=M5]', host)); await settle();
  assert.ok($('[data-chart-empty=M5]', host));
  assert.equal($$('[data-candle]', host).length, 0);
  click($('[data-matrix-row="M5"]', host)); await settle();
  assert.ok($('[data-tf-unavailable=M5]', host));
  assert.match($('[data-tf-unavailable=M5]', host).textContent, /timed out/);
  assert.equal($('[data-tf-card="M15"]', host).dataset.status, 'OK');
  c.dispose();
});

test('no market data at all → INSUFFICIENT DATA, nothing invented', async () => {
  const d = deps({ deriv: async () => { throw new Error('Deriv unreachable'); } });
  const { c, host } = await mounted(d);
  assert.match($('[data-sb-error]', host).textContent, /No timeframe returned candles/);
  assert.equal($('[data-sb-data]', host).textContent, 'UNAVAILABLE');
  assert.equal($('[data-overall]', host).dataset.overall, 'INSUFFICIENT DATA');
  assert.equal($('[data-output]', host).dataset.output, 'INSUFFICIENT DATA');
  assert.equal($$('[data-candle]', host).length, 0);
  for (const el of $$('[data-tf-strength]', host)) assert.equal(el.textContent, 'N/A');
  assert.equal($$('[data-sample]', host).filter(e => e.dataset.sample === '1').length, 0, 'no sample substituted');
  assert.equal(d.storage.m.get(M.STORAGE_KEYS.ledger), undefined, 'an empty run is not written to the ledger');
  c.dispose();
});

test('demonstration mode is labelled SAMPLE DATA everywhere and never stored', async () => {
  const d = deps();
  const { c, host } = await mounted(d);
  const before = d.storage.m.get(M.STORAGE_KEYS.ledger);
  click($('[data-sb-sample-toggle]', host)); await settle(30);
  await c.refresh(); await settle();
  assert.equal($('.sb-app', host).dataset.sample, 'true');
  assert.ok($('[data-sample-banner]', host));
  assert.equal($('[data-sb-data]', host).textContent, 'SAMPLE DATA');
  for (const id of ['sb-overall', 'sb-output', 'sb-matrix', 'sb-chart']) assert.ok($(`[data-testid=${id}] [data-sample="1"]`, host), id + ' carries the SAMPLE label');
  assert.ok($$('[data-tf-card] [data-sample="1"]', host).length === 7);
  assert.equal($('[data-sb-price]', host).textContent, '— (sample)');
  assert.equal(d.storage.m.get(M.STORAGE_KEYS.ledger), before, 'ledger untouched');
  click($('[data-sb-sample-toggle]', host)); await settle(30);
  await c.refresh(); await settle();
  assert.equal($('.sb-app', host).dataset.sample, 'false');
  assert.equal($$('[data-tf-card] [data-sample="1"]', host).length, 0);
  c.dispose();
});

test('history: ledger stores live analyses and the current one reproduces from its inputs', async () => {
  const d = deps();
  const { c, host } = await mounted(d);
  click($('[data-sb-tab=history]', host)); await settle();
  assert.ok($('[data-testid=sb-history]', host));
  assert.equal($$('[data-hist-tf]', host).length, 7);
  assert.match(host.textContent, /not a measure of predictive accuracy or profit/);
  assert.equal($$('[data-ledger]', host).length, 1);
  const stored = JSON.parse(d.storage.m.get(M.STORAGE_KEYS.ledger));
  assert.equal(stored.length, 1);
  assert.equal(stored[0].configVersion, M.configVersion(M.DEFAULT_CONFIG));
  /* same candles again → no duplicate row */
  await c.refresh(); await settle();
  assert.equal(JSON.parse(d.storage.m.get(M.STORAGE_KEYS.ledger)).length, 1);
  click($('[data-sb-verify]', host)); await settle();
  assert.equal($('[data-verify]', host).dataset.verify, 'true');
  assert.match($('[data-verify]', host).textContent, /Reproduced/);
  const json = JSON.parse(c.store().exportInputs());
  assert.equal(json.kind, 'shelricktech-strategy-inputs');
  assert.equal(json.series.D1.candles.length, c.store().getSnapshot().inputs.series.D1.candles.length);
  c.dispose();
});

test('settings: totals must be 100, invalid input blocks Apply, a valid change is versioned and audited', async () => {
  const d = deps();
  const { c, host } = await mounted(d);
  click($('[data-sb-settings]', host)); await settle();
  assert.ok($('[data-testid=sb-settings]', host));
  const v0 = $('[data-active-version]', host).textContent;
  assert.match(v0, /cfg-[0-9a-f]{8} \(default\)/);
  setInput($('[data-cw=trend]', host), 30); await settle();
  assert.match($('[data-cw-total]', host).textContent, /110%/);
  assert.equal($('[data-sb-apply]', host).disabled, true);
  assert.match($('[data-cfg-errors]', host).textContent, /must total 100%/);
  setInput($('[data-cw=structure]', host), 10); await settle();
  assert.match($('[data-cw-total]', host).textContent, /total 100%/);
  setInput($('[data-cfg=swingStrength]', host), 4); await settle();
  assert.equal($('[data-sb-apply]', host).disabled, false);
  const before = c.store().getSnapshot().analysis.hash;
  click($('[data-sb-apply]', host)); await settle();
  const s = c.store().getSnapshot();
  assert.equal(s.config.swingStrength, 4); assert.equal(s.config.componentWeights.trend, 30);
  assert.notEqual(s.version, M.configVersion(M.DEFAULT_CONFIG));
  assert.equal(s.analysis.configVersion, s.version, 're-analysed with the new version');
  assert.notEqual(s.analysis.hash, before);
  const rows = $$('[data-audit]', host);
  assert.equal(rows.length, 1);
  assert.match(rows[0].textContent, /Swing sensitivity.*3 → 4/);
  assert.match(rows[0].textContent, /Weight trend: 20% → 30%/);
  const saved = JSON.parse(d.storage.m.get(M.STORAGE_KEYS.config));
  assert.equal(saved.config.swingStrength, 4); assert.equal(saved.audit.length, 1);
  /* restored on the next mount */
  c.dispose();
  const c2 = M.mountStrategyBuilder(fresh(), d);
  live.add(c2);
  assert.equal(c2.store().getSnapshot().config.swingStrength, 4);
  c2.dispose();
});

test('no execution control anywhere in the Strategy Builder', async () => {
  const { c, host } = await mounted();
  const labels = $$('button', host).map(b => b.textContent.trim());
  for (const l of labels) assert.doesNotMatch(l, /^(buy|sell)\b|place order|execute|open trade|close trade/i, l);
  assert.equal($$('[data-mtc-exec]', host).length, 0);
  c.dispose();
});

test('responsive layout: auto-fill grids, scrollable tables, small-screen rules', () => {
  const css = read('src/strategy/styles.ts');
  assert.match(css, /\.sb-tfgrid\{display:grid;grid-template-columns:repeat\(auto-fill,minmax\(250px,1fr\)\)/);
  assert.match(css, /@media \(max-width:900px\)\{\.sb-grid2\{grid-template-columns:1fr\}/);
  assert.match(css, /@media \(max-width:520px\)\{.*\.sb-tfgrid\{grid-template-columns:1fr\}/);
  assert.match(css, /\.sb-scroll\{overflow-x:auto/);
  for (const c of ['#0A0E16', '#10151F', '#141A26', '#1A2130', '#E0B45C', '#2ECC8F', '#F0616D', '#8B95A7']) assert.ok(css.includes(c), c);
});

test('integration: mounted at the top of the Gold view; legacy Gold monitor and its IDs intact', () => {
  const html = read('index.html'), js = read('src/main.js');
  const view = html.slice(html.indexOf('<section class="view" id="view-gold">'), html.indexOf('</section>', html.indexOf('id="goldHeadlines"')));
  const rootAt = view.indexOf('id="strategyBuilderRoot"');
  assert.ok(rootAt > 0, 'root inside #view-gold');
  for (const id of ['goldSourceSelect', 'goldAuto', 'goldAnalyzeBtn', 'goldSignal', 'goldConfidence', 'goldPrice', 'goldStrength', 'goldChart', 'goldEntry', 'goldSL', 'goldTP1', 'goldTP2', 'goldEvents', 'goldHeadlines', 'goldFeedStatus']) {
    const at = view.indexOf(`id="${id}"`);
    assert.ok(at > 0, id + ' still present');
    if (id !== 'goldFeedStatus') assert.ok(at > rootAt, id + ' below the Strategy Builder');
  }
  assert.match(js, /^import \{mountStrategyBuilder\} from '\.\/strategy\/mount\.tsx';$/m);
  assert.match(js, /function ensureStrategyBuilder\(\)\{/);
  assert.match(js, /function renderGold\(\)\{\n  const sb=ensureStrategyBuilder\(\);if\(sb\)sb\.start\(\);/);
  assert.match(js, /if\(strategyBuilder&&view!=='gold'\)strategyBuilder\.stop\(\);/);
  assert.match(js, /deriv:\(granularity,count\)=>historyCandles\(GOLD_SYMBOL,granularity,count,\{acrossClosures:true\}\)\.then\(j=>j\.candles\)/);
  assert.match(js, /mt5:\(symbol,tf,count\)=>bridge\.bridgeHistory\(symbol,tf,count\)/);
  const block = js.slice(js.indexOf('function ensureStrategyBuilder(){'), js.indexOf('function renderGold(){'));
  assert.doesNotMatch(block, /bridgeOrder|placeOrder|order_send|tradeBridge|sendOrder/);
  const tsconfig = read('tsconfig.json');
  assert.match(tsconfig, /"src\/strategy\/\*\*\/\*\.ts", "src\/strategy\/\*\*\/\*\.tsx"/);
});
