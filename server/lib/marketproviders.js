/* ================================================================
 * Multi-provider read-only candle adapters (ANALYSIS ONLY).
 *
 * Providers: Deriv public (keyless WebSocket, wrapped by callers that own
 * the socket), Yahoo Finance public chart (keyless, existing integration in
 * lib/indices.js), Twelve Data, Finnhub and Alpha Vantage (server-side API
 * keys only). Every adapter implements ONLY the timeframes the provider
 * actually publishes for that endpoint; anything else raises the explicit
 * coded error TIMEFRAME_NOT_SUPPORTED — daily candles are never silently
 * substituted for an intraday request, and no candle is ever fabricated.
 *
 * Error contract: adapters throw Error objects carrying a sanitised `code`
 * (TIMEFRAME_NOT_SUPPORTED, PROVIDER_NOT_CONFIGURED, PROVIDER_RATE_LIMITED,
 * PROVIDER_TIMEOUT, PROVIDER_ERROR, EMPTY_CANDLES). Upstream response
 * bodies/messages are never propagated (they may be long, misleading or
 * echo request material); only the provider id and code travel upward.
 *
 * Timeframe vocabulary here is the canonical signal vocabulary
 * (M1, M5, M15, M30, H1, H2, H4, D1 — see lib/signalcontract.js).
 * Candle rows returned are normalised { time(sec, candle open, UTC epoch),
 * open, high, low, close, volume|null } sorted ascending.
 * ================================================================ */

import { parseYahooChart } from './indices.js';
import { canonicalTimeframe, TIMEFRAME_NOT_SUPPORTED } from './signalcontract.js';

export const PROVIDER_IDS = Object.freeze(['deriv-public', 'yahoo-public', 'twelvedata', 'finnhub', 'alphavantage']);

export function providerError(code, provider, detailCode = null) {
  const messages = {
    [TIMEFRAME_NOT_SUPPORTED]: 'Provider does not publish the requested timeframe.',
    PROVIDER_NOT_CONFIGURED: 'Provider is not configured on this server (no API key).',
    PROVIDER_RATE_LIMITED: 'Provider rate limit reached; retry later.',
    PROVIDER_TIMEOUT: 'Provider request timed out.',
    PROVIDER_ERROR: 'Provider request failed; sensitive details suppressed.',
    EMPTY_CANDLES: 'Provider returned no candles for this symbol and timeframe.'
  };
  const e = new Error(messages[code] || messages.PROVIDER_ERROR);
  e.code = code; e.provider = provider || null;
  if (detailCode) e.detailCode = detailCode;
  return e;
}

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
function num(v) { const n = Number(v); return Number.isFinite(n) ? n : NaN; }

/** Sort ascending, drop rows that are not finite/consistent OHLC (same policy
 *  as parseYahooChart), collapse exact duplicate timestamps keeping the last. */
export function normalizeProviderCandles(rows) {
  const byTime = new Map();
  for (const r of rows || []) {
    if (!r) continue;
    const time = Math.floor(num(r.time)), open = num(r.open), high = num(r.high), low = num(r.low), close = num(r.close);
    if (![time, open, high, low, close].every(fin) || time <= 0) continue;
    if (Math.min(open, high, low, close) <= 0 || high < Math.max(open, close, low) || low > Math.min(open, close, high)) continue;
    const volume = r.volume === null || r.volume === undefined || r.volume === '' ? null : num(r.volume);
    byTime.set(time, { time, open, high, low, close, volume: fin(volume) && volume >= 0 ? volume : null });
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

/* Wall-clock time in an IANA zone -> UTC epoch seconds (DST-correct via Intl).
 * Used for Alpha Vantage US-equity intraday timestamps (US/Eastern) and for
 * any provider series that has no UTC option. */
function wallClockMsInZone(timeZone, utcMs) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(utcMs));
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute), Number(p.second));
}
export function zonedWallTimeToUtcSec(wall, timeZone) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(String(wall || ''));
  if (!m) return NaN;
  const asUtc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0));
  let utc = asUtc;
  for (let i = 0; i < 3; i++) {
    const diff = wallClockMsInZone(timeZone, utc) - asUtc;
    const next = asUtc - diff;
    if (next === utc) break;
    utc = next;
  }
  return Math.floor(utc / 1000);
}
const utcWallToSec = (wall) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(String(wall || ''));
  if (!m) return NaN;
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0)) / 1000);
};

