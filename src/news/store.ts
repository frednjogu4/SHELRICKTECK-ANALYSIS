/*
 * News & Economic Intelligence — controller and external store (React reads
 * it with useSyncExternalStore).
 *
 *   /api/news/intel/calendar ─┐
 *   /api/news/intel/feed ─────┼─► the central server service (server/lib/newsintel.js):
 *   /api/news/intel/central-banks ┘  provider adapters, timeouts, backoff, cache, health
 *
 * The store only reads. It keeps live and DEMO data in separate slots (demo
 * mode shows the demo slot only, every record labelled), cancels superseded
 * requests, marks old data stale, and computes no trading direction. Alerts
 * are informational notices through the app's existing notification centre.
 */
import type {
  AlertLogEntry, AlertPrefs, Article, ArchiveRecord, BanksPayload, Bookmark, CalFilters, CalendarPayload, FeedFilters, FeedPayload,
  Impact, Loadable, NewsEvent, NewsSettings, ProviderHealth, Tab, Verification, DatePreset
} from './types.ts';
import { DEFAULT_SETTINGS, DEFAULT_ALERTS, EMPTY_LOAD, IMPACTS, REFRESH_CHOICES, STORAGE_KEYS, VERIFICATIONS, NEWS_CATEGORIES, CURRENCIES } from './types.ts';
import { DEFAULT_CAL_FILTERS, DEFAULT_FEED_FILTERS, eventStatus, filterArticles, filterEvents, mergeArchive, summary, surprise, timeline, uniqueArticles, volatilityWindows, bookmarkOf, type Summary } from './model.ts';
import { clockSkew, clockSynced, presetRange, utcDays, validZone, addDays, type Range } from './time.ts';
import { demoBanks, demoCalendar, demoFeed } from './demo.ts';

export const CALENDAR_STALE_MS = 45 * 60_000;
export const FEED_STALE_MS = 30 * 60_000;
export const TICK_MS = 1_000;
export const ALERT_CHECK_MS = 15_000;
export const HIDDEN_REFRESH_MIN = 10;
export const PAGE_SIZE = 40;
export const BEFORE_MIN = 30;
export const AFTER_MIN = 30;

export interface FetchLike { readonly ok: boolean; readonly status: number; readonly headers: { get(name: string): string | null }; json(): Promise<unknown> }

export interface NewsDeps {
  /** GET a same-origin API path (the app's request helper: bridge token, Worker rules). */
  readonly request: (path: string, signal: AbortSignal) => Promise<FetchLike>;
  readonly notify: (title: string, body: string, opts: { dedupeKey: string; kind: string; browser: boolean }) => void;
  readonly browserPermission: () => string;
  readonly requestBrowserPermission: () => Promise<string>;
  /** Open another module for an app symbol (chart, scanner, signals, sniper, command). Returns false when the app has no such market. */
  readonly nav: (target: 'chart' | 'scanner' | 'signals' | 'sniper' | 'command', symbol: string | null) => boolean;
  /** The shared stand-aside warning of the app (Sniper / Signal Analyzer) for a symbol, from the shared calendar service. Warning text only. */
  readonly standAside: (symbol: string) => string | null;
  /** Ask the app's shared calendar / headline loaders (used by the Command Centre, Scanner, Sniper) to reload. */
  readonly refreshShared: () => void;
  readonly hosted: () => boolean;
  readonly storage: Storage | null;
  readonly now: () => number;
  readonly setInterval: (fn: () => void, ms: number) => unknown;
  readonly clearInterval: (id: unknown) => void;
  readonly setTimeout: (fn: () => void, ms: number) => unknown;
}

export interface Flash { readonly id: number; readonly tone: 'good' | 'bad' | 'warn'; readonly text: string }

