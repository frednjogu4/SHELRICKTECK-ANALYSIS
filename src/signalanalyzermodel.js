/**
 * Signal Analyzer — pure model (no DOM, no network).
 *
 * Everything here is derived from verified closed candles, the app's existing
 * analyzer (server/lib/analyzer.js) and the existing validated multi-timeframe
 * scan reading. Nothing is estimated: a value that cannot be computed from real
 * data is returned as null and shown as "Unavailable".
 *
 * READ-ONLY: this module describes analyses. It has no order, broker or
 * transaction concept; reference levels are informational only.
 */
import { emaSeries, atr as atrValue, fibonacciAndLevels as calcFibAndLevels, parabolicSAR } from '../server/lib/indicators.js';
import { formatPrice } from './sniperdashboardmodel.js';
import { closedCandles, signalAnalysis, outcomeLabel, volatilityState, priceDigits } from './sniperdashboardmodel.js';
import { evaluateSingleTimeframe } from '../server/lib/tfevaluation.js';
import { evaluateMallahSingleTf, mallahUnavailable, selectMallahSide } from '../server/lib/mallah.js';
import { maStrategy, maStrategyText, readMaStrategy } from '../server/lib/mastrategy.js';
import { canonicalTimeframe, evidenceContract, invalidCandleReason } from '../server/lib/signalcontract.js';
import { structureSnapshot } from '../server/lib/intel/pricestructure.js';
import { indicatorSnapshot } from '../server/lib/intel/indicatorsuite.js';
import { analyzeVolume, deriveVolumeKind } from '../server/lib/volumeengine.js';
import { smaAligned, rsiAligned, macdAligned, bollingerAligned, stochasticAligned, atrAligned } from '../server/lib/indicatorseries.js';
import { positionSize } from './signalreview.js';
import {
  EXTENDED_ANALYSIS_TIMEFRAMES, ANALYSIS_TIMEFRAME_KEYS, EVIDENCE_CATEGORIES,
  evidenceCategory, validateIndicatorOutputs, validSymbol
} from '../server/lib/analysiscontract.js';

export const SA_TIMEFRAMES = EXTENDED_ANALYSIS_TIMEFRAMES;
export const SA_DEFAULT_TIMEFRAME = 'H1';
export const SA_CANDLE_COUNT = 400;          // EMA 200 needs 200 closes; the rest is chart + warm-up
export const SA_CHART_POINTS = 120;
/**
 * Closed-candle window for the Sniper desk's gate frames. This is intentionally 240 on every
 * timeframe: the desk anchors gateRulesFor(tf).contextFrame on the selected timeframe, so EMA 200
 * and ATR must be available there. The shared scan/MTF reading uses GATE_FRAME_CANDLES
 * (110 / 110 / 240) with a fixed 15m context frame — a different, documented evidence contract,
 * not interchangeable with this one. Both contracts are proven against their own tests.
 */
export const SA_GATE_FRAME_CANDLES = 240;
const GATE_KEYS = ANALYSIS_TIMEFRAME_KEYS;

/**
 * The timeframe as the Sniper Entry desk's signal gates read it (server/lib/signalgates.js):
 * direction / score / close plus the range, ATR and EMA 200 the gates need. Compact and JSON-safe.
 */
export function gateFrameOf(candles, timeframe, stale = false) {
  const key = GATE_KEYS[timeframe] || String(timeframe || '');
  const window = SA_GATE_FRAME_CANDLES;
  const e = evaluateSingleTimeframe(Array.isArray(candles) ? candles.slice(-window) : [], key);
  const fib = e.indicators && e.indicators.fib;
  return {
    key, window, available: e.available === true, stale: !!stale, direction: e.direction, score: num(e.score), buyStrength: num(e.buyStrength), sellStrength: num(e.sellStrength),
    maStrategy: stale && e.maStrategy?.available ? maStrategy(candles.slice(-window).map(c => c.close), { stale: true }) : e.maStrategy,
    close: e.available ? num(e.close) : null,
    indicators: e.available ? {
      fib: fib ? { swingHigh: num(fib.swingHigh), swingLow: num(fib.swingLow), structure: typeof fib.structure === 'string' ? fib.structure : null, lastPivotHigh: num(fib.lastPivotHigh), lastPivotLow: num(fib.lastPivotLow) } : null,
      atr: num(e.indicators.atr), ema200: num(e.indicators.ema200)
    } : null
  };
}
export const SA_REFRESH_MS = 60000;
/* Bounded request deadlines (ms). A provider that never answers ends as an explicit failure, never a frozen page. */
export const SA_DEADLINES = Object.freeze({ candles: 25000, scan: 30000, mtfFrame: 25000, health: 12000, retryBase: 5000 });
export const SA_HISTORY_REFRESH_MS = 120000;
export const SA_HISTORY_PAGE = 8;
export const SA_DEVICE_HISTORY_MAX = 100;
export const SA_STATUSES = Object.freeze(['WAIT', 'WATCH', 'ANALYSIS COMPLETE', 'DATA UNAVAILABLE']);
export const SA_LEVEL_NOTICE = 'Informational reference levels only — not an order and not an instruction to trade. This page cannot place, modify or close orders.';
export const SA_TIMEZONE = 'Africa/Nairobi';
export const SA_TIMEZONE_LABEL = 'EAT';

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const positive = v => { const n = num(v); return n !== null && n > 0 ? n : null; };

