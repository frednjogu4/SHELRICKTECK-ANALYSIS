/* ================================================================
 * Canonical signal service (ANALYSIS ONLY — never places orders)
 *
 * One analysis for every dashboard: validated candles from the market-data
 * pipeline -> indicators -> one deterministic strategy -> one result shape.
 *
 * Result states:
 *   BUY / SELL        the strategy's rules agree (a technical reading, not
 *                     advice and not an order)
 *   WAIT              a lean exists but the rules are not all met, or a
 *                     caution (opposing level close, momentum extreme) applies
 *   NO_SIGNAL         no directional agreement
 *   DATA_UNAVAILABLE  validated data could not be obtained (incomplete or
 *                     invalid data, too few closed candles)
 *   PROVIDER_ERROR    every eligible provider failed or is paused by its
 *                     circuit breaker (the reason and transport facts are kept)
 *   UNSUPPORTED       no configured provider publishes this market on this
 *                     timeframe (nothing was requested)
 *   STALE_DATA        the newest data is older than allowed while the market
 *                     should be open
 *   ANALYSIS_ERROR    the calculation itself failed
 * A failed data validation always stops the analysis: no indicator is
 * computed on unvalidated or forming candles.
 *
 * `confidence.score` is the share of strategy rules that agree (0-100). It
 * is NOT a probability of profit and is labelled so in every response.
 *
 * Indicators (closed candles only): EMA 20/50/200, SMA 20/50/200, Wilder
 * RSI 14, MACD 12/26/9, Bollinger 20/2, Wilder ATR 14 (server/lib/indicators.js
 * via intel/indicatorsuite.js), support/resistance, swing structure, breaks,
 * breakouts and candle patterns (intel/pricestructure.js).
 * ================================================================ */
import { indicatorSnapshot } from '../intel/indicatorsuite.js';
import { structureSnapshot } from '../intel/pricestructure.js';
import { normalizeTimeframe, MD_TF_ORDER, MD_TIMEFRAMES } from './timeframes.js';
import { CATALOGUE, findInstrument } from './catalogue.js';

export const SIGNAL_STATES = Object.freeze(['BUY', 'SELL', 'WAIT', 'NO_SIGNAL', 'DATA_UNAVAILABLE', 'STALE_DATA', 'PROVIDER_ERROR', 'UNSUPPORTED', 'ANALYSIS_ERROR']);
export const STRATEGY = Object.freeze({
  id: 'md-confluence-v1',
  name: 'Trend, momentum and structure confluence',
  version: '2026-12-28',
  rules: Object.freeze([
    'trend: close vs EMA50 and EMA50 vs EMA200 (EMA20 vs EMA50 when 200 bars are not available)',
    'momentum: Wilder RSI14 above 50 (bullish) or below 50 (bearish); 70+ / 30- is an extreme and counts as neutral',
    'macd: MACD(12,26,9) histogram above or below zero',
    'structure: confirmed swing structure (higher highs and higher lows, or lower highs and lower lows)',
    'price action: close above or below the Bollinger(20,2) middle band'
  ]),
  decision: 'BUY/SELL when at least 4 of 5 rules agree, none disagree and no caution applies; WAIT when 3 or more agree or a caution applies; otherwise NO_SIGNAL.',
  minBars: 60
});
const READ_ONLY = Object.freeze({ mode: 'ANALYSIS_ONLY', executionAvailable: false, realExecution: false });
const CONFIDENCE_NOTE = 'Share of strategy rules that agree. Not a probability of profit.';

const round = (v, d = 6) => (typeof v === 'number' && Number.isFinite(v) ? Number(v.toFixed(d)) : null);
const vote = (bull, bear) => (bull ? 'bullish' : bear ? 'bearish' : 'neutral');

