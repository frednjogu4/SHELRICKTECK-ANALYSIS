/**
 * MEGA PRO trend engine (lib/trendcore.js + lib/trendengine.js shaping).
 * Deterministic synthetic series only — generated closes, never market data.
 * The BUY/SELL scenarios were tuned once (130-bar decline then 150-bar advance,
 * +0.9/+0.9/−0.55 step pattern): EMA21×EMA50 crosses UP at index 158 and the
 * first fully-confirmed BUY closes at index 159 (strength 95). An independent
 * EMA re-implementation below locates the cross without touching the code
 * under test, so the index assertions are not self-referential.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TREND_DEFAULT_CONFIG, validateTrendConfig, evaluateTrendDecision,
  crossoverMarks, movingAverageSeries, sessionContext, volumeContext,
} from '../lib/trendcore.js';
import { evaluateTrendSignal, TREND_TIMEFRAMES } from '../lib/trendengine.js';
import { atr as canonicalAtr } from '../lib/indicators.js';

const T0 = 1704067200; // 2024-01-01T00:00:00Z, M15-aligned
function buildCloses(downBars = 130, upBars = 150, base = 200) {
  const out = [base]; let v = base;
  for (let i = 0; i < downBars; i++) { v += (i % 3 === 2 ? 0.55 : -0.9); out.push(v); }
  for (let i = 0; i < upBars; i++) { v += (i % 3 === 2 ? -0.55 : 0.9); out.push(v); }
  return out;
}
function toCandles(closes, step = 900, t0 = T0, withVolume = false) {
  return closes.map((c, i) => {
    const o = i ? closes[i - 1] : c;
    const row = { time: t0 + i * step, open: o, high: Math.max(o, c) + 0.35, low: Math.min(o, c) - 0.35, close: c };
    if (withVolume) row.volume = 100 + (i % 7) * 10;
    return row;
  });
}
/* Independent EMA (seed = SMA of first period, k = 2/(p+1)) — locates crosses without the SUT. */
function indepEmaSeries(values, p) {
  const out = new Array(values.length).fill(null);
  let v = values.slice(0, p).reduce((a, b) => a + b, 0) / p;
  out[p - 1] = v;
  for (let i = p; i < values.length; i++) { v = values[i] * (2 / (p + 1)) + v * (1 - 2 / (p + 1)); out[i] = v; }
  return out;
}
function indepFirstCross(closes, fastP, slowP, side) {
  const f = indepEmaSeries(closes, fastP), s = indepEmaSeries(closes, slowP);
  for (let i = 1; i < closes.length; i++) {
    if (f[i - 1] === null || s[i - 1] === null || f[i] === null || s[i] === null) continue;
    if (side === 'UP' && f[i - 1] <= s[i - 1] && f[i] > s[i]) return i;
    if (side === 'DOWN' && f[i - 1] >= s[i - 1] && f[i] < s[i]) return i;
  }
  return null;
}
const upCloses = buildCloses();
const downCloses = upCloses.map((v) => 400 - v);
const UP_CROSS = indepFirstCross(upCloses, 21, 50, 'UP');
const DN_CROSS = indepFirstCross(downCloses, 21, 50, 'DOWN');
const htfUp = Array.from({ length: 120 }, (_, i) => ({ time: T0 + i * 14400, open: 100 + i, high: 101 + i, low: 99 + i, close: 100.5 + i }));
const htfDown = Array.from({ length: 120 }, (_, i) => ({ time: T0 + i * 14400, open: 300 - i, high: 301 - i, low: 299 - i, close: 300.5 - i }));
const decide = (closes, at, extra = {}) => evaluateTrendDecision({
  symbol: 'TEST/USD', timeframe: 'M15', candles: toCandles(closes.slice(0, at + 1)),
  cfg: extra.cfg, htf: extra.htf ?? [{ timeframe: 'H4', candles: htfUp }], spread: extra.spread ?? null,
  lastSignalCloseAt: extra.lastSignalCloseAt ?? null, nowMs: extra.nowMs ?? null,
});

