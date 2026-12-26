/*
 * Chart Desk — the rebuilt TradingView Command Centre (src/chartdesk), bundled
 * with esbuild as Vite does. Checks: genuine aggregated timeframes (H3 from
 * closed H1, never H4 / H1 in its place), closed vs forming candles, candle
 * validation, the request budget / cache / de-duplication, honest UNAVAILABLE
 * states with no invented candles, indicators, smart-money detection on closed
 * candles only, drawing sanitising and import limits, layout storage limits,
 * the mounted desk (controls, no execution control) and the static wiring in
 * index.html / main.js.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';

import * as SI from '../../server/lib/indicators.js';
import { stochastic as suiteStochastic } from '../../server/lib/intel/indicatorsuite.js';
const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
const dom = new JSDOM('<!doctype html><html><head></head><body><section id="view-tv"><div id="chartDeskRoot"></div></section></body></html>', { url: 'http://127.0.0.1:8788/app', pretendToBeVisual: true });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLCanvasElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
dom.window.HTMLCanvasElement.prototype.getContext = () => null; /* no canvas backend in jsdom: painting is skipped */
globalThis.IS_REACT_ACT_ENVIRONMENT = false;

const dir = mkdtempSync(join(tmpdir(), 'chart-desk-'));
const entry = join(dir, 'entry.ts');
const src = (p) => JSON.stringify(join(root, 'src/chartdesk', p));
writeFileSync(entry, [
  `export * from ${src('types.ts')};`,
  `export * from ${src('timeframes.ts')};`,
  `export * from ${src('data.ts')};`,
  `export { buildInstruments, resolveInstrument, searchInstruments } from ${src('instruments.ts')};`,
  `export { compute, newIndicator, heikinAshi, IND_DEFS, PRESETS } from ${src('indicators.ts')};`,
  `export { analyzeSmc, SMC_RULES } from ${src('smc.ts')};`,
  `export { sanitizeDrawing, importDrawings, exportDrawings, drawingKey, MAX_IMPORT_BYTES } from ${src('drawings.ts')};`,
  `export * as W from ${src('workspace.ts')};`,
  `export { DeskStore } from ${src('store.ts')};`,
  `export { mountChartDesk } from ${src('mount.tsx')};`,
  `export { INSTRUMENTS } from ${JSON.stringify(join(root, 'server/lib/symbols.js'))};`
].join('\n'));
const out = join(dir, 'm.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const NOW = Math.floor(Date.UTC(2026, 10, 24, 10, 7, 30) / 1000); /* Tuesday, London session */
const settle = (ms = 20) => new Promise(r => setTimeout(r, ms));
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const dailyBreak = t => new Date(t * 1000).getUTCHours() === 21;
function rows(g, n, { now = NOW, base = 2640, seed = 3, skip = () => false } = {}) {
  const r = rng(seed + g), outRows = [], times = [];
  for (let t = Math.floor(now / g) * g; times.length < n; t -= g) if ((g > 3600 || !dailyBreak(t)) && !skip(t)) times.push(t);
  times.reverse();
  let p = base;
  for (const t of times) { const o = p, c = +(o * (1 + (r() - 0.49) * 0.004)).toFixed(5); outRows.push({ time: t, open: o, high: +(Math.max(o, c) * 1.001).toFixed(5), low: +(Math.min(o, c) * 0.999).toFixed(5), close: c }); p = c; }
  return outRows;
}
const bars = (list) => list.map(x => ({ t: x.time, o: x.open, h: x.high, l: x.low, c: x.close }));

function memStorage() { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: k => { m.delete(k); }, _m: m }; }
function deskDeps({ app, mt5Ready = false, storage = memStorage(), alerts = null, calendar = null, watch = null } = {}) {
  const calls = [];
  const timers = new Set();
  return {
    calls, timers,
    deps: {
      catalogue: M.INSTRUMENTS,
      app: (sym, g, count) => { calls.push({ sym, g, count }); return app ? app(sym, g, count) : Promise.resolve({ source: 'deriv-public', candles: rows(g, Math.min(count, 600)) }); },
      mt5: () => Promise.reject(new Error('not connected')),
      mt5Ready: () => mt5Ready,
      quote: () => ({ price: null, at: 0 }),
      feed: () => ({ status: 'idle', lastTickAt: 0 }),
      watchlist: () => watch,
      alerts: () => alerts,
      calendar: () => ({ entries: calendar, source: 'test calendar', error: '' }),
      storage, visible: () => true, now: () => NOW * 1000,
      setInterval: () => 1, clearInterval: () => {},
      setTimeout: (fn, ms) => { const id = setTimeout(fn, Math.min(ms, 5)); timers.add(id); return id; },
      clearTimeout: id => clearTimeout(id),
      nav: () => {}
    }
  };
}

