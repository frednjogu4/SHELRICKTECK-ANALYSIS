/* Multi-provider market data + canonical signals — provider, candle, pipeline, signal and API tests.
   Every provider is mocked (no network): the run-node-tests guard refuses outside connections anyway. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeTimeframe, intelTimeframe, timeframeCatalogue } from '../lib/marketdata/timeframes.js';
import { requestJson, ProviderError, createRateLimiter, createGate, redact } from '../lib/marketdata/http.js';
import { normalizeCandles, validateCandles, validateQuote, toEpochMs } from '../lib/marketdata/candles.js';
import { CATALOGUE, findInstrument } from '../lib/marketdata/catalogue.js';
import { sessionClosed } from '../lib/marketdata/sessions.js';
import { createMarketDataService, validateMarketDataConfig, crossCheck } from '../lib/marketdata/service.js';
import { createSignalService, evaluateStrategy } from '../lib/marketdata/signals.js';
import { classifyAlphaVantage, parseAvSeries, createAlphaVantageAdapter } from '../lib/marketdata/providers/alphavantage.js';
import { createFinnhubAdapter } from '../lib/marketdata/providers/finnhub.js';
import { createTwelveDataAdapter } from '../lib/marketdata/providers/twelvedata.js';
import { createApp, configFromEnv, authenticatedFetch } from './helpers/authenticated-api.mjs';
import { createStore } from '../lib/store.js';

const TD_KEY = 'td-test-key-0123456789';
const FH_KEY = 'fh-test-key-0123456789';
const AV_KEY = 'av-test-key-0123456789';
const NOW = Date.UTC(2026, 11, 23, 12, 30); // Wednesday 23 Dec 2026 12:30 UTC: forex open, NYSE closed (07:30 New York)
const H = 3600_000;
const noSleep = async () => {};

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const pad = (n) => String(n).padStart(2, '0');
const tdStamp = (ms, daily = false) => { const d = new Date(ms); const day = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; return daily ? day : `${day} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:00`; };

/** n hourly candles; the last one opens at `lastOpen`. Trend + oscillation so swings and indicators form. */
function series(n, lastOpen, { step = 0.0004, base = 1.1, amp = 0.002, tfMs = H, skipWeekendFx = true } = {}) {
  const out = [];
  let t = lastOpen, i = n;
  const times = [];
  while (times.length < n) { if (!skipWeekendFx || !sessionClosed(findInstrument('EURUSD'), t / 1000)) times.unshift(t); t -= tfMs; }
  let prev = base;
  times.forEach((ts, k) => {
    const close = base + k * step + amp * Math.sin(k / 4);
    const open = prev; prev = close;
    out.push({ ts, open, high: Math.max(open, close) + 0.0003, low: Math.min(open, close) - 0.0003, close });
    i--;
  });
  return out;
}
const tdValues = (rows, daily = false) => rows.map((r) => ({ datetime: tdStamp(r.ts, daily), open: String(r.open), high: String(r.high), low: String(r.low), close: String(r.close) }));

function mockFetch(routes) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url: String(url), headers: init.headers || {} });
    for (const [match, reply] of routes) if (String(url).includes(match)) return typeof reply === 'function' ? reply(String(url), init) : reply.clone();
    return json({ status: 'error', code: 404, message: 'not mocked' }, 404);
  };
  fn.calls = calls;
  return fn;
}

const derivFeed = (rowsByCode = {}, { fail = null } = {}) => ({
  fetchActiveSymbols: async () => [{ code: 'frxEURUSD', name: 'EUR/USD', market: 'forex', submarket: 'major_pairs', open: true, suspended: false }, { code: 'cryBTCUSD', name: 'BTC/USD', market: 'cryptocurrency', open: true, suspended: false }],
  fetchCandlesByCode: async (code) => { if (fail) throw new Error(fail); const rows = rowsByCode[code]; if (!rows) throw new Error('InvalidSymbol'); return rows.map((r) => ({ time: r.ts / 1000, open: r.open, high: r.high, low: r.low, close: r.close })); },
  fetchTickByCode: async (code) => ({ code, quote: 1.1, epoch: Math.floor(NOW / 1000) - 2 })
});

