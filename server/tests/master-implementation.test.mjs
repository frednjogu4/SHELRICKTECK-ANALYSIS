import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { canonicalTimeframe, apiTimeframe } from '../lib/signalcontract.js';
import { validateTrendConfig } from '../lib/trendcore.js';
import { createSniperSignalStore } from '../lib/snipersignalstore.js';
import { createSniperSignalWorker, validateSignalConfig } from '../lib/snipersignalworker.js';
import { SIGNAL_TIMEFRAMES } from '../lib/snipersignalstrategy.js';
import { mountSniperSignalApi } from '../snipersignalapi.js';
import { createStore } from '../lib/store.js';
import { createApp, configFromEnv, authenticatedFetch as fetchAuth } from './helpers/authenticated-api.mjs';

/*
 * Master implementation coverage:
 *   Phase 4 — one shared timeframe normalisation (aliases everywhere),
 *   Phase 5 — durable scanner status completeness + failure backoff,
 *   Phase 7 — canonical provider/data_quality fields on the signal APIs,
 *   Phase 10 — explicit CONTINUOUS SCANNER NOT AVAILABLE detail (503).
 * All providers/secrets are fakes; no network beyond loopback test servers.
 */

/* ---------- Phase 4: timeframe normalisation matrix ---------- */
test('canonicalTimeframe accepts every documented alias spelling', () => {
  const cases = [
    ['H1', 'H1'], ['1H', 'H1'], ['h1', 'H1'], ['1h', 'H1'],
    ['H4', 'H4'], ['4H', 'H4'], ['4h', 'H4'],
    ['M1', 'M1'], ['1M', 'M1'], ['1m', 'M1'],
    ['M5', 'M5'], ['5M', 'M5'], ['5m', 'M5'],
    ['M15', 'M15'], ['15M', 'M15'], ['15m', 'M15'],
    ['M30', 'M30'], ['30M', 'M30'],
    ['H2', 'H2'], ['2H', 'H2'],
    ['D1', 'D1'], ['1D', 'D1'], ['1d', 'D1'],
    [' H1 ', 'H1']
  ];
  for (const [input, expected] of cases) assert.equal(canonicalTimeframe(input), expected, JSON.stringify(input));
  for (const bad of ['3H', 'W1', 'M3', '', '   ', null, undefined, 60, {}, ['H1']])
    assert.equal(canonicalTimeframe(bad), null, JSON.stringify(bad));
  /* the Intel digit-first API label round-trips through the same contract */
  assert.equal(apiTimeframe('H1'), '1H');
  assert.equal(apiTimeframe('15m'), '15M');
  assert.equal(apiTimeframe('1D'), '1D');
  assert.equal(apiTimeframe('3H'), null);
});

test('validateSignalConfig normalizes timeframe aliases and rejects unknown ones', () => {
  const base = { enabled: true, symbols: ['EUR/USD'], intervalMs: 30000 };
  const out = validateSignalConfig({ ...base, timeframes: ['1H', 'h1', '15m', 'M5', '5M'] });
  assert.deepEqual(out.timeframes, ['H1', 'M15', 'M5'], 'aliases collapse to canonical ids, deduped');
  assert.throws(() => validateSignalConfig({ ...base, timeframes: ['3H'] }), /UNSUPPORTED_SIGNAL_SCOPE/);
  assert.throws(() => validateSignalConfig({ ...base, timeframes: ['H1', 'W1'] }), /UNSUPPORTED_SIGNAL_SCOPE/);
  /* stored configs written before normalization keep working (canonical passes through) */
  assert.deepEqual(validateSignalConfig({ ...base, timeframes: ['M1', 'H4'] }).timeframes, ['M1', 'H4']);
});

test('validateTrendConfig normalizes its timeframe lists through the same contract', () => {
  const out = validateTrendConfig({ signalTimeframes: ['1h', '15M'], confirmationTimeframes: ['4h', '1D'] });
  assert.deepEqual(out.signalTimeframes, ['H1', 'M15']);
  assert.deepEqual(out.confirmationTimeframes, ['H4', 'D1']);
  assert.throws(() => validateTrendConfig({ signalTimeframes: ['H2'] }), /INVALID_TREND_CONFIGURATION/);
  assert.throws(() => validateTrendConfig({ signalTimeframes: ['3H'] }), /INVALID_TREND_CONFIGURATION/);
  /* worker config carries the trend lane: aliases normalize there too */
  const workerCfg = validateSignalConfig({
    enabled: true, symbols: ['EUR/USD'], timeframes: ['M5'], intervalMs: 30000,
    trend: { signalTimeframes: ['1h'], confirmationTimeframes: ['4H'] }
  });
  assert.deepEqual(workerCfg.trend.signalTimeframes, ['H1']);
  assert.deepEqual(workerCfg.trend.confirmationTimeframes, ['H4']);
});

