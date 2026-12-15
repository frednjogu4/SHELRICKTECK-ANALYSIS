/*
 * News & Economic Intelligence — pure model functions (unit-tested).
 * Status of a release, actual vs forecast, filters, the summary counts, the
 * timeline buckets and the scheduled high-volatility periods. Counts are
 * counts of provider records; nothing here estimates or invents a figure.
 */
import type { Article, Capabilities, CalFilters, EventStatus, FeedFilters, Impact, NewsEvent, ArchiveRecord, Bookmark } from './types.ts';
import { dayKey } from './time.ts';

/** Minutes after the scheduled time with no result before a release is shown as delayed (keyed provider only). */
export const DELAY_AFTER_MIN = 30;

/** The status of a release now. `prevAt`: its scheduled time at the previous read (a change means rescheduled). */
export function eventStatus(e: NewsEvent, now: number, caps: Capabilities, prevAt?: number | null): EventStatus {
  if (e.allDay) return 'ALL_DAY';
  if (prevAt != null && prevAt !== e.at && e.actual === null) return 'RESCHEDULED';
  if (e.at > now) return 'UPCOMING';
  if (e.actual !== null) return e.revised !== null ? 'REVISED' : 'RELEASED';
  if (!caps.actual) return 'PASSED';
  return now - e.at >= DELAY_AFTER_MIN * 60_000 ? 'DELAYED' : 'AWAITING';
}
export const statusTone = (s: EventStatus): string =>
  s === 'UPCOMING' ? 'info' : s === 'RELEASED' ? 'good' : s === 'REVISED' ? 'gold' : s === 'DELAYED' || s === 'RESCHEDULED' ? 'warn' : 'muted';

/* ---------------------------------------------------------------- numbers */

export interface Num { readonly value: number; readonly unit: string }
const SCALE: Readonly<Record<string, number>> = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 };
/** "0.3%", "-1.2K", "250K", "1.5M", "3.25%" → { value, unit }. null for text that is not one number. */
export function numeric(v: string | null | undefined): Num | null {
  if (v == null) return null;
  const s = String(v).trim().replace(/,/g, '').replace(/\u2212/g, '-');
  const m = /^([<>]?)\s*([-+]?\d+(?:\.\d+)?)\s*(%|[KMBT])?\s*$/i.exec(s);
  if (!m || m[1]) return null;
  const unit = (m[3] || '').toUpperCase();
  const n = Number(m[2]);
  if (!Number.isFinite(n)) return null;
  return { value: unit && unit !== '%' ? n * (SCALE[unit] ?? 1) : n, unit: unit === '%' ? '%' : unit ? 'abs' : '' };
}

export interface Surprise { readonly diff: number; readonly relative: number | null; readonly direction: 'above' | 'below' | 'inline'; readonly text: string }
/** Actual against forecast, when both are numbers in the same unit. null otherwise (nothing is guessed). */
export function surprise(actual: string | null, forecast: string | null): Surprise | null {
  const a = numeric(actual), f = numeric(forecast);
  if (!a || !f || a.unit !== f.unit) return null;
  const diff = a.value - f.value;
  const eps = Math.max(Math.abs(f.value), 1) * 1e-9;
  const direction = Math.abs(diff) <= eps ? 'inline' : diff > 0 ? 'above' : 'below';
  const relative = f.value !== 0 ? diff / Math.abs(f.value) : null;
  const unit = a.unit === '%' ? ' pp' : '';
  const shown = a.unit === 'abs' ? fmtAbs(diff) : (Math.round(diff * 1000) / 1000).toString();
  const text = direction === 'inline' ? 'In line with the forecast' : (diff > 0 ? '+' : '') + shown + unit + ' ' + (direction === 'above' ? 'above' : 'below') + ' the forecast';
  return { diff, relative, direction, text };
}
function fmtAbs(n: number): string {
  const a = Math.abs(n);
  const s = a >= 1e9 ? (a / 1e9).toFixed(2) + 'B' : a >= 1e6 ? (a / 1e6).toFixed(2) + 'M' : a >= 1e3 ? (a / 1e3).toFixed(1) + 'K' : String(Math.round(a * 100) / 100);
  return (n < 0 ? '-' : '') + s;
}

/* ---------------------------------------------------------------- calendar filters */

export const DEFAULT_CAL_FILTERS: CalFilters = { preset: 'today', from: '', to: '', currencies: [], impacts: ['High', 'Medium', 'Low', 'Holiday'], categories: [], status: 'all', query: '' };

export function filterEvents(events: readonly NewsEvent[], f: CalFilters, range: { from: number; to: number }, now: number, caps: Capabilities): NewsEvent[] {
  const q = f.query.trim().toLowerCase();
  return events.filter(e => {
    if (e.at < range.from || e.at >= range.to) return false;
    if (f.currencies.length && !(e.currency && f.currencies.includes(e.currency))) return false;
    if (f.impacts.length && !f.impacts.includes(e.impact)) return false;
    if (f.categories.length && !f.categories.includes(e.category)) return false;
    if (f.status === 'upcoming' && !(e.at > now && !e.allDay)) return false;
    if (f.status === 'released') { const st = eventStatus(e, now, caps); if (!(st === 'RELEASED' || st === 'REVISED' || st === 'PASSED')) return false; }
    if (q && !(e.title.toLowerCase().includes(q) || e.country.toLowerCase().includes(q) || (e.currency ?? '').toLowerCase() === q || e.category.toLowerCase().includes(q))) return false;
    return true;
  });
}

