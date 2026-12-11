import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateSniperSignal, advanceSniperSignal, detectConflicts,
        SIGNAL_TIMEFRAMES, INFORMATIONAL_LABEL, SIGNAL_STATUSES} from '../lib/snipersignalstrategy.js';

// Synthetic fixtures only — no live broker, no real account, no network.
const NOW = 1800000030000;
const SOURCE = 'SYNTHETIC ACCEPTANCE FIXTURE — NOT LIVE';

function candles(timeframe = 'M1', now = NOW, side = 'BUY') {
  const step = SIGNAL_TIMEFRAMES[timeframe];
  const end = Math.floor(now / 1000 / step) * step;
  const sign = side === 'BUY' ? 1 : -1;
  return Array.from({ length: 260 }, (_, i) => {
    const p = (side === 'BUY' ? 100 : 250) + sign * (i * 0.1 + i * i * 0.001 + Math.sin(i / 4) * 0.01);
    return { time: end - (259 - i) * step, open: p - sign * 0.04, high: p + 0.08, low: p - 0.08, close: p + sign * 0.04, volume: 0 };
  });
}

const evaluate = (more = {}) => evaluateSniperSignal({ symbol: 'EUR/USD', timeframe: 'M1', candles: candles(), source: SOURCE, now: NOW, ...more });

// A. Signal alert data model — every alert must carry the required fields and a
// permanent informational label, and must never be an order or trade authorization.
test('alert carries the full informational data model and cannot be an order', () => {
  const r = evaluate();
  assert.equal(r.code, 'VALID_SETUP');
  const s = r.signal;
  for (const f of ['signal_id', 'instrument', 'broker_symbol', 'generated_at', 'direction',
    'current_quote', 'quote_timestamp', 'proposed_entry', 'proposed_take_profit',
    'proposed_stop_loss', 'expiry', 'timeframe', 'confidence', 'rationale',
    'indicators', 'market_data_source', 'informational_label', 'status', 'evidence']) {
    assert.ok(f in s, 'missing field: ' + f);
  }
  assert.equal(s.instrument, 'EUR/USD');
  assert.equal(s.broker_symbol, 'EURUSD');
  assert.equal(s.direction, s.side);
  assert.deepEqual(s.proposed_take_profit, [s.tp1, s.tp2]);
  assert.equal(s.proposed_stop_loss, s.stop_loss);
  assert.equal(s.informational_label, INFORMATIONAL_LABEL);
  assert.equal(s.executionEligible, false);
  assert.equal(s.mode, 'SIGNALS_ONLY');
  assert.ok(SIGNAL_STATUSES.includes(s.status));
  // An alert is information, not an execution request.
  assert.ok(!('submit' in s), 'alert must not carry a submit path');
  assert.ok(!('order' in s), 'alert must not carry an order path');
});

// Proposed prices must never be presented as confirmed execution prices.
test('signal proposed prices are reference levels, not confirmed execution prices', () => {
  const s = evaluate().signal;
  assert.match(s.informational_label, /NOT AN ORDER OR TRADE AUTHORIZATION/);
  assert.match(s.evidence.notice, /Analytical reference only/);
  assert.equal(s.current_quote.reference, true);
  assert.equal(s.confidence, null);
});

// B/D. Alerts cannot submit orders and must never auto-trigger submission.
test('expired alerts cannot populate an executable confirmation', () => {
  const s = evaluate().signal;
  const upd = advanceSniperSignal(s, [], NOW + SIGNAL_TIMEFRAMES.M1 * 1000 * 4);
  assert.equal(upd.status, 'EXPIRED');
  assert.match(upd.reason, /LIFETIME_ENDED/);
});

// Conflicting simultaneously-open opposite signals are flagged, never executed.
test('conflicting open signals are flagged CONFLICTED and carry no execution path', () => {
  const buy = evaluate({ timeframe: 'M1' }).signal;
  const sell = evaluate({ timeframe: 'M1', candles: candles('M1', NOW, 'SELL') }).signal;
  assert.ok(buy && sell, 'both sides must yield a valid setup');
  const flagged = detectConflicts([buy, sell]);
  assert.equal(flagged.filter(s => s.status === 'CONFLICTED').length, 2);
  for (const s of flagged) {
    assert.equal(s.executionEligible, false);
    assert.ok(!('submit' in s), 'conflicting alert must not carry a submit path');
  }
});
