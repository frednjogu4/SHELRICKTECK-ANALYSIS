/* Canonical, pure signal contracts shared by browser, Node and Worker. No I/O. */
export const SIGNAL_TIMEFRAMES = Object.freeze({ D1: 86400, H4: 14400, H2: 7200, H1: 3600, M30: 1800, M15: 900, M5: 300, M1: 60 });
export const SIGNAL_TIMEFRAME_ORDER = Object.freeze(Object.keys(SIGNAL_TIMEFRAMES));
export const SIGNAL_CLASSIFICATIONS = Object.freeze(['BUY', 'SELL', 'WAIT', 'UNAVAILABLE', 'STALE', 'INVALID_DATA']);
/* Standardised result vocabulary for every market/timeframe combination
 * (universal coverage): a directional reading is never forced when the
 * evidence, the data or the provider cannot support it. */
export const SIGNAL_RESULT_CLASSIFICATIONS = Object.freeze(['BUY', 'SELL', 'WAIT', 'NO_SIGNAL', 'DATA_UNAVAILABLE', 'STALE_DATA', 'UNSUPPORTED', 'ANALYSIS_ERROR']);
export const TIMEFRAME_NOT_SUPPORTED = 'TIMEFRAME_NOT_SUPPORTED';
const UNSUPPORTED_CODES = new Set([TIMEFRAME_NOT_SUPPORTED, 'TIMEFRAME_NOT_PUBLISHED_BY_PROVIDER', 'UNSUPPORTED_SYMBOL', 'NO_PROVIDER_FOR_SYMBOL', 'NO_AVAILABLE_PROVIDER', 'UNSUPPORTED_SIGNAL_SCOPE', 'PROVIDER_NOT_CONFIGURED_AS_UNSUPPORTED']);
const STALE_CODES = new Set(['STALE_HISTORY', 'STALE', 'STALE_DATA']);
const NO_SIGNAL_CODES = new Set(['INSUFFICIENT_HISTORY', 'INSUFFICIENT_CLOSED_HISTORY', 'NO_CANDLES', 'NO_CLOSED_CANDLE', 'INSUFFICIENT_DATA']);
const DATA_CODES = new Set(['PROVIDER_TIMEOUT', 'PROVIDER_UNAVAILABLE', 'PROVIDER_ERROR', 'PROVIDER_RATE_LIMITED', 'PROVIDER_NOT_CONFIGURED', 'SOURCE_UNAVAILABLE', 'FEED_ERROR', 'INVALID_CANDLES', 'INVALID_TIMESTAMP', 'SESSION_RESUMING', 'EMPTY_CANDLES', 'NO_DATA']);
const ANALYSIS_CODES = new Set(['INVALID_INDICATORS', 'INVALID_ATR', 'INVALID_RISK_REWARD', 'ANALYSIS_ERROR']);
/** Map any worker/engine outcome to the standardised result classification. Pure. */
export function signalResultClassification({ signal = null, side = null, ok = false, code = null, errorCode = null } = {}) {
  const dir = signal && typeof signal === 'object' ? (signal.side || signal.direction) : side;
  if (dir === 'BUY' || dir === 'SELL') return dir;
  const c = String(errorCode || code || '').toUpperCase();
  if (UNSUPPORTED_CODES.has(c)) return 'UNSUPPORTED';
  if (c === 'PROVIDER_NOT_CONFIGURED') return 'DATA_UNAVAILABLE';
  if (STALE_CODES.has(c)) return 'STALE_DATA';
  if (NO_SIGNAL_CODES.has(c)) return 'NO_SIGNAL';
  if (DATA_CODES.has(c)) return 'DATA_UNAVAILABLE';
  if (ANALYSIS_CODES.has(c)) return 'ANALYSIS_ERROR';
  if (c === 'NO_SETUP' || c === 'VALID_SETUP' || c === 'OK') return 'WAIT';
  if (ok) return 'WAIT';
  return c ? 'ANALYSIS_ERROR' : 'DATA_UNAVAILABLE';
}
export const SIGNAL_TIMEFRAME_ALIASES = Object.freeze(Object.fromEntries(Object.entries(SIGNAL_TIMEFRAMES).flatMap(([key]) => [
  [key, key], [key.toLowerCase(), key], [key.slice(1) + key[0], key], [(key.slice(1) + key[0]).toLowerCase(), key]
])));
export function canonicalTimeframe(value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim().toUpperCase();
  if (Object.hasOwn(SIGNAL_TIMEFRAMES, raw)) return raw;
  const match = /^(1|2|4|5|15|30)(D|H|M)$/.exec(raw);
  if (!match) return null;
  const key = match[2] + match[1];
  return Object.hasOwn(SIGNAL_TIMEFRAMES, key) ? key : null;
}
export function apiTimeframe(value) {
  const key = canonicalTimeframe(value);
  return key ? key.slice(1) + key[0] : null;
}
export function timeframeSeconds(value) { const key = canonicalTimeframe(value); return key ? SIGNAL_TIMEFRAMES[key] : null; }
export function sameCandlePeriod(at, now, sec) {
  return Number.isFinite(at) && Number.isFinite(now) && Number.isFinite(sec) && sec > 0 && Math.floor(at / (sec * 1000)) === Math.floor(now / (sec * 1000));
}
export function candleFreshness({ timeframe, lastClosedTime, nowMs, marketOpen = true, settleSec = 120, staleFactor = 2 } = {}) {
  const sec = timeframeSeconds(timeframe) || (Number.isFinite(timeframe) && timeframe > 0 ? timeframe : null);
  const stamp = typeof lastClosedTime === 'number' && Number.isFinite(lastClosedTime) && lastClosedTime > 0 ? (lastClosedTime > 1e12 ? lastClosedTime / 1000 : lastClosedTime) : null;
  if (!sec || !Number.isFinite(nowMs)) return { status: 'UNAVAILABLE', ageMs: null, thresholdMs: null, marketOpen: marketOpen === true };
  if (stamp === null) return { status: 'UNAVAILABLE', ageMs: null, thresholdMs: sec * 1000 * staleFactor + settleSec * 1000, marketOpen: marketOpen === true };
  const ageMs = Math.max(0, nowMs - (stamp + sec) * 1000), thresholdMs = sec * 1000 * staleFactor + settleSec * 1000;
  return { status: ageMs > thresholdMs && marketOpen !== false ? 'STALE' : 'FRESH', ageMs, thresholdMs, marketOpen: marketOpen === true };
}
export function signalClassification(value) {
  const k = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (SIGNAL_CLASSIFICATIONS.includes(k)) return k;
  if (k === 'BULLISH') return 'BUY'; if (k === 'BEARISH') return 'SELL'; if (k === 'NEUTRAL') return 'WAIT';
  if (k === 'INVALID' || k === 'INVALID_CANDLES') return 'INVALID_DATA';
  if (k === 'NO_DATA' || k === 'NOT_AVAILABLE') return 'UNAVAILABLE';
  return null;
}
const INVALID_REASONS = new Set(['MISSING_OR_NON_FINITE_FIELDS', 'NON_POSITIVE_PRICE', 'OHLC_INCONSISTENT', 'CONFLICTING_DUPLICATE_TIMES', 'DUPLICATE_TIMES', 'OUT_OF_ORDER', 'FUTURE_CANDLE', 'WRONG_CANDLE_SIZE', 'CANDLE_SIZE_MISMATCH', 'OFF_GRID_TIMES', 'CANDLE_ALIGNMENT', 'INVALID_VOLUME', 'MULTIPLE_FORMING_CANDLES', 'INVALID_CANDLES', 'INVALID_CANDLE_ARRAY', 'INVALID_OHLC', 'INVALID_CANDLE_TIME', 'DUPLICATE_CANDLES', 'UNORDERED_CANDLES', 'INVALID_SOURCE_TIME', 'SYMBOL_MISMATCH', 'TIMEFRAME_MISMATCH', 'CANDLE_SYMBOL_MISMATCH', 'CANDLE_TIMEFRAME_MISMATCH', 'INVALID_SYMBOL_OR_TIMEFRAME', 'INVALID_INDICATORS', 'BAD_SYMBOL', 'BAD_TIMEFRAME', 'BAD_REQUEST']);
export function invalidCandleReason(reason) { return INVALID_REASONS.has(String(reason || '').toUpperCase()); }
export function evidenceContract({ symbol, timeframe, source = null, provider = null, fetchedAt = null, lastClosedTime = null, candleCount = 0, trend = null, indicators = null, structure = null, classification = 'UNAVAILABLE', reasons = [], quality = null, limitations = [], evidence = [], confidence = null, nowMs = Date.now(), provisional = false } = {}) {
  const tf = canonicalTimeframe(timeframe), fresh = candleFreshness({ timeframe: tf, lastClosedTime, nowMs });
  const cls = signalClassification(classification) || 'UNAVAILABLE';
  return { symbol: symbol || null, timeframe: tf, source, provider, fetchedAt, lastClosedTime, candleCount, trend, indicators, structure, classification: cls, reasons: [...new Set(reasons.filter(Boolean))], quality, freshness: fresh, limitations: [...new Set(limitations.filter(Boolean))], evidence, confidence: typeof confidence === 'number' && Number.isFinite(confidence) && confidence >= 0 && confidence <= 100 ? confidence : null, confidenceMeaning: 'Evidence strength only; not a probability or guarantee.', provisional: provisional === true };
}

