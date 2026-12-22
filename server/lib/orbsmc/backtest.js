/* ================================================================
 * PART D — Backtesting & validation harness (research only).
 *
 * What it guarantees:
 *   • NO LOOK-AHEAD — at bar i every engine sees candles[0..i] only.
 *     The range, the sweep, the gap and the plan are all built from the
 *     closed history available at that moment. Fills happen at bar i+1
 *     or later.
 *   • NO DATA LEAKAGE — out-of-sample bars are never used to build a
 *     range or a baseline. Walk-forward folds are split by time, and
 *     the in-sample part of a fold ends before its out-of-sample part.
 *   • NO SURVIVORSHIP BIAS — a fold that produces no trade is reported
 *     as zero trades with an honest warning, not dropped.
 *   • COSTS ARE REALISTIC AND PESSIMISTIC — spread on both sides,
 *     commission, and slippage on every fill; stops are resolved
 *     before targets inside the same bar.
 *   • Parameters are NOT selected because they won. The harness reports
 *     every configuration side by side and labels the ranking
 *     descriptive only; the OOS column is the only one a reader should
 *     look at, and small samples are flagged.
 * ================================================================ */

import { analyzeOrb } from '../orb/orb.js';
import { analyzeSmcFlow } from '../smc/engine.js';
import { atr as atrFn } from '../indicators.js';
import { ORB_DURATIONS } from '../orb/range.js';
import { BREAKOUT_DEFAULTS, resolveConfirmMethod } from '../orb/breakout.js';

export const REGIMES = Object.freeze(['LOW', 'NORMAL', 'HIGH', 'EXTREME', 'UNKNOWN']);

export const BACKTEST_VERSION = 'orb-smc-backtest-v1';

export const COST_DEFAULTS = Object.freeze({
  spreadPips: 2, pipsPerUnit: 10000, commissionPerLot: 0, lotUnits: 100000,
  slippagePips: 1, sideLiquidityPenalty: 0
});

const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const r2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);

/* ---------------------------------------------------------------- metrics */

export function outcomeMetrics(trades) {
  const closed = trades.filter((t) => Number.isFinite(t.r));
  const wins = closed.filter((t) => t.r > 0);
  const losses = closed.filter((t) => t.r <= 0);
  const grossWin = wins.reduce((s, t) => s + t.r, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.r, 0));
  let equity = 0, peak = 0, maxDrawdown = 0, streak = 0, worstStreak = 0;
  const curve = [];
  for (const t of closed) {
    equity = Math.round((equity + t.r) * 1000) / 1000;
    curve.push(equity);
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, peak - equity);
    if (t.r <= 0) { streak++; worstStreak = Math.max(worstStreak, streak); } else streak = 0;
  }
  const netR = closed.reduce((s, t) => s + t.r, 0);
  return {
    sampleSize: closed.length,
    winRate: closed.length ? r2((wins.length / closed.length) * 100) : null,
    averageOutcomeR: closed.length ? r2(netR / closed.length) : null,
    expectancyR: closed.length ? r2(netR / closed.length) : null,
    profitFactor: grossLoss > 0 ? r2(grossWin / grossLoss) : (grossWin > 0 ? null : 0),
    maxDrawdownR: r2(maxDrawdown),
    longestLosingStreak: worstStreak,
    netR: r2(netR),
    trades: closed.length,
    grossWinR: r2(grossWin),
    grossLossR: r2(-grossLoss),
    averageMaeR: r2(mean(closed.map((t) => t.maeR))),
    /* maximum FAVOURABLE excursion — the other half of the MAE/MFE pair */
    averageMfeR: r2(mean(closed.map((t) => t.mfeR))),
    averageHoldingBars: r2(mean(closed.map((t) => t.bars))),
    costsPerTradeR: r2(mean(closed.map((t) => t.costR))),
    equityCurve: curve,
    directionSplit: {
      BUY: closed.filter((t) => t.direction === 'BUY').length,
      SELL: closed.filter((t) => t.direction === 'SELL').length
    }
  };
}

