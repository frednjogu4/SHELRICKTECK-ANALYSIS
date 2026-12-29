/* ================================================================
 * Market data — canonical candles: normalisation and validation
 * (ANALYSIS ONLY)
 *
 * normalizeCandles() turns provider rows into the ONE internal candle shape:
 *   { symbol, canonical_symbol, provider_symbol, asset_class, timeframe,
 *     provider, exchange, timestamp (ms, UTC candle OPEN), open, high, low,
 *     close, volume (null when the provider publishes none), is_complete,
 *     retrieved_at (ms), quality_status }
 * It converts types only. It never sorts, fills, interpolates, drops or
 * de-duplicates rows — anything wrong is left for validateCandles() to find.
 *
 * validateCandles() decides one quality state for the whole set:
 *   VALID · PENDING · STALE · INCOMPLETE · INVALID · PROVIDER_UNAVAILABLE ·
 *   MARKET_CLOSED · UNSUPPORTED
 * Only VALID and MARKET_CLOSED sets may be analysed; every other state
 * stops downstream analysis. A forming (incomplete) last candle is marked
 * is_complete:false / PENDING and is never analysed.
 *
 * Market closures (session calendar of server/lib/intel/dataquality.js) are
 * kept apart from provider failures: an old last candle while the market is
 * closed is MARKET_CLOSED; while the market is open it is STALE.
 * ================================================================ */

import { MD_TIMEFRAMES, normalizeTimeframe } from './timeframes.js';
import { sessionClosed, sessionNote } from './sessions.js';

export const QUALITY_STATES = Object.freeze(['VALID', 'PENDING', 'STALE', 'INCOMPLETE', 'INVALID', 'PROVIDER_UNAVAILABLE', 'MARKET_CLOSED', 'UNSUPPORTED']);
export const ANALYSABLE = Object.freeze(['VALID', 'MARKET_CLOSED']);

export const VALIDATION_RULES = Object.freeze({
  version: 'md-candles-2026-12-27',
  staleFactor: 2, //          open market: last complete candle older than staleFactor x timeframe (+ settle) is STALE
  settleSec: 120,
  minBars: 60, //             fewer complete candles than this -> INCOMPLETE (INSUFFICIENT_HISTORY)
  maxUnexplainedGapShare: 0.25 // more than this share of expected candles missing while the market is open -> INCOMPLETE
});


const num = (v) => {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '' && /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(v.trim())) return Number(v);
  return NaN;
};

/** Provider timestamp -> epoch ms (UTC). Accepts epoch seconds/ms, ISO strings, 'YYYY-MM-DD[ HH:MM[:SS]]' (read as UTC). */
export function toEpochMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value < 1e11 ? Math.round(value * 1000) : Math.round(value);
  if (typeof value !== 'string') return NaN;
  const s = value.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?(Z|[+-]00:?00)?$/.exec(s);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s)) { const t = Date.parse(s); return Number.isFinite(t) ? t : NaN; }
  return NaN; // ambiguous local times are refused, never guessed
}

/**
 * @param {Array<{time, open, high, low, close, volume?}>} rows provider rows (time in any toEpochMs form)
 * @param {object} meta { instrument, candidate, timeframe, provider, retrievedAt, nowMs }
 */
export function normalizeCandles(rows, { instrument, candidate, timeframe, provider, retrievedAt, nowMs = Date.now() }) {
  const tf = normalizeTimeframe(timeframe);
  const sec = tf ? MD_TIMEFRAMES[tf] : null;
  return (Array.isArray(rows) ? rows : []).map((r) => {
    const ts = toEpochMs(r && (r.time ?? r.timestamp ?? r.datetime));
    const vol = r && r.volume !== undefined && r.volume !== null && r.volume !== '' ? num(r.volume) : null;
    const complete = Number.isFinite(ts) && sec ? ts + sec * 1000 <= nowMs : false;
    return {
      symbol: instrument.symbol,
      canonical_symbol: instrument.canonical,
      provider_symbol: candidate ? candidate.provider_symbol : null,
      asset_class: instrument.asset_class,
      timeframe: tf,
      provider,
      exchange: candidate ? candidate.exchange ?? null : null,
      timestamp: ts,
      open: num(r && r.open), high: num(r && r.high), low: num(r && r.low), close: num(r && r.close),
      volume: vol,
      is_complete: complete,
      retrieved_at: retrievedAt ?? nowMs,
      quality_status: 'PENDING'
    };
  });
}

const finitePos = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;

/**
 * Validate a normalised candle set for one instrument / timeframe / provider.
 * @returns {{ quality_status, reasons: Array<{code, detail}>, candles, complete, stats, last_complete_timestamp, freshness }}
 */