test('independent EMA locates the cross the core reports (no self-reference)', () => {
  assert.equal(UP_CROSS, 158);
  assert.equal(DN_CROSS, 158);
  const mas = movingAverageSeries(upCloses, validateTrendConfig({}));
  const marks = crossoverMarks(mas.ema[21], mas.ema[50]);
  assert.deepEqual(marks, [{ index: 158, side: 'UP' }]);
  /* EMA series alignment: value at the cross bar equals the independent EMA there. */
  assert.ok(Math.abs(mas.ema[21][158] - indepEmaSeries(upCloses, 21)[158]) < 1e-9);
  assert.ok(Math.abs(mas.ema[50][158] - indepEmaSeries(upCloses, 50)[158]) < 1e-9);
});

test('BUY: cross on a closed bar + all confirmations → BUY with validated plan', () => {
  const d = decide(upCloses, UP_CROSS + 1);
  assert.equal(d.state, 'BUY');
  assert.equal(d.strength, 95);
  assert.equal(d.crossover.index, UP_CROSS);
  assert.equal(d.crossover.ageBars, 1);
  const candles = toCandles(upCloses.slice(0, UP_CROSS + 2));
  assert.equal(d.plan.entry, candles.at(-1).close);
  const expectedStop = Math.min(...candles.slice(-10).map((c) => c.low)) - 0.25 * canonicalAtr(candles, 14);
  assert.ok(Math.abs(d.plan.stopLoss - expectedStop) < 1e-9, `${d.plan.stopLoss} vs ${expectedStop}`);
  assert.ok(Math.abs(d.plan.tp1 - (d.plan.entry + 2 * d.plan.risk)) < 1e-9);
  assert.ok(Math.abs(d.plan.tp2 - (d.plan.entry + 3 * d.plan.risk)) < 1e-9);
  assert.equal(d.reasons.at(-1).code, 'TREND_CONFIRMED');
  assert.equal(d.indicators.ema[9] !== null, true);
  assert.equal(d.session.prevDayHigh !== null, true); // 160 M15 bars span past the prior UTC day boundary set below
});

test('SELL mirror: DOWN cross + confirmations → SELL', () => {
  const d = decide(downCloses, DN_CROSS + 1, { htf: [{ timeframe: 'H4', candles: htfDown }] });
  assert.equal(d.state, 'SELL');
  assert.equal(d.strength, 95);
  assert.equal(d.crossover.kind, 'DOWN');
});

test('WAITING_FOR_CONFIRMATION on the cross bar itself (structure not yet closed beyond prior high)', () => {
  const d = decide(upCloses, UP_CROSS);
  assert.equal(d.state, 'WAITING_FOR_CONFIRMATION');
  assert.ok(d.reasons.some((r) => r.code === 'STRUCTURE_NOT_CONFIRMED'));
  assert.equal(d.plan !== null, true, 'plan is computed for display but not promoted');
});

test('HOLD when no crossover is fresh', () => {
  const early = decide(upCloses, 100);
  assert.equal(early.state, 'HOLD');
  assert.ok(early.reasons.some((r) => r.code === 'NO_CROSSOVER' || r.code === 'CROSSOVER_STALE'));
  const late = decide(upCloses, UP_CROSS + 30);
  assert.equal(late.state, 'HOLD');
  assert.ok(late.reasons.some((r) => r.code === 'CROSSOVER_STALE'));
});

test('insufficient history fails closed with counts, never an estimate', () => {
  const d = decide(upCloses, 40);
  assert.equal(d.state, 'HOLD');
  assert.equal(d.code, 'INSUFFICIENT_HISTORY');
  assert.match(d.reasons[0].detail, /41 closed candles/);
  assert.equal(d.indicators.ema[200], null);
});

