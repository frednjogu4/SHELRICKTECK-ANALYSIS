/* ================================================================
 * Market data — canonical timeframes (ANALYSIS ONLY)
 *
 * One identifier per timeframe across the market-data pipeline:
 * M1, M5, M15, M30, H1, H4, D1. Alternate spellings are normalised here, before
 * any provider is called. Timeframes outside this set (H2, H3, W1, …) are
 * refused with UNSUPPORTED_TIMEFRAME. M30 is served only where a provider
 * actually publishes it (Deriv, Twelve Data, Finnhub, Alpha Vantage
 * intraday); the Yahoo adapter remains D1-only by design.
 *
 * Platform-neutral (no Node APIs) so the Worker can reuse it.
 * ================================================================ */

export const MD_TIMEFRAMES = Object.freeze({ M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400 });
export const MD_TF_ORDER = Object.freeze(['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1']);

/* Accepted spellings (case-insensitive). '1M' is the minute here, as in the existing
   /api/intel labels (1M … 1D); months are not a supported timeframe. */
const ALIASES = Object.freeze({
  M1: ['m1', '1m', '1min', '1mins', '1minute', '60', '60s'],
  M5: ['m5', '5m', '5min', '5mins', '5minute', '5minutes', '300', '300s'],
  M15: ['m15', '15m', '15min', '15mins', '15minute', '15minutes', '900', '900s'],
  M30: ['m30', '30m', '30min', '30mins', '30minute', '30minutes', '1800', '1800s'],
  H1: ['h1', '1h', '60m', '60min', '1hour', '1hr', '3600', '3600s'],
  H4: ['h4', '4h', '240m', '240min', '4hour', '4hours', '4hr', '14400', '14400s'],
  D1: ['d1', '1d', '1day', 'day', 'daily', 'd', '1440m', '86400', '86400s']
});
const LOOKUP = new Map(Object.entries(ALIASES).flatMap(([key, list]) => list.map((alias) => [alias, key])));

/** Canonical key (M1 … D1) or null for anything unsupported or malformed. */
export function normalizeTimeframe(value) {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim().toLowerCase().replace(/\s+/g, '');
  if (!raw || raw.length > 12) return null;
  return LOOKUP.get(raw) || null;
}

export function timeframeSeconds(tf) {
  const key = normalizeTimeframe(tf);
  return key ? MD_TIMEFRAMES[key] : null;
}

/** Label used by the existing Market Intelligence engine (1M, 5M, 15M, 1H, 4H, 1D). */
export function intelTimeframe(tf) {
  const key = normalizeTimeframe(tf);
  return key ? key.slice(1) + key[0] : null;
}

/** Canonical refresh cadence per timeframe (ms): the longest interval a
 * cached series may be served before the provider is asked again. Targets
 * sit inside the documented refresh budget (M1 5-10 s, M5 10-20 s, M15 30 s,
 * M30 30-60 s, H1 60-120 s, H4 3-5 min, D1 10-15 min) while respecting
 * provider rate limits: upstream is contacted at most once per interval
 * per series, however many callers share the cache. */
export const MD_REFRESH_MS = Object.freeze({ M1: 10_000, M5: 15_000, M15: 30_000, M30: 45_000, H1: 90_000, H4: 240_000, D1: 600_000 });

/** Refresh cadence for a granularity in seconds (the Deriv feed layer and
 * the Worker speak seconds; the market-data service speaks MD keys). */
export function refreshMsForSeconds(seconds) {
  const sec = Number(seconds);
  if (!Number.isFinite(sec) || sec <= 0) return 60_000;
  if (sec <= 60) return MD_REFRESH_MS.M1;
  if (sec <= 300) return MD_REFRESH_MS.M5;
  if (sec <= 900) return MD_REFRESH_MS.M15;
  if (sec <= 1800) return MD_REFRESH_MS.M30;
  if (sec <= 3600) return MD_REFRESH_MS.H1;
  if (sec <= 14400) return MD_REFRESH_MS.H4;
  return MD_REFRESH_MS.D1;
}

/** The timeframe catalogue served by GET /api/market/timeframes. */
export function timeframeCatalogue() {
  return MD_TF_ORDER.map((key) => ({ timeframe: key, seconds: MD_TIMEFRAMES[key], refresh_ms: MD_REFRESH_MS[key], aliases: ALIASES[key].filter((a) => !/^\d+s?$/.test(a)) }));
}
