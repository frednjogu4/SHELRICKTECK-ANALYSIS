/* Confluence engine of the Sniper Entry dashboard. Pure: closed candles in, one score out.
 *
 * Eight tools each add up to their maximum weight for (+) or against (-) a long. The maxima add up to 100, so the
 * score runs from -100 to +100: LONG at >= +70, SHORT at <= -70, otherwise WAIT. Confidence is |score|: how much of
 * the evidence agrees. It is NOT a probability of profit.
 *
 * Nothing is rescaled when evidence is missing. A market without real volume (forex, metals, synthetic indices)
 * cannot earn the VWAP and volume points, so its highest possible score is 85. */
import { atr as atrOf, bollingerBands, emaSeries, findLevels, macd, rsi as rsiOf } from './indicators.js';

export const ENGINE = 'sniper-confluence-v1';
export const WEIGHTS = Object.freeze({ ema: 25, rsi: 15, macd: 20, bb: 10, atr: 5, vwap: 10, vol: 5, sr: 10 });
export const TOOL_LABELS = Object.freeze({ ema: 'EMA 9/21', rsi: 'RSI 14', macd: 'MACD 12/26/9', bb: 'Bollinger Bands', atr: 'ATR 14', vwap: 'VWAP (day)', vol: 'Volume spike', sr: 'S/R zones' });
export const LONG_AT = 70, SHORT_AT = -70, MIN_CANDLES = 60;
export const LEVELS = Object.freeze({ sl: 1.5, tp1: 2.5, tp2: 4.5 });
const DAY = 86400;

