/*
 * Trading sessions with real time-zone conversion.
 *
 * Each session is defined in its own city's local time (the common
 * convention: local business hours) and converted with the IANA time-zone
 * database through Intl, so daylight saving in Sydney, London and New York is
 * applied automatically. Nairobi (EAT) is UTC+3 all year.
 *
 * The FX week opens Sunday 17:00 and closes Friday 17:00 New York time; a
 * session is OPEN only inside its local hours AND inside the FX week. Christmas Day and New Year's Day are
 * closed as well (typical calendar in server/lib/markethours.js).
 */

import { marketHoliday } from '../../server/lib/markethours.js';

export type SessionId = 'SYDNEY' | 'TOKYO' | 'LONDON' | 'NEW_YORK';

export interface SessionDef {
  readonly id: SessionId;
  readonly label: string;
  readonly zone: string;
  readonly openHour: number;
  readonly closeHour: number;
  /** Watchlist display symbols most active in this session. */
  readonly instruments: readonly string[];
}

export const SESSION_DEFS: readonly SessionDef[] = [
  { id: 'SYDNEY', label: 'Sydney', zone: 'Australia/Sydney', openHour: 7, closeHour: 16, instruments: ['AUDUSD', 'NZDUSD'] },
  { id: 'TOKYO', label: 'Tokyo', zone: 'Asia/Tokyo', openHour: 9, closeHour: 18, instruments: ['USDJPY', 'GBPJPY', 'AUDUSD'] },
  { id: 'LONDON', label: 'London', zone: 'Europe/London', openHour: 8, closeHour: 17, instruments: ['EURUSD', 'GBPUSD', 'USDCHF', 'XAUUSD', 'GER40', 'UK100'] },
  { id: 'NEW_YORK', label: 'New York', zone: 'America/New_York', openHour: 8, closeHour: 17, instruments: ['US30', 'NAS100', 'US500', 'USDCAD', 'XAUUSD', 'USOIL'] }
];

export const NAIROBI_ZONE = 'Africa/Nairobi';

interface Parts { readonly y: number; readonly m: number; readonly d: number; readonly h: number; readonly mi: number; readonly s: number; readonly wd: number }

const formatters = new Map<string, Intl.DateTimeFormat>();
const WEEKDAY: Readonly<Record<string, number>> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Wall-clock parts of an instant in a time zone. */
export function zonedParts(zone: string, ms: number): Parts {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short', hourCycle: 'h23' });
    formatters.set(zone, f);
  }
  const p: Record<string, string> = {};
  for (const part of f.formatToParts(new Date(ms))) p[part.type] = part.value;
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), h: Number(p.hour) % 24, mi: Number(p.minute), s: Number(p.second), wd: WEEKDAY[p.weekday ?? 'Sun'] ?? 0 };
}

/** Offset of a zone from UTC at an instant, in minutes (e.g. London summer = +60). */
export function zoneOffsetMin(zone: string, ms: number): number {
  const p = zonedParts(zone, ms);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s);
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60000);
}

/** The UTC instant of a wall-clock time in a zone (DST-aware). */
export function zonedToUtc(zone: string, y: number, m: number, d: number, h: number, mi = 0): number {
  const guess = Date.UTC(y, m - 1, d, h, mi);
  let t = guess - zoneOffsetMin(zone, guess) * 60000;
  t = guess - zoneOffsetMin(zone, t) * 60000;
  return t;
}

/** True inside the FX week: Sunday 17:00 to Friday 17:00 New York time, except the full-day market holidays. */
export function fxWeekOpen(ms: number): boolean {
  if (marketHoliday('forex', ms)) return false;
  const p = zonedParts('America/New_York', ms);
  if (p.wd === 6) return false;
  if (p.wd === 0) return p.h >= 17;
  if (p.wd === 5) return p.h < 17;
  return true;
}

export interface SessionWindow { readonly open: number; readonly close: number }

/** The session windows of local days around an instant (weekdays only). */
function windowsAround(def: SessionDef, ms: number, days: number): SessionWindow[] {
  const out: SessionWindow[] = [];
  const base = zonedParts(def.zone, ms);
  for (let k = -1; k <= days; k++) {
    const day = new Date(Date.UTC(base.y, base.m - 1, base.d + k));
    const wd = day.getUTCDay();
    if (wd === 0 || wd === 6) continue;
    const y = day.getUTCFullYear(), m = day.getUTCMonth() + 1, d = day.getUTCDate();
    out.push({ open: zonedToUtc(def.zone, y, m, d, def.openHour), close: zonedToUtc(def.zone, y, m, d, def.closeHour) });
  }
  return out;
}

