/* ================================================================
 * Market Intelligence — historical research / walk-forward evaluation
 * (ANALYSIS ONLY; results describe the past and promise nothing)
 *
 * Bias controls:
 *  - Look-ahead: at evaluation bar t every timeframe is cut to candles that had
 *    CLOSED by t's close (closedOnly with now = close of t); the engine never
 *    sees a later candle. The test suite checks that appending future candles
 *    does not change a past reading.
 *  - Leakage: chronological train / validation / test segments with an embargo
 *    of `horizonBars` between them, so no outcome window straddles a boundary.
 *  - No optimisation here. Rules are fixed (INTEL_RULES.version is recorded);
 *    any future tuning must use train/validation only and report test once.
 *  - Repainting: structure uses confirmed pivots only (pricestructure.js).
 *  - Survivorship: the instrument list is whatever the caller passes; the
 *    report records it. Delisted instruments are not reconstructed.
 *  - Reproducibility: deterministic; the report carries a sha256 of the inputs.
 * ================================================================ */

import { createHash } from 'node:crypto';
import { analyzeInstrument, TF_SEC, INTEL_RULES, DIRECTIONAL } from './engine.js';
import { atr } from '../indicators.js';

const DIR_CLASSES = ['BULLISH', 'BEARISH'];
const round = (v, d = 4) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);
const ratio = (a, b) => (b ? a / b : null);

export function inputsHash(framesByTf) {
  const h = createHash('sha256');
  for (const tf of Object.keys(framesByTf).sort()) {
    h.update(tf);
    for (const c of framesByTf[tf]) h.update(`${c.time},${c.open},${c.high},${c.low},${c.close};`);
  }
  return h.digest('hex');
}

/** Outcome label for a forward window: UP / DOWN beyond k·ATR, else FLAT. */
export function outcomeLabel(entry, exit, atrValue, k = 0.5) {
  const move = exit - entry;
  if (!Number.isFinite(atrValue) || atrValue <= 0) return null;
  return move > k * atrValue ? 'UP' : move < -k * atrValue ? 'DOWN' : 'FLAT';
}

/**
 * Walk forward over the analysis timeframe.
 * @param {object} p
 * @param {{symbol:string, category:string, volumeKind?:string}} p.instrument
 * @param {Record<string, Array>} p.candlesByTf  full closed history per timeframe key
 * @param {string} p.analysisTimeframe
 * @param {number} [p.horizonBars=12]  forward window in analysis-timeframe bars
 * @param {number} [p.step=1]          evaluate every `step` bars
 * @param {number} [p.window=300]      candles per timeframe given to the engine at each step
 * @param {number} [p.warmup=120]      analysis bars skipped before the first evaluation
 */
