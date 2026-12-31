/*
 * Market Scanner — controller and external store.
 *
 * Holds the scanner state outside React (React reads it through
 * useSyncExternalStore). All data comes in through ScannerDeps, supplied by
 * src/main.js: the existing scan (state.mktScan via scanSignalsPreferred),
 * the existing timeframe analysis (historyCandles + analyzeTimeframe +
 * buildAnalysis), the page's live price stream and its connection state.
 *
 * Analysis only: there is no order, position or ticket path in this module.
 */
import type { CalendarRisk, ConnectionStatus, EngineReading, MarketState, Quote, ScannerInstrument, SignalCell, TfAnalysis, Timeframe } from './types.ts';
import { TF_SECONDS, MTF_TIMEFRAMES } from './types.ts';
import {
  buildRow, buildUniverse, sanitizeFilters, DEFAULT_FILTERS, validReading, failureCode, SCANNER_UNIVERSE, type Filters, type ScannerRow, type FailureRecord
} from './model.ts';
import { setupScore, type SetupScore } from './setupscore.ts';
import {
  followPrices, loadHistory, recordSetups, saveHistory, type HistoryRecord
} from './history.ts';

export const SETTINGS_KEY = 'shelricktech-market-scanner-settings-v1';
export const SCAN_INTERVALS_SEC: readonly number[] = [90, 120, 300, 600];
/** How long a timeframe analysis is reused before it is read again. */
export const ANALYSIS_TTL_MS: Readonly<Record<Timeframe, number>> = { M1: 60000, M5: 120000, M15: 300000, M30: 600000, H1: 600000, H2: 900000, H4: 1800000, D1: 3600000 };
const FAILED_TTL_MS = 120000;
const MAX_IN_FLIGHT = 2;
/** Upper bound on one timeframe analysis. The browser's Deriv read (8 s connect + 8 s request) and the cloud
 *  fallback (22 s) end on their own; this stops a read that never settles from holding an analysis slot for good,
 *  which used to freeze every later analysis on the scanner (two slots). Same bound as the Command Centre. */
export const ANALYSIS_DEADLINE_MS = 45_000;
/** Failed reads kept for the diagnostics (newest last). */
const FAILURE_LOG_MAX = 40;

export interface Automation {
  readonly autoScan: boolean;
  readonly autoDetect: boolean;
  readonly notifications: boolean;
  readonly history: boolean;
  readonly marketAlerts: boolean;
}
export interface ScannerSettings {
  readonly automation: Automation;
  readonly intervalSec: number;
  readonly filters: Filters;
}
export const DEFAULT_AUTOMATION: Automation = Object.freeze({ autoScan: true, autoDetect: true, notifications: false, history: true, marketAlerts: false });

export interface AppInstrumentLike { readonly s: string; readonly n: string; readonly d: number; readonly tv?: string; readonly deriv?: string }

