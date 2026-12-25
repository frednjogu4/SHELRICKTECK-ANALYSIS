/* ================================================================
 * Market Intelligence — price action & market structure (ANALYSIS ONLY)
 *
 * Pure functions over CLOSED candles (oldest first).
 *
 * Non-repainting rule: a swing pivot at bar i needs `k` bars on each side, so
 * it is only KNOWN at bar i + k. Every structure reading below uses pivots
 * whose confirmation bar is <= the last candle; appending future candles can
 * add new pivots but never changes a reading made at an earlier bar.
 *
 * Liquidity sweeps, fair-value gaps, order blocks and supply/demand zones are
 * ALGORITHMIC CANDIDATES — geometric patterns in public price data. They are
 * labelled `interpretation: 'algorithmic'` and are never presented as confirmed
 * institutional activity.
 * ================================================================ */

import { atr } from '../indicators.js';

export const ALGORITHMIC_NOTE = 'Algorithmic interpretation of public price data; not confirmed institutional activity.';

/** Confirmed fractal pivots: { index, confirmedAt, price, type: 'high'|'low' }. */
export function confirmedPivots(candles, k = 3) {
  const out = [];
  for (let i = k; i < candles.length - k; i++) {
    let hi = true, lo = true;
    for (let j = 1; j <= k; j++) {
      if (!(candles[i].high > candles[i - j].high && candles[i].high >= candles[i + j].high)) hi = false;
      if (!(candles[i].low < candles[i - j].low && candles[i].low <= candles[i + j].low)) lo = false;
    }
    if (hi) out.push({ index: i, confirmedAt: i + k, price: candles[i].high, type: 'high', time: candles[i].time });
    if (lo) out.push({ index: i, confirmedAt: i + k, price: candles[i].low, type: 'low', time: candles[i].time });
  }
  return out;
}

/** HH/HL/LH/LL labelling of the last two confirmed highs and lows, plus the resulting trend. */
export function swingStructure(pivots) {
  const H = pivots.filter((p) => p.type === 'high'), L = pivots.filter((p) => p.type === 'low');
  if (H.length < 2 || L.length < 2) return { trend: 'undetermined', highs: null, lows: null, reason: 'FEWER_THAN_TWO_CONFIRMED_SWINGS' };
  const highs = H[H.length - 1].price > H[H.length - 2].price ? 'HH' : H[H.length - 1].price < H[H.length - 2].price ? 'LH' : 'EH';
  const lows = L[L.length - 1].price > L[L.length - 2].price ? 'HL' : L[L.length - 1].price < L[L.length - 2].price ? 'LL' : 'EL';
  const trend = highs === 'HH' && lows === 'HL' ? 'bullish' : highs === 'LH' && lows === 'LL' ? 'bearish' : 'ranging';
  return { trend, highs, lows, lastHigh: H[H.length - 1], lastLow: L[L.length - 1], prevHigh: H[H.length - 2], prevLow: L[L.length - 2] };
}

/**
 * Break of structure / change of character on CLOSES.
 * BOS: close beyond the last confirmed swing in the direction of the prevailing structure.
 * CHoCH: close beyond the last confirmed swing AGAINST the prevailing structure.
 * Only breaks that happened after the swing was confirmed count.
 */
export function structureBreaks(candles, pivots, prevailing, lookback = 30) {
  const events = [];
  const from = Math.max(0, candles.length - lookback);
  for (let i = from; i < candles.length; i++) {
    const known = pivots.filter((p) => p.confirmedAt < i);
    const lastH = [...known].reverse().find((p) => p.type === 'high');
    const lastL = [...known].reverse().find((p) => p.type === 'low');
    const c = candles[i], pc = i > 0 ? candles[i - 1].close : c.open;
    if (lastH && c.close > lastH.price && pc <= lastH.price) events.push({ index: i, time: c.time, direction: 'bullish', level: lastH.price, kind: prevailing === 'bearish' ? 'CHoCH' : 'BOS' });
    if (lastL && c.close < lastL.price && pc >= lastL.price) events.push({ index: i, time: c.time, direction: 'bearish', level: lastL.price, kind: prevailing === 'bullish' ? 'CHoCH' : 'BOS' });
  }
  return events;
}

/** Support/resistance: confirmed pivots clustered within `tol` ATR, ranked by touches. */
export function supportResistance(candles, pivots, a, maxLevels = 4) {
  if (!a) return { support: [], resistance: [] };
  const tol = 0.5 * a;
  const clusters = [];
  for (const p of pivots) {
    const c = clusters.find((x) => Math.abs(x.price - p.price) <= tol);
    if (c) { c.price = (c.price * c.touches + p.price) / (c.touches + 1); c.touches++; c.lastIndex = Math.max(c.lastIndex, p.index); }
    else clusters.push({ price: p.price, touches: 1, lastIndex: p.index });
  }
  const price = candles[candles.length - 1].close;
  const rank = (x, y) => y.touches - x.touches || y.lastIndex - x.lastIndex;
  const support = clusters.filter((c) => c.price < price).sort(rank).slice(0, maxLevels).sort((x, y) => y.price - x.price);
  const resistance = clusters.filter((c) => c.price > price).sort(rank).slice(0, maxLevels).sort((x, y) => x.price - y.price);
  const fmt = (c) => ({ price: c.price, touches: c.touches, distanceAtr: Math.abs(c.price - price) / a });
  return { support: support.map(fmt), resistance: resistance.map(fmt) };
}

