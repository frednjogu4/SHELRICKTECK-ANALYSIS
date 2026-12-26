/* ================================================================
 * Market Intelligence — indicator suite (ANALYSIS ONLY, pure functions)
 *
 * One place that computes every indicator family the intelligence engine
 * reads. It REUSES the reference implementations instead of adding another
 * copy (docs/MASTER_PROMPT_REPOSITORY_AUDIT.md IND-1 counted seven RSI and
 * five ATR copies):
 *   - SMA / EMA / Wilder RSI / MACD / Bollinger / Wilder ATR -> ../indicators.js
 *   - Wilder smoothing / ADX(+DI,-DI) / session VWAP          -> ../indicators.ext.js
 *   - Parabolic SAR                                           -> ../../v2/technical.js
 * Everything else (Stochastic, Stoch RSI, Williams %R, CCI, ROC, Momentum,
 * Keltner, Donchian, historical volatility, Aroon, Supertrend, Ichimoku,
 * OBV, MFI, CMF, volume MA) is defined here exactly once.
 *
 * Rules:
 *  - Input candles are CLOSED candles {time, open, high, low, close, volume},
 *    oldest first. The caller removes the still-forming candle
 *    (closedOnly() below); nothing here looks past the last element, so a value
 *    computed at bar t never changes when later bars arrive (no repainting).
 *  - Insufficient history returns null. Nothing is estimated or padded.
 *  - Volume studies run only when the caller declares real volume
 *    (volumeKind 'exchange' or 'tick'); 'unavailable' returns null for every
 *    volume study. Deriv candles carry no volume (lib/candlevalidation.js).
 * ================================================================ */

import { sma, emaSeries, ema, rsi, macd, bollingerBands, atr } from '../indicators.js';
import { wilder, adx, sessionVwap } from '../indicators.ext.js';
import { parabolicSAR } from '../../v2/technical.js';
import { maStrategy } from '../mastrategy.js';

export const VOLUME_KINDS = Object.freeze(['exchange', 'tick', 'unavailable']);

const isInt = (n) => Number.isInteger(n) && n > 0;
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const closes = (c) => c.map((x) => x.close);
const highs = (c) => c.map((x) => x.high);
const lows = (c) => c.map((x) => x.low);
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;

/** True when every candle has finite, consistent OHLC and strictly rising time. */
export function validCandles(candles) {
  if (!Array.isArray(candles) || !candles.length) return false;
  let prev = -Infinity;
  for (const c of candles) {
    if (!c || ![c.time, c.open, c.high, c.low, c.close].every(finite)) return false;
    if (c.high < Math.max(c.open, c.close, c.low) || c.low > Math.min(c.open, c.close, c.high)) return false;
    if (c.time <= prev) return false;
    prev = c.time;
  }
  return true;
}

/** Drop candles that have not finished at `nowMs` (time is the candle OPEN in seconds). */
export function closedOnly(candles, granularitySec, nowMs) {
  if (!Array.isArray(candles) || !isInt(granularitySec) || !finite(nowMs)) return [];
  const nowSec = nowMs / 1000;
  return candles.filter((c) => c && finite(c.time) && c.time + granularitySec <= nowSec);
}

/* ---------------- A. moving averages ---------------- */