export interface ScannerDeps {
  readonly instruments: readonly AppInstrumentLike[];
  readonly quote: (symbol: string) => Quote;
  readonly market: (symbol: string) => MarketState;
  readonly pinned?: (symbol: string) => boolean;
  readonly togglePin?: (symbol: string) => void;
  readonly reading: (symbol: string) => EngineReading | null;
  readonly signalCell: (symbol: string) => SignalCell;
  readonly scanState: () => { readonly busy: boolean; readonly lastAt: number; readonly failed: boolean; readonly lastOkAt?: number | null; readonly lastMs?: number | null };
  readonly scanNow: (force: boolean) => Promise<unknown> | void;
  /** Whether this surface has candles for the market — on one timeframe when given, on any timeframe otherwise
   *  (stock indices on the web: Yahoo DAILY only). The same rule as the Command Centre (src/main.js marketCanAnalyze). */
  readonly canAnalyze: (symbol: string, timeframe?: Timeframe) => boolean;
  /** Shared timeframe analysis (src/main.js sharedAnalysis). `retry` re-reads a series whose last read failed
   *  instead of replaying the shared failure cache (SCAN NOW). */
  readonly analyze: (symbol: string, timeframe: Timeframe, options?: { readonly retry?: boolean }) => Promise<TfAnalysis>;
  readonly concurrency?: number;
  readonly connection: () => ConnectionStatus;
  readonly calendar: (symbol: string, nowMs: number) => CalendarRisk;
  readonly lease: (raw: EngineReading) => { readonly expiresAt: number | null };
  readonly notify: (title: string, body: string, kind: 'ok' | 'warn' | 'info') => void;
  readonly openSignalAnalyzer: (symbol: string) => void;
  /** Optional: open the instrument in Pro Scalper (false when it has no intraday candles there). Analysis only. */
  readonly openProScalper?: (symbol: string) => boolean;
  /** Optional: whether Pro Scalper can read this instrument. */
  readonly proScalperSupports?: (symbol: string) => boolean;
  readonly publishScores?: (scores: Readonly<Record<string, PublishedScore>>) => void;
  readonly storage: Storage | null;
  readonly now: () => number;
  readonly setTimeout: (fn: () => void, ms: number) => unknown;
  readonly clearTimeout: (id: unknown) => void;
}

export interface PublishedScore extends SetupScore { readonly timeframe: Timeframe; readonly at: number; readonly symbol: string }

interface CacheEntry { at: number; value: TfAnalysis | null; pending: boolean; failed: boolean }

export interface ScannerSnapshot {
  readonly version: number;
  readonly universe: readonly ScannerInstrument[];
  readonly rows: readonly ScannerRow[];
  readonly filters: Filters;
  readonly automation: Automation;
  readonly intervalSec: number;
  readonly connection: ConnectionStatus;
  readonly scan: { readonly busy: boolean; readonly lastAt: number; readonly failed: boolean; readonly nextAt: number | null; readonly lastOkAt: number | null; readonly lastMs: number | null };
  readonly analysesPending: number;
  readonly selected: string | null;
  readonly history: readonly HistoryRecord[];
  readonly historyPersisted: boolean;
  readonly visible: boolean;
  /** Failed timeframe reads (newest last), for the diagnostics panel. */
  readonly failures: readonly FailureRecord[];
  /** Universe markets missing from the app catalogue (left out of the table, never invented). */
  readonly missing: readonly string[];
}

export class ScannerStore {
  private readonly deps: ScannerDeps;
  private readonly universe: ScannerInstrument[];
  private readonly listeners = new Set<() => void>();
  private readonly cache = new Map<string, CacheEntry>();
  private readonly queue: { symbol: string; tf: Timeframe }[] = [];
  private inFlight = 0;
  private readonly maxInFlight: number;
  /** Keys whose last read failed when SCAN NOW was pressed: their next read bypasses the shared failure cache. */
  private readonly retryKeys = new Set<string>();
  private failures: FailureRecord[] = [];
  private filters: Filters;
  private automation: Automation;
  private intervalSec: number;
  private history: HistoryRecord[];
  private historyPersisted = true;
  private selected: string | null = null;
  private visible = false;
  private disposed = false;
  private timer: unknown = null;
  private nextAt: number | null = null;
  private lastFeedState = '';
  private lastScanSeen = -1;
  private lastVolatility = new Map<string, string>();
  private lastCalendar = new Map<string, string>();
  private snapshot: ScannerSnapshot;
  private version = 0;

  constructor(deps: ScannerDeps) {
    this.deps = deps;
    this.maxInFlight = Number.isInteger(deps.concurrency) && (deps.concurrency as number) >= 1 ? Math.min(6, deps.concurrency as number) : MAX_IN_FLIGHT;
    this.universe = buildUniverse(deps.instruments);
    const saved = this.readSettings();
    this.filters = saved.filters;
    this.automation = saved.automation;
    this.intervalSec = saved.intervalSec;
    this.history = loadHistory(deps.storage);
    this.snapshot = this.build();
  }

