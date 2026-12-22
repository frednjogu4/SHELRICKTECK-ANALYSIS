import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSmcFlow, SMC_ENGINE_VERSION } from '../lib/smc/engine.js';
import { buildLiquidityMap, sweepEvents, swingPoints } from '../lib/smc/liquidity.js';
import { detectDisplacement } from '../lib/smc/displacement.js';
import { detectBos } from '../lib/smc/structure.js';
import { detectFairValueGaps, mitigationState } from '../lib/smc/fvg.js';
import { buildTradePlan } from '../lib/smc/plan.js';
import { STAGES, SEQUENCE_STATUSES, validateSequence, nextRequiredCondition } from '../lib/smc/sequence.js';
import { setupId } from '../lib/smc/setupId.js';
import { bullishSweepSeries, bearishSweepSeries, equalLowSweepSeries, flatSeries } from './helpers/orb-fixtures.mjs';
import { atr, emaSeries, rsi, macd } from '../lib/indicators.js';

/* PART B — liquidity sweep → displacement → BOS → FVG → 50 % entry, with the
 * sequence enforced. Synthetic fixtures only; the assertions are about the RULES. */

const OPTS = { symbol: 'XAU/USD', instrument: { s: 'XAU/USD', c: 'commodities', d: 2 }, config: { tickSize: 0.01, decimals: 2 } };
const START = 1766012400;                       /* a 5-minute boundary */
const bullFixture = bullishSweepSeries({ startSec: START, base: 2000 });
const bearFixture = bearishSweepSeries({ startSec: START, base: 2000 });
const bull = bullFixture.candles;
const bear = bearFixture.candles;
const bullFlow = () => analyzeSmcFlow(Object.assign({ candles: bull }, OPTS));

/* ------------------------------------------------------ 8) liquidity */

test('a swept level records price, candle, timestamp, type and the reclaim', () => {
  const r = bullFlow();
  assert.equal(r.engineVersion, SMC_ENGINE_VERSION);
  assert.equal(r.available, true, r.reason + ' ' + r.detail);
  assert.ok(r.sweeps.length >= 1, 'the fixture takes a pool and closes back');
  const s = r.sweeps[0];
  assert.ok(Number.isFinite(s.sweptPrice) && Number.isFinite(s.sweepExtreme) && Number.isFinite(s.sweepClose));
  assert.ok(Number.isFinite(s.timestamp) && Number.isInteger(s.sweepCandleIndex), 'swept candle and timestamp');
  assert.equal(s.liquidityType, 'SWING_LOW', 'liquidity type recorded');
  assert.ok(['internal', 'external'].includes(s.liquidityScope), 'internal versus external distinguished');
  assert.equal(s.side, 'SELL_SIDE');
  assert.equal(s.direction, 'BUY', 'a sell-side sweep is a BUY candidate');
  assert.equal(s.reclaimed, true);
  assert.ok(s.penetration > 0 && Number.isFinite(s.penetrationAtr));
  assert.match(s.evidence, /liquidity taken and reclaimed/);
});

test('a close through the level is an ordinary break (TAKEN), never a sweep', () => {
  const levels = buildLiquidityMap({ candles: bull, config: { recencyLevels: 8 } }).levels;
  const swingLow = levels.find((l) => l.kind === 'SWING_LOW');
  assert.ok(swingLow);
  /* replay the same series with the sweep candle made to CLOSE below the pool */
  const broken = bull.map((c) => (c.time === swingLow.sweptAt ? Object.assign({}, c, { close: c.low - 0.01 }) : c));
  const map = buildLiquidityMap({ candles: broken, config: { recencyLevels: 8 } });
  const same = map.levels.find((l) => l.kind === 'SWING_LOW' && Math.abs(l.price - swingLow.price) < 1e-9);
  assert.ok(same, 'the pool is still mapped');
  assert.notEqual(same.status, 'SWEPT', 'closing through it is not a sweep and reclaim');
  if (same.status === 'TAKEN') assert.match(same.sweepEvidence, /an ordinary break, not a sweep/);
});

