/*
 * Pro Scalper — Market Direction board (src/proscalper/board.ts + store + page).
 * Covers: confirmed BUY / SELL kept distinct from LEANING BUY / SELL, WAIT only
 * without a clear direction, missing candles → INSUFFICIENT DATA (no side), an
 * expired reading → STALE (never kept as current), 1h / 4h moves from closed
 * candles only, every market read by the SAME engine as the Dashboard, the
 * per-minute request budget, the Dashboard market loading first, nothing
 * requested while hidden, settings validated, row click → full analysis, and
 * no transaction wording on the board's controls.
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
const dom = new JSDOM('<!doctype html><html><head></head><body><div id="psRoot"></div></body></html>', { url: 'http://127.0.0.1:8790/', pretendToBeVisual: true });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'ResizeObserver']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
dom.window.HTMLCanvasElement.prototype.getContext = function () { return null; };
dom.window.Element.prototype.scrollIntoView = function () {};
globalThis.IS_REACT_ACT_ENVIRONMENT = false;
const dir = mkdtempSync(join(tmpdir(), 'proscalper-board-'));
const entry = join(dir, 'entry.ts');
const src = (p) => JSON.stringify(join(root, p));
writeFileSync(entry, [
  `export * from ${src('src/proscalper/board.ts')};`,
  `export * from ${src('src/proscalper/config.ts')};`,
  `export { mountProScalper } from ${src('src/proscalper/mount.tsx')};`
].join('\n'));
const out = join(dir, 'm.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => { rmSync(dir, { recursive: true, force: true }); dom.window.close(); });
const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

/* ---------------- pure reading rules ---------------- */
const gate = (id, pass, critical = false) => ({ id, label: id.toUpperCase(), detail: id + ' detail', pass, critical });
const sig = (o) => ({ direction: 'WAIT', lean: null, confidence: 50, band: 'Weak', gates: [gate('fresh', true)], conflicts: [], headline: 'headline', validUntil: 2_000, tf: 'M5', ...o });

test('reading: confirmed BUY / SELL are distinct from LEANING BUY / SELL; WAIT only without a clear direction', () => {
  const R = (s, min = 40, now = 1_000) => M.boardReadingOf(s, min, now);
  const b = R(sig({ direction: 'BUY', lean: 'BUY', confidence: 82 }));
  assert.deepEqual([b.kind, b.confirmed, b.side, b.tone], ['BUY', true, 'BUY', 'bull']);
  const s = R(sig({ direction: 'SELL', lean: 'SELL', confidence: 75 }));
  assert.deepEqual([s.kind, s.confirmed, s.side], ['SELL', true, 'SELL']);
  /* filters not all passed, evidence clearly favours a side → LEANING, never confirmed */
  const lb = R(sig({ lean: 'BUY', confidence: 58, gates: [gate('ema200', false)] }));
  assert.deepEqual([lb.kind, lb.confirmed, lb.side], ['LEANING BUY', false, 'BUY']);
  assert.match(lb.why, /^Not confirmed — EMA200: ema200 detail/);
  const ls = R(sig({ lean: 'SELL', confidence: 40, conflicts: ['4H BULLISH against the 5M setup'], gates: [gate('htf', false)] }));
  assert.deepEqual([ls.kind, ls.confirmed, ls.side], ['LEANING SELL', false, 'SELL']);
  assert.match(ls.why, /4H BULLISH against/, 'the named conflict explains why it is not confirmed');
  /* a lean below the clear-direction level, or no lean → WAIT with no side */
  const weak = R(sig({ lean: 'BUY', confidence: 39 }));
  assert.deepEqual([weak.kind, weak.side], ['WAIT', null]);
  assert.match(weak.why, /39.*needs 40/);
  const bal = R(sig({ lean: null, confidence: 12 }));
  assert.deepEqual([bal.kind, bal.side], ['WAIT', null]);
  assert.match(bal.why, /balanced/);
  /* the level is a setting */
  assert.equal(R(sig({ lean: 'BUY', confidence: 39 }), 30).kind, 'LEANING BUY');
});

