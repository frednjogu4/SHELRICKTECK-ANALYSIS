/* ================================================================
 * SMC — Break of Structure (pure).
 *
 * BUY : a candle CLOSES above the relevant previous swing high.
 * SELL: a candle CLOSES below the relevant previous swing low.
 *
 * Closes only — a wick through a level is a liquidity event, never a
 * structure break (that is the job of liquidity.js). The swing must
 * have been CONFIRMED (span candles closed on both sides) before the
 * break candle, so a swing can never justify a break it has not yet
 * finished forming — the look-ahead guard.
 *
 * A liquidity sweep on its own is never a confirmed reversal: this
 * module is what confirms it, and the sequential validator refuses to
 * advance past LIQUIDITY_SWEPT without a BOS.
 * ================================================================ */

import { swingPoints } from './liquidity.js';

export const BOS_ENGINE_VERSION = 'orb-bos-v1';

export const BOS_DEFAULTS = Object.freeze({
  swingSpan: 2,
  minBreakAtr: 0.02,   /* a close must clear the level by a real amount */
  requireDisplacement: true,
  maxBarsAfterSweep: 30
});

const round = (v, dp = 6) => (Number.isFinite(v) ? Number(v.toFixed(dp)) : null);
const iso = (t) => new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ') + 'Z';

/**
 * The relevant swing: the last swing of the requested kind whose
 * confirmation time is at or before `fromTime`.
 */
export function relevantSwing(swings, kind, fromTime) {
  const eligible = swings.filter((s) => s.kind === kind && s.confirmedAt <= fromTime);
  return eligible.length ? eligible[eligible.length - 1] : null;
}

/**
 * @param {object} o
 * @param {object[]} o.candles closed ascending candles
 * @param {'BUY'|'SELL'} o.direction
 * @param {number}   o.fromIndex  first eligible candle (sweep candle + 1)
 * @param {number}   [o.untilIndex] walk-forward stop
 * @param {object[]} [o.swings]   precomputed swingPoints (else built here)
 * @param {number}   o.sweepTime
 * @param {number}   [o.atr]
 * @param {boolean}  [o.displacementConfirmed]
 * @param {object}   [o.config]
 */
export function detectBos(o) {
  const cfg = Object.assign({}, BOS_DEFAULTS, o.config || {});
  const candles = Array.isArray(o.candles) ? o.candles : [];
  const bull = o.direction !== 'SELL';
  const from = Number(o.fromIndex);
  const until = Number.isFinite(o.untilIndex) ? Math.min(o.untilIndex, candles.length - 1) : candles.length - 1;
  const none = (reason, extra) => Object.assign({
    engineVersion: BOS_ENGINE_VERSION, confirmed: false, direction: bull ? 'BUY' : 'SELL',
    level: null, reason, evidence: 'No BOS: ' + reason + '.'
  }, extra || {});

  if (!Number.isFinite(from) || from > until) return none('no_candles_after_sweep');
  const swings = Array.isArray(o.swings) && o.swings.length ? o.swings : swingPoints(candles.slice(0, until + 1), cfg.swingSpan);
  const anchorTime = Number.isFinite(o.sweepTime) ? o.sweepTime : candles[Math.max(0, from - 1)].time;
  const target = relevantSwing(swings, bull ? 'HIGH' : 'LOW', anchorTime);
  if (!target) return none('no_confirmed_swing_before_the_sweep', { swings: swings.length });

  const atrV = Number.isFinite(o.atr) && o.atr > 0 ? o.atr : null;
  const need = cfg.minBreakAtr * (atrV || Math.abs(target.price) * 1e-6);

  for (let i = from; i <= until && i - from <= cfg.maxBarsAfterSweep; i++) {
    const c = candles[i];
    const broke = bull ? c.close > target.price + need : c.close < target.price - need;
    if (!broke) {
      /* wick through the level without a close: recorded, never a BOS */
      continue;
    }
    const wickOnlyBefore = false;
    const displacementOk = !cfg.requireDisplacement || o.displacementConfirmed === true;
    return {
      engineVersion: BOS_ENGINE_VERSION,
      confirmed: displacementOk,
      direction: bull ? 'BUY' : 'SELL',
      level: round(target.price),
      swingTime: target.time,
      swingConfirmedAt: target.confirmedAt,
      bosCandleIndex: i,
      bosCandleTime: c.time,
      timestamp: c.time,
      close: round(c.close),
      breakDistance: round(Math.abs(c.close - target.price)),
      breakDistanceAtr: atrV ? round(Math.abs(c.close - target.price) / atrV, 3) : null,
      usedWickOnly: wickOnlyBefore,
      displacementConfirmed: o.displacementConfirmed === true,
      reason: displacementOk ? null : 'displacement_not_confirmed',
      evidence: 'Candle closed ' + (bull ? 'above' : 'below') + ' the ' + (bull ? 'swing high' : 'swing low') + ' ' + round(target.price) +
        ' (formed ' + iso(target.time) + ', confirmed ' + iso(target.confirmedAt) + ') at ' + round(c.close) + ' on ' + iso(c.time) +
        '. Close-based confirmation, no wick involved' + (displacementOk ? '' : '; the displacement precondition is NOT met, so the break is recorded but the sequence stays blocked') + '.'
    };
  }
  return none('no_close_through_' + (bull ? 'swing_high' : 'swing_low') + ' ' + round(target.price), { level: round(target.price), swingTime: target.time });
}
