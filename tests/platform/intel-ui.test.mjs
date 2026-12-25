/*
 * AI Market Intelligence UI (src/intel/IntelCentre.tsx + mount.tsx) under jsdom,
 * bundled with esbuild as Vite does. Checks: it mounts into #intelCentreRoot,
 * runs a real (fixture) analysis, every one of the 16 sections renders without
 * error, nothing reads LIVE / CONNECTED / ANALYSIS COMPLETE without a check,
 * no control uses order wording, sample sentiment is never invented, links are
 * sanitised, and the static wiring in index.html / main.js.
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
const dom = new JSDOM('<!doctype html><html><head></head><body><section id="view-intelligence" class="view active"><div id="intelCentreRoot"></div></section></body></html>', { url: 'http://127.0.0.1:8788/app', pretendToBeVisual: true });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = false;

const dir = mkdtempSync(join(tmpdir(), 'intel-ui-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, `export { mountIntelCentre } from ${JSON.stringify(join(root, 'src/intel/mount.tsx'))};\nexport { SECTIONS, SECTION_LABEL } from ${JSON.stringify(join(root, 'src/intel/types.ts'))};`);
const out = join(dir, 'm.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => { rmSync(dir, { recursive: true, force: true }); dom.window.close(); });

const NOW = Date.UTC(2026, 10, 18, 14, 7, 0); /* Wednesday */
const CATALOGUE = [
  { s: 'XAU/USD', n: 'Gold', c: 'metals', d: 2, deriv: 'frxXAUUSD' }, { s: 'XAG/USD', n: 'Silver', c: 'metals', d: 3, deriv: 'frxXAGUSD' },
  { s: 'EUR/USD', n: 'Euro / US Dollar', c: 'forex', d: 5, deriv: 'frxEURUSD' }, { s: 'GBP/USD', n: 'Pound / US Dollar', c: 'forex', d: 5, deriv: 'frxGBPUSD' },
  { s: 'BTC/USD', n: 'Bitcoin', c: 'crypto', d: 2, deriv: 'cryBTCUSD' }, { s: 'SPX500', n: 'S&P 500 CFD', c: 'indices', d: 2 }, { s: 'GBP/JPY', n: 'Pound / Yen', c: 'forex', d: 3, deriv: 'frxGBPJPY' }
];

/* Synthetic trending candles (TEST fixture): drift per bar, deterministic wiggle. */
function rows(g, n, drift, base = 2000, endMs = NOW) {
  const end = Math.floor(endMs / 1000 / g) * g; /* forming candle starts here */
  const out = [];
  let prev = base;
  for (let k = 0; k <= n; k++) {
    const t = end - (n - k) * g;
    const c = base * (1 + drift * 0.0006 * k + 0.012 * Math.sin(k / 4) + 0.004 * Math.sin(k / 1.7));
    const o = prev;
    out.push({ time: t, open: o, high: Math.max(o, c) + base * 0.0012, low: Math.min(o, c) - base * 0.0012, close: c });
    prev = c;
  }
  return out;
}
function memStorage() { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), m }; }
const json = (body, ok = true, status = 200) => Promise.resolve({ ok, status, json: () => Promise.resolve(body) });
function deps(over = {}) {
  const storage = over.storage ?? memStorage();
  return {
    catalogue: CATALOGUE,
    candles: (sym, g, n) => (over.candles ? over.candles(sym, g, n) : Promise.resolve({ source: 'Deriv public feed, read by this browser', candles: rows(g, Math.min(n, 400), sym === 'XAG/USD' ? -1 : 1) })),
    coreReading: (sym, tf) => Promise.resolve({ status: 'AVAILABLE', symbol: sym, timeframe: tf, direction: sym === 'EUR/USD' ? 'BEARISH' : 'BULLISH', analysedAt: NOW - 1000, volatility: { label: 'NORMAL', ratio: 1 } }),
    canAnalyze: sym => sym !== 'SPX500',
    quote: () => ({ price: 2100, at: NOW - 3000 }),
    feed: () => ({ status: 'live', lastTickAt: NOW - 2000 }),
    request: over.request ?? ((path) => {
      if (path.startsWith('/api/news/intel/calendar')) return json({ provider: { id: 'forexfactory', name: 'ForexFactory', capabilities: {} }, events: [
        { id: 'e1', provider: 'forexfactory', title: 'CPI y/y', country: 'USD', currency: 'USD', category: 'Inflation', impact: 'High', at: NOW + 3 * 3600_000, allDay: false, sourceOffset: '+00:00', previous: '3.1%', forecast: '3.0%', actual: null, revised: null, providerForecast: null, unit: null, reference: null, sourceName: 'ForexFactory', sourceUrl: 'https://www.forexfactory.com/calendar', updatedAt: null, retrievedAt: NOW - 60000, verification: 'official' },
        { id: 'e2', provider: 'forexfactory', title: 'BOJ Policy Rate', country: 'JPY', currency: 'JPY', category: 'Interest Rates', impact: 'High', at: NOW + 5 * 3600_000, allDay: false, sourceOffset: '+00:00', previous: '0.5%', forecast: '0.5%', actual: null, revised: null, providerForecast: null, unit: null, reference: null, sourceName: 'ForexFactory', sourceUrl: 'javascript:alert(1)', updatedAt: null, retrievedAt: NOW - 60000, verification: 'official' }
      ], fetched_at: NOW - 60000, served_at: NOW, stale: false, notes: [], providers: [], range: { from: '', to: '' }, coverage: null });
      if (path.startsWith('/api/news/intel/feed')) return json({ articles: [
        { id: 'a1', title: 'Fed officials signal patience on rates', summary: null, link: 'https://example.org/a1', publisher: 'Reuters', sourceId: 'r', sourceKind: 'publisher', bank: null, publishedAt: NOW - 3600_000, updatedAt: null, retrievedAt: NOW - 60000, categories: ['Central Banks'], verification: 'reporting', alsoReportedBy: [], duplicates: 0 },
        { id: 'a2', title: 'Gold could rally further, analysts say', summary: null, link: 'https://example.org/a2', publisher: 'Blog', sourceId: 'b', sourceKind: 'publisher', bank: null, publishedAt: NOW - 7200_000, updatedAt: null, retrievedAt: NOW - 60000, categories: ['Commodities'], verification: 'analysis', alsoReportedBy: [], duplicates: 0 }
      ], sources: [], providers: [], duplicates_merged: 0, fetched_at: NOW - 60000, served_at: NOW, stale: false });
      if (path === '/api/health') return json({ ok: true, engines: { claude: false, chatgpt: false } });
      return json({}, false, 404);
    }),
    pinned: () => over.pinned ?? ['XAU/USD', 'GBP/JPY'],
    togglePin: () => {},
    storage, hosted: () => true, now: () => over.now ?? NOW, hidden: () => false,
    setTimeout: () => 0, clearTimeout: () => {}, download: over.download ?? (() => {}), nav: () => {}
  };
}
const wait = async (pred, n = 400) => { for (let i = 0; i < n && !pred(); i++) await new Promise(r => setTimeout(r, 5)); return pred(); };
const click = (el) => el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
const ORDER_WORDS = /\b(buy|sell|place|execute|submit|close position|modify|order)\b/i;

