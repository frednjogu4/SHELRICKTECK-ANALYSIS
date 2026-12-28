/**
 * MEGA PRO trend backtester — historical, modeled, read-only.
 *
 * Replays closed candles bar by bar through the exact lib/trendcore.js
 * decision used live (prefix-stable: the decision at bar i sees only bars
 * ≤ i, so nothing repaints). Fills are modeled, never broker fills:
 *   - entry at the NEXT bar's open, adjusted by half the assumed spread plus
 *     slippage in the trade direction;
 *   - exit at TP1 (all out) or the stop, stop-first when one bar touches
 *     both (conservative, same convention as server/v2/backtest.js);
 *   - a gap through the stop exits at the worse of open-adjusted and stop;
 *   - costs (spread / slippage / commission) are explicit assumptions —
 *     null spread means "not modeled", never silently zero-cost market data;
 *   - one position per symbol/timeframe series; sizing risks a fixed
 *     fraction of current equity per trade (documented, fractional units
 *     floored to `lotStep`).
 * Historical performance is not a guarantee of future results. Output always
 * carries realEligible:false and explicit limitations; a pretty backtest
 * here is evidence about the RULES on the given candles, nothing more.
 */
import { evaluateTrendDecision, validateTrendConfig, TREND_TIMEFRAME_SECONDS } from './trendcore.js';

const fin = (v) => typeof v === 'number' && Number.isFinite(v);

function metrics(trades, initialEquityUsd, worstDrawdownPct) {
  const wins = trades.filter((t) => t.netUsd > 0);
  const losses = trades.filter((t) => t.netUsd < 0);
  const grossWin = wins.reduce((s, t) => s + t.netUsd, 0);
  const grossLoss = -losses.reduce((s, t) => s + t.netUsd, 0);
  const netUsd = trades.reduce((s, t) => s + t.netUsd, 0);
  let equity = initialEquityUsd, peak = equity, maxDdR = 0, peakR = 0, cumR = 0;
  for (const t of trades) {
    equity += t.netUsd; peak = Math.max(peak, equity);
    cumR += t.rMultiple; peakR = Math.max(peakR, cumR); maxDdR = Math.max(maxDdR, peakR - cumR);
  }
  const rs = trades.map((t) => t.rMultiple);
  const meanR = rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : null;
  const stdR = rs.length > 1 ? Math.sqrt(rs.reduce((a, r) => a + (r - meanR) ** 2, 0) / rs.length) : null;
  return {
    trades: trades.length, wins: wins.length, losses: losses.length,
    winRate: trades.length ? wins.length / trades.length : null,
    netUsd, netReturnPct: initialEquityUsd > 0 ? 100 * netUsd / initialEquityUsd : null,
    finalEquityUsd: initialEquityUsd + netUsd,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : null,
    profitFactorState: grossLoss > 0 ? 'MEASURED' : 'NO_LOSS_DENOMINATOR',
    expectancyUsd: trades.length ? netUsd / trades.length : null,
    expectancyR: meanR,
    avgWinUsd: wins.length ? grossWin / wins.length : null,
    avgLossUsd: losses.length ? -grossLoss / losses.length : null,
    avgWinR: wins.length ? wins.reduce((s, t) => s + t.rMultiple, 0) / wins.length : null,
    avgLossR: losses.length ? losses.reduce((s, t) => s + t.rMultiple, 0) / losses.length : null,
    maxClosedEquityDrawdownPct: worstDrawdownPct,
    maxDrawdownR: maxDdR,
    sharpePerTrade: stdR && stdR > 0 ? meanR / stdR : null,
  };
}

function validateCosts(costs) {
  const c = costs || {};
  const nonNeg = (v, name) => {
    if (v === undefined || v === null) return v === null ? null : 0;
    if (!fin(v) || v < 0) throw new Error(`TREND_BACKTEST_COST:${name}`);
    return v;
  };
  return {
    spreadPrice: c.spreadPrice === undefined ? null : nonNeg(c.spreadPrice, 'spreadPrice'),
    slippagePrice: nonNeg(c.slippagePrice, 'slippagePrice') ?? 0,
    commissionPerUnit: nonNeg(c.commissionPerUnit, 'commissionPerUnit') ?? 0,
    unitValueUsd: fin(c.unitValueUsd) && c.unitValueUsd > 0 ? c.unitValueUsd : 1,
    lotStep: fin(c.lotStep) && c.lotStep > 0 ? c.lotStep : 1,
  };
}

