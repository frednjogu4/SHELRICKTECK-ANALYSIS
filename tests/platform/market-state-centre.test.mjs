/*
 * Market State Intelligence Centre (src/marketstate): bundled with esbuild as Vite does.
 * Covers the candle loader (six native requests, 2H built from closed 1H, the
 * forming candle never used, validation, cache / dedup, failures shown as
 * UNAVAILABLE), the analysis (indicator values traceable to the shared
 * Chart Desk engine, trend / structure / volatility / regime from real input,
 * no confidence on insufficient data), thresholds, quote freshness, DST-aware
 * sessions, alerts (baseline then real events), a jsdom render of the whole
 * centre with timeframe selection, and the static safety rules.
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
const dom = new JSDOM('<!doctype html><html><head></head><body><div id="msRoot"></div></body></html>', { url: 'http://127.0.0.1:8790/', pretendToBeVisual: true });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'ResizeObserver']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
dom.window.HTMLCanvasElement.prototype.getContext = function () { return null; };
dom.window.Element.prototype.scrollIntoView = function () {};
globalThis.IS_REACT_ACT_ENVIRONMENT = false;
const dir = mkdtempSync(join(tmpdir(), 'market-state-centre-'));
const entry = join(dir, 'entry.ts');
const src = (p) => JSON.stringify(join(root, p));
writeFileSync(entry, [
  `export * from ${src('src/marketstate/types.ts')};`,
  `export * from ${src('src/marketstate/config.ts')};`,
  `export { MsLoader } from ${src('src/marketstate/data.ts')};`,
  `export { analyzeTf, RULES } from ${src('src/marketstate/analysis.ts')};`,
  `export { quoteRead, sessionsRead, confluenceOf, overallOf, contextLevels } from ${src('src/marketstate/context.ts')};`,
  `export { detectAlerts } from ${src('src/marketstate/alerts.ts')};`,
  `export { MsStore } from ${src('src/marketstate/store.ts')};`,
  `export { mountMarketStateCentre } from ${src('src/marketstate/mount.tsx')};`,
  `export { ema, rsi, atr } from ${src('src/chartdesk/indicators.ts')};`,
  `export { DEFAULT_CONFIG } from ${src('src/strategy/config.ts')};`
].join('\n'));
const out = join(dir, 'm.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => { rmSync(dir, { recursive: true, force: true }); dom.window.close(); });
const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const memStorage = () => { const m = new Map(); return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } }; };

const NOW = Date.parse('2026-11-23T09:07:30Z'); /* Monday, 12:07 in Nairobi; London and Tokyo session hours */
const INSTRUMENTS = [{ symbol: 'XAU/USD', name: 'Gold spot', digits: 2 }, { symbol: 'EUR/USD', name: 'Euro / US dollar', digits: 5 }];

/* A continuous price path: a steady rise with two oscillations. Each candle is sampled from it,
   so every timeframe is a consistent view of the same market. */
const T0 = Math.floor(NOW / 1000);
const priceAt = (t, slope = 1) => 2000 + slope * 0.6 * ((t - T0) / 3600) + 3 * Math.sin((t - T0) / (3600 * 7)) + 0.8 * Math.sin((t - T0) / 1300);
function rows(g, n, nowSec, slope = 1) {
  const newest = Math.floor(nowSec / g) * g; /* this one is still forming */
  return Array.from({ length: n }, (_u, i) => {
    const start = newest - (n - 1 - i) * g, stop = Math.min(start + g, nowSec);
    let high = -Infinity, low = Infinity;
    for (let k = 0; k <= 8; k++) { const p = priceAt(start + ((stop - start) * k) / 8, slope); if (p > high) high = p; if (p < low) low = p; }
    return { time: start, open: priceAt(start, slope), high, low, close: priceAt(stop, slope) };
  });
}
function world({ fail = {}, slope = 1, mutate = null } = {}) {
  let now = NOW;
  const calls = [];
  const candles = async (symbol, g, n) => {
    calls.push([symbol, g, n]);
    await settle(2);
    if (fail[g]) throw new Error(fail[g]);
    let r = rows(g, n, Math.floor(now / 1000), slope);
    if (mutate) r = mutate(g, r);
    return { source: 'Deriv public feed, read by this browser', candles: r };
  };
  return { calls, candles, now: () => now, setNow: (t) => { now = t; } };
}
function deps(w, over = {}) {
  const storage = over.storage ?? memStorage();
  const notes = [];
  return {
    storage, notes,
    d: {
      instruments: () => INSTRUMENTS,
      candles: w.candles,
      quote: over.quote ?? (() => ({ price: priceAt(Math.floor(w.now() / 1000)), at: w.now() - 2000 })),
      storage, notify: (t, b) => notes.push([t, b]), now: w.now, hidden: () => false,
      setInterval: () => 1, clearInterval: () => {}
    }
  };
}