export type SessionStatus = 'OPEN' | 'CLOSED' | 'WEEKEND' | 'HOLIDAY';

export interface SessionState {
  readonly def: SessionDef;
  readonly status: SessionStatus;
  /** Current window when open, otherwise the next one. */
  readonly window: SessionWindow | null;
  /** ms until close (open) or until the next open (closed). */
  readonly countdownMs: number | null;
  /** Local UTC offset of the session city right now, e.g. "UTC+11". */
  readonly utcOffset: string;
}

const offsetLabel = (min: number): string => {
  const sign = min >= 0 ? '+' : '-';
  const a = Math.abs(min), h = Math.floor(a / 60), m = a % 60;
  return 'UTC' + sign + h + (m ? ':' + String(m).padStart(2, '0') : '');
};

export function sessionState(def: SessionDef, now: number): SessionState {
  const utcOffset = offsetLabel(zoneOffsetMin(def.zone, now));
  const wins = windowsAround(def, now, 8);
  const current = wins.find(w => now >= w.open && now < w.close && fxWeekOpen(now));
  if (current) return { def, status: 'OPEN', window: current, countdownMs: current.close - now, utcOffset };
  /* Next window that starts in the future and (at least partly) inside the FX week. */
  const next = wins.find(w => w.open > now && (fxWeekOpen(w.open) || fxWeekOpen(w.close - 60000)));
  const status: SessionStatus = marketHoliday('forex', now) ? 'HOLIDAY' : fxWeekOpen(now) ? 'CLOSED' : 'WEEKEND';
  if (!next) return { def, status, window: null, countdownMs: null, utcOffset };
  const opensAt = fxWeekOpen(next.open) ? next.open : firstFxOpenAfter(next.open);
  return { def, status, window: { open: opensAt, close: next.close }, countdownMs: opensAt - now, utcOffset };
}

/** First minute at or after `ms` inside the FX week (searches up to three days, minute steps of 15). */
function firstFxOpenAfter(ms: number): number {
  for (let t = ms; t < ms + 3 * 86400000; t += 15 * 60000) if (fxWeekOpen(t)) return t;
  return ms;
}

/** True when an instant falls inside a session's local hours on a local weekday (used for session volatility). */
export function inSessionHours(def: SessionDef, ms: number): boolean {
  const p = zonedParts(def.zone, ms);
  return p.wd >= 1 && p.wd <= 5 && p.h >= def.openHour && p.h < def.closeHour;
}

export function sessionStates(now: number): SessionState[] { return SESSION_DEFS.map(d => sessionState(d, now)); }

/** "London + New York overlap", "Tokyo", or a closed-market sentence. */
export function dominantSession(states: readonly SessionState[]): string {
  const open = states.filter(s => s.status === 'OPEN').map(s => s.def.label);
  if (!open.length && states.some(s => s.status === 'HOLIDAY')) return 'None — market holiday';
  if (!open.length) return states.some(s => s.status === 'WEEKEND') ? 'None — FX weekend' : 'None — between sessions';
  if (open.includes('London') && open.includes('New York')) return 'London / New York overlap';
  if (open.includes('Tokyo') && open.includes('London')) return 'Tokyo / London overlap';
  if (open.includes('Sydney') && open.includes('Tokyo')) return 'Asian (Sydney / Tokyo)';
  return open.join(' / ');
}

/** "14:05" in Nairobi time. */
export function eatClock(ms: number, seconds = false): string {
  const p = zonedParts(NAIROBI_ZONE, ms);
  const two = (n: number) => String(n).padStart(2, '0');
  return two(p.h) + ':' + two(p.mi) + (seconds ? ':' + two(p.s) : '');
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** "Mon 23 Nov 2026" in Nairobi time. */
export function eatDate(ms: number, withYear = true): string {
  const p = zonedParts(NAIROBI_ZONE, ms);
  return DAYS[p.wd] + ' ' + p.d + ' ' + MONTHS[p.m - 1] + (withYear ? ' ' + p.y : '');
}
/** "3 h 12 min", "45 min", "2 d 4 h". */
export function countdown(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '—';
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 60) return m + ' min';
  const h = Math.floor(m / 60);
  if (h < 48) return h + ' h ' + (m % 60) + ' min';
  return Math.floor(h / 24) + ' d ' + (h % 24) + ' h';
}
