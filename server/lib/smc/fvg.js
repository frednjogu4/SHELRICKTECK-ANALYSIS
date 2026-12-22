/* ================================================================
 * SMC — Fair Value Gap (pure).
 *
 * Three closed candles 1 / 2 / 3:
 *   BULLISH gap  : candle3.low  > candle1.high   → zone [c1.high, c3.low]
 *   BEARISH gap  : candle3.high < candle1.low    → zone [c3.high, c1.low]
 *
 * The gap must sit INSIDE the displacement leg, come AFTER the sweep,
 * and be associated with the confirmed BOS. Gaps below the configured
 * minimum size (absolute price or an ATR fraction) are rejected — a
 * one-tick gap is not an imbalance.
 *
 * Mitigation is tracked forward from the candle after the gap forms:
 *   UNMITIGATED          never traded into
 *   PARTIALLY_MITIGATED  traded into, not filled
 *   FULLY_MITIGATED      traded through the far edge
 * The 50 % level ( midpoint = (upper + lower) / 2 ) is the planned
 * entry price; it is computed here and used by plan.js.
 * ================================================================ */

export const FVG_ENGINE_VERSION = 'orb-fvg-v1';

export const FVG_DEFAULTS = Object.freeze({
  minSizeAtr: 0.1,      /* gap must be at least this many ATR */
  minSizeTicks: 2,      /* …and at least this many ticks, when a tick size is given */
  tickSize: null,
  maxGaps: 8
});

const round = (v, dp = 6) => (Number.isFinite(v) ? Number(v.toFixed(dp)) : null);
const iso = (t) => new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ') + 'Z';

/**
 * @param {object} o
 * @param {object[]} o.candles closed ascending candles
 * @param {object}   o.leg     { startIndex, endIndex } from displacement.js
 * @param {'BUY'|'SELL'} o.direction
 * @param {number}   [o.afterTime] gaps must form at/after this timestamp
 * @param {number}   [o.bosTime]   gaps must form at/after the BOS as well
 * @param {number}   [o.untilIndex] walk-forward stop (mitigation only uses candles
 *                                 closed at or before this index)
 * @param {number}   [o.atr]
 * @param {object}   [o.config]
 */