/* ---------- time ---------- */
let eatFormatter = null;
function eatParts(ms) {
  try {
    eatFormatter ||= new Intl.DateTimeFormat('en-CA', { timeZone: SA_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    const parts = Object.fromEntries(eatFormatter.formatToParts(new Date(ms)).map(p => [p.type, p.value]));
    return parts;
  } catch {
    const d = new Date(ms + 3 * 3600000); // EAT is UTC+3 all year (no daylight saving)
    const p = n => String(n).padStart(2, '0');
    return { year: d.getUTCFullYear(), month: p(d.getUTCMonth() + 1), day: p(d.getUTCDate()), hour: p(d.getUTCHours()), minute: p(d.getUTCMinutes()), second: p(d.getUTCSeconds()) };
  }
}
/** "2026-11-23 14:45:32 EAT" — or "Unknown" for a missing/invalid time. */
export function formatEat(ms, { seconds = true, date = true } = {}) {
  const n = num(ms);
  if (n === null || n <= 0) return 'Unknown';
  const p = eatParts(n);
  const time = `${p.hour}:${p.minute}${seconds ? ':' + p.second : ''}`;
  return (date ? `${p.year}-${p.month}-${p.day} ` : '') + time + ' ' + SA_TIMEZONE_LABEL;
}
export function formatAgeShort(ms) {
  const n = num(ms);
  if (n === null || n < 0) return 'Unknown';
  const s = Math.floor(n / 1000);
  if (s < 60) return s + 's ago';
  const m = Math.floor(s / 60);
  if (m < 60) return m + ' min ago';
  const h = Math.floor(m / 60);
  if (h < 48) return h + ' h ' + (m % 60) + ' min ago';
  return Math.floor(h / 24) + ' days ago';
}

/* ---------- indicator series (same formulas as server/lib/indicators.js) ---------- */
const align = (series, length) => {
  const out = new Array(length).fill(null);
  if (!series) return out;
  const offset = length - series.length;
  series.forEach((v, i) => { out[offset + i] = Number.isFinite(v) ? v : null; });
  return out;
};

/** Wilder RSI value at every index (null until `period` changes exist) — matches indicators.rsi(). */
export function rsiSeries(closes, period = 14) {
  return rsiAligned(closes, period);
}

/** MACD line / signal / histogram aligned to candles — matches indicators.macd(). */
export function macdSeries(closes, fast = 12, slow = 26, signal = 9) {
  return macdAligned(closes, fast, slow, signal);
}

/** Bollinger Bands (SMA 20 ± 2 population standard deviations) at every index — matches indicators.bollingerBands(). */
export function bollingerSeries(closes, period = 20, mult = 2) {
  return bollingerAligned(closes, period, mult);
}

/** Simple moving average aligned to its source closes (null during warm-up). */
export function smaSeries(closes, period) {
  return smaAligned(closes, period);
}

export function indicatorSeries(candles) {
  const closes = candles.map(c => c.close);
  return {
    ema9: align(emaSeries(closes, 9), closes.length),
    ema20: align(emaSeries(closes, 20), closes.length),
    ema50: align(emaSeries(closes, 50), closes.length),
    ema200: align(emaSeries(closes, 200), closes.length),
    sma50: smaSeries(closes, 50),
    sma200: smaSeries(closes, 200),
    bb: bollingerSeries(closes),
    rsi: rsiSeries(closes),
    macd: macdSeries(closes),
    /* Wilder ATR (14), the same aligned series the command-centre chart uses (server/lib/indicatorseries.js). */
    atr: atrAligned(candles.map(c => ({ high: c.high, low: c.low, close: c.close })), 14)
  };
}

/** Last `points` candles with every indicator value aligned to the same index. */
export function chartData(candles, points = SA_CHART_POINTS, series = null) {
  if (!Array.isArray(candles) || candles.length < 2) return [];
  const ind = series || indicatorSeries(candles);
  const start = Math.max(0, candles.length - points);
  const out = [];
  for (let i = start; i < candles.length; i++) {
    const c = candles[i];
    out.push({
      t: c.time * 1000, o: c.open, h: c.high, l: c.low, c: c.close,
      ema9: ind.ema9[i], ema20: ind.ema20[i], ema50: ind.ema50[i], ema200: ind.ema200[i],
      sma50: ind.sma50[i], sma200: ind.sma200[i],
      bbUpper: ind.bb.upper[i], bbMid: ind.bb.mid[i], bbLower: ind.bb.lower[i],
      rsi: ind.rsi[i], macd: ind.macd.line[i], macdSignal: ind.macd.signal[i], macdHist: ind.macd.histogram[i],
      atr: ind.atr ? ind.atr[i] ?? null : null
    });
  }
  return out;
}

/* ---------- ADX / DMI and the stochastic oscillator (Sniper Entry model 3, owner request 21 Dec 2026) ---------- */
/** Wilder ADX with +DI / -DI over closed candles; null until 2 × period + 1 candles. Last and previous values. */
export function adxValues(candles, period = 14) {
  if (!Array.isArray(candles) || candles.length < period * 2 + 1) return null;
  let tr = 0, pdm = 0, ndm = 0;
  const dx = [];
  let plusDI = null, minusDI = null, adx = null, adxPrev = null;
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i], p = candles[i - 1];
    const up = c.high - p.high, down = p.low - c.low;
    const t = Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close));
    const pd = up > down && up > 0 ? up : 0, nd = down > up && down > 0 ? down : 0;
    if (i <= period) { tr += t; pdm += pd; ndm += nd; if (i < period) continue; }
    else { tr = tr - tr / period + t; pdm = pdm - pdm / period + pd; ndm = ndm - ndm / period + nd; }
    if (!(tr > 0)) continue;
    plusDI = (100 * pdm) / tr; minusDI = (100 * ndm) / tr;
    const sum = plusDI + minusDI;
    dx.push(sum > 0 ? (100 * Math.abs(plusDI - minusDI)) / sum : 0);
    if (dx.length === period) { adx = dx.reduce((a, b) => a + b, 0) / period; }
    else if (dx.length > period) { adxPrev = adx; adx = (adx * (period - 1) + dx[dx.length - 1]) / period; }
  }
  const ok = v => typeof v === 'number' && Number.isFinite(v);
  return ok(adx) && ok(plusDI) && ok(minusDI) ? { adx, adxPrev: ok(adxPrev) ? adxPrev : null, plusDI, minusDI, period } : null;
}
/** Slow stochastic %K(period, smooth) / %D(signal) over closed candles; last and previous values, or null. */
export function stochValues(candles, period = 14, smooth = 3, signal = 3) {
  if (!Array.isArray(candles) || candles.length < period + smooth + signal - 2) return null;
  const aligned = stochasticAligned(candles, period, smooth, signal);
  const k = aligned.k.filter(v => v !== null), d = aligned.d.filter(v => v !== null);
  if (!k.length || !d.length) return null;
  return { k: k[k.length - 1], d: d[d.length - 1], kPrev: k.length > 1 ? k[k.length - 2] : null, dPrev: d.length > 1 ? d[d.length - 2] : null, period, smooth, signal };
}

/* ---------- analysis of one instrument / timeframe ---------- */
/**
 * Build the timeframe analysis from one candle-history response.
 * `analyze` is server/lib/analyzer.js analyzeTimeframe (the app's existing engine).
 */
