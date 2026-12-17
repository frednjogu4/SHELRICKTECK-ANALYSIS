/* /api/autotrade/* — the gold-card TECHNICAL SIGNAL on candles the PC bridge read from MT5.
   Mock candles only (deterministic, labelled); no network, no broker, no order path. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createStore } from '../lib/store.js';
import { createApp, configFromEnv, authenticatedFetch } from './helpers/authenticated-api.mjs';
import { runDeterministicAnalysis } from '../lib/analyzer.js';
import { localDecision } from '../lib/localdecision.js';
import { closedCandleSets } from '../lib/closedcandles.js';
import { INSTRUMENTS } from '../lib/symbols.js';

process.env.ANTHROPIC_API_KEY = '';
let server, base, tmpDir;
const deadFeed = { symbols: {}, fetchCandles: async () => { throw new Error('the automation route never reads the public feed'); } };

/* MOCK candles ending now (the route rejects stale MT5 candles), a clean uptrend. */
function mockSet(granularity, now, count = 120, start = 4000) {
  const newest = Math.floor(now / granularity) * granularity;
  let p = start;
  return Array.from({ length: count }, (_, i) => {
    p = p * (1 + 0.0006 + Math.sin(i / 9) * 0.0004);
    return { time: newest - (count - 1 - i) * granularity, open: p * 0.999, high: p * 1.002, low: p * 0.998, close: p, volume: 10 };
  });
}
const mockSets = (now = Math.floor(Date.now() / 1000)) => ({ m1: mockSet(60, now), m5: mockSet(300, now), h1: mockSet(3600, now) });

before(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'aurum-autotrade-'));
  const store = createStore(join(tmpDir, 'store.json'));
  const app = createApp({ store, config: configFromEnv({ ANTHROPIC_API_KEY: '' }), feed: deadFeed });
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); rmSync(tmpDir, { recursive: true, force: true }); });

const post = (path, body, f = authenticatedFetch) => f(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('the reading is the same engine as the TECHNICAL SIGNAL card, on the supplied MT5 candles', async () => {
  const sets = mockSets();
  const r = await post('/api/autotrade/signal', { symbol: 'XAUUSD', candleSets: sets });
  assert.equal(r.status, 200);
  const body = await r.json();
  const closed = closedCandleSets(sets);
  const dec = localDecision(runDeterministicAnalysis('XAU/USD', closed.sets));
  assert.equal(body.engine, 'gold-card-technical-mtf-v1');
  assert.equal(body.symbol, 'XAU/USD');
  assert.equal(body.signal, dec.signal);
  for (const k of ['entry', 'stop_loss', 'tp1', 'tp2']) assert.equal(body[k], dec[k] > 0 ? dec[k] : null, k);
  assert.equal(body.candle_close, closed.close);
  assert.equal(body.candle_current, true);
  assert.equal(body.data_source, 'Exness MT5 local candles');
  assert.ok(!('lots' in body) && !('volume' in body) && !('order' in body), 'a reading never sizes or authorises an order');
});

test('stale, malformed or missing candles give no reading', async () => {
  const old = mockSets(Math.floor(Date.now() / 1000) - 3 * 3600);
  assert.equal((await post('/api/autotrade/signal', { symbol: 'XAU/USD', candleSets: old })).status, 422);
  assert.equal((await post('/api/autotrade/signal', { symbol: 'XAU/USD', candleSets: { m1: [] } })).status, 422);
  assert.equal((await post('/api/autotrade/signal', { symbol: 'XAU/USD' })).status, 422);
  assert.equal((await post('/api/autotrade/signal', { symbol: 'NOT A MARKET', candleSets: mockSets() })).status, 400);
});

test('only the local bridge (loopback + local API token) may call it', async () => {
  const noToken = (url, init) => globalThis.fetch(url, init);
  assert.equal((await post('/api/autotrade/signal', { symbol: 'XAU/USD', candleSets: mockSets() }, noToken)).status, 401);
  assert.equal((await noToken(base + '/api/autotrade/universe')).status, 401);
  const wrong = (url, init) => globalThis.fetch(url, { ...init, headers: { ...(init?.headers || {}), 'x-aurum-local-api-token': 'wrong' } });
  assert.equal((await wrong(base + '/api/autotrade/universe')).status, 401);
});

test('the universe is the app market list (single source: server/lib/symbols.js)', async () => {
  const r = await authenticatedFetch(base + '/api/autotrade/universe');
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.engine, 'gold-card-technical-mtf-v1');
  assert.deepEqual(body.markets.map((m) => m.symbol), INSTRUMENTS.map((i) => i.s));
});

test('the route computes a reading only: no order, broker or bridge call in its source', () => {
  const src = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const start = src.indexOf("app.get('/api/autotrade/universe'");
  const end = src.indexOf("/* ---- broker-discovered Deriv market catalogue");
  assert.ok(start > 0 && end > start);
  assert.doesNotMatch(src.slice(start, end), /order_send|derivBuy|derivSell|placeOrder|bridgeOrder|fetch\(/);
});
