/* Market Intelligence — research module: no look-ahead, chronological splits, reproducible metrics. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { walkForward, chronologicalSplit, metrics, calibration, researchReport, outcomeLabel, inputsHash } from '../lib/intel/research.js';
import { series, NOW } from './helpers/intel-fixtures.mjs';

const INST = { symbol: 'EUR/USD', category: 'forex', volumeKind: 'unavailable' };
function history(n1h = 420, nowMs = NOW) {
  return {
    '1D': series(86400, 200, { drift: 0.002, seed: 5, nowMs }),
    '4H': series(14400, 300, { drift: 0.001, seed: 6, nowMs }),
    '1H': series(3600, n1h, { drift: 0.0004, seed: 9, nowMs, noise: 0.006 })
  };
}

test('no look-ahead: readings at shared bars are identical with and without the future history', () => {
  const full = history();
  const cut = Object.fromEntries(Object.entries(full).map(([tf, rows]) => [tf, rows.filter((c) => c.time + (tf === '1D' ? 86400 : tf === '4H' ? 14400 : 3600) <= full['1H'][340].time + 3600)]));
  const a = walkForward({ instrument: INST, candlesByTf: full, analysisTimeframe: '1H', horizonBars: 6, step: 10, warmup: 120 });
  const b = walkForward({ instrument: INST, candlesByTf: cut, analysisTimeframe: '1H', horizonBars: 6, step: 10, warmup: 120 });
  assert.ok(a.ok && b.ok);
  const shared = b.points.filter((p) => p.index + 6 < cut['1H'].length);
  assert.ok(shared.length >= 10);
  for (const p of shared) {
    const q = a.points.find((x) => x.index === p.index);
    assert.equal(q.classification, p.classification);
    assert.equal(q.evidenceScore, p.evidenceScore);
    assert.equal(q.confidence, p.confidence);
  }
});

test('chronological split: ordered, non-overlapping, embargoed', () => {
  const pts = Array.from({ length: 100 }, (_, i) => ({ index: i, time: i }));
  const s = chronologicalSplit(pts, { train: 0.6, validation: 0.2, gap: 5 });
  assert.equal(s.train.at(-1).index, 54); assert.equal(s.validation[0].index, 60);
  assert.equal(s.validation.at(-1).index, 74); assert.equal(s.test[0].index, 80);
  assert.ok(s.train.at(-1).time < s.validation[0].time && s.validation.at(-1).time < s.test[0].time);
});

test('metrics: hand-checked confusion, precision, recall, error rates, directional accuracy', () => {
  const P = (classification, label, forwardReturnPct, confidence = 50) => ({ classification, label, forwardReturnPct, confidence });
  const pts = [P('BULLISH', 'UP', 1), P('BULLISH', 'DOWN', -1), P('BULLISH', 'FLAT', 0.1), P('BEARISH', 'DOWN', -2), P('NEUTRAL', 'UP', 1), P('WAIT', 'FLAT', 0), P('NEUTRAL', 'FLAT', 0)];
  const m = metrics(pts);
  assert.equal(m.evaluated, 7); assert.equal(m.directionalCalls, 4);
  assert.equal(m.precision.BULLISH, 0.3333); assert.equal(m.precision.BEARISH, 1);
  assert.equal(m.recall.BULLISH, 0.5); assert.equal(m.recall.BEARISH, 0.5);
  assert.equal(m.falsePositiveRate, 0.5);           // 2 of 4 calls wrong
  assert.equal(m.falseNegativeRate, 0.25);          // 1 of 4 real moves not called
  assert.equal(m.directionalAccuracy, 0.75);        // sign right on 3 of 4 calls (the FLAT +0.1 counts)
  assert.equal(m.accuracy, 0.5714);                 // 2 directional hits + 2 non-calls on FLAT, of 7
  assert.deepEqual(m.confusion.BULLISH, { UP: 1, DOWN: 1, FLAT: 1 });
  const cal = calibration([P('BULLISH', 'UP', 1, 10), P('BULLISH', 'DOWN', -1, 15), P('BEARISH', 'DOWN', -1, 85)]);
  assert.deepEqual(cal[0], { bin: '0-20', n: 2, observedHitRate: 0.5 });
  assert.deepEqual(cal[4], { bin: '80-100', n: 1, observedHitRate: 1 });
  assert.equal(outcomeLabel(100, 101, 1, 0.5), 'UP'); assert.equal(outcomeLabel(100, 100.2, 1, 0.5), 'FLAT'); assert.equal(outcomeLabel(100, 99, 0, 0.5), null);
});

test('report: reproducible (same inputs -> same hash and metrics), baseline included, disclaimer present', () => {
  const h = history(380);
  const a = researchReport({ instrument: INST, candlesByTf: h, analysisTimeframe: '1H', horizonBars: 6, step: 5, warmup: 120 });
  const b = researchReport({ instrument: INST, candlesByTf: history(380), analysisTimeframe: '1H', horizonBars: 6, step: 5, warmup: 120 });
  assert.equal(a.ok, true);
  assert.deepEqual(a, b);
  assert.equal(a.inputsSha256, inputsHash(h));
  for (const seg of ['train', 'validation', 'test']) { assert.ok(a.segments[seg].engine); assert.ok(a.segments[seg].naiveBaseline); }
  assert.match(a.disclaimer, /does not guarantee future results/);
  assert.match(a.calibration.note, /not calibrated/);
  assert.equal(researchReport({ instrument: INST, candlesByTf: { '1H': h['1H'].slice(0, 50) }, analysisTimeframe: '1H' }).ok, false);
});
