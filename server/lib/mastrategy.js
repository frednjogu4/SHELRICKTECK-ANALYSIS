/**
 * Supplemental EMA 20/50 strategy shared by every analysis surface.
 *
 * The state persists: BUY (+1) when fast > slow, SELL (-1) when fast < slow,
 * HOLD (0) when equal or not confirmed by enough closed candles. A crossover
 * is reported separately for the latest candle; it never resets a continuing
 * state. This module is an indicator only: it never decides an engine signal,
 * changes a gate, or submits an order.
 */
import { emaSeries } from './indicators.js';

export const MA_STRATEGY = Object.freeze({ type: 'EMA', fastPeriod: 20, slowPeriod: 50, requiredCandles: 50 });
export const MA_STRATEGY_LABEL = 'EMA 20/50 strategy';
export const MA_STRATEGY_METHOD = 'Persistent sign of EMA 20 minus EMA 50 on closed candles: BUY (+1) above, SELL (−1) below, HOLD (0) when equal or unconfirmed. Supplemental only; existing signals and gates are unchanged.';

const values = { BUY: 1, SELL: -1, HOLD: 0 };
const reasons = ['AVAILABLE', 'INSUFFICIENT_HISTORY', 'INVALID_CLOSES', 'STALE_DATA'];
const finite = value => typeof value === 'number' && Number.isFinite(value);
const validClose = value => finite(value) && value > 0;
const sign = (fast, slow) => fast > slow ? 1 : fast < slow ? -1 : 0;
const direction = value => value > 0 ? 'BUY' : value < 0 ? 'SELL' : 'HOLD';

function unavailable(candleCount, reason, detail) {
  return { ...MA_STRATEGY, available: false, candleCount, direction: 'HOLD', value: 0, fast: null, slow: null,
    previousFast: null, previousSlow: null, previousValue: null, crossover: null, reason, detail };
}

/** `closes` is oldest first and must contain only validated, closed candle closes. */
export function maStrategy(closes, { stale = false, invalid = false } = {}) {
  const count = Array.isArray(closes) ? closes.length : 0;
  if (invalid || !Array.isArray(closes) || !Array.from(closes).every(validClose)) return unavailable(count, 'INVALID_CLOSES', 'No strategy direction: closed candle prices are missing or invalid.');
  if (count < MA_STRATEGY.requiredCandles) return unavailable(count, 'INSUFFICIENT_HISTORY', `Needs ${MA_STRATEGY.requiredCandles} closed candles; ${count} available. No direction is inferred.`);
  if (stale) return unavailable(count, 'STALE_DATA', 'The newest closed candle is stale. No current strategy direction is confirmed.');
  const fastSeries = emaSeries(closes, MA_STRATEGY.fastPeriod), slowSeries = emaSeries(closes, MA_STRATEGY.slowPeriod);
  if (!fastSeries || !slowSeries) return unavailable(count, 'INVALID_CLOSES', 'The moving averages could not be calculated from these closes.');
  const fast = fastSeries[fastSeries.length - 1], slow = slowSeries[slowSeries.length - 1];
  const previousFast = count > MA_STRATEGY.requiredCandles ? fastSeries[fastSeries.length - 2] : null;
  const previousSlow = count > MA_STRATEGY.requiredCandles ? slowSeries[slowSeries.length - 2] : null;
  if (![fast, slow].every(finite) || (previousFast !== null && !finite(previousFast)) || (previousSlow !== null && !finite(previousSlow)))
    return unavailable(count, 'INVALID_CLOSES', 'The moving averages could not be calculated from these closes.');
  /* The seed is an arithmetic mean. Normalise a truly flat series so summation rounding
   * (e.g. repeated fractional prices) cannot invent a BUY or SELL from identical closes. */
  const flat = closes.every(c => c === closes[0]);
  const f = flat ? closes[0] : fast, s = flat ? closes[0] : slow;
  const pf = flat && previousFast !== null ? closes[0] : previousFast, ps = flat && previousSlow !== null ? closes[0] : previousSlow;
  const value = sign(f, s), previousValue = pf !== null && ps !== null ? sign(pf, ps) : null;
  const crossover = previousValue !== null && ((value === 1 && previousValue <= 0) || (value === -1 && previousValue >= 0)) ? direction(value) : null;
  const detail = value === 1 ? 'EMA 20 is above EMA 50; BUY persists while it stays above.'
    : value === -1 ? 'EMA 20 is below EMA 50; SELL persists while it stays below.'
      : 'EMA 20 equals EMA 50; no directional opportunity.';
  return { ...MA_STRATEGY, available: true, candleCount: count, direction: direction(value), value, fast: f, slow: s,
    previousFast: pf, previousSlow: ps, previousValue, crossover, reason: 'AVAILABLE', detail };
}

