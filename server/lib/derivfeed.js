import {assertDerivPublicRequest} from './publicdatascope.js';
/* ================================================================
 * AURUM — Deriv live feed (server side)
 * TWO endpoints, on purpose:
 *   - PUBLIC feed (no keys): wss://api.derivws.com/trading/v1/options/ws/public
 *     live ticks + candles + active symbols.
 *     NOTE: this socket does NOT accept authorize/account methods —
 *     "no recognized method in request" — verified empirically.
 *   - SPEC endpoint (account calls): wss://ws.derivws.com/websockets/v3?app_id=…
 *     authorize / proposal / buy / sell / proposal_open_contract.
 *     Used only for user-token trading flows (tradederiv.js).
 * ================================================================ */

import WebSocket from 'ws';
import { validatePublicCandles } from './candlevalidation.js';
import { DERIV_CODE_MAP, isDerivSupported, resolveSymbolInput } from './symbols.js';
import { refreshMsForSeconds } from './marketdata/timeframes.js';
import { PUBLIC_WS_URL, createPublicSocketClient } from './derivsocket.js';

export { PUBLIC_WS_URL };
export const DERIV_PUBLIC_URL = PUBLIC_WS_URL;

/** internal symbol -> Deriv code (single source: lib/symbols.js) */
export const DERIV_SYMBOLS = DERIV_CODE_MAP;

/** One-shot request over a short-lived socket. */
export function derivRequest(payload, timeoutMs = 8000, wsUrl = DERIV_PUBLIC_URL, {WebSocketImpl=WebSocket} = {}) {
  return new Promise((resolve, reject) => {
    assertDerivPublicRequest(payload);
    if (wsUrl !== DERIV_PUBLIC_URL) throw new Error('PUBLIC_ENDPOINT_REQUIRED');
    const ws = new WebSocketImpl(wsUrl);
    let settled = false;
    const done = (fn, v) => { if (settled) return; settled = true; clearTimeout(t); try { ws.close(); } catch (e) {} fn(v); };
    const t = setTimeout(() => done(reject, new Error('deriv timeout')), timeoutMs);
    ws.on('open', () => ws.send(JSON.stringify(payload)));
    ws.on('message', (raw) => {
      let m;
      try { m = JSON.parse(raw); } catch (e) { return; }
      if (m.error && m.echo_req) {
        const code = m.error.code ? ' [' + m.error.code + ']' : '';
        return done(reject, new Error(String(m.error.message || 'deriv error') + code));
      }
      if (m.ping === 'pong' && payload.ping) return done(resolve, m);
      if (m.msg_type === 'candles' || m.candles) return done(resolve, m.candles);
      if (m.tick && !payload.subscribe) return done(resolve, m.tick);
      for (const k of ['active_symbols']) {
        if (m[k] !== undefined && m[k] !== null) return done(resolve, m);
      }
    });
    ws.on('error', (e) => done(reject, e));
    ws.on('close', () => done(reject, new Error('DERIV_PUBLIC_DISCONNECTED')));
  });
}

/* ----------------------------------------------------------------
 * The candle layer's transport: ONE public socket, reused (lib/derivsocket.js).
 *
 * A scan asks for four series per market, so one handshake per series made a
 * 14-market scan 56 TLS + WebSocket handshakes against a public endpoint that
 * rate-limits by connection and by minute. The browser client
 * (src/derivhistory.js) has always kept one socket for exactly this reason; the
 * server did not. The socket is opened on first use, and `derivRequest` (one
 * short-lived socket) remains the fallback whenever the shared socket cannot be
 * used, so a single question never depends on it.
 * ---------------------------------------------------------------- */
const sharedPublicSocket = createPublicSocketClient({ WebSocketImpl: WebSocket });

/** The transport policy, with its two transports injected so it can be tested without a network. */
export function createPublicFeedRequest({ socket, oneShot = derivRequest, now = () => Date.now(), fallbackMs = 15000 } = {}) {
  let fallbackUntil = 0;
  return async function publicFeedRequest(payload, timeoutMs = 8000) {
    assertDerivPublicRequest(payload);
    if (now() < fallbackUntil) return oneShot(payload, timeoutMs);
    try {
      return await socket.request(payload, timeoutMs);
    } catch (e) {
      const code = e && e.code;
      /* Only "the socket itself is unusable" falls back. A provider answer
         (rate limit, empty history, timeout on a live socket) is reported as it is. */
      if (code === 'connect' || code === 'no-websocket') {
        fallbackUntil = now() + fallbackMs;
        return oneShot(payload, timeoutMs);
      }
      throw e;
    }
  };
}

/** Default transport for the candle layer: one shared socket, one-shot socket as fallback. */
export const publicFeedRequest = createPublicFeedRequest({ socket: sharedPublicSocket });

export const publicSocketStats = () => sharedPublicSocket.stats();
export const closePublicSocket = () => sharedPublicSocket.close();