test('no repainting: marks on a prefix are a prefix of marks on the full series', () => {
  const mas = movingAverageSeries(upCloses, validateTrendConfig({}));
  const full = crossoverMarks(mas.ema[21], mas.ema[50]);
  for (const k of [UP_CROSS, UP_CROSS + 1, 200, upCloses.length - 1]) {
    const prefix = crossoverMarks(mas.ema[21].slice(0, k + 1), mas.ema[50].slice(0, k + 1));
    assert.deepEqual(prefix, full.filter((m) => m.index <= k));
  }
});

test('whipsaw separation gate: close hugging the slow EMA → WAITING (SEPARATION_TOO_SMALL)', () => {
  // Pin the decision bar's close exactly onto the slow EMA (independent value):
  // separation is zero, inside any positive whipsaw threshold.
  const closes = upCloses.slice(0, UP_CROSS + 2);
  closes[closes.length - 1] = indepEmaSeries(closes, 50).at(-1);
  const d = decide(closes, closes.length - 1, { cfg: { whipsawMinSeparationAtr: 0.5 } });
  assert.equal(d.state, 'WAITING_FOR_CONFIRMATION');
  assert.ok(d.reasons.some((r) => r.code === 'SEPARATION_TOO_SMALL'));
});

test('trend-strength gate: ADX below the configured minimum → WAITING (boundary pinned)', () => {
  // Scenario ADX: 58.9 on the cross bar, 60.3 on the next (first BUY) bar.
  const below = decide(upCloses, UP_CROSS, { cfg: { adxMin: 60 } });
  assert.equal(below.state, 'WAITING_FOR_CONFIRMATION');
  assert.ok(below.reasons.some((r) => r.code === 'ADX_BELOW_MINIMUM'));
  const at = decide(upCloses, UP_CROSS + 1, { cfg: { adxMin: 60 } });
  assert.equal(at.state, 'BUY', 'ADX 60.3 clears a 60 minimum — gate is >=, documented');
  assert.throws(() => validateTrendConfig({ adxMin: 99 }), /INVALID_TREND_CONFIGURATION/);
});

test('RSI zone gate', () => {
  const d = decide(upCloses, UP_CROSS + 1, { cfg: { rsiLongMin: 95 } });
  assert.equal(d.state, 'WAITING_FOR_CONFIRMATION');
  assert.ok(d.reasons.some((r) => r.code === 'RSI_ZONE'));
});

test('structure gate: flattening the last bar removes the break', () => {
  const closes = [...upCloses.slice(0, UP_CROSS + 1), upCloses[UP_CROSS]];
  const d = decide(closes, UP_CROSS + 1);
  assert.equal(d.state, 'WAITING_FOR_CONFIRMATION');
  assert.ok(d.reasons.some((r) => r.code === 'STRUCTURE_NOT_CONFIRMED'));
});

test('multi-timeframe: opposing HTF blocks, missing HTF waits, agreeing HTF passes', () => {
  const opp = decide(upCloses, UP_CROSS + 1, { htf: [{ timeframe: 'H4', candles: htfDown }] });
  assert.equal(opp.state, 'WAITING_FOR_CONFIRMATION');
  assert.ok(opp.reasons.some((r) => r.code === 'MTF_OPPOSES'));
  const none = decide(upCloses, UP_CROSS + 1, { htf: [] });
  assert.equal(none.state, 'WAITING_FOR_CONFIRMATION');
  assert.ok(none.reasons.some((r) => r.code === 'MTF_UNAVAILABLE'));
  const off = decide(upCloses, UP_CROSS + 1, { htf: [], cfg: { requireMtf: false } });
  assert.equal(off.state, 'BUY');
});

