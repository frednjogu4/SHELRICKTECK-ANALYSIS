import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeDecision } from '../lib/decision.js';

function det(mtfSignal = 'BUY_CONFIRMED') {
  const frame = (timeframe, biasScore = 2) => ({
    timeframe, error: null, signal: 'BUY', biasScore, trend: 'UP', currentPrice: 100,
    indicators: { atr: 2, rsi: 60, macd: { histogram: 1 }, ema20: 101, ema50: 100 },
    levels: { support: [97], resistance: [105] }
  });
  return {
    symbol: 'BTC/USD', ok: true, mtfSignal,
    analyses: { m1: frame('1m'), m5: frame('5m'), h1: frame('1h') },
    gateFrames: passingBuyFrames()
  };
}

/* Signal-gate frames (server/lib/gateddecision.js) on which a BUY at 100 passes every gate: trending
   structure, 1m/5m/15m all BUY, 0.5×ATR above EMA 200, structural RR (112 − 100) / (100 − 93) = 1.71. */
function passingBuyFrames() {
  const f = (key) => ({ key, available: true, stale: false, direction: 'BUY', score: 70, close: 100,
    indicators: { fib: { swingHigh: 112, swingLow: 95, structure: 'BULLISH_HH_HL' }, atr: 2, ema200: 99 } });
  return { '1m': f('1m'), '5m': f('5m'), '15m': f('15m') };
}

test('AI directional decision cannot override a conflicting deterministic MTF signal', () => {
  const decision = sanitizeDecision({ signal: 'SELL', confidence: 99, entry: 100, stop_loss: 102, tp1: 96, tp2: 94 }, det());
  assert.equal(decision.signal, 'WAIT');
  assert.deepEqual(decision.decision_validation.rejected_reasons, ['ai_signal_disagrees_with_deterministic_mtf', 'ai_plan_rejected_or_not_applicable']);
  assert.match(decision.rationale, /directional call withheld/);
});

test('AI cannot promote a deterministic WAIT into a directional signal', () => {
  const decision = sanitizeDecision({ signal: 'BUY', confidence: 99 }, det('NO_CONFIRMATION'));
  assert.equal(decision.signal, 'WAIT');
});

test('AI levels violating direction or minimum 1.5 RR fall back to deterministic levels', () => {
  const baseline = sanitizeDecision(null, det());
  const decision = sanitizeDecision({
    signal: 'BUY', confidence: 80, entry: 100, stop_loss: 99, tp1: 100.5, tp2: 101
  }, det());
  assert.equal(decision.signal, 'BUY');
  for (const field of ['entry', 'stop_loss', 'tp1', 'tp2']) assert.equal(decision[field], baseline[field], field);
  assert.ok(decision.atr_target_ratio >= 1.5);
  /* Owner option 2 (25 Dec 2026): trend-aligned BUY uses a measured-move target. */
  assert.equal(decision.rrr, 4.14, 'rrr is the structural reward:risk the gates measured');
});

test('AI levels with valid direction and RR are accepted and RR is recomputed', () => {
  const decision = sanitizeDecision({
    signal: 'BUY', confidence: 82, entry: 100, stop_loss: 98, tp1: 103, tp2: 106
  }, det());
  assert.equal(decision.signal, 'BUY');
  assert.equal(decision.atr_target_ratio, 1.5, 'the plan\'s TP1 / stop ratio is recomputed');
  assert.equal(decision.rrr, 4.14, 'rrr stays the structural reward:risk');
});

test('a BUY the signal gates block stays WAIT whatever the AI says', () => {
  const blocked = det();
  blocked.gateFrames = { ...passingBuyFrames(), '5m': { ...passingBuyFrames()['5m'], direction: 'SELL' } };
  const decision = sanitizeDecision({ signal: 'BUY', confidence: 95, entry: 100, stop_loss: 98, tp1: 103, tp2: 106 }, blocked);
  assert.equal(decision.signal, 'WAIT');
  assert.equal(decision.gates.actionable, false);
  assert.deepEqual(decision.gates.reasons, ['TF conflict']);
  assert.deepEqual(decision.decision_validation.rejected_reasons.includes('ai_signal_disagrees_with_deterministic_mtf'), true);
});
