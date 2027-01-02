/*
 * Mallah Unified confluence diagnostics (additive only): the S.T.D.P.E. sequence
 * (Sweep -> MSS/CHOCH -> Displacement FVG -> POI tap -> Confirmation, inside
 * premium/discount location) evaluated as OBSERVATIONAL diagnostics. These tests
 * prove the evaluator, its mirror symmetry, fail-closed hygiene, and that the
 * four mandatory signal gates and confirmation counts are untouched.
 * Deterministic synthetic fixtures only — never live-market evidence.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MALLAH_ENGINE, evaluateMallahUnified, evaluateMallahSingleTf, mallahUnavailable, selectMallahSide,
} from '../../server/lib/mallah.js';
import { gateFramesFromSets, applyGates, signalDiagnostics } from '../../server/lib/gateddecision.js';
import { analyzeTimeframe } from '../../server/lib/analyzer.js';
import { buildAnalysis, indicatorRows, confirmationCount } from '../../src/signalanalyzermodel.js';

const T0 = 1767225600; // 2026-01-01T00:00:00Z
const bars = (list, step, start = T0) => list.map((b, i) => ({ time: start + i * step, open: b[0], high: b[1], low: b[2], close: b[3] }));

/* 110-bar dealing-range prefix: decline 107.3 -> ~94.7 around a sine path. */
function prefix(n) {
  const out = []; let p = 107.3;
  for (let i = 0; i < n; i++) {
    const c = 107.3 - (i + 1) * 0.115 + Math.sin((i + 1) / 2.7) * 0.7;
    out.push([p, Math.max(p, c) + 0.35, Math.min(p, c) - 0.35, c]);
    p = c;
  }
  return out;
}
/* Equal lows 94.00 x2 (>= 8 bars apart), inducement trap, swing high 97.30, drift down. */
const segB = [
  [95.6, 95.9, 94.7, 95.0],
  [95.0, 95.3, 94.15, 94.5],
  [94.5, 94.9, 94.00, 94.4],   // L1 pivot low 94.00
  [94.4, 95.2, 94.3, 95.0],
  [95.0, 96.2, 94.8, 96.0],    // minor high 96.2
  [96.0, 96.3, 95.2, 95.5],
  [95.5, 95.7, 94.5, 94.9],
  [94.9, 95.1, 94.00, 94.6],   // L2 pivot low 94.00 (5 bars after L1 pivot index)
  [94.6, 95.4, 94.5, 95.2],
  [95.2, 96.2, 95.0, 95.9],
  [95.9, 96.9, 95.6, 95.9],    // inducement trap: high 96.9, close back below run max
  [95.9, 97.3, 95.8, 96.8],    // swing high pivot 97.30
  [96.8, 97.0, 96.2, 96.5],
  [96.5, 96.8, 95.6, 96.0],
  [96.0, 96.4, 95.1, 95.5],
  [95.5, 96.0, 94.8, 95.2],
  [95.2, 95.6, 94.5, 94.9],
  [94.9, 95.2, 94.4, 94.7],
];
/* Sweep (wick 93.3, close back) -> rally -> order block -> displacement+MSS leaving FVG 96.7-97.8. */
const segC = [
  [94.6, 94.9, 93.30, 94.80],
  [94.9, 96.6, 94.7, 96.4],
  [96.8, 96.9, 95.30, 95.6],   // order block (last down candle) 95.3-96.9
  [95.7, 96.7, 95.5, 96.4],    // small up bar, high 96.7 = FVG bottom
  [96.5, 98.6, 96.3, 98.4],    // displacement + MSS close > 97.3
  [98.5, 98.9, 97.8, 98.7],    // FVG top 97.8
];
/* Continuation (BOS) -> retrace -> POI tap -> bullish engulfing confirmation. */
const segD = [
  [98.8, 99.4, 98.2, 99.2],
  [99.0, 99.0, 98.3, 98.9],
  [98.9, 99.9, 98.4, 99.7],
  [99.8, 100.3, 99.2, 100.1],
  [100.0, 100.1, 97.4, 98.0],
  [97.4, 97.6, 96.5, 97.0],    // POI tap into zone 96.7-96.9
  [96.9, 97.8, 96.6, 97.7],    // engulfing confirmation at the POI
];
const ALL = [...prefix(110), ...segB, ...segC, ...segD];
const m15 = bars(ALL, 900);
const TAP_IDX = 110 + segB.length + segC.length + 5;
const tapTime = m15[TAP_IDX].time;

