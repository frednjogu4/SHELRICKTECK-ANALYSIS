/* ================================================================
 * Market Intelligence — multi-timeframe evidence engine (ANALYSIS ONLY)
 *
 * Input: closed candles per timeframe for ONE instrument (already fetched by
 * the caller; this module never fetches, never orders, never stores).
 * Output: a timeframe alignment matrix, per-family evidence, a classification
 * (BULLISH / BEARISH / NEUTRAL / WAIT / UNAVAILABLE) and a full explanation.
 *
 * This is a MARKET-CONDITION classification. It is not a BUY/SELL trade signal,
 * does not pass the #147 signal gates, and nothing reads it to place, size or
 * close an order. BUY/SELL stays with the gated engine (server/lib/signalgates.js).
 *
 * Scoring (docs/MARKET_INTELLIGENCE_AUDIT_AND_PLAN.md §5):
 *  - Indicators are grouped into FAMILIES; each family casts ONE normalised
 *    vote in [-1, 1], so correlated indicators (RSI, Stochastic, Williams %R,
 *    CCI...) are never counted as independent confirmations.
 *  - A family with no usable data is MISSING (null). Missing is reported and
 *    lowers coverage; it is never scored as negative evidence.
 *  - Weights are INITIAL RESEARCH WEIGHTS, not validated predictive weights.
 *  - The score is evidence strength 0–100, NOT a probability. Nothing here is
 *    statistically calibrated (see intel/research.js for the measurement).
 * ================================================================ */

import { indicatorSnapshot } from './indicatorsuite.js';
import { maStrategy } from '../mastrategy.js';
import { structureSnapshot } from './pricestructure.js';
import { assessCandles, crossTimeframeCheck, DQ_RULES } from './dataquality.js';
import { canonicalTimeframe, apiTimeframe, signalClassification, invalidCandleReason } from '../signalcontract.js';

export const READ_ONLY_FLAGS = Object.freeze({
  mode: 'ANALYSIS_ONLY', executionAvailable: false, automaticEntries: false, automaticClosures: false, realExecution: false
});

export const TIMEFRAMES = Object.freeze([
  { key: '1D', sec: 86400 }, { key: '4H', sec: 14400 }, { key: '2H', sec: 7200 }, { key: '1H', sec: 3600 },
  { key: '30M', sec: 1800 }, { key: '15M', sec: 900 }, { key: '5M', sec: 300 }, { key: '1M', sec: 60 }
]);
export const TF_SEC = Object.freeze(Object.fromEntries(TIMEFRAMES.map((t) => [t.key, t.sec])));
export const TF_ORDER = Object.freeze(TIMEFRAMES.map((t) => t.key));

/** Initial research weights (percent). Directional families vote a sign; context families scale strength. */
export const WEIGHTS = Object.freeze({
  higherTimeframe: 20, priceAction: 20, momentum: 15, trendStrength: 10, volume: 10, supportResistance: 10, // directional (85)
  volatility: 10, dataQuality: 5 // context (15)
});
export const DIRECTIONAL = Object.freeze(['higherTimeframe', 'priceAction', 'momentum', 'trendStrength', 'volume', 'supportResistance']);

/** Research defaults for the classification. Not optimised; recorded with every reading. */
export const INTEL_RULES = Object.freeze({
  version: 'intel-rules-2026-12-25',
  minBars: 60,                 // per timeframe: EMA50 + ATR14 + ADX(2x14+1) warm-up
  candlesPerTimeframe: 300,    // requested per frame: EMA200 + Ichimoku (78) + regime windows
  directionalThreshold: 25,    // |evidence score| needed for BULLISH / BEARISH
  minConfidence: 30,           // evidence strength needed for BULLISH / BEARISH
  minCoverage: 0.5,            // below: UNAVAILABLE
  waitCoverage: 0.7,           // below: WAIT (too much evidence missing)
  conflictWait: 0.35,          // share of directional evidence mass opposing the result
  htfOpposeWait: 0.3,          // higher-timeframe score opposing the result
  opposeMin: 0.2,              // a family counts as opposing only with |score| >= this
  staleFactor: 2,              // open market: last closed candle older than staleFactor x granularity (+ settle) is stale
  settleSec: 120,
  newsWindowMin: 30,
  htfWeights: { '1D': 0.5, '4H': 0.3, '2H': 0.2 }
});

