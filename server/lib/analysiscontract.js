/**
 * SHELRICKTECH — read-only analysis data contract (pure ESM, browser + Node + Worker).
 *
 * Every Signal Analyzer / multi-timeframe / Sniper analysis surface consumes candle
 * history through this one contract so that two modules never compare incompatible
 * snapshots. It validates:
 *   - instrument and timeframe identity (including any identity declared by the payload);
 *   - numeric, finite, positive, internally consistent OHLC and non-negative volume;
 *   - strictly increasing, granularity-aligned timestamps with no duplicates, reordering
 *     or future candles (one bad row rejects the whole series — nothing is dropped or sorted);
 *   - closed vs. still-forming candles (only closed candles enter calculations);
 *   - provider source, source timestamp, feed liveness and staleness;
 *   - indicator output validity and evidence categories.
 *
 * Legitimate session gaps (weekends, holidays) are retained and reported as `gaps`;
 * they are never filled with invented candles. A current forming candle proves the
 * provider is alive, so a multi-day gap across a market close is not mislabelled STALE.
 * Nothing in this module places, modifies or authorizes orders.
 */

/** The seven supported analysis timeframes (seconds). */
export const ANALYSIS_TIMEFRAMES = Object.freeze({
  M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400,
});
/** Real provider frame served on PC/MT5 and chart desk, outside the seven-frame MTF view. */
export const EXTENDED_ANALYSIS_TIMEFRAMES = Object.freeze({
  M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H2: 7200, H4: 14400, D1: 86400,
});
export const ANALYSIS_TIMEFRAME_KEYS = Object.freeze({
  M1: '1m', M5: '5m', M15: '15m', M30: '30m', H1: '1h', H2: '2h', H4: '4h', D1: '1d',
});
export const ANALYSIS_KEY_TO_CANONICAL = Object.freeze({
  '1m': 'M1', '5m': 'M5', '15m': 'M15', '30m': 'M30', '1h': 'H1', '2h': 'H2', '4h': 'H4', '1d': 'D1',
});

/** Normalized evidence categories; conflicts are never hidden behind an aggregate score. */
export const EVIDENCE_CATEGORIES = Object.freeze({
  CONSISTENT: 'CONSISTENT',
  CONFLICTING: 'CONFLICTING',
  INSUFFICIENT: 'INSUFFICIENT',
  STALE: 'STALE',
  INVALID: 'INVALID',
  UNAVAILABLE: 'UNAVAILABLE',
});

export const CONTRACT_CLOCK_SKEW_SEC = 30;
/** A forming candle plus publication settle proves the provider's clock is live. */
export const CONTRACT_FEED_SETTLE_MS = 30000;
/** Stale threshold: two full candle periods plus the settle allowance. */
export const CONTRACT_STALE_MS_MULTIPLIER = 2;
export const CONTRACT_STALE_MS_ALLOWANCE = 60000;

const SYMBOL_RE = /^[A-Z0-9][A-Z0-9/._ -]{1,23}$/;
export function validSymbol(symbol) {
  return typeof symbol === 'string' && SYMBOL_RE.test(symbol);
}
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const positive = v => { const n = num(v); return n !== null && n > 0 ? n : null; };

function bad(code, category, detail, extra = {}) {
  return { ok: false, code, category, detail, ...extra };
}

function parseSourceMs(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return NaN;
    return value > 1e12 ? value : value * 1000;
  }
  if (typeof value !== 'string') return NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && ms > 0 ? ms : NaN;
}

/**
 * Strictly normalize and validate one provider candle row (seconds or epoch ms).
 * Returns `{ ok:true, candle }` or `{ ok:false, code, detail }`.
 */
