import test from 'node:test';
import assert from 'node:assert/strict';
import { createHostedScanner, signalState, UNAVAILABLE_RETRY_HINT } from '../../src/hostedscan.js';

/*
 * Master repair (frontend handling): a feed or cloud answer that is null,
 * undefined or the wrong shape must degrade to an honest per-market
 * "unavailable" reading with retry guidance — never a crash, never an
 * invented signal. Existing detail wording is unchanged; the retry hint
 * rides alongside as its own field.
 */

const resolvesUndefined = async () => undefined;
const resolvesNull = async () => null;
const cloudError = (detail) => ({ error: 'FEED_ERROR', detail });

test('feed resolving undefined + cloud resolving undefined: unavailable with retry guidance, no throw', async () => {
  const scanner = createHostedScanner({ fetchCandles: resolvesUndefined, cloudScan: resolvesUndefined });
  const [reading] = await scanner.scan(['EUR/USD']);
  assert.equal(signalState(reading), 'unavailable');
  assert.equal(reading.error, 'FEED_ERROR');
  assert.equal(reading.detail, 'This browser: the candle feed returned no data for EUR/USD Shelricktech cloud: no reading returned for EUR/USD.');
  assert.equal(reading.retryable, true);
  assert.equal(reading.retry_hint, UNAVAILABLE_RETRY_HINT);
  assert.match(reading.retry_hint, /scan again/);
  assert.equal(reading.signal, undefined, 'an unavailable reading carries no signal');
});

test('a stray null series is a feed failure: the cloud is asked, its reason is shown', async () => {
  const asked = [];
  const scanner = createHostedScanner({
    fetchCandles: async (symbol, granularity) => (granularity === 300 ? null : [{ epoch: 1800000000, open: 1, high: 1, low: 1, close: 1 }]),
    cloudScan: async (symbols) => { asked.push([...symbols]); return new Map(symbols.map((s) => [s, { symbol: s, ...cloudError('Deriv public WebSocket connection failed') }])); }
  });
  const [reading] = await scanner.scan(['EUR/USD']);
  assert.deepEqual(asked, [['EUR/USD']], 'null series -> cloud fallback');
  assert.equal(signalState(reading), 'unavailable');
  assert.equal(reading.detail, 'This browser: the candle feed returned no data for EUR/USD Shelricktech cloud: Deriv public WebSocket connection failed');
  assert.equal(reading.retry_hint, UNAVAILABLE_RETRY_HINT);
});

test('cloudScan resolving a plain object (not a Map) is read per symbol', async () => {
  const scanner = createHostedScanner({
    fetchCandles: resolvesUndefined,
    cloudScan: async () => ({ 'EUR/USD': { symbol: 'EUR/USD', ...cloudError('Deriv public WebSocket connection failed') } })
  });
  const [reading] = await scanner.scan(['EUR/USD']);
  assert.equal(signalState(reading), 'unavailable');
  assert.equal(reading.detail, 'This browser: the candle feed returned no data for EUR/USD Shelricktech cloud: Deriv public WebSocket connection failed');
  assert.equal(reading.retry_hint, UNAVAILABLE_RETRY_HINT);
});

test('index CFD with an object-shaped cloud failure: unavailable + retry hint', async () => {
  const scanner = createHostedScanner({
    fetchCandles: resolvesNull,
    cloudScan: async () => ({ US30: { symbol: 'US30', ...cloudError('Yahoo Finance HTTP 503') } })
  });
  const [reading] = await scanner.scan(['US30']);
  assert.equal(signalState(reading), 'unavailable');
  assert.equal(reading.detail, 'Shelricktech cloud: Yahoo Finance HTTP 503');
  assert.equal(reading.data_source, 'unavailable');
  assert.equal(reading.retryable, true);
  assert.equal(reading.retry_hint, UNAVAILABLE_RETRY_HINT);
  assert.equal(reading.signal, undefined);
});

test('Map-shaped cloud failures keep the exact existing wording and gain the hint', async () => {
  const scanner = createHostedScanner({
    fetchCandles: resolvesUndefined,
    cloudScan: async (symbols) => new Map(symbols.map((s) => [s, { symbol: s, ...cloudError('no answer (Too many requests; wait one minute and retry.).') }]))
  });
  const [reading] = await scanner.scan(['GBP/JPY', 'GBP/JPY']);
  assert.equal(reading.detail, 'This browser: the candle feed returned no data for GBP/JPY Shelricktech cloud: no answer (Too many requests; wait one minute and retry.).');
  assert.equal(reading.retry_hint, UNAVAILABLE_RETRY_HINT);
});

test('empty and null scan requests resolve to an empty list, never a throw', async () => {
  const scanner = createHostedScanner({ fetchCandles: resolvesUndefined, cloudScan: resolvesUndefined });
  assert.deepEqual(await scanner.scan([]), []);
  assert.deepEqual(await scanner.scan(null), []);
  assert.deepEqual(await scanner.scan(undefined), []);
});
