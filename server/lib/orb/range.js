/* ================================================================
 * ORB — Opening Range Module (pure, browser-safe).
 *
 * Configurable 5 / 15 / 30 / 60 minute opening ranges anchored to an
 * INSTRUMENT-SPECIFIC session open (sessions.js). Records the values the
 * UI and the chart overlay need:
 *   ORH, ORL, midpoint, width, width percentage, opening session
 *   timestamp, plus the levels in chart form.
 *
 * Honesty rules baked into this file:
 *   • A range needs at least `minBars` candles of the supplied
 *     granularity inside the window. Too coarse a timeframe returns
 *     RESOLUTION_INSUFFICIENT — bars are never invented.
 *   • A window that has not completed yet returns RANGE_INCOMPLETE with
 *     the partial values marked `provisional: true`, never as a final
 *     range.
 *   • Every number is carried with the timestamps it came from.
 * ================================================================ */

import { atr as atrAt } from '../indicators.js';

export const ORB_DURATIONS = Object.freeze([5, 15, 30, 60]);
export const ORB_ENGINE_VERSION = 'orb-range-v1';

const round = (v, dp = 6) => (Number.isFinite(v) ? Number(v.toFixed(dp)) : null);

/** The timeframe spacing implied by a candle series (seconds). */
export function inferGranularitySec(candles) {
  if (!Array.isArray(candles) || candles.length < 2) return null;
  const gaps = [];
  for (let i = 1; i < candles.length; i++) {
    const g = candles[i].time - candles[i - 1].time;
    if (Number.isFinite(g) && g > 0) gaps.push(g);
  }
  if (!gaps.length) return null;
  gaps.sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)]; /* median gap = bar spacing */
}

/**
 * Build one opening range.
 *
 * @param {object} o
 * @param {object[]} o.candles  closed candles {time,open,high,low,close,volume?} ascending
 * @param {number}   o.anchorSec session open (unix seconds) — from sessions.js
 * @param {number}   o.durationMinutes one of 5/15/30/60 (validated)
 * @param {number}   [o.granularitySec] bar spacing; inferred when omitted
 * @param {number}   [o.nowSec]  clock used to decide completion
 * @param {number}   [o.atr]     ATR for width normalisation (optional)
 * @param {number}   [o.minBars] least candles accepted (default 2)
 * @param {number}   [o.referencePrice] for widthPct (defaults to range open)
 */
