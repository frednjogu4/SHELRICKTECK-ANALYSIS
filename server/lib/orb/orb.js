/* ================================================================
 * ORB — Opening Range Breakout engine, assembled.
 *
 * One call produces the complete PART A report for one instrument,
 * one timeframe and one opening-range duration:
 *
 *   session intelligence → opening range → breakout / false-breakout /
 *   retest analysis → range quality → daily bias → ORB verdict.
 *
 * ANALYSIS ONLY. Nothing in this file places, modifies or closes an
 * order; nothing imports the decision engine, the sniper or any
 * execution path. The verdict is a research classification.
 * ================================================================ */

import { computeOpeningRange, historicalOpeningRanges, ORB_DURATIONS, inferGranularitySec, ORB_ENGINE_VERSION } from './range.js';
import { analyzeBreakouts, BREAKOUT_ENGINE_VERSION } from './breakout.js';
import { assessRangeQuality, QUALITY_ENGINE_VERSION } from './quality.js';
import { computeDailyBias, BIAS_ENGINE_VERSION } from './bias.js';
import { resolveSessionWindows, sessionIntelligence, previousSessionWindows, currentSessionLabel } from './sessions.js';
import { atr as atrFn } from '../indicators.js';

export const ORB_REPORT_VERSION = 'orb-report-v1';
export { ORB_DURATIONS };

const round = (v, dp = 6) => (Number.isFinite(v) ? Number(v.toFixed(dp)) : null);

/** Previous UTC day's session windows, for previous-session high/low. */
function priorDaySessions(instrument, candles, anchorDayMs) {
  const prev = sessionIntelligence(candles, instrument, { dayUtcMs: anchorDayMs - 86400000, nowSec: Math.floor(anchorDayMs / 1000) });
  return previousSessionWindows(prev);
}

/**
 * @param {object} o
 * @param {string}  o.symbol
 * @param {object}  o.instrument  { s, c, d } from server/lib/symbols.js
 * @param {object[]} o.candles    closed candles of the analysis timeframe, ascending
 * @param {object[]} [o.daily]    closed daily candles (bias + PDH/PDL)
 * @param {object[]} [o.htf]      closed higher-timeframe candles (structure)
 * @param {number[]} [o.durations] subset of [5,15,30,60]
 * @param {string}  [o.sessionId]  'asian'|'london'|'newyork'; default = governing session
 * @param {object[]} [o.newsEvents]
 * @param {object}  [o.config]
 * @param {number}  [o.nowSec]
 * @param {number}  [o.untilIndex] walk-forward stop index (backtester)
 */
