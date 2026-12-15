/*
 * Watchlist terminal — controller and external store (React reads it with
 * useSyncExternalStore). All market data comes in through WatchDeps from
 * src/main.js; the store opens no price feed of its own:
 *
 *   price stream (bySym) ──► quote()            last price, tick time, two-sided quotes of the bridge pump
 *   MT5 bridge (PC only) ──► brokerQuotes()     bid / ask / spread / broker day stats, only while on screen
 *   candle history ──► analyzer ──► analyze()   shared, de-duplicated (sharedAnalysis) timeframe readings
 *   engine scan (state.mktScan) ──► reading() / signalCell()
 *
 * It computes no signal and has no order path: the quick actions only open
 * the existing modules (Manual Trading only prepares the instrument).
 */
import type { ChartBar, ChartTf, EngineTf, FeedStatus, LiveQuote, RawCandle, Reading, ScanFacts, TfAnalysis } from '../command/types.ts';
import { TF_SEC } from '../command/types.ts';
import { usable, type SignalCellLike } from '../command/model.ts';
import { barsFromCandles, weeklyFromDaily, withAtr } from '../command/indicators.ts';
import type { ChartState } from '../command/store.ts';
import { validReading } from '../scanner/model.ts';
import type { EngineReading } from '../command/types.ts';
import type { AlertKind, AlertRule, AlertRuntime, AssetTab, BrokerQuote, ColKey, Instrument, SortKey, WatchDoc, WatchlistDef, WatchSettings } from './types.ts';
import { CORE_LIST_ID, EMPTY_RUNTIME, FAVOURITES_LIST_ID, MONITOR_TFS } from './types.ts';
import { buildUniverse, brokerMatch, norm, type CatalogueItem } from './universe.ts';
import {
  buildWRow, DEFAULT_FILTERS, detailFacts, digitsFor, filterRows, monitorRow, movers, sortRows, summary, matchesQuery,
  type DetailFacts, type Filters, type MonitorRow, type Movers, type Summary, type WRow
} from './model.ts';
import { evaluateAlert, priorDayRange, validateAlert, describeAlert, needsTf, needsThreshold } from './alerts.ts';
import * as L from './lists.ts';

export const DOC_KEY = 'shelricktech-watchlist-v2';
export const RUNTIME_KEY = 'shelricktech-watchlist-runtime-v1';
export const FIRED_KEY = 'shelricktech-watchlist-fired-v1';
export const UI_KEY = 'shelricktech-watchlist-ui-v1';
export const ANALYSIS_CYCLE_MS = 30_000;
export const HIDDEN_ALERT_CYCLE_MS = 60_000;
/** Retry interval while the first engine scan is still running. */
export const SCAN_WAIT_MS = 2_000;
export const FAILED_TTL_MS = 90_000;
export const BROKER_BATCH = 20;
/** Lower timeframes (M5, M15) of the timeframe monitor are read for at most this many rows (the top of the current view) plus the open instrument. */
export const MONITOR_LOWER_ROWS = 10;
const MAX_IN_FLIGHT = 2;
const ANALYSIS_CAP_MS = 15 * 60_000;
const SYNC_DEBOUNCE_MS = 2_500;

export interface CloudPort {
  readonly status: () => { configured: boolean; signedIn: boolean; email: string };
  readonly get: () => Promise<{ ok: boolean; doc?: unknown; error?: string }>;
  readonly put: (doc: WatchDoc) => Promise<{ ok: boolean; error?: string }>;
}

export interface BrokerQuoteRaw { readonly symbol?: unknown; readonly requested_symbol?: unknown; readonly bid?: unknown; readonly ask?: unknown; readonly time?: unknown; readonly time_msc?: unknown; readonly point?: unknown; readonly digits?: unknown; readonly trade_mode?: unknown; readonly day_high?: unknown; readonly day_low?: unknown; readonly price_change_pct?: unknown }

export interface NavTarget { readonly display: string; readonly symbol: string | null; readonly tv: string | null; readonly brokerSymbol: string | null }

export interface WatchDeps {
  readonly instruments: readonly CatalogueItem[];
  readonly quote: (symbol: string) => LiveQuote;
  readonly reading: (symbol: string) => EngineReading | null;
  readonly signalCell: (symbol: string) => SignalCellLike | null;
  readonly scanState: () => ScanFacts;
  readonly canAnalyze: (symbol: string) => boolean;
  readonly analyze: (symbol: string, tf: EngineTf) => Promise<TfAnalysis>;
  /** Verified daily candles (finished weekly bars for the W1 chart, as in the Command Centre). */
  readonly dailyCandles: (symbol: string) => Promise<{ readonly candles: readonly RawCandle[]; readonly source: string }>;
  readonly feed: () => FeedStatus;
  /** True only when the local MT5 bridge is connected and authenticated (never on the hosted site). */
  readonly brokerConnected: () => boolean;
  readonly brokerLabel: () => string;
  readonly brokerQuotes: (names: readonly string[]) => Promise<{ quotes?: readonly BrokerQuoteRaw[]; unresolved?: readonly { requested?: unknown }[] } | null>;
  readonly brokerSearch: (query: string) => Promise<{ names?: readonly unknown[] } | null>;
  readonly hosted: () => boolean;
  /** Old Watchlist pins (state.watchlist ids) and a writer that keeps TradingView-only pins. */
  readonly legacyPins: () => readonly string[];
  /** Write the old pin list (ids, in order). Existing entries are kept as they are; new ids are built from the catalogue. */
  readonly setLegacyPins: (ids: readonly string[]) => void;
  readonly legacyRaw: () => unknown;
  /** Old pins with no live provider in this app (TradingView-only codes such as NASDAQ). */
  readonly legacyTvOnly: () => readonly string[];
  readonly notify: (title: string, body: string, opts: { dedupeKey: string; symbol: string; kind: string; sound: boolean; browser: boolean }) => void;
  readonly notifyExternal: (title: string, body: string) => Promise<{ ok: boolean; detail: string }>;
  readonly externalStatus: () => { available: boolean; detail: string };
  readonly logAlert: (title: string, body: string) => void;
  readonly browserPermission: () => string;
  readonly requestBrowserPermission: () => Promise<string>;
  readonly cloud: CloudPort;
  readonly nav: {
    readonly chart: (t: NavTarget) => void; readonly scanner: (t: NavTarget) => void; readonly signals: (t: NavTarget) => void;
    readonly analysis: (t: NavTarget) => void; readonly manual: (t: NavTarget) => void; readonly sniper: (t: NavTarget) => void;
    readonly gold: (t: NavTarget) => void; readonly command: () => void; readonly portfolio: () => void;
  };
  readonly isSniperWatched: (symbol: string) => boolean;
  readonly storage: Storage | null;
  readonly subscribeStorage: (fn: (key: string | null) => void) => () => void;
  readonly now: () => number;
  readonly setTimeout: (fn: () => void, ms: number) => unknown;
  readonly clearTimeout: (id: unknown) => void;
  readonly random: () => number;
}

