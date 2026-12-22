import test from 'node:test';
import assert from 'node:assert/strict';
import { computeOpeningRange, historicalOpeningRanges, ORB_DURATIONS, inferGranularitySec } from '../lib/orb/range.js';
import { analyzeBreakouts } from '../lib/orb/breakout.js';
import { assessRangeQuality } from '../lib/orb/quality.js';
import { computeDailyBias } from '../lib/orb/bias.js';
import { analyzeOrb } from '../lib/orb/orb.js';
import { atr, emaSeries, rsi, macd } from '../lib/indicators.js';
import { orbSeries, orbFalseBreakoutSeries, orbRetestAcceptedSeries, dailySeries, flatSeries } from './helpers/orb-fixtures.mjs';

/* PART A — Opening Range, Breakout, False Breakout, Retest, Daily Bias and
 * Range Quality. Synthetic fixtures only: the assertions are about the RULES. */

const DAY = Date.UTC(2026, 9, 14, 0, 0, 0);
const ANCHOR = Math.floor(DAY / 1000) + 8 * 3600;

test('the module exposes exactly the 5/15/30/60 minute opening ranges', () => {
  assert.deepEqual([...ORB_DURATIONS], [5, 15, 30, 60]);
});

test('opening range records HIGH, LOW, MIDPOINT, WIDTH, WIDTH %, session timestamp and chart levels', () => {
  const f = orbSeries({ dayUtcMs: DAY, durationMinutes: 15, breakout: 'UP', confirm: true });
  const r = computeOpeningRange({ candles: f.candles, anchorSec: ANCHOR, durationMinutes: 15, nowSec: f.nextTime, decimals: 5 });
  assert.equal(r.valid, true, r.reason);
  assert.equal(r.status, 'COMPLETE');
  assert.equal(r.high, r.chart.orh);
  assert.equal(r.low, r.chart.orl);
  assert.equal(r.midpoint, Math.round((r.low + r.width / 2) * 1e5) / 1e5, 'midpoint is the exact centre of the range');
  assert.equal(r.width, Math.round((r.high - r.low) * 1e5) / 1e5);
  assert.ok(r.widthPct > 0 && r.widthPct < 5, 'width percentage of the reference price');
  assert.equal(r.sessionOpenIso, new Date(ANCHOR * 1000).toISOString(), 'opening session timestamp recorded');
  assert.equal(r.endSec, ANCHOR + 900);
  assert.equal(r.durationMinutes, 15);
  assert.ok(r.bars >= 2 && r.barTimes.length === r.bars);
  assert.ok(Number.isFinite(r.widthAtr), 'width normalised by ATR');
  assert.equal(r.chart.label, 'ORB 15m');
});

test('a 60-minute range is never narrower than the 15-minute range it contains', () => {
  const f = orbSeries({ dayUtcMs: DAY, durationMinutes: 15, breakout: 'NONE' });
  const r15 = computeOpeningRange({ candles: f.candles, anchorSec: ANCHOR, durationMinutes: 15, nowSec: f.candles[0].time });
  const r60 = computeOpeningRange({ candles: f.candles, anchorSec: ANCHOR, durationMinutes: 60, nowSec: ANCHOR + 3600 });
  assert.ok(r60.width + 1e-9 >= r15.width, r15.width + ' vs ' + r60.width);
  assert.ok(r60.high >= r15.high && r60.low <= r15.low);
});

test('a timeframe too coarse for the requested range reports RESOLUTION_INSUFFICIENT instead of inventing bars', () => {
  const f = orbSeries({ dayUtcMs: DAY, durationMinutes: 15, breakout: 'NONE', stepSec: 900 });
  const r = computeOpeningRange({ candles: f.candles, anchorSec: ANCHOR, durationMinutes: 5, granularitySec: 900, nowSec: f.nextTime });
  assert.equal(r.valid, false);
  assert.equal(r.status, 'RESOLUTION_INSUFFICIENT');
  assert.match(r.reason, /cannot build a 5-minute range/);
  assert.equal(r.high, undefined, 'no levels are published for an unusable range');
});

test('an incomplete window is PROVISIONAL, never presented as final', () => {
  const f = orbSeries({ dayUtcMs: DAY, durationMinutes: 15, breakout: 'NONE' });
  const r = computeOpeningRange({ candles: f.candles, anchorSec: ANCHOR, durationMinutes: 15, nowSec: ANCHOR + 400 });
  assert.equal(r.provisional, true);
  assert.equal(r.status, 'PROVISIONAL');
});