async function httpJson(fetchImpl, url, provider, { headers = {}, signal } = {}) {
  let res;
  try { res = await fetchImpl(url, { signal, headers }); }
  catch (e) {
    if (e && (e.name === 'TimeoutError' || e.code === 'PROVIDER_TIMEOUT')) throw providerError('PROVIDER_TIMEOUT', provider);
    if (signal?.aborted || e?.code === 'SCAN_CANCELLED') throw e;
    throw providerError('PROVIDER_ERROR', provider);
  }
  if (!res || typeof res.ok !== 'boolean') throw providerError('PROVIDER_ERROR', provider);
  if (!res.ok) {
    if (res.status === 429) throw providerError('PROVIDER_RATE_LIMITED', provider);
    throw providerError('PROVIDER_ERROR', provider, 'HTTP_' + res.status);
  }
  try { return await res.json(); }
  catch { throw providerError('PROVIDER_ERROR', provider); }
}
const throwIfUnsupported = (map, provider, tf) => {
  if (!map[tf]) throw providerError(TIMEFRAME_NOT_SUPPORTED, provider);
  return map[tf];
};

/* ---------------- Yahoo Finance public chart ----------------
 * Existing keyless integration (lib/indices.js parseYahooChart), extended
 * from daily-only to the intraday intervals Yahoo actually serves.
 * Interval/range limits are empirical (Yahoo publishes no API contract):
 * 1m ~ last 8 days, 5m/15m/30m ~ last 60 days, 60m ~ last 730 days, 1d long.
 * period1/period2 express those windows directly; requested counts beyond
 * a window simply yield fewer candles and downstream validation reports
 * INSUFFICIENT_HISTORY honestly. There is no 2h/4h interval on Yahoo. */
export const YAHOO_INTERVALS = Object.freeze({
  M1: { interval: '1m', windowSec: 7 * 86400 },
  M5: { interval: '5m', windowSec: 59 * 86400 },
  M15: { interval: '15m', windowSec: 59 * 86400 },
  M30: { interval: '30m', windowSec: 59 * 86400 },
  H1: { interval: '60m', windowSec: 180 * 86400 },
  D1: { interval: '1d', windowSec: 5 * 366 * 86400 }
});
export function createYahooAdapter({ fetchImpl = globalThis.fetch, clock = () => Date.now() } = {}) {
  const id = 'yahoo-public';
  return {
    id, name: 'Yahoo Finance public chart data', source: 'Yahoo Finance public chart data',
    configured: true, keyless: true, timeframes: Object.freeze(Object.keys(YAHOO_INTERVALS)),
    alignment: 'session',
    async fetchCandles({ providerSymbol, timeframe, count = 300, signal } = {}) {
      const tf = canonicalTimeframe(timeframe);
      const spec = throwIfUnsupported(YAHOO_INTERVALS, id, tf);
      if (!providerSymbol) throw providerError('PROVIDER_ERROR', id);
      const nowSec = Math.floor(clock() / 1000);
      const from = nowSec - spec.windowSec;
      const url = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(providerSymbol)
        + '?interval=' + spec.interval + '&period1=' + from + '&period2=' + nowSec + '&includePrePost=false';
      const json = await httpJson(fetchImpl, url, id, { signal, headers: { 'user-agent': 'Mozilla/5.0 (compatible; shelricktech-markets)' } });
      const rows = normalizeProviderCandles(parseYahooChart(json)).slice(-Math.max(1, count));
      if (!rows.length) throw providerError('EMPTY_CANDLES', id);
      return { candles: rows, provider: id, source: this.source, fetchedAt: clock() };
    }
  };
}

/* ---------------- Twelve Data time_series ----------------
 * GET https://api.twelvedata.com/time_series?symbol=&interval=&outputsize=
 * Intervals (docs): 1min, 5min, 15min, 30min, 45min, 1h, 2h, 4h, 8h, 1day...
 * Intraday is requested with timezone=UTC, so datetimes parse as UTC.
 * 1day ignores timezone (exchange-local dates); a date-only bar is stamped
 * at UTC midnight of that exchange date — session-aligned, disclosed here.
 * Index symbols require a Grow-or-higher plan; a plan refusal surfaces as
 * PROVIDER_ERROR, never as data. */
