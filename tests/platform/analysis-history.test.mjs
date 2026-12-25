/*
 * Analysis History (src/analysishistory): the records of every page read with
 * their own loaders into one list. Nothing is written, repaired or inferred,
 * and one unreadable source never hides the others.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { build } from 'esbuild';
import { historyRows } from '../../src/signalanalyzermodel.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dir = await mkdtemp(join(tmpdir(), 'analysis-history-'));
const out = join(dir, 'm.mjs');
await build({
  stdin: { contents: `export * from ${JSON.stringify(join(root, 'src/analysishistory/model.ts'))}; export { recordOf } from ${JSON.stringify(join(root, 'src/intel/history.ts'))};`, resolveDir: root, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'neutral', mainFields: ['module', 'main'], outfile: out, logLevel: 'silent'
});
const H = await import(pathToFileURL(out).href);
test.after(() => rm(dir, { recursive: true, force: true }));

const NOW = Date.UTC(2026, 11, 24, 12);
const min = (n) => NOW - n * 60000;
const storageOf = (o) => ({ getItem: (k) => (k in o ? (typeof o[k] === 'string' ? o[k] : JSON.stringify(o[k])) : null), setItem() { assert.fail('Analysis History never writes'); }, removeItem() { assert.fail('Analysis History never removes'); } });
const collect = (o, serviceRows = []) => H.collectHistory({ storage: storageOf(o), now: NOW, serviceRows, signalRows: historyRows });

const device = { id: 'device:EUR/USD:H1:1', at: min(1), symbol: 'EUR/USD', timeframe: 'H1', direction: 'BULLISH', status: 'ANALYSIS COMPLETE', stale: true };
const scan = { id: 's1', symbol: 'EURUSD', timeframe: 'H1', side: 'SELL', entry: 1.1, stopLoss: 1.11, tp1: 1.08, tp2: null, score: 70, cls: 'A', confidence: 71.6, source: 'x', generatedAt: min(2), expiresAt: min(-10), status: 'SIM_SL', closedAt: null, note: '' };
const alert = { id: 'a1', signalId: 'sig-1', instrument: 'XAU/USD', direction: 'BUY', timeframe: 'M15', status: 'CONFIRMED', createdAt: min(3), title: 'XAU/USD buy setup', events: [{}], origin: 'durable' };
const perf = { id: 'p1', display: 'XAUUSD', tf: 'M15', direction: 'WAIT', at: min(4), score: 12, models: [], outcome: 'NONE' };
const change = { id: 'c1', kind: 'BOS', symbol: 'GBP/USD', tf: 'H4', at: min(5), candleT: null, title: 'Break of structure', detail: '' };
const all = {
  'shelricktech-signal-analyzer-history-v1': [device], 'shelricktech-market-scanner-history-v1': [scan],
  'shelricktech-sniper-alerts-v1': { v: 1, alerts: [alert] }, 'sniperScan.perf.v1': [perf], 'shelricktech-market-state-alerts-v1': [change]
};

test('records of every source, newest first, with the wording each page recorded', () => {
  const { rows, rejected } = collect(all);
  assert.equal(rejected, 0);
  assert.deepEqual(rows.map((r) => r.source), ['signals', 'markets', 'sniper', 'automation', 'state']);
  assert.deepEqual(rows.map((r) => r.lean), ['up', 'down', 'up', 'none', 'none']);
  assert.match(rows[0].result, /stale data at the time/, 'an analysis of stale data stays marked');
  assert.match(rows[1].result, /Simulated failure .*not a fill/, 'a simulated outcome is never shown as a trade');
  assert.equal(rows[1].reading, 'Sell · score 72');
});

test('a service signal that already has an alert is listed once; others come from the service', () => {
  const svc = (id) => ({ id, symbol: 'XAU/USD', side: 'BUY', timeframe: '15m', candleCloseAt: min(6) / 1000, status: 'ACTIVE' });
  const { rows } = collect(all, [svc('sig-1'), svc('sig-2')]);
  assert.equal(rows.filter((r) => r.source === 'service').length, 1);
  assert.equal(rows.filter((r) => r.source === 'sniper').length, 1);
});

test('invalid records are counted and hidden; a damaged source leaves the others readable', () => {
  const { rows, rejected } = collect({ ...all, 'shelricktech-signal-analyzer-history-v1': '{not json', 'sniperScan.perf.v1': [{ ...perf, at: NOW + 3600000 }, { ...perf, id: 'p2', at: 5 }] });
  assert.deepEqual(rows.map((r) => r.source), ['markets', 'sniper', 'state']);
  assert.equal(rejected, 3, 'one unreadable source, one future time, one impossible time');
  const none = H.collectHistory({ storage: null, now: NOW, serviceRows: [], signalRows: historyRows });
  assert.deepEqual(none.rows, []);
});

test('a changed intelligence record is not shown as genuine', () => {
  const brief = { at: min(1), hash: 'abcdef123', instrument: 'XAUUSD', symbol: 'XAU/USD', session: 'LONDON', dataSources: [{ kind: 'candles', tf: 'H1', label: 'x', at: min(1) }], classification: 'BULLISH STRUCTURE', dir: 'UP', strength: 60, coverage: 80, sections: { technical: [], fundamental: [], final: [] }, engineVersion: '1', strategyEngineVersion: '1', strategyConfigVersion: '1' };
  const rec = H.recordOf(brief, 2400, min(1), 50), key = 'shelricktech-intel-history-v1';
  const ok = collect({ [key]: [rec] });
  assert.equal(ok.rows[0].lean, 'up'); assert.equal(ok.rows[0].timeframe, 'H1'); assert.equal(ok.rejected, 0);
  const bad = collect({ [key]: [{ ...rec, classification: 'STRONG BEARISH STRUCTURE' }] });
  assert.equal(bad.rows.length, 0); assert.equal(bad.rejected, 1);
});

test('filters: one market has one entry whatever its spelling', () => {
  const { rows } = collect(all);
  const markets = H.symbolsOf(rows);
  assert.deepEqual(markets.map((m) => m.label), ['EUR/USD', 'GBP/USD', 'XAU/USD']);
  assert.equal(H.filterHistory(rows, { source: '', symbol: 'EURUSD', lean: '' }).length, 2);
  assert.equal(H.filterHistory(rows, { source: '', symbol: 'EURUSD', lean: 'down' }).length, 1);
  assert.equal(H.filterHistory(rows, { source: 'state', symbol: '', lean: '' }).length, 1);
});

test('CSV: quoted, and a cell can never start a spreadsheet formula', () => {
  const csv = H.historyCsv([{ key: 'k', at: NOW, source: 'sniper', symbol: '=1+1', timeframe: 'H1', lean: 'none', reading: 'say "hi"', result: '@x' }]);
  assert.match(csv, /"2026-12-24T12:00:00.000Z","Sniper Alerts","'=1\+1","H1","say ""hi""","'@x"/);
});