/** SMA aligned to the input: out[i] is the SMA ending at i, null during warm-up. */
export function smaSeries(values, period) {
  if (!isInt(period) || !Array.isArray(values) || !values.every(finite)) return null;
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

/** EMA aligned to the input (seeded with the SMA of the first `period` values, as ../indicators.js). */
export function emaAligned(values, period) {
  const s = emaSeries(values, period);
  if (!s) return null;
  return new Array(period - 1).fill(null).concat(s);
}

export function movingAverages(candles) {
  const cl = closes(candles);
  const price = cl[cl.length - 1];
  const out = { price, ema: {}, sma: {}, position: {}, crossovers: [], slope: null, separation: null };
  for (const p of [9, 20, 50, 100, 200]) out.ema[p] = ema(cl, p);
  for (const p of [20, 50, 100, 200]) out.sma[p] = sma(cl, p);
  for (const [k, v] of Object.entries(out.ema)) if (v != null) out.position['ema' + k] = price > v ? 'above' : price < v ? 'below' : 'at';
  for (const [k, v] of Object.entries(out.sma)) if (v != null) out.position['sma' + k] = price > v ? 'above' : price < v ? 'below' : 'at';
  const a = atr(candles, 14);
  const e20 = emaAligned(cl, 20);
  if (a && e20 && e20.length > 5 && e20[e20.length - 6] != null) {
    /* Slope: EMA20 change over the last 5 closed bars in ATR units (scale-free across markets). */
    out.slope = (e20[e20.length - 1] - e20[e20.length - 6]) / a;
  }
  if (a && out.ema[20] != null && out.ema[50] != null) out.separation = (out.ema[20] - out.ema[50]) / a;
  /* Crossovers within the last 5 closed bars: fast/slow pairs. */
  const pairs = [['ema', 9, 20], ['ema', 20, 50], ['sma', 50, 200]];
  for (const [kind, f, s] of pairs) {
    const fs = kind === 'ema' ? emaAligned(cl, f) : smaSeries(cl, f);
    const ss = kind === 'ema' ? emaAligned(cl, s) : smaSeries(cl, s);
    if (!fs || !ss) continue;
    for (let i = Math.max(1, cl.length - 5); i < cl.length; i++) {
      if ([fs[i], ss[i], fs[i - 1], ss[i - 1]].some((v) => v == null)) continue;
      const before = fs[i - 1] - ss[i - 1], after = fs[i] - ss[i];
      if (before <= 0 && after > 0) out.crossovers.push({ pair: `${kind.toUpperCase()}${f}/${s}`, direction: 'bullish', barsAgo: cl.length - 1 - i });
      if (before >= 0 && after < 0) out.crossovers.push({ pair: `${kind.toUpperCase()}${f}/${s}`, direction: 'bearish', barsAgo: cl.length - 1 - i });
    }
  }
  return out;
}

/* ---------------- B. momentum ---------------- */

/** Full Stochastic: %K = SMA(rawK, smoothK), %D = SMA(%K, d). */
export function stochastic(candles, kPeriod = 14, smoothK = 3, dPeriod = 3) {
  if (!isInt(kPeriod) || !isInt(smoothK) || !isInt(dPeriod) || candles.length < kPeriod + smoothK + dPeriod - 2) return null;
  const raw = [];
  for (let i = kPeriod - 1; i < candles.length; i++) {
    const w = candles.slice(i - kPeriod + 1, i + 1);
    const hh = Math.max(...highs(w)), ll = Math.min(...lows(w));
    raw.push(hh === ll ? 50 : (100 * (candles[i].close - ll)) / (hh - ll));
  }
  const k = smaSeries(raw, smoothK).filter((v) => v != null);
  const d = smaSeries(k, dPeriod).filter((v) => v != null);
  if (!k.length || !d.length) return null;
  return { k: k[k.length - 1], d: d[d.length - 1], prevK: k.length > 1 ? k[k.length - 2] : null, prevD: d.length > 1 ? d[d.length - 2] : null };
}

/** Wilder RSI series aligned to closes (null during warm-up). Same seed as ../indicators.js rsi(). */
export function rsiSeries(cl, period = 14) {
  if (!isInt(period) || cl.length < period + 1) return null;
  const out = new Array(cl.length).fill(null);
  let g = 0, l = 0;
  for (let i = 1; i <= period; i++) { const ch = cl[i] - cl[i - 1]; if (ch > 0) g += ch; else l -= ch; }
  g /= period; l /= period;
  const val = () => (g === 0 && l === 0 ? 50 : l === 0 ? 100 : g === 0 ? 0 : 100 - 100 / (1 + g / l));
  out[period] = val();
  for (let i = period + 1; i < cl.length; i++) {
    const ch = cl[i] - cl[i - 1];
    g = (g * (period - 1) + Math.max(ch, 0)) / period;
    l = (l * (period - 1) + Math.max(-ch, 0)) / period;
    out[i] = val();
  }
  return out;
}

/** Stochastic RSI (RSI 14, stoch 14, %K 3, %D 3), 0..100. */
export function stochRsi(candles, rsiPeriod = 14, stochPeriod = 14, smoothK = 3, dPeriod = 3) {
  const rs = rsiSeries(closes(candles), rsiPeriod);
  if (!rs) return null;
  const vals = rs.filter((v) => v != null);
  if (vals.length < stochPeriod + smoothK + dPeriod - 2) return null;
  const raw = [];
  for (let i = stochPeriod - 1; i < vals.length; i++) {
    const w = vals.slice(i - stochPeriod + 1, i + 1);
    const hi = Math.max(...w), lo = Math.min(...w);
    raw.push(hi === lo ? 50 : (100 * (vals[i] - lo)) / (hi - lo));
  }
  const k = smaSeries(raw, smoothK).filter((v) => v != null);
  const d = smaSeries(k, dPeriod).filter((v) => v != null);
  if (!k.length || !d.length) return null;
  return { k: k[k.length - 1], d: d[d.length - 1] };
}

export function williamsR(candles, period = 14) {
  if (!isInt(period) || candles.length < period) return null;
  const w = candles.slice(-period);
  const hh = Math.max(...highs(w)), ll = Math.min(...lows(w));
  return hh === ll ? -50 : (-100 * (hh - candles[candles.length - 1].close)) / (hh - ll);
}

/** CCI with the 0.015 Lambert constant over typical price. */
export function cci(candles, period = 20) {
  if (!isInt(period) || candles.length < period) return null;
  const tp = candles.slice(-period).map((c) => (c.high + c.low + c.close) / 3);
  const m = mean(tp);
  const md = mean(tp.map((v) => Math.abs(v - m)));
  return md === 0 ? 0 : (tp[tp.length - 1] - m) / (0.015 * md);
}

export function roc(candles, period = 12) {
  if (!isInt(period) || candles.length < period + 1) return null;
  const now = candles[candles.length - 1].close, then = candles[candles.length - 1 - period].close;
  return then === 0 ? null : (100 * (now - then)) / then;
}

export function momentum(candles, period = 10) {
  if (!isInt(period) || candles.length < period + 1) return null;
  return candles[candles.length - 1].close - candles[candles.length - 1 - period].close;
}

/* ---------------- C. volatility ---------------- */

export function keltner(candles, emaPeriod = 20, atrPeriod = 10, mult = 2) {
  const mid = ema(closes(candles), emaPeriod);
  const a = atr(candles, atrPeriod);
  if (mid == null || a == null) return null;
  return { mid, upper: mid + mult * a, lower: mid - mult * a };
}

export function donchian(candles, period = 20) {
  if (!isInt(period) || candles.length < period) return null;
  const w = candles.slice(-period);
  const upper = Math.max(...highs(w)), lower = Math.min(...lows(w));
  return { upper, lower, mid: (upper + lower) / 2 };
}

/** Close-to-close historical volatility: sample stdev of log returns × sqrt(periodsPerYear), in %. */
export function historicalVolatility(candles, period = 20, periodsPerYear = 252) {
  if (!isInt(period) || candles.length < period + 1 || !(periodsPerYear > 0)) return null;
  const cl = closes(candles).slice(-(period + 1));
  if (cl.some((v) => v <= 0)) return null;
  const r = [];
  for (let i = 1; i < cl.length; i++) r.push(Math.log(cl[i] / cl[i - 1]));
  const m = mean(r);
  const variance = r.reduce((s, v) => s + (v - m) ** 2, 0) / (r.length - 1);
  return Math.sqrt(variance) * Math.sqrt(periodsPerYear) * 100;
}

/** Expansion / contraction: current ATR14 vs its own 50-bar average, and Bollinger width percentile over 100 bars. */
export function volatilityRegime(candles) {
  if (candles.length < 70) return null;
  const atrNow = atr(candles, 14);
  const atrs = [];
  for (let end = candles.length - 50; end <= candles.length; end++) { const v = atr(candles.slice(0, end), 14); if (v != null) atrs.push(v); }
  if (atrNow == null || !atrs.length) return null;
  const ratio = atrNow / mean(atrs);
  const widths = [];
  for (let end = Math.max(20, candles.length - 100); end <= candles.length; end++) {
    const b = bollingerBands(closes(candles.slice(0, end)), 20, 2);
    if (b && b.bandwidth != null) widths.push(b.bandwidth);
  }
  const cur = widths[widths.length - 1];
  const percentile = widths.length ? (100 * widths.filter((w) => w <= cur).length) / widths.length : null;
  const state = ratio >= 2.5 ? 'extreme' : ratio >= 1.25 ? 'expanding' : ratio <= 0.75 ? 'contracting' : 'normal';
  return { atr: atrNow, atrRatio: ratio, bandwidthPercentile: percentile, state };
}

/* ---------------- D. trend strength ---------------- */

export function aroon(candles, period = 25) {
  if (!isInt(period) || candles.length < period + 1) return null;
  const w = candles.slice(-(period + 1));
  let hiIdx = 0, loIdx = 0;
  for (let i = 0; i < w.length; i++) { if (w[i].high >= w[hiIdx].high) hiIdx = i; if (w[i].low <= w[loIdx].low) loIdx = i; }
  const up = (100 * (period - (w.length - 1 - hiIdx))) / period;
  const down = (100 * (period - (w.length - 1 - loIdx))) / period;
  return { up, down, oscillator: up - down };
}

/** Supertrend (ATR Wilder `period`, multiplier `mult`); returns the line and direction at the last bar. */
export function supertrend(candles, period = 10, mult = 3) {
  if (!isInt(period) || candles.length < period + 2) return null;
  const tr = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i], p = candles[i - 1];
    tr.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
  }
  const atrS = wilder(tr, period); /* atrS[j] corresponds to candles[j + period] */
  if (!atrS) return null;
  let upper = null, lower = null, dir = 1, line = null;
  for (let j = 0; j < atrS.length; j++) {
    const i = j + period, c = candles[i], hl2 = (c.high + c.low) / 2;
    const bu = hl2 + mult * atrS[j], bl = hl2 - mult * atrS[j];
    const prevClose = candles[i - 1].close;
    upper = upper == null || bu < upper || prevClose > upper ? bu : upper;
    lower = lower == null || bl > lower || prevClose < lower ? bl : lower;
    if (line == null) dir = c.close >= hl2 ? 1 : -1;
    else if (dir === 1 && c.close < lower) dir = -1;
    else if (dir === -1 && c.close > upper) dir = 1;
    line = dir === 1 ? lower : upper;
  }
  return { value: line, direction: dir === 1 ? 'UP' : 'DOWN' };
}

