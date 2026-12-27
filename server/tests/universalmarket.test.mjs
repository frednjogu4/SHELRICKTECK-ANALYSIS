/*
 * Universal Market Execution Intelligence — acceptance tests.
 * Analysis-only engine: regime classification, six strategy modules, unified
 * scoring, freshness/spread gates, no-look-ahead historical simulation with
 * costs, holdout split, execution preflight (never authorizes), scan dedupe.
 * Run: node --test server/tests/universalmarket.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  UNIVERSAL_DEFAULTS, validateUniversalConfig, prepareUniversalContext, classifyRegimeAt,
  evaluateUniversalMarket, evaluatePairsMarket, simulateUniversalHistory,
  walkForwardUniversalHistory, executionReadiness, scanUniversalEvaluations, UNIVERSAL_STRATEGIES,
} from '../lib/universalmarket.js';
import { rsi as rsiLast, macd as macdLast, atr as atrLast } from '../lib/indicators.js';
import { adx as adxLast } from '../lib/indicators.ext.js';

const T0 = 1700000000, TF = 900; // M15 seconds
const cfgSmall = (extra = {}) => validateUniversalConfig({
  emaFast: 9, emaSlow: 21, emaTrend: 60,
  strategies: { momentum: { rocBars: 5, rocMinAtr: 0.4, rocExhaustAtr: 3 } },
  ...extra,
});

function driftCandles(drift, n, { start = 200, noise = 0.04, vol = true } = {}) {
  let px = start; const out = [];
  for (let i = 0; i < n; i++) {
    px += drift + Math.sin(i / 2.7) * noise;
    out.push({ time: T0 + i * TF, open: px - drift / 2, high: px + 0.12, low: px - 0.12, close: px, ...(vol ? { volume: 100 + i } : {}) });
  }
  return out;
}

function patternCandles(n) {
  // 3 bars up, 2 bars down: persistent momentum without RSI saturation/climax.
  let px = 100; const out = [];
  for (let i = 0; i < n; i++) {
    const d = i % 5 < 3 ? 0.55 : -0.22;
    px += d + Math.sin(i / 3) * 0.03;
    out.push({ time: T0 + i * TF, open: px - d / 2, high: px + 0.1, low: px - 0.1, close: px, volume: 120 });
  }
  return out;
}

function chopCandles(n, seedStart = 42) {
  let seed = seedStart; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 - 0.5; };
  let px = 100; const out = [];
  for (let i = 0; i < n; i++) {
    px += (100 - px) * 0.04 + rnd() * 2.0;
    out.push({ time: T0 + i * TF, open: px, high: px + 0.22, low: px - 0.22, close: px });
  }
  return out;
}

const at = (cs) => cs[cs.length - 1].time + TF;
const evOn = (cs, cfg, extra = {}) => evaluateUniversalMarket({ symbol: 'TEST', timeframe: 'M15', candles: cs, config: cfg, source: 'test-feed', nowSec: at(cs), ...extra });
const strat = (ev, id) => ev.strategies.find((s) => s.strategyId === id);

test('defaults: grid/mean-reversion/pairs implemented but OFF; primaries ON; all six modules exist', () => {
  assert.deepEqual([...UNIVERSAL_STRATEGIES].sort(), ['breakout', 'grid', 'mean-reversion', 'momentum', 'pairs', 'trend-following']);
  const cfg = validateUniversalConfig();
  assert.equal(cfg.strategies.grid.enabled, false);
  assert.equal(cfg.strategies.meanReversion.enabled, false);
  assert.equal(cfg.strategies.pairs.enabled, false);
  assert.equal(cfg.strategies.momentum.enabled, true);
  assert.equal(cfg.strategies.trendFollowing.enabled, true);
  assert.equal(cfg.strategies.breakout.enabled, true);
  assert.equal(UNIVERSAL_DEFAULTS.risk.minRR, 1.5);
});

test('invalid config is rejected loudly (unknown keys, inverted EMAs, bad risk)', () => {
  assert.throws(() => validateUniversalConfig({ nope: 1 }), /INVALID_UNIVERSAL_CONFIG/);
  assert.throws(() => validateUniversalConfig({ emaFast: 50, emaSlow: 20 }), /emaFast must be < emaSlow/);
  assert.throws(() => validateUniversalConfig({ risk: { minRR: -1 } }), /INVALID_UNIVERSAL_CONFIG/);
  assert.throws(() => validateUniversalConfig({ strategies: { martingale: { enabled: true } } }), /unknown strategy/);
});

test('indicator parity: aligned RSI/MACD/ATR/ADX last values equal the lib conventions', () => {
  const cs = patternCandles(180);
  const cfg = cfgSmall();
  const { ctx } = prepareUniversalContext(cs, cfg);
  const last = cs.length - 1;
  const closes = cs.map((c) => c.close);
  assert.ok(Math.abs(ctx.rsiS[last] - rsiLast(closes, 14)) < 1e-9, 'RSI parity');
  const m = macdLast(closes);
  assert.ok(Math.abs(ctx.histS[last] - m.histogram) < 1e-9, `MACD hist parity ${ctx.histS[last]} vs ${m.histogram}`);
  assert.ok(Math.abs(ctx.atrS[last] - atrLast(cs, 14)) < 1e-9, 'ATR parity');
  assert.ok(Math.abs(ctx.adxS[last] - adxLast(cs, 14).adx) < 1e-9, 'ADX parity');
});

test('strong uptrend: regime, AUTO BUY with ordered plan levels and documented RR', () => {
  const ev = evOn(driftCandles(0.5, 220), cfgSmall());
  assert.equal(ev.marketRegime, 'STRONG_BULLISH_TREND');
  assert.equal(ev.side, 'BUY');
  assert.ok(ev.signal && ['trend-following', 'breakout'].includes(ev.signal.strategyId));
  assert.ok(ev.signal.stopLoss < ev.signal.entry, 'stop below entry for BUY');
  assert.ok(ev.signal.takeProfits[0] > ev.signal.entry && ev.signal.takeProfits[1] > ev.signal.takeProfits[0]);
  assert.equal(ev.signal.riskReward, 2);
  assert.ok(ev.signal.score >= 60);
  assert.ok(ev.signal.evidence.length >= 2);
});

test('strong downtrend mirrors: SELL, stop above entry, targets below', () => {
  const ev = evOn(driftCandles(-0.5, 220, { start: 400 }), cfgSmall());
  assert.equal(ev.marketRegime, 'STRONG_BEARISH_TREND');
  assert.equal(ev.side, 'SELL');
  assert.ok(ev.signal.stopLoss > ev.signal.entry);
  assert.ok(ev.signal.takeProfits[0] < ev.signal.entry);
});

test('chopping market: AUTO abstains with WAIT (no forced trade), regime is range-like or uncertain', () => {
  const cs = chopCandles(260);
  const cfg = cfgSmall();
  const { ctx } = prepareUniversalContext(cs, cfg);
  let idx = -1;
  for (let i = ctx.warmup; i < cs.length; i++) {
    const r = classifyRegimeAt(ctx, i).regime;
    if (r === 'RANGING' || r === 'CONSOLIDATION' || r === 'UNCERTAIN') { idx = i; break; }
  }
  assert.ok(idx > 0, 'fixture must contain a range-like bar');
  const ev = evOn(cs.slice(0, idx + 1), cfg);
  assert.equal(ev.side, 'WAIT');
  assert.equal(ev.signal, null);
});

test('breakout: flat base + last-bar jump beyond the channel triggers the breakout strategy', () => {
  const cs = [];
  let px = 100;
  for (let i = 0; i < 160; i++) { px = 100 + Math.sin(i / 5) * 0.4; cs.push({ time: T0 + i * TF, open: px, high: px + 0.15, low: px - 0.15, close: px }); }
  const lastBar = cs[cs.length - 1];
  cs[cs.length - 1] = { ...lastBar, close: lastBar.close + 2.5, high: lastBar.close + 2.7 };
  const ev = evOn(cs, cfgSmall());
  assert.equal(strat(ev, 'breakout').side, 'BUY');
  assert.ok(strat(ev, 'breakout').entryZone[0] <= strat(ev, 'breakout').entry);
});

test('momentum: aligned RSI/MACD/ROC pattern produces a momentum BUY; mirror produces SELL logic', () => {
  const findSide = (cs, side) => {
    for (let i = 80; i < cs.length; i++) {
      const ev = evOn(cs.slice(0, i + 1), cfgSmall());
      if (strat(ev, 'momentum').side === side) return strat(ev, 'momentum');
    }
    return null;
  };
  const buy = findSide(patternCandles(200), 'BUY');
  assert.ok(buy, 'up-pattern fixture must contain a momentum BUY bar');
  assert.ok(buy.evidence.some((e) => e.startsWith('RSI')));
  const down = patternCandles(200).map((c) => ({ ...c, open: 300 - (c.open - 100), high: 300 - (c.low - 100), low: 300 - (c.high - 100), close: 300 - (c.close - 100) }));
  const sell = findSide(down, 'SELL');
  assert.ok(sell, 'mirrored fixture must contain a momentum SELL bar');
});

test('mean reversion (explicitly enabled): stretched deviation + RSI + confirmation candle => BUY toward the mean', () => {
  const cfg = cfgSmall({ strategies: { momentum: { rocBars: 5 }, meanReversion: { enabled: true, deviationAtr: 0.9, minScore: 0 } } });
  const cs = chopCandles(300, 7);
  let found = null;
  for (let i = 80; i < cs.length && !found; i++) {
    const ev = evOn(cs.slice(0, i + 1), cfg);
    if (strat(ev, 'mean-reversion').side === 'BUY') found = ev;
  }
  assert.ok(found, 'fixture must contain a mean-reversion BUY bar');
  const sig = strat(found, 'mean-reversion');
  assert.ok(sig.takeProfits[0] > sig.entry, 'TP1 is back toward the mean (above entry)');
  assert.ok(sig.riskReward >= 1.5);
  // Default-off behaviour on the same data:
  const off = evOn(cs.slice(0, 200), cfgSmall());
  assert.ok(strat(off, 'mean-reversion').rejectionReasons.includes('STRATEGY_DISABLED_BY_DEFAULT'));
});

test('pairs: extreme log-ratio z-score states both legs, stop and mean-reversion targets; no averaging down', () => {
  const mk = (lastDrop) => {
    const a = [], b = [];
    for (let i = 0; i < 120; i++) {
      a.push({ time: T0 + i * TF, open: 100, high: 100.2, low: 99.8, close: 100 + Math.sin(i / 4) * 0.05 });
      b.push({ time: T0 + i * TF, open: 100, high: 100.2, low: 99.8, close: 100 + Math.cos(i / 4) * 0.05 });
    }
    const lb = b[b.length - 1];
    b[b.length - 1] = { ...lb, close: lb.close * (1 - lastDrop) };
    return { a, b };
  };
  const cfg = cfgSmall({ strategies: { pairs: { enabled: true } } });
  const { a, b } = mk(0.06);
  const sig = evaluatePairsMarket({ symbolA: 'AAA', symbolB: 'BBB', candlesA: a, candlesB: b, timeframe: 'M15', source: 'test', config: cfg });
  assert.equal(sig.side, 'SELL'); // spread spiked up: long BBB / short AAA
  assert.deepEqual(sig.legs, { long: 'BBB', short: 'AAA' });
  assert.ok(Math.abs(sig.zScore) > 2);
  assert.ok(sig.invalidation.includes('not averaged down'));
  assert.ok(sig.takeProfits.length === 2);
  const off = evaluatePairsMarket({ symbolA: 'AAA', symbolB: 'BBB', candlesA: a, candlesB: b, config: cfgSmall() });
  assert.equal(off.side, 'WAIT');
  assert.ok(off.rejectionReasons.includes('STRATEGY_DISABLED_BY_DEFAULT'));
});

test('grid: disabled by default; when enabled it is a bracket plan, never a directional signal, no martingale', () => {
  const cs = driftCandles(0.2, 160);
  const off = evOn(cs, cfgSmall());
  const g = strat(off, 'grid');
  assert.equal(g.side, 'WAIT');
  assert.ok(g.rejectionReasons.includes('GRID_DISABLED_BY_DEFAULT'));
  const on = evOn(cs, cfgSmall({ strategies: { grid: { enabled: true } } }));
  const g2 = strat(on, 'grid');
  assert.equal(g2.side, 'WAIT');
  assert.equal(g2.gridLevels.length, 11);
  assert.ok(g2.evidence.some((e) => e.includes('NO size escalation')));
});

test('stale data, insufficient data and invalid candles all fail closed to WAIT with exact reasons', () => {
  const cs = driftCandles(0.5, 160);
  const stale = evaluateUniversalMarket({ symbol: 'T', timeframe: 'M15', candles: cs, config: cfgSmall(), source: 't', nowSec: at(cs) + 10 * TF });
  assert.equal(stale.status, 'STALE');
  assert.equal(stale.side, 'WAIT');
  assert.equal(stale.signal, null);
  assert.ok(stale.rejectionReasons.includes('STALE_DATA'));
  const few = evOn(cs.slice(0, 10), cfgSmall());
  assert.equal(few.status, 'INSUFFICIENT');
  assert.ok(few.rejectionReasons.some((r) => r.startsWith('INSUFFICIENT_DATA')));
  const bad = [cs[1], cs[0], ...cs.slice(2)];
  const inv = evaluateUniversalMarket({ symbol: 'T', timeframe: 'M15', candles: bad, config: cfgSmall(), source: 't', nowSec: at(cs) });
  assert.equal(inv.status, 'ERROR');
  assert.equal(inv.side, 'WAIT');
});

test('spread wider than the instrument maximum blocks an otherwise valid signal', () => {
  const cs = driftCandles(0.5, 220);
  const ok = evOn(cs, cfgSmall(), { spec: { maxSpread: 0.5 }, spread: 0.05 });
  assert.equal(ok.side, 'BUY');
  const wide = evOn(cs, cfgSmall(), { spec: { maxSpread: 0.5 }, spread: 5 });
  assert.equal(wide.side, 'WAIT');
  assert.ok(wide.rejectionReasons.includes('SPREAD_TOO_WIDE_FOR_INSTRUMENT'));
});

test('forming candle never changes the confirmed evaluation (only noted)', () => {
  const cs = driftCandles(0.5, 220);
  const a = evOn(cs, cfgSmall());
  const b = evOn(cs, cfgSmall(), { forming: { time: cs[cs.length - 1].time + TF, open: 1, high: 9999, low: 0.01, close: 5000 } });
  assert.equal(b.side, a.side);
  assert.equal(b.signal?.entry, a.signal?.entry);
  assert.equal(b.freshness.formingExcluded, true);
});

test('instrument spec rounding: levels snap to tick size when the spec provides one', () => {
  const ev = evOn(driftCandles(0.5, 220), cfgSmall(), { spec: { tickSize: 0.05, digits: 2 } });
  assert.ok(ev.signal);
  for (const v of [ev.signal.entry, ev.signal.stopLoss, ...ev.signal.takeProfits]) {
    assert.ok(Math.abs(v / 0.05 - Math.round(v / 0.05)) < 1e-6, `${v} on 0.05 tick`);
  }
});

test('evaluation is idempotent: identical inputs give byte-identical outputs', () => {
  const cs = driftCandles(0.5, 220);
  const a = JSON.stringify(evOn(cs, cfgSmall()));
  const b = JSON.stringify(evOn(cs, cfgSmall()));
  assert.equal(a, b);
});

test('backtest: entries fill at next-bar open, no look-ahead, prefix-stable, one position at a time', () => {
  const cs = driftCandles(0.35, 300, { start: 100 });
  const cfg = cfgSmall();
  const full = simulateUniversalHistory({ candles: cs, config: cfg, strategyId: 'trend-following', symbol: 'T', timeframe: 'M15' });
  assert.ok(full.trades.length > 0, 'fixture must produce trades');
  for (const t of full.trades) {
    assert.equal(t.entryIndex, t.signalIndex + 1);
    assert.equal(t.entryPrice, cs[t.entryIndex].open);
    assert.ok(t.exitIndex >= t.entryIndex);
    assert.ok(['STOP_LOSS', 'TAKE_PROFIT'].includes(t.exitReason));
  }
  const K = 200;
  const pref = simulateUniversalHistory({ candles: cs.slice(0, K), config: cfg, strategyId: 'trend-following', symbol: 'T', timeframe: 'M15' });
  const prefTrades = full.trades.filter((t) => t.exitIndex < K);
  assert.deepEqual(pref.trades, prefTrades, 'appending newer bars must not rewrite closed trades');
  assert.equal(simulateUniversalHistory({ candles: cs, config: cfg, strategyId: 'AUTO' }).simulated, true);
});

test('backtest costs: spread+commission+slippage deduct once per round trip in instrument pips', () => {
  const cs = driftCandles(0.35, 300, { start: 100 });
  const free = simulateUniversalHistory({ candles: cs, config: cfgSmall(), strategyId: 'trend-following', pipSize: 0.01 });
  const costly = simulateUniversalHistory({ candles: cs, config: cfgSmall({ costs: { spreadPips: 3, commissionPips: 1, slippagePips: 1 } }), strategyId: 'trend-following', pipSize: 0.01 });
  assert.equal(costly.trades.length, free.trades.length);
  assert.equal(costly.metrics.totalCostsPips, free.trades.length * 5);
  const expectedDrop = free.trades.length * 5 * 0.01;
  assert.ok(Math.abs((free.metrics.netPrice - costly.metrics.netPrice) - expectedDrop) < 1e-6);
});

test('walk-forward holdout: fixed rules, separate segments, split metadata, no blended claim', () => {
  const cs = [...driftCandles(0.4, 180, { start: 100 }), ...driftCandles(-0.4, 180, { start: 200 }).map((c, i) => ({ ...c, time: T0 + (180 + i) * TF }))];
  const wf = walkForwardUniversalHistory({ candles: cs, config: cfgSmall(), strategyId: 'AUTO', splitRatio: 0.5 });
  assert.equal(wf.splitIndex, 180);
  assert.ok(wf.inSample && wf.outOfSample);
  assert.ok(wf.note.includes('no parameter fitting') || wf.note.includes('no fitting'));
  assert.ok(wf.inSample.metrics !== null || wf.inSample.rejectionReasons.length > 0);
});

test('execution readiness: fail-closed preflight that NEVER authorizes; REAL always blocked in this phase', () => {
  const cs = driftCandles(0.5, 220);
  const sig = evOn(cs, cfgSmall()).signal;
  const none = executionReadiness({ signal: sig });
  assert.equal(none.executionAuthorized, false);
  assert.equal(none.eligibleForGatewayPreview, false);
  assert.ok(none.blockedReasons.includes('BROKER_AUTH_REQUIRED'));
  const account = { authenticated: true, mode: 'REAL', identity: { accountId: '123', server: 'X' }, balance: 1000 };
  const quote = { bid: sig.entry - 0.01, ask: sig.entry + 0.01, spread: 0.02, observedAtSec: 1000 };
  const real = executionReadiness({ signal: sig, account, quote, risk: { maxSpread: 1 }, nowSec: 1005 });
  assert.ok(real.blockedReasons.includes('REAL_TRADING_NOT_ACTIVATED'));
  assert.equal(real.executionAuthorized, false);
  const demo = executionReadiness({ signal: sig, account: { ...account, mode: 'DEMO' }, quote, risk: { maxSpread: 1 }, nowSec: 1005 });
  assert.equal(demo.eligibleForGatewayPreview, true);
  assert.equal(demo.executionAuthorized, false, 'preview eligibility is still not authorization');
  const waitSig = executionReadiness({ signal: { side: 'WAIT' }, account: { ...account, mode: 'DEMO' }, quote, risk: {}, nowSec: 1005 });
  assert.ok(waitSig.blockedReasons.includes('NO_ACTIONABLE_SIGNAL'));
});

test('scan helper dedupes identical evaluations and ranks actionable signals first', () => {
  const up = driftCandles(0.5, 220);
  const inp = { symbol: 'AAA', timeframe: 'M15', candles: up, config: cfgSmall(), source: 't', nowSec: at(up) };
  const out = scanUniversalEvaluations([inp, { ...inp }, { ...inp, symbol: 'BBB' }]);
  assert.equal(out.length, 2);
  assert.equal(out[0].side, 'BUY');
});