  /* ------------------------------------------------ external store API */
  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getSnapshot = (): ScannerSnapshot => this.snapshot;

  /** Recompute rows from the deps (prices, readings, analyses) and notify React. */
  refresh(): void {
    if (this.disposed) return;
    const scanAt = this.deps.scanState().lastAt;
    if (scanAt !== this.lastScanSeen) { this.lastScanSeen = scanAt; if (scanAt) this.requestAnalyses(); }
    const snap = this.build();
    this.afterBuild(snap);
    this.snapshot = { ...snap, history: this.history, historyPersisted: this.historyPersisted };
    this.listeners.forEach(fn => { try { fn(); } catch { /* a listener never breaks the store */ } });
  }

  /* ------------------------------------------------ lifecycle */
  start(): void {
    if (this.disposed) return;
    this.visible = true;
    this.requestAnalyses();
    this.schedule();
    this.refresh();
  }
  stop(): void {
    this.visible = false;
    this.clearTimer();
    this.refresh();
  }
  dispose(): void {
    this.disposed = true;
    this.visible = false;
    this.clearTimer();
    this.listeners.clear();
    this.queue.length = 0;
  }

  /* ------------------------------------------------ user actions */
  setFilters(patch: Partial<Filters>): void {
    const tfChanged = patch.timeframe && patch.timeframe !== this.filters.timeframe;
    this.filters = sanitizeFilters({ ...this.filters, ...patch }, this.universe.map(u => u.symbol));
    this.writeSettings();
    if (tfChanged) this.requestAnalyses();
    this.refresh();
  }
  resetFilters(): void { this.filters = { ...DEFAULT_FILTERS, timeframe: this.filters.timeframe }; this.writeSettings(); this.refresh(); }
  setAutomation(patch: Partial<Automation>): void {
    this.automation = { ...this.automation, ...patch };
    this.writeSettings();
    this.schedule();
    this.refresh();
  }
  setIntervalSec(sec: number): void {
    this.intervalSec = SCAN_INTERVALS_SEC.includes(sec) ? sec : SCAN_INTERVALS_SEC[0] as number;
    this.writeSettings();
    this.schedule();
    this.refresh();
  }
  select(symbol: string | null): void {
    this.selected = symbol && this.universe.some(u => u.symbol === symbol) ? symbol : null;
    if (this.selected) for (const tf of MTF_TIMEFRAMES) this.want(this.selected, tf, true);
    this.pump();
    this.refresh();
  }
  /** SCAN NOW: the existing scan (forced) plus fresh timeframe analyses. */
  async scanNow(): Promise<void> {
    if (this.disposed) return;
    /* One scan at a time: a second press while a scan runs (keyboard, the Retry button, the header) joins it
       instead of invalidating every analysis again and stacking a second forced scan on the providers. */
    if (this.scanning) return this.scanning;
    this.scanning = this.runScan().finally(() => { this.scanning = null; if (!this.disposed) this.refresh(); });
    return this.scanning;
  }
  private scanning: Promise<void> | null = null;
  private async runScan(): Promise<void> {
    const tfs = new Set<Timeframe>([this.filters.timeframe, 'H4', 'D1']);
    for (const u of this.universe) for (const tf of tfs) this.invalidate(u.symbol, tf);
    if (this.selected) for (const tf of MTF_TIMEFRAMES) this.invalidate(this.selected, tf);
    this.requestAnalyses();
    this.refresh();
    try { await this.deps.scanNow(true); } catch { /* the scan's own state reports the failure */ }
    this.schedule();
    this.refresh();
  }
  clearHistory(): void {
    this.history = [];
    this.historyPersisted = saveHistory(this.deps.storage, this.history);
    this.refresh();
  }
  openSignalAnalyzer(symbol: string): void { this.deps.openSignalAnalyzer(symbol); }
  canOpenProScalper(symbol: string): boolean { return !!this.deps.openProScalper && (this.deps.proScalperSupports ? this.deps.proScalperSupports(symbol) : true); }
  openProScalper(symbol: string): boolean { return this.deps.openProScalper ? this.deps.openProScalper(symbol) : false; }
  /** Pin / unpin on the app's Watchlist page (unchanged feature of the old Markets table). */
  togglePin(symbol: string): void { if (this.deps.togglePin) { this.deps.togglePin(symbol); this.refresh(); } }
  canPin(): boolean { return !!this.deps.togglePin; }
  /** The page's own tick- and clock-driven rescans follow the Auto Scan switch. */
  autoScanEnabled(): boolean { return this.automation.autoScan; }

