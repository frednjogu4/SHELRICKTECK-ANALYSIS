import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicSocketClient } from '../lib/derivsocket.js';
import { createPublicFeedRequest } from '../lib/derivfeed.js';

/* ================================================================
 * The candle layer's transport (fixes: one TLS + WebSocket handshake per
 * candle series — 56 per 14-market scan — which is slow on a weak link and
 * is the shape Deriv rate-limits by connection and by minute).
 *
 * Verifies: ONE connection for many requests, answers matched by req_id
 * (including out of order), provider errors surfaced with their reason, ONE
 * reconnect for a request caught by a dropped socket, the per-minute budget,
 * the idle linger, and the public-data scope guard.
 * ================================================================ */

class FakeSocket {
  static instances = [];
  static autoAnswer = null; /* (socket, request) => void, or null for manual answers */
  constructor(url) {
    this.url = url;
    this.sent = [];
    this.handlers = { open: [], message: [], error: [], close: [] };
    this.closed = false;
    FakeSocket.instances.push(this);
  }
  on(event, cb) { (this.handlers[event] = this.handlers[event] || []).push(cb); }
  emit(event, ...args) { for (const cb of this.handlers[event] || []) cb(...args); }
  send(text) {
    const payload = JSON.parse(text);
    this.sent.push(payload);
    if (FakeSocket.autoAnswer) FakeSocket.autoAnswer(this, payload);
  }
  close() { if (!this.closed) { this.closed = true; this.emit('close'); } }
  terminate() { this.closed = true; }
  removeAllListeners() { this.handlers = { open: [], message: [], error: [], close: [] }; }
  answer(message) { this.emit('message', JSON.stringify(message)); }
}

