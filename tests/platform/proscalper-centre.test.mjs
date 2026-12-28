/*
 * Pro Scalper centre (src/proscalper) — the store, the page and the app wiring.
 * Bundled with esbuild as Vite does, rendered in jsdom. Covers: the page
 * (top bar status, signal panel, timeframe matrix, tabs), history recorded
 * once per change and persisted across a restart, search / compare / confirmed
 * deletion, settings validated on Save and persisted across a restart, an
 * unreadable stored copy kept (never overwritten), legacy records read-only,
 * candles loaded only while running, the wiring in main.js / index.html, the
 * Market Scanner hand-off, and the safety boundaries (no order / bridge path,
 * no transaction wording on controls).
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
const dom = new JSDOM('<!doctype html><html><head></head><body><div id="psRoot"></div></body></html>', { url: 'http://127.0.0.1:8790/', pretendToBeVisual: true });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'ResizeObserver']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
dom.window.HTMLCanvasElement.prototype.getContext = function () { return null; };
dom.window.Element.prototype.scrollIntoView = function () {};
globalThis.IS_REACT_ACT_ENVIRONMENT = false;
const dir = mkdtempSync(join(tmpdir(), 'proscalper-centre-'));
const entry = join(dir, 'entry.ts');
const src = (p) => JSON.stringify(join(root, p));
writeFileSync(entry, [
  `export * from ${src('src/proscalper/store.ts')};`,
  `export * from ${src('src/proscalper/config.ts')};`,
  `export { mountProScalper, storedProScalperMode, injectProScalperCss } from ${src('src/proscalper/mount.tsx')};`
].join('\n'));
const out = join(dir, 'm.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => { rmSync(dir, { recursive: true, force: true }); dom.window.close(); });
const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));

const NOW = Date.parse('2026-11-23T09:07:30Z');
const T0 = Math.floor(NOW / 1000);
const memStorage = () => { const m = new Map(); return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } }; };
function world({ storage = memStorage(), mirror = false, fail = {} } = {}) {
  let now = NOW;
  const calls = [], notes = [], opened = [];
  const up = (t) => 2000 + 0.6 * ((t - T0) / 3600) + 3 * Math.sin((t - T0) / (3600 * 7)) + 0.8 * Math.sin((t - T0) / 1300);
  const priceAt = (t) => (mirror ? 4000 - up(t) : up(t));
  const rows = (g, n, nowSec) => { const newest = Math.floor(nowSec / g) * g; return Array.from({ length: n }, (_u, i) => { const start = newest - (n - 1 - i) * g, stop = Math.min(start + g, nowSec); let h = -Infinity, l = Infinity; for (let j = 0; j <= 8; j++) { const p = priceAt(start + ((stop - start) * j) / 8); h = Math.max(h, p); l = Math.min(l, p); } return { time: start, open: priceAt(start), high: h, low: l, close: priceAt(stop) }; }); };
  let intervalFn = null;
  const deps = {
    instruments: () => [{ symbol: 'XAU/USD', name: 'Gold spot', digits: 2 }, { symbol: 'EUR/USD', name: 'Euro / US dollar', digits: 5 }],
    candles: async (s, g, n) => { calls.push([s, g]); await settle(1); if (fail[g]) throw new Error(fail[g]); return { source: 'Deriv public feed', candles: rows(g, n, Math.floor(now / 1000)) }; },
    quote: () => ({ price: priceAt(Math.floor(now / 1000)), at: now - 2000 }),
    storage, notify: (t, b) => notes.push([t, b]), now: () => now, hidden: () => false,
    setInterval: (fn) => { intervalFn = fn; return 1; }, clearInterval: () => { intervalFn = null; },
    openMarketState: (s) => opened.push(s)
  };
  return { deps, calls, notes, opened, storage, setNow: (t) => { now = t; }, tick: () => intervalFn && intervalFn(), running: () => !!intervalFn };
}
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const tab = async (name) => { const b = $$('.ps2-tabs button').find((x) => x.textContent.startsWith(name)); assert.ok(b, 'tab ' + name); b.click(); await settle(20); };
const setInput = (el, v) => { const proto = Object.getPrototypeOf(el); const d = Object.getOwnPropertyDescriptor(proto, 'value'); d.set.call(el, String(v)); el.dispatchEvent(new dom.window.Event('input', { bubbles: true })); };
const numInput = (label) => { const l = $$('label.ps2-num').find((x) => x.querySelector('span')?.textContent === label); assert.ok(l, 'field ' + label); return l.querySelector('input'); };

test('page: top bar, signal, confidence contributors, timeframe matrix, hypothetical levels, disclaimer', async () => {
  const w = world();
  const host = document.getElementById('psRoot');
  const c = M.mountProScalper(host, w.deps);
  assert.ok(document.getElementById('ps2-style'), 'CSS injected once');
  assert.equal(w.calls.length, 0, 'nothing is requested before the page is shown');
  c.start(); await settle(150);
  const text = host.textContent;
  assert.match(text, /XAU\/USD/);
  assert.match($('.ps2-top').textContent, /LIVE/, 'status from the data, not assumed');
  assert.match(text, /BUY/);
  assert.match(text, /Not a probability/);
  for (const tf of ['1D', '4H', '2H', '1H', '15M', '5M', '1M']) assert.ok($$('.ps2-table.matrix th[scope=row]').some((th) => th.textContent.startsWith(tf)), 'matrix row ' + tf);
  assert.match(text, /hyp/i, 'levels are labelled hypothetical');
  assert.match($('.ps2-foot').textContent, /analysis|simulation/i);
  const sig = c.store.getSnapshot().reading.signal;
  assert.ok(text.includes(String(sig.confidence)), 'confidence shown = computed confidence');
  /* every tab renders */
  for (const name of ['Indicators', 'Structure', 'Signal history', 'Settings', 'Method', 'Dashboard']) { await tab(name); assert.ok($('.ps2-body').textContent.length > 100, name); }
  await tab('Indicators');
  assert.match($('.ps2-body').textContent, /EMA 200/); assert.match($('.ps2-body').textContent, /MACD/); assert.match($('.ps2-body').textContent, /SAR/);
  assert.match($('[data-strategy="ema20-50"]').textContent, /EMA 20\/50 strategy: (BUY \(\+1\)|SELL \(−1\)|HOLD \(0\))/);
  await tab('Structure');
  assert.match($('.ps2-body').textContent, /estimate/i, 'buying / selling pressure is labelled a candle-based estimate');
  await tab('Dashboard');
  /* Market State hand-off */
  $$('button').find((b) => b.textContent === 'Open in Market State').click();
  assert.deepEqual(w.opened, ['XAU/USD']);
  c.stop();
  assert.equal(w.running(), false, 'stops loading when hidden');
  c.dispose();
});