interface CacheEntry { at: number; expires: number; value: TfAnalysis | null; pending: boolean; failed: boolean }
interface BrokerEntry { quote: BrokerQuote | null; aliasIdx: number; unresolved: string; at: number }

export interface AlertView { readonly rule: AlertRule; readonly runtime: AlertRuntime; readonly text: string; readonly available: boolean }
export interface SyncView { readonly state: 'LOCAL' | 'SYNCING' | 'SYNCED' | 'ERROR' | 'MISSING_TABLE'; readonly detail: string; readonly at: number | null }
export interface SearchHit { readonly inst: Instrument; readonly availability: string; readonly tone: 'good' | 'warn' | 'bad' | 'muted'; readonly inList: boolean; readonly brokerName: string | null }
export interface Flash { readonly id: number; readonly tone: 'good' | 'bad' | 'warn'; readonly text: string }

export interface WatchSnapshot {
  readonly version: number;
  readonly now: number;
  readonly visible: boolean;
  readonly hosted: boolean;
  readonly doc: WatchDoc;
  readonly list: WatchlistDef;
  readonly rows: readonly WRow[];
  readonly view: readonly WRow[];
  readonly filters: Filters;
  readonly summary: Summary;
  readonly movers: Movers;
  readonly monitor: readonly MonitorRow[];
  readonly monitorNote: string;
  readonly selected: WRow | null;
  readonly detail: DetailFacts | null;
  readonly chart: ChartState | null;
  readonly chartTf: ChartTf;
  readonly alerts: readonly AlertView[];
  readonly activeAlerts: number;
  readonly feed: FeedStatus;
  readonly scan: ScanFacts;
  readonly broker: { readonly connected: boolean; readonly label: string; readonly lastAt: number | null };
  readonly sync: SyncView;
  readonly legacyOnly: readonly string[];
  readonly flash: Flash | null;
  readonly loadingAnalyses: number;
  readonly lastRefreshAt: number;
  readonly external: { readonly available: boolean; readonly detail: string };
  readonly browserPermission: string;
}

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const num = (v: unknown): number | null => { const n = Number(v); return v !== null && v !== undefined && v !== '' && Number.isFinite(n) ? n : null; };

/** Cache lifetime of a timeframe analysis: until the next candle of that timeframe closes (+20 s), at least 30 s, at most 15 min (same rule as the Command Centre). */
export function analysisExpiry(tf: EngineTf, now: number): number {
  const sec = TF_SEC[tf] * 1000;
  return Math.min(now + ANALYSIS_CAP_MS, Math.max(now + 30_000, Math.floor(now / sec) * sec + sec + 20_000));
}

/** Parse one MT5 quote. Only a positive, two-sided quote with ask ≥ bid is accepted. */
export function parseBrokerQuote(q: BrokerQuoteRaw, nowMs: number): BrokerQuote | null {
  const bid = num(q.bid), ask = num(q.ask);
  if (bid === null || ask === null || bid <= 0 || ask <= 0 || ask < bid) return null;
  const msc = num(q.time_msc), sec = num(q.time);
  /* The tick time from the terminal (server clock); without one the receive time is used. */
  const at = msc && msc > 0 ? msc : sec && sec > 0 ? sec * 1000 : nowMs;
  const ch = num(q.price_change_pct);
  return {
    symbol: String(q.symbol ?? '').slice(0, 32), bid, ask, at: Math.min(at, nowMs),
    point: num(q.point), digits: num(q.digits), tradeMode: num(q.trade_mode),
    dayHigh: (num(q.day_high) ?? 0) > 0 ? num(q.day_high) : null, dayLow: (num(q.day_low) ?? 0) > 0 ? num(q.day_low) : null,
    changePct: ch !== null && Math.abs(ch) < 100 ? ch : null
  };
}

export class WatchStore {
  readonly universe: readonly Instrument[];
  private readonly deps: WatchDeps;
  private readonly byDisplay: Map<string, Instrument>;
  private readonly listeners = new Set<() => void>();
  private readonly cache = new Map<string, CacheEntry>();
  private readonly queue: { symbol: string; tf: EngineTf }[] = [];
  private readonly broker = new Map<string, BrokerEntry>();
  private runtimes: Record<string, AlertRuntime> = {};
  private inFlight = 0;
  private doc: WatchDoc;
  private legacyOnly: string[] = [];
  private lastLegacy: string[] = [];
  private listId: string;
  private filters: Filters;
  private selected: string | null = null;
  private chartTf: ChartTf;
  private readonly weekly = new Map<string, { at: number; bars: ChartBar[]; source: string; failed: boolean; pending: boolean; detail: string }>();
  private visible = false;
  private started = false;
  private disposed = false;
  private version = 0;
  private snap: WatchSnapshot | null = null;
  private uiTimer: unknown = null;
  private analysisTimer: unknown = null;
  private syncTimer: unknown = null;
  private brokerBusy = false;
  private brokerAt: number | null = null;
  private lastRefreshAt = 0;
  private lastAlertEval = 0;
  private sync: SyncView = { state: 'LOCAL', detail: 'Saved on this device.', at: null };
  private flash: Flash | null = null;
  private flashId = 0;
  private unsubStorage: (() => void) | null = null;
  private evaluating = false;

  constructor(deps: WatchDeps) {
    this.deps = deps;
    this.universe = buildUniverse(deps.instruments);
    this.byDisplay = new Map(this.universe.map(i => [i.display, i]));
    const now = deps.now();
    const stored = this.readJson(DOC_KEY);
    if (stored) this.doc = L.sanitiseDoc(this.universe, stored, now);
    else {
      /* First run: migrate the old Watchlist pins into Favourites (the old key is kept untouched). */
      const init = L.initialDoc(this.universe, deps.legacyRaw(), now);
      this.doc = init.doc;
      this.writeDoc();
    }
    this.legacyOnly = this.computeLegacyOnly();
    this.lastLegacy = this.legacyIds();
    const rt = this.readJson(RUNTIME_KEY);
    if (rt && typeof rt === 'object') this.runtimes = this.cleanRuntimes(rt as Record<string, unknown>);
    const ui = (this.readJson(UI_KEY) ?? {}) as Record<string, unknown>;
    this.listId = typeof ui.listId === 'string' && this.doc.lists.some(l => l.id === ui.listId) ? ui.listId : this.doc.defaultListId;
    this.filters = { ...DEFAULT_FILTERS, tab: this.doc.settings.defaultTab };
    this.chartTf = this.doc.settings.defaultTf;
  }

  /* ------------------------------------------------------------ lifecycle */

  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getSnapshot = (): WatchSnapshot => { if (!this.snap) this.snap = this.build(); return this.snap; };

