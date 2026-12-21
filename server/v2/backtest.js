import {createHash} from 'node:crypto';
import {config} from './config.js';
import {analyze} from './signals.js';
import {validateHistory, historyDigest, historicalSnapshot} from './history.js';

function metrics(trades, startEquity, worstEquityDrawdown) {
  let equity = startEquity, peak = equity, drawdown = 0;
  for (const trade of trades) {
    equity += trade.netUsd;
    peak = Math.max(peak, equity);
    drawdown = Math.max(drawdown, 100 * (peak - equity) / peak);
  }
  const wins = trades.filter(t => t.netUsd > 0), losses = trades.filter(t => t.netUsd < 0);
  const gains = wins.reduce((s, t) => s + t.netUsd, 0), loss = -losses.reduce((s, t) => s + t.netUsd, 0);
  return {trades: trades.length, wins: wins.length, losses: losses.length,
    winRate: trades.length ? wins.length / trades.length : null,
    netUsd: equity - startEquity, finalEquityUsd: equity,
    profitFactor: loss > 0 ? gains / loss : null,
    profitFactorState: loss > 0 ? 'MEASURED' : 'NO_LOSS_DENOMINATOR',
    expectancyUsd: trades.length ? (equity - startEquity) / trades.length : null,
    maxClosedEquityDrawdownPercent: drawdown, maxModeledEquityDrawdownPercent: worstEquityDrawdown};
}

function plan(signal, bar, account, costs, multiplier) {
  if (!signal || !['BUY', 'SELL'].includes(signal.direction)) return {reason: 'NO_TRADE'};
  if (![signal.entry, signal.sl, signal.tp1, signal.tp2, signal.atr, signal.confidence].every(Number.isFinite) || signal.atr <= 0 || signal.confidence < 7 || signal.confidence > 10 || !Array.isArray(signal.confirmations) || !signal.confirmations.includes('TREND') || signal.confirmations.some(c=>!['TREND','MOMENTUM','STRUCTURE_BREAK','CLOSED_TRIGGER','H4_ALIGNMENT'].includes(c)) || signal.candleState !== 'CLOSED' || new Set(signal.confirmations || []).size < 3) return {reason: 'INVALID_SIGNAL'};
  const sign = signal.direction === 'BUY' ? 1 : -1;
  const spread = bar.spread * multiplier, slip = costs.slippagePrice * multiplier;
  const entry = bar.open + sign * (spread / 2 + slip);
  if (spread > signal.atr * config.risk.maximumSpreadAtr || Math.abs(entry - signal.entry) > signal.atr * config.risk.maximumSlippageAtr) return {reason: 'GAP_SPREAD_OR_SLIPPAGE'};
  if (entry <= 0 || signal.sl <= 0 || signal.tp1 <= 0 || signal.tp2 <= 0 || sign * (entry - signal.sl) <= 0 || sign * (signal.tp1 - entry) <= 0 || sign * (signal.tp2 - signal.tp1) <= 0) return {reason: 'INVALID_BRACKETS'};
  const perUnitLoss = (Math.abs(entry - signal.sl) + slip) * costs.unitValueUsd + costs.commissionPerUnitUsd * multiplier;
  const perUnitReward = (sign * (signal.tp1 - entry) - slip) * costs.unitValueUsd - costs.commissionPerUnitUsd * multiplier;
  if (perUnitReward / perUnitLoss < config.signal.tp1R) return {reason: 'NET_RR'};
  if (account.lossStreak >= 3) return {reason: 'LOSS_STREAK_HALT'};
  // Daily P/L remains recorded on every position, but it is not a simulated re-entry gate.
  // Positive equity, per-trade risk and the consecutive-loss halt still fail closed.
  if (account.equity <= 0) return {reason: 'EQUITY_HALT'};
  const budget = account.equity * config.risk.riskPerTradePercent / 100;
  const units = Math.min(costs.maximumUnits, Math.floor((budget / perUnitLoss) / costs.unitStep) * costs.unitStep);
  if (!Number.isFinite(units) || units < costs.minimumUnits || units * perUnitLoss > budget + 1e-9) return {reason: 'SIZE'};
  return {position: {direction: signal.direction, sign, entry, sl: signal.sl, tp1: signal.tp1, tp2: signal.tp2,
    units, equityBeforeUsd: account.equity, dayStartEquityUsd: account.dayStart, dailyLossBeforeUsd: account.dailyLoss, riskBudgetUsd: budget, plannedRiskUsd: units * perUnitLoss, openedAt: bar.time, signalCandleTime: signal.candleTime}};
}