export function walkForward({ instrument, candlesByTf, analysisTimeframe = '1H', horizonBars = 12, step = 1, window = 300, warmup = 120, atrK = 0.5, rules = INTEL_RULES }) {
  const base = candlesByTf[analysisTimeframe];
  if (!Array.isArray(base) || base.length < warmup + horizonBars + 1) return { ok: false, reason: 'INSUFFICIENT_HISTORY', bars: Array.isArray(base) ? base.length : 0 };
  const sec = TF_SEC[analysisTimeframe];
  const points = [];
  const cursors = Object.fromEntries(Object.keys(candlesByTf).map((tf) => [tf, 0]));
  for (let t = warmup; t < base.length - horizonBars; t += step) {
    const nowMs = (base[t].time + sec) * 1000; /* the moment bar t closed */
    const frames = {};
    for (const [tf, rows] of Object.entries(candlesByTf)) {
      const tsec = TF_SEC[tf];
      let i = cursors[tf];
      while (i < rows.length && rows[i].time + tsec <= nowMs / 1000) i++;
      cursors[tf] = i;
      frames[tf] = { candles: rows.slice(Math.max(0, i - window), i), source: 'historical', fetchedAt: nowMs };
    }
    const r = analyzeInstrument({ instrument: { ...instrument, symbol: instrument.symbol, marketOpen: true }, frames, nowMs, analysisTimeframe, rules });
    const a = atr(base.slice(Math.max(0, t - 50), t + 1), 14);
    const label = outcomeLabel(base[t].close, base[t + horizonBars].close, a, atrK);
    const prev = t - horizonBars >= 0 ? base[t].close - base[t - horizonBars].close : null;
    const prim = r.timeframes.find((x) => x.timeframe === analysisTimeframe);
    points.push({
      index: t, time: base[t].time, classification: r.classification, confidence: r.confidence, evidenceScore: r.evidenceScore, label,
      forwardReturnPct: (100 * (base[t + horizonBars].close - base[t].close)) / base[t].close,
      naive: prev == null ? null : prev > 0 ? 'BULLISH' : prev < 0 ? 'BEARISH' : 'NEUTRAL',
      regime: prim && prim.status === 'OK' ? (prim.votes.adxStrength != null && prim.votes.adxStrength >= 0.5 ? 'trending' : 'ranging') + '/' + (prim.volatility || 'unknown') : 'unknown',
      families: Object.fromEntries(DIRECTIONAL.map((k) => [k, r.components && r.components[k] ? r.components[k].score : null]))
    });
  }
  return { ok: true, points };
}

/** Chronological split with an embargo of `gap` evaluation points between segments. */
export function chronologicalSplit(points, { train = 0.6, validation = 0.2, gap = 0 } = {}) {
  const n = points.length;
  const a = Math.floor(n * train), b = Math.floor(n * (train + validation));
  return {
    train: points.slice(0, Math.max(0, a - gap)),
    validation: points.slice(a, Math.max(a, b - gap)),
    test: points.slice(b)
  };
}

/** Metrics for one segment. Directional calls: BULLISH -> UP, BEARISH -> DOWN. */
export function metrics(points, { predict = (p) => p.classification } = {}) {
  const valid = points.filter((p) => p.label);
  const calls = valid.filter((p) => DIR_CLASSES.includes(predict(p)));
  const tp = { BULLISH: 0, BEARISH: 0 }, fp = { BULLISH: 0, BEARISH: 0 };
  for (const p of calls) { const c = predict(p); if ((c === 'BULLISH' && p.label === 'UP') || (c === 'BEARISH' && p.label === 'DOWN')) tp[c]++; else fp[c]++; }
  const actualUp = valid.filter((p) => p.label === 'UP').length, actualDown = valid.filter((p) => p.label === 'DOWN').length;
  const moves = actualUp + actualDown;
  const correctDir = calls.filter((p) => (predict(p) === 'BULLISH' ? p.forwardReturnPct > 0 : p.forwardReturnPct < 0)).length;
  const missed = valid.filter((p) => p.label !== 'FLAT' && !DIR_CLASSES.includes(predict(p))).length;
  const nonMoves = valid.length - moves;
  const falseAlarms = calls.filter((p) => p.label === 'FLAT').length;
  const confusion = {};
  for (const p of valid) { const c = predict(p); confusion[c] = confusion[c] || { UP: 0, DOWN: 0, FLAT: 0 }; confusion[c][p.label]++; }
  return {
    evaluated: valid.length, directionalCalls: calls.length, callRate: round(ratio(calls.length, valid.length)),
    accuracy: round(ratio(tp.BULLISH + tp.BEARISH + valid.filter((p) => !DIR_CLASSES.includes(predict(p)) && p.label === 'FLAT').length, valid.length)),
    precision: { BULLISH: round(ratio(tp.BULLISH, tp.BULLISH + fp.BULLISH)), BEARISH: round(ratio(tp.BEARISH, tp.BEARISH + fp.BEARISH)) },
    recall: { BULLISH: round(ratio(tp.BULLISH, actualUp)), BEARISH: round(ratio(tp.BEARISH, actualDown)) },
    falsePositiveRate: round(ratio(fp.BULLISH + fp.BEARISH, calls.length)),
    falseAlarmOnFlatRate: round(ratio(falseAlarms, nonMoves)),
    falseNegativeRate: round(ratio(missed, moves)),
    directionalAccuracy: round(ratio(correctDir, calls.length)),
    confusion
  };
}

