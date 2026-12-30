/* Canonical refresh cadence + central-service caching behaviour:
 * per-timeframe TTLs from MD_REFRESH_MS, M30 served where a provider
 * publishes it, and the separate quote cache with in-flight de-duplication.
 * All providers are stubs; no network. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { MD_REFRESH_MS, MD_TIMEFRAMES, refreshMsForSeconds, timeframeCatalogue } from '../lib/marketdata/timeframes.js';
import { createMarketDataService } from '../lib/marketdata/service.js';

const NOW = Date.UTC(2026, 11, 23, 12, 30); // Wednesday 23 Dec 2026 12:30 UTC — forex open

test('MD_REFRESH_MS: canonical cadence inside the documented refresh budget', () => {
  assert.deepEqual({ ...MD_REFRESH_MS }, { M1: 10_000, M5: 15_000, M15: 30_000, M30: 45_000, H1: 90_000, H4: 240_000, D1: 600_000 });
});

test('refreshMsForSeconds: second-based granularities land in the same cadence bands', () => {
  assert.equal(refreshMsForSeconds(60), 10_000);
  assert.equal(refreshMsForSeconds(120), 15_000);
  assert.equal(refreshMsForSeconds(300), 15_000);
  assert.equal(refreshMsForSeconds(900), 30_000);
  assert.equal(refreshMsForSeconds(1800), 45_000);
  assert.equal(refreshMsForSeconds(3600), 90_000);
  assert.equal(refreshMsForSeconds(14400), 240_000);
  assert.equal(refreshMsForSeconds(86400), 600_000);
  assert.equal(refreshMsForSeconds(0), 60_000);
  assert.equal(refreshMsForSeconds(NaN), 60_000);
});

test('timeframeCatalogue advertises M30 with its refresh cadence', () => {
  const m30 = timeframeCatalogue().find((t) => t.timeframe === 'M30');
  assert.deepEqual(m30, { timeframe: 'M30', seconds: 1800, refresh_ms: 45_000, aliases: ['m30', '30m', '30min', '30mins', '30minute', '30minutes'] });
});

/** Rows for one timeframe ending at the last complete bucket before `nowMs` (UTC-aligned). */
function rowsFor(nowMs, tf, limit) {
  const sec = MD_TIMEFRAMES[tf];
  const lastOpen = Math.floor(nowMs / 1000 / sec) * sec - sec;
  const rows = [];
  for (let i = 0; i < limit; i++) {
    const time = lastOpen - (limit - 1 - i) * sec;
    const open = 1.1 + i * 0.0002;
    rows.push({ time, open, high: open + 0.0003, low: open - 0.0003, close: open + 0.0002, volume: null });
  }
  return rows;
}

function stubDerivAdapter(counter, nowMs) {
  return {
    id: 'deriv',
    configured: true,
    getCapabilities: () => ({
      id: 'deriv', name: 'Deriv public feed', kind: 'websocket', role: 'stub', requires_key: false, configured: true,
      timeframes: ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1'], candles: true, quote: true, news: false,
      asset_classes: ['FOREX', 'METALS', 'CRYPTO', 'ENERGY'], limits: {}, notes: null, docs: null
    }),
    getCandles: async ({ symbol, timeframe, limit }) => {
      counter.candles++;
      return { rows: rowsFor(nowMs(), timeframe, limit), meta: { provider_symbol: symbol, exchange: 'Deriv' } };
    },
    getQuote: async () => {
      counter.quotes++;
      return { price: 1.101, bid: null, ask: null, timestamp: nowMs(), exchange: 'Deriv', market_open: true };
    },
    getHealth: () => ({ id: 'deriv', name: 'Deriv public feed', configured: true, state: 'CONNECTED', lastOkAt: nowMs(), lastDataOkAt: nowMs(), lastErrorAt: null, lastError: null, latencyMs: 1, failures: 0, retryAfterMs: null, requests: counter.candles + counter.quotes }),
    secrets: () => [],
    alignment: () => 'utc',
    verifyInstrument: async () => ({ status: 'VERIFIED', evidence: null, checked_at: nowMs() })
  };
}

test('candles: cache serves within the timeframe refresh interval, refetches after it', async () => {
  let nowMs = NOW;
  const counter = { candles: 0, quotes: 0 };
  const svc = createMarketDataService({ env: {}, adapters: [stubDerivAdapter(counter, () => nowMs)], now: () => nowMs, log: () => {} });
  const first = await svc.candles({ symbol: 'EURUSD', timeframe: 'M5', limit: 80 });
  assert.equal(first.provider, 'deriv');
  assert.ok(first.candles.length >= 60, 'validated candles served');
  assert.equal(counter.candles, 1);
  const second = await svc.candles({ symbol: 'EURUSD', timeframe: 'M5', limit: 80 });
  assert.equal(second.cache, 'hit');
  assert.equal(counter.candles, 1, 'second read inside the interval comes from cache');
  nowMs += MD_REFRESH_MS.M5;
  const third = await svc.candles({ symbol: 'EURUSD', timeframe: 'M5', limit: 80 });
  assert.equal(third.cache, 'miss');
  assert.equal(counter.candles, 2, 'provider asked again once the cadence elapsed');
});

test('candles: concurrent identical requests share one upstream fetch', async () => {
  const nowMs = NOW;
  const counter = { candles: 0, quotes: 0 };
  const svc = createMarketDataService({ env: {}, adapters: [stubDerivAdapter(counter, () => nowMs)], now: () => nowMs, log: () => {} });
  const [a, b] = await Promise.all([
    svc.candles({ symbol: 'EURUSD', timeframe: 'H1', limit: 80 }),
    svc.candles({ symbol: 'EURUSD', timeframe: 'H1', limit: 80 })
  ]);
  assert.equal(counter.candles, 1);
  assert.deepEqual([a.cache, b.cache].sort(), ['miss', 'shared']);
});

test('candles: M30 is served where the provider publishes it', async () => {
  const nowMs = NOW;
  const counter = { candles: 0, quotes: 0 };
  const svc = createMarketDataService({ env: {}, adapters: [stubDerivAdapter(counter, () => nowMs)], now: () => nowMs, log: () => {} });
  const out = await svc.candles({ symbol: 'EURUSD', timeframe: '30m', limit: 80 });
  assert.equal(out.timeframe, 'M30');
  assert.equal(out.provider, 'deriv');
  assert.notEqual(out.quality_status, 'INCOMPLETE', 'M30 series is complete enough to analyse');
  assert.ok(out.candles.length >= 60, 'M30 candles validated and served');
});

test('quote: cached separately for 5 s and concurrent calls de-duplicated', async () => {
  let nowMs = NOW;
  const counter = { candles: 0, quotes: 0 };
  const svc = createMarketDataService({ env: {}, adapters: [stubDerivAdapter(counter, () => nowMs)], now: () => nowMs, log: () => {} });
  const [a, b] = await Promise.all([svc.quote({ symbol: 'EURUSD' }), svc.quote({ symbol: 'EURUSD' })]);
  assert.equal(counter.quotes, 1, 'concurrent quotes share one upstream call');
  assert.deepEqual([a.cache, b.cache].sort(), ['miss', 'shared']);
  assert.equal(a.price, 1.101);
  const c = await svc.quote({ symbol: 'EURUSD' });
  assert.equal(c.cache, 'hit');
  assert.equal(counter.quotes, 1);
  nowMs += 5001;
  const d = await svc.quote({ symbol: 'EURUSD' });
  assert.equal(d.cache, 'miss');
  assert.equal(counter.quotes, 2, 'quote refetched after the quote TTL');
});