  /** Called when the Watchlist page is shown. */
  start(): void {
    if (this.disposed) return;
    this.visible = true;
    if (!this.started) {
      this.started = true;
      this.unsubStorage = this.deps.subscribeStorage(key => this.onStorage(key));
      void this.cloudPull();
    }
    this.syncLegacy();
    this.scheduleUi(0);
    this.scheduleAnalyses(0);
    this.refresh();
  }
  /** Called when the page is hidden: screen refresh and broker polling stop; alerts keep running on the page's own tick. */
  stop(): void {
    this.visible = false;
    if (this.uiTimer !== null) { this.deps.clearTimeout(this.uiTimer); this.uiTimer = null; }
    this.scheduleAnalyses(HIDDEN_ALERT_CYCLE_MS);
    this.refresh();
  }
  dispose(): void {
    this.disposed = true;
    for (const t of [this.uiTimer, this.analysisTimer, this.syncTimer]) if (t !== null) this.deps.clearTimeout(t);
    this.uiTimer = this.analysisTimer = this.syncTimer = null;
    this.unsubStorage?.();
    this.listeners.clear();
  }
  refresh(): void { this.version++; this.snap = null; for (const l of this.listeners) l(); }

  /** The page's price tick (all pages). Alerts are evaluated at most once a second; nothing else runs while hidden. */
  onTick(): void {
    if (this.disposed) return;
    const now = this.deps.now();
    if (now - this.lastAlertEval < 1000) return;
    this.lastAlertEval = now;
    this.evaluateAlerts();
  }

  private scheduleUi(ms: number): void {
    if (this.uiTimer !== null) this.deps.clearTimeout(this.uiTimer);
    this.uiTimer = this.deps.setTimeout(() => {
      this.uiTimer = null;
      if (this.disposed || !this.visible) return;
      this.lastRefreshAt = this.deps.now();
      this.syncLegacy();
      void this.pollBroker();
      this.evaluateAlerts();
      this.refresh();
      this.scheduleUi(this.doc.settings.refreshMs);
    }, ms);
  }
  private scheduleAnalyses(ms: number): void {
    if (this.analysisTimer !== null) this.deps.clearTimeout(this.analysisTimer);
    this.analysisTimer = this.deps.setTimeout(() => {
      this.analysisTimer = null;
      if (this.disposed) return;
      const ran = this.requestAnalyses();
      /* Still waiting for the first engine scan: look again shortly instead of a full cycle later. */
      this.scheduleAnalyses(!ran ? SCAN_WAIT_MS : this.visible ? ANALYSIS_CYCLE_MS : HIDDEN_ALERT_CYCLE_MS);
    }, ms);
  }

  /* ------------------------------------------------------------ storage */

  private readJson(key: string): unknown {
    try { const t = this.deps.storage?.getItem(key); return t ? JSON.parse(t) : null; } catch { return null; }
  }
  private writeJson(key: string, v: unknown): void {
    try { this.deps.storage?.setItem(key, JSON.stringify(v)); } catch { /* storage full or blocked: the in-memory copy keeps working */ }
  }
  private writeDoc(): void { this.writeJson(DOC_KEY, this.doc); }
  private cleanRuntimes(raw: Record<string, unknown>): Record<string, AlertRuntime> {
    const out: Record<string, AlertRuntime> = {};
    for (const a of this.doc.alerts) {
      const r = raw[a.id] as Record<string, unknown> | undefined;
      if (!r || typeof r !== 'object') continue;
      out[a.id] = { prev: typeof r.prev === 'boolean' ? r.prev : null, lastKey: typeof r.lastKey === 'string' ? r.lastKey : null, lastFiredAt: fin(r.lastFiredAt) ? r.lastFiredAt : null, status: String(r.status ?? '') };
    }
    return out;
  }
  private onStorage(key: string | null): void {
    /* Another tab changed the watchlists or claimed an alert: reload the shared copy. */
    if (key === DOC_KEY || key === null) {
      const stored = this.readJson(DOC_KEY);
      if (stored) {
        const d = L.sanitiseDoc(this.universe, stored, this.deps.now());
        if (d.updatedAt > this.doc.updatedAt) { this.doc = d; this.fixSelection(); this.refresh(); }
      }
    }
  }
  private fixSelection(): void {
    if (!this.doc.lists.some(l => l.id === this.listId)) this.listId = this.doc.defaultListId;
  }

  /** Apply a new document: validate, store, mirror Favourites to the old pins, sync to the account. */
  private commit(next: WatchDoc, msg?: string): void {
    this.doc = L.sanitiseDoc(this.universe, next, this.deps.now());
    this.fixSelection();
    this.writeDoc();
    this.pushLegacy();
    this.queueCloudPush();
    if (msg) this.say('good', msg);
    this.refresh();
  }
  private apply(r: L.Result<WatchDoc>, okMsg: string): boolean {
    if (!r.ok) { this.say('bad', r.error); this.refresh(); return false; }
    this.commit(r.value, okMsg);
    return true;
  }
  say(tone: Flash['tone'], text: string): void { this.flash = { id: ++this.flashId, tone, text }; }
  clearFlash(): void { this.flash = null; this.refresh(); }

  /* ------------------------------------------------------------ old Watchlist pins (state.watchlist) */

  private legacyIds(): string[] { return [...new Set(this.deps.legacyPins().map(String))]; }
  private computeLegacyOnly(): string[] { return [...this.deps.legacyTvOnly()].map(String).slice(0, 20); }
  private resolveLegacy(id: string): string | null { return L.cleanSymbols(this.universe, [id]).symbols[0] ?? null; }
  /** Pins added or removed elsewhere (Command Centre star, Scanner pin) are mirrored into Favourites. */
  private syncLegacy(): void {
    const now = this.legacyIds();
    const before = new Set(this.lastLegacy), after = new Set(now);
    const added = now.filter(x => !before.has(x)), removed = this.lastLegacy.filter(x => !after.has(x));
    this.lastLegacy = now;
    this.legacyOnly = this.computeLegacyOnly();
    if (!added.length && !removed.length) return;
    const fav = this.doc.lists.find(l => l.id === FAVOURITES_LIST_ID);
    if (!fav) return;
    const add = L.cleanSymbols(this.universe, added).symbols.filter(s => !fav.symbols.includes(s));
    /* A market leaves Favourites only when no remaining pin maps to it (US100 and NAS100 are the same market). */
    const still = new Set(now.map(id => this.resolveLegacy(id)).filter((d): d is string => !!d));
    const rem = new Set(L.cleanSymbols(this.universe, removed).symbols.filter(d => !still.has(d)));
    if (!add.length && !rem.size) return;
    const t = this.deps.now();
    const symbols = [...fav.symbols.filter(s => !rem.has(s)), ...add];
    this.doc = { ...this.doc, updatedAt: t, lists: this.doc.lists.map(l => (l.id === FAVOURITES_LIST_ID ? { ...l, symbols, updatedAt: t } : l)) };
    this.writeDoc();
    this.queueCloudPush();
  }
  /**
   * Favourites → old pins. Every existing pin is kept when it has no
   * Watchlist instrument (TradingView-only) or its market is still a
   * Favourite (so US100 stays US100); Favourites without a pin are appended
   * with their app symbol. Markets without an app symbol (USOIL) are not pinned.
   */
  private pushLegacy(): void {
    const fav = this.doc.lists.find(l => l.id === FAVOURITES_LIST_ID);
    if (!fav) return;
    const favSet = new Set(fav.symbols);
    const current = this.legacyIds();
    const kept = current.filter(id => { const d = this.resolveLegacy(id); return !d || favSet.has(d); });
    const covered = new Set(kept.map(id => this.resolveLegacy(id)).filter((d): d is string => !!d));
    const added = fav.symbols.filter(d => !covered.has(d)).map(d => this.byDisplay.get(d)?.symbol).filter((x): x is string => !!x);
    const next = [...kept, ...added];
    if (next.length !== current.length || next.some((id, i) => id !== current[i])) this.deps.setLegacyPins(next);
    this.lastLegacy = this.legacyIds();
  }