const clamp = (v, lo = -1, hi = 1) => Math.max(lo, Math.min(hi, v));
const sgn = (v) => (v > 0 ? 1 : v < 0 ? -1 : 0);
const avg = (xs) => { const a = xs.filter((x) => typeof x === 'number' && Number.isFinite(x)); return a.length ? a.reduce((s, v) => s + v, 0) / a.length : null; };
const round = (v, d = 3) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

const TRADING_DAYS = { crypto: 365, synthetics: 365, indices: 252, stocks: 252, etfs: 252 };
export function periodsPerYear(category, sec) { return ((TRADING_DAYS[category] || 260) * 86400) / sec; }

/* ---------------- family votes for one timeframe ---------------- */

export function familyVotes(ind, st) {
  const a = ind.volatility.atr14;
  const ma = ind.movingAverages;
  const price = ind.price;

  const maParts = [];
  if (ma.ema[20] != null) maParts.push(sgn(price - ma.ema[20]));
  if (ma.ema[20] != null && ma.ema[50] != null) maParts.push(sgn(ma.ema[20] - ma.ema[50]));
  if (ma.ema[50] != null && ma.ema[200] != null) maParts.push(sgn(ma.ema[50] - ma.ema[200]));
  if (ma.slope != null) maParts.push(clamp(ma.slope / 0.5));
  const direction = avg(maParts);

  const m = ind.momentum;
  const momParts = [];
  if (m.rsi14 != null) momParts.push(clamp((m.rsi14 - 50) / 20));
  if (m.macd && a) momParts.push(clamp(m.macd.histogram / (0.1 * a)) * 0.5 + sgn(m.macd.line) * 0.5);
  if (m.stochastic) momParts.push(clamp((m.stochastic.k - 50) / 30));
  if (m.williamsR != null) momParts.push(clamp((m.williamsR + 50) / 30));
  if (m.cci20 != null) momParts.push(clamp(m.cci20 / 150));
  if (m.roc12 != null) momParts.push(sgn(m.roc12));
  const momentum = avg(momParts);

  const t = ind.trend;
  const trParts = [];
  if (t.adx) trParts.push(sgn(t.adx.plusDI - t.adx.minusDI));
  if (t.aroon) trParts.push(clamp(t.aroon.oscillator / 100));
  if (t.supertrend) trParts.push(t.supertrend.direction === 'UP' ? 1 : -1);
  if (t.parabolicSar) trParts.push(t.parabolicSar.direction === 'UP' ? 1 : -1);
  if (t.ichimoku) trParts.push(t.ichimoku.position === 'above' ? 1 : t.ichimoku.position === 'below' ? -1 : 0);
  let trendStrength = avg(trParts);
  const adxStrength = t.adx ? clamp((t.adx.adx - 15) / 20, 0, 1) : null;
  if (trendStrength != null && adxStrength != null) trendStrength *= 0.5 + 0.5 * adxStrength;

  let priceAction = null;
  if (st.ok) {
    const parts = [st.swings.trend === 'bullish' ? 1 : st.swings.trend === 'bearish' ? -1 : st.swings.trend === 'ranging' ? 0 : null];
    if (st.lastBreak) parts.push(st.lastBreak.direction === 'bullish' ? 0.5 : -0.5);
    const b = st.breakout && st.breakout.state;
    if (b) parts.push(b.startsWith('bullish-breakout') ? 0.5 : b.startsWith('bearish-breakout') ? -0.5 : b === 'failed-bullish-breakout' ? -0.5 : b === 'failed-bearish-breakout' ? 0.5 : 0);
    const known = parts.filter((p) => p != null);
    priceAction = known.length ? clamp(known.reduce((s, v) => s + v, 0) / Math.max(1, known.length) * 1.5) : null;
  }

  let volume = null;
  const v = ind.volume;
  if (v && v.available) {
    const parts = [sgn(v.obvSlope10) * 0.5];
    if (v.cmf != null) parts.push(clamp(v.cmf / 0.2) * 0.5);
    if (v.mfi != null) parts.push(clamp((v.mfi - 50) / 30) * 0.5);
    if (v.divergence !== 'none') parts.push(v.divergence === 'bullish' ? 0.5 : -0.5);
    volume = clamp(parts.reduce((s, x) => s + x, 0));
  }

  let supportResistance = null;
  if (st.ok && a) {
    const up = st.levels.resistance.length ? Math.min(3, st.levels.resistance[0].distanceAtr) : 3;
    const dn = st.levels.support.length ? Math.min(3, st.levels.support[0].distanceAtr) : 3;
    supportResistance = clamp((up - dn) / 3);
  }

  const reg = ind.volatility.regime;
  const volatility = reg ? { normal: 0.6, expanding: 1, contracting: 0.3, extreme: 0 }[reg.state] : null;

  return { direction, momentum, trendStrength, adxStrength, priceAction, volume, supportResistance, volatility, volatilityState: reg ? reg.state : null };
}

