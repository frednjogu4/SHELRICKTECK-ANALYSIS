/**
 * SHELRICKTECH — single-timeframe evaluation shared by every surface (pure, no I/O).
 *
 * Moved here unchanged from src/supervisor.js (evaluateSingleTimeframe + indicator wrappers) and
 * src/sniperdashboardmodel.js (closedCandles) so the browser, the PC server, the Cloudflare Worker and
 * the bridge signal route evaluate the SAME candles with the SAME code. Both src modules re-export
 * these functions, so every existing import keeps working. (Audit SIG-01, 21 Dec 2026.)
 */
import {
  sma as referenceSMA,
  ema as referenceEMA,
  rsi as referenceRSI,
  macd as referenceMACD,
  bollingerBands as referenceBollinger,
  atr as referenceATR,
  fibonacciAndLevels as referenceFibAndLevels,
} from './indicators.js';
import { maStrategy } from './mastrategy.js';
import {
  ANALYSIS_TIMEFRAMES,
  EXTENDED_ANALYSIS_TIMEFRAMES,
  validateCandleRow,
  validateAnalysisSnapshot,
  validateIndicatorOutputs,
} from './analysiscontract.js';

const num = value => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const positive = value => { const n = num(value); return n !== null && n > 0 ? n : null; };

/* ---------------- Core indicator math (completed candles only) ---------------- */

/* Keep one indicator implementation across the Supervisor and Signal Analyzer.
 * These wrappers preserve the Supervisor's established result shapes. */
export function calcSMA(values, period) {
  return referenceSMA(values, period);
}

export function calcEMA(values, period) {
  return referenceEMA(values, period);
}

export function calcRSI(closes, period = 14) {
  return referenceRSI(closes, period);
}

export function calcMACD(closes, fast = 12, slow = 26, sigPeriod = 9) {
  const result = referenceMACD(closes, fast, slow, sigPeriod);
  return result ? { macd: result.line, signal: result.signal, histogram: result.histogram } : null;
}

export function calcBollinger(closes, period = 20, mult = 2) {
  const result = referenceBollinger(closes, period, mult);
  return result ? {
    upper: result.upper,
    middle: result.mid,
    lower: result.lower,
    bandwidthPct: result.bandwidth === null ? null : result.bandwidth * 100,
  } : null;
}

export function calcATR(candles, period = 14) {
  return referenceATR(candles, period);
}

export function calcFibAndLevels(candles, lookback = 60) {
  return referenceFibAndLevels(candles, lookback);
}

