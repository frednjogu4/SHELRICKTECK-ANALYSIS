/**
 * MEGA PRO trend lane — worker-facing shaping around lib/trendcore.js.
 *
 * Mirrors lib/snipersignalstrategy.js (the breakout lane) exactly in contract:
 * strict whole-series candle validation, content-hash signal identity,
 * swing/ATR stop with model-projected TP1/TP2, SIGNALS_ONLY mode and
 * executionEligible:false. A trend signal is information for the dashboards
 * and the existing gated execution surfaces — this module creates no order
 * path and bypasses no risk control; the bridge/desk gates remain the only
 * route from analysis to any broker action, unchanged.
 */
import { validatedSignalCandles, signalId, SIGNAL_MODE, INFORMATIONAL_LABEL } from './snipersignalstrategy.js';
import { TREND_STRATEGY, TREND_TIMEFRAME_SECONDS, TREND_DEFAULT_CONFIG, validateTrendConfig, evaluateTrendDecision } from './trendcore.js';

export { TREND_STRATEGY, TREND_DEFAULT_CONFIG, validateTrendConfig };
export const TREND_TIMEFRAMES = Object.freeze({ M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400 });
const failure = (code) => ({ ok: false, code, decision: null, signal: null });

/**
 * Evaluate one market/timeframe for the durable scanner.
 * `htfCandles` = {TIMEFRAME: closedCandles[]} for strictly higher timeframes
 * (already strictly validated by the caller, typically the worker's own
 * per-cycle cache). `spread` = verified spread in price units or null.
 * Returns the same envelope shape as evaluateSniperSignal plus `decision`.
 */
export function evaluateTrendSignal({ symbol, timeframe, candles, source, now = Date.now(), config, htfCandles = {}, spread = null, lastSignalCloseAt = null }) {
  const cfg = validateTrendConfig(config);
  const checked = validatedSignalCandles(symbol, timeframe, candles, now, TREND_TIMEFRAMES);
  if (!checked.ok) return { ...checked, decision: null, signal: null };
  if (typeof source !== 'string' || !source.trim() || source.length > 120) return failure('SOURCE_UNAVAILABLE');
  const { closed, step, closeAt } = checked;
  const htf = Object.entries(htfCandles || {})
    .filter(([tf]) => TF_SECONDS_LARGER(tf, timeframe))
    .map(([tf, rows]) => ({ timeframe: tf, candles: rows }));
  const decision = evaluateTrendDecision({ symbol, timeframe, candles: closed, nowMs: now, cfg, htf, spread, lastSignalCloseAt });
  if (!decision.plan || (decision.state !== 'BUY' && decision.state !== 'SELL')) {
    return { ...checked, code: decision.state === 'WAITING_FOR_CONFIRMATION' ? 'WAITING_FOR_CONFIRMATION' : decision.code, decision, signal: null };
  }
  const side = decision.state, dir = side === 'BUY' ? 1 : -1;
  const { entry, stopLoss: stop, tp1, tp2, rr, risk } = decision.plan;
  const round = (v) => Number(Number(v).toFixed(8));
  const signal_id = signalId({ strategy: TREND_STRATEGY, source, symbol, timeframe, side, candleCloseAt: closeAt });
  const expiry = closeAt + cfg.expiryBars * step * 1000;
  const signal = {
    signal_id, strategy: TREND_STRATEGY, instrument: symbol, broker_symbol: String(symbol).replace('/', ''),
    symbol, timeframe, direction: side, side, generated_at: now, createdAt: now,
    current_quote: { reference: true, bid: round(entry), ask: round(entry), value: round(entry) },
    quote_timestamp: closeAt,
    proposed_entry: round(entry), entry: round(entry),
    proposed_take_profit: [round(tp1), round(tp2)], tp1: round(tp1), tp2: round(tp2),
    proposed_stop_loss: round(stop), stop_loss: round(stop),
    rr, expiry, expiresAt: expiry, confidence: null,
    strength: decision.strength,
    crossover: decision.crossover,
    rationale: `Closed-bar EMA(${cfg.fastEma})/EMA(${cfg.slowEma}) ${decision.crossover.kind === 'UP' ? 'bullish' : 'bearish'} crossover with structure, momentum, ADX and multi-timeframe confirmation; swing/ATR stop; model-projected ${rr}R and ${cfg.rrTp2}R targets.`,
    indicators: {
      atr: round(decision.plan.atr), ema: decision.indicators.ema, sma: decision.indicators.sma,
      fastEma: decision.indicators.fastEma, slowEma: decision.indicators.slowEma,
      rsi: decision.indicators.rsi, macd: decision.indicators.macd, adx: decision.indicators.adx,
      bollinger: decision.indicators.bollinger,
    },
    market_data_source: source, source, mode: SIGNAL_MODE, executionEligible: false,
    informational_label: INFORMATIONAL_LABEL, status: 'ACTIVE', lastEvaluatedAt: closeAt, candleCloseAt: closeAt,
    evidence: {
      strength: decision.strength, alignment: decision.alignment, mtf: decision.mtf,
      crossover: decision.crossover, session: decision.session, volume: decision.volume,
      supportResistance: decision.supportResistance,
      closedCandles: closed.length, breakoutConfirmed: false, trendConfirmed: true,
      spread: Number.isFinite(spread) && spread >= 0 ? spread : 'UNVERIFIED',
      targets: `MODEL_PROJECTION_${String(cfg.rrTp1).replace('.', '_')}R_AND_${String(cfg.rrTp2).replace('.', '_')}R`,
      news: 'UNVERIFIED', accountRisk: 'NOT_EVALUATED',
      notice: 'Analytical reference only. Not a fill, execution approval, win probability or profit guarantee.',
    },
  };
  return { ...checked, code: 'VALID_SETUP', decision, signal };
}

function TF_SECONDS_LARGER(a, b) {
  const sa = TREND_TIMEFRAMES[a], sb = TREND_TIMEFRAMES[b];
  return Number.isFinite(sa) && Number.isFinite(sb) && sa > sb;
}

/** Higher timeframes (strictly above `timeframe`) from a confirmation list, longest first. */
export function higherTimeframes(timeframe, confirmation = TREND_DEFAULT_CONFIG.confirmationTimeframes) {
  return (confirmation || []).filter((tf) => TF_SECONDS_LARGER(tf, timeframe));
}
export { TREND_TIMEFRAME_SECONDS };
