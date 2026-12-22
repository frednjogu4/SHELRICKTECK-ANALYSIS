import test from 'node:test';
import assert from 'node:assert/strict';
import { atrUnitFromReading, riskTemplateLevels, templateEntry, TEMPLATE_STOP_ATR, TEMPLATE_TP1_R, TEMPLATE_TP2_R } from '../../src/levelstemplate.js';
import { localDecision, technicalDecision } from '../../server/lib/localdecision.js';

test('template distances: stop 1.5 ATR, TP1 above the 2.0 net reward:risk floor, TP2 further out', () => {
  assert.equal(TEMPLATE_STOP_ATR, 1.5);
  assert.ok(TEMPLATE_TP1_R > 2 && TEMPLATE_TP2_R > TEMPLATE_TP1_R);
});

test('ATR unit is read back from both shapes the deterministic decision produces', () => {
  const analyses = (signal, atr) => ({ m1: { signal, biasScore: 3, currentPrice: 3700, indicators: { atr } }, m5: { signal, biasScore: 3, currentPrice: 3700, indicators: { atr } }, h1: { signal, biasScore: 3, currentPrice: 3700, indicators: { atr } } });
  const wait = localDecision({ symbol: 'XAU/USD', mtfSignal: 'NO_ALIGNMENT', analyses: analyses('WAIT', 4) });
  assert.equal(wait.signal, 'WAIT');
  assert.equal(atrUnitFromReading(wait), 4);
  const buy = technicalDecision({ symbol: 'XAU/USD', mtfSignal: 'BUY_CONFIRMED', analyses: analyses('BUY', 4) });
  assert.equal(buy.signal, 'BUY');
  assert.ok(Math.abs(atrUnitFromReading(buy) - 4) < 1e-9);
  assert.ok(Math.abs(atrUnitFromReading({ ...buy, atr_unit: undefined }) - 4) < 1e-9, 'BUY/SELL shape without atr_unit');
  /* No gate frames on this hand-made analysis: the published reading is a gate-withheld WAIT carrying the
     BUY levels. Its unit still reads back (atr_unit), never guessed from the shape. */
  const withheld = localDecision({ symbol: 'XAU/USD', mtfSignal: 'BUY_CONFIRMED', analyses: analyses('BUY', 4) });
  assert.equal(withheld.signal, 'WAIT');
  assert.ok(Math.abs(atrUnitFromReading(withheld) - 4) < 1e-9);
});

test('no unit is invented from errors, missing levels or a reading of another shape', () => {
  for (const sig of [null, {}, { error: 'FEED_ERROR', entry: 1, stop_loss: 0.9, tp1: 1.1 }, { signal: 'WAIT', entry: null, stop_loss: null },
    { signal: 'WAIT', entry: 100, stop_loss: 99, tp1: 103 }, { signal: 'WAIT', entry: 100, stop_loss: 100, tp1: 100 }, { signal: 'BUY', entry: true, stop_loss: 99 }]) {
    assert.equal(atrUnitFromReading(sig), null, JSON.stringify(sig));
  }
});

test('BUY and SELL templates sit on the correct sides and keep their R multiples after rounding', () => {
  const buy = riskTemplateLevels({ side: 'BUY', entry: 3705.38, unit: 4, digits: 2 });
  assert.deepEqual([buy.sl, buy.tp1, buy.tp2], [3699.38, 3720.38, 3729.38]);
  assert.ok(Math.abs(buy.rr1 - 2.5) < 1e-6 && Math.abs(buy.rr2 - 4) < 1e-6);
  const sell = riskTemplateLevels({ side: 'SELL', entry: 1.0776, unit: 0.0008, digits: 5 });
  assert.deepEqual([sell.sl, sell.tp1, sell.tp2], [1.0788, 1.0746, 1.0728]);
  assert.ok(sell.sl > 1.0776 && sell.tp1 < 1.0776 && sell.tp2 < sell.tp1);
});

test('invalid side, price, unit or a rounding collapse returns null instead of levels', () => {
  assert.equal(riskTemplateLevels({ side: 'HOLD', entry: 100, unit: 1 }), null);
  assert.equal(riskTemplateLevels({ side: 'BUY', entry: 0, unit: 1 }), null);
  assert.equal(riskTemplateLevels({ side: 'BUY', entry: 100, unit: -1 }), null);
  assert.equal(riskTemplateLevels({ side: 'BUY', entry: 100, unit: 0.0001, digits: 2 }), null);
  assert.equal(riskTemplateLevels({ side: 'SELL', entry: 1, unit: 1, digits: 2 }), null, 'a SELL target below zero');
});

test('entry reference prefers the fresh broker quote for the side, then the live price, then the reading', () => {
  assert.deepEqual(templateEntry({ side: 'BUY', brokerBid: 1.1, brokerAsk: 1.2, livePrice: 1.15 }), { price: 1.2, source: 'Exness quote' });
  assert.deepEqual(templateEntry({ side: 'SELL', brokerBid: 1.1, brokerAsk: 1.2, livePrice: 1.15 }), { price: 1.1, source: 'Exness quote' });
  assert.deepEqual(templateEntry({ side: 'BUY', brokerBid: null, brokerAsk: null, livePrice: 1.15 }), { price: 1.15, source: 'live price' });
  assert.deepEqual(templateEntry({ side: 'BUY', livePrice: null, readingPrice: 1.14 }), { price: 1.14, source: 'analysis price' });
  assert.equal(templateEntry({ side: 'BUY' }), null);
});