export function buildAnalysis({ symbol, timeframe, history, analyze, nowMs }) {
  const unavailable = (reason, detail, engine = 'NOT_RUN', category = EVIDENCE_CATEGORIES.UNAVAILABLE, strategy = maStrategy([], { invalid: category === EVIDENCE_CATEGORIES.INVALID })) => ({
    status: category === EVIDENCE_CATEGORIES.INVALID || invalidCandleReason(reason) ? 'INVALID_DATA' : 'UNAVAILABLE', classification: category === EVIDENCE_CATEGORIES.INVALID || invalidCandleReason(reason) ? 'INVALID_DATA' : 'UNAVAILABLE', reason, detail, symbol, timeframe, engine,
    evidenceCategory: category, snapshot: null, feedLive: false, stale: false, gaps: 0, maStrategy: strategy
  });
  if (!validSymbol(symbol)) return unavailable('BAD_SYMBOL', 'Select a supported instrument.', 'NOT_RUN', EVIDENCE_CATEGORIES.INVALID);
  const gran = SA_TIMEFRAMES[timeframe];
  if (!gran) return unavailable('BAD_TIMEFRAME', 'Select a supported timeframe.', 'NOT_RUN', EVIDENCE_CATEGORIES.INVALID);
  if (!history || typeof history !== 'object') return unavailable('NO_DATA', 'No candle history was returned.');
  const closed = closedCandles(history.candles, gran, Number(nowMs) / 1000, { symbol, timeframe, history, timeframes: SA_TIMEFRAMES });
  if (closed.error) {
    const cat = closed.category || (closed.error === 'INVALID_CANDLES' || closed.error === 'BAD_REQUEST' ? EVIDENCE_CATEGORIES.INVALID
      : closed.error === 'NO_CLOSED_CANDLE' ? EVIDENCE_CATEGORIES.INSUFFICIENT : EVIDENCE_CATEGORIES.UNAVAILABLE);
    return unavailable(closed.error, closed.detail, closed.error === 'INVALID_CANDLES' ? 'ERROR' : 'NOT_RUN', cat);
  }
  const snap = closed.snapshot;
  const candles = closed.candles;
  let result;
  try { result = analyze(symbol, candles, timeframe); } catch { result = { error: 'The analysis engine failed on this data.' }; }
  if (!result || result.error) return unavailable('INSUFFICIENT_HISTORY', result?.error ? String(result.error).slice(0, 200) + ` (${candles.length} closed candles)` : 'Not enough closed candles for the indicators.', 'ERROR', EVIDENCE_CATEGORIES.INSUFFICIENT, maStrategy(candles.map(c => c.close), { stale: snap.stale }));
  const ind = result.indicators || {};
  const indicatorCheck = validateIndicatorOutputs({ ...ind, macd: ind.macd, bb: ind.bollinger || ind.bb }, ['ema20', 'ema50', 'rsi', 'atr']);
  if (!indicatorCheck.ok) return unavailable('INVALID_INDICATORS', 'Invalid indicator outputs (' + indicatorCheck.invalid.join(', ') + '). Nothing was inferred.', 'ERROR', EVIDENCE_CATEGORIES.INVALID);
  const last = candles[candles.length - 1];
  /* Feed liveness and staleness come from the one shared contract snapshot: a current forming candle
   * proves the provider is live across a weekend/holiday gap; a dead feed has no current candle. */
  const closesAtMs = snap.analysisTimeMs;
  const ageMs = snap.ageMs;
  const feedLive = snap.feedLive;
  const stale = snap.stale;
  const digits = priceDigits(last.close);
  const distinct = list => [...new Map((list || []).map(num).filter(v => v !== null && v > 0).map(v => [v.toFixed(digits), v])).values()].slice(0, 3);
  const support = distinct(result.levels?.support).filter(v => v <= last.close).sort((a, b) => b - a);
  const resistance = distinct(result.levels?.resistance).filter(v => v >= last.close).sort((a, b) => a - b);
  const atr = positive(ind.atr) ?? positive(atrValue(candles));
  const bb = ind.bollinger || ind.bb || null;
  const ser = indicatorSeries(candles);
  const lastIdx = candles.length - 1;
  const bbUpper = positive(bb?.upper) ?? positive(ser.bb.upper[lastIdx]);
  const bbLower = positive(bb?.lower) ?? positive(ser.bb.lower[lastIdx]);
  const bbMid = positive(bb?.mid) ?? positive(ser.bb.mid[lastIdx]);
  const bias = ['BUY', 'SELL'].includes(result.signal) ? result.signal : 'WAIT';
  const canonical = canonicalTimeframe(timeframe);
  const structureEvidence = structureSnapshot(candles, { granularitySec: gran });
  /* Volume kind is DECLARED from the actual history envelope + candle evidence, never assumed:
     Deriv candles (volume 0 wire) stay 'unavailable' and no volume analytics are fabricated for
     them; Yahoo/exchange and MT5 tick paths now feed the real OBV/MFI/CMF/VWAP studies and the
     Volume Analysis Engine block below. An estimated tick-count proxy maps to the intel suite's
     'tick' studies but keeps its own honest 'estimated' label in the volume block. */
  const volumeKindInfo = deriveVolumeKind(history, candles);
  const canonicalIndicators = indicatorSnapshot(candles, { volumeKind: volumeKindInfo.kind === 'estimated' ? 'tick' : volumeKindInfo.kind, stale });
  /* Mallah Unified confluence (additive diagnostics for the Analyzer screen; never gates or scores). */
  let mallahUnified;
  try { mallahUnified = evaluateMallahSingleTf(candles, { timeframe }); }
  catch { mallahUnified = mallahUnavailable('Mallah Unified evaluation failed on this series.', 'single'); }
  const volume = analyzeVolume(candles, {
    volumeKind: volumeKindInfo.kind, kindLabel: volumeKindInfo.label,
    source: String(history.source || snap.source || ''), timeframe, stale, atr: positive(atr),
  });
  return {
    status: stale ? 'STALE' : 'AVAILABLE', classification: stale ? 'STALE' : bias,
    evidence: evidenceContract({ symbol, timeframe: canonical, source: snap.source, fetchedAt: snap.fetchedAtMs, lastClosedTime: last.time, candleCount: candles.length, trend: result.trend, indicators: canonicalIndicators, structure: structureEvidence, classification: stale ? 'STALE' : bias, reasons: stale ? ['DATA_STALE'] : [], quality: { gaps: snap.gaps, formingCount: snap.formingCount, closedCount: snap.closedCount }, limitations: ['A directional reading is not an order or a probability of profit.'], nowMs: Number(nowMs) }),
    evidenceCategory: stale ? EVIDENCE_CATEGORIES.STALE : EVIDENCE_CATEGORIES.CONSISTENT,
    engine: 'OK',
    symbol, timeframe, granularity: gran,
    source: snap.source,
    price: positive(last.close), digits,
    feedLive, lastCandleOpen: last.time * 1000, analysedAt: closesAtMs, ageMs, stale,
    candleCount: candles.length,
    fetchedAtMs: snap.fetchedAtMs, feedTimeMs: snap.feedTimeMs, sourceAgeMs: snap.sourceAgeMs,
    gaps: snap.gaps, gapCount: snap.gaps,
    snapshot: {
      symbol, timeframe, granularitySec: gran, source: snap.source,
      fetchedAtMs: snap.fetchedAtMs, feedTimeMs: snap.feedTimeMs, analysisTimeMs: closesAtMs,
      windowStartSec: snap.windowStartSec, lastCloseAt: closesAtMs,
      returnedCount: snap.returnedCount, closedCount: snap.closedCount, formingCount: snap.formingCount,
      gapCount: snap.gaps, feedLive, stale, staleThresholdMs: snap.staleThresholdMs
    },
    trend: ['UPTREND', 'DOWNTREND', 'CONSOLIDATION'].includes(result.trend) ? result.trend : 'UNAVAILABLE',
    direction: bias === 'BUY' ? 'BULLISH' : bias === 'SELL' ? 'BEARISH' : 'NEUTRAL',
    biasScore: num(result.biasScore),
    maStrategy: maStrategy(candles.map(c => c.close), { stale }),
    ema9: positive(ind.ema9) ?? positive(ser.ema9[lastIdx]),
    /* EMA 21 (the 9/21 pair the Market Scanner votes on): the same emaSeries as every other EMA; null during warm-up. */
    ema21: positive(align(emaSeries(candles.map(c => c.close), 21), candles.length)[lastIdx]),
    ema20: positive(ind.ema20), ema50: positive(ind.ema50), ema200: positive(ind.ema200),
    ema100: canonicalIndicators.movingAverages?.ema?.[100] ?? null,
    sma20: canonicalIndicators.movingAverages?.sma?.[20] ?? null,
    sma100: canonicalIndicators.movingAverages?.sma?.[100] ?? null,
    sma50: positive(ind.sma50) ?? positive(ser.sma50[lastIdx]),
    sma200: positive(ind.sma200) ?? positive(ser.sma200[lastIdx]),
    fib: calcFibAndLevels(candles, Math.min(80, candles.length)),
    rsi: num(ind.rsi) !== null && ind.rsi >= 0 && ind.rsi <= 100 ? ind.rsi : null,
    macd: { line: num(ind.macd?.line), signal: num(ind.macd?.signal), histogram: num(ind.macd?.histogram) },
    atr, bb: { upper: bbUpper, mid: bbMid, lower: bbLower },
    volatility: volatilityState(candles, atr),
    adx: adxValues(candles), stoch: stochValues(candles),
    sar: parabolicSAR(candles),
    structure: structureOf(candles), priceStructure: structureEvidence,
    support, resistance,
    chart: chartData(candles, SA_CHART_POINTS, ser),
    volume,
    gateFrame: gateFrameOf(candles, timeframe, stale),
    mallahUnified
  };
}

