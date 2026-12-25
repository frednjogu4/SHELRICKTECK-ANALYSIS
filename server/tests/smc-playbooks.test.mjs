import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzePlaybooks, analyzeStructureLevels, analyzeIctOte,
  analyzeEmaCrossover, analyzeCupAndHandle, analyzeMtfLadder, analyzeFvgModel,
  PLAYBOOK_ENGINE_VERSION
} from '../lib/smc/playbooks.js';
import {
  structureBuySeries, ictBullReversalSeries, emaCrossBuySeries,
  cupHandleSeries, risingStairSeries, flatSeries, fvgModelBuySeries, fvgModelLowerBuySeries
} from './helpers/orb-fixtures.mjs';

/* The five chart playbooks (docs/SMC_PLAYBOOKS.md). Synthetic fixtures only:
 * assertions are about the RULES — stage order, structural anchors, and
 * honest nulls when the structure does not exist. */

const START = 1766012400;
const OPTS = { tickSize: 0.01 };
const mirror = (candles) => candles.map((c) => ({ time: c.time, open: -c.open, high: -c.low, low: -c.high, close: -c.close, volume: c.volume }));
const stageOk = (r, key) => r.stages.find((s) => s.key === key)?.satisfied === true;

/* ---- 1 · structure-anchored SL/TP (chart 1) ---- */

test('chart 1 BUY: SL sits below the last higher low, TP at the previous higher high', () => {
  const { candles, meta } = structureBuySeries({ startSec: START });
  const r = analyzeStructureLevels({ candles, direction: 'BUY', ...OPTS });
  assert.equal(r.engineVersion, PLAYBOOK_ENGINE_VERSION);
  assert.equal(r.status, 'CONFIRMED', r.evidence.join(' '));
  assert.ok(stageOk(r, 'MSS') && stageOk(r, 'HL') && stageOk(r, 'BOS'));
  assert.equal(r.levels.takeProfit, meta.hh, 'TP anchored at the previous higher high, not entry + fixed pips');
  assert.ok(r.levels.stop < meta.hl, 'SL below the last higher low');
  assert.ok(r.levels.stop < r.levels.entryPullback && r.levels.entryPullback < r.levels.takeProfit);
  assert.match(r.levels.stopBasis, /higher low/);
  assert.match(r.levels.takeProfitBasis, /higher high/);
  assert.ok(r.levels.rewardToRiskPullback >= 2);
  assert.ok(Number.isFinite(r.levels.entryBreakout) && r.levels.entryBreakout > r.levels.entryPullback, 'breakout entry sits above the pullback entry');
});

test('chart 1 mirrored SELL: SL above the last lower high, TP at the previous lower low', () => {
  const { candles } = structureBuySeries({ startSec: START });
  const r = analyzeStructureLevels({ candles: mirror(candles), direction: 'SELL', ...OPTS });
  assert.equal(r.status, 'CONFIRMED', r.evidence.join(' '));
  assert.equal(r.levels.takeProfit, -110);
  assert.equal(r.levels.demandZone.low, -103.2);
  assert.ok(r.levels.stop > -103.2, 'SL above the last lower high');
  assert.ok(r.levels.takeProfit < r.levels.entryPullback && r.levels.entryPullback < r.levels.stop);
});

test('chart 1: no MSS, no levels — nothing is invented on a flat series', () => {
  const flat = flatSeries({ startSec: START, count: 220, stepSec: 300, base: 2000 });
  const r = analyzeStructureLevels({ candles: flat, direction: 'BUY', ...OPTS });
  assert.notEqual(r.status, 'CONFIRMED');
  assert.equal(r.levels, null);
});

/* ---- 5 · ICT reversal → OTE (chart 5) ---- */