/** Pure strategy evaluation on validated, CLOSED candles ({time sec, open, high, low, close, volume}). */
export function evaluateStrategy(candles, { timeframe = 'H1', volumeKind = 'unavailable' } = {}) {
  const ind = indicatorSnapshot(candles, { volumeKind });
  if (!ind.ok) throw new Error('indicator calculation failed: ' + ind.reason);
  const st = structureSnapshot(candles, { granularitySec: MD_TIMEFRAMES[timeframe] || 3600 });
  const price = ind.price;
  const ema = ind.movingAverages.ema, sma = ind.movingAverages.sma;
  const rsi = ind.momentum.rsi14, macd = ind.momentum.macd, bb = ind.volatility.bollinger, atr = ind.volatility.atr14;
  const structure = st.ok ? st.swings.trend : 'undetermined';

  const evidence = [];
  // 1. trend
  let tBull = false, tBear = false, tDetail;
  if (ema[50] != null && ema[200] != null) { tBull = price > ema[50] && ema[50] > ema[200]; tBear = price < ema[50] && ema[50] < ema[200]; tDetail = 'close ' + (price > ema[50] ? 'above' : 'below') + ' EMA50; EMA50 ' + (ema[50] > ema[200] ? 'above' : 'below') + ' EMA200'; }
  else if (ema[20] != null && ema[50] != null) { tBull = price > ema[50] && ema[20] > ema[50]; tBear = price < ema[50] && ema[20] < ema[50]; tDetail = 'fewer than 200 bars: close vs EMA50 and EMA20 vs EMA50'; }
  else tDetail = 'not enough bars for EMA50';
  evidence.push({ rule: 'trend', vote: vote(tBull, tBear), detail: tDetail });
  // 2. momentum
  const extreme = rsi != null && (rsi >= 70 || rsi <= 30);
  evidence.push({ rule: 'momentum', vote: rsi == null || extreme ? 'neutral' : vote(rsi > 50, rsi < 50), value: round(rsi, 2), detail: rsi == null ? 'RSI unavailable' : extreme ? 'RSI14 at an extreme (' + rsi.toFixed(1) + ')' : 'RSI14 ' + rsi.toFixed(1) });
  // 3. macd
  evidence.push({ rule: 'macd', vote: macd ? vote(macd.histogram > 0, macd.histogram < 0) : 'neutral', value: macd ? round(macd.histogram, 8) : null, detail: macd ? 'MACD histogram ' + (macd.histogram > 0 ? 'above' : macd.histogram < 0 ? 'below' : 'at') + ' zero' : 'MACD unavailable' });
  // 4. structure
  evidence.push({ rule: 'structure', vote: vote(structure === 'bullish', structure === 'bearish'), value: structure, detail: st.ok ? 'swing structure ' + structure + (st.swings.highs ? ' (' + st.swings.highs + '/' + st.swings.lows + ')' : '') : 'not enough confirmed swings' });
  // 5. price action
  evidence.push({ rule: 'price_action', vote: bb ? vote(price > bb.mid, price < bb.mid) : 'neutral', detail: bb ? 'close ' + (price > bb.mid ? 'above' : 'below') + ' the Bollinger middle band' : 'Bollinger unavailable' });

  const bull = evidence.filter((e) => e.vote === 'bullish').length, bear = evidence.filter((e) => e.vote === 'bearish').length;
  const support = st.ok ? st.levels.support : [], resistance = st.ok ? st.levels.resistance : [];
  const cautions = [];
  if (extreme) cautions.push('RSI14 is at an extreme');
  let direction = 'NO_SIGNAL';
  if (bull >= 4 && bear === 0) direction = 'BUY';
  else if (bear >= 4 && bull === 0) direction = 'SELL';
  else if (Math.max(bull, bear) >= 3) direction = 'WAIT';
  if (direction === 'BUY' && resistance[0] && resistance[0].distanceAtr < 0.5) cautions.push('resistance within 0.5 ATR');
  if (direction === 'SELL' && support[0] && support[0].distanceAtr < 0.5) cautions.push('support within 0.5 ATR');
  if ((direction === 'BUY' || direction === 'SELL') && cautions.length) direction = 'WAIT';
  const lean = bull > bear ? 'bullish' : bear > bull ? 'bearish' : 'none';
  const agree = Math.max(bull, bear);
  const explanation = direction === 'BUY' || direction === 'SELL'
    ? agree + ' of 5 rules are ' + lean + ' and none disagree: ' + evidence.filter((e) => e.vote === lean).map((e) => e.rule).join(', ') + '.'
    : direction === 'WAIT'
      ? 'Leaning ' + lean + ' (' + agree + ' of 5 rules)' + (cautions.length ? '; caution: ' + cautions.join(', ') : '; not all rules agree') + '. No signal until the rules align.'
      : 'Rules are mixed (' + bull + ' bullish, ' + bear + ' bearish); no directional reading.';
  return {
    direction, lean, votes: { bullish: bull, bearish: bear, neutral: 5 - bull - bear }, cautions, evidence, explanation,
    confidence: { score: direction === 'NO_SIGNAL' ? null : Math.round((agree / 5) * 100), basis: CONFIDENCE_NOTE, is_probability: false },
    indicators: {
      price: round(price, 8), ema20: round(ema[20], 8), ema50: round(ema[50], 8), ema200: round(ema[200], 8), sma20: round(sma[20], 8), sma50: round(sma[50], 8), sma200: round(sma[200], 8),
      rsi14: round(rsi, 2), macd: macd ? { line: round(macd.line, 8), signal: round(macd.signal, 8), histogram: round(macd.histogram, 8) } : null,
      bollinger: bb ? { upper: round(bb.upper, 8), middle: round(bb.mid, 8), lower: round(bb.lower, 8) } : null, atr14: round(atr, 8),
      adx14: ind.trend.adx ? round(ind.trend.adx.adx, 2) : null
    },
    levels: { support: support.slice(0, 3).map((l) => ({ price: round(l.price, 8), touches: l.touches, distance_atr: round(l.distanceAtr, 2) })), resistance: resistance.slice(0, 3).map((l) => ({ price: round(l.price, 8), touches: l.touches, distance_atr: round(l.distanceAtr, 2) })) },
    structure: st.ok ? { trend: structure, last_break: st.lastBreak ? { kind: st.lastBreak.kind, direction: st.lastBreak.direction, level: round(st.lastBreak.level, 8) } : null, breakout: st.breakout ? st.breakout.state : null, patterns: st.candles.map((c) => c.pattern) } : { trend: 'undetermined', last_break: null, breakout: null, patterns: [] }
  };
}