export function analyzeOrb(o) {
  const instrument = o.instrument || { s: o.symbol, c: o.category || 'forex' };
  const candles = (Array.isArray(o.candles) ? o.candles : []).filter((c) => c && Number.isFinite(c.time) && Number.isFinite(c.open) && Number.isFinite(c.high) && Number.isFinite(c.low) && Number.isFinite(c.close) && c.high >= c.low && c.high >= Math.max(c.open, c.close) && c.low <= Math.min(c.open, c.close));
  const nowSec = Number.isFinite(o.nowSec) ? o.nowSec : (candles.length ? candles[candles.length - 1].time : Math.floor(Date.now() / 1000));
  const durations = (Array.isArray(o.durations) && o.durations.length ? o.durations : [15]).filter((d) => ORB_DURATIONS.includes(Number(d)));
  const granularity = Number.isFinite(o.granularitySec) && o.granularitySec > 0 ? o.granularitySec : inferGranularitySec(candles);
  const untilIndex = Number.isFinite(o.untilIndex) ? Math.min(o.untilIndex, candles.length - 1) : candles.length - 1;
  const view = candles.slice(0, untilIndex + 1);

  const base = {
    engineVersion: ORB_REPORT_VERSION,
    engines: { range: ORB_ENGINE_VERSION, breakout: BREAKOUT_ENGINE_VERSION, quality: QUALITY_ENGINE_VERSION, bias: BIAS_ENGINE_VERSION, sessions: 'orb-sessions-v1' },
    symbol: o.symbol || instrument.s || null,
    category: instrument.c || null,
    granularitySec: granularity || null,
    analysisOnly: true,
    executionImplied: false,
    asOfSec: nowSec,
    asOfIso: new Date(nowSec * 1000).toISOString(),
    available: false,
    status: 'UNAVAILABLE',
    reason: null,
    session: null,
    ranges: [],
    quality: null,
    bias: null,
    /* Even when nothing can be measured the classification is reported:
       NO_CONFIRMED_SETUP is the honest label, never a null the UI has to guess at. */
    verdict: orbVerdict(null, null, null),
    evidence: []
  };

  if (view.length < 30) return Object.assign(base, { reason: 'insufficient_candles', evidence: ['Fewer than 30 closed candles supplied; no ORB read is made.'] });
  if (!granularity) return Object.assign(base, { reason: 'granularity_unknown' });

  /* ---------------- session intelligence ---------------- */
  const lastTime = view[view.length - 1].time * 1000;
  const resolved = resolveSessionWindows(instrument, lastTime);
  const sessionInfo = sessionIntelligence(view, instrument, {
    dayUtcMs: lastTime,
    nowSec,
    atr: atrFn(view.slice(-60), 14),
    prevWindows: priorDaySessions(instrument, view, lastTime)
  });
  const label = currentSessionLabel(instrument, nowSec);

  if (!sessionInfo.ok) {
    /* 24/7 products and undefined categories: honest unavailability. */
    return Object.assign(base, {
      reason: sessionInfo.reason,
      session: { available: false, reason: sessionInfo.reason, note: sessionInfo.note, current: label.label },
      evidence: [sessionInfo.note || 'No session definition for this instrument; an opening range is not computed.']
    });
  }

  /* choose the anchor session: explicit id, else the governing window */
  const wanted = o.sessionId ? sessionInfo.sessions.filter((s) => s.id === o.sessionId) : sessionInfo.sessions.filter((s) => s.governing !== false);
  const anchorSession = (wanted.length ? wanted : sessionInfo.sessions).filter((s) => s.ok !== false && Number.isFinite(s.openSec))[0];
  if (!anchorSession) {
    return Object.assign(base, {
      reason: 'no_resolved_session_window',
      session: { available: false, current: label.label, definition: sessionInfo.definition, note: sessionInfo.note, windows: sessionInfo.sessions },
      evidence: ['Session windows could not be resolved for this date in the configured IANA zones.']
    });
  }

  const atrNow = atrFn(view.slice(-60), 14);
  const ranges = [];
  for (const durationMinutes of durations) {
    const range = computeOpeningRange({
      candles: view,
      anchorSec: anchorSession.openSec,
      durationMinutes,
      granularitySec: granularity,
      nowSec,
      atr: atrNow,
      decimals: instrument.d,
      config: o.config && o.config.range
    });
    /* prior-day ranges for the quality comparison — never includes today */
    const historical = historicalOpeningRanges({
      candles: view.filter((c) => c.time < anchorSession.openSec),
      durationMinutes,
      decimals: instrument.d,
      granularitySec: granularity,
      days: (o.config && o.config.lookbackDays) || 20,
      anchorsFor: (d) => {
        const dayMs = anchorSession.openSec * 1000 - d * 86400000;
        const past = resolveSessionWindows(instrument, dayMs);
        const w = (past.windows || []).filter((x) => x.ok && x.id === anchorSession.id)[0];
        return w ? w.openSec : null;
      }
    });
    const breakouts = range.valid
      ? analyzeBreakouts({ candles: view, range, atr: atrNow, untilIndex: view.length - 1, config: o.config && o.config.breakout })
      : null;
    const quality = assessRangeQuality({
      candles: view,
      range: range.valid ? Object.assign({}, range, { widthAtr: range.widthAtr }) : range,
      historical,
      atr: atrNow,
      nowSec,
      config: o.config && o.config.quality
    });
    ranges.push({
      durationMinutes,
      range,
      breakouts,
      quality,
      historicalRanges: historical.slice(0, 25),
      sessionId: anchorSession.id,
      sessionLabel: anchorSession.label
    });
  }

  const bias = computeDailyBias({
    symbol: base.symbol,
    daily: o.daily,
    htf: o.htf,
    newsEvents: o.newsEvents,
    nowSec,
    config: o.config && o.config.bias
  });

  /* ---------------- ORB verdict (analysis-only classification) -------- */
  const best = ranges.slice().sort((a, b) => (b.range.bars || 0) - (a.range.bars || 0))[0];
  const verdict = Object.assign({}, orbVerdict(best, bias, best.quality), {
    historyNote: best.quality && best.quality.historySufficient === false
      ? 'Only ' + (best.quality.rangeWidthSamples || 0) + ' historical opening ranges available; the wide/narrow comparison is not statistically meaningful.'
      : null
  });

  const evidence = [];
  evidence.push(anchorSession.label + ' open resolved at ' + anchorSession.openIso + ' (' + anchorSession.tz + ' ' + anchorSession.localOpen + ' local' + (anchorSession.dstActive ? ', daylight saving active' : ', standard time') + ').');
  for (const r of ranges) {
    if (!r.range.valid) { evidence.push(r.durationMinutes + '-minute range: ' + r.range.status + ' — ' + (r.range.reason || 'unavailable') + '.'); continue; }
    evidence.push(r.durationMinutes + '-minute range ' + round(r.range.low) + ' \u2192 ' + round(r.range.high) + ' (mid ' + round(r.range.midpoint) + ', width ' + round(r.range.width) + ' = ' + r.range.widthPct + '% of price, ' + r.range.widthAtr + ' ATR).');
    if (r.breakouts && r.breakouts.counts.confirmed) {
      for (const b of r.breakouts.breakouts) evidence.push(b.evidence);
      if (r.breakouts.repeatedBreakouts && r.breakouts.repeatedBreakouts.length) {
        evidence.push(r.breakouts.repeatedBreakouts.length + ' repeated confirmed breakout(s) preserved as evidence (primary breakout unchanged): ' + r.breakouts.repeatedBreakouts.map((b) => b.evidence).join(' '));
      }
      for (const t of r.breakouts.retests) {
        const owner = r.breakouts.breakouts.find((b) => b.id === t.breakoutId);
        evidence.push('Retest of ' + (owner ? owner.direction : t.direction) + ' breakout: ' + t.outcome + ' \u2014 ' + t.evidence);
      }
    }
    if (r.breakouts && r.breakouts.wickBreaches.length) evidence.push(r.breakouts.wickBreaches.length + ' wick-only breach(es) recorded but NOT counted as breakouts.');
    if (r.breakouts && r.breakouts.falseBreakouts.length) evidence.push(r.breakouts.falseBreakouts.length + ' failed breakout(s): ' + r.breakouts.falseBreakouts.map((f) => f.evidence).join(' '));
    if (r.quality && !r.quality.reliable) evidence.push('Range quality: ' + (r.quality.reason || r.quality.classification) + ' — results from this range are marked unreliable.');
  }
  if (bias.status !== 'OK') evidence.push('Daily bias withheld: ' + bias.status + '.');
  else evidence.push('Daily bias ' + bias.bias + ' (net ' + bias.netScore + ', coverage ' + bias.coverage + '%).');
  if (bias.contradictoryEvidence.length) evidence.push('CONFLICT: ' + bias.contradictoryEvidence.join(' '));

  return Object.assign(base, {
    available: true,
    status: ranges.some((r) => r.range.valid) ? 'OK' : 'RANGE_UNAVAILABLE',
    reason: ranges.some((r) => r.range.valid) ? null : 'no_valid_opening_range',
    session: {
      available: true,
      current: label.label,
      anchor: anchorSession,
      windows: sessionInfo.sessions,
      definition: sessionInfo.definition,
      note: sessionInfo.note,
      dstNote: sessionInfo.sessions.filter((s) => s.ok !== false).map((s) => s.label + ' ' + s.localOpen + ' ' + s.tz + ' = ' + s.openIso + (s.dstActive ? ' [DST]' : ' [standard]')).join(' \u00b7 ')
    },
    ranges,
    bias,
    verdict,
    evidence
  });
}

