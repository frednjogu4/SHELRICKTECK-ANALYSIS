/*
 * Pro Scalper (src/proscalper) — indicators, panels and the signal engine.
 * Bundled with esbuild as Vite does. Covers: indicator values against
 * independent reference implementations (EMA, SMA, RSI, MACD, ATR, PSAR,
 * Bollinger) and hand-computed values; the EMA 200 filter classes; MACD
 * crossovers; PSAR flips and whipsaw; the documented confidence formula
 * (normalisation, contradiction penalty, bands, not a probability); and the
 * engine end to end on seven timeframes: BUY / SELL with evidence, WAIT on
 * timeframe conflicts, INSUFFICIENT DATA on missing timeframes, a stale
 * reading expiring to WAIT, reproducibility, and hypothetical targets.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'proscalper-engine-'));
const entry = join(dir, 'entry.ts');
const src = (p) => JSON.stringify(join(root, p));
writeFileSync(entry, [
  `export * from ${src('src/proscalper/config.ts')};`,
  `export * from ${src('src/proscalper/indicators.ts')};`,
  `export * from ${src('src/proscalper/panels.ts')};`,
  `export * from ${src('src/proscalper/engine.ts')};`,
  `export { PsStore } from ${src('src/proscalper/store.ts')};`,
  `export { closedOnly } from ${src('src/proscalper/Chart.tsx')};`,
  `export { MS_TF, MS_TFS } from ${src('src/marketstate/types.ts')};`
].join('\n'));
const out = join(dir, 'm.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => { rmSync(dir, { recursive: true, force: true }); });

const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const close = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

/* ---------------- independent reference implementations ---------------- */
const refSma = (v, n) => v.map((_, i) => (i < n - 1 ? null : v.slice(i - n + 1, i + 1).reduce((a, b) => a + b, 0) / n));
function refEma(v, n) { /* SMA seed, then k = 2/(n+1) */
  const out = v.map(() => null); if (v.length < n) return out;
  let e = v.slice(0, n).reduce((a, b) => a + b, 0) / n; out[n - 1] = e;
  for (let i = n; i < v.length; i++) { e = e + (2 / (n + 1)) * (v[i] - e); out[i] = e; }
  return out;
}
function refRsi(c, n) { /* Wilder */
  const out = c.map(() => null); if (c.length <= n) return out;
  let up = 0, dn = 0;
  for (let i = 1; i <= n; i++) { const d = c[i] - c[i - 1]; up += Math.max(d, 0); dn += Math.max(-d, 0); }
  up /= n; dn /= n; out[n] = dn === 0 ? 100 : 100 - 100 / (1 + up / dn);
  for (let i = n + 1; i < c.length; i++) { const d = c[i] - c[i - 1]; up = (up * (n - 1) + Math.max(d, 0)) / n; dn = (dn * (n - 1) + Math.max(-d, 0)) / n; out[i] = dn === 0 ? 100 : 100 - 100 / (1 + up / dn); }
  return out;
}
function refAtr(b, n) { /* Wilder: first value = mean of the first n true ranges (first TR = h − l) */
  const tr = b.map((x, i) => (i === 0 ? x.h - x.l : Math.max(x.h - x.l, Math.abs(x.h - b[i - 1].c), Math.abs(x.l - b[i - 1].c))));
  const out = b.map(() => null); if (b.length < n) return out;
  let a = tr.slice(0, n).reduce((s, x) => s + x, 0) / n; out[n - 1] = a;
  for (let i = n; i < b.length; i++) { a = (a * (n - 1) + tr[i]) / n; out[i] = a; }
  return out;
}
function refMacd(c, f, s, g) {
  const a = refEma(c, f), b = refEma(c, s);
  const line = c.map((_, i) => (a[i] !== null && b[i] !== null ? a[i] - b[i] : null));
  const first = line.findIndex((x) => x !== null);
  const sig = c.map(() => null);
  const tail = refEma(line.slice(first), g); tail.forEach((x, i) => { sig[first + i] = x; });
  return { line, signal: sig, hist: line.map((x, i) => (x !== null && sig[i] !== null ? x - sig[i] : null)) };
}
function refPsar(b, step, max) { /* Wilder's Parabolic SAR */
  const out = b.map(() => null); if (b.length < 3) return out;
  let long = b[1].c >= b[0].c, sar = long ? Math.min(b[0].l, b[1].l) : Math.max(b[0].h, b[1].h), ep = long ? Math.max(b[0].h, b[1].h) : Math.min(b[0].l, b[1].l), af = step;
  for (let i = 2; i < b.length; i++) {
    let next = sar + af * (ep - sar);
    if (long) {
      next = Math.min(next, b[i - 1].l, b[i - 2].l);
      if (b[i].l < next) { long = false; next = ep; ep = b[i].l; af = step; } else if (b[i].h > ep) { ep = b[i].h; af = Math.min(max, af + step); }
    } else {
      next = Math.max(next, b[i - 1].h, b[i - 2].h);
      if (b[i].h > next) { long = true; next = ep; ep = b[i].h; af = step; } else if (b[i].l < ep) { ep = b[i].l; af = Math.min(max, af + step); }
    }
    sar = next; out[i] = sar;
  }
  return out;
}