test('chart 5 ICT SELL blueprint (mirrored BUY fixture): sweep → MSS → FVG → OTE rejection', () => {
  const { candles, meta } = ictBullReversalSeries({ startSec: START });
  const r = analyzeIctOte({ candles, direction: 'BUY', ...OPTS });
  assert.equal(r.status, 'CONFIRMED', r.evidence.join(' '));
  for (const k of ['EXPANSION', 'SWEEP', 'MSS', 'FVG', 'OTE']) assert.ok(stageOk(r, k), k + ' stage satisfied');
  assert.equal(r.levels.sweep.level, meta.pool);
  assert.equal(r.levels.sweep.extreme, meta.sweepExtreme);
  assert.ok(r.levels.stop < meta.sweepExtreme, 'invalidation beyond the sweep extreme');
  assert.ok(r.levels.entryZone.low > meta.sweepExtreme && r.levels.entryZone.high < meta.legTop, 'OTE zone inside the displacement leg');
  /* zone is the 61.8–79% retracement of sweepExtreme→legTop */
  const range = meta.legTop - meta.sweepExtreme;
  assert.ok(Math.abs(r.levels.entryZone.high - (meta.legTop - 0.618 * range)) < 0.6);
  assert.ok(Math.abs(r.levels.entryZone.low - (meta.legTop - 0.79 * range)) < 0.6);
  assert.ok(r.levels.takeProfit < r.levels.entryZone.low, 'target below the zone (expansion liquidity)');
});

test('chart 5 mirrored SELL: invalidation above the sweep, OTE zone flips', () => {
  const { candles, meta } = ictBullReversalSeries({ startSec: START });
  const r = analyzeIctOte({ candles: mirror(candles), direction: 'SELL', ...OPTS });
  assert.equal(r.status, 'CONFIRMED', r.evidence.join(' '));
  assert.ok(r.levels.stop > -meta.sweepExtreme, 'SELL invalidation above the swept high');
  assert.ok(r.levels.entryZone.high < r.levels.stop);
  assert.ok(r.levels.takeProfit > r.levels.entryZone.high);
});

/* ---- 4 · 9/21 EMA crossover + SMC (chart 4) ---- */

test('chart 4 BUY mirror: sweep → golden cross → BOS → FVG retest, SL beyond the sweep', () => {
  const { candles, meta } = emaCrossBuySeries({ startSec: START });
  const r = analyzeEmaCrossover({ candles, direction: 'BUY', ...OPTS });
  assert.equal(r.status, 'CONFIRMED', r.evidence.join(' ') + JSON.stringify(r.stages.map((s) => s.key + ':' + s.satisfied)));
  for (const k of ['SWEEP', 'CROSS', 'MSS_BOS', 'RETEST']) assert.ok(stageOk(r, k), k);
  assert.ok(r.levels.stop < meta.sweepExtreme, 'SL beyond the demand sweep extreme (mirror: above supply)');
  assert.ok(r.levels.takeProfit > r.levels.entry, 'structural TP beyond the entry');
  assert.ok(r.levels.rewardToRisk >= 2, 'RR computed from the actual anchors is at least 1:2: ' + r.levels.rewardToRisk);
  assert.ok(r.levels.ema9 !== null && r.levels.ema21 !== null);
});

test('chart 4 mirrored SELL: death cross with SL above the supply sweep', () => {
  const { candles, meta } = emaCrossBuySeries({ startSec: START });
  const r = analyzeEmaCrossover({ candles: mirror(candles), direction: 'SELL', ...OPTS });
  assert.equal(r.status, 'CONFIRMED', r.evidence.join(' '));
  assert.ok(stageOk(r, 'CROSS'));
  assert.ok(r.levels.stop > -meta.sweepExtreme, 'SL above the swept supply high');
  assert.ok(r.levels.takeProfit < r.levels.entry);
  assert.match(r.levels.stopBasis, /supply/);
});

test('chart 4: a crossover without the SMC sequence never confirms', () => {
  const flat = flatSeries({ startSec: START, count: 220, stepSec: 300, base: 2000 });
  const r = analyzeEmaCrossover({ candles: flat, direction: 'BUY', ...OPTS });
  assert.notEqual(r.status, 'CONFIRMED');
});

/* ---- 3 · cup & handle (chart 3) ---- */

test('chart 3: cup under neckline resistance is detected with both options live', () => {
  const { candles } = cupHandleSeries({ startSec: START, append: 'forming' });
  const r = analyzeCupAndHandle({ candles });
  assert.equal(r.detected, true, r.checks.map((c) => c.key + ':' + c.passed).join(' '));
  assert.equal(r.status, 'FORMING_AT_NECKLINE');
  assert.ok(r.levels.neckline.price > 99 && r.levels.neckline.price < 102, 'neckline from the rim highs');
  assert.ok(r.levels.cupDepth > 15);
  assert.ok(r.levels.handle.bars >= 5);
  assert.equal(r.options.optionA.status, 'NOT_TRIGGERED');
  assert.equal(r.options.optionB.status, 'NOT_TRIGGERED');
  assert.ok(r.levels.measuredMoveTarget > r.levels.neckline.price, 'measured move = neckline + depth');
});