export function detectFairValueGaps(o) {
  const cfg = Object.assign({}, FVG_DEFAULTS, o.config || {});
  const candles = Array.isArray(o.candles) ? o.candles : [];
  const leg = o.leg || {};
  const bull = o.direction !== 'SELL';
  const until = Number.isFinite(o.untilIndex) ? Math.min(o.untilIndex, candles.length - 1) : candles.length - 1;
  const from = Number.isFinite(leg.startIndex) ? Math.max(2, leg.startIndex) : 2;
  const to = Number.isFinite(leg.endIndex) ? Math.min(leg.endIndex, until) : until;
  const atrV = Number.isFinite(o.atr) ? o.atr : null;
  const rejected = [];

  if (!candles.length || to < from + 2) {
    return { engineVersion: FVG_ENGINE_VERSION, gaps: [], rejected: [{ reason: 'no_displacement_leg' }], searched: 0 };
  }

  const minSize = Math.max(
    atrV > 0 ? cfg.minSizeAtr * atrV : 0,
    Number.isFinite(cfg.tickSize) && cfg.tickSize > 0 ? cfg.minSizeTicks * cfg.tickSize : 0
  );
  const gaps = [];
  for (let i = from + 2; i <= to && i <= until; i++) {
    const c1 = candles[i - 2], c2 = candles[i - 1], c3 = candles[i];
    if (!c1 || !c2 || !c3) continue;
    if (Number.isFinite(o.afterTime) && c3.time < o.afterTime) continue;
    if (Number.isFinite(o.bosTime) && c3.time > o.bosTime + 86400 * 365) continue;
    const displacementCandle = bull ? c2.close > c2.open : c2.close < c2.open;
    if (!displacementCandle) continue;
    const lower = bull ? c1.high : c3.high;
    const upper = bull ? c3.low : c1.low;
    const size = upper - lower;
    if (!(size > 0)) continue;
    if (!(bull ? c3.low > c1.high : c3.high < c1.low)) continue;
    if (minSize > 0 && size < minSize) {
      rejected.push({ candleTime: c3.time, size: round(size), reason: 'below_minimum_gap_size (' + round(minSize) + ' required)' });
      continue;
    }
    /* mitigation: only candles that have CLOSED by `until` */
    let deepest = bull ? Infinity : -Infinity;
    let touchedAt = null, fullyAt = null;
    for (let j = i + 1; j <= until; j++) {
      const b = candles[j];
      if (bull) {
        if (b.low <= upper) { touchedAt = touchedAt ?? b.time; deepest = Math.min(deepest, b.low); if (b.low <= lower) { fullyAt = b.time; break; } }
      } else {
        if (b.high >= lower) { touchedAt = touchedAt ?? b.time; deepest = Math.max(deepest, b.high); if (b.high >= upper) { fullyAt = b.time; break; } }
      }
    }
    const entered = Number.isFinite(deepest);
    const filledPct = entered ? Math.max(0, Math.min(100, (bull ? (upper - deepest) : (deepest - lower)) / size * 100)) : 0;
    const status = fullyAt !== null ? 'FULLY_MITIGATED' : filledPct > 0 ? 'PARTIALLY_MITIGATED' : 'UNMITIGATED';
    const midpoint = (upper + lower) / 2;
    gaps.push({
      id: 'FVG-' + (bull ? 'B' : 'S') + '-' + c3.time,
      engineVersion: FVG_ENGINE_VERSION,
      direction: bull ? 'BUY' : 'SELL',
      candles: [c1.time, c2.time, c3.time],
      formedAt: c3.time,
      formedAtIso: iso(c3.time),
      lower: round(lower),
      upper: round(upper),
      size: round(size),
      sizeAtr: atrV > 0 ? round(size / atrV, 3) : null,
      midpoint: round(midpoint),
      /* how far into the gap price has travelled from the entry side */
      status,
      filledPct: round(filledPct, 1),
      firstTouchTime: touchedAt,
      fullyMitigatedAt: fullyAt,
      retracedToMidpoint: entered ? (bull ? deepest <= midpoint : deepest >= midpoint) : false,
      insideLeg: c3.time <= (leg.endTime || Infinity) && c1.time >= (leg.startTime || -Infinity),
      evidence: (bull ? 'Bullish' : 'Bearish') + ' three-candle gap: candle 3 ' + (bull ? 'low' : 'high') + ' ' + round(bull ? c3.low : c3.high) +
        ' vs candle 1 ' + (bull ? 'high' : 'low') + ' ' + round(bull ? c1.high : c1.low) + ' — ' + round(size) + ' wide (' + (atrV > 0 ? round(size / atrV, 2) + ' ATR' : 'ATR reference unavailable') +
        '), displacement candle ' + iso(c2.time) + '. Currently ' + status.replace('_', ' ').toLowerCase() + ' (' + round(filledPct, 1) + '%).'
    });
  }
  /* nearest-to-price, unfilled first: the gap a retrace would realistically trade into */
  const lastClose = candles[until] ? candles[until].close : null;
  gaps.sort((a, b) => (rank(a) - rank(b)) || (Math.abs((a.midpoint ?? 0) - lastClose) - Math.abs((b.midpoint ?? 0) - lastClose)));
  function rank(g) { return g.status === 'UNMITIGATED' ? 0 : g.status === 'PARTIALLY_MITIGATED' ? 1 : 2; }
  return { engineVersion: FVG_ENGINE_VERSION, gaps: gaps.slice(0, cfg.maxGaps), rejected, searched: Math.max(0, to - from - 1), minSize: round(minSize) };
}

/**
 * Mitigation state of one gap evaluated at a later index — used by the
 * backtester and by the live "waiting for retrace" stage.
 */
export function mitigationState(gap, candles, { fromIndex = 0, toIndex = null } = {}) {
  const bull = gap.direction !== 'SELL';
  const upper = gap.upper, lower = gap.lower, mid = Number.isFinite(gap.midpoint) ? gap.midpoint : (upper + lower) / 2;
  const end = Number.isFinite(toIndex) ? toIndex : candles.length - 1;
  let touched = null, reachedMid = null, invalidated = null, deepest = bull ? Infinity : -Infinity;
  for (let i = fromIndex; i <= end; i++) {
    const c = candles[i];
    if (bull) {
      if (c.low <= upper && !touched) touched = c.time;
      if (c.low <= mid && !reachedMid) reachedMid = c.time;
      deepest = Math.min(deepest, c.low);
      if (c.close < lower) { invalidated = c.time; break; }
    } else {
      if (c.high >= lower && !touched) touched = c.time;
      if (c.high >= mid && !reachedMid) reachedMid = c.time;
      deepest = Math.max(deepest, c.high);
      if (c.close > upper) { invalidated = c.time; break; }
    }
  }
  const filledPct = Number.isFinite(deepest) ? Math.max(0, Math.min(100, (bull ? upper - deepest : deepest - lower) / (upper - lower) * 100)) : 0;
  return {
    touched, reachedMidpointAt: reachedMid, invalidatedAt: invalidated,
    filledPct: round(filledPct, 1),
    status: invalidated ? 'FULLY_MITIGATED' : filledPct > 0 ? 'PARTIALLY_MITIGATED' : 'UNMITIGATED',
    midpoint: round(mid)
  };
}
