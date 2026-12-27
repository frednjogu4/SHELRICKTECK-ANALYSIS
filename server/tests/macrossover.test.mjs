/**
 * Moving-average crossover intelligence — acceptance tests.
 *
 * Covers spec acceptance criteria 1–8 at engine level: independent EMA 9/21
 * verification, BUY/SELL detection on closed candles, developing-vs-confirmed
 * separation, sideways classification, the documented false-signal definition
 * (a loss is NOT automatically false), refresh-safe no-double-counting, and
 * instrument-aware pip conversion.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateMaCrossover, simulateMaCrossoverHistory, validateMaConfig,
  maAlignedSeries, atrSeries, adxSeries, pipSizeForDigits, toPips, maSimulationKey,
} from '../lib/macrossover.js';
import { atr } from '../lib/indicators.js';
import { adx } from '../lib/indicators.ext.js';

const T0 = 1700000000, STEP = 60;
function candlesFromCloses(closes, wick = 0.08) {
  return closes.map((c, i) => {
    const o = i ? closes[i - 1] : c;
    return { time: T0 + i * STEP, open: o, high: Math.max(o, c) + wick, low: Math.min(o, c) - wick, close: c };
  });
}
/** Independent EMA implementation (SMA seed, k = 2/(n+1)), aligned with nulls. */
function naiveMaSeries(closes, n, method) {
  const out = new Array(closes.length).fill(null);
  if (closes.length < n) return out;
  if (method === 'SMA') {
    for (let i = n - 1; i < closes.length; i++) out[i] = closes.slice(i - n + 1, i + 1).reduce((a, b) => a + b, 0) / n;
    return out;
  }
  const k = 2 / (n + 1);
  let prev = closes.slice(0, n).reduce((a, b) => a + b, 0) / n;
  out[n - 1] = prev;
  for (let i = n; i < closes.length; i++) { prev = closes[i] * k + prev * (1 - k); out[i] = prev; }
  return out;
}
function trendCloses() {
  const closes = []; let p = 140;
  for (let i = 0; i < 40; i++) { p -= 0.8; closes.push(p); }
  for (let i = 0; i < 50; i++) { p += 1.1; closes.push(p); }
  return closes;
}
function chopCloses() {
  return Array.from({ length: 120 }, (_, i) => 100 + 0.25 * Math.sin((i / 10) * Math.PI * 2));
}
const cfg = () => validateMaConfig();

test('defaults are Fast EMA 9 / Slow EMA 21, configurable', () => {
  const d = cfg();
  assert.equal(d.method, 'EMA');
  assert.equal(d.fastPeriod, 9);
  assert.equal(d.slowPeriod, 21);
  const custom = validateMaConfig({ method: 'SMA', fastPeriod: 5, slowPeriod: 12 });
  assert.equal(custom.method, 'SMA');
  assert.equal(custom.fastPeriod, 5);
  assert.equal(custom.slowPeriod, 12);
});

test('EMA 9 and EMA 21 match an independent calculation', () => {
  const closes = trendCloses();
  for (const n of [9, 21]) {
    const mine = maAlignedSeries(closes, n, 'EMA');
    const naive = naiveMaSeries(closes, n, 'EMA');
    assert.equal(mine.length, naive.length);
    for (let i = 0; i < closes.length; i++) {
      if (naive[i] === null) assert.equal(mine[i], null, `n=${n} i=${i}`);
      else assert.ok(Math.abs(mine[i] - naive[i]) < 1e-9, `n=${n} i=${i}: ${mine[i]} vs ${naive[i]}`);
    }
  }
  const sma = maAlignedSeries(closes, 20, 'SMA');
  const naiveSma = naiveMaSeries(closes, 20, 'SMA');
  for (let i = 0; i < closes.length; i++) {
    if (naiveSma[i] === null) assert.equal(sma[i], null);
    else assert.ok(Math.abs(sma[i] - naiveSma[i]) < 1e-9);
  }
});

test('ATR and ADX series end exactly where the lib indicators end', () => {
  const candles = candlesFromCloses(trendCloses());
  assert.equal(atrSeries(candles, 14).at(-1), atr(candles, 14));
  assert.equal(adxSeries(candles, 14).at(-1), adx(candles, 14).adx);
});