/**
 * The ORB-only research classification. Deliberately separate from the
 * combined ORB+SMC label, and deliberately NOT a trade instruction.
 */
export function orbVerdict(entry, bias, quality) {
  if (!entry) return { classification: 'NO_CONFIRMED_SETUP', direction: null, reason: 'no_range_computed', reliable: false };
  const { range, breakouts, quality: q } = entry;
  const qualityView = q || quality;
  if (!range.valid) return { classification: 'NO_CONFIRMED_SETUP', direction: null, reason: range.reason || 'range_unavailable', reliable: false };
  if (qualityView && qualityView.reliable === false) {
    return { classification: 'NO_CONFIRMED_SETUP', direction: null, reason: 'range_data_unreliable', quality: qualityView.classification, flags: (qualityView.flags || []).map((f) => f.code), reliable: false };
  }
  /* a short history limits the COMPARISON, not the measurement — say so
     rather than silently presenting the classification as validated */
  const historyNote = qualityView && qualityView.historySufficient === false
    ? 'Only ' + (qualityView.rangeWidthSamples || 0) + ' historical ranges available; the wide/narrow comparison is not statistically meaningful.'
    : null;
  if (!breakouts || !breakouts.counts.confirmed) {
    const wick = breakouts ? breakouts.counts.wickOnly : 0;
    return {
      classification: wick ? 'ORB_FAILED_BREAKOUT' : 'NO_CONFIRMED_SETUP',
      direction: null,
      reason: wick ? 'wick_only_breaches_no_close_confirmation' : 'no_breakout_yet',
      wickBreaches: wick,
      reliable: true
    };
  }
  const b = breakouts.breakouts[breakouts.breakouts.length - 1];
  const failed = breakouts.falseBreakouts.filter((f) => f.side === (b.direction === 'BULLISH' ? 'UP' : 'DOWN'));
  const retest = breakouts.retests.find((r) => r.breakoutId === b.id);
  if (b.reentered || (retest && retest.outcome === 'RETEST_FAILED')) {
    return { classification: 'ORB_FAILED_BREAKOUT', direction: b.direction, breakoutId: b.id, reason: 'breakout_closed_back_inside_range', retest: retest ? retest.outcome : 'NO_RETEST_OBSERVED', failedBreakouts: failed.length, reliable: true };
  }
  if (retest && retest.outcome === 'RETEST_ACCEPTED') {
    return { classification: 'ORB_RETEST', direction: b.direction, breakoutId: b.id, retest: retest.outcome, reason: 'broken_boundary_retested_and_accepted', reliable: true };
  }
  return {
    classification: 'ORB_BREAKOUT',
    direction: b.direction,
    breakoutId: b.id,
    reason: retest && retest.outcome === 'NO_RETEST_OBSERVED' ? 'confirmed_close_beyond_range_no_retest_yet' : 'confirmed_close_beyond_range',
    retest: retest ? retest.outcome : 'NO_RETEST_OBSERVED',
    failedBreakouts: failed.length,
    reliable: true
  };
}