test('spread gate: excessive verified spread → HOLD; unverified spread is a recorded limitation', () => {
  const candles = toCandles(upCloses.slice(0, UP_CROSS + 2));
  const atrV = canonicalAtr(candles, 14);
  const wide = decide(upCloses, UP_CROSS + 1, { spread: atrV * 2 });
  assert.equal(wide.state, 'HOLD');
  assert.ok(wide.reasons.some((r) => r.code === 'SPREAD_TOO_WIDE'));
  const unverified = decide(upCloses, UP_CROSS + 1);
  assert.equal(unverified.state, 'BUY');
  assert.ok(unverified.limitations.some((l) => /Spread unverified/.test(l)));
});

test('stale data → HOLD before any crossover logic', () => {
  const candles = toCandles(upCloses.slice(0, UP_CROSS + 2));
  const lastCloseAt = (candles.at(-1).time + 900) * 1000;
  const d = decide(upCloses, UP_CROSS + 1, { nowMs: lastCloseAt + 2_700_000 }); // 3 bars after the close: beyond the 1.5-bar tolerance
  assert.equal(d.state, 'HOLD');
  assert.ok(d.reasons.some((r) => r.code === 'STALE_DATA'));
});

test('cooldown suppresses a repeat signal inside the window', () => {
  const candles = toCandles(upCloses.slice(0, UP_CROSS + 2));
  const lastCloseAt = (candles.at(-1).time + 900) * 1000;
  const d = decide(upCloses, UP_CROSS + 1, { lastSignalCloseAt: lastCloseAt - 900_000 });
  assert.equal(d.state, 'WAITING_FOR_CONFIRMATION');
  assert.ok(d.reasons.some((r) => r.code === 'COOLDOWN_ACTIVE'));
});

test('strength floor gate', () => {
  const d = decide(upCloses, UP_CROSS + 1, { cfg: { minStrength: 100 } });
  assert.equal(d.state, 'WAITING_FOR_CONFIRMATION');
  assert.ok(d.reasons.some((r) => r.code === 'STRENGTH_BELOW_MINIMUM'));
});

test('session context: previous UTC day levels from the same rows', () => {
  const candles = toCandles(upCloses.slice(0, 160)); // 40h of M15: 2024-01-01 + part of 2024-01-02
  const ctx = sessionContext(candles);
  const day1 = candles.filter((c) => c.time >= T0 && c.time < T0 + 86400);
  assert.equal(ctx.prevDayHigh, Math.max(...day1.map((c) => c.high)));
  assert.equal(ctx.prevDayLow, Math.min(...day1.map((c) => c.low)));
  assert.equal(ctx.prevDayClose, day1.at(-1).close);
  const short = sessionContext(toCandles(upCloses.slice(0, 20)));
  assert.equal(short.prevDayHigh, null);
});

test('volume is reported only when every candle carries it', () => {
  assert.equal(volumeContext(toCandles(upCloses.slice(0, 30))).available, false);
  const withVol = volumeContext(toCandles(upCloses.slice(0, 30), 900, T0, true));
  assert.equal(withVol.available, true);
  assert.equal(withVol.last, 100 + (29 % 7) * 10);
  const mixed = toCandles(upCloses.slice(0, 30), 900, T0, true);
  delete mixed[5].volume;
  assert.equal(volumeContext(mixed).available, false);
});

test('configuration validation: defaults fill, bad shapes throw', () => {
  assert.deepEqual(validateTrendConfig({}), { ...TREND_DEFAULT_CONFIG, emaPeriods: [9, 21, 50, 200], smaPeriods: [20, 50, 200], signalTimeframes: ['M15', 'H1'], confirmationTimeframes: ['H4', 'D1'] });
  assert.throws(() => validateTrendConfig({ fastEma: 60, slowEma: 50 }), /INVALID_TREND_CONFIGURATION/);
  assert.throws(() => validateTrendConfig({ nope: 1 }), /INVALID_TREND_CONFIGURATION/);
  assert.throws(() => validateTrendConfig({ adxMin: 500 }), /INVALID_TREND_CONFIGURATION/);
  assert.throws(() => validateTrendConfig({ rrTp1: 3, rrTp2: 2 }), /INVALID_TREND_CONFIGURATION/);
  assert.equal(validateTrendConfig({ fastEma: 9, slowEma: 21, emaPeriods: [200, 9, 9] }).emaPeriods.join(','), '9,200');
});