/* ---------- Phase 5: durable worker status + backoff ---------- */
const NOW = 1800000030000;
const SOURCE = 'SYNTHETIC — NOT LIVE';
const catalog = ['EUR/USD', 'GBP/USD'].map((symbol) => ({ symbol, supported: true, source: SOURCE }));
const defaults = { enabled: true, symbols: catalog.map((c) => c.symbol), timeframes: ['M1'], intervalMs: 10000 };
function fixtureCandles(timeframe = 'M1', now = NOW) {
  const step = SIGNAL_TIMEFRAMES[timeframe], end = Math.floor(now / 1000 / step) * step;
  return Array.from({ length: 260 }, (_, i) => {
    const p = 100 + i * .1 + i * i * .001 + Math.sin(i / 4) * .01;
    return { time: end - (259 - i) * step, open: p - .04, high: p + .08, low: p - .08, close: p + .04, volume: 0 };
  });
}
function fixture({ fetchHistory, workerOptions = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'sniper-status-test-'));
  let clock = NOW;
  const store = createSniperSignalStore(join(dir, 'private.sqlite'), { defaults, now: () => clock });
  const calls = [];
  const worker = createSniperSignalWorker({
    ...workerOptions, store, catalog, now: () => clock,
    fetchHistory: fetchHistory || (async (symbol, tf) => { calls.push([symbol, tf]); return { candles: fixtureCandles(tf, clock), source: SOURCE }; })
  });
  return { dir, store, worker, calls, setTime: (v) => { clock = v; }, now: () => clock,
    close: async () => { await worker.close(); store.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test('worker status reports enabled/activity/last-success/provider health after a cycle', async () => {
  const f = fixture();
  try {
    assert.equal(await f.worker.tick(), true);
    const st = f.worker.status();
    assert.equal(st.enabled, true);
    assert.equal(st.scanActive, false, 'no scan running between cycles');
    assert.equal(st.phase, 'WAITING');
    assert.equal(st.lastSuccessfulScanAt, NOW);
    assert.equal(st.lastCycleCompletedAt, NOW);
    assert.equal(st.lastFailedScanAt, null);
    assert.equal(st.lastError, null);
    assert.equal(st.consecutiveFailures, 0);
    assert.equal(st.nextScanAt, null, 'not launched: nothing scheduled');
    assert.equal(st.providerStatus.jobs, 2);
    assert.equal(st.providerStatus.availableJobs, 2);
    assert.equal(st.providerStatus.lastCheckedAt, NOW);
    assert.equal(st.providerStatus.unavailableReads, 0);
    assert.equal(st.executionEnabled, false);
  } finally { await f.close(); }
});

test('worker status records sanitized failure + exponential backoff, resets on success', async () => {
  const resolvers = [];
  let impl = () => new Promise((r) => resolvers.push(r));
  let seq = 0;
  const timers = new Map();
  const f = fixture({
    fetchHistory: (...a) => impl(...a),
    workerOptions: {
      setTimeoutImpl: (fn, ms) => { timers.set(++seq, { fn, ms }); return seq; },
      clearTimeoutImpl: (id) => timers.delete(id)
    }
  });
  const flush = async () => { for (let i = 0; i < 300; i++) await Promise.resolve(); };
  const advance = async (ms) => {
    const entry = [...timers].find(([, v]) => v.ms === ms);
    assert.ok(entry, 'expected a timer for ' + ms + 'ms, saw [' + [...timers.values()].map((t) => t.ms).join(',') + ']');
    timers.delete(entry[0]); entry[1].fn(); await flush();
  };
  try {
    f.worker.start();
    await advance(0); // first cycle: both reads hang
    assert.equal(f.worker.status().scanActive, true);
    for (const [, t] of [...timers]) if (t.ms === 12000) t.fn(); // read timeouts
    await flush();
    let st = f.worker.status();
    assert.equal(st.phase, 'DRAINING');
    assert.equal(st.consecutiveFailures, 1);
    assert.equal(st.lastFailedScanAt, NOW);
    assert.deepEqual(st.lastError, { code: 'PROVIDER_TIMEOUT_NO_OVERLAPPING_RETRY', at: NOW });
    assert.equal(st.nextScanAt, null, 'reads still in flight: nothing scheduled yet');
    /* late reads settle -> reschedule applies first-failure backoff (2x) */
    resolvers.forEach((r) => r({ candles: fixtureCandles('M1', NOW), source: SOURCE }));
    await flush();
    st = f.worker.status();
    assert.equal(st.nextScanAt, NOW + 20000);
    assert.ok([...timers.values()].some((t) => t.ms === 20000), 'backoff timer armed at 20000ms');
    /* next cycle succeeds -> backoff resets to the plain interval */
    impl = async () => ({ candles: fixtureCandles('M1', NOW), source: SOURCE });
    await advance(20000);
    st = f.worker.status();
    assert.equal(st.phase, 'WAITING');
    assert.equal(st.consecutiveFailures, 0);
    assert.equal(st.lastSuccessfulScanAt, NOW);
    assert.equal(st.nextScanAt, NOW + 10000);
    assert.ok([...timers.values()].some((t) => t.ms === 10000), 'plain interval rearmed');
  } finally { await f.worker.close(); await f.close(); }
});

test('storage failure is reported by sanitized code only, never the raw error', async () => {
  const f = fixture();
  const commit = f.store.commit;
  try {
    f.store.commit = () => { throw Error('SYNTHETIC private filesystem error'); };
    assert.equal(await f.worker.tick(), false);
    const st = f.worker.status();
    assert.equal(st.phase, 'PAUSED');
    assert.equal(st.consecutiveFailures, 1);
    assert.deepEqual(st.lastError, { code: 'SIGNAL_STORAGE_OR_WORKER_FAILURE', at: NOW });
    assert.doesNotMatch(JSON.stringify(st), /private filesystem/);
  } finally { f.store.commit = commit; await f.close(); }
});

/* ---------- Phase 10: scanner 503 detail (API layer) ---------- */
test('durable scanner APIs answer 503 with the explicit not-available detail when unmounted', async () => {
  const app = express();
  mountSniperSignalApi(app, null, null);
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    for (const path of ['/api/sniper/signals/status', '/api/sniper/signals/snapshot', '/api/sniper/signals/history']) {
      const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`);
      assert.equal(res.status, 503, path);
      const body = await res.json();
      assert.equal(body.error, 'DURABLE_SCANNER_UNAVAILABLE');
      assert.equal(body.detail, 'CONTINUOUS SCANNER NOT AVAILABLE IN THIS ENVIRONMENT');
      assert.equal(body.executionEnabled, false);
    }
  } finally { server.close(); }
});

/* ---------- Phase 7: canonical provider/data_quality on house signal APIs ---------- */
const STUB_NOW = 1700006530;
function stubCandles(sym, granularity, count = 120) {
  const base = { 'EUR/USD': 1.1, 'XAU/USD': 4000 }[sym] || 100;
  const newest = Math.floor(STUB_NOW / granularity) * granularity;
  const out = [];
  let p = base;
  for (let i = 0; i < count; i++) {
    p = p * (1 + 0.0006 + Math.sin(i / 9) * 0.0004);
    out.push({ time: newest - (count - 1 - i) * granularity, open: p * 0.999, high: p * 1.002, low: p * 0.998, close: p, volume: 10 });
  }
  return out;
}
const stubFeed = {
  symbols: { 'EUR/USD': 'frxEURUSD', 'XAU/USD': 'frxXAUUSD' },
  fetchCandles: async (sym, g, n) => {
    if (sym === 'FAIL/ME') throw new Error('stub: no data');
    return stubCandles(sym, g, n);
  }
};
let apiServer, apiBase, apiDir;
const post = (p, b) => fetchAuth(apiBase + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });

before(async () => {
  process.env.ANTHROPIC_API_KEY = '';
  apiDir = mkdtempSync(join(tmpdir(), 'aurum-master-api-'));
  const store = createStore(join(apiDir, 'store.json'));
  const config = Object.assign(configFromEnv({ ANTHROPIC_API_KEY: '', DAILY_BUDGET_USD: '5' }), { apiKey: '' });
  const app = createApp({ store, config, feed: stubFeed });
  await new Promise((r) => { apiServer = app.listen(0, '127.0.0.1', r); });
  apiBase = `http://127.0.0.1:${apiServer.address().port}`;
});
after(() => { apiServer.close(); rmSync(apiDir, { recursive: true, force: true }); });

test('scan entries carry canonical provider + data_quality on success, invalid and failure paths', async () => {
  const r = await post('/api/signals/scan', { symbols: ['EUR/USD', 'FAIL/ME', 'NOPE/<SCRIPT>'] });
  assert.equal(r.status, 200);
  const d = await r.json();
  const [good, failed, invalid] = d.results;
  assert.equal(good.provider, 'deriv-public');
  assert.equal(good.data_quality, 'VALID');
  assert.equal(good.candle_current, true);
  assert.equal(failed.error, 'FEED_ERROR');
  assert.equal(failed.provider, 'deriv-public');
  assert.equal(failed.data_quality, 'UNAVAILABLE');
  assert.doesNotMatch(failed.detail, /stub/);
  assert.equal(invalid.error, 'INVALID_SYMBOL');
  assert.equal(invalid.provider, null);
  assert.equal(invalid.data_quality, 'INVALID_DATA');
});

test('analyze response carries canonical provider + data_quality', async () => {
  const r = await post('/api/signals/analyze', { symbol: 'XAU/USD', technicalOnly: true });
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.provider, 'deriv-public');
  assert.equal(body.data_quality, 'VALID');
  assert.equal(body.data_source, 'Deriv public candles');
  assert.ok(Number.isFinite(body.latest_candle_time) && body.latest_candle_time > 0);
});