export function validateCandles(candles, { instrument, timeframe, provider, nowMs = Date.now(), alignment = 'utc', rules = VALIDATION_RULES } = {}) {
  const tf = normalizeTimeframe(timeframe);
  const reasons = [];
  const result = (quality_status, extra = {}) => {
    const out = Array.isArray(candles) ? candles.map((c) => ({ ...c, quality_status: c.is_complete ? quality_status : 'PENDING' })) : [];
    return { quality_status, reasons, candles: out, complete: out.filter((c) => c.is_complete), stats: { count: out.length, ...extra.stats }, last_complete_timestamp: extra.last ?? null, freshness: extra.freshness ?? null, rules: rules.version };
  };
  if (!instrument) { reasons.push({ code: 'UNKNOWN_INSTRUMENT', detail: 'The instrument is not in the catalogue.' }); return result('UNSUPPORTED'); }
  if (!tf) { reasons.push({ code: 'UNSUPPORTED_TIMEFRAME', detail: 'Supported timeframes: M1, M5, M15, H1, H4, D1.' }); return result('UNSUPPORTED'); }
  if (!Array.isArray(candles) || !candles.length) { reasons.push({ code: 'EMPTY_RESPONSE', detail: 'The provider returned no candles.' }); return result('PROVIDER_UNAVAILABLE'); }
  const sec = MD_TIMEFRAMES[tf], ms = sec * 1000;
  const invalid = (code, detail, index) => { reasons.push({ code, detail: detail + (index !== undefined ? ' (row ' + index + ')' : '') }); return result('INVALID'); };

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (!c || typeof c !== 'object') return invalid('MALFORMED_ROW', 'A candle row is not an object', i);
    if (c.symbol !== instrument.symbol || c.asset_class !== instrument.asset_class) return invalid('WRONG_INSTRUMENT', 'A candle belongs to another instrument or asset class', i);
    if (c.timeframe !== tf) return invalid('WRONG_TIMEFRAME', 'A candle carries another timeframe', i);
    if (provider && c.provider !== provider) return invalid('MIXED_PROVIDERS', 'Candles from different providers are never combined', i);
    if (c.synthetic === true || c.filled === true) return invalid('FABRICATED_CANDLE', 'A filled or synthetic candle was supplied', i);
    if (!Number.isSafeInteger(c.timestamp) || c.timestamp <= 0) return invalid('BAD_TIMESTAMP', 'A candle has no valid source timestamp', i);
    if (![c.open, c.high, c.low, c.close].every(finitePos)) return invalid('NON_NUMERIC_OHLC', 'A candle has a missing, non-numeric or non-positive price', i);
    if (c.volume !== null && !(typeof c.volume === 'number' && Number.isFinite(c.volume) && c.volume >= 0)) return invalid('BAD_VOLUME', 'A candle has an invalid volume', i);
    if (c.high < Math.max(c.open, c.close, c.low)) return invalid('HIGH_BELOW_RANGE', 'High is below open, close or low', i);
    if (c.low > Math.min(c.open, c.close, c.high)) return invalid('LOW_ABOVE_RANGE', 'Low is above open, close or high', i);
    if (c.timestamp > nowMs) return invalid('FUTURE_CANDLE', 'A candle opens in the future', i);
    if (alignment === 'utc' && c.timestamp % ms !== 0) return invalid('OFF_GRID', 'A candle does not open on the ' + tf + ' UTC grid (wrong candle size or timezone)', i);
    if (i > 0) {
      const prev = candles[i - 1].timestamp;
      if (c.timestamp === prev) return invalid('DUPLICATE_TIMESTAMP', 'Two candles share one timestamp', i);
      if (c.timestamp < prev) return invalid('OUT_OF_ORDER', 'Candles are not in chronological order', i);
      if (alignment !== 'utc' && c.timestamp - prev < ms * 0.5) return invalid('WRONG_TIMEFRAME', 'Candles are closer together than the timeframe', i);
    }
    const shouldBeComplete = c.timestamp + ms <= nowMs;
    if (c.is_complete !== shouldBeComplete) return invalid('COMPLETION_MISMATCH', 'The completion flag disagrees with the candle time', i);
    if (!c.is_complete && i !== candles.length - 1) return invalid('FORMING_NOT_LAST', 'Only the newest candle may still be forming', i);
  }

  /* Gaps: missing slots on the grid, split into expected closures (calendar) and unexplained ones. */
  const daily = sec >= 86400;
  let expectedSlots = 0, missingOpen = 0, missingClosed = 0, missingUnknown = 0;
  for (let i = 1; i < candles.length; i++) {
    const gapSlots = Math.round((candles[i].timestamp - candles[i - 1].timestamp) / ms) - 1;
    expectedSlots += 1;
    if (gapSlots <= 0) continue;
    const step = Math.max(1, Math.ceil(gapSlots / 2000)); // bounded work on huge gaps
    for (let k = 1; k <= gapSlots; k += step) {
      const t = (candles[i - 1].timestamp + k * ms) / 1000;
      const closed = sessionClosed(instrument, t, { daily });
      const n = Math.min(step, gapSlots - k + 1);
      if (closed === true) missingClosed += n; else if (closed === false) { missingOpen += n; expectedSlots += n; } else missingUnknown += n;
    }
  }
  const complete = candles.filter((c) => c.is_complete);
  const last = complete.length ? complete[complete.length - 1].timestamp : null;
  const ageMs = last === null ? null : Math.max(0, nowMs - (last + ms));
  const thresholdMs = ms * rules.staleFactor + rules.settleSec * 1000;
  const closedNow = sessionClosed(instrument, nowMs / 1000, { daily });
  const stats = { complete: complete.length, forming: candles.length - complete.length, missing_while_open: missingOpen, missing_expected_closure: missingClosed, missing_unclassified: missingUnknown };
  /* Candles that should have completed since the last one, counted only while the market was open (unknown counts as open). */
  let missedOpenSlots = 0;
  if (last !== null) {
    const firstMissing = last + ms, lastDue = nowMs - rules.settleSec * 1000 - ms;
    const slots = lastDue >= firstMissing ? Math.floor((lastDue - firstMissing) / ms) + 1 : 0;
    const step = Math.max(1, Math.ceil(slots / 2000));
    for (let k = 0; k < slots && missedOpenSlots < 1e6; k += step) {
      if (sessionClosed(instrument, (firstMissing + k * ms) / 1000 + (daily ? 0 : 1), { daily }) !== true) missedOpenSlots += Math.min(step, slots - k);
    }
  }
  const freshness = { age_ms: ageMs, threshold_ms: thresholdMs, missed_open_candles: missedOpenSlots, market_closed_now: closedNow, calendar: sessionNote(instrument) };
  if (missingUnknown) reasons.push({ code: 'UNCLASSIFIED_GAPS', detail: missingUnknown + ' candle(s) missing where no session calendar is configured.' });
  if (missingOpen) reasons.push({ code: 'MISSING_CANDLES', detail: missingOpen + ' candle(s) missing while the market should have been open.' });
  if (!complete.length) { reasons.push({ code: 'NO_COMPLETE_CANDLE', detail: 'Only a forming candle was returned.' }); return result('PENDING', { stats, freshness }); }
  if (expectedSlots > 0 && missingOpen / expectedSlots > rules.maxUnexplainedGapShare) { reasons.push({ code: 'TOO_MANY_GAPS', detail: 'More than ' + Math.round(rules.maxUnexplainedGapShare * 100) + '% of expected candles are missing.' }); return result('INCOMPLETE', { stats, last, freshness }); }
  if (complete.length < rules.minBars) { reasons.push({ code: 'INSUFFICIENT_HISTORY', detail: complete.length + ' complete candles; at least ' + rules.minBars + ' are needed.' }); return result('INCOMPLETE', { stats, last, freshness }); }
  if (missedOpenSlots >= rules.staleFactor) {
    reasons.push({ code: 'STALE', detail: missedOpenSlots + ' ' + tf + ' candle(s) should have completed while the market was open but are missing.' });
    return result('STALE', { stats, last, freshness });
  }
  if (closedNow === true && ageMs > thresholdMs) { reasons.push({ code: 'MARKET_CLOSED', detail: 'The market is closed; the last complete candle is from before the closure.' }); return result('MARKET_CLOSED', { stats, last, freshness }); }
  return result('VALID', { stats, last, freshness });
}

/** Validate a quote: positive finite price, a source timestamp, and an age limit. */
export function validateQuote(q, { nowMs = Date.now(), maxAgeMs = 120_000, marketClosed = null } = {}) {
  if (!q || !finitePos(q.price)) return { quality_status: 'INVALID', reason: 'NON_NUMERIC_PRICE' };
  if (!Number.isSafeInteger(q.timestamp) || q.timestamp <= 0) return { quality_status: 'INVALID', reason: 'NO_SOURCE_TIMESTAMP' };
  if (q.timestamp > nowMs + 5000) return { quality_status: 'INVALID', reason: 'FUTURE_TIMESTAMP' };
  const age = nowMs - q.timestamp;
  if (age > maxAgeMs) return marketClosed === true ? { quality_status: 'MARKET_CLOSED', reason: 'MARKET_CLOSED', age_ms: age } : { quality_status: 'STALE', reason: 'STALE', age_ms: age };
  return { quality_status: 'VALID', reason: null, age_ms: age };
}