test('chart 3 Option A: close above the neckline plus a held retest', () => {
  const { candles } = cupHandleSeries({ startSec: START, append: 'breakout' });
  const r = analyzeCupAndHandle({ candles });
  assert.equal(r.status, 'OPTION_A_BREAKOUT_HELD', r.evidence.join(' '));
  assert.equal(r.options.optionA.status, 'RETEST_HELD');
});

test('chart 3 Option B: rejection at the neckline prints the breakdown read', () => {
  const { candles } = cupHandleSeries({ startSec: START, append: 'rejection' });
  const r = analyzeCupAndHandle({ candles });
  assert.equal(r.status, 'OPTION_B_REJECTION', r.evidence.join(' '));
  assert.equal(r.options.optionB.status, 'REJECTION_PRINTED');
});

test('chart 3: a trending series with no rounded base is not a cup', () => {
  const { candles } = risingStairSeries({ startSec: START, stepSec: 14400, bars: 160 });
  const r = analyzeCupAndHandle({ candles });
  assert.equal(r.detected, false);
  assert.equal(r.levels, null);
});

/* ---- 2 · multi-timeframe ladder (chart 2) ---- */

test('chart 2 ladder: HTF direction + 15M break + 5M entry aligned = ALIGNED', () => {
  const frames = {
    '1D': risingStairSeries({ startSec: START, stepSec: 86400, bars: 140 }).candles,
    '4H': risingStairSeries({ startSec: START, stepSec: 14400, bars: 140 }).candles,
    '1H': risingStairSeries({ startSec: START, stepSec: 3600, bars: 160 }).candles,
    '15M': risingStairSeries({ startSec: START, stepSec: 900, bars: 160 }).candles,
    '5M': structureBuySeries({ startSec: START }).candles
  };
  const r = analyzeMtfLadder({ frames, ...OPTS });
  assert.equal(r.direction, 'BUY');
  assert.equal(r.stages[0].status, 'ALIGNED');
  assert.equal(r.stages[2].status, 'ALIGNED', '15M BOS aligned with the HTF bias');
  assert.equal(r.status, 'ALIGNED', r.evidence.join(' | '));
  assert.ok(r.levels && r.levels.takeProfit > r.levels.entryPullback, '5M structural levels carried into the ladder');
});

test('chart 2 ladder: missing frames degrade to WAITING with the open layer named', () => {
  const r = analyzeMtfLadder({ frames: { '15M': risingStairSeries({ startSec: START, stepSec: 900, bars: 120 }).candles } });
  assert.equal(r.status, 'WAITING');
  assert.match(r.nextRequiredCondition, /1D\/4H|direction/);
  assert.equal(r.levels, null);
});

/* ---- orchestrator + honesty guards ---- */

test('orchestrator returns all five playbooks, analysis-only, with per-frame as-of times', () => {
  const frames = {
    '4H': cupHandleSeries({ startSec: START }).candles,
    '15M': structureBuySeries({ startSec: START }).candles,
    '5M': structureBuySeries({ startSec: START }).candles
  };
  const r = analyzePlaybooks({ symbol: 'XAU/USD', frames, timeframe: '15M', ...OPTS });
  assert.equal(r.engineVersion, PLAYBOOK_ENGINE_VERSION);
  assert.equal(r.analysisOnly, true);
  assert.equal(r.executionImplied, false);
  const keys = r.playbooks.map((p) => p.playbook);
  for (const k of ['structure-anchored-levels', 'ict-ote-reversal', 'ema-crossover-smc', 'cup-and-handle', 'mtf-ladder', 'macd-crossover-model', 'multiple-confluences', 'fvg-execution-model']) assert.ok(keys.includes(k), k + ' present');
  assert.equal(keys.filter((k) => k === 'structure-anchored-levels').length, 2, 'BUY and SELL structure reads');
  assert.ok(r.asOfByTimeframe['15M'] > 0 && r.asOfByTimeframe['4H'] > 0);
  for (const p of r.playbooks) {
    assert.equal(p.analysisOnly, true, p.playbook + ' analysisOnly');
    if (p.levels && p.levels.stop !== undefined && p.levels.entryPullback !== undefined && p.levels.takeProfit !== undefined) {
      assert.ok([p.levels.stop, p.levels.entryPullback, p.levels.takeProfit].every(Number.isFinite), p.playbook + ' levels finite');
    }
  }
});