  /* ------------------------------------------------------------ cloud sync (Supabase, optional) */

  private async cloudPull(): Promise<void> {
    const st = this.deps.cloud.status();
    if (!st.configured || !st.signedIn) { this.sync = { state: 'LOCAL', detail: st.configured ? 'Saved on this device. Sign in to Cloud Sync (Settings) to keep watchlists on your account.' : 'Saved on this device. Cloud Sync is not configured.', at: null }; this.refresh(); return; }
    this.sync = { state: 'SYNCING', detail: 'Reading your account…', at: null }; this.refresh();
    const r = await this.deps.cloud.get();
    if (this.disposed) return;
    if (!r.ok) { this.cloudError(r.error ?? 'unknown'); return; }
    const local = this.doc;
    const remote = r.doc ? L.sanitiseDoc(this.universe, r.doc, this.deps.now()) : null;
    if (L.newerDoc(local, remote) === 'remote' && remote) {
      this.doc = remote; this.fixSelection(); this.writeDoc(); this.pushLegacy();
      this.sync = { state: 'SYNCED', detail: 'Loaded from ' + st.email + '.', at: this.deps.now() };
      this.refresh();
    } else await this.cloudPush();
  }
  private cloudError(e: string): void {
    this.sync = e === 'missing_table'
      ? { state: 'MISSING_TABLE', detail: 'Account table missing: run supabase/migrations/0004_watchlists.sql. Watchlists stay saved on this device.', at: null }
      : { state: 'ERROR', detail: 'Account sync failed (' + e.slice(0, 80) + '). Watchlists stay saved on this device.', at: null };
    this.refresh();
  }
  private queueCloudPush(): void {
    const st = this.deps.cloud.status();
    if (!st.configured || !st.signedIn) return;
    if (this.syncTimer !== null) this.deps.clearTimeout(this.syncTimer);
    this.syncTimer = this.deps.setTimeout(() => { this.syncTimer = null; void this.cloudPush(); }, SYNC_DEBOUNCE_MS);
  }
  private async cloudPush(): Promise<void> {
    const st = this.deps.cloud.status();
    if (!st.configured || !st.signedIn) return;
    this.sync = { state: 'SYNCING', detail: 'Saving to your account…', at: this.sync.at }; this.refresh();
    const r = await this.deps.cloud.put(this.doc);
    if (this.disposed) return;
    if (!r.ok) { this.cloudError(r.error ?? 'unknown'); return; }
    this.sync = { state: 'SYNCED', detail: 'Saved to ' + st.email + '.', at: this.deps.now() };
    this.refresh();
  }
  syncNow(): void { void this.cloudPull(); }

  /* ------------------------------------------------------------ analyses */

  private analysis(symbol: string | null, tf: EngineTf): TfAnalysis | null {
    if (!symbol) return null;
    const e = this.cache.get(symbol + '|' + tf);
    return e?.value ?? null;
  }
  private pending(symbol: string | null, tf: EngineTf): boolean {
    if (!symbol) return false;
    const e = this.cache.get(symbol + '|' + tf);
    return !!e?.pending || (!e && this.deps.canAnalyze(symbol) && this.visible);
  }
  private tfsOf(symbol: string | null): Partial<Record<EngineTf, TfAnalysis | null>> {
    const out: Partial<Record<EngineTf, TfAnalysis | null>> = {};
    if (!symbol) return out;
    for (const tf of ['M5', 'M15', 'M30', 'H1', 'H4', 'D1'] as const) { const a = this.analysis(symbol, tf); if (a) out[tf] = a; }
    return out;
  }
  /** Queues the analyses in need; false while the first engine scan has not finished yet. */
  private requestAnalyses(): boolean {
    if (this.disposed) return true;
    const s = this.deps.scanState();
    if (!s.lastAt && !s.failed) return false; /* wait for the first engine scan, as the Command Centre does */
    /* Alerts first (they run while hidden), then the open instrument, then the list. */
    for (const a of this.doc.alerts) {
      if (!a.active) continue;
      const sym = this.byDisplay.get(a.display)?.symbol ?? null;
      if (!sym) continue;
      if (a.tf && needsTf(a.kind)) this.want(sym, a.tf, false);
      if (a.kind === 'DAY_HIGH_BREAK' || a.kind === 'DAY_LOW_BREAK' || a.kind === 'PCT_CHANGE') this.want(sym, 'H1', false);
    }
    if (this.visible) {
      const sel = this.selected ? this.byDisplay.get(this.selected)?.symbol ?? null : null;
      if (sel) { if (this.chartTf === 'W1') this.loadWeekly(sel); else this.want(sel, this.chartTf, true); for (const tf of MONITOR_TFS) this.want(sel, tf, false); }
      const rows = this.listInstruments();
      for (const tf of ['H1', 'H4', 'D1'] as const) for (const i of rows) if (i.symbol) this.want(i.symbol, tf, false);
      for (const i of this.lowerTfRows()) if (i.symbol) for (const tf of ['M15', 'M5'] as const) this.want(i.symbol, tf, false);
    }
    this.pump();
    return true;
  }
  private want(symbol: string, tf: EngineTf, front: boolean): void {
    if (!this.deps.canAnalyze(symbol)) return;
    const key = symbol + '|' + tf;
    const e = this.cache.get(key);
    if (e && (e.pending || this.deps.now() < e.expires)) return;
    const i = this.queue.findIndex(q => q.symbol === symbol && q.tf === tf);
    if (i >= 0) { if (!front) return; this.queue.splice(i, 1); }
    if (front) this.queue.unshift({ symbol, tf }); else this.queue.push({ symbol, tf });
  }
  private loadWeekly(symbol: string): void {
    const w = this.weekly.get(symbol);
    const now = this.deps.now();
    if (w && (w.pending || now - w.at < (w.failed ? FAILED_TTL_MS : ANALYSIS_CAP_MS))) return;
    if (!this.deps.canAnalyze(symbol)) return;
    this.weekly.set(symbol, { at: w?.at ?? 0, bars: w?.bars ?? [], source: w?.source ?? '', failed: false, pending: true, detail: '' });
    Promise.resolve().then(() => this.deps.dailyCandles(symbol)).then(res => {
      const bars = barsFromCandles(weeklyFromDaily(res.candles, Math.floor(this.deps.now() / 1000)));
      this.weekly.set(symbol, { at: this.deps.now(), bars, source: res.source + ' · weekly bars built from D1 candles', failed: bars.length < 2, pending: false, detail: bars.length < 2 ? 'Not enough finished weeks in the daily history.' : bars.length + ' finished weeks' });
    }, (e: unknown) => {
      this.weekly.set(symbol, { at: this.deps.now(), bars: [], source: '', failed: true, pending: false, detail: 'Daily candle history could not be read (' + String((e as Error)?.message || e).slice(0, 100) + ').' });
    }).finally(() => { if (!this.disposed) this.refresh(); });
  }
  private pump(): void {
    while (!this.disposed && this.inFlight < MAX_IN_FLIGHT && this.queue.length) {
      const job = this.queue.shift() as { symbol: string; tf: EngineTf };
      const key = job.symbol + '|' + job.tf;
      const prev = this.cache.get(key);
      this.cache.set(key, { at: prev?.at ?? 0, expires: prev?.expires ?? 0, value: prev?.value ?? null, pending: true, failed: prev?.failed ?? false });
      this.inFlight++;
      Promise.resolve().then(() => this.deps.analyze(job.symbol, job.tf)).then(
        value => {
          const now = this.deps.now();
          /* Never mix instruments: an answer for another symbol or timeframe is discarded. */
          const okv = !!value && typeof value === 'object' && value.symbol === job.symbol && value.timeframe === job.tf;
          const failed = !okv || value.status === 'UNAVAILABLE';
          this.cache.set(key, { at: now, expires: failed ? now + FAILED_TTL_MS : analysisExpiry(job.tf, now), value: okv ? value : null, pending: false, failed });
        },
        () => {
          const now = this.deps.now();
          this.cache.set(key, { at: now, expires: now + FAILED_TTL_MS, value: { status: 'UNAVAILABLE', symbol: job.symbol, timeframe: job.tf, detail: 'Candle history could not be read.' }, pending: false, failed: true });
        }
      ).finally(() => { this.inFlight--; if (!this.disposed) { this.refresh(); this.pump(); } });
    }
  }

