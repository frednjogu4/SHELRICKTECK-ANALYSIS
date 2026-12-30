/* Market-data and signal pipeline repair (30 Dec 2026) — regression tests for the root causes found on
   Cloudflare staging (docs/MARKET_DATA_REPAIR_REPORT.md):

   1. requestJson() passed redirect:'error'. Cloudflare Workers throw a TypeError for it ("Invalid redirect
      value, must be one of follow or manual"), so every HTTP provider (Yahoo, Twelve Data, Finnhub, Alpha
      Vantage) failed inside the Worker before a request left the isolate. The fetch mock below behaves like
      workerd: it throws for redirect:'error'.
   2. Deriv refuses Cloudflare Worker handshakes with HTTP 429 RateLimit, and the canonical adapter replaced
      that with a fixed "Deriv public feed failed": the cause never reached /candles or provider health.
   3. Every failure was DATA_UNAVAILABLE; provider errors and unsupported markets were indistinguishable.

   Every provider is mocked: the network guard refuses outside connections. */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { requestJson, ProviderError, diagnosticOf, cleanDiag } from '../../server/lib/marketdata/http.js';
import { derivError } from '../../server/lib/marketdata/providers/deriv.js';
import { createHealth } from '../../server/lib/marketdata/providers/base.js';
import { createMarketDataService, validateMarketDataConfig, withKeyAliases } from '../../server/lib/marketdata/service.js';
import { createSignalService, SIGNAL_STATES } from '../../server/lib/marketdata/signals.js';
import { routeMarketRequest, MARKET_ROUTES, PROVIDER_BACKED } from '../../server/lib/marketdata/api.js';
import { isProviderConfigured } from '../../server/lib/marketproviders.js';
import { createReadOnlyWorker } from '../../cloudflare/worker.js';
import { createApp, configFromEnv, authenticatedFetch } from '../../server/tests/helpers/authenticated-api.mjs';
import { createStore } from '../../server/lib/store.js';

const NOW = Date.UTC(2026, 11, 23, 12, 30); // Wednesday: forex open
const H = 3600_000;
const noSleep = async () => {};
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const KEY = 'secret-key-should-never-appear-0123456789';

/** fetch that behaves like workerd for the redirect option. */
const workerdFetch = (reply) => async (url, init = {}) => {
  if (!['follow', 'manual', undefined].includes(init.redirect)) throw new TypeError('Invalid redirect value, must be one of "follow" or "manual" ("error" won\'t be implemented since it does not make sense at the edge; use "manual" instead).');
  return typeof reply === 'function' ? reply(String(url), init) : reply.clone();
};

/** Closed, ordered candles ending one period before now, per timeframe seconds. */
function rows(sec, n = 300, { base = 1.1 } = {}) {
  const lastOpen = Math.floor(NOW / 1000 / sec) * sec - sec;
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const time = lastOpen - i * sec, k = n - 1 - i;
    const open = base + k * 0.0001 + 0.001 * Math.sin(k / 3), close = base + (k + 1) * 0.0001 + 0.001 * Math.sin((k + 1) / 3);
    out.push({ time, open, high: Math.max(open, close) + 0.0002, low: Math.min(open, close) - 0.0002, close });
  }
  return out;
}

/* ---------------- 1. Worker-compatible HTTP ---------------- */
test('requestJson works under the Worker runtime: redirect "manual", never "error"', async () => {
  const seen = [];
  const out = await requestJson({ fetchImpl: workerdFetch((url, init) => { seen.push(init.redirect); return json({ ok: 1 }); }), url: 'https://query1.finance.yahoo.com/v8/finance/chart/%5EDJI?interval=1d', sleep: noSleep });
  assert.deepEqual(out, { ok: 1 });
  assert.deepEqual(seen, ['manual']);
});

test('a provider redirect is refused (not followed) and reported as a redirect, with the status', async () => {
  let calls = 0;
  await assert.rejects(
    requestJson({ fetchImpl: workerdFetch(() => { calls++; return new Response(null, { status: 302, headers: { location: 'https://elsewhere.example/' } }); }), url: 'https://api.example/x', sleep: noSleep, retries: 2 }),
    (e) => e instanceof ProviderError && e.code === 'BAD_RESPONSE' && e.status === 302 && e.diag.kind === 'redirect' && e.diag.http_status === 302);
  assert.equal(calls, 1, 'a redirect is not transient: no retry');
});

