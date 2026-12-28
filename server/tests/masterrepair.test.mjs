import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDerivConn, connConfigFromEnv } from '../lib/derivconn.js';
import { getDerivSupportedSymbols, isDerivSupported } from '../lib/symbols.js';
import { fetchCandlesUnified } from '../lib/derivfeed.js';
import {
  fetchPublicCandles, DERIV_PUBLIC_URL, DERIV_CANDLE_GRANULARITIES,
  MIN_PUBLIC_CANDLES, MAX_PUBLIC_CANDLES
} from '../../src/marketdata.js';

/*
 * Master repair coverage:
 *   1. public-only mode without Deriv credentials (Deriv conn manager),
 *   2. Deriv-supported symbol filtering (index CFDs never reach Deriv),
 *   3. unified candle fetching with Deriv/MT5/TradingView fallback,
 *   4. public candle count/granularity boundaries (10–5000, standard sizes).
 * No network: every socket/provider here is an injected fake.
 */

/* ---------- socket stub (same shape as derivconn.test.mjs) ---------- */
class StubWS {
  static instances = [];
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.handlers = { open: [], message: [], close: [], error: [] };
    StubWS.instances.push(this);
    setTimeout(() => { this.readyState = 1; this.emit('open'); }, 5);
  }
  on(ev, cb) { (this.handlers[ev] ||= []).push(cb); }
  emit(ev, arg) { (this.handlers[ev] || []).forEach((cb) => cb(arg)); }
  send(raw) {
    const msg = JSON.parse(raw);
    const reply = (obj) => setTimeout(() => this.readyState === 1 && this.emit('message', JSON.stringify(obj)), 3);
    if (msg.authorize !== undefined) {
      reply({ msg_type: 'authorize', authorize: { loginid: 'VRTC1', currency: 'USD', fullname: 'Stub', is_virtual: 1 }, echo_req: msg, req_id: msg.req_id });
    } else if (msg.ticks_history !== undefined) {
      reply({ msg_type: 'candles', candles: [{ epoch: 1700000000, open: 1.1, high: 1.11, low: 1.09, close: 1.105, volume: 3 }], req_id: msg.req_id });
    } else if (msg.ticks !== undefined) {
      reply({ msg_type: 'tick', tick: { quote: 1.105, epoch: 1700000000, symbol: msg.ticks }, echo_req: msg, req_id: msg.req_id });
    } else {
      reply({ msg_type: 'echo', echo_req: msg, req_id: msg.req_id });
    }
  }
  close() { this.readyState = 3; this.emit('close', { code: 1006, reason: 'stub drop' }); }
}

async function waitFor(conn, state, ms = 2000) {
  const t0 = Date.now();
  while (conn.health().state !== state && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 10));
  return conn.health();
}

/* ---------- 1. public-only mode without credentials ---------- */
test('public-only mode: market data works with no credentials, account features stay locked', async () => {
  assert.equal(connConfigFromEnv({}).publicOnly, true);
  assert.equal(connConfigFromEnv({ DERIV_APP_ID: '1', DERIV_API_TOKEN: 't' }).publicOnly, false);

  const conn = createDerivConn({}, { WebSocketImpl: StubWS, allowUnconfigured: true, pingIntervalMs: 60000 });
  /* clear state before the socket even opens */
  assert.equal(conn.health().state, 'public_only');
  assert.equal(conn.health().publicOnly, true);
  assert.equal(conn.health().tradingEnabled, false);
  assert.equal(conn.health().executionAvailable, false);

  conn.start();
  const h = await waitFor(conn, 'public_only');
  assert.equal(h.state, 'public_only');
  assert.equal(h.authorized, false);
  assert.equal(h.endpoint, 'deriv-public');
  assert.equal(h.appId, null);
  assert.equal(h.tokenSet, false);
  assert.deepEqual(h.missing, ['DERIV_APP_ID', 'DERIV_API_TOKEN']);
  assert.ok(!JSON.stringify(h).includes('loginid'), 'no account identity in health');
  assert.equal(h.executionCode !== undefined, true);

  /* keyless market data flows */
  const rows = await conn.fetchCandles('frxEURUSD', 300, 10);
  assert.equal(rows.length, 1);
  assert.deepEqual(Object.keys(rows[0]), ['time', 'open', 'high', 'low', 'close', 'volume']);
  const tick = await conn.request({ ticks: 'frxEURUSD' });
  assert.equal(tick.tick.symbol, 'frxEURUSD');
  assert.equal(conn._send({ ticks_history: 'frxEURUSD', count: 5, style: 'candles', granularity: 60 }), true);

  /* account-shaped requests remain refused without authorization */
  await assert.rejects(() => conn.request({ proposal: 1, amount: 10, contract_type: 'CALL', currency: 'USD', symbol: 'frxEURUSD' }),
    (e) => e.code === 'not_authorized');
  await assert.rejects(() => conn.request({ balance: 1 }), (e) => e.code === 'not_authorized');
  assert.equal(conn._send({ balance: 1 }), false);
  /* execution stays permanently locked, even-shaped payloads */
  await assert.rejects(() => conn.request({ buy: 'MOCK', price: 1 }), { code: 'real_execution_disabled' });
  await assert.rejects(() => conn.request({ proposal_open_contract: 1, contract_id: 'X' }), (e) => e.code === 'not_authorized');

  conn.stop();
});

