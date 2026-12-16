/*
 * Calculator Lab (src/calclab) — the store, exports and the page. Bundled with esbuild
 * as Vite does, rendered in jsdom. Covers history persistence and its limits, an
 * unreadable stored copy being kept (never overwritten), read-only when it cannot be
 * kept, delete only through the confirmation, CSV formula-injection guard, exports
 * carrying the formula version and inputs, candle loading only while running, and the
 * page: overview, opening a calculator, results with the six sections, saving,
 * history comparison and confirmed deletion, and the app wiring in main.js / index.html.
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
const dom = new JSDOM('<!doctype html><html><head></head><body><div id="clRoot"></div></body></html>', { url: 'http://127.0.0.1:8790/', pretendToBeVisual: true });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'ResizeObserver']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
dom.window.HTMLCanvasElement.prototype.getContext = function () { return null; };
dom.window.Element.prototype.scrollIntoView = function () {};
globalThis.IS_REACT_ACT_ENVIRONMENT = false;
const dir = mkdtempSync(join(tmpdir(), 'calclab-centre-'));
const entry = join(dir, 'entry.ts');
const src = (p) => JSON.stringify(join(root, p));
writeFileSync(entry, [
  `export * from ${src('src/calclab/store.ts')};`,
  `export * from ${src('src/calclab/export.ts')};`,
  `export { calcById, defaults, CALCULATORS } from ${src('src/calclab/registry.ts')};`,
  `export { mountCalcLab, storedCalcLabMode, injectCalcLabCss } from ${src('src/calclab/mount.tsx')};`
].join('\n'));
const out = join(dir, 'm.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => { rmSync(dir, { recursive: true, force: true }); dom.window.close(); });
const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const memStorage = () => { const m = new Map(); return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } }; };

const NOW = Date.parse('2026-11-23T09:07:30Z');
const INSTRUMENTS = [
  { symbol: 'XAU/USD', name: 'Gold spot', digits: 2, category: 'commodities', candles: true },
  { symbol: 'EUR/USD', name: 'Euro / US dollar', digits: 5, category: 'forex', candles: true }
];
function rows(g, n, nowSec) {
  const newest = Math.floor(nowSec / g) * g; /* still forming */
  return Array.from({ length: n }, (_u, i) => { const t = newest - (n - 1 - i) * g, p = 2000 + 5 * Math.sin(t / 7200) + t / 3.6e6; return { time: t, open: p, high: p + 1.2, low: p - 1.1, close: p + 0.3 * Math.cos(t / 3000) }; });
}
function deps(over = {}) {
  const calls = [], downloads = [];
  let now = NOW;
  const d = {
    instruments: () => INSTRUMENTS,
    candles: async (s, g, n) => { calls.push([s, g, n]); await settle(2); return { source: 'Test feed', candles: rows(g, n, Math.floor(now / 1000)) }; },
    quote: (s) => (s === 'EUR/USD' ? { price: 1.085, at: now - 4000 } : { price: null, at: 0 }),
    storage: memStorage(), now: () => now,
    download: (name, mime, text) => downloads.push({ name, mime, text }),
    copy: async () => true,
    ...over
  };
  return { d, calls, downloads, setNow: (t) => { now = t; } };
}
const setValue = (el, v) => {
  const proto = el.tagName === 'SELECT' ? dom.window.HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
  el.dispatchEvent(new dom.window.Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
};
const click = (el) => el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
const btn = (scope, re) => [...scope.querySelectorAll('button')].find((b) => re.test(b.textContent));

/* ---------------- store ---------------- */
test('store: history persists with version and inputs, limits and delete', () => {
  const { d } = deps();
  const s = new M.CalcLabStore(d);
  const calc = M.calcById('risk-reward');
  const v = M.defaults(calc);
  const res = s.run(calc, v);
  assert.ok(res.ok);
  const h = s.addHistory(calc, v, res);
  assert.equal(h.version, 'risk-reward@1'); assert.deepEqual(h.inputs, v); assert.equal(h.results[0].value, '2.50 : 1');
  assert.equal(s.addHistory(calc, v, { ...res, ok: false }), null, 'only completed results are saved');
  const again = new M.CalcLabStore(d);
  assert.equal(again.getSnapshot().history.length, 1, 'persists across reloads');
  assert.equal(JSON.parse(d.storage.getItem(M.CALCLAB_KEY)).schema, 'calclab-v1');
  /* reproducible: recompute from the saved inputs */
  assert.equal(again.run(calc, again.getSnapshot().history[0].inputs).results[0].value, '2.50 : 1');
  for (let i = 0; i < 510; i++) s.addHistory(calc, v, res);
  assert.equal(s.getSnapshot().history.length, M.MAX_HISTORY);
  const ids = s.getSnapshot().history.slice(0, 3).map((x) => x.id);
  assert.equal(s.deleteHistory(ids), 3);
  assert.equal(new M.CalcLabStore(d).getSnapshot().history.length, M.MAX_HISTORY - 3);
  /* favourites, recent, templates, formulas */
  s.toggleFavourite('fibonacci'); s.touchRecent('pivots'); s.toggleFavourite('not-a-calc');
  assert.deepEqual(s.prefs().favourites, ['fibonacci']); assert.equal(s.prefs().recent[0], 'pivots');
  const t = s.addTemplate(calc, '<b>Gold</b> plan', v); assert.equal(t.name, 'b Gold /b  plan', 'markup stripped');
  s.saveFormula('Risk', '1+1', ''); s.saveFormula('Risk', '2+2', '');
  assert.equal(s.getSnapshot().formulas.length, 1, 'same name replaces');
  /* the audit log records outcomes and collapses repeats */
  s.run(M.calcById('pct-change'), { from: '0', to: '1', dp: '4' }); s.run(M.calcById('pct-change'), { from: '0', to: '1', dp: '4' });
  const audit = s.getSnapshot().audit;
  assert.equal(audit[0].outcome, 'INVALID'); assert.equal(audit.filter((a) => a.calcId === 'pct-change').length, 1);
  s.dispose();
});

test('store: an unreadable stored copy is kept, never overwritten; read-only if it cannot be kept', () => {
  const st = memStorage();
  st.setItem(M.CALCLAB_KEY, '{not json');
  const s = new M.CalcLabStore(deps({ storage: st }).d);
  assert.equal(st.getItem(M.CALCLAB_KEY + '-unreadable'), '{not json');
  assert.match(s.getSnapshot().persist, /kept as a copy/);
  const calc = M.calcById('pct-change');
  s.addHistory(calc, M.defaults(calc), s.run(calc, M.defaults(calc)));
  assert.equal(JSON.parse(st.getItem(M.CALCLAB_KEY)).history.length, 1);
  /* the copy cannot be written: nothing is saved over the original */
  const locked = { getItem: (k) => (k === M.CALCLAB_KEY ? '{"schema":"other"}' : null), setItem: () => { throw new Error('quota'); }, removeItem: () => {} };
  let wrote = false; const spy = { ...locked, setItem: (k) => { wrote = true; throw new Error('quota ' + k); } };
  const ro = new M.CalcLabStore(deps({ storage: spy }).d);
  wrote = false;
  ro.addHistory(calc, M.defaults(calc), ro.run(calc, M.defaults(calc)));
  assert.equal(wrote, false, 'read-only: no write attempted');
  assert.match(ro.getSnapshot().persist, /left untouched/);
  assert.equal(M.storedCalcLabMode({ getItem: () => JSON.stringify({ schema: 'calclab-v1', prefs: { mode: 'classic' } }) }), 'classic');
  assert.equal(M.storedCalcLabMode(null), 'lab');
  /* malformed entries are dropped, valid ones kept */
  const { doc } = M.readDoc(JSON.stringify({ schema: 'calclab-v1', history: [{ id: 'a', calcId: 'x', at: 1, inputs: { a: '1' }, results: [] }, { id: 'b' }, null], prefs: { favourites: ['fibonacci', 'nope'] } }));
  assert.equal(doc.history.length, 1); assert.deepEqual(doc.prefs.favourites, ['fibonacci']);
});

test('exports carry the version and inputs; CSV guards against formula injection', () => {
  const calc = M.calcById('risk-reward');
  const { d } = deps(); const s = new M.CalcLabStore(d);
  const v = M.defaults(calc), res = s.run(calc, v);
  const txt = M.resultText(calc, res, NOW);
  for (const sec of ['INPUTS', 'FORMULA', 'CALCULATION', 'RESULT', 'INTERPRETATION', 'DATA QUALITY']) assert.match(txt, new RegExp(`^${sec}$`, 'm'));
  assert.match(txt, /risk-reward@1 \(calclab-1\.0\.0\)/); assert.match(txt, /EDUCATIONAL \/ HYPOTHETICAL/);
  const js = JSON.parse(M.resultJson(calc, v, res, NOW));
  assert.equal(js.formulaVersion, 'risk-reward@1'); assert.deepEqual(js.inputs, v);
  const h = { id: 'h1', calcId: 'formula', calcName: '=HYPERLINK("http://x")', version: 'formula@1', inputs: { expr: '+cmd|calc' }, inputRows: [], results: [{ label: '@SUM(A1)', value: '-12.5' }], instrument: null, tf: null, sources: [], at: NOW, favourite: false };
  const csv = M.historyCsv([h]);
  assert.match(csv, /'=HYPERLINK/); assert.match(csv, /'@SUM/);
  assert.match(csv, /,-12\.5,/, 'negative numbers stay numbers');
  assert.ok(!/,=HYPERLINK|,@SUM/.test(csv));
  assert.match(M.resultCsv(calc, res, NOW), /^section,label,value,unit,note/);
  s.dispose();
});

test('store: candles are requested only while running, de-duplicated, closed candles only', async () => {
  const w = deps(); const s = new M.CalcLabStore(w.d);
  s.want([{ symbol: 'XAU/USD', tf: 'H1' }, { symbol: 'NOPE', tf: 'H1' }]);
  await settle(20);
  assert.equal(w.calls.length, 0, 'nothing loads before start');
  s.start(); await settle(40);
  assert.deepEqual(w.calls.map((c) => c[0] + ':' + c[1]), ['XAU/USD:3600'], 'unknown instruments are never requested');
  const ser = s.series('XAU/USD', 'H1');
  assert.equal(ser.status, 'OK');
  assert.ok(ser.closed.every((c) => c.t + 3600 <= Math.floor(NOW / 1000)), 'no forming candle in the calculation set');
  s.want([{ symbol: 'XAU/USD', tf: 'H1' }]); await settle(20);
  assert.equal(w.calls.length, 1, 'cached');
  s.want([{ symbol: 'XAU/USD', tf: 'H2' }]); await settle(40);
  assert.equal(w.calls.length, 1, '2H is built from the 1H already loaded');
  s.stop(); assert.equal(s.isRunning(), false);
  const fail = deps({ candles: async () => { throw new Error('history unavailable'); } });
  const f = new M.CalcLabStore(fail.d); f.want([{ symbol: 'XAU/USD', tf: 'H1' }]); f.start(); await settle(40);
  const r = f.run(M.calcById('ind-rsi'), M.defaults(M.calcById('ind-rsi')));
  assert.equal(r.ok, false); assert.match(r.errors.join(' '), /UNAVAILABLE/);
  s.dispose(); f.dispose();
});

/* ---------------- page ---------------- */
test('page: overview, calculator with six result sections, save, history compare and confirmed delete', async () => {
  const rootEl = document.getElementById('clRoot');
  const w = deps();
  const ctl = M.mountCalcLab(rootEl, w.d);
  assert.ok(document.getElementById('cl2-style'), 'scoped CSS injected once');
  M.injectCalcLabCss(document); assert.equal(document.querySelectorAll('#cl2-style').length, 1);
  assert.equal(ctl.mode(), 'lab');
  assert.ok(rootEl.querySelector('[data-cl-lab]'));
  assert.equal(rootEl.querySelector('[data-cl-total]').textContent, '45');
  assert.equal(rootEl.querySelectorAll('[data-cl-cat]').length, 12);
  assert.match(rootEl.textContent, /EDUCATION · SIMULATION ONLY/i);
  /* search */
  setValue(rootEl.querySelector('[data-cl-search]'), 'fibonacci'); await settle(40);
  assert.ok(rootEl.querySelector('[data-cl-open="fibonacci"]'), 'search finds the calculator');
  setValue(rootEl.querySelector('[data-cl-search]'), ''); await settle(20);
  /* open risk / reward */
  click(rootEl.querySelector('[data-cl-nav="risk"]')); await settle(20);
  click(rootEl.querySelector('[data-cl-open="risk-reward"]')); await settle(320);
  assert.equal(rootEl.querySelector('[data-cl-headline]').textContent, '2.50 : 1');
  const text = rootEl.querySelector('[data-cl-result]').textContent;
  for (const sec of ['Inputs', 'Formula', 'Calculation', 'Result', 'Interpretation', 'Data quality']) assert.match(text, new RegExp(sec, 'i'), sec);
  /* invalid SELL placement shows a clear error and no result */
  setValue(rootEl.querySelector('#cl2-f-dir'), 'SELL'); await settle(320);
  assert.match(rootEl.querySelector('[data-cl-errors]').textContent, /SELL, the stop-loss must be above the entry/);
  assert.equal(rootEl.querySelector('[data-cl-headline]'), null);
  setValue(rootEl.querySelector('#cl2-f-dir'), 'BUY'); await settle(320);
  click(btn(rootEl, /Save to history/)); await settle(20);
  setValue(rootEl.querySelector('#cl2-f-tp'), '2374'); await settle(320);
  assert.equal(rootEl.querySelector('[data-cl-headline]').textContent, '2.00 : 1');
  click(btn(rootEl, /Save to history/)); await settle(20);
  /* export */
  click(btn(rootEl.querySelector('[data-cl-result]').parentElement.parentElement, /^\s*JSON\s*$/) || btn(rootEl, /^JSON$/)); await settle(10);
  assert.ok(w.downloads.some((x) => x.name.startsWith('calclab-risk-reward-') && JSON.parse(x.text).formulaVersion === 'risk-reward@1'));
  assert.equal(ctl.store.getSnapshot().history.length, 2);
  /* history: compare and delete with confirmation */
  click(btn(rootEl.querySelector('nav') ?? rootEl, /^History/)); await settle(30);
  const boxes = rootEl.querySelectorAll('[data-cl-history] input[type=checkbox]');
  assert.equal(boxes.length, 2);
  click(boxes[0]); click(boxes[1]); await settle(20);
  click(btn(rootEl, /Compare 2/)); await settle(20);
  assert.match(rootEl.textContent, /Comparison/);
  click(btn(rootEl, /Delete selected/)); await settle(20);
  assert.equal(ctl.store.getSnapshot().history.length, 2, 'nothing deleted before confirming');
  click(btn(rootEl.querySelector('.cl2-confirm'), /Cancel/)); await settle(20);
  assert.equal(rootEl.querySelector('[data-cl-confirm-delete]'), null);
  click(btn(rootEl, /Delete selected/)); await settle(20);
  click(rootEl.querySelector('[data-cl-confirm-delete]')); await settle(20);
  assert.equal(ctl.store.getSnapshot().history.length, 0);
  assert.equal(JSON.parse(w.d.storage.getItem(M.CALCLAB_KEY)).history.length, 0);
  /* mode switch persists */
  ctl.setMode('classic'); assert.equal(M.storedCalcLabMode(w.d.storage), 'classic');
  /* no button anywhere uses an order word */
  for (const b of rootEl.querySelectorAll('button')) assert.ok(!/\b(buy|sell|place|execute|submit|order)\b/i.test(b.textContent), b.textContent);
  ctl.dispose(); ctl.dispose();
  assert.equal(rootEl.children.length, 0);
});

test('page: an indicator loads closed candles only while started and shows the source', async () => {
  const rootEl = document.getElementById('clRoot');
  const w = deps();
  const ctl = M.mountCalcLab(rootEl, w.d, 'ind-rsi');
  await settle(320);
  assert.equal(w.calls.length, 0, 'no request until the page is shown');
  assert.match(rootEl.textContent, /Loading closed 1H candles/);
  ctl.start(); await settle(120);
  assert.equal(w.calls.length, 1);
  const head = rootEl.querySelector('[data-cl-headline]');
  assert.ok(head && /^\d+\.\d{2}$/.test(head.textContent), head?.textContent);
  assert.match(rootEl.textContent, /Test feed/); assert.match(rootEl.textContent, /CLOSED CANDLES/);
  assert.match(rootEl.textContent, /Measurement only — not a signal/);
  ctl.stop(); ctl.dispose();
});

/* ---------------- wiring ---------------- */
test('app wiring: lab mounted on the Calculator Lab page with the classic lab kept one switch away', () => {
  const main = read('src/main.js'), html = read('index.html');
  assert.ok(/import \{\s*mountCalcLab,\s*storedCalcLabMode\s*\} from '\.\/calclab\/mount\.tsx'/.test(main), 'imports the lab');
  assert.match(main, /learn:\['Calculator Lab'/, 'nav label unchanged');
  assert.match(main, /syncCalcLab\(view\)/);
  assert.match(main, /calcLabFailed=true; return null; \} \/\* the classic lab keeps working \*\//);
  assert.match(html, /id="clCentreHost"[\s\S]{0,600}data-cl-mode="lab"[\s\S]{0,300}data-cl-mode="classic"[\s\S]{0,300}id="clCentreRoot"/);
  assert.ok(html.indexOf('id="clCentreHost"') < html.indexOf('id="view-learn"'));
  assert.match(html, /#view-learn\.cl-off\{display:none\}/);
  for (const id of ['volBtn', 'volOut', 'ddOutlook']) assert.ok(html.includes(`id="${id}"`), `classic ${id} kept`);
  const block = main.slice(main.indexOf('function ensureCalcLab(){'), main.indexOf('function ensureIntelCentre(){'));
  assert.ok(block.length > 200);
  assert.ok(!/bridge|mt5|order|derivws/i.test(block.replace(/border/g, '')), 'no order / bridge path in the wiring');
});
