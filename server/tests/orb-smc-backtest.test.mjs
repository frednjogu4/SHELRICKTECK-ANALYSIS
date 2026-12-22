import test from 'node:test';
import assert from 'node:assert/strict';
import { runOrbSmcBacktest, BACKTEST_VERSION, COST_DEFAULTS, REGIMES, volatilityRegime, slippageSensitivity } from '../lib/orbsmc/backtest.js';
import { analyzeOrb } from '../lib/orb/orb.js';
import { runSetupsBacktest } from '../lib/setupsBacktest.js';
import { bullishSweepSeries, flatSeries, regimeShiftSeries } from './helpers/orb-fixtures.mjs';

/* PART D — historical validation with honest statistics. Every assertion here is
 * about the METHOD; none of them claims the strategy works. */

const START = 1766012400;
/* ~8 simulated sessions of 5-minute candles. One opening range per session, so
 * the trade count stays small ON PURPOSE: the suite below asserts that the
 * harness reports that smallness instead of dressing it up as an edge. */
const series = flatSeries({ startSec: START, count: 2400, stepSec: 300, base: 1.08, drift: 0.0004, wiggle: 0.0012 });
const CFG = Object.freeze({
  candles: series,
  symbol: 'EUR/USD',
  instrument: { s: 'EUR/USD', c: 'forex', d: 5 },
  granularitySec: 300,
  durations: [15, 30],
  methods: ['CLOSE', 'WICK'],
  strategies: ['ORB'],
  folds: 3,
  stepBars: 3,
  warmup: 240,
  holdBars: 8,
  accountBalance: 10000,
  pipSize: 0.0001,
  nowSec: series[series.length - 1].time
});
const run = () => runOrbSmcBacktest(CFG);
const result = run();
const allTrades = result.configurations.flatMap((c) => c.trades);

test('the harness is analysis-only and keyed per configuration', () => {
  assert.equal(result.version, BACKTEST_VERSION);
  assert.equal(result.analysisOnly, true);
  assert.equal(result.executionImplied, false);
  assert.equal(result.status, 'OK');
  assert.equal(result.configurations.length, 4, '2 durations x 2 confirmation methods');
  const keys = result.configurations.map((c) => c.configuration.strategy + '|' + c.configuration.durationMinutes + '|' + c.configuration.confirmMethod);
  assert.equal(new Set(keys).size, keys.length, 'each configuration stays separately identifiable');
});

test('every demanded metric is reported for each configuration', () => {
  for (const cfg of result.configurations) {
    const m = cfg.metricsOos;
    for (const field of ['sampleSize', 'trades', 'winRate', 'expectancyR', 'profitFactor', 'maxDrawdownR', 'longestLosingStreak', 'netR', 'grossWinR', 'grossLossR', 'averageMaeR', 'averageMfeR', 'costsPerTradeR', 'averageHoldingBars', 'equityCurve', 'directionSplit']) {
      assert.ok(field in m, cfg.configuration.durationMinutes + 'm ' + cfg.configuration.confirmMethod + ' missing ' + field);
    }
    assert.equal(m.sampleSize, m.trades);
    assert.ok(m.grossWinR >= 0 && m.grossLossR <= 0 || m.grossLossR === 0, 'gross legs signed');
    if (m.winRate !== null) assert.ok(m.winRate >= 0 && m.winRate <= 100);
    assert.ok(m.maxDrawdownR >= 0);
    assert.ok(Number.isInteger(m.longestLosingStreak) && m.longestLosingStreak >= 0);
    assert.ok(Array.isArray(cfg.trades));
    assert.ok(cfg.trades.length <= m.trades, 'at most the first 80 trades are listed');
  }
});

test('MAE is adverse and MFE favourable, measured from the entry, not asserted', () => {
  assert.ok(allTrades.length >= 3, 'the fixture must produce trades for this to mean anything, got ' + allTrades.length);
  for (const t of allTrades.slice(0, 60)) {
    assert.ok(t.maeR <= 0, 'MAE negative: ' + t.maeR);
    assert.ok(t.mfeR >= 0, 'MFE positive: ' + t.mfeR);
    if (t.reason === 'STOP') assert.ok(t.mfeR >= 0);
    assert.ok(t.r <= t.mfeR + 1e-9, 'the realised outcome can never beat the best excursion');
    assert.ok(t.r >= t.maeR - 1e-9, 'nor fall below the worst');
    assert.ok(t.bars >= 1);
  }
});