export interface NewsSnapshot {
  readonly version: number;
  readonly now: number;
  readonly visible: boolean;
  readonly tab: Tab;
  readonly settings: NewsSettings;
  readonly demo: boolean;
  readonly calFilters: CalFilters;
  readonly feedFilters: FeedFilters;
  readonly range: Range;
  readonly base: Loadable<CalendarPayload>;
  readonly view: Loadable<CalendarPayload>;
  readonly feed: Loadable<FeedPayload>;
  readonly banks: Loadable<BanksPayload>;
  readonly events: readonly NewsEvent[];
  readonly calendarRows: readonly NewsEvent[];
  readonly page: number;
  readonly articles: readonly Article[];
  readonly feedRows: readonly Article[];
  readonly feedPage: number;
  readonly summary: Summary;
  readonly timeline: ReturnType<typeof timeline>;
  readonly windows: ReturnType<typeof volatilityWindows>;
  readonly selectedId: string | null;
  readonly selected: NewsEvent | null;
  readonly providers: readonly ProviderHealth[];
  readonly calendarStale: boolean;
  readonly feedStale: boolean;
  readonly skew: number | null;
  readonly synced: boolean;
  readonly bookmarks: readonly Bookmark[];
  readonly bookmarkIds: ReadonlySet<string>;
  readonly archive: readonly ArchiveRecord[];
  readonly alertLog: readonly AlertLogEntry[];
  readonly prevAt: ReadonlyMap<string, number>;
  readonly browserPermission: string;
  readonly hosted: boolean;
  readonly flash: Flash | null;
}

/* ---------------------------------------------------------------- validation of stored settings */

const strList = (v: unknown, allowed?: readonly string[]): string[] => Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && (!allowed || allowed.includes(x))))] : [];
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
const PRESETS: readonly DatePreset[] = ['today', 'tomorrow', 'thisWeek', 'nextWeek', 'custom'];
const CUR_CODES = CURRENCIES.map(c => c.code);

export function cleanAlerts(v: unknown): AlertPrefs {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const d = DEFAULT_ALERTS;
  const min = Number(o.approachingMin);
  return {
    enabled: bool(o.enabled, d.enabled), browser: bool(o.browser, d.browser), approaching: bool(o.approaching, d.approaching),
    approachingMin: [5, 10, 15, 30, 60].includes(min) ? min : d.approachingMin,
    released: bool(o.released, d.released), surprise: bool(o.surprise, d.surprise), delayed: bool(o.delayed, d.delayed), revised: bool(o.revised, d.revised),
    inflation: bool(o.inflation, d.inflation), employment: bool(o.employment, d.employment), centralBank: bool(o.centralBank, d.centralBank), importantNews: bool(o.importantNews, d.importantNews),
    impacts: (Array.isArray(o.impacts) ? strList(o.impacts, IMPACTS) : [...d.impacts]) as Impact[], currencies: strList(o.currencies, CUR_CODES)
  };
}
export function cleanSettings(v: unknown): NewsSettings {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  const tz = typeof o.timezone === 'string' && validZone(o.timezone) ? o.timezone : d.timezone;
  const refresh = Number(o.refreshMin);
  return {
    timezone: tz, hour12: bool(o.hour12, d.hour12), currencies: strList(o.currencies, CUR_CODES),
    impacts: (Array.isArray(o.impacts) ? strList(o.impacts, IMPACTS) : [...d.impacts]) as Impact[],
    newsCategories: strList(o.newsCategories, NEWS_CATEGORIES), defaultView: PRESETS.includes(o.defaultView as DatePreset) && o.defaultView !== 'custom' ? o.defaultView as DatePreset : d.defaultView,
    refreshMin: (REFRESH_CHOICES as readonly number[]).includes(refresh) ? refresh : d.refreshMin, alerts: cleanAlerts(o.alerts), demo: bool(o.demo, false)
  };
}

/* ---------------------------------------------------------------- payload checks (untrusted JSON) */

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
export function asCalendar(v: unknown): CalendarPayload | null {
  if (!isObj(v) || !Array.isArray(v.events) || !isObj(v.provider)) return null;
  const events = v.events.filter((e): e is NewsEvent => isObj(e) && typeof e.id === 'string' && typeof e.title === 'string' && Number.isFinite(e.at) && typeof e.impact === 'string');
  return { ...(v as unknown as CalendarPayload), events, notes: Array.isArray(v.notes) ? v.notes.filter((n): n is string => typeof n === 'string') : [], providers: Array.isArray(v.providers) ? v.providers as ProviderHealth[] : [] };
}
export function asFeed(v: unknown): FeedPayload | null {
  if (!isObj(v) || !Array.isArray(v.articles)) return null;
  const articles = v.articles.filter((a): a is Article => isObj(a) && typeof a.id === 'string' && typeof a.title === 'string' && typeof a.link === 'string')
    .map(a => ({ ...a, categories: Array.isArray(a.categories) ? a.categories : [], alsoReportedBy: Array.isArray(a.alsoReportedBy) ? a.alsoReportedBy : [], verification: (VERIFICATIONS as readonly string[]).includes(a.verification) ? a.verification : 'unverified' as Verification }));
  return { ...(v as unknown as FeedPayload), articles: uniqueArticles(articles), sources: Array.isArray(v.sources) ? v.sources as FeedPayload['sources'] : [], providers: Array.isArray(v.providers) ? v.providers as ProviderHealth[] : [] };
}
export function asBanks(v: unknown): BanksPayload | null {
  if (!isObj(v) || typeof v.available !== 'boolean') return null;
  return { ...(v as unknown as BanksPayload), decisions: Array.isArray(v.decisions) ? (v.decisions as NewsEvent[]).filter(e => isObj(e) && Number.isFinite(e.at)) : [] };
}
const errorText = (status: number, j: unknown): string => {
  const o = isObj(j) ? j : {};
  const t = typeof o.detail === 'string' ? o.detail : typeof o.error === 'string' ? o.error : '';
  if (status === 429) return 'Too many requests — the server limits news reads. Retrying at the next refresh.';
  if (status === 404) return 'This server has no news-intelligence route yet (older build). Update the app.';
  return (t || 'HTTP ' + status).slice(0, 220);
};