test('an unsupported duration is rejected, not rounded to the nearest one', () => {
  const f = orbSeries({ dayUtcMs: DAY, durationMinutes: 15, breakout: 'NONE' });
  const r = computeOpeningRange({ candles: f.candles, anchorSec: ANCHOR, durationMinutes: 20, nowSec: f.nextTime });
  assert.equal(r.valid, false);
  assert.equal(r.reason, 'unsupported_duration');
});

test('inferGranularitySec returns the median bar spacing', () => {
  const f = orbSeries({ dayUtcMs: DAY, durationMinutes: 15, breakout: 'NONE' });
  assert.equal(inferGranularitySec(f.candles), 300);
  assert.equal(inferGranularitySec([]), null);
});

test('historical ranges only use sessions that closed before the one under review', () => {
  const f = orbSeries({ dayUtcMs: DAY, durationMinutes: 15, breakout: 'UP', confirm: true });
  const hist = historicalOpeningRanges({
    candles: f.candles.filter((c) => c.time < ANCHOR),
    durationMinutes: 15, days: 20, anchorsFor: (d) => ANCHOR - d * 86400
  });
  assert.equal(hist.length, 0, 'the fixture has no earlier sessions, so nothing is claimed');

  const withDays = flatSeries({ startSec: ANCHOR - 25 * 86400, count: 25 * 96, stepSec: 900, base: 1.08 });
  const h2 = historicalOpeningRanges({
    candles: withDays.filter((c) => c.time < ANCHOR),
    durationMinutes: 60, days: 20, anchorsFor: (d) => ANCHOR - d * 86400
  });
  assert.ok(h2.length >= 15, 'got ' + h2.length);
  assert.ok(h2.every((x) => x.anchorSec + 60 * 60 <= ANCHOR), 'no future or same-window range enters the comparison');
  assert.ok(h2.every((x) => Number.isFinite(x.endSec)));
});

/* ---------------------------------------------------------- breakouts */

test('a closing breach is a confirmed breakout; a wick-through is not', () => {
  const up = orbSeries({ dayUtcMs: DAY, durationMinutes: 15, breakout: 'UP', confirm: true });
  const range = computeOpeningRange({ candles: up.candles, anchorSec: ANCHOR, durationMinutes: 15, nowSec: up.nextTime });
  const a = analyzeBreakouts({ candles: up.candles, range });
  assert.equal(a.counts.confirmed, 1);
  assert.equal(a.breakouts[0].direction, 'BULLISH');
  assert.equal(a.breakouts[0].confirmed, true);
  assert.ok(a.breakouts[0].distance > 0 && Number.isFinite(a.breakouts[0].distanceAtr));
  assert.ok(Number.isFinite(a.breakouts[0].volume), 'breakout candle volume recorded where the feed has it');
  assert.equal(a.breakouts[0].volumeReliable, true);
  assert.ok(a.breakouts[0].barsFromRangeEnd >= 0);
  assert.ok(/Candle closed above the 15-minute ORH/.test(a.breakouts[0].evidence));

  const wick = orbSeries({ dayUtcMs: DAY, durationMinutes: 15, breakout: 'UP', confirm: false });
  const wRange = computeOpeningRange({ candles: wick.candles, anchorSec: ANCHOR, durationMinutes: 15, nowSec: wick.nextTime });
  const w = analyzeBreakouts({ candles: wick.candles, range: wRange });
  assert.equal(w.counts.confirmed, 0, 'a wick never confirms a breakout');
  assert.equal(w.counts.wickOnly, 1);
  assert.equal(w.wickBreaches[0].confirmedBreakout, false);
  assert.match(w.wickBreaches[0].evidence, /not a breakout/);
});