test('mounts, analyses, renders all 16 sections, no fake states or order controls', async () => {
  const host = document.getElementById('intelCentreRoot');
  const ctl = M.mountIntelCentre(host, deps({ pinned: ['XAU/USD'] }));
  assert.ok(document.getElementById('ic-style'), 'palette CSS injected via a style element');
  assert.match(document.getElementById('ic-style').textContent, /#0A0E16/i);
  ctl.select('XAU/USD');
  ctl.start();
  assert.ok(await wait(() => ctl.store.getSnapshot().current && !ctl.store.getSnapshot().run.loading), 'analysis finished');
  assert.equal(ctl.store.getSnapshot().run.error, null);
  await new Promise(r => setTimeout(r, 20));
  assert.match(host.textContent, /AI MARKET INTELLIGENCE/);
  const tabs = [...host.querySelectorAll('.ic-tab')];
  assert.equal(tabs.length, M.SECTIONS.length);
  assert.equal(M.SECTIONS.length, 16);
  for (let i = 0; i < M.SECTIONS.length; i++) {
    click(host.querySelectorAll('.ic-tab')[i]);
    await new Promise(r => setTimeout(r, 15));
    const body = host.querySelector('.ic-body');
    assert.equal(body.dataset.section, M.SECTIONS[i], 'section switched');
    assert.ok(body.textContent.trim().length > 40, M.SECTIONS[i] + ' rendered content');
    assert.doesNotMatch(host.textContent, /ANALYSIS COMPLETE|\bCONNECTED\b/);
    assert.doesNotMatch(host.textContent, /NaN|undefined|\[object Object\]/, M.SECTIONS[i] + ' prints no broken values');
    for (const b of host.querySelectorAll('button')) assert.doesNotMatch(b.textContent, ORDER_WORDS, 'button "' + b.textContent + '" in ' + M.SECTIONS[i]);
    for (const a of host.querySelectorAll('a[href]')) assert.match(a.getAttribute('href'), /^https?:\/\//, 'only http(s) links');
  }
  /* Sentiment: no measured positioning source exists, so it must say so. */
  click([...host.querySelectorAll('.ic-tab')].find(t => /Sentiment/i.test(t.textContent)));
  await new Promise(r => setTimeout(r, 15));
  assert.match(host.querySelector('.ic-body').textContent, /N\/A|UNAVAILABLE/i);
  /* Scenarios carry no probabilities or targets. */
  click([...host.querySelectorAll('.ic-tab')].find(t => /Scenario/i.test(t.textContent)));
  await new Promise(r => setTimeout(r, 15));
  assert.doesNotMatch(host.querySelector('.ic-body').textContent, /\d+(\.\d+)?\s*%\s*(probability|chance)|target price/i);
  ctl.stop();
  ctl.dispose();
  assert.equal(host.childElementCount, 0, 'unmounted on dispose');
});

test('static wiring: mounted in view-intelligence, legacy brief kept, stopped off-view', () => {
  const html = read('index.html');
  assert.match(html, /<section class="view" id="view-intelligence">\s*<div id="intelCentreRoot"[^>]*><\/div>\s*<div id="intelLegacy" hidden>/);
  const main = read('src/main.js');
  assert.match(main, /import \{mountIntelCentre\} from '\.\/intel\/mount\.tsx';/);
  assert.match(main, /if\(intelCentre&&view!=='intelligence'\)intelCentre\.stop\(\);/);
  assert.match(main, /buildMarketIntelligenceBrief/);
  const fn = main.slice(main.indexOf('function ensureIntelCentre(){'), main.indexOf('\n}\n', main.indexOf('function ensureIntelCentre(){')));
  assert.doesNotMatch(fn, /placeOrder|order_send|bridge|derivws|executeDerivDirect|placeMt5ManualOrder/);
});