/** Ichimoku (9, 26, 52). Cloud at the current bar = spans computed 26 bars ago (no forward projection used). */
export function ichimoku(candles, tenkanP = 9, kijunP = 26, spanBP = 52) {
  const need = spanBP + kijunP;
  if (candles.length < need) return null;
  const mid = (arr) => (Math.max(...highs(arr)) + Math.min(...lows(arr))) / 2;
  const at = (end) => {
    const upto = candles.slice(0, end);
    const tenkan = mid(upto.slice(-tenkanP)), kijun = mid(upto.slice(-kijunP));
    return { tenkan, kijun, spanA: (tenkan + kijun) / 2, spanB: mid(upto.slice(-spanBP)) };
  };
  const now = at(candles.length);
  const shifted = at(candles.length - kijunP); /* spans of the bar 26 bars back are the cloud plotted at this bar */
  const price = candles[candles.length - 1].close;
  const top = Math.max(shifted.spanA, shifted.spanB), bottom = Math.min(shifted.spanA, shifted.spanB);
  return {
    tenkan: now.tenkan, kijun: now.kijun, cloudTop: top, cloudBottom: bottom,
    position: price > top ? 'above' : price < bottom ? 'below' : 'inside',
    cloudColour: shifted.spanA >= shifted.spanB ? 'bullish' : 'bearish'
  };
}

