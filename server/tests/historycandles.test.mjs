import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createStore } from '../lib/store.js';
import { createApp, configFromEnv, authenticatedFetch as fetch } from './helpers/authenticated-api.mjs';

/* /api/history/candles: validates input, sanitizes provider data, caches, labels source. */

let calls = 0;
const mkFeed = (rows) => ({
  symbols: { 'EUR/USD': 'frxEURUSD', 'R_100': 'R_100' },
  fetchCandles: async () => { calls++; return rows; }
});
const junk = [
  { time: 1700000000, open: '1.1', high: 1.2, low: 1.05, close: 1.15, volume: '5' },   /* string numerics OK */
  { time: 1700000060, open: NaN, high: 1.2, low: 1.05, close: 1.15 },                   /* NaN -> dropped */
  { time: -5, open: 1, high: 1, low: 1, close: 1 },                                     /* bad time -> dropped */
  { time: 1700000120, open: 1.1, high: 1.2, low: 1.05, close: 1.16, volume: 7 }
];
const pad = (n) => Array.from({ length: n }, (_, i) => ({ time: 1700000000 + i * 60, open: 1, high: 1.01, low: 0.99, close: 1.005 }));

let server, base, tmpDir;
before(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'aurum-hist-'));
  const store = createStore(join(tmpDir, 'store.json'));
  const config = Object.assign(configFromEnv({ ANTHROPIC_API_KEY: '', DAILY_BUDGET_USD: '5' }), { apiKey: '' });
  const app = createApp({ store, config, feed: mkFeed([...pad(120), ...junk]) });
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server && server.close(); tmpDir && rmSync(tmpDir, { recursive: true, force: true }); });
const post = (p, body) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('returns sanitized, source-labelled candles; string numerics normalized; junk dropped', async () => {
  const r = await post('/api/history/candles', { sym: 'eur/usd', granularity: 60, count: 200 });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.source, 'deriv-public');
  assert.equal(j.instrument, 'EUR/USD');
  assert.equal(j.granularity, 60);
  assert.equal(j.candles.length, 122); /* 120 pad + 2 valid junk rows */
  assert.equal(typeof j.candles[0].open, 'number');
  assert.ok(j.candles.every((c) => Number.isFinite(c.close) && c.close > 0));
  assert.ok(j.fetched_at);
});

test('caches: identical request hits cache, provider called once', async () => {
  const before = calls;
  await post('/api/history/candles', { sym: 'EUR/USD', granularity: 60, count: 200 });
  assert.equal(calls, before); /* served from cache */
  const r2 = await post('/api/history/candles', { sym: 'R_100', granularity: 60, count: 200 });
  assert.equal(r2.status, 200);
  assert.equal(calls, before + 1);
});

test('rejects unknown symbol, bad granularity, clamps count', async () => {
  assert.equal((await post('/api/history/candles', { sym: 'NOPE/XYZ', granularity: 60 })).status, 400);
  assert.equal((await post('/api/history/candles', { sym: 'EUR/USD', granularity: 777 })).status, 400);
  const r = await post('/api/history/candles', { sym: 'EUR/USD', granularity: 60, count: 999999 });
  assert.equal(r.status, 200); /* clamped, not error */
  const j = await r.json();
  assert.ok(j.count <= 2000);
});

/* The PC app reads candles for every panel it shows, through the loopback bridge, so one budget of
   twelve a minute is spent by the Market State matrix alone (six series) plus any other open panel —
   and then every timeframe reads "rate_limited". The pages on this computer get their own allowance,
   and a reply that comes from the 60 s copy spends none of it. */