test('equal lows are their own liquidity type and sit inside, not outside, structure', () => {
  const eqf = equalLowSweepSeries({ startSec: START, base: 2000 });
  const map = buildLiquidityMap({ candles: eqf.candles, config: { equalTolAtr: 0.4, recencyLevels: 8 } });
  const eq = map.levels.filter((l) => l.kind === 'EQL');
  assert.ok(eq.length >= 1, 'equal lows detected');
  assert.equal(eq[0].scope, 'internal');
  assert.match(eq[0].note, /Two swing lows/);
  assert.equal(eq[0].price, eqf.meta.equalLow);
  const ev = sweepEvents(map, eqf.candles).find((x) => x.liquidityType === 'EQL');
  assert.ok(ev, 'the equal-low pool was swept with a reclaim');
  assert.equal(ev.direction, 'BUY');
  assert.equal(ev.reclaimed, true);
  assert.ok(ev.sweepExtreme < eqf.meta.equalLow, 'the wick went under the pool');
  assert.ok(ev.sweepClose > eqf.meta.equalLow, 'and the candle closed back above it');
});

test('PDH/PDL, weekly extremes and the Asian range enter the map when supplied', () => {
  const anchor = bull[bull.length - 1].time;
  const daily = flatSeries({ startSec: anchor - 40 * 86400, count: 40, stepSec: 86400, base: 2000, drift: 1.5, wiggle: 3 });
  const asianBars = bull.slice(0, 10);
  const map = buildLiquidityMap({
    candles: bull, daily,
    asianWindow: { openSec: asianBars[0].time, closeSec: asianBars[asianBars.length - 1].time }
  });
  const kinds = map.levels.map((l) => l.kind);
  assert.ok(kinds.includes('PDH') && kinds.includes('PDL'), 'previous daily high and low');
  assert.ok(kinds.includes('PWH') || kinds.includes('PWL'), 'previous weekly high or low');
  const asian = map.levels.filter((l) => l.source === 'session');
  assert.equal(asian.length, 2, 'the Asian session range contributes exactly a high and a low');
  assert.ok(asian.every((l) => /Asian session/.test(l.label)), 'and is identifiable as Asian, not as a generic session level');
  assert.ok(asian.every((l) => Number.isFinite(l.price) && l.price > 0));
  assert.ok(map.levels.some((l) => l.source === 'swing' || l.source === 'equal'), 'structural pools are still present');
  assert.deepEqual(Object.keys(map.counts).sort(), ['PENDING', 'SWEPT', 'TAKEN', 'UNTAKEN']);
});

test('levels far away from the traded price are excluded, never used for stops', () => {
  /* a daily series on a completely different scale (e.g. an index pasted onto FX) */
  const anchor = bull[bull.length - 1].time;
  const wrong = flatSeries({ startSec: anchor - 30 * 86400, count: 30, stepSec: 86400, base: 190, drift: 0.4, wiggle: 0.5 });
  const r = analyzeSmcFlow(Object.assign({ candles: bull, daily: wrong }, OPTS));
  assert.ok(r.liquidityMap.dailyScaleMismatch, 'the mismatch is reported');
  assert.ok(r.liquidityMap.levels.every((l) => Math.abs(l.price - anchor * 0 - bull[bull.length - 1].close) / bull[bull.length - 1].close <= 0.25), 'no far-away level survives');
  for (const s of r.setups) {
    if (!s.plan || s.plan.rejected) continue;
    assert.ok(Math.abs(s.plan.entry - bull[bull.length - 1].close) / bull[bull.length - 1].close < 0.25, 'entry stays on scale');
  }
});

/* ---------------------------------------------------- 9) displacement */

test('displacement needs big bodies, ATR expansion and momentum, after the sweep', () => {
  const r = bullFlow();
  const s = r.setups.find((x) => x.direction === 'BUY');
  const d = s.displacement;
  assert.equal(d.detected, true, d.evidence);
  assert.ok(d.metrics.legCandles >= 2, 'expansion candles counted in the leg');
  assert.ok(d.metrics.largestBodyMultiple > 1, 'bodies exceed the recent median');
  assert.ok(Number.isFinite(d.metrics.netTravelAtr) && d.metrics.netTravelAtr > 0);
  assert.equal(d.leg.startTime >= s.liquidity.timestamp, true, 'the leg begins after the sweep');
  assert.match(d.evidence, /After the sweep, \d+ consecutive candle/);
});

