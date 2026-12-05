/** Strict provider-boundary validation. Never delete corrupt bars and pretend
 * the remaining series was complete; never synthesize missing OHLC or volume.
 * Gaps can be legitimate sessions, so are retained for downstream quality checks.
 */
export function validatePublicCandles(rows) {
  if (!Array.isArray(rows) || !rows.length) throw new Error('Public candle history is empty.');
  let previous = 0;
  return rows.map(row => {
    if (!row || ['epoch','open','high','low','close'].some(k => row[k] == null || (typeof row[k] !== 'number' && typeof row[k] !== 'string') || (typeof row[k] === 'string' && !row[k].trim())))
      throw new Error('Public candle history contains missing OHLC or timestamps.');
    const time = Number(row.epoch), open = Number(row.open), high = Number(row.high), low = Number(row.low), close = Number(row.close);
    if (![time,open,high,low,close].every(Number.isFinite) || time <= previous || Math.min(open,high,low,close) <= 0
      || high < Math.max(open,low,close) || low > Math.min(open,high,close))
      throw new Error('Public candle history contains invalid OHLC or unordered timestamps.');
    previous = time;
    // Deriv candle history does not publish traded volume. Zero means absent,
    // not an estimate; volume-dependent studies must require separate evidence.
    return { time,open,high,low,close,volume:0 };
  });
}