/* deterministic pseudo-random candles (LCG) */
function candles(n, seed = 7, drift = 0.02, t0 = 1_700_000_000, g = 300) {
  let s = seed, p = 100;
  const rnd = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
  return Array.from({ length: n }, (_, i) => {
    const o = p, c = o + drift + (rnd() - 0.5) * 1.2;
    const h = Math.max(o, c) + rnd() * 0.5, l = Math.min(o, c) - rnd() * 0.5;
    p = c; return { t: t0 + i * g, o, h, l, c, v: 0 };
  });
}
const P = M.DEFAULT_PERIODS;
const sarCfg = { step: 0.02, max: 0.2 };
const sameLine = (got, ref, label, tol = 1e-9) => {
  assert.equal(got.length, ref.length, label + ' length');
  for (let i = 0; i < ref.length; i++) {
    if (ref[i] === null) assert.ok(got[i] === null || got[i] === undefined, `${label}[${i}] must be empty before warm-up`);
    else assert.ok(close(got[i], ref[i], tol), `${label}[${i}] ${got[i]} vs reference ${ref[i]}`);
  }
};

test('indicators: hand-computed values', () => {
  const bars = [1, 2, 3, 4, 5].map((c, i) => ({ t: i * 60, o: c, h: c + 0.5, l: c - 0.5, c, v: 0 }));
  const pk = M.packOf('M1', bars, { ...P, rsi: 3, atr: 3 }, 3, sarCfg);
  /* EMA(3) of 1..5: seed SMA(1,2,3)=2, then 4·½+2·½=3, 5·½+3·½=4 — EMA 200 slot uses period 3 here */
  assert.deepEqual(pk.lines.ema200, [null, null, 2, 3, 4]);
  /* RSI(3) of a strictly rising series = 100 */
  assert.equal(pk.lines.rsi[3], 100); assert.equal(pk.lines.rsi[4], 100);
  /* ATR(3): TR = 1, max(1, 1.5, .5)=1.5, 1.5 → seed (1+1.5+1.5)/3, then Wilder */
  assert.ok(close(pk.lines.atr[2], 4 / 3));
  assert.ok(close(pk.lines.atr[3], (4 / 3 * 2 + 1.5) / 3));
  assert.deepEqual(pk.lines.range, [1, 1, 1, 1, 1], 'candle range = high − low');
});