  /* ------------------------------------------------------------ MT5 broker quotes (PC bridge only) */

  private brokerName(i: Instrument): string | null {
    const e = this.broker.get(i.display);
    const idx = e?.aliasIdx ?? 0;
    return i.aliases[idx] ?? null;
  }
  private async pollBroker(): Promise<void> {
    if (this.brokerBusy || !this.visible || this.deps.hosted() || !this.deps.brokerConnected()) return;
    const wanted = this.listInstruments().filter(i => i.aliases.length && (this.broker.get(i.display)?.aliasIdx ?? 0) < i.aliases.length);
    if (this.selected) { const s = this.byDisplay.get(this.selected); if (s && !wanted.includes(s) && s.aliases.length) wanted.unshift(s); }
    if (!wanted.length) return;
    this.brokerBusy = true;
    try {
      for (let k = 0; k < wanted.length; k += BROKER_BATCH) {
        const batch = wanted.slice(k, k + BROKER_BATCH);
        const names = batch.map(i => this.brokerName(i)).filter((n): n is string => !!n);
        const r = await this.deps.brokerQuotes(names);
        if (this.disposed) return;
        const now = this.deps.now();
        const byReq = new Map<string, BrokerQuoteRaw>();
        for (const q of r?.quotes ?? []) if (typeof q.requested_symbol === 'string') byReq.set(q.requested_symbol, q);
        const unresolved = new Set((r?.unresolved ?? []).map(u => String(u.requested ?? '')));
        for (const i of batch) {
          const name = this.brokerName(i);
          if (!name) continue;
          const prev = this.broker.get(i.display) ?? { quote: null, aliasIdx: 0, unresolved: '', at: 0 };
          const raw = byReq.get(name);
          /* Exact mapping only: the answer must be for the name requested, and the broker symbol must belong to this instrument. */
          const parsed = raw ? parseBrokerQuote(raw, now) : null;
          if (parsed && brokerMatch([i], parsed.symbol) === i.display) this.broker.set(i.display, { quote: parsed, aliasIdx: prev.aliasIdx, unresolved: '', at: now });
          else if (unresolved.has(name)) this.broker.set(i.display, { quote: null, aliasIdx: prev.aliasIdx + 1, unresolved: name, at: now });
          else this.broker.set(i.display, { ...prev, at: now });
        }
        this.brokerAt = now;
      }
    } catch { /* bridge gone: the connection chip says so; rows fall back to the public stream */ }
    finally { this.brokerBusy = false; }
  }
  private brokerQuote(display: string): BrokerQuote | null { return this.broker.get(display)?.quote ?? null; }

  /* ------------------------------------------------------------ rows */

  private listInstruments(): Instrument[] {
    const list = this.currentList();
    return list.symbols.map(d => this.byDisplay.get(d)).filter((i): i is Instrument => !!i);
  }
  private currentList(): WatchlistDef {
    return this.doc.lists.find(l => l.id === this.listId) ?? (this.doc.lists[0] as WatchlistDef);
  }
  private lowerTfRows(): Instrument[] {
    const snap = this.snap;
    const order = snap ? snap.view.map(r => r.inst) : this.listInstruments();
    return order.filter(i => i.symbol).slice(0, MONITOR_LOWER_ROWS);
  }
  private rowFor(i: Instrument, listIndex: number, now: number): WRow {
    const sym = i.symbol;
    const tfs = this.tfsOf(sym);
    const raw = sym ? this.deps.reading(sym) : null;
    const reading: Reading | null = sym ? validReading(raw, sym) : null;
    const fav = this.doc.lists.find(l => l.id === FAVOURITES_LIST_ID)?.symbols.includes(i.display) ?? false;
    return buildWRow({
      inst: i, quote: sym ? this.deps.quote(sym) : { price: null, bid: null, ask: null, at: 0 },
      broker: this.brokerQuote(i.display), tfs, reading, cell: sym && raw ? this.deps.signalCell(sym) : null,
      favourite: fav, loading: !!sym && (['H1', 'H4', 'D1'] as const).some(tf => this.pending(sym, tf)),
      alerts: this.doc.alerts.filter(a => a.active && a.display === i.display).length, listIndex, now
    });
  }