/** Wilder RSI for every bar; out[i] belongs to closes[i], null during warm-up. The last value equals indicators.rsi(). */
export function rsiSeries(closes, period = 14) {
  const out = closes.map(() => null);
  if (closes.length <= period) return out;
  let gain = 0, loss = 0;
  for (let i = 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1], g = Math.max(d, 0), l = Math.max(-d, 0);
    if (i <= period) { gain += g / period; loss += l / period; if (i < period) continue; }
    else { gain = (gain * (period - 1) + g) / period; loss = (loss * (period - 1) + l) / period; }
    out[i] = gain === 0 && loss === 0 ? 50 : loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

/** Regular divergence between the last two confirmed swing points (two bars each side): 1 bullish, -1 bearish, 0 none. */
export function rsiDivergence(candles, series, lookback = 45, recent = 12) {
  const n = candles.length, from = Math.max(2, n - lookback), lows = [], highs = [];
  for (let i = from; i < n - 2; i++) {
    const c = candles[i], near = [candles[i - 2], candles[i - 1], candles[i + 1], candles[i + 2]];
    if (series[i] === null) continue;
    if (near.every((x) => c.low < x.low)) lows.push(i);
    if (near.every((x) => c.high > x.high)) highs.push(i);
  }
  const pair = (a) => (a.length >= 2 && n - a[a.length - 1] <= recent ? a.slice(-2) : null);
  const lo = pair(lows), hi = pair(highs);
  if (lo && candles[lo[1]].low < candles[lo[0]].low && series[lo[1]] > series[lo[0]] + 3) return 1;
  if (hi && candles[hi[1]].high > candles[hi[0]].high && series[hi[1]] < series[hi[0]] - 3) return -1;
  return 0;
}

/** Volume-weighted average price since 00:00 UTC of the last bar's day, or null without real volume. */
export function sessionVwap(candles) {
  const day = Math.floor(candles[candles.length - 1].time / DAY);
  let pv = 0, v = 0;
  for (let i = candles.length - 1; i >= 0 && Math.floor(candles[i].time / DAY) === day; i--) {
    const c = candles[i];
    if (!(c.volume > 0)) continue;
    pv += ((c.high + c.low + c.close) / 3) * c.volume; v += c.volume;
  }
  return v > 0 ? pv / v : null;
}

const invalid = (reason) => ({ ok: false, reason, engine: ENGINE });

/**
 * Score one market.
 * @param {{time:number,open:number,high:number,low:number,close:number,volume?:number}[]} candles CLOSED bars, oldest first
 * @param {{hasVolume?:boolean}} [options] true only when the provider publishes real volume
 */
export function scoreConfluence(candles, { hasVolume = false } = {}) {
  if (!Array.isArray(candles) || candles.length < MIN_CANDLES) return invalid('INSUFFICIENT_CANDLES');
  let previous = -Infinity;
  for (const c of candles) {
    if (!c || ![c.time, c.open, c.high, c.low, c.close].every(Number.isFinite) || c.time <= previous || c.low <= 0
      || c.high < Math.max(c.open, c.close) || c.low > Math.min(c.open, c.close)) return invalid('INVALID_CANDLES');
    previous = c.time;
  }
  const closes = candles.map((c) => c.close), last = candles[candles.length - 1], price = last.close;
  const atr = atrOf(candles), bb = bollingerBands(closes), m = macd(closes), e9 = emaSeries(closes, 9), e21 = emaSeries(closes, 21);
  if (!(atr > 0) || !bb || !m || !e9 || !e21) return invalid('FLAT_OR_UNAVAILABLE_INDICATORS');

  const tools = {}, triggers = [];
  const put = (id, points, reading, trigger = null) => {
    const p = Math.max(-WEIGHTS[id], Math.min(WEIGHTS[id], points));
    tools[id] = { points: p, state: p > 0 ? 'bull' : p < 0 ? 'bear' : 'neutral', reading };
    if (trigger && p) triggers.push(trigger);
  };
  const gapAt = (back) => e9[e9.length - 1 - back] - e21[e21.length - 1 - back];

  /* EMA 9/21: 10 for the side; 15 more for a cross inside the last 5 bars or a wide gap that is still widening,
     but only when price travels cleanly (at least 60% of the last 10 bars' movement is in one direction). Chop earns 10. */
  {
    const gap = gapAt(0), side = Math.sign(gap);
    let cross = false;
    for (let i = 1; i <= 5; i++) if (Math.sign(gapAt(i)) !== side) cross = true;
    const n = closes.length - 1, path = closes.slice(-10).reduce((s, c, i) => s + Math.abs(c - closes[n - 10 + i]), 0), travel = path > 0 ? (closes[n] - closes[n - 10]) / path : 0;
    const strong = travel * side >= 0.6 && (cross || (Math.abs(gap) >= 0.5 * atr && Math.abs(gap) > Math.abs(gapAt(3))));
    put('ema', Math.abs(gap) < 0.05 * atr ? 0 : side * (strong ? 25 : 10), `9 ${side > 0 ? 'above' : 'below'} 21 by ${(Math.abs(gap) / atr).toFixed(2)} ATR · ${Math.round(Math.abs(travel) * 100)}% clean`, cross ? 'EMA cross' : null);
  }
  /* RSI: momentum side 55-70 / 30-45. Beyond 70/30 the move is stretched and scores 0. A divergence takes over. */
  {
    const series = rsiSeries(closes), r = series[series.length - 1], div = rsiDivergence(candles, series);
    const momentum = r > 70 || r < 30 ? 0 : r >= 60 ? 15 : r >= 55 ? 7 : r <= 40 ? -15 : r <= 45 ? -7 : 0;
    put('rsi', div ? div * 15 : momentum, r.toFixed(1) + (div ? (div > 0 ? ' · bullish divergence' : ' · bearish divergence') : r > 70 ? ' · overbought' : r < 30 ? ' · oversold' : ''), div ? 'RSI divergence' : null);
  }
  /* MACD: 6 for the side of the signal line, 4 for a growing histogram, 4 for the side of zero, 6 for a cross within 3 bars or the widest histogram in 20 bars. */
  {
    const line = m.lineSeries, signal = emaSeries(line, 9), hist = (back) => line[line.length - 1 - back] - signal[signal.length - 1 - back];
    const h = hist(0), side = Math.sign(h), cross = [1, 2, 3].some((i) => Math.sign(hist(i)) !== side);
    const widest = Array.from({ length: 19 }, (_, i) => Math.abs(hist(i + 1))).every((v) => v < Math.abs(h));
    put('macd', Math.abs(h) < 0.01 * atr ? 0 : side * (6 + (Math.abs(h) > Math.abs(hist(1)) ? 4 : 0) + (Math.sign(m.line) === side ? 4 : 0) + (cross || widest ? 6 : 0)),
      `histogram ${(h / atr).toFixed(3)} ATR`, cross ? 'MACD cross' : null);
  }
  /* Bollinger: 5 for the side of the middle band, 10 in the outer half while the bands widen. Beyond 2.2 deviations the entry is late: 0. */
  {
    const sd = (bb.upper - bb.mid) / 2, z = sd > 0 ? (price - bb.mid) / sd : 0, before = bollingerBands(closes.slice(0, -5));
    const widening = !!before && bb.bandwidth > before.bandwidth, side = Math.sign(z);
    put('bb', Math.abs(z) < 0.25 || Math.abs(z) > 2.2 ? 0 : side * (widening && Math.abs(z) >= 1 ? 10 : 5), `${z.toFixed(2)} deviations from the middle${Math.abs(z) > 2.2 ? ' · stretched' : ''}`,
      widening && before.bandwidth < 0.75 * bb.bandwidth ? 'Band expansion' : null);
  }
  /* ATR: sets the stop and targets, and scores only a wide candle that closes strongly in one direction. */
  {
    const range = last.high - last.low, body = last.close - last.open;
    const wide = range >= 1.2 * atr && Math.abs(body) >= 0.5 * range;
    put('atr', wide ? Math.sign(body) * 5 : 0, `last candle ${(range / atr).toFixed(2)} × ATR`, wide ? 'ATR expansion' : null);
  }
  /* VWAP and volume: only with real volume. */
  if (hasVolume) {
    const vwap = sessionVwap(candles), d = vwap === null ? null : (price - vwap) / atr;
    put('vwap', d === null || Math.abs(d) < 0.25 ? 0 : Math.sign(d) * 10, d === null ? 'no volume yet today' : `${Math.abs(d).toFixed(2)} ATR ${d > 0 ? 'above' : 'below'}`);
    const prior = candles.slice(-21, -1).map((c) => c.volume).filter((v) => v > 0);
    const ratio = prior.length >= 15 && last.volume > 0 ? last.volume / (prior.reduce((a, b) => a + b, 0) / prior.length) : null;
    const spike = ratio !== null && ratio >= 1.8;
    put('vol', spike ? Math.sign(last.close - last.open) * 5 : 0, ratio === null ? 'not enough volume history' : `${ratio.toFixed(2)} × the 20-bar average`, spike ? 'Volume spike' : null);
  } else {
    put('vwap', 0, 'no volume from this provider'); put('vol', 0, 'no volume from this provider');
    tools.vwap.state = 'unavailable'; tools.vol.state = 'unavailable';
  }
  /* Support / resistance: a break of the prior 30-bar range, or a rejection close to a level. */
  {
    const prior = candles.slice(-33, -3), top = Math.max(...prior.map((c) => c.high)), bottom = Math.min(...prior.map((c) => c.low));
    const { support, resistance } = findLevels(candles, 50, 1), up = last.close > last.open;
    const nearS = support[0] !== undefined && price - support[0] <= 0.6 * atr && price >= support[0], nearR = resistance[0] !== undefined && resistance[0] - price <= 0.6 * atr && price <= resistance[0];
    if (price > top) put('sr', 10, 'above the 30-bar high', 'Range breakout');
    else if (price < bottom) put('sr', -10, 'below the 30-bar low', 'Range breakdown');
    else if (nearS && up && !nearR) put('sr', 10, 'holding at support', 'Support bounce');
    else if (nearR && !up && !nearS) put('sr', -10, 'rejected at resistance', 'Resistance rejection');
    else put('sr', 0, 'between levels');
  }

  const score = Object.values(tools).reduce((sum, t) => sum + t.points, 0);
  const lean = Math.sign(score), signal = score >= LONG_AT ? 'LONG' : score <= SHORT_AT ? 'SHORT' : 'WAIT';
  return { ok: true, engine: ENGINE, score, confidence: Math.abs(score), signal, tools, triggers, atr, close: price, candleTime: last.time,
    aligned: Object.values(tools).filter((t) => lean && Math.sign(t.points) === lean).length,
    maxScore: hasVolume ? 100 : 100 - WEIGHTS.vwap - WEIGHTS.vol };
}

/** Stop and targets from an entry price: stop 1.5 ATR, TP1 2.5 ATR (1.67 R), TP2 4.5 ATR (3 R). */
export function levelsFor(side, entry, atr) {
  const s = side === 'SHORT' ? -1 : 1;
  if (!(entry > 0) || !(atr > 0) || entry - s * LEVELS.sl * atr <= 0 || entry + s * LEVELS.tp2 * atr <= 0) return null;
  return { entry, sl: entry - s * LEVELS.sl * atr, tp1: entry + s * LEVELS.tp1 * atr, tp2: entry + s * LEVELS.tp2 * atr, rr1: LEVELS.tp1 / LEVELS.sl, rr2: LEVELS.tp2 / LEVELS.sl };
}
