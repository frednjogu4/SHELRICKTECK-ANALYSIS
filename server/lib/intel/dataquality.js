/* ================================================================
 * Market Intelligence — candle data quality (ANALYSIS ONLY)
 *
 * Every timeframe is assessed before any indicator is computed. The
 * assessment never repairs, interpolates, re-orders, de-duplicates or
 * drops data, apart from the candle that is still forming (which is never
 * analysed). It reports exactly what it found, and the engine decides:
 *
 *   UNUSABLE  — a structural fault (missing or non-finite fields,
 *               non-positive prices, high/low that do not contain open/close,
 *               duplicate or out-of-order times, a candle that opens in the
 *               future, the wrong candle size). The timeframe becomes
 *               UNAVAILABLE with that reason; nothing is classified from it.
 *   DEGRADED  — usable but imperfect: candles missing while the market
 *               should be open, opening times off the timeframe grid,
 *               suspect one-candle spikes, frozen (flat, unchanged) runs,
 *               short history, a stale or frozen latest candle. The quality
 *               score drops and every finding is listed.
 *   GOOD      — none of the above.
 *
 * Gaps are classified against a published session calendar: forex,
 * metals and commodities close Fri 22:00 -> Sun 22:00 UTC (plus the
 * 21:00-22:00 UTC daily break and the Christmas / New Year holidays, as
 * server/lib/markethours.js); crypto and synthetic indices trade 24/7; for
 * indices, stocks and ETFs no intraday calendar is configured, so their
 * intraday gaps are reported as unclassified rather than guessed.
 *
 * crossTimeframeCheck() rebuilds higher-timeframe candles from complete
 * buckets of lower-timeframe candles of the SAME provider and compares
 * them with what the provider published for the higher timeframe (high, low
 * and close decide; open conventions differ between feeds, so open
 * differences are only counted). It is a check only; aggregated candles are
 * never used in place of provider data.
 * ================================================================ */

import { marketHoliday } from '../markethours.js';

export const DQ_RULES = Object.freeze({
  version: 'intel-dq-2026-12-25',
  frozenRun: 8, //           consecutive identical flat candles (O=H=L=C, same price) that count as a frozen run
  spikeRobustZ: 12, //       |log return - median| / (1.4826 * MAD) above this ...
  spikeRevert: 0.6, //       ... that the next candle reverses by at least this share is a suspect spike
  spikeMinBars: 50, //       spikes are only judged with this much history
  unexpectedGapWarn: 0, //   any candle missing while the market should be open is reported
  unexpectedGapFail: 0.25, // more than this share of expected candles missing -> UNUSABLE
  misalignedFail: 0.5, //    more than this share of opening times off the grid -> UNUSABLE (wrong candle size)
  crossTfRelTol: 1e-6, //    relative OHLC tolerance when comparing a rebuilt candle with the provider's
  crossTfMinBuckets: 5,
  crossTfDisagree: 0.2 //    more than this share of compared candles disagreeing -> TIMEFRAMES_DISAGREE
});

