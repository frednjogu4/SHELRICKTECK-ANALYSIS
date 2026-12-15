/*
 * Sniper Alert Centre — the alert service of the browser.
 *
 * Inputs (all existing engines; nothing is generated here):
 *  - the durable server engine: /api/sniper/signals snapshot + event stream
 *    (resumable subscription), /status, /stats and /revisions/:id;
 *  - the browser Sniper monitor: each scan of the selected markets (observeMonitor);
 *  - health: price feed, broker bridge, durable engine, economic calendar.
 *
 * It keeps the alert ledger (localStorage, versioned), applies the expiry
 * policy, refuses duplicates, and delivers notifications on the channels the
 * user enabled, rate-limited and never twice for the same event. It has no
 * route to any order, broker command or execution path.
 */
import type { Alert, AlertEvent, AssetClass, Channel, DeliveryRecord, NotifyCategory, Preferences, Timeframe } from './types.ts';
import { KINDS, NOTIFY_CATEGORIES, QUICK_MARKETS, STORAGE_KEYS, TIMEFRAMES } from './types.ts';
import { expireIfDue, pendingExpiry, transition } from './lifecycle.ts';
import { advanceDurable, applyWarnings, durableAlert, observeBrowser, validDurable, type BrowserReading, type DurableSignal, type WarningCondition } from './sources.ts';
import { demoAlerts } from './demo.ts';

/* ------------------------------------------------------------------ dependencies */

export interface Health {
  readonly feed: { readonly status: string; readonly detail: string; readonly lastTickAt: number };
  readonly broker: { readonly transport: string; readonly broker: string; readonly execution: string };
  readonly monitor: { readonly on: boolean; readonly intervalMs: number; readonly minConfidence: number; readonly watched: readonly string[] };
  readonly calendar: { readonly loaded: boolean; readonly fetchedAt: number | null; readonly error: string };
}

export interface NewsRead { readonly phase: 'clear' | 'ahead' | 'aside' | 'unknown'; readonly detail: string }

export interface MarketContext {
  readonly price: number | null;
  readonly bid: number | null;
  readonly ask: number | null;
  readonly at: number;
  readonly digits: number;
  readonly source: string;
}

export interface AlertDeps {
  request(path: string, signal: AbortSignal): Promise<Response>;
  hosted(): boolean;
  health(): Health;
  news(sym: string): NewsRead;
  market(sym: string): MarketContext | null;
  session(now: number): string;
  assetClassOf(sym: string): AssetClass;
  /** In-app channel: toast + Signal Notification Centre record. */
  inApp(title: string, body: string, o: { tag: string; kind: 'ok' | 'warn' | 'err' | ''; symbol: string; timeframe: string }): void;
  browserPermission(): string;
  requestBrowserPermission(): Promise<string>;
  /** Returns the Notification object, or throws. */
  browserNotify(title: string, body: string, tag: string): { onshow: unknown; onerror: unknown; onclick: unknown; close(): void };
  chime(kind: 'buy' | 'sell' | 'warn'): void;
  nav(target: 'sniper-entry' | 'scanner' | 'signals' | 'command' | 'watchlist' | 'news' | 'chart', sym?: string): boolean;
  storage: Storage | null;
  now(): number;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(id: unknown): void;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
  subscribe(handlers: { onSnapshot(s: unknown): void; onEvent(e: { type: string; seq: number | null; data: unknown }): void; onStatus(s: string): void }): { start(): void; dispose(): void };
}

/* ------------------------------------------------------------------ preferences */

export const DEFAULT_PREFS: Preferences = {
  v: 1,
  categories: { new_signal: true, confirmation: true, invalidation: true, expiry: false, developing: false, levels: true, volatility: false, news: true, data_disconnected: true, engine_failure: true },
  channels: { inApp: true, browser: true, sound: false }, /* browser: only effective once the user grants permission */
  markets: [], timeframes: [], kinds: [], maxPerMinute: 6, demo: false, pageSize: 50, updatedAt: 0
};

export function cleanPrefs(raw: unknown): Preferences {
  const p = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const cats = (p.categories && typeof p.categories === 'object' ? p.categories : {}) as Record<string, unknown>;
  const ch = (p.channels && typeof p.channels === 'object' ? p.channels : {}) as Record<string, unknown>;
  const list = <T extends string>(v: unknown, allowed: readonly T[]): T[] => (Array.isArray(v) ? v.filter((x): x is T => allowed.includes(x as T)) : []);
  const n = Number(p.maxPerMinute);
  const size = Number(p.pageSize);
  return {
    v: 1,
    categories: Object.fromEntries(NOTIFY_CATEGORIES.map(c => [c, typeof cats[c] === 'boolean' ? cats[c] : DEFAULT_PREFS.categories[c]])) as Record<NotifyCategory, boolean>,
    channels: { inApp: typeof ch.inApp === 'boolean' ? ch.inApp : true, browser: typeof ch.browser === 'boolean' ? ch.browser : true, sound: ch.sound === true },
    markets: list(p.markets, [...QUICK_MARKETS, 'commodities', 'synthetics', 'other'] as AssetClass[]),
    timeframes: list(p.timeframes, TIMEFRAMES),
    kinds: list(p.kinds, KINDS),
    maxPerMinute: Number.isInteger(n) && n >= 1 && n <= 30 ? n : DEFAULT_PREFS.maxPerMinute,
    demo: p.demo === true,
    pageSize: [25, 50, 100].includes(size) ? size : 50,
    updatedAt: Number(p.updatedAt) > 0 ? Number(p.updatedAt) : 0
  };
}

export function readPrefs(storage: Storage | null): Preferences {
  try { return cleanPrefs(JSON.parse(storage?.getItem(STORAGE_KEYS.prefs) ?? 'null')); } catch { return cleanPrefs(null); }
}

/* ------------------------------------------------------------------ ledger persistence */

const LEDGER_MAX = 600;
const DELIVERY_MAX = 400;
const MONITOR_TAG = 'Sniper monitor notifier';