/** Swing structure of the last 40 closed candles: higher highs / lower lows from two halves. */
export function structureOf(candles) {
  if (!Array.isArray(candles) || candles.length < 20) return 'Not enough closed candles to read structure';
  const w = candles.slice(-40), half = Math.floor(w.length / 2);
  const a = w.slice(0, half), b = w.slice(half);
  const hi = s => Math.max(...s.map(c => c.high)), lo = s => Math.min(...s.map(c => c.low));
  const hh = hi(b) > hi(a), hl = lo(b) > lo(a), lh = hi(b) < hi(a), ll = lo(b) < lo(a);
  if (hh && hl) return 'Higher highs and higher lows';
  if (lh && ll) return 'Lower highs and lower lows';
  if (hh && ll) return 'Expanding range (higher high, lower low)';
  return 'Inside range (no new swing high or low)';
}

/* ---------- indicator table ---------- */
const badge = (label, tone) => ({ label, tone });
export function indicatorRows(a) {
  if (!a || a.status === 'UNAVAILABLE' || a.status === 'INVALID_DATA') return [];
  const d = a.digits, p = a.price;
  const fmt = (v, digits = d) => (num(v) === null ? 'Unavailable' : v.toFixed(digits));
  const vsPrice = v => (positive(v) === null || !p ? badge('Unavailable', 'muted') : p > v ? badge('Bullish', 'good') : p < v ? badge('Bearish', 'bad') : badge('Neutral', 'muted'));
  const rows = [];
  rows.push({ key: 'rsi', name: 'RSI (14)', value: fmt(a.rsi, 1),
    badge: a.rsi === null ? badge('Unavailable', 'muted') : a.rsi >= 70 ? badge('Overbought', 'warn') : a.rsi <= 30 ? badge('Oversold', 'warn') : a.rsi >= 55 ? badge('Bullish', 'good') : a.rsi <= 45 ? badge('Bearish', 'bad') : badge('Neutral', 'muted') });
  const h = a.macd.histogram;
  rows.push({ key: 'macd', name: 'MACD (12, 26, 9)', value: num(a.macd.line) === null ? 'Unavailable' : a.macd.line.toFixed(Math.min(d + 1, 6)),
    detail: num(a.macd.signal) === null ? '' : `Signal ${a.macd.signal.toFixed(Math.min(d + 1, 6))} · Hist ${h.toFixed(Math.min(d + 1, 6))}`,
    badge: num(h) === null ? badge('Unavailable', 'muted') : h > 0 ? badge('Bullish', 'good') : h < 0 ? badge('Bearish', 'bad') : badge('Neutral', 'muted') });
  const vol = a.volatility?.label;
  rows.push({ key: 'atr', name: 'ATR (14)', value: fmt(a.atr),
    badge: vol === 'ELEVATED' ? badge('High', 'warn') : vol === 'SUBDUED' ? badge('Low', 'muted') : vol === 'NORMAL' ? badge('Moderate', 'gold') : badge('Unavailable', 'muted') });
  rows.push({ key: 'ema9', name: 'EMA 9', value: fmt(a.ema9), badge: vsPrice(a.ema9) });
  rows.push({ key: 'ema20', name: 'EMA 20', value: fmt(a.ema20), badge: vsPrice(a.ema20) });
  rows.push({ key: 'ema50', name: 'EMA 50', value: fmt(a.ema50), badge: vsPrice(a.ema50) });
  const strategy = readMaStrategy(a.maStrategy);
  rows.push({ key: 'maStrategy', name: 'EMA 20/50 strategy', value: maStrategyText(strategy),
    detail: strategy?.detail || 'Supplemental only; 50 closed candles are required.',
    badge: !strategy?.available ? badge('Unavailable', 'muted') : strategy.direction === 'BUY' ? badge('BUY (+1)', 'good') : strategy.direction === 'SELL' ? badge('SELL (−1)', 'bad') : badge('HOLD (0)', 'muted') });
  rows.push({ key: 'ema200', name: 'EMA 200', value: a.ema200 === null ? `Unavailable (needs 200 closed candles, have ${a.candleCount})` : fmt(a.ema200), badge: vsPrice(a.ema200) });
  rows.push({ key: 'sma50', name: 'SMA 50', value: fmt(a.sma50), badge: vsPrice(a.sma50) });
  rows.push({ key: 'sma200', name: 'SMA 200', value: a.sma200 === null ? `Unavailable (needs 200 closed candles, have ${a.candleCount})` : fmt(a.sma200), badge: vsPrice(a.sma200) });
  rows.push({ key: 'sar', name: 'Parabolic SAR', value: fmt(positive(a.sar?.value)), detail: a.sar ? 'Step 0.02 · maximum 0.20' : '',
    badge: !a.sar ? badge('Unavailable', 'muted') : a.sar.direction === 'UP' ? badge('Bullish', 'good') : badge('Bearish', 'bad') });
  const { upper, lower } = a.bb;
  rows.push({ key: 'bb', name: 'Bollinger (20, 2)', value: positive(upper) && positive(lower) ? `Upper ${fmt(upper)} · Lower ${fmt(lower)}` : 'Unavailable',
    badge: !positive(upper) || !p ? badge('Unavailable', 'muted') : p > upper ? badge('Above upper', 'warn') : p < lower ? badge('Below lower', 'warn') : badge('Inside bands', 'muted') });
  const fib = a.fib;
  const structure = String(fib?.structure || '').replaceAll('_', ' ');
  rows.push({ key: 'fib', name: 'Fibonacci & HH/HL', value: fib ? `38.2% ${fmt(fib.fib382)} · 61.8% ${fmt(fib.fib618)}` : 'Unavailable',
    detail: fib ? `${structure} · 50% ${fmt(fib.fib500)}` : 'Not enough closed candles',
    badge: fib?.structure === 'BULLISH_HH_HL' ? badge('Bullish HH/HL', 'good') : fib?.structure === 'BEARISH_LH_LL' ? badge('Bearish LH/LL', 'bad') : badge(fib ? 'Ranging' : 'Unavailable', 'muted') });
  /* Volume Analysis Engine rows (declared kind; withheld honestly when the feed has none). */
  const vvol = a.volume;
  if (vvol && typeof vvol === 'object') {
    const imb = vvol.imbalance, prof = vvol.profile;
    rows.push({ key: 'volKind', name: 'Volume kind', value: vvol.kindLabel || 'Volume unavailable',
      detail: vvol.available ? `${vvol.coveragePct}% of bars carry ${vvol.kind} volume` : (vvol.reason || 'Feed publishes no volume'),
      badge: !vvol.available ? badge('Unavailable', 'muted') : vvol.stale ? badge('Stale', 'warn') : badge(vvol.kind === 'exchange' ? 'Exchange' : vvol.kind === 'estimated' ? 'Estimated' : 'Tick', 'gold') });
    rows.push({ key: 'volImbalance', name: 'Volume imbalance (20)', value: imb ? `${imb.imbalanceBias} · delta ${imb.deltaPct20 > 0 ? '+' : ''}${Number(imb.deltaPct20).toFixed(1)}%` : 'Unavailable',
      detail: imb ? `Strength ${Math.round(imb.imbalanceStrengthPct)}/100 · CVD ${String(imb.cvdSlope).toLowerCase()}${imb.divergence ? ` · OBV ${String(imb.divergence).toLowerCase()} divergence` : ''}` : 'Needs volume-bearing closed candles',
      badge: !imb ? badge('Unavailable', 'muted') : imb.imbalanceBias === 'BULLISH' ? badge('Bullish', 'good') : imb.imbalanceBias === 'BEARISH' ? badge('Bearish', 'bad') : badge('Neutral', 'muted') });
    rows.push({ key: 'volProfile', name: 'Volume profile POC', value: prof ? fmt(prof.poc) : 'Unavailable',
      detail: prof ? `VAH ${fmt(prof.vah)} · VAL ${fmt(prof.val)} · ${prof.hvn.length} HVN / ${prof.lvn.length} LVN` : 'Needs 20+ bars with volume',
      badge: !prof ? badge('Unavailable', 'muted') : p > prof.vah ? badge('Above value', 'good') : p < prof.val ? badge('Below value', 'bad') : badge('In value', 'gold') });
    const fvg = vvol.fvg;
    rows.push({ key: 'fvg', name: 'Fair Value Gaps', value: fvg ? `${fvg.unfilledBullish} bullish · ${fvg.unfilledBearish} bearish unfilled` : 'Unavailable',
      detail: fvg ? `${fvg.nearestBullish ? `Bullish mid ${fmt(fvg.nearestBullish.midpoint)} · ` : ''}${fvg.nearestBearish ? `Bearish mid ${fmt(fvg.nearestBearish.midpoint)}` : 'No live bearish gap'}` : 'Price geometry needs 10+ closed candles',
      badge: !fvg ? badge('Unavailable', 'muted') : badge('Geometry', 'muted') });
  }
  /* Mallah Unified sequence rows (additive diagnostics; never counted as confirmations). */
  const mz = a.mallahUnified;
  if (mz && typeof mz === 'object') {
    const sideKey = a.direction === 'BEARISH' ? 'SELL' : a.direction === 'BULLISH' ? 'BUY' : null;
    const side = selectMallahSide(mz, sideKey);
    if (mz.available === true && side) {
      const stepWord = (ok) => ok ? 'yes' : 'no';
      rows.push({ key: 'mallahGrade', name: 'Mallah Unified grade', value: `${side.side} · Grade ${side.grade}`,
        detail: side.vetoes.length ? `Vetoes: ${side.vetoes.join(', ')}` : (side.nextRequiredCondition ? `Next required: ${side.nextRequiredCondition.replaceAll('_', ' ').toLowerCase()}` : 'All mandatory steps present'),
        badge: side.grade === 'A+' ? badge('A+', 'good') : side.grade === 'A' ? badge('A', 'gold') : badge('B', 'muted') });
      rows.push({ key: 'mallahSequence', name: 'Mallah sequence (S·T·D·P·E)', value: `Sweep ${stepWord(side.checks.sweep)} · MSS ${stepWord(side.checks.mss)} · Displacement FVG ${stepWord(side.checks.displacementFvg)} · POI tap ${stepWord(side.checks.poiTap)} · Confirmation ${stepWord(side.checks.confirmation)}`,
        detail: `Premium/discount: ${side.premiumDiscount.zone.toLowerCase()}${side.premiumDiscount.positionPct === null ? '' : ' ' + side.premiumDiscount.positionPct + '%'} · Bonuses: ${side.bonusCount}`,
        badge: side.checks.sweep && side.checks.mss ? badge('Sequence formed', 'gold') : badge('Incomplete', 'muted') });
      const ref = side.references;
      rows.push({ key: 'mallahPoi', name: 'Mallah POI & references', value: side.poi ? `${side.poi.type} mid ${fmt(side.poi.mid)}` : 'No POI formed',
        detail: ref ? `Stop ref ${fmt(ref.stop)} · Target ref ${fmt(ref.target)} · RR to target ${ref.rewardRiskToTarget === null ? 'Unavailable' : '1:' + ref.rewardRiskToTarget}` : 'Geometry unreadable on this series',
        badge: side.poi ? badge('POI formed', 'gold') : badge('Unavailable', 'muted') });
    } else {
      rows.push({ key: 'mallahGrade', name: 'Mallah Unified grade', value: 'Unavailable',
        detail: mz.reason || 'Mallah Unified unavailable on this series.',
        badge: badge('Unavailable', 'muted') });
    }
  }
  return rows;
}