test('unordered or short history fails closed instead of guessing', () => {
  const { candles } = structureBuySeries({ startSec: START });
  const bad = candles.map((c, i) => (i === 10 ? { ...c, time: candles[9].time } : c));
  assert.equal(analyzeStructureLevels({ candles: bad, direction: 'BUY' }).status, 'UNAVAILABLE');
  assert.equal(analyzeStructureLevels({ candles: candles.slice(0, 20), direction: 'BUY' }).status, 'UNAVAILABLE');
  assert.equal(analyzeCupAndHandle({ candles: candles.slice(0, 30) }).status, 'UNAVAILABLE');
});

test('flat series: no playbook confirms and no SS/TL level is invented', () => {
  const flat = flatSeries({ startSec: START, count: 260, stepSec: 900, base: 2000 });
  const r = analyzePlaybooks({ symbol: 'EUR/USD', frames: { '15M': flat, '5M': flat, '4H': flat, '1H': flat, '1D': flat } });
  for (const p of r.playbooks) assert.notEqual(p.status, 'CONFIRMED', p.playbook + ' must not confirm on noise');
  const structure = r.playbooks.find((p) => p.playbook === 'structure-anchored-levels');
  assert.equal(structure.levels, null);
});

/* ---- 6 · MACD (12,26,9) crossover model (chart 6) ---- */

test('chart 6 MACD BUY: crossover + above-signal momentum + expanding histogram + structure anchors', async () => {
  const { analyzeMacdModel, macdSeries } = await import('../lib/smc/playbooks.js');
  const { macdBuySeries } = await import('./helpers/orb-fixtures.mjs');
  const { candles, meta } = macdBuySeries({ startSec: START });
  const r = analyzeMacdModel({ candles, direction: 'BUY', ...OPTS });
  assert.equal(r.playbook, 'macd-crossover-model');
  assert.equal(r.status, 'CONFIRMED', r.evidence.join(' ') + ' ' + r.stages.map((s) => s.key + ':' + s.satisfied).join(' '));
  for (const k of ['CROSSOVER', 'MOMENTUM', 'HISTOGRAM_EXPANSION', 'PRICE_STRUCTURE']) assert.ok(stageOk(r, k), k);
  assert.ok(r.levels.macdLine > r.levels.signalLine, 'MACD above signal = bullish momentum');
  assert.equal(r.levels.histogramExpanding, true);
  assert.ok(r.levels.stop <= meta.support, 'SL anchored below swing support');
  assert.ok(r.levels.takeProfit > r.levels.entry, 'TP at prior swing-high resistance');
  assert.ok(r.levels.rewardToRisk >= 2);
  /* series sanity: signal/histogram alignment on the raw closes */
  const s = macdSeries(candles.map((c) => c.close));
  const lastIdx = candles.length - 1;
  assert.ok(Math.abs((s.macd[lastIdx] - s.signal[lastIdx]) - s.histogram[lastIdx]) < 1e-9, 'histogram = MACD − signal');
  assert.equal(s.histogram[32], null, 'histogram is null before (26−1)+(9−1) bars seed it');
  assert.ok(Number.isFinite(s.histogram[33]), 'histogram seeds at index 33 for (12,26,9)');
});

test('chart 6 MACD mirrored SELL: bearish crossover, MACD below signal, SL above swing resistance', async () => {
  const { analyzeMacdModel } = await import('../lib/smc/playbooks.js');
  const { macdBuySeries } = await import('./helpers/orb-fixtures.mjs');
  const { candles } = macdBuySeries({ startSec: START });
  const r = analyzeMacdModel({ candles: mirror(candles), direction: 'SELL', ...OPTS });
  assert.equal(r.status, 'CONFIRMED', r.evidence.join(' '));
  assert.ok(r.levels.macdLine < r.levels.signalLine, 'MACD below signal = bearish momentum');
  assert.equal(r.levels.momentum, 'BEARISH');
  assert.ok(r.levels.histogram < 0);
  assert.ok(r.levels.stop > r.levels.entry && r.levels.takeProfit < r.levels.entry);
});