  /** Analysis of one market and timeframe from the cache (null while it loads or after a failure). */
  analysis(symbol: string, tf: Timeframe): TfAnalysis | null { return this.cache.get(`${symbol}|${tf}`)?.value ?? null; }
  analysisState(symbol: string, tf: Timeframe): 'idle' | 'loading' | 'ready' | 'failed' | 'unsupported' {
    if (!this.deps.canAnalyze(symbol, tf)) return 'unsupported';
    const e = this.cache.get(`${symbol}|${tf}`);
    if (!e) return 'idle';
    if (e.pending) return 'loading';
    return e.failed ? 'failed' : 'ready';
  }
  /** True once every analysis the setup score uses for this market has an answer (a value or a failure). */
  private scoreSettled(symbol: string): boolean {
    return ([this.filters.timeframe, 'H4', 'D1'] as Timeframe[]).every(tf => {
      if (!this.deps.canAnalyze(symbol, tf)) return true;
      const e = this.cache.get(`${symbol}|${tf}`);
      return !!e && (e.failed || e.value !== null || !e.pending);
    });
  }
  instrument(symbol: string): ScannerInstrument | undefined { return this.universe.find(u => u.symbol === symbol); }
  /** Setup score of one market on the scanner's timeframe (shared with Signal Analyzer and Sniper). */
  scoreFor(symbol: string): PublishedScore | null {
    const row = this.snapshot.rows.find(r => r.inst.symbol === symbol);
    return row ? { ...row.score, timeframe: this.filters.timeframe, at: this.deps.now(), symbol } : null;
  }

  /* ------------------------------------------------ internals */
  private build(): ScannerSnapshot {
    const now = this.deps.now();
    const tf = this.filters.timeframe;
    const rows = this.universe.map(inst => {
      const key = `${inst.symbol}|${tf}`;
      const entry = this.cache.get(key);
      const raw = this.deps.reading(inst.symbol);
      let expiresAt: number | null = null;
      try { expiresAt = raw ? this.deps.lease(raw).expiresAt : null; } catch { expiresAt = null; }
      return buildRow({
        inst, quote: this.deps.quote(inst.symbol), market: this.deps.market(inst.symbol), pinned: this.deps.pinned ? this.deps.pinned(inst.symbol) : false, raw: this.deps.reading(inst.symbol), cell: this.deps.signalCell(inst.symbol),
        analysis: entry?.value ?? null, h4: this.analysis(inst.symbol, 'H4'), d1: this.analysis(inst.symbol, 'D1'),
        loading: !!entry?.pending || (!entry && this.visible && this.deps.canAnalyze(inst.symbol, tf)),
        calendar: this.deps.calendar(inst.symbol, now), nowMs: now, expiresAt
      });
    });
    const s = this.deps.scanState();
    return {
      version: ++this.version, universe: this.universe, rows, filters: this.filters, automation: this.automation, intervalSec: this.intervalSec,
      connection: this.deps.connection(), scan: { busy: s.busy || !!this.scanning, lastAt: s.lastAt, failed: s.failed, nextAt: this.automation.autoScan && this.visible ? this.nextAt : null, lastOkAt: s.lastOkAt ?? null, lastMs: s.lastMs ?? null },
      analysesPending: this.inFlight + this.queue.length, selected: this.selected, history: this.history, historyPersisted: this.historyPersisted, visible: this.visible,
      failures: this.failures, missing: SCANNER_UNIVERSE.map(u => u.symbol).filter(sym => !this.universe.some(u => u.symbol === sym))
    };
  }