/* ---------------------------------------------------------------- the store */

type Slot = 'base' | 'view' | 'feed' | 'banks';

export class NewsStore {
  private readonly deps: NewsDeps;
  private listeners = new Set<() => void>();
  private snap: NewsSnapshot | null = null;
  private version = 0;
  private visible = false;
  private disposed = false;
  private tab: Tab = 'calendar';
  private settings: NewsSettings;
  private calFilters: CalFilters;
  private feedFilters: FeedFilters = DEFAULT_FEED_FILTERS;
  private page = 1;
  private feedPage = 1;
  private selectedId: string | null = null;
  private slots: { base: Loadable<CalendarPayload>; view: Loadable<CalendarPayload>; feed: Loadable<FeedPayload>; banks: Loadable<BanksPayload> } = { base: EMPTY_LOAD, view: EMPTY_LOAD, feed: EMPTY_LOAD, banks: EMPTY_LOAD };
  private viewKey = '';
  private aborts = new Map<Slot, AbortController>();
  private skew: number | null = null;
  private bookmarks: Bookmark[] = [];
  private archive: Record<string, ArchiveRecord> = {};
  private fired = new Map<string, number>();
  private alertLog: AlertLogEntry[] = [];
  private prevAt = new Map<string, number>();
  private knownActual = new Map<string, string | null>();
  private knownRevised = new Map<string, string | null>();
  private knownArticles: Set<string> | null = null;
  private tickTimer: unknown = null;
  private refreshTimer: unknown = null;
  private alertTimer: unknown = null;
  private lastAlertCheck = 0;
  private flash: Flash | null = null;
  private flashSeq = 0;

  constructor(deps: NewsDeps) {
    this.deps = deps;
    this.settings = cleanSettings(this.read(STORAGE_KEYS.settings));
    this.calFilters = { ...DEFAULT_CAL_FILTERS, preset: this.settings.defaultView, currencies: [...this.settings.currencies], impacts: [...this.settings.impacts] };
    this.feedFilters = { ...DEFAULT_FEED_FILTERS, categories: [...this.settings.newsCategories] };
    const bm = this.read(STORAGE_KEYS.bookmarks);
    this.bookmarks = Array.isArray(bm) ? bm.filter((b): b is Bookmark => isObj(b) && typeof b.id === 'string' && typeof b.title === 'string' && typeof b.link === 'string').slice(0, 200) : [];
    const ar = this.read(STORAGE_KEYS.archive);
    if (isObj(ar)) for (const [k, r] of Object.entries(ar)) if (isObj(r) && Number.isFinite(r.at) && typeof r.title === 'string' && r.provider !== 'demo') this.archive[k] = r as unknown as ArchiveRecord;
    const fired = this.read(STORAGE_KEYS.fired);
    if (Array.isArray(fired)) for (const f of fired) if (Array.isArray(f) && typeof f[0] === 'string' && typeof f[1] === 'number') this.fired.set(f[0], f[1]);
    const log = this.read(STORAGE_KEYS.log);
    this.alertLog = Array.isArray(log) ? log.filter((l): l is AlertLogEntry => isObj(l) && typeof l.title === 'string' && typeof l.at === 'number').slice(0, 100) : [];
    this.scheduleRefresh();
  }