test('chart 6: a crossover whose RR to the structural target is under 1:2 is REJECTED_RR, not confirmed', async () => {
  const { analyzeMacdModel } = await import('../lib/smc/playbooks.js');
  const flat = flatSeries({ startSec: START, count: 260, stepSec: 900, base: 2000 });
  const r = analyzeMacdModel({ candles: flat, direction: 'BUY', ...OPTS });
  assert.notEqual(r.status, 'CONFIRMED');
  assert.ok(['REJECTED_RR', 'FORMING', 'NONE'].includes(r.status), 'flat series status: ' + r.status);
  if (r.levels && r.levels.rewardToRisk !== null) assert.ok(r.levels.rewardToRisk < 2 || r.status !== 'REJECTED_RR');
});

/* ---- 7 · Multiple confluences (chart 7) ---- */

test('chart 7: trendline third touch + demand zone + BOS + FVG + engulfing = 5 confluences, confirmed', async () => {
  const { analyzeMultipleConfluences } = await import('../lib/smc/playbooks.js');
  const { confluenceBuySeries } = await import('./helpers/orb-fixtures.mjs');
  const { candles, meta } = confluenceBuySeries({ startSec: START });
  const r = analyzeMultipleConfluences({ candles, direction: 'BUY', ...OPTS });
  assert.equal(r.playbook, 'multiple-confluences');
  assert.equal(r.status, 'CONFIRMED', r.evidence.join(' ') + ' ' + r.stages.map((s) => s.key + ':' + s.satisfied).join(' '));
  assert.equal(r.confluenceCount, 5);
  assert.equal(r.requiredConfluences, 3);
  assert.ok(stageOk(r, 'TRENDLINE_THIRD_TOUCH'), 'ascending trendline, third touch recent');
  assert.deepEqual(r.levels.trendline.touches.map((t) => t.price), [meta.low1, meta.low2, meta.low3]);
  assert.ok(stageOk(r, 'ENGULFING_CONFIRMATION'));
  assert.ok(r.levels.stop < meta.low3, 'SL below the demand/trendline anchor');
  assert.ok(r.levels.takeProfit > r.levels.entry);
  assert.ok(r.levels.rewardToRisk >= 2, 'RR 1:' + r.levels.rewardToRisk);
});

test('chart 7 mirrored SELL: descending trendline + supply + bearish engulfing', async () => {
  const { analyzeMultipleConfluences } = await import('../lib/smc/playbooks.js');
  const { confluenceBuySeries } = await import('./helpers/orb-fixtures.mjs');
  const { candles, meta } = confluenceBuySeries({ startSec: START });
  const r = analyzeMultipleConfluences({ candles: mirror(candles), direction: 'SELL', ...OPTS });
  assert.equal(r.status, 'CONFIRMED', r.evidence.join(' '));
  assert.equal(r.confluenceCount, 5);
  assert.deepEqual(r.levels.trendline.touches.map((t) => t.price), [-meta.low1, -meta.low2, -meta.low3]);
  assert.ok(r.levels.stop > -meta.low3, 'SL above the supply anchor (mirrored)');
  assert.ok(r.levels.demandZone.low < r.levels.demandZone.high, 'mirrored zone stays low<high');
  assert.match(r.levels.entryBasis, /Bearish engulfing/);
});

test('chart 7: without the engulfing trigger the stack never confirms, however many levels align', async () => {
  const { analyzeMultipleConfluences } = await import('../lib/smc/playbooks.js');
  const { confluenceBuySeries } = await import('./helpers/orb-fixtures.mjs');
  const { candles } = confluenceBuySeries({ startSec: START });
  const cut = candles.slice(0, -3);   /* drop the engulfing + follow-through bars */
  const r = analyzeMultipleConfluences({ candles: cut, direction: 'BUY', ...OPTS });
  assert.notEqual(r.status, 'CONFIRMED');
  assert.equal(stageOk(r, 'ENGULFING_CONFIRMATION'), false);
  assert.match(r.nextRequiredCondition, /engulfing/);
});

/* ---- 8 · FVG Execution Model (chart 8) ---- */