/** Events grouped by the day of the selected zone, in order. */
export function groupByDay(events: readonly NewsEvent[], zone: string): { day: string; events: NewsEvent[] }[] {
  const out: { day: string; events: NewsEvent[] }[] = [];
  for (const e of events) {
    const d = dayKey(e.at, e.allDay ? 'UTC' : zone);
    const last = out[out.length - 1];
    if (last && last.day === d) last.events.push(e); else out.push({ day: d, events: [e] });
  }
  return out;
}

/* ---------------------------------------------------------------- scheduled volatility */

export interface VolWindow { readonly from: number; readonly until: number; readonly events: readonly NewsEvent[]; readonly currencies: readonly string[] }
/**
 * The periods around high-impact releases: from `before` minutes before to `after` minutes after each one
 * (the app's stand-aside rule), touching periods joined. Scheduled uncertainty, not a forecast.
 */
export function volatilityWindows(events: readonly NewsEvent[], before: number, after: number, from: number, to: number): VolWindow[] {
  const high = events.filter(e => e.impact === 'High' && !e.allDay && e.at + after * 60_000 > from && e.at - before * 60_000 < to).sort((a, b) => a.at - b.at);
  const out: { from: number; until: number; events: NewsEvent[] }[] = [];
  for (const e of high) {
    const s = e.at - before * 60_000, u = e.at + after * 60_000;
    const last = out[out.length - 1];
    if (last && s <= last.until) { last.until = Math.max(last.until, u); last.events.push(e); }
    else out.push({ from: s, until: u, events: [e] });
  }
  return out.map(w => ({ ...w, currencies: [...new Set(w.events.map(e => e.currency).filter((c): c is string => !!c))] }));
}

/* ---------------------------------------------------------------- summary */

export interface Summary {
  readonly today: number | null;
  readonly highToday: number | null;
  readonly upcoming24h: number | null;
  readonly released6h: number | null;
  readonly headlines: number | null;
  readonly volWindows: number | null;
  readonly releasedNote: string;
}
/** The six summary figures. null when the data they count has not loaded: unknown, not zero. */
export function summary(events: readonly NewsEvent[] | null, articles: readonly Article[] | null, now: number, caps: Capabilities | null, before: number, after: number, todayRange: { from: number; to: number }): Summary {
  const ev = events ?? null;
  const inToday = ev ? ev.filter(e => e.at >= todayRange.from && e.at < todayRange.to) : null;
  const released = ev && caps ? ev.filter(e => !e.allDay && e.at <= now && now - e.at <= 6 * 3600_000 && (caps.actual ? e.actual !== null : true)) : null;
  return {
    today: inToday ? inToday.length : null,
    highToday: inToday ? inToday.filter(e => e.impact === 'High').length : null,
    upcoming24h: ev ? ev.filter(e => !e.allDay && e.at > now && e.at - now <= 24 * 3600_000).length : null,
    released6h: released ? released.length : null,
    headlines: articles ? articles.filter(a => importantArticle(a) && a.publishedAt !== null && now - a.publishedAt <= 24 * 3600_000).length : null,
    volWindows: inToday ? volatilityWindows(ev ?? [], before, after, Math.max(now, todayRange.from), todayRange.to).length : null,
    releasedNote: caps && !caps.actual ? 'scheduled time passed (this source publishes no results)' : 'with a published result, last 6 h'
  };
}
/** Headlines counted as important: official announcements, and reporting about central banks, inflation or rates. */
export function importantArticle(a: Article): boolean {
  return a.verification === 'official' || (a.verification === 'reporting' && a.categories.some(c => c === 'Central Banks' || c === 'Inflation' || c === 'Interest Rates'));
}

/* ---------------------------------------------------------------- timeline */

export const TIMELINE_BUCKETS = [
  { id: 'h1', label: 'Next 60 minutes', ms: 60 * 60_000 },
  { id: 'h3', label: 'Next 3 hours', ms: 3 * 3600_000 },
  { id: 'h6', label: 'Next 6 hours', ms: 6 * 3600_000 },
  { id: 'h24', label: 'Next 24 hours', ms: 24 * 3600_000 }
] as const;
/** Each upcoming timed event in the first bucket it falls in. */
export function timeline(events: readonly NewsEvent[], now: number): { id: string; label: string; events: NewsEvent[] }[] {
  const up = events.filter(e => !e.allDay && e.at > now && e.at - now <= 24 * 3600_000).sort((a, b) => a.at - b.at);
  let lower = 0;
  return TIMELINE_BUCKETS.map(b => {
    const list = up.filter(e => e.at - now > lower && e.at - now <= b.ms);
    lower = b.ms;
    return { id: b.id, label: b.label, events: list };
  });
}