test('indicators: EMA / SMA / RSI / MACD / ATR / PSAR / Bollinger match independent references on 600 candles', () => {
  const b = candles(600);
  const c = b.map((x) => x.c);
  const pk = M.packOf('M5', b, P, 200, sarCfg);
  const L = pk.lines;
  for (const n of [9, 20, 50, 100]) sameLine(L['ema' + n], refEma(c, n), 'EMA ' + n);
  sameLine(L.ema200, refEma(c, 200), 'EMA 200');
  sameLine(L.sma50, refSma(c, 50), 'SMA 50');
  sameLine(L.sma200, refSma(c, 200), 'SMA 200');
  sameLine(L.rsi, refRsi(c, 14), 'RSI 14');
  const md = refMacd(c, 12, 26, 9);
  sameLine(L.macd, md.line, 'MACD line'); sameLine(L.macdSignal, md.signal, 'MACD signal'); sameLine(L.macdHist, md.hist, 'MACD histogram');
  sameLine(L.atr, refAtr(b, 14), 'ATR 14');
  sameLine(L.psar, refPsar(b, 0.02, 0.2), 'PSAR 0.02 / 0.2');
  const mid = refSma(c, 20);
  for (let i = 19; i < c.length; i++) {
    const sd = Math.sqrt(c.slice(i - 19, i + 1).reduce((a, x) => a + (x - mid[i]) ** 2, 0) / 20);
    assert.ok(close(L.bbUpper[i], mid[i] + 2 * sd) && close(L.bbLower[i], mid[i] - 2 * sd), 'Bollinger ' + i);
    assert.ok(close(L.stdev[i], sd), 'StdDev ' + i);
  }
  /* RSI stays in 0…100, ATR positive, ADX in 0…100 */
  assert.ok(L.rsi.filter((x) => x !== null).every((x) => x >= 0 && x <= 100));
  assert.ok(L.atr.filter((x) => x !== null).every((x) => x > 0));
  assert.ok(L.adx.filter((x) => x !== null).every((x) => x >= 0 && x <= 100));
  /* configurable PSAR acceleration */
  sameLine(M.packOf('M5', b, P, 200, { step: 0.03, max: 0.3 }).lines.psar, refPsar(b, 0.03, 0.3), 'PSAR 0.03 / 0.3');
});

test('indicators: memoised per closed-candle array (incremental), recomputed when the candles or periods change', () => {
  const b = candles(300);
  const a1 = M.packOf('M5', b, P, 200, sarCfg), a2 = M.packOf('M5', b, P, 200, sarCfg);
  assert.equal(a1, a2, 'same closed array and parameters → same pack object');
  assert.notEqual(M.packOf('M5', b, { ...P, rsi: 10 }, 200, sarCfg), a1);
  assert.notEqual(M.packOf('M5', [...b], P, 200, sarCfg), a1);
});

test('indicators: readings table — current, previous, direction, interpretation, timeframe and candle time', () => {
  const b = candles(400);
  const pk = M.packOf('M15', b, P, 200, sarCfg);
  const rows = M.readingsOf(pk, P, { overbought: 70, oversold: 30, bull: 55, bear: 45, adxTrend: 25, adxRange: 20 }, 2, 200);
  const keys = rows.map((r) => r.key);
  for (const k of ['ema9', 'ema20', 'ema50', 'ema100', 'ema200', 'sma50', 'sma200', 'rsi', 'macd', 'stochK', 'mom', 'roc', 'atr', 'bb', 'stdev', 'range', 'adx', 'psar']) assert.ok(keys.some((x) => x.startsWith(k)), 'reading ' + k);
  for (const r of rows) {
    assert.equal(r.tf, 'M15'); assert.equal(r.candleT, b[b.length - 1].t);
    assert.ok(typeof r.interpretation === 'string' && r.interpretation.length > 0, r.key + ' interpretation');
  }
  const rsi = rows.find((r) => r.key === 'rsi');
  assert.ok(close(rsi.current, refRsi(b.map((x) => x.c), 14)[399]));
  assert.ok(close(rsi.previous, refRsi(b.map((x) => x.c), 14)[398]));
  /* too little history → N/A, never a value */
  const short = M.readingsOf(M.packOf('M15', b.slice(0, 50), P, 200, sarCfg), P, { overbought: 70, oversold: 30, bull: 55, bear: 45, adxTrend: 25, adxRange: 20 }, 2, 200);
  const e2 = short.find((r) => r.key === 'ema200');
  assert.equal(e2.current, null);
});

