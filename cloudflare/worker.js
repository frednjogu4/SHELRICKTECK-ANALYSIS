import {assertDerivPublicRequest} from '../server/lib/publicdatascope.js';
import ENTRY_POLICY from '../bridge/entry_policy.json' with {type:'json'};
import {platformStatus} from '../server/lib/platformcontract.js';
import {deploymentSha} from './deployment.js';
import {projectBuildIdentity} from '../server/lib/buildidentitymodel.js';
import { RELEASE_POLICY } from '../server/lib/releasepolicy.js';
import { buildRegistry, CATEGORIES } from '../server/lib/intel/registry.js';
import { READ_ONLY_FLAGS } from '../server/lib/intel/engine.js';
import { AGENTS, MODEL_ROLES, TIMEFRAMES } from '../server/lib/sniperintelligence/contract.js';
import { evaluateWorkflow } from '../server/lib/sniperintelligence/workflow.js';
import { health, aggregateHealth } from '../server/lib/sniperintelligence/health.js';
import { normalizeCandles as normalizeIntelligenceCandles, candleSymbol, validCandleSymbol } from '../server/lib/sniperintelligence/candles.js';
import { sourceHealth } from '../server/lib/sniperintelligence/sources.js';
import { backtestIntelligence } from '../server/lib/sniperintelligence/backtest.js';
import { monitorConfig } from '../server/lib/sniperintelligence/monitor.js';
import { SniperMonitor } from './sniper-monitor.js';
import { commandQuote, commandRisk, validateCommandCosts, validateCommandPaper } from '../server/lib/snipercommand.js';
/*
 * AURUM Cloudflare Worker — read-only signal API adapter.
 *
 * Deliberately separate from the Express server. Only public market-data,
 * deterministic analysis and public headline/calendar routes are exposed
 * (the last two pass on what the named sources publish and derive nothing
 * from it). No broker PAT/account/order,
 * positions, risk-gate, or Exness-bridge routes are implemented here.
 * Exness candles stay on the user's PC; this Worker uses labelled public
 * Deriv candles and labelled Yahoo daily index data as approved fallbacks.
 */
import { DERIV_CODE_MAP, INSTRUMENT_MAP, resolveSymbolInput } from '../server/lib/symbols.js';
import { runDeterministicAnalysis, votesSummary, waitReason } from '../server/lib/analyzer.js';
import { localDecision } from '../server/lib/localdecision.js';
import { signalDiagnostics } from '../server/lib/gateddecision.js';
import { validatePublicCandles } from '../server/lib/candlevalidation.js';
import { closedCandleSets } from '../src/closedcandles.js';
/* SCAN_MAX_SYMBOLS: markets per /api/signals/scan request (12 × 4 Deriv requests = 48 of 50 subrequests). Not exported
   from here: the Workers runtime accepts only handlers as named exports of this entry module. */
import { GATE_CONTEXT_SEC, GATE_CONTEXT_CANDLES, SCAN_MAX_SYMBOLS } from '../src/closedcandles.js';
import { marketStrength } from '../server/lib/strength.js';
import { dailyBarInfo, dailyIndexMaStrategy, indexDailySignal, parseYahooChart, dailyHistoryCandles } from '../server/lib/indices.js';
import { rsi, sma } from '../server/lib/indicators.js';
import { parseFfCalendar } from '../server/lib/news.js';
import { createNewsIntelService } from '../server/lib/newsintel.js';
import { createMarketDataService } from '../server/lib/marketdata/service.js';
import { refreshMsForSeconds } from '../server/lib/marketdata/timeframes.js';
import { createSignalService } from '../server/lib/marketdata/signals.js';
import { routeMarketRequest, PROVIDER_BACKED } from '../server/lib/marketdata/api.js';
import {
  CALENDAR_KEEP_MS, CALENDAR_LAST_GOOD_MS, CALENDAR_RETRY_MS, CALENDAR_SOURCE, CALENDAR_URL, HEADLINE_SOURCES, HEADLINES_KEEP_MS,
  HEADLINES_RETRY_MS, MAX_FEED_BYTES, NEWS_NOTE, calendarWeek, headlinesFrom, mergeHeadlines, readProviderText, sourceFailure
} from './news.js';
import {
  HttpError, MAX_JSON_BODY_BYTES, WORKER_SECURITY_HEADERS, allowHeader, createBoundedCache,
  describeError, isAppShellPath, logEvent, readJsonObject, withoutBody
} from './platform.js';

const DERIV_PUBLIC_URL = 'wss://api.derivws.com/trading/v1/options/ws/public';
/* Public-endpoint candidates, tried in order on transport failures only
   (provider answers are never retried). The second form carries Deriv's
   public demo app id: accepted for public market data, not required and
   not a credential. The legacy v3 hosts were retired upstream (HTTP 520)
   and are deliberately not candidates. */
const DERIV_PUBLIC_CANDIDATES = [
  { label: 'primary', url: DERIV_PUBLIC_URL },
  { label: 'secondary', url: DERIV_PUBLIC_URL + '?app_id=1089' }
];
const GRANULARITIES = new Set([60, 300, 900, 1800, 3600, 7200, 14400, 86400]);
const SYMBOL_RE = /^[A-Z0-9/._ -]{1,24}$/;
const CODE_RE = /^[A-Za-z0-9_]{2,32}$/;
const INDEX_YAHOO = Object.freeze({
  US30: '^DJI', NAS100: '^NDX', US100: '^NDX', SPX500: '^GSPC',
  GER40: '^GDAXI', UK100: '^FTSE',
  /* Oil futures (continuous tickers, labelled as futures in the response source) */
  USOIL: 'CL=F', UKOIL: 'BZ=F'
});
/* Every route this Worker implements, with the only methods it accepts.
   Anything else under /api is answered with 403 (blocked namespace), 405
   (known route, wrong method) or 501 (route not migrated). */
const API_ROUTES = new Map([
  ['/api/health', ['GET']],
  ['/api/platform/status', ['GET']],
  ['/api/release-policy', ['GET']],
  ['/api/signals/usage', ['GET']],
  ['/api/signals/history', ['GET']],
  ['/api/markets/deriv', ['GET']],
  /* Explicitly supported, bounded, static-only Market Intelligence view (no provider call, no DB, no timer). */
  ['/api/intel/registry', ['GET']],
  ['/api/sniper/command/health', ['GET']],
  ['/api/sniper/command/validate', ['POST']],
  ['/api/sniper/intelligence/status', ['GET']],
  ['/api/sniper/intelligence/monitor', ['GET']],
  ['/api/sniper/intelligence/graph', ['GET']],
  ['/api/sniper/intelligence/analyze', ['POST']],
  ['/api/sniper/intelligence/decisions', ['GET']],
  ['/api/sniper/intelligence/performance', ['GET']],
  ['/api/sniper/intelligence/backtest', ['POST']],
  ['/api/news/feed', ['GET']],
  ['/api/news/calendar', ['GET']],
  ['/api/news/intel/calendar', ['GET']],
  ['/api/news/intel/feed', ['GET']],
  ['/api/news/intel/central-banks', ['GET']],
  ['/api/news/intel/health', ['GET']],
  ['/api/signals/scan', ['POST']],
  ['/api/signals/analyze', ['POST']],
  ['/api/markets/deriv/candles', ['POST']],
  ['/api/markets/deriv/tick', ['POST']],
  ['/api/history/candles', ['POST']],
  /* Multi-provider market data + canonical signals (server/lib/marketdata/api.js, shared with the PC/Render server).
     No secret bindings are read here (release policy): keyed providers report NOT_CONFIGURED; the keyless Yahoo
     daily source is available; the Deriv socket adapter is not wired. State lives in the isolate only. */
  ['/api/market/providers', ['GET']],
  ['/api/market/providers/health', ['GET']],
  ['/api/market/instruments', ['GET']],
  ['/api/market/candles', ['GET']],
  ['/api/market/quote', ['GET']],
  ['/api/market/timeframes', ['GET']],
  ['/api/market/data-quality', ['GET']],
  ['/api/market/diagnostics', ['GET']],
  ['/api/market/news', ['GET']],
  ['/api/signals', ['GET']],
  ['/api/signals/status', ['GET']]
]);
/* Broker, account, order and risk namespaces. They are refused first, for
   every method, so no later route can ever be reached underneath them. */
const BLOCKED_API_NAMESPACES = ['/api/deriv', '/api/risk', '/api/ctl'];
/* Upper bound on cached candle responses kept in one isolate's memory. */
const CANDLE_CACHE_MAX_ENTRIES = 128;
const RATE_LIMIT_PERIOD_SECONDS = 60;
const COMMON_HEADERS = {
  'cache-control': 'no-store',
  ...WORKER_SECURITY_HEADERS,
  'x-aurum-runtime': 'cloudflare-readonly'
};
const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  ...COMMON_HEADERS
};

function responseJson(value, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { ...JSON_HEADERS, ...extraHeaders }
  });
}

function responseText(text, status = 200, extraHeaders = {}) {
  return new Response(text, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', ...COMMON_HEADERS, ...extraHeaders }
  });
}

function isBlockedApiPath(pathname) {
  const path = String(pathname || '').toLowerCase();
  return BLOCKED_API_NAMESPACES.some((prefix) => path === prefix || path.startsWith(prefix + '/'));
}