/* ---------------- E. volume (only with declared real volume) ---------------- */

const hasVolume = (candles) => candles.every((c) => finite(c.volume) && c.volume >= 0) && candles.some((c) => c.volume > 0);

export function volumeStudies(candles, volumeKind) {
  if (!VOLUME_KINDS.includes(volumeKind)) return { available: false, volumeKind: 'unavailable', reason: 'UNKNOWN_VOLUME_KIND' };
  if (volumeKind === 'unavailable') return { available: false, volumeKind, reason: 'PROVIDER_PUBLISHES_NO_VOLUME' };
  if (candles.length < 21 || !hasVolume(candles.slice(-21))) return { available: false, volumeKind, reason: 'VOLUME_MISSING_OR_ZERO' };
  const vol = candles.map((c) => c.volume);
  const volumeMA = sma(vol, 20);
  let obv = 0; const obvS = [0];
  for (let i = 1; i < candles.length; i++) {
    const d = candles[i].close - candles[i - 1].close;
    obv += d > 0 ? vol[i] : d < 0 ? -vol[i] : 0;
    obvS.push(obv);
  }
  /* MFI 14 */
  let mfi = null;
  if (candles.length >= 15) {
    let pos = 0, neg = 0;
    for (let i = candles.length - 14; i < candles.length; i++) {
      const tp = (candles[i].high + candles[i].low + candles[i].close) / 3;
      const pp = (candles[i - 1].high + candles[i - 1].low + candles[i - 1].close) / 3;
      /* Typical prices are derived ((H+L+C)/3), so two that are equal in decimal arithmetic can differ by one
         floating-point unit. A relative tolerance far below any price increment keeps such ties neutral, as the
         definition (and TA-Lib) require; an exact comparison would book them as money flow. */
      const tie = 1e-12 * Math.max(Math.abs(tp), Math.abs(pp));
      if (tp - pp > tie) pos += tp * vol[i]; else if (pp - tp > tie) neg += tp * vol[i];
    }
    mfi = pos === 0 && neg === 0 ? 50 : neg === 0 ? 100 : 100 - 100 / (1 + pos / neg);
  }
  /* CMF 20 */
  let mfv = 0, vs = 0;
  for (const c of candles.slice(-20)) {
    const range = c.high - c.low;
    mfv += range === 0 ? 0 : (((c.close - c.low) - (c.high - c.close)) / range) * c.volume;
    vs += c.volume;
  }
  const cmf = vs === 0 ? null : mfv / vs;
  /* Volume-price divergence over 10 bars: price direction vs OBV direction. */
  const n = obvS.length;
  const priceUp = candles[n - 1].close > candles[n - 11].close;
  const obvUp = obvS[n - 1] > obvS[n - 11];
  const divergence = priceUp === obvUp ? 'none' : priceUp ? 'bearish' : 'bullish';
  const v = sessionVwap(candles, 0);
  return {
    available: true, volumeKind, volume: vol[vol.length - 1], volumeMA, relativeVolume: volumeMA ? vol[vol.length - 1] / volumeMA : null,
    obv, obvSlope10: obvS[n - 1] - obvS[n - 11], mfi, cmf, divergence,
    vwap: v && v.vwap != null && !v.zeroVolume ? v.vwap : null
  };
}