test('history: one entry per change, searchable, compare, confirmed delete; persists across a restart', async () => {
  const storage = memStorage();
  const w = world({ storage });
  const host = document.getElementById('psRoot');
  const c = M.mountProScalper(host, w.deps);
  c.start(); await settle(150);
  w.tick(); await settle(20); w.tick(); await settle(20);
  const h = c.store.getSnapshot().history;
  assert.equal(h.length, 1, 'a continuing BUY is one record');
  const e = h[0];
  assert.equal(e.direction, 'BUY'); assert.equal(e.symbol, 'XAU/USD'); assert.equal(e.tf, 'M5');
  assert.ok(e.confidence >= 0 && e.explanation.length > 0 && e.quality && e.agreement && e.engine === M.PS_ENGINE);
  assert.ok(e.levels && e.levels.invalidation < e.levels.entry, 'the hypothetical levels are kept with the record');
  assert.equal(e.maStrategy.type, 'EMA'); assert.equal(e.maStrategy.fastPeriod, 20); assert.equal(e.maStrategy.slowPeriod, 50);
  c.dispose();
  /* restart: a new store on the same storage */
  const w2 = world({ storage, mirror: true });
  const c2 = M.mountProScalper(host, w2.deps);
  assert.equal(c2.store.getSnapshot().history.length, 1, 'history persists after restart');
  c2.start(); await settle(150);
  const h2 = c2.store.getSnapshot().history;
  assert.equal(h2.length, 2, 'the change to SELL is a new record');
  assert.equal(h2[0].direction, 'SELL');
  assert.deepEqual(h2[1].maStrategy, e.maStrategy);
  await tab('Signal history');
  assert.match($('.ps2-body').textContent, /EMA 20\/50 strategy/);
  setInput($('input[type=search]'), 'SELL'); await settle(20);
  const rows = $$('.ps2-body tbody tr').filter((r) => /SELL|BUY/.test(r.textContent));
  assert.ok(rows.length >= 1 && rows.every((r) => !/\bBUY\b/.test(r.querySelector('td:nth-child(3)')?.textContent ?? '')), 'search filters');
  setInput($('input[type=search]'), ''); await settle(20);
  /* compare two */
  const boxes = $$('.ps2-body tbody input[type=checkbox]');
  assert.ok(boxes.length >= 2);
  boxes[0].click(); await settle(10); boxes[1].click(); await settle(20);
  assert.match($('.ps2-body').textContent, /Compar/i);
  /* delete needs a confirmation */
  $$('button').find((b) => b.textContent.startsWith('Delete all')).click(); await settle(20);
  assert.equal(c2.store.getSnapshot().history.length, 2, 'nothing deleted before confirming');
  $$('button').find((b) => b.textContent === 'Cancel').click(); await settle(20);
  assert.equal(c2.store.getSnapshot().history.length, 2);
  $$('button').find((b) => b.textContent.startsWith('Delete all')).click(); await settle(20);
  $$('button').find((b) => b.textContent === 'Confirm delete').click(); await settle(20);
  assert.equal(c2.store.getSnapshot().history.length, 0);
  assert.equal(JSON.parse(storage.getItem(M.PS_STORAGE_KEY)).history.length, 0, 'deletion saved');
  c2.dispose();
});