test('BUY crossover is detected on the closed bar where fast crosses above slow', () => {
  const closes = trendCloses();
  const r = evaluateMaCrossover({ candles: candlesFromCloses(closes), config: cfg(), pipSize: 0.01 });
  assert.equal(r.available, true);
  const ups = r.crossovers.filter(c => c.side === 'UP');
  assert.equal(ups.length, 1);
  // Independent index: first bar where naive fast >= naive slow stops holding.
  const f = naiveMaSeries(closes, 9, 'EMA'), s = naiveMaSeries(closes, 21, 'EMA');
  let expected = -1;
  for (let i = 1; i < closes.length; i++) {
    if (f[i - 1] !== null && f[i - 1] <= s[i - 1] && f[i] > s[i]) { expected = i; break; }
  }
  assert.equal(ups[0].index, expected);
  assert.equal(ups[0].time, T0 + expected * STEP);
});

test('SELL crossunder is detected symmetrically', () => {
  const closes = []; let p = 60;
  for (let i = 0; i < 40; i++) { p += 0.8; closes.push(p); }
  for (let i = 0; i < 50; i++) { p -= 1.1; closes.push(p); }
  const r = evaluateMaCrossover({ candles: candlesFromCloses(closes), config: cfg(), pipSize: 0.0001 });
  const downs = r.crossovers.filter(c => c.side === 'DOWN');
  assert.equal(downs.length, 1);
  const slice = evaluateMaCrossover({ candles: candlesFromCloses(closes).slice(0, downs[0].index + 1), config: cfg(), pipSize: 0.0001 });
  assert.equal(slice.signal.state, 'SELL');
  assert.equal(slice.signal.confirmed, true);
});

test('a crossover on the last closed bar is a confirmed signal; the next bar is WAIT with trend intact', () => {
  const candles = candlesFromCloses(trendCloses());
  const full = evaluateMaCrossover({ candles, config: cfg(), pipSize: 0.01 });
  const idx = full.crossovers[0].index;
  const atCross = evaluateMaCrossover({ candles: candles.slice(0, idx + 1), config: cfg(), pipSize: 0.01 });
  assert.equal(atCross.signal.state, 'BUY');
  assert.equal(atCross.signal.confirmed, true);
  assert.equal(atCross.signal.filtered, null);
  const after = evaluateMaCrossover({ candles: candles.slice(0, idx + 2), config: cfg(), pipSize: 0.01 });
  assert.equal(after.signal.state, 'WAIT');
  assert.ok(after.signal.reasons.includes('NO_CROSSOVER_ON_LAST_CLOSED_BAR'));
  assert.equal(after.trend.direction, 'UP');
});

test('a forming-bar crossover is developing only — never confirmed, never simulated', () => {
  const candles = candlesFromCloses(trendCloses());
  const plain = evaluateMaCrossover({ candles, config: cfg(), pipSize: 0.01 });
  const dev = evaluateMaCrossover({ candles, config: cfg(), pipSize: 0.01, currentCandle: { close: 40 } });
  assert.equal(dev.signal.developing?.direction, 'SELL');
  assert.equal(dev.signal.developing?.confirmed, false);
  assert.equal(dev.signal.state, 'WAIT');
  assert.equal(dev.signal.confirmed, false);
  assert.deepEqual(dev.history, plain.history);
});

test('sideways: flat market classifies sideways; chop crossovers are filtered as whipsaws', () => {
  const flat = evaluateMaCrossover({ candles: candlesFromCloses(new Array(80).fill(50), 0.01), config: cfg(), pipSize: 0.01 });
  assert.equal(flat.sideways.atLastBar, true);
  assert.equal(flat.crossovers.length, 0);

  const chop = evaluateMaCrossover({ candles: candlesFromCloses(chopCloses(), 0.04), config: cfg(), pipSize: 0.0001 });
  assert.ok(chop.crossovers.length >= 15);
  assert.ok(chop.history.filteredBySideways >= 15, `expected most chop crosses filtered, got ${chop.history.filteredBySideways}/${chop.crossovers.length}`);
  assert.ok(chop.history.sidewaysOccurrences >= 1);
  assert.ok(chop.history.sidewaysBars > 0);
  const filtered = chop.classified.find(c => !c.taken);
  assert.ok(filtered.filteredReasons.includes('SIDEWAYS_MARKET'));

  // Disabling the sideways gate lets the same crosses through (filters are switches, not magic).
  const open = evaluateMaCrossover({ candles: candlesFromCloses(chopCloses(), 0.04), config: validateMaConfig({ filters: { sideways: false } }), pipSize: 0.0001 });
  assert.ok(open.history.taken > chop.history.taken);
});

