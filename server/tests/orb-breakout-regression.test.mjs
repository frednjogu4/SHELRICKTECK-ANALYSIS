import test from 'node:test';
import assert from 'node:assert/strict';
import { computeOpeningRange } from '../lib/orb/range.js';
import { analyzeBreakouts, resolveConfirmMethod } from '../lib/orb/breakout.js';
import { assessRangeQuality } from '../lib/orb/quality.js';
import { fibonacciAndLevels } from '../lib/indicators.js';
import { rangeLevels } from '../lib/signalgates.js';
import { orbSeries, orbFalseBreakoutSeries, orbRetestAcceptedSeries, flatSeries } from './helpers/orb-fixtures.mjs';

/* Regression suite for the ORB confirmed-breakout fixes:
 *  - the confirmed gate must use the RESOLVED confirmation method, never the
 *    raw legacy flag (a deep wick under confirmMethod 'WICK' +
 *    closeConfirm:false was silently lost: neither confirmed nor wick breach)
 *  - atrAdjustedStrength must be signed by the resolved direction
 *  - repeated same-direction confirmations are preserved as evidence
 *  - no valid breakout may silently disappear under any config spelling
 * Synthetic fixtures only — these assert RULES, not market behaviour. */

const DAY = Date.UTC(2026, 9, 14, 0, 0, 0);
const ANCHOR = Math.floor(DAY / 1000) + 8 * 3600;
const r5 = (v) => Math.round(v * 1e5) / 1e5;

/** Range + candles for the NONE fixture, ready for hand-built post-range bars. */
function baseRange() {
  const f = orbSeries({ dayUtcMs: DAY, durationMinutes: 15, breakout: 'NONE' });
  const candles = f.candles.slice();
  const range = computeOpeningRange({ candles, anchorSec: ANCHOR, durationMinutes: 15, nowSec: candles.at(-1).time + 300 });
  assert.equal(range.valid, true, range.reason);
  return { candles, range, nextTime: range.endSec };
}
function bar(candles, t, open, high, low, close, volume = 400) {
  candles.push({ time: t, open: r5(open), high: r5(high), low: r5(low), close: r5(close), volume });
}
const analyze = (candles, range, config) => analyzeBreakouts({ candles, range, config, symbol: 'EUR/USD' });

test('1/8. CLOSE: a confirmed bullish close is a BULLISH breakout with method on the record', () => {
  const f = orbSeries({ dayUtcMs: DAY, durationMinutes: 15, breakout: 'UP', confirm: true });
  const range = computeOpeningRange({ candles: f.candles, anchorSec: ANCHOR, durationMinutes: 15, nowSec: f.nextTime });
  const a = analyze(f.candles, range, { confirmMethod: 'CLOSE' });
  assert.equal(a.confirmMethod, 'CLOSE');
  assert.equal(a.counts.confirmed, 1);
  const b = a.breakouts[0];
  assert.equal(b.direction, 'BULLISH');
  assert.equal(b.confirmMethod, 'CLOSE');
  assert.equal(b.symbol, 'EUR/USD');
  assert.ok(b.distance > 0 && b.distanceAtr > 0);
  assert.match(b.evidence, /Candle closed above the 15-minute ORH/);
  assert.ok(b.atrAdjustedStrength > 0, 'bullish body + bullish direction → positive strength');
});

test('9. CLOSE: a confirmed bearish close is a BEARISH breakout', () => {
  const f = orbSeries({ dayUtcMs: DAY, durationMinutes: 15, breakout: 'DOWN', confirm: true });
  const range = computeOpeningRange({ candles: f.candles, anchorSec: ANCHOR, durationMinutes: 15, nowSec: f.nextTime });
  const a = analyze(f.candles, range, { confirmMethod: 'CLOSE' });
  assert.equal(a.counts.confirmed, 1);
  assert.equal(a.breakouts[0].direction, 'BEARISH');
  assert.match(a.breakouts[0].evidence, /Candle closed below the 15-minute ORL/);
});

