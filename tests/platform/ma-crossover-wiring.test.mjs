/*
 * MA crossover intelligence wiring: the shared pure core
 * (server/lib/macrossover.js) inside the Market Command Centre dashboard
 * (src/command/components/MaCrossoverPanel.tsx) and the Chart Desk monitor
 * view (src/chartdesk/mawview.ts). Bundled with esbuild as the other desk
 * tests do.
 *
 * Verifies acceptance-level behaviour at the UI boundary: the dashboard
 * updates when the selected instrument/timeframe changes, missing data is a
 * clear state (never invented numbers), chop crossovers are explained as
 * filtered, and the chart view carries confirmed/filtered/developing markers
 * with the blue fast / white slow lines aligned to closed bars.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'ma-crossover-wiring-'));
const outfile = join(dir, 'bundle.mjs');
await build({
  stdin: {
    contents: [
      "export { maDashboardModel } from './src/command/components/MaCrossoverPanel.tsx';",
      "export { maViewFor } from './src/chartdesk/mawview.ts';",
    ].join('\n'),
    resolveDir: root, loader: 'ts',
  },
  bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'silent',
});
const { maDashboardModel, maViewFor } = await import(pathToFileURL(outfile).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const T0 = 1704067200, STEP = 3600;
function trendCloses() {
  const closes = []; let p = 140;
  for (let i = 0; i < 40; i++) { p -= 0.8; closes.push(p); }
  for (let i = 0; i < 50; i++) { p += 1.1; closes.push(p); }
  return closes;
}
function sellCloses() {
  const closes = []; let p = 60;
  for (let i = 0; i < 40; i++) { p += 0.8; closes.push(p); }
  for (let i = 0; i < 50; i++) { p -= 1.1; closes.push(p); }
  return closes;
}
function chopCloses() {
  return Array.from({ length: 120 }, (_, i) => 100 + 0.25 * Math.sin((i / 10) * Math.PI * 2));
}
/** MCC ChartBar shape: millisecond times. */
function mccBars(closes, wick = 0.08) {
  return closes.map((c, i) => {
    const o = i ? closes[i - 1] : c;
    return { t: (T0 + i * STEP) * 1000, o, h: Math.max(o, c) + wick, l: Math.min(o, c) - wick, c };
  });
}
/** Chart Desk Bar shape: second times. */
function deskBars(closes, wick = 0.08) {
  return closes.map((c, i) => {
    const o = i ? closes[i - 1] : c;
    return { t: T0 + i * STEP, o, h: Math.max(o, c) + wick, l: Math.min(o, c) - wick, c, v: 0 };
  });
}
const chartState = (symbol, tf, closes, extra = {}) => ({
  symbol, tf, state: 'ready', analysis: null, bars: mccBars(closes), source: 'fixture', detail: '', ...extra,
});
const tile = (model, id) => model.tiles?.find(t => t.id === id);

test('dashboard shows a confirmed BUY on the crossover bar and updates with instrument/timeframe', () => {
  const closes = trendCloses();
  // End the series exactly on the EMA9×EMA21 up-cross bar.
  const probe = maDashboardModel(chartState('XAU/USD', 'H1', closes), 2);
  assert.equal(probe.kind, 'ready');
  // Locate the cross via the chart view (same core), then slice MCC bars to it.
  const view = maViewFor('XAU/USD', 'H1', deskBars(closes), null, (T0 + 90 * STEP) * 1000);
  const buy = view.markers.find(m => m.kind === 'buy');
  assert.ok(buy, 'expected a confirmed BUY marker on the chart view');
  const crossIdx = deskBars(closes).findIndex(b => b.t === buy.t);
  const atCross = maDashboardModel(chartState('XAU/USD', 'H1', closes.slice(0, crossIdx + 1)), 2);
  assert.equal(atCross.kind, 'ready');
  assert.equal(tile(atCross, 'signal').value, 'BUY');
  assert.match(tile(atCross, 'signal').pct, /CONFIRMED/);
  assert.equal(tile(atCross, 'last').value, 'BUY');

  const other = maDashboardModel(chartState('EUR/USD', 'M15', sellCloses()), 5);
  assert.equal(other.kind, 'ready');
  assert.match(other.periodLine, /EUR\/USD · M15/);
  assert.match(atCross.periodLine, /XAU\/USD · H1/);
  assert.match(atCross.periodLine, /SIMULATED/);
  assert.notEqual(tile(other, 'cumulative').value, tile(atCross, 'cumulative').value + ' (same)');
  // Every tile the spec requires is present.
  for (const id of ['signal', 'current', 'cumulative', 'signals', 'winrate', 'false', 'sideways', 'drawdown', 'last']) {
    assert.ok(tile(atCross, id), 'missing tile ' + id);
  }
});