export const TWELVEDATA_INTERVALS = Object.freeze({
  M1: '1min', M5: '5min', M15: '15min', M30: '30min', H1: '1h', H2: '2h', H4: '4h', D1: '1day'
});
export function parseTwelveDataTimeSeries(json, { provider = 'twelvedata', expectedSymbol = null } = {}) {
  if (!json || typeof json !== 'object') throw providerError('PROVIDER_ERROR', provider);
  if (json.status === 'error') {
    const code = Number(json.code);
    if (code === 429) throw providerError('PROVIDER_RATE_LIMITED', provider);
    throw providerError('PROVIDER_ERROR', provider, Number.isFinite(code) ? 'TD_' + code : null);
  }
  const metaSymbol = json.meta && json.meta.symbol;
  if (expectedSymbol && metaSymbol && String(metaSymbol).toUpperCase() !== String(expectedSymbol).toUpperCase())
    throw providerError('PROVIDER_ERROR', provider, 'SYMBOL_MISMATCH');
  if (!Array.isArray(json.values)) throw providerError('EMPTY_CANDLES', provider);
  return normalizeProviderCandles(json.values.map((v) => ({
    time: utcWallToSec(v && v.datetime), open: v && v.open, high: v && v.high, low: v && v.low, close: v && v.close,
    volume: v && v.volume !== undefined ? v.volume : null
  })));
}
export function createTwelveDataAdapter({ apiKey = '', fetchImpl = globalThis.fetch, clock = () => Date.now() } = {}) {
  const id = 'twelvedata';
  return {
    id, name: 'Twelve Data time series', source: 'Twelve Data time series',
    configured: Boolean(apiKey), keyless: false, timeframes: Object.freeze(Object.keys(TWELVEDATA_INTERVALS)),
    alignment: 'session',
    async fetchCandles({ providerSymbol, timeframe, count = 300, signal } = {}) {
      const tf = canonicalTimeframe(timeframe);
      const interval = throwIfUnsupported(TWELVEDATA_INTERVALS, id, tf);
      if (!apiKey) throw providerError('PROVIDER_NOT_CONFIGURED', id);
      if (!providerSymbol) throw providerError('PROVIDER_ERROR', id);
      const url = 'https://api.twelvedata.com/time_series?symbol=' + encodeURIComponent(providerSymbol)
        + '&interval=' + interval + '&outputsize=' + Math.max(1, Math.min(5000, count))
        + '&timezone=UTC&order=asc&apikey=' + encodeURIComponent(apiKey);
      const json = await httpJson(fetchImpl, url, id, { signal });
      const rows = parseTwelveDataTimeSeries(json, { provider: id, expectedSymbol: providerSymbol }).slice(-Math.max(1, count));
      if (!rows.length) throw providerError('EMPTY_CANDLES', id);
      return { candles: rows, provider: id, source: this.source, fetchedAt: clock() };
    }
  };
}

/* ---------------- Finnhub candles ----------------
 * GET https://finnhub.io/api/v1/{stock|forex|crypto}/candle
 * Resolutions (docs): 1, 5, 15, 30, 60 minutes, D, W, M — there is no 2h/4h.
 * Symbols carry their venue: OANDA:EUR_USD (forex), BINANCE:BTCUSDT (crypto),
 * plain tickers for US stocks. The key is sent in the X-Finnhub-Token header
 * (documented alternative to the token query parameter) so it never lands in
 * logged URLs. Responses are parallel arrays { s, t, o, h, l, c, v }. */