export function createSignalService({ marketData, now = () => Date.now(), log = () => {}, historyLimit = 500, environment = 'local-process' } = {}) {
  const history = [];
  let lastRunAt = null;
  const counts = Object.fromEntries(SIGNAL_STATES.map((s) => [s, 0]));

  function record(result) {
    counts[result.state] = (counts[result.state] || 0) + 1;
    lastRunAt = result.analysis_time;
    history.push(result);
    if (history.length > historyLimit) history.shift();
    return result;
  }

  async function analyze({ symbol, timeframe = 'H1' } = {}) {
    const inst = findInstrument(symbol);
    const tf = normalizeTimeframe(timeframe);
    if (!inst) { const e = new Error('Unknown instrument.'); e.status = 400; e.code = 'UNKNOWN_INSTRUMENT'; throw e; }
    if (!tf) { const e = new Error('Timeframe must be one of ' + MD_TF_ORDER.join(', ') + '.'); e.status = 400; e.code = 'UNSUPPORTED_TIMEFRAME'; throw e; }
    const base = { market: inst.symbol, canonical_symbol: inst.canonical, asset_class: inst.asset_class, timeframe: tf, strategy_id: STRATEGY.id, strategy_version: STRATEGY.version, ...READ_ONLY };
    let data;
    try { data = await marketData.candles({ symbol: inst.symbol, timeframe: tf, limit: 300 }); }
    catch (e) {
      log({ level: 'error', scope: 'signals', event: 'data_error', symbol: inst.symbol, timeframe: tf, message: String(e?.message || e).slice(0, 120) });
      return record({ ...base, state: 'PROVIDER_ERROR', direction: null, provider: null, last_candle: null, analysis_time: now(), quality: 'PROVIDER_UNAVAILABLE', explanation: 'Market data could not be loaded.', evidence: [], indicators: null, confidence: null });
    }
    const common = { ...base, provider: data.provider, provider_symbol: data.provider_symbol || null, exchange: data.exchange || null, quality: data.quality_status, quality_reasons: data.reasons || [], fallback: data.fallback || null, last_candle: null, analysis_time: now() };
    if (data.quality_status === 'STALE') return record({ ...common, state: 'STALE_DATA', direction: null, last_candle: data.last_complete_timestamp, explanation: 'The newest candle is older than allowed while the market should be open; analysis stopped.', evidence: [], indicators: null, confidence: null });
    const failure = (data.attempts || []).filter((a) => a.diagnostic).map((a) => a.diagnostic).pop() || null;
    const firstReason = data.reasons?.[0]?.code || null;
    if (data.quality_status === 'UNSUPPORTED' || firstReason === 'NO_CONFIGURED_PROVIDER') return record({ ...common, state: 'UNSUPPORTED', direction: null, explanation: 'No configured provider publishes ' + inst.symbol + ' on ' + tf + ' (' + (firstReason || 'UNSUPPORTED') + (firstReason === 'NO_CONFIGURED_PROVIDER' ? ': its provider needs a key that is not set in this environment' : '') + '); nothing was requested and nothing is estimated.', evidence: [], indicators: null, confidence: null });
    if (data.quality_status === 'PROVIDER_UNAVAILABLE') return record({ ...common, state: 'PROVIDER_ERROR', direction: null, provider_error: failure, explanation: 'The provider request failed (' + (failure ? failure.code + (failure.http_status ? ', HTTP ' + failure.http_status : '') : (data.reasons?.[0]?.code || 'PROVIDER_UNAVAILABLE')) + '); analysis stopped.', evidence: [], indicators: null, confidence: null });
    if (!['VALID', 'MARKET_CLOSED'].includes(data.quality_status)) return record({ ...common, state: 'DATA_UNAVAILABLE', direction: null, explanation: 'Data validation did not pass (' + data.quality_status + (data.reasons && data.reasons[0] ? ': ' + data.reasons[0].code : '') + '); analysis stopped.', evidence: [], indicators: null, confidence: null });
    const closed = data.candles.filter((c) => c.is_complete).map((c) => ({ time: Math.round(c.timestamp / 1000), open: c.open, high: c.high, low: c.low, close: c.close, ...(c.volume !== null ? { volume: c.volume } : {}) }));
    const last = closed[closed.length - 1];
    try {
      const r = evaluateStrategy(closed, { timeframe: tf, volumeKind: data.candles.some((c) => c.volume !== null) ? 'exchange' : 'unavailable' });
      return record({ ...common, state: r.direction, direction: r.direction === 'BUY' || r.direction === 'SELL' ? r.direction : r.direction === 'WAIT' ? 'WAIT' : null, last_candle: { timestamp: last.time * 1000, open: last.open, high: last.high, low: last.low, close: last.close }, bars_analysed: closed.length, market_closed: data.quality_status === 'MARKET_CLOSED', ...r });
    } catch (e) {
      log({ level: 'error', scope: 'signals', event: 'analysis_error', symbol: inst.symbol, timeframe: tf, message: String(e?.message || e).slice(0, 120) });
      return record({ ...common, state: 'ANALYSIS_ERROR', direction: null, last_candle: last ? last.time * 1000 : null, explanation: 'The analysis calculation failed; no result is shown.', evidence: [], indicators: null, confidence: null });
    }
  }

  /** Analyse a bounded list (max 10) one at a time so provider budgets and the dashboard are never flooded. */
  async function analyzeMany({ symbols, timeframe = 'H1', deadlineMs = 20_000 } = {}) {
    const unique = [...new Set(symbols.map((s) => findInstrument(s)?.symbol).filter(Boolean))].slice(0, 10);
    const started = now();
    const results = [];
    for (const symbol of unique) {
      if (now() - started > deadlineMs) { results.push({ market: symbol, timeframe: normalizeTimeframe(timeframe), state: 'DATA_UNAVAILABLE', explanation: 'Skipped: the request deadline was reached.', analysis_time: now(), ...READ_ONLY }); continue; }
      results.push(await analyze({ symbol, timeframe }));
    }
    return results;
  }

  function latest() {
    const seen = new Map();
    for (let i = history.length - 1; i >= 0; i--) { const r = history[i]; const k = r.market + '|' + r.timeframe; if (!seen.has(k)) seen.set(k, r); }
    return [...seen.values()];
  }

  function listHistory({ symbol = null, timeframe = null, limit = 50 } = {}) {
    const inst = symbol ? findInstrument(symbol) : null;
    const tf = timeframe ? normalizeTimeframe(timeframe) : null;
    return history.filter((r) => (!inst || r.market === inst.symbol) && (!tf || r.timeframe === tf)).slice(-limit).reverse();
  }

  function status() {
    return {
      engine: 'canonical-signal-service', environment, strategy: STRATEGY, states: SIGNAL_STATES, timeframes: MD_TF_ORDER,
      instruments: CATALOGUE.length, last_run_at: lastRunAt, results_by_state: { ...counts }, history_size: history.length,
      storage: { kind: 'memory', persistent: false, note: 'Signal history is kept in memory for this process only and is cleared on restart.' },
      confidence_note: CONFIDENCE_NOTE, ...READ_ONLY
    };
  }

  return { analyze, analyzeMany, latest, history: listHistory, status };
}