  /* ---- external store ---- */
  readonly subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  readonly getSnapshot = (): NewsSnapshot => (this.snap ??= this.build());
  private emit(): void { this.snap = null; this.version++; for (const fn of [...this.listeners]) { try { fn(); } catch { /* a listener never breaks the store */ } } }

  private read(key: string): unknown { try { const s = this.deps.storage?.getItem(key); return s ? JSON.parse(s) : null; } catch { return null; } }
  private write(key: string, value: unknown): void { try { this.deps.storage?.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked: kept in memory */ } }

  /* ---- lifecycle ---- */
  start(): void {
    if (this.disposed) return;
    this.visible = true;
    if (this.tickTimer === null) this.tickTimer = this.deps.setInterval(() => this.onTick(), TICK_MS);
    this.scheduleRefresh();
    const stale = (s: Loadable<unknown>) => !s.data || !s.okAt || this.deps.now() - s.okAt > this.settings.refreshMin * 60_000;
    if (stale(this.slots.base) || stale(this.slots.feed)) this.refresh(false); else this.emit();
  }
  stop(): void {
    this.visible = false;
    if (this.tickTimer !== null) { this.deps.clearInterval(this.tickTimer); this.tickTimer = null; }
    this.scheduleRefresh();
    this.emit();
  }
  dispose(): void {
    this.disposed = true; this.visible = false;
    for (const t of [this.tickTimer, this.refreshTimer, this.alertTimer]) if (t !== null) this.deps.clearInterval(t);
    this.tickTimer = this.refreshTimer = this.alertTimer = null;
    for (const a of this.aborts.values()) a.abort();
    this.aborts.clear(); this.listeners.clear();
  }
  /** While hidden the module keeps reading only when alerts are on (slower), so alerts work from other views. */
  private scheduleRefresh(): void {
    if (this.refreshTimer !== null) { this.deps.clearInterval(this.refreshTimer); this.refreshTimer = null; }
    if (this.alertTimer !== null) { this.deps.clearInterval(this.alertTimer); this.alertTimer = null; }
    if (this.disposed) return;
    const alertsOn = this.settings.alerts.enabled && !this.settings.demo;
    if (!this.visible && !alertsOn) return;
    const min = this.visible ? this.settings.refreshMin : Math.max(this.settings.refreshMin, HIDDEN_REFRESH_MIN);
    this.refreshTimer = this.deps.setInterval(() => this.refresh(false), min * 60_000);
    if (!this.visible && alertsOn) this.alertTimer = this.deps.setInterval(() => this.checkAlerts(), ALERT_CHECK_MS * 4);
  }
  private onTick(): void {
    const now = this.deps.now();
    if (now - this.lastAlertCheck >= ALERT_CHECK_MS) this.checkAlerts();
    this.emit();
  }

