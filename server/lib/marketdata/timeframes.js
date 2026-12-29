/* ================================================================
 * Market data — canonical timeframes (ANALYSIS ONLY)
 *
 * One identifier per timeframe across the market-data pipeline:
 * M1, M5, M15, H1, H4, D1. Alternate spellings are normalised here, before
 * any provider is called. Timeframes outside this set (H2, H3, M30, W1, …)
 * are refused with UNSUPPORTED_TIMEFRAME: they are not advertised until a
 * provider and the analysis service have been verified for them.
 *
 * Platform-neutral (no Node APIs) so the Worker can reuse it.
 * ================================================================ */

export const MD_TIMEFRAMES = Object.freeze({ M1: 60, M5: 300, M15: 900, H1: 3600, H4: 14400, D1: 86400 });
export const MD_TF_ORDER = Object.freeze(['M1', 'M5', 'M15', 'H1', 'H4', 'D1']);

/* Accepted spellings (case-insensitive). '1M' is the minute here, as in the existing
   /api/intel labels (1M … 1D); months are not a supported timeframe. */
const ALIASES = Object.freeze({
  M1: ['m1', '1m', '1min', '1mins', '1minute', '60', '60s'],
  M5: ['m5', '5m', '5min', '5mins', '5minute', '5minutes', '300', '300s'],
  M15: ['m15', '15m', '15min', '15mins', '15minute', '15minutes', '900', '900s'],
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

/** The timeframe catalogue served by GET /api/market/timeframes. */
export function timeframeCatalogue() {
  return MD_TF_ORDER.map((key) => ({ timeframe: key, seconds: MD_TIMEFRAMES[key], aliases: ALIASES[key].filter((a) => !/^\d+s?$/.test(a)) }));
}