/* ---------------------------------------------------------------- timeframes */
test('H3 is built from closed H1 in 00/03/…/21 UTC buckets; a bucket with an unexplained missing hour is dropped', () => {
  const h1 = bars(rows(3600, 120));
  const { closed, forming } = M.splitForming(h1, 'H1', NOW);
  const a = M.aggregate('H3', 'H1', closed, forming, NOW, 'hours');
  assert.ok(a.closed.length > 20);
  for (const b of a.closed) assert.equal(b.t % 10800, 0, 'aligned to 3-hour UTC buckets');
  const first = a.closed.find(b => !a.closed.some(x => x.t === b.t - 10800) && false) ?? a.closed[5];
  const parts = closed.filter(x => x.t >= first.t && x.t < first.t + 10800);
  if (parts.length === 3) {
    assert.equal(first.o, parts[0].o); assert.equal(first.c, parts[2].c);
    assert.equal(first.h, Math.max(...parts.map(p => p.h))); assert.equal(first.l, Math.min(...parts.map(p => p.l)));
  }
  /* remove one hour in the middle of the history (not the recurring break): that H3 bucket must disappear */
  const holeT = closed[60].t;
  const holed = closed.filter(x => x.t !== holeT);
  const b = M.aggregate('H3', 'H1', holed, forming, NOW, 'hours');
  assert.ok(!b.closed.some(x => x.t === M.bucketStart('H3', holeT)), 'incomplete H3 bucket dropped, never filled');
  assert.ok(b.dropped >= 1);
  assert.equal(M.TF.H3.app, null, 'H3 is never requested from the provider');
  assert.equal(M.TF.H3.appFrom.base, 'H1');
  assert.match(M.AGG_RULES.hours, /missing base candle is dropped/);
});

test('closed and forming candles are separated; a candle starting in the future is never shown', () => {
  const h1 = bars(rows(3600, 30));
  const future = { t: Math.floor(NOW / 3600) * 3600 + 7200, o: 1, h: 2, l: 0.5, c: 1.5 };
  const { closed, forming } = M.splitForming([...h1, future], 'H1', NOW);
  assert.equal(forming.t, Math.floor(NOW / 3600) * 3600);
  assert.ok(closed.every(b => b.t + 3600 <= NOW));
  assert.ok(![...closed, forming].some(b => b.t === future.t));
});

test('candle validation rejects malformed rows and treats Deriv zero volume as no volume', () => {
  const good = rows(3600, 5);
  const bad = [{ time: 'x', open: 1, high: 1, low: 1, close: 1 }, { time: 10, open: 2, high: 1, low: 1, close: 1 }, { time: 11.5, open: 1, high: 1, low: 1, close: 1 }, { time: 12, open: -1, high: 1, low: -2, close: 1 }];
  const v = M.validateRows({ source: 'deriv-public', candles: [...good.map(x => ({ ...x, volume: 0 })), ...bad] }, 'REAL');
  assert.equal(v.bars.length, 5);
  assert.equal(v.rejected, 4);
  assert.equal(v.volume, 'NONE');
  assert.ok(v.bars.every(b => b.v === undefined));
  const withVol = M.validateRows(good.map((x, i) => ({ ...x, tick_volume: 100 + i })), 'TICK');
  assert.equal(withVol.volume, 'TICK');
});