test('a network failure keeps a sanitized cause and an endpoint label without the query or key', async () => {
  const url = 'https://api.twelvedata.com/time_series?symbol=EUR/USD&apikey=' + KEY;
  const err = await requestJson({ fetchImpl: async () => { throw new TypeError('connect ECONNREFUSED https://api.twelvedata.com/?apikey=' + KEY); }, url, sleep: noSleep, retries: 0 }).catch((e) => e);
  assert.equal(err.code, 'PROVIDER_UNAVAILABLE');
  const d = diagnosticOf(err);
  assert.equal(d.endpoint, 'api.twelvedata.com/time_series');
  assert.equal(d.kind, 'network');
  assert.match(d.cause, /ECONNREFUSED/);
  assert.ok(!JSON.stringify(d).includes(KEY), 'no key in the diagnostic: ' + JSON.stringify(d));
  assert.ok(!JSON.stringify(d).includes('apikey'), 'no query string in the diagnostic');
});

test('HTTP failures carry the status in the diagnostic; timeouts say so', async () => {
  const e429 = await requestJson({ fetchImpl: async () => json({}, 429, { 'retry-after': '3' }), url: 'https://x.example/a', sleep: noSleep, retries: 0 }).catch((e) => e);
  assert.equal(e429.code, 'RATE_LIMITED'); assert.equal(diagnosticOf(e429).http_status, 429);
  const e503 = await requestJson({ fetchImpl: async () => json({}, 503), url: 'https://x.example/a', sleep: noSleep, retries: 0 }).catch((e) => e);
  assert.equal(e503.code, 'PROVIDER_UNAVAILABLE'); assert.equal(diagnosticOf(e503).http_status, 503);
  const slow = await requestJson({ fetchImpl: (u, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted')))), url: 'https://x.example/a', timeoutMs: 100, sleep: noSleep, retries: 0 }).catch((e) => e);
  assert.equal(slow.code, 'TIMEOUT'); assert.equal(diagnosticOf(slow).kind, 'timeout');
});

test('cleanDiag keeps only whitelisted, clipped fields', () => {
  const d = cleanDiag({ kind: 'x', http_status: '429', token: KEY, cause: 'see https://h.example/?k=' + KEY, extra: { a: 1 } });
  assert.deepEqual(Object.keys(d).sort(), ['cause', 'http_status', 'kind']);
  assert.equal(d.http_status, 429);
  assert.ok(!d.cause.includes(KEY));
});

/* ---------------- 2. Deriv diagnostics survive ---------------- */
test('derivError keeps HTTP status, close code, provider code and endpoint; a 429 handshake is RATE_LIMITED', () => {
  const handshake = Object.assign(new Error('Deriv public WebSocket connection failed'), { kind: 'http_status', httpStatus: 429, providerCode: 'RateLimit', endpoint: 'api.derivws.com/trading/v1/options/ws/public', candidate: 'secondary', elapsedMs: 48 });
  const e = derivError(handshake);
  assert.equal(e.code, 'RATE_LIMITED');
  assert.deepEqual({ ...diagnosticOf(e), message: undefined }, { code: 'RATE_LIMITED', message: undefined, retry_after_ms: 10000, transport: 'websocket', endpoint: 'api.derivws.com/trading/v1/options/ws/public', kind: 'http_status', http_status: 429, provider_code: 'RateLimit', elapsed_ms: 48, candidate: 'secondary', cause: 'Deriv public WebSocket connection failed' });
  const closed = derivError(Object.assign(new Error('Deriv public WebSocket closed before returning data'), { kind: 'closed', closeCode: 1006, elapsedMs: 900 }));
  assert.equal(closed.code, 'PROVIDER_UNAVAILABLE'); assert.equal(diagnosticOf(closed).close_code, 1006);
  assert.equal(derivError(Object.assign(new Error('Deriv public feed timed out'), { kind: 'timeout' })).code, 'TIMEOUT');
  const bad = derivError(Object.assign(new Error('bad field in request [InputValidationFailed]'), { kind: 'provider', providerCode: 'InputValidationFailed' }));
  assert.equal(bad.code, 'BAD_RESPONSE'); assert.equal(diagnosticOf(bad).provider_code, 'InputValidationFailed');
});

test('provider health records the last failure detail and opens a bounded circuit breaker', () => {
  let t = NOW;
  const h = createHealth({ id: 'p', name: 'P', configured: true, now: () => t });
  const limited = new ProviderError('RATE_LIMITED', { retryAfterMs: 1000, diag: { kind: 'http_status', http_status: 429 } });
  h.failure(limited);
  assert.equal(h.snapshot().lastErrorDetail.http_status, 429);
  assert.equal(h.coolingDownMs(), 10_000, 'first rejection: 10 s');
  h.failure(limited); assert.equal(h.coolingDownMs(), 20_000, 'second: 20 s');
  for (let i = 0; i < 10; i++) h.failure(limited);
  assert.equal(h.coolingDownMs(), 300_000, 'capped at 5 min');
  h.success(5); assert.equal(h.coolingDownMs(), 0, 'one success closes it');
  const down = new ProviderError('PROVIDER_UNAVAILABLE');
  h.failure(down); h.failure(down); assert.equal(h.coolingDownMs(), 0, 'two outages: still asked');
  h.failure(down); assert.equal(h.coolingDownMs(), 15_000, 'third consecutive outage pauses 15 s');
  for (let i = 0; i < 10; i++) h.failure(down);
  assert.equal(h.coolingDownMs(), 120_000, 'outage pause capped at 2 min');
  t += 120_001; assert.equal(h.coolingDownMs(), 0, 'and it expires');
});

/* A Deriv feed whose answer is chosen per granularity; counts calls. */
function feedBy(fn) {
  const calls = [];
  return {
    calls,
    fetchActiveSymbols: async () => [{ code: 'frxEURUSD', name: 'EUR/USD', market: 'forex', open: true, suspended: false }, { code: 'frxXAUUSD', name: 'Gold/USD', market: 'commodities', open: true, suspended: false }],
    fetchCandlesByCode: async (code, sec, n) => { calls.push({ code, sec, n }); return fn(code, sec, n); },
    fetchTickByCode: async (code) => ({ code, quote: 1.1, epoch: Math.floor(NOW / 1000) - 2 })
  };
}
const handshake429 = () => Object.assign(new Error('Deriv public WebSocket connection failed'), { kind: 'http_status', httpStatus: 429, providerCode: 'RateLimit', endpoint: 'api.derivws.com/trading/v1/options/ws/public', candidate: 'secondary', elapsedMs: 50 });

test('canonical candles: the Deriv failure cause reaches attempts and provider health; the breaker stops repeat requests, then recovers', async () => {
  let t = NOW, refuse = true;
  const feed = feedBy((code, sec, n) => { if (refuse) throw handshake429(); return rows(sec, n); });
  const md = createMarketDataService({ env: { MARKET_DATA_CACHE_TTL_MS: '0' }, fetchImpl: workerdFetch(json({})), feed, now: () => t, sleep: noSleep });
  const first = await md.candles({ symbol: 'EURUSD', timeframe: 'H1', limit: 250 });
  assert.equal(first.quality_status, 'PROVIDER_UNAVAILABLE');
  const attempt = first.attempts.find((a) => a.provider === 'deriv');
  assert.equal(attempt.code, 'RATE_LIMITED');
  assert.equal(attempt.diagnostic.http_status, 429);
  assert.equal(attempt.diagnostic.endpoint, 'api.derivws.com/trading/v1/options/ws/public');
  const health = (await md.health()).providers.find((p) => p.id === 'deriv');
  assert.equal(health.state, 'RATE_LIMITED'); assert.equal(health.lastErrorDetail.http_status, 429);

  const asked = feed.calls.length;
  const paused = await md.candles({ symbol: 'EURUSD', timeframe: 'M15', limit: 250 });
  assert.equal(feed.calls.length, asked, 'no request while the breaker is open');
  assert.equal(paused.quality_status, 'PROVIDER_UNAVAILABLE');
  assert.equal(paused.reasons[0].code, 'PROVIDER_COOLING_DOWN');
  assert.equal(paused.excluded.find((e) => e.provider === 'deriv').last_error.http_status, 429);

  refuse = false; t += 10_001;
  const back = await md.candles({ symbol: 'EURUSD', timeframe: 'M15', limit: 250 });
  assert.ok(['VALID', 'MARKET_CLOSED'].includes(back.quality_status), back.quality_status + ' ' + JSON.stringify(back.reasons));
  assert.equal((await md.health()).providers.find((p) => p.id === 'deriv').state, 'CONNECTED', 'connected only after a real success');
});

/* ---------------- 3. Seven independent timeframes ---------------- */
test('diagnostics: all seven timeframes are read independently; a failing M1 does not block H1 or D1', async () => {
  const feed = feedBy((code, sec, n) => { if (sec === 60) throw Object.assign(new Error('Deriv public WebSocket closed before returning data'), { kind: 'closed', closeCode: 1011 }); return rows(sec, n); });
  const md = createMarketDataService({ env: {}, fetchImpl: workerdFetch(json({})), feed, now: () => NOW, sleep: noSleep });
  const d = await md.diagnostics({ symbol: 'EURUSD' });
  assert.deepEqual(d.timeframes.map((f) => f.timeframe), ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1']);
  const m1 = d.timeframes[0];
  assert.notEqual(m1.readiness, 'READY'); assert.equal(m1.candle_count, 0); assert.equal(m1.error.close_code, 1011);
  for (const f of d.timeframes.slice(1)) {
    assert.equal(f.readiness, 'READY', f.timeframe + ' ' + JSON.stringify(f.reasons));
    assert.equal(f.provider, 'deriv'); assert.ok(f.closed_candle_count >= 200, f.timeframe);
    assert.ok(Number.isFinite(f.last_closed_candle) && f.last_closed_candle < NOW, 'last closed candle is in the past');
    assert.ok(Number.isFinite(f.data_age_ms) && Number.isFinite(f.duration_ms));
    assert.equal(f.error, null);
  }
  assert.equal(d.ready_timeframes, 6); assert.equal(d.mode, 'ANALYSIS_ONLY'); assert.equal(d.executionAvailable, false);
  await assert.rejects(md.diagnostics({ symbol: 'NOPE' }), (e) => e.status === 400);
  await assert.rejects(md.diagnostics({ symbol: 'EURUSD', timeframes: ['W1'] }), (e) => e.status === 400);
});

test('concurrent reads of one series share one provider request (in-flight de-duplication)', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const feed = feedBy(async (code, sec, n) => { await gate; return rows(sec, n); });
  const md = createMarketDataService({ env: {}, fetchImpl: workerdFetch(json({})), feed, now: () => NOW, sleep: noSleep });
  const reads = Array.from({ length: 5 }, () => md.candles({ symbol: 'EURUSD', timeframe: 'H1', limit: 250 }));
  release();
  const out = await Promise.all(reads);
  assert.ok(out.every((r) => r.quality_status === out[0].quality_status));
  assert.equal(feed.calls.filter((c) => c.sec === 3600).length, 1, 'one request for five readers');
});

/* ---------------- 4. Routes ---------------- */
test('/api/market/diagnostics is a declared, rate-limited, read-only GET route on Node and the Worker', async () => {
  assert.ok(MARKET_ROUTES.includes('/api/market/diagnostics'));
  assert.ok(PROVIDER_BACKED.has('/api/market/diagnostics'), 'uses the provider-backed rate limiter');
  const feed = feedBy((code, sec, n) => rows(sec, n));
  const marketData = createMarketDataService({ env: {}, fetchImpl: workerdFetch(json({})), feed, now: () => NOW, sleep: noSleep });
  const out = await routeMarketRequest('/api/market/diagnostics', new URLSearchParams('symbol=EURUSD&timeframes=H1,D1'), { marketData, signals: createSignalService({ marketData, now: () => NOW }) });
  assert.equal(out.status, 200);
  assert.deepEqual(out.body.timeframes.map((f) => f.timeframe), ['H1', 'D1']);
  const bad = await routeMarketRequest('/api/market/diagnostics', new URLSearchParams('symbol=%3Cscript%3E'), { marketData, signals: createSignalService({ marketData, now: () => NOW }) });
  assert.equal(bad.status, 400);

  const worker = createReadOnlyWorker({ requestImpl: async () => { throw handshake429(); }, fetchImpl: workerdFetch(json({})), now: () => NOW, log: () => {} });
  const allow = { limit: async () => ({ success: true }) };
  const r = await worker.fetch(new Request('https://staging.example/api/market/diagnostics?symbol=XAUUSD&timeframes=M5'), { AURUM_SIGNAL_LIMITER: allow, AURUM_MARKET_LIMITER: allow, ASSETS: { fetch: async () => new Response('shell') } }, {});
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.environment, 'cloudflare-worker');
  assert.equal(body.timeframes[0].error.http_status, 429, 'the real Deriv cause is visible on the Worker');
  assert.equal(body.timeframes[0].error.provider_code, 'RateLimit');
  const post = await worker.fetch(new Request('https://staging.example/api/market/diagnostics', { method: 'POST' }), { AURUM_SIGNAL_LIMITER: allow, AURUM_MARKET_LIMITER: allow, ASSETS: { fetch: async () => new Response('shell') } }, {});
  assert.ok(post.status >= 400, 'GET only');
});

test('Yahoo daily works through the Worker runtime fetch (was: always "network error")', async () => {
  const day = 86_400;
  const ts = rows(day, 260).map((r) => r.time);
  const chart = { chart: { result: [{ meta: { symbol: '^DJI', dataGranularity: '1d', exchangeName: 'DJI', exchangeTimezoneName: 'America/New_York' }, timestamp: ts, indicators: { quote: [{ open: ts.map(() => 40000), high: ts.map(() => 40100), low: ts.map(() => 39900), close: ts.map(() => 40050), volume: ts.map(() => 1) }] } }] } };
  const worker = createReadOnlyWorker({ requestImpl: async () => { throw handshake429(); }, fetchImpl: workerdFetch((url) => (url.includes('finance.yahoo.com') ? json(chart) : json({}, 404))), now: () => NOW, log: () => {} });
  const allow = { limit: async () => ({ success: true }) };
  const r = await worker.fetch(new Request('https://staging.example/api/market/candles?symbol=US30&timeframe=D1&limit=250'), { AURUM_SIGNAL_LIMITER: allow, AURUM_MARKET_LIMITER: allow, ASSETS: { fetch: async () => new Response('shell') } }, {});
  const body = await r.json();
  assert.equal(body.provider, 'yahoo', JSON.stringify(body.attempts));
  assert.ok(['VALID', 'MARKET_CLOSED'].includes(body.quality_status), body.quality_status);
  assert.ok(body.candles.length >= 200);
});

/* ---------------- 5. Worker handshake breaker ---------------- */
test('Worker Deriv handshake breaker: after 429 on every endpoint, the next request fails at once without a handshake', async () => {
  const urls = [], logs = [];
  const worker = createReadOnlyWorker({
    WebSocketImpl: globalThis.WebSocket,
    fetchImpl: async (url) => { urls.push(String(url)); return new Response(JSON.stringify({ errors: [{ code: 'RateLimit' }] }), { status: 429, headers: { 'content-type': 'application/json' } }); },
    log: (level, event, fields) => logs.push({ level, event, ...fields })
  });
  const allow = { limit: async () => ({ success: true }) };
  const send = (body) => worker.fetch(new Request('https://staging.example/api/history/candles', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), { AURUM_SIGNAL_LIMITER: allow, AURUM_MARKET_LIMITER: allow }, {});
  const a = await send({ sym: 'XAU/USD', granularity: 60, count: 120 });
  assert.equal(a.status, 502);
  assert.equal(urls.length, 2, 'both endpoint candidates tried once');
  const b = await send({ sym: 'EUR/USD', granularity: 300, count: 120 });
  assert.equal(b.status, 502);
  assert.equal((await b.json()).detail, 'Deriv public WebSocket connection failed', 'browser text unchanged');
  assert.equal(urls.length, 2, 'no new handshake while paused');
  const paused = logs.filter((l) => l.event === 'provider_feed_failed').map((l) => l.first).find((f) => f && f.paused_ms > 0);
  assert.ok(paused, 'the log line says the breaker is open: ' + JSON.stringify(logs.map((l) => l.first)));
  assert.equal(paused.http_status, 429);
});

/* ---------------- 6. Signal states ---------------- */
test('signals: PROVIDER_ERROR and UNSUPPORTED are explicit states with the reason, never a direction', async () => {
  assert.ok(SIGNAL_STATES.includes('PROVIDER_ERROR') && SIGNAL_STATES.includes('UNSUPPORTED'));
  const feed = feedBy(() => { throw handshake429(); });
  const md = createMarketDataService({ env: {}, fetchImpl: workerdFetch(json({})), feed, now: () => NOW, sleep: noSleep });
  const sig = createSignalService({ marketData: md, now: () => NOW });
  const eur = await sig.analyze({ symbol: 'EURUSD', timeframe: 'H1' });
  assert.equal(eur.state, 'PROVIDER_ERROR'); assert.equal(eur.direction, null); assert.equal(eur.indicators, null);
  assert.equal(eur.provider_error.http_status, 429); assert.match(eur.explanation, /HTTP 429/);
  const wti = await sig.analyze({ symbol: 'WTIUSD', timeframe: 'H1' });
  assert.equal(wti.state, 'UNSUPPORTED'); assert.equal(wti.direction, null); assert.match(wti.explanation, /not set in this environment/);
});

test('signals: a validated series still yields a reading (the new states do not swallow good data)', async () => {
  const feed = feedBy((code, sec, n) => rows(sec, n));
  const md = createMarketDataService({ env: {}, fetchImpl: workerdFetch(json({})), feed, now: () => NOW, sleep: noSleep });
  const out = await createSignalService({ marketData: md, now: () => NOW }).analyze({ symbol: 'EURUSD', timeframe: 'H1' });
  assert.ok(['BUY', 'SELL', 'WAIT', 'NO_SIGNAL'].includes(out.state), out.state + ' ' + out.explanation);
  assert.equal(out.provider, 'deriv'); assert.equal(out.confidence.is_probability, false);
});

/* ---------------- 7. Configuration ---------------- */
test('Twelve Data key: either documented name configures the provider; the key itself is never echoed', async () => {
  assert.equal(withKeyAliases({ TWELVEDATA_API_KEY: KEY }).TWELVE_DATA_API_KEY, KEY);
  assert.equal(withKeyAliases({ TWELVE_DATA_API_KEY: 'a'.repeat(20), TWELVEDATA_API_KEY: KEY }).TWELVE_DATA_API_KEY, 'a'.repeat(20), 'the canonical name wins');
  const c = validateMarketDataConfig({ TWELVEDATA_API_KEY: KEY });
  assert.ok(!JSON.stringify(c).includes(KEY));
  const md = createMarketDataService({ env: { TWELVEDATA_API_KEY: KEY }, fetchImpl: workerdFetch(json({})), feed: feedBy(() => []), now: () => NOW, sleep: noSleep });
  assert.equal((await md.health()).providers.find((p) => p.id === 'twelve_data').configured, true);
  assert.equal(isProviderConfigured('twelvedata', { TWELVE_DATA_API_KEY: KEY }), true);
  assert.equal(isProviderConfigured('twelvedata', {}), false);
});

/* ---------------- 8. PC server: indices are UNSUPPORTED for M1/M5/H1, not a 502 ---------------- */
let folder, server, base, derivAsked = 0;
before(async () => {
  folder = mkdtempSync(join(tmpdir(), 'aurum-md-repair-'));
  const config = Object.assign(configFromEnv({ ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '', PERPLEXITY_API_KEY: '' }), { apiKey: '' });
  const feed = { symbols: { 'EUR/USD': 'frxEURUSD' }, fetchCandles: async () => { derivAsked++; throw new Error('Deriv must not be asked for an index'); } };
  const app = createApp({ store: createStore(join(folder, 'store.json')), config, feed });
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = 'http://127.0.0.1:' + server.address().port;
});
after(() => { if (server) server.close(); if (folder) rmSync(folder, { recursive: true, force: true }); });

test('PC server: analysing an index answers 422 UNSUPPORTED with the reason (was 502 live_data_unavailable)', async () => {
  for (const symbol of ['US30', 'US100', 'GER40', 'UK100']) {
    const r = await authenticatedFetch(base + '/api/signals/analyze', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ symbol, force: true }) });
    assert.equal(r.status, 422, symbol);
    const body = await r.json();
    assert.equal(body.data_quality, 'UNSUPPORTED'); assert.equal(body.provider, 'yahoo-public-daily');
    assert.match(body.detail, /daily \(D1\) reading is available/);
  }
  assert.equal(derivAsked, 0, 'no Deriv request for markets Deriv does not carry');
});