/** Compact row for the ORB Intelligence panel / scanner tables. */
export function orbSummaryRow(report) {
  if (!report || !report.available) {
    return {
      symbol: report && report.symbol || null,
      available: false,
      status: (report && report.reason) || 'UNAVAILABLE',
      session: (report && report.session && report.session.current) || 'N/A'
    };
  }
  const primary = report.ranges[0];
  return {
    symbol: report.symbol,
    available: true,
    status: report.status,
    session: report.session.current,
    durationMinutes: primary && primary.durationMinutes,
    orh: primary && primary.range.high,
    orl: primary && primary.range.low,
    mid: primary && primary.range.midpoint,
    width: primary && primary.range.width,
    widthPct: primary && primary.range.widthPct,
    widthAtr: primary && primary.range.widthAtr,
    breakout: primary && primary.breakouts ? {
      direction: primary.breakouts.currentBias,
      confirmed: primary.breakouts.counts.confirmed,
      wickOnly: primary.breakouts.counts.wickOnly,
      failed: primary.breakouts.counts.failed
    } : null,
    retest: primary && primary.breakouts && primary.breakouts.retests[0] ? primary.breakouts.retests[0].outcome : 'NO_RETEST_OBSERVED',
    dailyBias: report.bias.bias,
    biasCoverage: report.bias.coverage,
    volatility: primary && primary.quality ? primary.quality.classification : 'UNKNOWN',
    volatilityState: primary && primary.quality ? primary.quality.volatilityState : 'UNKNOWN',
    reliable: primary && primary.quality ? primary.quality.reliable : false,
    classification: report.verdict.classification,
    direction: report.verdict.direction
  };
}
