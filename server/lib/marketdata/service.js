/* ================================================================
 * Market data — the one validated pipeline (ANALYSIS ONLY)
 *
 *   providers (adapters)  ->  normalizeCandles  ->  validateCandles  ->
 *   consumers (signal service, /api/market/*)
 *
 * Responsibilities:
 *   - configuration check at start-up (no secret values ever reported)
 *   - instrument x provider x timeframe routing from the catalogue, using
 *     only providers that are configured, offer the timeframe, and have not
 *     been shown NOT_LISTED / not entitled for it
 *   - same-instrument fallback only: candidates must share one `identity`;
 *     every fallback is logged; a fallback that disagrees with the last good
 *     series of the primary beyond tolerance is rejected; prices are never
 *     averaged or merged
 *   - caching with in-flight de-duplication, per-timeframe TTL
 *   - evidence: verification results, last validated data per timeframe,
 *     data-quality records and the fallback log
 * Nothing in this module can place, change or close an order.
 * ================================================================ */
import { CATALOGUE, COVERAGE_GROUPS, findInstrument } from './catalogue.js';
import { normalizeCandles, validateCandles, validateQuote, ANALYSABLE } from './candles.js';
import { sessionClosed } from './sessions.js';
import { normalizeTimeframe, MD_TF_ORDER, MD_TIMEFRAMES, MD_REFRESH_MS, timeframeCatalogue } from './timeframes.js';
import { ProviderError, redact, diagnosticOf } from './http.js';
import { intEnv } from './providers/base.js';
import { createTwelveDataAdapter } from './providers/twelvedata.js';
import { createFinnhubAdapter } from './providers/finnhub.js';
import { createAlphaVantageAdapter } from './providers/alphavantage.js';
import { createDerivAdapter } from './providers/deriv.js';
import { createYahooAdapter } from './providers/yahoo.js';

export const PROVIDER_IDS = Object.freeze(['twelve_data', 'deriv', 'yahoo', 'alpha_vantage', 'finnhub']);
export const READ_ONLY = Object.freeze({ mode: 'ANALYSIS_ONLY', executionAvailable: false, realExecution: false });
/** Maximum relative close-price difference between two sources of the SAME instrument. */
export const CROSS_CHECK_TOLERANCE = Object.freeze({ FOREX: 0.0005, METALS: 0.0015, INDICES: 0.0025, ENERGY: 0.003, CRYPTO: 0.004, STOCKS: 0.002 });
const VERIFY_TTL_MS = 6 * 3600_000;
const BLOCK_TTL_MS = 6 * 3600_000;
/** Quotes are cached separately from candles: a quote is one provider's latest price, reused for a few seconds so dashboards polling several surfaces share one upstream call. */
const QUOTE_TTL_MS = 5_000;
const TRADINGVIEW = Object.freeze({
  id: 'tradingview', name: 'TradingView', kind: 'chart_widget', role: 'embedded charts only', requires_key: false, configured: true,
  timeframes: [], candles: false, quote: false, news: false, asset_classes: [],
  notes: 'Charts are displayed with the TradingView widget. Its prices are not read by the server; a datafeed would need a licence, which is not configured.'
});

/** Start-up configuration check. Reports problems and booleans only — never a key or part of one. */
/* The Twelve Data key is documented under two names (TWELVE_DATA_API_KEY here, TWELVEDATA_API_KEY in the
   universal provider layer). Either one configures both, so a key set under the other name is not ignored. */
export function withKeyAliases(env = {}) {
  const e = env && typeof env === 'object' ? env : {};
  if (typeof e.TWELVE_DATA_API_KEY === 'string' && e.TWELVE_DATA_API_KEY.trim()) return e;
  return typeof e.TWELVEDATA_API_KEY === 'string' && e.TWELVEDATA_API_KEY.trim() ? { ...e, TWELVE_DATA_API_KEY: e.TWELVEDATA_API_KEY } : e;
}

