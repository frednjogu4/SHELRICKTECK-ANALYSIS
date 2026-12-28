/* Canonical AI candle boundary. Strict whole-series validation; never sort, drop or interpolate corrupt bars. */
import { canonicalTimeframe } from '../signalcontract.js';
export const CANDLE_TIMEFRAMES = Object.freeze({ M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H2: 7200, H4: 14400, D1: 86400 });
export const candleSymbol = value => typeof value === 'string' ? value.trim().toUpperCase().slice(0, 48) : '';
export const validCandleSymbol = value => typeof value === 'string' && /^[A-Z0-9][A-Z0-9 /._-]{0,47}$/.test(value.trim().toUpperCase());
const number = value => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim()) { const n = Number(value); return Number.isFinite(n) ? n : null; }
  return null;
};
export function candleTime(value) {
  if (typeof value === 'string' && value.trim() && !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(value.trim())) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(value.trim())) return null;
    const ms = Date.parse(value); return Number.isFinite(ms) && ms > 0 && ms % 1000 === 0 ? ms / 1000 : null;
  }
  const n = number(value); if (n === null || n <= 0) return null;
  const seconds = n >= 1e11 ? n / 1000 : n;
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : null;
}
export function normalizeCandleRow(row, { volumeUnavailable = false } = {}) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return { code: 'INVALID_OHLC' };
  const time = candleTime(row.time ?? row.t ?? row.epoch);
  if (time === null) return { code: 'INVALID_CANDLE_TIME' };
  const open = number(row.open ?? row.o), high = number(row.high ?? row.h), low = number(row.low ?? row.l), close = number(row.close ?? row.c);
  if (![open, high, low, close].every(n => n !== null && n > 0) || high < Math.max(open, close, low) || low > Math.min(open, close, high)) return { code: 'INVALID_OHLC' };
  const rawVolume = row.volume ?? row.v;
  let volume = null;
  if (rawVolume !== undefined && rawVolume !== null && rawVolume !== '') {
    volume = number(rawVolume); if (volume === null || volume < 0) return { code: 'INVALID_VOLUME' };
    if (volumeUnavailable && volume === 0) volume = null;
  }
  const closed = row.closed === true ? true : row.closed === false ? false : null;
  return { candle: { time, open, high, low, close, volume, closed } };
}
const provenance = value => typeof value === 'string' && value.trim() ? value.trim().slice(0, 120) : null;
export function normalizeCandles(raw, { granularitySec = null, timeframe = null, symbol = null, now = Date.now(), allowCurrent = false, source = null, verified = false, volumeUnavailable = false, fetchedAt = null } = {}) {
  const frame = timeframe === null || timeframe === undefined ? null : canonicalTimeframe(timeframe);
  const base = { candles: [], rejected: null, spacing: null, gaps: [], gapCount: 0, duplicateCount: 0, orderingErrors: 0, alignmentErrors: 0, futureCount: 0, source: provenance(source), verified: verified === true, lastSuccessfulAt: null, dataTimestamp: null, fetchedAt: null };
  const sameSymbol = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toUpperCase().replace(/[^A-Z0-9]/g, '') === b.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const fail = (code, index = null) => ({ ...base, rejected: code, ...(index === null ? {} : { invalidIndex: index }) });
  if (raw === undefined || raw === null) return fail('NO_CANDLES');
  if (!Array.isArray(raw)) return fail('INVALID_CANDLE_ARRAY');
  if (raw.length > 2000) return fail('INVALID_CANDLE_ARRAY');
  if (symbol !== null && !validCandleSymbol(symbol)) return fail('INVALID_SYMBOL_OR_TIMEFRAME');
  if (timeframe !== null && timeframe !== undefined && !frame) return fail('INVALID_TIMEFRAME');
  if (granularitySec !== null && (!Number.isInteger(granularitySec) || !Object.values(CANDLE_TIMEFRAMES).includes(granularitySec))) return fail('INVALID_TIMEFRAME');
  if (frame && granularitySec !== null && CANDLE_TIMEFRAMES[frame] !== granularitySec) return fail('CANDLE_TIMEFRAME_MISMATCH');
  const spacing = frame ? CANDLE_TIMEFRAMES[frame] : granularitySec;
  if (!raw.length) return { ...base, spacing, rejected: 'NO_CANDLES' };
  const at = typeof now === 'number' && Number.isFinite(now) ? (now >= 1e11 ? now / 1000 : now) : null;
  if (at === null || at <= 0) return fail('INVALID_SOURCE_TIME');
  const rows = [], gaps = []; let previous = null, period = spacing;
  for (let i = 0; i < raw.length; i++) {
    const row = raw[i];
    if (row && typeof row === 'object' && !Array.isArray(row)) {
      const rowSymbol = row.symbol ?? row.instrument, rowFrame = row.timeframe ?? row.granularity;
      if (symbol && rowSymbol !== undefined && rowSymbol !== null && !sameSymbol(symbol, rowSymbol)) return fail('CANDLE_SYMBOL_MISMATCH', i);
      if (rowFrame !== undefined && rowFrame !== null && frame && (typeof rowFrame === 'string' ? canonicalTimeframe(rowFrame) !== frame : CANDLE_TIMEFRAMES[frame] !== rowFrame)) return fail('CANDLE_TIMEFRAME_MISMATCH', i);
    }
    const result = normalizeCandleRow(row, { volumeUnavailable });
    if (result.code) return fail(result.code, i);
    const candle = result.candle;
    if (previous !== null && candle.time === previous) return { ...fail('DUPLICATE_CANDLES', i), duplicateCount: 1 };
    if (previous !== null && candle.time < previous) return { ...fail('UNORDERED_CANDLES', i), orderingErrors: 1 };
    if (candle.time > at + 1) return { ...fail('FUTURE_CANDLE', i), futureCount: 1 };
    if (previous !== null && period === null) period = candle.time - previous;
    if (previous !== null && period !== null) {
      const delta = candle.time - previous;
      if (delta < period) return { ...fail('CANDLE_ALIGNMENT', i), alignmentErrors: 1 };
      const residual = delta % period, dstTolerance = period >= 14400 ? 3600 : 0;
      if (delta > period && residual !== 0 && Math.min(residual, period - residual) > dstTolerance) return { ...fail('CANDLE_ALIGNMENT', i), alignmentErrors: 1 };
      if (delta > period) { candle.gapBefore = true; gaps.push({ from: previous, to: candle.time, missing: Math.max(0, Math.floor(delta / period) - 1) }); }
    }
    previous = candle.time; rows.push(candle);
  }
  if (!period || !Number.isInteger(period) || period <= 0) return fail('TIMEFRAME_REQUIRED');
  if (spacing && rows.some(c => c.time % spacing !== 0)) return { ...fail('CANDLE_ALIGNMENT'), alignmentErrors: 1 };
  if (rows.filter(c => c.closed !== false && c.time + period > at).length > 1) return fail('MULTIPLE_FORMING_CANDLES');
  const closed = rows.filter(c => c.closed !== false && (allowCurrent || c.time + period <= at));
  const last = closed.at(-1);
  const fetchedRaw = fetchedAt === null || fetchedAt === undefined ? null : number(fetchedAt);
  const fetched = fetchedRaw === null ? null : fetchedRaw >= 1e11 ? fetchedRaw / 1000 : fetchedRaw;
  if (fetchedAt !== null && fetchedAt !== undefined && (fetched === null || fetched <= 0 || fetched > at + 1)) return fail('INVALID_SOURCE_TIME');
  return { ...base, candles: closed, spacing: period, gaps, gapCount: gaps.length, dataTimestamp: last ? (last.time + period) * 1000 : null, fetchedAt: fetched === null ? null : fetched * 1000, lastSuccessfulAt: closed.length && verified === true ? (fetched === null ? now >= 1e11 ? now : now * 1000 : fetched * 1000) : null };
}