/** Withdraw a formerly available direction when its evidence is no longer current. */
export function staleMaStrategy(reading) {
  const r = readMaStrategy(reading);
  if (!r || !r.available) return r;
  return unavailable(r.candleCount, 'STALE_DATA', 'The newest closed candle is stale. No current strategy direction is confirmed.');
}

/** Validate an older API record or untrusted input before it is rendered as evidence. */
export function readMaStrategy(reading) {
  if (!reading || typeof reading !== 'object' || Array.isArray(reading)) return null;
  const r = reading, d = r.direction, v = r.value;
  if (r.type !== MA_STRATEGY.type || r.fastPeriod !== MA_STRATEGY.fastPeriod || r.slowPeriod !== MA_STRATEGY.slowPeriod || r.requiredCandles !== MA_STRATEGY.requiredCandles || !Object.hasOwn(values, d) || v !== values[d] || typeof r.available !== 'boolean' || !Number.isInteger(r.candleCount) || r.candleCount < 0 || !reasons.includes(r.reason)) return null;
  const fast = validClose(r.fast) ? r.fast : null, slow = validClose(r.slow) ? r.slow : null;
  if (r.available && (r.reason !== 'AVAILABLE' || r.candleCount < MA_STRATEGY.requiredCandles || fast === null || slow === null || sign(fast, slow) !== v)) return null;
  if (!r.available && (r.reason === 'AVAILABLE' || d !== 'HOLD' || v !== 0 || (r.reason === 'INSUFFICIENT_HISTORY' && r.candleCount >= MA_STRATEGY.requiredCandles))) return null;
  const previousFast = validClose(r.previousFast) ? r.previousFast : null, previousSlow = validClose(r.previousSlow) ? r.previousSlow : null;
  if ((previousFast === null) !== (previousSlow === null) || (r.available && r.candleCount === MA_STRATEGY.requiredCandles && (previousFast !== null || previousSlow !== null))) return null;
  const previousValue = previousFast !== null && previousSlow !== null ? sign(previousFast, previousSlow) : null;
  if (r.previousValue !== null && r.previousValue !== undefined && r.previousValue !== previousValue) return null;
  if (r.crossover !== null && r.crossover !== undefined && (r.crossover !== 'BUY' && r.crossover !== 'SELL')) return null;
  const crossover = r.crossover === d && previousValue !== null && previousValue !== v ? r.crossover : null;
  return { ...MA_STRATEGY, available: r.available, candleCount: r.candleCount, direction: d, value: v,
    fast: r.available ? fast : null, slow: r.available ? slow : null, previousFast: r.available ? previousFast : null, previousSlow: r.available ? previousSlow : null,
    previousValue: r.available ? previousValue : null, crossover: r.available ? crossover : null,
    reason: r.reason, detail: typeof r.detail === 'string' ? r.detail.slice(0, 240) : '' };
}

/** Safe text for both typed local readings and untrusted older API records. */
export function maStrategyText(reading) {
  const r = readMaStrategy(reading);
  if (!r) return 'N/A';
  const d = r.direction, label = d === 'BUY' ? 'BUY (+1)' : d === 'SELL' ? 'SELL (−1)' : 'HOLD (0)';
  return r.available ? label : r.reason === 'STALE_DATA' ? 'HOLD (0) · stale' : 'HOLD (0) · unavailable';
}