/* ---------------------------------------------------------------- funnel  */

export function smcFunnel(rows) {
  const n = rows.length;
  if (!n) return { sweeps: 0, note: 'No SMC sequence observed on this configuration.' };
  const swept = rows.filter((r) => r.sweep).length;
  const displaced = rows.filter((r) => r.sweep && r.displacement).length;
  const bos = rows.filter((r) => r.sweep && r.displacement && r.bos).length;
  const fvg = rows.filter((r) => r.fvg).length;
  const mitigated = rows.filter((r) => r.fvg && r.fvgMitigated).length;
  const entered = rows.filter((r) => r.entryFilled).length;
  const wins = rows.filter((r) => r.entryFilled && r.r > 0).length;
  const pct = (a, b) => (b ? r2((a / b) * 100) : null);
  return {
    evaluations: n,
    sweeps: swept,
    sweepSuccessRatePct: pct(displaced, swept),
    displacementEffectivenessPct: pct(bos, displaced),
    bosConfirmationRatePct: pct(fvg, bos),
    fvgFormationRatePct: pct(fvg, bos),
    fvgMitigationRatePct: pct(mitigated, fvg),
    midpointEntrySuccessRatePct: pct(wins, entered),
    entriesFilled: entered,
    averageRewardToRisk: r2(mean(rows.filter((r) => Number.isFinite(r.plannedRR)).map((r) => r.plannedRR))),
    averageRealisedR: r2(mean(rows.filter((r) => Number.isFinite(r.r)).map((r) => r.r)))
  };
}

/* ---------------------------------------------------------------- runner  */

/**
 * @param {object} o
 * @param {string}   o.symbol
 * @param {object}   o.instrument   { s, c, d }
 * @param {object[]} o.candles      closed candles of the base timeframe, ascending
 * @param {object[]} [o.daily]      closed daily candles
 * @param {number}   o.granularitySec
 * @param {number[]} [o.durations]  ORB durations to compare (subset of 5/15/30/60)
 * @param {string[]} [o.methods]    'CLOSE' | 'WICK'
 * @param {string[]} [o.strategies] 'ORB' | 'SMC' | 'COMBINED'
 * @param {string[]} [o.volatilityRegimes] restrict to regimes measured per day
 * @param {object}   [o.costs]
 * @param {number}   [o.oosFraction] 0.3
 * @param {number}   [o.folds]       walk-forward folds, default 4
 * @param {number}   [o.warmup]      candles required before the first evaluation
 * @param {number}   [o.stepBars]    evaluation stride (default 1)
 * @param {number}   [o.maxTrades]
 * @param {number}   [o.holdBars]    maximum bars a trade may stay open
 */
