/*
 * Technical Signal repair (2027-01-01): regression coverage for the
 * all-markets WAIT investigation.
 *
 * Deterministic SYNTHETIC fixtures only — generated candles through the real
 * pipeline (closedCandleSets -> runDeterministicAnalysis -> localDecision ->
 * signal gates), never live-market verification. Covers: confirmed bullish /
 * bearish evidence passing every gate, conflicting timeframes, the 1m-WAIT
 * alignment exception side bug, insufficient candles, stale frames, invalid
 * OHLC (INVALID_DATA, never ordinary WAIT), flat ATR fail-closed, RR
 * rejection, diagnostics payload completeness, EMA21 parity, and the
 * Technical Signal card's INVALID DATA state.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'tech-signal-repair-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, [
  `export { runDeterministicAnalysis, analyzeTimeframe, waitReason } from ${JSON.stringify(join(root, 'server/lib/analyzer.js'))};`,
  `export { localDecision } from ${JSON.stringify(join(root, 'server/lib/localdecision.js'))};`,
  `export { applyGates, gateFramesFromSets, signalDiagnostics, TIMEFRAME_CONTRACT } from ${JSON.stringify(join(root, 'server/lib/gateddecision.js'))};`,
  `export { alignmentGate, extensionGate, evaluateSignalGates } from ${JSON.stringify(join(root, 'server/lib/signalgates.js'))};`,
  `export { evaluateSingleTimeframe } from ${JSON.stringify(join(root, 'server/lib/tfevaluation.js'))};`,
  `export { ema } from ${JSON.stringify(join(root, 'server/lib/indicators.js'))};`,
  `export { closedCandleSets } from ${JSON.stringify(join(root, 'server/lib/closedcandles.js'))};`,
  `export { techCardOf } from ${JSON.stringify(join(root, 'src/proscalper/technical.ts'))};`,
].join('\n'));
const out = join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'neutral', outfile: out, logLevel: 'silent', nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

/* ---------------------------------------------------------- fixture builder */
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) / 4294967296); }; }
function gauss(r) { const u = Math.max(1e-12, r()), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
const BASE = 1.08, T0 = 1750000000 - (1750000000 % 3600);
function buildPath(seed, segs) {
  const r = rng(seed), out = []; let p = 1;
  for (const [n, drift, vol] of segs) for (let i = 0; i < n; i++) {
    const o = p; p = p * (1 + drift + vol * gauss(r));
    out.push({ o: o * BASE, h: Math.max(o, p) * BASE * (1 + Math.abs(gauss(r)) * vol * 0.4), l: Math.min(o, p) * BASE * (1 - Math.abs(gauss(r)) * vol * 0.4), c: p * BASE });
  }
  return out;
}
function agg(path, per, count, tShift = 0) {
  const rows = []; const lastStartMin = path.length - 1;
  for (let k = count - 1; k >= 0; k--) {
    const startMin = Math.floor((lastStartMin - k * per) / per) * per;
    const slice = path.slice(startMin, startMin + per); if (!slice.length) continue;
    rows.push({ time: T0 + startMin * 60 + tShift, open: slice[0].o, high: Math.max(...slice.map(b => b.h)), low: Math.min(...slice.map(b => b.l)), close: slice.at(-1).c });
  }
  return rows;
}
const BUY_SEGS = [[7300, 0, 0.00022], [450, -0.00003, 0.00020], [300, 0.000045, 0.00017]];
function mirror(path) { // exact bullish->bearish mirror around the 1.0 relative start
  return path.map(b => ({ o: (2 - b.o / BASE) * BASE, h: (2 - b.l / BASE) * BASE, l: (2 - b.h / BASE) * BASE, c: (2 - b.c / BASE) * BASE }));
}
function runPipeline(path, { m15Shift = 0, m1Count = 120 } = {}) {
  const sets = { m1: agg(path, 1, m1Count), m5: agg(path, 5, 120), h1: agg(path, 60, 120), m15: agg(path, 15, 240, m15Shift) };
  const closed = M.closedCandleSets(sets);
  const det = M.runDeterministicAnalysis('EUR/USD', closed.sets, { current: closed.current });
  const dec = M.localDecision(det);
  return { det, dec, diag: M.signalDiagnostics(det, dec), closed };
}
const buyPath = () => buildPath(108, BUY_SEGS);

/* ------------------------------------------------------- confirmed evidence */
test('confirmed bullish evidence passes every gate and publishes BUY', () => {
  const { det, dec } = runPipeline(buyPath());
  assert.equal(det.mtfSignal, 'BUY_CONFIRMED');
  assert.equal(dec.signal, 'BUY');
  assert.equal(dec.gates.actionable, true);
  assert.deepEqual(dec.gates.failed, []);
  assert.equal(dec.gates.results.length, 4);
  assert.ok(dec.gates.results.every(g => g.pass), 'all four gates pass');
});

test('confirmed bearish evidence (mirror fixture) passes every gate and publishes SELL', () => {
  const { det, dec } = runPipeline(mirror(buyPath()));
  assert.equal(det.mtfSignal, 'SELL_CONFIRMED');
  assert.equal(dec.signal, 'SELL');
  assert.equal(dec.gates.actionable, true);
});

test('diagnostics carry every timeframe, indicator values, all gate outcomes', () => {
  const { diag } = runPipeline(buyPath());
  assert.match(diag.contract, /M1\/M5\/H1/);
  assert.match(diag.contract, /M1\/M5\/M15/);
  for (const k of ['1m', '5m', '15m', 'h1']) assert.ok(diag.frames[k], `frame ${k} present`);
  const ctx = diag.frames['15m'].indicators;
  for (const f of ['ema9', 'ema21', 'ema50', 'ema200', 'rsi', 'macdHist', 'atr']) assert.equal(typeof ctx[f], 'number', `15m ${f} numeric`);
  assert.equal(ctx.structure, 'BULLISH_HH_HL');
  assert.equal(diag.initialDirection, 'BUY');
  assert.equal(diag.finalSignal, 'BUY');
  assert.equal(diag.gates.results.length, 4);
  assert.deepEqual(diag.gates.results.map(g => g.gate), ['structure', 'alignment', 'extension', 'rr']);
});

test('conflicting timeframes publish WAIT with EVERY failed gate named', () => {
  const path = buildPath(108, [[7300, 0, 0.00022], [450, -0.00003, 0.00020], [450, 0.000045, 0.00017]]);
  const { det, dec, diag } = runPipeline(path);
  assert.equal(dec.signal, 'WAIT');
  assert.equal(diag.gates.failed.length >= 1, true);
  const wr = M.waitReason(det, {}, dec);
  assert.equal(wr.code, 'GATE_BLOCKED');
  assert.ok(diag.gates.results.length === 4, 'all gate outcomes present, pass or fail');
});

/* ------------------------------------------- alignment exception regression */
test('alignment: 1m WAIT exception is side-correct (the TSI repair bug)', () => {
  const mk = (m1) => ({
    '1m': { key: '1m', available: true, direction: 'WAIT', ...m1 },
    '5m': { key: '5m', available: true, direction: 'BUY', score: 80, buyStrength: 80, sellStrength: 10 },
    '15m': { key: '15m', available: true, direction: 'BUY', score: 80, buyStrength: 80, sellStrength: 10 },
  });
  // 1m leans SELL (sellStrength 70) but WAIT: must NOT confirm a BUY.
  assert.equal(M.alignmentGate({ direction: 'BUY', frames: mk({ score: 70, buyStrength: 20, sellStrength: 70 }) }).pass, false);
  // 1m leans BUY with strength 51: tolerated.
  assert.equal(M.alignmentGate({ direction: 'BUY', frames: mk({ score: 51, buyStrength: 51, sellStrength: 20 }) }).pass, true);
  // Legacy score-only frames (no strengths) keep the documented fallback.
  assert.equal(M.alignmentGate({ direction: 'BUY', frames: mk({ score: 51 }) }).pass, true);
  assert.equal(M.alignmentGate({ direction: 'BUY', frames: mk({ score: 50 }) }).pass, false);
});

test('EMA crossover vote: a clean rising series evaluates BUY on one timeframe', () => {
  const rows = agg(buyPath(), 15, 240);
  const ev = M.evaluateSingleTimeframe(rows, '15m');
  assert.equal(ev.available, true);
  assert.equal(ev.direction, 'BUY');
  assert.ok(ev.indicators.ema9 > ev.indicators.ema20, 'EMA9 above EMA20 in the rise');
});

test('EMA21 parity: timeframe evaluator matches the shared indicator library', () => {
  const rows = agg(buyPath(), 15, 240);
  const closes = rows.map(c => c.close);
  const ev = M.evaluateSingleTimeframe(rows, '15m');
  assert.equal(ev.indicators.ema21, M.ema(closes, 21));
  assert.equal(ev.indicators.ema9, M.ema(closes, 9));
  assert.equal(ev.indicators.ema200, M.ema(closes, 200));
});

/* -------------------------------------------------- data integrity failures */
test('insufficient candles: the short frame is unavailable and named, never substituted', () => {
  const { det, diag } = runPipeline(buyPath(), { m1Count: 20 });
  assert.ok(det.analyses.m1.error, 'm1 abstains with an error');
  assert.equal(diag.frames['1m'].available, false);
  assert.match(diag.frames['1m'].reason || '', /Insufficient/);
});

test('stale context frame: fails closed as unavailable, individually named', () => {
  const path = buyPath();
  const sets = { m1: agg(path, 1, 120), m5: agg(path, 5, 120), h1: agg(path, 60, 120), m15: agg(path, 15, 240, -3 * 3600) };
  const frames = M.gateFramesFromSets(sets);
  assert.equal(frames['15m'].stale, true);
  const al = M.alignmentGate({ direction: 'BUY', frames });
  assert.equal(al.pass, false);
  assert.ok(al.conflicts.includes('15m unavailable'), 'stale 15m named individually');
});

test('invalid OHLC: integrity failure is INVALID_DATA, never an ordinary WAIT', () => {
  const path = buyPath();
  const bad = path.map((b, i) => i === path.length - 30 ? { ...b, h: b.c - 0.001 } : b); // high below close, inside the finished window
  const sets = { m1: agg(bad, 1, 120), m5: agg(bad, 5, 120), h1: agg(bad, 60, 120), m15: agg(bad, 15, 240) };
  const closed = M.closedCandleSets(sets);
  const det = M.runDeterministicAnalysis('EUR/USD', closed.sets, { current: closed.current });
  assert.match(det.analyses.m1.error || '', /Invalid candle integrity/, 'the corrupt 1m row rejects the timeframe');
  // Every timeframe failing integrity maps to INVALID_DATA (unit level: aggregation can mask
  // a single corrupt bar in higher frames, which is exactly why each frame reports its own error).
  const detBad = { mtfSignal: 'NO_CONFIRMATION', analyses: {
    m1: { error: 'Invalid candle integrity (timestamp, OHLC, or volume).', timeframe: '1m', have: 110, required: 50 },
    m5: { error: 'Invalid candle integrity (timestamp, OHLC, or volume).', timeframe: '5m', have: 110, required: 50 },
    h1: { error: 'Invalid indicator output (EMA, RSI, MACD, ATR, or Bollinger Bands).', timeframe: '1h', have: 110, required: 50 },
  } };
  const wr = M.waitReason(detBad, {}, null);
  assert.equal(wr.code, 'INVALID_DATA');
  assert.match(wr.detail, /integrity/);
});

test('empty feeds stay FEED_ERROR (absence is not invalid data)', () => {
  const det = M.runDeterministicAnalysis('EUR/USD', {}, { current: false });
  const wr = M.waitReason(det, {}, M.localDecision(det));
  assert.equal(wr.code, 'FEED_ERROR');
});

test('flat candles: zero ATR fails the extension gate closed', () => {
  const g = M.extensionGate({ direction: 'BUY', price: 100, ema200: 100, atr: 0 });
  assert.equal(g.pass, false);
  assert.equal(g.code, 'EXTENSION_UNAVAILABLE');
});

test('reward:risk rejection: confirmed direction withheld with the RR gate named', () => {
  const path = buildPath(108, [[7300, 0, 0.00022], [450, -0.00003, 0.00020], [450, 0.000045, 0.00017]]);
  const { dec, diag } = runPipeline(path);
  assert.equal(dec.signal, 'WAIT');
  assert.ok(diag.gates.failed.some(f => f.code === 'RR_BELOW_MIN'));
  const rr = diag.gates.results.find(g => g.gate === 'rr');
  assert.equal(rr.pass, false);
});

/* ------------------------------------------------------------ card display */
test('card: INVALID_DATA is its own state — no score, no lean, no WAIT wording', () => {
  const card = M.techCardOf({
    symbol: 'EUR/USD', name: 'Euro', category: 'FX', digits: 5, scanFailed: false,
    liveScore: null, note: '',
    reading: { signal: 'WAIT', confidence: 15, wait_reason: 'INVALID_DATA', wait_detail: 'Candle integrity failure.', ts: 1750000000000 / 1000, data_source: 'test' },
  });
  assert.equal(card.state, 'INVALID DATA');
  assert.equal(card.signal, '—');
  assert.equal(card.confidence, null);
  assert.equal(card.lean, null);
});

test('card: diagnostics payload passes through untouched for the panel', () => {
  const diagnostics = { contract: 'x', frames: {}, initialDirection: 'BUY', finalSignal: 'WAIT', gates: null };
  const card = M.techCardOf({
    symbol: 'EUR/USD', name: 'Euro', category: 'FX', digits: 5, scanFailed: false,
    liveScore: null, note: '',
    reading: { signal: 'WAIT', confidence: 30, wait_reason: 'GATE_BLOCKED', wait_detail: 'blocked', ts: 1750000000, data_source: 'test', diagnostics },
  });
  assert.equal(card.diagnostics, diagnostics);
  assert.equal(card.state, 'WAIT');
});

test('card: a gated BUY keeps its levels hidden (WAIT carries no entry/stop/target)', () => {
  const card = M.techCardOf({
    symbol: 'EUR/USD', name: 'Euro', category: 'FX', digits: 5, scanFailed: false,
    liveScore: null, note: '',
    reading: { signal: 'WAIT', bias: 'bullish', confidence: 45, entry: 1.08, stop_loss: 1.07, tp1: 1.09, wait_reason: 'GATE_BLOCKED', wait_detail: 'blocked', ts: 1750000000, data_source: 'test' },
  });
  assert.equal(card.signal, 'WAIT');
  assert.equal(card.levels, null);
  assert.equal(card.lean, 'up');
});