export const FINNHUB_RESOLUTIONS = Object.freeze({ M1: '1', M5: '5', M15: '15', M30: '30', H1: '60', D1: 'D' });
export function parseFinnhubCandles(json, { provider = 'finnhub' } = {}) {
  if (!json || typeof json !== 'object') throw providerError('PROVIDER_ERROR', provider);
  if (json.error) throw providerError('PROVIDER_ERROR', provider);
  if (json.s === 'no_data') throw providerError('EMPTY_CANDLES', provider);
  if (json.s !== 'ok') throw providerError('PROVIDER_ERROR', provider);
  const n = Array.isArray(json.t) ? json.t.length : 0;
  const rows = [];
  for (let i = 0; i < n; i++) rows.push({ time: json.t[i], open: json.o?.[i], high: json.h?.[i], low: json.l?.[i], close: json.c?.[i], volume: json.v?.[i] ?? null });
  return normalizeProviderCandles(rows);
}
export function finnhubEndpointType(providerSymbol, endpointType = null) {
  if (endpointType) return endpointType;
  const s = String(providerSymbol || '');
  if (s.startsWith('OANDA:')) return 'forex';
  if (/^(BINANCE|COINBASE|KRAKEN|BITSTAMP):/.test(s)) return 'crypto';
  return 'stock';
}
export function createFinnhubAdapter({ apiKey = '', fetchImpl = globalThis.fetch, clock = () => Date.now() } = {}) {
  const id = 'finnhub';
  return {
    id, name: 'Finnhub candles', source: 'Finnhub candles',
    configured: Boolean(apiKey), keyless: false, timeframes: Object.freeze(Object.keys(FINNHUB_RESOLUTIONS)),
    alignment: 'session',
    async fetchCandles({ providerSymbol, timeframe, count = 300, signal, endpointType = null } = {}) {
      const tf = canonicalTimeframe(timeframe);
      const resolution = throwIfUnsupported(FINNHUB_RESOLUTIONS, id, tf);
      if (!apiKey) throw providerError('PROVIDER_NOT_CONFIGURED', id);
      if (!providerSymbol) throw providerError('PROVIDER_ERROR', id);
      const sec = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, D1: 86400 }[tf];
      const to = Math.floor(clock() / 1000);
      /* Fetch a window wider than count*sec so closed markets/weekends still yield count bars. */
      const from = to - (count * sec + 7 * 86400);
      const kind = finnhubEndpointType(providerSymbol, endpointType);
      const url = 'https://finnhub.io/api/v1/' + kind + '/candle?symbol=' + encodeURIComponent(providerSymbol)
        + '&resolution=' + resolution + '&from=' + from + '&to=' + to;
      const json = await httpJson(fetchImpl, url, id, { signal, headers: { 'X-Finnhub-Token': apiKey } });
      const rows = parseFinnhubCandles(json, { provider: id }).slice(-Math.max(1, count));
      if (!rows.length) throw providerError('EMPTY_CANDLES', id);
      return { candles: rows, provider: id, source: this.source, fetchedAt: clock() };
    }
  };
}

/* ---------------- Alpha Vantage ----------------
 * GET https://www.alphavantage.co/query?function=...
 * Equities: TIME_SERIES_INTRADAY (1min,5min,15min,30min,60min; timestamps in
 * US/Eastern) and TIME_SERIES_DAILY. Forex: FX_INTRADAY / FX_DAILY with
 * from_symbol/to_symbol (timestamps UTC, no volume). There are no 2h/4h
 * intervals. Rate-limit replies carry Note/Information instead of a series
 * and are mapped to PROVIDER_RATE_LIMITED. outputsize=full is requested
 * (compact stops at 100 bars, below the analysis minimum); a plan that
 * refuses it surfaces as PROVIDER_ERROR, never as partial invention. */
