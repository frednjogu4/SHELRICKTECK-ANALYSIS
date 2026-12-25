/* ================================================================
 * AURUM — technical indicator library (pure functions, ESM)
 *
 * Corrections vs. the draft spec:
 *  - RSI: guards the degenerate flat-market case (0/0 -> 50) and the
 *    zero-loss / zero-gain cases properly (100 / 0).
 *  - MACD: signal line is an EMA over the MACD *series*, computed with
 *    correct index alignment — the draft's `ema([...closes, macdLine])`
 *    mixed prices with one MACD value and produced meaningless numbers.
 *  - RSI and ATR use Wilder smoothing with an initial N-period seed.
 *  - ATR uses standard True Range; the first candle has no true range.
 * ================================================================ */

// Indicator inputs are already normalized at provider boundaries. Reject coercion
// (null/boolean/string prices), sparse arrays and invalid periods rather than
// publishing NaN or concatenated prices as a calculated indicator.
const validPeriod = period => Number.isInteger(period) && period > 0;
const finiteSeries = values => Array.isArray(values) && Array.from(values).every(Number.isFinite);

export function sma(values, period) {
  if (!validPeriod(period) || !finiteSeries(values) || values.length < period) return null;
  const slice = values.slice(-period);
  return slice.reduce((a, b) => a + b, 0) / period;
}

/** Full EMA series aligned so out[i] corresponds to values[i + period - 1]. */
export function emaSeries(values, period) {
  if (!validPeriod(period) || !finiteSeries(values) || values.length < period) return null;
  const k = 2 / (period + 1);
  const out = [];
  let prev = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  out.push(prev);
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out.push(prev);
  }
  return out;
}

export function ema(values, period) {
  const series = emaSeries(values, period);
  return series ? series[series.length - 1] : null;
}

/** Wilder RSI. Seed with the first N changes, then use Wilder's recursive averages. */
export function rsi(closes, period = 14) {
  if (!validPeriod(period) || !finiteSeries(closes) || closes.length < period + 1) return null;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const change = Number(closes[i]) - Number(closes[i - 1]);
    if (!Number.isFinite(change)) return null;
    if (change > 0) avgGain += change;
    else avgLoss -= change;
  }
  avgGain /= period;
  avgLoss /= period;
  for (let i = period + 1; i < closes.length; i++) {
    const change = Number(closes[i]) - Number(closes[i - 1]);
    if (!Number.isFinite(change)) return null;
    const gain = Math.max(change, 0);
    const loss = Math.max(-change, 0);
    avgGain = ((avgGain * (period - 1)) + gain) / period;
    avgLoss = ((avgLoss * (period - 1)) + loss) / period;
  }
  if (avgGain === 0 && avgLoss === 0) return 50;
  if (avgLoss === 0) return 100;
  if (avgGain === 0) return 0;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

/**
 * MACD with a correctly computed signal line.
 * Requires at least slowPeriod + signalPeriod - 1 closes (34 by default).
 */
export function macd(closes, fastPeriod = 12, slowPeriod = 26, signalPeriod = 9) {
  if (!validPeriod(fastPeriod) || !validPeriod(slowPeriod) || !validPeriod(signalPeriod) || fastPeriod >= slowPeriod || !finiteSeries(closes) || closes.length < slowPeriod + signalPeriod - 1) return null;
  const fast = emaSeries(closes, fastPeriod);
  const slow = emaSeries(closes, slowPeriod);
  if (!fast || !slow) return null;
  const offset = slowPeriod - fastPeriod;
  const lineSeries = slow.map((sv, i) => fast[i + offset] - sv);
  const signalSeries = emaSeries(lineSeries, signalPeriod);
  if (!signalSeries) return null;
  const line = lineSeries[lineSeries.length - 1];
  const signal = signalSeries[signalSeries.length - 1];
  return { line, signal, histogram: line - signal, lineSeries };
}

export function bollingerBands(closes, period = 20, stdDevMult = 2) {
  if (!Number.isFinite(stdDevMult) || stdDevMult <= 0) return null;
  const mid = sma(closes, period);
  if (mid === null) return null;
  const slice = closes.slice(-period);
  const variance = slice.reduce((s, v) => s + (v - mid) * (v - mid), 0) / period;
  const sd = Math.sqrt(variance);
  return {
    mid,
    upper: mid + sd * stdDevMult,
    lower: mid - sd * stdDevMult,
    bandwidth: mid === 0 ? null : (2 * stdDevMult * sd) / Math.abs(mid)
  };
}

