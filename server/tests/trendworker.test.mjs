/**
 * MEGA PRO trend lane inside the durable signal worker: shares each cycle's
 * reads, commits SIGNALS_ONLY trend signals through the fenced store, dedupes
 * via cooldown + content identity, and records trend summaries on job rows.
 * Synthetic fixtures only.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSniperSignalStore } from '../lib/snipersignalstore.js';
import { createSniperSignalWorker, validateSignalConfig } from '../lib/snipersignalworker.js';

const SOURCE = 'SYNTHETIC TREND FIXTURE — NOT LIVE';
const catalog = [{ symbol: 'EUR/USD', supported: true, source: SOURCE }];

function buildUpCloses(downBars = 130, upBars = 150, base = 200) {
  const out = [base]; let v = base;
  for (let i = 0; i < downBars; i++) { v += (i % 3 === 2 ? 0.55 : -0.9); out.push(v); }
  for (let i = 0; i < upBars; i++) { v += (i % 3 === 2 ? -0.55 : 0.9); out.push(v); }
  return out;
}
const EPOCH_END = 1800000000; // aligned to 900/1800/14400; fixture "now" is 5s after EPOCH_END
function rowsFor(timeframe) {
  const step = { M15: 900, H4: 14400, M30: 1800 }[timeframe];
  const end = EPOCH_END - step; // last bar fully closed by fixture now (validator drops forming bars)
  if (timeframe === 'H4') {
    return Array.from({ length: 120 }, (_, i) => {
      const t = end - (119 - i) * step;
      return { time: t, open: 100 + i, high: 101.5 + i, low: 99.5 + i, close: 100.6 + i, volume: 0 };
    });
  }
  const closes = buildUpCloses().slice(0, 160);
  const start = end - (closes.length - 1) * step;
  return closes.map((c, i) => {
    const o = i ? closes[i - 1] : c;
    return { time: start + i * step, open: o, high: Math.max(o, c) + 0.35, low: Math.min(o, c) - 0.35, close: c, volume: 0 };
  });
}

function fixture({ settings, now = EPOCH_END * 1000 + 5000 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'trend-worker-'));
  let clock = now;
  const store = createSniperSignalStore(join(dir, 's.sqlite'), { defaults: settings, now: () => clock });
  const calls = [];
  const worker = createSniperSignalWorker({
    store, catalog, now: () => clock,
    fetchHistory: async (symbol, tf) => { calls.push([symbol, tf]); return { candles: rowsFor(tf), source: SOURCE }; },
  });
  return {
    store, worker, calls,
    setTime: (v) => { clock = v; },
    close: async () => { await worker.close(); store.close(); rmSync(dir, { recursive: true, force: true }); },
  };
}

const settings = { enabled: true, symbols: ['EUR/USD'], timeframes: ['M15', 'H4'], intervalMs: 30000 };

test('trend lane commits a SIGNALS_ONLY crossover signal and records the job trend summary', async () => {
  const f = fixture({ settings });
  try {
    assert.equal(await f.worker.tick(), true);
    const open = f.store.open();
    const trend = open.filter((s) => s.strategy === 'ma-crossover-trend-v1');
    assert.equal(trend.length, 1, JSON.stringify(open.map((s) => s.strategy)));
    assert.equal(trend[0].side, 'BUY');
    assert.equal(trend[0].mode, 'SIGNALS_ONLY');
    assert.equal(trend[0].executionEligible, false);
    assert.equal(trend[0].strength, 95);
    const st = f.worker.status();
    assert.equal(st.counters.trendSignalsCreated, 1);
    assert.equal(st.counters.trendErrors, 0);
    const job = st.jobs.find((j) => j.symbol === 'EUR/USD' && j.timeframe === 'M15');
    assert.equal(job.trend.state, 'BUY');
    assert.equal(job.trend.strength, 95);
  } finally { await f.close(); }
});

test('repeat tick on the same candle cannot duplicate the trend signal (cooldown + identity)', async () => {
  const f = fixture({ settings });
  try {
    await f.worker.tick();
    const before = f.store.open().filter((s) => s.strategy === 'ma-crossover-trend-v1').length;
    assert.equal(before, 1);
    await f.worker.tick();
    assert.equal(f.store.open().filter((s) => s.strategy === 'ma-crossover-trend-v1').length, 1);
    const job = f.worker.status().jobs.find((j) => j.symbol === 'EUR/USD' && j.timeframe === 'M15');
    assert.equal(job.trend.state, 'WAITING_FOR_CONFIRMATION');
    assert.ok(job.trend.code === 'WAITING_FOR_CONFIRMATION');
  } finally { await f.close(); }
});

test('trend lane shares cycle reads: no extra signal-TF fetches beyond the breakout lanes + justified HTF fetch', async () => {
  const f = fixture({ settings: { ...settings, timeframes: ['M15'] } }); // H4 not a lane TF
  try {
    await f.worker.tick();
    const m15 = f.calls.filter(([, tf]) => tf === 'M15').length;
    assert.equal(m15, 1, 'M15 read exactly once (shared), got ' + JSON.stringify(f.calls));
    // A fresh crossover exists, so the confirming H4 read is justified exactly once.
    assert.equal(f.calls.filter(([, tf]) => tf === 'H4').length, 1);
    assert.equal(f.store.open().filter((s) => s.strategy === 'ma-crossover-trend-v1').length, 1);
  } finally { await f.close(); }
});

test('M30 trend evaluation works when M30 is an enabled scan timeframe', async () => {
  const f = fixture({ settings: { ...settings, timeframes: ['M30', 'H4'], trend: { signalTimeframes: ['M30'] } } });
  try {
    await f.worker.tick();
    const trend = f.store.open().filter((s) => s.strategy === 'ma-crossover-trend-v1');
    assert.equal(trend.length, 1);
    assert.equal(trend[0].timeframe, 'M30');
  } finally { await f.close(); }
});

test('disabled trend lane commits nothing but breakout lane still runs', async () => {
  const f = fixture({ settings: { ...settings, trend: { enabled: false } } });
  try {
    await f.worker.tick();
    assert.equal(f.store.open().filter((s) => s.strategy === 'ma-crossover-trend-v1').length, 0);
    assert.equal(f.worker.status().counters.trendSignalsCreated, 0);
  } finally { await f.close(); }
});

test('validateSignalConfig normalizes trend and defaults it for legacy payloads', () => {
  const legacy = validateSignalConfig({ enabled: true, symbols: ['EUR/USD'], timeframes: ['M15'], intervalMs: 30000 }, catalog);
  assert.equal(legacy.trend.fastEma, 21);
  assert.deepEqual(legacy.trend.signalTimeframes, ['M15', 'H1']);
  const custom = validateSignalConfig({ enabled: true, symbols: ['EUR/USD'], timeframes: ['M15'], intervalMs: 30000, trend: { fastEma: 9, slowEma: 21, signalTimeframes: ['M15'] } }, catalog);
  assert.equal(custom.trend.fastEma, 9);
  assert.equal(custom.trend.slowEma, 21);
  assert.throws(() => validateSignalConfig({ enabled: true, symbols: ['EUR/USD'], timeframes: ['M15'], intervalMs: 30000, trend: { slowEma: 3 } }, catalog), /INVALID_TREND_CONFIGURATION/);
  assert.throws(() => validateSignalConfig({ enabled: true, symbols: ['EUR/USD'], timeframes: ['M15'], intervalMs: 30000, trend: { bogus: 1 } }, catalog), /INVALID_TREND_CONFIGURATION/);
});