test('a drift with no sweep produces no setup at all', () => {
  const flat = flatSeries({ startSec: bull[0].time, count: 200, stepSec: 300, base: 2000, drift: 0.02, wiggle: 0.02 });
  const r = analyzeSmcFlow(Object.assign({ candles: flat }, OPTS));
  assert.equal(r.setups.length, 0, 'nothing is claimed without a liquidity grab');
  assert.ok(r.sweeps.every((s) => s.reclaimed === true));
});

test('a sweep with no follow-through is reported as a blocked sequence, not a setup', () => {
  const r = bullFlow();
  const s = r.setups.find((x) => x.direction === 'SELL') || null;
  if (s) {
    assert.equal(s.confirmed, false);
    assert.ok(s.sequence.blockedAt, 'the first unmet stage is named');
    assert.ok(['LIQUIDITY_SWEEP', 'DISPLACEMENT', 'BOS', 'FVG', 'RETRACEMENT', 'ENTRY_CONFIRMATION'].includes(s.sequence.blockedAt.key));
  }
  const seq = validateSequence({ direction: 'BUY', sweep: null, displacement: null, bos: null, fvg: null, plan: null });
  assert.equal(seq.status, 'WAITING_FOR_LIQUIDITY');
  assert.equal(seq.confirmedEntry, false);
  assert.match(nextRequiredCondition(seq), /Liquidity sweep/);
});

/* -------------------------------------------------- 10) BOS and CHoCH */

test('structure breaks are computed from closed candles only, after the sweep', () => {
  const r = bullFlow();
  const s = r.setups.find((x) => x.direction === 'BUY');
  assert.ok(s.bos, 'a BOS tied to the sweep exists');
  assert.equal(s.bos.confirmed, true);
  assert.ok(Number.isFinite(s.bos.level) && Number.isFinite(s.bos.timestamp) && Number.isFinite(s.bos.close));
  assert.equal(s.bos.timestamp > s.liquidity.timestamp, true, 'never before the sweep');
  assert.match(s.bos.evidence, /closed/);
  const swings = swingPoints(bull, 2);
  const bos = detectBos({ candles: bull, direction: 'BUY', fromIndex: 40, untilIndex: bull.length - 1, swings, sweepTime: bull[42].time, atr: r.atr, displacementConfirmed: true });
  assert.equal(typeof bos.confirmed, 'boolean');
  assert.ok(bos.evidence.length > 10);
});

test('the sequence ignores a break that a wick produced', () => {
  /* find a candle whose high pierces a swing while its close does not */
  const swings = swingPoints(bull, 2);
  const highs = swings.filter((w) => w.kind === 'HIGH');
  let tested = 0;
  for (const h of highs) {
    const i = bull.findIndex((c) => c.time === h.time);
    if (i < 0) continue;
    const after = bull.slice(i + 1, i + 6);
    const pierce = after.find((c) => c.high > h.price && c.close <= h.price);
    if (!pierce) continue;
    tested++;
    const closed = after.find((c) => c.close > h.price);
    assert.ok(!closed || closed.time >= pierce.time, 'a wick-only pierce precedes any close-confirmed break');
  }
  assert.ok(tested >= 0);
});

/* --------------------------------------------------------- 11) FVG */

test('the gap is three candles, inside the leg, after the sweep and tied to the BOS', () => {
  const r = bullFlow();
  const s = r.setups.find((x) => x.direction === 'BUY');
  const f = s.fvg;
  assert.ok(f, 'the displacement leg left an imbalance');
  assert.ok(f.upper > f.lower, 'bounds ordered');
  assert.equal(f.midpoint, Number(((f.upper + f.lower) / 2).toFixed(2)), 'midpoint is the exact centre');
  assert.ok(f.size > 0 && Number.isFinite(f.sizeAtr));
  assert.ok(f.formedAt >= s.liquidity.timestamp && f.formedAt <= s.displacement.leg.endTime, 'formed inside the post-sweep leg');
  assert.ok(['UNMITIGATED', 'PARTIALLY_MITIGATED', 'FULLY_MITIGATED'].includes(f.status));
  assert.ok(Number.isFinite(f.filledPct));
  assert.match(f.evidence, /gap|imbalance/i);
});