/** Counts of directional indicator confirmations (RSI, MACD, EMA 9/20/50/200, SMA 50/200). */
export function confirmationCount(rows) {
  const directional = (Array.isArray(rows) ? rows : []).filter(r => ['rsi', 'macd', 'ema9', 'ema20', 'ema50', 'ema200', 'sma50', 'sma200'].includes(r.key));
  return {
    bull: directional.filter(r => r.badge.label === 'Bullish').length,
    bear: directional.filter(r => r.badge.label === 'Bearish').length,
    available: directional.filter(r => r.badge.label !== 'Unavailable').length
  };
}

/* ---------- validated signal + summary ---------- */
export function confidenceClass(c) {
  const n = num(c);
  if (n === null) return 'Unavailable';
  return n >= 75 ? 'High' : n >= 60 ? 'Moderate' : 'Low';
}

/**
 * Combine the timeframe analysis with the validated scan reading.
 * Status is ANALYSIS COMPLETE only when the scan has a complete, consistent
 * setup AND the selected timeframe does not contradict it.
 */
/** An analysis that carries real indicator readings. UNAVAILABLE and INVALID_DATA analyses have no
 * direction, trend or candle time: every consumer must treat both the same way (an INVALID_DATA analysis
 * reaching the direction logic used to throw and leave the page stuck in "Analyzing…"). */
export const usableAnalysis = a => Boolean(a && a.status !== 'UNAVAILABLE' && a.status !== 'INVALID_DATA');

/** Provider family of a source label, so a confirmation never mixes two providers' candles. */
export function providerFamily(source) {
  const s = String(source || '');
  if (/exness|mt5/i.test(s)) return 'Exness MT5';
  if (/yahoo/i.test(s)) return 'Yahoo Finance';
  if (/deriv/i.test(s)) return 'Deriv';
  return null;
}