let activeSymbolsCache = { at: 0, rows: null };
export async function fetchTickByCode(code, { requestImpl = derivRequest } = {}) {
  const dsym = String(code || '');
  if (!/^[A-Za-z0-9_]{2,32}$/.test(dsym)) throw new Error('invalid Deriv market code');
  const tick = await requestImpl({ ticks: dsym, req_id: 1 }, 8000);
  if (!tick || !Number.isFinite(Number(tick.quote)) || Number(tick.quote) <= 0
    || !Number.isSafeInteger(Number(tick.epoch)) || Number(tick.epoch) * 1000 > Date.now() + 1000
    || Date.now() - Number(tick.epoch) * 1000 > 15000 || tick.symbol && tick.symbol !== dsym) throw new Error('Deriv returned no current tick for ' + dsym);
  return { code: dsym, quote: Number(tick.quote), epoch: Number(tick.epoch) || null };
}

export async function fetchActiveSymbols({ force = false, requestImpl = derivRequest } = {}) {
  if (!force && activeSymbolsCache.rows && Date.now() - activeSymbolsCache.at < 5 * 60 * 1000) return activeSymbolsCache.rows;
  const response = await requestImpl({ active_symbols: 'brief', req_id: 1 }, 10000);
  const raw = response && response.active_symbols;
  if (!Array.isArray(raw)) throw new Error('Deriv returned no active-symbol list');
  const rows = raw.map((s) => ({
    code: String(s.underlying_symbol || s.symbol || ''),
    name: String(s.underlying_symbol_name || s.display_name || s.underlying_symbol || s.symbol || ''),
    market: String(s.market || ''),
    submarket: String(s.submarket || ''),
    subgroup: String(s.subgroup || ''),
    symbolType: String(s.underlying_symbol_type || ''),
    pipSize: Number.isFinite(Number(s.pip_size)) ? Number(s.pip_size) : null,
    open: s.exchange_is_open === 1,
    suspended: s.is_trading_suspended === 1,
  })).filter((s) => /^[A-Za-z0-9_]{2,32}$/.test(s.code) && s.name);
  activeSymbolsCache = { at: Date.now(), rows };
  return rows;
}

/* ----------------------------------------------------------------
 * Candle data layer: TTL cache + in-flight dedup + concurrency cap.
 * ---------------------------------------------------------------- */
/* Canonical refresh cadence (server/lib/marketdata/timeframes.js): one upstream
   fetch per interval per series, however many callers share the cache. */
export function ttlFor(granularity) { return refreshMsForSeconds(granularity); }

export function createCandleFetcher({ requestImpl = publicFeedRequest, maxActive = 4, maxQueued = 64, maxCacheEntries = 160, ttlOverrideMs = null } = {}) {
  const cache = new Map();
  const inFlight = new Map();
  const activeLimit = Number.isInteger(maxActive) && maxActive > 0 ? maxActive : 4;
  const queueLimit = Number.isInteger(maxQueued) && maxQueued >= 0 ? maxQueued : 64;
  const cacheLimit = Number.isInteger(maxCacheEntries) && maxCacheEntries > 0 ? maxCacheEntries : 160;
  let active = 0;
  const waiters = [];
  async function withSlot(fn) {
    while (active >= activeLimit) {
      if (waiters.length >= queueLimit) throw Object.assign(new Error('Deriv candle queue is full; retry later.'), { code: 'DERIV_QUEUE_FULL' });
      await new Promise((r) => waiters.push(r));
    }
    active++;
    try { return await fn(); }
    finally { active--; const w = waiters.shift(); if (w) w(); }
  }
  function stats() { return { cached: cache.size, inFlight: inFlight.size, active }; }

  /* Deriv counts back in time, not in candles. Asked for `count` candles up to `latest`, it answers
     with the candles that started within the last `count * granularity` seconds. Hours in which the
     market was closed are part of that time and hold no candles, so after a weekend the answer is
     shorter than `count` (measured on Saturday 14 November 2026: 468 of 600 fifteen-minute candles
     of EUR/USD). That is the request every caller gets without options.

     With `acrossClosures: true` the request names the beginning of the feed's history as its start.
     Deriv then answers with the newest `count` candles there are, however long ago the oldest
     started (600 of 600 at the same moment), and `adjust_start_time` makes a closed market end with
     the last candle before its close. The two are different series: each has its own copy here.
     The website sends the same two requests (src/derivhistory.js, cloudflare/worker.js). */
  async function fetchCandlesByCode(code, granularity = 300, count = 120, retries = 2, options = {}) {
    const dsym = String(code || '');
    if (!/^[A-Za-z0-9_]{2,32}$/.test(dsym)) throw new Error('invalid Deriv market code');
    const acrossClosures = !!options && options.acrossClosures === true;
    const key = dsym + '|' + granularity + '|' + count + (acrossClosures ? '|across' : '');
    const ttl = ttlOverrideMs != null ? ttlOverrideMs : ttlFor(granularity);
    const hit = cache.get(key);
    if (hit && Date.now() - hit.t < ttl) { cache.delete(key); cache.set(key, hit); return hit.candles; }
    if (hit) cache.delete(key);
    if (inFlight.has(key)) return inFlight.get(key);
    const p = withSlot(async () => {
      let raw = null, lastErr = null;
      for (let attempt = 0; attempt <= retries; attempt++) {
        try {
          raw = await requestImpl(acrossClosures
            ? { ticks_history: dsym, adjust_start_time: 1, count, end: 'latest', start: 1, style: 'candles', granularity }
            : { ticks_history: dsym, count, end: 'latest', style: 'candles', granularity });
          if (Array.isArray(raw) && raw.length) break;
          lastErr = new Error('empty candles for ' + dsym);
        } catch (e) { lastErr = e; }
        if (attempt < retries) await new Promise((r) => setTimeout(r, 500 * (attempt + 1) + Math.random() * 250));
      }
      if (!Array.isArray(raw) || !raw.length) throw (lastErr || new Error('empty candles for ' + dsym));
      const candles = validatePublicCandles(raw);
      if (!candles.length) throw new Error('no valid candle history for ' + dsym);
      cache.delete(key);
      cache.set(key, { t: Date.now(), candles });
      while (cache.size > cacheLimit) cache.delete(cache.keys().next().value);
      return candles;
    }).finally(() => { inFlight.delete(key); });
    inFlight.set(key, p);
    return p;
  }
  /* `options` as for fetchCandlesByCode. */
  async function fetchCandles(sym, granularity = 300, count = 120, retries = 2, options = {}) {
    const dsym = DERIV_SYMBOLS[sym];
    if (!dsym) throw new Error('no live feed for ' + sym);
    return fetchCandlesByCode(dsym, granularity, count, retries, options);
  }
  return { fetchCandles, fetchCandlesByCode, stats, clear: () => { cache.clear(); inFlight.clear(); } };
}