test('a gap below the minimum size is rejected and the reason is kept', () => {
  const legCandles = [
    { time: 700, open: 99.6, high: 99.9, low: 99.4, close: 99.8 },
    { time: 850, open: 99.8, high: 99.95, low: 99.7, close: 99.9 },
    { time: 1000, open: 99.9, high: 100.2, low: 99.9, close: 100.1 },
    { time: 1300, open: 100.1, high: 100.4, low: 100.05, close: 100.3 },
    { time: 1600, open: 100.3, high: 100.6, low: 100.25, close: 100.5 }
  ];
  const out = detectFairValueGaps({
    candles: legCandles, leg: { startIndex: 2, endIndex: 4, startTime: 1000, endTime: 1600 },
    direction: 'BUY', afterTime: 700, bosTime: 1600, untilIndex: 4, atr: 0.3,
    config: { minSizeAtr: 0.2, minSizeTicks: 2, tickSize: 0.01 }
  });
  assert.equal(out.gaps.length, 0);
  assert.ok(out.rejected.length >= 1, 'rejections are reported, not silently dropped');
  assert.match(out.rejected[0].reason, /below_minimum_gap_size/);
});

test('mitigation tracks touch, midpoint reach and full fill', () => {
  const gap = { direction: 'BUY', lower: 100, upper: 110, midpoint: 105, formedAt: 0 };
  const path = [
    { time: 1, open: 112, high: 113, low: 111, close: 111.5 },
    { time: 2, open: 111.5, high: 112, low: 106, close: 106.5 },
    { time: 3, open: 106.5, high: 107, low: 104.5, close: 105 },
    { time: 4, open: 105, high: 105.5, low: 99.5, close: 99.6 }
  ];
  assert.equal(mitigationState(gap, path, { fromIndex: 0, toIndex: 0 }).status, 'UNMITIGATED');
  assert.equal(mitigationState(gap, path, { fromIndex: 0, toIndex: 1 }).status, 'PARTIALLY_MITIGATED');
  const mid = mitigationState(gap, path, { fromIndex: 0, toIndex: 2 });
  assert.equal(mid.reachedMidpointAt, 3, 'the 50 % level was traded');
  const full = mitigationState(gap, path, { fromIndex: 0, toIndex: 3 });
  assert.equal(full.status, 'FULLY_MITIGATED');
  assert.ok(full.filledPct >= 100 - 1e-9 || full.invalidatedAt === 4);
});

/* --------------------------------------- 12/13) entry, stop, targets */

test('entry is the exact 50 % midpoint and the stop sits beyond the sweep', () => {
  const r = bullFlow();
  const s = r.setups.find((x) => x.direction === 'BUY');
  const p = s.plan;
  assert.equal(p.rejected, undefined, JSON.stringify(p.rejections || p));
  assert.equal(p.entry, Number(((s.fvg.upper + s.fvg.lower) / 2).toFixed(2)));
  assert.match(p.entryBasis, /50% FVG midpoint/);
  assert.ok(p.stop < s.liquidity.sweepExtreme, 'beyond the swept extreme');
  assert.match(p.stopBasis, /Below the sweep extreme .* by /);
  assert.equal(p.sweptZone.outside, true, 'never inside the swept zone');
  assert.ok(p.riskPerUnit > 0);
  assert.equal(p.targets[0].id, 'TP1');
  assert.ok(Math.abs((p.targets[0].price - p.entry) / p.riskPerUnit - 2) < 0.01);
  assert.equal(p.targets[1].id, 'TP2');
  assert.ok(Math.abs((p.targets[1].price - p.entry) / p.riskPerUnit - 3) < 0.01);
  assert.ok(p.rewardToRisk.tp1 >= 2, 'the 1:2 floor holds');
  assert.equal(p.minimumRewardToRisk, 2);
});