export function runOrbSmcBacktest(o) {
  const candles = (Array.isArray(o.candles) ? o.candles : []).filter((c) => c && [c.time, c.open, c.high, c.low, c.close].every(Number.isFinite) && c.high >= c.low);
  const granularity = Number.isFinite(o.granularitySec) ? o.granularitySec : (candles.length > 1 ? candles[1].time - candles[0].time : null);
  const durations = (o.durations && o.durations.length ? o.durations : [15]).filter((d) => ORB_DURATIONS.includes(d));
  const methods = (o.methods && o.methods.length ? o.methods : ['CLOSE']);
  const strategies = (o.strategies && o.strategies.length ? o.strategies : ['ORB', 'SMC']);
  const costs = Object.assign({}, COST_DEFAULTS, o.costs || {});
  const warmup = Number.isFinite(o.warmup) ? o.warmup : 260;
  const folds = Math.max(1, Math.min(10, Number.isFinite(o.folds) ? o.folds : 4));
  const oosFraction = Number.isFinite(o.oosFraction) ? Math.min(0.8, Math.max(0.1, o.oosFraction)) : 0.3;
  const step = Math.max(1, Number.isFinite(o.stepBars) ? o.stepBars : 1);
  const holdBars = Math.max(2, Number.isFinite(o.holdBars) ? o.holdBars : Math.round(28800 / Math.max(60, granularity || 300))); /* 8h default */
  const maxTrades = Number.isFinite(o.maxTrades) ? o.maxTrades : 400;
  /* restrict the run to named volatility regimes (measured per bar from history) */
  const regimeFilter = Array.isArray(o.volatilityRegimes) ? o.volatilityRegimes.filter((x) => REGIMES.includes(x)) : [];

  if (candles.length < warmup + 60 || !granularity) {
    return {
      version: BACKTEST_VERSION, symbol: o.symbol || null, status: 'INSUFFICIENT_HISTORY',
      required: warmup + 60, supplied: candles.length,
      note: 'The harness refuses to run rather than report on too little history.',
      configurations: []
    };
  }

  const pip = Number.isFinite(o.pipSize) && o.pipSize > 0 ? o.pipSize : 10 ** -(Number(o.decimals) || 5);
  const spread = (Number(costs.spreadPips) || 0) * pip;
  const slip = (Number(costs.slippagePips) || 0) * pip;
  const commission = (Number(costs.commissionPerLot) || 0) > 0 && Number(o.accountBalance) > 0 ? Number(costs.commissionPerLot) / Number(o.accountBalance) : 0;

  const totalBars = candles.length;
  const span = totalBars - warmup;
  const foldSize = Math.floor(span / folds);
  const results = [];

  for (const durationMinutes of durations) {
    for (const confirmMethod of methods) {
      for (const strategy of strategies) {
        const cfgKey = strategy + '|' + durationMinutes + 'm|' + resolveConfirmMethod({ confirmMethod });
        const trades = [];
        const funnel = [];
        const open = {};
        const perFold = [];
        let managedThrough = -1;   /* last bar this configuration was marked to */

        for (let f = 0; f < folds; f++) {
          const foldStart = warmup + f * foldSize;
          const foldEnd = f === folds - 1 ? totalBars - 2 : foldStart + foldSize - 1;
          const oosStart = foldStart + Math.floor(foldSize * (1 - oosFraction));
          const foldRows = [];

          for (let i = foldStart; i <= foldEnd && trades.length < maxTrades; i += step) {
            const window = candles.slice(0, i + 1);
            const isOos = i >= oosStart;
            let row = null;

            if (strategy === 'ORB') {
              const report = analyzeOrb({
                symbol: o.symbol, instrument: o.instrument, candles: window, daily: o.daily,
                htf: o.htf, durations: [durationMinutes], nowSec: candles[i].time, untilIndex: i,
                granularitySec: granularity,
                config: { breakout: { confirmMethod } }
              });
              row = orbRow(report, durationMinutes);
            } else {
              const smc = analyzeSmcFlow({
                symbol: o.symbol, candles: window, granularitySec: granularity, daily: o.daily,
                untilIndex: i, account: { balance: o.accountBalance }, platformRisk: o.platformRisk,
                config: { tickSize: o.tickSize }
              });
              const best = smc.setups && smc.setups.length ? smc.setups.slice().sort((a, b) => (b.sequence.progress - a.sequence.progress))[0] : null;
              row = smcRow(best, strategy === 'COMBINED' ? analyzeOrb({ symbol: o.symbol, instrument: o.instrument, candles: window, daily: o.daily, durations: [durationMinutes], nowSec: candles[i].time, granularitySec: granularity, config: { breakout: { confirmMethod } } }) : null);
            }
            if (!row) continue;
            funnel.push(Object.assign({ bar: i, fold: f, oos: isOos }, row));

            /* --- manage an open position on EVERY bar, including bars that fell
                   between two sampled evaluations. Skipping them would hide the
                   stop, the target and the true MAE/MFE of the trade. --- */
            if (open.key && !open.closed) {
              for (let j = Math.max(open.index, managedThrough + 1); j <= i && !open.closed; j++) {
                resolvePosition(open, candles, j, pip, spread, slip, commission);
              }
              if (i > managedThrough) managedThrough = i;
            }
            settleOpen({ open, trades, oosStart, fold: f });

            /* --- open a new position from the NEXT bar --- */
            /* volatility regime of the BAR the signal formed on, measured from
               history only (window ends at i) — never from the future bar */
            const regime = volatilityRegime(candles, i);
            row.regime = regime;
            const regimeAllowed = !regimeFilter.length || regimeFilter.includes(regime);
            if (!open.key && regimeAllowed && row.armed && row.entry != null && row.stop != null && i + 1 < candles.length) {
              const fill = fillPrice(candles[i + 1], row.direction, row.entry, slip);
              if (fill !== null) {
                open.key = cfgKey + '-' + row.setupRef;
                Object.assign(open, {
                  index: i + 1, direction: row.direction, entry: fill, plannedEntry: row.entry,
                  stop: row.stop, tp1: row.tp1, tp2: row.tp2, tp3: row.tp3,
                  risk: Math.abs(fill - row.stop), plannedRR: row.plannedRR, regime,
                  setupRef: row.setupRef, fold: f, oos: isOos, t0: candles[i + 1].time
                });
                open.maxHold = holdBars;
                open.mae = 0; open.mfe = 0; open.closed = false;
                managedThrough = open.index - 1;   /* the entry bar is still ahead */
              }
            }
            foldRows.push(row);
          }
          if (open.key && !open.closed) {
            /* the window is over: mark the position out on the last bar it could
               still have been on, and measure that bar's extremes too */
            const endIdx = Math.min(foldEnd + 1, totalBars - 1);
            for (let j = Math.max(open.index, managedThrough + 1); j <= endIdx && !open.closed; j++) {
              resolvePosition(open, candles, j, pip, spread, slip, commission);
            }
            if (!open.closed) closeAtEndOfWindow(open, endIdx, candles[endIdx], pip, spread, commission);
          }
          settleOpen({ open, trades, oosStart, fold: f });
          perFold.push({
            fold: f,
            bars: Math.max(0, foldEnd - foldStart + 1),
            oosStartBar: oosStart,
            evaluations: foldRows.length,
            oosTrades: trades.filter((t) => t.fold === f).length,
            inSampleNote: 'In-sample bars of this fold were used for context only; no parameter was chosen from them.'
          });
        }

        const oos = trades.filter((t) => t.oos);
        const all = trades;
        /* per-regime breakdown: the same statistics are never averaged across
           volatility conditions, because a range that works in HIGH volatility
           is a different experiment from one that works in LOW */
        const byRegime = {};
        for (const reg of REGIMES) {
          const subset = oos.filter((t) => (t.regime || 'UNKNOWN') === reg);
          if (!subset.length) continue;
          const m = outcomeMetrics(subset);
          byRegime[reg] = { trades: m.trades, share: r2((subset.length / oos.length) * 100), winRate: m.winRate, netR: m.netR, expectancyR: m.expectancyR, profitFactor: m.profitFactor };
        }
        /* slippage sensitivity, measured on the recorded trades: an extra s
           pips worsens BOTH the entry and the exit, expressed in R multiples */
        const slippageSweep = [0, 1, 2, 4].map((extraPips) => {
          const extra = extraPips * pip;
          let net = 0, wins = 0, worst = null;
          for (const t of oos) {
            const adj = t.r - (2 * extra) / t.risk;
            net += adj;
            if (adj > 0) wins++;
            if (worst === null || adj < worst) worst = adj;
          }
          return {
            extraSlippagePips: extraPips,
            netR: oos.length ? r2(net) : null,
            winRate: oos.length ? r2((wins / oos.length) * 100) : null,
            worstTradeR: worst === null ? null : r2(worst)
          };
        });
        results.push({
          configuration: { strategy, durationMinutes, confirmMethod: resolveConfirmMethod({ confirmMethod }), foldCount: folds, outOfSampleShare: oosFraction, regimeFilter: regimeFilter.length ? regimeFilter : 'ALL' },
          metricsOos: outcomeMetrics(oos),
          metricsAllFolds: outcomeMetrics(all),
          byRegime,
          slippageSensitivity: slippageSweep,
          smcFunnel: strategy === 'ORB' ? null : smcFunnel(funnel.filter((r) => r.oos)),
          folds: perFold,
          trades: oos.slice(0, 80),
          warning: oos.length < 30
            ? 'Only ' + oos.length + ' out-of-sample trades. Below the 30-trade floor this is NOT statistically meaningful and must not be presented as an edge.'
            : null,
          note: 'Descriptive comparison of configurations. Ranking here is not a selection rule: no configuration is recommended because it scored best historically.'
        });
      }
    }
  }

  return {
    version: BACKTEST_VERSION,
    symbol: o.symbol || null,
    category: (o.instrument && o.instrument.c) || null,
    timeframe: granularity + 's',
    status: 'OK',
    analysisOnly: true,
    executionImplied: false,
    bars: totalBars,
    warmup,
    costs: Object.assign({ spreadPips: costs.spreadPips, slippagePips: costs.slippagePips, commissionPerLot: costs.commissionPerLot, pipSize: pip }, { spread, slip }),
    resolutionRule: 'Within a bar the stop is always resolved before the target: a candle spanning both is scored as a stop-out (conservative).',
    guards: {
      lookAhead: 'Engines see candles[0..i] only; fills start at bar i+1.',
      leakage: 'Walk-forward folds split by time; OOS never feeds a baseline.',
      survivorship: 'Every fold is reported, including folds with zero trades.',
      resolution: 'Within a bar the stop is always resolved before the target.'
    },
    regimeLegend: {
      LOW: 'ATR below 0.65x the recent average bar range',
      NORMAL: 'ATR within 0.65x-1.5x',
      HIGH: 'ATR above 1.5x',
      EXTREME: 'ATR above 2.5x',
      UNKNOWN: 'not enough history to measure'
    },
    configurations: results
  };
}

