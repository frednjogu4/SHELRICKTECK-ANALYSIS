/* ================================================================
 * Market data — Twelve Data adapter (REST, read-only)
 *
 * Docs: https://twelvedata.com/docs (time_series, quote, reference data,
 * api_usage, errors). Key: TWELVE_DATA_API_KEY, sent only from the server
 * in the `Authorization: apikey …` header — never in a URL, a log or a
 * browser response.
 *
 * Plan limits are not guessed: the per-minute and per-day budgets default
 * to the Basic plan (8 credits/minute, 800/day) and can be raised with
 * TWELVE_DATA_RATE_PER_MINUTE / TWELVE_DATA_DAILY_LIMIT. Instruments a plan
 * does not include answer 403 and are reported ENTITLEMENT_REQUIRED.
 *
 * Timestamps: time_series is requested with timezone=UTC, so intraday
 * `datetime` values are UTC; daily values are calendar dates.
 * ================================================================ */
import { ProviderError, requestJson, createRateLimiter, createGate } from '../http.js';
import { createHealth, createDailyBudget, combineLimiters, intEnv, assertProviderSymbol, assertLimit, timed } from './base.js';
import { normalizeTimeframe, MD_TF_ORDER } from '../timeframes.js';

export const TWELVE_DATA_ORIGIN = 'https://api.twelvedata.com';
export const TD_INTERVALS = Object.freeze({ M1: '1min', M5: '5min', M15: '15min', M30: '30min', H1: '1h', H4: '4h', D1: '1day' });
const REFERENCE = Object.freeze({ forex_pairs: '/forex_pairs', commodities: '/commodities', cryptocurrencies: '/cryptocurrencies', stocks: '/stocks', symbol_search: '/symbol_search' });

const fmtUtc = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');

/** Twelve Data answers many errors with HTTP 200 and {status:'error', code, message}. */
export function classifyTwelveData(json) {
  if (!json || typeof json !== 'object') throw new ProviderError('BAD_RESPONSE', { detail: 'not an object' });
  if (json.status !== 'error') return;
  const code = Number(json.code);
  const msg = String(json.message || '').toLowerCase();
  if (code === 401) throw new ProviderError('AUTH_FAILED', { status: code });
  if (code === 403) throw new ProviderError('ENTITLEMENT_REQUIRED', { status: code });
  if (code === 404) throw new ProviderError('UNSUPPORTED_INSTRUMENT', { status: code });
  if (code === 429) throw new ProviderError('RATE_LIMITED', { status: code, retryAfterMs: 60_000, detail: 'provider credit limit' });
  if (code >= 500) throw new ProviderError('PROVIDER_UNAVAILABLE', { status: code });
  if (code === 400 && /symbol/.test(msg) && /(not found|invalid|missing or invalid)/.test(msg)) throw new ProviderError('UNSUPPORTED_INSTRUMENT', { status: code });
  throw new ProviderError('INVALID_REQUEST', { status: code || null });
}