const fresh = () => { FakeSocket.instances = []; FakeSocket.autoAnswer = null; };
const candleAnswer = (req, closes = [1, 2, 3]) => ({
  req_id: req.req_id,
  echo_req: req,
  msg_type: 'candles',
  candles: closes.map((c, i) => ({ epoch: 1700000000 + i * 60, open: c, high: c + 0.1, low: c - 0.1, close: c }))
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('one connection serves many requests, answers matched by req_id even out of order', async () => {
  fresh();
  const held = [];
  FakeSocket.autoAnswer = (socket, req) => held.push({ socket, req });
  const client = createPublicSocketClient({ WebSocketImpl: FakeSocket, lingerMs: 0 });
  const a = client.request({ ticks_history: 'frxEURUSD', count: 3, style: 'candles', granularity: 60 });
  const b = client.request({ ticks_history: 'frxGBPUSD', count: 3, style: 'candles', granularity: 60 });
  await wait(0);
  FakeSocket.instances[0].emit('open');
  await wait(0);
  assert.equal(FakeSocket.instances.length, 1, 'only one connection was opened');
  assert.equal(held.length, 2, 'both requests went out on that connection');
  /* answer the second request first */
  held[1].socket.answer(candleAnswer(held[1].req));
  held[0].socket.answer(candleAnswer(held[0].req, [9, 8, 7]));
  const [ra, rb] = await Promise.all([a, b]);
  assert.equal(ra[0].close, 9, 'the first request received its own answer');
  assert.equal(rb[0].close, 1, 'the second request received its own answer');
  assert.deepEqual(client.stats().answered, 2);
  client.close();
});

test('a provider error keeps the provider message and its class', async () => {
  fresh();
  FakeSocket.autoAnswer = (socket, req) => socket.answer({
    req_id: req.req_id, echo_req: req, error: { code: 'RateLimit', message: 'You have been rate limited, please try again later.' }
  });
  const client = createPublicSocketClient({ WebSocketImpl: FakeSocket, lingerMs: 0 });
  const p = client.request({ ticks_history: 'frxEURUSD', count: 3, style: 'candles', granularity: 60 });
  await wait(0); FakeSocket.instances[0].emit('open');
  await assert.rejects(p, (e) => {
    assert.match(e.message, /rate limited/i);
    assert.match(e.message, /RateLimit/, 'the provider code is kept');
    assert.equal(e.code, 'rate-limit', 'the class lets the caller back off');
    return true;
  });
  client.close();
});

test('a dropped socket is reconnected once for the request that was on it', async () => {
  fresh();
  FakeSocket.autoAnswer = null;
  const client = createPublicSocketClient({ WebSocketImpl: FakeSocket, lingerMs: 0, retryDelayMs: 1 });
  const p = client.request({ ticks_history: 'frxEURUSD', count: 3, style: 'candles', granularity: 60 });
  await wait(0);
  const first = FakeSocket.instances[0];
  first.emit('open');
  await wait(0);
  assert.equal(first.sent.length, 1, 'the request was sent on the first connection');
  first.close();                     /* connection lost before the answer */
  await wait(5);
  assert.equal(FakeSocket.instances.length, 2, 'exactly one reconnect was made');
  const second = FakeSocket.instances[1];
  second.emit('open');
  await wait(0);
  second.answer(candleAnswer(second.sent[0]));
  const rows = await p;
  assert.equal(rows.length, 3, 'the request was answered after the reconnect');
  assert.equal(client.stats().reconnects, 1);
  client.close();
});

test('the per-minute budget refuses a request instead of sending it', async () => {
  fresh();
  FakeSocket.autoAnswer = (socket, req) => socket.answer(candleAnswer(req));
  const client = createPublicSocketClient({ WebSocketImpl: FakeSocket, budgetPerMinute: 2, lingerMs: 0 });
  const ok = [client.request({ ticks_history: 'frxEURUSD', count: 3, style: 'candles', granularity: 60 }),
    client.request({ ticks_history: 'frxEURUSD', count: 3, style: 'candles', granularity: 300 })];
  await wait(0); FakeSocket.instances[0].emit('open');
  await Promise.all(ok);
  await assert.rejects(client.request({ ticks_history: 'frxEURUSD', count: 3, style: 'candles', granularity: 900 }),
    (e) => e.code === 'budget');
  assert.equal(FakeSocket.instances[0].sent.length, 2, 'the refused request was never sent');
  client.close();
});

test('an idle socket is closed after the linger, not held open forever', async () => {
  fresh();
  FakeSocket.autoAnswer = (socket, req) => socket.answer(candleAnswer(req));
  const client = createPublicSocketClient({ WebSocketImpl: FakeSocket, lingerMs: 10 });
  const p = client.request({ ticks_history: 'frxEURUSD', count: 3, style: 'candles', granularity: 60 });
  await wait(0); FakeSocket.instances[0].emit('open');
  await p;
  await wait(30);
  assert.equal(FakeSocket.instances[0].closed, true, 'the idle connection was closed');
  assert.equal(client.stats().open, false);
  client.close();
});

test('an account/authorize request can never travel over the public socket', async () => {
  fresh();
  const client = createPublicSocketClient({ WebSocketImpl: FakeSocket, lingerMs: 0 });
  await assert.rejects(client.request({ authorize: 'token-abc' }), (e) => e.code === 'scope');
  assert.equal(FakeSocket.instances.length, 0, 'no connection was even opened');
  client.close();
});

test('a request that is never answered times out with its own reason', async () => {
  fresh();
  FakeSocket.autoAnswer = null;
  const client = createPublicSocketClient({ WebSocketImpl: FakeSocket, lingerMs: 0 });
  const p = client.request({ ticks_history: 'frxEURUSD', count: 3, style: 'candles', granularity: 60 }, 15);
  await wait(0); FakeSocket.instances[0].emit('open');
  await assert.rejects(p, (e) => e.code === 'timeout' && /deriv timeout/.test(e.message));
  client.close();
});

/* ----------------------------------------------------------------
 * The transport policy in lib/derivfeed.js: shared socket first, the one-shot
 * socket only when the shared one cannot be used at all.
 * ---------------------------------------------------------------- */
const payload = { ticks_history: 'frxEURUSD', count: 2, style: 'candles', granularity: 60 };
const okRows = [{ epoch: 1700000000, open: 1, high: 1.1, low: 0.9, close: 1 }];

test('a provider answer is reported as it is: no silent retry through the one-shot socket', async () => {
  let oneShotCalls = 0;
  const request = createPublicFeedRequest({
    socket: { request: async () => { const e = new Error('rate limit reached'); e.code = 'rate-limit'; throw e; } },
    oneShot: async () => { oneShotCalls += 1; return okRows; }
  });
  await assert.rejects(request(payload), (e) => e.code === 'rate-limit');
  assert.equal(oneShotCalls, 0, 'a live socket that answered is not bypassed');
});

test('an unusable socket falls back to the one-shot request, and stays there briefly', async () => {
  let socketCalls = 0, oneShotCalls = 0;
  const request = createPublicFeedRequest({
    socket: { request: async () => { socketCalls += 1; const e = new Error('connect failed'); e.code = 'connect'; throw e; } },
    oneShot: async () => { oneShotCalls += 1; return okRows; },
    now: () => 1000, fallbackMs: 15000
  });
  assert.deepEqual(await request(payload), okRows, 'the fallback served the request');
  assert.equal(socketCalls, 1);
  assert.equal(oneShotCalls, 1);
  assert.deepEqual(await request(payload), okRows, 'the second request during the fallback window is served too');
  assert.equal(socketCalls, 1, 'the shared socket is not tried again inside the window');
  assert.equal(oneShotCalls, 2);
});

test('the fallback window ends, so the shared socket is tried again', async () => {
  let clock = 1000, socketCalls = 0;
  const request = createPublicFeedRequest({
    socket: { request: async () => { socketCalls += 1; if (socketCalls === 1) { const e = new Error('connect failed'); e.code = 'connect'; throw e; } return okRows; } },
    oneShot: async () => okRows,
    now: () => clock, fallbackMs: 15000
  });
  await request(payload);
  clock += 16000;
  assert.deepEqual(await request(payload), okRows);
  assert.equal(socketCalls, 2, 'after the window the shared socket is used again');
});
