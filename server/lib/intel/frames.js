/* ================================================================
 * Market Intelligence — per-timeframe candle fetching (ANALYSIS ONLY)
 *
 * Normalises every provider to { time(sec, candle open, UTC), open, high, low,
 * close, volume } and returns, per timeframe, either
 *   { candles, source, provider, fetchedAt }  or  { error, provider }.
 * A provider that does not publish a timeframe returns an error for it; the
 * engine marks that row UNAVAILABLE. Nothing is resampled from another
 * provider or timeframe, and no candle is invented.
 *
 * Provider boundaries differ (Deriv candles open on UTC multiples of the
 * granularity; exchange-session providers open at the session start), so
 * candles from different providers are never merged.
 *
 * Provider selection is per timeframe: for each requested timeframe the
 * registry's providers are tried in preference order, restricted to those
 * that publish that timeframe and have a configured adapter. A provider
 * that fails falls through to the next candidate for that timeframe only;
 * a timeframe no provider publishes returns TIMEFRAME_NOT_SUPPORTED
 * explicitly — daily candles are never substituted for intraday ones.
 * (Previously every non-Deriv provider was routed through a Yahoo
 * daily-only function regardless of its identity or timeframes.)
 * ================================================================ */

import { TF_SEC } from './engine.js';
import { sameCandlePeriod, canonicalTimeframe, apiTimeframe } from '../signalcontract.js';
import { createProviderAdapters } from '../marketproviders.js';
import { canonicalProviderId } from '../universalregistry.js';

export const SANITISED_PROVIDER_ERROR = 'Provider request failed; sensitive details suppressed.';

const intelTfOf = (t) => apiTimeframe(t) || String(t || '');
const codeOfError = (e) => {
  if (e?.code === 'TIMEFRAME_NOT_SUPPORTED') return 'TIMEFRAME_NOT_SUPPORTED';
  if (e?.name === 'TimeoutError' || e?.code === 'PROVIDER_TIMEOUT') return 'PROVIDER_TIMEOUT';
  if (e?.code === 'PROVIDER_RATE_LIMITED') return 'PROVIDER_RATE_LIMITED';
  if (e?.code === 'PROVIDER_NOT_CONFIGURED') return 'PROVIDER_NOT_CONFIGURED';
  if (e?.code === 'EMPTY_CANDLES') return 'EMPTY_CANDLES';
  return 'PROVIDER_ERROR';
};