export const ALPHAVANTAGE_INTERVALS = Object.freeze({ M1: '1min', M5: '5min', M15: '15min', M30: '30min', H1: '60min' });
export function parseAlphaVantageSeries(json, { kind, intervalLabel = null, provider = 'alphavantage', expectedSymbol = null } = {}) {
  if (!json || typeof json !== 'object') throw providerError('PROVIDER_ERROR', provider);
  if (json['Error Message']) throw providerError('PROVIDER_ERROR', provider);
  if (json.Note || json.Information) throw providerError('PROVIDER_RATE_LIMITED', provider);
  const meta = json['Meta Data'] || {};
  if (expectedSymbol && kind.startsWith('equity')) {
    const sym = meta['2. Symbol'];
    if (sym && String(sym).toUpperCase() !== String(expectedSymbol).toUpperCase()) throw providerError('PROVIDER_ERROR', provider, 'SYMBOL_MISMATCH');
  }
  const key = kind === 'equity-intraday' ? `Time Series (${intervalLabel})`
    : kind === 'forex-intraday' ? `Time Series FX (${intervalLabel})`
    : kind === 'forex-daily' ? 'Time Series FX (Daily)' : 'Time Series (Daily)';
  const series = json[key];
  if (!series || typeof series !== 'object') throw providerError('EMPTY_CANDLES', provider);
  const isDaily = kind.endsWith('daily');
  const isFx = kind.startsWith('forex');
  return normalizeProviderCandles(Object.entries(series).map(([stamp, v]) => ({
    /* Equity intraday stamps are US/Eastern wall time; forex is UTC. Daily
       equity stamps are exchange dates (session-aligned). */
    time: isDaily ? utcWallToSec(stamp) : isFx ? utcWallToSec(stamp) : zonedWallTimeToUtcSec(stamp, 'America/New_York'),
    open: v && v['1. open'], high: v && v['2. high'], low: v && v['3. low'], close: v && v['4. close'],
    volume: isFx ? null : (v && v['5. volume'] !== undefined ? v['5. volume'] : null)
  })));
}
export function createAlphaVantageAdapter({ apiKey = '', fetchImpl = globalThis.fetch, clock = () => Date.now() } = {}) {
  const id = 'alphavantage';
  return {
    id, name: 'Alpha Vantage time series', source: 'Alpha Vantage time series',
    configured: Boolean(apiKey), keyless: false,
    timeframes: Object.freeze([...Object.keys(ALPHAVANTAGE_INTERVALS), 'D1']),
    alignment: 'session',
    async fetchCandles({ providerSymbol, timeframe, count = 300, signal, endpointType = null } = {}) {
      const tf = canonicalTimeframe(timeframe);
      const isFx = endpointType === 'forex' || /^[A-Z]{3}\/[A-Z]{3}$/.test(String(providerSymbol || ''));
      if (tf !== 'D1' && !ALPHAVANTAGE_INTERVALS[tf]) throw providerError(TIMEFRAME_NOT_SUPPORTED, id);
      if (!apiKey) throw providerError('PROVIDER_NOT_CONFIGURED', id);
      if (!providerSymbol) throw providerError('PROVIDER_ERROR', id);
      const key = encodeURIComponent(apiKey);
      let url, kind, intervalLabel = null, expected = null;
      if (isFx) {
        const [fromSym, toSym] = String(providerSymbol).split('/');
        if (!/^[A-Z]{3}$/.test(fromSym) || !/^[A-Z]{3}$/.test(toSym)) throw providerError('PROVIDER_ERROR', id);
        if (tf === 'D1') { kind = 'forex-daily'; url = `https://www.alphavantage.co/query?function=FX_DAILY&from_symbol=${fromSym}&to_symbol=${toSym}&outputsize=full&apikey=${key}`; }
        else { kind = 'forex-intraday'; intervalLabel = ALPHAVANTAGE_INTERVALS[tf]; url = `https://www.alphavantage.co/query?function=FX_INTRADAY&from_symbol=${fromSym}&to_symbol=${toSym}&interval=${intervalLabel}&outputsize=full&apikey=${key}`; }
      } else {
        expected = providerSymbol;
        if (tf === 'D1') { kind = 'equity-daily'; url = `https://www.alphavantage.co/query?function=TIME_SERIES_DAILY&symbol=${encodeURIComponent(providerSymbol)}&outputsize=full&apikey=${key}`; }
        else { kind = 'equity-intraday'; intervalLabel = ALPHAVANTAGE_INTERVALS[tf]; url = `https://www.alphavantage.co/query?function=TIME_SERIES_INTRADAY&symbol=${encodeURIComponent(providerSymbol)}&interval=${intervalLabel}&outputsize=full&apikey=${key}`; }
      }
      const json = await httpJson(fetchImpl, url, id, { signal });
      const rows = parseAlphaVantageSeries(json, { kind, intervalLabel, provider: id, expectedSymbol: expected }).slice(-Math.max(1, count));
      if (!rows.length) throw providerError('EMPTY_CANDLES', id);
      return { candles: rows, provider: id, source: this.source, fetchedAt: clock() };
    }
  };
}

/* ---------------- Deriv adapter (socket owned by derivfeed) ----------------
 * The candle fetcher in lib/derivfeed.js owns the public WebSocket; this
 * adapter wraps its fetchCandlesByCode so the universal resolver can treat
 * Deriv like every other provider. Deriv publishes every timeframe frame. */
