/* ================================================================
 * Market data — Finnhub adapter (REST, read-only)
 *
 * Docs: https://finnhub.io/docs/api. Key: FINNHUB_API_KEY, sent only from
 * the server in the `X-Finnhub-Token` header.
 *
 * Used for: quotes, market news, and reference lists (forex / crypto
 * symbols, US stock symbols) to verify instrument mappings.
 * Candles (stock / forex / crypto) are a Premium endpoint per Finnhub's
 * documentation, so they are OFF unless FINNHUB_CANDLES_ENTITLED=1 says the
 * plan includes them; even then a 403 is reported ENTITLEMENT_REQUIRED.
 * Finnhub resolutions: 1, 5, 15, 60, D — there is no 4-hour resolution.
 * ================================================================ */
import { ProviderError, requestJson, createRateLimiter, createGate } from '../http.js';
import { createHealth, createDailyBudget, combineLimiters, intEnv, assertProviderSymbol, assertLimit, timed } from './base.js';
import { normalizeTimeframe, MD_TIMEFRAMES } from '../timeframes.js';

export const FINNHUB_ORIGIN = 'https://finnhub.io/api/v1';
export const FINNHUB_RESOLUTIONS = Object.freeze({ M1: '1', M5: '5', M15: '15', M30: '30', H1: '60', D1: 'D' });
const LIST_TTL_MS = 6 * 3600_000;
const NEWS_CATEGORIES = new Set(['general', 'forex', 'crypto', 'merger']);

export function classifyFinnhub(json) {
  if (json && typeof json === 'object' && !Array.isArray(json) && typeof json.error === 'string') {
    const msg = json.error.toLowerCase();
    if (/api key|token/.test(msg)) throw new ProviderError('AUTH_FAILED');
    if (/access|premium|plan/.test(msg)) throw new ProviderError('ENTITLEMENT_REQUIRED');
    if (/limit/.test(msg)) throw new ProviderError('RATE_LIMITED', { retryAfterMs: 60_000 });
    throw new ProviderError('INVALID_REQUEST');
  }
}