test('chart and engine use the same numbers: chart lines are computed on closed candles, the forming candle has none', () => {
  const b = candles(320);
  const pk = M.packOf('M5', b, P, 200, sarCfg);
  const inst = (kind, params) => ({ id: 'x', kind, params, color: '#fff', visible: true });
  const e = M.closedOnly(b, 1, inst('EMA', { period: 200 })).out.lines;
  const line = Object.values(e)[0];
  assert.equal(line.length, b.length + 1);
  assert.equal(line[b.length], null, 'no indicator value on the forming candle');
  sameLine(line.slice(0, b.length), pk.lines.ema200, 'chart EMA 200 = engine EMA 200');
  const r = Object.values(M.closedOnly(b, 1, inst('RSI', { period: 14 })).out.lines)[0];
  sameLine(r.slice(0, b.length), pk.lines.rsi, 'chart RSI = engine RSI');
  const s = Object.values(M.closedOnly(b, 1, inst('SAR', { step: 0.02, max: 0.2 })).out.lines)[0];
  sameLine(s.slice(0, b.length), pk.lines.psar, 'chart PSAR = engine PSAR');
});

/* ---------------- panels ---------------- */
const cfg = M.DEFAULT_SETTINGS;
function line(n, f, t0 = 1_700_000_000, g = 300) { return Array.from({ length: n }, (_, i) => { const c = f(i), o = f(i - 1 < 0 ? 0 : i - 1); return { t: t0 + i * g, o, h: Math.max(o, c) + 0.05, l: Math.min(o, c) - 0.05, c, v: 0 }; }); }

test('EMA 200 filter: ABOVE / BELOW / NEAR / INSUFFICIENT DATA with distance, slope, confirmation and conflict', () => {
  const up = line(400, (i) => 100 + i * 0.05);
  const a = M.ema200Of(M.packOf('M5', up, P, 200, sarCfg), cfg.ema200);
  assert.equal(a.cls, 'ABOVE'); assert.equal(a.slopeDir, 'RISING'); assert.ok(a.confirmed); assert.equal(a.conflict, null);
  assert.ok(close(a.distance, up[399].c - refEma(up.map((x) => x.c), 200)[399]));
  const dn = line(400, (i) => 200 - i * 0.05);
  assert.equal(M.ema200Of(M.packOf('M5', dn, P, 200, sarCfg), cfg.ema200).cls, 'BELOW');
  /* flat market: close sits on the EMA → NEAR, never confirmed */
  const flat = line(400, (i) => 100 + 0.2 * Math.sin(i / 3));
  const f = M.ema200Of(M.packOf('M5', flat, P, 200, sarCfg), { ...cfg.ema200, nearAtr: 2 });
  assert.ok(Math.abs(f.distanceAtr) <= 2); assert.equal(f.cls, 'NEAR'); assert.equal(f.confirmed, false);
  assert.equal(M.ema200Of(M.packOf('M5', flat, P, 200, sarCfg), { ...cfg.ema200, nearAtr: Math.abs(f.distanceAtr) / 2 }).cls === 'NEAR', false, 'the NEAR band is configurable');
  /* conflict: price pops above a still-falling EMA */
  const pop = line(400, (i) => (i < 399 ? 200 - i * 0.05 : 200 - 398 * 0.05 + 8)); /* one candle jumps above a falling EMA */
  const c = M.ema200Of(M.packOf('M5', pop, P, 200, sarCfg), cfg.ema200);
  assert.equal(c.cls, 'ABOVE'); assert.equal(c.slopeDir, 'FALLING'); assert.match(c.conflict, /above EMA 200 but the EMA is falling/);
  assert.equal(c.closesOnSide, 1); assert.equal(c.confirmed, false, 'one close above is not a confirmation');
  assert.equal(M.ema200Of(M.packOf('M5', up.slice(0, 150), P, 200, sarCfg), cfg.ema200).cls, 'INSUFFICIENT DATA');
  /* configurable period */
  assert.notEqual(M.ema200Of(M.packOf('M5', up.slice(0, 150), P, 100, sarCfg), { ...cfg.ema200, period: 100 }).cls, 'INSUFFICIENT DATA');
});

test('MACD panel: crossover detection and its age, histogram state', () => {
  const b = line(300, (i) => (i < 260 ? 100 - i * 0.05 : 100 - 260 * 0.05 + (i - 260) * 0.4));
  const pk = M.packOf('M5', b, P, 200, sarCfg);
  const m = M.macdOf(pk, b, []);
  const L = pk.lines;
  let k = null;
  for (let i = b.length - 1; i > 0; i--) { if (L.macd[i] !== null && L.macdSignal[i - 1] !== null && Math.sign(L.macd[i] - L.macdSignal[i]) !== Math.sign(L.macd[i - 1] - L.macdSignal[i - 1])) { k = i; break; } }
  assert.ok(k !== null);
  assert.equal(m.signalCross.dir, 'BULLISH');
  assert.equal(m.signalCross.barsAgo, b.length - 1 - k);
  assert.ok(close(m.line, L.macd[299]) && close(m.signal, L.macdSignal[299]) && close(m.hist, L.macdHist[299]));
  assert.equal(m.tf, 'M5');
});

