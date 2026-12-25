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

export const SANITISED_PROVIDER_ERROR = 'Provider request failed; sensitive details suppressed.';

export function createFrameFetcher({ fetchCandlesByCode, fetchImpl = globalThis.fetch, clock = () => Date.now(), count = 300, cacheMs = 60000, log = () => {} } = {}) {
  const cache = new Map();
  const cached = async (key, ttl, fn) => {
    const hit = cache.get(key);
    if (hit && clock() - hit.at < ttl) return hit.value;
    const value = await fn();
    cache.set(key, { at: clock(), value });
    if (cache.size > 2000) cache.delete(cache.keys().next().value);
    return value;
  };

  async function derivFrame(code, tf, n) {
    const sec = TF_SEC[tf];
    /* acrossClosures: the newest `count` candles even across weekends (lib/derivfeed.js). One retry inside the
       fetcher; the scanner adds its own backoff and circuit breaker around the whole instrument. */
    const candles = await cached(`deriv|${code}|${tf}|${n}`, Math.min(cacheMs, sec * 500), () => fetchCandlesByCode(code, sec, n, 1, { acrossClosures: true }));
    return { candles: candles.map((c) => ({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close, volume: null })), provider: 'deriv-public', source: 'Deriv public market data', fetchedAt: clock() };
  }

  async function yahooDaily(code) {
    return cached(`yahoo|${code}|1D`, 15 * 60000, async () => {
      const r = await fetchImpl('https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(code) + '?interval=1d&range=2y',
        { signal: AbortSignal.timeout(9000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; shelricktech-intel)' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const rows = parseYahooChart(await r.json());
      if (!Array.isArray(rows) || !rows.length) throw new Error('empty');
      return { candles: rows, provider: 'yahoo-public-daily', source: 'Yahoo Finance public daily data', fetchedAt: clock() };
    });
  }

  /** @returns {Promise<Record<string, object>>} one entry per requested timeframe */
  async function fetchFrames(instrument, timeframes, { count: n = count } = {}) {
    const want = Math.max(60, Math.min(5000, Number(n) || count));
    const provider = (instrument.providers || []).find((p) => p.status === 'LISTED' || p.status === 'UNVERIFIED');
    const out = {};
    if (!provider) { for (const tf of timeframes) out[tf] = { error: 'NO_AVAILABLE_PROVIDER', provider: null }; return out; }
    let failures = 0;
    await Promise.all(timeframes.map(async (tf) => {
      if (!provider.timeframes.includes(tf)) { out[tf] = { error: 'TIMEFRAME_NOT_PUBLISHED_BY_PROVIDER', provider: provider.provider }; return; }
      try {
        out[tf] = provider.provider === 'deriv-public' ? await derivFrame(provider.code, tf, want) : await yahooDaily(provider.code);
      } catch (e) {
        failures++;
        log({ level: 'warn', scope: 'intel.frames', event: 'provider_error', provider: provider.provider, symbol: instrument.id, timeframe: tf, message: String(e && e.message || e).slice(0, 120) });
        out[tf] = { error: SANITISED_PROVIDER_ERROR, provider: provider.provider };
      }
    }));
    const published = timeframes.filter((tf) => provider.timeframes.includes(tf)).length;
    return Object.defineProperty(out, '__allFailed', { value: published > 0 && failures === published, enumerable: false });
  }

  return { fetchFrames, clearCache: () => cache.clear() };
}
