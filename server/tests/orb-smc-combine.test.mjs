import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeCombined, CLASSIFICATIONS, COMBINE_ENGINE_VERSION } from '../lib/orbsmc/combine.js';
import { buildSignalCard, REQUIRED_FIELDS, CARD_VERSION } from '../lib/orbsmc/card.js';
import { analyzeOrb } from '../lib/orb/orb.js';
import { analyzeSmcFlow } from '../lib/smc/engine.js';
import { resolveSessionWindows } from '../lib/orb/sessions.js';
import { SEQUENCE_STATUSES as SMC_SEQUENCE_STATUSES } from '../lib/smc/sequence.js';
import {
  orbSeries, orbFalseBreakoutSeries, orbRetestAcceptedSeries, bullishSweepSeries,
  bearishSweepSeries, combinedOrbSmcSeries, flatSeries, dailySeries
} from './helpers/orb-fixtures.mjs';

/* PART C — combined classification, engine independence, universal card.
 * The two engines are allowed to disagree; the combine layer must say so. */

const DAY = Date.UTC(2026, 9, 14, 0, 0, 0);
const INST = { s: 'EUR/USD', c: 'forex', d: 5 };
const londonOpenSec = () => resolveSessionWindows(INST, DAY).windows.find((w) => w.id === 'london').openSec;

const SEQUENCE_STATUS_SET = new Set(SMC_SEQUENCE_STATUSES);

const run = (o) => analyzeCombined(Object.assign({
  symbol: 'EUR/USD', instrument: INST, granularitySec: 300, durations: [15],
  sessionId: 'london', tickSize: 0.00001, decimals: 5
}, o));

/* -------------------------------------------- 15/16) classification */

test('the classification vocabulary is exactly the eight documented labels', () => {
  assert.deepEqual(CLASSIFICATIONS.slice(), [
    'ORB_BREAKOUT', 'ORB_FAILED_BREAKOUT', 'ORB_RETEST', 'SMC_LIQUIDITY_SWEEP',
    'SMC_DISPLACEMENT', 'SMC_BOS_FVG', 'COMBINED_ORB_SMC', 'NO_CONFIRMED_SETUP'
  ]);
  assert.equal(COMBINE_ENGINE_VERSION, 'orb-smc-combine-v1');
});

test('a clean opening-range breakout is labelled and stays separately identifiable', () => {
  const f = orbSeries({ dayUtcMs: DAY, durationMinutes: 15, breakout: 'UP', confirm: true });
  const r = run({ candles: f.candles, nowSec: f.nextTime, daily: dailySeries({ endSec: londonOpenSec(), count: 260, base: 1.08 }) });
  assert.ok(String(r.classification).startsWith('ORB_'), r.classification);
  assert.equal(typeof r.engines.orb, 'string', 'each engine is tagged with its own version');
  assert.equal(typeof r.engines.smc, 'string');
  /* the ORB-only read survives the combine step unchanged */
  const orbOnly = analyzeOrb({ symbol: 'EUR/USD', instrument: INST, candles: f.candles, granularitySec: 300, durations: [15], sessionId: 'london', nowSec: f.nextTime });
  assert.equal(r.orb.verdict.classification, orbOnly.verdict.classification);
  if (r.classification !== 'COMBINED_ORB_SMC') assert.match(r.reasons.join(' '), /Kept separate from the SMC read|does not independently confirm/);
  assert.equal(r.analysisOnly, true);
  assert.equal(r.executionImplied, false);
});

test('a failed breakout is labelled as a failure, never promoted to a reversal', () => {
  const f = orbFalseBreakoutSeries({ dayUtcMs: DAY, durationMinutes: 15 });
  const r = run({ candles: f.candles, nowSec: f.nextTime, daily: dailySeries({ endSec: londonOpenSec(), count: 260, base: 1.08 }) });
  assert.equal(r.classification, 'ORB_FAILED_BREAKOUT');
  assert.match(r.reasons.join(' '), /breakout_closed_back_inside_range|failed/i);
});

test('a retest that holds is labelled ORB_RETEST with the retest class in the evidence', () => {
  const f = orbRetestAcceptedSeries({ dayUtcMs: DAY, durationMinutes: 15 });
  const r = run({ candles: f.candles, nowSec: f.nextTime, daily: dailySeries({ endSec: londonOpenSec(), count: 260, base: 1.08 }) });
  assert.equal(r.classification, 'ORB_RETEST');
  assert.equal(r.orb.verdict.retest, 'RETEST_ACCEPTED');
});