test('reading: missing candles → INSUFFICIENT DATA, an expired reading → STALE, nothing loaded → QUEUED (never a side)', () => {
  const R = (s, now = 1_000) => M.boardReadingOf(s, 40, now);
  const i = R(sig({ direction: 'INSUFFICIENT DATA', lean: 'BUY', confidence: null, gates: [gate('htfdata', false, true)] }));
  assert.deepEqual([i.kind, i.side, i.confirmed], ['INSUFFICIENT DATA', null, false]);
  assert.match(i.why, /HTFDATA/);
  /* a BUY whose validity has passed is not shown as current */
  const st = R(sig({ direction: 'BUY', lean: 'BUY', confidence: 90, validUntil: 999 }), 1_000);
  assert.deepEqual([st.kind, st.side, st.confirmed], ['STALE', null, false]);
  assert.match(st.why, /not shown as current/);
  const q = R(null);
  assert.deepEqual([q.kind, q.side], ['QUEUED', null]);
  /* ranks: confirmed < leaning < wait < stale < missing < queued */
  const order = ['BUY', 'LEANING SELL', 'WAIT', 'STALE', 'INSUFFICIENT DATA', 'QUEUED'].map((k) => M.boardRank({ kind: k, confirmed: k === 'BUY' }, 50));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
});

test('movement: percent change between closed candles only; too few candles → N/A (null)', () => {
  const closed = Array.from({ length: 20 }, (_u, k) => ({ t: k * 900, o: 100, h: 100, l: 100, c: 100 + k }));
  assert.equal(M.moveOf({ closed }, 4), ((119 - 115) / 115) * 100);
  assert.equal(M.moveOf({ closed }, 19), 19);
  assert.equal(M.moveOf({ closed }, 20), null);
  assert.equal(M.moveOf(null, 4), null);
  const mv = M.movementOf({ closed });
  assert.equal(mv.h1, ((119 - 115) / 115) * 100);
  assert.equal(mv.h4, ((119 - 103) / 103) * 100);
  assert.equal(M.movementOf({ closed: closed.slice(0, 10) }).h4, null, 'no 4h move from 10 × 15M candles');
});

test('timeframes and settings: the board needs the signal, 15M and enabled higher timeframes; board settings validated', () => {
  const D = M.DEFAULT_SETTINGS;
  assert.deepEqual(M.neededTfs(D), ['M5', 'M15', 'H4', 'H1']);
  assert.deepEqual(M.neededTfs({ ...D, signalTf: 'M15', tfRules: { ...D.tfRules, htf: { D1: true, H4: false, H1: false } } }), ['M15', 'D1']);
  assert.deepEqual(D.board, { leanMin: 40, budgetPerMin: 8 });
  assert.ok(M.settingsErrors({ ...D, board: { leanMin: 5, budgetPerMin: 8 } }).some((e) => /Clear-direction/.test(e)));
  assert.ok(M.settingsErrors({ ...D, board: { leanMin: 40, budgetPerMin: 500 } }).some((e) => /requests per minute/.test(e)));
  assert.deepEqual(M.settingsErrors(D), []);
  /* settings stored before the board existed get the defaults, other groups untouched */
  const { board: _b, ...old } = JSON.parse(JSON.stringify(D));
  const s = M.sanitizeSettings({ ...old, signalTf: 'M15' });
  assert.deepEqual(s.settings.board, D.board);
  assert.equal(s.settings.signalTf, 'M15');
});