export function validateCandleRow(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return { ok: false, code: 'INVALID_CANDLES', detail: 'A candle row is missing or not an object.' };
  const rawTime = row.time ?? row.epoch;
  if ([rawTime, row.open, row.high, row.low, row.close].some(v => v === null || v === undefined || typeof v === 'boolean' || typeof v === 'object' || (typeof v === 'string' && !v.trim()))) {
    return { ok: false, code: 'INVALID_CANDLES', detail: 'A candle has missing or nonnumeric evidence.' };
  }
  const raw = Number(rawTime), open = Number(row.open), high = Number(row.high), low = Number(row.low), close = Number(row.close);
  const time = raw > 1e12 ? raw / 1000 : raw;
  if (![time, open, high, low, close].every(Number.isFinite) || !Number.isSafeInteger(time) || time <= 0) {
    return { ok: false, code: 'INVALID_CANDLES', detail: 'A candle has a non-finite or invalid timestamp or price.' };
  }
  if (Math.min(open, high, low, close) <= 0 || high < Math.max(open, close, low) || low > Math.min(open, close, high)) {
    return { ok: false, code: 'INVALID_CANDLES', detail: 'The provider returned a candle with invalid prices. Nothing was inferred.' };
  }
  let volume;
  if (row.volume !== undefined && row.volume !== null && row.volume !== '') {
    if (typeof row.volume === 'boolean' || typeof row.volume === 'object') return { ok: false, code: 'INVALID_CANDLES', detail: 'A candle has nonnumeric volume.' };
    const v = Number(row.volume);
    if (!Number.isFinite(v) || v < 0) return { ok: false, code: 'INVALID_CANDLES', detail: 'A candle has invalid volume.' };
    volume = v;
  }
  const candle = { time, open, high, low, close };
  if (volume !== undefined) candle.volume = volume;
  return { ok: true, candle };
}

/**
 * Validate a complete provider candle response and return a canonical snapshot.
 * `timeframes` defaults to the seven supported frames; pass EXTENDED_ANALYSIS_TIMEFRAMES
 * to allow the real H2 provider frame. `minClosed` is the number of closed candles
 * required before a frame is considered calculable (30 for the shared evaluator).
 */