const scalar = v => (typeof v === 'number' || typeof v === 'string' && v.trim() !== '') && Number.isFinite(Number(v));
export function strictCandleSeries(rows, { granularitySec = null, nowMs = null, alignment = 'utc', minClosed = 0 } = {}) {
  const issue = (code, index = null) => ({ ok: false, code, index, candles: [], closed: [], forming: [], gaps: [], volume: 'unavailable' });
  if (!Array.isArray(rows) || !rows.length) return issue('NO_CANDLES');
  const candles = [], gaps = [];
  let previous = null, volume = 'unavailable';
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row || typeof row !== 'object' || Array.isArray(row)) return issue('INVALID_CANDLES', i);
    const raw = row.time ?? row.epoch;
    if (![raw, row.open, row.high, row.low, row.close].every(scalar)) return issue('MISSING_OR_NON_FINITE_FIELDS', i);
    const n = Number(raw), time = n > 1e12 ? n / 1000 : n, open = Number(row.open), high = Number(row.high), low = Number(row.low), close = Number(row.close);
    if (!Number.isSafeInteger(time) || time <= 0 || Math.min(open, high, low, close) <= 0) return issue('NON_POSITIVE_PRICE', i);
    if (high < Math.max(open, close, low) || low > Math.min(open, close, high)) return issue('OHLC_INCONSISTENT', i);
    if (previous !== null && time <= previous) return issue(time === previous ? 'DUPLICATE_TIMES' : 'OUT_OF_ORDER', i);
    if (Number.isFinite(nowMs) && time > nowMs / 1000 + 1) return issue('FUTURE_CANDLE', i);
    if (alignment !== 'none' && Number.isFinite(granularitySec) && granularitySec > 0 && time % granularitySec !== 0) return issue('CANDLE_ALIGNMENT', i);
    let vol = null;
    if (row.volume !== undefined && row.volume !== null && row.volume !== '') { if (!scalar(row.volume) || Number(row.volume) < 0) return issue('INVALID_VOLUME', i); vol = Number(row.volume); if (vol > 0) volume = 'provided'; else if (volume === 'unavailable') volume = 'zero'; }
    if (previous !== null && Number.isFinite(granularitySec) && granularitySec > 0 && time - previous > granularitySec) gaps.push({ from: previous + granularitySec, to: time, missing: (time - previous) / granularitySec - 1 });
    previous = time; candles.push({ time, open, high, low, close, ...(vol === null ? {} : { volume: vol }) });
  }
  const closed = Number.isFinite(nowMs) && Number.isFinite(granularitySec) ? candles.filter(c => c.time + granularitySec <= nowMs / 1000) : candles.slice();
  const forming = candles.slice(closed.length);
  if (forming.length > 1) return issue('MULTIPLE_FORMING_CANDLES', candles.length - forming.length);
  return { ok: true, code: closed.length < minClosed ? 'INSUFFICIENT_HISTORY' : 'OK', candles, closed, forming, gaps, volume };
}