test('candle history: the PC\'s own pages get their own allowance, and a cached reply spends none of it', async () => {
  assert.equal(configFromEnv({}).localHistoryRatePerMin, 120, 'loopback default');
  assert.equal(configFromEnv({ LOCAL_HISTORY_RATE_PER_MIN: '7' }).localHistoryRatePerMin, 7, 'env override');
  assert.equal(configFromEnv({ BACKTEST_RATE_PER_MIN: '12' }).backtestRatePerMin, 12, 'remote peers keep their budget');

  const store = createStore(join(tmpDir, 's3.json'));
  const config = Object.assign(configFromEnv({ ANTHROPIC_API_KEY: '', LOCAL_HISTORY_RATE_PER_MIN: '3' }), { apiKey: '' });
  const app3 = createApp({ store, config, feed: mkFeed(pad(120)) });
  const server3 = await new Promise((r) => { const s = app3.listen(0, '127.0.0.1', () => r(s)); });
  const base3 = `http://127.0.0.1:${server3.address().port}`;
  const ask = (body) => fetch(base3 + '/api/history/candles', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try {
    /* Three different series: the whole allowance, all answered. */
    for (const count of [200, 201, 202]) assert.equal((await ask({ sym: 'EUR/USD', granularity: 60, count })).status, 200);
    /* The same series again, many times: it is already here, so it costs nothing — and the allowance
       is untouched, which is what lets a second panel open without refusing the first. */
    for (let i = 0; i < 8; i++) assert.equal((await ask({ sym: 'EUR/USD', granularity: 60, count: 200 })).status, 200);
    /* A new series (provider work) is refused, with a sentence the app can show and Retry-After. */
    const refused = await ask({ sym: 'EUR/USD', granularity: 60, count: 203 });
    assert.equal(refused.status, 429);
    assert.equal(refused.headers.get('retry-after'), '60');
    const body = await refused.json();
    assert.equal(body.error, 'rate_limited');
    assert.equal(body.scope, 'history-local');
    assert.equal(body.limit_per_min, 3);
    assert.match(body.detail, /Too many candle requests in one minute/);
  } finally { server3.close(); }
});

test('feed failure -> clean 502, no stack trace', async () => {
  const store = createStore(join(tmpDir, 's2.json'));
  const config = Object.assign(configFromEnv({ ANTHROPIC_API_KEY: '', DAILY_BUDGET_USD: '5' }), { apiKey: '' });
  const app2 = createApp({ store, config, feed: { symbols: { 'EUR/USD': 'frxEURUSD' }, fetchCandles: async () => { throw new Error('ws boom with secret pat_abc123'); } } });
  await new Promise((r) => { globalThis.__s2 = app2.listen(0, '127.0.0.1', r); });
  const r = await fetch(`http://127.0.0.1:${globalThis.__s2.address().port}/api/history/candles`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sym: 'EUR/USD', granularity: 60 }) });
  assert.equal(r.status, 502);
  const j = await r.json();
  assert.equal(j.error, 'feed_unavailable');
  assert.ok(!JSON.stringify(j).includes('pat_abc123'), 'no secret leakage');
  assert.ok(!JSON.stringify(j).includes('boom'));
  globalThis.__s2.close();
});

/* Oil futures (2026-12-30 repair): USOIL/UKOIL have no Deriv code, so the history route serves
   D1 from Yahoo daily futures (CL=F / BZ=F, labelled) via dailyYahooSource, and refuses intraday
   explicitly instead of unknown_symbol. The Yahoo fetch is stubbed; localhost calls pass through. */
function yahooDailyFixture() {
  const now = Math.floor(Date.now() / 1000);
  const mk = (base) => {
    const timestamp = [], open = [], high = [], low = [], close = [];
    for (let i = 0; i < 80; i++) {
      const c = base + i * 0.5;
      timestamp.push(now - (79 - i) * 86400);
      open.push(c - 0.4); high.push(c + 0.8); low.push(c - 0.6); close.push(c);
    }
    return { chart: { result: [{ timestamp, indicators: { quote: [{ open, high, low, close, volume: close.map(() => 1000) }] } }] } };
  };
  return mk(70);
}

test('oil futures: USOIL/UKOIL D1 served from Yahoo daily (labelled); intraday refused with explicit reason', async () => {
  const realFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).includes('yahoo.com')) { seen.push(String(url)); return Response.json(yahooDailyFixture()); }
    return realFetch(url, init);
  };
  try {
    const r = await post('/api/history/candles', { sym: 'USOIL', granularity: 86400, count: 100 });
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.source, 'yahoo-public-daily');
    assert.ok(j.candles.length >= 30, 'daily candles served');
    assert.ok(seen.some((u) => u.includes('CL%3DF')), 'WTI futures ticker CL=F requested: ' + seen.join(', '));
    const r2 = await post('/api/history/candles', { sym: 'UKOIL', granularity: 86400, count: 100 });
    assert.equal(r2.status, 200);
    assert.equal((await r2.json()).source, 'yahoo-public-daily');
    assert.ok(seen.some((u) => u.includes('BZ%3DF')), 'Brent futures ticker BZ=F requested');
    const r3 = await post('/api/history/candles', { sym: 'USOIL', granularity: 900, count: 100 });
    assert.equal(r3.status, 422, 'intraday oil is refused explicitly, not invented');
    assert.equal((await r3.json()).error, 'intraday_unavailable');
    const r4 = await post('/api/history/candles', { sym: 'US30', granularity: 900, count: 100 });
    assert.equal(r4.status, 422, 'indices keep the same explicit intraday refusal');
  } finally { globalThis.fetch = realFetch; }
});