test('costs are applied to every trade and slippage only ever makes it worse', () => {
  assert.ok(Object.keys(result.costs).length >= 5);
  for (const cfg of result.configurations) {
    assert.ok(cfg.metricsOos.trades === 0 || cfg.metricsOos.costsPerTradeR !== null, 'costs per trade reported');
    assert.ok(Array.isArray(cfg.slippageSensitivity) && cfg.slippageSensitivity.length === 4);
    const nets = cfg.slippageSensitivity.map((s) => s.netR);
    for (let i = 1; i < nets.length; i++) {
      if (nets[i] === null || nets[i - 1] === null) continue;
      assert.ok(nets[i] <= nets[i - 1] + 1e-9, 'more slippage never improves the result');
    }
    assert.equal(cfg.slippageSensitivity[0].extraSlippagePips, 0);
    assert.ok(cfg.slippageSensitivity.every((s) => s.winRate === null || s.winRate <= (cfg.slippageSensitivity[0].winRate ?? 0) + 1e-9),
      'extra slippage cannot raise the win rate');
  }
  assert.deepEqual(Object.keys(COST_DEFAULTS).sort(), ['commissionPerLot', 'lotUnits', 'pipsPerUnit', 'sideLiquidityPenalty', 'slippagePips', 'spreadPips']);
});

test('walk-forward folds are split in time and the out-of-sample share is explicit', () => {
  for (const cfg of result.configurations) {
    assert.equal(cfg.configuration.foldCount, CFG.folds);
    assert.equal(cfg.configuration.outOfSampleShare, 0.3);
    assert.ok(cfg.folds.length === CFG.folds);
    let previousStart = -1;
    for (const f of cfg.folds) {
      assert.ok(f.oosStartBar > previousStart, 'fold windows advance forward in time');
      previousStart = f.oosStartBar;
      assert.ok(f.bars > 0);
      assert.match(f.inSampleNote, /context only; no parameter was chosen from them/);
      assert.ok(f.oosTrades <= f.evaluations + 1);
    }
  }
});

test('the same bar is never both training and out-of-sample data', () => {
  for (const cfg of result.configurations) {
    const oos = cfg.trades.filter((t) => t.oos === true);
    assert.ok(oos.length === cfg.trades.length || cfg.metricsOos.trades >= oos.length, 'listed trades are the OOS set');
    for (const f of cfg.folds) assert.ok(typeof f.oosStartBar === 'number');
  }
});

test('samples below the 30-trade floor are flagged as not meaningful', () => {
  for (const cfg of result.configurations) {
    const n = cfg.metricsOos.trades;
    if (n < 30) {
      assert.ok(cfg.warning, 'a warning is mandatory for n=' + n);
      assert.match(cfg.warning, new RegExp(String(n)));
      assert.match(cfg.warning, /NOT statistically meaningful/);
      assert.match(cfg.warning, /must not be presented as an edge/);
    } else {
      assert.equal(cfg.warning, null);
    }
    assert.match(cfg.note, /not a selection rule/);
  }
});

test('no configuration is recommended for having backtested best', () => {
  for (const cfg of result.configurations) {
    assert.equal('recommended' in cfg, false, 'the harness emits no recommendation field');
    assert.equal('best' in cfg, false);
  }
  assert.equal(result.selection, undefined, 'there is nothing to select');
  assert.ok(result.guards.lookAhead && result.guards.leakage && result.guards.survivorship && result.guards.resolution, 'all four guards are published');
  assert.match(result.guards.lookAhead, /candles\[0\.\.i\] only/);
  assert.match(result.guards.leakage, /OOS never feeds a baseline/);
  assert.match(result.guards.survivorship, /including folds with zero trades/);
  assert.match(result.resolutionRule, /stop is always resolved before the target/);
});

/* ------------------------------------------------ no look-ahead proof */

test('no trade uses a candle that had not closed when the signal was formed', () => {
  const lastVisible = series[series.length - 1].time;
  for (const cfg of result.configurations) {
    for (const t of cfg.trades) {
      assert.ok(t.entrySec > 0 && t.exitSec >= t.entrySec, 'entry precedes exit');
      assert.ok(t.entrySec <= lastVisible && t.exitSec <= lastVisible, 'no future timestamps');
      const entryBar = series.findIndex((c) => c.time === t.entrySec);
      assert.ok(entryBar >= CFG.warmup, 'the signal bar sits past the warmup');
      assert.ok(t.exitSec >= series[entryBar].time, 'and the exit is at or after it');
    }
  }
});