test('PSAR panel: state, recent flip (unconfirmed), whipsaw warning', () => {
  const b = line(120, (i) => (i < 115 ? 100 - i * 0.2 : 100 - 115 * 0.2 + (i - 114) * 2));
  const p = M.psarOf(M.packOf('M5', b, P, 200, sarCfg), b, cfg.psar);
  assert.equal(p.state, 'BULLISH'); assert.equal(p.relation, 'BELOW PRICE');
  assert.ok(p.flipAgo !== null && p.flipAgo < 6);
  assert.equal(p.confirmed, p.flipAgo >= cfg.psar.confirmBars);
  const chop = line(120, (i) => 100 + ((i % 6) < 3 ? (i % 6) : 6 - (i % 6)) * 2);
  const w = M.psarOf(M.packOf('M5', chop, P, 200, sarCfg), chop, cfg.psar);
  assert.ok(w.flips20 >= cfg.psar.whipsawFlips); assert.equal(w.whipsaw, true); assert.match(w.warning, /False-reversal risk/);
});

/* ---------------- confidence ---------------- */
test('confidence: documented weighted formula, normalised over available weights, contradiction penalty, bands', () => {
  const W = M.DEFAULT_WEIGHTS;
  const raw = (vals) => M.FACTORS.map((id) => ({ id, value: vals[id] ?? null, tfs: [], evidence: [] }));
  /* everything agrees fully */
  const all = M.scoreOf(raw({ htf: 1, ema: 1, structure: 1, macd: 1, rsi: 1, psar: 1, liquidity: 1, volatility: 1 }), W, 0.5);
  assert.equal(all.confidence, 100); assert.equal(all.lean, 'BUY'); assert.equal(all.coverage, 1);
  /* hand computation: htf +1 (20), ema +1 (15), macd −1 (15), rsi 0 (10), vol 0.5 (5); others unavailable
     lean = sign(20+15−15) = BUY; points = 20 + 15 − 0.5·15 + 0 + 5·0.5 = 30; W = 65 → 46 */
  const s = M.scoreOf(raw({ htf: 1, ema: 1, macd: -1, rsi: 0, volatility: 0.5 }), W, 0.5);
  assert.equal(s.lean, 'BUY'); assert.equal(s.confidence, Math.round(100 * 30 / 65));
  assert.ok(close(s.coverage, 65 / 100));
  const f = Object.fromEntries(s.factors.map((x) => [x.id, x]));
  assert.equal(f.macd.stance, 'CONFLICTS'); assert.equal(f.macd.points, -7.5);
  assert.equal(f.rsi.stance, 'NEUTRAL'); assert.equal(f.structure.stance, 'UNAVAILABLE'); assert.equal(f.volatility.stance, 'QUALITY');
  /* a heavier penalty lowers it; the same inputs always give the same score */
  assert.ok(M.scoreOf(raw({ htf: 1, ema: 1, macd: -1, rsi: 0, volatility: 0.5 }), W, 1).confidence < s.confidence);
  assert.deepEqual(M.scoreOf(raw({ htf: 1, ema: 1, macd: -1, rsi: 0, volatility: 0.5 }), W, 0.5), s);
  /* SELL mirror */
  assert.equal(M.scoreOf(raw({ htf: -1, ema: -1, macd: 1, rsi: 0, volatility: 0.5 }), W, 0.5).lean, 'SELL');
  /* balanced → no lean, no confidence */
  const bal = M.scoreOf(raw({ htf: 1, ema: -1, structure: 1, macd: -1 }), { ...W, ema: 20, macd: 15 }, 0.5);
  assert.equal(bal.lean, null); assert.equal(bal.confidence, null);
  /* nothing available */
  assert.equal(M.scoreOf(raw({}), W, 0.5).confidence, null);
  /* configurable weights */
  const w2 = M.scoreOf(raw({ htf: 1, macd: -1 }), { ...W, htf: 40 }, 0.5);
  assert.equal(w2.confidence, Math.round(100 * (40 - 7.5) / 55));
  /* bands */
  assert.equal(M.bandOf(100), 'Very Strong'); assert.equal(M.bandOf(85), 'Very Strong'); assert.equal(M.bandOf(84), 'Strong'); assert.equal(M.bandOf(70), 'Strong');
  assert.equal(M.bandOf(69), 'Moderate'); assert.equal(M.bandOf(55), 'Moderate'); assert.equal(M.bandOf(54), 'Weak'); assert.equal(M.bandOf(40), 'Weak');
  assert.equal(M.bandOf(39), 'Insufficient Agreement'); assert.equal(M.bandOf(0), 'Insufficient Agreement'); assert.equal(M.bandOf(null), null);
});