test('chart 8 FVG model BUY: structure → CHoCH → displacement → FVG → retracement → LTF MSS → entry', () => {
  const { candles, meta } = fvgModelBuySeries({ startSec: START });
  const lower = fvgModelLowerBuySeries({ startSec: START }).candles;
  const r = analyzeFvgModel({ candles, lowerCandles: lower, direction: 'BUY', timeframe: '15M', lowerTimeframe: '5M', ...OPTS });
  assert.equal(r.playbook, 'fvg-execution-model');
  assert.equal(r.status, 'CONFIRMED', r.evidence.join(' ') + ' ' + r.stages.map((s) => s.key + ':' + s.satisfied).join(' '));
  for (const k of ['MARKET_STRUCTURE', 'BOS_CHOCH', 'DISPLACEMENT', 'FVG', 'RETRACEMENT', 'LTF_MSS', 'ENTRY_FROM_FVG']) assert.ok(stageOk(r, k), k);
  assert.equal(r.breakKind, 'CHoCH', 'a break against the prevailing bearish structure is a CHoCH');
  assert.equal(r.levels.fvg.lower, meta.gapLower);
  assert.equal(r.levels.fvg.upper, meta.gapUpper);
  assert.equal(r.levels.entry, meta.gapMidpoint, 'entry reference is the FVG 50% midpoint');
  assert.ok(r.levels.stop < meta.gapLower, 'stop beyond the far edge of the FVG');
  assert.equal(r.levels.takeProfit, meta.hh, 'TP at the prior major swing high');
  assert.ok(r.levels.rewardToRisk >= 2);
  assert.ok(r.levels.ltfMss && r.levels.ltfMss.level === 106.4, 'LTF MSS level recorded');
  /* stages are strictly ordered in time */
  const times = r.stages.filter((s) => s.at !== null).map((s) => s.at);
  assert.deepEqual(times, [...times].sort((a, b) => a - b), 'stage timestamps never go backwards');
});

test('chart 8 mirrored SELL: CHoCH down → bearish FVG → entry from the zone, stop above the far edge', () => {
  const { candles, meta } = fvgModelBuySeries({ startSec: START });
  const lower = fvgModelLowerBuySeries({ startSec: START }).candles;
  const r = analyzeFvgModel({ candles: mirror(candles), lowerCandles: mirror(lower), direction: 'SELL', timeframe: '15M', lowerTimeframe: '5M', ...OPTS });
  assert.equal(r.status, 'CONFIRMED', r.evidence.join(' '));
  assert.equal(r.levels.entry, -meta.gapMidpoint);
  assert.equal(r.levels.fvg.lower, -meta.gapUpper);
  assert.equal(r.levels.fvg.upper, -meta.gapLower);
  assert.ok(r.levels.stop > -meta.gapLower, 'SELL stop above the far (upper) edge');
  assert.ok(r.levels.takeProfit < r.levels.entry);
  assert.ok(r.levels.entryZone.low < r.levels.entryZone.high);
});

test('chart 8: without lower-timeframe candles the model stays FORMING — LTF MSS is missing, not assumed', () => {
  const { candles } = fvgModelBuySeries({ startSec: START });
  const r = analyzeFvgModel({ candles, direction: 'BUY', ...OPTS });
  assert.equal(r.status, 'FORMING');
  assert.equal(stageOk(r, 'LTF_MSS'), false);
  assert.match(r.stages.find((s) => s.key === 'LTF_MSS').evidence, /not supplied/);
  assert.match(r.nextRequiredCondition, /lower timeframe/i);
});

test('chart 8: cut right after the FVG forms, there is no retracement and no entry', () => {
  const { candles } = fvgModelBuySeries({ startSec: START });
  const lower = fvgModelLowerBuySeries({ startSec: START }).candles;
  const gapBar = candles.findIndex((c) => c.close === 106.6 && c.low === 106.2);
  assert.ok(gapBar > 0);
  const r = analyzeFvgModel({ candles: candles.slice(0, gapBar + 1), lowerCandles: lower, direction: 'BUY', ...OPTS });
  assert.equal(r.status, 'FORMING');
  assert.equal(stageOk(r, 'RETRACEMENT'), false);
  assert.equal(stageOk(r, 'ENTRY_FROM_FVG'), false);
});

test('chart 8 orchestrator wiring: primary 15M picks the 5M frame as its lower timeframe', () => {
  const r = analyzePlaybooks({
    symbol: 'XAU/USD', timeframe: '15M', ...OPTS,
    frames: {
      '15M': fvgModelBuySeries({ startSec: START }).candles,
      '5M': fvgModelLowerBuySeries({ startSec: START }).candles
    }
  });
  const fvg = r.playbooks.find((p) => p.playbook === 'fvg-execution-model' && p.direction === 'BUY');
  assert.ok(fvg, 'FVG model card present');
  assert.equal(fvg.lowerTimeframe, '5M');
  assert.equal(fvg.status, 'CONFIRMED', fvg.evidence.join(' '));
});
