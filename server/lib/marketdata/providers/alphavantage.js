/* ================================================================
 * Market data — Alpha Vantage adapter (REST, read-only, optional fallback
 * and cross-check)
 *
 * Docs: https://www.alphavantage.co/documentation/. Key:
 * ALPHA_VANTAGE_API_KEY. Alpha Vantage accepts the key only as a query
 * parameter, so request URLs are never logged anywhere (redact()).
 *
 * Coverage used here:
 *   D1      FX_DAILY (forex), TIME_SERIES_DAILY (US equities)
 *   M1..H1  FX_INTRADAY / TIME_SERIES_INTRADAY — Premium per the docs, so
 *           only with ALPHA_VANTAGE_INTRADAY_ENTITLED=1 (intervals 1min,
 *           5min, 15min, 60min). There is no 4-hour interval.
 *   quote   CURRENCY_EXCHANGE_RATE (forex, UTC timestamp),
 *           GLOBAL_QUOTE (equities; a trading DATE only, so it is shown
 *           with its day timestamp and judged stale accordingly)
 * The free tier is small (defaults: 5 requests/minute, 25/day; override
 * with ALPHA_VANTAGE_RATE_PER_MINUTE / ALPHA_VANTAGE_DAILY_LIMIT).
 * Equity intraday timestamps are US/Eastern and converted to UTC here.
 * Time-series answers are maps keyed by time (newest first); they are read
 * in reverse key order and never re-sorted, so order problems still reach
 * the validator.
 * ================================================================ */
import { ProviderError, requestJson, createRateLimiter, createGate } from '../http.js';
import { createHealth, createDailyBudget, combineLimiters, intEnv, assertProviderSymbol, assertLimit, timed, zonedToEpochMs } from './base.js';
import { normalizeTimeframe } from '../timeframes.js';

export const ALPHA_VANTAGE_ORIGIN = 'https://www.alphavantage.co/query';
export const AV_INTERVALS = Object.freeze({ M1: '1min', M5: '5min', M15: '15min', M30: '30min', H1: '60min' });
const CCY_RE = /^[A-Z]{3}$/;

export function classifyAlphaVantage(json) {
  if (!json || typeof json !== 'object') throw new ProviderError('BAD_RESPONSE');
  if (typeof json['Error Message'] === 'string') throw new ProviderError('UNSUPPORTED_INSTRUMENT', { detail: 'invalid API call (symbol or function)' });
  const info = String(json.Information || json.Note || '');
  if (info && Object.keys(json).length <= 2) {
    const s = info.toLowerCase();
    if (/premium/.test(s)) throw new ProviderError('ENTITLEMENT_REQUIRED');
    if (/api ?key/.test(s) && /invalid|missing/.test(s)) throw new ProviderError('AUTH_FAILED');
    if (/rate limit|call frequency|requests per (day|minute)|per day/.test(s)) throw new ProviderError('RATE_LIMITED', { retryAfterMs: 60_000 });
    throw new ProviderError('INVALID_REQUEST');
  }
}

/** Parse an Alpha Vantage time-series map into rows in chronological order. */
export function parseAvSeries(json, { timeZone = 'UTC', daily = false } = {}) {
  const key = Object.keys(json || {}).find((k) => /^Time Series/.test(k));
  const series = key ? json[key] : null;
  if (!series || typeof series !== 'object') throw new ProviderError('BAD_RESPONSE', { detail: 'no time series' });
  const stamps = Object.keys(series).reverse();
  if (!stamps.length) throw new ProviderError('EMPTY_RESPONSE');
  return stamps.map((stamp) => {
    const v = series[stamp] || {};
    let time = stamp;
    if (!daily && timeZone !== 'UTC') {
      const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(stamp);
      time = m ? zonedToEpochMs(+m[1], +m[2], +m[3], +m[4], +m[5], +m[6], timeZone) : NaN;
    }
    const vol = v['5. volume'];
    return { time, open: v['1. open'], high: v['2. high'], low: v['3. low'], close: v['4. close'], volume: vol === undefined ? null : vol };
  });
}