/* ---------------- one timeframe ---------------- */

/** Candle data quality of one timeframe (lib/intel/dataquality.js); kept as a named export for callers of v1. */
export function dataQuality(candles, sec, nowMs, { marketOpen = true, category = 'unknown', alignment = 'utc', rules = INTEL_RULES } = {}) {
  const { closed, ...q } = assessCandles(candles, { timeframeSec: sec, nowMs, category, marketOpen, alignment, requiredBars: rules.minBars, targetBars: rules.candlesPerTimeframe, staleFactor: rules.staleFactor, settleSec: rules.settleSec });
  return { ...q, gaps: q.counts ? q.counts.gapEvents : 0, closedCandles: closed };
}

/* Providers whose daily candles open at an exchange session start, not on the UTC grid. */
const SESSION_ALIGNED_PROVIDERS = new Set(['yahoo-public-daily', 'yahoo-public', 'twelvedata', 'finnhub', 'alphavantage']);

/**
 * Read one timeframe. `frame` = { candles, source, fetchedAt, error? } as fetched.
 * Returns a matrix row with everything the detail panel needs.
 */
export function readTimeframe(tfKey, frame, { nowMs, category, volumeKind = 'unavailable', marketOpen = true, rules = INTEL_RULES } = {}) {
  tfKey = apiTimeframe(tfKey) || tfKey;
  const sec = TF_SEC[tfKey];
  const base = { timeframe: tfKey, canonicalTimeframe: canonicalTimeframe(tfKey), source: frame && frame.source || null, provider: frame && frame.provider || null, fetchedAt: frame && frame.fetchedAt || null };
  if (!sec) return { ...base, status: 'INVALID_DATA', signalClassification: 'INVALID_DATA', reason: 'BAD_TIMEFRAME', detail: 'Unsupported timeframe.', maStrategy: maStrategy([]) };
  if (!frame || frame.error) { const invalid = invalidCandleReason(frame?.error); const known = ['PROVIDER_TIMEOUT', 'TIMEFRAME_NOT_PUBLISHED_BY_PROVIDER', 'TIMEFRAME_NOT_SUPPORTED', 'NO_AVAILABLE_PROVIDER', 'PROVIDER_RATE_LIMITED', 'PROVIDER_NOT_CONFIGURED', 'EMPTY_CANDLES']; const code = invalid || known.includes(frame?.error) ? frame.error : frame?.error ? 'PROVIDER_ERROR' : 'NOT_PROVIDED'; return { ...base, status: invalid ? 'INVALID_DATA' : 'UNAVAILABLE', signalClassification: invalid ? 'INVALID_DATA' : 'UNAVAILABLE', reason: code, detail: frame && frame.error || 'No candles were provided for this timeframe.', maStrategy: maStrategy([]) }; }
  const alignment = SESSION_ALIGNED_PROVIDERS.has(frame.provider) ? 'none' : 'utc';
  const { closedCandles: closed, ...quality } = dataQuality(frame.candles || [], sec, nowMs, { marketOpen, category, alignment, rules });
  if (!quality.usable) {
    const invalid = invalidCandleReason(quality.reason);
    const strategy = maStrategy(closed.map(c => c.close), { stale: quality.stale, invalid });
    return { ...base, status: invalid ? 'INVALID_DATA' : 'UNAVAILABLE', signalClassification: invalid ? 'INVALID_DATA' : 'UNAVAILABLE', reason: quality.reason, bars: quality.bars, ...(quality.reason === 'INSUFFICIENT_HISTORY' ? { required: rules.minBars } : {}), detail: (quality.checks.find((c) => c.id === quality.reason) || {}).detail || null, quality, maStrategy: strategy };
  }
  const ind = indicatorSnapshot(closed, { volumeKind, periodsPerYear: periodsPerYear(category, sec), stale: quality.stale });
  const st = structureSnapshot(closed, { granularitySec: sec });
  const votes = familyVotes(ind, st);
  const dirScore = avg([votes.direction, votes.priceAction]);
  const momAbs = votes.momentum == null ? null : Math.abs(votes.momentum);
  const row = {
    ...base, status: 'OK', signalClassification: quality.stale ? 'STALE' : dirScore == null ? 'WAIT' : dirScore >= 0.2 ? 'BUY' : dirScore <= -0.2 ? 'SELL' : 'WAIT', bars: closed.length, lastClosedTime: closed[closed.length - 1].time,
    direction: dirScore == null ? 'Unavailable' : dirScore >= 0.2 ? 'Bullish' : dirScore <= -0.2 ? 'Bearish' : 'Neutral',
    directionScore: round(dirScore),
    momentum: momAbs == null ? 'Unavailable' : momAbs >= 0.5 ? 'Strong' : momAbs >= 0.2 ? 'Moderate' : 'Weak',
    momentumScore: round(votes.momentum),
    structure: st.ok ? st.swings.trend : 'undetermined',
    volatility: votes.volatilityState || 'unknown',
    votes: Object.fromEntries(Object.entries(votes).map(([k, v]) => [k, typeof v === 'number' ? round(v) : v])),
    quality,
    indicators: ind,
    maStrategy: ind.maStrategy,
    priceStructure: st
  };
  Object.defineProperty(row, '__closed', { value: closed, enumerable: false });
  Object.defineProperty(row, '__alignment', { value: alignment, enumerable: false });
  return row;
}