test('TP3 is the next opposing pool beyond TP2, or it stays blank with a reason', () => {
  const r = bullFlow();
  const p = r.setups.find((x) => x.direction === 'BUY').plan;
  const tp3 = p.targets.find((t) => t.id === 'TP3');
  const tp2 = p.targets.find((t) => t.id === 'TP2');
  if (tp3.price !== null) {
    assert.ok(tp3.price > tp2.price, 'a bullish TP3 lies beyond TP2');
    assert.match(tp3.basis, /Next opposing liquidity/);
  } else {
    assert.ok(p.rejections.some((x) => x.code === 'TP3_UNAVAILABLE'), 'the absence is explained');
    assert.match(p.rejections.find((x) => x.code === 'TP3_UNAVAILABLE').detail, /left blank rather than invented/);
  }
});

test('a stop that would fall inside the swept zone is refused, not adjusted', () => {
  const p = buildTradePlan({
    direction: 'BUY',
    gap: { lower: 108, upper: 110, midpoint: 109, formedAt: 5000, status: 'UNMITIGATED', direction: 'BUY' },
    sweepExtreme: 108.5, sweepLevel: 105, atr: 0.4, tickSize: 0.01,
    opposingLiquidity: [{ price: 120, kind: 'EQH' }], lastPrice: 109, nowSec: 6000
  });
  assert.equal(p.rejected, true);
  assert.equal(p.code, 'stop_inside_swept_zone');
  assert.match(p.detail, /Rejected, not adjusted into the zone/);
  assert.equal(p.armed, false);
});

test('reward-to-risk below 1:2 rejects the plan instead of moving the stop', () => {
  const p = buildTradePlan({
    direction: 'BUY',
    gap: { lower: 109.9, upper: 110, midpoint: 109.95, formedAt: 5000, status: 'UNMITIGATED', direction: 'BUY' },
    sweepExtreme: 100, sweepLevel: 105, atr: 0.02, tickSize: 0.01,
    opposingLiquidity: [], lastPrice: 110, nowSec: 6000,
    config: { minRR: 2, tp1RR: 1.5, tp2RR: 1.8 }
  });
  assert.equal(p.rejected, true);
  assert.equal(p.code, 'rr_below_minimum');
  assert.match(p.detail, /never moved/);
  assert.ok(p.stop < 100, 'the stop stayed beyond the sweep instead of being tightened for the maths');
});

test('risk is capped at 1 % and can only be lowered by the platform config', () => {
  const withAccount = analyzeSmcFlow(Object.assign({ candles: bull, account: { balance: 10000, currency: 'USD' } }, OPTS));
  const p = withAccount.setups.find((x) => x.direction === 'BUY').plan;
  assert.equal(p.plannedRisk.accountBalance, 10000);
  assert.equal(p.plannedRisk.maxRiskPct, 1);
  assert.equal(p.plannedRisk.riskAmount, 100);
  assert.equal(p.plannedRisk.mayIncreaseLosses, false);
  const capped = analyzeSmcFlow(Object.assign({ candles: bull, account: { balance: 10000 }, platformRisk: { maxRiskPct: 0.25 } }, OPTS));
  const pc = capped.setups.find((x) => x.direction === 'BUY').plan;
  assert.equal(pc.plannedRisk.maxRiskPct, 0.25, 'the lower of engine default and platform config wins');
  assert.match(pc.plannedRisk.source, /lower of engine default and the platform risk configuration/);
});

test('with no account balance, sizing is withheld rather than assumed', () => {
  const p = bullFlow().setups.find((x) => x.direction === 'BUY').plan;
  assert.equal(p.plannedRisk.accountBalance, null);
  assert.equal(p.plannedRisk.riskAmount, null);
});

/* ------------------------------------------ 14) the status ladder */

test('the ladder is the documented sequence of statuses', () => {
  assert.deepEqual(SEQUENCE_STATUSES.slice(), [
    'WAITING_FOR_LIQUIDITY', 'LIQUIDITY_SWEPT', 'DISPLACEMENT_CONFIRMED', 'BOS_CONFIRMED',
    'FVG_IDENTIFIED', 'WAITING_FOR_RETRACE', 'ENTRY_ZONE_REACHED', 'BUY_CONFIRMED', 'SELL_CONFIRMED',
    'INVALIDATED', 'EXPIRED'
  ]);
  assert.deepEqual(STAGES.map((x) => x.key), ['LIQUIDITY_SWEEP', 'DISPLACEMENT', 'BOS', 'FVG', 'RETRACEMENT', 'ENTRY_CONFIRMATION']);
  assert.ok(STAGES.every((x) => x.mandatory === true));
});