function mtfSets() {
  const m5rows = Array.from({ length: 50 }, () => [96.9, 97.2, 96.6, 97.0]);
  m5rows[47] = [97.2, 97.5, 96.8, 97.0];
  m5rows[48] = [96.9, 97.9, 96.7, 97.8]; // engulfing inside the tap window
  m5rows[49] = [97.8, 98.0, 97.5, 97.9];
  const m5 = bars(m5rows, 300, tapTime - 47 * 300);
  const m1rows = Array.from({ length: 50 }, () => [97.0, 97.2, 96.9, 97.1]);
  m1rows[49] = [97.0, 97.6, 96.95, 97.5]; // last M1 bar bullish
  const m1 = bars(m1rows, 60, tapTime - 49 * 60);
  const h1rows = [];
  { let p = 106; for (let i = 0; i < 60; i++) { const c = 106 - i * 0.28 + Math.sin(i / 3) * 1.6; h1rows.push([p, Math.max(p, c) + 0.5, Math.min(p, c) - 0.5, c]); p = c; } }
  h1rows[56] = [96.2, 96.4, 95.8, 96.2];
  h1rows[57] = [96.9, 97.0, 95.0, 96.8];
  h1rows[58] = [97.6, 97.9, 97.5, 97.7];
  h1rows[59] = [97.7, 97.9, 97.4, 97.7];
  const h1 = bars(h1rows, 3600, tapTime - 59 * 3600);
  return { m1, m5, m15, h1 };
}

/* ------------------------------------------------------------------ grades */
test('MTF scope: full sequence grades BUY A+ with OB+FVG POI and ordered references', () => {
  const r = evaluateMallahUnified(mtfSets());
  assert.equal(r.engine, MALLAH_ENGINE);
  assert.equal(r.version, 1);
  assert.equal(r.analysisOnly, true);
  assert.equal(r.executionImplied, false);
  assert.equal(r.scope, 'mtf');
  assert.equal(r.available, true);
  const b = r.buy;
  assert.equal(b.grade, 'A+');
  assert.deepEqual(b.checks, { premiumDiscount: true, sweep: true, mss: true, displacementFvg: true, poiTap: true, confirmation: true });
  assert.equal(b.bonuses.equalPoolSwept, true);
  assert.equal(b.bonuses.inducementBeforeMss, true);
  assert.equal(b.bonuses.bosAfterMss, true);
  assert.equal(b.bonuses.mtfConfirmationAgreement, true);
  assert.ok(b.bonusCount >= 2);
  assert.deepEqual(b.vetoes, []);
  assert.equal(b.nextRequiredCondition, null);
  assert.equal(b.poi.type, 'OB+FVG');
  assert.ok(b.poi.bottom < b.poi.top && b.poi.mid > b.poi.bottom && b.poi.mid < b.poi.top);
  assert.equal(b.sweep.poolLevel, 94);
  assert.equal(b.mss.level, 97.3);
  const ref = b.references;
  assert.ok(ref && ref.stop < ref.entry && ref.entry < ref.target, 'reference geometry ordered stop < entry < target');
  assert.ok(ref.rewardRiskToTarget > 0);
  assert.equal(r.sell.grade, 'B', 'the opposite side of a clean BUY sequence is no setup');
});

test('mirror: x -> 210-x with h/l swapped grades SELL A+ with mirrored references', () => {
  const mirrored = m15.map(b => ({ time: b.time, open: 210 - b.open, high: 210 - b.low, low: 210 - b.high, close: 210 - b.close }));
  const r = evaluateMallahSingleTf(mirrored, { timeframe: 'M15' });
  assert.equal(r.sell.grade, 'A+');
  assert.deepEqual(r.sell.checks, { premiumDiscount: true, sweep: true, mss: true, displacementFvg: true, poiTap: true, confirmation: true });
  const ref = r.sell.references;
  assert.ok(ref && ref.stop > ref.entry && ref.entry > ref.target, 'SELL geometry ordered target < entry < stop');
  assert.equal(ref.rewardRiskToTarget, evaluateMallahSingleTf(m15, { timeframe: 'M15' }).buy.references.rewardRiskToTarget, 'RR identical under mirror');
});

test('single-TF scope: same series grades BUY A+ (confirmation on the trigger series)', () => {
  const r = evaluateMallahSingleTf(m15, { timeframe: 'M15' });
  assert.equal(r.scope, 'single');
  assert.equal(r.buy.grade, 'A+');
  assert.equal(r.buy.checks.confirmation, true);
  assert.equal(r.buy.confirmation.kind, 'engulfing');
});

/* --------------------------------------------------------------- truncated */
test('pre-sweep truncated series: grade B with SWEEP_MISSING as the first missing step', () => {
  const linear = [];
  let p = 107;
  for (let i = 0; i < 45; i++) { linear.push([p, p + 0.3, p - 0.55, p - 0.25]); p -= 0.25; }
  const trunc = bars([...linear, ...segB.slice(0, 8)], 900); // ends at the second equal low, before any sweep
  const r = evaluateMallahSingleTf(trunc, { timeframe: 'M15' });
  assert.equal(r.available, true);
  assert.equal(r.buy.grade, 'B');
  assert.equal(r.buy.checks.premiumDiscount, true);
  assert.equal(r.buy.checks.sweep, false);
  assert.equal(r.buy.nextRequiredCondition, 'SWEEP_MISSING');
});