test('a confirmed breakout that returns inside is labelled a false breakout, not a reversal', () => {
  const f = orbFalseBreakoutSeries({ dayUtcMs: DAY, durationMinutes: 15 });
  const range = computeOpeningRange({ candles: f.candles, anchorSec: ANCHOR, durationMinutes: 15, nowSec: f.nextTime });
  const a = analyzeBreakouts({ candles: f.candles, range });
  assert.equal(a.counts.confirmed, 1);
  assert.ok(a.counts.failed >= 1, 'false breakout recorded');
  const fb = a.falseBreakouts.find((x) => x.kind === 'CONFIRMED_REENTRY');
  assert.ok(fb, 'the confirmed break that came back inside is filed as a false breakout');
  assert.equal(fb.reversalImplied, false, 'a failed breakout is not promoted to a reversal');
  assert.equal(a.reentries.length, 1);
  /* the break returned inside the range: that is a rejected retest, and the
     OPPOSITE boundary was never closed through, so it is not RETEST_FAILED */
  assert.equal(a.retests[0].outcome, 'RETEST_REJECTED');
  assert.equal(a.retests[0].retestValidity, 'INVALID', 'a retest that lost the level is not valid');
  assert.ok(Array.isArray(a.reversalEvidence), 'reversal evidence is reported separately from failures');
  assert.equal(a.counts.reversals, a.reversalEvidence.length);
  assert.ok(a.counts.failed >= a.counts.reversals, 'a failure is not automatically a reversal');
  assert.equal(a.falseBreakouts.find((x) => x.kind === 'CONFIRMED_REENTRY').reversalImplied, false);
});

test('a break that closes through the opposite boundary IS counted as reversal evidence', () => {
  const f = orbSeries({ dayUtcMs: DAY, durationMinutes: 15, breakout: 'UP', confirm: true });
  const range = computeOpeningRange({ candles: f.candles, anchorSec: ANCHOR, durationMinutes: 15, nowSec: f.nextTime });
  const r5 = (v) => Math.round(v * 1e5) / 1e5;
  const candles = f.candles.slice();
  let t2 = candles[candles.length - 1].time + 300;
  let px = candles[candles.length - 1].close;
  const bar = (openMove, closeMove, wu = 0.0001, wd = 0.0001) => {
    const open = r5(px + openMove), close = r5(open + closeMove);
    candles.push({ time: t2, open, high: r5(Math.max(open, close) + wu), low: r5(Math.min(open, close) - wd), close, volume: 300 });
    px = close; t2 += 300;
  };
  bar(0, -(px - range.low) - 0.0006);   /* straight back through ORL */
  const a = analyzeBreakouts({ candles, range });
  assert.equal(a.counts.failed, 1);
  assert.equal(a.counts.reversals, 1, 'the opposite boundary was closed through');
  assert.match(a.reversalEvidence[0].detail, /reversal evidence, recorded separately/);
});

test('RETEST_FAILED is reserved for a break that closes through the opposite boundary', () => {
  const f = orbSeries({ dayUtcMs: DAY, durationMinutes: 15, breakout: 'UP', confirm: true });
  const range = computeOpeningRange({ candles: f.candles, anchorSec: ANCHOR, durationMinutes: 15, nowSec: f.nextTime });
  const r5 = (v) => Math.round(v * 1e5) / 1e5;
  const candles = f.candles.slice();
  let t = candles[candles.length - 1].time + 300;
  let px = candles[candles.length - 1].close;
  /* first a TOUCH that closes back inside (a rejection), then a close through
     ORL — only the second event is a structural failure */
  const up = (openMove, closeMove, wu = 0.0002, wd = 0.0002, vol = 200) => {
    const open = r5(px + openMove), close = r5(open + closeMove);
    candles.push({ time: t, open, high: r5(Math.max(open, close) + wu), low: r5(Math.min(open, close) - wd), close, volume: vol });
    px = close; t += 300;
  };
  up(0, range.high - px - 0.0003, 0.0009, 0.0001);   // wick through ORH, close back inside
  up(0, -(px - range.low) - 0.0005, 0.0001, 0.0001);  // close through ORL
  const a = analyzeBreakouts({ candles, range });
  assert.equal(a.retests[0].outcome, 'RETEST_FAILED', 'structure flipped against the breakout');
  assert.equal(a.retests[0].retestValidity, 'INVALID');
  assert.ok(a.retests[0].failureClose <= range.low);
});