test('loader: six native requests, 2H built from closed 1H, the forming candle never used', async () => {
  const w = world();
  const L = new M.MsLoader({ candles: w.candles, now: w.now, minBars: () => 60, freshnessPeriods: () => 3 });
  await L.loadAll('XAU/USD');
  assert.deepEqual(w.calls.map((c) => c[1]).sort((a, b) => a - b), [60, 300, 900, 3600, 14400, 86400], 'no 2H request: it is built, never fetched or substituted');
  const nowSec = Math.floor(NOW / 1000);
  for (const tf of M.MS_TFS) {
    const s = L.series('XAU/USD', tf), sec = M.MS_TF[tf].sec;
    assert.equal(s.status, 'OK', tf);
    const last = s.closed[s.closed.length - 1];
    assert.ok(last.t + sec <= nowSec, tf + ': the newest closed candle has ended');
    assert.ok(s.forming && s.forming.t + sec > nowSec, tf + ': the forming candle is kept apart');
    assert.ok(!s.closed.includes(s.forming));
  }
  const h2 = L.series('XAU/USD', 'H2'), h1 = L.series('XAU/USD', 'H1');
  assert.equal(h2.derived.from, 'H1');
  assert.ok(h2.closed.every((b) => b.t % 7200 === 0), 'UTC-aligned 2-hour buckets');
  const b = h2.closed[h2.closed.length - 1];
  const parts = h1.closed.filter((x) => x.t >= b.t && x.t < b.t + 7200);
  assert.equal(parts.length, 2);
  assert.equal(b.o, parts[0].o); assert.equal(b.c, parts[1].c);
  assert.equal(b.h, Math.max(parts[0].h, parts[1].h)); assert.equal(b.l, Math.min(parts[0].l, parts[1].l));

  /* cache: nothing is due until a newer candle can have closed; concurrent loads are shared */
  const n = w.calls.length;
  await L.loadAll('XAU/USD');
  assert.equal(w.calls.length, n, 'served from the cache');
  w.setNow(NOW + 61_000);
  await Promise.all([L.load('XAU/USD', 'M1'), L.load('XAU/USD', 'M1')]);
  assert.deepEqual(w.calls.slice(n).map((c) => c[1]), [60], 'only the 1M series, requested once');
  assert.ok(L.stats.deduped >= 1);
});

test('loader: invalid rows are dropped and counted, failures are UNAVAILABLE with the reason, nothing generated', async () => {
  const w = world({ fail: { 60: 'rate limit reached' }, mutate: (g, r) => (g === 300 ? r.map((x, i) => (i === 50 ? { ...x, high: x.low - 1 } : x)) : r) });
  const L = new M.MsLoader({ candles: w.candles, now: w.now, minBars: () => 60, freshnessPeriods: () => 3 });
  await L.loadAll('XAU/USD');
  const m1 = L.series('XAU/USD', 'M1');
  assert.equal(m1.status, 'UNAVAILABLE');
  assert.match(m1.reason, /rate limit/);
  assert.equal(m1.closed.length, 0, 'no replacement candles');
  const m5 = L.series('XAU/USD', 'M5');
  assert.equal(m5.rejected, 1);
  assert.equal(m5.status, 'OK');
  assert.ok(L.stats.failures >= 1);
  assert.equal(L.due('XAU/USD', 'M1'), false, 'a rate-limit reply backs off');
});