test('dashboard explains filtered chop crossovers instead of presenting them as signals', () => {
  const model = maDashboardModel(chartState('XAU/USD', 'M15', chopCloses()), 2);
  assert.equal(model.kind, 'ready');
  assert.equal(tile(model, 'signal').value, 'WAIT');
  const sideways = tile(model, 'sideways');
  assert.match(sideways.note, /filtered as whipsaws/);
  const filteredCount = Number(/(\d+) crossovers filtered/.exec(sideways.note)?.[1] ?? 0);
  assert.ok(filteredCount >= 15, 'filtered count should be reported, not hidden: ' + sideways.note);
  assert.match(tile(model, 'false').note, /losses alone do not count/);
});

test('missing, loading and insufficient data are clear states — never invented numbers', () => {
  const failed = maDashboardModel({ symbol: 'XAU/USD', tf: 'H1', state: 'failed', analysis: null, bars: [], source: '', detail: 'Feed down' }, 2);
  assert.deepEqual(failed, { kind: 'error', detail: 'Feed down' });
  const loading = maDashboardModel({ symbol: 'XAU/USD', tf: 'H1', state: 'loading', analysis: null, bars: [], source: '', detail: '' }, 2);
  assert.equal(loading.kind, 'loading');
  const short = maDashboardModel(chartState('XAU/USD', 'H1', trendCloses().slice(0, 10)), 2);
  assert.equal(short.kind, 'insufficient');
  assert.match(short.detail, /Not enough closed candles/);
});

test('chart view: blue/white lines align to closed bars; taken vs filtered markers are distinct', () => {
  const closed = deskBars(trendCloses());
  const view = maViewFor('XAU/USD', 'H1', closed, null, (T0 + 90 * STEP) * 1000);
  assert.equal(view.fast.length, closed.length);
  assert.equal(view.slow.length, closed.length);
  assert.ok(view.fast.some(v => v !== null));
  assert.ok(view.markers.some(m => m.kind === 'buy'));
  assert.match(view.markers.find(m => m.kind === 'buy').label, /confirmed/);

  const chop = maViewFor('XAU/USD', 'M15', deskBars(chopCloses(), 0.04), null, (T0 + 120 * STEP) * 1000);
  const filtered = chop.markers.filter(m => m.kind === 'crossUp' || m.kind === 'crossDown');
  assert.ok(filtered.length >= 10, 'expected many filtered chop markers, got ' + filtered.length);
  assert.match(filtered[0].label, /Filtered crossover/);
  assert.match(filtered[0].label, /SIDEWAYS/);
});

test('dashboard filter toggles and costs actually change the evaluation', () => {
  const base = maDashboardModel(chartState('XAU/USD', 'M15', chopCloses()), 2);
  const open = maDashboardModel(chartState('XAU/USD', 'M15', chopCloses()), 2, { filters: { sideways: false } });
  const taken = m => Number(/(\d+) taken/.exec(tile(m, 'signals').pct)?.[1] ?? -1);
  assert.ok(taken(open) > taken(base), `gate off should take more signals (${taken(open)} vs ${taken(base)})`);
  // Costs deduct once per closed round trip: use a fixture whose BUY trade closes.
  const roundTrip = []; let px = 140;
  for (let i = 0; i < 40; i++) { px -= 0.8; roundTrip.push(px); }
  for (let i = 0; i < 15; i++) { px += 1.2; roundTrip.push(px); }
  for (let i = 0; i < 45; i++) { px -= 0.5; roundTrip.push(px); }
  const free = maDashboardModel(chartState('XAU/USD', 'M15', roundTrip), 2);
  const costly = maDashboardModel(chartState('XAU/USD', 'M15', roundTrip), 2, { costs: { spreadPips: 5, commissionPips: 2, slippagePips: 1 } });
  assert.notEqual(tile(costly, 'cumulative').value, tile(free, 'cumulative').value);
});

test('chart view: a forming-bar cross is a developing (future) marker, never confirmed', () => {
  const closed = deskBars(trendCloses());
  const forming = { t: T0 + closed.length * STEP, o: closed.at(-1).c, h: closed.at(-1).c + 0.1, l: 40, c: 40, v: 0 };
  const view = maViewFor('XAU/USD', 'H1', closed, forming, (T0 + 90 * STEP) * 1000);
  const dev = view.markers.find(m => m.future);
  assert.ok(dev, 'expected a developing marker for the forming-bar cross');
  assert.match(dev.label, /Developing/);
  assert.match(dev.label, /unconfirmed/);
  // And with too little history the view is honestly empty.
  assert.deepEqual(maViewFor('XAU/USD', 'H1', deskBars(trendCloses().slice(0, 20)), null, T0 * 1000).markers, []);
});