  /* ---- loading ---- */
  refresh(manual = true): void {
    if (this.disposed) return;
    if (this.settings.demo) { this.loadDemo(); return; }
    const base = this.baseRange();
    void this.loadCalendar('base', base.from, base.to);
    this.loadViewIfNeeded();
    void this.loadFeed();
    if (this.tab === 'banks' || this.slots.banks.data || manual) void this.loadBanks();
    if (manual) this.deps.refreshShared();
  }
  /** Yesterday to six days ahead (UTC days): enough for the summary, timeline, alerts and market-impact view. */
  private baseRange(): { from: string; to: string } {
    const now = this.deps.now();
    const today = new Date(now).toISOString().slice(0, 10);
    return { from: addDays(today, -1), to: addDays(today, 6) };
  }
  private range(): Range { return presetRange(this.calFilters.preset, this.deps.now(), this.settings.timezone, { from: this.calFilters.from, to: this.calFilters.to }); }
  private loadViewIfNeeded(): void {
    if (this.settings.demo) return;
    const want = utcDays(this.range());
    const base = this.baseRange();
    if (want.from >= base.from && want.to <= base.to) { this.viewKey = ''; this.slots.view = EMPTY_LOAD; return; }
    const key = want.from + '/' + want.to;
    if (key === this.viewKey && this.slots.view.data && this.slots.view.okAt && this.deps.now() - this.slots.view.okAt < this.settings.refreshMin * 60_000) return;
    this.viewKey = key;
    void this.loadCalendar('view', want.from, want.to);
  }
  private async get(slot: Slot, path: string): Promise<{ ok: boolean; status: number; json: unknown } | null> {
    this.aborts.get(slot)?.abort();
    const ac = new AbortController();
    this.aborts.set(slot, ac);
    const sent = this.deps.now();
    try {
      const r = await this.deps.request(path, ac.signal);
      const json = await r.json().catch(() => null);
      if (ac.signal.aborted) return null;
      const skew = clockSkew(r.headers.get('date'), sent, this.deps.now());
      if (skew !== null) this.skew = skew;
      return { ok: r.ok, status: r.status, json };
    } catch (e) {
      if (ac.signal.aborted) return null;
      throw e;
    } finally { if (this.aborts.get(slot) === ac) this.aborts.delete(slot); }
  }
  private begin(slot: Slot): void { const s = this.slots[slot]; this.slots[slot] = { ...s, loading: true, attemptAt: this.deps.now() } as never; this.emit(); }
  private fail(slot: Slot, error: string): void { const s = this.slots[slot]; this.slots[slot] = { ...s, loading: false, error } as never; this.emit(); }
  private async loadCalendar(slot: 'base' | 'view', from: string, to: string): Promise<void> {
    this.begin(slot);
    try {
      const r = await this.get(slot, '/api/news/intel/calendar?from=' + encodeURIComponent(from) + '&to=' + encodeURIComponent(to));
      if (!r || this.settings.demo) { if (!r) this.slots[slot] = { ...this.slots[slot], loading: false }; return; }
      const data = r.ok ? asCalendar(r.json) : null;
      if (!data) { this.fail(slot, r.ok ? 'The calendar answer could not be read.' : errorText(r.status, r.json)); return; }
      this.track(data.events);
      this.slots[slot] = { data, loading: false, error: null, attemptAt: this.slots[slot].attemptAt, okAt: this.deps.now() };
      if (slot === 'base') { this.archive = mergeArchive(this.archive, data.events, this.deps.now()); this.write(STORAGE_KEYS.archive, this.archive); }
      this.checkAlerts();
      this.emit();
    } catch (e) { this.fail(slot, 'Calendar request failed: ' + String((e as Error)?.message || e).slice(0, 160)); }
  }
  private async loadFeed(): Promise<void> {
    this.begin('feed');
    try {
      const r = await this.get('feed', '/api/news/intel/feed');
      if (!r || this.settings.demo) { if (!r) this.slots.feed = { ...this.slots.feed, loading: false }; return; }
      const data = r.ok ? asFeed(r.json) : null;
      if (!data) { this.fail('feed', r.ok ? 'The news answer could not be read.' : errorText(r.status, r.json)); return; }
      this.slots.feed = { data, loading: false, error: null, attemptAt: this.slots.feed.attemptAt, okAt: this.deps.now() };
      this.checkNewsAlerts(data.articles);
      this.emit();
    } catch (e) { this.fail('feed', 'News request failed: ' + String((e as Error)?.message || e).slice(0, 160)); }
  }
  private async loadBanks(): Promise<void> {
    this.begin('banks');
    try {
      const r = await this.get('banks', '/api/news/intel/central-banks');
      if (!r || this.settings.demo) { if (!r) this.slots.banks = { ...this.slots.banks, loading: false }; return; }
      const data = r.ok ? asBanks(r.json) : null;
      if (!data) { this.fail('banks', r.ok ? 'The central-bank answer could not be read.' : errorText(r.status, r.json)); return; }
      this.slots.banks = { data, loading: false, error: null, attemptAt: this.slots.banks.attemptAt, okAt: this.deps.now() };
      this.emit();
    } catch (e) { this.fail('banks', 'Central-bank request failed: ' + String((e as Error)?.message || e).slice(0, 160)); }
  }
  private loadDemo(): void {
    for (const a of this.aborts.values()) a.abort();
    this.aborts.clear();
    const now = this.deps.now();
    const ok = <T,>(data: T): Loadable<T> => ({ data, loading: false, error: null, attemptAt: now, okAt: now });
    this.slots = { base: ok(demoCalendar(now)), view: EMPTY_LOAD, feed: ok(demoFeed(now)), banks: ok(demoBanks(now)) };
    this.viewKey = '';
    this.emit();
  }
  /** Remembers each release's scheduled time and result, to detect reschedules, new results and revisions. */
  private track(events: readonly NewsEvent[]): void {
    for (const e of events) {
      const was = this.prevAt.get(e.id + '#t');
      if (was === undefined) this.prevAt.set(e.id + '#t', e.at);
      else if (was !== e.at) this.prevAt.set(e.id, was);
    }
  }