test('a sequence on a 24/7 product has no opening range, so the SMC label stands alone', () => {
  const f = bullishSweepSeries({ startSec: Math.floor(Date.UTC(2026, 9, 14, 6, 0) / 1000), base: 2000 });
  const r = analyzeCombined({
    symbol: 'BTC/USD', instrument: { s: 'BTC/USD', c: 'crypto', d: 2 }, granularitySec: 300,
    candles: f.candles, durations: [15], nowSec: f.candles[f.candles.length - 1].time,
    tickSize: 0.01, decimals: 2, account: { balance: 10000 }
  });
  assert.equal(r.orb.available, false, 'no session clock is borrowed for a 24/7 market');
  assert.match(r.reasons.join(' '), /ORB engine unavailable: no_session_defined_24_7/);
  assert.equal(r.classification, 'SMC_BOS_FVG');
  assert.equal(r.direction, 'BUY');
  assert.equal(r.agreement, 'SINGLE_ENGINE');
  assert.equal(r.smc.setups.find((x) => x.direction === 'BUY').status, 'BUY_CONFIRMED');
});

test('one move can be both an ORB break and an SMC sequence — COMBINED_ORB_SMC', () => {
  const anchor = londonOpenSec();
  const f = combinedOrbSmcSeries({ anchorSec: anchor, base: 1.08 });
  const r = run({
    candles: f.candles, anchorSec: anchor, nowSec: f.candles[f.candles.length - 1].time,
    daily: dailySeries({ endSec: anchor, count: 260, base: 1.078 })
  });
  assert.equal(r.classification, 'COMBINED_ORB_SMC');
  assert.equal(r.confirmed, true);
  assert.equal(r.direction, 'BUY');
  assert.equal(r.agreement, 'ALIGNED');
  /* both engines stay individually identifiable inside the combined result */
  assert.equal(r.orb.verdict.classification, 'ORB_BREAKOUT');
  assert.equal(r.smc.setups[0].status, 'BUY_CONFIRMED');
  assert.equal(r.support.liquidity, true);
  assert.equal(r.support.displacement, true);
  assert.equal(r.support.bos, true);
  assert.match(r.reasons[0], /supported by an independent SMC sequence/);
});

test('a series with no measurable movement yields NO_CONFIRMED_SETUP, never a guess', () => {
  /* 60 identical candles: a real "the feed is dead flat" case — no ATR, no
     range width, no sweep, no displacement. Nothing may be inferred. */
  const anchor = londonOpenSec();
  const dead = Array.from({ length: 60 }, (_, i) => ({ time: anchor - (60 - i) * 300, open: 1.08, high: 1.08, low: 1.08, close: 1.08, volume: 10 }));
  const r = run({ candles: dead, nowSec: dead[dead.length - 1].time, daily: dailySeries({ endSec: anchor, count: 260, base: 1.08 }) });
  assert.equal(r.classification, 'NO_CONFIRMED_SETUP');
  assert.equal(r.confirmed, false);
  assert.equal(r.direction, null);
  assert.ok(r.reasons.length >= 1, 'a reason is always given');
});

test('an empty candle series is reported as NO_CONFIRMED_SETUP with a stated cause', () => {
  const r = run({ candles: [] });
  assert.equal(r.classification, 'NO_CONFIRMED_SETUP');
  assert.equal(r.confirmed, false);
  assert.equal(r.orb.available, false);
  assert.equal(r.smc.available, false);
  assert.match(r.reasons.join(' '), /ORB engine unavailable/);
  assert.match(r.reasons.join(' '), /SMC engine unavailable/);
});

/* ------------------------------------------- engine independence */

test('the combine layer never rewrites either engine\'s own answer', () => {
  const f = orbSeries({ dayUtcMs: DAY, durationMinutes: 15, breakout: 'UP', confirm: true });
  const candles = f.candles;
  const r = run({ candles, nowSec: f.nextTime, daily: dailySeries({ endSec: londonOpenSec(), count: 260, base: 1.08 }) });
  /* the ORB report inside the combined result is byte-identical to a standalone run */
  const daily = dailySeries({ endSec: londonOpenSec(), count: 260, base: 1.08 });
  const orbOnly = analyzeOrb({ symbol: 'EUR/USD', instrument: INST, candles, granularitySec: 300, durations: [15], sessionId: 'london', nowSec: f.nextTime, daily });
  assert.equal(r.orb.verdict.classification, orbOnly.verdict.classification);
  assert.equal(r.orb.ranges.length, orbOnly.ranges.length);
  assert.equal(r.orb.bias.bias, orbOnly.bias.bias);
  /* the SMC read is published next to it, whatever the label ended up being */
  assert.equal(r.smc.engineVersion, 'smc-flow-v1');
  for (const s of r.smc.setups) assert.ok(SEQUENCE_STATUS_SET.has(s.status), s.status);
  /* and the combined label can only be COMBINED when both engines really agree */
  if (r.classification === 'COMBINED_ORB_SMC') {
    assert.equal(r.agreement, 'ALIGNED');
    assert.equal(r.smc.setups.some((s) => s.direction === r.direction), true);
    assert.equal(r.orb.verdict.direction, r.direction === 'BUY' ? 'BULLISH' : 'BEARISH');
  } else {
    assert.notEqual(r.agreement, 'ALIGNED', 'an aligned pair would have been classified COMBINED');
  }
});