test('invalid candles fail closed (non-finite, unordered, high<low)', () => {
  const bad = toCandles(upCloses.slice(0, 80));
  bad[10] = { ...bad[10], close: Number.NaN };
  const d = evaluateTrendDecision({ symbol: 'T', timeframe: 'M15', candles: bad, cfg: {} });
  assert.equal(d.state, 'HOLD');
  assert.ok(d.reasons.some((r) => r.code === 'INVALID_CANDLES'));
  const shuffled = toCandles(upCloses.slice(0, 80));
  [shuffled[3], shuffled[4]] = [shuffled[4], shuffled[3]];
  assert.ok(evaluateTrendDecision({ symbol: 'T', timeframe: 'M15', candles: shuffled, cfg: {} }).reasons.some((r) => r.code === 'INVALID_CANDLES'));
});

test('shaping: evaluateTrendSignal emits a SIGNALS_ONLY durable signal with stable identity', () => {
  const closes = upCloses.slice(0, UP_CROSS + 2);
  const rows = toCandles(closes);
  const now = (rows.at(-1).time + 900) * 1000;
  const htfCandles = { H4: htfUp };
  const r1 = evaluateTrendSignal({ symbol: 'EUR/USD', timeframe: 'M15', candles: rows, source: 'Synthetic fixture', now, htfCandles });
  assert.equal(r1.ok, true, JSON.stringify(r1.code));
  assert.equal(r1.code, 'VALID_SETUP');
  const s = r1.signal;
  assert.equal(s.strategy, 'ma-crossover-trend-v1');
  assert.equal(s.mode, 'SIGNALS_ONLY');
  assert.equal(s.executionEligible, false);
  assert.equal(s.side, 'BUY');
  assert.equal(s.strength, 95);
  assert.equal(s.expiry, r1.closeAt + 3 * 900 * 1000);
  assert.equal(s.evidence.spread, 'UNVERIFIED');
  assert.equal(s.informational_label.includes('NOT AN ORDER'), true);
  const r2 = evaluateTrendSignal({ symbol: 'EUR/USD', timeframe: 'M15', candles: rows, source: 'Synthetic fixture', now, htfCandles });
  assert.equal(r2.signal.signal_id, s.signal_id, 'same candle, same identity (dedupe)');
  const other = evaluateTrendSignal({ symbol: 'GBP/USD', timeframe: 'M15', candles: rows, source: 'Synthetic fixture', now, htfCandles });
  assert.notEqual(other.signal.signal_id, s.signal_id);
});

test('shaping: WAITING decision yields no signal; stale rows rejected by strict validation', () => {
  const rows = toCandles(upCloses.slice(0, UP_CROSS + 1)); // ends on the cross bar (structure pending)
  const now = (rows.at(-1).time + 900) * 1000;
  const r = evaluateTrendSignal({ symbol: 'EUR/USD', timeframe: 'M15', candles: rows, source: 'fixture', now, htfCandles: { H4: htfUp } });
  assert.equal(r.ok, true);
  assert.equal(r.signal, null);
  assert.equal(r.decision.state, 'WAITING_FOR_CONFIRMATION');
  const staleRows = toCandles(upCloses.slice(0, UP_CROSS + 2));
  const stale = evaluateTrendSignal({ symbol: 'EUR/USD', timeframe: 'M15', candles: staleRows, source: 'fixture', now: (staleRows.at(-1).time + 900) * 1000 + 7_200_000, htfCandles: { H4: htfUp } });
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'STALE_HISTORY');
});

test('TREND_TIMEFRAMES includes M30 for prompt §2 coverage', () => {
  assert.equal(TREND_TIMEFRAMES.M30, 1800);
  assert.deepEqual(Object.keys(TREND_TIMEFRAMES), ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1']);
});