/* ---------------- timeframes ---------------- */
test('timeframes: only M1 M5 M15 M30 H1 H4 D1, aliases normalised, others refused', () => {
  for (const [a, k] of [['1m', 'M1'], ['1M', 'M1'], ['M1', 'M1'], ['5min', 'M5'], ['15m', 'M15'], ['30m', 'M30'], ['M30', 'M30'], ['30min', 'M30'], ['1800', 'M30'], ['1h', 'H1'], ['60min', 'H1'], ['4H', 'H4'], ['240', null], ['14400', 'H4'], ['1day', 'D1'], ['daily', 'D1'], ['D', 'D1']]) assert.equal(normalizeTimeframe(a), k, a);
  for (const bad of ['H2', 'W1', '1w', '', null, undefined, '1month', 'x'.repeat(40)]) assert.equal(normalizeTimeframe(bad), null, String(bad));
  assert.equal(intelTimeframe('M5'), '5M'); assert.equal(intelTimeframe('daily'), '1D');
  assert.deepEqual(timeframeCatalogue().map((t) => t.timeframe), ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1']);
});

/* ---------------- HTTP layer ---------------- */
test('requestJson maps 401/403/404/429/5xx/timeout/bad JSON and retries only transient failures', async () => {
  const one = (res) => async () => res.clone();
  await assert.rejects(requestJson({ fetchImpl: one(json({}, 401)), url: 'https://x', sleep: noSleep }), (e) => e.code === 'AUTH_FAILED');
  await assert.rejects(requestJson({ fetchImpl: one(json({}, 403)), url: 'https://x', sleep: noSleep }), (e) => e.code === 'ENTITLEMENT_REQUIRED');
  await assert.rejects(requestJson({ fetchImpl: one(json({}, 404)), url: 'https://x', sleep: noSleep }), (e) => e.code === 'UNSUPPORTED_INSTRUMENT');
  await assert.rejects(requestJson({ fetchImpl: one(new Response('nope', { status: 200 })), url: 'https://x', sleep: noSleep }), (e) => e.code === 'BAD_RESPONSE');
  let t = 0; const clock = () => t;
  const limiter = createRateLimiter({ perMinute: 100, clock });
  await assert.rejects(requestJson({ fetchImpl: one(json({}, 429, { 'retry-after': '7' })), url: 'https://x', sleep: noSleep, limiter }), (e) => e.code === 'RATE_LIMITED' && e.retryAfterMs === 7000);
  assert.ok(limiter.stats().coolingDownMs >= 6000, 'Retry-After starts a cool-down');
  assert.throws(() => limiter.acquire(), (e) => e.code === 'RATE_LIMITED');
  t += 8000; limiter.acquire();
  let n = 0;
  const flaky = async () => (++n < 2 ? json({}, 503) : json({ ok: true }));
  assert.deepEqual(await requestJson({ fetchImpl: flaky, url: 'https://x', sleep: noSleep }), { ok: true }); assert.equal(n, 2, '5xx is retried');
  let m = 0;
  await assert.rejects(requestJson({ fetchImpl: async () => { m++; return json({}, 401); }, url: 'https://x', sleep: noSleep, retries: 3 }), (e) => e.code === 'AUTH_FAILED'); assert.equal(m, 1, 'auth failures are not retried');
  let k = 0;
  const hang = (url, init) => { k++; return new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted')))); };
  await assert.rejects(requestJson({ fetchImpl: hang, url: 'https://x', timeoutMs: 100, retries: 1, sleep: noSleep }), (e) => e.code === 'TIMEOUT'); assert.equal(k, 2, 'timeouts are retried');
  assert.equal(new ProviderError('AUTH_FAILED', { detail: 'x' }).message.includes('key'), false, 'fixed message, no secrets');
  assert.equal(redact('https://a?apikey=SECRET123&x=1 token=abc', ['SECRET123']), 'https://a?apikey=[redacted]&x=1 token=[redacted]');
});

test('rate limiter budget and concurrency gate', async () => {
  let t = 0; const l = createRateLimiter({ perMinute: 2, clock: () => t });
  l.acquire(); l.acquire(); assert.throws(() => l.acquire(), (e) => e.code === 'RATE_LIMITED'); t = 60_001; l.acquire();
  const g = createGate({ max: 1, maxQueued: 1 });
  let release; const first = g.run(() => new Promise((r) => { release = r; }));
  const second = g.run(async () => 'second');
  await assert.rejects(g.run(async () => 'third'), (e) => e.code === 'RATE_LIMITED');
  release('first'); assert.equal(await first, 'first'); assert.equal(await second, 'second');
});

/* ---------------- candles ---------------- */
const EURUSD = findInstrument('EURUSD');
const norm = (rows, tf = 'H1', inst = EURUSD, nowMs = NOW) => normalizeCandles(rows.map((r) => ({ time: r.ts, open: r.open, high: r.high, low: r.low, close: r.close })), { instrument: inst, candidate: inst.candidates[0], timeframe: tf, provider: 'deriv', nowMs });

test('candle normaliser: canonical fields, UTC parsing, no fabrication', () => {
  assert.equal(toEpochMs('2026-12-23 11:00:00'), Date.UTC(2026, 11, 23, 11)); assert.equal(toEpochMs('2026-12-23'), Date.UTC(2026, 11, 23));
  assert.equal(toEpochMs(1766487600), 1766487600000); assert.ok(Number.isNaN(toEpochMs('12/23/2026 11:00'))), assert.ok(Number.isNaN(toEpochMs('2026-12-23T11:00:00+03:00')) === false);
  const rows = series(3, Date.UTC(2026, 11, 23, 12));
  const c = norm(rows);
  for (const key of ['symbol', 'canonical_symbol', 'asset_class', 'timeframe', 'provider', 'exchange', 'timestamp', 'open', 'high', 'low', 'close', 'volume', 'is_complete', 'retrieved_at', 'quality_status']) assert.ok(key in c[0], key);
  assert.equal(c[0].symbol, 'EURUSD'); assert.equal(c[0].canonical_symbol, 'EUR/USD'); assert.equal(c[0].volume, null, 'no volume is null, never 0');
  assert.equal(c[2].is_complete, false, '12:00 H1 candle is still forming at 12:30'); assert.equal(c[1].is_complete, true);
  assert.ok(Number.isNaN(normalizeCandles([{ time: 1, open: 'abc', high: 1, low: 1, close: 1 }], { instrument: EURUSD, timeframe: 'H1', provider: 'x' })[0].open));
});

test('candle validator: VALID, PENDING forming candle, INVALID shapes, STALE vs MARKET_CLOSED, INCOMPLETE', () => {
  const good = norm(series(120, Date.UTC(2026, 11, 23, 12)));
  const v = validateCandles(good, { instrument: EURUSD, timeframe: 'H1', provider: 'deriv', nowMs: NOW });
  assert.equal(v.quality_status, 'VALID', JSON.stringify(v.reasons));
  assert.equal(v.candles.at(-1).quality_status, 'PENDING'); assert.equal(v.complete.length, 119);
  assert.equal(v.last_complete_timestamp, Date.UTC(2026, 11, 23, 11));

  const mutate = (fn) => { const c = good.map((x) => ({ ...x })); fn(c); return validateCandles(c, { instrument: EURUSD, timeframe: 'H1', provider: 'deriv', nowMs: NOW }); };
  assert.equal(mutate((c) => { c[50].timestamp = c[49].timestamp; }).reasons[0].code, 'DUPLICATE_TIMESTAMP');
  assert.equal(mutate((c) => { c[50].high = c[50].low - 0.01; }).quality_status, 'INVALID');
  assert.equal(mutate((c) => { c[50].close = NaN; }).reasons[0].code, 'NON_NUMERIC_OHLC');
  assert.equal(mutate((c) => { c[50].timestamp += 60_000; }).reasons[0].code, 'OFF_GRID');
  assert.equal(mutate((c) => { [c[50], c[51]] = [c[51], c[50]]; }).reasons[0].code, 'OUT_OF_ORDER');
  assert.equal(mutate((c) => { c[10].timeframe = 'M5'; }).reasons[0].code, 'WRONG_TIMEFRAME');
  assert.equal(mutate((c) => { c[10].provider = 'twelve_data'; }).reasons[0].code, 'MIXED_PROVIDERS');
  assert.equal(mutate((c) => { c[10].symbol = 'GBPUSD'; }).reasons[0].code, 'WRONG_INSTRUMENT');
  assert.equal(mutate((c) => { c[10].is_complete = false; }).reasons[0].code, 'COMPLETION_MISMATCH');
  assert.equal(validateCandles([], { instrument: EURUSD, timeframe: 'H1', nowMs: NOW }).quality_status, 'PROVIDER_UNAVAILABLE');
  assert.equal(validateCandles(good, { instrument: EURUSD, timeframe: 'H2', nowMs: NOW }).quality_status, 'UNSUPPORTED');
  assert.equal(validateCandles(good, { instrument: null, timeframe: 'H1', nowMs: NOW }).quality_status, 'UNSUPPORTED');

  // Provider stopped 5 hours ago while forex is open -> STALE
  const stale = norm(series(120, Date.UTC(2026, 11, 23, 7)));
  assert.equal(validateCandles(stale, { instrument: EURUSD, timeframe: 'H1', provider: 'deriv', nowMs: NOW }).quality_status, 'STALE');
  // Saturday: last candle Friday 21:00 (before the 22:00 close) -> MARKET_CLOSED, still analysable
  const sat = Date.UTC(2026, 11, 26, 15);
  const fri = norm(series(120, Date.UTC(2026, 11, 25, 20)), 'H1', EURUSD, sat);
  const closed = validateCandles(fri, { instrument: EURUSD, timeframe: 'H1', provider: 'deriv', nowMs: sat });
  assert.ok(['MARKET_CLOSED', 'STALE'].includes(closed.quality_status));
  const friNormal = norm(series(120, Date.UTC(2026, 11, 18, 21)), 'H1', EURUSD, Date.UTC(2026, 11, 19, 15));
  assert.equal(validateCandles(friNormal, { instrument: EURUSD, timeframe: 'H1', provider: 'deriv', nowMs: Date.UTC(2026, 11, 19, 15) }).quality_status, 'MARKET_CLOSED', 'weekend closure is not a provider failure');
  // Too little history / too many holes
  assert.equal(validateCandles(norm(series(30, Date.UTC(2026, 11, 23, 12))), { instrument: EURUSD, timeframe: 'H1', provider: 'deriv', nowMs: NOW }).reasons.at(-1).code, 'INSUFFICIENT_HISTORY');
  const holes = good.filter((_, i) => i % 2 === 0 || i > 110);
  assert.equal(validateCandles(holes, { instrument: EURUSD, timeframe: 'H1', provider: 'deriv', nowMs: NOW }).quality_status, 'INCOMPLETE');
  // Quotes
  assert.equal(validateQuote({ price: 1.1, timestamp: NOW - 5000 }, { nowMs: NOW }).quality_status, 'VALID');
  assert.equal(validateQuote({ price: 1.1, timestamp: NOW - 600_000 }, { nowMs: NOW }).quality_status, 'STALE');
  assert.equal(validateQuote({ price: 1.1, timestamp: NOW - 600_000 }, { nowMs: NOW, marketClosed: true }).quality_status, 'MARKET_CLOSED');
  assert.equal(validateQuote({ price: 0, timestamp: NOW }, { nowMs: NOW }).quality_status, 'INVALID');
});

test('session calendar: OTC weekend, NYSE and Xetra hours with DST, crypto 24/7', () => {
  const spx = findInstrument('SPX500'), dax = findInstrument('GER40'), btc = findInstrument('BTCUSD');
  assert.equal(sessionClosed(EURUSD, Date.UTC(2026, 11, 26, 12) / 1000), true);
  assert.equal(sessionClosed(EURUSD, Date.UTC(2026, 11, 23, 12) / 1000), false);
  assert.equal(sessionClosed(spx, Date.UTC(2026, 11, 23, 15) / 1000), false, '10:00 New York (winter, UTC-5)');
  assert.equal(sessionClosed(spx, Date.UTC(2026, 11, 23, 14) / 1000), true, '09:00 New York');
  assert.equal(sessionClosed(spx, Date.UTC(2026, 6, 15, 14) / 1000), false, '10:00 New York in summer (UTC-4)');
  assert.equal(sessionClosed(dax, Date.UTC(2026, 11, 23, 8) / 1000), false, '09:00 Frankfurt');
  assert.equal(sessionClosed(dax, Date.UTC(2026, 11, 23, 17) / 1000), true, '18:00 Frankfurt');
  assert.equal(sessionClosed(btc, Date.UTC(2026, 11, 26, 12) / 1000), false);
});

/* ---------------- catalogue identity rules ---------------- */
test('catalogue: seven categories covered, aliases resolve, no cross-identity substitution', () => {
  const classes = new Set(CATALOGUE.map((i) => i.asset_class));
  for (const c of ['FOREX', 'METALS', 'INDICES', 'ENERGY', 'CRYPTO', 'STOCKS']) assert.ok(classes.has(c), c);
  assert.equal(findInstrument('US100').symbol, 'NAS100'); assert.equal(findInstrument('DE40').symbol, 'GER40'); assert.equal(findInstrument('eur/usd').symbol, 'EURUSD');
  assert.equal(findInstrument('<script>'), null); assert.equal(findInstrument('UNKNOWN1'), null);
  const wti = findInstrument('WTIUSD'), brent = findInstrument('BRENTUSD');
  assert.ok(wti.candidates.every((c) => c.identity.includes('WTI'))); assert.ok(brent.candidates.every((c) => c.identity.includes('BRENT')));
  assert.ok(findInstrument('GER40').candidates.every((c) => c.identity === 'index:DAX40'));
  const btc = findInstrument('BTCUSD');
  assert.equal(new Set(btc.candidates.map((c) => c.identity)).size, 2, 'Deriv index and Coinbase are different identities');
  assert.ok(findInstrument('XAUUSD').candidates.every((c) => c.identity === 'metal-spot:XAUUSD'), 'spot gold never maps to futures');
});

/* ---------------- providers + pipeline ---------------- */
function tdRoutes(rows, extra = []) {
  return [...extra, ['/time_series', () => json({ meta: { symbol: 'EUR/USD', interval: '1h', exchange: 'Physical Currency', type: 'Physical Currency' }, values: tdValues(rows), status: 'ok' })], ['/api_usage', json({ current_usage: 1, plan_limit: 8, plan_category: 'basic' })]];
}

test('Twelve Data: key only in header, success -> VALID canonical candles, health CONNECTED only after success', async () => {
  const rows = series(300, Date.UTC(2026, 11, 23, 12));
  const fetchImpl = mockFetch(tdRoutes(rows));
  const md = createMarketDataService({ env: { TWELVE_DATA_API_KEY: TD_KEY }, fetchImpl, feed: {}, now: () => NOW, sleep: noSleep });
  assert.equal(md.adapter('twelve_data').getHealth().state, 'NOT_CHECKED', 'a key alone is not CONNECTED');
  const out = await md.candles({ symbol: 'EURUSD', timeframe: '1h', limit: 300 });
  assert.equal(out.quality_status, 'VALID', JSON.stringify(out.reasons)); assert.equal(out.provider, 'twelve_data'); assert.equal(out.timeframe, 'H1');
  assert.equal(out.candles.length, 300); assert.equal(out.candles.at(-1).is_complete, false); assert.equal(out.candles[0].provider, 'twelve_data');
  assert.equal(out.fallback, null);
  const call = fetchImpl.calls[0];
  assert.ok(!call.url.includes(TD_KEY), 'key never in the URL'); assert.equal(call.headers.authorization, 'apikey ' + TD_KEY);
  assert.ok(call.url.includes('interval=1h') && call.url.includes('timezone=UTC') && call.url.includes('outputsize=300'));
  assert.equal(md.adapter('twelve_data').getHealth().state, 'CONNECTED');
  assert.equal((await md.candles({ symbol: 'EURUSD', timeframe: 'H1', limit: 300 })).cache, 'hit');
  assert.ok(!JSON.stringify(md.providers()).includes(TD_KEY), 'providers() never exposes the key');
  const inst = md.instrument('EURUSD');
  assert.equal(inst.support_status, 'LIVE'); assert.deepEqual(inst.timeframes.map((t) => t.timeframe), ['H1'], 'only what was proven is advertised before verification');
});

test('Twelve Data error bodies with HTTP 200, empty values, unsupported symbol, entitlement', async () => {
  const mk = (body) => createTwelveDataAdapter({ fetchImpl: mockFetch([['/time_series', json(body)]]), env: { TWELVE_DATA_API_KEY: TD_KEY }, now: () => NOW, sleep: noSleep });
  await assert.rejects(mk({ status: 'error', code: 401, message: 'bad key' }).getCandles({ symbol: 'EUR/USD', timeframe: 'H1' }), (e) => e.code === 'AUTH_FAILED');
  const a = mk({ status: 'error', code: 401, message: 'bad key' }); await a.getCandles({ symbol: 'EUR/USD', timeframe: 'H1' }).catch(() => {}); assert.equal(a.getHealth().state, 'AUTH_FAILED');
  await assert.rejects(mk({ status: 'error', code: 403, message: 'upgrade' }).getCandles({ symbol: 'EUR/USD', timeframe: 'H1' }), (e) => e.code === 'ENTITLEMENT_REQUIRED');
  await assert.rejects(mk({ status: 'error', code: 400, message: 'symbol not found' }).getCandles({ symbol: 'ZZZ/USD', timeframe: 'H1' }), (e) => e.code === 'UNSUPPORTED_INSTRUMENT');
  await assert.rejects(mk({ status: 'error', code: 429, message: 'credits' }).getCandles({ symbol: 'EUR/USD', timeframe: 'H1' }), (e) => e.code === 'RATE_LIMITED');
  await assert.rejects(mk({ meta: { symbol: 'EUR/USD', interval: '1h' }, values: [], status: 'ok' }).getCandles({ symbol: 'EUR/USD', timeframe: 'H1' }), (e) => e.code === 'EMPTY_RESPONSE');
  await assert.rejects(mk({ meta: { symbol: 'EUR/USD', interval: '5min' }, values: [{}], status: 'ok' }).getCandles({ symbol: 'EUR/USD', timeframe: 'H1' }), (e) => e.code === 'BAD_RESPONSE', 'wrong candle size is refused');
  await assert.rejects(mk({}).getCandles({ symbol: 'EUR/USD', timeframe: 'H2' }), (e) => e.code === 'INVALID_REQUEST');
  await assert.rejects(mk({}).getCandles({ symbol: 'EUR/USD;rm', timeframe: 'H1' }), (e) => e.code === 'INVALID_REQUEST');
  const none = createTwelveDataAdapter({ fetchImpl: mockFetch([]), env: {}, now: () => NOW });
  await assert.rejects(none.getCandles({ symbol: 'EUR/USD', timeframe: 'H1' }), (e) => e.code === 'NOT_CONFIGURED'); assert.equal(none.getHealth().state, 'NOT_CONFIGURED');
});

test('Twelve Data listing verification records evidence; NOT_LISTED stops routing', async () => {
  const fetchImpl = mockFetch([['/forex_pairs', json({ data: [{ symbol: 'EUR/USD', currency_base: 'Euro', currency_quote: 'US Dollar' }], status: 'ok' })], ['/commodities', json({ data: [], status: 'ok' })]]);
  const td = createTwelveDataAdapter({ fetchImpl, env: { TWELVE_DATA_API_KEY: TD_KEY }, now: () => NOW, sleep: noSleep });
  const eur = await td.verifyInstrument(findInstrument('EURUSD').candidates.find((c) => c.provider === 'twelve_data'));
  assert.equal(eur.status, 'VERIFIED'); assert.equal(eur.evidence.record.symbol, 'EUR/USD');
  const xau = await td.verifyInstrument(findInstrument('XAUUSD').candidates.find((c) => c.provider === 'twelve_data'));
  assert.equal(xau.status, 'NOT_LISTED');
});

test('fallback: same instrument only, logged; a different identity is never substituted', async () => {
  const rows = series(300, Date.UTC(2026, 11, 23, 12));
  const fetchImpl = mockFetch([['/time_series', json({ status: 'error', code: 500, message: 'down' })]]);
  const md = createMarketDataService({ env: { TWELVE_DATA_API_KEY: TD_KEY }, fetchImpl, feed: derivFeed({ frxEURUSD: rows, cryBTCUSD: rows }), now: () => NOW, sleep: noSleep });
  const eur = await md.candles({ symbol: 'EURUSD', timeframe: 'H1' });
  assert.equal(eur.quality_status, 'VALID'); assert.equal(eur.provider, 'deriv'); assert.equal(eur.fallback.from, 'twelve_data'); assert.equal(eur.fallback.identity, 'fx-spot:EURUSD');
  assert.equal(md.dataQuality().fallbacks.length, 1);
  const btc = await md.candles({ symbol: 'BTCUSD', timeframe: 'H1' });
  assert.notEqual(btc.provider, 'deriv', 'Deriv BTC index is not the Coinbase price');
  assert.equal(btc.quality_status, 'PROVIDER_UNAVAILABLE');
  assert.ok(btc.excluded.some((e) => e.provider === 'deriv' && e.reason === 'DIFFERENT_INSTRUMENT_IDENTITY'));
});

test('fallback that disagrees with the last good primary series is rejected, never averaged', async () => {
  const rows = series(300, Date.UTC(2026, 11, 23, 12));
  let fail = false;
  const fetchImpl = mockFetch([['/time_series', () => (fail ? json({ status: 'error', code: 500 }) : json({ meta: { symbol: 'EUR/USD', interval: '1h' }, values: tdValues(rows), status: 'ok' }))]]);
  const shifted = rows.map((r) => ({ ...r, open: r.open * 1.01, high: r.high * 1.01, low: r.low * 1.01, close: r.close * 1.01 }));
  const md = createMarketDataService({ env: { TWELVE_DATA_API_KEY: TD_KEY, MARKET_DATA_CACHE_TTL_MS: '0' }, fetchImpl, feed: derivFeed({ frxEURUSD: shifted }), now: () => NOW, sleep: noSleep });
  assert.equal((await md.candles({ symbol: 'EURUSD', timeframe: 'H1' })).provider, 'twelve_data');
  fail = true;
  const out = await md.candles({ symbol: 'EURUSD', timeframe: 'H1' });
  assert.equal(out.quality_status, 'INVALID'); assert.ok(out.reasons.some((r) => r.code === 'PROVIDER_DISAGREEMENT')); assert.equal(out.fallback.cross_check.agrees, false);
  const agree = crossCheck(normalizeCandles(rows.map((r) => ({ time: r.ts, ...r })), { instrument: EURUSD, timeframe: 'H1', provider: 'a', nowMs: NOW }), normalizeCandles(rows.map((r) => ({ time: r.ts, ...r })), { instrument: EURUSD, timeframe: 'H1', provider: 'b', nowMs: NOW }), 0.0005, 'H1');
  assert.equal(agree.agrees, true);
});

test('no configured provider -> PROVIDER_UNAVAILABLE / UNSUPPORTED, never a fabricated series', async () => {
  const md = createMarketDataService({ env: {}, fetchImpl: mockFetch([]), feed: {}, now: () => NOW });
  const oil = await md.candles({ symbol: 'WTIUSD', timeframe: 'H1' });
  assert.equal(oil.quality_status, 'PROVIDER_UNAVAILABLE'); assert.equal(oil.candles.length, 0); assert.ok(oil.excluded.every((e) => e.reason === 'NOT_CONFIGURED'));
  const dax = await md.candles({ symbol: 'GER40', timeframe: 'M5' });
  assert.equal(dax.quality_status, 'UNSUPPORTED', 'Yahoo offers D1 only and no other provider is configured');
  await assert.rejects(md.candles({ symbol: 'EURUSD', timeframe: 'H3' }), (e) => e.status === 400 && e.code === 'UNSUPPORTED_TIMEFRAME');
  await assert.rejects(md.candles({ symbol: 'NOPE', timeframe: 'H1' }), (e) => e.status === 400);
  await assert.rejects(md.candles({ symbol: 'EURUSD', timeframe: 'H1', limit: 5000 }), (e) => e.code === 'INVALID_LIMIT');
});

test('entitlement refusal is remembered and the timeframe is no longer advertised', async () => {
  const fetchImpl = mockFetch([['/time_series', json({ status: 'error', code: 403, message: 'upgrade' })]]);
  const md = createMarketDataService({ env: { TWELVE_DATA_API_KEY: TD_KEY }, fetchImpl, feed: {}, now: () => NOW, sleep: noSleep });
  const out = await md.candles({ symbol: 'AAPL', timeframe: 'M1' });
  assert.equal(out.quality_status, 'PROVIDER_UNAVAILABLE'); assert.equal(out.attempts[0].code, 'ENTITLEMENT_REQUIRED');
  const again = await md.candles({ symbol: 'AAPL', timeframe: 'M1' });
  assert.ok(again.excluded.some((e) => e.provider === 'twelve_data' && e.reason === 'ENTITLEMENT_REQUIRED'));
  assert.equal(fetchImpl.calls.length, 1, 'no second paid request');
});

test('Alpha Vantage: premium notes, rate-limit notes, Eastern time conversion, daily only by default', async () => {
  assert.throws(() => classifyAlphaVantage({ Information: 'This is a premium endpoint.' }), (e) => e.code === 'ENTITLEMENT_REQUIRED');
  assert.throws(() => classifyAlphaVantage({ Note: 'Our standard API rate limit is 25 requests per day.' }), (e) => e.code === 'RATE_LIMITED');
  assert.throws(() => classifyAlphaVantage({ 'Error Message': 'Invalid API call.' }), (e) => e.code === 'UNSUPPORTED_INSTRUMENT');
  const rows = parseAvSeries({ 'Meta Data': {}, 'Time Series (5min)': { '2026-12-23 10:05:00': { '1. open': '1', '2. high': '2', '3. low': '0.5', '4. close': '1.5', '5. volume': '10' }, '2026-12-23 10:00:00': { '1. open': '1', '2. high': '2', '3. low': '0.5', '4. close': '1.5', '5. volume': '10' } } }, { timeZone: 'America/New_York' });
  assert.equal(rows[0].time, Date.UTC(2026, 11, 23, 15, 0), '10:00 New York = 15:00 UTC in winter'); assert.ok(rows[0].time < rows[1].time);
  const av = createAlphaVantageAdapter({ fetchImpl: mockFetch([]), env: { ALPHA_VANTAGE_API_KEY: AV_KEY }, now: () => NOW });
  assert.deepEqual(av.getCapabilities().timeframes, ['D1']);
  await assert.rejects(av.getCandles({ symbol: 'AAPL', timeframe: 'H1' }), (e) => e.code === 'ENTITLEMENT_REQUIRED');
  await assert.rejects(av.getCandles({ symbol: 'AAPL', timeframe: 'H4' }), (e) => e.code === 'UNSUPPORTED_INSTRUMENT');
});

test('Finnhub: quotes and news, candles off without entitlement, empty quote = unsupported', async () => {
  const fetchImpl = mockFetch([['/quote?symbol=ZZZZ', json({ c: 0, d: null, dp: null, h: 0, l: 0, o: 0, pc: 0, t: 0 })], ['/quote', json({ c: 190.1, h: 191, l: 189, o: 190, pc: 189.5, t: Math.floor(NOW / 1000) - 30 })], ['/news', json([{ id: 1, headline: 'Fed holds', source: 'Reuters', url: 'https://example.com/a', datetime: Math.floor(NOW / 1000), summary: 'x'.repeat(500), category: 'general' }, { id: 2, headline: 'bad', url: 'javascript:alert(1)' }])]]);
  const fh = createFinnhubAdapter({ fetchImpl, env: { FINNHUB_API_KEY: FH_KEY }, now: () => NOW, sleep: noSleep });
  assert.equal((await fh.getQuote({ symbol: 'AAPL' })).price, 190.1);
  assert.equal(fetchImpl.calls[0].headers['x-finnhub-token'], FH_KEY); assert.ok(!fetchImpl.calls[0].url.includes(FH_KEY));
  await assert.rejects(fh.getQuote({ symbol: 'ZZZZ' }), (e) => e.code === 'UNSUPPORTED_INSTRUMENT');
  const news = await fh.getNews({});
  assert.equal(news.length, 1, 'non-https links are dropped'); assert.equal(news[0].summary.length, 280);
  const before = fetchImpl.calls.length;
  await assert.rejects(fh.getCandles({ symbol: 'AAPL', timeframe: 'H1' }), (e) => e.code === 'ENTITLEMENT_REQUIRED');
  await assert.rejects(fh.getCandles({ symbol: 'AAPL', timeframe: 'H4' }), (e) => e.code === 'UNSUPPORTED_INSTRUMENT');
  assert.equal(fetchImpl.calls.length, before, 'no request for a candle endpoint the plan lacks');
  assert.deepEqual(fh.getCapabilities().timeframes, []);
});

test('config check: problems reported, no key material', () => {
  const c = validateMarketDataConfig({ MARKET_DATA_PRIMARY_PROVIDER: 'bloomberg', MARKET_DATA_TIMEOUT_MS: '5', FINNHUB_API_KEY: 'short', TWELVE_DATA_API_KEY: TD_KEY });
  assert.equal(c.ok, false);
  const text = JSON.stringify(c);
  assert.ok(text.includes('MARKET_DATA_PRIMARY_PROVIDER') && text.includes('MARKET_DATA_TIMEOUT_MS') && text.includes('FINNHUB_API_KEY'));
  assert.ok(!text.includes(TD_KEY) && !text.includes('short"'));
  assert.equal(c.primary, 'twelve_data'); assert.equal(c.timeoutMs, 10_000);
  assert.equal(validateMarketDataConfig({ MARKET_DATA_PRIMARY_PROVIDER: 'alpha_vantage' }).problems[0].problem.includes('ALPHA_VANTAGE_API_KEY'), true);
});

/* ---------------- signals ---------------- */
test('strategy: deterministic evidence, confidence is not a probability', () => {
  const rows = series(300, Date.UTC(2026, 11, 23, 11)).map((r) => ({ time: r.ts / 1000, open: r.open, high: r.high, low: r.low, close: r.close }));
  const r = evaluateStrategy(rows, { timeframe: 'H1' });
  assert.ok(['BUY', 'WAIT', 'NO_SIGNAL', 'SELL'].includes(r.direction));
  assert.equal(r.evidence.length, 5); assert.equal(r.confidence.is_probability, false);
  for (const k of ['ema20', 'ema50', 'ema200', 'sma20', 'sma50', 'rsi14', 'macd', 'bollinger', 'atr14']) assert.ok(r.indicators[k] !== undefined && r.indicators[k] !== null, k);
  assert.deepEqual(evaluateStrategy(rows, { timeframe: 'H1' }), r, 'same input, same output');
  const down = rows.map((c) => ({ ...c, open: 3 - c.open, close: 3 - c.close, high: 3 - c.low, low: 3 - c.high }));
  assert.notEqual(evaluateStrategy(down, { timeframe: 'H1' }).lean, r.lean);
});

test('signal service: BUY/SELL/WAIT only on validated data; STALE_DATA, UNSUPPORTED and DATA_UNAVAILABLE stop analysis', async () => {
  const rows = series(300, Date.UTC(2026, 11, 23, 12));
  const md = createMarketDataService({ env: {}, fetchImpl: mockFetch([]), feed: derivFeed({ frxEURUSD: rows, frxGBPUSD: series(300, Date.UTC(2026, 11, 23, 6)) }), now: () => NOW });
  const sig = createSignalService({ marketData: md, now: () => NOW });
  const eur = await sig.analyze({ symbol: 'EURUSD', timeframe: '1h' });
  assert.ok(['BUY', 'SELL', 'WAIT', 'NO_SIGNAL'].includes(eur.state), eur.state);
  for (const k of ['market', 'timeframe', 'strategy_id', 'evidence', 'indicators', 'confidence', 'provider', 'last_candle', 'analysis_time', 'quality', 'explanation']) assert.ok(k in eur, k);
  assert.equal(eur.provider, 'deriv'); assert.equal(eur.quality, 'VALID'); assert.equal(eur.last_candle.timestamp, Date.UTC(2026, 11, 23, 11), 'the forming candle is not analysed');
  assert.equal(eur.executionAvailable, false);
  const gbp = await sig.analyze({ symbol: 'GBPUSD', timeframe: 'H1' });
  assert.equal(gbp.state, 'STALE_DATA'); assert.equal(gbp.indicators, null);
  const oil = await sig.analyze({ symbol: 'WTIUSD', timeframe: 'H1' });
  assert.equal(oil.state, 'UNSUPPORTED', 'WTI has only a keyed provider, not configured: nothing is requested'); assert.equal(oil.indicators, null); assert.equal(oil.direction, null);
  await assert.rejects(sig.analyze({ symbol: 'EURUSD', timeframe: 'W1' }), (e) => e.status === 400);
  assert.equal(sig.history({ limit: 10 }).length, 3); assert.equal(sig.latest().length, 3);
  const st = sig.status(); assert.equal(st.storage.persistent, false); assert.equal(st.results_by_state.STALE_DATA, 1);
});

/* ---------------- HTTP API through the real app ---------------- */
test('GET /api/market/* and /api/signals through createApp: token required, read-only flags, validation', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'md-api-'));
  const live = series(300, Math.floor(Date.now() / H) * H); // real clock: the app's service uses Date.now()
  const md = createMarketDataService({ env: { TWELVE_DATA_API_KEY: TD_KEY }, fetchImpl: mockFetch([['/time_series', json({ status: 'error', code: 401 })]]), feed: derivFeed({ frxEURUSD: live }) });
  const signals = createSignalService({ marketData: md });
  const app = createApp({ store: createStore(join(root, 'store.json')), config: { ...configFromEnv({}), apiKey: '' }, feed: { symbols: {}, fetchCandles: async () => { throw new Error('unused'); } }, marketDataDeps: { service: md, signals } });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(async () => { await new Promise((r) => server.close(r)); rmSync(root, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await globalThis.fetch(base + '/api/market/providers')).status, 401);
  const get = async (p) => { const r = await authenticatedFetch(base + p); return { status: r.status, body: await r.json() }; };
  const prov = await get('/api/market/providers');
  assert.equal(prov.status, 200); assert.equal(prov.body.mode, 'ANALYSIS_ONLY'); assert.equal(prov.body.executionAvailable, false);
  assert.ok(prov.body.providers.some((p) => p.id === 'tradingview' && p.candles === false));
  assert.ok(!JSON.stringify(prov.body).includes(TD_KEY));
  assert.equal((await get('/api/market/timeframes')).body.timeframes.length, 7);
  assert.equal((await get('/api/market/instruments?asset_class=FOREX')).body.instruments.every((i) => i.asset_class === 'FOREX'), true);
  assert.equal((await get('/api/market/instruments?asset_class=BONDS')).status, 400);
  assert.equal((await get('/api/market/instruments/US100')).body.symbol, 'NAS100');
  assert.equal((await get('/api/market/instruments/NOPE')).status, 404);
  assert.equal((await get('/api/market/candles')).status, 400);
  assert.equal((await get('/api/market/candles?symbol=EURUSD&timeframe=H2')).status, 400);
  const c = await get('/api/market/candles?symbol=EURUSD&timeframe=1h&limit=300');
  assert.equal(c.status, 200); assert.equal(c.body.provider, 'deriv', 'Twelve Data refused the key; Deriv (same instrument) answered'); assert.ok(['VALID', 'MARKET_CLOSED'].includes(c.body.quality_status), c.body.quality_status);
  const health = await get('/api/market/providers/health');
  assert.equal(health.body.providers.find((p) => p.id === 'twelve_data').state, 'AUTH_FAILED');
  assert.equal(health.body.providers.find((p) => p.id === 'deriv').state, 'CONNECTED');
  assert.ok((await get('/api/market/data-quality')).body.fallbacks.length >= 1);
  const s = await get('/api/signals?symbol=EURUSD&timeframe=H1');
  assert.equal(s.status, 200); assert.equal(s.body.signals[0].market, 'EURUSD');
  assert.equal((await get('/api/signals?symbols=' + Array(11).fill('EURUSD').join(','))).status, 400);
  assert.equal((await get('/api/signals/status')).body.strategy.id, 'md-confluence-v1');
  const h = await get('/api/signals/history?source=canonical&limit=5');
  assert.equal(h.body.source, 'canonical'); assert.equal(h.body.signals.length, 1);
  assert.equal((await authenticatedFetch(base + '/api/market/candles?symbol=EURUSD', { method: 'POST' })).status >= 400, true, 'GET only');
});