test('default unconfigured conn is unchanged: not_configured, refuses before any socket', async () => {
  const before = StubWS.instances.length;
  const conn = createDerivConn({}, { WebSocketImpl: StubWS });
  assert.equal(conn.health().state, 'not_configured');
  assert.equal(conn.health().publicOnly, false);
  await assert.rejects(() => conn.request({ ping: 1 }), (e) => e.notConfigured === true);
  await assert.rejects(() => conn.request({ ticks_history: 'frxEURUSD', count: 5 }), (e) => e.notConfigured === true);
  assert.equal(StubWS.instances.length, before, 'no socket was opened');
  conn.stop();
});

test('configured conn still authorizes and is not public-only', async () => {
  const conn = createDerivConn(
    { DERIV_APP_ID: '77', DERIV_API_TOKEN: 'tok_secret_abc', ENVIRONMENT: 'demo' },
    { WebSocketImpl: StubWS, pingIntervalMs: 60000 });
  assert.equal(conn.health().publicOnly, false);
  conn.start();
  const h = await waitFor(conn, 'authorized');
  assert.equal(h.publicOnly, false);
  assert.equal(h.authorized, true);
  assert.ok(!JSON.stringify(h).includes('tok_secret_abc'));
  const msg = await conn.request({ ticks_history: 'frxEURUSD', count: 5, style: 'candles', granularity: 300 });
  assert.equal(msg.msg_type, 'candles');
  conn.stop();
});

/* ---------- 2. Deriv-supported symbol filtering ---------- */
test('getDerivSupportedSymbols lists exactly the instruments with a Deriv code', () => {
  const supported = getDerivSupportedSymbols();
  for (const s of ['EUR/USD', 'XAU/USD', 'XAG/USD', 'BTC/USD', 'ETH/USD', 'VOL 25', 'VOL 75', 'VOL 100', 'BOOM 1000', 'CRASH 1000', 'STEP'])
    assert.ok(supported.includes(s), s + ' is Deriv-supported');
  for (const s of ['US30', 'NAS100', 'SPX500', 'US100', 'GER40', 'UK100'])
    assert.ok(!supported.includes(s), s + ' (index CFD) must never be sent to Deriv');
  assert.equal(supported.length, 20);
});

test('isDerivSupported resolves aliases and rejects index CFDs and junk', () => {
  assert.equal(isDerivSupported('EUR/USD'), true);
  assert.equal(isDerivSupported('EURUSD'), true);
  assert.equal(isDerivSupported('eur usd'), true);
  assert.equal(isDerivSupported('GOLD'), true);
  assert.equal(isDerivSupported('XAU/USD'), true);
  assert.equal(isDerivSupported('US30'), false);
  assert.equal(isDerivSupported('NAS100'), false);
  assert.equal(isDerivSupported('SPX500'), false);
  assert.equal(isDerivSupported('US500'), false, 'alias of SPX500 is still an index CFD');
  assert.equal(isDerivSupported('USTEC'), false, 'alias of NAS100 is still an index CFD');
  assert.equal(isDerivSupported('GER40'), false);
  assert.equal(isDerivSupported('UK100'), false);
  assert.equal(isDerivSupported(''), false);
  assert.equal(isDerivSupported(null), false);
  assert.equal(isDerivSupported(undefined), false);
  assert.equal(isDerivSupported('NOPE/PAIR'), false);
});

/* ---------- 3. unified fetching with fallback ---------- */
const sampleCandles = [{ time: 1700000000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 0 }];
const failing = async () => { throw new Error('provider down'); };

test('fetchCandlesUnified prefers Deriv for supported symbols', async () => {
  const out = await fetchCandlesUnified('XAU/USD', 300, 120, { fetchDeriv: async () => sampleCandles });
  assert.deepEqual(out, { candles: sampleCandles, source: 'deriv' });
});

test('fetchCandlesUnified falls back Deriv -> MT5 -> TradingView and never throws', async () => {
  const mt5Seen = [];
  const out = await fetchCandlesUnified('EUR/USD', 60, 120, {
    fetchDeriv: failing,
    fetchMt5: async (sym, g, n) => { mt5Seen.push([sym, g, n]); return sampleCandles; },
    fetchTradingView: failing
  });
  assert.equal(out.source, 'mt5');
  assert.deepEqual(mt5Seen, [['EUR/USD', 60, 120]]);

  const tv = await fetchCandlesUnified('EUR/USD', 60, 120, {
    fetchDeriv: failing, fetchMt5: failing, fetchTradingView: async () => sampleCandles
  });
  assert.equal(tv.source, 'tradingview');

  /* empty arrays count as unavailable, not as a result */
  const emptyFallsThrough = await fetchCandlesUnified('EUR/USD', 60, 120, {
    fetchDeriv: async () => [], fetchTradingView: async () => sampleCandles
  });
  assert.equal(emptyFallsThrough.source, 'tradingview');

  /* everything failing resolves null — the graceful contract */
  assert.equal(await fetchCandlesUnified('EUR/USD', 60, 120, {
    fetchDeriv: failing, fetchMt5: failing, fetchTradingView: failing
  }), null);
});

