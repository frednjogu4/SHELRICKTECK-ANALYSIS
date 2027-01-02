/* ================================================================
 * ORB — Volatility & Range Quality (pure).
 *
 * Compares today's opening range with the instrument's own history:
 *   ATR, average opening-range width, current vs historical range,
 *   volatility expansion / contraction, relative volume, and flags for
 *   abnormally wide or narrow ranges and for conditions the platform
 *   cannot trust.
 *
 * A quality flag is never decorative: `reliable:false` must be honoured
 * by every consumer, which then reports WAIT / NO CONFIRMED SETUP.
 * ================================================================ */

import { atr as atrFn, sma as smaFn } from '../indicators.js';
import { inferGranularitySec } from './range.js';

export const QUALITY_ENGINE_VERSION = 'orb-quality-v1';

export const QUALITY_DEFAULTS = Object.freeze({
  lookbackDays: 20,          /* historical ranges compared against */
  narrowBelowPct: 0.5,       /* < 50 % of average width  → too narrow  */
  wideAbovePct: 1.8,         /* > 180 % of average width → too wide    */
  minBars: 2,
  staleAfterSec: 900         /* last candle older than this → unreliable */
});

const round = (v, dp = 4) => (Number.isFinite(v) ? Number(v.toFixed(dp)) : null);

function stats(values) {
  const v = values.filter(Number.isFinite);
  if (!v.length) return { n: 0, mean: null, median: null, min: null, max: null, stdev: null };
  const sorted = v.slice().sort((a, b) => a - b);
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  const median = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  const variance = v.reduce((s, x) => s + (x - mean) * (x - mean), 0) / v.length;
  return { n: v.length, mean, median, min: sorted[0], max: sorted[sorted.length - 1], stdev: Math.sqrt(variance) };
}

/**
 * @param {object} o
 * @param {object[]} o.candles         closed ascending candles
 * @param {object}   o.range           computeOpeningRange result for the day under review
 * @param {object[]} o.historical      historicalOpeningRanges() results (older first or unordered)
 * @param {number}   [o.atr]           current ATR (recomputed when omitted)
 * @param {number}   [o.nowSec]
 * @param {object}   [o.config]
 */
