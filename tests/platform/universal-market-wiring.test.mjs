/*
 * Universal Market Intelligence wiring: the shared pure core
 * (server/lib/universalmarket.js) inside the Market Command Centre panel
 * (src/command/components/UniversalMarketPanel.tsx), bundled with esbuild
 * like the other desk tests.
 *
 * Verifies UI-boundary behaviour: the matrix updates when the selected
 * instrument/timeframe changes, a strong trend shows an actionable plan with
 * ordered levels, chop abstains with an explained WAIT, disabled strategies
 * say why, stale data is labelled, and missing/loading/insufficient data are
 * clear states — never invented numbers. Nothing here can enable execution.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'universal-market-wiring-'));
const outfile = join(dir, 'bundle.mjs');
await build({
  stdin: {
    contents: "export { universalDashboardModel } from './src/command/components/UniversalMarketPanel.tsx';",
    resolveDir: root, loader: 'ts',
  },
  bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'silent',
});
const { universalDashboardModel } = await import(pathToFileURL(outfile).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const T0 = 1704067200, STEP = 3600;
function driftCloses(drift, n, start = 200) {
  const closes = []; let p = start;
  for (let i = 0; i < n; i++) { p += drift + Math.sin(i / 2.7) * 0.04; closes.push(p); }
  return closes;
}
function chopCloses(n = 220) {
  let seed = 42; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 - 0.5; };
  let p = 100; const closes = [];
  for (let i = 0; i < n; i++) { p += (100 - p) * 0.04 + rnd() * 2.0; closes.push(p); }
  return closes;
}
/** MCC ChartBar shape: millisecond times. */
function mccBars(closes, wick = 0.12) {
  return closes.map((c, i) => {
    const o = i ? closes[i - 1] : c;
    return { t: (T0 + i * STEP) * 1000, o, h: Math.max(o, c) + wick, l: Math.min(o, c) - wick, c };
  });
}
const chartState = (symbol, tf, closes, extra = {}) => ({
  symbol, tf, state: 'ready', analysis: null, bars: mccBars(closes), source: 'fixture', detail: '', ...extra,
});
const tile = (m, id) => { const t = m.tiles.find(x => x.id === id); assert.ok(t, `tile ${id}`); return t; };
const lastCloseSec = closes => T0 + closes.length * STEP;

test('strong uptrend: BUY decision, strong-bullish regime, ordered entry/stop/targets', () => {
  const closes = driftCloses(0.5, 220);
  const m = universalDashboardModel(chartState('XAU/USD', 'H1', closes), 2, { nowSec: lastCloseSec(closes) });
  assert.equal(m.kind, 'ready');
  assert.equal(tile(m, 'decision').value, 'BUY');
  assert.match(tile(m, 'regime').value, /STRONG BULLISH/);
  const entry = Number(tile(m, 'entry').value), stop = Number(tile(m, 'stop').value), tp1 = Number(tile(m, 'targets').value);
  assert.ok(Number.isFinite(entry) && Number.isFinite(stop) && Number.isFinite(tp1));
  assert.ok(stop < entry && entry < tp1, 'need stop < entry < TP1 for BUY');
  assert.match(m.periodLine, /XAU\/USD · H1/);
  assert.match(m.periodLine, /ANALYSIS ONLY/);
});

test('instrument and timeframe changes refresh the analysis from that instrument’s data', () => {
  const up = driftCloses(0.5, 220);
  const down = driftCloses(-0.5, 220, 400);
  // Bars are spaced 1h in the fixture; freshness must use each LABELLED timeframe's seconds.
  const a = universalDashboardModel(chartState('EUR/USD', 'M15', up), 5, { nowSec: T0 + 219 * STEP + 900 });
  const b = universalDashboardModel(chartState('GBP/JPY', 'H4', down), 3, { nowSec: T0 + 219 * STEP + 14400 });
  assert.equal(tile(a, 'decision').value, 'BUY');
  assert.equal(tile(b, 'decision').value, 'SELL');
  assert.match(b.periodLine, /GBP\/JPY · H4/);
  assert.match(tile(b, 'regime').value, /STRONG BEARISH/);
});

test('chop: WAIT with an explained reason, never a forced plan', () => {
  const all = chopCloses();
  // Deterministically pick the first genuinely range-like bar of the chop fixture.
  let m = null;
  for (let i = 120; i < all.length && !m; i++) {
    const slice = all.slice(0, i + 1);
    const cand = universalDashboardModel(chartState('XAU/USD', 'H1', slice), 2, { nowSec: lastCloseSec(slice) });
    if (cand.kind === 'ready' && tile(cand, 'decision').value === 'WAIT') m = cand;
  }
  assert.ok(m, 'chop fixture must contain a WAIT bar under the panel defaults');
  assert.equal(m.kind, 'ready');
  assert.equal(tile(m, 'decision').value, 'WAIT');
  assert.equal(tile(m, 'entry').value, '—');
  assert.ok(m.signalLine && m.signalLine.startsWith('Why WAIT:'), m.signalLine);
});

test('missing, loading and insufficient data are clear states', () => {
  const loading = universalDashboardModel({ symbol: 'X', tf: 'H1', state: 'loading', bars: [], analysis: null, detail: '' }, 2);
  assert.equal(loading.kind, 'loading');
  const failed = universalDashboardModel({ symbol: 'X', tf: 'H1', state: 'failed', bars: [], analysis: null, detail: 'feed down' }, 2);
  assert.equal(failed.kind, 'error');
  assert.match(failed.detail, /feed down/);
  const few = universalDashboardModel(chartState('X', 'H1', driftCloses(0.5, 5)), 2);
  assert.equal(few.kind, 'insufficient');
});

test('strategy selector: grid honestly reports its disabled-by-default WAIT', () => {
  const closes = driftCloses(0.5, 220);
  const m = universalDashboardModel(chartState('XAU/USD', 'H1', closes), 2, { strategyId: 'grid', nowSec: lastCloseSec(closes) });
  assert.equal(tile(m, 'decision').label, 'Selected strategy');
  assert.equal(tile(m, 'decision').value, 'WAIT');
  assert.match(m.signalLine, /grid is disabled/i);
});

test('stale candles are labelled STALE and force WAIT', () => {
  const closes = driftCloses(0.5, 220);
  const m = universalDashboardModel(chartState('XAU/USD', 'H1', closes), 2, { nowSec: lastCloseSec(closes) + 50 * STEP });
  assert.equal(tile(m, 'freshness').value, 'STALE');
  assert.equal(tile(m, 'decision').value, 'WAIT');
  assert.match(m.signalLine, /stale/i);
});