/* ---------------- matrix conditions ---------------- */

function htfBias(rows, rules) {
  let s = 0, w = 0;
  for (const [tf, wt] of Object.entries(rules.htfWeights)) {
    const r = rows.find((x) => x.timeframe === tf);
    if (r && r.status === 'OK' && r.directionScore != null) { s += wt * r.directionScore; w += wt; }
  }
  return w ? s / w : null;
}

export function alignmentMatrix(rows, rules = INTEL_RULES) {
  const bias = htfBias(rows, rules);
  return rows.map((r) => {
    if (r.status !== 'OK') return { timeframe: r.timeframe, direction: 'Unavailable', momentum: 'Unavailable', condition: 'Unavailable', status: r.status, signalClassification: r.signalClassification, reason: r.reason, maStrategy: r.maStrategy };
    const d = sgn(r.directionScore >= 0.2 ? 1 : r.directionScore <= -0.2 ? -1 : 0);
    const mo = r.momentumScore == null ? 0 : r.momentumScore >= 0.2 ? 1 : r.momentumScore <= -0.2 ? -1 : 0;
    const tr = r.votes.trendStrength == null ? 0 : sgn(r.votes.trendStrength);
    let condition = 'Mixed';
    if (d !== 0 && bias != null && Math.abs(bias) >= 0.2 && sgn(bias) === -d) condition = 'Conflicting';
    else if (d !== 0 && mo === d && tr === d) condition = 'Confirmed';
    return { timeframe: r.timeframe, direction: r.direction, momentum: r.momentum, condition, status: r.status, signalClassification: r.signalClassification, structure: r.structure, volatility: r.volatility, stale: r.quality.stale, maStrategy: r.maStrategy };
  });
}

