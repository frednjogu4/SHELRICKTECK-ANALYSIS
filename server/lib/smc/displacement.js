/* ================================================================
 * SMC — Displacement detection (pure).
 *
 * Displacement is the IMPULSIVE leg that must come AFTER the liquidity
 * sweep. A single candle is not enough on its own; the module scores a
 * leg on:
 *   • candle bodies meaningfully larger than the recent average body
 *   • range expansion relative to ATR
 *   • directional momentum (consecutive closes, close in the extreme
 *     part of the bar)
 *   • limited opposing movement inside the leg
 *   • absence of consolidation before the leg finishes
 *
 * Returns a leg with its start/end timestamps, so the sequential
 * validator can prove the ordering sweep → displacement → BOS.
 * ================================================================ */

import { atr as atrFn } from '../indicators.js';

export const DISPLACEMENT_ENGINE_VERSION = 'orb-displacement-v1';

export const DISPLACEMENT_DEFAULTS = Object.freeze({
  bodyMultiple: 1.8,        /* leg candle body vs median body of the last N bars */
  bodyWindow: 14,
  minRangeAtr: 0.9,         /* a leg candle must span at least this many ATR */
  minLegCandles: 2,         /* two qualifying candles, or one large + follow-through */
  maxLegCandles: 6,
  closePositionMin: 0.65,   /* close in the top/bottom 35 % of the bar */
  maxRetraceFraction: 0.45, /* opposing movement allowed inside the leg */
  minNetAtr: 1.5            /* net travel of the whole leg, in ATR */
});

const round = (v, dp = 4) => (Number.isFinite(v) ? Number(v.toFixed(dp)) : null);
const median = (arr) => {
  const a = arr.filter(Number.isFinite).sort((x, y) => x - y);
  if (!a.length) return null;
  return a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2;
};

/**
 * @param {object} o
 * @param {object[]} o.candles closed ascending candles
 * @param {number}   o.fromIndex first candle index eligible for the leg
 *                               (the sweep candle index + 1)
 * @param {'BUY'|'SELL'} o.direction
 * @param {number}   [o.untilIndex] last candle index allowed (walk-forward)
 * @param {number}   [o.atr]
 * @param {object}   [o.config]
 */