/* ---------------------------------------------------------------- news filters */

export const DEFAULT_FEED_FILTERS: FeedFilters = { categories: [], verification: [], source: '', query: '', bookmarkedOnly: false };
export function filterArticles(articles: readonly Article[], f: FeedFilters, bookmarks: ReadonlySet<string>): Article[] {
  const q = f.query.trim().toLowerCase();
  return articles.filter(a => {
    if (f.categories.length && !a.categories.some(c => f.categories.includes(c))) return false;
    if (f.verification.length && !f.verification.includes(a.verification)) return false;
    if (f.source && a.sourceId !== f.source) return false;
    if (f.bookmarkedOnly && !bookmarks.has(a.id)) return false;
    if (q && !(a.title.toLowerCase().includes(q) || (a.summary ?? '').toLowerCase().includes(q) || a.publisher.toLowerCase().includes(q))) return false;
    return true;
  });
}
/** Client-side duplicate guard (the server already merges): one article per id. */
export function uniqueArticles(list: readonly Article[]): Article[] {
  const seen = new Set<string>(); const out: Article[] = [];
  for (const a of list) { if (seen.has(a.id)) continue; seen.add(a.id); out.push(a); }
  return out;
}
export function bookmarkOf(a: Article, now: number): Bookmark { return { id: a.id, title: a.title, link: a.link, publisher: a.publisher, publishedAt: a.publishedAt, savedAt: now }; }

/** Only http(s) links leave the app; anything else is refused. */
export function safeLink(url: string | null | undefined): string | null {
  try { const u = new URL(String(url ?? '')); return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null; } catch { return null; }
}

/* ---------------------------------------------------------------- archive and history */

export const ARCHIVE_MAX = 2000;
export const ARCHIVE_DAYS = 180;
/** The local archive with the released (time-passed) events of a live read merged in. Demo records never enter it. */
export function mergeArchive(archive: Readonly<Record<string, ArchiveRecord>>, events: readonly NewsEvent[], now: number): Record<string, ArchiveRecord> {
  const out: Record<string, ArchiveRecord> = { ...archive };
  for (const e of events) {
    if (e.demo || e.provider === 'demo' || e.at > now) continue;
    const prev = out[e.id];
    out[e.id] = { ...e, firstSeen: prev?.firstSeen ?? now, lastSeen: now, actual: e.actual ?? prev?.actual ?? null, revised: e.revised ?? prev?.revised ?? null };
  }
  const cutoff = now - ARCHIVE_DAYS * 86400000;
  const kept = Object.values(out).filter(r => r.at >= cutoff).sort((a, b) => b.at - a.at).slice(0, ARCHIVE_MAX);
  return Object.fromEntries(kept.map(r => [r.id, r]));
}
/** The series key of a recurring release: the same title in the same currency. */
export const seriesKey = (e: { title: string; currency: string | null }): string => (e.currency ?? 'ALL') + '|' + e.title.replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase();
/** The releases of one series, newest first, without duplicates (provider history and the archive). */
export function series(records: readonly NewsEvent[], key: string): NewsEvent[] {
  const byId = new Map<string, NewsEvent>();
  for (const r of records) if (seriesKey(r) === key) byId.set(r.id, r);
  return [...byId.values()].sort((a, b) => b.at - a.at);
}
/** Points for a chart: only releases whose actual is a number. A chart needs at least three. */
export function chartPoints(list: readonly NewsEvent[]): { at: number; actual: number; forecast: number | null }[] {
  const pts = list.map(e => ({ at: e.at, a: numeric(e.actual), f: numeric(e.forecast) })).filter(p => p.a !== null);
  const unit = pts[0]?.a?.unit;
  return pts.filter(p => p.a!.unit === unit).map(p => ({ at: p.at, actual: p.a!.value, forecast: p.f && p.f.unit === unit ? p.f.value : null })).sort((x, y) => x.at - y.at);
}
export const MIN_CHART_POINTS = 3;

const csvCell = (v: unknown): string => {
  const s = v == null ? '' : String(v);
  /* Formula injection guard for spreadsheet apps, then quoting. */
  const safe = /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
  return /[",\n]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
};
/** Releases as CSV, with the provider and retrieval time of each row. */
export function toCsv(list: readonly NewsEvent[]): string {
  const head = ['time_utc', 'currency', 'country', 'event', 'impact', 'actual', 'forecast', 'previous', 'revised', 'provider', 'source', 'source_url', 'retrieved_utc'];
  const rows = list.map(e => [new Date(e.at).toISOString(), e.currency, e.country, e.title, e.impact, e.actual, e.forecast, e.previous, e.revised, e.provider, e.sourceName, e.sourceUrl, new Date(e.retrievedAt).toISOString()].map(csvCell).join(','));
  return [head.join(','), ...rows].join('\n') + '\n';
}

/** Impact as a text label and tone (colour is never the only cue). */
export const impactTone = (i: Impact): string => (i === 'High' ? 'bad' : i === 'Medium' ? 'warn' : 'muted');