test('a retest that holds the broken boundary is RETEST_ACCEPTED with structure confirmation', () => {
  const f = orbRetestAcceptedSeries({ dayUtcMs: DAY, durationMinutes: 15 });
  const range = computeOpeningRange({ candles: f.candles, anchorSec: ANCHOR, durationMinutes: 15, nowSec: f.nextTime });
  const a = analyzeBreakouts({ candles: f.candles, range });
  const rt = a.retests[0];
  assert.equal(rt.outcome, 'RETEST_ACCEPTED');
  assert.equal(rt.retestValidity, 'VALID');
  assert.equal(rt.originalBreakoutLevel, range.high);
  assert.ok(Number.isFinite(rt.retestPrice) && Number.isFinite(rt.acceptanceClose));
  assert.equal(rt.structuralConfirmation.higherLow, true);
});

test('retest outcomes are one of the four documented classes', () => {
  const allowed = ['RETEST_ACCEPTED', 'RETEST_REJECTED', 'RETEST_FAILED', 'NO_RETEST_OBSERVED'];
  for (const f of [orbSeries({ dayUtcMs: DAY, durationMinutes: 15, breakout: 'UP', confirm: true }),
    orbFalseBreakoutSeries({ dayUtcMs: DAY, durationMinutes: 15 }),
    orbRetestAcceptedSeries({ dayUtcMs: DAY, durationMinutes: 15 })]) {
    const range = computeOpeningRange({ candles: f.candles, anchorSec: ANCHOR, durationMinutes: 15, nowSec: f.nextTime });
    const a = analyzeBreakouts({ candles: f.candles, range });
    for (const r of a.retests) assert.ok(allowed.includes(r.outcome), r.outcome);
  }
});

test('walk-forward: analysis stops at untilIndex and never sees a later candle', () => {
  const f = orbSeries({ dayUtcMs: DAY, durationMinutes: 15, breakout: 'UP', confirm: true });
  const range = computeOpeningRange({ candles: f.candles, anchorSec: ANCHOR, durationMinutes: 15, nowSec: f.nextTime });
  const brkIdx = f.candles.findIndex((c) => c.close > range.high);
  const early = analyzeBreakouts({ candles: f.candles, range, untilIndex: brkIdx - 1 });
  assert.equal(early.counts.confirmed, 0, 'the breakout is invisible before it happens');
  const late = analyzeBreakouts({ candles: f.candles, range, untilIndex: brkIdx });
  assert.equal(late.counts.confirmed, 1);
});

test('the WICK confirmation method produces at least as many breakouts as CLOSE', () => {
  const f = orbSeries({ dayUtcMs: DAY, durationMinutes: 15, breakout: 'UP', confirm: false });
  const range = computeOpeningRange({ candles: f.candles, anchorSec: ANCHOR, durationMinutes: 15, nowSec: f.nextTime });
  const close = analyzeBreakouts({ candles: f.candles, range, config: { confirmMethod: 'CLOSE' } });
  const wick = analyzeBreakouts({ candles: f.candles, range, config: { confirmMethod: 'WICK' } });
  assert.equal(close.confirmMethod, 'CLOSE');
  assert.equal(wick.confirmMethod, 'WICK');
  assert.ok(wick.counts.confirmed >= close.counts.confirmed);
});

/* ---------------------------------------------------------- quality */

test('range quality flags abnormally wide and abnormally narrow ranges', () => {
  const hist = (factor) => Array.from({ length: 12 }, (_, i) => ({ width: 10 * factor, widthPct: 1, widthAtr: 1, volume: 100, anchorSec: ANCHOR - (i + 1) * 86400 }));
  const candles = flatSeries({ startSec: ANCHOR - 90000, count: 300, stepSec: 300, base: 100 });
  const wide = assessRangeQuality({ candles, range: { valid: true, width: 40, widthAtr: 4, volume: 100 }, historical: hist(1), nowSec: candles[candles.length - 1].time });
  assert.equal(wide.classification, 'ABNORMALLY_WIDE');
  assert.ok(wide.flags.some((f) => f.code === 'RANGE_TOO_WIDE'));
  assert.equal(wide.reliable, true, 'a wide range is still a measurable range');
  const narrow = assessRangeQuality({ candles, range: { valid: true, width: 2, widthAtr: 0.2, volume: 100 }, historical: hist(1), nowSec: candles[candles.length - 1].time });
  assert.equal(narrow.classification, 'ABNORMALLY_NARROW');
  assert.ok(narrow.flags.some((f) => f.code === 'RANGE_TOO_NARROW'));
});