/* ---------------- engine end to end (seven timeframes through the store) ---------------- */
const NOW = Date.parse('2026-11-23T09:07:30Z');
const T0 = Math.floor(NOW / 1000);
function makeWorld({ slope = {}, fail = {}, quote = 'live', spread = null, mirror = false } = {}) {
  let now = NOW;
  const calls = [];
  const up = (t, k) => 2000 + k * 0.6 * ((t - T0) / 3600) + 3 * Math.sin((t - T0) / (3600 * 7)) + 0.8 * Math.sin((t - T0) / 1300);
  const priceAt = (t, k) => (mirror ? 4000 - up(t, k) : up(t, k)); /* mirror: the exact downward reflection of the same path */
  const slopeOf = (g) => (g in slope ? slope[g] : (slope.all ?? 1));
  const rows = (g, n, nowSec) => {
    const k = slopeOf(g), newest = Math.floor(nowSec / g) * g;
    return Array.from({ length: n }, (_u, i) => {
      const start = newest - (n - 1 - i) * g, stop = Math.min(start + g, nowSec);
      let high = -Infinity, low = Infinity;
      for (let j = 0; j <= 8; j++) { const p = priceAt(start + ((stop - start) * j) / 8, k); high = Math.max(high, p); low = Math.min(low, p); }
      return { time: start, open: priceAt(start, k), high, low, close: priceAt(stop, k) };
    });
  };
  let frozen = null;
  const store = new Map();
  const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  let intervalFn = null;
  const deps = {
    instruments: () => [{ symbol: 'XAU/USD', name: 'Gold spot', digits: 2 }],
    candles: async (s, g, n) => { calls.push(g); await settle(1); if (fail[g]) throw new Error(fail[g]); return { source: 'Deriv public feed', candles: rows(g, n, Math.floor((frozen ?? now) / 1000)) }; },
    quote: () => {
      if (quote === 'none') return { price: null, at: 0 };
      const at = quote === 'old' ? now - 10 * 60_000 : now - 2000, p = priceAt(Math.floor(at / 1000), slopeOf(60));
      return spread === null ? { price: p, at } : { price: p, at, bid: p - spread / 2, ask: p + spread / 2 };
    },
    storage, notify: () => {}, now: () => now, hidden: () => false,
    setInterval: (fn) => { intervalFn = fn; return 1; }, clearInterval: () => {}
  };
  return { deps, calls, storage, setNow: (t) => { now = t; }, freezeCandles: () => { frozen = now; }, tick: () => intervalFn && intervalFn() };
}
async function run(w, settings = null) {
  const s = new M.PsStore(w.deps);
  if (settings) s.update(settings(s.settings()));
  s.start(); await settle(120);
  return s;
}

