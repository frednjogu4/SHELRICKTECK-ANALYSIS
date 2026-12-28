import { strictCandleSeries } from './signalcontract.js';

/** Strict provider-boundary validation. Never delete corrupt bars and pretend
 * the remaining series was complete; never synthesize missing OHLC or volume.
 * Gaps can be legitimate sessions, so are retained for downstream quality checks.
 */
export function validatePublicCandles(rows, { preserveVolume = false } = {}) {
  if (!Array.isArray(rows) || !rows.length) throw new Error('Public candle history is empty.');
  const mapped = rows.map(row => row && typeof row === 'object' && !Array.isArray(row) ? { ...row, time: row.epoch ?? row.time } : row);
  const checked = strictCandleSeries(mapped);
  if (!checked.ok) {
    const row = mapped[checked.index];
    const missing = checked.code === 'INVALID_CANDLES' || checked.code === 'MISSING_OR_NON_FINITE_FIELDS' && (!row || [row.time, row.open, row.high, row.low, row.close].some(v => v == null || typeof v === 'string' && !v.trim()));
    throw new Error(checked.code === 'INVALID_VOLUME' ? 'Public candle history contains invalid volume.' : missing ? 'Public candle history contains missing OHLC or timestamps.' : 'Public candle history contains invalid OHLC or unordered timestamps.');
  }
  return checked.candles.map((c, i) => {
    const raw = rows[i].volume, supplied = raw !== undefined && raw !== null && raw !== '';
    // Legacy wire shape uses zero for absent Deriv volume. The non-enumerable marker
    // distinguishes that legacy sentinel from an explicitly published zero; canonical
    // consumers can request preserveVolume=true to receive null instead.
    const candle = { ...c, volume: supplied ? c.volume : preserveVolume ? null : 0 };
    Object.defineProperty(candle, 'volumeAvailable', { value: supplied, enumerable: false });
    return candle;
  });
}