/* ---------------- full snapshot ---------------- */

/* ---- aligned series for consumers that need history (charts, median ratios, parity) ---- */

/** Aligned MACD series, sharing the reference EMA seeding with ../indicators.js macd(). */
export function macdSeries(closes, fastPeriod = 12, slowPeriod = 26, signalPeriod = 9) {
  if (!isInt(fastPeriod) || !isInt(slowPeriod) || !isInt(signalPeriod) || fastPeriod >= slowPeriod
    || !Array.isArray(closes) || !closes.every(finite) || closes.length < slowPeriod + signalPeriod - 1) return null;
  const fast = emaAligned(closes, fastPeriod), slow = emaAligned(closes, slowPeriod);
  if (!fast || !slow) return null;
  const line = closes.map((_, i) => (fast[i] != null && slow[i] != null ? fast[i] - slow[i] : null));
  const seeded = line.filter((v) => v != null);
  if (seeded.length < signalPeriod) return null;
  const offset = line.length - seeded.length;
  const sig = emaAligned(seeded, signalPeriod);
  if (!sig) return null;
  const signal = new Array(offset).fill(null).concat(sig);
  const hist = line.map((v, i) => (v != null && signal[i] != null ? v - signal[i] : null));
  return { line, signal, hist };
}

/** Aligned Bollinger series, using the same population stdev definition as bollingerBands(). */
export function bollingerSeries(closes, period = 20, stdDevMult = 2) {
  if (!isInt(period) || !finite(stdDevMult) || stdDevMult <= 0 || !Array.isArray(closes)
    || !closes.every(finite) || closes.length < period) return null;
  const mid = smaSeries(closes, period);
  if (!mid) return null;
  const upper = new Array(closes.length).fill(null), lower = new Array(closes.length).fill(null);
  for (let i = period - 1; i < closes.length; i++) {
    const m = mid[i];
    let s = 0;
    for (let j = i - period + 1; j <= i; j++) s += (closes[j] - m) ** 2;
    const sd = Math.sqrt(s / period);
    upper[i] = m + sd * stdDevMult;
    lower[i] = m - sd * stdDevMult;
  }
  return { upper, mid, lower };
}

