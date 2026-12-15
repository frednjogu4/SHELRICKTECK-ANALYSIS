/*
 * Time zones, date ranges and the clock check of the News module.
 * Provider times are UTC instants; everything shown is converted to the
 * selected zone (Africa/Nairobi by default), and the provider's own offset
 * is kept so the original time can be shown beside the converted one.
 */
import { zonedParts, zonedToUtc, zoneOffsetMin, sessionStates, dominantSession } from '../command/sessions.ts';
import type { DatePreset } from './types.ts';

export const TIMEZONES: readonly { readonly id: string; readonly label: string }[] = [
  { id: 'Africa/Nairobi', label: 'Nairobi (EAT)' }, { id: 'UTC', label: 'UTC' }, { id: 'Europe/London', label: 'London' },
  { id: 'Europe/Berlin', label: 'Frankfurt / Berlin' }, { id: 'America/New_York', label: 'New York' }, { id: 'America/Chicago', label: 'Chicago' },
  { id: 'Asia/Tokyo', label: 'Tokyo' }, { id: 'Asia/Singapore', label: 'Singapore' }, { id: 'Asia/Dubai', label: 'Dubai' },
  { id: 'Australia/Sydney', label: 'Sydney' }, { id: 'Africa/Lagos', label: 'Lagos' }, { id: 'Africa/Johannesburg', label: 'Johannesburg' }
];

/** Whether a zone name is one the platform understands. */
export function validZone(zone: string): boolean {
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); return true; } catch { return false; }
}

const two = (n: number) => String(n).padStart(2, '0');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function offsetText(min: number): string {
  const s = min < 0 ? '−' : '+';
  const a = Math.abs(min);
  return 'UTC' + s + two(Math.floor(a / 60)) + ':' + two(a % 60);
}
/** "EAT · UTC+03:00", "London · UTC+00:00". */
export function zoneLabel(zone: string, ms: number): string {
  const name = zone === 'Africa/Nairobi' ? 'EAT' : zone === 'UTC' ? 'UTC' : (TIMEZONES.find(z => z.id === zone)?.label ?? zone);
  return zone === 'UTC' ? 'UTC' : name + ' · ' + offsetText(zoneOffsetMin(zone, ms));
}
export function zoneShort(zone: string): string { return zone === 'Africa/Nairobi' ? 'EAT' : zone === 'UTC' ? 'UTC' : (TIMEZONES.find(z => z.id === zone)?.label ?? zone); }

/** "14:30" or "2:30 pm". */
export function clock(ms: number, zone: string, hour12 = false, seconds = false): string {
  const p = zonedParts(zone, ms);
  const sec = seconds ? ':' + two(p.s) : '';
  if (!hour12) return two(p.h) + ':' + two(p.mi) + sec;
  const h = p.h % 12 || 12;
  return h + ':' + two(p.mi) + sec + (p.h < 12 ? ' am' : ' pm');
}
/** "Tue 15 Dec" (with the year when asked). */
export function dateText(ms: number, zone: string, withYear = false): string {
  const p = zonedParts(zone, ms);
  return DAYS[p.wd] + ' ' + p.d + ' ' + MONTHS[p.m - 1] + (withYear ? ' ' + p.y : '');
}
/** The YYYY-MM-DD day of an instant in a zone. */
export function dayKey(ms: number, zone: string): string {
  const p = zonedParts(zone, ms);
  return p.y + '-' + two(p.m) + '-' + two(p.d);
}
/** 00:00 of a YYYY-MM-DD day in a zone, as a UTC instant. */
export function dayStart(day: string, zone: string): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return zonedToUtc(zone, y, m, d, 0, 0);
}
export function addDays(day: string, n: number): string {
  const t = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) + n * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s + 'T00:00:00Z'));

export interface Range { readonly from: number; readonly to: number; readonly fromDay: string; readonly toDay: string; readonly label: string }