/** Observed hit rate per evidence-strength bin. Reported as observed frequency; not a calibration claim. */
export function calibration(points, bins = [0, 20, 40, 60, 80, 101]) {
  const out = [];
  for (let i = 0; i < bins.length - 1; i++) {
    const inBin = points.filter((p) => p.label && DIR_CLASSES.includes(p.classification) && p.confidence >= bins[i] && p.confidence < bins[i + 1]);
    const hits = inBin.filter((p) => (p.classification === 'BULLISH' ? p.label === 'UP' : p.label === 'DOWN')).length;
    out.push({ bin: `${bins[i]}-${Math.min(100, bins[i + 1])}`, n: inBin.length, observedHitRate: round(ratio(hits, inBin.length)) });
  }
  return out;
}

export function byGroup(points, keyFn) {
  const groups = {};
  for (const p of points) { const k = keyFn(p); (groups[k] = groups[k] || []).push(p); }
  return Object.fromEntries(Object.entries(groups).map(([k, ps]) => [k, metrics(ps)]));
}

/** Per indicator family: how often its sign matched the outcome when it voted (|score| >= 0.2). */
export function familyAgreement(points) {
  const out = {};
  for (const k of DIRECTIONAL) {
    const votes = points.filter((p) => p.label && p.label !== 'FLAT' && p.families[k] != null && Math.abs(p.families[k]) >= 0.2);
    const agree = votes.filter((p) => (p.families[k] > 0 ? p.label === 'UP' : p.label === 'DOWN')).length;
    out[k] = { votes: votes.length, agreementRate: round(ratio(agree, votes.length)) };
  }
  return out;
}

export function researchReport({ instrument, candlesByTf, analysisTimeframe = '1H', horizonBars = 12, step = 1, window = 300, warmup = 120, split = { train: 0.6, validation: 0.2 } }) {
  const wf = walkForward({ instrument, candlesByTf, analysisTimeframe, horizonBars, step, window, warmup });
  const header = {
    schema: 'shelricktech-intel-research-v1', symbol: instrument.symbol, category: instrument.category, analysisTimeframe, horizonBars, step,
    rulesVersion: INTEL_RULES.version, inputsSha256: inputsHash(candlesByTf), instruments: [instrument.symbol],
    disclaimer: 'Historical analytical performance on past data. It is not a forecast and does not guarantee future results.'
  };
  if (!wf.ok) return { ...header, ok: false, reason: wf.reason, bars: wf.bars };
  const gap = Math.ceil(horizonBars / step);
  const seg = chronologicalSplit(wf.points, { ...split, gap });
  const seg2 = Object.fromEntries(Object.entries(seg).map(([k, ps]) => [k, {
    from: ps.length ? new Date(ps[0].time * 1000).toISOString() : null, to: ps.length ? new Date(ps[ps.length - 1].time * 1000).toISOString() : null,
    engine: metrics(ps), naiveBaseline: metrics(ps, { predict: (p) => p.naive })
  }]));
  return {
    ...header, ok: true, evaluationPoints: wf.points.length, embargoPoints: gap,
    segments: seg2,
    calibration: { test: calibration(seg.test), note: 'Observed frequencies per evidence-strength bin; the score is not calibrated as a probability.' },
    byRegime: byGroup(seg.test, (p) => p.regime),
    familyAgreement: familyAgreement(seg.test),
    classificationCounts: wf.points.reduce((m, p) => ((m[p.classification] = (m[p.classification] || 0) + 1), m), {})
  };
}
