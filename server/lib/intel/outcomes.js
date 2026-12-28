/* Pure forward-path diagnostics. Candles are observed only; no gaps are interpolated. */
const finite = value => typeof value === 'number' && Number.isFinite(value);
const valid = c => c && [c.time, c.open, c.high, c.low, c.close].every(finite) && Math.min(c.open, c.high, c.low, c.close) > 0 && c.high >= Math.max(c.open, c.close, c.low) && c.low <= Math.min(c.open, c.close, c.high);
const direction = value => ['BUY', 'BULLISH'].includes(value) ? 1 : ['SELL', 'BEARISH'].includes(value) ? -1 : 0;

/** `baseTime` and `entry` are the last observed closed candle; `path` contains later candles only. */
export function outcomePath(entry, path, { sec, baseTime, classification = null, horizonBars = path?.length || 0 } = {}) {
  const empty = { pathValid: false, pathGaps: null, observedBars: 0, forwardReturnPct: null, movementPct: null, maxUpPct: null, maxDownPct: null, mfePct: null, maePct: null, pathDrawdownPct: null };
  if (!finite(entry) || entry <= 0 || !finite(sec) || sec <= 0 || !finite(baseTime) || !Array.isArray(path) || (horizonBars !== null && path.length !== horizonBars) || !path.length) return empty;
  let previous = baseTime, pathGaps = 0;
  for (const c of path) {
    if (!valid(c) || c.time - previous < (sec === 86400 ? sec - 3600 : sec)) return empty;
    pathGaps += Math.max(0, Math.round((c.time - previous) / sec) - 1); previous = c.time;
  }
  const d = direction(classification), forward = (100 * (path[path.length - 1].close - entry)) / entry;
  const maxUpPct = (100 * (Math.max(entry, ...path.map(c => c.high)) - entry)) / entry;
  const maxDownPct = (100 * (entry - Math.min(entry, ...path.map(c => c.low)))) / entry;
  let peak = entry, trough = entry, drawdown = 0;
  for (const c of path) { peak = Math.max(peak, c.close); trough = Math.min(trough, c.close); drawdown = Math.max(drawdown, d < 0 ? (c.close - trough) / trough * 100 : (peak - c.close) / peak * 100); }
  return { pathValid: true, pathGaps, observedBars: path.length, forwardReturnPct: forward, movementPct: Math.abs(forward), maxUpPct, maxDownPct, mfePct: d ? d > 0 ? maxUpPct : maxDownPct : null, maePct: d ? d > 0 ? maxDownPct : maxUpPct : null, pathDrawdownPct: d ? drawdown : null };
}