export const DERIV_TIMEFRAMES = Object.freeze(['M1', 'M5', 'M15', 'M30', 'H1', 'H2', 'H4', 'D1']);
export function createDerivAdapter({ fetchCandlesByCode, clock = () => Date.now() } = {}) {
  const id = 'deriv-public';
  const SEC = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H2: 7200, H4: 14400, D1: 86400 };
  return {
    id, name: 'Deriv public market data (keyless WebSocket)', source: 'Deriv public candles',
    configured: typeof fetchCandlesByCode === 'function', keyless: true,
    timeframes: DERIV_TIMEFRAMES, alignment: 'utc',
    async fetchCandles({ providerSymbol, timeframe, count = 300, signal } = {}) {
      const tf = canonicalTimeframe(timeframe);
      if (!tf || !SEC[tf]) throw providerError(TIMEFRAME_NOT_SUPPORTED, id);
      if (typeof fetchCandlesByCode !== 'function') throw providerError('PROVIDER_NOT_CONFIGURED', id);
      let raw;
      try { raw = await fetchCandlesByCode(providerSymbol, SEC[tf], count, 1, { acrossClosures: true, signal }); }
      catch (e) {
        if (e?.code === 'SCAN_CANCELLED' || signal?.aborted) throw e;
        if (e?.name === 'TimeoutError' || e?.code === 'PROVIDER_TIMEOUT') throw providerError('PROVIDER_TIMEOUT', id);
        throw providerError('PROVIDER_ERROR', id);
      }
      const rows = normalizeProviderCandles((raw || []).map((c) => ({ ...c, volume: c.volumeAvailable === false ? null : c.volume ?? null })));
      if (!rows.length) throw providerError('EMPTY_CANDLES', id);
      return { candles: rows, provider: id, source: this.source, fetchedAt: clock() };
    }
  };
}

/** Build the adapter set from an env object (server-side keys only). */
export function createProviderAdapters({ env = process.env, fetchImpl = globalThis.fetch, fetchCandlesByCode = null, clock = () => Date.now() } = {}) {
  const adapters = {
    'deriv-public': createDerivAdapter({ fetchCandlesByCode, clock }),
    'yahoo-public': createYahooAdapter({ fetchImpl, clock }),
    twelvedata: createTwelveDataAdapter({ apiKey: String(env.TWELVEDATA_API_KEY || env.TWELVE_DATA_API_KEY || '').trim() /* either documented name */, fetchImpl, clock }),
    finnhub: createFinnhubAdapter({ apiKey: String(env.FINNHUB_API_KEY || '').trim(), fetchImpl, clock }),
    alphavantage: createAlphaVantageAdapter({ apiKey: String(env.ALPHA_VANTAGE_API_KEY || '').trim(), fetchImpl, clock })
  };
  return adapters;
}

/** In-memory per-provider health bookkeeping shared by runtime/coverage. */
export function createProviderHealth() {
  const byId = new Map();
  const entry = (id) => { if (!byId.has(id)) byId.set(id, { requests: 0, successes: 0, failures: 0, consecutiveFailures: 0, lastAttemptAt: null, lastSuccessAt: null, lastError: null, lastErrorAt: null }); return byId.get(id); };
  return {
    attempt(id, at) { const e = entry(id); e.requests++; e.lastAttemptAt = at; },
    success(id, at) { const e = entry(id); e.successes++; e.consecutiveFailures = 0; e.lastSuccessAt = at; },
    failure(id, at, code) { const e = entry(id); e.failures++; e.consecutiveFailures++; e.lastError = code || 'PROVIDER_ERROR'; e.lastErrorAt = at; },
    snapshot() { return Object.fromEntries([...byId.entries()].map(([k, v]) => [k, { ...v }])); }
  };
}

export function envKeyForProvider(providerId, env = process.env) {
  return { twelvedata: 'TWELVEDATA_API_KEY', finnhub: 'FINNHUB_API_KEY', alphavantage: 'ALPHA_VANTAGE_API_KEY' }[providerId] || null;
}
export function isProviderConfigured(providerId, env = {}) {
  if (providerId === 'deriv-public' || providerId === 'yahoo-public') return true;
  const keyName = envKeyForProvider(providerId, env);
  if (providerId === 'twelvedata' && String(env.TWELVE_DATA_API_KEY || '').trim()) return true; /* the other documented name */
  return Boolean(keyName && String(env[keyName] || '').trim());
}