test('a contradiction is reported as CONTRADICTORY, never suppressed', () => {
  const f = orbSeries({ dayUtcMs: DAY, durationMinutes: 15, breakout: 'DOWN', confirm: true });
  const r = run({ candles: f.candles, nowSec: f.nextTime, daily: dailySeries({ endSec: londonOpenSec(), count: 260, base: 1.08 }) });
  if (r.agreement === 'CONTRADICTORY') {
    assert.ok(r.reasons.some((x) => /ENGINES DISAGREE/i.test(x)));
    assert.equal(r.confirmed, false);
    assert.equal(r.classification, 'NO_CONFIRMED_SETUP');
  } else {
    /* no opposing SMC sequence exists on this fixture — assert that honestly */
    assert.ok(['PARTIAL', 'SINGLE_ENGINE', 'ALIGNED'].includes(r.agreement), r.agreement);
    assert.equal(r.smc.setups.filter((x) => x.confirmed).length, 0);
  }
});

test('a daily bias that contradicts the confirmed read is shown, not used to veto it', () => {
  const anchor = londonOpenSec();
  const f = combinedOrbSmcSeries({ anchorSec: anchor, base: 1.08 });
  const r = run({
    candles: f.candles, anchorSec: anchor, nowSec: f.candles[f.candles.length - 1].time,
    daily: dailySeries({ endSec: anchor, count: 260, base: 1.082, driftRate: -0.0012, wiggleRate: 0.0015 })
  });
  if (r.orb.bias && r.orb.bias.bias === 'BEARISH') {
    assert.equal(r.classification, 'COMBINED_ORB_SMC', 'a bearish bias cannot veto a confirmed bullish sequence');
    assert.ok(r.reasons.some((x) => /bias|contradict/i.test(x)));
  }
  assert.equal(r.orb.bias ? r.orb.bias.canOverrideConfirmedEvidence : false, false);
});

/* ---------------------------------------------- 18) universal card */

test('the card carries every mandated field, present or explicitly null', () => {
  const anchor = londonOpenSec();
  const f = combinedOrbSmcSeries({ anchorSec: anchor, base: 1.08 });
  const r = run({ candles: f.candles, anchorSec: anchor, nowSec: f.candles[f.candles.length - 1].time, daily: dailySeries({ endSec: anchor, count: 260, base: 1.078 }) });
  const card = buildSignalCard(r, { nowSec: f.candles[f.candles.length - 1].time, sourceModule: 'Pro Scalper' });
  assert.equal(card.cardVersion, CARD_VERSION);
  for (const field of REQUIRED_FIELDS) assert.ok(field in card, 'mandated field missing from the card: ' + field);
  assert.equal(card.instrument, 'EUR/USD');
  assert.equal(card.direction, 'BUY');
  assert.equal(card.timeframe, '5M');
  assert.equal(card.classification, 'COMBINED_ORB_SMC');
  assert.equal(card.setupId, r.setupId);
  assert.equal(card.liquidityTypeSwept, 'SWING_LOW', 'liquidity type');
  assert.ok(Number.isFinite(card.sweepPrice), 'sweep price');
  assert.equal(typeof card.displacementConfirmed, 'boolean', 'displacement');
  assert.ok(Number.isFinite(card.bosLevel), 'BOS level');
  assert.ok(Number.isFinite(card.fvgLower) && Number.isFinite(card.fvgUpper) && card.fvgUpper > card.fvgLower, 'FVG bounds');
  assert.equal(card.fvgMidpointEntry, Number(((card.fvgUpper + card.fvgLower) / 2).toFixed(5)), 'entry is the 50 % midpoint');
  assert.ok(card.stopLoss < card.fvgMidpointEntry, 'a BUY stop sits below entry');
  assert.ok(card.tp1 > card.fvgMidpointEntry && card.tp2 > card.tp1, 'TP1 then TP2 ascend');
  assert.ok(card.rewardToRisk >= 2, 'the 1:2 floor holds');
  assert.ok(card.confidence >= 0 && card.confidence <= 100, 'confidence');
  assert.ok(card.plannedRiskAmount === null || Number.isFinite(card.plannedRiskAmount));
  assert.ok(card.createdAt.endsWith('Z'), 'creation time');
  assert.ok(card.entryCountdown && typeof card.entryCountdown.label === 'string', 'entry countdown');
  assert.ok(['CONFIRMED', 'ACTIVE_WAITING', 'BUILDING', 'ORB_ONLY', 'EXPIRED', 'INVALIDATED', 'NO_SETUP'].includes(card.validityStatus), card.validityStatus);
  if (card.validityStatus !== 'CONFIRMED') assert.ok(typeof card.invalidationReason === 'string');
  assert.ok(card.missing.every((m) => REQUIRED_FIELDS.includes(m)), 'the missing list only names mandated fields');
  assert.equal(card.orderPlacementEnabled, false);
});

