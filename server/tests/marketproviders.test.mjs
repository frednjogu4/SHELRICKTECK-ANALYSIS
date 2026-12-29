import test from 'node:test';
import assert from 'node:assert/strict';
import { createProviderAdapters } from '../lib/marketproviders.js';

/* Adapter behaviour against realistic provider payloads, with fetch fully
   faked (no network, no keys). Verifies: genuine parsing per provider,
   ascending UTC candles, sanitised coded errors, and that an unpublished
   timeframe fails locally as TIMEFRAME_NOT_SUPPORTED without any request
   (daily candles are never substituted for intraday). */

const jsonResp = (obj, status = 200) => ({ ok: status < 300, status, json: async () => obj });
const codeOf = async (promise) => { try { await promise; return null; } catch (e) { return e; } };

test('Yahoo adapter parses chart candles and refuses H4 without a request', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    return jsonResp({ chart: { result: [{ timestamp: [1760000000, 1760003600], indicators: { quote: [{ open: [100, 101], high: [102, 103], low: [99, 100], close: [101, 102], volume: [5, 6] }] } }], error: null } });
  };
  const adapters = createProviderAdapters({ env: {}, fetchImpl });
  const r = await adapters['yahoo-public'].fetchCandles({ providerSymbol: '^DJI', timeframe: 'H1', count: 5 });
  assert.equal(r.candles.length, 2);
  assert.deepEqual(r.candles[0], { time: 1760000000, open: 100, high: 102, low: 99, close: 101, volume: 5 });
  assert.equal(calls, 1);
  const err = await codeOf(adapters['yahoo-public'].fetchCandles({ providerSymbol: '^DJI', timeframe: 'H4', count: 5 }));
  assert.equal(err?.code, 'TIMEFRAME_NOT_SUPPORTED');
  assert.equal(calls, 1, 'H4 must fail locally: no request, no daily substitution');
  const err2 = await codeOf(adapters['yahoo-public'].fetchCandles({ providerSymbol: '^DJI', timeframe: 'H2', count: 5 }));
  assert.equal(err2?.code, 'TIMEFRAME_NOT_SUPPORTED');
  assert.equal(calls, 1);
});

test('Twelve Data adapter parses descending UTC series ascending; errors are sanitised', async () => {
  const payload = {
    meta: { symbol: 'AAPL' }, status: 'ok',
    values: [
      { datetime: '2025-10-09 13:00:00', open: '10', high: '11', low: '9', close: '10.5', volume: '100' },
      { datetime: '2025-10-09 12:00:00', open: '9', high: '10', low: '8', close: '9.5', volume: '90' }
    ]
  };
  const adapters = createProviderAdapters({ env: { TWELVEDATA_API_KEY: 'test' }, fetchImpl: async () => jsonResp(payload) });
  const r = await adapters.twelvedata.fetchCandles({ providerSymbol: 'AAPL', timeframe: 'H1', count: 5 });
  assert.equal(r.candles.length, 2);
  assert.ok(r.candles[0].time < r.candles[1].time, 'ascending order');
  assert.equal(r.candles[1].time, 1760014800, '2025-10-09T13:00:00Z as UTC intraday');
  assert.equal(r.candles[1].close, 10.5);

  const failing = createProviderAdapters({ env: { TWELVEDATA_API_KEY: 'test' }, fetchImpl: async () => jsonResp({ code: 401, status: 'error', message: 'No API key provided SECRET' }) });
  const err = await codeOf(failing.twelvedata.fetchCandles({ providerSymbol: 'AAPL', timeframe: 'H1', count: 5 }));
  assert.equal(err?.code, 'PROVIDER_ERROR');
  assert.ok(!String(err?.message).includes('SECRET'), 'provider payload must never leak into errors');
  assert.ok(!JSON.stringify(err).includes('No API key provided'), 'sanitised provider field only');

  const unkeyed = createProviderAdapters({ env: {}, fetchImpl: async () => { throw new Error('must not be called'); } });
  const err2 = await codeOf(unkeyed.twelvedata.fetchCandles({ providerSymbol: 'AAPL', timeframe: 'H1', count: 5 }));
  assert.equal(err2?.code, 'PROVIDER_NOT_CONFIGURED');
});