export function createTwelveDataAdapter({ fetchImpl = globalThis.fetch, env = {}, now = () => Date.now(), sleep, timeoutMs } = {}) {
  const key = typeof env.TWELVE_DATA_API_KEY === 'string' ? env.TWELVE_DATA_API_KEY.trim() : '';
  const configured = key.length >= 8;
  const health = createHealth({ id: 'twelve_data', name: 'Twelve Data', configured, now });
  const limiter = combineLimiters(
    createRateLimiter({ perMinute: intEnv(env.TWELVE_DATA_RATE_PER_MINUTE, 8, 1, 6000), clock: now }),
    createDailyBudget({ perDay: intEnv(env.TWELVE_DATA_DAILY_LIMIT, 800, 1, 10_000_000), now })
  );
  const gate = createGate({ max: intEnv(env.MARKET_DATA_MAX_CONCURRENCY, 2, 1, 16), maxQueued: 32 });
  const tmo = intEnv(timeoutMs ?? env.MARKET_DATA_TIMEOUT_MS, 10_000, 1000, 60_000);
  let plan = null;

  const call = async (path, params, { data = true, signal } = {}) => {
    if (!configured) throw new ProviderError('NOT_CONFIGURED');
    const url = TWELVE_DATA_ORIGIN + path + '?' + new URLSearchParams(params).toString();
    return timed(health, async () => {
      try {
        return await requestJson({ fetchImpl, url, headers: { authorization: 'apikey ' + key }, timeoutMs: tmo, retries: 2, sleep, signal, classify: classifyTwelveData, limiter, gate });
      } catch (e) {
        if (e instanceof ProviderError && e.code === 'RATE_LIMITED' && e.status) limiter.coolDown(e.retryAfterMs || 60_000);
        throw e;
      }
    }, { data });
  };

  function getCapabilities() {
    return {
      id: 'twelve_data', name: 'Twelve Data', kind: 'rest', role: 'primary candles and quotes', requires_key: true, configured,
      timeframes: [...MD_TF_ORDER], candles: true, quote: true, news: false,
      asset_classes: ['FOREX', 'METALS', 'INDICES', 'ENERGY', 'CRYPTO', 'STOCKS'],
      limits: { per_minute: limiter.stats().perMinute, per_day: limiter.stats().perDay, note: 'Budgets default to the Basic plan; the plan decides which instruments are included (HTTP 403 otherwise).' },
      plan: plan ? { category: plan.category, limit: plan.limit } : null,
      docs: 'https://twelvedata.com/docs'
    };
  }

  /** Reference lookup for one candidate; returns the provider's own record or null. */
  async function lookup(candidate, { signal } = {}) {
    const m = candidate.match || {};
    const path = REFERENCE[m.list];
    if (!path) throw new ProviderError('INVALID_REQUEST', { detail: 'no reference list for candidate' });
    const params = { symbol: assertProviderSymbol(m.symbol || candidate.provider_symbol) };
    if (m.list === 'stocks' && m.exchange) params.exchange = m.exchange;
    const json = await call(path, params, { data: false, signal });
    const rows = Array.isArray(json && json.data) ? json.data : [];
    return { endpoint: path, rows };
  }

  async function verifyInstrument(candidate, opts = {}) {
    const checkedAt = now();
    if (!configured) return { status: 'NOT_CONFIGURED', evidence: null, checked_at: checkedAt };
    let found;
    try { found = await lookup(candidate, opts); }
    catch (e) { return { status: 'UNVERIFIED', error: e.code || 'PROVIDER_UNAVAILABLE', evidence: null, checked_at: checkedAt }; }
    const m = candidate.match || {};
    const sym = (m.symbol || candidate.provider_symbol).toUpperCase();
    const hit = found.rows.find((r) => {
      if (String(r.symbol || '').toUpperCase() !== sym) return false;
      const name = String(r.name || r.instrument_name || r.description || '').toLowerCase();
      if (m.nameIncludes && !name.includes(m.nameIncludes)) return false;
      if (m.nameExcludes && name.includes(m.nameExcludes)) return false;
      if (m.list === 'cryptocurrencies' && m.exchange && !(Array.isArray(r.available_exchanges) && r.available_exchanges.includes(m.exchange))) return false;
      if (m.list === 'stocks' && m.mic && r.mic_code && r.mic_code !== m.mic) return false;
      if (m.list === 'symbol_search') {
        if (m.instrumentType && String(r.instrument_type || '').toLowerCase() !== m.instrumentType) return false;
        if (m.country && String(r.country || '') !== m.country) return false;
      }
      return true;
    });
    if (!hit) return { status: 'NOT_LISTED', evidence: { endpoint: found.endpoint, rows_checked: found.rows.length }, checked_at: checkedAt };
    const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, Array.isArray(o[k]) ? o[k].slice(0, 12) : o[k]]));
    return { status: 'VERIFIED', evidence: { endpoint: found.endpoint, record: pick(hit, ['symbol', 'name', 'instrument_name', 'category', 'description', 'currency_base', 'currency_quote', 'exchange', 'mic_code', 'country', 'currency', 'instrument_type', 'type', 'available_exchanges']) }, checked_at: checkedAt };
  }

  async function getInstruments({ list = 'forex_pairs', symbol, signal } = {}) {
    if (!REFERENCE[list]) throw new ProviderError('INVALID_REQUEST', { detail: 'unknown reference list' });
    const params = symbol ? { symbol: assertProviderSymbol(symbol) } : {};
    const json = await call(REFERENCE[list], params, { data: false, signal });
    return Array.isArray(json && json.data) ? json.data : [];
  }

  async function getCandles({ symbol, exchange = null, timeframe, from = null, to = null, limit = 300, signal } = {}) {
    const tf = normalizeTimeframe(timeframe);
    if (!tf) throw new ProviderError('INVALID_REQUEST', { detail: 'unsupported timeframe' });
    const params = { symbol: assertProviderSymbol(symbol), interval: TD_INTERVALS[tf], outputsize: String(assertLimit(limit, 5000)), order: 'asc', timezone: 'UTC', format: 'JSON' };
    if (exchange) params.exchange = assertProviderSymbol(exchange);
    if (from !== null) { if (!Number.isFinite(from)) throw new ProviderError('INVALID_REQUEST', { detail: 'bad from' }); params.start_date = fmtUtc(from); }
    if (to !== null) { if (!Number.isFinite(to)) throw new ProviderError('INVALID_REQUEST', { detail: 'bad to' }); params.end_date = fmtUtc(to); }
    const json = await call('/time_series', params, { signal });
    const meta = json && json.meta || {};
    if (meta.interval && meta.interval !== TD_INTERVALS[tf]) throw new ProviderError('BAD_RESPONSE', { detail: 'interval mismatch' });
    if (meta.symbol && String(meta.symbol).toUpperCase() !== symbol.toUpperCase()) throw new ProviderError('BAD_RESPONSE', { detail: 'symbol mismatch' });
    if (!Array.isArray(json.values)) throw new ProviderError(json.values === undefined ? 'EMPTY_RESPONSE' : 'BAD_RESPONSE');
    if (!json.values.length) throw new ProviderError('EMPTY_RESPONSE');
    const rows = json.values.map((v) => ({ time: v.datetime, open: v.open, high: v.high, low: v.low, close: v.close, volume: v.volume === undefined ? null : v.volume }));
    return { rows, meta: { provider_symbol: meta.symbol || symbol, exchange: meta.exchange || exchange || null, mic_code: meta.mic_code || null, instrument_type: meta.type || null, timezone: 'UTC' } };
  }

  async function getQuote({ symbol, exchange = null, signal } = {}) {
    const params = { symbol: assertProviderSymbol(symbol) };
    if (exchange) params.exchange = assertProviderSymbol(exchange);
    const json = await call('/quote', params, { signal });
    const price = Number(json && json.close);
    const tsSec = Number(json && (json.last_quote_at ?? json.timestamp));
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(tsSec)) throw new ProviderError('EMPTY_RESPONSE');
    return { price, bid: null, ask: null, timestamp: Math.round(tsSec * 1000), exchange: json.exchange || exchange || null, market_open: typeof json.is_market_open === 'boolean' ? json.is_market_open : null };
  }

  /** A real authenticated request that costs no data credits: GET /api_usage. */
  async function probe({ signal } = {}) {
    const json = await call('/api_usage', {}, { data: false, signal });
    plan = { category: typeof json.plan_category === 'string' ? json.plan_category.slice(0, 40) : null, limit: Number.isFinite(Number(json.plan_limit)) ? Number(json.plan_limit) : null, used: Number.isFinite(Number(json.current_usage)) ? Number(json.current_usage) : null };
    return plan;
  }

  return {
    id: 'twelve_data', configured, getCapabilities, getInstruments, verifyInstrument, getCandles, getQuote, probe,
    alignment: (instrument, tf) => (instrument.asset_class === 'INDICES' || instrument.asset_class === 'STOCKS') && (tf === 'H1' || tf === 'H4') ? 'none' : 'utc',
    getHealth: () => health.snapshot({ limits: limiter.stats(), queue: gate.stats(), plan }),
    secrets: () => (configured ? [key] : [])
  };
}