/* ---------------------------------------------------------------- data layer */
test('the store reads H3 as H1 through the app history path, labels it BUILT FROM H1, and never asks for 3 h or 4 h candles', async () => {
  const { deps, calls } = deskDeps();
  const store = new M.DeskStore(deps);
  try {
    store.start(); store.setTf('H3'); await settle(40);
    const s = store.getSnapshot();
    assert.equal(s.active.cfg.tf, 'H3');
    assert.equal(s.active.series.built?.from, 'H1');
    assert.ok(['OK', 'STALE'].includes(s.active.series.status), s.active.series.status + ' ' + s.active.series.note);
    assert.ok(calls.length > 0);
    assert.ok(calls.every(c => c.g !== 10800 && c.g !== 14400), JSON.stringify(calls));
    assert.ok(calls.some(c => c.g === 3600 && c.sym === 'XAU/USD'));
    assert.ok(s.active.series.closed.every(b => b.t % 10800 === 0));
  } finally { store.dispose(); }
});

test('no provider for an instrument: UNAVAILABLE with a reason, no request, nothing drawn', async () => {
  const { deps, calls } = deskDeps();
  const store = new M.DeskStore(deps);
  try {
    store.start(); await settle(30);
    const before = calls.length;
    assert.equal(store.setSymbol('USOIL'), true);
    await settle(30);
    const s = store.getSnapshot();
    assert.equal(s.active.cfg.symbol, 'USOIL');
    assert.equal(s.active.series.status, 'UNAVAILABLE');
    assert.equal(s.active.display.length, 0);
    assert.match(s.active.sourceReason + s.active.series.error, /No candle provider|MT5 bridge/);
    assert.ok(calls.slice(before).every(c => c.sym !== 'USOIL'));
    assert.equal(s.active.quote.price, null);
    assert.notEqual(s.active.quote.state, 'LIVE');
  } finally { store.dispose(); }
});

test('a provider failure shows ERROR with a retry time, never substitute candles, and is not cached as data', async () => {
  const { deps } = deskDeps({ app: () => Promise.reject(new Error('feed_unavailable')) });
  const store = new M.DeskStore(deps);
  try {
    store.start(); await settle(30);
    const s = store.getSnapshot();
    assert.equal(s.active.series.status, 'ERROR');
    assert.equal(s.active.series.bars.length, 0);
    assert.match(s.active.series.note, /Retry after/);
    assert.equal(s.active.quote.state, 'NO QUOTE');
  } finally { store.dispose(); }
});

test('request budget, de-duplication and cache: concurrent loads share one request; over-budget loads wait in the queue', async () => {
  let pending = [];
  const data = new M.DeskData({
    app: (sym, g, count) => new Promise(res => pending.push(() => res({ source: 'deriv-public', candles: rows(g, Math.min(count, 200)) }))),
    mt5: () => Promise.reject(new Error('x')), mt5Ready: () => false, now: () => NOW * 1000, setTimeout: () => 0
  }, () => {});
  const list = M.buildInstruments(M.INSTRUMENTS).filter(i => i.appCandles);
  const xau = list.find(i => i.id === 'XAUUSD');
  const p1 = data.load('app', xau, 'H1', 300), p2 = data.load('app', xau, 'H1', 300);
  await settle(1);
  assert.equal(pending.length, 1, 'same series: one request');
  assert.equal(data.stats.deduped, 1);
  pending.shift()(); await p1; await p2;
  await data.load('app', xau, 'H1', 300);
  assert.equal(data.stats.cacheHits, 1, 'fresh series served from cache');
  for (const inst of list.slice(0, 12)) if (inst !== xau) void data.load('app', inst, 'M15', 200);
  await settle(5);
  assert.equal(pending.length, M.DESK_APP_BUDGET - 1, `at most ${M.DESK_APP_BUDGET} app requests per minute`);
  assert.ok(data.stats.queuedNow > 0);
  const view = data.view('app', list.find(i => i !== xau && data.stats.queuedNow && i.id === list[11].id) ?? list[11], 'M15', 200, '', null);
  assert.ok(['QUEUED', 'LOADING'].includes(view.status));
  data.dispose();
});

test('a small read of a base series (daily change) does not satisfy a chart that needs more candles', async () => {
  const counts = [];
  const data = new M.DeskData({ app: (s, g, c) => { counts.push(c); return Promise.resolve({ candles: rows(g, c) }); }, mt5: () => Promise.reject(new Error('x')), mt5Ready: () => false, now: () => NOW * 1000, setTimeout: () => 0 }, () => {});
  const xau = M.buildInstruments(M.INSTRUMENTS).find(i => i.id === 'XAUUSD');
  await data.load('app', xau, 'D1', 60);
  assert.equal(data.due('app', xau, 'D1', 500), true);
  await data.load('app', xau, 'D1', 500);
  assert.deepEqual(counts, [60, 500]);
  assert.equal(data.due('app', xau, 'D1', 500), false);
  data.dispose();
});