const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const round = (v, d = 4) => (finite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

/* ---------------- session calendar ---------------- */

const WEEKDAY_CALENDAR = new Set(['forex', 'metals', 'commodities']);
const ALWAYS_OPEN = new Set(['crypto', 'synthetics']);

/**
 * Whether the market of `category` is expected to be closed at `tSec` (UTC seconds).
 * Returns true (closed), false (open) or null (no calendar configured — unknown).
 */
export function expectedClosed(category, tSec) {
  if (ALWAYS_OPEN.has(category)) return false;
  if (!WEEKDAY_CALENDAR.has(category)) return null;
  const d = new Date(tSec * 1000), day = d.getUTCDay(), h = d.getUTCHours() + d.getUTCMinutes() / 60;
  if ((day === 5 && h >= 22) || day === 6 || (day === 0 && h < 22)) return true;
  if (day >= 1 && day <= 5 && h >= 21 && h < 22) return true; /* typical daily break; brokers differ, so it is allowed, never required */
  return Boolean(marketHoliday(category === 'metals' ? 'commodities' : category, tSec * 1000));
}

/** Daily candles: weekends are expected closures everywhere except 24/7 markets. */
function expectedClosedDaily(category, tSec) {
  if (ALWAYS_OPEN.has(category)) return false;
  const day = new Date(tSec * 1000).getUTCDay();
  if (day === 0 || day === 6) return true;
  if (WEEKDAY_CALENDAR.has(category)) return Boolean(marketHoliday(category === 'metals' ? 'commodities' : category, tSec * 1000 + 12 * 3600000));
  return null; /* exchange holidays of indices/stocks are not configured */
}

/* ---------------- one timeframe ---------------- */

/**
 * Assess one timeframe of provider candles.
 * @param {Array} candles   provider candles {time (open, UTC sec), open, high, low, close, volume?}, as received
 * @param {object} o
 * @param {number} o.timeframeSec
 * @param {number} o.nowMs
 * @param {string} [o.category]
 * @param {boolean} [o.marketOpen=true]
 * @param {'utc'|'none'} [o.alignment='utc']  'none' for providers whose candles open at an exchange session start
 * @param {number} [o.requiredBars=60]  history needed for analysis
 * @param {number} [o.targetBars=300]   history requested
 * @param {number} [o.staleFactor=2]  [o.settleSec=120]
 */
export function assessCandles(candles, { timeframeSec, nowMs, category = 'unknown', marketOpen = true, alignment = 'utc', requiredBars = 60, targetBars = 300, staleFactor = 2, settleSec = 120, rules = DQ_RULES } = {}) {
  const sec = timeframeSec, nowSec = nowMs / 1000;
  const checks = [];
  const add = (id, outcome, count, detail, examples) => checks.push({ id, outcome, count, detail, ...(examples && examples.length ? { examples: examples.slice(0, 3) } : {}) });
  const done = (extra) => {
    const fail = checks.filter((c) => c.outcome === 'fail');
    const warn = checks.filter((c) => c.outcome === 'warn');
    return {
      rulesVersion: rules.version, status: fail.length ? 'UNUSABLE' : extra.score < 0.8 || warn.length ? 'DEGRADED' : 'GOOD',
      usable: !fail.length, reason: fail.length ? fail[0].id : null,
      issues: [...fail, ...warn].map((c) => c.id), checks, ...extra, score: fail.length ? 0 : round(extra.score, 3)
    };
  };
  if (!finite(sec) || sec <= 0 || !finite(nowMs)) throw new RangeError('timeframeSec and nowMs are required');
  if (!Array.isArray(candles) || !candles.length) { add('NO_CANDLES', 'fail', 0, 'The provider returned no candles.'); return done({ score: 0, bars: 0, closed: [], stale: true, ageSec: null }); }

  /* 1. structural integrity (any fault -> UNUSABLE) */
  const badFields = [], nonPositive = [], ohlc = [], dupes = [], conflicting = [], disorder = [], future = [], volumes = [];
  const seen = new Map();
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (!c || ![c.time, c.open, c.high, c.low, c.close].every(finite)) { badFields.push(i); continue; }
    if (Math.min(c.open, c.high, c.low, c.close) <= 0) nonPositive.push(c.time);
    if (c.high < Math.max(c.open, c.close, c.low) || c.low > Math.min(c.open, c.close, c.high)) ohlc.push(c.time);
    if (seen.has(c.time)) {
      const p = seen.get(c.time);
      (p.open === c.open && p.high === c.high && p.low === c.low && p.close === c.close ? dupes : conflicting).push(c.time);
    } else seen.set(c.time, c);
    if (i > 0 && candles[i - 1] && finite(candles[i - 1].time) && c.time < candles[i - 1].time) disorder.push(c.time);
    if (c.time > nowSec + 1) future.push(c.time);
    if (c.volume !== undefined && c.volume !== null && c.volume !== '' && (!finite(c.volume) || c.volume < 0)) volumes.push(c.time);
  }
  if (badFields.length) add('MISSING_OR_NON_FINITE_FIELDS', 'fail', badFields.length, 'Candles with a missing or non-numeric time, open, high, low or close.');
  if (nonPositive.length) add('NON_POSITIVE_PRICE', 'fail', nonPositive.length, 'Prices at or below zero.', nonPositive);
  if (ohlc.length) add('OHLC_INCONSISTENT', 'fail', ohlc.length, 'High below open/close/low, or low above open/close/high.', ohlc);
  if (conflicting.length) add('CONFLICTING_DUPLICATE_TIMES', 'fail', conflicting.length, 'The same opening time appears with different prices.', conflicting);
  if (dupes.length) add('DUPLICATE_TIMES', 'fail', dupes.length, 'The same candle appears more than once.', dupes);
  if (disorder.length) add('OUT_OF_ORDER', 'fail', disorder.length, 'Opening times go backwards.', disorder);
  if (future.length) add('FUTURE_CANDLE', 'fail', future.length, 'A candle opens after the current time (provider or clock fault).', future);
  if (volumes.length) add('INVALID_VOLUME', 'fail', volumes.length, 'A supplied volume must be finite and non-negative.', volumes);
  if (checks.some((c) => c.outcome === 'fail')) return done({ score: 0, bars: candles.length, closed: [], stale: true, ageSec: null });

  /* 2. completed candles only (the forming candle is dropped and reported, never analysed) */
  const closed = candles.filter((c) => c.time + sec <= nowSec);
  const forming = candles.length - closed.length;
  if (forming > 1) { add('MULTIPLE_FORMING_CANDLES', 'fail', forming, 'More than one candle is still forming; the provider series is invalid.'); return done({ score: 0, bars: candles.length, closed: [], stale: true, ageSec: null }); }
  if (forming) add('FORMING_CANDLE_EXCLUDED', 'info', forming, 'The candle still forming is excluded from every calculation.');
  if (!closed.length) { add('NO_CLOSED_CANDLES', 'fail', 0, 'No completed candle yet.'); return done({ score: 0, bars: 0, closed: [], stale: true, ageSec: null }); }

  /* 3. candle size and grid */
  const deltas = [];
  for (let i = 1; i < closed.length; i++) deltas.push(closed[i].time - closed[i - 1].time);
  const intraday = sec < 86400;
  /* Most consecutive candles closer than one candle: the provider returned a smaller timeframe. A few short
     intervals come from individual off-grid candles and are reported by the grid check below. */
  const short = deltas.filter((d) => d < sec * (intraday ? 1 : 0.5)).length;
  if (deltas.length >= 5 && short / deltas.length > 0.5) {
    add('CANDLE_SIZE_MISMATCH', 'fail', short, `Most consecutive candles are closer together than one ${sec}s candle: the provider returned a different timeframe.`);
    return done({ score: 0, bars: closed.length, closed: [], stale: true, ageSec: null });
  }
  let misaligned = 0;
  if (alignment === 'utc') {
    const grid = intraday ? sec : 86400;
    misaligned = closed.filter((c) => c.time % grid !== 0).length;
    if (misaligned / closed.length > rules.misalignedFail) { add('OFF_GRID_TIMES', 'fail', misaligned, `Most opening times are not on the UTC ${sec}s grid: wrong candle size or shifted buckets.`); return done({ score: 0, bars: closed.length, closed: [], stale: true, ageSec: null }); }
    if (misaligned) add('OFF_GRID_TIMES', 'warn', misaligned, `Opening times not on the UTC ${sec}s grid.`, closed.filter((c) => c.time % grid !== 0).map((c) => c.time));
  }

  /* 4. gaps, classified against the session calendar */
  let sessionGapBars = 0, unexpectedBars = 0, unclassifiedBars = 0, largestGapBars = 0, gapEvents = 0;
  const unexpectedAt = [];
  for (let i = 1; i < closed.length; i++) {
    const step = intraday ? sec : 86400;
    const missing = Math.round((closed[i].time - closed[i - 1].time) / step) - 1;
    if (missing <= 0) continue;
    gapEvents++;
    largestGapBars = Math.max(largestGapBars, missing);
    const cap = Math.min(missing, 5000);
    for (let k = 1; k <= cap; k++) {
      const t = closed[i - 1].time + k * step;
      const closedNow = intraday ? expectedClosed(category, t) : expectedClosedDaily(category, t);
      if (closedNow === true) sessionGapBars++;
      else if (closedNow === null) unclassifiedBars++;
      else { unexpectedBars++; if (unexpectedAt.length < 3) unexpectedAt.push(t); }
    }
  }
  const expectedBars = closed.length + unexpectedBars;
  const unexpectedShare = expectedBars ? unexpectedBars / expectedBars : 0;
  if (sessionGapBars) add('SESSION_GAPS', 'info', sessionGapBars, 'Candles absent while the market is normally closed (weekend, daily break, holiday).');
  if (unclassifiedBars) add('UNCLASSIFIED_GAPS', 'info', unclassifiedBars, `No session calendar is configured for ${category}; gaps are reported, not judged.`);
  if (unexpectedShare > rules.unexpectedGapFail) { add('MISSING_CANDLES', 'fail', unexpectedBars, `${Math.round(unexpectedShare * 100)}% of the candles expected while the market is open are missing.`, unexpectedAt); return done({ score: 0, bars: closed.length, closed: [], stale: true, ageSec: null }); }
  if (unexpectedBars > rules.unexpectedGapWarn) add('MISSING_CANDLES', 'warn', unexpectedBars, 'Candles missing while the market is normally open.', unexpectedAt);

  /* 5. frozen runs: identical flat candles (no movement at all) */
  let run = 1, longestRun = 1, frozenRuns = 0;
  const isFlat = (c) => c.open === c.high && c.high === c.low && c.low === c.close;
  for (let i = 1; i < closed.length; i++) {
    const a = closed[i - 1], b = closed[i];
    if (isFlat(a) && isFlat(b) && a.close === b.close) { run++; if (run === rules.frozenRun) frozenRuns++; }
    else run = 1;
    longestRun = Math.max(longestRun, run);
  }
  const trailingFrozen = run >= rules.frozenRun;
  if (trailingFrozen && marketOpen) add('FEED_FROZEN', 'warn', run, `The latest ${run} candles are identical and flat while the market should be open: the feed is not updating.`);
  else if (frozenRuns) add('FROZEN_RUNS', 'warn', frozenRuns, `Runs of ${rules.frozenRun}+ identical flat candles inside the history.`);

  /* 6. suspect one-candle spikes (robust z-score of log returns that immediately reverts). Data is left as received. */
  const spikes = [];
  if (closed.length >= rules.spikeMinBars) {
    const r = [];
    for (let i = 1; i < closed.length; i++) r.push(Math.log(closed[i].close / closed[i - 1].close));
    const sorted = [...r].sort((x, y) => x - y), med = sorted[Math.floor(sorted.length / 2)];
    const dev = r.map((x) => Math.abs(x - med)).sort((x, y) => x - y), mad = dev[Math.floor(dev.length / 2)];
    if (mad > 0) {
      for (let i = 0; i < r.length - 1; i++) {
        const z = Math.abs(r[i] - med) / (1.4826 * mad);
        if (z > rules.spikeRobustZ && Math.sign(r[i + 1]) === -Math.sign(r[i]) && Math.abs(r[i + 1]) >= rules.spikeRevert * Math.abs(r[i])) spikes.push(closed[i + 1].time);
      }
    }
  }
  if (spikes.length) add('SUSPECT_SPIKES', 'warn', spikes.length, 'Single-candle price jumps far outside the series\' normal range that immediately reverse (possible bad ticks; left as received).', spikes);

  /* 7. history and freshness */
  if (closed.length < requiredBars) add('INSUFFICIENT_HISTORY', 'fail', closed.length, `${closed.length} completed candles; at least ${requiredBars} are required.`);
  else if (closed.length < targetBars) add('SHORT_HISTORY', 'warn', closed.length, `${closed.length} of the ${targetBars} candles requested.`);
  const last = closed[closed.length - 1];
  const ageSec = Math.max(0, nowSec - (last.time + sec));
  const stale = (marketOpen && ageSec > staleFactor * sec + settleSec) || (trailingFrozen && marketOpen);
  if (marketOpen && ageSec > staleFactor * sec + settleSec) add('DATA_STALE', 'warn', 1, `The latest completed candle closed ${Math.round(ageSec)}s ago; the limit is ${staleFactor * sec + settleSec}s.`);
  if (!marketOpen) add('MARKET_CLOSED', 'info', 1, 'The market is closed; the latest candle belongs to the last session.');

  /* score: a deterministic product of penalties (documented in docs/INDICATOR_CORRECTNESS_AND_DATA_QUALITY.md) */
  const historyShare = Math.min(1, closed.length / targetBars);
  let score = 0.6 + 0.4 * historyShare;
  if (stale) score *= 0.3;
  if (unexpectedBars) score *= 1 - Math.min(0.5, 2 * unexpectedShare);
  if (misaligned) score *= 0.7;
  if (spikes.length) score *= Math.max(0.5, 1 - 0.15 * spikes.length);
  if (frozenRuns && !trailingFrozen) score *= 0.85;

  return done({
    score, bars: closed.length, closed, stale, ageSec: Math.round(ageSec), marketClosed: !marketOpen,
    counts: { forming, misaligned, sessionGapBars, unexpectedMissingBars: unexpectedBars, unclassifiedGapBars: unclassifiedBars, largestGapBars, gapEvents, longestFlatRun: longestRun, frozenRuns, suspectSpikes: spikes.length }
  });
}

