/*
 * MEGA PRO wiring: the shared pure trend core (server/lib/trendcore.js) inside the
 * Sniper Desk decision (src/sniperdesk/decision.ts) and the Chart Desk trend view
 * (src/chartdesk/trendview.ts). Bundled with esbuild as the other desk tests do.
 *
 * Fixture: the tuned reversal series from the trend-engine suites — EMA21×EMA50
 * crosses UP at bar 158 and the first fully confirmed BUY is bar 159 (M15).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'trend-desk-wiring-'));
const outfile = join(dir, 'bundle.mjs');
await build({
  stdin: {
    contents: [
      "export { decide, toDeskSignal } from './src/sniperdesk/decision.ts';",
      "export { trendViewFor } from './src/chartdesk/trendview.ts';",
    ].join('\n'),
    resolveDir: root, loader: 'ts',
  },
  bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'silent',
});
const { decide, toDeskSignal, trendViewFor } = await import(pathToFileURL(outfile).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const T0 = 1704067200, STEP = 900;
function buildUpCloses(downBars = 130, upBars = 150, base = 200) {
  const out = [base]; let v = base;
  for (let i = 0; i < downBars; i++) { v += (i % 3 === 2 ? 0.55 : -0.9); out.push(v); }
  for (let i = 0; i < upBars; i++) { v += (i % 3 === 2 ? -0.55 : 0.9); out.push(v); }
  return out;
}
const closes160 = buildUpCloses().slice(0, 160);
function barsSec(closes) {
  return closes.map((c, i) => {
    const o = i ? closes[i - 1] : c;
    return { t: T0 + i * STEP, o, h: Math.max(o, c) + 0.35, l: Math.min(o, c) - 0.35, c };
  });
}
function chartBars(closes) {
  return barsSec(closes).map(b => ({
    t: b.t * 1000, o: b.o, h: b.h, l: b.l, c: b.c,
    ema20: null, ema50: null, ema200: null, bbUpper: null, bbMid: null, bbLower: null,
    rsi: null, macd: null, macdSignal: null, macdHist: null,
  }));
}
const htfSec = Array.from({ length: 120 }, (_, i) => ({
  t: T0 - (120 - i) * 14400, o: 100 + i, h: 101.5 + i, l: 99.5 + i, c: 100.6 + i,
}));
function evidence(tf, chart, price, closedAt, granularity) {
  return {
    tf, status: 'AVAILABLE', chart, price, closedAt, granularity,
    atr: 1.2, rsi: null, adx: null, trend: null, direction: null, structure: null,
    supports: [], resistances: [], gateFrame: null,
  };
}
const now160 = (T0 + 159 * STEP + STEP) * 1000 + 5000;
const selEvidence = () => evidence('M15', chartBars(closes160), closes160[159], (T0 + 159 * STEP + STEP) * 1000, STEP);
const htfEvidence = () => evidence('H4', htfSec.map(b => ({
  t: b.t * 1000, o: b.o, h: b.h, l: b.l, c: b.c,
  ema20: null, ema50: null, ema200: null, bbUpper: null, bbMid: null, bbLower: null,
  rsi: null, macd: null, macdSignal: null, macdHist: null,
})), htfSec[htfSec.length - 1].c, (htfSec[htfSec.length - 1].t + 14400) * 1000, 14400);

test('desk decision carries the trend reading: BUY at the confirmed bar with HTF agreement', () => {
  const ev = [selEvidence(), htfEvidence()];
  const d = decide({ symbol: 'EUR/USD', tf: 'M15', evidence: ev, now: now160 });
  assert.ok(d.trend, 'trend reading present');
  assert.equal(d.trend.state, 'BUY');
  assert.equal(d.trend.crossoverKind, 'UP');
  assert.ok(d.trend.strength >= 55, `strength ${d.trend.strength} meets the default minimum`);
  assert.ok(d.trend.plan !== null);
  assert.equal(d.trend.plan.entry, closes160[159]);
  assert.ok(d.trend.mtfAgreeing.includes('H4'));
  assert.ok([...d.supporting, ...d.conflicting].some(x => x.includes('Trend engine (ma-crossover-trend-v1')));
  const sig = toDeskSignal(d, 'EUR/USD', ev, now160);
  assert.equal(sig.trend.state, 'BUY');
});

test('desk decision without higher-timeframe evidence: WAITING_FOR_CONFIRMATION, named as a limitation', () => {
  const ev = [selEvidence()];
  const d = decide({ symbol: 'EUR/USD', tf: 'M15', evidence: ev, now: now160 });
  assert.equal(d.trend.state, 'WAITING_FOR_CONFIRMATION');
  assert.ok(d.limitations.some(x => x.includes('Trend engine')), 'trend wait is shown, not hidden');
  assert.match(d.trend.note, /higher-timeframe/i);
});

test('desk decision on a flat series never fabricates a trend direction', () => {
  const flat = Array.from({ length: 160 }, (_, i) => 100 + (i % 2 === 0 ? 0.12 : -0.12));
  const ev = [evidence('M15', chartBars(flat), flat[159], (T0 + 159 * STEP + STEP) * 1000, STEP), htfEvidence()];
  const d = decide({ symbol: 'EUR/USD', tf: 'M15', evidence: ev, now: now160 });
  assert.ok(d.trend === null || (d.trend.state !== 'BUY' && d.trend.state !== 'SELL'));
});

test('chart trend view: crossover marker, confirmed BUY arrow and Entry/SL/TP levels', () => {
  const bars = barsSec(closes160);
  const v = trendViewFor('EUR/USD', 'M15', bars, now160);
  const cross = v.markers.find(m => m.kind === 'crossUp');
  assert.ok(cross, 'crossUp marker present');
  assert.equal(cross.t, T0 + 158 * STEP);
  assert.equal(cross.future, false);
  const arrow = v.markers.find(m => m.kind === 'buy');
  assert.ok(arrow, 'BUY arrow present');
  assert.equal(arrow.t, T0 + 159 * STEP);
  assert.equal(arrow.price, bars[159].l);
  assert.deepEqual(v.levels.map(l => l.label), ['Entry', 'SL', 'TP1', 'TP2']);
  assert.equal(v.levels[0].price, closes160[159]);
  assert.ok(v.levels[1].price < v.levels[0].price && v.levels[2].price > v.levels[0].price, 'SL below / TP above a BUY entry');
});

test('chart trend view never repaints: the same markers in a longer series, levels expire with the setup', () => {
  const bars220 = barsSec(buildUpCloses().slice(0, 220));
  const now220 = (T0 + 219 * STEP + STEP) * 1000 + 5000;
  const v = trendViewFor('EUR/USD', 'M15', bars220, now220);
  const cross = v.markers.find(m => m.kind === 'crossUp');
  const arrow = v.markers.find(m => m.kind === 'buy');
  assert.equal(cross.t, T0 + 158 * STEP);
  assert.equal(arrow.t, T0 + 159 * STEP);
  assert.equal(arrow.price, bars220[159].l);
  assert.deepEqual(v.levels, [], 'no fresh confirmed plan at bar 219 → no levels');
});

test('chart trend view says nothing it cannot prove: short series and unmapped timeframe are empty', () => {
  const bars = barsSec(closes160);
  assert.deepEqual(trendViewFor('EUR/USD', 'M15', bars.slice(0, 40), now160), { markers: [], levels: [] });
  assert.deepEqual(trendViewFor('EUR/USD', 'H2', bars, now160), { markers: [], levels: [] });
});