// OHLC is not a tick tape. Both-hit ambiguity is always resolved stop-first.
export function exitOnBar(position, bar, costs, multiplier = 1, force = false) {
  const side = position.sign, half = bar.spread * multiplier / 2;
  const open = bar.open - side * half, high = bar.high - side * half, low = bar.low - side * half;
  const stop = side > 0 ? low <= position.sl : high >= position.sl;
  const target = side > 0 ? high >= position.tp1 : low <= position.tp1;
  let price, reason;
  if (stop) {price = side > 0 ? Math.min(position.sl, open) : Math.max(position.sl, open); reason = target ? 'SL_BOTH_HIT_STOP_FIRST' : 'SL';}
  else if (target) {price = position.tp1; reason = 'TP1';}
  else if (force) {price = bar.close - side * half; reason = 'END_OF_DATA';}
  else return null;
  const exit = price - side * costs.slippagePrice * multiplier;
  const netUsd = (side * (exit - position.entry) * costs.unitValueUsd - costs.commissionPerUnitUsd * multiplier) * position.units;
  if (!Number.isFinite(exit) || !Number.isFinite(netUsd)) throw Error('BACKTEST_NUMERIC_OVERFLOW');
  return {...position, closedAt: bar.time + config.timeframes[position.timeframe], exit, reason,
    netUsd,
    modeled: true};
}

function runSegment(input, timeframe, startIndex, endIndex, initialEquity, multiplier, strategy) {
  const rows = input.frames[timeframe], trades = [], decisions = [], rejections = {};
  const account = {equity: initialEquity, dayStart: initialEquity, dailyLoss: 0, lossStreak: 0};
  let position = null, pending = null, day = null, peak = initialEquity, worstDrawdown = 0;
  function close(bar, force = false) {
    const trade = exitOnBar(position, bar, input.costs, multiplier, force);
    const adverse = position.sign > 0 ? bar.low - bar.spread * multiplier / 2 : bar.high + bar.spread * multiplier / 2;
    const boundedAdverse = position.sign > 0 ? Math.max(position.sl, adverse) : Math.min(position.sl, adverse);
    const mark = account.equity + (position.sign * (boundedAdverse - position.entry) * input.costs.unitValueUsd - input.costs.commissionPerUnitUsd * multiplier) * position.units;
    worstDrawdown = Math.max(worstDrawdown, 100 * (peak - mark) / peak);
    if (!trade) return;
    account.equity += trade.netUsd;
    if (!Number.isFinite(account.equity)) throw Error('BACKTEST_NUMERIC_OVERFLOW');
    account.dailyLoss += Math.max(0, -trade.netUsd);
    account.lossStreak = trade.netUsd < 0 ? account.lossStreak + 1 : 0;
    peak = Math.max(peak, account.equity);
    worstDrawdown = Math.max(worstDrawdown, 100 * (peak - account.equity) / peak);
    trades.push(trade); position = null;
  }
  for (let i = startIndex; i < endIndex; i++) {
    const bar = rows[i], currentDay = Math.floor(bar.time / 86400);
    if (day !== currentDay) {day = currentDay; account.dayStart = account.equity; account.dailyLoss = 0;}
    if (pending && !position) {
      // Never enter on the decision candle or across a session/data discontinuity.
      if (bar.time === pending.candleTime + config.timeframes[timeframe]) {
        const candidate = plan(pending, bar, account, input.costs, multiplier);
        if (candidate.position) position = {...candidate.position, timeframe};
        else rejections[candidate.reason] = (rejections[candidate.reason] || 0) + 1;
      } else rejections.CANDLE_GAP = (rejections.CANDLE_GAP || 0) + 1;
      pending = null;
    }
    if (position) close(bar, i === endIndex - 1);
    const now = (bar.time + config.timeframes[timeframe]) * 1000;
    const signal = strategy(historicalSnapshot(input, timeframe, now));
    decisions.push({candleTime: bar.time, direction: signal.direction, reason: signal.reason,
      entry: signal.entry ?? null, sl: signal.sl ?? null, tp1: signal.tp1 ?? null});
    if (!position && ['BUY', 'SELL'].includes(signal.direction) && i < endIndex - 1) pending = signal;
  }
  return {metrics: metrics(trades, initialEquity, worstDrawdown), trades, rejections,
    decisions, decisionsSha256: createHash('sha256').update(JSON.stringify(decisions)).digest('hex')};
}