export function buildSignal(analysis, reading, nowMs) {
  const s = signalAnalysis(reading, nowMs);
  const out = { ...s, confirmation: 'Unavailable', confirmed: false };
  if (!usableAnalysis(analysis)) {
    return { ...out, status: 'DATA UNAVAILABLE', confidence: null, statusDetail: analysis?.detail || 'No verified market data for this instrument and timeframe.', confirmation: 'No verified candles — nothing confirmed' };
  }
  if (analysis.stale) {
    return { ...out, status: 'DATA UNAVAILABLE', confidence: null, statusDetail: 'The newest closed candle is stale (market closed or feed paused). No current signal is shown.', confirmation: 'Stale data — not confirmed' };
  }
  if (analysis.symbol && reading?.symbol && reading.symbol !== analysis.symbol) {
    return { ...out, status: 'DATA UNAVAILABLE', confidence: null, statusDetail: `The validated scan answered for ${reading.symbol}, not ${analysis.symbol}. No cross-instrument signal is claimed.`, confirmation: 'Instrument mismatch — not confirmed' };
  }
  if (s.status === 'DATA UNAVAILABLE') return { ...out, confidence: null, confirmation: 'Validated scan unavailable — not confirmed' };
  const tfDir = ['BULLISH', 'BEARISH', 'NEUTRAL'].includes(analysis.direction) ? analysis.direction : 'NEUTRAL';
  const scanProvider = providerFamily(reading?.source || reading?.data_source), tfProvider = providerFamily(analysis.source);
  if (s.side !== 'WAIT' && scanProvider && tfProvider && scanProvider !== tfProvider) {
    /* Two providers' candle histories are never combined into one confirmation. */
    return { ...out, status: 'WATCH', confirmed: false, confirmation: `Not confirmed — the validated scan read ${scanProvider} candles, this timeframe read ${tfProvider} candles`,
      statusDetail: `The validated scan leans ${s.side} on ${scanProvider} data, but the ${analysis.timeframe} chart is ${tfProvider} data. Different providers are never combined into one confirmation.` };
  }
  if (s.side === 'WAIT') return { ...out, confirmation: `${analysis.timeframe} reads ${tfDir.toLowerCase()}; the validated scan has no setup` };
  const agrees = (s.side === 'BUY' && tfDir === 'BULLISH') || (s.side === 'SELL' && tfDir === 'BEARISH');
  const contradicts = (s.side === 'BUY' && tfDir === 'BEARISH') || (s.side === 'SELL' && tfDir === 'BULLISH');
  if (contradicts) {
    return { ...out, status: 'WATCH', confirmed: false, confirmation: `${analysis.timeframe} reads ${tfDir.toLowerCase()} — contradicts the ${s.side} scan`,
      statusDetail: `The validated scan leans ${s.side}, but the ${analysis.timeframe} timeframe reads ${tfDir.toLowerCase()}. Keep watching.` };
  }
  if (!agrees) {
    return { ...out, status: 'WATCH', confirmed: false, confirmation: `${analysis.timeframe} is neutral — partial confirmation only`,
      statusDetail: `The validated scan leans ${s.side}, but the ${analysis.timeframe} timeframe is neutral. Keep watching.` };
  }
  return { ...out, confirmed: s.status === 'ANALYSIS COMPLETE', confirmation: `Confirmed by the ${analysis.timeframe} timeframe` };
}

export function summaryCards(analysis, signal, nowMs) {
  const a = usableAnalysis(analysis) ? analysis : null;
  const status = signal?.status || 'DATA UNAVAILABLE';
  const conf = status === 'DATA UNAVAILABLE' ? null : num(signal?.confidence);
  return {
    status: { value: status, tone: status === 'ANALYSIS COMPLETE' ? 'good' : status === 'WATCH' ? 'warn' : status === 'WAIT' ? 'muted' : 'bad', detail: signal?.confirmation || 'Not confirmed' },
    direction: a ? { value: a.direction === 'BULLISH' ? 'Bullish' : a.direction === 'BEARISH' ? 'Bearish' : 'Neutral', tone: a.direction === 'BULLISH' ? 'good' : a.direction === 'BEARISH' ? 'bad' : 'muted',
      trend: { UPTREND: 'Uptrend', DOWNTREND: 'Downtrend', CONSOLIDATION: 'Consolidation', UNAVAILABLE: 'Trend unavailable' }[a.trend], structure: a.structure }
      : { value: 'Unavailable', tone: 'muted', trend: 'No verified candles', structure: '—' },
    confidence: conf === null ? { value: 'Unavailable', pct: 0, cls: 'Unavailable', detail: status === 'DATA UNAVAILABLE' ? 'Shown only for a current, validated analysis' : 'The validated scan supplied no score' }
      : { value: Math.round(conf) + '%', pct: Math.max(0, Math.min(100, Math.round(conf))), cls: confidenceClass(conf), detail: 'Validated quality score — not a probability' },
    time: a ? { value: formatEat(a.analysedAt, { seconds: false }), detail: `Closed ${a.timeframe} candle · ${formatAgeShort(Math.max(0, nowMs - a.analysedAt))}`, fresh: !a.stale, freshness: a.stale ? 'STALE' : 'FRESH' }
      : { value: 'Unknown', detail: 'No verified candle close', fresh: false, freshness: 'UNKNOWN' }
  };
}

/** Overall assessment sentence — descriptive only, never an instruction. */
export function assessment(analysis, signal, rows) {
  if (!usableAnalysis(analysis)) return 'No assessment: verified market data is unavailable for this selection.';
  if (analysis.stale) return 'No current assessment: the last closed candle is stale. Values describe that candle only.';
  const c = confirmationCount(rows);
  const tf = analysis.timeframe;
  const lean = c.bull > c.bear ? 'bullish' : c.bear > c.bull ? 'bearish' : 'mixed';
  const base = `${c.bull} of ${c.available} directional indicators read bullish and ${c.bear} bearish on ${tf} (${lean}).`;
  if (signal?.status === 'ANALYSIS COMPLETE') return base + ` The validated scan and ${tf} agree on ${signal.side}. Informational only.`;
  if (signal?.status === 'WATCH') return base + ' Direction detected without full confirmation — watch, do not treat as a setup.';
  if (signal?.status === 'WAIT') return base + ' The validated scan finds no aligned setup — wait.';
  return base + ' The validated scan is unavailable, so no signal status is claimed.';
}

/* ---------- analytical decision ---------- */
export const SA_DECISIONS = Object.freeze(['BUY', 'SELL', 'WAIT', 'INSUFFICIENT DATA', 'STALE', 'DATA UNAVAILABLE', 'ERROR']);
const INSUFFICIENT_REASONS = new Set(['INSUFFICIENT_HISTORY', 'NO_CLOSED_CANDLE', 'INSUFFICIENT_DATA', 'TOO_FEW_CANDLES']);
const ERROR_REASONS = new Set(['INVALID_INDICATORS', 'ANALYSIS_ERROR']);

/**
 * One explicit analytical state per instrument and timeframe, with the exact reason. Deterministic and
 * derived only from the analysis and the validated-scan signal already built: it never upgrades a
 * reading. BUY / SELL need a current analysis, a validated BUY / SELL scan that passed its gates
 * (ANALYSIS COMPLETE) and agreement of this timeframe; everything short of that is WAIT with the
 * failed condition named. The score is a quality score, never a probability of profit.
 */
