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
import { apiTimeframe, canonicalTimeframe } from '../signalcontract.js';
import { outcomePath } from './outcomes.js';

const DIR_CLASSES = ['BULLISH', 'BEARISH'];
const directionalClass = value => value === 'BUY' ? 'BULLISH' : value === 'SELL' ? 'BEARISH' : value;
const round = (v, d = 4) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);
const ratio = (a, b) => (b ? a / b : null);
const normalizedFrames = (framesByTf) => {
  const out = {};
  for (const [key, rows] of Object.entries(framesByTf || {})) {
    const tf = apiTimeframe(key); if (!tf || Object.hasOwn(out, tf)) return null;
    out[tf] = rows;
  }
  return out;
};
const historicalRows = (rows) => {
  if (!Array.isArray(rows)) return null;
  const out = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') return null;
    const raw = row.time ?? row.epoch, time = Number(raw) > 1e12 ? Number(raw) / 1000 : Number(raw);
    if (!Number.isSafeInteger(time) || time <= 0 || (out.length && time <= out[out.length - 1].time) || ![row.open, row.high, row.low, row.close].every(v => typeof v === 'number' && Number.isFinite(v) && v > 0) || row.high < Math.max(row.open, row.close, row.low) || row.low > Math.min(row.open, row.close, row.high)) return null;
    if (row.volume != null && row.volume !== '' && (typeof row.volume !== 'number' || !Number.isFinite(row.volume) || row.volume < 0)) return null;
    out.push({ time, open: row.open, high: row.high, low: row.low, close: row.close, ...(row.volume != null && row.volume !== '' ? { volume: row.volume } : {}) });
  }
  return out;
};
const scorable = (p) => !!p.label && p.pathValid !== false && !['INVALID_DATA', 'UNAVAILABLE', 'STALE'].includes(p.signalClassification || p.classification);