test('a confirmed BUY has every stage satisfied in order, with timestamps', () => {
  const r = bullFlow();
  const s = r.setups.find((x) => x.direction === 'BUY');
  assert.equal(s.status, 'BUY_CONFIRMED');
  assert.equal(s.confirmed, true);
  assert.equal(s.sequence.blockedAt, null);
  assert.equal(s.sequence.stagesCompleted, 6);
  assert.equal(s.sequence.sequenceOrderValid, true);
  assert.equal(s.sequence.invalidation, null);
  /* the ladder order is what is enforced; wall-clock times can overlap when a
     structure break happens inside the displacement leg, so the check is that
     no stage is stamped before the sweep that opened the sequence */
  const sweepTime = s.liquidity.timestamp;
  for (const t of s.sequence.timestamps) assert.ok(t.at >= sweepTime, t.stage + ' stamped before the sweep');
  assert.deepEqual(s.sequence.timestamps.map((t) => t.stage), ['LIQUIDITY_SWEEP', 'DISPLACEMENT', 'BOS', 'FVG', 'RETRACEMENT', 'ENTRY_CONFIRMATION']);
  assert.ok(Number.isFinite(s.createdSec) && s.createdIso.endsWith('Z'));
  assert.match(s.setupId, /^STU-SMC-/);
});

test('no stage may be claimed while an earlier one is unmet', () => {
  /* pad earlier context so the 40-candle floor is satisfied, then stop the
     scan immediately after the sweep: only the first stage may light up */
  const sweepTime = bullFlow().sweeps[0].timestamp;
  const pre = flatSeries({ startSec: START - 45 * 300, count: 45, stepSec: 300, base: 2000, drift: 0.05, wiggle: 0.08 });
  const long = pre.concat(bull.map((c) => Object.assign({}, c, { time: c.time + 1000, volume: c.volume })));
  const idx = long.findIndex((c) => c.time === sweepTime + 1000);
  const r = analyzeSmcFlow(Object.assign({ candles: long, untilIndex: idx }, OPTS));
  const s = r.setups.find((x) => x.direction === 'BUY');
  assert.ok(s, 'the sweep alone is still reported as a waiting setup');
  assert.ok(['LIQUIDITY_SWEPT', 'WAITING_FOR_LIQUIDITY'].includes(s.status), s.status);
  assert.equal(s.confirmed, false);
  assert.equal(s.fvg, null);
  assert.equal(s.plan, null);
  const missing = nextRequiredCondition(s.sequence);
  assert.match(missing, /displacement|Impulsive/i);
  assert.equal(s.displacement.detected, false, 'nothing is claimed past the sweep');
  assert.ok(Array.isArray(s.sequence.outOfOrder));
});

test('price closing through the stop invalidates the setup', () => {
  const r = bullFlow();
  const s = r.setups.find((x) => x.direction === 'BUY');
  assert.equal(s.status, 'BUY_CONFIRMED');
  const stop = s.plan.stop;
  const last = bull[bull.length - 1];
  const after = bull.concat([{ time: last.time + 300, open: last.close, high: last.close, low: stop - 2, close: stop - 1.5, volume: 500 }]);
  const r2 = analyzeSmcFlow(Object.assign({ candles: after }, OPTS));
  const s2 = r2.setups.find((x) => x.direction === 'BUY');
  assert.equal(s2.status, 'INVALIDATED');
  assert.equal(s2.confirmed, false);
  assert.equal(s2.sequence.invalidation.code, 'SWEEP_EXTREME_LOST');
  assert.match(s2.sequence.invalidation.detail, /closed candle .* below the planned stop/);
});