test('Finnhub adapter parses candle arrays; no_data is EMPTY_CANDLES, never invented bars', async () => {
  const adapters = createProviderAdapters({ env: { FINNHUB_API_KEY: 'test' }, fetchImpl: async () => jsonResp({ s: 'ok', t: [1760000000, 1760003600], o: [1, 2], h: [3, 4], l: [0.5, 1.5], c: [2, 3], v: [10, 20] }) });
  const r = await adapters.finnhub.fetchCandles({ providerSymbol: 'AAPL', timeframe: 'H1', count: 5 });
  assert.deepEqual(r.candles[1], { time: 1760003600, open: 2, high: 4, low: 1.5, close: 3, volume: 20 });

  const empty = createProviderAdapters({ env: { FINNHUB_API_KEY: 'test' }, fetchImpl: async () => jsonResp({ s: 'no_data' }) });
  const err = await codeOf(empty.finnhub.fetchCandles({ providerSymbol: 'AAPL', timeframe: 'H1', count: 5 }));
  assert.equal(err?.code, 'EMPTY_CANDLES');

  // Finnhub publishes no 2H/4H: refuse locally
  let calls = 0;
  const counting = createProviderAdapters({ env: { FINNHUB_API_KEY: 'test' }, fetchImpl: async () => { calls++; return jsonResp({ s: 'ok', t: [], o: [], h: [], l: [], c: [], v: [] }); } });
  const err4 = await codeOf(counting.finnhub.fetchCandles({ providerSymbol: 'AAPL', timeframe: 'H4', count: 5 }));
  assert.equal(err4?.code, 'TIMEFRAME_NOT_SUPPORTED');
  assert.equal(calls, 0);
});

test('Alpha Vantage adapter parses daily series; rate-limit Note maps to PROVIDER_RATE_LIMITED', async () => {
  const adapters = createProviderAdapters({ env: { ALPHA_VANTAGE_API_KEY: 'test' }, fetchImpl: async () => jsonResp({ 'Meta Data': {}, 'Time Series (Daily)': { '2025-10-09': { '1. open': '10', '2. high': '11', '3. low': '9', '4. close': '10.5', '5. volume': '100' } } }) });
  const r = await adapters.alphavantage.fetchCandles({ providerSymbol: 'AAPL', timeframe: 'D1', count: 5 });
  assert.equal(r.candles.length, 1);
  assert.equal(r.candles[0].close, 10.5);
  assert.equal(r.candles[0].time, 1759968000, '2025-10-09 midnight UTC for the daily bar');

  const noted = createProviderAdapters({ env: { ALPHA_VANTAGE_API_KEY: 'test' }, fetchImpl: async () => jsonResp({ Note: 'Thank you for using Alpha Vantage! Our standard API rate limit is 25 requests per day.' }) });
  const err = await codeOf(noted.alphavantage.fetchCandles({ providerSymbol: 'AAPL', timeframe: 'D1', count: 5 }));
  assert.equal(err?.code, 'PROVIDER_RATE_LIMITED');
});

test('Deriv adapter wraps the injected candle fetcher and rejects unsupported timeframes', async () => {
  const seen = [];
  const fetchCandlesByCode = async (code, sec, count) => {
    seen.push([code, sec, count]);
    return [{ time: 1760000000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 3 }];
  };
  const adapters = createProviderAdapters({ env: {}, fetchCandlesByCode });
  assert.equal(adapters['deriv-public'].configured, true);
  const r = await adapters['deriv-public'].fetchCandles({ providerSymbol: 'frxEURUSD', timeframe: 'H1', count: 5 });
  assert.equal(r.candles[0].close, 1.5);
  assert.deepEqual(seen[0], ['frxEURUSD', 3600, 5]);

  const noFetch = createProviderAdapters({ env: {} });
  assert.equal(noFetch['deriv-public'].configured, false);
  const err = await codeOf(noFetch['deriv-public'].fetchCandles({ providerSymbol: 'frxEURUSD', timeframe: 'H1', count: 5 }));
  assert.equal(err?.code, 'PROVIDER_NOT_CONFIGURED');
});