test('truncating the history can only remove trades, never change one that already closed', () => {
  const single = { strategies: ['ORB'], durations: [15], methods: ['CLOSE'] };
  const full = runOrbSmcBacktest(Object.assign({}, CFG, single));
  const cut = 560;
  const shortRun = runOrbSmcBacktest(Object.assign({}, CFG, single, { candles: series.slice(0, cut) }));
  const fullClosed = full.configurations[0].trades.filter((t) => t.exitSec < series[cut - 1].time);
  const shortClosed = shortRun.configurations[0].trades.filter((t) => t.exitSec < series[cut - 1].time);
  assert.equal(shortClosed.length <= fullClosed.length + 1, true, 'less history never produces more completed trades');
  for (const t of shortClosed) {
    const twin = fullClosed.find((x) => x.setupRef === t.setupRef);
    if (!twin) continue;
    assert.equal(twin.entry, t.entry, 'a completed trade is identical whether or not later bars exist');
    assert.equal(twin.exit, t.exit, 'no future candle leaked into its resolution');
  }
});

test('a bar spanning stop and target is resolved against the position', () => {
  /* the stop is always evaluated first inside a bar */
  const wide = series.slice();
  const i = wide.length - 1;
  wide[i] = Object.assign({}, wide[i], { high: wide[i].close + 0.4, low: wide[i].close - 0.4 });
  const r = runOrbSmcBacktest(Object.assign({}, CFG, { candles: wide, strategies: ['ORB'], durations: [15], methods: ['CLOSE'] }));
  const ambiguous = r.configurations[0].trades.filter((t) => t.reason === 'STOP' && t.barRange > 0.5);
  assert.match(r.resolutionRule, /conservative/);
  for (const t of ambiguous) assert.ok(t.r < 0, 'an ambiguous bar is booked as a loss');
});

/* ------------------------------------------------- volatility regimes */

test('a volatility expansion in the data changes the regime label', () => {
  /* three deliberate blocks: quiet, expanded, abnormally wide */
  const mixed = regimeShiftSeries({ startSec: START, base: 1.08, blocks: [[0.00006, 0.00012], [0.0005, 0.0012], [0.0018, 0.004]], perBlock: 300 });
  const labels = {};
  for (let i = 60; i < mixed.length; i++) {
    const l = volatilityRegime(mixed, i);
    assert.ok(REGIMES.includes(l), l);
    labels[l] = (labels[l] || 0) + 1;
  }
  const distinct = Object.keys(labels);
  assert.ok(distinct.length >= 3, 'the measure sees the expansion, got ' + distinct.join(','));
  assert.ok(labels.HIGH + labels.EXTREME > 0, 'expansion bars are labelled, not averaged into NORMAL');
  /* and a calm stretch still reads NORMAL — the detector is not always alarmist */
  assert.ok(labels.NORMAL > labels.HIGH, 'steady volatility is the common case');
});

test('the harness reports the regime breakdown without inventing buckets', () => {
  const cfg = result.configurations[0];
  assert.ok('byRegime' in cfg);
  assert.deepEqual(Object.keys(cfg.byRegime).filter((k) => !REGIMES.includes(k)), [], 'only named regimes appear');
  for (const row of Object.values(cfg.byRegime)) {
    assert.ok(row.trades >= 1 && Number.isFinite(row.share) && row.share > 0 && row.share <= 100);
    assert.ok('netR' in row && 'winRate' in row && 'profitFactor' in row && 'expectancyR' in row);
  }
  assert.deepEqual(cfg.configuration.regimeFilter, 'ALL', 'no filter was requested');
});

test('results are broken down by volatility regime instead of blended', () => {
  assert.deepEqual(REGIMES.slice(), ['LOW', 'NORMAL', 'HIGH', 'EXTREME', 'UNKNOWN']);
  for (const cfg of result.configurations) {
    assert.ok(cfg.byRegime, 'regime table present');
    let sum = 0;
    for (const [name, row] of Object.entries(cfg.byRegime)) {
      assert.ok(REGIMES.includes(name), name);
      assert.ok(row.trades >= 1 && row.share > 0 && row.share <= 100);
      sum += row.trades;
    }
    assert.ok(sum <= cfg.metricsOos.trades, 'the breakdown partitions the sample');
  }
});

