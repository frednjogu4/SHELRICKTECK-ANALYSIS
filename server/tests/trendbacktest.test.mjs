/**
 * MEGA PRO trend backtester: modeled fills through the live decision core.
 * Synthetic deterministic series (same tuned reversal as trendengine tests):
 * EMA21×EMA50 crosses UP at bar 158, first confirmed BUY at bar 159.
 * Assertions pin identities and hand-checkable mechanics (next-open entry,
 * TP1 at exactly +2R under zero costs, cost rejection, prefix stability),
 * not brittle metric goldens.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { runTrendBacktest } from '../lib/trendbacktest.js';

function buildUpCloses(downBars = 130, upBars = 150, base = 200) {
  const out = [base]; let v = base;
  for (let i = 0; i < downBars; i++) { v += (i % 3 === 2 ? 0.55 : -0.9); out.push(v); }
  for (let i = 0; i < upBars; i++) { v += (i % 3 === 2 ? -0.55 : 0.9); out.push(v); }
  return out;
}
function toCandles(closes, step = 900, t0 = 1704067200) {
  return closes.map((c, i) => {
    const o = i ? closes[i - 1] : c;
    return { time: t0 + i * step, open: o, high: Math.max(o, c) + 0.35, low: Math.min(o, c) - 0.35, close: c };
  });
}
const candles = toCandles(buildUpCloses().slice(0, 220));
const htfUp = Array.from({ length: 120 }, (_, i) => ({ time: 1704067200 - (120 - i) * 14400, open: 100 + i, high: 101.5 + i, low: 99.5 + i, close: 100.6 + i }));
const series = [{ symbol: 'EUR/USD', timeframe: 'M15', candles, htf: [{ timeframe: 'H4', candles: htfUp }] }];
const run = (extra = {}) => runTrendBacktest({ synthetic: true, series, costs: { unitValueUsd: 1 }, initialEquityUsd: 10000, riskPerTradePercent: 1, ...extra });

test('tuned scenario: exactly one modeled BUY, entered at next bar open, TP1 at +2R', () => {
  const r = run();
  assert.equal(r.realEligible, false);
  assert.equal(r.syntheticInput, true);
  assert.equal(r.allTrades.length, 1);
  const t = r.allTrades[0];
  assert.equal(t.side, 'BUY');
  assert.equal(t.signalTime, candles[159].time);
  assert.equal(t.openedAt, candles[160].time);
  assert.equal(t.entry, candles[160].open, 'zero-cost entry is exactly the next bar open');
  assert.equal(t.reason, 'TP1');
  assert.ok(Math.abs(t.rMultiple - 2) < 1e-9, `TP1 with zero costs is exactly +2R, got ${t.rMultiple}`);
  assert.equal(r.aggregate.trades, 1);
  assert.equal(r.aggregate.winRate, 1);
  assert.equal(r.aggregate.expectancyR, 2);
  assert.equal(r.aggregate.netUsd, t.netUsd);
  assert.equal(r.aggregate.profitFactor, null);
  assert.equal(r.aggregate.profitFactorState, 'NO_LOSS_DENOMINATOR');
  assert.ok(r.limitations.some((l) => /not a guarantee/i.test(l)));
});

test('declared costs bite: spread/slippage push net RR below plan → NET_RR rejection, no trade', () => {
  const r = run({ costs: { spreadPrice: 0.04, slippagePrice: 0.01, unitValueUsd: 1 } });
  assert.equal(r.allTrades.length, 0);
  assert.ok(r.series[0].rejections.NET_RR >= 1);
  assert.equal(r.assumptions.spreadGate, 'APPLIED_AS_VERIFIED_SPREAD');
});

test('sizing floor: tiny risk budget cannot buy one lot step → SIZE rejection', () => {
  const r = run({ riskPerTradePercent: 0.001 });
  assert.equal(r.allTrades.length, 0);
  assert.ok(r.series[0].rejections.SIZE >= 1);
});

test('prefix stability (no look-ahead): trades closed inside a prefix are identical in the full run', () => {
  const full = run();
  const prefixCandles = candles.slice(0, 200);
  const prefix = runTrendBacktest({
    synthetic: true, costs: { unitValueUsd: 1 }, initialEquityUsd: 10000, riskPerTradePercent: 1,
    series: [{ symbol: 'EUR/USD', timeframe: 'M15', candles: prefixCandles, htf: [{ timeframe: 'H4', candles: htfUp }] }],
  });
  assert.equal(prefix.allTrades.length, 1);
  const a = prefix.allTrades[0], b = full.allTrades[0];
  assert.equal(a.entry, b.entry);
  assert.equal(a.exit, b.exit);
  assert.equal(a.reason, b.reason);
  assert.equal(a.netUsd, b.netUsd);
});

test('short series: zero trades with null metrics, no phantom numbers', () => {
  const r = runTrendBacktest({
    synthetic: true, costs: { unitValueUsd: 1 }, initialEquityUsd: 10000, riskPerTradePercent: 1,
    series: [{ symbol: 'EUR/USD', timeframe: 'M15', candles: candles.slice(0, 30), htf: [{ timeframe: 'H4', candles: htfUp }] }],
  });
  assert.equal(r.aggregate.trades, 0);
  assert.equal(r.aggregate.winRate, null);
  assert.equal(r.aggregate.profitFactor, null);
  assert.equal(r.aggregate.expectancyUsd, null);
  assert.equal(r.aggregate.sharpePerTrade, null);
  assert.equal(r.aggregate.netUsd, 0);
});

test('aggregates by symbol and timeframe reconcile with the trade list', () => {
  const r = run();
  assert.equal(r.bySymbol['EUR/USD'].trades, r.allTrades.length);
  assert.equal(r.byTimeframe.M15.trades, r.allTrades.length);
  assert.ok(Math.abs(r.bySymbol['EUR/USD'].netUsd - r.allTrades.reduce((s, t) => s + t.netUsd, 0)) < 1e-9);
  assert.equal(typeof r.series[0].sharpeAnnualized === 'number' || r.series[0].sharpeAnnualized === null, true);
});

test('malformed inputs throw (never silently fabricate a result)', () => {
  assert.throws(() => runTrendBacktest({ series: [] }), /TREND_BACKTEST_SERIES_EMPTY/);
  assert.throws(() => runTrendBacktest({ series: [{ symbol: 'X', timeframe: 'H2', candles }] }), /TREND_BACKTEST_TIMEFRAME/);
  assert.throws(() => run({ costs: { spreadPrice: -1 } }), /TREND_BACKTEST_COST/);
  assert.throws(() => run({ config: { fastEma: 99, slowEma: 9 } }), /INVALID_TREND_CONFIGURATION/);
});