test('loader: a look is paced (never six requests at once) and a refused series is retried staggered, not with the others', async () => {
  /* Six requests in the same instant spend a server's whole per-minute allowance before the first answer
     lands, and every series is refused together. Two at a time, and retries spread out. */
  const w = world();
  let active = 0, peak = 0;
  const paced = async (...args) => { active++; if (active > peak) peak = active; try { return await w.candles(...args); } finally { active--; } };
  const L = new M.MsLoader({ candles: paced, now: w.now, minBars: () => 60, freshnessPeriods: () => 3 });
  await L.loadAll('XAU/USD');
  assert.equal(w.calls.length, 6, 'still exactly six native series');
  assert.ok(peak <= 2, 'at most two candle requests in flight at once, not six: ' + peak);

  /* The 1M series is refused with a rate-limit reply: its retry is a minute PLUS its own stagger, so it
     cannot land in the same millisecond as the next series' retry. */
  const wf = world({ fail: { 60: 'rate_limited' } });
  const Lf = new M.MsLoader({ candles: wf.candles, now: wf.now, minBars: () => 60, freshnessPeriods: () => 3 });
  await Lf.loadAll('XAU/USD');
  wf.setNow(NOW + 60_500);
  assert.equal(Lf.due('XAU/USD', 'M1'), false, 'not retried at exactly one minute with the rest');
  wf.setNow(NOW + 68_000);
  assert.equal(Lf.due('XAU/USD', 'M1'), true, 'retried after its own stagger');
});

test('analysis: indicators are the shared Chart Desk engine on closed candles; trend and structure from real input', async () => {
  const w = world();
  const L = new M.MsLoader({ candles: w.candles, now: w.now, minBars: () => 60, freshnessPeriods: () => 3 });
  await L.loadAll('XAU/USD');
  const s = L.series('XAU/USD', 'H4');
  const a = M.analyzeTf(s, M.DEFAULT_CONFIG, M.DEFAULT_THRESHOLDS);
  assert.equal(a.ok, true);
  const bars = s.closed;
  const closes = bars.map((x) => x.c);
  const e20 = M.ema(closes, 20), r14 = M.rsi(closes, 14);
  assert.ok(Math.abs(a.ind.ema20 - e20[e20.length - 1]) < 1e-9, 'EMA 20 equals the Chart Desk engine on the closed candles');
  assert.ok(Math.abs(a.ind.rsi - r14[r14.length - 1]) < 1e-9, 'RSI 14 equals the Chart Desk engine');
  assert.equal(a.ind.close, bars[bars.length - 1].c, 'the newest CLOSED candle, not the forming one');
  assert.equal(a.trend.word, 'UPTREND');
  assert.equal(a.trend.dir, 'BULLISH');
  assert.ok(a.trend.strength > 0 && a.trend.strength <= 100);
  assert.ok(['VERY LOW', 'LOW', 'NORMAL', 'HIGH', 'EXTREME'].includes(a.volatility.cls));
  assert.ok(a.sr.every((l) => l.touches >= 1 && (l.strength === 'MAJOR') === (l.reactions >= M.DEFAULT_THRESHOLDS.srMajorReactions)), 'S/R strength follows the documented reaction count');
  for (const e of a.structure.events) assert.ok(e.t <= bars[bars.length - 1].t, 'no event from the forming candle');
  assert.ok(a.liquidity.every((l) => l.basis === 'DETECTED' || l.basis === 'INFERRED'));

  /* the same input in a falling market reads the other way */
  const wd = world({ slope: -1 });
  const Ld = new M.MsLoader({ candles: wd.candles, now: wd.now, minBars: () => 60, freshnessPeriods: () => 3 });
  await Ld.loadAll('XAU/USD');
  const ad = M.analyzeTf(Ld.series('XAU/USD', 'H4'), M.DEFAULT_CONFIG, M.DEFAULT_THRESHOLDS);
  assert.equal(ad.trend.word, 'DOWNTREND');
});