  /** History, notifications, market alerts and score publishing after each rebuild. */
  private afterBuild(snap: ScannerSnapshot): void {
    const now = this.deps.now();
    if (this.automation.autoDetect) {
      if (this.automation.history) {
        const observations = snap.rows.flatMap(r => {
          const raw = this.deps.reading(r.inst.symbol);
          const reading = validReading(raw, r.inst.symbol);
          if (!reading || r.status === 'STALE' || r.status === 'INVALID_DATA') return [];
          /* Record a setup only once its score is final: the selected timeframe, H4 and D1 analyses have been read (or failed). */
          if (!this.scoreSettled(r.inst.symbol)) return [];
          return [{ reading, timeframe: this.filters.timeframe, digits: r.inst.digits, score: r.score.score, cls: r.score.cls, expiresAt: raw ? this.deps.lease(raw).expiresAt : null }];
        });
        const rec = recordSetups(this.history, observations, now);
        const fol = followPrices(rec.records, sym => {
          const row = snap.rows.find(r => r.inst.symbol === sym);
          return row && row.quoteFresh ? row.quote.price : null;
        }, now);
        if (rec.changed || fol.changed) {
          this.history = fol.records;
          this.historyPersisted = saveHistory(this.deps.storage, this.history);
        }
        if (this.automation.notifications) {
          for (const a of rec.added) {
            if (a.cls !== 'STRONG' && a.cls !== 'VALID') continue;
            const inst = this.instrument(a.symbol);
            this.deps.notify(`Scanner · ${inst?.display ?? a.symbol} ${a.side} (${a.cls} ${a.score ?? '—'}/100)`,
              `Setup score ${a.score ?? '—'}/100 on ${a.timeframe}. Entry reference ${a.entry} · SL ${a.stopLoss} · TP1 ${a.tp1}. Analysis only — no order was placed.`, a.side === 'BUY' ? 'ok' : 'warn');
          }
        }
      }
      if (this.deps.publishScores) {
        const out: Record<string, PublishedScore> = {};
        snap.rows.forEach(r => { out[r.inst.symbol] = { ...r.score, timeframe: this.filters.timeframe, at: now, symbol: r.inst.symbol }; });
        this.deps.publishScores(out);
      }
    }
    if (this.automation.marketAlerts) this.marketAlerts(snap);
    /* Feed back after an outage: read again once (reconnection is handled by the feed itself). */
    const feed = snap.connection.feed.state;
    if (this.lastFeedState === 'DISCONNECTED' && feed === 'CONNECTED' && this.visible && this.automation.autoScan) {
      this.deps.setTimeout(() => { void this.deps.scanNow(false); this.requestAnalyses(); }, 0);
    }
    this.lastFeedState = feed;
  }

  private marketAlerts(snap: ScannerSnapshot): void {
    for (const r of snap.rows) {
      const v = r.volatility ?? '';
      const prevV = this.lastVolatility.get(r.inst.symbol);
      if (prevV !== undefined && prevV !== 'ELEVATED' && v === 'ELEVATED') this.deps.notify(`Volatility · ${r.inst.display}`, `ATR is elevated on ${this.filters.timeframe} for ${r.inst.display}. Informational only.`, 'warn');
      this.lastVolatility.set(r.inst.symbol, v);
      const cal = this.deps.calendar(r.inst.symbol, this.deps.now());
      const prevC = this.lastCalendar.get(r.inst.symbol);
      if (prevC !== undefined && prevC !== 'aside' && cal.phase === 'aside') this.deps.notify(`News window · ${r.inst.display}`, `${cal.detail}. The setup score treats this as NO TRADE until the window ends.`, 'warn');
      this.lastCalendar.set(r.inst.symbol, cal.phase);
    }
    const feed = snap.connection.feed.state;
    if (this.lastFeedState && this.lastFeedState !== 'DISCONNECTED' && feed === 'DISCONNECTED') this.deps.notify('Scanner · data feed disconnected', snap.connection.feed.detail || 'Live prices stopped. Prices on screen are not current.', 'warn');
  }