/* ---------------- instrument classification ---------------- */

/** Currencies an instrument is exposed to (for news relevance). */
export function instrumentCurrencies(symbol, category) {
  const s = String(symbol || '').toUpperCase();
  const pair = s.match(/^([A-Z]{3})\/([A-Z]{3})$/);
  if (pair) return [pair[1], pair[2]];
  const idx = { US30: ['USD'], NAS100: ['USD'], US100: ['USD'], SPX500: ['USD'], US500: ['USD'], GER40: ['EUR'], UK100: ['GBP'] };
  if (idx[s]) return idx[s];
  if (category === 'crypto' || category === 'commodities') return ['USD'];
  return [];
}

function relevantNews(news, currencies, nowMs, rules) {
  if (!Array.isArray(news) || !currencies.length) return [];
  const win = rules.newsWindowMin * 60000;
  return news.filter((e) => e && currencies.includes(String(e.currency || '').toUpperCase()) && String(e.impact || '').toLowerCase() === 'high'
    && Number.isFinite(e.time) && Math.abs(e.time - nowMs) <= win);
}

/**
 * Compare each OK timeframe with the next larger one from the same provider (rebuilt from complete buckets).
 * A pair that disagrees marks the larger timeframe DEGRADED; nothing is replaced or resampled.
 */
function crossTimeframeConsistency(rows) {
  const ok = rows.filter((r) => r.status === 'OK' && r.__alignment === 'utc').sort((a, b) => TF_SEC[a.timeframe] - TF_SEC[b.timeframe]);
  const out = [];
  for (let i = 0; i + 1 < ok.length; i++) {
    const lo = ok[i], hi = ok[i + 1];
    if (lo.provider !== hi.provider || TF_SEC[hi.timeframe] % TF_SEC[lo.timeframe] !== 0) continue;
    const res = crossTimeframeCheck(lo.__closed, hi.__closed, TF_SEC[lo.timeframe], TF_SEC[hi.timeframe]);
    out.push({ lower: lo.timeframe, higher: hi.timeframe, ...res });
    if (res.status === 'TIMEFRAMES_DISAGREE') {
      const q = hi.quality;
      q.checks.push({ id: 'TIMEFRAMES_DISAGREE', outcome: 'warn', count: res.mismatched, detail: `${res.mismatched} of ${res.compared} ${hi.timeframe} candles differ from the same provider's ${lo.timeframe} candles rebuilt into ${hi.timeframe} buckets (largest relative difference ${res.maxRelDiff}).` });
      q.issues.push('TIMEFRAMES_DISAGREE');
      q.score = round(q.score * 0.7, 3);
      q.status = 'DEGRADED';
    }
  }
  return out;
}

/**
 * Analyse one instrument.
 * @param {object} p
 * @param {{symbol:string, category:string, volumeKind?:string, marketOpen?:boolean}} p.instrument
 * @param {Record<string,{candles:Array,source:string,fetchedAt:number,error?:string}>} p.frames  keyed by TF key
 * @param {number} p.nowMs
 * @param {string} [p.analysisTimeframe='1H']
 * @param {Array} [p.news]  economic events {title, currency, impact, time(ms), source}
 */