test('the card is a pure function of the combined result: same input, same output', () => {
  const anchor = londonOpenSec();
  const f = combinedOrbSmcSeries({ anchorSec: anchor, base: 1.08 });
  const opts = { symbol: 'EUR/USD', instrument: INST, granularitySec: 300, durations: [15], sessionId: 'london', tickSize: 0.00001, decimals: 5, candles: f.candles, anchorSec: anchor, nowSec: f.candles[f.candles.length - 1].time, daily: dailySeries({ endSec: anchor, count: 260, base: 1.078 }) };
  const a = buildSignalCard(analyzeCombined(opts), { nowSec: opts.nowSec, sourceModule: 'Dashboard' });
  const b = buildSignalCard(analyzeCombined(opts), { nowSec: opts.nowSec, sourceModule: 'Dashboard' });
  assert.deepEqual(a, b);
  assert.equal(a.setupId, b.setupId, 'the setup ID is stable for the same evidence');
});

test('a card with no evidence trail is WAIT/BLOCKED, never a silent trade', () => {
  const anchor = londonOpenSec();
  const f = Array.from({ length: 60 }, (_, i) => ({ time: anchor - (60 - i) * 300, open: 1.08, high: 1.08, low: 1.08, close: 1.08, volume: 10 }));
  const r = run({ candles: f, nowSec: f[f.length - 1].time, daily: dailySeries({ endSec: anchor, count: 260, base: 1.08 }) });
  const card = buildSignalCard(r, { nowSec: f[f.length - 1].time });
  assert.equal(card.classification, 'NO_CONFIRMED_SETUP');
  assert.equal(card.direction, null);
  assert.equal(card.fvgMidpointEntry, null);
  assert.equal(card.stopLoss, null);
  assert.equal(card.tp1, null);
  assert.equal(card.validityStatus, 'NO_SETUP', 'no setup, nothing to arm, no countdown');
  assert.equal(card.entryCountdown, null);
  assert.ok(Array.isArray(card.evidence) && card.evidence.length >= 1, 'the absence of a setup is itself evidenced');
  assert.ok(card.missing.length >= 1, 'and the missing conditions are named');
});

test('every card states that it is research, not an order', () => {
  const anchor = londonOpenSec();
  const f = combinedOrbSmcSeries({ anchorSec: anchor, base: 1.08 });
  const card = buildSignalCard(run({ candles: f.candles, anchorSec: anchor, nowSec: f.candles[f.candles.length - 1].time, daily: dailySeries({ endSec: anchor, count: 260, base: 1.078 }) }), { nowSec: f.candles[f.candles.length - 1].time });
  assert.equal(card.analysisOnly, true);
  assert.equal(card.executionImplied, false);
  assert.match(card.disclaimers[0], /not a trade instruction/i);
  assert.match(card.disclaimers.join(' '), /No order can be placed from this card/i);
  assert.ok(card.evidence.length >= 3);
});

test('a SELL sweep produces a mirrored card with a stop above entry', () => {
  const f = bearishSweepSeries({ startSec: Math.floor(Date.UTC(2026, 9, 14, 6, 0) / 1000), base: 2000 });
  const r = analyzeCombined({ symbol: 'BTC/USD', instrument: { s: 'BTC/USD', c: 'crypto', d: 2 }, granularitySec: 300, candles: f.candles, durations: [15], nowSec: f.candles[f.candles.length - 1].time, tickSize: 0.01, decimals: 2 });
  const card = buildSignalCard(r, { nowSec: f.candles[f.candles.length - 1].time });
  assert.equal(card.direction, 'SELL');
  assert.ok(card.stopLoss > card.fvgMidpointEntry, 'a SELL stop sits above entry');
  assert.ok(card.tp1 < card.fvgMidpointEntry && card.tp2 < card.tp1);
});
