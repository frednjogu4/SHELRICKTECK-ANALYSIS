/* ================================================================
 * SMC / ICT playbooks — the chart setups, as deterministic,
 * closed-candle classifiers (ANALYSIS ONLY).
 *
 *   1. structure-anchored-levels  SL below the last higher low (BUY) /
 *      above the last lower high (SELL); TP at the previous higher high
 *      (BUY) / lower low (SELL) where liquidity sits. Entry either above
 *      the zone breakout (BOS close) or on the demand/supply pullback.
 *   2. mtf-ladder                 Daily/4H direction → 1H liquidity →
 *      15M BOS/CHoCH → 5M entry zone. Aligned only when every layer agrees.
 *   3. cup-and-handle             Rounded accumulation base under a
 *      neckline, with a contracting handle. Option A (breakout + held
 *      retest) and Option B (rejection + handle breakdown) are reported
 *      side by side; neither is predicted in advance.
 *   4. ema-crossover-smc          9/21 EMA crossover confirmed by a
 *      liquidity sweep into supply/demand, an MSS/BOS shift and an
 *      FVG / dynamic-EMA retest entry. SL beyond the sweep extreme.
 *   5. ict-ote-reversal           Trend expansion → buy/sell-side sweep
 *      (fake-out) → MSS → FVG → Optimal Trade Entry (61.8–79 % fib
 *      retrace of the displacement leg). Invalidation beyond the sweep.
 *   6. macd-crossover-model       MACD (12,26,9) crossover + expanding
 *      histogram, paired with price structure (support anchor below,
 *      prior swing-high/low resistance target beyond the entry).
 *   7. multiple-confluences       Minimum-3-confluence stack: trendline
 *      third touch, support/demand zone, BOS/MSS structure, FVG, and an
 *      engulfing confirmation candle as the trigger.
 *   8. fvg-execution-model        Identify structure → confirm BOS/CHoCH
 *      → strong displacement → FVG → retracement into the zone → lower
 *      timeframe MSS → entry from the FVG zone (50 % midpoint).
 *
 * Rules shared by every playbook:
 *   • Closed candles only; swings must be confirmed before they can be
 *     broken or swept (no look-ahead).
 *   • A stage is satisfied only after every earlier stage, in order.
 *     Out-of-order events are evidence, never progress.
 *   • SL/TP are anchored to structure (swings, sweep extremes, measured
 *     moves) — never to an arbitrary pip count. When the structure level
 *     needed does not exist, the level is null, not invented.
 *   • Reward-to-risk is computed from the actual levels; a setup whose
 *     RR is below the floor is reported REJECTED_RR, never adjusted.
 *   • Nothing here places, sizes or implies an order. Levels are
 *     reference prices for study.
 * ================================================================ */

import { atr as atrFn, emaSeries as emaSeriesFn } from '../indicators.js';
import { swingPoints } from './liquidity.js';
import { detectDisplacement } from './displacement.js';
import { confirmedPivots, swingStructure, structureBreaks, liquiditySweeps, fairValueGaps } from '../intel/pricestructure.js';

export const PLAYBOOK_ENGINE_VERSION = 'smc-playbooks-v3';

export const PLAYBOOK_DEFAULTS = Object.freeze({
  swingSpan: 2,
  stopBufferAtr: 0.1,       /* room beyond the structural stop anchor */
  minRR: 2,                 /* reject (never re-anchor) below 1:2 */
  oteFibLow: 0.618,         /* Optimal Trade Entry retracement band */
  oteFibHigh: 0.79,
  emaFast: 9,
  emaSlow: 21,
  emaCrossLookbackBars: 60,
  cupLookbackBars: 220,
  mtfBreakLookbackBars: 30,
  macdFast: 12, macdSlow: 26, macdSignal: 9,
  macdCrossLookbackBars: 20,
  minConfluences: 3,
  confluenceLookbackBars: 180,
  trendlineRecencyBars: 20,
  fvgDisplacementWindowBars: 8
});