test('settings: draft until Save, invalid values refused with the reason, persist after restart, confirmed reset', async () => {
  const storage = memStorage();
  const w = world({ storage });
  const host = document.getElementById('psRoot');
  const c = M.mountProScalper(host, w.deps);
  c.start(); await settle(150);
  await tab('Settings');
  setInput(numInput('Confidence threshold'), 75); await settle(20);
  assert.equal(c.store.settings().confidence.threshold, 70, 'not applied before Save');
  setInput(numInput('PSAR acceleration step'), 0.03); await settle(20);
  $$('button').find((b) => b.textContent === 'Save settings').click(); await settle(30);
  assert.equal(c.store.settings().confidence.threshold, 75);
  assert.equal(c.store.settings().psar.step, 0.03);
  /* invalid value: refused with the reason, nothing silently changed */
  setInput(numInput('RSI overbought'), 20); await settle(20);
  $$('button').find((b) => b.textContent === 'Save settings').click(); await settle(30);
  assert.ok($('.ps2-errs'), 'validation errors shown');
  assert.equal(c.store.settings().rsi.overbought, 70);
  c.dispose();
  /* restart */
  const c2 = M.mountProScalper(host, world({ storage }).deps);
  assert.equal(c2.store.settings().confidence.threshold, 75, 'settings persist after restart');
  assert.equal(c2.store.settings().psar.step, 0.03);
  assert.equal(c2.store.settings().ema200.mode, 'require', 'the EMA 200 default is not changed silently');
  await tab('Settings');
  $$('button').find((b) => b.textContent.startsWith('Reset to defaults')).click(); await settle(20);
  assert.equal(c2.store.settings().confidence.threshold, 75, 'reset only after confirming');
  $$('.ps2-confirm button').find((b) => b.className.includes('danger')).click(); await settle(20);
  assert.equal(c2.store.settings().confidence.threshold, 70);
  c2.dispose();
});

test('storage: an unreadable copy is kept, invalid stored settings are reset with a note, legacy records read-only', async () => {
  const storage = memStorage();
  storage.setItem(M.PS_STORAGE_KEY, '{not json');
  storage.setItem('aurum-proscalper-audit-v1', JSON.stringify([{ recordedAt: '2026-11-01T10:00:00Z', symbol: 'XAU/USD', timeframe: '1m', signal: 'WAIT', confidence: 40, execution: 'disabled' }]));
  const s = new M.PsStore(world({ storage }).deps);
  assert.equal(storage.getItem(M.PS_STORAGE_KEY + '-unreadable'), '{not json', 'original kept as a copy');
  assert.match(s.getSnapshot().note, /unreadable/);
  assert.equal(s.getSnapshot().legacy.audit.length, 1, 'classic records listed (read-only)');
  s.dispose();
  const bad = memStorage();
  bad.setItem(M.PS_STORAGE_KEY, JSON.stringify({ schema: M.PS_SCHEMA, settings: { ...M.DEFAULT_SETTINGS, periods: { ...M.DEFAULT_SETTINGS.periods, rsi: -3 } }, history: [] }));
  const s2 = new M.PsStore(world({ storage: bad }).deps);
  assert.equal(s2.settings().periods.rsi, M.DEFAULT_SETTINGS.periods.rsi);
  assert.match(s2.getSnapshot().note, /reset/);
  s2.dispose();
  assert.equal(M.storedProScalperMode(null), 'centre');
  const cl = memStorage(); cl.setItem(M.PS_STORAGE_KEY, JSON.stringify({ schema: M.PS_SCHEMA, settings: { ...M.DEFAULT_SETTINGS, mode: 'classic' }, history: [] }));
  assert.equal(M.storedProScalperMode(cl), 'classic');
});