/* ---------------- store + page ---------------- */
const NOW = Date.parse('2026-11-23T09:07:30Z');
const T0 = Math.floor(NOW / 1000);
const memStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } }; };
const UP = (t) => 2000 + 0.6 * ((t - T0) / 3600) + 3 * Math.sin((t - T0) / (3600 * 7)) + 0.8 * Math.sin((t - T0) / 1300);
const KIND = { up: UP, down: (t) => 4000 - UP(t), flat: (t) => 2000 + 0.5 * Math.sin((t - T0) / 700) };
function world({ markets, fail = {}, budget } = {}) {
  let now = NOW, intervalFn = null;
  const calls = [];
  const storage = memStorage();
  if (budget) storage.setItem('shelricktech-proscalper-v1', JSON.stringify({ schema: 'proscalper-v1', settings: { ...JSON.parse(JSON.stringify(M.DEFAULT_SETTINGS)), board: { leanMin: 40, budgetPerMin: budget } }, history: [] }));
  const rows = (fn, g, n, nowSec) => { const newest = Math.floor(nowSec / g) * g; return Array.from({ length: n }, (_u, i) => { const start = newest - (n - 1 - i) * g, stop = Math.min(start + g, nowSec); let h = -Infinity, l = Infinity; for (let j = 0; j <= 8; j++) { const p = fn(start + ((stop - start) * j) / 8); h = Math.max(h, p); l = Math.min(l, p); } return { time: start, open: fn(start), high: h, low: l, close: fn(stop) }; }); };
  const deps = {
    instruments: () => markets.map(([symbol, , category]) => ({ symbol, name: symbol + ' name', digits: 2, category })),
    candles: async (s, g, n) => { calls.push([s, g, now]); await settle(1); if (fail[s]) throw new Error(fail[s]); const k = markets.find((m) => m[0] === s)[1]; return { source: 'Deriv public feed', candles: rows(KIND[k], g, n, Math.floor(now / 1000)) }; },
    quote: (s) => { const k = markets.find((m) => m[0] === s)?.[1]; return k ? { price: KIND[k](Math.floor(now / 1000)), at: now - 2000 } : { price: null, at: 0 }; },
    storage, notify: () => {}, now: () => now, hidden: () => false,
    setInterval: (fn) => { intervalFn = fn; return 1; }, clearInterval: () => { intervalFn = null; },
    openMarketState: () => {}
  };
  return { deps, calls, advance: (ms) => { now += ms; }, tick: () => intervalFn && intervalFn(), running: () => !!intervalFn };
}
const tab = async (name) => { const b = $$('.ps2-tabs button').find((x) => x.textContent.startsWith(name)); assert.ok(b, 'tab ' + name); b.click(); await settle(20); };
async function drive(w, rounds, stepMs = 2_000) { for (let i = 0; i < rounds; i++) { w.advance(stepMs); w.tick(); await settle(15); } }

test('board: every market read by the same engine; confirmed, leaning and missing data kept apart; within the request budget', async () => {
  const markets = [['XAU/USD', 'up', 'commodities'], ['EUR/USD', 'down', 'forex'], ['BTC/USD', 'up', 'crypto'], ['V75', 'flat', 'synthetics'], ['GBP/USD', 'up', 'forex']];
  const w = world({ markets, fail: { 'GBP/USD': 'provider rate limit' }, budget: 8 });
  const host = document.getElementById('psRoot');
  const c = M.mountProScalper(host, w.deps);
  assert.equal(w.calls.length, 0, 'nothing requested before Pro Scalper is shown');
  c.start(); await settle(120);
  /* the Dashboard market loads first: no other market is requested until its candles are in */
  const firstOther = w.calls.findIndex((x) => x[0] !== 'XAU/USD');
  const lastDash = w.calls.map((x) => x[0]).lastIndexOf('XAU/USD');
  assert.ok(firstOther === -1 || firstOther > lastDash, 'Dashboard market first');
  await drive(w, 80);
  const b = c.store.getSnapshot().board;
  assert.equal(b.total, 5);
  assert.equal(b.evaluated, 5, 'every market read');
  const by = Object.fromEntries(b.entries.map((e) => [e.symbol, e]));
  assert.equal(by['XAU/USD'].selected, true);
  assert.equal(by['XAU/USD'].reading.kind, c.store.getSnapshot().reading.signal.direction, 'the Dashboard market shows the Dashboard reading');
  assert.equal(by['EUR/USD'].reading.side, 'SELL', 'falling market → SELL side');
  assert.equal(by['BTC/USD'].reading.side, 'BUY', 'rising market → BUY side');
  for (const e of b.entries) {
    if (e.reading.confirmed) assert.ok(e.reading.kind === 'BUY' || e.reading.kind === 'SELL');
    if (e.reading.kind.startsWith('LEANING')) { assert.equal(e.reading.confirmed, false); assert.match(e.reading.why, /^Not confirmed/); }
  }
  assert.equal(by['GBP/USD'].reading.kind, 'INSUFFICIENT DATA');
  assert.equal(by['GBP/USD'].reading.side, null);
  assert.equal(by['GBP/USD'].confidence, null, 'no confidence without data');
  assert.equal(by['GBP/USD'].move.h1, null, 'no fabricated move');
  assert.ok(by['BTC/USD'].move.h1 !== null && by['BTC/USD'].move.h4 !== null);
  /* rows sorted: confirmed first, missing data last */
  const ranks = b.entries.map((e) => M.boardRank(e.reading, e.confidence));
  assert.deepEqual([...ranks].sort((x, y) => x - y), ranks);
  /* budget: board requests (non-Dashboard markets) never exceed 8 in any 60 s window */
  const other = w.calls.filter((x) => x[0] !== 'XAU/USD').map((x) => x[2]);
  for (const t of other) assert.ok(other.filter((u) => u > t - 60_000 && u <= t).length <= 8, 'per-minute budget kept');
  /* page */
  await tab('Market direction');
  const table = $('.ps2-board');
  assert.ok(table, 'board table');
  assert.equal($$('tbody tr', table).length, 5);
  const row = $$('tbody tr', table).find((r) => r.textContent.includes('GBP/USD'));
  assert.match(row.textContent, /INSUFFICIENT DATA/);
  assert.match(host.textContent, /not confirmed|confirmed/);
  /* controls carry no transaction wording */
  for (const btn of $$('button', host)) assert.doesNotMatch(btn.textContent, /\b(buy|sell|place|execute|submit|order|close position|modify)\b/i, btn.textContent);
  /* filters */
  $$('.ps2-seg button').find((x) => x.textContent === 'Bearish').click(); await settle(20);
  assert.ok($$('tbody tr', $('.ps2-board')).every((r) => /SELL/.test(r.textContent)));
  $$('.ps2-seg button').find((x) => x.textContent === 'All').click(); await settle(20);
  /* click → full analysis of that market on the Dashboard */
  $$('.ps2-board tbody tr').find((r) => r.textContent.includes('EUR/USD')).querySelector('.ps2-link').click(); await settle(80);
  assert.equal(c.store.getSnapshot().settings.symbol, 'EUR/USD');
  assert.ok($('.ps2-signal'), 'Dashboard signal panel shown');
  assert.match($('.ps2-signal').textContent, /Market direction/);
  /* hidden → no further requests */
  c.stop();
  const n = w.calls.length;
  w.advance(10 * 60_000); w.tick(); await settle(40);
  assert.equal(w.calls.length, n, 'no requests while Pro Scalper is hidden');
  assert.equal(w.running(), false);
  c.dispose();
});

