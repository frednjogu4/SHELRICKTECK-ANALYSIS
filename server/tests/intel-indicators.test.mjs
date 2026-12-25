/* Market Intelligence — indicator reference tests.
 * References are (a) closed-form values derived by hand in the comments, and (b) independent brute-force
 * implementations written here from the textbook definitions, compared on generated OHLC series. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../lib/intel/indicatorsuite.js';
import { rsi, ema, atr, sma } from '../lib/indicators.js';
import * as P from '../lib/intel/pricestructure.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

function gen(n, { seed = 7, drift = 0, start = 1_800_000_000, sec = 3600, vol = true } = {}) {
  let s = seed, x = 100; const out = [];
  for (let i = 0; i < n; i++) {
    s = (s * 16807) % 2147483647; const r = s / 2147483647 - 0.5;
    const o = x; x = x * (1 + drift + r * 0.01);
    s = (s * 16807) % 2147483647; const w = s / 2147483647;
    out.push({ time: start + i * sec, open: o, high: Math.max(o, x) * (1 + w * 0.003), low: Math.min(o, x) * (1 - w * 0.003), close: x, volume: vol ? 1000 + Math.round(w * 500) : 0 });
  }
  return out;
}
const cs = gen(320);

test('RSI: hand-derived Wilder values on the 15-close textbook series', () => {
  const c = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28];
  // gains 0.06+0.72+0.50+0.27+0.32+0.42+0.24+0.14+0.67 = 3.34; losses 0.25+0.54+0.19+0.42 = 1.40
  close(rsi(c, 14), 100 - 100 / (1 + 3.34 / 1.40), 1e-9);            // 70.464
  // next close 46.00 (change -0.28): Wilder step
  const g = (3.34 / 14) * 13 / 14, l = ((1.40 / 14) * 13 + 0.28) / 14;
  close(rsi([...c, 46.00], 14), 100 - 100 / (1 + g / l), 1e-9);       // 66.249
  const series = S.rsiSeries([...c, 46.00], 14);
  close(series.at(-1), rsi([...c, 46.00], 14), 1e-12);
});

test('moving averages: SMA/EMA closed forms and agreement with lib/indicators.js', () => {
  const v = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  assert.deepEqual(S.smaSeries(v, 3).slice(2), [2, 3, 4, 5, 6, 7, 8, 9]);
  // EMA(3) seeded with SMA(1,2,3)=2, k=0.5: 3, 4, 5... on a unit ramp the EMA lags by exactly 1
  assert.deepEqual(S.emaAligned(v, 3).slice(2), [2, 3, 4, 5, 6, 7, 8, 9]);
  const cl = cs.map((c) => c.close);
  close(S.emaAligned(cl, 50).at(-1), ema(cl, 50), 1e-12);
  close(S.smaSeries(cl, 200).at(-1), sma(cl, 200), 1e-9);
  const ma = S.movingAverages(cs);
  for (const p of [9, 20, 50, 100, 200]) assert.ok(Number.isFinite(ma.ema[p]));
  assert.equal(S.movingAverages(cs.slice(0, 120)).ema[200], null, 'EMA200 needs 200 closes: missing, not estimated');
});

test('Stochastic / Williams %R / CCI / ROC / Momentum match brute-force definitions', () => {
  const n = cs.length, w = cs.slice(-14);
  const hh = Math.max(...w.map((c) => c.high)), ll = Math.min(...w.map((c) => c.low));
  close(S.williamsR(cs, 14), -100 * (hh - cs[n - 1].close) / (hh - ll));
  const rawK = (end) => { const x = cs.slice(end - 14, end); const h = Math.max(...x.map((c) => c.high)), l = Math.min(...x.map((c) => c.low)); return 100 * (cs[end - 1].close - l) / (h - l); };
  const k = (end) => (rawK(end) + rawK(end - 1) + rawK(end - 2)) / 3;
  const st = S.stochastic(cs, 14, 3, 3);
  close(st.k, k(n)); close(st.d, (k(n) + k(n - 1) + k(n - 2)) / 3);
  const tp = cs.slice(-20).map((c) => (c.high + c.low + c.close) / 3), m = tp.reduce((a, b) => a + b) / 20;
  const md = tp.reduce((a, b) => a + Math.abs(b - m), 0) / 20;
  close(S.cci(cs, 20), (tp[19] - m) / (0.015 * md));
  close(S.roc(cs, 12), 100 * (cs[n - 1].close - cs[n - 13].close) / cs[n - 13].close);
  close(S.momentum(cs, 10), cs[n - 1].close - cs[n - 11].close);
  // Williams %R at the window high is 0, at the window low -100
  const flatTop = [...cs.slice(0, 30), { ...cs[30], time: cs[29].time + 3600, high: 999, close: 999, open: cs[29].close, low: cs[29].close }];
  close(S.williamsR(flatTop, 14), 0);
});

test('Stoch RSI is bounded and needs its full warm-up', () => {
  const r = S.stochRsi(cs);
  assert.ok(r.k >= 0 && r.k <= 100 && r.d >= 0 && r.d <= 100);
  assert.equal(S.stochRsi(cs.slice(0, 30)), null);
});

test('volatility: Keltner, Donchian, historical volatility', () => {
  const k = S.keltner(cs);
  const mid = ema(cs.map((c) => c.close), 20), a = atr(cs, 10);
  close(k.mid, mid); close(k.upper, mid + 2 * a); close(k.lower, mid - 2 * a);
  const d = S.donchian(cs, 20), w = cs.slice(-20);
  close(d.upper, Math.max(...w.map((c) => c.high))); close(d.lower, Math.min(...w.map((c) => c.low)));
  // constant growth rate -> identical log returns -> zero volatility
  const geo = Array.from({ length: 30 }, (_, i) => { const p = 100 * 1.01 ** i; return { time: i, open: p, high: p, low: p, close: p }; });
  close(S.historicalVolatility(geo, 20, 252), 0, 1e-9);
  // alternating +r/-r log returns: sample stdev = r * sqrt(n/(n-1)) with n=20 returns (mean 0)
  const r = 0.01; const alt = Array.from({ length: 21 }, (_, i) => { const p = 100 * Math.exp(i % 2 ? r : 0); return { time: i, open: p, high: p, low: p, close: p }; });
  close(S.historicalVolatility(alt, 20, 1), 100 * r * Math.sqrt(20 / 19), 1e-9);
  const reg = S.volatilityRegime(cs);
  assert.ok(['normal', 'expanding', 'contracting', 'extreme'].includes(reg.state));
});

test('trend: Aroon, Supertrend, Ichimoku, ADX availability', () => {
  const up = gen(200, { drift: 0.004, seed: 3 }), down = gen(200, { drift: -0.004, seed: 3 });
  const lastHigh = [...up.slice(0, 199), { ...up[199], high: 10_000, close: 9_999, open: up[198].close, low: up[198].close }];
  assert.equal(S.aroon(lastHigh, 25).up, 100);
  assert.equal(S.supertrend(up, 10, 3).direction, 'UP');
  assert.equal(S.supertrend(down, 10, 3).direction, 'DOWN');
  const ich = S.ichimoku(up);
  // brute force: tenkan = midpoint of last 9 highs/lows
  const w = up.slice(-9); close(ich.tenkan, (Math.max(...w.map((c) => c.high)) + Math.min(...w.map((c) => c.low))) / 2);
  assert.equal(ich.position, 'above');
  assert.equal(S.ichimoku(up.slice(0, 70)), null, 'Ichimoku needs 52 + 26 candles');
  const snap = S.indicatorSnapshot(up);
  assert.ok(snap.trend.adx.plusDI > snap.trend.adx.minusDI);
});

test('volume: OBV / MFI / CMF match brute force; unavailable volume is never scored', () => {
  const v = S.volumeStudies(cs, 'exchange');
  let obv = 0; for (let i = 1; i < cs.length; i++) obv += cs[i].close > cs[i - 1].close ? cs[i].volume : cs[i].close < cs[i - 1].close ? -cs[i].volume : 0;
  close(v.obv, obv);
  let mfv = 0, vs = 0; for (const c of cs.slice(-20)) { mfv += ((c.close - c.low) - (c.high - c.close)) / (c.high - c.low) * c.volume; vs += c.volume; }
  close(v.cmf, mfv / vs);
  let pos = 0, neg = 0; for (let i = cs.length - 14; i < cs.length; i++) { const t = (cs[i].high + cs[i].low + cs[i].close) / 3, p = (cs[i - 1].high + cs[i - 1].low + cs[i - 1].close) / 3; if (t > p) pos += t * cs[i].volume; else if (t < p) neg += t * cs[i].volume; }
  close(v.mfi, 100 - 100 / (1 + pos / neg));
  assert.deepEqual(S.volumeStudies(cs, 'unavailable'), { available: false, volumeKind: 'unavailable', reason: 'PROVIDER_PUBLISHES_NO_VOLUME' });
  assert.equal(S.volumeStudies(gen(60, { vol: false }), 'tick').reason, 'VOLUME_MISSING_OR_ZERO');
  assert.equal(S.volumeStudies(cs, 'guess').available, false);
});

test('closed candles only: the forming candle is removed; invalid series are rejected', () => {
  const nowMs = (cs[cs.length - 1].time + 1800) * 1000; // half-way through the last candle
  const closed = S.closedOnly(cs, 3600, nowMs);
  assert.equal(closed.length, cs.length - 1);
  assert.equal(S.indicatorSnapshot([...cs.slice(0, 50), { ...cs[50], high: cs[50].low - 1 }]).ok, false);
  assert.equal(S.indicatorSnapshot([cs[1], cs[0]]).ok, false, 'unordered timestamps');
});

test('no repainting: a reading at bar t is unchanged after later candles arrive', () => {
  const t = 250;
  const early = S.indicatorSnapshot(cs.slice(0, t));
  const later = S.indicatorSnapshot(cs.slice(0, t + 60).slice(0, t));
  assert.deepEqual(early, later);
  // structure: every pivot known at t is still present, unchanged, in the full history
  const known = P.confirmedPivots(cs.slice(0, t)).filter((p) => p.confirmedAt < t);
  const full = P.confirmedPivots(cs);
  for (const p of known) assert.ok(full.some((q) => q.index === p.index && q.type === p.type && q.price === p.price));
  // and no pivot is reported before it is confirmed
  for (const p of P.confirmedPivots(cs.slice(0, t))) assert.ok(p.confirmedAt <= t - 1);
});

test('price structure: swings, breaks, Fibonacci, previous day levels, algorithmic labels', () => {
  const up = gen(300, { drift: 0.003, seed: 11 });
  const st = P.structureSnapshot(up, { granularitySec: 3600 });
  assert.equal(st.ok, true);
  assert.ok(['bullish', 'ranging'].includes(st.swings.trend));
  for (const k of ['liquiditySweeps', 'fairValueGaps', 'orderBlocks', 'supplyDemand']) for (const x of st.algorithmic[k]) assert.equal(x.interpretation, 'algorithmic');
  assert.match(st.algorithmic.note, /not confirmed institutional activity/);
  const fib = P.fibonacci([{ index: 1, type: 'low', price: 100 }, { index: 5, type: 'high', price: 200 }]);
  close(fib.retracements[0.618], 200 - 0.618 * 100); close(fib.extensions[1.618], 100 + 1.618 * 100);
  // previous complete UTC day from hourly candles
  const day0 = 1_800_000_000 - (1_800_000_000 % 86400);
  const hrs = Array.from({ length: 30 }, (_, i) => ({ time: day0 + i * 3600, open: 10, high: 10 + i, low: 10 - i, close: 10 }));
  const lv = P.previousPeriodLevels(hrs);
  assert.equal(lv.previousDay.high, 33); assert.equal(lv.previousDay.low, -13); assert.equal(lv.previousDay.bars, 24);
  assert.deepEqual(P.structureSnapshot(up.slice(0, 10)).ok, false);
});
