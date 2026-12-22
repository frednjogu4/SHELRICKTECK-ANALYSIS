/* ================================================================
 * Unique setup identity.
 *
 * A setup ID is a deterministic function of what the setup IS:
 * instrument, timeframe, engine family, and the timestamps of the
 * candles that produced each stage. Two analyses of the same market
 * state therefore agree; a genuinely new setup gets a new id.
 *
 * The same id is what the execution layer (when separately authorised
 * by the owner, outside this analysis build) would use for duplicate
 * prevention and idempotency, so ids are never random and never reused.
 * ================================================================ */

/** FNV-1a, 32-bit, hex. Small, synchronous, identical in Node and browser. */
export function hash32(input) {
  let h = 0x811c9dc5;
  const s = String(input);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * @param {object} parts
 * @param {string} parts.symbol
 * @param {string} parts.timeframe      '15M', '1H', …
 * @param {string} parts.family         'ORB' | 'SMC' | 'ORB_SMC'
 * @param {string} parts.engineVersion
 * @param {object} parts.anchor         the stage timestamps that define the setup
 * @param {number} [parts.version]      analysis revision, so re-reads are distinguishable
 */
export function setupId(parts) {
  const anchor = parts.anchor || {};
  const key = [
    String(parts.symbol || '').toUpperCase(),
    String(parts.timeframe || '').toUpperCase(),
    String(parts.family || 'GENERIC').toUpperCase(),
    String(parts.engineVersion || ''),
    anchor.sessionOpenSec != null ? 'so' + anchor.sessionOpenSec : '',
    anchor.rangeEndSec != null ? 're' + anchor.rangeEndSec : '',
    anchor.sweepTime != null ? 'sw' + anchor.sweepTime : '',
    anchor.displacementEnd != null ? 'dp' + anchor.displacementEnd : '',
    anchor.bosTime != null ? 'bs' + anchor.bosTime : '',
    anchor.fvgTime != null ? 'fg' + anchor.fvgTime : '',
    anchor.breakoutTime != null ? 'bk' + anchor.breakoutTime : ''
  ].filter(Boolean).join('|');
  const version = Number.isFinite(parts.version) ? parts.version : 1;
  return {
    id: 'STU-' + String(parts.family || 'GENERIC').toUpperCase().slice(0, 8) + '-' + hash32(key) + '-' + hash32(key + '#' + version),
    key,
    fingerprint: hash32(key),
    version,
    idempotencyKey: hash32(key) + '-' + version
  };
}

/** Human timeframe label from a granularity in seconds. */
export function timeframeLabel(sec) {
  const n = Number(sec);
  if (!Number.isFinite(n) || n <= 0) return 'UNKNOWN';
  if (n % 86400 === 0) return (n / 86400) + 'D';
  if (n % 3600 === 0) return (n / 3600) + 'H';
  return (n / 60) + 'M';
}