const defaultFetcher = createCandleFetcher();
export const fetchCandles = defaultFetcher.fetchCandles;
export const fetchCandlesByCode = defaultFetcher.fetchCandlesByCode;
export const feedStats = defaultFetcher.stats;

/* ----------------------------------------------------------------
 * Unified candle fetching — ONE entry point for every consumer.
 * Provider order is automatic:
 *   1. Deriv public feed — only for Deriv-supported symbols
 *      (lib/symbols.js isDerivSupported); index CFDs are never sent to
 *      Deriv (its options API answers InvalidSymbol for them).
 *   2. MT5 bridge history — when the caller supplies options.fetchMt5.
 *   3. TradingView history — when the caller supplies options.fetchTradingView.
 * Resolves { candles, source } from the first provider that yields a
 * non-empty candle array, or null when no provider can. NEVER throws:
 * a provider that rejects or returns empty/invalid data is skipped, so
 * callers render an honest "unavailable" state instead of crashing.
 * Providers are injectable for transports this module does not own
 * (browser MT5 bridge, TradingView widget data) and for tests; each must
 * resolve normalized candles [{time,open,high,low,close,volume}] and is
 * called as (symbol, granularitySec, count, options) with the canonical
 * symbol. The default Deriv provider is the cached fetcher above.
 * ---------------------------------------------------------------- */
export async function fetchCandlesUnified(symbol, granularity = 300, count = 120, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const canonical = resolveSymbolInput(symbol) || String(symbol || '');
  const supported = typeof opts.isDerivSupported === 'function' ? opts.isDerivSupported : isDerivSupported;
  const providers = [];
  if (supported(canonical)) {
    providers.push(['deriv', typeof opts.fetchDeriv === 'function' ? opts.fetchDeriv
      : (sym, g, n, o) => fetchCandlesByCode(DERIV_SYMBOLS[sym], g, n, 2, o)]);
  }
  if (typeof opts.fetchMt5 === 'function') providers.push(['mt5', opts.fetchMt5]);
  if (typeof opts.fetchTradingView === 'function') providers.push(['tradingview', opts.fetchTradingView]);
  /* Universal multi-provider path (lib/marketproviders.js adapters, resolved
     by lib/universalregistry.js): tried after Deriv/MT5/TradingView, in the
     caller's provider-preference order. Each entry is { provider, fetch }
     where fetch(symbol, granularitySec, count, opts) resolves normalized
     candles or { candles, provider }. A provider that raises
     TIMEFRAME_NOT_SUPPORTED is skipped explicitly; failures never fabricate. */
  if (Array.isArray(opts.providers)) {
    for (const p of opts.providers) {
      if (!p || typeof p.fetch !== 'function') continue;
      providers.push([String(p.provider || 'universal'), async (sym, g, n, o) => {
        const out = await p.fetch(sym, g, n, o);
        return out && Array.isArray(out.candles) ? out.candles : out;
      }]);
    }
  }
  for (const [source, fetch] of providers) {
    try {
      const candles = await fetch(canonical, granularity, count, opts);
      if (Array.isArray(candles) && candles.length) return { candles, source };
    } catch (_e) { /* provider unavailable: fall through to the next one */ }
  }
  return null;
}

export async function probeSymbol(sym) {
  const dsym = DERIV_SYMBOLS[sym];
  if (!dsym) return false;
  try { await derivRequest({ ticks_history: dsym, count: 1, end: 'latest', style: 'ticks' }, 5000); return true; }
  catch (e) { return false; }
}