const round = (v, dp = 6) => (Number.isFinite(v) ? Number(v.toFixed(dp)) : null);
const iso = (t) => (Number.isFinite(t) ? new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ') + 'Z' : null);
const stage = (key, label, satisfied, at, evidence) => ({
  key, label, satisfied: satisfied === true, at: Number.isFinite(at) ? at : null, iso: iso(at), evidence: evidence || null
});
const rrOf = (entry, stop, target) => {
  if (![entry, stop, target].every(Number.isFinite)) return null;
  const risk = Math.abs(entry - stop), reward = Math.abs(target - entry);
  return risk > 0 ? round(reward / risk, 2) : null;
};

/* Direction transform: q = s·p turns a SELL setup into the same shape as
 * the BUY setup written once. Levels map back with p = q / s. */
function flipSeries(candles, s) {
  if (s > 0) return candles;
  return candles.map((c) => ({ time: c.time, open: -c.open, high: -c.low, low: -c.high, close: -c.close, volume: c.volume }));
}
const unflip = (q, s) => (Number.isFinite(q) ? round(s > 0 ? q : -q) : null);
const unflipZone = (lo, hi, s) => (s > 0 ? { low: round(lo), high: round(hi) } : { low: round(-hi), high: round(-lo) });

export function cleanSeries(raw) {
  const candles = (Array.isArray(raw) ? raw : []).filter((c) => c && ['time', 'open', 'high', 'low', 'close'].every((k) => Number.isFinite(Number(c[k]))) && Number(c.high) >= Number(c.low));
  const clean = candles.map((c) => ({ time: Number(c.time), open: Number(c.open), high: Number(c.high), low: Number(c.low), close: Number(c.close), volume: Number.isFinite(Number(c.volume)) ? Number(c.volume) : null }));
  let ordered = true;
  for (let i = 1; i < clean.length; i++) if (clean[i].time <= clean[i - 1].time) { ordered = false; break; }
  return { candles: clean, ordered };
}

function cfgOf(o) { return Object.assign({}, PLAYBOOK_DEFAULTS, (o && o.config) || {}); }
function bufferOf(tr, o, cfg) {
  const a = atrFn(tr.slice(-60), 14);
  const tick = Number.isFinite(o.tickSize) && o.tickSize > 0 ? o.tickSize : null;
  return Math.max(cfg.stopBufferAtr * (a || 0), tick ? 2 * tick : 0, tick || 0);
}
function atrOf(tr, o) {
  const a = atrFn(tr.slice(-60), 14);
  return Number.isFinite(a) && a > 0 ? a : (Number.isFinite(o.atr) && o.atr > 0 ? o.atr : null);
}
/** Full-length aligned EMA series (nulls before the seed bar). */
export function alignedEma(closes, period) {
  const out = new Array(closes.length).fill(null);
  if (closes.length < period) return out;
  let prev = closes.slice(0, period).reduce((x, y) => x + y, 0) / period;
  out[period - 1] = prev;
  const k = 2 / (period + 1);
  for (let i = period; i < closes.length; i++) { prev = closes[i] * k + prev * (1 - k); out[i] = prev; }
  return out;
}
/** Bullish three-candle FVGs in [fromIdx, toIdx] on a (possibly flipped) series, with mitigation state. */
function bullishFvgs(tr, fromIdx, toIdx, a, minAtrFrac = 0.05) {
  const out = [];
  const min = a ? minAtrFrac * a : 0;
  for (let i = Math.max(2, fromIdx + 2); i <= Math.min(toIdx, tr.length - 1); i++) {
    const c1 = tr[i - 2], c3 = tr[i];
    if (!(c3.low > c1.high) || c3.low - c1.high < min) continue;
    let deepest = Infinity, touchedAt = null, filledAt = null;
    for (let j = i + 1; j < tr.length; j++) {
      if (tr[j].low <= c3.low) { touchedAt = touchedAt ?? tr[j].time; deepest = Math.min(deepest, tr[j].low); if (tr[j].low <= c1.high) { filledAt = tr[j].time; break; } }
    }
    const size = c3.low - c1.high;
    out.push({
      index: i, formedAt: c3.time, lower: c1.high, upper: c3.low, midpoint: (c1.high + c3.low) / 2,
      size, status: filledAt !== null ? 'FULLY_MITIGATED' : touchedAt !== null ? 'PARTIALLY_MITIGATED' : 'UNMITIGATED',
      filledPct: Number.isFinite(deepest) ? round(Math.max(0, Math.min(100, (c3.low - deepest) / size * 100)), 1) : 0,
      firstTouchTime: touchedAt, fullyMitigatedAt: filledAt,
      retracedToMidpoint: Number.isFinite(deepest) ? deepest <= (c1.high + c3.low) / 2 : false
    });
  }
  return out;
}
const lastBefore = (list, idx) => { const f = list.filter((x) => x.index < idx); return f.length ? f[f.length - 1] : null; };
const confirmedIdx = (tr, swing) => { const i = tr.findIndex((c) => c.time >= swing.confirmedAt); return i < 0 ? tr.length - 1 : i; };

/* ================================================================
 * 1 · Structure-anchored SL/TP (chart 1, mirrored for SELL)
 * ================================================================ */
export function analyzeStructureLevels(o = {}) {
  const cfg = cfgOf(o);
  const s = o.direction === 'SELL' ? -1 : 1;
  const { candles, ordered } = cleanSeries(o.candles);
  const tr = flipSeries(candles, s);
  const base = { engineVersion: PLAYBOOK_ENGINE_VERSION, playbook: 'structure-anchored-levels', direction: s > 0 ? 'BUY' : 'SELL', analysisOnly: true, executionImplied: false, timeframe: o.timeframe || null };
  if (!ordered) return { ...base, status: 'UNAVAILABLE', stages: [], levels: null, evidence: ['Candle times are not strictly increasing; no read is made.'] };
  if (tr.length < 40) return { ...base, status: 'UNAVAILABLE', stages: [], levels: null, evidence: [`Needs at least 40 closed candles; ${tr.length} supplied.`] };

  const a = atrOf(tr, o), buf = bufferOf(tr, o, cfg);
  const swings = swingPoints(tr, cfg.swingSpan);
  const highs = swings.filter((w) => w.kind === 'HIGH'), lows = swings.filter((w) => w.kind === 'LOW');
  const n = tr.length, last = tr[n - 1];
  const anchorWord = s > 0 ? 'higher low' : 'lower high';
  const targetWord = s > 0 ? 'higher high' : 'lower low';

  /* MSS: after a lower low (BUY transform), a close above the last swing
   * high that formed before that lower low was confirmed. Keep the most
   * recent complete chain. */
  let chain = null;
  for (let li = 1; li < lows.length; li++) {
    const ll = lows[li], prevLow = lows[li - 1];
    if (!(ll.price < prevLow.price)) continue;
    const internalHigh = lastBefore(highs, ll.index);
    if (!internalHigh) continue;
    const from = Math.max(confirmedIdx(tr, ll), ll.index + 1);
    for (let j = from; j < n; j++) {
      if (tr[j].close > internalHigh.price) {
        chain = { ll, prevLow, internalHigh, mssIndex: j };
        break;
      }
    }
  }
  if (!chain) {
    return {
      ...base, status: 'NONE', levels: null,
      stages: [stage('MSS', `Market Structure Shift (${s > 0 ? 'close above' : 'close below'} the internal swing after a ${s > 0 ? 'lower low' : 'higher high'})`, false, null, 'No MSS close through a confirmed internal swing after a structure low/high yet.')],
      evidence: [`Chart-1 sequence has not started: no MSS after ${s > 0 ? 'a lower low' : 'a higher high'} on closed candles.`],
      nextRequiredCondition: 'Wait for the MSS close; no levels are offered before it.'
    };
  }
  const { ll, internalHigh, mssIndex } = chain;

  /* HL after the MSS, higher than the swept low. */
  const hl = [...lows].reverse().find((w) => w.index > mssIndex && w.price > ll.price && confirmedIdx(tr, w) < n) || null;
  /* BOS: first close after the HL rally above the last swing high formed
   * after the MSS and confirmed before the break bar. */
  let bos = null;
  if (hl) {
    for (let j = Math.max(mssIndex + 1, hl.index); j < n; j++) {
      const target = [...highs].reverse().find((w) => w.index > mssIndex && w.confirmedAt <= tr[j].time);
      if (target && tr[j].close > target.price) { bos = { index: j, level: target.price, swing: target }; break; }
    }
  }
  /* TP anchor: the highest swing high before the structure low — the
   * "last highest high" liquidity pool of chart 1. */
  const priorHighs = highs.filter((w) => w.index < ll.index);
  const hhPrice = priorHighs.length ? Math.max(...priorHighs.map((w) => w.price)) : null;
  /* Earliest live gap in the MSS displacement leg (from the candle before
   * the MSS, so the gap the MSS bar itself creates is included). */
  const gaps = bullishFvgs(tr, mssIndex - 1, Math.min(n - 1, (bos ? bos.index : n - 1) + 3), a);
  const liveGap = gaps.find((g) => g.status !== 'FULLY_MITIGATED') || null;
  const demandHigh = hl ? tr[hl.index].high : null;

  const stages = [
    stage('MSS', 'Market Structure Shift with FVG/support reaction', true, tr[mssIndex].time,
      `Close ${round(tr[mssIndex].close)} broke the internal swing ${s > 0 ? 'high' : 'low'} ${unflip(internalHigh.price, s)} after the ${s > 0 ? 'lower low' : 'higher high'} ${unflip(ll.price, s)}.`),
    stage('HL', `Last ${anchorWord} formed after the MSS`, !!hl, hl ? tr[hl.index].time : null,
      hl ? `${s > 0 ? 'Higher low' : 'Lower high'} at ${unflip(hl.price, s)} — the stop anchor.` : 'No confirmed higher low yet; the stop has no anchor.'),
    stage('BOS', 'Break of structure (BOS) breaking the zone', !!bos, bos ? tr[bos.index].time : null,
      bos ? `Close ${round(tr[bos.index].close)} above the zone swing ${unflip(bos.level, s)}.` : 'Waiting for a BOS close above the post-MSS swing.'),
    stage('FVG_OR_ZONE', 'Bullish FVG or demand zone for the pullback entry', !!(liveGap || hl), liveGap ? liveGap.formedAt : (hl ? tr[hl.index].time : null),
      liveGap ? `Bullish FVG ${unflip(liveGap.lower, s)}–${unflip(liveGap.upper, s)} (${liveGap.status.toLowerCase().replace(/_/g, ' ')}).`
        : hl ? `Demand zone from the ${anchorWord} candle (top ${unflip(demandHigh, s)}); no qualifying FVG.` : 'No FVG or zone yet.')
  ];

  const evidence = [];
  if (!hl || !bos || hhPrice === null) {
    return {
      ...base, status: 'FORMING', stages, levels: null, asOfSec: last.time, asOfIso: iso(last.time),
      evidence: [bos ? 'BOS printed; the plan needs the last ' + anchorWord + ' and the prior ' + targetWord + ' liquidity target.' : 'MSS printed; wait for the ' + anchorWord + ' and BOS before any level is drawn.'],
      nextRequiredCondition: !hl ? `Wait for a confirmed ${anchorWord}.` : !bos ? 'Wait for the BOS close.' : `No prior ${targetWord} exists in the supplied history to anchor TP.`
    };
  }

  const stopQ = hl.price - buf;
  const pullbackQ = liveGap ? liveGap.midpoint : demandHigh;
  const breakoutQ = bos.level;
  const tpQ = hhPrice;
  const levels = {
    entryPullback: unflip(pullbackQ, s),
    entryPullbackBasis: liveGap ? '50% FVG midpoint of the post-MSS gap' : `Top of the demand zone (the ${anchorWord} candle)`,
    entryBreakout: unflip(breakoutQ, s),
    entryBreakoutBasis: 'BOS close level — entry above the zone breakout',
    stop: unflip(stopQ, s),
    stopBasis: `Below the last ${anchorWord} ${unflip(hl.price, s)} by ${round(buf)} (structure buffer) — loss of it invalidates the leg`,
    takeProfit: unflip(tpQ, s),
    takeProfitBasis: `Previous ${targetWord} ${unflip(tpQ, s)} where buy/sell-side liquidity sits`,
    fvg: liveGap ? { lower: unflip(liveGap.lower, s), upper: unflip(liveGap.upper, s), midpoint: unflip(liveGap.midpoint, s), status: liveGap.status, formedAt: liveGap.formedAt } : null,
    demandZone: { low: unflip(hl.price, s), high: unflip(demandHigh, s) },
    riskPerUnit: round(Math.abs(pullbackQ - stopQ)),
    rewardToRiskPullback: rrOf(pullbackQ, stopQ, tpQ),
    rewardToRiskBreakout: rrOf(breakoutQ, stopQ, tpQ),
    minRewardToRisk: cfg.minRR,
    buffer: round(buf), atr: a ? round(a) : null
  };
  const rrPull = levels.rewardToRiskPullback;
  if (!(stopQ < pullbackQ && pullbackQ < tpQ)) {
    return { ...base, status: 'REJECTED_GEOMETRY', stages, levels, asOfSec: last.time, asOfIso: iso(last.time), evidence: ['Structural anchors exist but do not bracket the entry in order; no plan is confirmed.'], nextRequiredCondition: 'Wait for a fresh leg whose anchors bracket the entry.' };
  }
  if (last.close < stopQ) {
    return { ...base, status: 'INVALIDATED', stages, levels, asOfSec: last.time, asOfIso: iso(last.time), evidence: [`Price closed at ${round(last.close)} through the ${anchorWord} anchor ${unflip(stopQ, s)}; the bullish leg is invalidated.`], nextRequiredCondition: null };
  }
  if (rrPull === null || rrPull < cfg.minRR) {
    return { ...base, status: 'REJECTED_RR', stages, levels, asOfSec: last.time, asOfIso: iso(last.time), evidence: [`Structural RR to the prior ${targetWord} is 1:${rrPull ?? 'n/a'}, below the 1:${cfg.minRR} floor. The stop is not moved to make the maths work.`], nextRequiredCondition: 'No trade plan: RR below floor.' };
  }
  const inZone = last.low <= pullbackQ && last.close >= pullbackQ;
  return {
    ...base, status: 'CONFIRMED', stages, levels, asOfSec: last.time, asOfIso: iso(last.time),
    priceState: inZone ? 'AT_PULLBACK_ENTRY' : last.close > pullbackQ ? 'ABOVE_PULLBACK_ENTRY' : 'BELOW_PULLBACK_ENTRY',
    evidence: [
      `SL anchored under the last ${anchorWord}; TP anchored at the previous ${targetWord}. No arbitrary pip distance is used.`,
      `Pullback entry ${levels.entryPullback} (RR 1:${rrPull}); breakout entry ${levels.entryBreakout} (RR 1:${levels.rewardToRiskBreakout}).`
    ],
    nextRequiredCondition: inZone ? null : 'Wait for a closed candle into the pullback zone, or a BOS-close breakout entry.'
  };
}

/* ================================================================
 * 5 · ICT reversal → OTE (chart 5; mirrored)
 * ================================================================ */
function ictReversalUp(o = {}) {
  const cfg = cfgOf(o);
  const { candles, ordered } = cleanSeries(o.candles);
  const tr = candles;
  const base = { engineVersion: PLAYBOOK_ENGINE_VERSION, playbook: 'ict-ote-reversal', direction: 'BUY', analysisOnly: true, executionImplied: false, timeframe: o.timeframe || null };
  if (!ordered) return { ...base, status: 'UNAVAILABLE', stages: [], levels: null, evidence: ['Candle times are not strictly increasing.'] };
  if (tr.length < 60) return { ...base, status: 'UNAVAILABLE', stages: [], levels: null, evidence: [`Needs at least 60 closed candles; ${tr.length} supplied.`] };
  const a = atrOf(tr, o), buf = bufferOf(tr, o, cfg);
  const swings = swingPoints(tr, cfg.swingSpan);
  const highs = swings.filter((w) => w.kind === 'HIGH'), lows = swings.filter((w) => w.kind === 'LOW');
  const n = tr.length, last = tr[n - 1];

  /* Most recent sweep (wick through a confirmed swing low, close back
   * above) that is followed by an MSS close above the internal swing high
   * formed before the sweep. */
  let found = null;
  for (let i = n - 1; i >= 2; i--) {
    const c = tr[i];
    const pool = [...lows].reverse().find((w) => w.confirmedAt <= c.time && c.low < w.price && c.close > w.price);
    if (!pool) continue;
    const penetration = pool.price - c.low;
    if (a && penetration > 1.6 * a) continue;
    const internalHigh = lastBefore(highs, i);
    if (!internalHigh) continue;
    let mss = -1;
    for (let j = i + 1; j <= Math.min(n - 1, i + 30); j++) if (tr[j].close > internalHigh.price) { mss = j; break; }
    if (mss < 0) continue;
    found = { sweepIndex: i, pool, penetration, internalHigh, mssIndex: mss, sweepExtreme: c.low };
    break;
  }
  /* Expansion: HH/HL into the sweep (two last confirmed pairs before it). */
  const expansion = (sw) => {
    if (!found) return false;
    const h = highs.filter((w) => w.index < sw.pool.index);
    const l = lows.filter((w) => w.index < sw.pool.index);
    return h.length >= 2 && l.length >= 2 && h[h.length - 1].price > h[h.length - 2].price && l[l.length - 1].price > l[l.length - 2].price;
  };
  if (!found) {
    const anySweep = (() => {
      for (let i = n - 1; i >= 2; i--) { const c = tr[i]; if ([...lows].some((w) => w.confirmedAt <= c.time && c.low < w.price && c.close > w.price)) return i; }
      return -1;
    })();
    return {
      ...base, status: anySweep >= 0 ? 'FORMING' : 'NONE', levels: null, asOfSec: last.time, asOfIso: iso(last.time),
      stages: [
        stage('EXPANSION', 'Prior bullish expansion (HH/HL)', false, null, 'No bullish expansion leg is established before a sweep.'),
        stage('SWEEP', 'Liquidity sweep + reclaim (fake-out)', anySweep >= 0, anySweep >= 0 ? tr[anySweep].time : null, anySweep >= 0 ? 'A sweep printed but no MSS followed within 30 bars.' : 'No wick-through-and-reclaim of a confirmed swing low.'),
        stage('MSS', 'Market Structure Shift', false, null, 'Blocked: no MSS close through the internal swing.'),
        stage('FVG', 'Fair value gap on the displacement leg', false, null, 'Blocked.'),
        stage('OTE', 'Optimal Trade Entry (61.8–79% retrace)', false, null, 'Blocked.')
      ],
      evidence: ['ICT reversal sequence has not completed; no OTE is offered.'],
      nextRequiredCondition: anySweep >= 0 ? 'Wait for the MSS close through the internal swing high.' : 'Wait for a liquidity grab and reclaim.'
    };
  }
  const { sweepIndex, pool, internalHigh, mssIndex, sweepExtreme } = found;
  const expOk = expansion(found);
  /* Displacement leg: sweep bar → highest high up to/within a few bars after the MSS. */
  let legTop = -Infinity, legTopIdx = sweepIndex;
  for (let j = sweepIndex; j <= Math.min(n - 1, mssIndex + 3); j++) if (tr[j].high > legTop) { legTop = tr[j].high; legTopIdx = j; }
  const legRange = legTop - sweepExtreme;
  const gaps = bullishFvgs(tr, sweepIndex, Math.min(n - 1, mssIndex + 6), a);
  const gap = gaps.find((g) => g.status !== 'FULLY_MITIGATED') || gaps[0] || null;
  const oteHi = legTop - cfg.oteFibLow * legRange;    /* 61.8% retrace (nearer the top) */
  const oteLo = legTop - cfg.oteFibHigh * legRange;   /* 79% retrace */
  const oteMid = (oteHi + oteLo) / 2;
  const invalidation = sweepExtreme - buf;

  /* OTE reaction: after the FVG, a bar trades into the zone and closes
   * back above the zone's top edge (rejection), before invalidation. */
  let oteTouch = -1, oteReject = -1, invalidatedAt = null;
  const scanFrom = gap ? gap.index : mssIndex;
  for (let j = Math.max(mssIndex + 1, scanFrom); j < n; j++) {
    if (tr[j].close < invalidation) { invalidatedAt = j; break; }
    if (oteTouch < 0 && tr[j].low <= oteHi && tr[j].low >= oteLo - (a ? 0.25 * a : 0)) oteTouch = j;
    if (oteTouch >= 0 && tr[j].low <= oteHi && tr[j].close > oteHi) { oteReject = j; break; }
  }
  /* Target: nearest untouched prior swing low below the zone, else the
   * 0.618 measured move beyond the sweep extreme (labelled as measured). */
  const liqTargetSw = [...lows].filter((w) => w.price < Math.min(oteLo, sweepExtreme) && w.price !== pool.price).reverse()[0] || null;
  const measuredTarget = sweepExtreme - 0.618 * legRange;
  const targetQ = liqTargetSw ? liqTargetSw.price : measuredTarget;
  const levels = {
    entryZone: { low: round(oteLo), high: round(oteHi), midpoint: round(oteMid) },
    entryBasis: `OTE ${Math.round(cfg.oteFibLow * 1000) / 10}–${Math.round(cfg.oteFibHigh * 1000) / 10}% retracement of the sweep→MSS displacement leg (${round(sweepExtreme)} → ${round(legTop)})`,
    stop: round(invalidation),
    stopBasis: `Beyond the sweep extreme ${round(sweepExtreme)} by ${round(buf)} — invalidation above the sweep (mirrored)`,
    takeProfit: round(targetQ),
    takeProfitBasis: liqTargetSw ? `Next sell-side liquidity (swing low ${round(liqTargetSw.price)})` : 'Measured move: 61.8% of the leg beyond the sweep extreme (no nearer pool exists)',
    riskPerUnit: round(oteHi - invalidation),
    rewardToRisk: rrOf(oteHi, invalidation, targetQ),
    sweep: { level: round(pool.price), extreme: round(sweepExtreme), time: tr[sweepIndex].time },
    fvg: gap ? { lower: round(gap.lower), upper: round(gap.upper), midpoint: round(gap.midpoint), status: gap.status } : null,
    oteZoneTouched: oteTouch >= 0, oteRejected: oteReject >= 0
  };
  const stages = [
    stage('EXPANSION', 'Prior bullish expansion (HH/HL order flow)', expOk, expOk ? tr[sweepIndex].time : null, expOk ? 'Higher highs and higher lows ran into the sweep.' : 'Expansion structure before the sweep is not HH/HL — expect a weaker read.'),
    stage('SWEEP', 'Liquidity sweep + reclaim (fake-out)', true, tr[sweepIndex].time, `Wick to ${round(sweepExtreme)} took the sell-side pool at ${round(pool.price)} and closed back above it.`),
    stage('MSS', 'Market Structure Shift', true, tr[mssIndex].time, `Close ${round(tr[mssIndex].close)} broke the internal swing high ${round(internalHigh.price)}.`),
    stage('FVG', 'Fair value gap on the displacement leg', !!gap, gap ? gap.formedAt : null, gap ? `Bullish FVG ${round(gap.lower)}–${round(gap.upper)} (${gap.status.toLowerCase().replace(/_/g, ' ')}).` : 'No qualifying FVG in the leg.'),
    stage('OTE', 'Optimal Trade Entry (61.8–79% retrace)', oteReject >= 0, oteReject >= 0 ? tr[oteReject].time : (oteTouch >= 0 ? tr[oteTouch].time : null),
      oteReject >= 0 ? `Price retraced into the OTE zone and rejected on a close at ${round(tr[oteReject].close)}.` : oteTouch >= 0 ? 'Price traded into the OTE zone; waiting for a rejection close.' : 'Waiting for the retracement into the OTE zone.')
  ];
  if (invalidatedAt !== null && oteReject < 0) {
    return { ...base, status: 'INVALIDATED', stages, levels, asOfSec: last.time, asOfIso: iso(last.time), evidence: [`A close at ${round(tr[invalidatedAt].close)} lost the sweep extreme before an OTE rejection; the reversal is invalidated.`], nextRequiredCondition: null };
  }
  const status = oteReject >= 0 ? 'CONFIRMED' : oteTouch >= 0 ? 'FORMING' : 'WAITING_FOR_OTE';
  return {
    ...base, status, stages, levels, asOfSec: last.time, asOfIso: iso(last.time), legTopIndex: legTopIdx,
    evidence: [
      expOk ? 'Bullish expansion swept liquidity, MSS flipped structure, and an FVG marks the displacement leg.' : 'Sweep → MSS → FVG sequence printed, but the prior expansion was not clean HH/HL.',
      `OTE zone ${levels.entryBasis}. Invalidation beyond the sweep extreme.`
    ],
    nextRequiredCondition: oteReject >= 0 ? null : oteTouch >= 0 ? 'Wait for a rejection close out of the OTE zone.' : 'Wait for price to retrace into the OTE zone; do not chase the leg.'
  };
}
export function analyzeIctOte(o = {}) {
  const s = o.direction === 'SELL' ? -1 : 1;
  const { candles } = cleanSeries(o.candles);
  const r = ictReversalUp({ ...o, candles: flipSeries(candles, s) });
  if (s > 0) return r;
  const levels = r.levels ? {
    ...r.levels,
    entryZone: { ...unflipZone(r.levels.entryZone.low, r.levels.entryZone.high, s), midpoint: unflip(r.levels.entryZone.midpoint, s) },
    stop: unflip(r.levels.stop, s),
    stopBasis: r.levels.stopBasis.replace('(mirrored)', 'below the sweep (mirrored for SELL: invalidation above the sweep)'),
    takeProfit: unflip(r.levels.takeProfit, s),
    takeProfitBasis: r.levels.takeProfitBasis.replace('sell-side', 'buy-side'),
    sweep: r.levels.sweep ? { level: unflip(r.levels.sweep.level, s), extreme: unflip(r.levels.sweep.extreme, s), time: r.levels.sweep.time } : null,
    fvg: r.levels.fvg ? { lower: unflip(r.levels.fvg.upper, s), upper: unflip(r.levels.fvg.lower, s), midpoint: unflip(r.levels.fvg.midpoint, s), status: r.levels.fvg.status } : null
  } : null;
  return { ...r, direction: 'SELL', levels, evidence: (r.evidence || []).map((e) => e.replace(/Bullish/g, 'Bearish').replace(/bullish/g, 'bearish')) };
}

/* ================================================================
 * 4 · 9/21 EMA crossover + SMC (chart 4; mirrored)
 * ================================================================ */
function emaCrossoverUp(o = {}) {
  const cfg = cfgOf(o);
  const { candles, ordered } = cleanSeries(o.candles);
  const tr = candles;
  const base = { engineVersion: PLAYBOOK_ENGINE_VERSION, playbook: 'ema-crossover-smc', direction: 'BUY', analysisOnly: true, executionImplied: false, timeframe: o.timeframe || null };
  if (!ordered) return { ...base, status: 'UNAVAILABLE', stages: [], levels: null, evidence: ['Candle times are not strictly increasing.'] };
  if (tr.length < 60) return { ...base, status: 'UNAVAILABLE', stages: [], levels: null, evidence: [`Needs at least 60 closed candles; ${tr.length} supplied.`] };
  const a = atrOf(tr, o), buf = bufferOf(tr, o, cfg);
  const closes = tr.map((c) => c.close);
  const e9 = alignedEma(closes, cfg.emaFast), e21 = alignedEma(closes, cfg.emaSlow);
  const swings = swingPoints(tr, cfg.swingSpan);
  const highs = swings.filter((w) => w.kind === 'HIGH'), lows = swings.filter((w) => w.kind === 'LOW');
  const n = tr.length, last = tr[n - 1];

  /* Most recent golden cross inside the lookback. */
  let cross = -1;
  for (let i = n - 1; i > Math.max(cfg.emaSlow, n - cfg.emaCrossLookbackBars); i--) {
    if (e9[i] != null && e21[i] != null && e9[i - 1] != null && e9[i - 1] <= e21[i - 1] && e9[i] > e21[i]) { cross = i; break; }
  }
  /* Sweep into demand before the cross: wick through a confirmed swing low, close back above. */
  let sweep = null;
  if (cross > 0) {
    for (let i = cross - 1; i >= Math.max(2, cross - 40); i--) {
      const c = tr[i];
      const pool = [...lows].reverse().find((w) => w.confirmedAt <= c.time && c.low < w.price && c.close > w.price);
      if (pool) { sweep = { index: i, pool, extreme: c.low }; break; }
    }
  }
  /* MSS/BOS after the sweep: close above the internal swing high from before the sweep. */
  let bos = null;
  if (sweep) {
    const internalHigh = lastBefore(highs, sweep.index);
    if (internalHigh) {
      for (let j = sweep.index + 1; j < n; j++) if (tr[j].close > internalHigh.price) { bos = { index: j, level: internalHigh.price }; break; }
    }
  }
  const gaps = sweep ? bullishFvgs(tr, sweep.index, n - 1, a) : [];
  const gap = [...gaps].reverse().find((g) => g.status !== 'FULLY_MITIGATED') || null;
  /* Entry reaction after the cross: retrace into that FVG, or to the 9 EMA
   * acting as dynamic support, closing back away in the trade direction. */
  let entryIdx = -1, entryKind = null;
  if (cross > 0 && bos) {
    /* A retest only counts after price has EXTENDED beyond the zone (the
     * leg is underway), so the rally bars that create the gap can never
     * be mistaken for their own retest. */
    let extended = false;
    for (let j = Math.max(cross, bos.index); j < n; j++) {
      const c = tr[j];
      if (!extended) {
        if ((gap && c.close > gap.upper) || (e9[j] != null && a && c.close > e9[j] + 0.5 * a)) extended = true;
        continue;
      }
      const inGap = gap && c.low <= gap.upper && c.high >= gap.lower && c.close > gap.midpoint && c.close > c.open;
      const atEma = e9[j] != null && c.low <= e9[j] + (a ? 0.1 * a : 0) && c.close > e9[j] && c.close > c.open;
      if (inGap || atEma) { entryIdx = j; entryKind = inGap ? 'FVG_RETEST' : 'EMA_DYNAMIC_SUPPORT'; break; }
    }
  }
  const sweepExtreme = sweep ? sweep.extreme : null;
  const stopQ = sweepExtreme !== null ? sweepExtreme - buf : null;
  const entryQ = entryIdx >= 0 ? tr[entryIdx].close : (gap ? gap.midpoint : (e9[n - 1] != null ? e9[n - 1] : null));
  const aboveEntry = entryQ !== null ? highs.filter((w) => w.price > entryQ) : [];
  const targetSw = aboveEntry.length ? aboveEntry.reduce((m2, w) => (w.price > m2.price ? w : m2)) : null;
  const levels = (sweep && entryQ !== null && stopQ !== null) ? {
    entry: round(entryQ),
    entryBasis: entryIdx >= 0 ? (entryKind === 'FVG_RETEST' ? 'FVG retest reaction close after the crossover' : '9 EMA dynamic-support retest after the crossover') : 'Reference only — no retest reaction has printed yet',
    stop: round(stopQ),
    stopBasis: `Beyond the demand sweep extreme ${round(sweepExtreme)} (mirrored: above the supply/sweep high) by ${round(buf)}`,
    takeProfit: targetSw ? round(targetSw.price) : null,
    takeProfitBasis: targetSw ? `Major prior swing high (liquidity) at ${round(targetSw.price)} — the expansion target` : 'No swing liquidity beyond the entry in the supplied history — TP left blank, not invented',
    ema9: e9[n - 1] != null ? round(e9[n - 1]) : null,
    ema21: e21[n - 1] != null ? round(e21[n - 1]) : null,
    crossAt: cross > 0 ? tr[cross].time : null,
    rewardToRisk: targetSw ? rrOf(entryQ, stopQ, targetSw.price) : null,
    fvg: gap ? { lower: round(gap.lower), upper: round(gap.upper), midpoint: round(gap.midpoint), status: gap.status } : null
  } : null;
  const stages = [
    stage('SWEEP', 'Liquidity sweep into demand (supply mirror)', !!sweep, sweep ? tr[sweep.index].time : null,
      sweep ? `Wick to ${round(sweep.extreme)} swept the pool at ${round(sweep.pool.price)} and reclaimed before the cross.` : 'No sweep-and-reclaim into a zone in the 40 bars before the crossover.'),
    stage('CROSS', '9 EMA crosses above 21 EMA', cross > 0, cross > 0 ? tr[cross].time : null,
      cross > 0 ? `Golden cross at ${round(tr[cross].close)} (9 EMA ${round(e9[cross])} > 21 EMA ${round(e21[cross])}).` : `No 9/21 bullish crossover in the last ${cfg.emaCrossLookbackBars} bars.`),
    stage('MSS_BOS', 'MSS / BOS shift aligned with the cross', !!bos, bos ? tr[bos.index].time : null,
      bos ? `Close ${round(tr[bos.index].close)} broke the internal swing high ${round(bos.level)}.` : 'Blocked: no aligned structure shift after the sweep.'),
    stage('RETEST', 'Entry on FVG / EMA dynamic-support retest', entryIdx >= 0, entryIdx >= 0 ? tr[entryIdx].time : null,
      entryIdx >= 0 ? `${entryKind === 'FVG_RETEST' ? 'FVG' : '9 EMA'} retest rejected in the trade direction at ${round(tr[entryIdx].close)}.` : 'Waiting for the retest reaction; a crossover alone is not an entry.')
  ];
  let status = 'NONE';
  if (entryIdx >= 0 && levels) status = 'CONFIRMED';
  else if (cross > 0) status = 'FORMING';
  if (levels && levels.rewardToRisk !== null && levels.rewardToRisk < cfg.minRR && entryIdx >= 0) status = 'REJECTED_RR';
  const invalidated = stopQ !== null && last.close < stopQ && sweep;
  return {
    ...base, status: invalidated ? 'INVALIDATED' : status, stages, levels, asOfSec: last.time, asOfIso: iso(last.time),
    evidence: [
      cross > 0 ? 'Crossover printed; SMC confirmation (sweep + structure shift + retest) decides whether it is tradable structure or noise.' : 'No fresh 9/21 crossover; the EMA playbook stands aside.',
      ...(levels && levels.takeProfit === null ? ['No structural TP beyond the entry exists in this history; the plan is shown without an invented target.'] : [])
    ],
    nextRequiredCondition: entryIdx >= 0 ? null : !sweep ? 'Wait for a sweep into a zone before the next crossover.' : cross < 0 ? 'Wait for the 9/21 crossover.' : !bos ? 'Wait for the MSS/BOS shift aligned with the cross.' : 'Wait for the FVG/EMA retest reaction.'
  };
}
export function analyzeEmaCrossover(o = {}) {
  const s = o.direction === 'SELL' ? -1 : 1;
  const { candles } = cleanSeries(o.candles);
  const r = emaCrossoverUp({ ...o, candles: flipSeries(candles, s) });
  if (s > 0 || !r.levels) return s > 0 ? r : { ...r, direction: 'SELL' };
  return {
    ...r, direction: 'SELL',
    levels: {
      ...r.levels,
      entry: unflip(r.levels.entry, s), stop: unflip(r.levels.stop, s),
      takeProfit: unflip(r.levels.takeProfit, s),
      ema9: unflip(r.levels.ema9, s), ema21: unflip(r.levels.ema21, s),
      stopBasis: 'Above the supply sweep extreme (mirrored) — the chart-4 invalidation',
      fvg: r.levels.fvg ? { lower: unflip(r.levels.fvg.upper, s), upper: unflip(r.levels.fvg.lower, s), midpoint: unflip(r.levels.fvg.midpoint, s), status: r.levels.fvg.status } : null
    }
  };
}

/* ================================================================
 * 3 · Cup & handle under neckline resistance (chart 3, XAU/USD 4H)
 * ================================================================ */
export function analyzeCupAndHandle(o = {}) {
  const cfg = cfgOf(o);
  const { candles, ordered } = cleanSeries(o.candles);
  const base = { engineVersion: PLAYBOOK_ENGINE_VERSION, playbook: 'cup-and-handle', direction: 'BUY', analysisOnly: true, executionImplied: false, timeframe: o.timeframe || '4H' };
  if (!ordered) return { ...base, status: 'UNAVAILABLE', stages: [], levels: null, evidence: ['Candle times are not strictly increasing.'] };
  const n = Math.max(0, Math.min(candles.length, cfg.cupLookbackBars));
  const tr = candles.slice(candles.length - n);
  if (tr.length < 80) return { ...base, status: 'UNAVAILABLE', stages: [], levels: null, evidence: [`Needs at least 80 closed candles for a cup; ${tr.length} supplied.`] };
  const a = atrFn(tr.slice(-60), 14);
  const L = tr.length, last = tr[L - 1];

  /* Cup geometry: global low in the middle of the window, left rim above
   * it, recovery back toward the rim (neckline). */
  let bottomIdx = 0;
  for (let i = 0; i < L; i++) if (tr[i].low < tr[bottomIdx].low) bottomIdx = i;
  const cupLow = tr[bottomIdx].low;
  const leftRim = Math.max(...tr.slice(0, Math.max(1, bottomIdx)).map((c) => c.high));
  const afterBottom = tr.slice(bottomIdx + 1);
  const rightRim = afterBottom.length ? Math.max(...afterBottom.map((c) => c.high)) : null;
  const neckline = rightRim !== null ? Math.min(leftRim, rightRim) : leftRim;
  const depth = neckline - cupLow;
  const recoveryPct = depth > 0 ? round((last.close - cupLow) / depth * 100, 1) : null;

  /* Rounded-base check: closes in the first and last quarters of the cup
   * (bottomIdx ± 25% of the decline/recovery span) sit above the centre. */
  const quarter = Math.max(2, Math.floor(bottomIdx / 4));
  const leftQ = tr.slice(Math.max(0, bottomIdx - quarter * 2), Math.max(1, bottomIdx - quarter));
  const rightQ = tr.slice(Math.min(L - 1, bottomIdx + quarter), Math.min(L, bottomIdx + quarter * 2));
  const centre = tr.slice(Math.max(0, bottomIdx - 2), Math.min(L, bottomIdx + 3));
  const avg = (arr, k) => (arr.length ? arr.reduce((x, c) => x + c[k], 0) / arr.length : null);
  const leftAvg = avg(leftQ, 'low'), rightAvg = avg(rightQ, 'low'), centreAvg = avg(centre, 'low');
  const rounded = leftAvg !== null && rightAvg !== null && centreAvg !== null && depth > 0 &&
    (leftAvg - centreAvg) / depth >= 0.08 && (rightAvg - centreAvg) / depth >= 0.08;

  /* Handle: the contracting consolidation after the LAST touch of the
   * neckline zone on the right side (later bars only — the recovery leg
   * itself is not part of the handle). */
  const tol = a ? 0.25 * a : 0;
  /* Handle window: bars after the FIRST right-side neckline touch, up to
   * (but excluding) the first breakout close above the zone. Rejection
   * bars stay inside the window — they are how Option B resolves. */
  let firstTouch = -1, resolutionIdx = L;
  for (let i = bottomIdx + 1; i < L; i++) {
    if (firstTouch < 0 && tr[i].high >= neckline - tol && tr[i].close <= neckline + tol) firstTouch = i;
    else if (firstTouch >= 0 && tr[i].close > neckline + tol) { resolutionIdx = i; break; }
  }
  let handleStart = firstTouch >= 0 ? firstTouch + 1 : Math.max(bottomIdx + 1, L - 12);
  let handleEnd = Math.max(handleStart, resolutionIdx);
  const handle = tr.slice(handleStart);
  const handleHigh = handle.length ? Math.max(...handle.map((c) => c.high)) : null;
  const handleLow = handle.length ? Math.min(...handle.map((c) => c.low)) : null;
  const handleRange = handleHigh !== null && handleLow !== null ? handleHigh - handleLow : null;
  const handleBars = handle.length;
  const contraction = depth > 0 && handleRange !== null ? round(handleRange / depth * 100, 1) : null;
  const handleSlopesDown = handleBars >= 3 ? handle[handleBars - 1].close < handle[0].close : false;
  const handleOk = handleBars >= 5 && depth > 0 && handleRange !== null && handleRange <= 0.35 * depth;

  const checks = [
    { key: 'DEPTH', label: 'Cup depth is meaningful (≥ 4 ATR)', passed: !!(a && depth >= 4 * a), detail: `Neckline ${round(neckline)} − cup low ${round(cupLow)} = ${round(depth)} (${a ? round(depth / a, 1) + ' ATR' : 'ATR unavailable'}).` },
    { key: 'ROUNDED_BOTTOM', label: 'Rounded (U-shaped) accumulation bottom', passed: rounded, detail: 'Quarter-window lows sit above the centre lows on both sides.' },
    { key: 'RECOVERY', label: 'Recovery back toward the neckline', passed: depth > 0 && recoveryPct >= 75, detail: `Last close has recovered ${recoveryPct}% of the cup depth.` },
    { key: 'HANDLE', label: 'Contracting handle below the neckline', passed: handleOk, detail: handleBars >= 5 ? `Handle of ${handleBars} bars spans ${round(handleRange)} (${contraction}% of cup depth)${handleSlopesDown ? ', drifting down' : ''}.` : 'No material handle consolidation under the neckline yet.' }
  ];
  const detected = checks.filter((c) => c.passed).length >= 3 && checks[0].passed;

  /* Option A — breakout and held retest. Option B — rejection and drop. */
  let breakIdx = -1;
  for (let i = bottomIdx + 1; i < L; i++) if (tr[i].close > neckline + tol) { breakIdx = i; break; }
  let retestHeld = false;
  if (breakIdx >= 0) {
    for (let i = breakIdx + 1; i < L; i++) if (tr[i].low >= neckline - tol && tr[i].close > neckline) { retestHeld = true; break; }
  }
  let rejectionIdx = -1;
  for (let i = Math.max(bottomIdx + 1, handleStart); i < L; i++) {
    if (tr[i].high >= neckline - tol && tr[i].close < neckline && (tr[i].close < tr[i].open)) { rejectionIdx = i; break; }
  }
  const handleBroken = handleLow !== null && last.close < handleLow;
  const measuredTarget = round(neckline + depth);
  const levels = detected ? {
    neckline: { low: round(neckline - tol), high: round(neckline + tol), price: round(neckline), basis: 'Left/right rim highs clustered as resistance' },
    cupLow: round(cupLow), cupDepth: round(depth),
    handle: handleBars ? { bars: handleBars, high: round(handleHigh), low: round(handleLow), startTime: handle[0].time } : null,
    measuredMoveTarget: measuredTarget,
    measuredMoveBasis: 'Neckline + cup depth (classic measured move; a reference, not a promise)',
    stopOnBreakout: handleLow !== null ? round(handleLow - (a ? 0.1 * a : 0)) : null,
    stopOnBreakoutBasis: 'Below the handle low — the Option-A invalidation',
    rewardToRiskBreakout: handleLow !== null ? rrOf(neckline + tol, handleLow - (a ? 0.1 * a : 0), measuredTarget) : null
  } : null;

  let status = 'NONE';
  if (detected) {
    if (breakIdx >= 0 && retestHeld && last.close > neckline) status = 'OPTION_A_BREAKOUT_HELD';
    else if (breakIdx >= 0) status = 'OPTION_A_AWAITING_RETEST';
    else if (handleBroken || rejectionIdx >= 0) status = 'OPTION_B_REJECTION';
    else status = 'FORMING_AT_NECKLINE';
  }
  const options = {
    optionA: {
      label: 'Option A — breakout & rally',
      status: breakIdx < 0 ? 'NOT_TRIGGERED' : retestHeld ? 'RETEST_HELD' : 'AWAITING_RETEST',
      trigger: `4H close above the neckline ${round(neckline + tol)}${breakIdx >= 0 ? ' printed at ' + iso(tr[breakIdx].time) : ''}`,
      confirmation: 'A held retest of the neckline as support before continuation (no chase on the first poke).',
      takeProfitReference: measuredTarget,
      stopReference: levels ? levels.stopOnBreakout : null
    },
    optionB: {
      label: 'Option B — rejection & drop',
      status: handleBroken ? 'HANDLE_BROKEN' : rejectionIdx >= 0 ? 'REJECTION_PRINTED' : 'NOT_TRIGGERED',
      trigger: `Rejection at the neckline and/or a close below the handle low ${handleLow !== null ? round(handleLow) : 'n/a'}`,
      confirmation: 'Let the rejection/breakdown close print first; no level is pre-traded.'
    }
  };
  return {
    ...base, status, detected, checks, levels, options, asOfSec: last.time, asOfIso: iso(last.time),
    stages: checks.map((c) => stage(c.key, c.label, c.passed, null, c.detail)),
    evidence: detected
      ? [`Cup base ${round(cupLow)} under neckline resistance ${round(neckline)} with a ${handleBars}-bar handle. Both outcomes stay live until confirmation prints.`]
      : ['No qualifying cup-and-handle in the supplied window (see checks).'],
    nextRequiredCondition: detected
      ? status.startsWith('OPTION_A') ? 'Wait for the held retest (Option A) — already triggered only when the status says so.' : 'Wait for Option A (close above neckline + held retest) or Option B (rejection + handle breakdown). Do not predict.'
      : 'Wait for a rounded accumulation base and recovery to a rim neckline.'
  };
}

/* ================================================================
 * 2 · Multi-timeframe ladder (chart 2)
 * ================================================================ */
const TF_ALIASES = { '1D': '1D', D1: '1D', D: '1D', '4H': '4H', H4: '4H', '2H': '2H', H2: '2H', '1H': '1H', H1: '1H', '30M': '30M', M30: '30M', '15M': '15M', M15: '15M', '5M': '5M', M5: '5M', '1M': '1M', M1: '1M' };
export function normalizeFrames(frames) {
  const out = {};
  for (const [k, v] of Object.entries(frames || {})) {
    const key = TF_ALIASES[String(k).toUpperCase().replace(/\s+/g, '')] || TF_ALIASES[String(k).toUpperCase()];
    if (key && v && Array.isArray(v)) out[key] = v;
  }
  return out;
}
const dirOfTrend = (trend) => (trend === 'bullish' ? 'BUY' : trend === 'bearish' ? 'SELL' : null);

export function analyzeMtfLadder(o = {}) {
  const cfg = cfgOf(o);
  const frames = normalizeFrames(o.frames || o.candlesByTf || {});
  const base = { engineVersion: PLAYBOOK_ENGINE_VERSION, playbook: 'mtf-ladder', direction: null, analysisOnly: true, executionImplied: false };
  const stages = [];
  const layer = (tf, role, status, detail, extra) => Object.assign({ timeframe: tf, role, status, detail }, extra || {});

  /* Layer 1 — Daily/4H direction (swing structure). */
  const dirReads = {};
  for (const tf of ['1D', '4H']) {
    const raw = frames[tf];
    if (!raw || raw.length < 30) { dirReads[tf] = null; continue; }
    const { candles, ordered } = cleanSeries(raw);
    if (!ordered) { dirReads[tf] = null; continue; }
    const pivots = confirmedPivots(candles, 3);
    const st = swingStructure(pivots);
    dirReads[tf] = { dir: dirOfTrend(st.trend), trend: st.trend, labels: `${st.highs || '?'}/${st.lows || '?'}`, pivots, candles };
  }
  const d1 = dirReads['1D'], h4 = dirReads['4H'];
  let htfDir = null, htfStatus = 'UNAVAILABLE', htfDetail = 'Neither Daily nor 4H candles were supplied.';
  if (d1 && h4 && d1.dir && h4.dir) {
    if (d1.dir === h4.dir) { htfDir = d1.dir; htfStatus = 'ALIGNED'; htfDetail = `Daily (${d1.labels}) and 4H (${h4.labels}) both ${d1.dir === 'BUY' ? 'bullish' : 'bearish'}.`; }
    else { htfStatus = 'CONFLICT'; htfDetail = `Daily reads ${d1.trend} but 4H reads ${h4.trend}; the ladder stands aside.`; }
  } else if ((d1 && d1.dir) || (h4 && h4.dir)) {
    const one = d1 && d1.dir ? ['1D', d1] : ['4H', h4];
    htfDir = one[1].dir; htfStatus = 'PARTIAL'; htfDetail = `Only ${one[0]} gives a direction (${one[1].trend}); the other HTF layer is missing or ranging.`;
  } else if (d1 || h4) { htfStatus = 'WAITING'; htfDetail = 'HTF structure is ranging/undetermined on the supplied candles.'; }
  stages.push(layer('1D/4H', 'direction', htfStatus, htfDetail, { direction: htfDir }));

  /* Layer 2 — 1H liquidity: nearest pools + any aligned sweep. */
  let liqStatus = 'UNAVAILABLE', liqDetail = 'No 1H candles supplied.', pools = null, sweepAligned = false;
  const h1raw = frames['1H'];
  if (h1raw && h1raw.length >= 30) {
    const { candles: c1, ordered } = cleanSeries(h1raw);
    if (ordered) {
      const pivots = confirmedPivots(c1, 3);
      const hs = pivots.filter((p) => p.type === 'high'), ls = pivots.filter((p) => p.type === 'low');
      const price = c1[c1.length - 1].close;
      const above = hs.map((p) => p.price).filter((v) => v > price);
      const below = ls.map((p) => p.price).filter((v) => v < price);
      pools = {
        buySideAbove: hs.length ? round(above.length ? Math.min(...above) : Math.max(...hs.map((p) => p.price))) : null,
        sellSideBelow: ls.length ? round(below.length ? Math.max(...below) : Math.min(...ls.map((p) => p.price))) : null
      };
      const sweeps = liquiditySweeps(c1, pivots);
      const aligned = htfDir ? sweeps.filter((s) => (htfDir === 'BUY' ? s.direction === 'bullish' : s.direction === 'bearish')) : [];
      const opposed = htfDir ? sweeps.filter((s) => (htfDir === 'BUY' ? s.direction === 'bearish' : s.direction === 'bullish')) : [];
      sweepAligned = aligned.length > 0;
      liqStatus = !htfDir ? 'WAITING' : opposed.length && !aligned.length ? 'CONFLICT' : aligned.length ? 'SWEEP_ALIGNED' : 'POOLS_MAPPED';
      liqDetail = aligned.length ? `1H swept sell/buy-side liquidity in the ${htfDir} direction at ${round(aligned[0].level)} and reclaimed.`
        : opposed.length ? '1H last sweep opposes the HTF direction.' : '1H pools mapped (nearest swing high/low); no aligned sweep in the last 5 bars.';
    }
  }
  stages.push(layer('1H', 'liquidity', liqStatus, liqDetail, { pools, sweepAligned }));

  /* Layer 3 — 15M BOS / CHoCH in the HTF direction. */
  let breakStatus = 'UNAVAILABLE', breakDetail = 'No 15M candles supplied.', lastBreak = null;
  const m15raw = frames['15M'];
  if (m15raw && m15raw.length >= 30) {
    const { candles: c15, ordered } = cleanSeries(m15raw);
    if (ordered) {
      const pivots = confirmedPivots(c15, 3);
      const prevailing = htfDir === 'BUY' ? 'bullish' : htfDir === 'SELL' ? 'bearish' : swingStructure(pivots).trend;
      const breaks = structureBreaks(c15, pivots, prevailing === 'undetermined' ? 'ranging' : prevailing, cfg.mtfBreakLookbackBars);
      lastBreak = breaks.length ? breaks[breaks.length - 1] : null;
      if (!htfDir) { breakStatus = 'WAITING'; breakDetail = '15M break exists but there is no HTF direction to align it with.'; }
      else if (lastBreak && ((htfDir === 'BUY' && lastBreak.direction === 'bullish') || (htfDir === 'SELL' && lastBreak.direction === 'bearish'))) {
        breakStatus = 'ALIGNED'; breakDetail = `${lastBreak.kind} ${lastBreak.direction} at ${round(lastBreak.level)} (close-confirmed).`;
      } else if (lastBreak) { breakStatus = 'CONFLICT'; breakDetail = `Latest 15M break is ${lastBreak.kind} ${lastBreak.direction} at ${round(lastBreak.level)} — against the HTF bias.`; }
      else { breakStatus = 'WAITING'; breakDetail = 'No 15M BOS/CHoCH close in the lookback.'; }
    }
  }
  stages.push(layer('15M', 'bos-choch', breakStatus, breakDetail, { lastBreak: lastBreak ? { kind: lastBreak.kind, direction: lastBreak.direction, level: round(lastBreak.level), time: lastBreak.time } : null }));

  /* Layer 4 — 5M execution zone: structure-anchored levels on 5M when the
   * leg is complete; otherwise the aligned FVG zone only (no invented SL/TP). */
  let execStatus = 'UNAVAILABLE', execDetail = 'No 5M candles supplied.', levels = null, entryZone = null;
  const m5raw = frames['5M'];
  if (m5raw && m5raw.length >= 40) {
    const { candles: c5, ordered } = cleanSeries(m5raw);
    if (ordered) {
      let plan = null;
      if (htfDir) {
        plan = analyzeStructureLevels({ candles: c5, direction: htfDir, timeframe: '5M', config: o.config, tickSize: o.tickSize });
      }
      const gaps = fairValueGaps(c5, 30).filter((g) => !htfDir || (htfDir === 'BUY' ? g.direction === 'bullish' : g.direction === 'bearish'));
      if (plan && plan.status === 'CONFIRMED') {
        execStatus = 'ALIGNED'; levels = plan.levels;
        execDetail = `5M structure plan confirmed (SL below the last ${htfDir === 'BUY' ? 'higher low' : 'lower high'}, TP at the prior ${htfDir === 'BUY' ? 'higher high' : 'lower low'}).`;
      } else if (gaps.length) {
        const g = gaps[gaps.length - 1];
        entryZone = { low: round(g.bottom), high: round(g.top), midpoint: round((g.bottom + g.top) / 2), basis: `${g.direction} 5M FVG` };
        execStatus = 'WAITING'; execDetail = `Aligned 5M FVG zone ${entryZone.low}–${entryZone.high}; the 5M leg is not complete, so no SL/TP is drawn yet.`;
      } else {
        execStatus = 'WAITING'; execDetail = plan ? `5M leg is ${plan.status}; wait for its completion inside the HTF bias.` : 'No aligned 5M FVG in the last 30 bars.';
      }
    }
  }
  stages.push(layer('5M', 'place-trade', execStatus, execDetail, { entryZone }));

  let status = 'WAITING';
  if (!htfDir && htfStatus === 'CONFLICT') status = 'CONFLICT';
  else if (htfDir && breakStatus === 'CONFLICT') status = 'CONFLICT';
  else if (htfDir && breakStatus === 'ALIGNED' && execStatus === 'ALIGNED') status = 'ALIGNED';
  const firstOpen = stages.find((s2) => !['ALIGNED', 'SWEEP_ALIGNED', 'POOLS_MAPPED'].includes(s2.status));
  return {
    ...base, direction: htfDir, status, stages, levels, entryZone,
    timeframe: '1D/4H→1H→15M→5M',
    evidence: stages.map((s2) => `${s2.timeframe} ${s2.role}: ${s2.status} — ${s2.detail}`),
    nextRequiredCondition: status === 'ALIGNED' ? null : firstOpen ? `${firstOpen.timeframe} (${firstOpen.role}): ${firstOpen.detail}` : 'All layers must agree before the ladder is aligned.'
  };
}


/* ================================================================
 * 6 · MACD (12,26,9) crossover model + price structure (chart 6)
 *
 * Key rules from the chart: MACD above signal = bullish momentum, below
 * = bearish; expanding histogram = stronger trend; the crossover is the
 * entry reference only when paired with price structure. So a fresh
 * crossover is CONFIRMED only with (a) MACD still on the trade side of
 * the signal, (b) histogram expanding in magnitude, and (c) structural
 * anchors: a swing support below (SL anchor) and the prior major swing
 * high/low beyond the entry (TP anchor). Written bullish-up, mirrored.
 * ================================================================ */
/** Aligned MACD(12,26,9) series: { macd, signal, histogram } with nulls
 *  before each series is seeded (signal needs slow+signal-1 closes). */
export function macdSeries(closes, fast = 12, slow = 26, signalPeriod = 9) {
  const n = closes.length;
  const macd = new Array(n).fill(null), signal = new Array(n).fill(null), histogram = new Array(n).fill(null);
  const fastE = alignedEma(closes, fast), slowE = alignedEma(closes, slow);
  const lineIdx = [];
  for (let i = 0; i < n; i++) if (fastE[i] != null && slowE[i] != null) { macd[i] = fastE[i] - slowE[i]; lineIdx.push(i); }
  if (lineIdx.length >= signalPeriod) {
    const line = lineIdx.map((i) => macd[i]);
    const sig = emaSeriesFn(line, signalPeriod);
    if (sig) sig.forEach((v, k) => { signal[lineIdx[signalPeriod - 1 + k]] = v; });
  }
  for (let i = 0; i < n; i++) if (macd[i] != null && signal[i] != null) histogram[i] = macd[i] - signal[i];
  return { macd, signal, histogram };
}

function macdModelUp(o = {}) {
  const cfg = cfgOf(o);
  const { candles, ordered } = cleanSeries(o.candles);
  const tr = candles;
  const base = { engineVersion: PLAYBOOK_ENGINE_VERSION, playbook: 'macd-crossover-model', direction: 'BUY', analysisOnly: true, executionImplied: false, timeframe: o.timeframe || null };
  if (!ordered) return { ...base, status: 'UNAVAILABLE', stages: [], levels: null, evidence: ['Candle times are not strictly increasing.'] };
  if (tr.length < 60) return { ...base, status: 'UNAVAILABLE', stages: [], levels: null, evidence: [`MACD (12,26,9) + structure needs at least 60 closed candles; ${tr.length} supplied.`] };

  const a = atrOf(tr, o), buf = bufferOf(tr, o, cfg);
  const n = tr.length, last = tr[n - 1];
  const { macd, signal, histogram } = macdSeries(tr.map((c) => c.close), cfg.macdFast, cfg.macdSlow, cfg.macdSignal);
  const swings = swingPoints(tr, cfg.swingSpan);
  const highs = swings.filter((w) => w.kind === 'HIGH'), lows = swings.filter((w) => w.kind === 'LOW');

  let cross = -1;
  for (let i = n - 1; i >= Math.max(1, n - cfg.macdCrossLookbackBars); i--) {
    if (macd[i] != null && signal[i] != null && macd[i - 1] != null && signal[i - 1] != null && macd[i - 1] <= signal[i - 1] && macd[i] > signal[i]) { cross = i; break; }
  }
  const momentumOk = macd[n - 1] != null && signal[n - 1] != null && macd[n - 1] > signal[n - 1];
  const histNow = histogram[n - 1], histPrev = histogram[n - 2], hist3 = histogram[Math.max(0, n - 4)];
  const expanding = histNow != null && histPrev != null && hist3 != null && histNow > 0 &&
    Math.abs(histNow) > Math.abs(histPrev) && Math.abs(histNow) >= Math.abs(hist3);

  const support = cross >= 0 ? [...lows].reverse().find((w) => w.index <= cross && w.confirmedAt <= tr[cross].time) || null
    : [...lows].reverse()[0] || null;
  const resist = support ? highs.filter((w) => w.index < support.index) : [];
  const tpPrice = resist.length ? Math.max(...resist.map((w) => w.price)) : null;
  const entry = cross >= 0 ? tr[cross].close : null;
  const stop = support ? support.price - buf : null;
  const structureOk = !!(support && tpPrice !== null && entry !== null && tapOk(entry, stop, tpPrice));
  function tapOk(e, s2, t) { return e > s2 && t > e; }

  const levels = {
    entry: entry !== null ? round(entry) : null,
    entryBasis: cross >= 0 ? `MACD (${cfg.macdFast},${cfg.macdSlow},${cfg.macdSignal}) bullish crossover close` : 'No fresh crossover — no entry reference',
    stop: stop !== null ? round(stop) : null,
    stopBasis: support ? `Below the swing support ${round(support.price)} by ${round(buf)} (structure buffer)` : 'No confirmed swing support to anchor the stop',
    takeProfit: tpPrice !== null ? round(tpPrice) : null,
    takeProfitBasis: tpPrice !== null ? `Prior major swing high ${round(tpPrice)} (resistance/liquidity target)` : 'No prior swing high beyond the entry — TP left blank, not invented',
    support: support ? round(support.price) : null,
    macdLine: macd[n - 1] != null ? round(macd[n - 1]) : null,
    signalLine: signal[n - 1] != null ? round(signal[n - 1]) : null,
    histogram: histNow != null ? round(histNow) : null,
    histogramExpanding: expanding,
    momentum: momentumOk ? 'BULLISH' : macd[n - 1] != null ? 'BEARISH' : 'UNAVAILABLE',
    crossAt: cross >= 0 ? tr[cross].time : null,
    rewardToRisk: (entry !== null && stop !== null && tpPrice !== null) ? rrOf(entry, stop, tpPrice) : null
  };
  const stages = [
    stage('CROSSOVER', `MACD (${cfg.macdFast},${cfg.macdSlow},${cfg.macdSignal}) bullish crossover`, cross >= 0, cross >= 0 ? tr[cross].time : null,
      cross >= 0 ? `MACD line crossed above the signal line at ${round(tr[cross].close)} — the chart's buy reference.` : `No bullish crossover in the last ${cfg.macdCrossLookbackBars} bars.`),
    stage('MOMENTUM', 'MACD above signal (bullish momentum)', momentumOk, last.time,
      macd[n - 1] == null ? 'MACD series not seeded yet.' : momentumOk ? `MACD ${round(macd[n - 1])} is above signal ${round(signal[n - 1])}.` : `MACD ${round(macd[n - 1])} is below signal ${round(signal[n - 1])} — bearish momentum.`),
    stage('HISTOGRAM_EXPANSION', 'Histogram expanding (stronger trend)', expanding, last.time,
      histNow == null ? 'Histogram unavailable.' : expanding ? `Histogram ${round(histNow)} is expanding in magnitude (${round(histPrev)} → ${round(histNow)}).` : `Histogram ${round(histNow)} is not expanding yet — momentum is not strengthening.`),
    stage('PRICE_STRUCTURE', 'Paired with price structure (support + resistance anchors)', structureOk, support ? tr[support.index].time : null,
      structureOk ? `Support ${round(support.price)} below, prior swing-high resistance ${round(tpPrice)} beyond the entry.` : 'Structural anchors (swing support / prior resistance) are incomplete.')
  ];
  let status = 'NONE';
  if (cross >= 0) status = 'FORMING';
  if (entry !== null && stop !== null && tpPrice !== null && last.close < stop) status = 'INVALIDATED';
  else if (cross >= 0 && !momentumOk) status = 'INVALIDATED';
  else if (cross >= 0 && structureOk && momentumOk && expanding) {
    status = (levels.rewardToRisk !== null && levels.rewardToRisk >= cfg.minRR) ? 'CONFIRMED' : 'REJECTED_RR';
  }
  return {
    ...base, status, stages, levels, asOfSec: last.time, asOfIso: iso(last.time),
    evidence: [
      cross >= 0 ? 'Fresh bullish MACD crossover; confirmation needs expanding histogram plus structural SL/TP anchors.' : 'No fresh MACD crossover; the model stands aside (momentum state is still reported).',
      `Momentum: ${levels.momentum}${levels.histogram !== null ? `, histogram ${levels.histogram}${expanding ? ' (expanding)' : ''}` : ''}.`
    ],
    nextRequiredCondition: status === 'CONFIRMED' ? null
      : status === 'INVALIDATED' ? null
      : cross < 0 ? 'Wait for a MACD crossover through the signal line.'
      : !structureOk ? 'Wait for swing support + a prior resistance target to anchor SL/TP.'
      : !momentumOk ? 'Momentum flipped back below the signal — setup invalidated.'
      : !expanding ? 'Wait for the histogram to expand (stronger trend) before confirmation.'
      : 'RR below the 1:' + cfg.minRR + ' floor — no plan is confirmed.'
  };
}
export function analyzeMacdModel(o = {}) {
  const s = o.direction === 'SELL' ? -1 : 1;
  const { candles } = cleanSeries(o.candles);
  const r = macdModelUp({ ...o, candles: flipSeries(candles, s) });
  if (s > 0) return r;
  const L = r.levels || {};
  return {
    ...r, direction: 'SELL',
    levels: {
      ...L,
      entry: unflip(L.entry, s), stop: unflip(L.stop, s), takeProfit: unflip(L.takeProfit, s), support: unflip(L.support, s),
      macdLine: unflip(L.macdLine, s), signalLine: unflip(L.signalLine, s), histogram: unflip(L.histogram, s),
      entryBasis: 'MACD (12,26,9) bearish crossover close',
      stopBasis: L.support !== null && L.support !== undefined ? 'Above the swing resistance (mirrored support anchor) by the structure buffer' : L.stopBasis,
      takeProfitBasis: L.takeProfit !== null && L.takeProfit !== undefined ? 'Prior major swing low (support/liquidity target)' : L.takeProfitBasis,
      momentum: L.momentum === 'BULLISH' ? 'BEARISH' : L.momentum === 'BEARISH' ? 'BULLISH' : L.momentum
    },
    evidence: (r.evidence || []).map((e) => e.replace(/bullish/g, 'bearish').replace(/Bullish/g, 'Bearish'))
  };
}
export const analyzeMacdCrossover = analyzeMacdModel;

/* ================================================================
 * 7 · Multiple confluences — minimum 3 before entry (chart 7)
 *
 * Confluences counted (BUY form; SELL mirrors with a descending
 * trendline / supply zone / bearish engulfing):
 *   1. TRENDLINE_THIRD_TOUCH  ascending trendline through 3 rising
 *      swing lows, third touch recent, no close breaks the line
 *   2. SUPPORT_DEMAND_ZONE    engulfing bar reacts inside the most
 *      recent swing-low demand zone
 *   3. STRUCTURE_BOS_MSS      a BOS (or MSS) close in the lookback
 *   4. FVG                    a live (unfilled) bullish fair value gap
 *   5. ENGULFING_CONFIRMATION bullish engulfing within the last 6 bars
 * CONFIRMED needs the engulfing trigger AND at least `minConfluences`
 * (default 3) satisfied in total. The count is evidence strength for
 * study — it is never presented as a win probability.
 * ================================================================ */
function isEngulfingUp(tr, i) {
  if (i < 1) return false;
  const p = tr[i - 1], c = tr[i];
  return p.close < p.open && c.close > c.open && c.open <= p.close && c.close >= p.open;
}
function findStructureEvent(tr, swings, lookbackBars) {
  const highs = swings.filter((w) => w.kind === 'HIGH'), lows = swings.filter((w) => w.kind === 'LOW');
  const n = tr.length, from = Math.max(0, n - 1 - lookbackBars);
  let best = null;
  for (let i = Math.max(1, from); i < n; i++) {
    const target = [...highs].reverse().find((w) => w.index < i && w.confirmedAt <= tr[i].time);
    if (target && tr[i - 1].close <= target.price && tr[i].close > target.price) best = { kind: 'BOS', index: i, level: target.price };
  }
  for (let li = 1; li < lows.length; li++) {
    const ll = lows[li];
    if (!(ll.price < lows[li - 1].price)) continue;
    const internal = lastBefore(highs, ll.index);
    if (!internal) continue;
    for (let j = Math.max(ll.index + 1, from); j < n; j++) {
      if (tr[j].close > internal.price) {
        if (!best || j >= best.index) best = { kind: 'MSS', index: j, level: internal.price };
        break;
      }
    }
  }
  return best;
}
function findTrendlineUp(tr, lows, a, cfg) {
  const n = tr.length;
  const tol = a ? 0.35 * a : 0;
  for (let e = lows.length - 1; e >= 2; e--) {
    const l1 = lows[e - 2], l2 = lows[e - 1], l3 = lows[e];
    if (!(l2.price > l1.price && l3.price > l2.price)) continue;
    if (n - 1 - l3.index > cfg.trendlineRecencyBars) continue;
    const span = l3.index - l1.index;
    if (span < 4) continue;
    const slope = (l3.price - l1.price) / span;
    if (!(slope > 0)) continue;
    const at = (idx) => l1.price + slope * (idx - l1.index);
    if (Math.abs(l2.price - at(l2.index)) > tol) continue;
    let held = true;
    for (let j = l1.index; j <= l3.index; j++) if (tr[j].close < at(j) - tol) { held = false; break; }
    if (!held) continue;
    return { touches: [l1, l2, l3], slopePerBar: slope, valueAt: at };
  }
  return null;
}

function confluencesUp(o = {}) {
  const cfg = cfgOf(o);
  const { candles, ordered } = cleanSeries(o.candles);
  const tr = candles;
  const base = { engineVersion: PLAYBOOK_ENGINE_VERSION, playbook: 'multiple-confluences', direction: 'BUY', analysisOnly: true, executionImplied: false, timeframe: o.timeframe || null };
  if (!ordered) return { ...base, status: 'UNAVAILABLE', stages: [], levels: null, evidence: ['Candle times are not strictly increasing.'] };
  if (tr.length < 60) return { ...base, status: 'UNAVAILABLE', stages: [], levels: null, evidence: [`Confluence stack needs at least 60 closed candles; ${tr.length} supplied.`] };

  const a = atrOf(tr, o), buf = bufferOf(tr, o, cfg);
  const n = tr.length, last = tr[n - 1];
  const swings = swingPoints(tr, cfg.swingSpan);
  const highs = swings.filter((w) => w.kind === 'HIGH'), lows = swings.filter((w) => w.kind === 'LOW');
  const tol = a ? 0.35 * a : Math.abs(last.close) * 1e-6;

  const trendline = findTrendlineUp(tr, lows.slice(-12), a, cfg);
  let engulfIdx = -1;
  for (let i = n - 1; i >= Math.max(1, n - 6); i--) if (isEngulfingUp(tr, i)) { engulfIdx = i; break; }
  const zoneSwing = engulfIdx >= 0 ? [...lows].reverse().find((w) => w.index < engulfIdx) || null : [...lows].reverse()[0] || null;
  const zone = zoneSwing ? { low: zoneSwing.price, high: tr[zoneSwing.index].high } : null;
  const zoneOk = !!(zone && engulfIdx >= 0 && (n - 1 - zoneSwing.index) <= 60 &&
    tr[engulfIdx].low <= zone.high + tol && tr[engulfIdx].low >= zone.low - tol);
  const structEvent = findStructureEvent(tr, swings, 120);
  const structOk = !!(structEvent && (engulfIdx < 0 || structEvent.index <= engulfIdx + 1));
  const gaps = bullishFvgs(tr, Math.max(0, n - 80), n - 1, a);
  const gap = [...gaps].reverse().find((g) => g.status !== 'FULLY_MITIGATED') || null;
  const engulfOk = engulfIdx >= 0;

  const stages = [
    stage('TRENDLINE_THIRD_TOUCH', 'Ascending trendline — third touch', !!trendline, trendline ? tr[trendline.touches[2].index].time : null,
      trendline ? `Rising trendline through swing lows ${round(trendline.touches[0].price)}, ${round(trendline.touches[1].price)}, ${round(trendline.touches[2].price)}; third touch at ${iso(tr[trendline.touches[2].index].time)}, no close broke the line.` : 'No 3-touch rising trendline with a recent third touch.'),
    stage('SUPPORT_DEMAND_ZONE', 'Support / demand zone reaction', zoneOk, zoneSwing ? tr[zoneSwing.index].time : null,
      zoneOk ? `Demand zone ${round(zone.low)}–${round(zone.high)}; the engulfing bar reacted inside it.` : zone ? `Nearest demand zone ${round(zone.low)}–${round(zone.high)} is not yet being reacted to by an engulfing bar.` : 'No confirmed demand zone.'),
    stage('STRUCTURE_BOS_MSS', 'Structure aligned (BOS / MSS)', structOk, structEvent ? tr[structEvent.index].time : null,
      structOk ? `${structEvent.kind} close at ${round(tr[structEvent.index].close)} through ${round(structEvent.level)}.` : 'No BOS/MSS close in the lookback.'),
    stage('FVG', 'Live fair value gap', !!gap, gap ? gap.formedAt : null,
      gap ? `Bullish FVG ${round(gap.lower)}–${round(gap.upper)} (${gap.status.toLowerCase().replace(/_/g, ' ')}).` : 'No live FVG in the last 80 bars.'),
    stage('ENGULFING_CONFIRMATION', 'Bullish engulfing confirming entry', engulfOk, engulfOk ? tr[engulfIdx].time : null,
      engulfOk ? `Bullish engulfing closed at ${round(tr[engulfIdx].close)}.` : 'Waiting for a bullish engulfing confirmation candle.')
  ];
  const satisfied = stages.filter((s2) => s2.satisfied).map((s2) => s2.key);
  const count = satisfied.length;

  const entry = engulfOk ? tr[engulfIdx].close : null;
  const anchorCandidates = [];
  if (zone) anchorCandidates.push(zone.low);
  if (trendline) anchorCandidates.push(trendline.valueAt(engulfOk ? engulfIdx : n - 1));
  const anchorLow = anchorCandidates.length ? Math.min(...anchorCandidates) : (zoneSwing ? zoneSwing.price : null);
  const stop = anchorLow !== null && Number.isFinite(anchorLow) ? anchorLow - buf : null;
  const tpSwings = entry !== null ? highs.filter((w) => w.index <= (engulfOk ? engulfIdx : n - 1) && w.price > entry) : highs.filter((w) => w.price > last.close);
  const tpPrice = tpSwings.length ? Math.max(...tpSwings.map((w) => w.price)) : null;
  const levels = {
    entry: entry !== null ? round(entry) : null,
    entryBasis: engulfOk ? 'Bullish engulfing close (entry confirmation)' : 'No engulfing confirmation yet — no entry reference',
    stop: stop !== null ? round(stop) : null,
    stopBasis: anchorLow !== null && Number.isFinite(anchorLow) ? `Below the demand/trendline anchor ${round(anchorLow)} by ${round(buf)}` : 'No zone/trendline anchor for a stop',
    takeProfit: tpPrice !== null ? round(tpPrice) : null,
    takeProfitBasis: tpPrice !== null ? `Prior major swing high ${round(tpPrice)} (resistance target)` : 'No swing high beyond the entry — TP left blank',
    confluenceCount: count,
    requiredConfluences: cfg.minConfluences,
    confluencesSatisfied: satisfied,
    trendline: trendline ? {
      touches: trendline.touches.map((w) => ({ index: w.index, time: w.time, price: round(w.price) })),
      slopePerBar: round(trendline.slopePerBar), valueAtLast: round(trendline.valueAt(n - 1))
    } : null,
    demandZone: zone ? { low: round(zone.low), high: round(zone.high) } : null,
    fvg: gap ? { lower: round(gap.lower), upper: round(gap.upper), midpoint: round(gap.midpoint), status: gap.status } : null,
    engulfingAt: engulfOk ? tr[engulfIdx].time : null,
    rewardToRisk: (entry !== null && stop !== null && tpPrice !== null) ? rrOf(entry, stop, tpPrice) : null
  };

  let status = 'NONE';
  if (trendline || engulfOk || count >= 2) status = 'FORMING';
  if (engulfOk && count >= cfg.minConfluences) status = 'CONFIRMED';
  if (status === 'CONFIRMED' && levels.rewardToRisk !== null && levels.rewardToRisk < cfg.minRR) status = 'REJECTED_RR';
  if (engulfOk && anchorLow !== null && Number.isFinite(anchorLow) && last.close < anchorLow) status = 'INVALIDATED';
  return {
    ...base, status, stages, levels, confluenceCount: count, requiredConfluences: cfg.minConfluences, asOfSec: last.time, asOfIso: iso(last.time),
    evidence: [
      `${count} of ${stages.length} confluences present (minimum ${cfg.minConfluences} required): ${satisfied.join(', ') || 'none'}.`,
      'More alignment removes noise; it does not guarantee an outcome and is not a probability.'
    ],
    nextRequiredCondition: status === 'CONFIRMED' || status === 'INVALIDATED' ? null
      : !engulfOk ? `Wait for the bullish engulfing confirmation (${count}/${cfg.minConfluences} confluences so far).`
      : count < cfg.minConfluences ? `Need ${cfg.minConfluences - count} more confluence(s) before the trigger counts.`
      : 'RR below the 1:' + cfg.minRR + ' floor to the swing-high target.'
  };
}
export function analyzeMultipleConfluences(o = {}) {
  const s = o.direction === 'SELL' ? -1 : 1;
  const { candles } = cleanSeries(o.candles);
  const r = confluencesUp({ ...o, candles: flipSeries(candles, s) });
  if (s > 0) return r;
  const L = r.levels || {};
  return {
    ...r, direction: 'SELL',
    levels: {
      ...L,
      entry: unflip(L.entry, s), stop: unflip(L.stop, s), takeProfit: unflip(L.takeProfit, s),
      entryBasis: 'Bearish engulfing close (entry confirmation)',
      stopBasis: L.stop !== null && L.stop !== undefined ? 'Above the supply/trendline anchor (mirrored) by the structure buffer' : L.stopBasis,
      takeProfitBasis: L.takeProfit !== null && L.takeProfit !== undefined ? 'Prior major swing low (support target)' : L.takeProfitBasis,
      trendline: L.trendline ? { touches: L.trendline.touches.map((t) => ({ ...t, price: unflip(t.price, s) })), slopePerBar: unflip(L.trendline.slopePerBar, s), valueAtLast: unflip(L.trendline.valueAtLast, s) } : null,
      demandZone: L.demandZone ? unflipZone(L.demandZone.low, L.demandZone.high, s) : null,
      fvg: L.fvg ? { lower: unflip(L.fvg.upper, s), upper: unflip(L.fvg.lower, s), midpoint: unflip(L.fvg.midpoint, s), status: L.fvg.status } : null
    },
    stages: (r.stages || []).map((st) => ({ ...st, label: st.label.replace(/Ascending/g, 'Descending').replace(/Bullish/g, 'Bearish').replace(/bullish/g, 'bearish').replace(/demand/g, 'supply') })),
    evidence: (r.evidence || []).map((e) => e.replace(/Bullish/g, 'Bearish').replace(/bullish/g, 'bearish'))
  };
}
export const analyzeConfluences = analyzeMultipleConfluences;


/* ================================================================
 * 8 · FVG Execution Model (chart 8)
 *
 *   Identify Market Structure → Confirm BOS / CHoCH → Spot Strong
 *   Displacement → Identify Fair Value Gap → Wait for Price
 *   Retracement → Confirm Lower Timeframe MSS → Entry from FVG Zone
 *
 * Written bullish-up and mirrored. The chain is searched most-recent
 * first: a structure break (close through the last confirmed swing),
 * classified BOS when the prevailing structure was already bullish and
 * CHoCH when it flips a bearish/ranging structure; a detected strong
 * displacement leg starting at that break; the (live) FVG inside the
 * leg; a retracement that trades into the gap without a close through
 * its far edge; and an MSS on the lower timeframe inside the
 * retracement window. Entry is the FVG 50 % midpoint (consequent
 * encroachment); the stop sits beyond the far edge of the gap, and TP
 * at the prior major swing high/low. Without lower-timeframe candles
 * the model can reach FORMING but never CONFIRMED — the LTF MSS stage
 * is reported missing, not assumed. A liquidity sweep before the leg
 * is reported as context when present (key concept), but the model
 * steps do not require it, so it never gates the entry stage.
 * ================================================================ */
function prevailingTrendAt(tr, swings, atIndex) {
  const known = swings.filter((w) => w.confirmedAt <= tr[atIndex].time);
  const H = known.filter((w) => w.kind === 'HIGH'), L = known.filter((w) => w.kind === 'LOW');
  if (H.length < 2 || L.length < 2) return { trend: 'undetermined', highs: null, lows: null };
  const highs = H[H.length - 1].price > H[H.length - 2].price ? 'HH' : H[H.length - 1].price < H[H.length - 2].price ? 'LH' : 'EH';
  const lows = L[L.length - 1].price > L[L.length - 2].price ? 'HL' : L[L.length - 1].price < L[L.length - 2].price ? 'LL' : 'EL';
  const trend = highs === 'HH' && lows === 'HL' ? 'bullish' : highs === 'LH' && lows === 'LL' ? 'bearish' : 'ranging';
  return { trend, highs, lows };
}
function findLtfMss(ltf, fromTime, toTime) {
  if (!Array.isArray(ltf) || ltf.length < 20) return null;
  const swings = swingPoints(ltf, 2);
  const highs = swings.filter((w) => w.kind === 'HIGH'), lows = swings.filter((w) => w.kind === 'LOW');
  let best = null;
  for (let li = 1; li < lows.length; li++) {
    const ll = lows[li];
    if (!(ll.price < lows[li - 1].price)) continue;
    const internal = lastBefore(highs, ll.index);
    if (!internal) continue;
    for (let j = ll.index + 1; j < ltf.length; j++) {
      if (ltf[j].close > internal.price) {
        if (ltf[j].time >= fromTime && ltf[j].time <= toTime) best = { index: j, time: ltf[j].time, level: internal.price, lowerLow: ll.price };
        break;
      }
    }
  }
  return best;
}
function inferGranularity(tr) {
  const gaps = [];
  for (let i = 1; i < tr.length; i++) { const g = tr[i].time - tr[i - 1].time; if (g > 0) gaps.push(g); }
  if (!gaps.length) return null;
  gaps.sort((x, y) => x - y);
  return gaps[Math.floor(gaps.length / 2)];
}

function fvgModelUp(o = {}) {
  const cfg = cfgOf(o);
  const { candles, ordered } = cleanSeries(o.candles);
  const tr = candles;
  const lowerClean = cleanSeries(o.lowerCandles);
  const ltf = lowerClean.ordered && lowerClean.candles.length >= 20 ? lowerClean.candles : null;
  const base = { engineVersion: PLAYBOOK_ENGINE_VERSION, playbook: 'fvg-execution-model', direction: 'BUY', analysisOnly: true, executionImplied: false, timeframe: o.timeframe || null, lowerTimeframe: o.lowerTimeframe || null };
  if (!ordered) return { ...base, status: 'UNAVAILABLE', stages: [], levels: null, evidence: ['Candle times are not strictly increasing.'] };
  if (tr.length < 60) return { ...base, status: 'UNAVAILABLE', stages: [], levels: null, evidence: [`FVG execution model needs at least 60 closed candles; ${tr.length} supplied.`] };

  const a = atrOf(tr, o), buf = bufferOf(tr, o, cfg);
  const n = tr.length, last = tr[n - 1];
  const swings = swingPoints(tr, cfg.swingSpan);
  const highs = swings.filter((w) => w.kind === 'HIGH'), lows = swings.filter((w) => w.kind === 'LOW');

  /* candidate structure breaks, most recent first */
  const breaks = [];
  for (let i = 1; i < n; i++) {
    const target = [...highs].reverse().find((w) => w.index < i && w.confirmedAt <= tr[i].time);
    if (target && tr[i - 1].close <= target.price && tr[i].close > target.price) breaks.push({ index: i, level: target.price, swing: target });
  }
  let cand = null;
  for (let bi = breaks.length - 1; bi >= 0 && !cand; bi--) {
    const ev = breaks[bi];
    const disp = detectDisplacement({ candles: tr, fromIndex: ev.index, untilIndex: Math.min(n - 1, ev.index + cfg.fvgDisplacementWindowBars), direction: 'BUY', atr: a });
    if (!disp.detected) continue;
    const gaps = bullishFvgs(tr, disp.leg.startIndex - 1, Math.min(n - 1, disp.leg.endIndex + 2), a);
    if (!gaps.length) continue;
    const byFormed = [...gaps].sort((x, y) => x.formedAt - y.formedAt);
    const gap = byFormed.find((g) => g.status !== 'FULLY_MITIGATED') || byFormed[0];
    cand = { ev, disp, gap };
  }

  const noneStages = (detail) => [
    stage('MARKET_STRUCTURE', 'Market structure identified', false, null, detail),
    stage('BOS_CHOCH', 'BOS / CHoCH confirmed', false, null, 'No qualifying structure break with displacement yet.'),
    stage('DISPLACEMENT', 'Strong displacement', false, null, 'Blocked.'),
    stage('FVG', 'Fair value gap identified', false, null, 'Blocked.'),
    stage('RETRACEMENT', 'Price retracement into the FVG zone', false, null, 'Blocked.'),
    stage('LTF_MSS', 'Lower timeframe MSS confirmation', false, null, 'Blocked.'),
    stage('ENTRY_FROM_FVG', 'Entry from the FVG zone', false, null, 'Blocked.')
  ];
  if (!cand) {
    return { ...base, status: 'NONE', stages: noneStages('No BOS/CHoCH + displacement + FVG chain in the supplied history.'), levels: null, breakKind: null, asOfSec: last.time, asOfIso: iso(last.time), evidence: ['FVG execution sequence has not started.'], nextRequiredCondition: 'Wait for a BOS/CHoCH close with a strong displacement leg that leaves a fair value gap.' };
  }
  const { ev, disp, gap } = cand;
  const prev = prevailingTrendAt(tr, swings, ev.index);
  const kind = prev.trend === 'bullish' ? 'BOS' : 'CHoCH';
  const structureOk = prev.trend === 'bullish' || prev.trend === 'bearish';

  /* optional liquidity context: sweep of a confirmed swing low before the leg */
  let liquiditySweep = null;
  for (let i = disp.leg.startIndex - 1; i >= Math.max(1, disp.leg.startIndex - 40); i--) {
    const c = tr[i];
    const pool = [...lows].reverse().find((w) => w.confirmedAt <= c.time && c.low < w.price && c.close > w.price);
    if (pool) { liquiditySweep = { level: pool.price, extreme: c.low, time: c.time }; break; }
  }

  /* invalidation: a close through the far (lower) edge of the gap after it formed */
  let invalidAt = null;
  for (let i = gap.index + 1; i < n; i++) if (tr[i].close < gap.lower) { invalidAt = i; break; }
  const retracementOk = gap.firstTouchTime !== null && invalidAt === null;
  const ltfFrom = gap.firstTouchTime !== null ? gap.firstTouchTime : gap.formedAt;
  const ltfMss = ltf ? findLtfMss(ltf, ltfFrom, last.time) : null;
  const entryOk = retracementOk && !!ltfMss && gap.retracedToMidpoint && invalidAt === null;

  const priorHighs = highs.filter((w) => w.index < disp.leg.startIndex);
  let tpPrice = priorHighs.length ? Math.max(...priorHighs.map((w) => w.price)) : null;
  if (tpPrice === null || !(tpPrice > gap.midpoint)) {
    const after = highs.filter((w) => w.index > disp.leg.endIndex && w.price > gap.midpoint);
    tpPrice = after.length ? Math.max(...after.map((w) => w.price)) : null;
  }
  const stop = gap.lower - buf;
  const levels = {
    entryZone: { low: round(gap.lower), high: round(gap.upper), midpoint: round(gap.midpoint) },
    entry: round(gap.midpoint),
    entryBasis: '50% FVG midpoint (consequent encroachment) — entry from the FVG zone',
    stop: round(stop),
    stopBasis: `Below the far (lower) edge of the FVG ${round(gap.lower)} by ${round(buf)}; a close through the far edge invalidates the gap`,
    takeProfit: tpPrice !== null ? round(tpPrice) : null,
    takeProfitBasis: tpPrice !== null ? `Prior major swing high ${round(tpPrice)} (resistance target)` : 'No swing high beyond the entry — TP left blank, not invented',
    rewardToRisk: tpPrice !== null ? rrOf(gap.midpoint, stop, tpPrice) : null,
    fvg: { lower: round(gap.lower), upper: round(gap.upper), midpoint: round(gap.midpoint), size: round(gap.size), status: gap.status, filledPct: gap.filledPct, formedAt: gap.formedAt },
    displacement: { detected: true, startTime: disp.leg.startTime, endTime: disp.leg.endTime, extreme: disp.leg.extreme, netTravelAtr: disp.metrics.netTravelAtr },
    breakLevel: round(ev.level),
    liquiditySweep: liquiditySweep ? { level: round(liquiditySweep.level), extreme: round(liquiditySweep.extreme), time: liquiditySweep.time } : null,
    ltfMss: ltfMss ? { time: ltfMss.time, level: round(ltfMss.level) } : null
  };
  const stages = [
    stage('MARKET_STRUCTURE', 'Market structure identified', structureOk, tr[ev.index].time,
      structureOk ? `Prevailing structure was ${prev.trend} (${prev.highs}/${prev.lows}) into the break.` : 'Structure into the break was ranging/undetermined — the BOS/CHoCH classification is weaker.'),
    stage('BOS_CHOCH', 'BOS / CHoCH confirmed', true, tr[ev.index].time,
      `${kind} close ${round(tr[ev.index].close)} through the confirmed swing high ${round(ev.level)}.`),
    stage('DISPLACEMENT', 'Strong displacement', true, disp.leg.endTime, disp.evidence),
    stage('FVG', 'Fair value gap identified', true, gap.formedAt,
      `Bullish FVG ${round(gap.lower)}–${round(gap.upper)} inside the displacement leg (${gap.status.toLowerCase().replace(/_/g, ' ')}, ${gap.filledPct}% filled).`),
    stage('RETRACEMENT', 'Price retracement into the FVG zone', retracementOk, gap.firstTouchTime,
      retracementOk ? `Price retraced into the zone (first touch ${iso(gap.firstTouchTime)}; midpoint ${gap.retracedToMidpoint ? 'reached' : 'not yet reached'}).` : 'Waiting for price to retrace into the FVG zone.'),
    stage('LTF_MSS', 'Lower timeframe MSS confirmation', !!ltfMss, ltfMss ? ltfMss.time : null,
      ltfMss ? `LTF MSS close through ${round(ltfMss.level)} during the retracement window.` : ltf ? 'No LTF MSS inside the retracement window yet.' : 'Lower timeframe candles not supplied — LTF MSS cannot be confirmed (reported missing, not assumed).'),
    stage('ENTRY_FROM_FVG', 'Entry from the FVG zone', entryOk, ltfMss ? ltfMss.time : null,
      entryOk ? `Retracement + LTF MSS confirm entry from the zone; reference entry is the 50% midpoint ${round(gap.midpoint)}.` : 'Blocked: entry needs retracement into the zone plus LTF MSS confirmation.')
  ];
  let status = 'FORMING';
  if (invalidAt !== null) status = 'INVALIDATED';
  else if (structureOk && entryOk) status = (levels.rewardToRisk !== null && levels.rewardToRisk >= cfg.minRR) ? 'CONFIRMED' : 'REJECTED_RR';
  return {
    ...base, status, stages, levels, breakKind: kind, prevailingTrend: prev.trend,
    asOfSec: last.time, asOfIso: iso(last.time), granularitySec: inferGranularity(tr),
    evidence: [
      `${kind} + displacement left a bullish FVG ${round(gap.lower)}–${round(gap.upper)}.`,
      liquiditySweep ? `Context: sell-side liquidity at ${round(liquiditySweep.level)} was swept before the leg.` : 'No pre-leg liquidity sweep in the last 40 bars (context only — not required by the model steps).',
      ltf ? `Lower timeframe: ${o.lowerTimeframe || 'supplied'} candles checked for MSS.` : 'Lower timeframe: not supplied.'
    ],
    nextRequiredCondition: status === 'CONFIRMED' || status === 'INVALIDATED' ? null
      : status === 'REJECTED_RR' ? 'RR below the 1:' + cfg.minRR + ' floor — no plan is confirmed.'
      : !structureOk ? 'Structure into the break is ranging; wait for a determined structure.'
      : !retracementOk ? 'Wait for price to retrace into the FVG zone.'
      : !ltfMss ? ltf ? 'Wait for LTF MSS confirmation inside the retracement.' : 'Supply lower timeframe candles to confirm the LTF MSS.'
      : !gap.retracedToMidpoint ? 'Wait for the retracement to reach the FVG midpoint.'
      : 'Wait for confirmation.'
  };
}
export function analyzeFvgModel(o = {}) {
  const s = o.direction === 'SELL' ? -1 : 1;
  const { candles } = cleanSeries(o.candles);
  const lower = o.lowerCandles ? cleanSeries(o.lowerCandles).candles : o.lowerCandles;
  const r = fvgModelUp({ ...o, candles: flipSeries(candles, s), lowerCandles: lower ? flipSeries(lower, s) : lower });
  if (s > 0) return r;
  const L = r.levels || {};
  return {
    ...r, direction: 'SELL',
    levels: L.entryZone ? {
      ...L,
      entryZone: unflipZone(L.entryZone.low, L.entryZone.high, s),
      entry: unflip(L.entry, s), stop: unflip(L.stop, s), takeProfit: unflip(L.takeProfit, s), breakLevel: unflip(L.breakLevel, s),
      stopBasis: 'Above the far (upper) edge of the FVG (mirrored); a close through the far edge invalidates the gap',
      takeProfitBasis: L.takeProfit !== null && L.takeProfit !== undefined ? 'Prior major swing low (support target)' : L.takeProfitBasis,
      fvg: { lower: unflip(L.fvg.upper, s), upper: unflip(L.fvg.lower, s), midpoint: unflip(L.fvg.midpoint, s), size: L.fvg.size, status: L.fvg.status, filledPct: L.fvg.filledPct, formedAt: L.fvg.formedAt },
      displacement: { ...L.displacement, extreme: unflip(L.displacement.extreme, s) },
      liquiditySweep: L.liquiditySweep ? { level: unflip(L.liquiditySweep.level, s), extreme: unflip(L.liquiditySweep.extreme, s), time: L.liquiditySweep.time } : null,
      ltfMss: L.ltfMss ? { time: L.ltfMss.time, level: unflip(L.ltfMss.level, s) } : null
    } : L,
    prevailingTrend: r.prevailingTrend === 'bullish' ? 'bearish' : r.prevailingTrend === 'bearish' ? 'bullish' : r.prevailingTrend,
    stages: (r.stages || []).map((st) => ({ ...st, label: st.label.replace(/Bullish/g, 'Bearish'), evidence: st.evidence ? st.evidence.replace(/Bullish/g, 'Bearish').replace(/bullish/g, 'bearish') : st.evidence })),
    evidence: (r.evidence || []).map((e) => e.replace(/bullish/g, 'bearish').replace(/sell-side/g, 'buy-side'))
  };
}
export const analyzeFvgExecutionModel = analyzeFvgModel;

/* ================================================================
 * Orchestrator
 * ================================================================ */
export function analyzePlaybooks(o = {}) {
  const frames = normalizeFrames(o.frames || o.candlesByTf || {});
  const cfg = cfgOf(o);
  const primaryTf = TF_ALIASES[String(o.timeframe || '15M').toUpperCase()] || '15M';
  const pick = (...keys) => { for (const k of keys) if (frames[k] && frames[k].length >= 40) return { tf: k, candles: frames[k] }; return null; };
  const primary = pick(primaryTf, '15M', '5M', '1H', '4H', '1D');
  const cupFrame = pick('4H', primaryTf, '1D', '1H');
  /* lower timeframe for the FVG model's LTF-MSS confirmation: the largest
   * supplied frame strictly below the primary timeframe */
  const TF_SECONDS = { '1D': 86400, '4H': 14400, '1H': 3600, '15M': 900, '5M': 300, '1M': 60 };
  const lowerFrame = primary ? Object.entries(frames)
    .filter(([k, v]) => TF_SECONDS[k] !== undefined && TF_SECONDS[k] < TF_SECONDS[primary.tf] && Array.isArray(v) && v.length >= 40)
    .sort((a, b) => TF_SECONDS[b[0]] - TF_SECONDS[a[0]])[0] : null;
  const asOf = {};
  for (const [k, v] of Object.entries(frames)) { const { candles } = cleanSeries(v); if (candles.length) asOf[k] = candles[candles.length - 1].time; }

  const playbooks = [];
  if (primary) {
    for (const direction of ['BUY', 'SELL']) {
      playbooks.push(analyzeStructureLevels({ candles: primary.candles, direction, timeframe: primary.tf, config: cfg, tickSize: o.tickSize }));
      playbooks.push(analyzeIctOte({ candles: primary.candles, direction, timeframe: primary.tf, config: cfg, tickSize: o.tickSize }));
      playbooks.push(analyzeEmaCrossover({ candles: primary.candles, direction, timeframe: primary.tf, config: cfg, tickSize: o.tickSize }));
      playbooks.push(analyzeMacdModel({ candles: primary.candles, direction, timeframe: primary.tf, config: cfg, tickSize: o.tickSize }));
      playbooks.push(analyzeMultipleConfluences({ candles: primary.candles, direction, timeframe: primary.tf, config: cfg, tickSize: o.tickSize }));
      playbooks.push(analyzeFvgModel({ candles: primary.candles, lowerCandles: lowerFrame ? lowerFrame[1] : null, direction, timeframe: primary.tf, lowerTimeframe: lowerFrame ? lowerFrame[0] : null, config: cfg, tickSize: o.tickSize }));
    }
  }
  if (cupFrame) playbooks.push(analyzeCupAndHandle({ candles: cupFrame.candles, timeframe: cupFrame.tf, config: cfg }));
  playbooks.push(analyzeMtfLadder({ frames, config: cfg, tickSize: o.tickSize }));

  return {
    engineVersion: PLAYBOOK_ENGINE_VERSION,
    symbol: o.symbol || null,
    primaryTimeframe: primary ? primary.tf : null,
    availableFrames: Object.keys(frames),
    asOfByTimeframe: asOf,
    available: playbooks.length > 0 && !!primary,
    analysisOnly: true,
    executionImplied: false,
    playbooks,
    note: 'Levels are anchored to confirmed swing/sweep structure on closed candles. Missing structure ⇒ missing level (null), never an invented pip distance. Analysis only — nothing here is an order.'
  };
}