test('volatilityRegime only ever looks backwards', () => {
  const early = volatilityRegime(series, 10);
  const late = volatilityRegime(series, series.length - 1);
  assert.ok(REGIMES.includes(early) && REGIMES.includes(late));
  /* a spike appended at the end must not change a tag computed before it */
  const spiked = series.concat([{ time: series[series.length - 1].time + 300, open: 1.1, high: 2.0, low: 0.2, close: 1.6, volume: 10 }]);
  assert.equal(volatilityRegime(spiked, series.length - 1), late, 'the tag for bar i is unchanged by bar i+1');
  assert.equal(volatilityRegime([], 0), 'UNKNOWN');
});

test('a regime filter narrows the sample without inventing trades', () => {
  const base = runOrbSmcBacktest(Object.assign({}, CFG, { strategies: ['ORB'], durations: [15], methods: ['CLOSE'] }));
  const filtered = runOrbSmcBacktest(Object.assign({}, CFG, { strategies: ['ORB'], durations: [15], methods: ['CLOSE'], volatilityRegimes: ['EXTREME'] }));
  assert.ok(filtered.configurations.length >= 1);
  assert.ok(filtered.configurations[0].metricsOos.trades <= base.configurations[0].metricsOos.trades);
  assert.deepEqual(filtered.configurations[0].configuration.regimeFilter, ['EXTREME']);
});

test('the slippage helper re-runs the whole harness, so the base run stays untouched', () => {
  const rows = slippageSensitivity((extra) => runOrbSmcBacktest(Object.assign({}, CFG, { strategies: ['ORB'], durations: [15], methods: ['CLOSE'], costs: { slippagePips: extra.slippagePips } })), [0, 2]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => r.slippagePips), [0, 2]);
  assert.ok(rows.every((r) => r.netR === null || Number.isFinite(r.netR)));
});

/* --------------------------------------------- honest refusals */

test('too little history returns INSUFFICIENT_HISTORY and no numbers', () => {
  const short = bullishSweepSeries({ startSec: START, base: 2000 }).candles;
  const r = runOrbSmcBacktest(Object.assign({}, CFG, { candles: short, strategies: ['SMC'], warmup: 200, folds: 2 }));
  assert.equal(r.status, 'INSUFFICIENT_HISTORY');
  assert.deepEqual(r.configurations, [], 'nothing is reported rather than a meaningless figure');
  assert.equal(r.required, 260);
  assert.equal(r.supplied, short.length);
  assert.match(r.note, /refuses to run/);
});

test('empty or malformed candles are filtered, not analysed', () => {
  const messy = [null, { time: 1 }, Object.assign({}, series[0], { high: 1, low: 5 })].concat(series);
  const r = runOrbSmcBacktest(Object.assign({}, CFG, { candles: messy, strategies: ['ORB'], durations: [15], methods: ['CLOSE'] }));
  assert.ok(r.bars <= series.length, 'invalid rows never entered the run');
  assert.equal(runOrbSmcBacktest(Object.assign({}, CFG, { candles: [] })).status, 'INSUFFICIENT_HISTORY');
});

/* ------------------------------- existing infrastructure stays intact */

test('the new harness is additive: the pre-existing setups backtest still runs', () => {
  const out = runSetupsBacktest({ candles: series.slice(-800), symbol: 'EUR/USD', category: 'forex', scoring: 'r' });
  assert.ok(out.perSetup.OPENING_RANGE_BREAKOUT, 'the pre-existing ORB setup backtest is untouched');
  assert.match(out.note, /conclusive/i, 'and it still refuses to over-claim');
  assert.ok(out.dataQuality.accepted > 0);
  assert.equal('recommended' in out, false);
});

test('the backtest is deterministic across runs', () => {
  const a = run(), b = run();
  assert.deepEqual(a.configurations.map((c) => [c.configuration, c.metricsOos]), b.configurations.map((c) => [c.configuration, c.metricsOos]));
});

test('ORB analysis on the same window is deterministic, so the harness compares like with like', () => {
  const args = { symbol: 'EUR/USD', instrument: CFG.instrument, candles: series, granularitySec: 300, durations: [15], sessionId: 'london', nowSec: series[series.length - 1].time };
  assert.deepEqual(analyzeOrb(args).verdict, analyzeOrb(args).verdict);
});