test('fetchCandlesUnified never sends index CFDs to Deriv and canonicalizes aliases', async () => {
  let derivCalled = false;
  const out = await fetchCandlesUnified('US30', 3600, 120, {
    fetchDeriv: async () => { derivCalled = true; return sampleCandles; },
    fetchMt5: async () => sampleCandles
  });
  assert.equal(derivCalled, false, 'Deriv must not be asked for an index CFD (InvalidSymbol)');
  assert.equal(out.source, 'mt5');

  const aliasSeen = [];
  const alias = await fetchCandlesUnified('GOLD', 60, 10, {
    fetchDeriv: async (sym) => { aliasSeen.push(sym); return sampleCandles; }
  });
  assert.equal(alias.source, 'deriv');
  assert.deepEqual(aliasSeen, ['XAU/USD'], 'providers receive the canonical symbol');

  /* unsupported symbol + no fallback providers: null, not a throw */
  assert.equal(await fetchCandlesUnified('US30', 3600, 120, {}), null);
  assert.equal(await fetchCandlesUnified('NOPE', 60, 120, { fetchDeriv: failing }), null);
});

/* ---------- 4. public candle count/granularity boundaries ---------- */
function fakeSocketFactory(responder) {
  return class FakeWebSocket {
    static latest = null;
    static instances = 0;
    constructor(url) {
      this.url = url;
      this.closed = false;
      FakeWebSocket.latest = this;
      FakeWebSocket.instances += 1;
      queueMicrotask(() => this.onopen?.({}));
    }
    send(raw) { responder(this, JSON.parse(raw)); }
    close() { this.closed = true; }
  };
}
function okSocket() {
  return fakeSocketFactory((ws, req) => queueMicrotask(() => ws.onmessage?.({ data: JSON.stringify({
    msg_type: 'candles', req_id: req.req_id,
    candles: [{ epoch: 1793600000, open: '3900.10', high: '3902.00', low: '3898.50', close: '3901.20' }]
  }) })));
}

test('candle window constants: 10-5000 candles, standard Deriv granularities', () => {
  assert.equal(MIN_PUBLIC_CANDLES, 10);
  assert.equal(MAX_PUBLIC_CANDLES, 5000);
  for (const g of [60, 120, 180, 300, 600, 900, 1800, 3600, 7200, 14400, 28800, 86400])
    assert.ok(DERIV_CANDLE_GRANULARITIES.includes(g), g + 's is a standard granularity');
  /* every timeframe the candle-health layer can ask for stays valid */
  for (const g of [60, 300, 900, 1800, 3600, 7200, 14400, 86400])
    assert.ok(DERIV_CANDLE_GRANULARITIES.includes(g), g + 's (candlehealth) is valid');
});

test('fetchPublicCandles accepts the boundary counts 10 and 5000', async () => {
  for (const count of [10, 5000]) {
    const Fake = okSocket();
    const candles = await fetchPublicCandles('XAU/USD', 60, count, { WebSocketImpl: Fake, timeoutMs: 200 });
    assert.equal(candles.length, 1);
    assert.equal(Fake.latest.url, DERIV_PUBLIC_URL);
  }
  /* standard granularities pass through untouched */
  for (const g of [120, 900, 1800, 86400]) {
    const Fake = okSocket();
    const candles = await fetchPublicCandles('XAU/USD', g, 120, { WebSocketImpl: Fake, timeoutMs: 200 });
    assert.equal(candles.length, 1, 'granularity ' + g + ' accepted');
  }
});

test('fetchPublicCandles rejects out-of-window counts and non-standard granularities before opening a socket', async () => {
  const cases = [
    [60, 9, /count must be a whole number between 10 and 5000 candles \(got 9\)/],
    [60, 5001, /count must be a whole number between 10 and 5000 candles \(got 5001\)/],
    [60, 10.5, /count must be a whole number between 10 and 5000/],
    [30, 120, /granularity must be one of 60, 120, 180, 300, 600, 900, 1800, 3600, 7200, 14400, 28800, 86400 seconds \(got 30\)/],
    [61, 120, /granularity must be one of/],
    [45, 120, /granularity must be one of/]
  ];
  for (const [g, n, pattern] of cases) {
    const Fake = okSocket();
    await assert.rejects(fetchPublicCandles('XAU/USD', g, n, { WebSocketImpl: Fake, timeoutMs: 50 }),
      (e) => pattern.test(e.message) && /^Invalid Deriv candle request/.test(e.message));
    assert.equal(Fake.instances, 0, 'rejected before any socket for g=' + g + ' n=' + n);
  }
  /* unmapped symbols keep their existing clear refusal */
  await assert.rejects(fetchPublicCandles('US30', 60, 120, { WebSocketImpl: okSocket() }), /No verified Deriv candle mapping/);
});