test('stale data is reported unreliable rather than analysed anyway', () => {
  const candles = flatSeries({ startSec: ANCHOR - 200000, count: 300, stepSec: 300, base: 100 });
  const q = assessRangeQuality({ candles, range: { valid: true, width: 10 }, historical: [], nowSec: candles[candles.length - 1].time + 4000 });
  assert.equal(q.reliable, false);
  assert.equal(q.reason, 'stale_data');
  assert.ok(q.flags.some((f) => f.code === 'STALE_DATA'));
});

test('a feed without volume says so instead of inventing relative volume', () => {
  const candles = flatSeries({ startSec: ANCHOR - 90000, count: 300, stepSec: 300, base: 100 }).map((c) => ({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close }));
  const q = assessRangeQuality({ candles, range: { valid: true, width: 10, widthAtr: 1 }, historical: [], nowSec: candles[candles.length - 1].time });
  assert.equal(q.relativeVolume, null);
  assert.ok(q.flags.some((f) => f.code === 'VOLUME_UNAVAILABLE'));
});

/* ---------------------------------------------------------- daily bias */

test('daily bias returns BULLISH with reasons on a rising daily series', () => {
  const daily = dailySeries({ endSec: ANCHOR, count: 260, base: 1.08, driftRate: 0.0008, wiggleRate: 0.0012 });
  const b = computeDailyBias({ symbol: 'EUR/USD', daily });
  assert.equal(b.status, 'OK');
  assert.equal(b.bias, 'BULLISH');
  assert.ok(b.reasons.length >= 5);
  assert.ok(b.reasons.every((r) => typeof r.detail === 'string' && r.detail.length > 10));
  assert.ok(b.reasons.some((r) => r.factor === 'daily_trend'));
  assert.ok(b.reasons.some((r) => r.factor === 'daily_rsi'));
  assert.ok(b.reasons.some((r) => r.factor === 'daily_macd'));
  assert.ok(b.reasons.some((r) => r.factor === 'previous_day_levels'));
});

test('a falling daily series reads BEARISH, and a short history withholds the bias', () => {
  const down = dailySeries({ endSec: ANCHOR, count: 260, base: 1.08, driftRate: -0.0008, wiggleRate: 0.0012 });
  assert.equal(computeDailyBias({ symbol: 'EUR/USD', daily: down }).bias, 'BEARISH');
  const short = computeDailyBias({ symbol: 'EUR/USD', daily: down.slice(-10) });
  assert.equal(short.status, 'INSUFFICIENT_EVIDENCE');
  assert.equal(short.bias, 'NEUTRAL', 'no bias is claimed without computable indicators');
  assert.match(short.insufficientReason, /indicator-derived|Fewer than two/i);
  assert.ok(short.unavailable.some((u) => /daily|EMA/i.test(u.factor)));
  /* candle shape + levels + a calendar event alone must never mint a bias */
  const shapeOnly = computeDailyBias({
    symbol: 'EUR/USD', daily: down.slice(-10).map((c) => Object.assign({}, c, { close: c.open, high: c.open + 0.001, low: c.open - 0.001 })),
    newsEvents: [{ time: ANCHOR + 3600, impact: 'HIGH', label: 'CPI', currency: 'USD' }], nowSec: ANCHOR
  });
  assert.equal(shapeOnly.bias, 'NEUTRAL');
  assert.equal(shapeOnly.status, 'INSUFFICIENT_EVIDENCE');
});

test('a bias can never override confirmed market evidence', () => {
  const b = computeDailyBias({ symbol: 'EUR/USD', daily: dailySeries({ endSec: ANCHOR, count: 260, base: 1.08 }) });
  assert.equal(b.canOverrideConfirmedEvidence, false);
  assert.match(b.policy, /never vetoes/i);
  assert.ok(Array.isArray(b.contradictoryEvidence));
});

test('missing calendar data is reported as unknown event risk, not as "no risk"', () => {
  const b2 = computeDailyBias({ symbol: 'EUR/USD', daily: dailySeries({ endSec: ANCHOR, count: 260, base: 1.08 }) });
  assert.ok(b2.unavailable.some((u) => u.factor === 'economic_calendar' && /unknown, not absent/.test(u.detail)));
  const withEvents = computeDailyBias({
    symbol: 'EUR/USD', daily: dailySeries({ endSec: ANCHOR, count: 260, base: 1.08 }),
    newsEvents: [{ time: ANCHOR + 3600, impact: 'HIGH', label: 'CPI', currency: 'USD' }], nowSec: ANCHOR
  });
  const row = withEvents.reasons.find((r) => r.factor === 'economic_calendar');
  assert.ok(row, 'the event is weighed');
  assert.equal(row.value.highImpact, 1);
});