/** Breakouts, failed breakouts and retests of the 20-bar range that ended 3 bars ago. */
export function breakoutState(candles, a) {
  if (candles.length < 25 || !a) return null;
  const base = candles.slice(-23, -3);
  const hi = Math.max(...base.map((c) => c.high)), lo = Math.min(...base.map((c) => c.low));
  const recent = candles.slice(-3), last = candles[candles.length - 1];
  const brokeUp = recent.some((c) => c.close > hi), brokeDown = recent.some((c) => c.close < lo);
  const pokedUp = recent.some((c) => c.high > hi), pokedDown = recent.some((c) => c.low < lo);
  let state = 'inside-range';
  if (brokeUp && last.close > hi) state = last.low <= hi + 0.25 * a ? 'bullish-breakout-retest' : 'bullish-breakout';
  else if (brokeDown && last.close < lo) state = last.high >= lo - 0.25 * a ? 'bearish-breakout-retest' : 'bearish-breakout';
  else if ((brokeUp || pokedUp) && last.close <= hi) state = 'failed-bullish-breakout';
  else if ((brokeDown || pokedDown) && last.close >= lo) state = 'failed-bearish-breakout';
  const widthAtr = (hi - lo) / a;
  return { state, rangeHigh: hi, rangeLow: lo, rangeWidthAtr: widthAtr, consolidation: widthAtr <= 3 };
}

/** Candlestick patterns on the LAST closed candle (and its predecessor). */
export function candlePatterns(candles, a) {
  if (candles.length < 3 || !a) return [];
  const c = candles[candles.length - 1], p = candles[candles.length - 2];
  const body = Math.abs(c.close - c.open), range = c.high - c.low;
  const upper = c.high - Math.max(c.open, c.close), lower = Math.min(c.open, c.close) - c.low;
  const out = [];
  if (range > 0 && body <= 0.1 * range) out.push({ pattern: 'doji', bias: 'neutral' });
  if (range >= 0.5 * a && lower >= 2 * body && upper <= body) out.push({ pattern: 'hammer / bullish pin', bias: 'bullish' });
  if (range >= 0.5 * a && upper >= 2 * body && lower <= body) out.push({ pattern: 'shooting star / bearish pin', bias: 'bearish' });
  if (c.close > c.open && p.close < p.open && c.close >= p.open && c.open <= p.close) out.push({ pattern: 'bullish engulfing', bias: 'bullish' });
  if (c.close < c.open && p.close > p.open && c.open >= p.close && c.close <= p.open) out.push({ pattern: 'bearish engulfing', bias: 'bearish' });
  if (c.high < p.high && c.low > p.low) out.push({ pattern: 'inside bar', bias: 'neutral' });
  return out;
}

/** Fair-value gap candidates in the last `lookback` bars (3-candle imbalance), unfilled ones only. */
export function fairValueGaps(candles, lookback = 30) {
  const out = [];
  for (let i = Math.max(2, candles.length - lookback); i < candles.length; i++) {
    const a = candles[i - 2], c = candles[i];
    let gap = null;
    if (c.low > a.high) gap = { direction: 'bullish', top: c.low, bottom: a.high };
    if (c.high < a.low) gap = { direction: 'bearish', top: a.low, bottom: c.high };
    if (!gap) continue;
    const later = candles.slice(i + 1);
    const filled = gap.direction === 'bullish' ? later.some((x) => x.low <= gap.bottom) : later.some((x) => x.high >= gap.top);
    if (!filled) out.push({ ...gap, index: i, time: c.time, interpretation: 'algorithmic' });
  }
  return out.slice(-3);
}

/** Liquidity-sweep candidates: wick beyond a confirmed swing, close back inside, in the last 5 bars. */
export function liquiditySweeps(candles, pivots) {
  const out = [];
  for (let i = Math.max(1, candles.length - 5); i < candles.length; i++) {
    const known = pivots.filter((p) => p.confirmedAt < i);
    const h = [...known].reverse().find((p) => p.type === 'high');
    const l = [...known].reverse().find((p) => p.type === 'low');
    const c = candles[i];
    if (h && c.high > h.price && c.close < h.price) out.push({ direction: 'bearish', level: h.price, index: i, time: c.time, interpretation: 'algorithmic' });
    if (l && c.low < l.price && c.close > l.price) out.push({ direction: 'bullish', level: l.price, index: i, time: c.time, interpretation: 'algorithmic' });
  }
  return out;
}

