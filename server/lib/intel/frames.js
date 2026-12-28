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
 * granularity; Yahoo daily candles open at the exchange's session start), so
 * candles from different providers are never merged.
 * ================================================================ */

import { parseYahooChart } from '../indices.js';
import { TF_SEC } from './engine.js';
import { sameCandlePeriod } from '../signalcontract.js';

export const SANITISED_PROVIDER_ERROR = 'Provider request failed; sensitive details suppressed.';

export function createFrameFetcher({ fetchCandlesByCode, fetchImpl = globalThis.fetch, clock = () => Date.now(), count = 300, cacheMs = 60000, log = () => {}, timeoutMs = 12000 } = {}) {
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

  async function derivFrame(code, tf, n, signal) {
    const sec = TF_SEC[tf];
    /* A closed candle is immutable. Keep a fetched series until the next candle boundary,
       with a bounded maximum TTL to refresh feeds that publish corrections. */
    const ttl = Math.max(Number(cacheMs) || 0, sec * 1000);
    return cached(`deriv|${code}|${tf}|${n}`, ttl, sec, async (sharedSignal) => {
      const candles = await bounded(inner => fetchCandlesByCode(code, sec, n, 1, { acrossClosures: true, signal: inner }), sharedSignal);
      return { candles: candles.map((c) => ({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volumeAvailable === false ? null : c.volume ?? null })), provider: 'deriv-public', source: 'Deriv public market data', fetchedAt: clock() };
    }, signal);
  }

  async function yahooDaily(code, signal) {
    return cached(`yahoo|${code}|1D`, 15 * 60000, 86400, async (sharedSignal) => {
      const r = await bounded(inner => fetchImpl('https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(code) + '?interval=1d&range=2y',
        { signal: inner, headers: { 'user-agent': 'Mozilla/5.0 (compatible; shelricktech-intel)' } }), sharedSignal);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const rows = parseYahooChart(await r.json());
      if (!Array.isArray(rows) || !rows.length) throw new Error('empty');
      return { candles: rows, provider: 'yahoo-public-daily', source: 'Yahoo Finance public daily data', fetchedAt: clock() };
    }, signal);
  }

  /** @returns {Promise<Record<string, object>>} one entry per requested timeframe */
  async function fetchFrames(instrument, timeframes, { count: n = count, signal } = {}) {
    const want = Math.max(60, Math.min(5000, Number(n) || count));
    const provider = (instrument.providers || []).find((p) => p.status === 'LISTED' || p.status === 'UNVERIFIED');
    const out = {};
    if (!provider) { for (const tf of timeframes) out[tf] = { error: 'NO_AVAILABLE_PROVIDER', provider: null }; return out; }
    let failures = 0;
    await Promise.all(timeframes.map(async (tf) => {
      if (!provider.timeframes.includes(tf)) { out[tf] = { error: 'TIMEFRAME_NOT_PUBLISHED_BY_PROVIDER', provider: provider.provider }; return; }
      try {
        out[tf] = provider.provider === 'deriv-public' ? await derivFrame(provider.code, tf, want, signal) : await yahooDaily(provider.code, signal);
      } catch (e) {
        if (e?.code === 'SCAN_CANCELLED' || signal?.aborted) throw e;
        failures++;
        const timeout = e?.name === 'TimeoutError' || e?.code === 'PROVIDER_TIMEOUT';
        log({ level: 'warn', scope: 'intel.frames', event: timeout ? 'provider_timeout' : 'provider_error', provider: provider.provider, symbol: instrument.id, timeframe: tf, message: timeout ? 'Provider request timed out.' : 'Provider request failed; sensitive details suppressed.' });
        out[tf] = { error: timeout ? 'PROVIDER_TIMEOUT' : SANITISED_PROVIDER_ERROR, provider: provider.provider };
      }
    }));
    const published = timeframes.filter((tf) => provider.timeframes.includes(tf)).length;
    return Object.defineProperty(out, '__allFailed', { value: published > 0 && failures === published, enumerable: false });
  }

  return { fetchFrames, stats: () => ({ ...counters, cached: cache.size, pending: pending.size }), clearCache: () => { cache.clear(); } };
}
