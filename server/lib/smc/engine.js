/* ================================================================
 * SMC / ICT — Liquidity Sweep + Displacement + BOS + FVG engine.
 *
 * Assembles the sequence documented in sequence.js for one instrument,
 * one timeframe, in one direction at a time. A BUY read and a SELL
 * read are produced independently and both are returned; the engine
 * never forces them to agree, and never averages them into a single
 * "signal".
 *
 * ANALYSIS ONLY. No order path imports this file.
 * ================================================================ */

import { atr as atrFn, ema as emaFn, rsi as rsiFn, macd as macdFn } from '../indicators.js';
import { buildLiquidityMap, sweepEvents, swingPoints } from './liquidity.js';
import { detectDisplacement } from './displacement.js';
import { detectBos } from './structure.js';
import { detectFairValueGaps, mitigationState } from './fvg.js';
import { buildTradePlan } from './plan.js';
import { validateSequence, SEQUENCE_ENGINE_VERSION } from './sequence.js';
import { setupId, timeframeLabel } from './setupId.js';

export const SMC_ENGINE_VERSION = 'smc-flow-v1';

export const SMC_DEFAULTS = Object.freeze({
  maxSweepAgeBars: 60,
  fvgMinSizeAtr: 0.1,
  plan: { minRR: 2, validityMinutes: 240 },
  tickSize: null,
  decimals: 5
});

const round = (v, dp) => (Number.isFinite(v) ? Number(v.toFixed(dp == null ? 6 : dp)) : null);

/**
 * @param {object} o
 * @param {string}   o.symbol
 * @param {object[]} o.candles      closed candles of the analysis timeframe
 * @param {number}   [o.granularitySec]
 * @param {object[]} [o.daily]      closed daily candles (PDH/PDL/PWH/PWL)
 * @param {object[]} [o.sessionWindows] resolved windows from sessions.js
 * @param {object}   [o.openingRange] to include ORH/ORL in the liquidity map
 * @param {number}   [o.untilIndex] walk-forward stop index
 * @param {object}   [o.account]    { balance, currency }
 * @param {object}   [o.platformRisk]
 * @param {object}   [o.config]
 * @param {object[]} [o.newsEvents]
 */