/* ---------------- Cloudflare Worker: same routes, honest capabilities, no secrets read ---------------- */
test('Worker answers /api/market/* and /api/signals with its real (keyless) capabilities', async () => {
  const { createReadOnlyWorker } = await import('../../cloudflare/worker.js');
  const asked = [];
  const worker = createReadOnlyWorker({ requestImpl: async () => { throw new Error('no Deriv in this test'); }, fetchImpl: async (u) => { asked.push(String(u)); return new Response('unavailable', { status: 503 }); }, now: () => NOW, log: () => {} });
  const allow = { limit: async () => ({ success: true }) };
  const env = { AURUM_SIGNAL_LIMITER: allow, AURUM_MARKET_LIMITER: allow, TWELVE_DATA_API_KEY: TD_KEY, ASSETS: { fetch: async () => new Response('shell') } };
  const call = async (p, init) => { const r = await worker.fetch(new Request('https://staging.example' + p, init), env, {}); return { status: r.status, body: await r.json().catch(() => null) }; };
  const prov = await call('/api/market/providers');
  assert.equal(prov.status, 200); assert.equal(prov.body.environment, 'cloudflare-worker'); assert.equal(prov.body.mode, 'ANALYSIS_ONLY');
  assert.equal(prov.body.providers.find((p) => p.id === 'twelve_data').configured, false, 'the Worker reads no secret bindings');
  assert.equal(prov.body.providers.find((p) => p.id === 'deriv').configured, true, 'keyless Deriv feed is wired into the Worker service; only secret-keyed providers stay unconfigured there');
  assert.ok(!JSON.stringify(prov.body).includes(TD_KEY));
  const c = await call('/api/market/candles?symbol=EURUSD&timeframe=H1');
  assert.equal(c.status, 200); assert.equal(c.body.quality_status, 'PROVIDER_UNAVAILABLE'); assert.equal(c.body.candles.length, 0);
  const idx = await call('/api/market/candles?symbol=SPX500&timeframe=D1');
  assert.equal(idx.body.quality_status, 'PROVIDER_UNAVAILABLE'); assert.ok(asked.some((u) => u.includes('finance.yahoo.com')), 'Yahoo daily is tried for indices');
  assert.equal((await call('/api/market/instruments?verify=1')).body.verification.started, false);
  assert.equal((await call('/api/market/instruments/GER40')).body.symbol, 'GER40');
  assert.equal((await call('/api/signals?symbols=EURUSD,GBPUSD,USDJPY,AUDUSD')).status, 400, 'the Worker caps a batch at 3');
  const failedSignal = (await call('/api/signals?symbol=EURUSD&timeframe=H1')).body.signals[0];
  assert.equal(failedSignal.state, 'PROVIDER_ERROR', 'a failing provider is a provider error, never a direction'); assert.equal(failedSignal.direction, null);
  assert.equal((await call('/api/signals/status')).body.runtime, 'cloudflare-readonly');
  assert.equal((await call('/api/signals/history?source=canonical')).body.signals.length, 1);
  assert.equal((await call('/api/market/candles?symbol=EURUSD', { method: 'POST' })).status, 405);
  assert.equal((await call('/api/market/nope')).status, 501);
});