export function analyticalDecision(analysis, signal) {
  if (!analysis) return { state: 'DATA UNAVAILABLE', tone: 'muted', reason: 'No analysis has completed yet for this selection.' };
  if (analysis.reason && ERROR_REASONS.has(analysis.reason)) return { state: 'ERROR', tone: 'bad', reason: analysis.detail || 'The analysis engine failed on this data.' };
  if (analysis.status === 'INVALID_DATA') return { state: 'DATA UNAVAILABLE', tone: 'bad', reason: 'Provider candles failed validation: ' + (analysis.detail || 'invalid OHLC.') };
  if (analysis.status === 'UNAVAILABLE') {
    if (INSUFFICIENT_REASONS.has(analysis.reason) || analysis.evidenceCategory === 'INSUFFICIENT') return { state: 'INSUFFICIENT DATA', tone: 'warn', reason: analysis.detail || 'Not enough closed candles for the indicators.' };
    if (analysis.engine === 'ERROR') return { state: 'ERROR', tone: 'bad', reason: analysis.detail || 'The analysis engine failed.' };
    return { state: 'DATA UNAVAILABLE', tone: 'bad', reason: analysis.detail || 'No verified candles for this instrument and timeframe.' };
  }
  if (analysis.stale || analysis.status === 'STALE') return { state: 'STALE', tone: 'warn', reason: 'The newest closed candle is stale (market closed or feed paused). No current direction is claimed.' };
  const lean = analysis.direction === 'BULLISH' ? 'bullish' : analysis.direction === 'BEARISH' ? 'bearish' : 'neutral';
  if (!signal) return { state: 'WAIT', tone: 'muted', reason: `${analysis.timeframe} reads ${lean}; the validated scan has not answered, so nothing is confirmed.` };
  if (signal.status === 'ANALYSIS COMPLETE' && signal.confirmed === true && (signal.side === 'BUY' || signal.side === 'SELL')) {
    return { state: signal.side, tone: signal.side === 'BUY' ? 'good' : 'bad', reason: `Validated ${signal.side} scan passed its gates and the ${analysis.timeframe} timeframe agrees.` };
  }
  if (signal.status === 'DATA UNAVAILABLE') return { state: 'WAIT', tone: 'muted', reason: `${analysis.timeframe} reads ${lean}, but the validated scan is unavailable (${String(signal.statusDetail || signal.detail || 'no reading').slice(0, 160)}). A single timeframe alone is not a BUY or SELL.` };
  if (signal.status === 'WATCH') return { state: 'WAIT', tone: 'warn', reason: String(signal.statusDetail || signal.confirmation || 'Direction without full confirmation.').slice(0, 260) };
  return { state: 'WAIT', tone: 'muted', reason: `${analysis.timeframe} reads ${lean}; the validated scan finds no aligned setup.` + (signal.statusDetail ? ' ' + String(signal.statusDetail).slice(0, 160) : '') };
}

/** When the shown reading is re-evaluated (next candle close) and when it is withdrawn as STALE. */
export function signalValidity(analysis) {
  if (!usableAnalysis(analysis) || !Number.isFinite(analysis.analysedAt) || !Number.isFinite(analysis.granularity)) return null;
  const period = analysis.granularity * 1000;
  return { nextCloseAt: analysis.analysedAt + period, staleAt: analysis.analysedAt + period * 2 + 60000 };
}

/* ---------- ATR risk plan (reference only, never an order) ---------- */
export const SA_ATR_MULTIPLIERS = Object.freeze([1, 1.5, 2, 2.5, 3]);
export const SA_ATR_DEFAULT_MULTIPLIER = 1.5;
export const SA_ATR_TARGET_R = 2;
export const SA_ATR_NOTICE = 'ATR reference levels from the last closed candle — analysis only, not an order. Nothing is sent to a broker.';
/**
 * ATR (14) stop-loss plan for the shown market and timeframe.
 *   stop distance = ATR (14) × multiplier, measured from the last closed candle's close (the entry reference)
 *   planned risk  = balance × risk %            (the account currency of the balance entered)
 *   position size = planned risk ÷ stop distance (positionSize from ./signalreview.js — the review ticket's own rule)
 *   2R target     = entry ± 2 × stop distance
 * side: 'BUY' or 'SELL' plans one side; anything else gives both sides as references.
 * Returns { status: 'READY' | 'NEEDS_INPUT' | 'UNAVAILABLE', ... } — never invents a balance, a price or an ATR.
 */
export function atrRiskPlan({ analysis, side = null, multiplier = SA_ATR_DEFAULT_MULTIPLIER, balance = null, riskPct = null, contractSize = null } = {}) {
  if (!usableAnalysis(analysis)) return { status: 'UNAVAILABLE', reason: 'No verified analysis for this market and timeframe, so no ATR levels are shown.' };
  const pts = Array.isArray(analysis.chart) ? analysis.chart : [];
  const last = pts[pts.length - 1];
  const atr = positive(last?.atr) ?? positive(analysis.atr);
  const entry = positive(last?.c);
  if (atr === null || entry === null) return { status: 'UNAVAILABLE', reason: 'ATR (14) needs at least 14 verified closed candles.' };
  if (analysis.stale) return { status: 'UNAVAILABLE', reason: 'The candles are stale, so ATR levels would describe an old market and are withheld.' };
  const m = SA_ATR_MULTIPLIERS.includes(Number(multiplier)) ? Number(multiplier) : SA_ATR_DEFAULT_MULTIPLIER;
  const distance = atr * m;
  const sides = side === 'BUY' || side === 'SELL' ? [side] : ['BUY', 'SELL'];
  const levels = sides.map(s => {
    const dir = s === 'BUY' ? 1 : -1, stop = entry - dir * distance;
    return { side: s, stop, target: entry + dir * distance * SA_ATR_TARGET_R, valid: stop > 0 };
  }).filter(l => l.valid);
  const base = { atr, atrPct: (atr / entry) * 100, entry, multiplier: m, stopDistance: distance, levels, sides,
    planned: side === 'BUY' || side === 'SELL', digits: analysis.digits, candleTime: last.t, timeframe: analysis.timeframe, symbol: analysis.symbol };
  const b = positive(balance), r = positive(riskPct);
  if (b === null || r === null || r > 5) return { ...base, status: 'NEEDS_INPUT', size: null,
    reason: r !== null && r > 5 ? 'Risk % must be between 0.01 and 5.' : 'Enter the account balance and risk % (Signal gates & review) to size the position.' };
  const size = positionSize({ balance: b, riskPct: r, stopDistance: distance, contractSize: positive(contractSize) });
  if (!size) return { ...base, status: 'NEEDS_INPUT', size: null, reason: 'The position could not be sized from these inputs.' };
  return { ...base, status: 'READY', balance: b, riskPct: r, size };
}

/* ---------- evidence record ---------- */
export const SA_CONFIDENCE_RULE = 'The displayed confidence is the validated scan\'s own quality score (0–100; WAIT capped at 45 by server/lib/gateddecision.js), shown only when this timeframe is current and does not contradict the scan. It is a quality score, not a probability of profit or a calibrated win rate.';
/** LIVE needs current candles AND a live quote (≤ 15 s); current candles alone are DELAYED; a stale series is HISTORICAL. */
export function analysisDataState(analysis, quote = null) {
  if (!usableAnalysis(analysis)) return 'UNAVAILABLE';
  if (/synthetic|simulat|sample|demo candles/i.test(analysis.source || '')) return 'SIMULATED';
  if (analysis.stale) return 'HISTORICAL';
  return analysis.feedLive === true && quote === 'LIVE' ? 'LIVE' : 'DELAYED';
}
/**
 * The complete evidence behind one analysis: which readings support the shown direction, which contradict it,
 * what would invalidate it, and how the confidence is calculated. It explains the signal; it never changes it.
 */