test('2/5. WICK + legacy closeConfirm:false: a deep bullish wick CONFIRMS (was silently lost)', () => {
  const f = orbSeries({ dayUtcMs: DAY, durationMinutes: 15, breakout: 'UP', confirm: false });
  const range = computeOpeningRange({ candles: f.candles, anchorSec: ANCHOR, durationMinutes: 15, nowSec: f.nextTime });
  const a = analyze(f.candles, range, { confirmMethod: 'WICK', closeConfirm: false });
  assert.equal(a.confirmMethod, 'WICK');
  assert.equal(a.counts.confirmed, 1, 'the deep wick must not vanish');
  assert.equal(a.counts.wickOnly, 0, 'a confirmed wick is not also filed as an unconfirmed breach');
  const b = a.breakouts[0];
  assert.equal(b.direction, 'BULLISH');
  assert.equal(b.confirmMethod, 'WICK');
  assert.match(b.evidence, /traded beyond the 15-minute ORH/);
  assert.match(b.evidence, /wick confirmation/);
  assert.ok(b.distance > 0, 'distance is the wick penetration, not the inside close');
});

test('6. WICK + legacy closeConfirm:false: a deep bearish wick CONFIRMS BEARISH', () => {
  const { candles, range, nextTime } = baseRange();
  const orl = range.low, orh = range.high, mid = (orl + orh) / 2;
  bar(candles, nextTime, mid, mid + 0.0002, orl - 0.0012, orl + 0.0004); // deep low wick, close back inside, high stays inside
  const a = analyze(candles, range, { confirmMethod: 'WICK', closeConfirm: false });
  assert.equal(a.counts.confirmed, 1);
  assert.equal(a.breakouts[0].direction, 'BEARISH');
  assert.match(a.breakouts[0].evidence, /traded beyond the 15-minute ORL/);
});

test('3. legacy spelling only: closeConfirm:false resolves WICK; closeConfirm:true resolves CLOSE', () => {
  assert.equal(resolveConfirmMethod({ closeConfirm: false }), 'WICK');
  assert.equal(resolveConfirmMethod({ closeConfirm: true }), 'CLOSE');
  assert.equal(resolveConfirmMethod({}), 'CLOSE');
  assert.equal(resolveConfirmMethod({ confirmMethod: 'WICK', closeConfirm: true }), 'WICK', 'explicit method wins');
  assert.equal(resolveConfirmMethod({ confirmMethod: 'CLOSE', closeConfirm: false }), 'CLOSE', 'explicit method wins');

  /* …and through analyzeBreakouts, where defaults used to swallow the alias */
  const f = orbSeries({ dayUtcMs: DAY, durationMinutes: 15, breakout: 'UP', confirm: false });
  const range = computeOpeningRange({ candles: f.candles, anchorSec: ANCHOR, durationMinutes: 15, nowSec: f.nextTime });
  const legacy = analyze(f.candles, range, { closeConfirm: false });
  assert.equal(legacy.confirmMethod, 'WICK');
  assert.equal(legacy.counts.confirmed, 1);
  const legacyClose = analyze(f.candles, range, { closeConfirm: true });
  assert.equal(legacyClose.confirmMethod, 'CLOSE');
  assert.equal(legacyClose.counts.confirmed, 0);
  assert.equal(legacyClose.counts.wickOnly, 1);
});

test('4. default configuration is CLOSE: closes confirm, wicks do not', () => {
  const up = orbSeries({ dayUtcMs: DAY, durationMinutes: 15, breakout: 'UP', confirm: true });
  const upRange = computeOpeningRange({ candles: up.candles, anchorSec: ANCHOR, durationMinutes: 15, nowSec: up.nextTime });
  assert.equal(analyze(up.candles, upRange, undefined).counts.confirmed, 1);
  const wick = orbSeries({ dayUtcMs: DAY, durationMinutes: 15, breakout: 'UP', confirm: false });
  const wickRange = computeOpeningRange({ candles: wick.candles, anchorSec: ANCHOR, durationMinutes: 15, nowSec: wick.nextTime });
  const a = analyze(wick.candles, wickRange, undefined);
  assert.equal(a.confirmMethod, 'CLOSE');
  assert.equal(a.counts.confirmed, 0);
  assert.equal(a.counts.wickOnly, 1);
});