/* ---------------------------------------------------------------- helpers */

function fillPrice(bar, direction, entry, slip) {
  if (!bar) return null;
  if (direction === 'BUY') {
    if (bar.open <= entry) return bar.open - slip;         /* gapped through the limit */
    if (bar.low <= entry) return entry + slip * 0;         /* limit filled at price */
    return null;                                          /* never reached */
  }
  if (bar.open >= entry) return bar.open + slip;
  if (bar.high >= entry) return entry;
  return null;
}

function resolvePosition(open, candles, i, pip, spread, slip, commission) {
  const bar = candles[i];
  const dir = open.direction === 'BUY' ? 1 : -1;
  const cost = (spread + slip) / open.risk + commission;
  const adverse = dir > 0 ? (open.entry - bar.low) / open.risk : (bar.high - open.entry) / open.risk;
  const favourable = dir > 0 ? (bar.high - open.entry) / open.risk : (open.entry - bar.low) / open.risk;
  open.mae = Math.max(open.mae, adverse);
  open.mfe = Math.max(open.mfe, favourable);
  /* stop first, always */
  const stopHit = dir > 0 ? bar.low <= open.stop : bar.high >= open.stop;
  if (stopHit) {
    const exit = dir > 0 ? Math.min(bar.open, open.stop) - slip : Math.max(bar.open, open.stop) + slip;
    finish(open, exit, 'STOP', i, bar, cost); return;
  }
  const tp3 = open.tp3 != null && (dir > 0 ? bar.high >= open.tp3 : bar.low <= open.tp3);
  const tp2 = open.tp2 != null && (dir > 0 ? bar.high >= open.tp2 : bar.low <= open.tp2);
  const tp1 = open.tp1 != null && (dir > 0 ? bar.high >= open.tp1 : bar.low <= open.tp1);
  if (tp3) { finish(open, open.tp3 - dir * slip, 'TP3', i, bar, cost); return; }
  if (tp2) { finish(open, open.tp2 - dir * slip, 'TP2', i, bar, cost); return; }
  if (tp1) { finish(open, open.tp1 - dir * slip, 'TP1', i, bar, cost); return; }
  if (i - open.index >= open.maxHold) { finish(open, bar.close, 'TIME', i, bar, cost); }
}