/* ---------------------------------------------------- indicator reuse */

test('the engines reuse the platform indicator service rather than duplicating its maths', async () => {
  const daily = dailySeries({ endSec: ANCHOR, count: 300, base: 1.08, driftRate: 0.0008, wiggleRate: 0.0012 });
  const closes = daily.map((c) => c.close);
  const b = computeDailyBias({ symbol: 'EUR/USD', daily });
  /* the bias must agree exactly with indicators.js for the same inputs */
  assert.equal(b.inputs.emaFast, Number(emaSeries(closes, 50).at(-1).toFixed(5)));
  assert.equal(b.inputs.emaSlow, Number(emaSeries(closes, 200).at(-1).toFixed(5)));
  assert.equal(b.inputs.emaFastPeriod, 50);
  assert.equal(b.inputs.emaSlowPeriod, 200);
  assert.equal(b.inputs.rsi, Number(rsi(closes, 14).toFixed(2)));
  assert.equal(b.inputs.atr, Number(atr(daily, 14).toFixed(5)));
  assert.equal(b.inputs.macdHistogram, Number(macd(closes).histogram.toFixed(5)));
  const src = await import('node:fs').then((fs) => fs.readFileSync(new URL('../lib/orb/bias.js', import.meta.url), 'utf8'));
  assert.match(src, /from '\.\.\/indicators\.js'/);
  assert.doesNotMatch(src, /function (ema|rsi|macd|atr)\s*\(/, 'bias.js must not re-implement an indicator');
  const rangeSrc = await import('node:fs').then((fs) => fs.readFileSync(new URL('../lib/orb/range.js', import.meta.url), 'utf8'));
  assert.doesNotMatch(rangeSrc, /function (ema|rsi|macd|atr)\s*\(/);
});

/* ---------------------------------------------------------- assembly */

test('analyzeOrb reports all four durations and marks the unusable one honestly', () => {
  const f = orbSeries({ dayUtcMs: DAY, durationMinutes: 15, breakout: 'UP', confirm: true });
  const r = analyzeOrb({
    symbol: 'EUR/USD', instrument: { s: 'EUR/USD', c: 'forex', d: 5 }, candles: f.candles,
    daily: dailySeries({ endSec: ANCHOR, count: 260, base: 1.08, driftRate: 0.0008, wiggleRate: 0.004 }),
    durations: [5, 15, 30, 60], sessionId: 'london', nowSec: f.nextTime
  });
  assert.equal(r.available, true);
  assert.deepEqual(r.ranges.map((x) => x.durationMinutes), [5, 15, 30, 60]);
  assert.equal(r.ranges[0].range.status, 'RESOLUTION_INSUFFICIENT');
  assert.equal(r.ranges[1].range.valid, true);
  assert.equal(r.session.anchor.id, 'london');
  assert.match(r.session.dstNote, /Europe\/London/);
  assert.ok(r.evidence.length > 3);
});

test('a 24/7 instrument yields NO_CONFIRMED_SETUP with the reason, never a borrowed session', () => {
  const f = orbSeries({ dayUtcMs: DAY, durationMinutes: 15, breakout: 'UP', confirm: true });
  const r = analyzeOrb({ symbol: 'BTC/USD', instrument: { s: 'BTC/USD', c: 'crypto', d: 2 }, candles: f.candles, durations: [15] });
  assert.equal(r.available, false);
  assert.equal(r.reason, 'no_session_defined_24_7');
  assert.equal(r.verdict.classification, 'NO_CONFIRMED_SETUP');
});

test('insufficient candles produce an unavailable report rather than a thin guess', () => {
  const r = analyzeOrb({ symbol: 'EUR/USD', instrument: { s: 'EUR/USD', c: 'forex' }, candles: [], durations: [15] });
  assert.equal(r.available, false);
  assert.equal(r.reason, 'insufficient_candles');
});