test('engine: an aligned uptrend on every timeframe → BUY with confidence, contributors, evidence and passed gates', async () => {
  const w = makeWorld();
  const s = await run(w);
  const snap = s.getSnapshot();
  const sig = snap.reading.signal;
  assert.deepEqual([...w.calls].sort((a, b) => a - b), [60, 300, 900, 3600, 14400, 86400], 'every timeframe from its own candles (2H built from 1H)');
  for (const r of snap.reading.rows) assert.ok(r.usable, r.tf + ' loads');
  assert.equal(sig.direction, 'BUY'); assert.equal(sig.lean, 'BUY'); assert.equal(sig.tf, 'M5');
  assert.ok(sig.confidence >= 70); assert.equal(sig.band, M.bandOf(sig.confidence));
  assert.ok(sig.gates.every((g) => g.pass !== false), 'all filters pass');
  /* explanations are the computed numbers */
  const htf = sig.factors.find((f) => f.id === 'htf');
  assert.ok(sig.why.some((x) => x.startsWith('Higher-timeframe trend (+' + htf.points.toFixed(1))), 'WHY lines carry the computed points');
  const r5 = snap.reading.rows.find((r) => r.tf === 'M5');
  assert.ok(sig.why.some((x) => x.includes('RSI ' + r5.rsi.toFixed(1))), 'RSI text = RSI value in the matrix');
  /* reproducible: confidence = documented formula over the listed contributors */
  const W = sig.factors.filter((f) => f.available).reduce((a, f) => a + f.weight, 0);
  const pts = sig.factors.reduce((a, f) => a + f.points, 0);
  assert.ok(Math.abs(sig.confidence - Math.round(100 * Math.min(1, Math.max(0, pts / W)))) <= 1);
  assert.ok(sig.warnings.some((x) => /Spread not verified/.test(x)), 'an unverified spread is said, not assumed');
  /* a BUY never rests on one indicator */
  assert.ok(sig.factors.filter((f) => f.stance === 'AGREES').length >= M.DEFAULT_SETTINGS.confidence.minFactors);
  /* hypothetical targets exist only for BUY / SELL and are on the right side */
  const t = snap.reading.targets;
  assert.equal(t.available, true); assert.equal(t.side, 'BUY');
  assert.ok(t.invalidation < t.entryLow && t.entryLow <= t.entryHigh);
  assert.ok(t.targets.length >= 2 && t.targets.every((x) => x.price > t.entryHigh));
  assert.ok(close(t.targets[0].rr, 1) && close(t.targets[1].rr, 2));
  assert.deepEqual(t.dollars.map((d) => d.usd), [2, 3, 4, 5, 10, M.DEFAULT_SETTINGS.targets.custom]);
  s.dispose();
});

test('engine: an aligned downtrend → SELL', async () => {
  const s = await run(makeWorld({ mirror: true }));
  const sig = s.getSnapshot().reading.signal;
  assert.equal(sig.direction, 'SELL'); assert.equal(sig.lean, 'SELL');
  const t = s.getSnapshot().reading.targets;
  assert.ok(t.invalidation > t.entryHigh && t.targets.every((x) => x.price < t.entryLow));
  s.dispose();
});

test('engine: higher timeframes against the 5M setup → WAIT with the conflict named', async () => {
  const s = await run(makeWorld({ slope: { 86400: 1, 14400: 1, 3600: 1, 900: -3, 300: -3, 60: -3 } }));
  const sig = s.getSnapshot().reading.signal;
  assert.equal(sig.direction, 'WAIT');
  assert.ok(sig.factors.some((f) => f.stance === 'CONFLICTS'), 'contradicting factors are penalised');
  assert.ok(sig.conflicts.length > 0 || sig.gates.some((g) => g.id === 'htf' && g.pass === false), 'timeframe conflict detected');
  assert.ok(sig.why.length > 0);
  assert.equal(s.getSnapshot().reading.targets.available, false, 'no levels for WAIT');
  s.dispose();
});

test('engine: a missing confirming timeframe → INSUFFICIENT DATA (never a substitute); a missing signal timeframe too', async () => {
  const a = await run(makeWorld({ fail: { 14400: 'provider rate limit' } }));
  const sa = a.getSnapshot().reading.signal;
  assert.equal(sa.direction, 'INSUFFICIENT DATA');
  assert.equal(sa.confidence === null || sa.direction !== 'BUY', true);
  assert.match(sa.gates.find((g) => g.id === 'htfdata').detail, /4H.*rate limit/);
  const row = a.getSnapshot().reading.rows.find((r) => r.tf === 'H4');
  assert.equal(row.usable, false); assert.equal(row.trend, 'UNKNOWN'); assert.equal(row.rsi, null, 'no H4 values are fabricated');
  a.dispose();
  const b = await run(makeWorld({ fail: { 300: 'timeout' } }));
  assert.equal(b.getSnapshot().reading.signal.direction, 'INSUFFICIENT DATA');
  b.dispose();
  /* with 4H disabled as a confirming timeframe, its absence is no longer critical */
  const c = await run(makeWorld({ fail: { 14400: 'provider rate limit' } }), (st) => ({ ...st, tfRules: { ...st.tfRules, htf: { ...st.tfRules.htf, H4: false } } }));
  assert.notEqual(c.getSnapshot().reading.signal.direction, 'INSUFFICIENT DATA');
  c.dispose();
});