export function analyzeSmcFlow(o) {
  const cfg = Object.assign({}, SMC_DEFAULTS, o.config || {});
  const candles = (Array.isArray(o.candles) ? o.candles : []).filter((c) => c && [c.time, c.open, c.high, c.low, c.close].every(Number.isFinite) && c.high >= c.low);
  const until = Number.isFinite(o.untilIndex) ? Math.min(o.untilIndex, candles.length - 1) : candles.length - 1;
  const view = candles.slice(0, until + 1);
  const granularity = Number.isFinite(o.granularitySec) ? o.granularitySec : inferSpacing(view);
  const tf = timeframeLabel(granularity);

  const unavailable = (reason, detail) => ({
    engineVersion: SMC_ENGINE_VERSION, symbol: o.symbol || null, timeframe: tf,
    available: false, reason, detail, analysisOnly: true, executionImplied: false,
    setups: [], asOfSec: view.length ? view[view.length - 1].time : null
  });

  if (view.length < 40) return unavailable('insufficient_candles', 'The SMC sequence needs at least 40 closed candles; ' + view.length + ' supplied.');
  const atrV = atrFn(view.slice(-60), 14);
  if (!(atrV > 0)) return unavailable('atr_unavailable', 'ATR could not be computed on the supplied series.');

  /* ---------------- liquidity map + sweeps ---------------- */
  const map = buildLiquidityMap({
    candles: view, daily: o.daily, sessionWindows: o.sessionWindows,
    asianWindow: (o.sessionWindows || []).find((w) => w.id === 'asian' && w.ok !== false),
    openingRange: o.openingRange, atr: atrV, nowSec: view[until].time,
    config: cfg.liquidity
  });
  /* Scale sanity. A level more than 25 % away from the traded price cannot
     belong to this instrument (a mismatched daily series, a different quote
     currency, a bad merge), and a daily series that does not sit on the same
     price scale as the intraday series is not context at all. Those levels are
     excluded and the exclusion is reported — never silently used to build
     stops and targets that would be pure noise. */
  const ref = view[until].close;
  const dailyRef = Array.isArray(o.daily) && o.daily.length ? o.daily[o.daily.length - 1] : null;
  if (dailyRef && Number.isFinite(dailyRef.close) && ref > 0 && Math.abs(dailyRef.close - ref) / ref > 0.02) {
    map.dailyScaleMismatch = { dailyClose: round(dailyRef.close, cfg.decimals), intradayClose: round(ref, cfg.decimals) };
    map.levels = map.levels.filter((l) => l.source !== 'daily');
  } else {
    map.dailyScaleMismatch = null;
  }
  const inScale = map.levels.filter((l) => Number.isFinite(l.price) && ref > 0 && Math.abs(l.price - ref) / ref <= 0.25);
  map.outOfScaleExcluded = map.levels.length - inScale.length;
  map.levels = inScale;
  map.counts = inScale.reduce((acc, l) => { acc[l.status] = (acc[l.status] || 0) + 1; return acc; }, { UNTAKEN: 0, SWEPT: 0, TAKEN: 0, PENDING: 0 });
  const sweeps = sweepEvents(map, view, { maxAgeBars: cfg.maxSweepAgeBars, untilIndex: until });
  const swings = swingPoints(view, (cfg.liquidity && cfg.liquidity.swingSpan) || 2);

  /* ---------------- per-direction evaluation ---------------- */
  const setups = [];
  for (const direction of ['BUY', 'SELL']) {
    const bull = direction === 'BUY';
    /* the most recent qualifying sweep for this direction */
    const sweep = sweeps.find((s) => s.direction === direction);
    /* opposing-liquidity pool for TP3 = untouched levels beyond the entry */
    const opposing = map.levels.filter((l) => l.side === (bull ? 'BUY_SIDE' : 'SELL_SIDE'));

    const displacement = sweep ? detectDisplacement({
      candles: view, fromIndex: sweep.sweepCandleIndex + 1, direction, untilIndex: until, atr: atrV, config: cfg.displacement
    }) : null;

    const bos = sweep ? detectBos({
      candles: view, direction, fromIndex: sweep.sweepCandleIndex + 1, untilIndex: until,
      swings, sweepTime: sweep.timestamp, atr: atrV,
      displacementConfirmed: !!(displacement && displacement.detected),
      config: cfg.bos
    }) : null;

    let fvgOut = null, gap = null;
    if (sweep && displacement && displacement.detected && bos && bos.confirmed) {
      fvgOut = detectFairValueGaps({
        candles: view, leg: displacement.leg, direction, afterTime: sweep.timestamp,
        bosTime: bos.bosCandleTime, untilIndex: until, atr: atrV,
        config: Object.assign({ tickSize: cfg.tickSize }, cfg.fvg, { minSizeAtr: cfg.fvgMinSizeAtr })
      });
      gap = fvgOut && fvgOut.gaps.length ? fvgOut.gaps[0] : null;
    }
    if (gap) {
      const formedIdx = view.findIndex((c) => c.time === gap.formedAt);
      const state = mitigationState(gap, view, { fromIndex: formedIdx >= 0 ? formedIdx + 1 : 0, toIndex: until });
      gap = Object.assign({}, gap, { status: state.status, filledPct: state.filledPct, firstTouchTime: state.touched, fullyMitigatedAt: state.invalidatedAt, retracedToMidpoint: state.reachedMidpointAt != null });
    }

    const lastPrice = view[until] ? view[until].close : null;
    const plan = gap ? buildTradePlan({
      direction, gap,
      sweepExtreme: bull ? Math.min(sweep.sweepExtreme, view[sweep.sweepCandleIndex].low) : Math.max(sweep.sweepExtreme, view[sweep.sweepCandleIndex].high),
      sweepLevel: sweep.sweptPrice,
      atr: atrV, tickSize: cfg.tickSize,
      opposingLiquidity: opposing.filter((l) => (bull ? l.price > gap.midpoint : l.price < gap.midpoint)),
      lastPrice, nowSec: view[until].time,
      account: o.account, platformRisk: o.platformRisk,
      config: cfg.plan
    }) : null;

    /* invalidation: the swept extreme is lost before entry */
    let invalidations = null;
    if (sweep && plan && !plan.rejected) {
      const from = (bos && bos.bosCandleTime ? view.findIndex((c) => c.time >= bos.bosCandleTime) : sweep.sweepCandleIndex) + 1;
      for (let i = from; i <= until; i++) {
        const c = view[i];
        if (bull && c.close < plan.stop) { invalidations = { sweepLost: 'A closed candle at ' + round(c.close, cfg.decimals) + ' finished below the planned stop ' + plan.stop + ' on ' + new Date(c.time * 1000).toISOString().slice(0, 16) + 'Z: the swept low is lost.' }; break; }
        if (!bull && c.close > plan.stop) { invalidations = { sweepLost: 'A closed candle at ' + round(c.close, cfg.decimals) + ' finished above the planned stop ' + plan.stop + ' on ' + new Date(c.time * 1000).toISOString().slice(0, 16) + 'Z: the swept high is lost.' }; break; }
      }
      if (bos && bos.confirmed) {
        for (let i = (bos.bosCandleIndex || 0) + 1; i <= until; i++) {
          const c = view[i];
          if (bull && c.close < bos.level) { invalidations = Object.assign(invalidations || {}, { bosReversed: 'Price closed back below the broken structure level ' + bos.level + ' at ' + round(c.close, cfg.decimals) + '.' }); break; }
          if (!bull && c.close > bos.level) { invalidations = Object.assign(invalidations || {}, { bosReversed: 'Price closed back above the broken structure level ' + bos.level + ' at ' + round(c.close, cfg.decimals) + '.' }); break; }
        }
      }
    }

    const sequence = validateSequence({
      direction, sweep, displacement, bos, fvg: gap ? { gap } : null, plan,
      nowSec: view[until].time, invalidations,
      rawEvents: sweeps.filter((s) => s.direction !== direction).map((s) => ({ kind: 'OPPOSING_SWEEP', time: s.timestamp }))
    });

    /* Only surface a setup when there is at least a sweep to talk about;
       otherwise the direction is simply "nothing observed". */
    if (!sweep && !bos && !gap) continue;

    const identity = setupId({
      symbol: o.symbol, timeframe: tf, family: 'SMC', engineVersion: SMC_ENGINE_VERSION,
      anchor: { sweepTime: sweep ? sweep.timestamp : null, displacementEnd: displacement && displacement.leg ? displacement.leg.endTime : null, bosTime: bos ? bos.bosCandleTime : null, fvgTime: gap ? gap.formedAt : null },
      version: 1
    });

    setups.push({
      setupId: identity.id,
      fingerprint: identity.fingerprint,
      idempotencyKey: identity.idempotencyKey,
      version: identity.version,
      engineVersion: SMC_ENGINE_VERSION,
      symbol: o.symbol || null,
      timeframe: tf,
      direction,
      status: sequence.status,
      confirmed: sequence.confirmedEntry,
      createdSec: sweep ? sweep.timestamp : view[until].time,
      createdIso: new Date((sweep ? sweep.timestamp : view[until].time) * 1000).toISOString(),
      liquidity: sweep ? {
        type: sweep.liquidityType, label: sweep.liquidityLabel, scope: sweep.liquidityScope, side: sweep.side,
        sweptPrice: sweep.sweptPrice, sweepExtreme: sweep.sweepExtreme, sweepClose: sweep.sweepClose,
        penetration: sweep.penetration, penetrationAtr: sweep.penetrationAtr,
        timestamp: sweep.timestamp, iso: new Date(sweep.timestamp * 1000).toISOString(),
        evidence: sweep.evidence
      } : null,
      displacement: displacement ? { detected: displacement.detected, leg: displacement.leg, metrics: displacement.metrics, evidence: displacement.evidence } : null,
      bos: bos ? { confirmed: bos.confirmed, level: bos.level, swingTime: bos.swingTime, timestamp: bos.bosCandleTime, close: bos.close, breakDistanceAtr: bos.breakDistanceAtr, evidence: bos.evidence } : null,
      fvg: gap ? {
        id: gap.id, lower: gap.lower, upper: gap.upper, midpoint: gap.midpoint, size: gap.size, sizeAtr: gap.sizeAtr,
        status: gap.status, filledPct: gap.filledPct, formedAt: gap.formedAt, evidence: gap.evidence,
        rejected: fvgOut ? fvgOut.rejected : []
      } : null,
      plan,
      sequence,
      indicators: {
        atr: round(atrV, cfg.decimals),
        ema50: round(emaFn(view.map((c) => c.close), 50), cfg.decimals),
        ema200: round(emaFn(view.map((c) => c.close), 200), cfg.decimals),
        rsi14: rsiFn(view.map((c) => c.close), 14) === null ? null : round(rsiFn(view.map((c) => c.close), 14), 2),
        macdHistogram: macdFn(view.map((c) => c.close)) ? round(macdFn(view.map((c) => c.close)).histogram, cfg.decimals) : null
      }
    });
  }

  return {
    engineVersion: SMC_ENGINE_VERSION,
    symbol: o.symbol || null,
    timeframe: tf,
    granularitySec: granularity,
    available: true,
    analysisOnly: true,
    executionImplied: false,
    asOfSec: view.length ? view[until].time : null,
    asOfIso: view.length ? new Date(view[until].time * 1000).toISOString() : null,
    atr: round(atrV, cfg.decimals),
    liquidityMap: map,
    sweeps,
    setups,
    note: 'Liquidity levels are reference prices, not observed resting orders — this platform has no order-book feed. A sweep alone is never a confirmed reversal.'
  };
}

function inferSpacing(candles) {
  if (!Array.isArray(candles) || candles.length < 2) return null;
  const gaps = [];
  for (let i = 1; i < candles.length; i++) { const g = candles[i].time - candles[i - 1].time; if (g > 0) gaps.push(g); }
  if (!gaps.length) return null;
  gaps.sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)];
}

/** Quick confidence estimate from the evidence actually satisfied. */
export function sequenceConfidence(sequence) {
  if (!sequence) return null;
  const done = sequence.stages.filter((s) => s.satisfied && s.mandatory).length;
  const base = Math.round((done / 6) * 100);
  if (sequence.status === 'INVALIDATED' || sequence.status === 'EXPIRED') return Math.min(base, 30);
  return base;
}