test('7. shallow wick: CLOSE files a wick breach only; WICK confirms any penetration', () => {
  const { candles, range, nextTime } = baseRange();
  const orh = range.high, orl = range.low, mid = (orh + orl) / 2;
  bar(candles, nextTime, mid, orh + 0.00001, mid - 0.0002, orh - 0.0002); // high barely past ORH, close inside
  const closeCfg = analyze(candles, range, { confirmMethod: 'CLOSE' });
  assert.equal(closeCfg.counts.confirmed, 0);
  assert.equal(closeCfg.counts.wickOnly, 1);
  const wickCfg = analyze(candles, range, { confirmMethod: 'WICK' });
  assert.equal(wickCfg.counts.confirmed, 1, 'WICK semantics: a trade beyond the boundary counts');
  assert.equal(wickCfg.breakouts[0].direction, 'BULLISH');
});

test('10. repeated bullish confirmations are preserved, linked, and never filed as failures', () => {
  const { candles, range, nextTime } = baseRange();
  const orh = range.high;
  bar(candles, nextTime, orh - 0.0003, orh + 0.0009, orh - 0.0004, orh + 0.0007);        // primary
  bar(candles, nextTime + 300, orh + 0.0007, orh + 0.0016, orh + 0.0005, orh + 0.0014);  // repeat 1
  bar(candles, nextTime + 600, orh + 0.0014, orh + 0.0022, orh + 0.0012, orh + 0.0020);  // repeat 2
  const a = analyze(candles, range, undefined);
  assert.equal(a.counts.confirmed, 1, 'primary contract unchanged');
  assert.equal(a.breakouts.length, 1);
  assert.equal(a.counts.repeated, 2);
  assert.equal(a.repeatedBreakouts.length, 2);
  assert.equal(a.repeatedBreakouts[0].primaryBreakoutId, a.breakouts[0].id);
  assert.equal(a.repeatedBreakouts[0].repeated, true);
  assert.equal(a.repeatedBreakouts[0].direction, 'BULLISH');
  assert.ok(Number.isFinite(a.repeatedBreakouts[0].time));
  assert.equal(a.retests.length, 1, 'retest analysis stays one-per-primary-breakout');
  assert.equal(a.reentries.length, 0, 'repeats are not re-entries');
  assert.ok(!a.falseBreakouts.some((f) => f.breakoutId === a.repeatedBreakouts[0].id), 'repeats are not false breakouts');
  assert.equal(a.currentBias, 'BULLISH');
});

test('11. repeated bearish confirmations are preserved the same way', () => {
  const { candles, range, nextTime } = baseRange();
  const orl = range.low;
  bar(candles, nextTime, orl + 0.0003, orl + 0.0004, orl - 0.0009, orl - 0.0007);
  bar(candles, nextTime + 300, orl - 0.0007, orl - 0.0005, orl - 0.0016, orl - 0.0014);
  const a = analyze(candles, range, undefined);
  assert.equal(a.counts.confirmed, 1);
  assert.equal(a.counts.repeated, 1);
  assert.equal(a.repeatedBreakouts[0].direction, 'BEARISH');
  assert.equal(a.repeatedBreakouts[0].primaryBreakoutId, a.breakouts[0].id);
  assert.equal(a.currentBias, 'BEARISH');
});