  /* ---- alerts (informational) ---- */
  private qualifies(e: NewsEvent, a: AlertPrefs): boolean {
    if (a.currencies.length && !(e.currency && a.currencies.includes(e.currency))) return false;
    if (a.impacts.includes(e.impact)) return true;
    return (a.inflation && e.category === 'Inflation') || (a.employment && e.category === 'Employment') || (a.centralBank && (e.category === 'Interest Rates' || e.category === 'Central Banks'));
  }
  private fire(key: string, title: string, body: string, kind: string): void {
    const now = this.deps.now();
    if (this.fired.has(key)) return;
    this.fired.set(key, now);
    const cutoff = now - 14 * 86400000;
    for (const [k, t] of this.fired) if (t < cutoff) this.fired.delete(k);
    this.write(STORAGE_KEYS.fired, [...this.fired].slice(-600));
    this.alertLog = [{ at: now, key, title, body, kind }, ...this.alertLog].slice(0, 100);
    this.write(STORAGE_KEYS.log, this.alertLog);
    this.deps.notify(title, body, { dedupeKey: 'news-intel:' + key, kind, browser: this.settings.alerts.browser });
  }
  checkAlerts(): void {
    this.lastAlertCheck = this.deps.now();
    const a = this.settings.alerts;
    const cal = this.slots.base.data;
    if (!cal) return;
    const first = this.knownActual.size === 0;
    const now = this.deps.now();
    const caps = cal.provider.capabilities;
    for (const e of cal.events) {
      const actualWas = this.knownActual.get(e.id), revisedWas = this.knownRevised.get(e.id);
      this.knownActual.set(e.id, e.actual); this.knownRevised.set(e.id, e.revised);
      if (!a.enabled || this.settings.demo || e.demo || !this.qualifies(e, a)) continue;
      const when = new Date(e.at).toISOString().slice(0, 16);
      const label = (e.currency ? e.currency + ' ' : '') + e.title;
      if (a.approaching && !e.allDay && e.at > now && e.at - now <= a.approachingMin * 60_000 && clockSynced(this.skew)) {
        this.fire('soon:' + e.id + ':' + e.at, 'Upcoming: ' + label, 'Scheduled in about ' + Math.max(1, Math.round((e.at - now) / 60000)) + ' min (' + e.impact + ' impact). Informational only.', 'info');
      }
      /* Results and revisions alert only when they appear after the first read (no burst of old results on start). */
      if (!first && actualWas === null && e.actual !== null) {
        const s = surprise(e.actual, e.forecast);
        if (a.released) this.fire('rel:' + e.id, 'Released: ' + label, 'Actual ' + e.actual + (e.forecast ? ', forecast ' + e.forecast : '') + (e.previous ? ', previous ' + e.previous : '') + '. Informational only.', 'info');
        if (a.surprise && s && s.direction !== 'inline') this.fire('sur:' + e.id, 'Differs from forecast: ' + label, s.text + ' (' + e.actual + ' vs ' + e.forecast + '). Not a trading signal.', 'warn');
      }
      if (!first && a.revised && e.revised !== null && revisedWas === null && actualWas !== undefined) this.fire('rev:' + e.id + ':' + e.revised, 'Revised: ' + label, 'The previous figure was revised to ' + e.revised + '. Informational only.', 'info');
      if (a.delayed && caps.actual && eventStatus(e, now, caps) === 'DELAYED') this.fire('del:' + e.id, 'No result yet: ' + label, 'Scheduled ' + when + ' UTC; the provider has not published a result. Informational only.', 'warn');
      const moved = this.prevAt.get(e.id);
      if (a.delayed && moved !== undefined && moved !== e.at) this.fire('mov:' + e.id + ':' + e.at, 'Rescheduled: ' + label, 'The provider moved this release to ' + when + ' UTC. Informational only.', 'warn');
    }
  }
  private checkNewsAlerts(articles: readonly Article[]): void {
    const first = this.knownArticles === null;
    const seen = this.knownArticles ?? new Set<string>();
    const a = this.settings.alerts;
    for (const art of articles) {
      if (seen.has(art.id)) continue;
      seen.add(art.id);
      if (first || !a.enabled || !a.importantNews || this.settings.demo || art.demo) continue;
      if (art.verification === 'official') this.fire('news:' + art.id, 'Official: ' + art.publisher, art.title.slice(0, 160), 'info');
    }
    this.knownArticles = seen;
  }