export function computeOpeningRange(o) {
  const candles = Array.isArray(o.candles) ? o.candles : [];
  const durationMinutes = Number(o.durationMinutes);
  const base = {
    engineVersion: ORB_ENGINE_VERSION,
    durationMinutes,
    anchorSec: Number.isFinite(o.anchorSec) ? o.anchorSec : null,
    valid: false,
    provisional: false,
    status: 'INVALID_REQUEST',
    reason: null
  };
  if (!ORB_DURATIONS.includes(durationMinutes)) {
    return Object.assign(base, { reason: 'unsupported_duration', hint: 'Opening ranges support ' + ORB_DURATIONS.join('/') + ' minutes.' });
  }
  if (!Number.isFinite(o.anchorSec)) return Object.assign(base, { reason: 'no_session_anchor' });
  if (candles.length < 2) return Object.assign(base, { reason: 'insufficient_candles' });

  const granularity = Number.isFinite(o.granularitySec) && o.granularitySec > 0 ? o.granularitySec : inferGranularitySec(candles);
  if (!granularity) return Object.assign(base, { reason: 'granularity_unknown' });

  const endSec = o.anchorSec + durationMinutes * 60;
  const nowSec = Number.isFinite(o.nowSec) ? o.nowSec : candles[candles.length - 1].time + granularity;
  const bars = candles.filter((c) => c.time >= o.anchorSec && c.time < endSec);
  const completed = nowSec >= endSec;
  const dp = Number.isFinite(o.decimals) ? o.decimals : 5;

  if (bars.length < (o.minBars || 2)) {
    return Object.assign(base, {
      granularitySec: granularity,
      endSec,
      endIso: new Date(endSec * 1000).toISOString(),
      bars: bars.length,
      status: completed ? 'RESOLUTION_INSUFFICIENT' : 'RANGE_INCOMPLETE',
      reason: completed
        ? 'a ' + granularity + 's timeframe cannot build a ' + durationMinutes + '-minute range with at least ' + (o.minBars || 2) + ' closed candles'
        : 'the ' + durationMinutes + '-minute window has not closed yet'
    });
  }

  const highBar = bars.reduce((a, b) => (b.high > a.high ? b : a), bars[0]);
  const lowBar = bars.reduce((a, b) => (b.low < a.low ? b : a), bars[0]);
  const high = highBar.high, low = lowBar.low;
  const width = high - low;
  const reference = Number.isFinite(o.referencePrice) && o.referencePrice > 0 ? o.referencePrice : bars[0].open;
  const midpoint = low + width / 2;
  const volumes = bars.map((c) => c.volume).filter((v) => Number.isFinite(v) && v > 0);
  const volume = volumes.length === bars.length ? volumes.reduce((a, b) => a + b, 0) : null;
  /* ATR measured strictly on candles CLOSED BEFORE the range, so the width
     comparison never uses data from inside the range itself. */
  const prior = candles.filter((c) => c.time < o.anchorSec);
  const atrBefore = Number.isFinite(o.atr) ? o.atr : atrAt(prior.slice(-60), 14);

  return Object.assign(base, {
    valid: true,
    status: completed ? 'COMPLETE' : 'PROVISIONAL',
    provisional: !completed,
    granularitySec: granularity,
    sessionOpenSec: o.anchorSec,
    sessionOpenIso: new Date(o.anchorSec * 1000).toISOString(),
    endSec,
    endIso: new Date(endSec * 1000).toISOString(),
    bars: bars.length,
    barTimes: bars.map((b) => b.time),
    open: round(bars[0].open, dp),
    close: round(bars[bars.length - 1].close, dp),
    high: round(high, dp),
    low: round(low, dp),
    midpoint: round(midpoint, dp),
    width: round(width, dp),
    widthPct: reference > 0 ? round((width / reference) * 100, 4) : null,
    widthAtr: atrBefore && atrBefore > 0 ? round(width / atrBefore, 3) : null,
    highBarTime: highBar.time,
    lowBarTime: lowBar.time,
    volume,
    /* levels ready for the market chart overlay */
    chart: {
      orh: round(high, dp),
      orl: round(low, dp),
      mid: round(midpoint, dp),
      from: o.anchorSec,
      to: endSec,
      label: 'ORB ' + durationMinutes + 'm'
    },
    atrBefore: round(atrBefore, dp)
  });
}

/**
 * Historical opening ranges for the same session anchor over `days` past
 * UTC dates. Used by the volatility/range-quality module and the
 * backtester's baseline statistics.
 *
 * `anchorsFor(dateMs)` must supply the session open for each day; the
 * caller resolves it through sessions.js so DST is handled there.
 */
export function historicalOpeningRanges({ candles, durationMinutes, anchorsFor, days = 20, granularitySec, atrPeriod = 14, decimals }) {
  const out = [];
  if (!Array.isArray(candles) || candles.length < 2 || !ORB_DURATIONS.includes(Number(durationMinutes))) return out;
  for (let d = 1; d <= days; d++) {
    const anchorSec = anchorsFor(d);
    if (!Number.isFinite(anchorSec)) continue;
    const endSec = anchorSec + durationMinutes * 60;
    const bars = candles.filter((c) => c.time >= anchorSec && c.time < endSec);
    if (bars.length < 2) continue;
    const high = Math.max.apply(null, bars.map((c) => c.high));
    const low = Math.min.apply(null, bars.map((c) => c.low));
    const width = high - low;
    const prior = candles.filter((c) => c.time < anchorSec).slice(-60);
    out.push({
      anchorSec,
      /* recorded so a caller can prove no range at or after the session under
         review ever entered the comparison (the no-leakage guard) */
      endSec,
      date: new Date(anchorSec * 1000).toISOString().slice(0, 10),
      high: round(high, decimals),
      low: round(low, decimals),
      midpoint: round(low + width / 2, decimals),
      width: round(width, decimals),
      widthPct: bars[0].open > 0 ? round((width / bars[0].open) * 100, 4) : null,
      widthAtr: round(width / (atrAt(prior, atrPeriod) || NaN), 3),
      volume: (() => { const v = bars.map((c) => c.volume).filter((x) => Number.isFinite(x) && x > 0); return v.length === bars.length ? v.reduce((a, b) => a + b, 0) : null; })(),
      bars: bars.length,
      granularitySec: granularitySec || inferGranularitySec(candles)
    });
  }
  return out.filter((r) => Number.isFinite(r.width));
}