export function evidenceRecord(analysis, signal, rows, nowMs, quote = null) {
  const a = usableAnalysis(analysis) ? analysis : null;
  const current = signal && signal.status !== 'DATA UNAVAILABLE';
  const side = current && ['BUY', 'SELL'].includes(signal.side) ? signal.side : 'WAIT';
  const supporting = [], contradicting = [], bullish = [], bearish = [];
  if (a) {
    for (const r of Array.isArray(rows) ? rows : []) {
      if (r.key === 'maStrategy') continue; // supplemental evidence must not affect the existing signal explanation or conflicts
      if (r.badge.tone === 'good') bullish.push(`${r.name} ${r.badge.label.toLowerCase()}`);
      else if (r.badge.tone === 'bad') bearish.push(`${r.name} ${r.badge.label.toLowerCase()}`);
    }
    if (a.trend === 'UPTREND') bullish.push(`${a.timeframe} uptrend`);
    if (a.trend === 'DOWNTREND') bearish.push(`${a.timeframe} downtrend`);
  }
  if (side === 'BUY') { supporting.push(...bullish); contradicting.push(...bearish); }
  if (side === 'SELL') { supporting.push(...bearish); contradicting.push(...bullish); }
  const stop = side !== 'WAIT' && signal.levels?.ok ? positive(signal.levels.sl) : null;
  const invalidation = [];
  if (side !== 'WAIT') {
    const under = side === 'BUY';
    if (stop !== null) invalidation.push(`Price reaches the ${under ? 'lower' : 'upper'} stop reference ${formatPrice(stop, a?.digits)}`);
    invalidation.push(`A new 5-minute close no longer reads ${side} in the validated scan`);
    if (a) invalidation.push(`${a.timeframe} turns ${under ? 'bearish' : 'bullish'} on a closed candle`);
  }
  const conflicts = [];
  if (a?.stale || analysis?.status === 'STALE') conflicts.push('The newest provider candle is stale; no current direction is claimed.');
  if (side !== 'WAIT' && contradicting.length) conflicts.push(`${side} scan contradicts ${a?.candleCount ?? 0} closed ${a?.timeframe} candles (${contradicting.slice(0, 3).join(', ')}).`);
  if (a && a.gaps > 0) conflicts.push(`${a.gaps} session gap(s) in the candle history; no candles were invented to fill them.`);
  const category = a
    ? evidenceCategory({ stale: a.stale, conflicts, insufficient: a.status === 'INSUFFICIENT' })
    : evidenceCategory({ unavailable: true });
  return {
    symbol: a?.symbol ?? signal?.symbol ?? null, timeframe: a?.timeframe ?? null,
    analysedAt: a?.analysedAt ?? null, evaluatedAt: num(nowMs), source: a?.source ?? 'Unavailable',
    sourceTimeMs: a?.feedTimeMs ?? null, calculationTimeMs: a?.analysedAt ?? null,
    fetchedAtMs: a?.fetchedAtMs ?? null, gaps: a?.gaps ?? 0,
    evidenceCategory: category, conflicts,
    dataState: analysisDataState(analysis, quote), direction: side, analyticalStatus: signal?.status || 'DATA UNAVAILABLE',
    confidence: current ? num(signal.confidence) : null, confidenceClass: confidenceClass(current ? signal.confidence : null),
    confidenceRule: SA_CONFIDENCE_RULE, supporting, contradicting, bullish, bearish, invalidation
  };
}

/* ---------- analysis history ---------- */
const TF_ALIASES = { '1m': 'M1', '5m': 'M5', '15m': 'M15', '30m': 'M30', '1h': 'H1', '2h': 'H2', '4h': 'H4', '1d': 'D1' };
const normTf = tf => (typeof tf === 'string' ? (TF_ALIASES[tf.toLowerCase()] || tf.toUpperCase()).slice(0, 8) : '');

/** A device record of one completed analysis (stored locally, never sent anywhere). */
export function deviceRecord(analysis, signal) {
  if (!usableAnalysis(analysis) || !validSymbol(analysis.symbol) || !SA_TIMEFRAMES[analysis.timeframe] || !Number.isFinite(analysis.analysedAt)) return null;
  return {
    id: `device:${analysis.symbol}:${analysis.timeframe}:${analysis.analysedAt}`,
    at: analysis.analysedAt, symbol: analysis.symbol, timeframe: analysis.timeframe,
    direction: analysis.direction, status: SA_STATUSES.includes(signal?.status) ? signal.status : 'DATA UNAVAILABLE',
    stale: Boolean(analysis.stale), maStrategy: readMaStrategy(analysis.maStrategy)
  };
}

/** Merge durable service rows and device records, validate, filter and sort (newest first). */
export function historyRows({ serviceRows = [], deviceRows = [] } = {}, { symbol = '', timeframe = '', direction = '' } = {}) {
  const out = []; let rejected = 0;
  for (const row of Array.isArray(serviceRows) ? serviceRows : []) {
    const atRaw = num(row?.candleCloseAt); const at = atRaw === null ? null : atRaw > 1e12 ? atRaw : atRaw * 1000;
    if (!row || typeof row.id !== 'string' || !validSymbol(row.symbol) || !['BUY', 'SELL'].includes(row.side) || !at || typeof row.timeframe !== 'string') { rejected++; continue; }
    out.push({ id: 'service:' + row.id, at, symbol: row.symbol, timeframe: normTf(row.timeframe), direction: row.side === 'BUY' ? 'BULLISH' : 'BEARISH',
      status: 'ANALYSIS COMPLETE', validation: outcomeLabel(row.status), origin: 'Signal service', maStrategy: readMaStrategy(row.maStrategy) ?? readMaStrategy(row.indicators?.maStrategy) ?? readMaStrategy(row.evidence?.maStrategy) ?? readMaStrategy(row.evidence?.readings?.maStrategy) });
  }
  for (const row of Array.isArray(deviceRows) ? deviceRows : []) {
    const at = num(row?.at);
    if (!row || typeof row.id !== 'string' || !validSymbol(row.symbol) || !SA_TIMEFRAMES[row.timeframe] || !at || !['BULLISH', 'BEARISH', 'NEUTRAL'].includes(row.direction) || !SA_STATUSES.includes(row.status)) { rejected++; continue; }
    out.push({ id: row.id, at, symbol: row.symbol, timeframe: row.timeframe, direction: row.direction, status: row.status,
      validation: [row.stale ? 'Not validated — stale data at analysis time' : 'Not validated (analysis record)', 'muted'], origin: 'This device', maStrategy: readMaStrategy(row.maStrategy) });
  }
  const unique = [...new Map(out.map(r => [r.id, r])).values()].sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
  const rows = unique.filter(r => (!symbol || r.symbol === symbol) && (!timeframe || r.timeframe === timeframe) && (!direction || r.direction === direction));
  return { rows, total: unique.length, rejected, symbols: [...new Set(unique.map(r => r.symbol))].sort(), timeframes: [...new Set(unique.map(r => r.timeframe))].sort() };
}

/* ---------- system health ---------- */
/** Each part: {state: 'OPERATIONAL'|'CONNECTED'|'UNAVAILABLE'|'WARNING'|'ERROR'|'CHECKING', detail}. */
export function healthSummary(parts) {
  const states = Object.values(parts).map(p => p?.state || 'CHECKING');
  if (states.includes('CHECKING')) return { overall: 'CHECKING', label: 'Checking systems…', tone: 'muted' };
  if (states.includes('ERROR')) return { overall: 'ERROR', label: 'System error detected', tone: 'bad' };
  if (states.includes('WARNING') || states.includes('UNAVAILABLE')) return { overall: 'WARNING', label: 'Some systems unavailable', tone: 'warn' };
  return { overall: 'OPERATIONAL', label: 'All systems operational', tone: 'good' };
}
export const healthTone = s => (s === 'OPERATIONAL' || s === 'CONNECTED' ? 'good' : s === 'ERROR' ? 'bad' : s === 'CHECKING' ? 'muted' : 'warn');
export const healthLabel = s => ({ OPERATIONAL: 'Operational', CONNECTED: 'Connected', UNAVAILABLE: 'Unavailable', WARNING: 'Warning', ERROR: 'Error', CHECKING: 'Checking…' })[s] || 'Checking…';

export { formatPrice, priceDigits, validSymbol } from './sniperdashboardmodel.js';