  /* ---- UI actions ---- */
  setTab(tab: Tab): void { this.tab = tab; if (tab === 'banks' && !this.slots.banks.data && !this.slots.banks.loading && !this.settings.demo) void this.loadBanks(); this.emit(); }
  setCalFilters(patch: Partial<CalFilters>): void {
    this.calFilters = { ...this.calFilters, ...patch };
    this.page = 1;
    this.loadViewIfNeeded();
    this.emit();
  }
  resetCalFilters(): void { this.setCalFilters({ ...DEFAULT_CAL_FILTERS, preset: this.settings.defaultView, currencies: [...this.settings.currencies], impacts: [...this.settings.impacts] }); }
  setFeedFilters(patch: Partial<FeedFilters>): void { this.feedFilters = { ...this.feedFilters, ...patch }; this.feedPage = 1; this.emit(); }
  setPage(n: number): void { this.page = Math.max(1, n); this.emit(); }
  setFeedPage(n: number): void { this.feedPage = Math.max(1, n); this.emit(); }
  select(id: string | null): void { this.selectedId = id; this.emit(); }
  /** Summary card → filtered view. */
  openSummary(card: 'today' | 'high' | 'upcoming' | 'released' | 'headlines' | 'volatility'): void {
    if (card === 'headlines') { this.tab = 'news'; this.feedFilters = { ...DEFAULT_FEED_FILTERS, verification: ['official', 'reporting'], categories: ['Central Banks', 'Inflation', 'Interest Rates'] }; this.feedPage = 1; this.emit(); return; }
    if (card === 'volatility') { this.tab = 'timeline'; this.emit(); return; }
    this.tab = 'calendar';
    const base = { ...DEFAULT_CAL_FILTERS, currencies: [...this.settings.currencies] };
    this.calFilters = card === 'today' ? { ...base, preset: 'today' }
      : card === 'high' ? { ...base, preset: 'today', impacts: ['High'] }
      : card === 'upcoming' ? { ...base, preset: 'thisWeek', status: 'upcoming' }
      : { ...base, preset: 'today', status: 'released' };
    this.page = 1;
    this.loadViewIfNeeded();
    this.emit();
  }
  toggleBookmark(a: Article): void {
    if (a.demo) { this.say('warn', 'Demo articles cannot be bookmarked.'); return; }
    const has = this.bookmarks.some(b => b.id === a.id);
    this.bookmarks = has ? this.bookmarks.filter(b => b.id !== a.id) : [bookmarkOf(a, this.deps.now()), ...this.bookmarks].slice(0, 200);
    this.write(STORAGE_KEYS.bookmarks, this.bookmarks);
    this.say('good', has ? 'Bookmark removed.' : 'Bookmarked (stored on this device).');
  }
  removeBookmark(id: string): void { this.bookmarks = this.bookmarks.filter(b => b.id !== id); this.write(STORAGE_KEYS.bookmarks, this.bookmarks); this.emit(); }
  updateSettings(patch: Partial<NewsSettings>): void {
    const wasDemo = this.settings.demo;
    this.settings = cleanSettings({ ...this.settings, ...patch });
    this.write(STORAGE_KEYS.settings, this.settings);
    this.scheduleRefresh();
    if (patch.demo !== undefined && patch.demo !== wasDemo) {
      this.slots = { base: EMPTY_LOAD, view: EMPTY_LOAD, feed: EMPTY_LOAD, banks: EMPTY_LOAD };
      this.viewKey = ''; this.selectedId = null;
      this.refresh(false);
      this.say(this.settings.demo ? 'warn' : 'good', this.settings.demo ? 'Demo mode on — all records are fictional and labelled DEMO.' : 'Demo mode off — live provider data only.');
      return;
    }
    if (patch.timezone !== undefined) this.loadViewIfNeeded();
    this.emit();
  }
  updateAlerts(patch: Partial<AlertPrefs>): void { this.updateSettings({ alerts: { ...this.settings.alerts, ...patch } }); }
  async enableBrowser(): Promise<void> {
    const p = await this.deps.requestBrowserPermission().catch(() => 'denied');
    if (p === 'granted') this.updateAlerts({ browser: true }); else this.say('warn', 'Browser notifications were not allowed; in-app alerts still work.');
  }
  clearAlertLog(): void { this.alertLog = []; this.write(STORAGE_KEYS.log, []); this.emit(); }
  clearArchive(): void { this.archive = {}; this.write(STORAGE_KEYS.archive, {}); this.emit(); }
  nav(target: 'chart' | 'scanner' | 'signals' | 'sniper' | 'command', symbol: string | null): void {
    if (!this.deps.nav(target, symbol)) this.say('warn', 'This market is not available in the app.');
  }
  standAside(symbol: string): string | null { try { return this.deps.standAside(symbol); } catch { return null; } }
  say(tone: Flash['tone'], text: string): void {
    const id = ++this.flashSeq;
    this.flash = { id, tone, text };
    this.emit();
    this.deps.setTimeout(() => { if (this.flash?.id === id) { this.flash = null; this.emit(); } }, 4000);
  }
  /** The live calendar of the last good read (never demo), for other modules. */
  liveEvents(): readonly NewsEvent[] | null { const d = this.slots.base.data; return d && !d.demo && !this.settings.demo ? d.events : null; }
  currentSettings(): NewsSettings { return this.settings; }