export function createFrameFetcher({ fetchCandlesByCode, fetchImpl = globalThis.fetch, clock = () => Date.now(), count = 300, cacheMs = 60000, log = () => {}, timeoutMs = 12000, env = process.env, adapters: injectedAdapters = null } = {}) {
  const adapters = injectedAdapters || createProviderAdapters({ env, fetchImpl, fetchCandlesByCode, clock });
  const providerHealth = new Map();
  const recordHealth = (pid, ok, code = null) => {
    if (!providerHealth.has(pid)) providerHealth.set(pid, { requests: 0, successes: 0, failures: 0, consecutiveFailures: 0, lastAttemptAt: null, lastSuccessAt: null, lastError: null, lastErrorAt: null });
    const h = providerHealth.get(pid);
    h.requests++; h.lastAttemptAt = clock();
    if (ok) { h.successes++; h.consecutiveFailures = 0; h.lastSuccessAt = clock(); }
    else { h.failures++; h.consecutiveFailures++; h.lastError = code; h.lastErrorAt = clock(); }
  };
  const cache = new Map(), pending = new Map();
  const counters = { requests: 0, cacheHits: 0, deduplicated: 0, failures: 0, timeouts: 0 };
  const cached = (key, ttl, sec, fn, signal) => {
    if (signal?.aborted) return Promise.reject(Object.assign(new Error('Scanner cancelled'), { code: 'SCAN_CANCELLED' }));
    const hit = cache.get(key), at = clock();
    if (hit && at - hit.at < ttl && sameCandlePeriod(hit.at, at, sec)) { counters.cacheHits++; return Promise.resolve(hit.value); }
    let entry = pending.get(key);
    if (entry?.controller.signal.aborted) { pending.delete(key); entry = null; }
    if (entry) counters.deduplicated++;
    else {
      counters.requests++;
      const controller = new AbortController();
      const promise = Promise.resolve().then(() => fn(controller.signal)).then(value => {
        if (controller.signal.aborted) throw Object.assign(new Error('Scanner cancelled'), { code: 'SCAN_CANCELLED' });
        cache.delete(key); cache.set(key, { at: clock(), value });
        if (cache.size > 2000) cache.delete(cache.keys().next().value);
        return value;
      }, e => { if (e?.code !== 'SCAN_CANCELLED') { counters.failures++; if (e?.name === 'TimeoutError' || e?.code === 'PROVIDER_TIMEOUT') counters.timeouts++; } throw e; })
        .finally(() => { if (pending.get(key) === entry) pending.delete(key); });
      entry = { promise, controller, users: 0 }; pending.set(key, entry);
    }
    entry.users++;
    return new Promise((resolve, reject) => {
      let settled = false;
      const off = () => signal?.removeEventListener?.('abort', abort);
      const finish = () => { if (settled) return false; settled = true; off(); entry.users--; return true; };
      const abort = () => { if (!finish()) return; if (!entry.users) entry.controller.abort(); reject(Object.assign(new Error('Scanner cancelled'), { code: 'SCAN_CANCELLED' })); };
      signal?.addEventListener?.('abort', abort, { once: true });
      entry.promise.then(value => { if (finish()) resolve(value); }, e => { if (finish()) reject(e); });
    });
  };

  function bounded(fn, signal) {
    if (signal?.aborted) return Promise.reject(Object.assign(new Error('Scanner cancelled'), { code: 'SCAN_CANCELLED' }));
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return fn(signal);
    return new Promise((resolve, reject) => {
      const controller = new AbortController(), timer = setTimeout(() => { const e = new Error('Provider request timed out'); e.name = 'TimeoutError'; e.code = 'PROVIDER_TIMEOUT'; reject(e); controller.abort(); }, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
      const abort = () => { clearTimeout(timer); controller.abort(); reject(Object.assign(new Error('Scanner cancelled'), { code: 'SCAN_CANCELLED' })); };
      signal?.addEventListener?.('abort', abort, { once: true });
      Promise.resolve().then(() => fn(controller.signal)).then(resolve, reject).finally(() => { clearTimeout(timer); signal?.removeEventListener?.('abort', abort); });
    });
  }

  async function providerFrame(providerEntry, tf, n, signal) {
    const pid = canonicalProviderId(providerEntry.provider);
    const adapter = adapters[pid];
    const sec = TF_SEC[tf] || TF_SEC[intelTfOf(tf)];
    /* A closed candle is immutable. Keep a fetched series until the next candle boundary,
       with a bounded maximum TTL to refresh feeds that publish corrections. Daily
       frames refresh every 15 minutes (as the previous daily path did). */
    const ttl = sec >= 86400 ? 15 * 60000 : Math.max(Number(cacheMs) || 0, (sec || 0) * 1000);
    const result = await cached(`${pid}|${providerEntry.code}|${tf}|${n}`, ttl, sec, async (sharedSignal) =>
      bounded(inner => adapter.fetchCandles({ providerSymbol: providerEntry.code, timeframe: canonicalTimeframe(tf) || tf, count: n, signal: inner, endpointType: providerEntry.endpointType || null }), sharedSignal), signal);
    return {
      candles: result.candles,
      provider: pid,
      source: pid === 'deriv-public' ? 'Deriv public market data' : (result.source || adapter.source || pid),
      fetchedAt: result.fetchedAt || clock()
    };
  }

  /** @returns {Promise<Record<string, object>>} one entry per requested timeframe */
  async function fetchFrames(instrument, timeframes, { count: n = count, signal } = {}) {
    const want = Math.max(60, Math.min(5000, Number(n) || count));
    const usable = (instrument.providers || []).filter((p) => !p.status || p.status === 'LISTED' || p.status === 'UNVERIFIED');
    const out = {};
    if (!usable.length) { for (const tf of timeframes) out[tf] = { error: 'NO_AVAILABLE_PROVIDER', provider: null }; return out; }
    let failures = 0, published = 0;
    await Promise.all(timeframes.map(async (tf) => {
      const intelTf = intelTfOf(tf);
      const candidates = usable.filter((p) => (p.timeframes || []).map(intelTfOf).includes(intelTf));
      if (!candidates.length) {
        out[tf] = { error: 'TIMEFRAME_NOT_SUPPORTED', provider: usable[0].provider };
        log({ level: 'warn', scope: 'intel.frames', event: 'timeframe_not_supported', provider: usable[0].provider, symbol: instrument.id, timeframe: tf, message: 'No configured provider publishes this timeframe for this instrument.' });
        return;
      }
      published++;
      let lastCode = 'PROVIDER_ERROR', lastProvider = candidates[0].provider, succeeded = false;
      for (const cand of candidates) {
        const pid = canonicalProviderId(cand.provider);
        const adapter = adapters[pid];
        if (!adapter || adapter.configured === false) { lastCode = 'PROVIDER_NOT_CONFIGURED'; lastProvider = cand.provider; continue; }
        try {
          out[tf] = await providerFrame(cand, tf, want, signal);
          recordHealth(pid, true);
          succeeded = true;
          break;
        } catch (e) {
          if (e?.code === 'SCAN_CANCELLED' || signal?.aborted) throw e;
          lastCode = codeOfError(e); lastProvider = cand.provider;
          recordHealth(pid, false, lastCode);
        }
      }
      if (!succeeded) {
        if (lastCode !== 'TIMEFRAME_NOT_SUPPORTED') failures++;
        const timeout = lastCode === 'PROVIDER_TIMEOUT';
        log({ level: 'warn', scope: 'intel.frames', event: timeout ? 'provider_timeout' : 'provider_error', provider: lastProvider, symbol: instrument.id, timeframe: tf, message: timeout ? 'Provider request timed out.' : 'Provider request failed; sensitive details suppressed.' });
        out[tf] = { error: lastCode === 'PROVIDER_ERROR' ? SANITISED_PROVIDER_ERROR : lastCode, provider: lastProvider };
      }
    }));
    return Object.defineProperty(out, '__allFailed', { value: published > 0 && failures === published, enumerable: false });
  }

  return { fetchFrames, stats: () => ({ ...counters, cached: cache.size, pending: pending.size, providers: Object.fromEntries([...providerHealth.entries()].map(([k, v]) => [k, { ...v }])) }), clearCache: () => { cache.clear(); } };
}