test('genuine trend crossovers are not sideways-filtered', () => {
  const r = evaluateMaCrossover({ candles: candlesFromCloses(trendCloses()), config: cfg(), pipSize: 0.01 });
  assert.equal(r.history.taken, 1);
  assert.equal(r.history.filtered, 0);
  assert.equal(r.history.developingPosition?.direction, 'BUY');
  assert.equal(r.history.lastConfirmedSignal?.direction, 'BUY');
});

test('false signal = follow-through failed (adverse excursion first), not merely a loss', () => {
  // Spike up through the averages, then collapse: adverse 1×ATR hits before +0.5×ATR favour.
  const closes = []; let p = 140;
  for (let i = 0; i < 40; i++) { p -= 0.8; closes.push(p); }
  for (let i = 0; i < 7; i++) { p += 2.2; closes.push(p); }
  for (let i = 0; i < 12; i++) { p -= 2.2; closes.push(p); }
  const r = evaluateMaCrossover({ candles: candlesFromCloses(closes), config: cfg(), pipSize: 0.01 });
  const buy = r.history.trades.find(t => t.direction === 'BUY');
  assert.ok(buy, 'expected a closed BUY trade');
  assert.equal(buy.falseSignal, true);
  assert.ok(r.history.falseSignals >= 1);
  assert.ok(r.history.falseSignalRate > 0);
});

test('a losing trade can still be a genuine signal (favourable excursion came first)', () => {
  const closes = []; let p = 140;
  for (let i = 0; i < 40; i++) { p -= 0.8; closes.push(p); }
  for (let i = 0; i < 15; i++) { p += 1.2; closes.push(p); }
  for (let i = 0; i < 45; i++) { p -= 0.5; closes.push(p); }
  const r = evaluateMaCrossover({ candles: candlesFromCloses(closes), config: cfg(), pipSize: 0.01 });
  const buy = r.history.trades.find(t => t.direction === 'BUY');
  assert.ok(buy);
  assert.equal(buy.outcome, 'LOSS');
  assert.equal(buy.falseSignal, false);
});

test('simulation entries use the next bar open (no look-ahead); costs deduct once per round trip', () => {
  const closes = []; let p = 140;
  for (let i = 0; i < 40; i++) { p -= 0.8; closes.push(p); }
  for (let i = 0; i < 15; i++) { p += 1.2; closes.push(p); }
  for (let i = 0; i < 45; i++) { p -= 0.5; closes.push(p); }
  const candles = candlesFromCloses(closes);
  const free = simulateMaCrossoverHistory({ candles, config: cfg(), pipSize: 0.01 });
  const t = free.trades[0];
  assert.equal(t.entryIndex, t.signalIndex + 1);
  assert.equal(t.entryPrice, candles[t.entryIndex].open);
  assert.equal(t.netPips, t.grossPips);
  const costly = simulateMaCrossoverHistory({ candles, config: validateMaConfig({ costs: { spreadPips: 1.5, commissionPips: 0.7, slippagePips: 0.3 } }), pipSize: 0.01 });
  const ct = costly.trades[0];
  assert.ok(Math.abs(ct.netPips - (ct.grossPips - 2.5)) < 1e-9);
});

test('historical results never double-count: idempotent, prefix-stable, one position at a time', () => {
  const candles = candlesFromCloses(chopCloses(), 0.04);
  const a = simulateMaCrossoverHistory({ candles, config: cfg(), pipSize: 0.0001 });
  const b = simulateMaCrossoverHistory({ candles, config: cfg(), pipSize: 0.0001 });
  assert.deepEqual(b, a);
  assert.equal(maSimulationKey({ symbol: 'EUR/USD', timeframe: 'H1', candles, config: cfg(), pipSize: 0.0001 }),
    maSimulationKey({ symbol: 'EUR/USD', timeframe: 'H1', candles, config: cfg(), pipSize: 0.0001 }));
  // Appending newer bars must not rewrite already-closed trades.
  const extended = simulateMaCrossoverHistory({ candles: [...candles, ...candlesFromCloses(trendCloses()).slice(0, 30).map((c, i) => ({ ...c, time: c.time + 120 * STEP }))], config: cfg(), pipSize: 0.0001 });
  for (const t of a.trades) {
    const later = extended.trades.find(x => x.signalIndex === t.signalIndex && x.entryIndex === t.entryIndex);
    assert.deepEqual(later, t);
  }
  // Trades never overlap in time.
  const sorted = [...a.trades].sort((x, y) => x.entryIndex - y.entryIndex);
  for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i].entryIndex > sorted[i - 1].exitIndex);
});