test('analysis: too few candles is UNCERTAIN with no confidence; thresholds are validated', async () => {
  const w = world({ mutate: (g, r) => (g === 3600 ? r.slice(-30) : r) });
  const L = new M.MsLoader({ candles: w.candles, now: w.now, minBars: () => 60, freshnessPeriods: () => 3 });
  await L.loadAll('XAU/USD');
  const s = L.series('XAU/USD', 'H1');
  assert.equal(s.status, 'INSUFFICIENT');
  const a = M.analyzeTf(s, M.DEFAULT_CONFIG, M.DEFAULT_THRESHOLDS);
  assert.equal(a.ok, false);
  assert.equal(a.regime.id, 'UNCERTAIN');
  assert.equal(a.regime.confidence, null);
  assert.equal(a.trend.word, 'UNKNOWN');

  assert.deepEqual(M.thresholdErrors(M.DEFAULT_THRESHOLDS), []);
  assert.ok(M.thresholdErrors({ ...M.DEFAULT_THRESHOLDS, volLow: 80 }).some((e) => /increase|between/.test(e)));
  assert.ok(M.thresholdErrors({ ...M.DEFAULT_THRESHOLDS, adxTrend: 'x' }).length >= 1);
  assert.equal(M.sanitizePrefs({ thresholds: { volLow: 999 } }).thresholds.volLow, M.DEFAULT_THRESHOLDS.volLow, 'stored invalid thresholds fall back to the defaults');
});

test('quote freshness: LIVE ≤15 s, DELAYED ≤2 min, then STALE; no price is UNAVAILABLE', () => {
  assert.equal(M.quoteRead({ price: 2000, at: NOW - 5000 }, NOW).state, 'LIVE');
  assert.equal(M.quoteRead({ price: 2000, at: NOW - 60_000 }, NOW).state, 'DELAYED');
  assert.equal(M.quoteRead({ price: 2000, at: NOW - 300_000 }, NOW).state, 'STALE');
  assert.equal(M.quoteRead({ price: null, at: NOW }, NOW).state, 'UNAVAILABLE');
  assert.equal(M.quoteRead({ price: 2000, at: 0 }, NOW).state, 'UNAVAILABLE');
});

test('sessions: London follows UK daylight saving (08:00 local = 07:00 UTC in summer, 08:00 UTC in winter)', () => {
  const at = (iso) => M.sessionsRead([], Date.parse(iso)).sessions.find((s) => s.id === 'LONDON').state.status;
  assert.equal(at('2026-07-15T07:30:00Z'), 'OPEN', 'summer: 08:30 BST');
  assert.equal(at('2026-11-23T07:30:00Z'), 'CLOSED', 'winter: 07:30 GMT, before the open');
  assert.equal(at('2026-11-23T08:30:00Z'), 'OPEN');
  const r = M.sessionsRead([], NOW);
  assert.equal(r.sessions.length, 4);
  assert.ok(r.sessions.every((s) => s.high === null), 'no session high/low without candles');
});

test('store + alerts: the first analysis is a baseline; regime history is recorded per timeframe', async () => {
  const w = world();
  const { d, storage } = deps(w);
  const st = new M.MsStore(d);
  st.start();
  await settle(80);
  const snap = st.getSnapshot();
  assert.equal(snap.prefs.symbol, 'XAU/USD');
  assert.equal(snap.alerts.length, 0, 'the baseline raises nothing');
  assert.equal(snap.core.overall.state === 'UNKNOWN', false, 'seven real series give a state');
  assert.ok(['BULLISH', 'BEARISH', 'RANGING', 'VOLATILE', 'TRANSITIONAL'].includes(snap.core.overall.state));
  assert.equal(snap.regimes.length, 7, 'one regime entry per analysable timeframe');
  assert.ok(storage.getItem(M.MS_REGIMES_KEY));
  assert.equal(snap.live.quote.state, 'LIVE');
  assert.equal(snap.live.status.H2.status === 'UNAVAILABLE', false);
  /* six requests for the whole centre */
  assert.equal(w.calls.length, 6);
  st.dispose();
});