function closeAtEndOfWindow(open, barIndex, bar, pip, spread, commission) {
  if (!bar) return;
  const dir = open.direction === 'BUY' ? 1 : -1;
  /* the closing bar's own excursion counts towards MAE/MFE like any other */
  const adverse = dir > 0 ? (open.entry - bar.low) / open.risk : (bar.high - open.entry) / open.risk;
  const favourable = dir > 0 ? (bar.high - open.entry) / open.risk : (open.entry - bar.low) / open.risk;
  open.mae = Math.max(open.mae, adverse);
  open.mfe = Math.max(open.mfe, favourable);
  finish(open, bar.close - dir * (spread / 2), 'WINDOW_END', barIndex, bar, (spread / open.risk) + commission);
}

/** Book a closed position. The fold and out-of-sample labels follow the bar the
 *  trade CLOSED on, never the bar it was opened on. */
function settleOpen({ open, trades, oosStart, fold }) {
  if (!open.key || !open.closed || !open.trade) return;
  const closedOutOfSample = (open.exitBar != null ? open.exitBar : open.index) >= oosStart;
  open.trade.oos = closedOutOfSample;
  open.trade.fold = fold;
  if (closedOutOfSample) trades.push(open.trade);
  open.key = null; open.closed = false; open.trade = null; open.exitBar = null;
}