function runSeries({ symbol, timeframe, candles, htf = [] }, cfg, costs, opts) {
  const step = TREND_TIMEFRAME_SECONDS[timeframe];
  if (!step) throw new Error(`TREND_BACKTEST_TIMEFRAME:${timeframe}`);
  if (!Array.isArray(candles) || candles.length < 2) throw new Error('TREND_BACKTEST_CANDLES');
  const htfSorted = (htf || []).map((h) => ({
    timeframe: h.timeframe,
    candles: [...h.candles].sort((a, b) => a.time - b.time),
  }));
  const trades = [], rejections = {};
  const reject = (r) => { rejections[r] = (rejections[r] || 0) + 1; };
  let equity = opts.initialEquityUsd, peak = equity, worstDdPct = 0, position = null, lastEntrySignalCloseAt = null;
  const spread = costs.spreadPrice;
  const halfSpread = spread === null ? 0 : spread / 2;
  for (let i = 0; i < candles.length; i++) {
    const bar = candles[i];
    /* Manage an open position on this bar (stop-first, modeled). */
    if (position) {
      const side = position.sign;
      const adj = (v) => v - side * halfSpread;
      const o = adj(bar.open), h = adj(bar.high), l = adj(bar.low);
      const stopHit = side > 0 ? l <= position.stopLoss : h >= position.stopLoss;
      const tpHit = side > 0 ? h >= position.tp1 : l <= position.tp1;
      /* Modeled adverse excursion for drawdown honesty (bounded by the stop). */
      const adverse = side > 0 ? Math.max(position.stopLoss, l) : Math.min(position.stopLoss, h);
      const mark = equity + (side * (adverse - position.entry) * costs.unitValueUsd - costs.commissionPerUnit) * position.units;
      worstDdPct = Math.max(worstDdPct, 100 * (peak - mark) / peak);
      let exit = null, reason = null;
      if (stopHit) { exit = (side > 0 ? Math.min(position.stopLoss, o) : Math.max(position.stopLoss, o)) - side * costs.slippagePrice; reason = tpHit ? 'SL_BOTH_HIT_STOP_FIRST' : 'SL'; }
      else if (tpHit) { exit = position.tp1 - side * costs.slippagePrice; reason = 'TP1'; }
      else if (i === candles.length - 1) { exit = adj(bar.close) - side * costs.slippagePrice; reason = 'END_OF_DATA'; }
      if (exit !== null) {
        const netUsd = (side * (exit - position.entry) * costs.unitValueUsd - costs.commissionPerUnit) * position.units;
        if (!Number.isFinite(netUsd)) throw new Error('TREND_BACKTEST_NUMERIC_OVERFLOW');
        equity += netUsd;
        peak = Math.max(peak, equity);
        worstDdPct = Math.max(worstDdPct, 100 * (peak - equity) / peak);
        trades.push({ ...position, exit, reason, netUsd, rMultiple: position.plannedRiskUsd > 0 ? netUsd / position.plannedRiskUsd : null, closedAt: bar.time + step });
        position = null;
      }
    }
    if (position || i === 0 || i >= candles.length - 1) continue;
    const decisionNow = (bar.time + step) * 1000;
    const htfPrefix = htfSorted.map((h) => {
      const hs = TREND_TIMEFRAME_SECONDS[h.timeframe] || step;
      return { timeframe: h.timeframe, candles: h.candles.filter((c) => (c.time + hs) * 1000 <= decisionNow) };
    }).filter((h) => h.candles.length >= 2);
    const decision = evaluateTrendDecision({
      symbol, timeframe, candles: candles.slice(0, i + 1), nowMs: decisionNow, cfg, htf: htfPrefix,
      spread: spread === null ? null : spread, lastSignalCloseAt: lastEntrySignalCloseAt,
    });
    if (decision.state !== 'BUY' && decision.state !== 'SELL') continue;
    const plan = decision.plan;
    if (!plan) { reject('NO_PLAN'); continue; }
    const dir = decision.state === 'BUY' ? 1 : -1;
    const next = candles[i + 1];
    if (!next || next.time !== bar.time + step) { reject('CANDLE_GAP'); continue; }
    const entry = next.open + dir * (halfSpread + costs.slippagePrice);
    const riskDist = dir * (entry - plan.stopLoss);
    const rewardDist = dir * (plan.tp1 - entry);
    if (!(riskDist > 0) || !(rewardDist > 0) || entry <= 0) { reject('INVALID_BRACKETS'); continue; }
    const perUnitLoss = (riskDist + costs.slippagePrice) * costs.unitValueUsd + costs.commissionPerUnit;
    const perUnitReward = (rewardDist - costs.slippagePrice) * costs.unitValueUsd - costs.commissionPerUnit;
    if (!(perUnitLoss > 0) || perUnitReward / perUnitLoss < cfg.rrTp1) { reject('NET_RR'); continue; }
    const budget = equity * opts.riskPerTradePercent / 100;
    const units = Math.floor((budget / perUnitLoss) / costs.lotStep) * costs.lotStep;
    if (!Number.isFinite(units) || units < costs.lotStep || units * perUnitLoss > budget + 1e-9) { reject('SIZE'); continue; }
    position = {
      symbol, timeframe, side: decision.state, sign: dir,
      entry, stopLoss: plan.stopLoss, tp1: plan.tp1, tp2: plan.tp2,
      units, signalTime: bar.time, openedAt: next.time,
      plannedRiskUsd: units * perUnitLoss, strength: decision.strength,
    };
    lastEntrySignalCloseAt = (bar.time + step) * 1000;
  }
  return { trades, rejections, metrics: metrics(trades, opts.initialEquityUsd, worstDdPct), finalEquityUsd: equity };
}

