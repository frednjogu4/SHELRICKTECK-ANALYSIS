/*
 * TECHNICAL SIGNAL / CONFIDENCE card for every market (src/proscalper/technical.ts),
 * shown on the Markets page (grid), the Gold page (pick any market) and Pro Scalper's
 * Market direction tab (Signal cards). Covers: the card model reads the scan reading
 * and never invents a signal, score or level; BUY / SELL use the live score of that
 * reading; WAIT keeps its own score and lean; daily / stale / missing readings show no
 * signal and no score; ordering, filters and counts; the Pro Scalper cards render the
 * card from the app and open the analysis; the wiring in main.js / index.html; and no
 * order path or transaction wording.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';
import { maStrategy } from '../../server/lib/mastrategy.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
const dom = new JSDOM('<!doctype html><html><head></head><body><div id="psRoot"></div></body></html>', { url: 'http://127.0.0.1:8790/', pretendToBeVisual: true });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'ResizeObserver']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
dom.window.HTMLCanvasElement.prototype.getContext = function () { return null; };
dom.window.Element.prototype.scrollIntoView = function () {};
globalThis.IS_REACT_ACT_ENVIRONMENT = false;
const dir = mkdtempSync(join(tmpdir(), 'techcards-'));
const entry = join(dir, 'entry.ts');
const src = (p) => JSON.stringify(join(root, p));
writeFileSync(entry, [
  `export * from ${src('src/proscalper/technical.ts')};`,
  `export { DEFAULT_SETTINGS } from ${src('src/proscalper/config.ts')};`,
  `export { mountProScalper } from ${src('src/proscalper/mount.tsx')};`
].join('\n'));
const out = join(dir, 'm.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => { rmSync(dir, { recursive: true, force: true }); dom.window.close(); });
const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

const base = { symbol: 'EUR/USD', name: 'Euro / US dollar', category: 'forex', digits: 5, scanFailed: false, liveScore: null, note: '' };
const card = (reading, o = {}) => M.techCardOf({ ...base, reading, ...o });

test('card: a confirmed SELL shows SELL, its live score and the reading\'s levels', () => {
  const r = { symbol: 'EUR/USD', signal: 'SELL', bias: 'bearish', confidence: 72, entry: 1.0812, stop_loss: 1.0841, tp1: 1.0771, tp2: 1.0742, mtf_signal: 'BEARISH 3/3', votes: 'M1 SELL · M5 SELL · H1 SELL', data_source: 'Deriv public candles', ts: 1_700_000_000_000, candle_close: 1_699_999_800 };
  const c = card(r, { liveScore: 66, note: 'Price moved 4 pips against the reading.' });
  assert.equal(c.state, 'SELL'); assert.equal(c.signal, 'SELL'); assert.equal(c.badge, 'SELL'); assert.equal(c.tone, 'sell');
  assert.equal(c.confidence, 66, 'live score of this reading'); assert.equal(c.confidenceLive, true);
  assert.deepEqual(c.levels, { entry: 1.0812, stop: 1.0841, tp1: 1.0771, tp2: 1.0742 });
  assert.match(c.votes, /^M1 \/ M5 \/ H1 · BEARISH 3\/3 · Deriv public candles$/);
  assert.equal(c.note, 'Price moved 4 pips against the reading.');
  assert.equal(c.updatedAt, 1_700_000_000_000); assert.equal(c.candleClose, 1_699_999_800);
  /* without a live score the scan's own score is shown */
  const own = card(r);
  assert.equal(own.confidence, 72); assert.equal(own.confidenceLive, false);
  /* incomplete levels are not shown at all */
  assert.equal(card({ ...r, tp1: null }).levels, null);
  const b = card({ ...r, signal: 'BUY', bias: 'bullish' });
  assert.deepEqual([b.state, b.tone], ['BUY', 'buy']);
});

test('cards forward the supplemental strategy and exact timeframe without affecting the technical reading', () => {
  const strategy = maStrategy(Array.from({ length: 60 }, (_, i) => 1 + i / 100));
  const r = { signal: 'WAIT', confidence: 44, maStrategy: strategy, maStrategyTimeframe: 'M5' };
  const c = card(r);
  assert.deepEqual(c.maStrategy, strategy); assert.equal(c.maStrategyTimeframe, 'M5');
  assert.deepEqual([c.state, c.signal, c.confidence], ['WAIT', 'WAIT', 44]);
  assert.equal(card({ ...r, error: 'STALE_DATA' }).maStrategy, undefined);
  assert.equal(card({ ...r, maStrategyTimeframe: 'bad' }).maStrategyTimeframe, undefined);
  assert.equal(card({ ...r, model: 'technical-daily', maStrategyTimeframe: 'D1' }).maStrategyTimeframe, 'D1');
});