test('12. atrAdjustedStrength is signed by the RESOLVED direction (no WICK inversion)', () => {
  /* WICK bearish: deep low wick, but the BODY is bullish (close > open). The
     old aboveClose-based multiplier could invert this; direction-signed must not. */
  const bear = baseRange();
  const orl = bear.range.low, orh = bear.range.high;
  bar(bear.candles, bear.nextTime, orl + 0.0002, orl + 0.0003, orl - 0.0012, orl + 0.00035);
  assert.ok(bear.range.high > orl + 0.0003, 'fixture sanity: high stays inside the range');
  const a = analyze(bear.candles, bear.range, { confirmMethod: 'WICK' });
  assert.equal(a.counts.confirmed, 1);
  const b = a.breakouts[0];
  assert.equal(b.direction, 'BEARISH');
  assert.ok(b.close > b.open, 'fixture sanity: bullish body');
  assert.ok(b.atrAdjustedStrength < 0, 'bearish breakout strength must be negative despite the bullish body: ' + b.atrAdjustedStrength);

  /* WICK bullish with a bearish body: strength keeps the body sign under a +1 multiplier */
  const bull = baseRange();
  bar(bull.candles, bull.nextTime, orh - 0.0002, orh + 0.0012, orh - 0.0005, orh - 0.0004);
  const c = analyze(bull.candles, bull.range, { confirmMethod: 'WICK' });
  assert.equal(c.breakouts[0].direction, 'BULLISH');
  assert.ok(c.breakouts[0].close < c.breakouts[0].open, 'fixture sanity: bearish body');
  assert.ok(c.breakouts[0].atrAdjustedStrength < 0, 'body sign preserved under the bullish multiplier');
});

test('13. pending CLOSE breach (close beyond, inside the margin) resolves as a false breakout, never confirmed', () => {
  const { candles, range, nextTime } = baseRange();
  const orh = range.high, orl = range.low;
  bar(candles, nextTime, orh - 0.0002, orh + 0.00005, orh - 0.0003, orh + 0.00002); // closes a hair beyond ORH
  bar(candles, nextTime + 300, orh + 0.00002, orh + 0.0001, orl + 0.0003, (orh + orl) / 2); // back inside
  const a = analyze(candles, range, { confirmMethod: 'CLOSE' });
  assert.equal(a.counts.confirmed, 0, 'inside the margin is not a confirmation');
  const fb = a.falseBreakouts.find((f) => f.kind === 'CLOSE' && f.side === 'UP');
  assert.ok(fb, 'pending classification preserved: the unresolved breach is tracked and filed on return inside');
  assert.equal(fb.reversalImplied, false);
});

test('14. false-breakout / retest regression under the new gate', () => {
  const f = orbFalseBreakoutSeries({ dayUtcMs: DAY, durationMinutes: 15 });
  const range = computeOpeningRange({ candles: f.candles, anchorSec: ANCHOR, durationMinutes: 15, nowSec: f.nextTime });
  const a = analyze(f.candles, range, undefined);
  assert.equal(a.counts.confirmed, 1);
  const fb = a.falseBreakouts.find((x) => x.kind === 'CONFIRMED_REENTRY');
  assert.ok(fb);
  assert.equal(fb.reversalImplied, false);
  assert.equal(a.retests[0].outcome, 'RETEST_REJECTED');

  const g = orbRetestAcceptedSeries({ dayUtcMs: DAY, durationMinutes: 15 });
  const gRange = computeOpeningRange({ candles: g.candles, anchorSec: ANCHOR, durationMinutes: 15, nowSec: g.nextTime });
  const ga = analyze(g.candles, gRange, undefined);
  assert.equal(ga.retests[0].outcome, 'RETEST_ACCEPTED');
  assert.equal(ga.retests[0].retestValidity, 'VALID');
});

test('no silent loss: every config spelling classifies a deep wick somewhere', () => {
  const matrix = [
    [{}, 'wickOnly'],
    [{ confirmMethod: 'CLOSE' }, 'wickOnly'],
    [{ confirmMethod: 'CLOSE', closeConfirm: false }, 'wickOnly'],
    [{ confirmMethod: 'WICK' }, 'confirmed'],
    [{ confirmMethod: 'WICK', closeConfirm: false }, 'confirmed'],
    [{ confirmMethod: 'WICK', closeConfirm: true }, 'confirmed'],
    [{ closeConfirm: false }, 'confirmed'],
    [{ closeConfirm: true }, 'wickOnly']
  ];
  for (const [cfg, expect] of matrix) {
    const f = orbSeries({ dayUtcMs: DAY, durationMinutes: 15, breakout: 'UP', confirm: false });
    const range = computeOpeningRange({ candles: f.candles, anchorSec: ANCHOR, durationMinutes: 15, nowSec: f.nextTime });
    const a = analyze(f.candles, range, cfg);
    const total = a.counts.confirmed + a.counts.wickOnly;
    assert.ok(total >= 1, JSON.stringify(cfg) + ' lost the deep wick entirely');
    if (expect === 'confirmed') assert.equal(a.counts.confirmed, 1, JSON.stringify(cfg));
    else assert.equal(a.counts.wickOnly, 1, JSON.stringify(cfg));
  }
});