test('board: candles are reused until a newer candle can close; a changed clear-direction level re-reads without requests', async () => {
  const markets = [['XAU/USD', 'up', 'commodities'], ['EUR/USD', 'down', 'forex']];
  const w = world({ markets });
  const c = M.mountProScalper(document.getElementById('psRoot'), w.deps);
  c.start(); await settle(100);
  await drive(w, 6, 1_000);
  assert.equal(c.store.getSnapshot().board.evaluated, 2);
  const n = w.calls.filter((x) => x[0] === 'EUR/USD').length;
  assert.equal(n, 4, 'EUR/USD: 5M, 15M, 4H and 1H only');
  await drive(w, 5, 1_000);
  assert.equal(w.calls.filter((x) => x[0] === 'EUR/USD').length, n, 'cached candles reused within the candle');
  /* raising the level re-reads from the cache */
  const saved = c.store.getSnapshot().settings;
  assert.deepEqual(c.store.update({ ...saved, board: { ...saved.board, leanMin: 90 } }), []);
  await drive(w, 2, 1_000);
  assert.equal(w.calls.filter((x) => x[0] === 'EUR/USD').length, n, 'no request for a settings change');
  const e = c.store.getSnapshot().board.entries.find((x) => x.symbol === 'EUR/USD');
  assert.equal(c.store.getSnapshot().board.leanMin, 90);
  if (e.reading.kind.startsWith('LEANING')) assert.ok(e.confidence >= 90);
  /* time passes beyond the next 5M close → the 5M candles are requested again */
  w.advance(5 * 60_000);
  await drive(w, 6, 1_000);
  assert.ok(w.calls.filter((x) => x[0] === 'EUR/USD').length > n, 'newer candles requested after a close');
  c.dispose();
});

test('safety: the board module has no order, bridge or broker path', () => {
  const s = read('src/proscalper/board.ts');
  assert.doesNotMatch(s, /from ['"][^'"]*(bridge|derivws|manual\/|sniper|exness|mt5)/i);
  assert.doesNotMatch(s, /fetch\(|XMLHttpRequest|WebSocket/);
  assert.match(read('src/proscalper/ProScalper.tsx'), /not confirmed/);
  assert.match(read('docs/PRO_SCALPER.md'), /Market direction board/i);
});