/** Wilder ATR. Seed with the first N true ranges, then apply Wilder smoothing. */
export function atr(candles, period = 14) {
  if (!Array.isArray(candles) || !Number.isInteger(period) || period <= 0 || candles.length < period + 1) return null;
  if (!Array.from(candles).every(c => c && [c.high, c.low, c.close].every(Number.isFinite)
      && c.high >= c.low)) return null;
  let value = 0;
  for (let i = 1; i <= period; i++) {
    const h = Number(candles[i]?.high);
    const l = Number(candles[i]?.low);
    const pc = Number(candles[i - 1]?.close);
    if (![h, l, pc].every(Number.isFinite) || h < l) return null;
    value += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }
  value /= period;
  for (let i = period + 1; i < candles.length; i++) {
    const h = Number(candles[i]?.high);
    const l = Number(candles[i]?.low);
    const pc = Number(candles[i - 1]?.close);
    if (![h, l, pc].every(Number.isFinite) || h < l) return null;
    const tr = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    value = ((value * (period - 1)) + tr) / period;
  }
  return value;
}

/** Fibonacci retracements and swing structure from one validated closed-candle series. */
export function fibonacciAndLevels(candles, lookback = 60) {
  if (!Array.isArray(candles) || candles.length < 10) return null;
  const slice = candles.slice(-lookback);
  let swingHigh = -Infinity, swingLow = Infinity;
  for (const c of slice) {
    if (c.high > swingHigh) swingHigh = c.high;
    if (c.low < swingLow) swingLow = c.low;
  }
  if (!Number.isFinite(swingHigh) || !Number.isFinite(swingLow) || swingHigh <= swingLow) return null;
  const range = swingHigh - swingLow;
  const pivotsHigh = [], pivotsLow = [];
  for (let i = 2; i < slice.length - 2; i++) {
    const c = slice[i];
    if (c.high > slice[i - 1].high && c.high > slice[i - 2].high && c.high >= slice[i + 1].high && c.high >= slice[i + 2].high) {
      pivotsHigh.push(c.high);
    }
    if (c.low < slice[i - 1].low && c.low < slice[i - 2].low && c.low <= slice[i + 1].low && c.low <= slice[i + 2].low) {
      pivotsLow.push(c.low);
    }
  }
  const structure = (() => {
    if (pivotsHigh.length >= 2 && pivotsLow.length >= 2) {
      const hh = pivotsHigh[pivotsHigh.length - 1] > pivotsHigh[pivotsHigh.length - 2];
      const hl = pivotsLow[pivotsLow.length - 1] > pivotsLow[pivotsLow.length - 2];
      const lh = pivotsHigh[pivotsHigh.length - 1] < pivotsHigh[pivotsHigh.length - 2];
      const ll = pivotsLow[pivotsLow.length - 1] < pivotsLow[pivotsLow.length - 2];
      if (hh && hl) return 'BULLISH_HH_HL';
      if (lh && ll) return 'BEARISH_LH_LL';
    }
    return 'RANGING';
  })();
  return {
    swingHigh,
    swingLow,
    fib236: swingHigh - range * 0.236,
    fib382: swingHigh - range * 0.382,
    fib500: swingHigh - range * 0.5,
    fib618: swingHigh - range * 0.618,
    fib786: swingHigh - range * 0.786,
    resistances: pivotsHigh.slice(-3).sort((a, b) => a - b),
    supports: pivotsLow.slice(-3).sort((a, b) => b - a),
    structure,
  };
}

/**
 * Support / resistance from swing points inside `lookback` candles.
 * support  = swing lows below current price (nearest first)
 * resistance = swing highs above current price (nearest first)
 * Falls back to the lookback min/max when no swing qualifies.
 */
export function findLevels(candles, lookback = 50, maxLevels = 3) {
  const empty = { support: [], resistance: [] };
  if (!Array.isArray(candles) || candles.length < 3) return empty;
  const prices = candles.slice(-lookback);
  const current = prices[prices.length - 1].close;
  const support = [];
  const resistance = [];
  for (let i = 1; i < prices.length - 1; i++) {
    const prev = prices[i - 1];
    const cur = prices[i];
    const next = prices[i + 1];
    if (cur.low < prev.low && cur.low <= next.low && cur.low < current) support.push(cur.low);
    if (cur.high > prev.high && cur.high >= next.high && cur.high > current) resistance.push(cur.high);
  }
  if (!support.length) support.push(Math.min(...prices.map((c) => c.low)));
  if (!resistance.length) resistance.push(Math.max(...prices.map((c) => c.high)));
  const uniq = (arr) => [...new Set(arr.map((v) => v.toFixed(8)))].map(Number);
  return {
    support: uniq(support).sort((a, b) => b - a).slice(0, maxLevels),
    resistance: uniq(resistance).sort((a, b) => a - b).slice(0, maxLevels)
  };
}

/* Parabolic SAR (0.02 / 0.2) over closed candles: {value, direction:'UP'|'DOWN', acceleration} or null.
   One implementation, shared with the v2 analysis server. */
export { parabolicSAR } from '../v2/technical.js';