function providerError(message, status = 502) {
  return responseJson({ error: 'live_data_unavailable', detail: String(message || 'Public data provider unavailable').slice(0, 160) }, status);
}

/* An upstream failure with the facts a log line needs to tell the causes
   apart: how it failed (kind), how long it took, and the WebSocket close
   code or the provider's own error code when there is one. The message sent
   to the browser is unchanged. */
function feedError(kind, message, extra = {}) {
  const error = new Error(message);
  error.kind = kind;
  return Object.assign(error, extra);
}

/** Short, non-sensitive description of a provider failure for a log line. */
function describeFeedFailure(error) {
  const out = { kind: String((error && error.kind) || 'error').slice(0, 24), message: String((error && error.message) || error || '').slice(0, 160) };
  if (error && Number.isFinite(error.elapsedMs)) out.elapsed_ms = error.elapsedMs;
  if (error && Number.isFinite(error.closeCode)) out.close_code = error.closeCode;
  if (error && error.providerCode) out.provider_code = String(error.providerCode).slice(0, 40);
  if (error && Number.isFinite(error.httpStatus)) out.http_status = error.httpStatus;
  if (error && error.endpoint) out.endpoint = String(error.endpoint).slice(0, 80);
  if (error && error.candidate) out.candidate = String(error.candidate).slice(0, 24);
  if (error && Number.isFinite(error.pausedMs)) out.paused_ms = error.pausedMs;
  return out;
}

/* Endpoint label safe for errors and logs: host + path only, never a query
   string (candidates differ only by the public demo app id, which is not a
   credential, but labels stay query-free regardless). */
function derivEndpointLabel(url) {
  try { const u = new URL(url); return u.hostname + u.pathname; } catch (_) { return 'deriv-public-endpoint'; }
}

const DERIV_TRANSPORT_KINDS = new Set(['http_status', 'network', 'timeout', 'connect', 'closed', 'no_websocket']);

/* Browser-facing texts are the established ones (see tests/platform/
   worker-diagnostics.test.mjs: "the browser gets the same text as before").
   The diagnosis travels in structured fields — kind, closeCode, httpStatus,
   providerCode, endpoint, candidate, elapsedMs — which describeFeedFailure
   writes to the log line, so an operator can tell a refused connection, a
   closed one, an HTTP handshake failure and a timeout apart without the
   page copy changing. */
const DERIV_CONNECT_TEXT = 'Deriv public WebSocket connection failed';
const DERIV_CLOSED_TEXT = 'Deriv public WebSocket closed before returning data';
const DERIV_TIMEOUT_TEXT = 'Deriv public feed timed out';
const DERIV_ERROR_GRACE_MS = 300;

/* One attempt against one candidate endpoint, single-phase: the socket is
   created and every listener registered in the same tick, then the request
   is sent on open. (A socket that answers eagerly — open and message in the
   same breath — must not lose its answer to a two-phase connect/request
   split.) Event semantics: error before/after open waits a short grace for
   the close event that real clients always send next, so the close code is
   captured; close without a preceding error is kind 'closed'. The
   fetch-upgrade path (production Workers) additionally surfaces the real
   handshake HTTP status and provider error code as structured fields. */
async function attemptDerivRequest(WebSocketImpl, candidate, payload, deadlineMs, { fetchImpl = null, preferFetchUpgrade = false } = {}) {
  const endpoint = derivEndpointLabel(candidate.url);
  const fail = (kind, message, extra = {}) => feedError(kind, message, { endpoint, candidate: candidate.label, ...extra });
  let socket = null;
  if (preferFetchUpgrade && typeof fetchImpl === 'function') {
    const budget = Math.max(50, deadlineMs - Date.now());
    let res;
    try {
      res = await fetchImpl(candidate.url.replace(/^wss:/, 'https:'), { headers: { Upgrade: 'websocket', Connection: 'Upgrade' }, signal: AbortSignal.timeout(budget) });
    } catch (e) {
      const name = String((e && e.name) || '');
      throw fail(name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network', name === 'TimeoutError' || name === 'AbortError' ? DERIV_TIMEOUT_TEXT : DERIV_CONNECT_TEXT);
    }
    if (res && res.status === 101 && res.webSocket) {
      try { res.webSocket.accept(); } catch (_) {}
      socket = res.webSocket;
    } else if (res) {
      let detail = '';
      try { detail = (await res.text()).replace(/\s+/g, ' ').slice(0, 200); } catch (_) {}
      let providerCode = '';
      try { const parsed = JSON.parse(detail); providerCode = String((parsed && parsed.errors && parsed.errors[0] && parsed.errors[0].code) || (parsed && parsed.error && parsed.error.code) || '').slice(0, 40); } catch (_) {}
      throw fail('http_status', DERIV_CONNECT_TEXT, { httpStatus: res.status, providerCode: providerCode || undefined });
    }
  }
  if (!socket) {
    if (typeof WebSocketImpl !== 'function') throw fail('no_websocket', DERIV_CONNECT_TEXT);
    socket = new WebSocketImpl(candidate.url);
  }
  const remaining = Math.max(50, deadlineMs - Date.now());
  return new Promise((resolve, reject) => {
    let settled = false;
    let opened = false;
    let sawError = false;
    let sent = false;
    let grace = null;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (grace) clearTimeout(grace);
      try { socket.close(); } catch (_) {}
      fn(value);
    };
    const timer = setTimeout(() => finish(reject, fail('timeout', DERIV_TIMEOUT_TEXT)), remaining);
    const sendOnce = () => {
      if (sent || settled) return;
      sent = true;
      try { socket.send(JSON.stringify(payload)); } catch (e) { finish(reject, e); }
    };
    socket.addEventListener('open', () => {
      opened = true;
      if (grace) { clearTimeout(grace); grace = null; }
      sendOnce();
    });
    socket.addEventListener('message', (event) => {
      try {
        const raw = event.data;
        const message = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
        if (message.error) {
          finish(reject, fail('provider', String(message.error.message || 'Deriv public feed error'), { providerCode: String(message.error.code || '').slice(0, 40) || undefined }));
          return;
        }
        if (message.candles || message.history || message.tick || message.active_symbols) finish(resolve, message);
      } catch (e) {
        if (!(e instanceof SyntaxError)) finish(reject, e);
      }
    });
    socket.addEventListener('error', () => {
      if (sawError || settled) return;
      sawError = true;
      grace = setTimeout(() => finish(reject, fail('connect', DERIV_CONNECT_TEXT)), DERIV_ERROR_GRACE_MS);
    });
    socket.addEventListener('close', (event) => {
      const code = Number(event && event.code);
      const extra = Number.isFinite(code) ? { closeCode: code } : {};
      finish(reject, sawError
        ? fail('connect', DERIV_CONNECT_TEXT, extra)
        : fail('closed', DERIV_CLOSED_TEXT, extra));
    });
    if (socket.readyState === 1) { opened = true; sendOnce(); }
  });
}

function makeDerivRequest(WebSocketImpl, url = DERIV_PUBLIC_URL, { fetchImpl = null, preferFetchUpgrade = false } = {}) {
  const candidates = url === DERIV_PUBLIC_URL ? DERIV_PUBLIC_CANDIDATES : [{ label: 'custom', url }];
  /* Handshake circuit breaker (per isolate). Deriv answers Cloudflare Worker handshakes with HTTP 429
     RateLimit (observed on staging 30 Dec 2026, a single idle request included), so asking again on every
     dashboard read only spends subrequests and time. After a 429 on every candidate, further requests fail
     at once for 15 s, 30 s, 60 s ... capped at 5 min, with the same structured facts plus `paused_ms`; the
     first success closes the breaker. Bounded: there is no retry loop here. */
  let rejections = 0, pausedUntil = 0, lastRejection = null;
  return async (payload, timeoutMs = 9000) => {
    assertDerivPublicRequest(payload);
    if (Date.now() < pausedUntil) {
      throw feedError('http_status', DERIV_CONNECT_TEXT, { ...lastRejection, pausedMs: pausedUntil - Date.now(), elapsedMs: 0, breaker: 'open' });
    }
    try {
      const out = await requestOnce(payload, timeoutMs);
      rejections = 0; pausedUntil = 0; lastRejection = null;
      return out;
    } catch (e) {
      if (e && e.httpStatus === 429) {
        rejections += 1;
        pausedUntil = Date.now() + Math.min(300000, 15000 * 2 ** Math.min(rejections - 1, 5));
        lastRejection = { httpStatus: 429, providerCode: e.providerCode || 'RateLimit', endpoint: e.endpoint, candidate: e.candidate };
      }
      throw e;
    }
  };
  async function requestOnce(payload, timeoutMs) {
    const startedAt = Date.now();
    const deadline = startedAt + timeoutMs;
    const stamp = (error) => { if (error && !Number.isFinite(error.elapsedMs)) error.elapsedMs = Date.now() - startedAt; return error; };
    let lastError = null;
    for (const candidate of candidates) {
      if (deadline - Date.now() <= 0) { lastError = lastError || feedError('timeout', DERIV_TIMEOUT_TEXT); break; }
      try {
        return await attemptDerivRequest(WebSocketImpl, candidate, payload, deadline, { fetchImpl, preferFetchUpgrade });
      } catch (e) {
        lastError = e;
        /* A timeout means the whole budget is spent; a second handshake
           would only time out too (and under mocked timers would never
           settle). Provider answers likewise end the attempt. */
        if (!(e && DERIV_TRANSPORT_KINDS.has(e.kind)) || e.kind === 'timeout') throw stamp(e);
      }
    }
    throw stamp(lastError || feedError('connect', DERIV_CONNECT_TEXT));
  }
}