interface Ledger {
  v: 1;
  alerts: Alert[];
  seen: string[];
  archived: string[];
  deliveries: DeliveryRecord[];
  counters: { duplicatesPrevented: number; unavailableReads: number; since: number };
  lastScanAt: number;
}

function validAlert(a: unknown): a is Alert {
  if (!a || typeof a !== 'object') return false;
  const x = a as Record<string, unknown>;
  return typeof x.id === 'string' && typeof x.instrument === 'string' && typeof x.status === 'string' && Array.isArray(x.events) && x.events.length > 0
    && typeof x.createdAt === 'number' && x.origin !== 'demo' && x.demo !== true;
}

export function loadLedger(storage: Storage | null, now: number): Ledger {
  const empty: Ledger = { v: 1, alerts: [], seen: [], archived: [], deliveries: [], counters: { duplicatesPrevented: 0, unavailableReads: 0, since: now }, lastScanAt: 0 };
  try {
    const raw = JSON.parse(storage?.getItem(STORAGE_KEYS.ledger) ?? 'null') as Partial<Ledger> | null;
    if (!raw || raw.v !== 1) return empty;
    const strs = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string').slice(-2000) : []);
    const c = (raw.counters ?? {}) as Partial<Ledger['counters']>;
    return {
      v: 1,
      alerts: Array.isArray(raw.alerts) ? raw.alerts.filter(validAlert) : [],
      seen: strs(raw.seen), archived: strs(raw.archived),
      deliveries: Array.isArray(raw.deliveries) ? raw.deliveries.filter(d => d && typeof d.id === 'string' && typeof d.alertId === 'string').slice(0, DELIVERY_MAX) : [],
      counters: { duplicatesPrevented: Number(c.duplicatesPrevented) || 0, unavailableReads: Number(c.unavailableReads) || 0, since: Number(c.since) || now },
      lastScanAt: Number(raw.lastScanAt) || 0
    };
  } catch { return empty; }
}

/** Keeps every open alert and the most recent closed ones (history is capped on this device only; the durable engine keeps its own). */
export function trimLedger(alerts: readonly Alert[]): Alert[] {
  if (alerts.length <= LEDGER_MAX) return [...alerts];
  const open = alerts.filter(a => ['NEW', 'DEVELOPING', 'CONFIRMED', 'ACTIVE'].includes(a.status));
  const closed = alerts.filter(a => !open.includes(a)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, Math.max(0, LEDGER_MAX - open.length));
  return [...open, ...closed];
}

/* ------------------------------------------------------------------ snapshot */

/** A brief stream drop that reconnects within this window raises no alert. */
export const DISCONNECT_GRACE_MS = 45_000;
/** More than this many notifications from one update are sent as a single summary. */
export const BURST_GROUP = 2;
interface Ready { a: Alert; id: string; lastSeq: number; cat: NotifyCategory; title: string; events: readonly AlertEvent[] }
/** Price feed / broker bridge health: raise after 20 s bad, resolve after 15 s clear. */
export const RAISE_AFTER_MS = 20_000;
export const RESOLVE_AFTER_MS = 15_000;
const FLAPPING_KEYS = new Set(['data:feed', 'broker:bridge']);

export type DurableState = 'IDLE' | 'CONNECTING' | 'CONNECTED' | 'RECONNECTING' | 'UNAVAILABLE' | 'HOSTED';

export interface DurableInfo {
  readonly state: DurableState;
  readonly detail: string;
  readonly phase: string | null;
  readonly reason: string | null;
  readonly lastCycleAt: number | null;
  readonly lastEventAt: number | null;
  readonly counters: { readonly duplicatesPrevented: number; readonly unavailableReads: number; readonly startedAt: number | null } | null;
  readonly stats: DurableStats | null;
}

export interface DurableStats {
  readonly total: number;
  readonly byStatus: Readonly<Record<string, number>>;
  readonly byStrategy: Readonly<Record<string, number>>;
  readonly first: number | null;
  readonly last: number | null;
  readonly revisions: number;
}

export interface RevisionState { readonly loading: boolean; readonly error: string; readonly count: number }

export interface AlertSnapshot {
  readonly ready: boolean;
  readonly demo: boolean;
  readonly alerts: readonly Alert[];
  readonly seen: ReadonlySet<string>;
  readonly archived: ReadonlySet<string>;
  readonly deliveries: readonly DeliveryRecord[];
  readonly prefs: Preferences;
  readonly durable: DurableInfo;
  readonly health: Health | null;
  readonly checkedAt: number;
  readonly lastScanAt: number;
  readonly lastAlertAt: number | null;
  readonly counters: { readonly duplicatesPrevented: number; readonly unavailableReads: number; readonly since: number };
  readonly permission: string;
  readonly revisions: Readonly<Record<string, RevisionState>>;
  readonly staleMarket: boolean;
  readonly online: boolean;
  readonly storageError: string;
}

const NOTIFY_WINDOW_MS = 10 * 60_000;

/** The category a batch of new events of one alert notifies under (null = none). */
export function categoryOf(a: Alert, events: readonly AlertEvent[]): NotifyCategory | null {
  const types = events.map(e => e.type);
  if (a.origin === 'system') {
    if (!types.includes('RAISED')) return null;
    return a.category === 'news' ? 'news' : a.category === 'volatility' ? 'volatility' : a.category === 'system' ? 'engine_failure' : 'data_disconnected';
  }
  if (types.includes('CREATED') && types.includes('CONFIRMED')) return 'new_signal';
  if (types.includes('INVALIDATED') || types.includes('SUPERSEDED') || types.includes('UNVERIFIABLE')) return types.includes('STOP_REACHED') ? 'levels' : 'invalidation';
  if (types.includes('COMPLETED') || types.includes('TARGET_REACHED') || types.includes('STOP_REACHED')) return 'levels';
  if (types.includes('CONFIRMED')) return 'confirmation';
  if (types.includes('EXPIRED')) return 'expiry';
  if (types.includes('DEVELOPING') || types.includes('CREATED')) return 'developing';
  return null;
}