  /* ------------------------------------------------------------ alerts */

  private claim(key: string, now: number): boolean {
    /* One notification per occurrence across tabs and reloads: the key is claimed in shared storage first. */
    const raw = (this.readJson(FIRED_KEY) ?? {}) as Record<string, number>;
    if (raw[key]) return false;
    const keep = Object.entries(raw).filter(([, t]) => fin(t) && now - t < 7 * 86_400_000).sort((a, b) => b[1] - a[1]).slice(0, 499);
    this.writeJson(FIRED_KEY, Object.fromEntries([...keep, [key, now]]));
    return true;
  }
  private evaluateAlerts(): void {
    if (this.evaluating || !this.doc.alerts.some(a => a.active)) return;
    this.evaluating = true;
    try {
      const now = this.deps.now();
      let doc = this.doc;
      let changed = false, rtChanged = false;
      const rows = new Map<string, WRow>();
      for (const a of this.doc.alerts) {
        const inst = this.byDisplay.get(a.display);
        if (!inst) continue;
        let row = rows.get(a.display);
        if (!row) { row = this.rowFor(inst, 0, now); rows.set(a.display, row); }
        const sym = inst.symbol;
        const h1 = this.analysis(sym, 'H1');
        const h1Bars = usable(h1) && Array.isArray(h1.chart) ? (h1.chart as readonly ChartBar[]) : null;
        const range = priorDayRange(h1Bars, now);
        const tfA = a.tf ? this.analysis(sym, a.tf) : null;
        const bars = a.tf && usable(tfA) && Array.isArray(tfA.chart) ? withAtr(tfA.chart as readonly ChartBar[]) : null;
        const digits = digitsFor(inst, this.brokerQuote(a.display), this.doc.settings);
        const rt = this.runtimes[a.id] ?? EMPTY_RUNTIME;
        const res = evaluateAlert(a, {
          price: row.fresh ? row.last : null, change: row.fresh ? row.change : null,
          priorHigh: range.high, priorLow: range.low, dayKey: range.dayKey, bars, digits
        }, rt, now);
        if (res.runtime.prev !== rt.prev || res.runtime.lastKey !== rt.lastKey || res.runtime.status !== rt.status) { this.runtimes = { ...this.runtimes, [a.id]: res.runtime }; rtChanged = true; }
        if (res.fire && this.claim(res.fire.key, now)) {
          doc = L.recordTrigger(doc, a.id, res.fire, now);
          changed = true;
          this.deliver(a, res.fire.detail, res.fire.key, digits);
        }
      }
      if (rtChanged) this.writeJson(RUNTIME_KEY, this.runtimes);
      if (changed) this.commit(doc);
    } finally { this.evaluating = false; }
  }
  private deliver(a: AlertRule, detail: string, key: string, digits: number): void {
    const s = this.doc.settings;
    const title = 'Watchlist alert · ' + a.display;
    const body = describeAlert(a, digits) + ' — ' + detail + (a.note ? ' · ' + a.note : '');
    this.deps.notify(title, body, { dedupeKey: 'watch-alert:' + key, symbol: a.display, kind: 'warn', sound: s.alertSound, browser: s.browserNotify });
    this.deps.logAlert(title, body);
    if (s.externalNotify && this.deps.externalStatus().available) void this.deps.notifyExternal(title, body);
  }

  /* ------------------------------------------------------------ snapshot */

  private build(): WatchSnapshot {
    const now = this.deps.now();
    const list = this.currentList();
    const rows = this.listInstruments().map((i, k) => this.rowFor(i, k, now));
    const s = this.doc.settings;
    const view = sortRows(filterRows(rows, this.filters), s.sort.key, s.sort.dir);
    const lowerSet = new Set(view.map(r => r.inst).filter(i => i.symbol).slice(0, MONITOR_LOWER_ROWS).map(i => i.display));
    if (this.selected) lowerSet.add(this.selected);
    const monitor = view.map(r => {
      const sym = r.inst.symbol;
      const tfs = this.tfsOf(sym);
      const lower = lowerSet.has(r.display);
      const t2: Partial<Record<EngineTf, TfAnalysis | null>> = lower ? tfs : { H1: tfs.H1 ?? null, H4: tfs.H4 ?? null, D1: tfs.D1 ?? null };
      return monitorRow(r.display, t2, tf => !!sym && (lower || tf === 'H1' || tf === 'H4' || tf === 'D1') && this.pending(sym, tf));
    });
    const selInst = this.selected ? this.byDisplay.get(this.selected) ?? null : null;
    let selected: WRow | null = null, detail: DetailFacts | null = null, chart: ChartState | null = null;
    if (selInst) {
      selected = rows.find(r => r.display === selInst.display) ?? this.rowFor(selInst, 0, now);
      const sym = selInst.symbol;
      const tfs = this.tfsOf(sym);
      const engTf: EngineTf = this.chartTf === 'W1' ? 'D1' : this.chartTf;
      const a = this.analysis(sym, engTf);
      detail = detailFacts(engTf, tfs, a, selInst.display, tf => this.pending(sym, tf));
      if (this.chartTf === 'W1') {
        const w = sym ? this.weekly.get(sym) : undefined;
        chart = {
          symbol: sym ?? selInst.display, tf: 'W1', analysis: a, bars: w?.bars ?? [], source: w?.source ?? '', detail: w?.detail ?? (sym ? '' : selInst.unavailableReason),
          state: !sym || !this.deps.canAnalyze(sym) ? 'unsupported' : !w || (w.pending && !w.bars.length) ? 'loading' : w.failed ? 'failed' : 'ready'
        };
      } else {
        const e = sym ? this.cache.get(sym + '|' + engTf) : undefined;
        chart = {
          symbol: sym ?? selInst.display, tf: engTf,
          state: !sym || !this.deps.canAnalyze(sym) ? 'unsupported' : !e ? 'loading' : e.pending && !e.value ? 'loading' : e.failed ? 'failed' : 'ready',
          analysis: a, bars: a && Array.isArray(a.chart) ? withAtr(a.chart as readonly ChartBar[]) : [],
          source: String(a?.source ?? ''), detail: String(a?.detail ?? (sym ? '' : selInst.unavailableReason))
        };
      }
    }
    const alerts: AlertView[] = this.doc.alerts.map(rule => {
      const inst = this.byDisplay.get(rule.display);
      return { rule, runtime: this.runtimes[rule.id] ?? EMPTY_RUNTIME, text: describeAlert(rule, inst ? digitsFor(inst, this.brokerQuote(rule.display), s) : 2), available: !!inst?.symbol || !!this.brokerQuote(rule.display) };
    });
    const activeAlerts = this.doc.alerts.filter(a => a.active).length;
    let loading = 0;
    for (const e of this.cache.values()) if (e.pending) loading++;
    return {
      version: this.version, now, visible: this.visible, hosted: this.deps.hosted(), doc: this.doc, list, rows, view, filters: this.filters,
      summary: summary(rows, activeAlerts), movers: movers(rows), monitor,
      monitorNote: 'Each cell is that timeframe\'s own closed-candle analysis. M5 and M15 are read for the first ' + MONITOR_LOWER_ROWS + ' rows of the current view and the open instrument; other rows show H1 / H4 / D1 only.',
      selected, detail, chart, chartTf: this.chartTf, alerts, activeAlerts,
      feed: this.deps.feed(), scan: this.deps.scanState(),
      broker: { connected: !this.deps.hosted() && this.deps.brokerConnected(), label: this.deps.brokerLabel(), lastAt: this.brokerAt },
      sync: this.sync, legacyOnly: this.legacyOnly, flash: this.flash, loadingAnalyses: loading + this.queue.length,
      lastRefreshAt: this.lastRefreshAt, external: this.deps.externalStatus(), browserPermission: this.deps.browserPermission()
    };
  }