export function validateAnalysisSnapshot({ symbol, timeframe, history, nowMs, timeframes = ANALYSIS_TIMEFRAMES, minClosed = 30 }) {
  const at = num(nowMs);
  if (!validSymbol(symbol)) return bad('BAD_SYMBOL', EVIDENCE_CATEGORIES.INVALID, 'Select a supported instrument.');
  if (!Object.hasOwn(timeframes, timeframe)) return bad('BAD_TIMEFRAME', EVIDENCE_CATEGORIES.INVALID, 'Select a supported timeframe.');
  if (at === null || at <= 0) return bad('BAD_REQUEST', EVIDENCE_CATEGORIES.INVALID, 'A valid analysis clock is required.');
  if (!history || typeof history !== 'object' || Array.isArray(history)) return bad('NO_DATA', EVIDENCE_CATEGORIES.UNAVAILABLE, 'No candle history was returned.');
  const gran = timeframes[timeframe];
  const nowSec = at / 1000;

  if (history.error || history.status === 'error') {
    const detail = typeof history.detail === 'string' && history.detail.trim() ? history.detail.trim().slice(0, 200) : 'The candle provider reported an error. No values inferred.';
    return bad('FEED_ERROR', EVIDENCE_CATEGORIES.UNAVAILABLE, detail);
  }
  /* Identity checks: never accept a payload labelled for another instrument or timeframe. */
  const declaredSymbol = history.instrument ?? history.symbol;
  if (declaredSymbol !== undefined && declaredSymbol !== null && String(declaredSymbol).trim() &&
      String(declaredSymbol).trim().toUpperCase() !== symbol.trim().toUpperCase()) {
    return bad('SYMBOL_MISMATCH', EVIDENCE_CATEGORIES.INVALID, `The candle feed answered for ${String(declaredSymbol).slice(0, 40)}, not ${symbol}. Nothing was inferred.`);
  }
  if (history.granularity !== undefined && history.granularity !== null && Number(history.granularity) !== gran) {
    return bad('TIMEFRAME_MISMATCH', EVIDENCE_CATEGORIES.INVALID, `The candle feed answered for granularity ${history.granularity}, not ${gran}s. Nothing was substituted.`);
  }
  if (history.timeframe !== undefined && history.timeframe !== null && String(history.timeframe).trim()) {
    const declared = String(history.timeframe).trim().toUpperCase();
    const declaredSec = timeframes[declared] ?? timeframes[ANALYSIS_KEY_TO_CANONICAL[declared.toLowerCase()]];
    if (declaredSec !== gran) return bad('TIMEFRAME_MISMATCH', EVIDENCE_CATEGORIES.INVALID, `The candle feed answered for ${declared}, not ${timeframe}. Nothing was substituted.`);
  }
  const fetchedAtMs = parseSourceMs(history.fetched_at);
  if (Number.isNaN(fetchedAtMs)) return bad('INVALID_SOURCE_TIME', EVIDENCE_CATEGORIES.INVALID, 'The provider source timestamp is invalid.');
  if (fetchedAtMs !== null && fetchedAtMs > at + CONTRACT_CLOCK_SKEW_SEC * 1000) {
    return bad('INVALID_SOURCE_TIME', EVIDENCE_CATEGORIES.INVALID, 'The provider source timestamp is in the future.');
  }

  const rows = history.candles;
  if (!Array.isArray(rows) || !rows.length) return bad('NO_CANDLES', EVIDENCE_CATEGORIES.UNAVAILABLE, 'The provider returned no candles.');

  const candles = [];
  let previous = -Infinity, gaps = 0, duplicateCount = 0, orderingErrors = 0, alignmentErrors = 0, futureCount = 0;
  for (const row of rows) {
    const checked = validateCandleRow(row);
    if (!checked.ok) return bad(checked.code, EVIDENCE_CATEGORIES.INVALID, checked.detail);
    const c = checked.candle;
    if (c.time <= previous) {
      if (c.time === previous) duplicateCount++; else orderingErrors++;
      return bad('INVALID_CANDLES', EVIDENCE_CATEGORIES.INVALID, duplicateCount
        ? 'The provider returned duplicate candle timestamps. Nothing was inferred.'
        : 'Candle timestamps are out of order. Nothing was inferred.');
    }
    if (previous > -Infinity) {
      const delta = c.time - previous;
      /* A session break can cross a broker DST change (one hour), so allow a 1h residual
       * on higher timeframes across gaps while still refusing corrupted spacing. */
      const residual = delta % gran;
      const dstTolerance = gran >= 14400 ? 3600 : 0;
      if (delta > gran && residual !== 0 && Math.min(residual, gran - residual) > dstTolerance) alignmentErrors++;
      if (delta > gran) gaps++;
    }
    if (c.time > nowSec + CONTRACT_CLOCK_SKEW_SEC) {
      futureCount++;
      return bad('INVALID_CANDLES', EVIDENCE_CATEGORIES.INVALID, 'Candle timestamps are in the future. Nothing was inferred.');
    }
    previous = c.time;
    candles.push(c);
  }
  if (alignmentErrors) return bad('INVALID_CANDLES', EVIDENCE_CATEGORIES.INVALID, 'Candle timestamps do not align to the requested timeframe. Nothing was resampled.');

  const closed = [];
  let forming = null;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (c.time + gran <= nowSec) closed.push(c);
    else if (i === candles.length - 1) forming = c;
    else return bad('INVALID_CANDLES', EVIDENCE_CATEGORIES.INVALID, 'More than one still-forming candle was returned. Nothing was inferred.');
  }
  if (!closed.length) return bad('NO_CLOSED_CANDLE', EVIDENCE_CATEGORIES.INSUFFICIENT, 'No closed candle is available yet.');

  const newestRawMs = candles[candles.length - 1].time * 1000;
  const lastClosed = closed[closed.length - 1];
  const analysisTimeMs = (lastClosed.time + gran) * 1000;
  const staleThresholdMs = gran * 1000 * CONTRACT_STALE_MS_MULTIPLIER + CONTRACT_STALE_MS_ALLOWANCE;
  const feedLive = newestRawMs <= at + CONTRACT_CLOCK_SKEW_SEC * 1000 && at - newestRawMs <= gran * 1000 + CONTRACT_FEED_SETTLE_MS;
  const ageMs = Math.max(0, at - analysisTimeMs);
  const stale = ageMs > staleThresholdMs && !feedLive;
  const source = typeof history.source === 'string' && history.source.trim() ? history.source.trim().slice(0, 100) : 'Provider candle history';
  const insufficient = closed.length < minClosed;

  return {
    ok: true,
    code: stale ? 'STALE' : insufficient ? 'INSUFFICIENT_HISTORY' : 'OK',
    category: stale ? EVIDENCE_CATEGORIES.STALE : insufficient ? EVIDENCE_CATEGORIES.INSUFFICIENT : EVIDENCE_CATEGORIES.CONSISTENT,
    symbol, timeframe, granularitySec: gran,
    source, fetchedAtMs, sourceAgeMs: fetchedAtMs === null ? null : Math.max(0, at - fetchedAtMs),
    requestedCount: num(history.count), returnedCount: rows.length,
    closedCount: closed.length, formingCount: forming ? 1 : 0,
    candleCount: closed.length, candles: closed, forming,
    feedTimeMs: newestRawMs, feedLive, stale, ageMs, staleThresholdMs,
    analysisTimeMs, lastCloseAt: analysisTimeMs,
    gaps, gapCount: gaps, duplicateCount, orderingErrors, alignmentErrors, futureCount,
    asOfSec: lastClosed.time,
    windowStartSec: closed[0].time,
    detail: stale
      ? 'The newest provider candle is stale; the market may be closed or the feed paused.'
      : insufficient ? `Only ${closed.length} closed candles; at least ${minClosed} are required.` : '',
  };
}