test('missing data: a failed timeframe shows UNAVAILABLE with the reason and no fabricated values', async () => {
  const w = world({ fail: { 14400: 'provider rate limit' } });
  const host = document.getElementById('psRoot');
  const c = M.mountProScalper(host, w.deps);
  c.start(); await settle(150);
  assert.match(host.textContent, /INSUFFICIENT DATA/);
  const row = $$('.ps2-table.matrix tbody tr').find((r) => r.querySelector('th')?.textContent.startsWith('4H'));
  assert.ok(row);
  assert.match(row.textContent, /UNAVAILABLE|N\/A/);
  assert.equal(c.store.getSnapshot().reading.targets.available, false);
  c.dispose();
});

/* ---------------- wiring ---------------- */
test('app wiring: centre on the Pro Scalper page, classic one switch away, fallback on mount failure, Scanner hand-off', () => {
  const main = read('src/main.js'), html = read('index.html');
  assert.ok(/import \{\s*mountProScalper,\s*storedProScalperMode\s*\} from '\.\/proscalper\/mount\.tsx'/.test(main));
  assert.match(main, /proscalper:\['Pro Scalper'/, 'nav label unchanged');
  assert.match(main, /syncProScalper\(view\)/);
  assert.match(main, /proScalperFailed=true; return null; \} \/\* the classic Pro Scalper keeps working \*\//);
  assert.match(main, /case 'proscalper': if\(proScalperMode\(\)==='classic'\)renderProScalper\(\); break;/);
  assert.match(html, /id="psCentreHost"[\s\S]{0,600}data-ps-mode="centre"[\s\S]{0,300}data-ps-mode="classic"[\s\S]{0,300}id="psCentreRoot"/);
  assert.ok(html.indexOf('id="psCentreHost"') < html.indexOf('id="view-proscalper"'));
  assert.match(html, /#view-proscalper\.ps-off\{display:none\}/);
  assert.match(html, /id="psStrategy"/); assert.match(main, /strategyEl\.textContent='EMA 20\/50 strategy/);
  for (const id of ['psSymbol', 'psAnalyze', 'psBacktest', 'psSignal']) assert.ok(html.includes(`id="${id}"`), `classic ${id} kept`);
  const block = main.slice(main.indexOf('/* Pro Scalper (src/proscalper)'), main.indexOf('/* Calculator Lab (src/calclab)'));
  assert.ok(block.length > 500);
  assert.ok(!/bridge|mt5|order|derivws|placeTrade|buyContract/i.test(block.replace(/border/g, '')), 'no order / bridge path in the wiring');
  assert.match(main, /openProScalper:sym=>openInProScalper\(sym\)/);
  assert.match(read('src/scanner/components/IntelligencePanel.tsx'), /id="msxOpenProScalper">Open in Pro Scalper</);
});

test('safety: the module has no order, bridge or broker path and no transaction wording on controls', () => {
  const files = readdirSync(join(root, 'src/proscalper')).filter((f) => /\.tsx?$/.test(f));
  assert.ok(files.length >= 9);
  for (const f of files) {
    const s = read('src/proscalper/' + f);
    for (const m of s.matchAll(/from '([^']+)'/g)) assert.ok(!/bridge|derivws|manual\/|sniper|paper\/(?!math)|\/server\//.test(m[1]), `${f} imports ${m[1]}`);
    assert.ok(!/\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon/.test(s), f + ' makes no network request of its own');
    assert.ok(!/placeOrder|placeTrade|buyContract|sendOrder|order_send|executeTrade/i.test(s), f + ' has no transaction call');
    for (const m of s.matchAll(/<button[^>]*>([^<{]*)/g)) assert.ok(!/\b(buy|sell|place|execute|submit|order|close position|modify)\b/i.test(m[1]), `${f} button "${m[1]}"`);
  }
});