/* ----------------------------------------------------------------- hygiene */
test('hygiene: insufficient, disordered, and timestamp-less series fail closed unavailable', () => {
  const few = evaluateMallahSingleTf(m15.slice(0, 39), { timeframe: 'M15' });
  assert.equal(few.available, false);
  assert.match(few.reason, /INSUFFICIENT_CANDLES/);
  const disordered = m15.map(b => ({ ...b }));
  const tmp = disordered[10].time; disordered[10].time = disordered[11].time; disordered[11].time = tmp;
  const d = evaluateMallahSingleTf(disordered, { timeframe: 'M15' });
  assert.equal(d.available, false);
  assert.match(d.reason, /NON_INCREASING_TIMESTAMPS/);
  const noTimes = m15.map(({ open, high, low, close }) => ({ open, high, low, close }));
  const n = evaluateMallahSingleTf(noTimes, { timeframe: 'M15' });
  assert.equal(n.available, false);
  assert.match(n.reason, /MISSING_TIMESTAMPS/);
  const noM15 = evaluateMallahUnified({ m1: [], m5: [], h1: [] });
  assert.equal(noM15.available, false);
  assert.match(noM15.reason, /M15/);
  const u = mallahUnavailable('test reason', 'single');
  assert.deepEqual(
    { engine: u.engine, version: u.version, analysisOnly: u.analysisOnly, executionImplied: u.executionImplied, scope: u.scope, available: u.available, buy: u.buy, sell: u.sell },
    { engine: MALLAH_ENGINE, version: 1, analysisOnly: true, executionImplied: false, scope: 'single', available: false, buy: null, sell: null },
  );
});

test('selectMallahSide: preferred side wins; otherwise the higher grade (BUY on tie)', () => {
  const r = evaluateMallahUnified(mtfSets());
  assert.equal(selectMallahSide(r, 'SELL').side, 'SELL');
  assert.equal(selectMallahSide(r, null).side, 'BUY');
  assert.equal(selectMallahSide(mallahUnavailable('x'), 'BUY'), null);
});

/* ------------------------------------------------------------ gate wiring */
test('gateFramesFromSets: enumerable keys unchanged, mallah attached non-enumerably, gates intact', () => {
  const gf = gateFramesFromSets(mtfSets());
  assert.deepEqual(Object.keys(gf), ['1m', '5m', '15m']);
  assert.equal(gf.mallahUnified.buy.grade, 'A+');
  const dec = applyGates({ signal: 'BUY', confidence: 72, rationale: 'fixture', risks: [] }, { gateFrames: gf });
  assert.deepEqual(dec.gates.results.map(g => g.gate), ['structure', 'alignment', 'extension', 'rr'], 'applyGates still reports exactly the four mandatory gates');
});

test('signalDiagnostics carries mallahUnified and falls back honestly without sets', () => {
  const gf = gateFramesFromSets(mtfSets());
  const dec = applyGates({ signal: 'BUY', confidence: 72, rationale: 'fixture', risks: [] }, { gateFrames: gf });
  const diag = signalDiagnostics({ gateFrames: gf }, dec);
  assert.equal(diag.mallahUnified.available, true);
  assert.equal(diag.mallahUnified.buy.grade, 'A+');
  const bare = signalDiagnostics({}, null);
  assert.equal(bare.mallahUnified.available, false);
  assert.match(bare.mallahUnified.reason, /not carried|no M15/);
});

/* ------------------------------------------------------- Analyzer screen rows */
test('buildAnalysis carries mallahUnified; indicatorRows appends the 3 Mallah rows last', () => {
  const a = buildAnalysis({
    symbol: 'EUR/USD', timeframe: 'M15',
    history: { candles: m15, source: 'fixture' },
    analyze: analyzeTimeframe,
    nowMs: (m15[m15.length - 1].time + 900) * 1000,
  });
  assert.equal(a.status, 'AVAILABLE');
  assert.equal(a.mallahUnified.available, true);
  assert.equal(a.mallahUnified.scope, 'single');
  const rows = indicatorRows(a);
  assert.deepEqual(rows.slice(-3).map(r => r.key), ['mallahGrade', 'mallahSequence', 'mallahPoi']);
  assert.deepEqual(
    confirmationCount(rows),
    confirmationCount(rows.filter(r => !r.key.startsWith('mallah'))),
    'Mallah rows never count as confirmations',
  );
});