export function assessRangeQuality(o) {
  const cfg = Object.assign({}, QUALITY_DEFAULTS, o.config || {});
  const candles = Array.isArray(o.candles) ? o.candles : [];
  const range = o.range || {};
  const flags = [];
  const history = stats((o.historical || []).map((r) => r.width));
  const historyPct = stats((o.historical || []).map((r) => r.widthPct));
  const atrSeriesValues = Number.isFinite(o.atr) && o.atr > 0 ? o.atr : atrFn(candles, 14);
  const avgAtr = smaFn((o.historical || []).map((r) => r.widthAtr).filter(Number.isFinite), Math.min(cfg.lookbackDays, (o.historical || []).length)) || null;

  const base = {
    engineVersion: QUALITY_ENGINE_VERSION,
    classification: 'UNKNOWN',
    reliable: false,
    historySufficient: false,
    atr: round(atrSeriesValues, 6),
    averageRangeWidth: round(history.mean, 6),
    medianRangeWidth: round(history.median, 6),
    rangeWidthSamples: history.n,
    currentVsHistorical: null,
    volatilityState: 'UNKNOWN',
    relativeVolume: null,
    flags
  };

  if (!candles.length) return Object.assign(base, { reason: 'no_candles' });
  const last = candles[candles.length - 1];
  /* Bar spacing is the MEDIAN gap, not the last gap: a session/weekend break
     immediately before the newest candle would otherwise inflate the spacing
     and mask every real gap earlier in the window. */
  const spacing = inferGranularitySec(candles) || (last.time - (candles[candles.length - 2] ? candles[candles.length - 2].time : last.time - 1));
  const ageSec = (Number.isFinite(o.nowSec) ? o.nowSec : last.time) - last.time;
  if (ageSec > cfg.staleAfterSec) {
    flags.push({ code: 'STALE_DATA', detail: 'The newest closed candle is ' + Math.round(ageSec) + 's old (> ' + cfg.staleAfterSec + 's).' });
    return Object.assign(base, { reason: 'stale_data', staleSeconds: Math.round(ageSec) });
  }
  if (!range.valid) return Object.assign(base, { reason: range.reason || 'no_range' });
  if (!(atrSeriesValues > 0)) return Object.assign(base, { reason: 'atr_unavailable' });

  const current = Number(range.width);
  if (!Number.isFinite(current) || current <= 0) {
    flags.push({ code: 'DEGENERATE_RANGE', detail: 'The opening range has no measurable width on this feed.' });
    return Object.assign(base, { reason: 'zero_width_range', reliable: false });
  }

  const ratio = history.n >= 5 ? current / history.mean : null;
  let classification;
  if (ratio === null) classification = 'INSUFFICIENT_HISTORY';
  else if (ratio < cfg.narrowBelowPct) classification = 'ABNORMALLY_NARROW';
  else if (ratio > cfg.wideAbovePct) classification = 'ABNORMALLY_WIDE';
  else classification = 'TYPICAL';

  if (classification === 'ABNORMALLY_NARROW') {
    flags.push({ code: 'RANGE_TOO_NARROW', detail: 'Width ' + round(ratio, 2) + '\u00d7 the ' + history.n + '-day average (' + round(current) + ' vs ' + round(history.mean) + '). Narrow ranges produce whipsaw breakouts; treat a breakout as unproven until a close follows through.' });
  }
  if (classification === 'ABNORMALLY_WIDE') {
    flags.push({ code: 'RANGE_TOO_WIDE', detail: 'Width ' + round(ratio, 2) + '\u00d7 the ' + history.n + '-day average. An already-expanded range means the move may be late; risk-to-reward degrades.' });
  }
  if (history.n < 5) flags.push({ code: 'INSUFFICIENT_RANGE_HISTORY', detail: 'Only ' + history.n + ' historical ranges available; the comparison is not statistically meaningful.' });

  /* volatility expansion / contraction against the same-hour ATR history */
  const widthAtr = Number(range.widthAtr);
  let volatilityState = 'UNKNOWN';
  if (Number.isFinite(widthAtr) && Number.isFinite(avgAtr) && avgAtr > 0) {
    const rel = widthAtr / avgAtr;
    volatilityState = rel > 1.25 ? 'EXPANSION' : rel < 0.8 ? 'CONTRACTION' : 'STABLE';
  }

  /* relative volume, only when the feed actually carries it */
  const histVolumes = (o.historical || []).map((r) => r.volume).filter((v) => Number.isFinite(v) && v > 0);
  const rangeVolumes = Number.isFinite(range.volume) && range.volume > 0;
  const relativeVolume = rangeVolumes && histVolumes.length >= 3 ? range.volume / (histVolumes.reduce((a, b) => a + b, 0) / histVolumes.length) : null;
  if (relativeVolume !== null && relativeVolume < 0.5) flags.push({ code: 'LOW_RELATIVE_VOLUME', detail: 'Range volume is ' + round(relativeVolume, 2) + '\u00d7 the recent average.' });
  if (!rangeVolumes) flags.push({ code: 'VOLUME_UNAVAILABLE', detail: 'This feed returns no usable volume for the range window; no volume confirmation is claimed.' });

  /* `reliable` answers "can this range be measured and trusted at all?".
     `historySufficient` answers "is the comparison against history
     statistically meaningful?". They are deliberately separate: a first
     read on a new instrument is reliable data with no history, and must
     not be discarded — it must simply say so. */
  const historySufficient = history.n >= 5;
  const reliable = current > 0 && !flags.some((f) => f.code === 'STALE_DATA' || f.code === 'DEGENERATE_RANGE');

  /* bar-count sanity across the whole window: gaps break the comparison */
  let gaps = 0;
  for (let i = 1; i < candles.length; i++) {
    const g = candles[i].time - candles[i - 1].time;
    if (Number.isFinite(g) && spacing > 0 && g > spacing * 2) gaps++;
  }
  if (gaps) flags.push({ code: 'CANDLE_GAPS', detail: gaps + ' gap(s) larger than 2\u00d7 the bar spacing inside the analyzed window.' });

  return Object.assign(base, {
    reliable,
    historySufficient,
    classification,
    currentVsHistorical: round(ratio, 3),
    currentVsHistoricalPct: ratio === null ? null : round((ratio - 1) * 100, 1),
    volatilityState,
    widthAtr: round(widthAtr, 3),
    averageWidthAtr: round(avgAtr, 3),
    relativeVolume: round(relativeVolume, 3),
    historicalWidthPctAverage: round(historyPct.mean, 4),
    candleGaps: gaps,
    reason: null
  });
}

/** ATR-only helper so consumers never re-implement the indicator maths. */
export function currentAtr(candles, period = 14) {
  return atrFn(Array.isArray(candles) ? candles : [], period);
}
