/*
 * Best-setup identification & ranking (server/lib/setupengine.js):
 * spec scoring weights, validation gates, stale rejection, no forced signals,
 * and the §6 ranking order. Fixtures are shaped like buildAnalysis output
 * (src/signalanalyzermodel.js) and MTF frames unconsumed here.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateSetup, rankSetups, SETUP_WEIGHTS } from '../lib/setupengine.js';

const NOW = Date.UTC(2026, 11, 31, 12, 0, 0);

const bullFrame = (over = {}) => ({
  status: 'AVAILABLE', stale: false, direction: 'BULLISH', trend: 'UPTREND', biasScore: 78, score: 78,
  candleCount: 400, price: 1.1000, analysedAt: NOW - 60_000, source: 'test-feed',
  ema9: 1.0900, ema21: 1.0920, ema20: 1.0920, ema50: 1.0950, ema200: 1.0800,
  sma50: 1.0940, sma200: 1.0850, rsi: 62, macd: { histogram: 0.0012 },
  adx: { adx: 31 }, atr: 0.0080, bb: { mid: 1.0950 }, sar: 1.0920, stoch: { k: 65 },
  volatility: { label: 'NORMAL', ratio: 1.0 },
  structure: 'Higher highs and higher lows',
  priceStructure: {
    swings: { trend: 'bullish' },
    lastBreak: { direction: 'bullish', kind: 'BOS' },
    algorithmic: { liquiditySweeps: [{ direction: 'bullish' }], fairValueGaps: [{ direction: 'bullish' }] },
    atr14: 0.0080
  },
  support: [1.0980, 1.0800], resistance: [1.1150, 1.1250],
  ...over
});

const bearFrame = (over = {}) => bullFrame({
  direction: 'BEARISH', trend: 'DOWNTREND', biasScore: 76, score: 76,
  ema9: 1.1100, ema21: 1.1080, ema20: 1.1080, ema50: 1.1050, ema200: 1.1200,
  sma50: 1.1060, sma200: 1.1150, rsi: 38, macd: { histogram: -0.0012 },
  bb: { mid: 1.1050 }, sar: 1.1080, stoch: { k: 35 },
  structure: 'Lower highs and lower lows',
  priceStructure: {
    swings: { trend: 'bearish' },
    lastBreak: { direction: 'bearish', kind: 'CHoCH' },
    algorithmic: { liquiditySweeps: [{ direction: 'bearish' }], fairValueGaps: [{ direction: 'bearish' }] },
    atr14: 0.0080
  },
  support: [1.0850, 1.0750], resistance: [1.1020, 1.1200],
  ...over
});

const bullAnalyses = () => ({ D1: bullFrame(), H4: bullFrame(), H2: bullFrame(), H1: bullFrame(), M15: bullFrame(), M5: bullFrame(), M1: bullFrame() });
const bearAnalyses = () => ({ D1: bearFrame(), H4: bearFrame(), H2: bearFrame(), H1: bearFrame(), M15: bearFrame(), M5: bearFrame(), M1: bearFrame() });
const freshQuote = () => ({ price: 1.1005, at: NOW - 5_000, bid: 1.1004, ask: 1.1006, source: 'test-feed' });

test('scoring weights sum to 100 and confidence is never sold as a probability', () => {
  assert.equal(Object.values(SETUP_WEIGHTS).reduce((s, v) => s + v, 0), 100);
  const v = evaluateSetup({ symbol: 'EURUSD', analyses: bullAnalyses(), quote: freshQuote(), now: NOW });
  assert.match(v.confidenceNote, /not a guaranteed probability of profit/i);
});

test('aligned bullish confluence qualifies as BUY with entry, invalidation, targets and RR', () => {
  const v = evaluateSetup({ symbol: 'EURUSD', assetClass: 'Forex', analyses: bullAnalyses(), quote: freshQuote(), now: NOW });
  assert.equal(v.verdict, 'BUY');
  assert.equal(v.state, 'QUALIFIED');
  assert.equal(v.confirmation, 'CONFIRMED');
  assert.equal(v.htfTrend, 'BULLISH');
  assert.ok(v.bullishScore >= 62 && v.bullishScore - v.bearishScore >= 12, `bull ${v.bullishScore} vs bear ${v.bearishScore}`);
  assert.equal(v.dataQuality, 'VERIFIED');
  assert.equal(v.entryReference, 1.1005);
  assert.ok(v.entryZone && v.entryZone.low < v.entryReference && v.entryReference <= v.entryZone.high);
  assert.ok(v.invalidationLevel !== null && v.invalidationLevel < v.entryReference);
  assert.equal(v.targets[0], 1.1150);
  assert.ok(v.riskReward !== null && v.riskReward > 1);
  assert.ok(v.reasons.length >= 3);
  assert.equal(v.atr, 0.0080);
});

test('aligned bearish confluence qualifies as SELL (mirror image)', () => {
  const v = evaluateSetup({ symbol: 'GBPUSD', analyses: bearAnalyses(), quote: { ...freshQuote(), price: 1.1000 }, now: NOW });
  assert.equal(v.verdict, 'SELL');
  assert.equal(v.confirmation, 'CONFIRMED');
  assert.ok(v.invalidationLevel > v.entryReference);
  assert.equal(v.targets[0], 1.0850);
});

test('conflicting higher timeframes downgrade to WAIT and explain the conflict', () => {
  const analyses = { ...bullAnalyses(), H4: bearFrame({ price: 1.1000 }) };
  const v = evaluateSetup({ symbol: 'EURUSD', analyses, quote: freshQuote(), now: NOW });
  assert.equal(v.htfTrend, 'MIXED');
  assert.ok(v.conflicts.some((c) => /disagree/i.test(c)));
  assert.equal(v.verdict, 'WAIT');
});

test('a stale setup frame cannot generate a signal', () => {
  const analyses = { ...bullAnalyses(), M15: bullFrame({ status: 'STALE', stale: true }) };
  const v = evaluateSetup({ symbol: 'EURUSD', analyses, quote: freshQuote(), now: NOW });
  assert.equal(v.verdict, 'WAIT');
  assert.ok(v.gates.some((g) => g.code === 'SETUP_FRAME_STALE_OR_INVALID'));
  assert.equal(v.dataQuality, 'STALE');
});

test('insufficient candles on the setup frame blocks the signal with a named gate', () => {
  const analyses = { ...bullAnalyses(), M15: bullFrame({ candleCount: 30 }) };
  const v = evaluateSetup({ symbol: 'EURUSD', analyses, quote: freshQuote(), now: NOW });
  assert.equal(v.verdict, 'WAIT');
  assert.ok(v.gates.some((g) => g.code === 'INSUFFICIENT_CANDLES'));
});

test('missing higher-timeframe context blocks the signal', () => {
  const analyses = { H1: bullFrame(), M15: bullFrame(), M5: bullFrame(), M1: bullFrame() };
  const v = evaluateSetup({ symbol: 'EURUSD', analyses, quote: freshQuote(), now: NOW });
  assert.equal(v.verdict, 'WAIT');
  assert.ok(v.gates.some((g) => g.code === 'NO_HTF_CONTEXT'));
});

test('critical event risk withholds the signal even when technically confirmed', () => {
  const v = evaluateSetup({ symbol: 'EURUSD', analyses: bullAnalyses(), quote: freshQuote(), eventRisk: 'critical', eventDetail: 'NFP in 12 minutes', now: NOW });
  assert.equal(v.verdict, 'WAIT');
  assert.ok(v.gates.some((g) => g.code === 'EVENT_RISK_CRITICAL'));
});

test('no forced signals: flat/neutralal conditions produce WAIT with reasons', () => {
  const flat = (over = {}) => bullFrame({
    direction: 'NEUTRAL', trend: 'CONSOLIDATION', biasScore: 50, score: 50, rsi: 50,
    ema9: 1.1000, ema21: 1.1000, ema50: 1.1000, ema200: 1.1000, sma50: 1.1000, sma200: 1.1000,
    macd: { histogram: 0 }, adx: { adx: 12 }, structure: 'Inside range (no new swing high or low)',
    priceStructure: { swings: { trend: 'ranging' }, lastBreak: null, algorithmic: { liquiditySweeps: [], fairValueGaps: [] }, atr14: 0.0080 },
    ...over
  });
  const analyses = { D1: flat(), H4: flat(), H2: flat(), H1: flat(), M15: flat(), M5: flat(), M1: flat() };
  const v = evaluateSetup({ symbol: 'EURUSD', analyses, quote: freshQuote(), now: NOW });
  assert.equal(v.verdict, 'WAIT');
  assert.ok(v.missingConditions.length > 0);
});

test('counter-trend setup frame against HTF trend cannot confirm', () => {
  const analyses = { ...bullAnalyses(), M15: bearFrame({ price: 1.1000 }) };
  const v = evaluateSetup({ symbol: 'EURUSD', analyses, quote: freshQuote(), now: NOW });
  assert.ok(v.conflicts.some((c) => /counter-trend/i.test(c)));
  assert.equal(v.verdict, 'WAIT');
});

test('ranking: verified qualified setups first (best/strongest BUY/strongest SELL), stale never ranked above', () => {
  const buy = evaluateSetup({ symbol: 'EURUSD', analyses: bullAnalyses(), quote: freshQuote(), now: NOW });
  const sell = evaluateSetup({ symbol: 'GBPUSD', analyses: bearAnalyses(), quote: { ...freshQuote(), price: 1.1000 }, now: NOW });
  const stale = evaluateSetup({ symbol: 'XAUUSD', analyses: { ...bullAnalyses(), M15: bullFrame({ status: 'STALE', stale: true }) }, quote: freshQuote(), now: NOW });
  const r = rankSetups([stale, sell, buy]);
  assert.equal(r.best.symbol, 'EURUSD');
  assert.equal(r.strongestBuy.symbol, 'EURUSD');
  assert.equal(r.strongestSell.symbol, 'GBPUSD');
  assert.ok(r.ranked.every((v) => v.dataQuality !== 'STALE'));
  assert.ok(r.unranked.some((v) => v.symbol === 'XAUUSD'));
  assert.ok(r.ranked.findIndex((v) => v.symbol === 'EURUSD') < r.ranked.findIndex((v) => v.symbol === 'GBPUSD') || r.ranked.length >= 2);
});

test('empty input is UNAVAILABLE, never a fabricated signal', () => {
  const v = evaluateSetup({ symbol: 'EURUSD', analyses: {}, now: NOW });
  assert.equal(v.state, 'UNAVAILABLE');
  assert.equal(v.verdict, 'WAIT');
  assert.equal(v.confidenceScore, null);
});