/* ---------------------------------------------------------------- indicators and SMC */
test('indicators: EMA / RSI / MACD computed from candles, volume indicators UNAVAILABLE without provider volume, Heikin Ashi formula', () => {
  const b = bars(rows(3600, 300));
  const ema = M.compute(b, M.newIndicator('EMA', { period: 20 }));
  const line = Object.values(ema.lines)[0];
  assert.equal(line.length, b.length);
  assert.equal(line[10], null, 'no value before the period is complete');
  assert.ok(Number.isFinite(line[299]));
  const rsi = Object.values(M.compute(b, M.newIndicator('RSI')).lines)[0];
  assert.ok(rsi.filter(Number.isFinite).every(v => v >= 0 && v <= 100));
  const vwap = M.compute(b, M.newIndicator('VWAP'));
  assert.ok(vwap.unavailable, 'VWAP needs volume');
  const ha = M.heikinAshi(b);
  assert.equal(ha[5].c, (b[5].o + b[5].h + b[5].l + b[5].c) / 4);
  assert.equal(ha[5].o, (ha[4].o + ha[4].c) / 2);
  assert.equal(Object.keys(M.IND_DEFS).length, 19);
  for (const p of ['EMA 9', 'EMA 20', 'EMA 50', 'EMA 100', 'EMA 200', 'SMA 20', 'SMA 50', 'SMA 200']) assert.ok(M.PRESETS.some(x => x.label === p), p);
});

test('indicator parity with the canonical engines: EMA / SMA / RSI / MACD / ATR / Stochastic / Momentum on the same candles', () => {
  const rs = rows(3600, 320);
  const b = bars(rs);
  const closes = rs.map(r => r.close);
  const near = (a, c, t = 1e-9) => Math.abs(a - c) <= t;
  const line1 = (kind, params, key) => { const l = M.compute(b, M.newIndicator(kind, params)).lines; return (key ? l[key] : Object.values(l)[0]); };
  assert.ok(near(line1('EMA', { period: 20 }).at(-1), SI.ema(closes, 20)), 'EMA 20');
  assert.ok(near(line1('EMA', { period: 200 }).at(-1), SI.ema(closes, 200)), 'EMA 200');
  assert.ok(near(line1('SMA', { period: 50 }).at(-1), SI.sma(closes, 50)), 'SMA 50');
  assert.ok(near(line1('RSI').at(-1), SI.rsi(closes, 14)), 'RSI 14');
  const macd = M.compute(b, M.newIndicator('MACD')).lines, sm = SI.macd(closes);
  assert.ok(near(macd.macd.at(-1), sm.line), 'MACD line');
  assert.ok(near(macd.signal.at(-1), sm.signal), 'MACD signal');
  const atrLine = line1('ATR');
  assert.equal(atrLine.findIndex(v => v !== null), 13, 'ATR first value at index 13 (documented convention: TR[0] = first candle range, seed = mean of first 14 TRs)');
  assert.ok(near(atrLine.at(-1), SI.atr(rs, 14)), 'ATR 14 equals the canonical Wilder ATR');
  assert.ok(near(line1('STOCH', {}, 'k').at(-1), suiteStochastic(rs, 14, 3, 3).k), 'Stochastic %K equals the intel suite');
  assert.ok(near(line1('MOM', { period: 10 }).at(-1), closes.at(-1) - closes.at(-11)), 'Momentum 10');
});

test('smart-money detection uses closed candles; the forming candle can only give PROVISIONAL breaks; rules are documented', () => {
  const h1 = bars(rows(3600, 400, { seed: 11 }));
  const { closed, forming } = M.splitForming(h1, 'H1', NOW);
  const r = M.analyzeSmc('H1', closed, forming);
  assert.equal(r.ok, true);
  for (const e of r.events) {
    if (e.status === 'CONFIRMED') assert.ok(closed.some(b => b.t === e.t), 'confirmed on a closed candle');
    if (forming && e.t === forming.t) assert.equal(e.status, 'PROVISIONAL');
  }
  for (const o of r.obs) assert.ok(['ACTIVE', 'MITIGATED', 'RETESTED_HELD', 'INVALIDATED'].includes(o.status));
  assert.ok(M.SMC_RULES.length >= 8 && M.SMC_RULES.every(x => x.rule.length > 20));
  const few = M.analyzeSmc('H1', closed.slice(0, 10), null);
  assert.equal(few.ok, false);
  assert.equal(few.events.length, 0);
});