test('card: WAIT keeps its own score and lean, shows no levels (placeholder numbers are never shown)', () => {
  const w = card({ signal: 'WAIT', bias: 'bearish', confidence: 41, entry: 1.08, stop_loss: 1.07, tp1: 1.09, wait_reason: 'MTF_CONFLICT', wait_detail: 'H1 disagrees with M5.', mtf_signal: 'MIXED', data_source: 'Deriv public candles' }, { liveScore: 90 });
  assert.equal(w.state, 'WAIT'); assert.equal(w.signal, 'WAIT'); assert.equal(w.badge, 'WAIT'); assert.equal(w.lean, 'down');
  assert.equal(w.confidence, 41, 'a WAIT never borrows a live score'); assert.equal(w.levels, null);
  assert.match(w.reason, /^Timeframes disagree: H1 disagrees with M5\./);
  const n = card({ signal: 'WAIT', confidence: null, data_ok: false });
  assert.equal(n.confidence, null); assert.equal(n.lean, null); assert.equal(n.badge, 'WAIT');
  assert.match(n.reason, /cannot be confirmed/);
});

test('card: daily, stale, missing and failed readings show no signal and no score', () => {
  const d = card({ model: 'technical-daily', signal: 'WAIT', bias: 'bullish', confidence: null, wait_detail: 'Daily context only.', source: 'Yahoo Finance public daily data' });
  assert.deepEqual([d.state, d.badge, d.confidence, d.levels], ['DAILY', 'DAILY', null, null]);
  const s = card({ error: 'STALE_DATA', data_state: 'stale', detail: 'The newest 1-minute candle is 3 h old.' });
  assert.deepEqual([s.state, s.signal, s.confidence, s.levels], ['STALE', '—', null, null]);
  assert.match(s.reason, /3 h old/);
  assert.equal(card({ error: 'FEED_ERROR', data_state: 'unavailable', detail: 'x' }).state, 'UNAVAILABLE');
  assert.equal(card({ error: 'FEED_ERROR', detail: 'x' }).state, 'NO DATA');
  assert.deepEqual([card(null).state, card(null).signal], ['SCANNING', '—']);
  assert.equal(card(null, { scanFailed: true }).state, 'SCAN FAILED');
  /* scores are clamped to 0–100 and non-numbers are not shown */
  assert.equal(card({ signal: 'BUY', confidence: 140 }).confidence, 100);
  assert.equal(card({ signal: 'BUY', confidence: 'n/a' }).confidence, null);
});

test('grid helpers: order (BUY / SELL by score first), filters, search and counts', () => {
  const cs = [
    card({ signal: 'WAIT', confidence: 30 }, { symbol: 'A' }),
    card({ signal: 'SELL', confidence: 60 }, { symbol: 'B' }),
    card({ signal: 'BUY', confidence: 80 }, { symbol: 'C' }),
    card({ signal: 'WAIT', bias: 'bullish', confidence: 50 }, { symbol: 'D' }),
    card(null, { symbol: 'E' }),
    card({ error: 'STALE_DATA', data_state: 'stale' }, { symbol: 'F' }),
    card({ model: 'technical-daily', signal: 'WAIT' }, { symbol: 'G' })
  ];
  assert.deepEqual([...cs].sort((a, b) => M.techRank(a) - M.techRank(b)).map((c) => c.symbol), ['C', 'B', 'D', 'A', 'G', 'F', 'E']);
  assert.deepEqual(cs.filter((c) => M.techMatches(c, 'bull', '')).map((c) => c.symbol), ['C', 'D']);
  assert.deepEqual(cs.filter((c) => M.techMatches(c, 'bear', '')).map((c) => c.symbol), ['B']);
  assert.deepEqual(cs.filter((c) => M.techMatches(c, 'wait', '')).map((c) => c.symbol), ['A', 'D', 'G']);
  assert.deepEqual(cs.filter((c) => M.techMatches(c, 'nodata', '')).map((c) => c.symbol), ['E', 'F']);
  assert.deepEqual(cs.filter((c) => M.techMatches(c, 'all', 'sell')).map((c) => c.symbol), ['B']);
  assert.deepEqual(M.techSummary(cs), { buy: 1, sell: 1, wait: 2, daily: 1, none: 1, scanning: 1 });
});