function normalizeCandles(raw) { return validatePublicCandles(raw); }

function cleanSymbol(value) {
  const symbol = String(value || '').toUpperCase().trim();
  return SYMBOL_RE.test(symbol) && INSTRUMENT_MAP[symbol] ? symbol : '';
}

function cleanCode(value) {
  const code = String(value || '').trim();
  return CODE_RE.test(code) ? code : '';
}

function publicSymbol(code, row = {}) {
  return {
    code: String(code || ''),
    name: String(row.underlying_symbol_name || row.name || code || ''),
    market: String(row.market || ''),
    submarket: String(row.submarket || ''),
    subgroup: String(row.subgroup || ''),
    symbolType: String(row.underlying_symbol_type || row.symbolType || ''),
    pipSize: Number.isFinite(Number(row.pip_size ?? row.pipSize)) ? Number(row.pip_size ?? row.pipSize) : null,
    open: (row.exchange_is_open ?? row.open) === 1 || row.open === true,
    suspended: (row.is_trading_suspended ?? row.suspended) === 1 || row.suspended === true
  };
}

function freshCandles(candles, minimum = 50) {
  if (candles.length < minimum) throw new Error('Deriv returned fewer than ' + minimum + ' usable candles');
  return candles;
}

function createReadOnlyWorker({
  requestImpl,
  fetchImpl = (...args) => fetch(...args),
  WebSocketImpl = globalThis.WebSocket,
  now = () => Date.now(),
  log: logOutput = logEvent
} = {}) {
  const log = logOutput;
  const requestProvider = requestImpl || makeDerivRequest(WebSocketImpl, DERIV_PUBLIC_URL, { fetchImpl, preferFetchUpgrade: WebSocketImpl === globalThis.WebSocket });
  const derivRequest = (...args) => {
    assertDerivPublicRequest(args[0]);
    return Promise.resolve().then(() => requestProvider(...args));
  };
  const cache = createBoundedCache(CANDLE_CACHE_MAX_ENTRIES);
  const yahooCache = new Map();
  let activeSymbolsCache = { at: 0, rows: null };

  async function fetchActiveSymbols() {
    if (activeSymbolsCache.rows && now() - activeSymbolsCache.at < 5 * 60 * 1000) return activeSymbolsCache.rows;
    const message = await derivRequest({ active_symbols: 'brief', req_id: 1 }, 10000);
    const raw = message && message.active_symbols;
    if (!Array.isArray(raw)) throw new Error('Deriv returned no active-symbol list');
    const rows = raw.map((s) => publicSymbol(s.underlying_symbol, s))
      .filter((s) => CODE_RE.test(s.code) && s.name);
    activeSymbolsCache = { at: now(), rows };
    return rows;
  }

  /* ---- headlines and the economic calendar: what the named public sources
     publish, passed on as published. One answer is kept for a few minutes, and
     a failure for a shorter time, so that a source is not asked again for every
     request. (Requests that arrive while the first one is still waiting each
     ask once: a pending answer is not shared between requests in a Worker.) ---- */
  /* The central News & Economic Intelligence service, created at the first request with this deployment's
     bindings (the keyed calendar provider is used only when its secret is bound). */
  let newsIntel = null;
  /* The hosted Worker reads no secret bindings (release policy): it serves the free
     calendar and RSS sources only. The optional keyed provider runs on the Node server. */
  const newsIntelFor = (_env) => newsIntel || (newsIntel = createNewsIntelService({ fetchImpl, now, env: {}, log: (level, event, fields) => log(level, event, fields) }));
  /* One market-data service per isolate (in memory; Workers keep no state between isolates).
     Release policy: the hosted Worker reads no secret bindings, so the keyed providers (Twelve Data, Finnhub,
     Alpha Vantage) report NOT_CONFIGURED here and run on the Node/Render server only. The keyless providers are
     wired for real: Yahoo daily charts over fetch, and the Deriv public feed over this Worker's own socket
     fetchers below (the same requestProvider the legacy /api/markets/deriv/* routes use, candidate fallback
     and diagnostics included). No credential is involved in either. */
  let workerMarketData = null;
  const marketDataFor = (_env) => {
    if (!workerMarketData) {
      const derivFeed = {
        fetchActiveSymbols,
        fetchCandlesByCode: (code, granularitySeconds, count) => fetchCandlesByCode(code, granularitySeconds, count, true, true),
        fetchTickByCode: (code) => fetchTick(code)
      };
      const marketData = createMarketDataService({ env: {}, fetchImpl, feed: derivFeed, now, environment: 'cloudflare-worker' });
      workerMarketData = { marketData, signals: createSignalService({ marketData, now, environment: 'cloudflare-worker' }), state: { lastVerifyAt: 0 } };
    }
    return workerMarketData;
  };
  let headlinesKept = null;
  let calendarKept = null;
  let calendarRead = null;

  async function providerText(address, accept) {
    const res = await fetchImpl(address, { headers: { accept, 'user-agent': 'Mozilla/5.0 (compatible; aurum-news)' }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw feedError('http', 'HTTP ' + res.status);
    return readProviderText(res, MAX_FEED_BYTES);
  }

  /* { ok: true, payload } or { ok: false, detail, sources }. `sources` says for each feed whether it answered. */
  async function loadHeadlines(route) {
    if (headlinesKept && now() - headlinesKept.at < (headlinesKept.ok ? HEADLINES_KEEP_MS : HEADLINES_RETRY_MS)) return headlinesKept;
    const startedAt = now();
    const settled = await Promise.allSettled(HEADLINE_SOURCES.map((source) => providerText(source.url, 'application/rss+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.5')));
    const lists = [];
    const sources = settled.map((result, index) => {
      const name = HEADLINE_SOURCES[index].name;
      if (result.status !== 'fulfilled') {
        log('warn', 'provider_feed_failed', { route, requested: 1, failed: 1, duration_ms: Math.max(0, now() - startedAt), target: name, first: { provider: 'news', ...describeFeedFailure(result.reason) } });
        return { name, ok: false, error: sourceFailure(result.reason) };
      }
      const items = headlinesFrom(name, result.value);
      lists.push(items);
      return items.length ? { name, ok: true, headlines: items.length } : { name, ok: false, error: 'no headlines in the answer' };
    });
    const items = mergeHeadlines(lists);
    headlinesKept = items.length
      ? { at: now(), ok: true, payload: { ts: new Date(now()).toISOString(), fetched_at: now(), items, sources, note: NEWS_NOTE } }
      : { at: now(), ok: false, sources, detail: 'No headline source could be read from the cloud right now (' + sources.map((source) => source.name + ': ' + source.error).join('; ') + '). No substitute headlines are shown.' };
    return headlinesKept;
  }

  /* The rows of the calendar feed, or the reason they could not be read. The day asked for is applied per request. */
  async function loadCalendar(route) {
    if (calendarKept && now() - calendarKept.at < (calendarKept.ok && !calendarKept.retry ? CALENDAR_KEEP_MS : CALENDAR_RETRY_MS)) return calendarKept;
    const startedAt = now();
    try {
      const text = await providerText(CALENDAR_URL, 'application/json');
      let rows;
      try { rows = JSON.parse(text); } catch (_) { throw feedError('shape', 'calendar answer is not JSON'); }
      if (!Array.isArray(rows)) throw feedError('shape', 'calendar answer is not a list');
      calendarKept = calendarRead = { at: now(), readAt: now(), ok: true, rows, week: calendarWeek(rows) };
    } catch (e) {
      log('warn', 'provider_feed_failed', { route, requested: 1, failed: 1, duration_ms: Math.max(0, now() - startedAt), target: 'calendar', first: { provider: 'news', ...describeFeedFailure(e) } });
      /* The source did not answer. The copy read last is still the schedule for some hours: it is passed on with the
         time it was read, and the source is asked again after the retry time. Without such a copy the route says so. */
      calendarKept = calendarRead && now() - calendarRead.readAt < CALENDAR_LAST_GOOD_MS
        ? { ...calendarRead, at: now(), retry: true }
        : { at: now(), ok: false, detail: 'The calendar source could not be read from the cloud right now (' + CALENDAR_SOURCE + ': ' + sourceFailure(e) + '). No events are assumed.' };
    }
    return calendarKept;
  }

  /* Deriv counts back in time: without a start it answers with the candles of the last `count` candle
     widths, which are fewer than `count` when the market was closed in that time. `acrossClosures`
     asks for the newest `count` candles there are (see fetchCandlesByCode in src/derivhistory.js). */
  async function fetchCandlesByCode(code, granularity, count, acrossClosures = false, strict = true) {
    const key = 'c:' + code + ':' + granularity + ':' + count + (acrossClosures ? ':across' : '') + (strict ? ':strict' : '');
    const hit = cache.get(key);
    if (hit && now() - hit.at < refreshMsForSeconds(granularity)) return hit.value;
    const message = await derivRequest(acrossClosures
      ? { ticks_history: code, adjust_start_time: 1, count, end: 'latest', start: 1, style: 'candles', granularity, req_id: 1 }
      : { ticks_history: code, count, end: 'latest', style: 'candles', granularity, req_id: 1 }, 10000);
    const raw = message && (message.candles || message.history?.candles);
    // Every endpoint receives whole, ordered evidence; a corrupt row is never silently dropped.
    const candles = strict ? validatePublicCandles(raw) : normalizeCandles(raw);
    if (!candles.length) throw new Error('Deriv returned no usable candles');
    cache.set(key, { at: now(), value: candles });
    return candles;
  }

  async function fetchCandlesForSymbol(symbol, granularity, count) {
    const code = DERIV_CODE_MAP[symbol];
    if (!code || !CODE_RE.test(code)) throw new Error('No Deriv public candle symbol for ' + symbol);
    return fetchCandlesByCode(code, granularity, count, false, true);
  }

  /* The signal gates' 15-minute context (server/lib/gateddecision.js): the newest GATE_CONTEXT_CANDLES
     across market closures, so EMA 200 is there on a Monday morning too. A failure leaves it out and the
     gates fail closed (the reading becomes WAIT), it never fails the reading itself. */
  async function fetchGateContext(symbol) {
    const code = DERIV_CODE_MAP[symbol];
    if (!code || !CODE_RE.test(code)) return null;
    try { return await fetchCandlesByCode(code, GATE_CONTEXT_SEC, GATE_CONTEXT_CANDLES, true, true); }
    catch { return null; }
  }

  async function fetchTick(code) {
    const message = await derivRequest({ ticks: code, req_id: 1 }, 9000);
    const tick = message && message.tick;
    if (!tick || !Number.isFinite(Number(tick.quote))) throw new Error('Deriv returned no current quote');
    return { quote: Number(tick.quote), epoch: Number(tick.epoch) || null };
  }

  /* The daily series of an index and what its newest bar is: `{ candles, bar }`,
     kept for 15 minutes. `bar` is worked out when the series is read, not when
     it is served, so it always describes the candles it comes with. */
  async function fetchYahooIndex(symbol) {
    const cached = yahooCache.get(symbol);
    if (cached && now() - cached.at < 15 * 60 * 1000) return cached;
    const ticker = INDEX_YAHOO[symbol];
    if (!ticker) throw new Error('No approved public daily-data fallback for ' + symbol);
    const url = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(ticker) + '?interval=1d&range=1y';
    const res = await fetchImpl(url, { headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0 (compatible; aurum-indices)' }, signal: AbortSignal.timeout(9000) });
    if (!res.ok) throw new Error('Yahoo Finance HTTP ' + res.status);
    const json = await res.json();
    const candles = parseYahooChart(json);
    if (candles.length < 60) throw new Error('Yahoo Finance returned insufficient daily history');
    const entry = { at: now(), candles, bar: dailyBarInfo(json, candles, now()) };
    yahooCache.set(symbol, entry);
    return entry;
  }

  /* `failures`, when given, collects one entry per market that could not be
     read, so the route can write a single log line for the whole request. */
  async function scanOne(rawSymbol, failures = null) {
    const symbol = cleanSymbol(rawSymbol);
    if (!symbol) return null;
    try {
      if (INDEX_YAHOO[symbol]) {
        const { candles, bar } = await fetchYahooIndex(symbol);
        const sig = indexDailySignal(candles, { sma, rsi });
        if (!sig.ok) throw new Error('Insufficient daily history');
        const strategy = dailyIndexMaStrategy(candles, bar.final);
        const source = 'Yahoo Finance public daily data';
        return {
          symbol, price: sig.price, mtf_signal: 'DAILY_CONTEXT_ONLY', data_ok: true,
          maStrategy: strategy, maStrategyTimeframe: 'D1', maStrategies: { d1: strategy },
          signal: 'WAIT', context_signal: sig.context_signal, bias: sig.bias,
          analysis_status: sig.analysis_status, tradeable: false, votes: sig.votes,
          wait_reason: sig.wait_reason, wait_detail: sig.wait_detail,
          confidence: null, entry: null, stop_loss: null, tp1: null, tp2: null,
          tf: 'DAILY (index)', model: 'technical-daily', source, data_source: source,
          /* The day this reading speaks for: the newest daily bar it was computed
             from, and whether that bar was a close or still forming. `ts` is only
             the moment of this answer. */
          daily_bar_time: bar.time, daily_bar_final: bar.final, ts: now()
        };
      }
      const [m1, m5, h1, m15] = await Promise.all([
        fetchCandlesForSymbol(symbol, 60, 120),
        fetchCandlesForSymbol(symbol, 300, 120),
        fetchCandlesForSymbol(symbol, 3600, 120),
        fetchGateContext(symbol)
      ]);
      /* Finished candles only, as of the last 5-minute close: the same reading this browser makes (src/closedcandles.js). */
      const closed = closedCandleSets(m15 ? { m1, m5, h1, m15 } : { m1, m5, h1 });
      const det = runDeterministicAnalysis(symbol, closed.sets, { current: closed.current });
      const decision = localDecision(det);
      const wr = decision.signal === 'WAIT' ? waitReason(det, { maxAgeSec: 3 * 3600 + 300 }, decision) : null;
      const source = 'Deriv public candles';
      const latest = m1[m1.length - 1];
      return {
        symbol, price: det.analyses.m1?.currentPrice ?? null,
        mtf_signal: det.mtfSignal, data_ok: det.ok,
        maStrategy: det.maStrategy, maStrategyTimeframe: det.maStrategyTimeframe, maStrategies: det.maStrategies,
        signal: decision.signal, bias: decision.bias,
        votes: votesSummary(det.analyses), wait_reason: wr?.code || null, wait_detail: wr?.detail || null,
        confidence: decision.confidence,
        entry: decision.entry, stop_loss: decision.stop_loss, tp1: decision.tp1, tp2: decision.tp2,
        rrr: decision.rrr, atr_target_ratio: decision.atr_target_ratio, atr_unit: decision.atr_unit, rr_basis: decision.rr_basis,
        structural_stop: decision.structural_stop, structural_target: decision.structural_target, gates: decision.gates, diagnostics: signalDiagnostics(det, decision),
        tf: 'MTF 1m/5m/1h', model: 'technical',
        source, data_source: source, latest_candle_time: Number(latest?.time || 0), candle_close: closed.close, candle_current: closed.current, ts: now(),
        /* MARKET STRENGTH for every instrument the scan reads (same shared engine as the Gold monitor). */
        strength: marketStrength(closed.sets, { currentPresent: !!closed.current, nowSec: Math.floor(now() / 1000) })
      };
    } catch (e) {
      const source = 'unavailable';
      if (failures) failures.push({ symbol, provider: INDEX_YAHOO[symbol] ? 'yahoo' : 'deriv', ...describeFeedFailure(e) });
      return { symbol, error: 'FEED_ERROR', detail: String(e?.message || e).slice(0, 120), source, data_source: source };
    }
  }

  /* One structured line per request in which a provider failed: which
     markets, which provider, how it failed and how long the request took.
     Market symbols and error text only — never a header, a body, an address
     or anything that identifies the visitor. */
  function logFeedFailures(route, requested, failures, startedAt) {
    if (!failures.length) return;
    const kinds = {};
    for (const f of failures) kinds[f.provider + ':' + f.kind] = (kinds[f.provider + ':' + f.kind] || 0) + 1;
    const first = failures[0];
    log('warn', 'provider_feed_failed', {
      route, requested, failed: failures.length, duration_ms: Math.max(0, now() - startedAt), kinds,
      symbols: failures.map((f) => f.symbol).slice(0, 14),
      first: { symbol: first.symbol, provider: first.provider, kind: first.kind, message: first.message, elapsed_ms: first.elapsed_ms, close_code: first.close_code, provider_code: first.provider_code }
    });
  }

  /* The same line for the routes that read one thing from Deriv. */
  function logProviderFailure(route, error, startedAt, target = '') {
    log('warn', 'provider_feed_failed', { route, requested: 1, failed: 1, duration_ms: Math.max(0, now() - startedAt), target: String(target).slice(0, 32), first: { provider: 'deriv', ...describeFeedFailure(error) } });
  }

  async function runPool(items, limit, task) {
    const out = new Array(items.length);
    let next = 0;
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (true) {
        const index = next++;
        if (index >= items.length) return;
        out[index] = await task(items[index]);
      }
    });
    await Promise.all(workers);
    return out;
  }

  async function enforceRateLimit(env, request, bindingName, scope) {
    const limiter = env && env[bindingName];
    if (!limiter || typeof limiter.limit !== 'function') {
      /* Fail closed: a public, provider-backed route must never run unmetered. */
      log('error', 'rate_limiter_not_configured', { binding: bindingName, scope });
      return responseJson({ error: 'rate_limiter_not_configured', detail: 'The Cloudflare rate-limit binding is required for this public API.' }, 503);
    }
    const ip = request.headers.get('cf-connecting-ip') || 'local-dev';
    try {
      const result = await limiter.limit({ key: 'aurum:cloudflare-staging:' + scope + ':' + ip });
      return result && result.success ? null : responseJson(
        { error: 'rate_limited', detail: 'Too many requests; wait one minute and retry.' },
        429, { 'retry-after': String(RATE_LIMIT_PERIOD_SECONDS) }
      );
    } catch (e) {
      /* Fail closed as well, but record why — a broken limiter is an outage. */
      log('error', 'rate_limiter_unavailable', { binding: bindingName, scope, ...describeError(e) });
      return responseJson({ error: 'rate_limiter_unavailable', detail: 'Rate limiting is temporarily unavailable; retry shortly.' }, 503, { 'retry-after': '30' });
    }
  }

  /* Shared request-body handling for the POST routes: size, media type and
     JSON-shape problems become 413/415/400; anything unexpected is rethrown
     to the top-level handler so it is logged and answered with a 500. */
  async function readBody(request) {
    try {
      return { body: await readJsonObject(request, MAX_JSON_BODY_BYTES) };
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      return { rejected: responseJson(e.detail ? { error: e.code, detail: e.detail } : { error: e.code }, e.status, e.headers) };
    }
  }

  async function handleApi(request, env, url) {
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin) return responseJson({ error: 'cross_origin_not_allowed' }, 403);

    if (isBlockedApiPath(url.pathname) || /^\/api\/sniper\/loop\/(start|configure|target)\/?$/i.test(url.pathname) || /^\/api\/sniper\/intelligence\/(execute|reconcile|decisions\/[^/]+\/approve|models\/verify)\/?$/i.test(url.pathname)) {
      return responseJson({ error: 'broker_execution_routes_disabled', detail: 'This Cloudflare Worker is analysis-only; broker/account/order routes are not implemented.' }, 403);
    }

    /* Market Intelligence compatibility (Increment 2). The analytical service needs
       8 timeframes × up to 300–1000 provider candles per instrument, an SQLite store and
       a background scanner; an ephemeral Worker has a 50-subrequest cap, no durable
       database and no scheduled jobs. Only the static, unverified market registry is
       migrated; every other /api/intel/* route answers explicitly unsupported. */
    if (url.pathname === '/api/intel' || url.pathname.startsWith('/api/intel/')) {
      if (url.pathname !== '/api/intel/registry') {
        if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...COMMON_HEADERS, allow: 'GET' } });
        const limited = await enforceRateLimit(env, request, 'AURUM_MARKET_LIMITER', 'intel-unsupported');
        if (limited) return limited;
        return responseJson({
          error: 'unsupported_service',
          detail: 'This Market Intelligence analytical service is not available in the Cloudflare Worker (ephemeral runtime: no persistent store, no background jobs, provider candle limits). Use the PC local server.',
          supported: false, runtime: 'cloudflare-readonly', path: url.pathname, ...READ_ONLY_FLAGS
        }, 501);
      }
    }

    if (url.pathname === '/api/signals' || url.pathname === '/api/signals/status' || url.pathname === '/api/market' || url.pathname.startsWith('/api/market/')) {
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...COMMON_HEADERS, allow: 'GET' } });
      if (request.method !== 'GET' && request.method !== 'HEAD') return responseJson({ error: 'method_not_allowed', detail: 'Use GET for this route.' }, 405, { allow: 'GET' });
      const limited = await enforceRateLimit(env, request, PROVIDER_BACKED.has(url.pathname) ? 'AURUM_SIGNAL_LIMITER' : 'AURUM_MARKET_LIMITER', 'market-data');
      if (limited) return limited;
      const ctx = marketDataFor(env);
      try {
        const out = await routeMarketRequest(url.pathname, url.searchParams, { ...ctx, runtime: 'worker' });
        if (!out) return responseJson({ error: 'cloudflare_route_not_migrated' }, 501);
        return responseJson({ ...out.body, runtime: 'cloudflare-readonly', storage: 'isolate-memory' }, out.status);
      } catch (e) {
        log('error', 'market_data_failed', { path: url.pathname, ...describeError(e) });
        return responseJson({ error: 'market_data_unavailable', detail: 'Market data failed; sensitive details suppressed.', mode: 'ANALYSIS_ONLY', executionAvailable: false }, 500);
      }
    }

    /* Durable continuous scanning needs the local Node service (SQLite store,
       worker lease, timers); an ephemeral Worker has none of these. Answer
       explicitly instead of a bare 404 so hosted clients can show the honest
       unavailable state rather than claiming a scan happened. */
    if (url.pathname === '/api/sniper/signals' || url.pathname.startsWith('/api/sniper/signals/')) {
      return responseJson({ error: 'DURABLE_SCANNER_UNAVAILABLE', detail: 'CONTINUOUS SCANNER NOT AVAILABLE IN THIS ENVIRONMENT', supported: false, runtime: 'cloudflare-readonly', ...READ_ONLY_FLAGS, mode: 'SIGNALS_ONLY', executionEnabled: false }, 503);
    }

    const allowedMethods = API_ROUTES.get(url.pathname);
    if (!allowedMethods) return responseJson({ error: 'cloudflare_route_not_migrated' }, 501);
    const allow = allowHeader(allowedMethods);
    /* Same-origin OPTIONS only (a foreign Origin was refused above). No
       Access-Control-Allow-* header is ever sent, so cross-origin reads stay impossible. */
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...COMMON_HEADERS, allow } });
    /* HEAD is answered as GET with the body removed by the caller. */
    const method = request.method === 'HEAD' && allowedMethods.includes('GET') ? 'GET' : request.method;
    if (!allowedMethods.includes(method)) {
      return responseJson({ error: 'method_not_allowed', detail: 'Use ' + allowedMethods.join(' or ') + ' for this route.' }, 405, { allow });
    }

    if (url.pathname === '/api/release-policy' && method === 'GET') return responseJson(RELEASE_POLICY);
    if (url.pathname === '/api/sniper/intelligence/decisions' && method === 'GET') return responseJson({schema:'sniper-intelligence-decisions-v1',events:[],decisions:[],durable:false,note:'Cloudflare decisions are not persisted; use the PC-local server for the durable approval journal.'});
    if (url.pathname === '/api/sniper/intelligence/performance' && method === 'GET') return responseJson({schema:'sniper-intelligence-performance-v1',orders:0,partial:0,rejected:0,reconciliation:0,profitabilityClaim:false,note:'Hosted runtime has no execution history; use the PC-local journal for operational counts.'});
    if (url.pathname === '/api/sniper/intelligence/backtest' && method === 'POST') {const limited=await enforceRateLimit(env,request,'AURUM_SIGNAL_LIMITER','sniper-backtest');if(limited)return limited;const parsed=await readBody(request);if(parsed.rejected)return parsed.rejected;const body=parsed.body||{};if(!Array.isArray(body.candles)||body.candles.length>2000)return responseJson({error:'INVALID_CANDLE_ARRAY'},400);const r=backtestIntelligence(body);return responseJson(r,r.ok?200:400);}

    if (url.pathname === '/api/sniper/command/health' && method === 'GET') return responseJson({ok:true,mode:'ANALYSIS_ONLY',executionEnabled:false,simulation:'INDEPENDENT_PAPER',at:now()});
    if (url.pathname === '/api/sniper/command/validate' && method === 'POST') {
      const limited=await enforceRateLimit(env,request,'AURUM_SIGNAL_LIMITER','sniper-command');if(limited)return limited;
      const parsed=await readBody(request);if(parsed.rejected)return parsed.rejected;const body=parsed.body||{};
      const result=body.kind==='costs'?validateCommandCosts(body.costs):body.kind==='risk'?commandRisk(body.input):body.kind==='paper'?validateCommandPaper(body.input,now()):body.kind==='quote'?{ok:true,errors:[],value:commandQuote(body.quote,now())}:null;
      if(!result)return responseJson({ok:false,mode:'ANALYSIS_ONLY',errors:['Unknown validation kind.']},400);
      return responseJson(result.ok?{ok:true,mode:'ANALYSIS_ONLY',executionEnabled:false,value:result.value}:{ok:false,mode:'ANALYSIS_ONLY',errors:result.errors},result.ok?200:422);
    }
    if (url.pathname === '/api/sniper/intelligence/status' && method === 'GET') {let graph={schema:'sniper-signal-graph-v1',activeSources:0,activeRelationships:0,configuredSources:0,configuredRelationships:0,measured:true},monitor=null;if(env.SNIPER_MONITOR){try{const id=env.SNIPER_MONITOR.idFromName('sniper-intelligence'),stub=env.SNIPER_MONITOR.get(id),responses=await Promise.allSettled([stub.fetch(new Request(new URL('/graph',url.origin))),stub.fetch(new Request(new URL('/monitor',url.origin)))]);if(responses[0].status==='fulfilled'&&responses[0].value.ok)graph=await responses[0].value.json();if(responses[1].status==='fulfilled'&&responses[1].value.ok)monitor=await responses[1].value.json();}catch{graph={...graph,status:'UNAVAILABLE'};}}const at=now(),models=MODEL_ROLES.map(x=>({...x,configured:false,available:false,verified:false,reason:'HOSTED_MODELS_NOT_CONFIGURED',health:health('model-'+x.role,'CONFIGURATION_REQUIRED','HOSTED_MODELS_NOT_CONFIGURED',{at})}));const components={market:monitor?.fresh>0?health('market','HEALTHY',null,{at}):health('market','UNAVAILABLE','MARKET_DATA_UNAVAILABLE',{at}),structure:health('market-structure','UNAVAILABLE','INSUFFICIENT_CANDLES',{at}),modelA:models[0].health,modelB:models[1].health};return responseJson({schema:'sniper-intelligence-status-v1',runtime:'cloudflare-readonly',mode:'SIGNALS_ONLY',executionAvailable:false,agents:AGENTS,models,health:aggregateHealth('ai-brain',components,at),components,graph,monitor,monitorConfig:monitorConfig(env),sources:{orderBook:sourceHealth('order-book',null,{now:at}),funding:sourceHealth('funding',null,{now:at}),derivatives:sourceHealth('derivatives',null,{now:at})},notice:'SIGNALS_ONLY: hosted runtime is read-only; the monitor is a Durable Object, not a dashboard timer. No live broker adapter is installed.'});}
    if (url.pathname === '/api/sniper/intelligence/analyze' && method === 'POST') {
      const limited=await enforceRateLimit(env,request,'AURUM_SIGNAL_LIMITER','sniper-intelligence');if(limited)return limited;
      const parsed=await readBody(request);if(parsed.rejected)return parsed.rejected;const body=parsed.body||{};
      const symbol=typeof body.symbol==='string'?resolveSymbolInput(body.symbol)||candleSymbol(body.symbol):'',tf=typeof body.timeframe==='string'?body.timeframe.trim().toUpperCase():'M15';
      if(!validCandleSymbol(symbol)||!Object.hasOwn(TIMEFRAMES,tf))return responseJson({error:'INVALID_SYMBOL_OR_TIMEFRAME'},400);
      if(Object.hasOwn(body,'candles')&&(!Array.isArray(body.candles)||body.candles.length>2000))return responseJson({error:'INVALID_CANDLE_ARRAY'},400);
      const code=DERIV_CODE_MAP[symbol],higher=({M1:'M5',M5:'M15',M15:'H1',M30:'H4',H1:'H4',H2:'H4',H4:'D1',D1:'D1'})[tf]||'H1';
      let candles=Array.isArray(body.candles)?body.candles:[],htf=body.higherTimeframe||null,source=Array.isArray(body.candles)?'unverified supplied candles':'Deriv public candles',verified=false,fetchedAt=null;
      if(!Array.isArray(body.candles)&&code){try{candles=await fetchCandlesByCode(code,TIMEFRAMES[tf],160,true,true);verified=Array.isArray(candles)&&candles.length>0;fetchedAt=now();}catch{candles=[];}if(!htf&&higher!==tf){try{htf=await fetchCandlesByCode(code,TIMEFRAMES[higher],160,true,true);}catch{htf=null;}}}
      const at=now(),normalized=normalizeIntelligenceCandles(candles,{symbol,timeframe:tf,granularitySec:TIMEFRAMES[tf],now:at,source,verified,volumeUnavailable:source.toLowerCase().includes('deriv public'),fetchedAt});const fresh=normalized.dataTimestamp!==null&&at-normalized.dataTimestamp<=300000;const {candles:closed,...marketSummary}=normalized;const reason=normalized.rejected||(!closed.length?'NO_CLOSED_CANDLE':closed.length<30?'INSUFFICIENT_CANDLES':!verified?'MARKET_DATA_UNVERIFIED':!fresh?'MARKET_DATA_STALE':null);const market={...marketSummary,closedCount:closed.length,symbol,timeframe:tf,freshness:!normalized.dataTimestamp?'UNAVAILABLE':fresh?'FRESH':'STALE',health:health('market',reason?reason==='MARKET_DATA_STALE'?'STALE':reason==='MARKET_DATA_UNVERIFIED'?'DEGRADED':normalized.rejected&&normalized.rejected!=='NO_CANDLES'?'INVALID_DATA':'UNAVAILABLE':'HEALTHY',reason,{at,provider:source,instrument:symbol,dataTimestamp:normalized.dataTimestamp,lastSuccessAt:normalized.lastSuccessfulAt})};
      const hostedModels={call:async role=>({role,status:'UNAVAILABLE',reason:'HOSTED_MODELS_NOT_CONFIGURED',health:health('model-'+role,'CONFIGURATION_REQUIRED','HOSTED_MODELS_NOT_CONFIGURED',{at})})};
      const input={symbol,timeframe:tf,granularitySec:TIMEFRAMES[tf],candles,higherTimeframe:htf,source,verified,volumeUnavailable:source.toLowerCase().includes('deriv public'),fetchedAt,marketEvidence:market,now:at,stopped:false,category:INSTRUMENT_MAP[symbol]?.c||body.category||null,config:body.config||{},book:null,derivatives:null,news:null,scout:null};
      const result=await evaluateWorkflow({input,models:hostedModels,now,policy:{mode:'manual'}});if(!result.proposal&&result.reason==='NO_CONFIRMED_PROPOSAL'&&closed.length&&verified)result.reason='HOSTED_MODELS_NOT_CONFIGURED';if(!closed.length&&result.reason==='NO_CONFIRMED_PROPOSAL')result.reason=reason||'MARKET_DATA_UNAVAILABLE';result.schema='sniper-intelligence-decision-v1';result.runtime='cloudflare-readonly';result.mode='SIGNALS_ONLY';result.market=market;result.dataVerified=verified&&fresh&&!normalized.rejected&&result.agents?.['market-structure']?.status==='AVAILABLE';result.sources={orderBook:sourceHealth('order-book',null,{now:at,instrument:symbol}),funding:sourceHealth('funding',null,{now:at,instrument:symbol}),derivatives:sourceHealth('derivatives',null,{now:at,instrument:symbol})};if(!result.proposal){result.models={A:{role:'A',status:'UNAVAILABLE',reason:'HOSTED_MODELS_NOT_CONFIGURED',health:health('model-A','CONFIGURATION_REQUIRED','HOSTED_MODELS_NOT_CONFIGURED',{at})},B:{role:'B',status:'UNAVAILABLE',reason:'HOSTED_MODELS_NOT_CONFIGURED',health:health('model-B','CONFIGURATION_REQUIRED','HOSTED_MODELS_NOT_CONFIGURED',{at})}};}result.health=aggregateHealth('ai-brain',{market:market.health,structure:result.agents?.['market-structure']?.status==='AVAILABLE'?health('market-structure','HEALTHY',null,{at}):health('market-structure','UNAVAILABLE','INSUFFICIENT_CANDLES',{at}),modelA:result.models.A.health,modelB:result.models.B.health},at);return responseJson(result);
    }
    if ((url.pathname === '/api/sniper/intelligence/monitor' || url.pathname === '/api/sniper/intelligence/graph') && method === 'GET') {
      if (!env.SNIPER_MONITOR) return responseJson({schema:'sniper-monitor-v1',status:'UNAVAILABLE',rows:[],note:'Cloudflare Durable Object binding is not configured.'},503);
      const id=env.SNIPER_MONITOR.idFromName('sniper-intelligence');const stub=env.SNIPER_MONITOR.get(id);
      return stub.fetch(new Request(new URL(url.pathname.endsWith('/graph')?'/graph':'/monitor',url.origin),{method:'GET'}));
    }
    if (url.pathname === '/api/intel/registry' && method === 'GET') {
      const limited = await enforceRateLimit(env, request, 'AURUM_MARKET_LIMITER', 'intel-registry');
      if (limited) return limited;
      const declared = Number(request.headers.get('content-length') || 0);
      if (declared > MAX_JSON_BODY_BYTES) return responseJson({ error: 'payload_too_large', detail: 'Request exceeds the size limit.', ...READ_ONLY_FLAGS }, 413);
      const cat = url.searchParams.get('category');
      if (cat && !CATEGORIES.includes(cat)) return responseJson({ error: 'category_invalid', detail: 'Category must be one of ' + CATEGORIES.join(', ') + '.', ...READ_ONLY_FLAGS }, 400);
      const av = url.searchParams.get('available');
      if (av !== null && av !== 'true' && av !== 'false') return responseJson({ error: 'available_invalid', detail: 'available must be true or false.', ...READ_ONLY_FLAGS }, 400);
      const reg = buildRegistry({ activeSymbols: null, activeSymbolsError: null, nowMs: now() });
      let instruments = reg.instruments;
      if (cat) instruments = instruments.filter((i) => i.category === cat);
      if (av !== null) instruments = instruments.filter((i) => i.available === (av === 'true'));
      return responseJson({
        ...reg,
        workers: {
          supported: true, mode: 'static-unverified', database: false, backgroundScan: false,
          providerStatus: 'ACTIVE_SYMBOLS_UNAVAILABLE',
          note: 'Static instrument catalogue only: provider listing is UNVERIFIED in this ephemeral Worker; no live candles, no SQLite history, no background scan.'
        },
        instruments
      });
    }

    if (url.pathname === '/api/platform/status' && method === 'GET') {
      let release=null;
      try{if(env.ASSETS?.fetch){const response=await env.ASSETS.fetch(new Request(new URL('/build.json',url)));if(response.ok)release=await response.json();}}catch{/* Missing metadata is not a verified deployment. */}
      return responseJson(platformStatus({runtime:'cloudflare-readonly',release,deploymentSha:deploymentSha(env),entryPolicy:ENTRY_POLICY,now:now()}));
    }

    if (url.pathname === '/api/health' && method === 'GET') {
      let release=projectBuildIdentity(null);
      try{if(env.ASSETS?.fetch){const r=await env.ASSETS.fetch(new Request(new URL('/build.json',url)));if(r.ok)release=projectBuildIdentity(await r.json());}}catch{/* A missing manifest is UNKNOWN, not an inferred release. */}
      return responseJson({
        ok: true, release_policy: RELEASE_POLICY, runtime: 'cloudflare-readonly', build: 'read-only-signal-adapter-v1',
        release, deploymentSha:deploymentSha(env),
        engines: { claude: false, chatgpt: false, perplexity: false },
        default_model: 'technical', live_feed: 'deriv-public-websocket',
        symbols: Object.keys(DERIV_CODE_MAP).filter((s) => DERIV_CODE_MAP[s]).length,
        budget: { cap: 0, spent: 0 }, available_now: [],
        data_sources: ['Deriv public candles', 'Yahoo Finance public daily data'],
        exness: 'PC-local only; no Exness data is sent to Cloudflare', execution: false
      });
    }

    if (url.pathname === '/api/signals/usage' && method === 'GET') {
      return responseJson({ cost: 0, cap: 0, day: new Date(now()).toISOString().slice(0, 10), mode: 'technical-only' });
    }
    if (url.pathname === '/api/signals/history' && method === 'GET') {
      if (url.searchParams.get('source') !== 'canonical') return responseJson({ signals: [] });
      const lim = Number(url.searchParams.get('limit') || 50);
      if (!Number.isInteger(lim) || lim < 1 || lim > 500) return responseJson({ error: 'invalid_limit' }, 400);
      return responseJson({ source: 'canonical', storage: 'isolate-memory', signals: marketDataFor(env).signals.history({ limit: lim }), mode: 'ANALYSIS_ONLY', executionAvailable: false });
    }

    if (url.pathname === '/api/signals/scan' && method === 'POST') {
      const limited = await enforceRateLimit(env, request, 'AURUM_SIGNAL_LIMITER', 'signals-scan');
      if (limited) return limited;
      const { body, rejected } = await readBody(request);
      if (rejected) return rejected;
      /* SCAN_MAX_SYMBOLS × 4 candle requests (M1, M5, H1 and the 15m gate context) stays inside the
         Workers limit of 50 subrequests per invocation. */
      const requested = Array.isArray(body.symbols) ? body.symbols.slice(0, SCAN_MAX_SYMBOLS) : [];
      const symbols = [...new Set(requested.map((x) => cleanSymbol(x)).filter(Boolean))];
      if (!symbols.length) return responseJson({ error: 'symbols_required', detail: 'Provide one or more supported AURUM market symbols.' }, 400);
      const startedAt = now();
      const failures = [];
      const results = await runPool(symbols, 4, (symbol) => scanOne(symbol, failures));
      logFeedFailures(url.pathname, symbols.length, failures, startedAt);
      return responseJson({ results: results.filter(Boolean), feed: 'deriv-public', analysis_only: true, ts: now() });
    }

    if (url.pathname === '/api/signals/analyze' && method === 'POST') {
      const limited = await enforceRateLimit(env, request, 'AURUM_SIGNAL_LIMITER', 'signals-analyze');
      if (limited) return limited;
      const { body, rejected } = await readBody(request);
      if (rejected) return rejected;
      const symbol = cleanSymbol(body.symbol);
      if (!symbol) return responseJson({ error: 'invalid_symbol' }, 400);
      if (body.candleSets != null || body.dataSource === 'Exness MT5 local candles') {
        return responseJson({ error: 'exness_local_only', detail: 'Exness candles are not accepted by the Cloudflare API. Analyze them in the local browser/PC app.' }, 403);
      }
      const startedAt = now();
      if (INDEX_YAHOO[symbol]) {
        const failures = [];
        const result = await scanOne(symbol, failures);
        logFeedFailures(url.pathname, 1, failures, startedAt);
        return result?.error ? providerError(result.detail) : responseJson({ ...result, timeframe: 'DAILY', news: { available: false, reason: 'technical_only' }, meta: { mode: 'technical', reason: 'cloudflare_readonly', engines: [], spent: 0, cap: 0, cached: false, at: new Date(now()).toISOString() } });
      }
      try {
        const [m1, m5, h1, m15] = await Promise.all([
          fetchCandlesForSymbol(symbol, 60, 120),
          fetchCandlesForSymbol(symbol, 300, 120),
          fetchCandlesForSymbol(symbol, 3600, 120),
          fetchGateContext(symbol)
        ]);
        const closed = closedCandleSets(m15 ? { m1, m5, h1, m15 } : { m1, m5, h1 });
        const det = runDeterministicAnalysis(symbol, closed.sets, { current: closed.current });
        const decision = localDecision(det);
        const wr = decision.signal === 'WAIT' ? waitReason(det, { maxAgeSec: 3 * 3600 + 300 }, decision) : null;
        const latest = m1[m1.length - 1];
        const source = 'Deriv public candles';
        return responseJson({
          ...decision, symbol, timeframe: 'MTF', price: det.analyses.m1?.currentPrice ?? null,
          mtf_signal: det.mtfSignal, votes: votesSummary(det.analyses),
          maStrategy: det.maStrategy, maStrategyTimeframe: det.maStrategyTimeframe, maStrategies: det.maStrategies,
          wait_reason: wr?.code || null, wait_detail: wr?.detail || null,
          data_ok: det.ok, diagnostics: signalDiagnostics(det, decision), sentiment_score: 50, sentiment_source: 'derived',
          news: { available: false, reason: 'technical_only' }, data_source: source,
          latest_candle_time: Number(latest?.time || 0),
          candle_close: closed.close,
          candle_current: closed.current,
          /* MARKET STRENGTH for every symbol analysed here (shared engine: server/lib/strength.js). */
          strength: marketStrength(closed.sets, { currentPresent: !!closed.current, nowSec: Math.floor(now() / 1000) }),
          meta: { mode: 'technical', reason: 'cloudflare_readonly', engines: [], spent: 0, cap: 0, cached: false, at: new Date(now()).toISOString() }
        });
      } catch (e) {
        logProviderFailure(url.pathname, e, startedAt, symbol);
        return providerError(e?.message || e);
      }
    }

    if (url.pathname === '/api/markets/deriv' && method === 'GET') {
      const limited = await enforceRateLimit(env, request, 'AURUM_MARKET_LIMITER', 'markets-catalog');
      if (limited) return limited;
      const startedAt = now();
      try { return responseJson({ markets: await fetchActiveSymbols(), source: 'Deriv public active_symbols', data_status: 'live_catalogue', ts: now() }); }
      catch (e) {
        logProviderFailure(url.pathname, e, startedAt, 'active_symbols');
        return responseJson({ error: 'deriv_catalog_unavailable', detail: String(e?.message || e).slice(0, 120) }, 502);
      }
    }

    if (url.pathname === '/api/news/feed' && method === 'GET') {
      const limited = await enforceRateLimit(env, request, 'AURUM_MARKET_LIMITER', 'news-feed');
      if (limited) return limited;
      const kept = await loadHeadlines(url.pathname);
      return kept.ok ? responseJson(kept.payload) : responseJson({ error: 'news_unavailable', detail: kept.detail, sources: kept.sources }, 502);
    }

    if (url.pathname.startsWith('/api/news/intel/') && method === 'GET') {
      const limited = await enforceRateLimit(env, request, 'AURUM_MARKET_LIMITER', 'news-intel');
      if (limited) return limited;
      const svc = newsIntelFor(env);
      const out = url.pathname === '/api/news/intel/calendar' ? await svc.calendar({ from: url.searchParams.get('from') || '', to: url.searchParams.get('to') || '' })
        : url.pathname === '/api/news/intel/feed' ? await svc.feed()
        : url.pathname === '/api/news/intel/central-banks' ? await svc.centralBanks()
        : svc.health();
      return responseJson(out.body, out.status);
    }

    if (url.pathname === '/api/news/calendar' && method === 'GET') {
      const limited = await enforceRateLimit(env, request, 'AURUM_MARKET_LIMITER', 'news-calendar');
      if (limited) return limited;
      const kept = await loadCalendar(url.pathname);
      if (!kept.ok) return responseJson({ error: 'calendar_unavailable', detail: kept.detail }, 502);
      const today = new Date(now());
      /* `day` and `events` are the UTC day of the request, as the PC server sends them; `week` is every entry of the feed with its moment. */
      return responseJson({ ts: today.toISOString(), fetched_at: kept.readAt, day: today.toISOString().slice(0, 10), source: CALENDAR_SOURCE, events: parseFfCalendar(kept.rows, today), week: kept.week });
    }

    if ((url.pathname === '/api/markets/deriv/candles' || url.pathname === '/api/markets/deriv/tick' || url.pathname === '/api/history/candles') && method === 'POST') {
      const limited = await enforceRateLimit(env, request, 'AURUM_MARKET_LIMITER', url.pathname === '/api/history/candles' ? 'history-candles' : 'markets-data');
      if (limited) return limited;
      const { body, rejected } = await readBody(request);
      if (rejected) return rejected;
      const startedAt = now();
      if (url.pathname === '/api/history/candles') {
        /* Oil futures (USOIL/UKOIL) are not in the browser INSTRUMENTS map, so cleanSymbol alone
           would reject them before the Yahoo-daily branch below can serve them. */
        const rawSymbol = String(body.sym || '').toUpperCase().trim();
        const symbol = cleanSymbol(body.sym) || (Object.hasOwn(INDEX_YAHOO, rawSymbol) ? rawSymbol : '');
        const granularity = Number(body.granularity);
        const count = Math.max(50, Math.min(2000, Number(body.count) || 400));
        if (symbol && !DERIV_CODE_MAP[symbol] && INDEX_YAHOO[symbol]) {
          /* Stock indices: Yahoo Finance DAILY bars only (same source and cache as the index scan), labelled;
             intraday is refused with an explicit reason. Same contract as the PC server. */
          if (![60, 180, 300, 900, 1800, 3600, 7200, 14400, 86400].includes(granularity)) return responseJson({ error: 'bad_granularity' }, 400);
          if (granularity !== 86400) return responseJson({ error: 'intraday_unavailable', detail: symbol + ' has no intraday candles from the free public sources this app uses; only D1 (Yahoo Finance daily) is available.' }, 422);
          try {
            const entry = await fetchYahooIndex(symbol);
            const daily = dailyHistoryCandles(entry.candles, count);
            return responseJson({ source: 'yahoo-public-daily', instrument: symbol, granularity: 86400, count: daily.length, fetched_at: new Date(entry.at).toISOString(), candles: daily });
          } catch (e) {
            logProviderFailure(url.pathname, e, startedAt, symbol);
            return providerError(e?.message || e);
          }
        }
        if (!symbol || !DERIV_CODE_MAP[symbol]) return responseJson({ error: 'unknown_symbol' }, 400);
        if (![60, 180, 300, 900, 1800, 3600, 7200, 14400, 86400].includes(granularity)) return responseJson({ error: 'bad_granularity' }, 400);
        try {
          const candles = freshCandles(await fetchCandlesByCode(DERIV_CODE_MAP[symbol], granularity, count, body.across_closures === true), 30);
          return responseJson({ source: 'deriv-public', instrument: symbol, granularity, count: candles.length, fetched_at: new Date(now()).toISOString(), candles });
        } catch (e) {
          logProviderFailure(url.pathname, e, startedAt, symbol);
          return providerError(e?.message || e);
        }
      }
      const code = cleanCode(body.code);
      if (!code) return responseJson({ error: 'invalid_market_code' }, 400);
      try {
        const markets = await fetchActiveSymbols();
        const market = markets.find((m) => m.code === code);
        if (!market) return responseJson({ error: 'market_not_active_on_deriv' }, 404);
        if (url.pathname.endsWith('/tick')) {
          const tick = await fetchTick(code);
          return responseJson({ code, name: market.name, quote: tick.quote, epoch: tick.epoch, source: 'Deriv public tick', data_status: 'live', ts: now() });
        }
        const granularity = Number(body.granularity);
        if (!GRANULARITIES.has(granularity)) return responseJson({ error: 'invalid_granularity', allowed: [...GRANULARITIES] }, 400);
        const count = Math.max(50, Math.min(300, Number(body.count) || 120));
        const candles = freshCandles(await fetchCandlesByCode(code, granularity, count), 50);
        return responseJson({ code, name: market.name, market: market.market, candles, source: 'Deriv public candles', data_status: 'live', ts: now() });
      } catch (e) {
        logProviderFailure(url.pathname, e, startedAt, code);
        return responseJson({ error: url.pathname.endsWith('/tick') ? 'deriv_market_tick_unavailable' : 'deriv_market_history_unavailable', detail: String(e?.message || e).slice(0, 120) }, 502);
      }
    }

    /* Unreachable while API_ROUTES and the handlers above stay in step; kept
       so a route added to the table without a handler fails loudly, not open. */
    return responseJson({ error: 'cloudflare_route_not_migrated' }, 501);
  }

  /* Non-API requests. Files that exist in dist/ are served by Cloudflare's
     asset layer before this Worker runs, so a request arriving here matched
     no static file: plain app paths such as /app get the single-page shell,
     everything else gets a real 404 instead of a 200 HTML page. */
  /* /build.json runs through the Worker (wrangler.jsonc run_worker_first) so
     the static manifest of this deployment can carry runtime metadata the
     build cannot know (deployed commit when the platform provides it). */
  async function serveBuildInfo(request, env, url) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return responseText('Method not allowed', 405, { allow: 'GET, HEAD' });
    }
    const assets = env.ASSETS;
    if (!assets || typeof assets.fetch !== 'function') {
      return responseJson({ error: 'assets_unavailable' }, 503);
    }
    const res = await assets.fetch(new Request(new URL('/build.json', url)));
    if (!res.ok) {
      return responseJson({ error: 'build_manifest_missing', detail: 'build.json is not in this deployment. Run npm run build and redeploy.' }, 404);
    }
    let info = {};
    try { info = await res.json(); } catch { return responseJson({ error: 'build_manifest_unreadable' }, 500); }
    info.service = 'cloudflare-staging';
    info.environment = 'staging';
    info.deploymentSha = deploymentSha(env);
    const sha = (typeof env.CF_PAGES_COMMIT_SHA === 'string' && env.CF_PAGES_COMMIT_SHA) || null;
    if (!info.git && sha) info.git = String(sha).slice(0, 12).toLowerCase();
    return new Response(JSON.stringify(info) + '\n', {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
    });
  }

  async function serveApp(request, env, url) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return responseText('Method not allowed', 405, { allow: 'GET, HEAD' });
    }
    const assets = env.ASSETS;
    if (!assets || typeof assets.fetch !== 'function') {
      log('error', 'assets_binding_missing', { path: url.pathname });
      return responseJson({ error: 'assets_unavailable', detail: 'The static asset binding is not configured for this deployment.' }, 503);
    }
    if (!isAppShellPath(url.pathname)) return responseText('Not found', 404);
    const shell = await assets.fetch(new Request(new URL('/', url), { method: request.method, headers: request.headers }));
    /* 2xx covers a full (200) or partial (206, Range request) page; 304 is a
       cache revalidation. Anything else means the build has no index.html. */
    if (shell.status === 304) return shell;
    if (shell.ok) {
      if (shell.headers.get('cache-control')) return shell;
      const headers = new Headers(shell.headers);
      headers.set('cache-control', 'no-cache, must-revalidate');
      return new Response(shell.body, { status: shell.status, statusText: shell.statusText, headers });
    }
    log('error', 'app_shell_unavailable', { path: url.pathname, status: shell.status });
    return responseJson({ error: 'app_shell_unavailable', detail: 'The app shell is missing from this deployment. Rebuild the UI assets and redeploy.' }, 503);
  }

  async function serveFresh(request, env, url) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return responseText('Method not allowed', 405, { allow: 'GET, HEAD' });
    }
    let targetId = 'latest';
    try {
      if (env.ASSETS && typeof env.ASSETS.fetch === 'function') {
        const bRes = await env.ASSETS.fetch(new Request(new URL('/build.json', url)));
        if (bRes.ok) {
          const b = await bRes.json();
          if (b && typeof b.id === 'string' && /^[a-z0-9_-]{4,32}$/i.test(b.id)) targetId = b.id;
        }
      }
    } catch {}
    const html = "<!doctype html><meta charset='utf-8'><title>Refreshing workspace...</title>"
      + "<body style='background:#080c14;color:#e6edf7;font:14px system-ui,sans-serif;padding:24px'>"
      + "<p id='msg'>Clearing stale browser/Service Worker cache and loading Build " + targetId + "...</p>"
      + "<script>(async()=>{"
      + "try{if('serviceWorker' in navigator){const regs=await navigator.serviceWorker.getRegistrations();"
      + "await Promise.all(regs.map(r=>r.unregister()));}}catch(e){}"
      + "try{if('caches' in window){const ks=await caches.keys();"
      + "await Promise.all(ks.map(k=>caches.delete(k)));}}catch(e){}"
      + "try{await fetch('/app',{cache:'reload'});}catch(e){}"
      + "location.replace('/app');"
      + "})();</script></body>";
    return new Response(request.method === 'HEAD' ? null : html, {
      status: 200,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store, no-cache, must-revalidate',
        'clear-site-data': '"cache"',
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
        'referrer-policy': 'strict-origin-when-cross-origin',
        'strict-transport-security': 'max-age=31536000',
        'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self'; object-src 'none'"
      }
    });
  }

  return {
    async scheduled(_controller,env){if(!env?.SNIPER_MONITOR)return;const id=env.SNIPER_MONITOR.idFromName('sniper-intelligence');const stub=env.SNIPER_MONITOR.get(id);await stub.fetch(new Request('https://sniper-monitor.internal/wake',{method:'POST'}));},
    async fetch(request, env, ctx) {
      const bindings = env || {};
      let path = '';
      try {
        const url = new URL(request.url);
        path = url.pathname;
        if (path === '/api' || path.startsWith('/api/')) {
          const response = await handleApi(request, bindings, url);
          return request.method === 'HEAD' ? withoutBody(response) : response;
        }
        if (path === '/build.json') {
          const response = await serveBuildInfo(request, bindings, url);
          return request.method === 'HEAD' ? withoutBody(response) : response;
        }
        if (path === '/fresh' || path === '/fresh/') {
          return await serveFresh(request, bindings, url);
        }
        return await serveApp(request, bindings, url);
      } catch (e) {
        /* Last line of defence: never leak a stack trace or a platform error
           page, and never fail silently. Only the method, path and a short
           error description are logged — no headers, query string or body. */
        log('error', 'unhandled_exception', { method: request.method, path, ...describeError(e) });
        return responseJson({ error: 'internal_error', detail: 'Unexpected server error. Retry shortly.' }, 500);
      }
    }
  };
}

const worker = createReadOnlyWorker();
export default worker;
export { createReadOnlyWorker, SniperMonitor };