export function inputsHash(framesByTf) {
  const h = createHash('sha256'), frames = normalizedFrames(framesByTf);
  if (!frames) return null;
  for (const tf of Object.keys(frames).sort()) {
    h.update(tf);
    if (!Array.isArray(frames[tf])) { h.update('INVALID;'); continue; }
    for (const c of frames[tf]) h.update(`${c?.time ?? c?.epoch ?? ''},${c?.open ?? ''},${c?.high ?? ''},${c?.low ?? ''},${c?.close ?? ''},${c?.volume ?? ''};`);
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
  analysisTimeframe = apiTimeframe(analysisTimeframe);
  if (!analysisTimeframe || !TF_SEC[analysisTimeframe]) return { ok: false, reason: 'INVALID_TIMEFRAME', bars: 0 };
  candlesByTf = normalizedFrames(candlesByTf);
  if (!candlesByTf) return { ok: false, reason: 'INVALID_TIMEFRAME', bars: 0 };
  const rawBase = candlesByTf[analysisTimeframe], base = historicalRows(rawBase);
  if (rawBase !== undefined && base === null) return { ok: false, reason: 'INVALID_CANDLES', bars: Array.isArray(rawBase) ? rawBase.length : 0 };
  if (!base || base.length < warmup + horizonBars + 1) return { ok: false, reason: 'INSUFFICIENT_HISTORY', bars: base?.length || 0 };
  const sec = TF_SEC[analysisTimeframe];
  candlesByTf = Object.fromEntries(Object.entries(candlesByTf).map(([tf, rows]) => [tf, historicalRows(rows)]));
  const points = [];
  const cursors = Object.fromEntries(Object.keys(candlesByTf).map((tf) => [tf, 0]));
  for (let t = warmup; t < base.length - horizonBars; t += step) {
    const nowMs = (base[t].time + sec) * 1000; /* the moment bar t closed */
    const frames = {};
    for (const [tf, rows] of Object.entries(candlesByTf)) {
      if (!rows) { frames[tf] = { error: 'INVALID_CANDLES', source: 'historical', fetchedAt: nowMs }; continue; }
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
    const path = base.slice(t + 1, t + horizonBars + 1);
    const diagnostics = outcomePath(base[t].close, path, { sec, baseTime: base[t].time, classification: r.classification, horizonBars });
    points.push({
      index: t, time: base[t].time, classification: r.classification, signalClassification: r.signalClassification, confidence: r.confidence, evidenceScore: r.evidenceScore, label: diagnostics.pathValid ? label : null,
      ...diagnostics,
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
export function metrics(points, { predict: rawPredict = (p) => p.classification } = {}) {
  const predict = p => directionalClass(rawPredict(p));
  const valid = points.filter(scorable);
  const average = (key) => { const xs = valid.map(p => p[key]).filter(Number.isFinite); return { n: xs.length, mean: xs.length ? round(xs.reduce((a,b) => a+b,0) / xs.length) : null }; };
  const invalid = points.filter(p => p.signalClassification === 'INVALID_DATA' || p.classification === 'INVALID_DATA' || p.pathValid === false).length;
  const stale = points.filter(p => (p.signalClassification || p.classification) === 'STALE').length;
  const unavailable = points.filter(p => (p.signalClassification || p.classification) === 'UNAVAILABLE').length;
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
    evaluated: valid.length, observations: points.length, invalid, stale, unavailable, skipped: points.length - valid.length, directionalCalls: calls.length, callRate: round(ratio(calls.length, valid.length)),
    averageMovementPct: average('movementPct'), averageForwardReturnPct: average('forwardReturnPct'), averageMfePct: average('mfePct'), averageMaePct: average('maePct'), averagePathDrawdownPct: average('pathDrawdownPct'), maxPathDrawdownPct: (() => { const xs = valid.map(p => p.pathDrawdownPct).filter(Number.isFinite); return xs.length ? round(Math.max(...xs)) : null; })(),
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
    const inBin = points.filter((p) => scorable(p) && DIR_CLASSES.includes(directionalClass(p.classification)) && p.confidence >= bins[i] && p.confidence < bins[i + 1]);
    const hits = inBin.filter((p) => (directionalClass(p.classification) === 'BULLISH' ? p.label === 'UP' : p.label === 'DOWN')).length;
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
    const votes = points.filter((p) => scorable(p) && p.label !== 'FLAT' && p.families?.[k] != null && Math.abs(p.families[k]) >= 0.2);
    const agree = votes.filter((p) => (p.families[k] > 0 ? p.label === 'UP' : p.label === 'DOWN')).length;
    out[k] = { votes: votes.length, agreementRate: round(ratio(agree, votes.length)) };
  }
  return out;
}

export function researchReport({ instrument, candlesByTf, analysisTimeframe = '1H', horizonBars = 12, step = 1, window = 300, warmup = 120, split = { train: 0.6, validation: 0.2 } }) {
  const wf = walkForward({ instrument, candlesByTf, analysisTimeframe, horizonBars, step, window, warmup });
  const header = {
    schema: 'shelricktech-intel-research-v1', symbol: instrument.symbol, category: instrument.category, analysisTimeframe: apiTimeframe(analysisTimeframe) || analysisTimeframe, canonicalTimeframe: canonicalTimeframe(analysisTimeframe), horizonBars, step,
    rulesVersion: INTEL_RULES.version, inputsSha256: inputsHash(candlesByTf), instruments: [instrument.symbol],
    sample: { instrument: instrument.symbol, timeframe: apiTimeframe(analysisTimeframe) || analysisTimeframe, model: 'market-intelligence', source: 'caller-supplied historical candles; no independent provider verification', observations: wf.points?.length || 0, period: wf.points?.length ? { from: new Date(wf.points[0].time * 1000).toISOString(), to: new Date(wf.points[wf.points.length - 1].time * 1000).toISOString() } : null },
    assumptions: ['Horizon counts observed bars; session gaps are not interpolated and are reported.', 'MFE/MAE are favorable/adverse percentage extremes for directional calls; they do not imply execution or intrabar order.', 'Path drawdown uses closes only and follows the call direction; costs, slippage, and fills are not modeled.', 'Invalid, unavailable and stale readings are excluded from scoring and counted separately.'],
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
    byClassification: byGroup(seg.test, (p) => p.classification),
    bySignalClassification: byGroup(seg.test, (p) => p.signalClassification || p.classification),
    byTimeframe: { [apiTimeframe(analysisTimeframe) || analysisTimeframe]: metrics(seg.test) },
    byInstrument: { [instrument.symbol]: metrics(seg.test) },
    familyAgreement: familyAgreement(seg.test),
    classificationCounts: wf.points.reduce((m, p) => ((m[p.classification] = (m[p.classification] || 0) + 1), m), {}),
    signalClassificationCounts: wf.points.reduce((m, p) => { const k = p.signalClassification || p.classification; m[k] = (m[k] || 0) + 1; return m; }, {})
  };
}