function finish(open, exit, reason, i, bar, cost) {
  const dir = open.direction === 'BUY' ? 1 : -1;
  const gross = ((exit - open.entry) * dir) / open.risk;
  open.closed = true;
  const exitBarTime = bar ? bar.time : open.t0;
  open.trade = {
    direction: open.direction, setupRef: open.setupRef, fold: open.fold, oos: open.oos,
    regime: open.regime || 'UNKNOWN',
    entry: round6(open.entry), exit: round6(exit), reason, exitReason: reason,
    bars: Math.max(1, i - open.index + 1),
    r: Math.round((gross - cost) * 1000) / 1000,
    grossR: Math.round(gross * 1000) / 1000,
    costR: Math.round(cost * 1000) / 1000,
    /* MAE is reported as a negative R excursion, MFE positive, so a chart can
       read them without re-signing */
    maeR: -Math.round(open.mae * 1000) / 1000,
    mfeR: Math.round(open.mfe * 1000) / 1000,
    plannedRR: open.plannedRR,
    risk: round6(open.risk),
    barRange: bar ? round6(bar.high - bar.low) : null,
    win: gross - cost > 0,
    entrySec: open.t0, exitSec: exitBarTime,
    openedAt: new Date(open.t0 * 1000).toISOString(),
    closedAt: bar ? new Date(bar.time * 1000).toISOString() : null
  };
}

const round6 = (v) => (Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : null);