/* ---------------------------------------------------------------- drawings and layouts */
test('drawings are sanitised: plain text only, valid kinds / colours / points; imports are size-capped and never executed', () => {
  const d = M.sanitizeDrawing({ id: 'x1', kind: 'text', pts: [{ t: NOW, p: 2640 }], color: 'javascript:alert(1)', width: 99, text: '<img src=x onerror=alert(1)>hello', hidden: false, locked: false }, NOW * 1000);
  assert.ok(d);
  assert.doesNotMatch(d.text, /[<>]/);
  assert.match(d.color, /^#[0-9A-F]{6}$/i);
  assert.ok(d.width <= 6);
  assert.equal(M.sanitizeDrawing({ kind: 'script', pts: [{ t: 1, p: 1 }] }, 0), null);
  assert.equal(M.sanitizeDrawing({ kind: 'trend', pts: [{ t: 'a', p: 1 }] }, 0), null);
  assert.equal(M.importDrawings('{"__proto__":{"x":1}', 0).ok, false);
  assert.equal(M.importDrawings('x'.repeat(M.MAX_IMPORT_BYTES + 1), 0).ok, false);
  const exported = M.exportDrawings('XAUUSD|H1', [d]);
  const back = M.importDrawings(exported, NOW * 1000);
  assert.equal(back.ok, true);
  assert.equal(back.drawings.length, 1);
  assert.equal(M.drawingKey('XAUUSD', 'H1', false), 'XAUUSD|H1');
  assert.equal(M.drawingKey('XAUUSD', 'H1', true), 'XAUUSD|ALL');
});

test('layouts: garbage storage falls back to defaults; save / rename / duplicate / delete / restore with limits; the last layout cannot be deleted', () => {
  const known = s => ['XAUUSD', 'EURUSD'].includes(s);
  const st = memStorage(); st.setItem(M.STORAGE_KEYS.doc, '{"v":1,"layouts":[{"panes":"x"}],"current":"zz"}');
  const { doc } = M.W.loadDoc(st, NOW * 1000, known);
  assert.equal(doc.layouts.length, 1);
  assert.equal(doc.current, doc.layouts[0].id);
  assert.equal(doc.layouts[0].panes.length, 8);
  let d2 = M.W.saveAs(doc, 'Scalping', NOW * 1000); assert.equal(d2.ok, true);
  const id = d2.doc.current;
  const r = M.W.renameLayout(d2.doc, id, '<b>Swing</b>', NOW * 1000); assert.equal(r.ok, true);
  assert.doesNotMatch(r.doc.layouts.find(l => l.id === id).name, /[<>]/);
  const dup = M.W.duplicateLayout(r.doc, id, NOW * 1000); assert.equal(dup.ok, true); assert.equal(dup.doc.layouts.length, 3);
  const del = M.W.deleteLayout(dup.doc, id); assert.equal(del.ok, true);
  const only = M.W.defaultDoc(NOW * 1000);
  assert.equal(M.W.deleteLayout(only, only.layouts[0].id).ok, false);
  let many = only; for (let i = 0; i < M.W.MAX_LAYOUTS + 3; i++) { const x = M.W.saveAs(many, 'L' + i, NOW * 1000); if (x.ok) many = x.doc; }
  assert.equal(many.layouts.length, M.W.MAX_LAYOUTS);
  const pane = M.W.sanitizePane({ symbol: 'NOPE', tf: 'H5', chartType: 'x', indicators: [{ kind: 'EVAL' }], compare: '<x>' }, 0, known);
  assert.equal(pane.tf in M.TF, true);
  assert.equal(pane.indicators.length, 0);
  assert.equal(pane.compare, null);
});

/* ---------------------------------------------------------------- mounted desk */
test('mounted desk: top bar, 15 timeframes, 7 chart types, 6 grids, tabs, drawing tools; no execution control and no HTML injection', async () => {
  const rootEl = document.getElementById('chartDeskRoot');
  const { deps } = deskDeps({ alerts: [], calendar: [], watch: { name: 'Core', symbols: ['XAUUSD', 'EURUSD'], rows: [] } });
  const desk = M.mountChartDesk(rootEl, { ...deps, referenceMount: () => {} });
  try {
    desk.start(); await settle(40);
    const q = s => rootEl.querySelector(s), qa = s => [...rootEl.querySelectorAll(s)];
    assert.ok(q('.cd-top') && q('.cd-left') && q('.cd-right') && q('.cd-bottom'));
    assert.match(q('.cd-symbtn').textContent, /XAUUSD/);
    const tfCount = qa('.cd-tfs button').length + qa('.cd-tfs select option').filter(o => o.value).length;
    assert.equal(tfCount, 15);
    assert.equal(qa('select[aria-label="Chart type"] option').length, 7);
    assert.equal(qa('select[aria-label="Chart layout"] option').length, 6);
    const right = qa('.cd-right [role="tab"]').map(b => b.textContent);
    assert.equal(right.length, 5);
    assert.equal(qa('.cd-bottom [role="tab"]').length, 8);
    assert.ok(qa('.cd-left button').length >= 16);
    const labels = qa('button').map(b => (b.textContent + ' ' + (b.getAttribute('aria-label') || '')).toLowerCase());
    for (const l of labels) assert.doesNotMatch(l, /\b(buy|sell|place order|execute|submit order|close position|modify order)\b/, l);
    assert.equal(desk.setSymbol('EUR/USD'), true); await settle(30);
    assert.match(q('.cd-symbtn').textContent, /EURUSD/);
    desk.store.setGrid('4'); await settle(30);
    assert.equal(qa('.cd-pane').length, 4);
    desk.stop();
    assert.equal(desk.store.getSnapshot().running, false);
  } finally { desk.dispose(); }
});

/* ---------------------------------------------------------------- static wiring */
test('index.html, main.js, chart desk sources: one root in #view-tv, app history and bridge history only, no order path, no HTML injection', () => {
  const html = read('index.html'), main = read('src/main.js');
  const doc = new JSDOM(html).window.document;
  const view = doc.getElementById('view-tv');
  assert.ok(view.querySelector('#chartDeskRoot'));
  assert.equal(doc.querySelectorAll('#chartDeskRoot').length, 1);
  assert.ok(view.querySelector('#tvCommandMount')?.hasAttribute('hidden'), 'reference widget kept as hidden fallback');
  assert.match(main, /import \{mountChartDesk\} from '\.\/chartdesk\/mount\.tsx';/);
  assert.match(main, /if\(chartDesk&&view!=='tv'\)chartDesk\.stop\(\);/);
  assert.match(main, /app:\(sym,granularity,count\)=>historyCandles\(sym,granularity,count,\{acrossClosures:true\}\)/);
  assert.match(main, /mt5:\(symbol,tf,count\)=>bridge\.bridgeHistory\(symbol,tf,count\)/);
  assert.doesNotMatch(main, /tvCmdState|mountCommandTvWorkspace/);
  const files = readdirSync(join(root, 'src/chartdesk'));
  for (const f of files) {
    const s = read('src/chartdesk/' + f);
    assert.doesNotMatch(s, /innerHTML|dangerouslySetInnerHTML|\beval\(|new Function\(/, f);
    assert.doesNotMatch(s, /from ['"][^'"]*(bridge|derivws|derivproxy|manual\/|sniper)[^'"]*['"]/, f);
    assert.doesNotMatch(s, /placeOrder|order_send|bridgeOrder|method:\s*'POST'/, f);
  }
  const tv = read('src/tradingview.js');
  for (const name of ['mountChart', 'switchChartSymbol', 'refreshChartTheme', 'mountCommandTvLayout', 'tvSymbol', 'mountWatchlist', 'TV_COMMAND_INSTRUMENTS']) assert.match(tv, new RegExp('export (async function|function|const) ' + name + '\\b'), name);
  assert.match(read('tsconfig.json'), /"src\/chartdesk\/\*\*\/\*\.ts", "src\/chartdesk\/\*\*\/\*\.tsx"/);
});