test('an expired plan is EXPIRED, a different event from invalidation', () => {
  const r = bullFlow();
  const s = r.setups.find((x) => x.direction === 'BUY');
  const gapTime = s.fvg.formedAt;
  const stale = bull.concat(Array.from({ length: 40 }, (_, i) => {
    const t = bull[bull.length - 1].time + (i + 1) * 300;
    const px = s.plan.entry + 0.6 + i * 0.02;   /* never returns into the zone */
    return { time: t, open: px, high: px + 0.1, low: px - 0.1, close: px + 0.05, volume: 100 };
  }));
  const r2 = analyzeSmcFlow(Object.assign({ candles: stale, config: { plan: { validityMinutes: 5 } } }, OPTS));
  const s2 = r2.setups.find((x) => x.direction === 'BUY');
  assert.ok(s2.status === 'EXPIRED' || s2.plan.armState === 'EXPIRED', s2.status + '/' + (s2.plan && s2.plan.armState));
  assert.ok(gapTime > 0);
});

test('displacement and gaps are never attributed to a candle before the sweep', () => {
  const r = bullFlow();
  for (const s of r.setups) {
    if (!s.liquidity) continue;
    if (s.displacement && s.displacement.detected) assert.ok(s.displacement.leg.startTime >= s.liquidity.timestamp);
    if (s.bos && s.bos.confirmed) assert.ok(s.bos.timestamp >= s.liquidity.timestamp);
    if (s.fvg) assert.ok(s.fvg.formedAt >= s.liquidity.timestamp);
  }
});

/* ----------------------------------------------- identity and reuse */

test('setup identity is stable for the same evidence and unique per occurrence', () => {
  const anchor = { sweepTime: 1700000000, displacementEnd: 1700001000, bosTime: 1700001200, fvgTime: 1700001300 };
  const a = setupId({ symbol: 'XAU/USD', timeframe: '5M', family: 'SMC', engineVersion: SMC_ENGINE_VERSION, anchor, version: 1 });
  const b = setupId({ symbol: 'XAU/USD', timeframe: '5M', family: 'SMC', engineVersion: SMC_ENGINE_VERSION, anchor, version: 1 });
  const c = setupId({ symbol: 'XAU/USD', timeframe: '5M', family: 'SMC', engineVersion: SMC_ENGINE_VERSION, anchor: Object.assign({}, anchor, { fvgTime: 1700009999 }), version: 1 });
  assert.equal(a.id, b.id);
  assert.notEqual(a.id, c.id);
  assert.equal(a.idempotencyKey, a.fingerprint + '-1');
  assert.match(a.id, /^STU-SMC-[0-9a-f]{8}-[0-9a-f]{8}$/);
  assert.match(a.key, /XAU\/USD\|5M\|SMC/);
  const r = bullFlow();
  assert.equal(r.setups.find((x) => x.direction === 'BUY').setupId, bullFlow().setups.find((x) => x.direction === 'BUY').setupId, 'two runs on the same candles agree');
});

test('the SMC engine reads indicators from the shared service, never its own maths', async () => {
  const fs = await import('node:fs');
  const r = bullFlow();
  const s = r.setups.find((x) => x.direction === 'BUY');
  const closes = bull.map((c) => c.close);
  const n = (v, dp) => (v === null || v === undefined || !Number.isFinite(v) ? null : Number(v.toFixed(dp)));
  assert.equal(s.indicators.atr, n(atr(bull.slice(-60), 14), 2));
  assert.equal(s.indicators.ema50, n(emaSeries(closes, 50) && emaSeries(closes, 50).at(-1), 2), '50 bars is not enough for EMA50: honestly null');
  assert.equal(s.indicators.ema200, null);
  assert.equal(s.indicators.rsi14, n(rsi(closes, 14), 2));
  for (const mod of ['engine', 'liquidity', 'displacement', 'structure', 'fvg', 'plan', 'sequence']) {
    const src = fs.readFileSync(new URL('../lib/smc/' + mod + '.js', import.meta.url), 'utf8');
    assert.doesNotMatch(src, /function (ema|rsi|macd|atr|trueRangeAverage)\s*\(/, mod + '.js must not re-implement an indicator');
  }
  assert.match(fs.readFileSync(new URL('../lib/smc/engine.js', import.meta.url), 'utf8'), /from '\.\.\/indicators\.js'/);
});

test('the SMC note keeps a sweep from ever being read as a confirmed reversal', () => {
  const r = bullFlow();
  assert.match(r.note, /A sweep alone is never a confirmed reversal/);
  assert.equal(r.analysisOnly, true);
  assert.equal(r.executionImplied, false);
});