  /* ------------------------------------------------------------ actions (UI) */

  instrument(display: string): Instrument | null { return this.byDisplay.get(display) ?? null; }
  target(display: string): NavTarget | null {
    const i = this.byDisplay.get(display);
    return i ? { display, symbol: i.symbol, tv: i.tv, brokerSymbol: this.brokerQuote(display)?.symbol ?? null } : null;
  }
  /** Quick actions: open an existing module with this instrument. Manual Trading only prepares the ticket. */
  nav(action: 'chart' | 'scanner' | 'signals' | 'analysis' | 'manual' | 'sniper' | 'gold', t: NavTarget): void {
    const n = this.deps.nav;
    try {
      if (action === 'chart') n.chart(t); else if (action === 'scanner') n.scanner(t); else if (action === 'signals') n.signals(t);
      else if (action === 'analysis') n.analysis(t); else if (action === 'manual') n.manual(t); else if (action === 'sniper') n.sniper(t); else n.gold(t);
    } catch (e) { this.say('bad', 'Could not open ' + action + ': ' + String((e as Error)?.message || e).slice(0, 120)); this.refresh(); }
  }
  setFilters(patch: Partial<Filters>): void { this.filters = { ...this.filters, ...patch }; this.refresh(); this.requestAnalyses(); }
  setSort(key: SortKey): void {
    const cur = this.doc.settings.sort;
    const dir: 'asc' | 'desc' = cur.key === key ? (cur.dir === 'asc' ? 'desc' : 'asc') : key === 'symbol' || key === 'list' ? 'asc' : 'desc';
    this.commit(L.updateSettings(this.doc, { sort: { key, dir } }, this.deps.now()));
  }
  setWidth(col: ColKey | 'symbol', px: number): void {
    this.commit(L.updateSettings(this.doc, { widths: { ...this.doc.settings.widths, [col]: Math.round(Math.max(40, Math.min(400, px))) } }, this.deps.now()));
  }
  selectList(id: string): void {
    if (!this.doc.lists.some(l => l.id === id)) return;
    this.listId = id; this.writeJson(UI_KEY, { listId: id });
    this.refresh(); this.requestAnalyses();
  }
  select(display: string | null): void {
    if (display !== null && !this.byDisplay.has(display)) return;
    this.selected = display;
    this.refresh(); this.requestAnalyses();
    if (display) void this.pollBroker();
  }
  /** Open an instrument from another module (e.g. a deep link): its list is kept; the detail panel opens. */
  open(symbolOrDisplay: string): boolean {
    const d = L.cleanSymbols(this.universe, [symbolOrDisplay]).symbols[0];
    if (!d) return false;
    this.select(d);
    return true;
  }
  setChartTf(tf: ChartTf): void { this.chartTf = tf; this.refresh(); this.requestAnalyses(); }
  updateSettings(patch: Partial<WatchSettings>): void {
    const before = this.doc.settings.refreshMs;
    this.commit(L.updateSettings(this.doc, patch, this.deps.now()));
    if (patch.refreshMs && patch.refreshMs !== before && this.visible) this.scheduleUi(0);
  }
  resetSettings(): void { this.commit({ ...this.doc, settings: L.sanitiseDoc(this.universe, { lists: this.doc.lists }, this.deps.now()).settings, updatedAt: this.deps.now() }, 'Settings reset to defaults.'); }

  toggleFavourite(display: string): void {
    const on = this.doc.lists.find(l => l.id === FAVOURITES_LIST_ID)?.symbols.includes(display);
    this.commit(L.toggleFavourite(this.doc, display, this.deps.now()), on ? display + ' removed from Favourites.' : display + ' added to Favourites.');
  }
  createList(name: string, symbols: readonly string[] = []): string | null {
    const id = L.newListId(this.deps.now(), this.deps.random);
    if (!this.apply(L.createList(this.doc, name, symbols, id, this.deps.now()), 'List "' + L.cleanName(name) + '" created.')) return null;
    this.selectList(id);
    return id;
  }
  renameList(id: string, name: string): boolean { return this.apply(L.renameList(this.doc, id, name, this.deps.now()), 'List renamed.'); }
  deleteList(id: string): boolean {
    const name = this.doc.lists.find(l => l.id === id)?.name ?? '';
    const ok = this.apply(L.deleteList(this.doc, id, this.deps.now()), 'List "' + name + '" deleted.');
    if (ok && this.listId === id) this.selectList(this.doc.defaultListId);
    return ok;
  }
  duplicateList(id: string): boolean { const nid = L.newListId(this.deps.now(), this.deps.random); const ok = this.apply(L.duplicateList(this.doc, id, nid, this.deps.now()), 'List duplicated.'); if (ok) this.selectList(nid); return ok; }
  setDefaultList(id: string): boolean { return this.apply(L.setDefaultList(this.doc, id, this.deps.now()), 'Default list updated.'); }
  addToList(id: string, display: string): boolean {
    const name = this.doc.lists.find(l => l.id === id)?.name ?? '';
    return this.apply(L.addSymbol(this.doc, id, display, this.deps.now()), display + ' added to ' + name + '.');
  }
  removeFromList(id: string, display: string): boolean {
    const name = this.doc.lists.find(l => l.id === id)?.name ?? '';
    const ok = this.apply(L.removeSymbol(this.doc, id, display, this.deps.now()), display + ' removed from ' + name + '.');
    if (ok && this.selected === display && id === this.listId) this.selected = null;
    return ok;
  }
  moveInList(id: string, display: string, delta: number): boolean {
    const l = this.doc.lists.find(x => x.id === id);
    if (!l) return false;
    return this.apply(L.moveSymbol(this.doc, id, display, l.symbols.indexOf(display) + delta, this.deps.now()), '');
  }
  exportLists(listIds?: readonly string[]): string { return L.exportDoc(this.doc, this.deps.now(), listIds); }
  importLists(text: string): L.Result<L.ImportReport> {
    const now = this.deps.now();
    const r = L.importText(this.universe, this.doc, text, now, k => L.newListId(now + k, this.deps.random));
    if (!r.ok) { this.say('bad', r.error); this.refresh(); return r; }
    const rep = r.value;
    this.commit(rep.doc, 'Imported: ' + rep.addedLists + ' new list(s), ' + rep.mergedLists + ' merged, ' + rep.addedSymbols + ' instrument(s), ' + rep.addedAlerts + ' alert(s)' + (rep.dropped.length ? '. Not recognised: ' + rep.dropped.slice(0, 6).join(', ') : '') + '.');
    return r;
  }