export function analyzeInstrument({ instrument, frames, nowMs, analysisTimeframe = '1H', news = [], rules = INTEL_RULES, classificationMode = 'legacy' }) {
  if (!instrument || !instrument.symbol) throw new TypeError('instrument.symbol is required');
  analysisTimeframe = apiTimeframe(analysisTimeframe);
  if (!analysisTimeframe) throw new RangeError('unsupported analysis timeframe');
  const { symbol, category = 'unknown', volumeKind = 'unavailable', marketOpen = true } = instrument;
  const rows = TF_ORDER.map((tf) => readTimeframe(tf, frames ? (frames[tf] || frames[canonicalTimeframe(tf)]) : null, { nowMs, category, volumeKind, marketOpen, rules }));
  const crossTimeframe = crossTimeframeConsistency(rows);
  const matrix = alignmentMatrix(rows, rules);
  const primary = rows.find((r) => r.timeframe === analysisTimeframe);
  const record = {
    ...READ_ONLY_FLAGS,
    schema: 'shelricktech-market-intel-v1',
    symbol, category, analysisTimeframe, canonicalTimeframe: canonicalTimeframe(analysisTimeframe), analysedAt: new Date(nowMs).toISOString(),
    classificationVocabulary: 'legacy market-condition plus canonical signalClassification; optional classificationMode=canonical',
    rulesVersion: rules.version, weights: WEIGHTS, weightsStatus: 'Initial research weights; not validated as predictive.',
    scoreIsProbability: false, scoreMeaning: 'Evidence strength 0–100 from independent indicator families; not a probability of any outcome.',
    matrix, timeframes: rows,
    dataQuality: {
      rulesVersion: DQ_RULES.version,
      byTimeframe: rows.map((r) => ({ timeframe: r.timeframe, status: r.status === 'OK' ? r.quality.status : r.status, signalClassification: r.signalClassification, reason: r.status === 'OK' ? null : r.reason, score: r.quality ? r.quality.score : null, issues: r.quality ? r.quality.issues : [r.reason] })),
      crossTimeframe
    }
  };
  const unavailable = (reason, detail) => { const cls = invalidCandleReason(reason) ? 'INVALID_DATA' : 'UNAVAILABLE'; return { ...record, classification: classificationMode === 'canonical' ? cls : 'UNAVAILABLE', signalClassification: cls, reasons: [reason], evidenceScore: null, confidence: null, coverage: 0, components: {}, strength: null, explanation: [detail] }; };
  if (!primary || primary.status !== 'OK') {
    return unavailable(primary ? primary.reason : 'NOT_PROVIDED', `${analysisTimeframe} data for ${symbol} is unavailable (${primary ? primary.reason : 'not provided'}); no classification is made from missing data.`);
  }

  const htfKeys = Object.keys(rules.htfWeights).filter((k) => TF_SEC[k] > TF_SEC[analysisTimeframe]);
  let htf = null, htfW = 0, htfS = 0;
  for (const k of htfKeys) { const r = rows.find((x) => x.timeframe === k); if (r && r.status === 'OK' && r.directionScore != null) { htfS += rules.htfWeights[k] * r.directionScore; htfW += rules.htfWeights[k]; } }
  if (htfW) htf = htfS / htfW;

  const v = primary.votes;
  const components = {
    higherTimeframe: { score: htf, basis: htfKeys.length ? htfKeys.join('/') + ' direction (MA + structure)' : 'no higher timeframe above ' + analysisTimeframe },
    priceAction: { score: v.priceAction, basis: 'swings, break of structure, breakout state' },
    momentum: { score: v.momentum, basis: 'RSI, MACD, Stochastic, Williams %R, CCI, ROC — one family vote' },
    trendStrength: { score: v.trendStrength, basis: 'ADX/DI, Aroon, Supertrend, PSAR, Ichimoku — one family vote' },
    volume: { score: v.volume, basis: volumeKind === 'unavailable' ? 'provider publishes no volume — missing, not negative' : `${volumeKind} volume: OBV, CMF, MFI, divergence` },
    supportResistance: { score: v.supportResistance, basis: 'room to nearest confirmed resistance vs support (ATR units)' },
    volatility: { suitability: v.volatility, basis: `ATR regime ${v.volatilityState || 'unknown'}` },
    dataQuality: { suitability: primary.quality.score, basis: primary.quality.issues.length ? primary.quality.issues.join(', ') : 'fresh, complete history' }
  };
  for (const [k, c] of Object.entries(components)) { c.weight = WEIGHTS[k]; c.state = (c.score ?? c.suitability) == null ? 'missing' : 'present'; }

  let wSum = 0, sSum = 0, mass = 0;
  for (const k of DIRECTIONAL) { const c = components[k]; if (c.score == null) continue; wSum += c.weight; sSum += c.weight * c.score; mass += c.weight * Math.abs(c.score); }
  let cw = 0, cs = 0;
  for (const k of ['volatility', 'dataQuality']) { const c = components[k]; if (c.suitability == null) continue; cw += c.weight; cs += c.weight * c.suitability; }
  const raw = wSum ? sSum / wSum : 0;
  const context = cw ? cs / cw : 0.5;
  const coverage = Object.values(components).reduce((s, c) => s + (c.state === 'present' ? c.weight : 0), 0) / 100;
  const evidenceScore = round(100 * raw * (0.7 + 0.3 * context), 1);
  let opposing = 0;
  for (const k of DIRECTIONAL) { const c = components[k]; if (c.score == null) continue; c.stance = Math.abs(c.score) < rules.opposeMin ? 'neutral' : sgn(c.score) === sgn(raw) ? 'supporting' : 'opposing'; if (c.stance === 'opposing') opposing += c.weight * Math.abs(c.score); }
  const conflict = mass ? opposing / mass : 0;
  const confidence = round(Math.abs(evidenceScore) * coverage * (1 - conflict), 1);
  for (const c of Object.values(components)) { if (c.score != null) c.score = round(c.score); if (c.suitability != null) c.suitability = round(c.suitability); }

  /* Buyer/seller evidence split: weighted shares of the directional evidence actually present.
     Neutral or missing families dilute both sides, so buyer + seller can be well under 100 — that
     gap is the missing evidence, never invented flow. Evidence agreement only; where the provider
     publishes no volume there is no volume evidence in either side. */
  let dirW = 0, buyerW = 0, sellerW = 0;
  for (const k of DIRECTIONAL) {
    const c = components[k];
    if (c.score == null) continue;
    dirW += c.weight;
    if (c.score > 0) buyerW += c.weight * c.score;
    else sellerW += c.weight * -c.score;
  }
  const strength = dirW ? {
    buyerEvidence: round(100 * buyerW / dirW, 1),
    sellerEvidence: round(100 * sellerW / dirW, 1),
    directionalDifference: round(100 * (buyerW - sellerW) / dirW, 1),
    basis: 'Weighted bullish vs bearish shares of the directional evidence families present '
      + '(higherTimeframe, priceAction, momentum, trendStrength, volume, supportResistance); '
      + 'neutral or missing families dilute both sides. Evidence agreement only — not exchange '
      + 'order flow, and volume evidence exists only where the provider publishes volume.'
  } : null;

  if (coverage < rules.minCoverage) return { ...unavailable('LOW_COVERAGE', `Only ${Math.round(coverage * 100)}% of the evidence weight is available for ${symbol}; too little to classify.`), components, coverage: round(coverage), strength };

  const reasons = [];
  const dir = sgn(raw);
  const events = relevantNews(news, instrumentCurrencies(symbol, category), nowMs, rules);
  if (!marketOpen) reasons.push('MARKET_CLOSED');
  if (primary.quality.stale) reasons.push('DATA_STALE');
  if (coverage < rules.waitCoverage) reasons.push('LOW_COVERAGE');
  if (conflict >= rules.conflictWait) reasons.push('CONFLICTING_EVIDENCE');
  if (htf != null && dir !== 0 && sgn(htf) === -dir && Math.abs(htf) >= rules.htfOpposeWait) reasons.push('HIGHER_TIMEFRAME_OPPOSES');
  if (v.volatilityState === 'extreme') reasons.push('EXTREME_VOLATILITY');
  if (events.length) reasons.push('HIGH_IMPACT_NEWS_WINDOW');

  let classification;
  if (reasons.length) classification = 'WAIT';
  else if (Math.abs(evidenceScore) >= rules.directionalThreshold && confidence >= rules.minConfidence) classification = dir > 0 ? 'BULLISH' : 'BEARISH';
  else { classification = 'NEUTRAL'; reasons.push('EVIDENCE_BELOW_THRESHOLD'); }

  const canonical = primary.quality.stale ? 'STALE' : classification === 'WAIT' && primary.quality.status === 'DEGRADED' && primary.quality.issues.includes('CANDLE_GAP') ? 'WAIT' : signalClassification(classification);
  return {
    ...record, classification: classificationMode === 'canonical' ? canonical : classification, signalClassification: canonical, reasons, evidenceScore, confidence, coverage: round(coverage), conflict: round(conflict),
    higherTimeframeBias: round(htf), components, strength, news: events,
    missing: Object.entries(components).filter(([, c]) => c.state === 'missing').map(([k]) => k),
    conflicting: DIRECTIONAL.filter((k) => components[k].stance === 'opposing'),
    explanation: explain({ symbol, analysisTimeframe, classification, reasons, evidenceScore, confidence, coverage, conflict, components, htf, matrix, events, primary })
  };
}