/* ---------------- across timeframes ---------------- */

/**
 * Rebuild `higher` candles from complete buckets of `lower` candles (same provider) and compare.
 * A bucket is compared only when every lower candle of it is present; buckets crossing a session gap are skipped.
 */
export function crossTimeframeCheck(lower, higher, lowerSec, higherSec, { rules = DQ_RULES } = {}) {
  if (!Array.isArray(lower) || !Array.isArray(higher) || !(higherSec > lowerSec) || higherSec % lowerSec !== 0) return { compared: 0, mismatched: 0, openDifferences: 0, status: 'NOT_COMPARABLE' };
  const per = higherSec / lowerSec;
  const byTime = new Map(lower.map((c) => [c.time, c]));
  let compared = 0, mismatched = 0, openDifferences = 0, maxRelDiff = 0;
  const examples = [];
  for (const h of higher) {
    if (h.time % higherSec !== 0 && higherSec < 86400) continue;
    const parts = [];
    for (let k = 0; k < per; k++) { const c = byTime.get(h.time + k * lowerSec); if (!c) break; parts.push(c); }
    if (parts.length !== per) continue;
    const rebuilt = { open: parts[0].open, close: parts[per - 1].close, high: Math.max(...parts.map((c) => c.high)), low: Math.min(...parts.map((c) => c.low)) };
    compared++;
    const rel = (f) => Math.abs(rebuilt[f] - h[f]) / Math.max(Math.abs(h[f]), 1e-12);
    /* High, low and close are unambiguous for any tick aggregation. The open is not: some feeds open a candle at the
       previous close, others at the first tick, so open differences are counted but never decide the status. */
    const worst = Math.max(rel('high'), rel('low'), rel('close'));
    if (rel('open') > rules.crossTfRelTol) openDifferences++;
    maxRelDiff = Math.max(maxRelDiff, worst);
    if (worst > rules.crossTfRelTol) { mismatched++; if (examples.length < 3) examples.push({ time: h.time, provider: { open: h.open, high: h.high, low: h.low, close: h.close }, rebuilt }); }
  }
  const status = compared < rules.crossTfMinBuckets ? 'TOO_FEW_COMPLETE_BUCKETS' : mismatched / compared > rules.crossTfDisagree ? 'TIMEFRAMES_DISAGREE' : 'CONSISTENT';
  return { compared, mismatched, openDifferences, fieldsJudged: ['high', 'low', 'close'], maxRelDiff: Number(maxRelDiff.toPrecision(3)), status, examples };
}