/** Wilder ATR series, documented convention (TR[0] = first candle's range; seed = mean of the
 * first `period` true ranges at index period − 1); its last value equals atr(candles, period)
 * from ../indicators.js. */
export function atrSeries(candles, period = 14) {
  if (!Array.isArray(candles) || !isInt(period) || candles.length < period) return null;
  if (!candles.every((c) => c && [c.high, c.low, c.close].every(finite) && c.high >= c.low)) return null;
  const tr = candles.map((c, i) => (i === 0 ? c.high - c.low
    : Math.max(c.high - c.low, Math.abs(c.high - candles[i - 1].close), Math.abs(c.low - candles[i - 1].close))));
  const out = new Array(candles.length).fill(null);
  let v = 0;
  for (let i = 0; i < period; i++) v += tr[i];
  v /= period;
  out[period - 1] = v;
  for (let i = period; i < candles.length; i++) { v = (v * (period - 1) + tr[i]) / period; out[i] = v; }
  return out;
}

/** Every family for one timeframe of closed candles. Missing families are null, never filled. */
export function indicatorSnapshot(candles, { volumeKind = 'unavailable', periodsPerYear = 252, stale = false } = {}) {
  if (!validCandles(candles)) return { ok: false, reason: 'INVALID_CANDLES', bars: Array.isArray(candles) ? candles.length : 0, maStrategy: maStrategy([], { invalid: !Array.isArray(candles) || candles.length > 0 }) };
  const cl = closes(candles);
  const m = macd(cl, 12, 26, 9);
  const adxR = adx(candles, 14);
  const psar = parabolicSAR(candles, 0.02, 0.2);
  return {
    ok: true,
    bars: candles.length,
    lastTime: candles[candles.length - 1].time,
    price: cl[cl.length - 1],
    maStrategy: maStrategy(cl, { stale }),
    movingAverages: movingAverages(candles),
    momentum: {
      rsi14: rsi(cl, 14),
      macd: m ? { line: m.line, signal: m.signal, histogram: m.histogram } : null,
      stochastic: stochastic(candles, 14, 3, 3),
      stochRsi: stochRsi(candles),
      williamsR: williamsR(candles, 14),
      cci20: cci(candles, 20),
      roc12: roc(candles, 12),
      momentum10: momentum(candles, 10)
    },
    volatility: {
      atr14: atr(candles, 14),
      bollinger: bollingerBands(cl, 20, 2),
      keltner: keltner(candles),
      donchian: donchian(candles, 20),
      historicalVolatility20: historicalVolatility(candles, 20, periodsPerYear),
      regime: volatilityRegime(candles)
    },
    trend: {
      adx: adxR && adxR.adx != null ? adxR : null,
      aroon: aroon(candles, 25),
      supertrend: supertrend(candles, 10, 3),
      parabolicSar: psar,
      ichimoku: ichimoku(candles)
    },
    volume: volumeStudies(candles, volumeKind)
  };
}