  saveAlert(draft: { id?: string; display: string; kind: AlertKind; threshold: number | null; tf: EngineTf | null; repeat: 'ONCE' | 'REARM'; note: string; active: boolean }): string[] {
    const errors = validateAlert(draft, d => this.byDisplay.has(d));
    if (errors.length) return errors;
    const now = this.deps.now();
    const prev = draft.id ? this.doc.alerts.find(a => a.id === draft.id) : undefined;
    const id = prev?.id ?? 'al_' + now.toString(36) + '_' + Math.floor(this.deps.random() * 1e9).toString(36);
    const rule: AlertRule = {
      id, display: draft.display, kind: draft.kind, threshold: needsThreshold(draft.kind) ? draft.threshold : null,
      tf: needsTf(draft.kind) ? draft.tf : null, repeat: draft.repeat, createdAt: prev && prev.kind === draft.kind ? prev.createdAt : now,
      active: draft.active, note: L.cleanName(draft.note), history: prev?.history ?? []
    };
    const r = L.upsertAlert(this.doc, rule, now);
    if (!r.ok) return [r.error];
    /* A new or edited rule starts from a fresh observation (it never fires for a level that was already true). */
    const { [id]: _drop, ...rest } = this.runtimes; void _drop;
    this.runtimes = rest; this.writeJson(RUNTIME_KEY, this.runtimes);
    this.commit(r.value, prev ? 'Alert updated.' : 'Alert created for ' + draft.display + '.');
    this.requestAnalyses();
    return [];
  }
  setAlertActive(id: string, active: boolean): void {
    const a = this.doc.alerts.find(x => x.id === id);
    if (!a) return;
    if (active) { const { [id]: _d, ...rest } = this.runtimes; void _d; this.runtimes = rest; this.writeJson(RUNTIME_KEY, this.runtimes); }
    const r = L.upsertAlert(this.doc, { ...a, active, createdAt: active ? this.deps.now() : a.createdAt }, this.deps.now());
    this.apply(r, active ? 'Alert resumed.' : 'Alert paused.');
  }
  deleteAlert(id: string): void { this.commit(L.deleteAlert(this.doc, id, this.deps.now()), 'Alert deleted.'); }
  clearAlertHistory(id: string): void {
    this.commit({ ...this.doc, alerts: this.doc.alerts.map(a => (a.id === id ? { ...a, history: [] } : a)), updatedAt: this.deps.now() }, 'Trigger history cleared.');
  }
  async requestBrowserPermission(): Promise<void> { const p = await this.deps.requestBrowserPermission(); this.say(p === 'granted' ? 'good' : 'warn', p === 'granted' ? 'Browser notifications allowed.' : 'Browser notifications are ' + p + ' in this browser.'); this.refresh(); }
  async testExternal(): Promise<void> { const r = await this.deps.notifyExternal('Watchlist test', 'Test message from the SHELRICKTECH Watchlist.'); this.say(r.ok ? 'good' : 'bad', r.detail); this.refresh(); }

  /** Manual refresh: re-read analyses that expired, poll the broker, re-run the scan-dependent figures. */
  refreshNow(): void {
    for (const [k, e] of this.cache) if (!e.pending && e.failed) this.cache.delete(k);
    this.requestAnalyses(); void this.pollBroker(); this.lastRefreshAt = this.deps.now(); this.refresh();
  }

  /**
   * Search the universe by symbol, name, asset class or broker name; on the
   * PC the MT5 terminal's own symbol names are searched too and mapped onto
   * the universe (US30Cash → US30). One hit per instrument.
   */
  async search(query: string): Promise<SearchHit[]> {
    const q = String(query || '').trim().slice(0, 32);
    const list = this.currentList();
    const brokerNames = new Map<string, string>();
    if (q && norm(q).length >= 2 && !this.deps.hosted() && this.deps.brokerConnected()) {
      try {
        const r = await this.deps.brokerSearch(q);
        for (const n of r?.names ?? []) { const s = String(n); const d = brokerMatch(this.universe, s); if (d && !brokerNames.has(d)) brokerNames.set(d, s); }
      } catch { /* bridge search failed: the universe search still answers */ }
    }
    const hits: SearchHit[] = [];
    for (const i of this.universe) {
      const bn = brokerNames.get(i.display) ?? this.brokerQuote(i.display)?.symbol ?? null;
      if (!matchesQuery(i, bn, q) && !brokerNames.has(i.display)) continue;
      hits.push({ inst: i, inList: list.symbols.includes(i.display), brokerName: bn, ...this.availability(i, bn) });
    }
    return hits.slice(0, 40);
  }
  availability(i: Instrument, brokerName: string | null = null): { availability: string; tone: SearchHit['tone'] } {
    if (brokerName || this.brokerQuote(i.display)) return { availability: 'MT5: ' + (brokerName ?? this.brokerQuote(i.display)?.symbol ?? ''), tone: 'good' };
    if (i.symbol && i.publicFeed) return { availability: 'Live · public feed', tone: 'good' };
    if (i.symbol) return { availability: this.deps.hosted() ? 'MT5 bridge on the PC only' : this.deps.brokerConnected() ? 'Not found on this MT5 server' : 'Needs the MT5 bridge', tone: 'warn' };
    return { availability: this.deps.brokerConnected() ? 'Not found on this MT5 server' : 'No provider', tone: 'bad' };
  }

  get settings(): WatchSettings { return this.doc.settings; }
  get coreListId(): string { return CORE_LIST_ID; }
  digits(display: string): number { const i = this.byDisplay.get(display); return i ? digitsFor(i, this.brokerQuote(display), this.doc.settings) : 2; }
  tabCount(tab: AssetTab): number { const rows = this.getSnapshot().rows; return tab === 'ALL' ? rows.length : rows.filter(r => r.inst.asset === tab).length; }
  sniperWatched(display: string): boolean { const s = this.byDisplay.get(display)?.symbol; return !!s && this.deps.isSniperWatched(s); }
}