export function validateMarketDataConfig(env = {}) {
  env = withKeyAliases(env);
  const problems = [];
  const pick = (name) => (typeof env[name] === 'string' ? env[name].trim() : '');
  const providerName = (name) => {
    const v = pick(name).toLowerCase().replace(/-/g, '_');
    if (!v) return null;
    if (!PROVIDER_IDS.includes(v)) { problems.push({ variable: name, problem: 'unknown provider; expected one of ' + PROVIDER_IDS.join(', ') }); return null; }
    return v;
  };
  const num = (name, def, min, max) => {
    const raw = pick(name);
    if (!raw) return def;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) { problems.push({ variable: name, problem: 'must be an integer between ' + min + ' and ' + max }); return def; }
    return n;
  };
  const keyState = (name) => {
    const v = pick(name);
    if (!v) return 'missing';
    if (v.length < 8 || /\s/.test(v)) { problems.push({ variable: name, problem: 'value does not look like an API key' }); return 'malformed'; }
    return 'present';
  };
  const keys = { TWELVE_DATA_API_KEY: keyState('TWELVE_DATA_API_KEY'), FINNHUB_API_KEY: keyState('FINNHUB_API_KEY'), ALPHA_VANTAGE_API_KEY: keyState('ALPHA_VANTAGE_API_KEY') };
  const primary = providerName('MARKET_DATA_PRIMARY_PROVIDER');
  const fallback = providerName('MARKET_DATA_FALLBACK_PROVIDER');
  const keyFor = { twelve_data: 'TWELVE_DATA_API_KEY', finnhub: 'FINNHUB_API_KEY', alpha_vantage: 'ALPHA_VANTAGE_API_KEY' };
  for (const [label, p] of [['MARKET_DATA_PRIMARY_PROVIDER', primary], ['MARKET_DATA_FALLBACK_PROVIDER', fallback]]) {
    if (p && keyFor[p] && keys[keyFor[p]] !== 'present') problems.push({ variable: label, problem: p + ' is selected but ' + keyFor[p] + ' is not set' });
  }
  if (primary && fallback && primary === fallback) problems.push({ variable: 'MARKET_DATA_FALLBACK_PROVIDER', problem: 'same as the primary provider' });
  return {
    ok: problems.length === 0,
    problems,
    keys,
    primary: primary || (keys.TWELVE_DATA_API_KEY === 'present' ? 'twelve_data' : 'deriv'),
    fallback: fallback || null,
    timeoutMs: num('MARKET_DATA_TIMEOUT_MS', 10_000, 1000, 60_000),
    cacheTtlMs: num('MARKET_DATA_CACHE_TTL_MS', null, 0, 3_600_000),
    maxConcurrency: num('MARKET_DATA_MAX_CONCURRENCY', 2, 1, 16)
  };
}

/** Compare two validated series of the same instrument on shared candle times (dates for D1). */
export function crossCheck(a, b, tolerance, timeframe) {
  const keyOf = (c) => (timeframe === 'D1' ? Math.floor(c.timestamp / 86_400_000) : c.timestamp);
  const mapB = new Map(b.filter((c) => c.is_complete).map((c) => [keyOf(c), c]));
  let compared = 0, maxDiff = 0, at = null;
  for (const c of a.filter((x) => x.is_complete).slice(-20)) {
    const o = mapB.get(keyOf(c));
    if (!o) continue;
    compared++;
    const d = Math.abs(c.close - o.close) / Math.max(Math.abs(o.close), 1e-12);
    if (d > maxDiff) { maxDiff = d; at = c.timestamp; }
  }
  return { compared, max_relative_difference: compared ? maxDiff : null, at, tolerance, agrees: compared === 0 ? null : maxDiff <= tolerance };
}

