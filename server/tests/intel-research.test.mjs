/* Market Intelligence — research module: no look-ahead, chronological splits, reproducible metrics. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { walkForward, chronologicalSplit, metrics, calibration, researchReport, outcomeLabel, inputsHash } from '../lib/intel/research.js';
import { series, NOW } from './helpers/intel-fixtures.mjs';
import { outcomePath } from '../lib/intel/outcomes.js';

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

const replayBar = (i, close, { open = close, high = close + 0.5, low = close - 0.5 } = {}) => ({ time: NOW / 1000 - 121 * 3600 + i * 3600, open, high, low, close, volume: null });
function replayHistory(direction = 'BUY') {
  const prior = Array.from({ length: 121 }, (_, i) => { const p = direction === 'BUY' ? 80 + i / 6 : 120 - i / 6; return replayBar(i, p, { open: p - (direction === 'BUY' ? 0.1 : -0.1), high: p + 0.4, low: p - 0.4 }); });
  return [...prior, replayBar(121, direction === 'BUY' ? 108 : 92, { open: 100, high: direction === 'BUY' ? 110 : 105, low: direction === 'BUY' ? 95 : 90 }), replayBar(122, direction === 'BUY' ? 102 : 98, { open: direction === 'BUY' ? 108 : 92, high: direction === 'BUY' ? 108 : 99, low: direction === 'BUY' ? 97 : 91 }), replayBar(123, direction === 'BUY' ? 104 : 96, { open: direction === 'BUY' ? 102 : 98, high: direction === 'BUY' ? 105 : 100, low: direction === 'BUY' ? 99 : 95 })];
}

test('outcome paths expose observed gaps but never infer missing bars or invalid outcomes', () => {
  const path=replayHistory().slice(121),base=path[0].time-3600;
  const full=outcomePath(100,path,{sec:3600,baseTime:base,classification:'BUY',horizonBars:3});assert.equal(full.pathValid,true);assert.equal(full.pathGaps,0);assert.equal(full.observedBars,3);assert.equal(full.mfePct,10);
  assert.equal(outcomePath(100,path.slice(0,2),{sec:3600,baseTime:base,classification:'BUY',horizonBars:3}).pathValid,false);
  const gappy=[path[0],{...path[1],time:path[1].time+3600}, {...path[2],time:path[2].time+3600}];const observed=outcomePath(100,gappy,{sec:3600,baseTime:base,classification:'SELL',horizonBars:null});assert.equal(observed.pathValid,true);assert.equal(observed.pathGaps,1);assert.equal(observed.observedBars,3);assert.equal(observed.mfePct,5);assert.equal(observed.maePct,10);
  assert.equal(outcomePath(100,[path[0],path[0]],{sec:3600,baseTime:base,horizonBars:null}).pathValid,false);assert.equal(outcomePath(100,[{...path[0],close:NaN}],{sec:3600,baseTime:base,horizonBars:null}).pathValid,false);assert.equal(outcomePath(0,path,{sec:3600,baseTime:base,horizonBars:null}).pathValid,false);
  const up={...path[0],open:101,high:102,low:101,close:102};assert.equal(outcomePath(100,[up],{sec:3600,baseTime:base,classification:'BUY'}).maePct,0);assert.equal(outcomePath(100,[up],{sec:3600,baseTime:base,classification:'SELL'}).mfePct,0);assert.equal(outcomePath(100,[up],{sec:3600,baseTime:base,classification:'WAIT'}).pathDrawdownPct,null);
});

test('replay computes movement, directional MFE/MAE and close-only drawdown without inventing intrabar order', () => {
  for (const direction of ['BUY', 'SELL']) {
    const base = replayHistory(direction), result = walkForward({ instrument: INST, candlesByTf: { H1: base }, analysisTimeframe: 'H1', horizonBars: 3, warmup: 120 });
    assert.equal(result.ok, true); assert.equal(result.points.length, 1); const p = result.points[0];
    assert.equal(p.classification, direction === 'BUY' ? 'BULLISH' : 'BEARISH'); assert.equal(p.pathValid, true); assert.equal(p.pathGaps, 0);
    assert.equal(p.movementPct, 4); assert.equal(p.forwardReturnPct, direction === 'BUY' ? 4 : -4); assert.equal(p.maxUpPct, direction === 'BUY' ? 10 : 5); assert.equal(p.maxDownPct, direction === 'BUY' ? 5 : 10); assert.equal(p.mfePct, 10); assert.equal(p.maePct, 5);
    assert.ok(Math.abs(p.pathDrawdownPct - (direction === 'BUY' ? (108 - 102) / 108 * 100 : (98 - 92) / 92 * 100)) < 1e-9);
  }
});

test('replay reports session gaps, rejects corrupt primary history and keeps invalid context separate', () => {
  const base = replayHistory(), gappy = [...base.slice(0, 122), { ...base[122], time: base[122].time + 3600 }, { ...base[123], time: base[123].time + 3600 }];
  const result = walkForward({ instrument: INST, candlesByTf: { H1: gappy }, analysisTimeframe: '1H', horizonBars: 3, warmup: 120 });
  assert.equal(result.points[0].pathValid, true); assert.equal(result.points[0].pathGaps, 1);
  const invalid = walkForward({ instrument: INST, candlesByTf: { H1: [...base.slice(0, 50), base[49], ...base.slice(50)] }, analysisTimeframe: 'H1', horizonBars: 3, warmup: 120 }); assert.equal(invalid.reason, 'INVALID_CANDLES');
  const context = walkForward({ instrument: INST, candlesByTf: { H1: base, D1: [{ time: 1, open: 1, high: 0, low: 2, close: 1 }] }, analysisTimeframe: 'H1', horizonBars: 3, warmup: 120 }); assert.equal(context.ok, true); assert.equal(context.points[0].classification, 'BULLISH');
  assert.equal(walkForward({ instrument: INST, candlesByTf: { H1: base, '1H': base }, analysisTimeframe: 'H1', horizonBars: 3, warmup: 120 }).reason, 'INVALID_TIMEFRAME');
});

test('replay metrics exclude invalid, stale and unavailable readings and expose sample/grouping', () => {
  const pts = [{ classification: 'BULLISH', signalClassification: 'BUY', label: 'UP', forwardReturnPct: 4, movementPct: 4, mfePct: 10, maePct: 5, pathDrawdownPct: 2 }, { classification: 'UNAVAILABLE', signalClassification: 'INVALID_DATA', label: 'UP', forwardReturnPct: 100 }, { classification: 'WAIT', signalClassification: 'STALE', label: 'DOWN' }, { classification: 'UNAVAILABLE', signalClassification: 'UNAVAILABLE', label: 'FLAT' }, { classification: 'BEARISH', signalClassification: 'SELL', label: 'DOWN', pathValid: false }];
  const m = metrics(pts); assert.equal(m.observations, 5); assert.equal(m.evaluated, 1); assert.equal(m.invalid, 2); assert.equal(m.stale, 1); assert.equal(m.unavailable, 1); assert.equal(m.skipped, 4); assert.equal(m.averageMovementPct.mean, 4); assert.equal(m.averageMfePct.mean, 10); assert.equal(m.averageMaePct.mean, 5); assert.equal(m.maxPathDrawdownPct, 2);
  const h = history(180), a = researchReport({ instrument: INST, candlesByTf: h, analysisTimeframe: 'H1', horizonBars: 3, step: 2, warmup: 120 });
  assert.equal(a.sample.instrument, 'EUR/USD'); assert.equal(a.sample.timeframe, '1H'); assert.ok(a.sample.period.from && a.sample.period.to); assert.ok(a.byTimeframe['1H']); assert.ok(a.byInstrument['EUR/USD']); assert.ok(a.bySignalClassification); assert.ok(a.assumptions.some(x => x.includes('Invalid')));
  assert.equal(inputsHash({ H1: h['1H'] }), inputsHash({ '1H': h['1H'] })); assert.notEqual(inputsHash({ H1: h['1H'] }), inputsHash({ H1: h['1H'].map((c, i) => i === 0 ? { ...c, volume: 1 } : c) }));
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
