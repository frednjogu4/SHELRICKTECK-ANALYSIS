import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadOnlyWorker } from '../../cloudflare/worker.js';

/*
 * Deriv public-feed failure diagnosis in the Worker (2026-12-28 incident:
 * every feed showed "Deriv public WebSocket connection failed" with the real
 * cause hidden). The connector now reports the real handshake outcome —
 * HTTP status + provider code via fetch-upgrade, or close code on the
 * constructor path — tries the documented candidates in order, and never
 * puts a query string (app_id) into errors or logs.
 */

const ORIGIN = 'https://aurum-staging.example';

class FakeSocket {
  static instances = [];
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.handlers = {};
    this.sent = [];
    FakeSocket.instances.push(this);
  }
  addEventListener(name, fn) { (this.handlers[name] ??= []).push(fn); }
  emit(name, event = {}) { for (const fn of this.handlers[name] || []) fn(event); }
  send(data) { this.sent.push(data); this.readyState = 1; }
  accept() { this.readyState = 1; }
  close() { this.readyState = 3; }
}

const nowSec = () => Math.floor(Date.now() / 1000);
function candleRows(count = 120, granularity = 60) {
  const out = [];
  const end = nowSec();
  for (let i = 0; i < count; i++) {
    const close = 4000 + i * 0.05;
    out.push({ epoch: end - (count - i - 1) * granularity, open: close - 0.01, high: close + 0.08, low: close - 0.08, close });
  }
  return out;
}

async function waitFor(pred, label) {
  for (let i = 0; i < 400; i++) {
    if (pred()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.fail('timed out waiting for ' + label);
}

function setup({ fetchImpl, WebSocketImpl } = {}) {
  FakeSocket.instances = [];
  const logs = [];
  const worker = createReadOnlyWorker({
    fetchImpl,
    WebSocketImpl,
    log: (level, event, fields = {}) => logs.push({ level, event, ...fields })
  });
  const allow = { limit: async () => ({ success: true }) };
  const env = {
    ASSETS: { fetch: async () => new Response('app shell', { headers: { 'content-type': 'text/html' } }) },
    AURUM_SIGNAL_LIMITER: allow,
    AURUM_MARKET_LIMITER: allow
  };
  const send = (path, body) => worker.fetch(new Request(ORIGIN + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  }), env);
  const failureLog = () => logs.find((l) => l.event === 'provider_feed_failed' && l.first && l.first.provider === 'deriv');
  return { logs, failureLog, send };
}

const HISTORY = '/api/history/candles';
const BODY = { sym: 'XAU/USD', granularity: 60, count: 120 };

test('fetch-upgrade surfaces the real HTTP status + provider code, tries both candidates, leaks no query', async () => {
  const urls = [];
  const { send, failureLog } = setup({
    WebSocketImpl: globalThis.WebSocket, // enables the fetch-upgrade path
    fetchImpl: async (url) => {
      urls.push(String(url));
      return new Response(JSON.stringify({ errors: [{ code: 'RateLimit', message: 'too many connections' }] }), { status: 429, headers: { 'content-type': 'application/json' } });
    }
  });
  const res = await send(HISTORY, BODY);
  assert.equal(res.status, 502);
  const body = await res.json();
  assert.equal(body.error, 'live_data_unavailable');
  assert.equal(body.detail, 'Deriv public WebSocket connection failed', 'browser text stays the established generic text');
  assert.doesNotMatch(body.detail, /app_id/, 'error detail must not carry the candidate query');
  assert.equal(urls.length, 2, 'both candidates were tried');
  assert.doesNotMatch(urls[0], /app_id/);
  assert.match(urls[1], /app_id=1089/);
  const first = failureLog()?.first;
  assert.equal(first?.kind, 'http_status');
  assert.equal(first?.http_status, 429);
  assert.equal(first?.provider_code, 'RateLimit');
  assert.equal(first?.endpoint, 'api.derivws.com/trading/v1/options/ws/public');
  assert.equal(first?.candidate, 'secondary', 'log reports which candidate answered last');
});

test('second candidate answering 101 serves the request (fallback reports which endpoint answered)', async () => {
  const urls = [];
  const sock = new FakeSocket('wss://api.derivws.com/trading/v1/options/ws/public?app_id=1089');
  const { send } = setup({
    WebSocketImpl: globalThis.WebSocket,
    fetchImpl: async (url) => {
      urls.push(String(url));
      if (urls.length === 1) return new Response('upstream unavailable', { status: 520 });
      return { status: 101, webSocket: sock };
    }
  });
  const pending = send(HISTORY, BODY);
  await waitFor(() => sock.sent.length > 0, 'worker to send the candles payload');
  const payload = JSON.parse(sock.sent[0]);
  assert.equal(payload.ticks_history, 'frxXAUUSD');
  sock.emit('message', { data: JSON.stringify({ candles: candleRows(120, 60) }) });
  const res = await pending;
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.source, 'deriv-public');
  assert.ok(body.candles.length >= 30, 'candles served via the fallback candidate');
  assert.equal(urls.length, 2);
  assert.doesNotMatch(urls[0], /app_id/);
  assert.match(urls[1], /app_id=1089/);
});

test('constructor path reports the close code that follows the error event (and never touches fetch)', async () => {
  const fetchUrls = [];
  const { send, failureLog } = setup({
    WebSocketImpl: FakeSocket,
    fetchImpl: async (url) => { fetchUrls.push(String(url)); throw new Error('fetch must not be used on the constructor path'); }
  });
  const pending = send(HISTORY, BODY);
  await waitFor(() => FakeSocket.instances.length >= 1, 'first socket');
  FakeSocket.instances[0].emit('error', {});
  FakeSocket.instances[0].emit('close', { code: 1006 });
  await waitFor(() => FakeSocket.instances.length >= 2, 'second candidate socket');
  FakeSocket.instances[1].emit('error', {});
  FakeSocket.instances[1].emit('close', { code: 1006 });
  const res = await pending;
  assert.equal(res.status, 502);
  const body = await res.json();
  assert.equal(body.detail, 'Deriv public WebSocket connection failed', 'browser text stays generic; the close code lives in the log');
  assert.equal(FakeSocket.instances.length, 2, 'both candidates attempted via constructor');
  assert.equal(fetchUrls.filter((u) => u.includes('derivws')).length, 0, 'fetch-upgrade stays off when a WebSocket impl is injected');
  const first = failureLog()?.first;
  assert.equal(first?.kind, 'connect');
  assert.equal(first?.close_code, 1006);
  assert.equal(first?.endpoint, 'api.derivws.com/trading/v1/options/ws/public');
  assert.equal(first?.candidate, 'secondary');
});

test('a provider error answer is not retried on the next candidate', async () => {
  const urls = [];
  const sock = new FakeSocket('wss://api.derivws.com/trading/v1/options/ws/public');
  const { send } = setup({
    WebSocketImpl: globalThis.WebSocket,
    fetchImpl: async (url) => { urls.push(String(url)); return { status: 101, webSocket: sock }; }
  });
  const pending = send(HISTORY, BODY);
  await waitFor(() => sock.sent.length > 0, 'worker to send payload');
  sock.emit('message', { data: JSON.stringify({ error: { code: 'InputValidationFailed', message: 'bad field in request' } }) });
  const res = await pending;
  assert.equal(res.status, 502);
  const body = await res.json();
  assert.match(body.detail, /bad field in request/);
  assert.equal(urls.length, 1, 'endpoint answered; retrying the same host cannot help');
});