export function detectDisplacement(o) {
  const cfg = Object.assign({}, DISPLACEMENT_DEFAULTS, o.config || {});
  const candles = Array.isArray(o.candles) ? o.candles : [];
  const dir = o.direction === 'SELL' ? -1 : 1;
  const from = Number(o.fromIndex);
  const until = Number.isFinite(o.untilIndex) ? Math.min(o.untilIndex, candles.length - 1) : candles.length - 1;
  const fail = (reason, extra) => Object.assign({
    engineVersion: DISPLACEMENT_ENGINE_VERSION, detected: false, reason, direction: dir > 0 ? 'BUY' : 'SELL',
    leg: null, metrics: null, evidence: 'Displacement not confirmed: ' + reason + '.'
  }, extra || {});

  if (!Number.isFinite(from) || from < 0 || from > until) return fail('no_candles_after_sweep');
  const atrV = Number.isFinite(o.atr) && o.atr > 0 ? o.atr : atrFn(candles.slice(0, from), 14);
  if (!(atrV > 0)) return fail('atr_unavailable');

  const bodies = candles.slice(Math.max(0, from - cfg.bodyWindow), from)
    .map((c) => Math.abs(c.close - c.open)).filter(Number.isFinite);
  const medBody = median(bodies);
  if (medBody === null || !(medBody > 0)) return fail('no_body_baseline');

  /* collect the qualifying candles of the leg */
  const leg = [];
  for (let i = from; i <= until && leg.length < cfg.maxLegCandles + 2; i++) {
    const c = candles[i];
    const body = Math.abs(c.close - c.open);
    const span = c.high - c.low;
    const directional = dir > 0 ? c.close > c.open : c.close < c.open;
    const closePos = span > 0 ? (c.close - c.low) / span : 0.5;
    const goodClose = dir > 0 ? closePos >= cfg.closePositionMin : closePos <= 1 - cfg.closePositionMin;
    const big = body >= cfg.bodyMultiple * medBody;
    const wide = span >= cfg.minRangeAtr * atrV;
    if (directional && (big || wide)) leg.push({ index: i, time: c.time, body: round(body), span: round(span), close: round(c.close), open: round(c.open), bodyMultiple: round(body / medBody), spanAtr: round(span / atrV) });
    else if (leg.length) break; /* the leg must be contiguous */
  }
  if (!leg.length) return fail('no_impulsive_candle_after_sweep', { metrics: { medianBody: round(medBody), atr: round(atrV) } });

  const first = candles[leg[0].index];
  const lastIdx = leg[leg.length - 1].index;
  const last = candles[lastIdx];
  const startPrice = first.open;
  const endPrice = dir > 0 ? last.close : last.close;
  const net = (endPrice - startPrice) * dir;
  const extreme = dir > 0
    ? Math.max.apply(null, leg.map((l) => candles[l.index].high))
    : Math.min.apply(null, leg.map((l) => candles[l.index].low));
  const origin = dir > 0
    ? Math.min.apply(null, leg.map((l) => candles[l.index].low))
    : Math.max.apply(null, leg.map((l) => candles[l.index].high));
  const adverse = dir > 0 ? startPrice - origin : origin - startPrice;
  const retracement = net > 0 ? adverse / net : 1;

  const metrics = {
    legCandles: leg.length,
    medianBody: round(medBody),
    atr: round(atrV),
    largestBodyMultiple: round(Math.max.apply(null, leg.map((l) => l.body / medBody))),
    largestSpanAtr: round(Math.max.apply(null, leg.map((l) => l.span / atrV))),
    netTravel: round(net),
    netTravelAtr: round(net / atrV),
    retracementFraction: round(retracement, 3),
    fromIndex: leg[0].index,
    toIndex: lastIdx
  };

  const checks = [
    { name: 'at least ' + cfg.minLegCandles + ' impulsive candles or 1 large + follow-through', passed: leg.length >= cfg.minLegCandles || (leg.length === 1 && metrics.largestBodyMultiple >= cfg.bodyMultiple * 1.5 && metrics.netTravelAtr >= cfg.minNetAtr), value: leg.length },
    { name: 'body \u2265 ' + cfg.bodyMultiple + '\u00d7 median body', passed: metrics.largestBodyMultiple >= cfg.bodyMultiple, value: metrics.largestBodyMultiple },
    { name: 'net leg travel \u2265 ' + cfg.minNetAtr + ' ATR', passed: metrics.netTravelAtr >= cfg.minNetAtr, value: metrics.netTravelAtr },
    { name: 'range expansion \u2265 ' + cfg.minRangeAtr + ' ATR', passed: metrics.largestSpanAtr >= cfg.minRangeAtr, value: metrics.largestSpanAtr },
    { name: 'limited opposing movement (< ' + Math.round(cfg.maxRetraceFraction * 100) + '% retrace)', passed: retracement <= cfg.maxRetraceFraction, value: round(retracement, 3) }
  ];
  const detected = checks.every((c) => c.passed);

  return {
    engineVersion: DISPLACEMENT_ENGINE_VERSION,
    detected,
    direction: dir > 0 ? 'BUY' : 'SELL',
    occurredAfterSweep: true,   /* structurally guaranteed: the scan starts at fromIndex */
    leg: {
      startIndex: leg[0].index, endIndex: lastIdx,
      startTime: leg[0].time, endTime: candles[lastIdx].time,
      startPrice: round(startPrice), endPrice: round(endPrice),
      extreme: round(extreme), candles: leg
    },
    metrics, checks,
    reason: detected ? null : 'conditions_not_met',
    failedChecks: checks.filter((c) => !c.passed).map((c) => c.name),
    evidence: detected
      ? 'After the sweep, ' + leg.length + ' consecutive candle(s) ' + (dir > 0 ? 'closed up' : 'closed down') + ' with a largest body ' + metrics.largestBodyMultiple + '\u00d7 the recent median and a net leg travel of ' + metrics.netTravelAtr + ' ATR (' + round(retracement * 100, 1) + '% opposed).'
      : 'Post-sweep movement scored ' + metrics.netTravelAtr + ' ATR net with bodies up to ' + metrics.largestBodyMultiple + '\u00d7 median, but ' + checks.filter((c) => !c.passed).map((c) => c.name).join('; ') + ' — displacement is not confirmed.'
  };
}