test('engine: no price stream → WAIT (quote filter); a stale BUY expires to WAIT when no newer candle arrives', async () => {
  const q = await run(makeWorld({ quote: 'none' }));
  const sq = q.getSnapshot().reading.signal;
  assert.equal(sq.direction, 'WAIT'); assert.equal(sq.gates.find((g) => g.id === 'quote').pass, false);
  q.dispose();
  const w = makeWorld();
  const s = await run(w);
  const first = s.getSnapshot().reading.signal;
  assert.equal(first.direction, 'BUY');
  /* the provider stops delivering new candles; time moves past the validity window */
  w.freezeCandles();
  w.setNow(first.validUntil * 1000 + 6 * 60_000); /* one more 5M candle could have closed and its validity has also passed */
  w.tick(); await settle(80); w.tick(); await settle(20);
  const later = s.getSnapshot().reading.signal;
  assert.notEqual(later.direction, 'BUY', 'the old BUY is not kept as current');
  assert.ok(later.gates.some((g) => (g.id === 'fresh' || g.id === 'data') && g.pass === false));
  s.dispose();
});

test('engine: verified spread filter blocks a wide spread; EMA 200 filter modes', async () => {
  const wide = await run(makeWorld({ spread: 5 }));
  const sw = wide.getSnapshot().reading.signal;
  assert.equal(sw.direction, 'WAIT'); assert.equal(sw.gates.find((g) => g.id === 'spread').pass, false);
  assert.ok(wide.getSnapshot().live.spread > 4.99);
  wide.dispose();
  const tight = await run(makeWorld({ spread: 0.01 }));
  assert.equal(tight.getSnapshot().reading.signal.gates.find((g) => g.id === 'spread').pass, true);
  tight.dispose();
  /* the default mode is unchanged by the filter existing; info mode never blocks */
  assert.equal(M.DEFAULT_SETTINGS.ema200.mode, 'require');
  const info = await run(makeWorld(), (st) => ({ ...st, ema200: { ...st.ema200, mode: 'info' } }));
  const g = info.getSnapshot().reading.signal.gates.find((x) => x.id === 'ema200');
  assert.ok(!g || g.pass !== false);
  info.dispose();
});

test('engine: evaluate is pure — the same input gives the same reading', async () => {
  const s = await run(makeWorld());
  const r1 = s.getSnapshot().reading.signal;
  const s2 = await run(makeWorld());
  const r2 = s2.getSnapshot().reading.signal;
  const strip = (r) => JSON.parse(JSON.stringify({ ...r, computedAt: 0 }));
  assert.deepEqual(strip(r1), strip(r2));
  s.dispose(); s2.dispose();
});

test('settings: validation and group-wise sanitising', () => {
  const D = M.DEFAULT_SETTINGS;
  assert.deepEqual(M.settingsErrors(D), []);
  assert.ok(M.settingsErrors({ ...D, periods: { ...D.periods, rsi: 0 } }).length > 0);
  assert.ok(M.settingsErrors({ ...D, ema200: { ...D.ema200, mode: 'nonsense' } }).length > 0);
  const san = M.sanitizeSettings({ ...D, periods: { ...D.periods, rsi: -5 } });
  assert.deepEqual(san.settings.periods, D.periods); assert.ok(san.reset.length > 0);
  assert.equal(M.sanitizeSettings(null).settings.signalTf, D.signalTf);
  assert.notEqual(M.settingsHash(D), M.settingsHash({ ...D, confidence: { ...D.confidence, threshold: 71 } }));
});