test('jsdom render: the whole centre, timeframe selection updates the chart and every panel, no order control', async () => {
  const w = world();
  const { d } = deps(w);
  const host = document.getElementById('msRoot');
  const c = M.mountMarketStateCentre(host, d);
  c.start();
  await settle(120);
  const text = host.textContent;
  assert.ok(text.includes('Market State Intelligence Centre'));
  for (const id of ['overview', 'matrix', 'chart', 'trend', 'structure', 'liquidity', 'volatility', 'momentum', 'sr', 'regime', 'sessions', 'confluence', 'commentary', 'alerts', 'data']) assert.ok(host.querySelector('#ms2-' + id), 'panel ' + id);
  assert.equal(new Set([...host.querySelectorAll('[id^="ms2-"]')].map((e) => e.id)).size, host.querySelectorAll('[id^="ms2-"]').length, 'no duplicate panels');
  const rowsEl = [...host.querySelectorAll('.ms2-matrix tbody tr')];
  assert.deepEqual(rowsEl.map((r) => r.querySelector('.ms2-tfbtn').textContent), ['1D', '4H', '2H', '1H', '15M', '5M', '1M']);
  const badge = host.querySelector('[data-ms-state]');
  assert.ok(['BULLISH', 'BEARISH', 'RANGING', 'VOLATILE', 'TRANSITIONAL'].includes(badge.dataset.msState));
  assert.ok(host.querySelector('.ms2-nocanvas'), 'jsdom has no canvas: the chart says so instead of drawing nothing');
  assert.ok(text.includes('Chart · XAU/USD · 1H'));
  assert.match(text, /EMA 20\/50 strategy/);
  assert.match(host.querySelector('#ms2-trend').textContent, /BUY \(\+1\)|SELL \(−1\)|HOLD \(0\)/);

  /* select 15M in the matrix */
  rowsEl[4].querySelector('.ms2-tfbtn').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  await settle(20);
  assert.equal(c.store.getSnapshot().prefs.tf, 'M15');
  assert.ok(host.textContent.includes('Chart · XAU/USD · 15M'));
  assert.ok(host.textContent.includes('Trend · 15M'));
  assert.equal(host.querySelector('.ms2-matrix tr.sel').dataset.msTf, 'M15');

  const labels = [...host.querySelectorAll('button')].map((b) => b.textContent.trim());
  for (const l of labels) assert.doesNotMatch(l, /\b(buy|sell|place|execute|submit|close position|modify|order)\b/i, 'button: ' + l);
  assert.equal(w.calls.length, 6, 'rendering and selecting a timeframe request nothing more');
  c.dispose();
});

test('jsdom render: a timeframe that failed shows UNAVAILABLE with the provider reason', async () => {
  const w = world({ fail: { 60: 'history unavailable' } });
  const { d } = deps(w);
  const host = document.getElementById('msRoot');
  const c = M.mountMarketStateCentre(host, d);
  c.start();
  await settle(120);
  const row = host.querySelector('.ms2-matrix tr[data-ms-tf="M1"]');
  assert.match(row.textContent, /UNAVAILABLE — .*history unavailable/);
  c.dispose();
});

test('static: no order, bridge or broker path; no network call of its own; not the legacy engine', () => {
  const files = readdirSync(join(root, 'src/marketstate'));
  for (const f of files) {
    const code = read('src/marketstate/' + f);
    assert.doesNotMatch(code, /from\s+['"][^'"]*(bridge|derivws|\/manual\/|sniper|marketstate\.js)[^'"]*['"]/, f);
    assert.doesNotMatch(code, /\bfetch\s*\(|XMLHttpRequest|new WebSocket/, f + ': candles only through the injected history path');
    assert.doesNotMatch(code, /innerHTML|dangerouslySetInnerHTML/, f);
    assert.doesNotMatch(code, /placeOrder|order_send|orderSend/, f);
  }
  const main = read('src/main.js');
  assert.match(main, /candles:\(symbol,granularity,count\)=>historyCandles\(symbol,granularity,count,\{acrossClosures:true\}\)/);
  assert.ok(read('index.html').includes('id="msCentreRoot"'));
  assert.ok(read('tsconfig.json').includes('src/marketstate/**/*.tsx'));
});