/** Categories the existing Sniper monitor notifier already delivers for browser alerts (not sent twice). */
const MONITOR_DELIVERED: readonly NotifyCategory[] = ['new_signal', 'confirmation', 'levels', 'invalidation'];

export function prefsAllow(p: Preferences, a: Pick<Alert, 'assetClass' | 'frames' | 'kind' | 'origin'>, cat: NotifyCategory): boolean {
  if (!p.categories[cat]) return false;
  if (a.origin === 'system') return true; /* warnings are not market-scoped */
  if (p.markets.length && !p.markets.includes(a.assetClass)) return false;
  if (p.timeframes.length && !a.frames.some(t => p.timeframes.includes(t))) return false;
  if (p.kinds.length && !p.kinds.includes(a.kind)) return false;
  return true;
}

export class AlertStore {
  private readonly deps: AlertDeps;
  private ledger: Ledger;
  private prefs: Preferences;
  private snap: AlertSnapshot;
  private readonly listeners = new Set<() => void>();
  private sub: { start(): void; dispose(): void } | null = null;
  private healthTimer: unknown = null;
  private active = false;
  private disposed = false;
  private durable: DurableInfo;
  private health: Health | null = null;
  private checkedAt = 0;
  private everConnected = false;
  /** When the durable stream was last lost (null while connected). */
  private lostAt: number | null = null;
  private readonly badSince = new Map<string, number>();
  private readonly clearSince = new Map<string, number>();
  private brokerWasConnected = false;
  private monitorLastBatchUnavailable = false;
  private readonly sent: number[] = [];
  private readonly revisionState: Record<string, RevisionState> = {};
  private readonly aborts = new Set<AbortController>();
  private demoCache: { alerts: Alert[]; duplicatesPrevented: number; staleMarket: boolean } | null = null;
  private readonly mountedAt: number;
  private storageError = '';
  private lastPermission = 'default';

  constructor(deps: AlertDeps) {
    this.deps = deps;
    this.mountedAt = deps.now();
    this.ledger = loadLedger(deps.storage, this.mountedAt);
    this.prefs = readPrefs(deps.storage);
    this.durable = { state: deps.hosted() ? 'HOSTED' : 'IDLE', detail: deps.hosted() ? 'The durable engine runs on the PC / Render server; the hosted (Cloudflare) deployment does not provide it.' : 'Not connected yet.', phase: null, reason: null, lastCycleAt: null, lastEventAt: null, counters: null, stats: null };
    this.lastPermission = this.safePermission();
    this.snap = this.build();
  }

  /* ------------------------------------------------------------ subscription API */

  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getSnapshot = (): AlertSnapshot => this.snap;

  private emit(): void {
    this.snap = this.build();
    for (const fn of this.listeners) { try { fn(); } catch { /* a view failure must not stop the service */ } }
  }

  private build(): AlertSnapshot {
    const now = this.deps.now();
    const demo = this.prefs.demo;
    if (demo && !this.demoCache) this.demoCache = demoAlerts(now);
    const alerts = demo ? this.demoCache?.alerts ?? [] : this.ledger.alerts;
    const lastAlertAt = alerts.reduce<number | null>((m, a) => (a.origin !== 'system' && (m === null || a.createdAt > m) ? a.createdAt : m), null);
    return {
      ready: true, demo, alerts,
      seen: new Set(this.ledger.seen), archived: new Set(this.ledger.archived),
      deliveries: demo ? [] : this.ledger.deliveries,
      prefs: this.prefs,
      durable: demo ? { ...this.durable, state: 'IDLE', detail: 'Demo mode — the live engines are not shown.', stats: null } : this.durable,
      health: this.health, checkedAt: this.checkedAt, lastScanAt: demo ? 0 : this.ledger.lastScanAt, lastAlertAt,
      counters: demo ? { duplicatesPrevented: this.demoCache?.duplicatesPrevented ?? 0, unavailableReads: 0, since: now } : this.ledger.counters,
      permission: this.lastPermission, revisions: { ...this.revisionState },
      staleMarket: demo ? (this.demoCache?.staleMarket ?? false) : this.marketStale(),
      online: typeof navigator === 'undefined' || navigator.onLine !== false,
      storageError: this.storageError
    };
  }

  private safePermission(): string { try { return this.deps.browserPermission(); } catch { return 'unsupported'; } }

  private marketStale(): boolean {
    const h = this.health;
    if (!h) return false;
    return !(h.feed.status === 'live' && h.feed.lastTickAt > 0 && this.deps.now() - h.feed.lastTickAt < 30_000);
  }

  private save(): void {
    try {
      this.ledger.alerts = trimLedger(this.ledger.alerts);
      const ids = new Set(this.ledger.alerts.map(a => a.id));
      this.ledger.seen = this.ledger.seen.filter(id => ids.has(id));
      this.ledger.archived = this.ledger.archived.filter(id => ids.has(id));
      this.ledger.deliveries = this.ledger.deliveries.slice(0, DELIVERY_MAX);
      this.deps.storage?.setItem(STORAGE_KEYS.ledger, JSON.stringify(this.ledger));
      this.storageError = '';
    } catch (e) {
      this.storageError = 'Alert history could not be saved on this device (' + String((e as Error)?.message || e).slice(0, 80) + '). It stays in this session.';
    }
  }

  private savePrefs(): void {
    try { this.deps.storage?.setItem(STORAGE_KEYS.prefs, JSON.stringify(this.prefs)); }
    catch { this.storageError = 'Preferences could not be saved on this device.'; }
  }

  /* ------------------------------------------------------------ lifecycle */

  /** Starts the durable subscription (once) and the health checks. `foreground` = the view is open. */
  start(foreground = true): void {
    if (this.disposed) return;
    this.active = foreground;
    if (!this.sub && !this.deps.hosted()) {
      this.durable = { ...this.durable, state: 'CONNECTING', detail: 'Connecting to the durable engine…' };
      this.sub = this.deps.subscribe({
        onSnapshot: s => this.onDurableSnapshot(s),
        onEvent: e => this.onDurableEvent(e),
        onStatus: st => this.onDurableStatus(st)
      });
      this.sub.start();
    }
    this.restartHealth();
    this.tick();
    if (foreground) { void this.refreshServer(); }
  }