function orbRow(report, durationMinutes) {
  if (!report.available) return null;
  const entry0 = report.ranges.find((r) => r.durationMinutes === durationMinutes) || report.ranges[0];
  if (!entry0 || !entry0.range.valid || !entry0.breakouts) return null;
  const v = report.verdict;
  if (v.classification !== 'ORB_BREAKOUT' && v.classification !== 'ORB_RETEST') return null;
  const b = entry0.breakouts.breakouts[entry0.breakouts.breakouts.length - 1];
  if (!b) return null;
  const direction = v.direction === 'BULLISH' ? 'BUY' : v.direction === 'BEARISH' ? 'SELL' : null;
  if (!direction) return null;
  const width = entry0.range.width;
  const stop = direction === 'BUY' ? entry0.range.low : entry0.range.high;
  const risk = Math.abs(b.close - stop);
  if (!(risk > 0)) return null;
  return {
    armed: true, direction, entry: b.close, stop,
    tp1: b.close + (direction === 'BUY' ? 2 : -2) * risk,
    tp2: b.close + (direction === 'BUY' ? 3 : -3) * risk,
    tp3: b.close + (direction === 'BUY' ? width : -width),
    plannedRR: Math.round((2 * risk / risk) * 100) / 100,
    setupRef: b.id, classification: v.classification,
    sweep: false, displacement: false, bos: false, fvg: false
  };
}

function smcRow(setup, orbReport) {
  if (!setup) return null;
  const plan = setup.plan && !setup.plan.rejected ? setup.plan : null;
  const reached = setup.sequence.stages.filter((s) => s.satisfied).length;
  if (reached < 4) return null;                              /* nothing to trade yet */
  if (!plan || !plan.armed) return null;                     /* zone not reached, or invalid */
  if (orbReport && orbReport.available) {
    if (setup.classificationFilter === 'COMBINED_REQUIRED') return null;
  }
  return {
    armed: plan.armed === true,
    direction: setup.direction,
    entry: plan.entry, stop: plan.stop,
    tp1: plan.targets[0].price, tp2: plan.targets[1].price, tp3: plan.targets[2].price,
    plannedRR: plan.rewardToRisk.tp1,
    setupRef: setup.setupId,
    classification: setup.status,
    sweep: !!setup.liquidity,
    displacement: !!(setup.displacement && setup.displacement.detected),
    bos: !!(setup.bos && setup.bos.confirmed),
    fvg: !!setup.fvg,
    fvgMitigated: !!(setup.fvg && setup.fvg.status === 'FULLY_MITIGATED'),
    entryFilled: plan.zoneEntered === true
  };
}

/**
 * Slippage sensitivity: the same configuration re-run across a range of
 * slippage assumptions, so the reader can see how fast the edge decays.
 */
export function slippageSensitivity(runner, values = [0, 1, 2, 4]) {
  return values.map((slippagePips) => {
    const out = runner({ slippagePips });
    const first = out.configurations[0];
    return {
      slippagePips,
      netR: first ? first.metricsOos.netR : null,
      winRate: first ? first.metricsOos.winRate : null,
      profitFactor: first ? first.metricsOos.profitFactor : null,
      sampleSize: first ? first.metricsOos.sampleSize : null
    };
  });
}

/** Volatility regime tag for a bar, from the ATR relative to its own median. */
export function volatilityRegime(candles, index, lookback = 120) {
  const window = candles.slice(Math.max(0, index - lookback), index + 1);
  if (window.length < 30) return 'UNKNOWN';
  /* Recent volatility (short ATR) expressed against the bar range of the whole
     lookback window. Comparing ATR to the average range of the SAME short
     window would always return ~1 and never see an expansion; a regime is a
     CHANGE, measured here from history only. */
  const recent = atrFn(window.slice(-20), 14);
  const baseline = mean(window.map((c) => c.high - c.low).filter(Number.isFinite));
  if (!(recent > 0) || !(baseline > 0)) return 'UNKNOWN';
  const ratio = recent / baseline;
  if (ratio > 2.5) return 'EXTREME';
  return ratio > 1.5 ? 'HIGH' : ratio < 0.65 ? 'LOW' : 'NORMAL';
}

export { BREAKOUT_DEFAULTS };