test('fibonacciAndLevels reports pivot ages (freshest possible is the 2-bar fractal lag)', () => {
  const t0 = ANCHOR - 100 * 300;
  const fresh = flatSeries({ startSec: t0, count: 100, stepSec: 300, base: 100 });
  /* a clean swing low three bars before the end: down, spike, two higher lows */
  const tail = fresh.slice();
  tail[97] = { ...tail[97], low: 99.0, close: 99.4 };
  tail[98] = { ...tail[98], open: 99.4, low: 99.5, close: 99.9 };
  tail[99] = { ...tail[99], open: 99.9, low: 99.8, close: 100.1 };
  const fibFresh = fibonacciAndLevels(tail, 60);
  assert.ok(Number.isFinite(fibFresh.lastPivotLowAgeBars), 'age reported');
  assert.ok(fibFresh.lastPivotLowAgeBars >= 2);

  const stale = flatSeries({ startSec: t0, count: 100, stepSec: 300, base: 100 });
  const s = stale.slice();
  s[50] = { ...s[50], low: 98.0, close: 98.8 }; // pivot low mid-slice, then a long flat drift
  for (let i = 51; i < 100; i++) s[i] = { ...s[i], open: 100, high: 100.2, low: 99.8, close: 100.1 };
  const fibStale = fibonacciAndLevels(s, 60);
  assert.ok(fibStale.lastPivotLowAgeBars > 30, 'stale pivot age exposed: ' + fibStale.lastPivotLowAgeBars);
});

test('signal gates: a stale pullback pivot cannot silently set the stop', () => {
  const fib = { swingHigh: 100, swingLow: 90, structure: 'BULLISH_HH_HL' };
  const fresh = rangeLevels({ direction: 'BUY', price: 99, fib: { ...fib, lastPivotLow: 95.5, lastPivotLowAgeBars: 5 }, atr: 1 });
  assert.equal(fresh.stopBasis, 'trend-pullback');
  assert.equal(fresh.pullbackStale, false);
  const stale = rangeLevels({ direction: 'BUY', price: 99, fib: { ...fib, lastPivotLow: 95.5, lastPivotLowAgeBars: 45 }, atr: 1 });
  assert.equal(stale.stopBasis, 'range-extreme', 'stale pivot must fall back to the range stop');
  assert.equal(stale.pullbackStale, true);
  assert.equal(stale.pullbackAgeBars, 45);
  /* legacy fib objects without an age field keep prior behaviour (fixtures) */
  const legacy = rangeLevels({ direction: 'BUY', price: 99, fib: { ...fib, lastPivotLow: 95.5 }, atr: 1 });
  assert.equal(legacy.stopBasis, 'trend-pullback');
  assert.equal(legacy.pullbackAgeBars, null);
});

test('range quality detects gaps against the median spacing, not the last gap', () => {
  const candles = flatSeries({ startSec: ANCHOR - 90000, count: 60, stepSec: 300, base: 100 });
  for (let i = 40; i < candles.length; i++) candles[i].time += 600;      // one 900s gap mid-window
  candles[candles.length - 1].time += 80000;                            // huge final gap (session break)
  const q = assessRangeQuality({ candles, range: { valid: true, width: 10, widthAtr: 1 }, historical: [], nowSec: candles.at(-1).time });
  assert.ok(q.candleGaps >= 1, 'the mid-window gap must be seen despite the huge final gap');
  assert.ok(q.flags.some((f) => f.code === 'CANDLE_GAPS'));
});
