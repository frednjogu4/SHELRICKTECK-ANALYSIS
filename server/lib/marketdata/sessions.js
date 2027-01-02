/* ================================================================
 * Market data — session calendar per instrument (pure, no fetching)
 *
 * sessionClosed(instrument, tSec, {daily}) -> true (closed) | false (open) |
 * null (no calendar known). Used to tell an expected market closure apart
 * from missing data or a provider failure.
 *
 *   FOREX / METALS / ENERGY  typical OTC calendar of intel/dataquality.js
 *                            (Sun 22:00 -> Fri 22:00 UTC, 21:00-22:00 break,
 *                            Christmas / New Year / Good Friday)
 *   CRYPTO                   24/7
 *   US cash indices, stocks  NYSE / Nasdaq regular session 09:30-16:00
 *                            America/New_York, Monday-Friday
 *   GER40 (DAX index)        Xetra session 09:00-17:30 Europe/Berlin
 * Exchange holidays of New York and Frankfurt are NOT configured: on such a
 * day the calendar says "open", so a missing candle is reported as missing
 * (never silently explained). Daylight saving is handled by Intl.
 * ================================================================ */
import { expectedClosed } from '../intel/dataquality.js';

const OTC = Object.freeze({ FOREX: 'forex', METALS: 'metals', ENERGY: 'commodities' });
const EXCHANGE = Object.freeze({
  US: Object.freeze({ tz: 'America/New_York', open: 9 * 60 + 30, close: 16 * 60, label: 'NYSE/Nasdaq regular session 09:30-16:00 New York time' }),
  XETR: Object.freeze({ tz: 'Europe/Berlin', open: 9 * 60, close: 17 * 60 + 30, label: 'Xetra session 09:00-17:30 Frankfurt time' })
});

const fmtCache = new Map();
function localParts(tz, tSec) {
  let f = fmtCache.get(tz);
  if (!f) { f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); fmtCache.set(tz, f); }
  const parts = Object.fromEntries(f.formatToParts(new Date(tSec * 1000)).map((p) => [p.type, p.value]));
  return { weekday: parts.weekday, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

/** The exchange session that applies to an instrument, or null for OTC / 24-7 markets. */
export function exchangeSession(instrument) {
  if (!instrument) return null;
  if (instrument.asset_class === 'STOCKS') return EXCHANGE.US;
  if (instrument.asset_class === 'INDICES') return instrument.symbol === 'GER40' ? EXCHANGE.XETR : EXCHANGE.US;
  return null;
}

export function sessionClosed(instrument, tSec, { daily = false } = {}) {
  if (!instrument || !Number.isFinite(tSec)) return null;
  const ac = instrument.asset_class;
  if (ac === 'CRYPTO') return false;
  if (OTC[ac]) {
    if (!daily) return expectedClosed(OTC[ac], tSec);
    const day = new Date(tSec * 1000).getUTCDay();
    if (day === 0 || day === 6) return true;
    return expectedClosed(OTC[ac], Math.floor(tSec / 86400) * 86400 + 12 * 3600);
  }
  const session = exchangeSession(instrument);
  if (!session) return null;
  const { weekday, minutes } = localParts(session.tz, tSec);
  if (weekday === 'Sat' || weekday === 'Sun') return true;
  if (daily) return false;
  return minutes < session.open || minutes >= session.close;
}

/** Human description of the calendar used, shown with quality results. */
export function sessionNote(instrument) {
  const s = exchangeSession(instrument);
  if (s) return s.label + '; exchange holidays are not configured.';
  if (instrument && instrument.asset_class === 'CRYPTO') return '24/7 market.';
  return 'Typical OTC calendar: Sun 22:00 to Fri 22:00 UTC with a 21:00-22:00 UTC break; brokers differ.';
}