/**
 * Run the trend strategy over one or more candle series.
 * series entries: {symbol, timeframe, candles, htf?: [{timeframe, candles}]}
 */
export function runTrendBacktest(input = {}) {
  const cfg = validateTrendConfig(input.config);
  const costs = validateCosts(input.costs);
  const initialEquityUsd = fin(input.initialEquityUsd) && input.initialEquityUsd > 0 ? input.initialEquityUsd : 10000;
  const riskPerTradePercent = fin(input.riskPerTradePercent) && input.riskPerTradePercent > 0 && input.riskPerTradePercent <= 10 ? input.riskPerTradePercent : 1;
  const series = Array.isArray(input.series) ? input.series : [];
  if (!series.length) throw new Error('TREND_BACKTEST_SERIES_EMPTY');
  const opts = { initialEquityUsd, riskPerTradePercent };
  const results = series.map((s) => {
    const r = runSeries(s, cfg, costs, opts);
    const step = TREND_TIMEFRAME_SECONDS[s.timeframe];
    const barsPerYear = 365 * 86400 / step; // documented 24x7 assumption
    return {
      symbol: s.symbol, timeframe: s.timeframe, candles: s.candles.length,
      metrics: r.metrics, trades: r.trades, rejections: r.rejections,
      sharpeAnnualized: r.metrics.sharpePerTrade === null ? null : r.metrics.sharpePerTrade * Math.sqrt(barsPerYear),
      sharpeBasis: 'per-trade R; annualized with barsPerYear=(365*86400)/timeframeSeconds (24x7 assumption)',
    };
  });
  const allTrades = results.flatMap((r) => r.trades);
  const aggregate = metrics(allTrades, initialEquityUsd, Math.max(0, ...results.map((r) => r.metrics.maxClosedEquityDrawdownPct)));
  const bySymbol = {}, byTimeframe = {};
  for (const r of results) {
    bySymbol[r.symbol] = bySymbol[r.symbol] || [];
    bySymbol[r.symbol].push(...r.trades);
    byTimeframe[r.timeframe] = byTimeframe[r.timeframe] || [];
    byTimeframe[r.timeframe].push(...r.trades);
  }
  const summarize = (list) => metrics(list, initialEquityUsd, 0);
  return {
    schema: 'mega-pro-trend-backtest-v1', kind: 'HISTORICAL_MODELED_BACKTEST',
    syntheticInput: input.synthetic ?? null,
    config: { fastEma: cfg.fastEma, slowEma: cfg.slowEma, emaPeriods: cfg.emaPeriods, smaPeriods: cfg.smaPeriods, adxMin: cfg.adxMin, minStrength: cfg.minStrength, rrTp1: cfg.rrTp1, rrTp2: cfg.rrTp2, confirmWindowBars: cfg.confirmWindowBars },
    assumptions: { costs, initialEquityUsd, riskPerTradePercent, entry: 'NEXT_CONTIGUOUS_BAR_OPEN_ADJUSTED', sameBar: 'STOP_FIRST', exit: 'TP1_ALL_OR_STOP_OR_END_OF_DATA', spreadGate: costs.spreadPrice === null ? 'NOT_MODELED' : 'APPLIED_AS_VERIFIED_SPREAD' },
    series: results, aggregate,
    bySymbol: Object.fromEntries(Object.entries(bySymbol).map(([k, v]) => [k, summarize(v)])),
    byTimeframe: Object.fromEntries(Object.entries(byTimeframe).map(([k, v]) => [k, summarize(v)])),
    allTrades,
    realEligible: false, brokerDemoEvidence: false,
    limitations: [
      'OHLC-modeled fills, not actual broker fills or SL/TP acceptance',
      'Historical performance is not a guarantee of future results',
      'Costs are caller-declared assumptions (spread/slippage/commission); null spread means costs were not modeled',
      'Synthetic input (when flagged) proves rule mechanics only and says nothing about any real market',
      'One position per series; no portfolio margin, swaps, financing or news gaps modeled',
      'Parameters were not optimized on this data; re-running with tuned parameters on the same candles overfits',
      'Engine cooldown is applied from each entered trade signal; one position per series at a time',
    ],
  };
}