/** The instants [from, to) of a preset (or a custom range) in a zone. Weeks run Monday to Sunday. */
export function presetRange(preset: DatePreset, now: number, zone: string, custom?: { from: string; to: string }): Range {
  const today = dayKey(now, zone);
  const wd = zonedParts(zone, now).wd;
  const monday = addDays(today, -((wd + 6) % 7));
  let fromDay = today, toDay = today;
  if (preset === 'tomorrow') { fromDay = toDay = addDays(today, 1); }
  else if (preset === 'thisWeek') { fromDay = monday; toDay = addDays(monday, 6); }
  else if (preset === 'nextWeek') { fromDay = addDays(monday, 7); toDay = addDays(monday, 13); }
  else if (preset === 'custom' && custom && isDay(custom.from) && isDay(custom.to)) {
    fromDay = custom.from <= custom.to ? custom.from : custom.to;
    toDay = custom.from <= custom.to ? custom.to : custom.from;
  }
  const label = fromDay === toDay ? dateText(dayStart(fromDay, zone), zone, true) : dateText(dayStart(fromDay, zone), zone) + ' – ' + dateText(dayStart(toDay, zone), zone, true);
  return { from: dayStart(fromDay, zone), to: dayStart(addDays(toDay, 1), zone), fromDay, toDay, label };
}
/** The UTC days a provider must be asked for to cover [from, to). */
export function utcDays(r: { from: number; to: number }): { from: string; to: string } {
  return { from: new Date(r.from).toISOString().slice(0, 10), to: new Date(r.to - 1).toISOString().slice(0, 10) };
}

/** The provider's own time of an event: "08:30 (UTC−05:00)". */
export function providerTime(at: number, offset: string): string {
  const m = /^([+-])(\d\d):(\d\d)$/.exec(offset);
  const min = m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
  const d = new Date(at + min * 60000);
  return two(d.getUTCHours()) + ':' + two(d.getUTCMinutes()) + ' (' + offsetText(min) + ')';
}

/** The trading session(s) open now, from the shared session model. */
export function currentSession(now: number): string { return dominantSession(sessionStates(now)); }

/* ---- clock check: countdowns only when this device's clock agrees with the server ---- */

export const CLOCK_TOLERANCE_MS = 30_000;
/** The device clock's offset from a server answer's Date header (ms; + = device ahead), or null. */
export function clockSkew(dateHeader: string | null | undefined, sentAt: number, receivedAt: number): number | null {
  if (!dateHeader) return null;
  const server = Date.parse(dateHeader);
  if (!Number.isFinite(server)) return null;
  /* The header has one-second resolution: take the request's midpoint, and allow the second. */
  const mid = (sentAt + receivedAt) / 2;
  const skew = mid - (server + 500);
  return Math.abs(skew) < 1000 ? 0 : Math.round(skew);
}
export function clockSynced(skew: number | null): boolean { return skew !== null && Math.abs(skew) <= CLOCK_TOLERANCE_MS; }

/** "in 3 h 12 min", "in 45 s", "12 min ago". */
export function relative(target: number, now: number): string {
  const d = target - now;
  const a = Math.abs(d);
  const s = Math.round(a / 1000);
  let t: string;
  if (s < 60) t = s + ' s';
  else if (s < 3600) t = Math.floor(s / 60) + ' min' + (a < 600_000 ? ' ' + two(s % 60) + ' s' : '');
  else if (s < 172800) t = Math.floor(s / 3600) + ' h ' + Math.floor((s % 3600) / 60) + ' min';
  else t = Math.floor(s / 86400) + ' d ' + Math.floor((s % 86400) / 3600) + ' h';
  return d >= 0 ? 'in ' + t : t + ' ago';
}
/** "2 min ago" for a past moment. */
export function ago(at: number | null, now: number): string {
  if (at === null || !Number.isFinite(at)) return '—';
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return s + ' s ago';
  if (s < 3600) return Math.floor(s / 60) + ' min ago';
  if (s < 86400) return Math.floor(s / 3600) + ' h ' + Math.floor((s % 3600) / 60) + ' min ago';
  return Math.floor(s / 86400) + ' d ago';
}