test('pip conversion is instrument-aware and never assumes a Gold pip', () => {
  assert.ok(Math.abs(pipSizeForDigits(5) - 0.0001) < 1e-12);
  assert.ok(Math.abs(pipSizeForDigits(3) - 0.01) < 1e-12);
  assert.ok(Math.abs(pipSizeForDigits(2) - 0.01) < 1e-12);
  assert.equal(pipSizeForDigits(0), 1);
  assert.equal(pipSizeForDigits(2.5), null);
  assert.equal(toPips(1.5, 0.01), 150);
  assert.equal(toPips(1.5, null), null);
  const candles = candlesFromCloses(trendCloses());
  const closes = [];
  let p = 140;
  for (let i = 0; i < 40; i++) { p -= 0.8; closes.push(p); }
  for (let i = 0; i < 10; i++) { p += 1.2; closes.push(p); }
  for (let i = 0; i < 30; i++) { p -= 0.6; closes.push(p); }
  const histCandles = candlesFromCloses(closes);
  const asGold = simulateMaCrossoverHistory({ candles: histCandles, config: cfg(), pipSize: pipSizeForDigits(2) });
  const asFx = simulateMaCrossoverHistory({ candles: histCandles, config: cfg(), pipSize: pipSizeForDigits(5) });
  assert.ok(asGold.netPips !== null && asFx.netPips !== null);
  assert.ok(Math.abs(Math.abs(asFx.netPips) - 100 * Math.abs(asGold.netPips)) <= Math.abs(asFx.netPips) * 1e-9);
  const noPip = simulateMaCrossoverHistory({ candles: histCandles, config: cfg() });
  assert.equal(noPip.netPips, null);
  assert.ok(noPip.trades[0].grossPrice !== 0 || noPip.trades.length === 0);
  assert.ok(candles.length > 0);
});

test('insufficient or invalid data yields a clear unavailable state, never a throw', () => {
  const short = evaluateMaCrossover({ candles: candlesFromCloses([1, 2, 3, 4, 5]), config: cfg(), pipSize: 0.01 });
  assert.equal(short.available, false);
  assert.equal(short.reason, 'INSUFFICIENT_HISTORY');
  const badOrder = candlesFromCloses(trendCloses());
  const shuffled = [badOrder[5], badOrder[4], ...badOrder.slice(6)];
  const invalid = evaluateMaCrossover({ candles: shuffled, config: cfg(), pipSize: 0.01 });
  assert.equal(invalid.available, false);
  assert.equal(invalid.reason, 'INVALID_CANDLES');
  assert.equal(evaluateMaCrossover({ candles: [], config: cfg() }).reason, 'NO_CANDLES');
  assert.equal(evaluateMaCrossover({}).available, false);
});

test('configuration is validated strictly (bad periods, slow<=fast, unknown keys, bad filter types)', () => {
  assert.throws(() => validateMaConfig({ fastPeriod: 21, slowPeriod: 21 }), /INVALID_MA_CONFIGURATION/);
  assert.throws(() => validateMaConfig({ fastPeriod: 30, slowPeriod: 21 }), /INVALID_MA_CONFIGURATION/);
  assert.throws(() => validateMaConfig({ method: 'WMA' }), /INVALID_MA_CONFIGURATION:method/);
  assert.throws(() => validateMaConfig({ bogus: 1 }), /INVALID_MA_CONFIGURATION/);
  assert.throws(() => validateMaConfig({ filters: { sideways: 'yes' } }), /INVALID_MA_CONFIGURATION:filters\.sideways/);
  assert.throws(() => validateMaConfig({ costs: { spreadPips: -1 } }), /INVALID_MA_CONFIGURATION/);
  assert.throws(() => validateMaConfig({ sideways: { adxMax: 99 } }), /INVALID_MA_CONFIGURATION/);
});

test('trend strength is bounded and follows separation; slopes are reported', () => {
  const r = evaluateMaCrossover({ candles: candlesFromCloses(trendCloses()), config: cfg(), pipSize: 0.01 });
  assert.equal(r.trend.direction, 'UP');
  assert.ok(r.trend.strength >= 0 && r.trend.strength <= 100);
  assert.ok(r.trend.separationAtr > 0);
  assert.ok(r.fastSlope.at(-1) > 0);
  assert.equal(r.separation.length, trendCloses().length);
  assert.equal(r.fast.length, trendCloses().length);
});