export function createMarketDataService({ env = {}, fetchImpl = globalThis.fetch, feed = null, now = () => Date.now(), log = () => {}, sleep, adapters = null, environment = 'local-process' } = {}) {
  env = withKeyAliases(env);
  const config = validateMarketDataConfig(env);
  const list = adapters || [
    createTwelveDataAdapter({ fetchImpl, env, now, sleep, timeoutMs: config.timeoutMs }),
    createDerivAdapter({ feed: feed || {}, env, now }),
    createYahooAdapter({ fetchImpl, env, now, sleep, timeoutMs: config.timeoutMs }),
    createAlphaVantageAdapter({ fetchImpl, env, now, sleep, timeoutMs: config.timeoutMs }),
    createFinnhubAdapter({ fetchImpl, env, now, sleep, timeoutMs: config.timeoutMs })
  ];
  const byId = new Map(list.map((a) => [a.id, a]));
  const secrets = () => list.flatMap((a) => (typeof a.secrets === 'function' ? a.secrets() : []));
  const safeLog = (entry) => { try { log(JSON.parse(redact(JSON.stringify(entry), secrets()))); } catch { /* logging never breaks a request */ } };

  const verification = new Map(); //  symbol|provider -> {status, evidence, checked_at, error}
  const tfState = new Map(); //       symbol|provider|tf -> {status: LIVE|ENTITLEMENT_REQUIRED|UNSUPPORTED|FAILED, at, quality, code}
  const lastGood = new Map(); //      symbol|provider|tf -> {at, candles}
  const quality = new Map(); //       symbol|tf -> latest quality record
  const fallbackLog = [];
  const cache = new Map();
  const inFlight = new Map();
  const quoteCache = new Map();
  const quoteInFlight = new Map();
  let lastVerifyRun = null, lastProbeRun = 0;

  if (!config.ok) safeLog({ level: 'warn', scope: 'marketdata', event: 'config_problems', problems: config.problems });

  const order = () => {
    const out = [];
    for (const p of [config.primary, config.fallback, ...PROVIDER_IDS]) if (p && !out.includes(p)) out.push(p);
    return out;
  };
  const caps = (id) => { const a = byId.get(id); return a ? a.getCapabilities() : null; };
  const candidateTimeframes = (cand) => {
    const c = caps(cand.provider);
    if (!c || !c.configured || !c.candles) return [];
    return MD_TF_ORDER.filter((tf) => c.timeframes.includes(tf) && (!cand.timeframes || cand.timeframes.includes(tf)));
  };
  const blocked = (inst, cand, tf) => {
    const s = tfState.get(inst.symbol + '|' + cand.provider + '|' + tf);
    return s && (s.status === 'ENTITLEMENT_REQUIRED' || s.status === 'UNSUPPORTED') && now() - s.at < BLOCK_TTL_MS ? s.status : null;
  };
  const verified = (inst, cand) => verification.get(inst.symbol + '|' + cand.provider) || null;

  /** Why a candidate cannot serve a timeframe right now, or null when it can be tried. */
  function exclusion(inst, cand, tf) {
    const c = caps(cand.provider);
    if (!c) return 'PROVIDER_NOT_AVAILABLE_HERE';
    if (!c.configured) return 'NOT_CONFIGURED';
    if (!c.candles) return 'NO_CANDLE_ENTITLEMENT';
    if (!candidateTimeframes(cand).includes(tf)) return 'TIMEFRAME_NOT_OFFERED';
    const v = verified(inst, cand);
    if (v && v.status === 'NOT_LISTED' && now() - v.checked_at < VERIFY_TTL_MS) return 'NOT_LISTED';
    const b = blocked(inst, cand, tf);
    if (b) return b === 'ENTITLEMENT_REQUIRED' ? 'ENTITLEMENT_REQUIRED' : 'TIMEFRAME_NOT_PUBLISHED';
    if (coolingMs(cand.provider) > 0) return 'COOLING_DOWN';
    return null;
  }

  /** Remaining circuit-breaker pause for a provider after repeated rate limits or outages (0 = may be asked). */
  function coolingMs(id) {
    const h = byId.get(id)?.getHealth?.();
    return h && h.circuitOpenUntil ? Math.max(0, h.circuitOpenUntil - now()) : 0;
  }

  /** Ordered same-identity route for one instrument and timeframe. */
  function route(inst, tf, { provider = null } = {}) {
    const excluded = [];
    let usable = [];
    for (const cand of inst.candidates) {
      if (provider && cand.provider !== provider) continue;
      const why = exclusion(inst, cand, tf);
      if (why === 'COOLING_DOWN') {
        const h = byId.get(cand.provider).getHealth();
        excluded.push({ provider: cand.provider, reason: why, retry_in_ms: coolingMs(cand.provider), last_error: h.lastErrorDetail || (h.lastError ? { code: h.lastError } : null) });
      } else if (why) excluded.push({ provider: cand.provider, reason: why }); else usable.push(cand);
    }
    const rank = order();
    usable.sort((x, y) => rank.indexOf(x.provider) - rank.indexOf(y.provider));
    if (usable.length) { const identity = usable[0].identity; const other = usable.filter((c) => c.identity !== identity); usable = usable.filter((c) => c.identity === identity); for (const c of other) excluded.push({ provider: c.provider, reason: 'DIFFERENT_INSTRUMENT_IDENTITY' }); }
    return { candidates: usable, excluded };
  }

  const ttlFor = (tf) => (config.cacheTtlMs !== null ? config.cacheTtlMs : MD_REFRESH_MS[tf]);

  function recordQuality(inst, tf, out) {
    quality.set(inst.symbol + '|' + tf, { symbol: inst.symbol, asset_class: inst.asset_class, timeframe: tf, provider: out.provider, quality_status: out.quality_status, reasons: out.reasons.map((r) => r.code), last_complete_timestamp: out.last_complete_timestamp, checked_at: out.retrieved_at, fallback_used: !!out.fallback });
  }

  async function fetchFrom(inst, cand, tf, limit) {
    const adapter = byId.get(cand.provider);
    const passExchange = cand.provider === 'twelve_data' && (inst.asset_class === 'CRYPTO' || inst.asset_class === 'STOCKS') && cand.exchange;
    const res = await adapter.getCandles({ symbol: cand.provider_symbol, exchange: passExchange ? cand.exchange : null, timeframe: tf, limit });
    const retrievedAt = now();
    const normal = normalizeCandles(res.rows, { instrument: inst, candidate: { ...cand, exchange: res.meta?.exchange || cand.exchange }, timeframe: tf, provider: cand.provider, retrievedAt, nowMs: retrievedAt });
    const alignment = typeof adapter.alignment === 'function' ? adapter.alignment(inst, tf) : 'utc';
    const v = validateCandles(normal, { instrument: inst, timeframe: tf, provider: cand.provider, nowMs: retrievedAt, alignment });
    return { v, meta: res.meta || {}, retrievedAt };
  }

  async function loadCandles(inst, tf, limit, provider) {
    const { candidates, excluded } = route(inst, tf, { provider });
    const base = { symbol: inst.symbol, canonical_symbol: inst.canonical, asset_class: inst.asset_class, timeframe: tf, ...READ_ONLY };
    if (!candidates.length) {
      const allMissingKey = excluded.length && excluded.every((e) => e.reason === 'NOT_CONFIGURED');
      const cooling = excluded.filter((e) => e.reason === 'COOLING_DOWN');
      const reason = cooling.length
        ? { code: 'PROVIDER_COOLING_DOWN', detail: cooling.map((e) => e.provider + ' paused for ' + Math.ceil(e.retry_in_ms / 1000) + ' s after ' + (e.last_error?.code || 'failures')).join('; ') + '.' }
        : { code: allMissingKey ? 'NO_CONFIGURED_PROVIDER' : 'NO_PROVIDER_FOR_TIMEFRAME', detail: 'No configured, verified provider publishes ' + inst.symbol + ' on ' + tf + '.' };
      const out = { ...base, provider: null, quality_status: allMissingKey || cooling.length ? 'PROVIDER_UNAVAILABLE' : 'UNSUPPORTED', reasons: [reason], excluded, candles: [], attempts: [], fallback: null, retrieved_at: now(), last_complete_timestamp: null };
      recordQuality(inst, tf, out);
      return out;
    }
    const attempts = [];
    let failed = null;
    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      const key = inst.symbol + '|' + cand.provider + '|' + tf;
      try {
        const { v, meta, retrievedAt } = await fetchFrom(inst, cand, tf, limit);
        attempts.push({ provider: cand.provider, outcome: v.quality_status });
        let fallback = null;
        if (i > 0) {
          fallback = { used: true, from: candidates[0].provider, to: cand.provider, identity: cand.identity, reason: attempts[0].code || attempts[0].outcome };
          const prior = lastGood.get(inst.symbol + '|' + candidates[0].provider + '|' + tf);
          if (prior && now() - prior.at < MD_TIMEFRAMES[tf] * 2000 + 300_000 && ANALYSABLE.includes(v.quality_status)) {
            const check = crossCheck(v.candles, prior.candles, CROSS_CHECK_TOLERANCE[inst.asset_class] ?? 0.002, tf);
            fallback.cross_check = check;
            if (check.agrees === false) {
              v.reasons.push({ code: 'PROVIDER_DISAGREEMENT', detail: 'The fallback source differs from the last good primary series by more than the tolerance; it is rejected, not averaged.' });
              v.quality_status = 'INVALID';
              v.candles = v.candles.map((c) => ({ ...c, quality_status: c.is_complete ? 'INVALID' : 'PENDING' }));
              attempts[attempts.length - 1].outcome = 'INVALID';
            }
          }
          const entry = { at: now(), symbol: inst.symbol, timeframe: tf, ...fallback, accepted: ANALYSABLE.includes(v.quality_status) };
          fallbackLog.push(entry); if (fallbackLog.length > 200) fallbackLog.shift();
          safeLog({ level: 'info', scope: 'marketdata', event: 'fallback', ...entry });
        }
        const out = { ...base, provider: cand.provider, provider_symbol: meta.provider_symbol || cand.provider_symbol, exchange: meta.exchange || cand.exchange || null, identity: cand.identity, quality_status: v.quality_status, reasons: v.reasons, candles: v.candles, stats: v.stats, freshness: v.freshness, last_complete_timestamp: v.last_complete_timestamp, retrieved_at: retrievedAt, attempts, fallback, excluded, validation_rules: v.rules };
        if (ANALYSABLE.includes(v.quality_status)) {
          tfState.set(key, { status: 'LIVE', at: retrievedAt, quality: v.quality_status });
          lastGood.set(key, { at: retrievedAt, candles: v.candles });
          recordQuality(inst, tf, out);
          return out;
        }
        tfState.set(key, { status: 'FAILED', at: retrievedAt, quality: v.quality_status });
        attempts[attempts.length - 1].code = v.quality_status;
        failed = failed || out;
      } catch (e) {
        const code = e instanceof ProviderError ? e.code : 'BAD_RESPONSE';
        attempts.push({ provider: cand.provider, outcome: 'ERROR', code, ...(e?.retryAfterMs ? { retry_after_ms: e.retryAfterMs } : {}), diagnostic: e instanceof ProviderError ? diagnosticOf(e) : { code, detail: 'adapter error' } });
        if (code === 'ENTITLEMENT_REQUIRED') tfState.set(key, { status: 'ENTITLEMENT_REQUIRED', at: now(), code });
        else if (code === 'UNSUPPORTED_INSTRUMENT') tfState.set(key, { status: 'UNSUPPORTED', at: now(), code });
        else tfState.set(key, { status: 'FAILED', at: now(), code });
        if (!(e instanceof ProviderError)) safeLog({ level: 'error', scope: 'marketdata', event: 'adapter_bug', provider: cand.provider, message: String(e?.message || e).slice(0, 160) });
      }
    }
    if (failed) { const out = { ...failed, attempts }; recordQuality(inst, tf, out); return out; }
    const codes = attempts.map((a) => a.code);
    const unsupported = codes.every((c) => c === 'UNSUPPORTED_INSTRUMENT' || c === 'ENTITLEMENT_REQUIRED');
    const out = { ...base, provider: null, quality_status: unsupported && codes.every((c) => c === 'UNSUPPORTED_INSTRUMENT') ? 'UNSUPPORTED' : 'PROVIDER_UNAVAILABLE', reasons: attempts.map((a) => ({ code: a.code, detail: a.provider + ': ' + new ProviderError(a.code).message })), candles: [], attempts, fallback: null, excluded, retrieved_at: now(), last_complete_timestamp: null };
    recordQuality(inst, tf, out);
    return out;
  }

  function badRequest(code, detail) { const e = new Error(detail); e.status = 400; e.code = code; return e; }

  async function candles({ symbol, timeframe, limit = 300, provider = null } = {}) {
    const inst = findInstrument(symbol);
    if (!inst) throw badRequest('UNKNOWN_INSTRUMENT', 'Unknown instrument.');
    const tf = normalizeTimeframe(timeframe);
    if (!tf) throw badRequest('UNSUPPORTED_TIMEFRAME', 'Timeframe must be one of ' + MD_TF_ORDER.join(', ') + '.');
    const n = Number(limit);
    if (!Number.isInteger(n) || n < 1 || n > 1000) throw badRequest('INVALID_LIMIT', 'limit must be an integer between 1 and 1000.');
    const prov = provider ? String(provider).toLowerCase() : null;
    if (prov && !PROVIDER_IDS.includes(prov)) throw badRequest('UNKNOWN_PROVIDER', 'Unknown provider.');
    const key = inst.symbol + '|' + tf + '|' + n + '|' + (prov || '');
    const hit = cache.get(key);
    if (hit && now() - hit.at < ttlFor(tf)) return { ...hit.value, cache: 'hit' };
    if (inFlight.has(key)) return { ...(await inFlight.get(key)), cache: 'shared' };
    const p = loadCandles(inst, tf, n, prov).then((value) => {
      if (ANALYSABLE.includes(value.quality_status)) cache.set(key, { at: now(), value });
      while (cache.size > 300) cache.delete(cache.keys().next().value);
      return value;
    }).finally(() => inFlight.delete(key));
    inFlight.set(key, p);
    return { ...(await p), cache: 'miss' };
  }

  async function quote(args = {}) {
    const inst0 = findInstrument(args.symbol);
    const prov0 = args.provider ? String(args.provider).toLowerCase() : null;
    const key = inst0 && (!prov0 || PROVIDER_IDS.includes(prov0)) ? inst0.symbol + '|' + (prov0 || '') : null;
    if (key) {
      const hit = quoteCache.get(key);
      if (hit && now() - hit.at < QUOTE_TTL_MS) return { ...hit.value, cache: 'hit' };
      if (quoteInFlight.has(key)) return { ...(await quoteInFlight.get(key)), cache: 'shared' };
    }
    const p = loadQuote(args).then((value) => {
      if (key && (value.quality_status === 'VALID' || value.quality_status === 'MARKET_CLOSED')) {
        quoteCache.set(key, { at: now(), value });
        while (quoteCache.size > 200) quoteCache.delete(quoteCache.keys().next().value);
      }
      return value;
    }).finally(() => { if (key) quoteInFlight.delete(key); });
    if (key) quoteInFlight.set(key, p);
    return { ...(await p), cache: 'miss' };
  }

  async function loadQuote({ symbol, provider = null } = {}) {
    const inst = findInstrument(symbol);
    if (!inst) throw badRequest('UNKNOWN_INSTRUMENT', 'Unknown instrument.');
    const prov = provider ? String(provider).toLowerCase() : null;
    if (prov && !PROVIDER_IDS.includes(prov)) throw badRequest('UNKNOWN_PROVIDER', 'Unknown provider.');
    const rank = order();
    let cands = inst.candidates.filter((c) => (!prov || c.provider === prov) && caps(c.provider)?.configured && caps(c.provider)?.quote && !(verified(inst, c)?.status === 'NOT_LISTED'));
    cands.sort((x, y) => rank.indexOf(x.provider) - rank.indexOf(y.provider));
    if (cands.length) cands = cands.filter((c) => c.identity === cands[0].identity);
    const attempts = [];
    const closedNow = sessionClosed(inst, now() / 1000);
    for (const cand of cands) {
      try {
        const q = await byId.get(cand.provider).getQuote({ symbol: cand.provider_symbol, exchange: cand.provider === 'twelve_data' && (inst.asset_class === 'CRYPTO' || inst.asset_class === 'STOCKS') ? cand.exchange : null });
        const check = validateQuote(q, { nowMs: now(), maxAgeMs: q.timestamp_granularity === 'day' ? 0 : 120_000, marketClosed: q.market_open === false ? true : closedNow });
        attempts.push({ provider: cand.provider, outcome: check.quality_status });
        if (check.quality_status === 'VALID' || check.quality_status === 'MARKET_CLOSED' || cand === cands[cands.length - 1]) {
          return { symbol: inst.symbol, canonical_symbol: inst.canonical, asset_class: inst.asset_class, provider: cand.provider, provider_symbol: cand.provider_symbol, identity: cand.identity, exchange: q.exchange || cand.exchange || null, price: q.price, bid: q.bid, ask: q.ask, timestamp: q.timestamp, retrieved_at: now(), quality_status: check.quality_status, reason: check.reason, age_ms: check.age_ms ?? null, attempts, ...READ_ONLY };
        }
      } catch (e) { attempts.push({ provider: cand.provider, outcome: 'ERROR', code: e instanceof ProviderError ? e.code : 'BAD_RESPONSE' }); }
    }
    return { symbol: inst.symbol, canonical_symbol: inst.canonical, asset_class: inst.asset_class, provider: null, price: null, quality_status: cands.length ? 'PROVIDER_UNAVAILABLE' : 'UNSUPPORTED', reason: cands.length ? 'ALL_PROVIDERS_FAILED' : 'NO_QUOTE_PROVIDER', attempts, retrieved_at: now(), ...READ_ONLY };
  }

  async function verifyAll({ symbols = null, force = false } = {}) {
    const targets = symbols ? symbols.map(findInstrument).filter(Boolean) : CATALOGUE;
    const jobs = new Map();
    for (const inst of targets) for (const cand of inst.candidates) {
      const a = byId.get(cand.provider);
      if (!a || typeof a.verifyInstrument !== 'function') continue;
      const prev = verified(inst, cand);
      if (!force && prev && prev.status !== 'UNVERIFIED' && now() - prev.checked_at < VERIFY_TTL_MS) continue;
      if (!jobs.has(cand.provider)) jobs.set(cand.provider, []);
      jobs.get(cand.provider).push([inst, cand]);
    }
    let checked = 0;
    await Promise.all([...jobs.entries()].map(async ([id, items]) => {
      for (const [inst, cand] of items) {
        const r = await byId.get(id).verifyInstrument(cand).catch(() => ({ status: 'UNVERIFIED', error: 'BAD_RESPONSE', evidence: null, checked_at: now() }));
        verification.set(inst.symbol + '|' + id, r);
        checked++;
        if (r.error === 'RATE_LIMITED' || r.error === 'AUTH_FAILED' || r.error === 'NOT_CONFIGURED') break; // stop spending a budget that is used up or keys that do not work
      }
    }));
    lastVerifyRun = { at: now(), checked };
    return lastVerifyRun;
  }

  /** Per-candidate evidence-based status. "LIVE" requires validated candles from that provider. */
  function candidateView(inst, cand) {
    const c = caps(cand.provider);
    const v = verified(inst, cand);
    const tfs = candidateTimeframes(cand);
    const perTf = MD_TF_ORDER.map((tf) => {
      const s = tfState.get(inst.symbol + '|' + cand.provider + '|' + tf);
      return { timeframe: tf, offered: tfs.includes(tf), state: s ? s.status : (tfs.includes(tf) ? 'NOT_TESTED' : 'NOT_OFFERED'), at: s ? s.at : null, detail: s ? (s.quality || s.code || null) : null };
    });
    const live = perTf.some((t) => t.state === 'LIVE');
    let status;
    if (!c) status = 'PROVIDER_NOT_AVAILABLE_HERE';
    else if (!c.configured) status = 'NOT_CONFIGURED';
    else if (live) status = 'LIVE';
    else if (v && v.status === 'NOT_LISTED') status = 'NOT_LISTED';
    else if (v && v.status === 'VERIFIED') status = 'LISTED';
    else status = 'UNVERIFIED';
    return { provider: cand.provider, provider_symbol: cand.provider_symbol, exchange: cand.exchange || null, identity: cand.identity, status, verification: v ? { status: v.status, checked_at: v.checked_at, error: v.error || null, evidence: v.evidence } : null, candles: !!(c && c.candles), quote: !!(c && c.quote), timeframes: perTf };
  }

  function instrumentView(inst) {
    const providers = inst.candidates.map((cand) => candidateView(inst, cand));
    const advertised = MD_TF_ORDER.map((tf) => {
      const isLive = (cand) => tfState.get(inst.symbol + '|' + cand.provider + '|' + tf)?.status === 'LIVE';
      const listed = inst.candidates.filter((cand) => !exclusion(inst, cand, tf) && (verified(inst, cand)?.status === 'VERIFIED' || isLive(cand)));
      return { timeframe: tf, providers: listed.map((c) => c.provider), live_confirmed: listed.some(isLive) };
    }).filter((t) => t.providers.length);
    const statuses = providers.map((p) => p.status);
    const support = statuses.includes('LIVE') ? 'LIVE' : statuses.includes('LISTED') ? 'LISTED_NOT_TESTED' : statuses.includes('UNVERIFIED') ? 'UNVERIFIED' : statuses.every((s) => s === 'NOT_CONFIGURED' || s === 'PROVIDER_NOT_AVAILABLE_HERE') ? 'NO_CONFIGURED_PROVIDER' : 'UNAVAILABLE';
    return { symbol: inst.symbol, canonical_symbol: inst.canonical, name: inst.name, asset_class: inst.asset_class, instrument_type: inst.instrument_type, quote_currency: inst.quote_currency, note: inst.note || null, support_status: support, timeframes: advertised, providers, last_quality: MD_TF_ORDER.map((tf) => quality.get(inst.symbol + '|' + tf)).filter(Boolean) };
  }

  function instruments({ assetClass = null } = {}) {
    const rows = CATALOGUE.filter((i) => !assetClass || i.asset_class === assetClass).map(instrumentView);
    return { generated_at: now(), environment, last_verification: lastVerifyRun, groups: COVERAGE_GROUPS, instruments: rows, ...READ_ONLY };
  }

  function instrument(symbol) { const inst = findInstrument(symbol); return inst ? instrumentView(inst) : null; }

  function providers() {
    return { generated_at: now(), environment, config: { ok: config.ok, problems: config.problems, keys: config.keys, primary: config.primary, fallback: config.fallback, timeout_ms: config.timeoutMs, cache_ttl_ms: config.cacheTtlMs, max_concurrency: config.maxConcurrency }, providers: [...list.map((a) => ({ ...a.getCapabilities(), health: a.getHealth() })), { ...TRADINGVIEW, health: null }], ...READ_ONLY };
  }

  async function health({ check = false } = {}) {
    if (check && now() - lastProbeRun > 60_000) {
      lastProbeRun = now();
      await Promise.all(list.map(async (a) => { if (a.configured && typeof a.probe === 'function') { try { await a.probe(); } catch { /* recorded by the adapter's health */ } } }));
    }
    const rows = list.map((a) => a.getHealth());
    return { generated_at: now(), environment, checked: !!check, providers: rows, note: 'CONNECTED means a real request to the provider succeeded; a configured key alone is reported as NOT_CHECKED.', ...READ_ONLY };
  }

  function dataQuality() {
    return { generated_at: now(), records: [...quality.values()].sort((a, b) => (b.checked_at || 0) - (a.checked_at || 0)), fallbacks: fallbackLog.slice(-50).reverse(), ...READ_ONLY };
  }

  async function news({ category = 'general', limit = 30 } = {}) {
    const a = byId.get('finnhub');
    if (!a || !a.configured) return { provider: 'finnhub', status: 'NOT_CONFIGURED', items: [] };
    try { return { provider: 'finnhub', status: 'OK', items: await a.getNews({ category, limit }), retrieved_at: now() }; }
    catch (e) { return { provider: 'finnhub', status: e instanceof ProviderError ? e.code : 'PROVIDER_UNAVAILABLE', items: [] }; }
  }

  /**
   * Read-only live diagnostic for one instrument: one candle request per timeframe, run independently
   * (a failing M1 never blocks H1 or D1), each reporting provider, candle count, last closed candle,
   * data age, request duration, error code with transport facts, and analysis readiness. Uses the
   * shared candles() path, so it is served from the same cache and in-flight de-duplication as every
   * dashboard read. No credential, URL query or provider body is ever included.
   */
  async function diagnostics({ symbol, timeframes = null, limit = 250 } = {}) {
    const inst = findInstrument(symbol);
    if (!inst) throw badRequest('UNKNOWN_INSTRUMENT', 'Unknown instrument.');
    const tfs = (timeframes && timeframes.length ? timeframes : MD_TF_ORDER).map((t) => normalizeTimeframe(t));
    if (tfs.some((t) => !t)) throw badRequest('UNSUPPORTED_TIMEFRAME', 'Timeframe must be one of ' + MD_TF_ORDER.join(', ') + '.');
    const startedAt = now();
    const rows = await Promise.all(tfs.map(async (tf) => {
      const t0 = Date.now();
      let r;
      try { r = await candles({ symbol: inst.symbol, timeframe: tf, limit }); }
      catch (e) { return { timeframe: tf, readiness: 'ERROR', quality_status: 'PROVIDER_UNAVAILABLE', error: diagnosticOf(e), duration_ms: Date.now() - t0 }; }
      const complete = (r.candles || []).filter((c) => c.is_complete);
      const lastClosed = complete.length ? complete[complete.length - 1].timestamp : (r.last_complete_timestamp || null);
      const failed = (r.attempts || []).filter((a) => a.outcome === 'ERROR' || (a.code && !ANALYSABLE.includes(a.outcome)));
      return {
        timeframe: tf,
        readiness: ANALYSABLE.includes(r.quality_status) ? 'READY' : r.quality_status,
        quality_status: r.quality_status,
        provider: r.provider || null,
        provider_symbol: r.provider_symbol || null,
        candle_count: (r.candles || []).length,
        closed_candle_count: complete.length,
        last_closed_candle: lastClosed,
        data_age_ms: lastClosed ? Math.max(0, now() - lastClosed) : null,
        duration_ms: Date.now() - t0,
        cache: r.cache || null,
        reasons: (r.reasons || []).map((x) => x.code),
        attempts: (r.attempts || []).map((a) => ({ provider: a.provider, outcome: a.outcome, code: a.code || null, diagnostic: a.diagnostic || null })),
        excluded: r.excluded || [],
        error: failed.length ? (failed[failed.length - 1].diagnostic || { code: failed[failed.length - 1].code })
          : ANALYSABLE.includes(r.quality_status) ? null
          : ((r.excluded || []).find((e) => e.reason === 'COOLING_DOWN')?.last_error || { code: r.reasons?.[0]?.code || r.quality_status, detail: r.reasons?.[0]?.detail || null })
      };
    }));
    const ready = rows.filter((r) => r.readiness === 'READY').length;
    return {
      generated_at: now(), environment, symbol: inst.symbol, canonical_symbol: inst.canonical, asset_class: inst.asset_class,
      instrument: instrumentView(inst), timeframes: rows, ready_timeframes: ready, total_timeframes: rows.length,
      providers: list.map((a) => a.getHealth()), duration_ms: now() - startedAt,
      note: 'Live read through the shared market-data pipeline. READY means validated closed candles were returned now; nothing is estimated.',
      ...READ_ONLY
    };
  }

  return { config, candles, quote, verifyAll, diagnostics, instruments, instrument, providers, health, dataQuality, news, timeframes: () => ({ timeframes: timeframeCatalogue(), ...READ_ONLY }), adapter: (id) => byId.get(id) || null, findInstrument };
}