  private requestAnalyses(): void {
    if (this.disposed || !this.visible) return;
    /* Timeframe analyses follow the first scan, so the scan settles which feed this page can use. */
    const s = this.deps.scanState();
    if (!s.lastAt && !s.failed) return;
    const tfs: Timeframe[] = [this.filters.timeframe, 'H4', 'D1'];
    for (const u of this.universe) for (const tf of [...new Set(tfs)]) this.want(u.symbol, tf, false);
    if (this.selected) for (const tf of MTF_TIMEFRAMES) this.want(this.selected, tf, true);
    this.pump();
  }
  private invalidate(symbol: string, tf: Timeframe): void {
    const e = this.cache.get(`${symbol}|${tf}`);
    const retry = e?.failed || e?.value?.status === 'INVALID_DATA' || e?.value?.status === 'STALE' || e?.value?.stale === true;
    const evidence = e?.value?.status === 'AVAILABLE' && (e.value.snapshot || Number.isFinite(e.value.analysedAt));
    if (e && !e.pending && e.failed) this.retryKeys.add(`${symbol}|${tf}`);
    if (e && !e.pending && (retry || !evidence || Math.floor(e.at / (TF_SECONDS[tf] * 1000)) !== Math.floor(this.deps.now() / (TF_SECONDS[tf] * 1000)))) e.at = 0;
  }
  private want(symbol: string, tf: Timeframe, front: boolean): void {
    if (!this.deps.canAnalyze(symbol, tf)) return;
    const key = `${symbol}|${tf}`;
    const e = this.cache.get(key);
    const now = this.deps.now();
    const retry = e?.failed || e?.value?.status === 'INVALID_DATA' || e?.value?.status === 'STALE' || e?.value?.stale === true;
    if (e && (e.pending || (now - e.at < (retry ? FAILED_TTL_MS : ANALYSIS_TTL_MS[tf]) && (retry || Math.floor(e.at / (TF_SECONDS[tf] * 1000)) === Math.floor(now / (TF_SECONDS[tf] * 1000)))))) return;
    if (this.queue.some(q => q.symbol === symbol && q.tf === tf)) return;
    if (front) this.queue.unshift({ symbol, tf }); else this.queue.push({ symbol, tf });
  }
  private pump(): void {
    while (!this.disposed && this.inFlight < this.maxInFlight && this.queue.length) {
      const job = this.queue.shift() as { symbol: string; tf: Timeframe };
      const key = `${job.symbol}|${job.tf}`;
      const prev = this.cache.get(key);
      this.cache.set(key, { at: prev?.at ?? 0, value: prev?.value ?? null, pending: true, failed: false });
      this.inFlight++;
      const retry = this.retryKeys.delete(key);
      let deadline: unknown = null;
      const timedOut = new Promise<never>((_, reject) => {
        deadline = this.deps.setTimeout(() => reject(new Error('No answer within ' + Math.round(ANALYSIS_DEADLINE_MS / 1000) + ' s; the read was abandoned and is retried on the next scan.')), ANALYSIS_DEADLINE_MS);
      });
      Promise.race([Promise.resolve().then(() => this.deps.analyze(job.symbol, job.tf, retry ? { retry: true } : undefined)), timedOut]).then(
        (value) => {
          const ok = !!value && typeof value === 'object' && value.symbol === job.symbol && value.timeframe === job.tf;
          const failed = !ok || value.status === 'UNAVAILABLE' || value.status === 'INVALID_DATA';
          this.cache.set(key, { at: this.deps.now(), value: ok ? value : null, pending: false, failed });
          if (failed) this.logFailure(job.symbol, job.tf, ok ? String(value.detail || value.status) : 'The analysis answered for a different market or timeframe; it was discarded.', ok && value.status === 'INVALID_DATA' ? 'INVALID_DATA' : null);
        },
        (e: unknown) => {
          const detail = String((e as Error)?.message || e || 'Candle history could not be read.').slice(0, 200);
          this.cache.set(key, { at: this.deps.now(), value: { status: 'UNAVAILABLE', symbol: job.symbol, timeframe: job.tf, detail: 'Candle history could not be read: ' + detail }, pending: false, failed: true });
          this.logFailure(job.symbol, job.tf, detail, null);
        }
      ).finally(() => { this.deps.clearTimeout(deadline); this.inFlight--; if (!this.disposed) { this.refresh(); this.pump(); } });
    }
  }