/* ---------------- Pro Scalper: Signal cards ---------------- */
const NOW = Date.parse('2026-11-23T09:07:30Z');
const T0 = Math.floor(NOW / 1000);
const UP = (t) => 2000 + 0.6 * ((t - T0) / 3600) + 3 * Math.sin((t - T0) / (3600 * 7)) + 0.8 * Math.sin((t - T0) / 1300);
const memStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } }; };
function deps(technical) {
  let now = NOW, intervalFn = null;
  const rows = (g, n, nowSec) => { const newest = Math.floor(nowSec / g) * g; return Array.from({ length: n }, (_u, i) => { const start = newest - (n - 1 - i) * g, stop = Math.min(start + g, nowSec); let h = -Infinity, l = Infinity; for (let j = 0; j <= 8; j++) { const p = UP(start + ((stop - start) * j) / 8); h = Math.max(h, p); l = Math.min(l, p); } return { time: start, open: UP(start), high: h, low: l, close: UP(stop) }; }); };
  const d = {
    instruments: () => [{ symbol: 'XAU/USD', name: 'Gold spot', digits: 2 }, { symbol: 'EUR/USD', name: 'Euro / US dollar', digits: 5 }, { symbol: 'V75', name: 'Volatility 75', digits: 2 }],
    candles: async (_s, g, n) => { await settle(1); return { source: 'Deriv public feed', candles: rows(g, n, Math.floor(now / 1000)) }; },
    quote: () => ({ price: UP(Math.floor(now / 1000)), at: now - 2000 }),
    storage: memStorage(), notify: () => {}, now: () => now, hidden: () => false,
    setInterval: (fn) => { intervalFn = fn; return 1; }, clearInterval: () => { intervalFn = null; }
  };
  if (technical) d.technical = technical;
  return { d, tick: () => { now += 2000; intervalFn && intervalFn(); } };
}
const tab = async (name) => { const b = $$('.ps2-tabs button').find((x) => x.textContent.startsWith(name)); assert.ok(b, 'tab ' + name); b.click(); await settle(30); };

test('Pro Scalper: Market direction shows the app\'s TECHNICAL SIGNAL card for every market; a card opens the analysis', async () => {
  const cards = {
    'EUR/USD': card({ signal: 'SELL', confidence: 72, mtf_signal: 'BEARISH 3/3', data_source: 'Deriv public candles', ts: NOW - 60_000, maStrategy: maStrategy(Array.from({ length: 60 }, (_, i) => 1 + i / 100)), maStrategyTimeframe: 'M5' }, { symbol: 'EUR/USD', liveScore: 68 }),
    'XAU/USD': card({ signal: 'WAIT', bias: 'bullish', confidence: 44, wait_reason: 'MTF_LEAN_NOT_CONFIRMED', wait_detail: 'M5 and M1 up, H1 flat.' }, { symbol: 'XAU/USD', name: 'Gold spot', digits: 2 }),
    'V75': card({ error: 'STALE_DATA', data_state: 'stale', detail: 'Feed paused.' }, { symbol: 'V75', name: 'Volatility 75', digits: 2 })
  };
  const asked = [];
  const w = deps((sym) => { asked.push(sym); return cards[sym] ?? null; });
  const host = document.getElementById('psRoot');
  const c = M.mountProScalper(host, w.d);
  c.start(); await settle(120);
  await tab('Market direction');
  const els = $$('.ps2-tcard', host);
  assert.equal(els.length, 3, 'one card per market');
  assert.deepEqual(els.map((e) => e.querySelector('.ps2-link').textContent), ['EUR/USD', 'XAU/USD', 'V75'], 'SELL first, then WAIT with a lean, then no reading');
  const eur = els[0];
  assert.match(eur.textContent, /TECHNICAL SIGNAL/);
  assert.equal(eur.querySelector('.ps2-tsig').textContent, 'SELL');
  assert.match(eur.querySelector('.ps2-tconf').textContent, /CONFIDENCE\s*68%/);
  assert.equal(eur.querySelector('.ps2-tbar i').style.width, '68%');
  assert.match(eur.querySelector('footer').textContent, /Pro Scalper 5M:/, 'this page\'s own reading is kept separate under the card');
  assert.match(eur.querySelector('[data-strategy="ema20-50"]').textContent, /EMA 20\/50 strategy \(M5\): BUY \(\+1\)/);
  assert.match(els[1].textContent, /WAIT▲ lean up/); assert.match(els[1].textContent, /44%/);
  assert.equal(els[2].querySelector('.ps2-tsig').textContent, '—'); assert.match(els[2].textContent, /CONFIDENCE—/);
  assert.ok(asked.includes('V75'));
  /* filter: Bearish keeps the SELL card only */
  $$('.ps2-seg button', host).find((b) => b.textContent === 'Bearish').click(); await settle(30);
  assert.deepEqual($$('.ps2-tcard .ps2-link', host).map((b) => b.textContent), ['EUR/USD']);
  $$('.ps2-seg button', host).find((b) => b.textContent === 'All').click(); await settle(30);
  /* the table is one click away */
  $$('.ps2-seg button', host).find((b) => b.textContent === 'Table').click(); await settle(30);
  assert.ok(host.querySelector('.ps2-board'));
  $$('.ps2-seg button', host).find((b) => b.textContent === 'Signal cards').click(); await settle(30);
  /* a card opens the full analysis */
  $$('.ps2-tcard', host).find((e) => e.textContent.includes('EUR/USD')).click(); await settle(80);
  assert.equal(c.store.getSnapshot().settings.symbol, 'EUR/USD');
  assert.ok(host.querySelector('.ps2-signal'));
  for (const b of $$('button', host)) assert.doesNotMatch(b.textContent, /\b(buy|sell|place|execute|submit|order)\b/i, b.textContent);
  c.dispose();
});