export function runBacktest(input, {timeframe = 'M1', initialEquityUsd = 10000, outOfSampleFraction = 0.25, strategy = analyze} = {}) {
  validateHistory(input, timeframe);
  if (!Number.isFinite(initialEquityUsd) || initialEquityUsd <= 0 || !Number.isFinite(outOfSampleFraction) || outOfSampleFraction < 0.2 || outOfSampleFraction > 0.5) throw Error('BACKTEST_SETTINGS');
  const length = input.frames[timeframe].length;
  const split = Math.floor(length * (1 - outOfSampleFraction));
  const inSample = runSegment(input, timeframe, 0, split, initialEquityUsd, 1, strategy);
  // State is reset at OOS boundary, not carried from an optimized training position.
  const outOfSample = runSegment(input, timeframe, split, length, initialEquityUsd, 1, strategy);
  const doubleCost = runSegment(input, timeframe, split, length, initialEquityUsd, 2, strategy);
  const m = outOfSample.metrics;
  const statisticalCriteriaMet = m.trades >= 200 && m.winRate >= 0.55 && m.profitFactor !== null && m.profitFactor >= 1.5 && m.maxModeledEquityDrawdownPercent <= 10 && m.expectancyUsd > 0 && doubleCost.metrics.netUsd > 0;
  return {schema: 'sniper-backtest-v1', kind: 'HISTORICAL_MODELED_BACKTEST', inputDigestEncoding: 'JSON_STRINGIFY_PARSED_INPUT_UTF8', inputSha256: historyDigest(input),
    source: input.source, syntheticInput: input.synthetic, sourceIndependentlyVerified: false,
    strategy: strategy === analyze ? 'V2_CLOSED_CANDLE_CONFLUENCE' : 'CUSTOM_TEST_ONLY', pair: input.pair, timeframe,
    splitIndex: split, initialEquityUsd, assumptions: {costs: input.costs, sameBar: 'STOP_FIRST', entry: 'NEXT_CONTIGUOUS_BAR_OPEN', tp1: 'CLOSE_ALL', gapStop: 'WORSE_OF_OPEN_AND_STOP', dailyLoss: 'REENTRY_ALLOWED_AFTER_LIMIT'},
    inSample, outOfSample, doubleCost, statisticalCriteriaMet,
    realEligible: false, brokerDemoEvidence: false,
    limitations: ['OHLC-modeled fills, not actual broker fills or SL/TP acceptance', 'Export provenance is declared, not independently attested', 'No parameter search, multi-fold walk-forward or Monte Carlo acceptance', 'No live-market or seven-day broker DEMO evidence', 'Daily P/L is tracked but does not halt simulated re-entry; per-trade risk and the three-loss halt still apply']};
}