  /** One failed read: timestamp, market, timeframe, a code and this app's own message (no secret can appear). */
  private logFailure(symbol: string, timeframe: Timeframe, detail: string, code: string | null): void {
    const text = String(detail || '').slice(0, 200);
    this.failures = [...this.failures, { at: this.deps.now(), symbol, timeframe, code: code || failureCode(text), detail: text }].slice(-FAILURE_LOG_MAX);
  }

  private schedule(): void {
    this.clearTimer();
    if (this.disposed || !this.visible || !this.automation.autoScan) { this.nextAt = null; return; }
    const last = this.deps.scanState().lastAt;
    const due = Math.max(this.deps.now() + 1000, (last || this.deps.now()) + this.intervalSec * 1000);
    this.nextAt = due;
    this.timer = this.deps.setTimeout(() => {
      this.timer = null;
      if (this.disposed || !this.visible || !this.automation.autoScan) return;
      void Promise.resolve(this.deps.scanNow(false)).catch(() => undefined).finally(() => { this.requestAnalyses(); this.schedule(); this.refresh(); });
    }, Math.max(1000, due - this.deps.now()));
  }
  private clearTimer(): void { if (this.timer !== null) { this.deps.clearTimeout(this.timer); this.timer = null; } }

  private readSettings(): ScannerSettings {
    let raw: Record<string, unknown> = {};
    try { const t = this.deps.storage?.getItem(SETTINGS_KEY); raw = t ? JSON.parse(t) as Record<string, unknown> : {}; } catch { raw = {}; }
    const a = raw.automation && typeof raw.automation === 'object' ? raw.automation as Record<string, unknown> : {};
    const flag = (k: keyof Automation) => (typeof a[k] === 'boolean' ? a[k] as boolean : DEFAULT_AUTOMATION[k]);
    const sec = typeof raw.intervalSec === 'number' && SCAN_INTERVALS_SEC.includes(raw.intervalSec) ? raw.intervalSec : SCAN_INTERVALS_SEC[0] as number;
    return {
      automation: { autoScan: flag('autoScan'), autoDetect: flag('autoDetect'), notifications: flag('notifications'), history: flag('history'), marketAlerts: flag('marketAlerts') },
      intervalSec: sec,
      filters: sanitizeFilters(raw.filters, this.universe.map(u => u.symbol))
    };
  }
  private writeSettings(): void {
    try { this.deps.storage?.setItem(SETTINGS_KEY, JSON.stringify({ automation: this.automation, intervalSec: this.intervalSec, filters: this.filters })); } catch { /* storage full or blocked: settings stay for this session */ }
  }
}

/** Score of one market for another page (Signal Analyzer, Sniper) from the analyses it already has. */
export function scoreFromAnalyses(input: Parameters<typeof setupScore>[0]): SetupScore { return setupScore(input); }

export { TF_SECONDS };