test('Pro Scalper: without a technical scan from the app, the tab keeps its table and invents nothing', async () => {
  const w = deps(null);
  const host = document.getElementById('psRoot');
  const c = M.mountProScalper(host, w.d);
  c.start(); await settle(100);
  await tab('Market direction');
  assert.equal($$('.ps2-tcard', host).length, 0);
  assert.ok(host.querySelector('.ps2-board'));
  assert.ok(!$$('.ps2-seg button', host).some((b) => b.textContent === 'Signal cards'), 'no layout switch without the scan');
  c.dispose();
});

/* ---------------- app wiring ---------------- */
test('wiring: Markets grid, Gold page picker and Pro Scalper read the same scan through techCardFor', () => {
  const html = read('index.html'), main = read('src/main.js');
  for (const id of ['techGridCard', 'techGrid', 'techGridFilters', 'techGridSearch', 'techGridSummary', 'anyMarketPick', 'goldMarketPick', 'anyMarketPanel']) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.ok(html.indexOf('id="techGridCard"') > html.indexOf('id="view-markets"') && html.indexOf('id="techGridCard"') < html.indexOf('id="brokerMarketsCard"'), 'grid on the Markets page');
  assert.ok(html.indexOf('id="goldMarketPick"') > html.indexOf('id="view-gold"') && html.indexOf('id="goldMarketPick"') < html.indexOf('id="strategyBuilderRoot"'), 'picker at the top of the Gold page');
  assert.match(html, /#view-gold\.gold-other > :not\(\.view-head\):not\(#anyMarketPick\):not\(#anyMarketPanel\)\{display:none!important\}/, 'the XAU monitor is hidden, not removed, while another market is shown');
  assert.match(main, /import \{techCardOf, techRank, techMatches, techSummary\} from '\.\/proscalper\/technical\.ts';/);
  const fn = main.slice(main.indexOf('function techCardFor('), main.indexOf('const TECH_BADGE'));
  assert.match(fn, /state\.mktScan\[sym\]/, 'the existing scan');
  assert.match(fn, /currentFallbackReading\(raw,Date\.now\(\)\)/, 'the existing freshness check');
  assert.match(fn, /liveScore\(r\)/, 'the existing live score');
  assert.match(main, /technical:sym=>\{const t=techCardFor\(sym\);return t\?t\.card:null;\}/, 'Pro Scalper gets the same card');
  assert.match(main, /if\(view==='gold'\)\{refreshGoldOutlook\(true\);syncGoldPick\(\);\}/);
  assert.match(main, /paintTechSurfaces\(\);\n {4}if\(state\.view==='news'\) paintNewsReadings\(\);/, 'repainted after each scan');
  /* the card HTML carries the live-score attributes so paintLiveConfidence keeps BUY / SELL scores current */
  const card = main.slice(main.indexOf('function techCardHtml('), main.indexOf('let techGridFilter'));
  assert.match(card, /liveData\(r,'conf'\)/); assert.match(card, /liveData\(r,'bar'\)/);
  assert.match(card, /TECHNICAL SIGNAL/); assert.match(card, /CONFIDENCE/); assert.match(card, /EMA 20\/50 strategy/);
  assert.match(html, /id="goldStrategy"/); assert.match(main, /goldStrategy/);
  /* buttons on the panel carry no transaction wording; the grid filter labels neither */
  const panel = main.slice(main.indexOf('function renderAnyMarketPanel('), main.indexOf('function paintTechSurfaces('));
  for (const m of panel.matchAll(/<button[^>]*>([^<]*)<\/button>/g)) assert.doesNotMatch(m[1], /\b(buy|sell|place|execute|submit|order)\b/i, m[1]);
  const filters = html.slice(html.indexOf('id="techGridFilters"'), html.indexOf('id="techGridSearch"'));
  for (const m of filters.matchAll(/<button[^>]*>([^<]*)<\/button>/g)) assert.doesNotMatch(m[1], /\b(buy|sell)\b/i, m[1]);
});

test('safety: the card module has no network, bridge, broker or order path', () => {
  const s = read('src/proscalper/technical.ts');
  assert.doesNotMatch(s, /^import /m, 'pure module');
  assert.doesNotMatch(s, /fetch\(|XMLHttpRequest|WebSocket|bridge|derivws|order\(/);
  assert.match(read('docs/PRO_SCALPER.md'), /TECHNICAL SIGNAL/);
});