export function createFinnhubAdapter({ fetchImpl = globalThis.fetch, env = {}, now = () => Date.now(), sleep, timeoutMs } = {}) {
  const key = typeof env.FINNHUB_API_KEY === 'string' ? env.FINNHUB_API_KEY.trim() : '';
  const configured = key.length >= 8;
  const candlesEntitled = env.FINNHUB_CANDLES_ENTITLED === '1';
  const health = createHealth({ id: 'finnhub', name: 'Finnhub', configured, now });
  const limiter = combineLimiters(createRateLimiter({ perMinute: intEnv(env.FINNHUB_RATE_PER_MINUTE, 60, 1, 6000), clock: now }), createDailyBudget({ perDay: null, now }));
  const gate = createGate({ max: intEnv(env.MARKET_DATA_MAX_CONCURRENCY, 2, 1, 16), maxQueued: 32 });
  const tmo = intEnv(timeoutMs ?? env.MARKET_DATA_TIMEOUT_MS, 10_000, 1000, 60_000);
  const lists = new Map();

  const call = (path, params, { data = true, signal } = {}) => {
    if (!configured) return Promise.reject(new ProviderError('NOT_CONFIGURED'));
    const url = FINNHUB_ORIGIN + path + (params && Object.keys(params).length ? '?' + new URLSearchParams(params).toString() : '');
    return timed(health, () => requestJson({ fetchImpl, url, headers: { 'x-finnhub-token': key }, timeoutMs: tmo, retries: 2, sleep, signal, classify: classifyFinnhub, limiter, gate }), { data });
  };

  function getCapabilities() {
    return {
      id: 'finnhub', name: 'Finnhub', kind: 'rest', role: 'quotes, market news and reference data', requires_key: true, configured,
      timeframes: candlesEntitled ? Object.keys(FINNHUB_RESOLUTIONS) : [], candles: candlesEntitled, quote: true, news: true,
      asset_classes: ['FOREX', 'CRYPTO', 'STOCKS'],
      limits: { per_minute: limiter.stats().perMinute, note: candlesEntitled ? 'Candles enabled by FINNHUB_CANDLES_ENTITLED=1; no 4-hour resolution.' : 'Candles are a Premium endpoint and are not used (set FINNHUB_CANDLES_ENTITLED=1 only if your plan includes them).' },
      docs: 'https://finnhub.io/docs/api'
    };
  }

  async function referenceList(list, exchange, { signal, mic } = {}) {
    const k = list + '|' + exchange + '|' + (mic || '');
    const hit = lists.get(k);
    if (hit && now() - hit.at < LIST_TTL_MS) return hit;
    const path = list === 'forex' ? '/forex/symbol' : list === 'crypto' ? '/crypto/symbol' : list === 'stock' ? '/stock/symbol' : null;
    if (!path) throw new ProviderError('INVALID_REQUEST', { detail: 'unknown reference list' });
    const params = { exchange: assertProviderSymbol(exchange) };
    if (list === 'stock' && mic) params.mic = assertProviderSymbol(mic);
    const json = await call(path, params, { data: false, signal });
    if (!Array.isArray(json)) throw new ProviderError('BAD_RESPONSE', { detail: 'reference list is not an array' });
    const entry = { at: now(), endpoint: path, rows: json };
    lists.set(k, entry);
    return entry;
  }

  async function verifyInstrument(candidate, { signal } = {}) {
    const checkedAt = now();
    if (!configured) return { status: 'NOT_CONFIGURED', evidence: null, checked_at: checkedAt };
    const m = candidate.match || {};
    let found;
    try { found = await referenceList(m.list, m.exchange, { signal, mic: m.mic }); }
    catch (e) { return { status: 'UNVERIFIED', error: e.code || 'PROVIDER_UNAVAILABLE', evidence: null, checked_at: checkedAt }; }
    const hit = found.rows.find((r) => r && String(r.symbol) === m.symbol && (!m.mic || !r.mic || r.mic === m.mic));
    if (!hit) return { status: 'NOT_LISTED', evidence: { endpoint: found.endpoint, rows_checked: found.rows.length }, checked_at: checkedAt };
    const rec = {}; for (const k of ['symbol', 'displaySymbol', 'description', 'mic', 'type', 'currency']) if (hit[k] !== undefined) rec[k] = hit[k];
    return { status: 'VERIFIED', evidence: { endpoint: found.endpoint, record: rec }, checked_at: checkedAt };
  }

  async function getInstruments({ list = 'forex', exchange = 'oanda', signal } = {}) {
    return (await referenceList(list, exchange, { signal })).rows;
  }

  async function getQuote({ symbol, signal } = {}) {
    const json = await call('/quote', { symbol: assertProviderSymbol(symbol) }, { signal });
    const price = Number(json && json.c), t = Number(json && json.t);
    if (price === 0 && t === 0) throw new ProviderError('UNSUPPORTED_INSTRUMENT', { detail: 'empty quote (symbol not published on this plan)' });
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(t) || t <= 0) throw new ProviderError('EMPTY_RESPONSE');
    return { price, bid: null, ask: null, timestamp: Math.round(t * 1000), exchange: null, market_open: null };
  }

  async function getCandles({ symbol, timeframe, from = null, to = null, limit = 300, signal } = {}) {
    const tf = normalizeTimeframe(timeframe);
    if (!tf) throw new ProviderError('INVALID_REQUEST', { detail: 'unsupported timeframe' });
    if (!FINNHUB_RESOLUTIONS[tf]) throw new ProviderError('UNSUPPORTED_INSTRUMENT', { detail: 'Finnhub has no ' + tf + ' resolution' });
    if (!candlesEntitled) throw new ProviderError('ENTITLEMENT_REQUIRED', { detail: 'Finnhub candles are a Premium endpoint' });
    const n = assertLimit(limit, 5000);
    const sym = assertProviderSymbol(symbol);
    const path = /^OANDA:/i.test(sym) ? '/forex/candle' : /^(COINBASE|BINANCE|KRAKEN|BITSTAMP):/i.test(sym) ? '/crypto/candle' : '/stock/candle';
    const toSec = Math.floor((to ?? now()) / 1000);
    const fromSec = from !== null ? Math.floor(from / 1000) : toSec - n * MD_TIMEFRAMES[tf] * 3;
    const json = await call(path, { symbol: sym, resolution: FINNHUB_RESOLUTIONS[tf], from: String(fromSec), to: String(toSec) }, { signal });
    if (json && json.s === 'no_data') throw new ProviderError('EMPTY_RESPONSE');
    if (!json || json.s !== 'ok' || !Array.isArray(json.t)) throw new ProviderError('BAD_RESPONSE');
    const len = json.t.length;
    if (![json.o, json.h, json.l, json.c].every((a) => Array.isArray(a) && a.length === len)) throw new ProviderError('BAD_RESPONSE', { detail: 'column lengths differ' });
    const rows = json.t.map((t, i) => ({ time: t, open: json.o[i], high: json.h[i], low: json.l[i], close: json.c[i], volume: Array.isArray(json.v) ? json.v[i] ?? null : null })).slice(-n);
    return { rows, meta: { provider_symbol: sym, exchange: null, timezone: 'UTC' } };
  }

  /** Market news headlines (no article bodies; summary cut to 280 characters). */
  async function getNews({ category = 'general', limit = 30, signal } = {}) {
    if (!NEWS_CATEGORIES.has(category)) throw new ProviderError('INVALID_REQUEST', { detail: 'unknown news category' });
    const json = await call('/news', { category }, { signal });
    if (!Array.isArray(json)) throw new ProviderError('BAD_RESPONSE');
    const safeUrl = (u) => { try { const x = new URL(String(u)); return x.protocol === 'https:' ? x.toString() : null; } catch { return null; } };
    return json.slice(0, Math.max(1, Math.min(100, limit))).map((n) => ({
      id: n.id ?? null, headline: String(n.headline || '').slice(0, 300), source: String(n.source || '').slice(0, 80), url: safeUrl(n.url),
      published_at: Number.isFinite(Number(n.datetime)) ? Number(n.datetime) * 1000 : null, summary: String(n.summary || '').slice(0, 280),
      related: String(n.related || '').slice(0, 120), category: String(n.category || category).slice(0, 40), provider: 'finnhub'
    })).filter((n) => n.headline && n.url);
  }

  /** A real, cheap authenticated request: the forex exchanges list. */
  async function probe({ signal } = {}) {
    const json = await call('/forex/exchange', {}, { data: false, signal });
    if (!Array.isArray(json)) throw new ProviderError('BAD_RESPONSE');
    return { exchanges: json.length };
  }

  return {
    id: 'finnhub', configured, getCapabilities, getInstruments, verifyInstrument, getCandles, getQuote, getNews, probe,
    alignment: (instrument, tf) => (instrument.asset_class === 'STOCKS' && tf === 'H1') ? 'none' : 'utc',
    getHealth: () => health.snapshot({ limits: limiter.stats(), queue: gate.stats(), candles_entitled: candlesEntitled }),
    secrets: () => (configured ? [key] : [])
  };
}