/**
 * Validate calculated indicator outputs. `required` lists keys that must be finite
 * (callers set it according to their warm-up contract); any other key may be null
 * during warm-up but must never be a non-finite number or out of range.
 */
export function validateIndicatorOutputs(indicators, required = []) {
  if (!indicators || typeof indicators !== 'object') return { ok: false, invalid: ['indicators'] };
  const invalid = [];
  for (const key of required) if (!isNum(indicators[key])) invalid.push(key);
  for (const [key, value] of Object.entries(indicators)) {
    if (key === 'macd' || key === 'bb' || key === 'bollinger' || key === 'fib' || key === 'maStrategy') continue;
    if (value !== null && value !== undefined && !isNum(value)) invalid.push(key);
  }
  if (isNum(indicators.rsi) && (indicators.rsi < 0 || indicators.rsi > 100)) invalid.push('rsi_range');
  if (isNum(indicators.atr) && indicators.atr < 0) invalid.push('atr_range');
  const macd = indicators.macd;
  if (macd && (typeof macd !== 'object' || ['line', 'signal', 'histogram'].some(k => macd[k] !== null && macd[k] !== undefined && !isNum(macd[k])))) invalid.push('macd');
  const bb = indicators.bb || indicators.bollinger;
  if (bb && (typeof bb !== 'object' || ['upper', 'mid', 'lower'].some(k => bb[k] !== null && bb[k] !== undefined && !isNum(bb[k]))
      || (isNum(bb.upper) && isNum(bb.mid) && bb.upper < bb.mid) || (isNum(bb.mid) && isNum(bb.lower) && bb.mid < bb.lower))) invalid.push('bollinger');
  return { ok: invalid.length === 0, invalid };
}

/** One evidence category for an analysis result, preserving conflicts and data failures. */
export function evidenceCategory({ status, stale = false, conflicts = [], invalid = false, insufficient = false, unavailable = false } = {}) {
  if (unavailable || status === 'UNAVAILABLE') return EVIDENCE_CATEGORIES.UNAVAILABLE;
  if (invalid || status === 'INVALID') return EVIDENCE_CATEGORIES.INVALID;
  if (stale || status === 'STALE') return EVIDENCE_CATEGORIES.STALE;
  if (insufficient || status === 'INSUFFICIENT') return EVIDENCE_CATEGORIES.INSUFFICIENT;
  if (conflicts.length > 0) return EVIDENCE_CATEGORIES.CONFLICTING;
  return EVIDENCE_CATEGORIES.CONSISTENT;
}