/** Evaluate a single timeframe's completed candles -> BUY/SELL/WAIT + 0..100 confluence scores. */
export function evaluateSingleTimeframe(rawCandles, tfLabel = '5m') {
  const invalidFrame = (reason, strategy = maStrategy([], { invalid: !/^Insufficient/.test(reason) })) => ({
    timeframe: tfLabel,
    available: false,
    direction: 'WAIT',
    buyStrength: 0,
    sellStrength: 0,
    score: 0,
    reason,
    maStrategy: strategy,
  });
  if (!Array.isArray(rawCandles) || !rawCandles.length) return invalidFrame('Insufficient completed candles (0/30 minimum)');
  /* Strict whole-series validation: one corrupt, duplicated or out-of-order row rejects the frame,
   * never dropped or sorted away. This keeps every surface reading the identical evidence. */
  const valid = [];
  let previous = -Infinity;
  for (const row of rawCandles) {
    const checked = validateCandleRow(row);
    if (!checked.ok) return invalidFrame(checked.detail);
    const c = checked.candle;
    if (c.time <= previous) return invalidFrame(c.time === previous
      ? 'Duplicate candle timestamps reject the series. Nothing was inferred.'
      : 'Candle timestamps are out of order. Nothing was sorted.');
    previous = c.time;
    valid.push({ ...c, volume: Number(row?.volume || 0) });
  }
  if (valid.length < 30) return invalidFrame(`Insufficient completed candles (${valid.length}/30 minimum)`, maStrategy(valid.map(c => c.close)));

  const closes = valid.map((c) => c.close);
  const strategy = maStrategy(closes);
  const last = valid[valid.length - 1];
  const prev = valid[valid.length - 2];
  const ema9 = calcEMA(closes, 9);
  const ema21 = calcEMA(closes, 21);
  const ema20 = calcEMA(closes, 20);
  const ema50 = calcEMA(closes, 50);
  const ema200 = closes.length >= 200 ? calcEMA(closes, 200) : null;
  const sma50 = closes.length >= 50 ? calcSMA(closes, 50) : null;
  const sma200 = closes.length >= 200 ? calcSMA(closes, 200) : null;
  const rsi = calcRSI(closes, 14);
  const macd = calcMACD(closes, 12, 26, 9);
  const bb = calcBollinger(closes, 20, 2);
  const atr = calcATR(valid, 14);
  const fib = calcFibAndLevels(valid, Math.min(80, valid.length));
  const indicatorCheck = validateIndicatorOutputs({ ema9, ema21, ema20, ema50, ema200, sma50, sma200, rsi, atr,
    macd: macd ? { line: macd.macd, signal: macd.signal, histogram: macd.histogram } : null, bb });
  if (!indicatorCheck.ok) return invalidFrame(`Invalid indicator outputs (${indicatorCheck.invalid.join(', ')}). Nothing was inferred.`);

  const vols = valid.slice(-21, -1).map((c) => c.volume).filter((v) => v > 0);
  const avgVol = vols.length ? vols.reduce((a, b) => a + b, 0) / vols.length : 0;
  const volRatio = avgVol > 0 && last.volume > 0 ? last.volume / avgVol : null;

  let buyPts = 0, sellPts = 0, totalPossible = 0;
  const addVote = (w, condBuy, condSell) => {
    totalPossible += w;
    if (condBuy) buyPts += w;
    else if (condSell) sellPts += w;
  };

  if (ema9 != null && ema20 != null) addVote(16, ema9 > ema20 && last.close > ema9, ema9 < ema20 && last.close < ema9);
  if (ema20 != null && ema50 != null) addVote(18, ema20 > ema50 && last.close > ema50, ema20 < ema50 && last.close < ema50);
  if (ema200 != null) addVote(16, last.close > ema200, last.close < ema200);
  if (sma50 != null && sma200 != null) addVote(10, sma50 > sma200, sma50 < sma200);
  if (rsi != null) addVote(12, rsi > 52 && rsi < 74, rsi < 48 && rsi > 26);
  if (macd != null) addVote(14, macd.histogram > 0 && macd.macd > macd.signal, macd.histogram < 0 && macd.macd < macd.signal);
  if (bb != null) addVote(8, last.close > bb.middle && last.close < bb.upper * 1.002, last.close < bb.middle && last.close > bb.lower * 0.998);
  if (fib != null) addVote(10, fib.structure === 'BULLISH_HH_HL', fib.structure === 'BEARISH_LH_LL');
  // Price action candle body confirmation
  addVote(6, last.close > last.open && last.close > prev.close, last.close < last.open && last.close < prev.close);

  const buyStrength = totalPossible > 0 ? Math.round((buyPts / totalPossible) * 100) : 0;
  const sellStrength = totalPossible > 0 ? Math.round((sellPts / totalPossible) * 100) : 0;
  const lead = Math.abs(buyStrength - sellStrength);
  let direction = 'WAIT';
  if (buyStrength >= 55 && buyStrength - sellStrength >= 18) direction = 'BUY';
  else if (sellStrength >= 55 && sellStrength - buyStrength >= 18) direction = 'SELL';

  const score = direction === 'BUY' ? buyStrength : direction === 'SELL' ? sellStrength : Math.max(buyStrength, sellStrength);
  const atrPct = atr && last.close > 0 ? (atr / last.close) * 100 : 0;
  const volatilityRegime = atrPct > 0.65 ? 'HIGH' : atrPct < 0.12 ? 'QUIET' : 'NORMAL';

  return {
    timeframe: tfLabel,
    available: true,
    bars: valid.length,
    asOfSec: last.time,
    close: last.close,
    direction,
    buyStrength,
    sellStrength,
    neutralStrength: Math.max(0, 100 - buyStrength - sellStrength),
    score,
    lead,
    volatilityRegime,
    maStrategy: strategy,
    indicators: {
      ema9, ema21, ema20, ema50, ema200, sma50, sma200,
      rsi, macd, bb, atr, fib, volRatio, maStrategy: strategy,
    },
  };
}

/**
 * Validate a provider candle series and keep only CLOSED candles.
 * One corrupt row rejects the whole series instead of being silently dropped.
 * The shared analysis contract (server/lib/analysiscontract.js) supplies the exact
 * same validation and snapshot metadata to every Signal Analyzer surface.
 */
export function closedCandles(rows, granularitySec, nowSec, options = {}) {
  if (!positive(granularitySec) || !num(nowSec)) return { error: 'BAD_REQUEST', category: 'INVALID', detail: 'Unsupported timeframe.' };
  const envelope = options.history && typeof options.history === 'object' && !Array.isArray(options.history)
    ? { ...options.history, candles: rows }
    : { candles: rows };
  const checked = validateAnalysisSnapshot({
    symbol: options.symbol || 'UNKNOWN',
    timeframe: options.timeframe || 'CUSTOM',
    history: envelope,
    nowMs: nowSec * 1000,
    timeframes: options.timeframes || (options.timeframe ? EXTENDED_ANALYSIS_TIMEFRAMES : { CUSTOM: granularitySec }),
    minClosed: 1,
  });
  if (!checked.ok) return { error: checked.code, category: checked.category, detail: checked.detail };
  return { candles: checked.candles, snapshot: checked };
}