  /* ---- snapshot ---- */
  private build(): NewsSnapshot {
    const now = this.deps.now();
    const zone = this.settings.timezone;
    const range = this.range();
    const base = this.slots.base, view = this.slots.view;
    const viewData = view.data ?? base.data;
    const baseEvents = base.data?.events ?? null;
    const caps = (viewData ?? base.data)?.provider.capabilities ?? null;
    const allEvents = viewData ? merge(viewData.events, baseEvents ?? []) : [];
    const rows = caps ? filterEvents(allEvents, this.calFilters, range, now, caps) : [];
    const today = presetRange('today', now, zone);
    const articles = this.slots.feed.data?.articles ?? null;
    const bookmarkIds = new Set(this.bookmarks.map(b => b.id));
    const feedRows = articles ? filterArticles(articles, this.feedFilters, bookmarkIds) : [];
    const providers = dedupeProviders([...(base.data?.providers ?? []), ...(this.slots.feed.data?.providers ?? [])]);
    const selected = this.selectedId ? allEvents.find(e => e.id === this.selectedId) ?? this.archive[this.selectedId] ?? null : null;
    const calendarStale = !!base.data && (base.data.stale || (base.okAt !== null && now - base.okAt > CALENDAR_STALE_MS) || now - base.data.fetched_at > CALENDAR_STALE_MS);
    const feedStale = !!this.slots.feed.data && (this.slots.feed.data.stale || now - this.slots.feed.data.fetched_at > FEED_STALE_MS);
    return {
      version: this.version, now, visible: this.visible, tab: this.tab, settings: this.settings, demo: this.settings.demo,
      calFilters: this.calFilters, feedFilters: this.feedFilters, range, base, view, feed: this.slots.feed, banks: this.slots.banks,
      events: allEvents, calendarRows: rows, page: Math.min(this.page, Math.max(1, Math.ceil(rows.length / PAGE_SIZE))),
      articles: articles ?? [], feedRows, feedPage: Math.min(this.feedPage, Math.max(1, Math.ceil(feedRows.length / PAGE_SIZE))),
      summary: summary(baseEvents, articles, now, caps, BEFORE_MIN, AFTER_MIN, today),
      timeline: timeline(baseEvents ?? [], now), windows: volatilityWindows(baseEvents ?? [], BEFORE_MIN, AFTER_MIN, now, now + 24 * 3600_000),
      selectedId: this.selectedId, selected, providers, calendarStale, feedStale, skew: this.skew, synced: clockSynced(this.skew),
      bookmarks: this.bookmarks, bookmarkIds, archive: Object.values(this.archive).sort((a, b) => b.at - a.at), alertLog: this.alertLog,
      prevAt: this.prevAt, browserPermission: safe(() => this.deps.browserPermission(), 'unsupported'), hosted: safe(() => this.deps.hosted(), false), flash: this.flash
    };
  }
}

function merge(primary: readonly NewsEvent[], extra: readonly NewsEvent[]): NewsEvent[] {
  const byId = new Map<string, NewsEvent>();
  for (const e of extra) byId.set(e.id, e);
  for (const e of primary) byId.set(e.id, e);
  return [...byId.values()].sort((a, b) => a.at - b.at || (a.impact === 'High' ? -1 : 0) - (b.impact === 'High' ? -1 : 0));
}
function dedupeProviders(list: readonly ProviderHealth[]): ProviderHealth[] {
  const m = new Map<string, ProviderHealth>();
  for (const p of list) if (p && typeof p.id === 'string') m.set(p.id, p);
  return [...m.values()];
}
function safe<T>(fn: () => T, d: T): T { try { return fn(); } catch { return d; } }