  /** Leaves the view: the service keeps running in the background at a slower health cadence. */
  stop(): void { this.active = false; this.restartHealth(); }

  private restartHealth(): void {
    if (this.healthTimer !== null) this.deps.clearInterval(this.healthTimer);
    this.healthTimer = this.deps.setInterval(() => this.tick(), this.active ? 5_000 : 30_000);
  }

  dispose(): void {
    this.disposed = true;
    this.sub?.dispose(); this.sub = null;
    if (this.healthTimer !== null) this.deps.clearInterval(this.healthTimer);
    for (const c of this.aborts) c.abort();
    this.aborts.clear();
    this.listeners.clear();
  }

  /** Re-reads status and statistics from the durable engine. */
  async refreshServer(): Promise<void> {
    if (this.deps.hosted() || this.disposed) return;
    const [status, stats] = await Promise.all([this.getJson('/api/sniper/signals/status'), this.getJson('/api/sniper/signals/stats')]);
    if (this.disposed) return;
    if (status.ok && status.body && typeof status.body === 'object') this.applyWorkerStatus(status.body as Record<string, unknown>);
    if (stats.ok && stats.body && typeof stats.body === 'object') {
      const s = stats.body as Record<string, unknown>;
      const rec = (v: unknown) => (v && typeof v === 'object' ? Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, n]) => Number.isFinite(Number(n))).map(([k, n]) => [k, Number(n)])) : {});
      this.durable = { ...this.durable, stats: { total: Number(s.total) || 0, byStatus: rec(s.byStatus), byStrategy: rec(s.byStrategy), first: Number(s.first) || null, last: Number(s.last) || null, revisions: Number(s.revisions) || 0 } };
    } else if (!status.ok && this.durable.state !== 'CONNECTED') {
      this.durable = { ...this.durable, state: 'UNAVAILABLE', detail: status.error || 'The durable engine did not answer.' };
    }
    this.emit();
  }

  private async getJson(path: string): Promise<{ ok: boolean; body: unknown; error: string }> {
    const c = new AbortController();
    this.aborts.add(c);
    const timer = this.deps.setTimeout(() => c.abort(), 10_000);
    try {
      const r = await this.deps.request(path, c.signal);
      const body = await r.json().catch(() => null);
      if (!r.ok) {
        const b = (body ?? {}) as Record<string, unknown>;
        return { ok: false, body, error: r.status === 404 ? 'Not provided by this server (HTTP 404).' : String(b.error || ('HTTP ' + r.status)).slice(0, 120) };
      }
      return { ok: true, body, error: '' };
    } catch (e) {
      return { ok: false, body: null, error: c.signal.aborted ? 'Timed out or cancelled.' : String((e as Error)?.message || e).slice(0, 120) };
    } finally { this.deps.clearTimeout(timer); this.aborts.delete(c); }
  }

  private applyWorkerStatus(s: Record<string, unknown>): void {
    const c = (s.counters && typeof s.counters === 'object' ? s.counters : null) as Record<string, unknown> | null;
    this.durable = {
      ...this.durable,
      phase: typeof s.phase === 'string' ? s.phase : null,
      reason: typeof s.reason === 'string' ? s.reason : null,
      lastCycleAt: Number(s.lastCycleCompletedAt) > 0 ? Number(s.lastCycleCompletedAt) : null,
      counters: c ? { duplicatesPrevented: Number(c.duplicatesPrevented) || 0, unavailableReads: Number(c.unavailableReads) || 0, startedAt: Number(c.startedAt) || null } : this.durable.counters
    };
  }

  /* ------------------------------------------------------------ durable engine */

  private upsertDurable(sigs: readonly DurableSignal[]): Array<readonly [string, number]> {
    const appended: Array<readonly [string, number]> = [];
    for (const s of sigs) {
      const id = 'd-' + s.id;
      const i = this.ledger.alerts.findIndex(a => a.id === id);
      const prev = i >= 0 ? this.ledger.alerts[i] : undefined;
      let next: Alert;
      try { next = prev ? advanceDurable(prev, s) : durableAlert([s], this.deps.assetClassOf); } catch { continue; }
      if (next === prev) continue;
      if (prev) this.ledger.alerts[i] = next; else this.ledger.alerts.unshift(next);
      for (const e of next.events.slice(prev ? prev.events.length : 0)) appended.push([id, e.seq]);
    }
    return appended;
  }

  private onDurableSnapshot(raw: unknown): void {
    const s = (raw ?? {}) as Record<string, unknown>;
    const list = [...(Array.isArray(s.signals) ? s.signals : []), ...(Array.isArray(s.active) ? s.active : [])].filter(validDurable);
    const latest = new Map<string, DurableSignal>();
    for (const x of list) { const p = latest.get(x.id); if (!p || x.revision > p.revision) latest.set(x.id, x); }
    const appended = this.upsertDurable([...latest.values()]);
    this.durable = { ...this.durable, state: 'CONNECTED', detail: 'Snapshot received.', lastEventAt: this.deps.now() };
    this.everConnected = true;
    this.afterIngest(appended);
  }

  private onDurableEvent(e: { type: string; seq: number | null; data: unknown }): void {
    if (e.type === 'scanner' && e.data && typeof e.data === 'object') { this.applyWorkerStatus(e.data as Record<string, unknown>); this.emit(); return; }
    if ((e.type === 'signal.created' || e.type === 'signal.updated') && validDurable(e.data)) {
      const appended = this.upsertDurable([e.data]);
      this.durable = { ...this.durable, lastEventAt: this.deps.now() };
      if (e.type === 'signal.created') void this.refreshServer();
      this.afterIngest(appended);
    }
  }

  private onDurableStatus(st: string): void {
    const now = this.deps.now();
    if (st === 'CONNECTED') this.lostAt = null;
    else if (this.lostAt === null) this.lostAt = now;
    if (st === 'CONNECTED') { this.everConnected = true; this.durable = { ...this.durable, state: 'CONNECTED', detail: 'Event stream connected.', lastEventAt: now }; }
    else if (st === 'RECONNECTING') this.durable = { ...this.durable, state: 'RECONNECTING', detail: 'Stream interrupted; reconnecting with back-off. No signal is assumed meanwhile.' };
    else this.durable = { ...this.durable, state: 'UNAVAILABLE', detail: 'The durable engine is not reachable on this server (not configured, stopped, or not provided).' };
    this.tick();
  }

  /** Loads the full revision history of one durable signal (detail panel). */
  async loadRevisions(alertId: string): Promise<void> {
    const id = alertId.startsWith('d-') ? alertId.slice(2) : '';
    if (!/^[a-f0-9]{64}$/.test(id) || this.deps.hosted()) return;
    this.revisionState[alertId] = { loading: true, error: '', count: 0 };
    this.emit();
    const r = await this.getJson('/api/sniper/signals/revisions/' + id);
    if (this.disposed) return;
    if (!r.ok) { this.revisionState[alertId] = { loading: false, error: r.error, count: 0 }; this.emit(); return; }
    const revs = (((r.body ?? {}) as Record<string, unknown>).revisions);
    const list = (Array.isArray(revs) ? revs : []).map(x => (x && typeof x === 'object' ? (x as Record<string, unknown>).data : null)).filter(validDurable);
    if (list.length) {
      const i = this.ledger.alerts.findIndex(a => a.id === alertId);
      try {
        const rebuilt = durableAlert(list, this.deps.assetClassOf);
        if (i >= 0) this.ledger.alerts[i] = rebuilt; else this.ledger.alerts.unshift(rebuilt);
        this.save();
      } catch { /* keep what we had */ }
    }
    this.revisionState[alertId] = { loading: false, error: '', count: list.length };
    this.emit();
  }

  /* ------------------------------------------------------------ browser monitor */

  /**
   * One scan of the browser Sniper monitor. `qualified` = symbols that met the
   * Sniper filters (the same list the monitor alerts on).
   */
  observeMonitor(results: readonly BrowserReading[], qualified: readonly string[], minConfidence: number, watched: readonly string[]): void {
    if (this.disposed) return;
    const now = this.deps.now();
    const r = observeBrowser(this.ledger.alerts, results, { now, watched: new Set(watched), qualified: new Set(qualified), minConfidence, assetClassOf: this.deps.assetClassOf });
    this.ledger.alerts = r.alerts;
    this.ledger.counters = { ...this.ledger.counters, duplicatesPrevented: this.ledger.counters.duplicatesPrevented + r.duplicatesPrevented, unavailableReads: this.ledger.counters.unavailableReads + r.unavailable };
    this.ledger.lastScanAt = now;
    const relevant = results.filter(x => x && watched.includes(x.symbol));
    this.monitorLastBatchUnavailable = relevant.length > 0 && relevant.every(x => !!x.error);
    /* The monitor notifier runs just before this scan is observed: link its records to the alert they were about. */
    this.ledger.deliveries = this.ledger.deliveries.map(d => {
      if (!d.alertId.startsWith('monitor:') || now - d.at > 5_000) return d;
      const sym = d.alertId.slice(8);
      const al = this.ledger.alerts.find(x => x.origin === 'browser' && x.instrument === sym);
      return al ? { ...d, alertId: al.id, eventSeq: al.events.length } : d;
    });
    this.afterIngest(r.appended);
    this.tick();
  }

  /**
   * The existing Sniper monitor notifier asks before it notifies (entry / TP / SL /
   * withdrawn). Returns the channels to use; records the delivery.
   */
  monitorDelivery(cat: NotifyCategory, symbol: string, title: string): { allowed: boolean; inApp: boolean; browser: boolean; sound: boolean } {
    const p = this.prefs, now = this.deps.now();
    const alert = this.ledger.alerts.find(a => a.origin === 'browser' && a.instrument === symbol) ?? null;
    const shape = alert ?? { assetClass: this.deps.assetClassOf(symbol), frames: [] as Timeframe[], kind: 'NEW_SIGNAL' as const, origin: 'browser' as const };
    const allowed = !p.demo && prefsAllow(p, shape, cat) && this.rateOk(now);
    const browser = allowed && p.channels.browser && this.safePermission() === 'granted';
    const rec = (channel: Channel, status: DeliveryRecord['status'], reason: string | null): DeliveryRecord => ({ id: 'n-' + now.toString(36) + '-' + channel + '-' + Math.random().toString(36).slice(2, 6), alertId: alert?.id ?? 'monitor:' + symbol, eventSeq: 0, channel, title, at: now, status, deliveredAt: status === 'delivered' ? now : null, failureReason: reason });
    if (!allowed) this.ledger.deliveries.unshift(rec('inApp', 'suppressed', p.demo ? 'Demo mode' : !p.categories[cat] ? 'Category turned off' : 'Filtered by your preferences or the rate limit'));
    else {
      this.sent.push(now);
      if (p.channels.inApp) this.ledger.deliveries.unshift(rec('inApp', 'delivered', null));
      if (p.channels.browser) this.ledger.deliveries.unshift(rec('browser', browser ? 'pending' : 'failed', browser ? MONITOR_TAG + ' handed it to the browser; display not confirmed.' : 'Browser permission is ' + this.safePermission()));
      if (p.channels.sound) this.ledger.deliveries.unshift(rec('sound', 'delivered', null));
    }
    this.save(); this.emit();
    return { allowed, inApp: allowed && p.channels.inApp, browser, sound: allowed && p.channels.sound };
  }

  /* ------------------------------------------------------------ health + warnings */

  tick(): void {
    if (this.disposed) return;
    const now = this.deps.now();
    try { this.health = this.deps.health(); } catch { this.health = null; }
    this.checkedAt = now;
    this.lastPermission = this.safePermission();
    /* expiry policy */
    let changed = false;
    const appended: Array<readonly [string, number]> = [];
    this.ledger.alerts = this.ledger.alerts.map(a => {
      if (!pendingExpiry(a, now)) return a;
      changed = true;
      const e = expireIfDue(a, now);
      appended.push([e.id, e.events.length]);
      return e;
    });
    const w = applyWarnings(this.ledger.alerts, this.debounced(this.conditions(), now), now);
    if (w.appended.length || changed || w.alerts.length !== this.ledger.alerts.length || w.alerts.some((a, i) => a !== this.ledger.alerts[i])) {
      this.ledger.alerts = w.alerts;
      this.afterIngest([...appended, ...w.appended]);
      return;
    }
    this.emit();
  }

  /** Connection-health conditions flap while a feed reconnects: raise only after
   *  they persist, resolve only after they stay clear (one alert per outage). */
  private debounced(conds: WarningCondition[], now: number): WarningCondition[] {
    return conds.map(c => {
      if (!FLAPPING_KEYS.has(c.key)) return c;
      const open = this.ledger.alerts.some(a => a.origin === 'system' && a.key === c.key && a.status === 'ACTIVE');
      if (c.active) {
        this.clearSince.delete(c.key);
        if (!this.badSince.has(c.key)) this.badSince.set(c.key, now);
        return open || now - (this.badSince.get(c.key) ?? now) >= RAISE_AFTER_MS ? c : { ...c, active: false };
      }
      this.badSince.delete(c.key);
      if (!open) return c;
      if (!this.clearSince.has(c.key)) this.clearSince.set(c.key, now);
      return now - (this.clearSince.get(c.key) ?? now) >= RESOLVE_AFTER_MS ? c : { ...c, active: true };
    });
  }

  private conditions(): WarningCondition[] {
    const out: WarningCondition[] = [];
    const h = this.health;
    /* Durable engine */
    const d = this.durable;
    if (!this.deps.hosted()) {
      out.push({ key: 'engine:durable', category: 'system', active: this.everConnected && (d.state === 'UNAVAILABLE' || d.state === 'RECONNECTING') && this.lostAt !== null && this.deps.now() - this.lostAt >= DISCONNECT_GRACE_MS, severity: 'critical', title: 'Durable analysis engine disconnected', detail: d.detail + (this.lostAt !== null ? ' Down since ' + new Date(this.lostAt).toISOString().slice(11, 19) + ' UTC.' : ''), source: 'Durable engine event stream (/api/sniper/signals)' });
      const bad = d.state === 'CONNECTED' && (d.phase === 'CLOCK_UNSAFE' || d.reason === 'SIGNAL_STORAGE_OR_WORKER_FAILURE' || d.reason === 'SIGNAL_LEASE_LOST');
      out.push({ key: 'engine:worker', category: 'system', active: bad, severity: 'critical', title: 'Durable engine reports a fault', detail: 'Engine phase ' + (d.phase ?? '—') + (d.reason ? ' · ' + d.reason.replace(/_/g, ' ').toLowerCase() : '') + '. No signal is created while it persists.', source: 'Durable engine status' });
    }
    if (!h) return out;
    /* Market data: only a concern while something depends on it */
    const depends = h.monitor.on || this.active;
    const feedBad = ['stale', 'reconnecting', 'unavailable'].includes(h.feed.status);
    out.push({ key: 'data:feed', category: 'data', active: depends && feedBad, severity: 'warning', title: 'Market data ' + (h.feed.status === 'stale' ? 'stale' : h.feed.status === 'reconnecting' ? 'reconnecting' : 'unavailable'), detail: (h.feed.detail || 'Price feed status ' + h.feed.status) + (h.feed.lastTickAt ? ' · last valid tick ' + new Date(h.feed.lastTickAt).toISOString().slice(11, 19) + ' UTC' : ' · no valid tick received'), source: 'Public price feed health' });
    out.push({ key: 'data:monitor', category: 'data', active: h.monitor.on && this.monitorLastBatchUnavailable, severity: 'warning', title: 'Sniper monitor received no usable data', detail: 'Every selected market returned an error on the last scan. No alert is created or confirmed from missing data.', source: 'Browser Sniper monitor' });
    /* Broker bridge: only after it was connected in this session */
    const brokerUp = h.broker.transport === 'CONNECTED' || h.broker.transport === 'connected';
    if (brokerUp) this.brokerWasConnected = true;
    out.push({ key: 'broker:bridge', category: 'broker', active: this.brokerWasConnected && !brokerUp, severity: 'warning', title: 'Broker connection lost', detail: 'MT5 bridge transport is ' + h.broker.transport + '. Broker-quoted prices and spreads are unavailable until it reconnects. No order is affected — this centre has no order access.', source: 'MT5 bridge status' });
    /* Economic calendar for the markets in play */
    const syms = new Set<string>([...h.monitor.watched, ...this.ledger.alerts.filter(a => a.origin !== 'system' && ['DEVELOPING', 'CONFIRMED', 'NEW'].includes(a.status)).map(a => a.instrument)]);
    for (const sym of syms) {
      let n: NewsRead;
      try { n = this.deps.news(sym); } catch { continue; }
      const ac = this.deps.assetClassOf(sym);
      out.push({ key: 'news:' + sym, category: 'news', active: n.phase === 'ahead', severity: 'info', title: 'Economic event approaching · ' + sym, detail: n.detail, source: 'Economic calendar', instrument: sym, assetClass: ac });
      out.push({ key: 'vol:' + sym, category: 'volatility', active: n.phase === 'aside', severity: 'warning', title: 'Volatility window · ' + sym, detail: n.detail + '. Expect abnormal spreads and fast moves.', source: 'Economic calendar (high-impact release window)', instrument: sym, assetClass: ac });
    }
    /* Conditions whose key is no longer evaluated resolve as well */
    const keys = new Set(out.map(c => c.key));
    for (const a of this.ledger.alerts) if (a.origin === 'system' && a.status === 'ACTIVE' && !keys.has(a.key)) out.push({ key: a.key, category: a.category as WarningCondition['category'], active: false, severity: a.severity, title: a.title, detail: 'No longer monitored (market removed or check not applicable).', source: a.dataSource });
    return out;
  }

  /* ------------------------------------------------------------ ingestion → notifications */

  private afterIngest(appended: ReadonlyArray<readonly [string, number]>): void {
    if (appended.length) this.deliver(appended);
    this.save();
    this.emit();
  }

  private rateOk(now: number): boolean {
    while (this.sent.length && now - (this.sent[0] ?? 0) > 60_000) this.sent.shift();
    return this.sent.length < this.prefs.maxPerMinute;
  }

  private deliver(appended: ReadonlyArray<readonly [string, number]>): void {
    if (this.prefs.demo) return;
    const now = this.deps.now();
    const byAlert = new Map<string, number[]>();
    for (const [id, seq] of appended) byAlert.set(id, [...(byAlert.get(id) ?? []), seq]);
    const ready: Ready[] = [];
    for (const [id, seqs] of byAlert) {
      const a = this.ledger.alerts.find(x => x.id === id);
      if (!a) continue;
      const events = a.events.filter(e => seqs.includes(e.seq));
      const lastSeq = Math.max(...seqs);
      /* never twice for one event; never for history loaded on first contact */
      if (this.ledger.deliveries.some(d => d.alertId === id && d.eventSeq >= lastSeq)) continue;
      if (events.every(e => e.at < Math.max(this.mountedAt - 60_000, now - NOTIFY_WINDOW_MS))) continue;
      const cat = categoryOf(a, events);
      if (!cat) continue;
      if (a.origin === 'browser' && MONITOR_DELIVERED.includes(cat)) continue; /* delivered by the Sniper monitor notifier */
      const title = this.titleFor(a, cat);
      if (!prefsAllow(this.prefs, a, cat)) { this.ledger.deliveries.unshift(this.record(id, lastSeq, 'inApp', title, now, 'suppressed', !this.prefs.categories[cat] ? 'Category turned off' : 'Filtered by your market / timeframe / type preferences')); continue; }
      ready.push({ a, id, lastSeq, cat, title, events });
    }
    if (!ready.length) return;
    if (ready.length > BURST_GROUP) {
      /* one summary instead of a wall of pop-ups (e.g. several signals in one engine cycle) */
      if (!this.rateOk(now)) { for (const r of ready) this.ledger.deliveries.unshift(this.record(r.id, r.lastSeq, 'inApp', r.title, now, 'suppressed', 'Rate limit (' + this.prefs.maxPerMinute + ' per minute)')); return; }
      this.sent.push(now);
      const title = ready.length + ' new Sniper alerts';
      const lines = ready.slice(0, 6).map(r => '• ' + r.title);
      const body = lines.join('\n') + (ready.length > 6 ? '\n• … and ' + (ready.length - 6) + ' more in the Sniper Alert Centre' : '') + '\nAnalysis only — no order was placed.';
      const critical = ready.some(r => r.a.severity === 'critical');
      const warn = ready.every(r => r.a.origin === 'system' || r.cat === 'invalidation' || r.cat === 'expiry');
      this.send(ready, title, body, 'sniper-alert-batch-' + now.toString(36), critical ? 'err' : warn ? 'warn' : 'ok', '', '', warn ? 'warn' : 'buy', now);
      return;
    }
    for (const r of ready) {
      const { a, cat } = r;
      if (!this.rateOk(now)) { this.ledger.deliveries.unshift(this.record(r.id, r.lastSeq, 'inApp', r.title, now, 'suppressed', 'Rate limit (' + this.prefs.maxPerMinute + ' per minute)')); continue; }
      this.sent.push(now);
      const warn = a.origin === 'system' || cat === 'invalidation' || cat === 'expiry';
      const kind = a.severity === 'critical' ? 'err' : warn ? 'warn' : 'ok';
      this.send([r], r.title, this.bodyFor(a, r.events), 'sniper-alert-' + r.id + '-' + r.lastSeq, kind, a.instrument === 'System' ? '' : a.instrument, a.timeframe, warn ? 'warn' : a.direction === 'SELL' ? 'sell' : 'buy', now);
    }
  }

  private record(alertId: string, eventSeq: number, channel: Channel, title: string, now: number, status: DeliveryRecord['status'], reason: string | null): DeliveryRecord {
    return { id: 'n-' + now.toString(36) + '-' + channel + '-' + Math.random().toString(36).slice(2, 6), alertId, eventSeq, channel, title, at: now, status, deliveredAt: status === 'delivered' ? now : null, failureReason: reason };
  }

  /** Sends one message on each enabled channel; every alert it covers gets its own delivery record. */
  private send(items: readonly Ready[], title: string, body: string, tag: string, kind: 'ok' | 'warn' | 'err', symbol: string, timeframe: string, chime: 'buy' | 'sell' | 'warn', now: number): void {
    const recs = (channel: Channel, status: DeliveryRecord['status'], reason: string | null): DeliveryRecord[] => {
      const out = items.map(r => this.record(r.id, r.lastSeq, channel, items.length > 1 ? title + ' — ' + r.title : r.title, now, status, reason));
      this.ledger.deliveries.unshift(...out);
      return out;
    };
    if (this.prefs.channels.inApp) {
      try { this.deps.inApp(title, body, { tag, kind, symbol, timeframe }); recs('inApp', 'delivered', null); }
      catch (e) { recs('inApp', 'failed', String((e as Error)?.message || e).slice(0, 80)); }
    }
    if (this.prefs.channels.browser) {
      const perm = this.safePermission();
      if (perm !== 'granted') recs('browser', 'failed', 'Browser permission is ' + perm);
      else {
        const rs = recs('browser', 'pending', null);
        try {
          const n = this.deps.browserNotify('SHELRICKTECH · ' + title, body, tag);
          n.onshow = () => { for (const r of rs) { r.status = 'shown'; r.deliveredAt = this.deps.now(); } this.save(); this.emit(); };
          n.onerror = () => { for (const r of rs) { r.status = 'failed'; r.failureReason = 'The browser reported an error'; } this.save(); this.emit(); };
          n.onclick = () => { try { window.focus(); } catch { /* ignore */ } n.close(); };
        } catch (e) { for (const r of rs) { r.status = 'failed'; r.failureReason = String((e as Error)?.message || e).slice(0, 80); } }
      }
    }
    if (this.prefs.channels.sound) {
      try { this.deps.chime(chime); recs('sound', 'delivered', null); }
      catch { recs('sound', 'failed', 'Audio unavailable'); }
    }
  }

  private titleFor(a: Alert, cat: NotifyCategory): string {
    if (a.origin === 'system') return a.title;
    const what: Record<NotifyCategory, string> = { new_signal: 'New signal', confirmation: 'Confirmed analysis', invalidation: 'Signal invalidated', expiry: 'Signal expired', developing: 'Developing setup', levels: 'Level reached (simulated)', volatility: 'Volatility', news: 'News', data_disconnected: 'Data', engine_failure: 'Engine' };
    return `${what[cat]} · ${a.instrument}${a.direction === 'BUY' || a.direction === 'SELL' ? ' ' + a.direction : ''} ${a.timeframe}`.trim();
  }

  private bodyFor(a: Alert, events: readonly AlertEvent[]): string {
    const last = events[events.length - 1];
    const src = a.origin === 'system' ? a.dataSource : a.sourceEngine + ' · ' + a.engineVersion;
    return (last?.explanation || a.explanation) + '\nSource: ' + src + '\nAnalysis only — no order was placed.';
  }

  /* ------------------------------------------------------------ user actions */

  markSeen(ids: readonly string[]): void {
    if (this.prefs.demo) return;
    const set = new Set(this.ledger.seen);
    let changed = false;
    for (const id of ids) if (!set.has(id)) { set.add(id); changed = true; }
    if (!changed) return;
    this.ledger.seen = [...set];
    this.save(); this.emit();
  }

  /** Archive hides an ended alert from the default view; the record and its events are kept. */
  archive(id: string): void {
    if (this.prefs.demo) return;
    const a = this.ledger.alerts.find(x => x.id === id);
    if (!a || ['NEW', 'DEVELOPING', 'CONFIRMED', 'ACTIVE'].includes(a.status) || this.ledger.archived.includes(id)) return;
    const i = this.ledger.alerts.indexOf(a);
    try { this.ledger.alerts[i] = transition(a, { to: 'ARCHIVED', at: this.deps.now(), by: 'user', explanation: 'Archived by the user. Kept for audit.' }); } catch { /* already archived */ }
    this.ledger.archived = [...this.ledger.archived, id];
    this.save(); this.emit();
  }

  setPrefs(patch: Partial<Omit<Preferences, 'v'>>): void {
    const wasDemo = this.prefs.demo;
    this.prefs = cleanPrefs({ ...this.prefs, ...patch, updatedAt: this.deps.now() });
    if (this.prefs.demo !== wasDemo) this.demoCache = null;
    this.savePrefs();
    this.emit();
  }

  async enableBrowser(): Promise<string> {
    let p: string;
    try { p = await this.deps.requestBrowserPermission(); } catch { p = 'denied'; }
    this.lastPermission = p;
    if (p === 'granted') this.setPrefs({ channels: { ...this.prefs.channels, browser: true } });
    else this.emit();
    return p;
  }

  /** A test notification so the user can check the channels; recorded like any other delivery. */
  testNotification(): void {
    const now = this.deps.now();
    const title = 'Test notification';
    const body = 'This is a test of your Sniper Alert Centre channels. Analysis only — no order was placed.';
    const rec = (channel: Channel, status: DeliveryRecord['status'], reason: string | null): DeliveryRecord => ({ id: 'n-' + now.toString(36) + '-t' + channel, alertId: 'test', eventSeq: 0, channel, title, at: now, status, deliveredAt: status === 'delivered' ? now : null, failureReason: reason });
    if (this.prefs.channels.inApp) { try { this.deps.inApp(title, body, { tag: 'sniper-alert-test', kind: '', symbol: '', timeframe: '' }); this.ledger.deliveries.unshift(rec('inApp', 'delivered', null)); } catch { this.ledger.deliveries.unshift(rec('inApp', 'failed', 'In-app notifier unavailable')); } }
    if (this.prefs.channels.browser) {
      const perm = this.safePermission();
      if (perm !== 'granted') this.ledger.deliveries.unshift(rec('browser', 'failed', 'Browser permission is ' + perm));
      else { const r = rec('browser', 'pending', null); this.ledger.deliveries.unshift(r); try { const n = this.deps.browserNotify('SHELRICKTECH · ' + title, body, 'sniper-alert-test'); n.onshow = () => { r.status = 'shown'; r.deliveredAt = this.deps.now(); this.save(); this.emit(); }; } catch (e) { r.status = 'failed'; r.failureReason = String((e as Error)?.message || e).slice(0, 80); } }
    }
    if (this.prefs.channels.sound) { try { this.deps.chime('buy'); this.ledger.deliveries.unshift(rec('sound', 'delivered', null)); } catch { this.ledger.deliveries.unshift(rec('sound', 'failed', 'Audio unavailable')); } }
    this.save(); this.emit();
  }

  nav(target: Parameters<AlertDeps['nav']>[0], sym?: string): boolean { try { return this.deps.nav(target, sym); } catch { return false; } }
  market(sym: string): MarketContext | null { try { return this.deps.market(sym); } catch { return null; } }
  news(sym: string): NewsRead { try { return this.deps.news(sym); } catch { return { phase: 'unknown', detail: 'Economic calendar unavailable' }; } }
  session(now: number): string { try { return this.deps.session(now); } catch { return '—'; } }
  now(): number { return this.deps.now(); }
  hosted(): boolean { return this.deps.hosted(); }
}