const REASON_TEXT = {
  MARKET_CLOSED: 'the market is closed, so the reading describes the last session and is not live',
  DATA_STALE: 'the latest closed candle is older than the freshness limit',
  LOW_COVERAGE: 'too much of the evidence weight is missing',
  CONFLICTING_EVIDENCE: 'a large share of the evidence points the other way',
  HIGHER_TIMEFRAME_OPPOSES: 'the higher timeframes point the other way',
  EXTREME_VOLATILITY: 'volatility is extreme (ATR at least 2.5x its 50-bar average)',
  HIGH_IMPACT_NEWS_WINDOW: 'a high-impact economic event for this market is within 30 minutes',
  EVIDENCE_BELOW_THRESHOLD: 'the combined evidence is too weak for a direction'
};

function explain({ symbol, analysisTimeframe, classification, reasons, evidenceScore, confidence, coverage, conflict, components, htf, matrix, events, primary }) {
  const lines = [];
  lines.push(`${symbol} on ${analysisTimeframe}: ${classification}. Evidence score ${evidenceScore} (−100…100), evidence strength ${confidence}/100 — not a probability.`);
  if (reasons.length) lines.push('Why: ' + reasons.map((r) => REASON_TEXT[r] || r).join('; ') + '.');
  lines.push(`Coverage ${Math.round(coverage * 100)}% of the weight; ${Math.round(conflict * 100)}% of the directional evidence opposes the net reading.`);
  for (const [k, c] of Object.entries(components)) {
    const val = c.score ?? c.suitability;
    lines.push(`${k} (${c.weight}%): ${val == null ? 'MISSING — ' : (c.stance ? c.stance + ', ' : '') + 'value ' + val + ' — '}${c.basis}.`);
  }
  if (htf != null) lines.push(`Higher-timeframe bias ${round(htf, 2)} (1D/4H/2H weighted).`);
  const conf = matrix.filter((m) => m.condition === 'Conflicting').map((m) => m.timeframe);
  if (conf.length) lines.push('Timeframes against the higher-timeframe bias: ' + conf.join(', ') + '.');
  for (const e of events) lines.push(`News: ${e.title} (${e.currency}, high impact) at ${new Date(e.time).toISOString()}${e.source ? ' — ' + e.source : ''}.`);
  lines.push(`Data: ${primary.bars} closed ${analysisTimeframe} candles from ${primary.source || 'the configured provider'}, last closed ${new Date(primary.lastClosedTime * 1000).toISOString()}.`);
  lines.push('Analysis only: no order, entry, exit or position is created from this reading.');
  return lines;
}