export function createAlphaVantageAdapter({ fetchImpl = globalThis.fetch, env = {}, now = () => Date.now(), sleep, timeoutMs } = {}) {
  const key = typeof env.ALPHA_VANTAGE_API_KEY === 'string' ? env.ALPHA_VANTAGE_API_KEY.trim() : '';
  const configured = key.length >= 8;
  const intraday = env.ALPHA_VANTAGE_INTRADAY_ENTITLED === '1';
  const health = createHealth({ id: 'alpha_vantage', name: 'Alpha Vantage', configured, now });
  const limiter = combineLimiters(
    createRateLimiter({ perMinute: intEnv(env.ALPHA_VANTAGE_RATE_PER_MINUTE, 5, 1, 1200), clock: now }),
    createDailyBudget({ perDay: intEnv(env.ALPHA_VANTAGE_DAILY_LIMIT, 25, 1, 10_000_000), now })
  );
  const gate = createGate({ max: 1, maxQueued: 16 });
  const tmo = intEnv(timeoutMs ?? env.MARKET_DATA_TIMEOUT_MS, 10_000, 1000, 60_000);

  const call = (params, { data = true, signal } = {}) => {
    if (!configured) return Promise.reject(new ProviderError('NOT_CONFIGURED'));
    const url = ALPHA_VANTAGE_ORIGIN + '?' + new URLSearchParams({ ...params, apikey: key }).toString();
    return timed(health, () => requestJson({ fetchImpl, url, timeoutMs: tmo, retries: 1, sleep, signal, classify: classifyAlphaVantage, limiter, gate }), { data });
  };

  const fxParts = (symbol) => {
    const m = /^([A-Z]{3})\/([A-Z]{3})$/.exec(String(symbol || ''));
    return m ? { from: m[1], to: m[2] } : null;
  };

  function getCapabilities() {
    return {
      id: 'alpha_vantage', name: 'Alpha Vantage', kind: 'rest', role: 'optional fallback and cross-check', requires_key: true, configured,
      timeframes: intraday ? ['M1', 'M5', 'M15', 'M30', 'H1', 'D1'] : ['D1'], candles: true, quote: true, news: false,
      asset_classes: ['FOREX', 'STOCKS'],
      limits: { per_minute: limiter.stats().perMinute, per_day: limiter.stats().perDay, note: intraday ? 'Intraday enabled by ALPHA_VANTAGE_INTRADAY_ENTITLED=1; no 4-hour interval.' : 'Intraday series are Premium and not used; daily series only.' },
      docs: 'https://www.alphavantage.co/documentation/'
    };
  }

  async function verifyInstrument(candidate, { signal } = {}) {
    const checkedAt = now();
    if (!configured) return { status: 'NOT_CONFIGURED', evidence: null, checked_at: checkedAt };
    const m = candidate.match || {};
    try {
      if (m.kind === 'fx') {
        if (!CCY_RE.test(m.from) || !CCY_RE.test(m.to)) return { status: 'NOT_LISTED', evidence: null, checked_at: checkedAt };
        const json = await call({ function: 'CURRENCY_EXCHANGE_RATE', from_currency: m.from, to_currency: m.to }, { data: false, signal });
        const r = json && json['Realtime Currency Exchange Rate'];
        if (!r || r['1. From_Currency Code'] !== m.from || r['3. To_Currency Code'] !== m.to) return { status: 'NOT_LISTED', evidence: { endpoint: 'CURRENCY_EXCHANGE_RATE' }, checked_at: checkedAt };
        return { status: 'VERIFIED', evidence: { endpoint: 'CURRENCY_EXCHANGE_RATE', record: { from: r['1. From_Currency Code'], to: r['3. To_Currency Code'], time_zone: r['7. Time Zone'] || null } }, checked_at: checkedAt };
      }
      if (m.kind === 'equity') {
        const json = await call({ function: 'SYMBOL_SEARCH', keywords: assertProviderSymbol(m.symbol) }, { data: false, signal });
        const rows = Array.isArray(json && json.bestMatches) ? json.bestMatches : [];
        const hit = rows.find((r) => r['1. symbol'] === m.symbol && (!m.region || r['4. region'] === m.region));
        if (!hit) return { status: 'NOT_LISTED', evidence: { endpoint: 'SYMBOL_SEARCH', rows_checked: rows.length }, checked_at: checkedAt };
        return { status: 'VERIFIED', evidence: { endpoint: 'SYMBOL_SEARCH', record: { symbol: hit['1. symbol'], name: hit['2. name'], type: hit['3. type'], region: hit['4. region'], currency: hit['8. currency'] } }, checked_at: checkedAt };
      }
      return { status: 'NOT_LISTED', evidence: null, checked_at: checkedAt };
    } catch (e) { return { status: 'UNVERIFIED', error: e.code || 'PROVIDER_UNAVAILABLE', evidence: null, checked_at: checkedAt }; }
  }

  async function getInstruments({ keywords, signal } = {}) {
    const json = await call({ function: 'SYMBOL_SEARCH', keywords: assertProviderSymbol(keywords) }, { data: false, signal });
    return Array.isArray(json && json.bestMatches) ? json.bestMatches : [];
  }

  async function getCandles({ symbol, timeframe, limit = 300, signal } = {}) {
    const tf = normalizeTimeframe(timeframe);
    if (!tf) throw new ProviderError('INVALID_REQUEST', { detail: 'unsupported timeframe' });
    if (tf === 'H4') throw new ProviderError('UNSUPPORTED_INSTRUMENT', { detail: 'Alpha Vantage has no 4-hour interval' });
    if (tf !== 'D1' && !intraday) throw new ProviderError('ENTITLEMENT_REQUIRED', { detail: 'Alpha Vantage intraday series are Premium' });
    const n = assertLimit(limit, 5000);
    const fx = fxParts(symbol);
    const base = fx
      ? (tf === 'D1' ? { function: 'FX_DAILY', from_symbol: fx.from, to_symbol: fx.to } : { function: 'FX_INTRADAY', from_symbol: fx.from, to_symbol: fx.to, interval: AV_INTERVALS[tf] })
      : (tf === 'D1' ? { function: 'TIME_SERIES_DAILY', symbol: assertProviderSymbol(symbol) } : { function: 'TIME_SERIES_INTRADAY', symbol: assertProviderSymbol(symbol), interval: AV_INTERVALS[tf] });
    let json;
    try { json = await call({ ...base, outputsize: n > 100 ? 'full' : 'compact' }, { signal }); }
    catch (e) {
      if (!(e instanceof ProviderError && e.code === 'ENTITLEMENT_REQUIRED' && n > 100)) throw e;
      json = await call({ ...base, outputsize: 'compact' }, { signal }); // full history is Premium on some functions; return the 100 rows the plan allows
    }
    const meta = json && json['Meta Data'] || {};
    const tzKey = Object.keys(meta).find((k) => /Time Zone/i.test(k));
    const timeZone = fx ? 'UTC' : (tzKey && String(meta[tzKey]) === 'US/Eastern' ? 'America/New_York' : 'UTC');
    const rows = parseAvSeries(json, { timeZone, daily: tf === 'D1' }).slice(-n);
    return { rows, meta: { provider_symbol: symbol, exchange: fx ? null : 'US', timezone: timeZone } };
  }

  async function getQuote({ symbol, signal } = {}) {
    const fx = fxParts(symbol);
    if (fx) {
      const json = await call({ function: 'CURRENCY_EXCHANGE_RATE', from_currency: fx.from, to_currency: fx.to }, { signal });
      const r = json && json['Realtime Currency Exchange Rate'];
      const price = Number(r && r['5. Exchange Rate']);
      const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(String(r && r['6. Last Refreshed'] || ''));
      if (!Number.isFinite(price) || price <= 0 || !m) throw new ProviderError('EMPTY_RESPONSE');
      const bid = Number(r['8. Bid Price']), ask = Number(r['9. Ask Price']);
      return { price, bid: Number.isFinite(bid) && bid > 0 ? bid : null, ask: Number.isFinite(ask) && ask > 0 ? ask : null, timestamp: Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]), exchange: null, market_open: null };
    }
    const json = await call({ function: 'GLOBAL_QUOTE', symbol: assertProviderSymbol(symbol) }, { signal });
    const q = json && json['Global Quote'];
    const price = Number(q && q['05. price']);
    const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(q && q['07. latest trading day'] || ''));
    if (!Number.isFinite(price) || price <= 0 || !d) throw new ProviderError(q && !Object.keys(q).length ? 'UNSUPPORTED_INSTRUMENT' : 'EMPTY_RESPONSE');
    return { price, bid: null, ask: null, timestamp: Date.UTC(+d[1], +d[2] - 1, +d[3]), timestamp_granularity: 'day', exchange: 'US', market_open: null };
  }

  return {
    id: 'alpha_vantage', configured, getCapabilities, getInstruments, verifyInstrument, getCandles, getQuote,
    probe: null, // no free endpoint without spending one of the 25 daily requests; health comes from real data calls
    alignment: (instrument, tf) => (instrument.asset_class === 'STOCKS' && tf === 'H1') ? 'none' : 'utc',
    getHealth: () => health.snapshot({ limits: limiter.stats(), queue: gate.stats(), intraday_entitled: intraday }),
    secrets: () => (configured ? [key] : [])
  };
}