/** Order-block candidates: the last opposite-colour candle before each recent break of structure. */
export function orderBlocks(candles, breaks) {
  const out = [];
  for (const b of breaks.slice(-2)) {
    for (let i = b.index - 1; i >= Math.max(0, b.index - 10); i--) {
      const c = candles[i];
      if (b.direction === 'bullish' ? c.close < c.open : c.close > c.open) {
        out.push({ direction: b.direction, high: c.high, low: c.low, index: i, time: c.time, interpretation: 'algorithmic' });
        break;
      }
    }
  }
  return out;
}

/** Supply/demand zone candidates: a small-bodied base candle followed by a >= 2 ATR impulse within 3 bars. */
export function supplyDemandZones(candles, a, lookback = 60) {
  if (!a) return [];
  const out = [];
  for (let i = Math.max(0, candles.length - lookback); i < candles.length - 3; i++) {
    const base = candles[i];
    if (Math.abs(base.close - base.open) > 0.5 * a) continue;
    const move = candles[i + 3].close - base.close;
    if (Math.abs(move) < 2 * a) continue;
    out.push({ kind: move > 0 ? 'demand' : 'supply', high: base.high, low: base.low, index: i, time: base.time, interpretation: 'algorithmic' });
  }
  return out.slice(-3);
}

/** Fibonacci retracements / extensions of the last confirmed swing leg. */
export function fibonacci(pivots) {
  const lastH = [...pivots].reverse().find((p) => p.type === 'high');
  const lastL = [...pivots].reverse().find((p) => p.type === 'low');
  if (!lastH || !lastL || lastH.price <= lastL.price) return null;
  const up = lastL.index < lastH.index; /* leg from low to high */
  const range = lastH.price - lastL.price;
  const retr = {}, ext = {};
  for (const r of [0.236, 0.382, 0.5, 0.618, 0.786]) retr[r] = up ? lastH.price - r * range : lastL.price + r * range;
  for (const e of [1.272, 1.618, 2.0]) ext[e] = up ? lastL.price + e * range : lastH.price - e * range;
  return { leg: up ? 'up' : 'down', from: up ? lastL.price : lastH.price, to: up ? lastH.price : lastL.price, retracements: retr, extensions: ext };
}

/** Previous COMPLETE UTC day and ISO week high/low (only periods that ended before the last candle). */
export function previousPeriodLevels(candles) {
  if (!candles.length) return { previousDay: null, previousWeek: null };
  const last = candles[candles.length - 1].time;
  const dayOf = (t) => Math.floor(t / 86400);
  const weekOf = (t) => Math.floor((dayOf(t) + 3) / 7); /* 1970-01-01 was a Thursday: weeks start Monday */
  const agg = (key) => {
    const cur = key(last);
    const prev = candles.filter((c) => key(c.time) === cur - 1);
    if (!prev.length) return null;
    return { high: Math.max(...prev.map((c) => c.high)), low: Math.min(...prev.map((c) => c.low)), bars: prev.length };
  };
  return { previousDay: agg(dayOf), previousWeek: agg(weekOf) };
}

/** Session ranges (UTC) of the current day for intraday candles: Asia 00–07, London 07–12, New York 12–21. */
export function sessionRanges(candles, granularitySec) {
  if (!candles.length || !(granularitySec > 0) || granularitySec >= 14400) return null;
  const last = candles[candles.length - 1].time, day = Math.floor(last / 86400) * 86400;
  const sessions = { asia: [0, 7], london: [7, 12], newYork: [12, 21] };
  const out = {};
  for (const [name, [a, b]] of Object.entries(sessions)) {
    const rows = candles.filter((c) => c.time >= day + a * 3600 && c.time + granularitySec <= day + b * 3600);
    out[name] = rows.length ? { high: Math.max(...rows.map((c) => c.high)), low: Math.min(...rows.map((c) => c.low)), bars: rows.length, complete: last + granularitySec >= day + b * 3600 } : null;
  }
  return out;
}

/** Everything above for one timeframe. */
export function structureSnapshot(candles, { granularitySec = 3600, pivotK = 3 } = {}) {
  if (!Array.isArray(candles) || candles.length < 2 * pivotK + 10) return { ok: false, reason: 'INSUFFICIENT_HISTORY', bars: Array.isArray(candles) ? candles.length : 0 };
  const a = atr(candles, 14);
  const pivots = confirmedPivots(candles, pivotK);
  const swings = swingStructure(pivots);
  const breaks = structureBreaks(candles, pivots, swings.trend);
  return {
    ok: true,
    atr14: a,
    swings,
    lastBreak: breaks.length ? breaks[breaks.length - 1] : null,
    breaks: breaks.slice(-3),
    levels: supportResistance(candles, pivots, a),
    breakout: breakoutState(candles, a),
    candles: candlePatterns(candles, a),
    fibonacci: fibonacci(pivots),
    periodLevels: previousPeriodLevels(candles),
    sessions: sessionRanges(candles, granularitySec),
    algorithmic: {
      note: ALGORITHMIC_NOTE,
      liquiditySweeps: liquiditySweeps(candles, pivots),
      fairValueGaps: fairValueGaps(candles),
      orderBlocks: orderBlocks(candles, breaks),
      supplyDemand: supplyDemandZones(candles, a)
    }
  };
}
