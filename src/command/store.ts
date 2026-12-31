/*
 * Market Command Centre — controller and external store.
 *
 * Holds the Command Centre state outside React (React reads it through
 * useSyncExternalStore). All market data comes in through CommandDeps,
 * supplied by src/main.js from the existing pipeline:
 *
 *   providers → price stream / candle history → analyzer (buildAnalysis)
 *             → engine scan (state.mktScan) → Market Scanner → Command Centre
 *
 * The store never opens a feed of its own and computes no signal: it asks the
 * shared, de-duplicated analysis function for timeframe readings, reads the
 * engine's scan and derives the documented figures in model.ts.
 *
 * Analysis only: there is no order, position or ticket path in this module.
 */
import type {
  BrokerFacts, CalendarFacts, ChartBar, EngineReading, EngineTf, FeedStatus, HealthItem, LiveQuote, NewsFacts, ProbeResult, RawCandle, ScanFacts, TfAnalysis, WatchInstrument, ChartTf
} from './types.ts';
import { CHART_TIMEFRAMES, CORE_TIMEFRAMES, MATRIX_TIMEFRAMES, TF_SEC } from './types.ts';
import { buildWatchlist, currenciesOfDisplay, MATRIX_SYMBOLS, type CatalogueEntry } from './universe.ts';
import {
  briefing, buildRow, DEFAULT_WATCH_FILTERS, opportunities, overview, riskAssessment, eventProximity,
  type Briefing, type OpportunityResult, type Overview, type RiskAssessment, type SignalCellLike, type WatchFilters, type WatchRow
} from './model.ts';
import { sessionStates, type SessionState } from './sessions.ts';
import { buildHealth, EMPTY_PROBE, recordProbe, type ProbeRecord, type AnalysisFacts } from './health.ts';
import { barsFromCandles, weeklyFromDaily, withAtr } from './indicators.ts';
import { validReading } from '../scanner/model.ts';
import { apiHealthy, executionStatus, manifestHealthy, platformHealthy, type ExecutionEvidence, type MarketAnalysisEvidence } from './executionstatus.ts';

export const SETTINGS_KEY = 'shelricktech-command-centre-v1';
export const CYCLE_MS = 60_000;
/** The first cycle waits this long after the Command Centre is shown, so passing through the page opens nothing. */
export const START_DELAY_MS = 2_000;
export const FAILED_TTL_MS = 90_000;
const MAX_IN_FLIGHT = 2;
const ANALYSIS_CAP_MS = 15 * 60_000;
/** Upper bound on one timeframe analysis. The browser's Deriv read (8 s connect + 8 s request) and the cloud
 *  fallback (22 s) end on their own; this stops a promise that never settles from holding one of the two
 *  analysis slots for good, which would freeze every later analysis on the page. */
export const ANALYSIS_DEADLINE_MS = 45_000;
/** An AVAILABLE analysis whose next candle closed this long ago without a successful re-read is shown as STALE:
 *  the cycle (60 s) normally refreshes it well within this window. */
export const STALE_GRACE_MS = 2 * 60_000;

export interface CommandDeps {
  readonly instruments: readonly CatalogueEntry[];
  readonly quote: (symbol: string) => LiveQuote;
  /** The engine reading for a market (already passed through currentFallbackReading), or null. */
  readonly reading: (symbol: string) => EngineReading | null;
  /** The Market Scanner's Signal cell for a market (the engine's own state, worded as the app words it). */
  readonly signalCell: (symbol: string) => SignalCellLike | null;
  readonly scanState: () => ScanFacts;
  readonly scanNow: (force: boolean) => Promise<unknown> | void;
  /** Whether this surface has a candle provider for the market — for one timeframe when `tf` is given, for at
   *  least one timeframe otherwise (stock indices on the web have Yahoo DAILY candles only, so D1 and W1). */
  readonly canAnalyze: (symbol: string, tf?: ChartTf) => boolean;
  /** Shared, de-duplicated timeframe analysis (historyCandles + analyzeTimeframe + buildAnalysis).
   *  `retry` asks for a new read even when the shared cache still holds a recent failure (REFRESH). */
  readonly analyze: (symbol: string, tf: EngineTf, options?: { readonly retry?: boolean }) => Promise<TfAnalysis>;
  /** Verified daily candles (used to build finished weekly bars for the W1 chart). */
  readonly dailyCandles: (symbol: string) => Promise<{ readonly candles: readonly RawCandle[]; readonly source: string }>;
  readonly lease: (raw: EngineReading) => { readonly expiresAt: number | null };
  /** Setup score published by the Market Scanner, when it has one. */
  readonly setupScore: (symbol: string) => number | null;
  readonly calendar: () => CalendarFacts;
  readonly loadCalendar: () => Promise<unknown> | void;
  readonly news: () => NewsFacts;
  readonly loadNews: () => Promise<unknown> | void;
  /** Markets a headline concerns (src/newsimpact.js headlineConcerns), as app symbols. */
  readonly headlineMarkets: (title: string) => readonly string[];
  readonly feed: () => FeedStatus;
  readonly broker: () => BrokerFacts;
  readonly probe: (path: string, options?: { method?: string; body?: unknown }) => Promise<ProbeResult>;
  readonly operatingStop?: () => Promise<{ ok: boolean; code?: string; detail?: string }>;
  readonly hosted: () => boolean;
  readonly buildId: () => string | null;
  readonly expectedRuntime?: () => string;
  readonly pinned: (symbol: string) => boolean;
  readonly togglePin: (symbol: string) => void;
  readonly openSignalAnalyzer: (symbol: string) => void;
  readonly storage: Storage | null;
  readonly now: () => number;
  readonly setTimeout: (fn: () => void, ms: number) => unknown;
  readonly clearTimeout: (id: unknown) => void;
}

interface CacheEntry { at: number; expires: number; value: TfAnalysis | null; pending: boolean; failed: boolean }

export interface ChartIndicators {
  readonly ema9: boolean; readonly ema21: boolean;
  readonly ema20: boolean; readonly ema50: boolean; readonly ema200: boolean; readonly bb: boolean;
  readonly levels: boolean; readonly trendline: boolean; readonly signal: boolean;
  readonly rsi: boolean; readonly macd: boolean; readonly atr: boolean; readonly volume: boolean;
}
export const DEFAULT_INDICATORS: ChartIndicators = { ema9: true, ema21: true, ema20: true, ema50: true, ema200: true, bb: false, levels: true, trendline: true, signal: true, rsi: true, macd: true, atr: false, volume: true };

export interface ChartState {
  readonly symbol: string;
  readonly tf: ChartTf;
  readonly state: 'idle' | 'loading' | 'ready' | 'failed' | 'unsupported';
  readonly analysis: TfAnalysis | null;
  readonly bars: readonly ChartBar[];
  readonly source: string;
  readonly detail: string;
}

export interface CommandSnapshot {
  readonly version: number;
  readonly now: number;
  readonly watch: readonly WatchInstrument[];
  readonly rows: readonly WatchRow[];
  readonly filters: WatchFilters;
  readonly overview: Overview;
  readonly prevOverview: Overview | null;
  readonly opps: OpportunityResult;
  readonly risk: RiskAssessment;
  readonly brief: Briefing;
  readonly sessions: readonly SessionState[];
  readonly calendar: CalendarFacts;
  readonly news: NewsFacts;
  readonly newsWanted: boolean;
  readonly health: readonly HealthItem[];
  readonly execution: ExecutionEvidence;
  readonly feed: FeedStatus;
  readonly broker: BrokerFacts;
  readonly scan: ScanFacts;
  readonly chart: ChartState;
  readonly indicators: ChartIndicators;
  readonly matrixSymbols: readonly string[];
  readonly matrixFocus: string | null;
  readonly analysesPending: number;
  readonly nextCycleAt: number | null;
  readonly lastCycleAt: number | null;
  readonly visible: boolean;
  readonly hosted: boolean;
}

/** Cache lifetime of a timeframe analysis: until the next candle of that timeframe closes (+20 s), at least 30 s, at most 15 min. */
export function analysisExpiry(tf: EngineTf, now: number): number {
  const sec = TF_SEC[tf] * 1000;
  const nextClose = Math.floor(now / sec) * sec + sec + 20_000;
  return Math.min(now + ANALYSIS_CAP_MS, Math.max(now + 30_000, nextClose));
}

export class CommandStore {
  private readonly deps: CommandDeps;
  private readonly watch: WatchInstrument[];
  private readonly listeners = new Set<() => void>();
  private readonly cache = new Map<string, CacheEntry>();
  private readonly weekly = new Map<string, { at: number; bars: ChartBar[]; source: string; failed: boolean; pending: boolean; detail: string }>();
  private readonly queue: { symbol: string; tf: EngineTf }[] = [];
  private inFlight = 0;
  /** Keys whose last read failed when REFRESH was pressed: their next read bypasses the shared failure cache. */
  private readonly retryKeys = new Set<string>();
  private filters: WatchFilters;
  private chartSymbol: string;
  private chartTf: ChartTf;
  private indicators: ChartIndicators;
  private matrixFocus: string | null = null;
  private visible = false;
  private disposed = false;
  private started = false;
  private cycleTimer: unknown = null;
  private integrityTimer: unknown = null;
  private nextCycleAt: number | null = null;
  private lastCycleAt: number | null = null;
  private api: ProbeRecord = EMPTY_PROBE;
  private platform: ProbeRecord = EMPTY_PROBE;
  private manifest: ProbeRecord = EMPTY_PROBE;
  private sniper: ProbeRecord = EMPTY_PROBE;
  private operating: ProbeRecord = EMPTY_PROBE;
  private marketProviders: ProbeRecord = EMPTY_PROBE;
  private marketInstruments: ProbeRecord = EMPTY_PROBE;
  private operatingPending: Promise<ProbeResult> | null = null;
  private diagnosticsPending = false;
  private sniperPending = false;
  private lastDeploymentVerification: number | null = null;
  private analysisFacts: MarketAnalysisEvidence = { lastOkAt: null, ok: 0, failed: 0, lastError: '', source: '', lastDataAt: null, lastDataSource: '', lastDataStale: false, lastFreshAt: null, lastFreshSource: '', lastEngineError: '', engineErrors: 0, lastFailureAt: null, lastFailureKind: '' };
  private frontendErrors: string[] = [];
  private prevOverview: Overview | null = null;
  private cycleOverview: Overview | null = null;
  private briefAt: number | null = null;
  private snapshot: CommandSnapshot;
  private version = 0;
  private lastScanSeen = -1;
  private newsWanted = false;

  constructor(deps: CommandDeps) {
    this.deps = deps;
    this.watch = buildWatchlist(deps.instruments);
    const saved = this.readSettings();
    this.filters = saved.filters;
    this.chartSymbol = saved.symbol;
    this.chartTf = saved.tf;
    this.indicators = saved.indicators;
    this.snapshot = this.build();
  }

  /* ------------------------------------------------ external store API */
  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getSnapshot = (): CommandSnapshot => this.snapshot;
  operatingStatus = (): Promise<ProbeResult> => { if (this.operatingPending) return this.operatingPending; const flight = this.runProbe('/api/operating-mode/status'); this.operatingPending = flight; void flight.then(r => { if (!this.disposed) { this.operating = recordProbe(this.operating, r, this.deps.now(), v => v.ok && !!v.body && typeof v.body === 'object' && (v.body as { schema?: unknown }).schema === 'aurum-operating-mode-v1'); this.refresh(); } if (this.operatingPending === flight) this.operatingPending = null; }, () => { if (this.operatingPending === flight) this.operatingPending = null; }); return flight; };
  configureOperating = (main: boolean, revision: number): Promise<ProbeResult> => this.runProbe('/api/operating-mode', { method: 'POST', body: { revision, configuration: { main } } });
  rebindOperating = (confirmed: boolean, accountKey?: string): Promise<ProbeResult> => this.runProbe('/api/operating-mode/rebind', { method: 'POST', body: { confirmed: confirmed === true, ...(accountKey ? { accountKey } : {}) } });
  stopOperating = (): Promise<{ ok: boolean; code?: string; detail?: string }> => this.deps.operatingStop ? this.deps.operatingStop() : Promise.resolve({ ok: false, code: 'OPERATING_STOP_UNAVAILABLE' });

  refresh(): void {
    if (this.disposed) return;
    const scanAt = this.deps.scanState().lastAt;
    if (scanAt !== this.lastScanSeen) { this.lastScanSeen = scanAt; if (scanAt && this.started) this.requestAnalyses(); }
    this.snapshot = this.build();
    this.listeners.forEach(fn => { try { fn(); } catch { /* a listener never breaks the store */ } });
  }

  /* ------------------------------------------------ lifecycle */
  start(): void {
    if (this.disposed) return;
    if (this.visible) { this.refresh(); return; }
    this.visible = true;
    this.clearCycle();
    /* Passing through the page opens nothing: the first cycle starts after a short delay, later ones every minute. */
    const delay = this.started ? 0 : START_DELAY_MS;
    this.nextCycleAt = this.deps.now() + delay;
    this.cycleTimer = this.deps.setTimeout(() => { this.cycleTimer = null; this.cycle(); }, delay);
    this.integrityTimer = this.deps.setTimeout(() => this.integrityCycle(), 8_000);
    this.refresh();
  }
  stop(): void {
    this.visible = false;
    this.clearCycle();
    this.clearIntegrity();
    this.nextCycleAt = null;
    this.queue.length = 0;
    this.refresh();
  }
  dispose(): void {
    this.disposed = true;
    this.visible = false;
    this.clearCycle();
    this.clearIntegrity();
    this.listeners.clear();
    this.queue.length = 0;
  }

  /** One analysis cycle: the engine scan (shared, throttled), timeframe analyses, health probes, calendar and news. */
  private cycle(): void {
    if (this.disposed || !this.visible) return;
    this.started = true;
    this.lastCycleAt = this.deps.now();
    this.prevOverview = this.cycleOverview;
    this.cycleOverview = this.snapshot.overview;
    void Promise.resolve().then(() => this.deps.scanNow(false)).catch(() => undefined).finally(() => { this.requestAnalyses(); this.refresh(); });
    this.requestAnalyses();
    void this.probes();
    try { void Promise.resolve(this.deps.loadCalendar()).catch(() => undefined).finally(() => this.refresh()); } catch { /* the calendar reports its own error */ }
    if (this.newsWanted) this.loadNews();
    this.nextCycleAt = this.deps.now() + CYCLE_MS;
    this.cycleTimer = this.deps.setTimeout(() => { this.cycleTimer = null; this.cycle(); }, CYCLE_MS);
    this.refresh();
  }

  private async runProbe(path: string, options?: { method?: string; body?: unknown }): Promise<ProbeResult> {
    try { return await this.deps.probe(path, options); } catch (e) { return { ok: false, status: 0, body: null, ms: 0, error: String((e as Error)?.message || e).slice(0, 120) }; }
  }
  private async diagnostics(): Promise<void> {
    if (this.disposed || this.diagnosticsPending) return;
    this.diagnosticsPending = true;
    const now = () => this.deps.now();
    try {
      await Promise.all([
        this.runProbe('/api/health').then(r => { if (!this.disposed) this.api = recordProbe(this.api, r, now(), v => v.ok && apiHealthy(v.body)); }),
        this.runProbe('/api/platform/status').then(r => { if (!this.disposed) this.platform = recordProbe(this.platform, r, now(), v => v.ok && platformHealthy(v.body, this.deps.expectedRuntime?.(), now())); }),
        this.runProbe('/build.json').then(r => { if (!this.disposed) this.manifest = recordProbe(this.manifest, r, now(), v => v.ok && manifestHealthy(v.body)); }),
        this.runProbe('/api/market/providers').then(r => { if (!this.disposed) this.marketProviders = recordProbe(this.marketProviders, r, now(), v => v.ok && !!v.body && typeof v.body === 'object' && Array.isArray((v.body as { providers?: unknown }).providers)); }),
        this.runProbe('/api/market/instruments').then(r => { if (!this.disposed) this.marketInstruments = recordProbe(this.marketInstruments, r, now(), v => v.ok && !!v.body && typeof v.body === 'object' && Array.isArray((v.body as { instruments?: unknown }).instruments)); })
      ]);
      if (!this.disposed) {
        if (this.evidence().deployment.verification.state === 'VERIFIED') this.lastDeploymentVerification = now();
        this.refresh();
      }
    } finally { this.diagnosticsPending = false; }
  }
  private async probeSniper(): Promise<void> {
    if (this.deps.hosted() || this.disposed || this.sniperPending) return;
    this.sniperPending = true;
    try { const r = await this.runProbe('/api/sniper/signals/status'); if (!this.disposed) { this.sniper = recordProbe(this.sniper, r, this.deps.now()); this.refresh(); } }
    finally { this.sniperPending = false; }
  }
  private probes(): void { void this.diagnostics(); void this.probeSniper(); if (!this.deps.hosted()) void this.operatingStatus(); }
  private integrityCycle(): void {
    this.integrityTimer = null;
    if (this.disposed || !this.visible) return;
    void this.diagnostics();
    this.integrityTimer = this.deps.setTimeout(() => this.integrityCycle(), 10_000);
  }

  /* ------------------------------------------------ user actions */
  setFilters(patch: Partial<WatchFilters>): void { this.filters = { ...this.filters, ...patch }; this.writeSettings(); this.refresh(); }
  resetFilters(): void { this.filters = DEFAULT_WATCH_FILTERS; this.writeSettings(); this.refresh(); }
  selectChart(symbol: string): void {
    if (!this.watch.some(w => w.symbol === symbol)) return;
    this.chartSymbol = symbol;
    this.writeSettings();
    this.wantChart();
    this.refresh();
  }
  setChartTf(tf: ChartTf): void {
    if (!CHART_TIMEFRAMES.includes(tf)) return;
    this.chartTf = tf;
    this.writeSettings();
    this.wantChart();
    this.refresh();
  }
  setIndicators(patch: Partial<ChartIndicators>): void { this.indicators = { ...this.indicators, ...patch }; this.writeSettings(); this.refresh(); }
  focusMatrix(symbol: string | null): void {
    this.matrixFocus = symbol && this.watch.some(w => w.symbol === symbol) ? symbol : null;
    if (this.matrixFocus) { for (const tf of MATRIX_TIMEFRAMES) this.want(this.matrixFocus, tf, true); this.pump(); }
    this.refresh();
  }
  /** Headlines are read once their panel is on screen (and then every cycle, throttled by the page to ten minutes). */
  wantNews(): void { if (this.newsWanted || this.disposed) return; this.newsWanted = true; this.loadNews(); this.refresh(); }
  private loadNews(): void {
    try { void Promise.resolve(this.deps.loadNews()).catch(() => undefined).finally(() => { if (!this.disposed) this.refresh(); }); } catch { /* headlines report their own error */ }
  }
  togglePin(symbol: string): void { this.deps.togglePin(symbol); this.refresh(); }
  openSignalAnalyzer(symbol: string): void { this.deps.openSignalAnalyzer(symbol); }
  /** REFRESH: forced engine scan, fresh analyses of the chart and matrix, new probes. */
  async refreshNow(): Promise<void> {
    if (this.disposed) return;
    for (const [k, e] of this.cache) if (!e.pending) { if (e.failed) this.retryKeys.add(k); this.cache.set(k, { ...e, expires: 0 }); }
    this.weekly.delete(this.chartSymbol);
    this.started = true;
    this.requestAnalyses();
    void this.probes();
    this.refresh();
    try { await this.deps.scanNow(true); } catch { /* the scan's own state reports the failure */ }
    this.requestAnalyses();
    this.refresh();
  }
  reportError(message: string): void {
    this.frontendErrors = [...this.frontendErrors, message.slice(0, 200)].slice(-5);
    this.refresh();
  }

  /** The cached analysis. One that is due for a re-read (its next candle closed more than STALE_GRACE_MS ago)
   *  and has not been re-read successfully is reported as STALE, never as a current reading. */
  analysis(symbol: string, tf: EngineTf): TfAnalysis | null {
    const e = this.cache.get(`${symbol}|${tf}`);
    const v = e?.value ?? null;
    if (!e || !v || v.status !== 'AVAILABLE' || !(e.at > 0)) return v;
    const sec = TF_SEC[tf] * 1000;
    const due = Math.floor(e.at / sec) * sec + sec;
    if (this.deps.now() <= due + STALE_GRACE_MS) return v;
    return { ...v, status: 'STALE', detail: 'Not re-read since the ' + tf + ' candle that closed after this analysis' + (e.pending ? ' (re-read in progress)' : '') + '; shown as stale.' };
  }
  analysisState(symbol: string, tf: EngineTf): 'idle' | 'loading' | 'ready' | 'failed' | 'unsupported' {
    if (!this.deps.canAnalyze(symbol, tf)) return 'unsupported';
    const e = this.cache.get(`${symbol}|${tf}`);
    if (!e) return 'idle';
    if (e.pending && !e.value) return 'loading';
    return e.failed ? 'failed' : 'ready';
  }
  matrixSymbols(): string[] {
    const list = MATRIX_SYMBOLS.filter(s => this.watch.some(w => w.symbol === s));
    if (this.chartSymbol && !list.includes(this.chartSymbol)) list.push(this.chartSymbol);
    return list;
  }

  /* ------------------------------------------------ internals */
  private evidence(rows?: readonly WatchRow[]): ExecutionEvidence {
    const runtime = this.deps.expectedRuntime?.();
    return executionStatus({ now: this.deps.now(), hosted: this.deps.hosted(), ...(runtime ? { expectedRuntime: runtime } : {}), pageBuildId: this.deps.buildId(), api: this.api, platform: this.platform, manifest: this.manifest, database: this.sniper,
      feed: this.deps.feed(), quotes: rows ? rows.map(r => r.quote) : this.watch.flatMap(w => w.symbol ? [this.deps.quote(w.symbol)] : []), analyses: this.analysisFacts,
      scan: this.deps.scanState(), broker: this.deps.broker(), frontendErrors: this.frontendErrors, lastDeploymentVerification: this.lastDeploymentVerification });
  }
  private build(): CommandSnapshot {
    const now = this.deps.now();
    const cal = this.deps.calendar();
    const rows = this.watch.map(inst => {
      const sym = inst.symbol;
      if (!sym) {
        return buildRow({ inst, quote: { price: null, bid: null, ask: null, at: 0 }, tfs: {}, reading: null, cell: null, favourite: false, loading: false, now });
      }
      const tfs: Partial<Record<EngineTf, TfAnalysis | null>> = {};
      for (const tf of MATRIX_TIMEFRAMES) tfs[tf] = this.analysis(sym, tf);
      const loading = this.visible && CORE_TIMEFRAMES.some(tf => { if (!this.deps.canAnalyze(sym, tf)) return false; const e = this.cache.get(`${sym}|${tf}`); return !e || (e.pending && !e.value); });
      const raw = this.deps.reading(sym);
      return buildRow({ inst, supported: this.deps.canAnalyze(sym), quote: this.deps.quote(sym), tfs, reading: validReading(raw, sym), cell: raw ? this.deps.signalCell(sym) : null, favourite: this.deps.pinned(sym), loading, now });
    });
    const asideFor = (sym: string): boolean => {
      const inst = this.watch.find(w => w.symbol === sym);
      if (!inst || !cal.entries) return false;
      const ccys = currenciesOfDisplay(inst);
      const ev = eventProximity({ ...cal, entries: cal.entries.filter(e => ccys.includes(String(e.country).toUpperCase())) }, now);
      return ev.state === 'aside';
    };
    const opps = opportunities(rows.filter(r => r.inst.symbol).map(row => {
      const raw = this.deps.reading(row.inst.symbol as string);
      return { row, expiresAt: raw ? this.deps.lease(raw).expiresAt : null, setupScore: this.deps.setupScore(row.inst.symbol as string), newsAside: asideFor(row.inst.symbol as string) };
    }), now);
    const feed = this.deps.feed();
    const tickFresh = feed.lastTickAt > 0 && now - feed.lastTickAt <= 60_000;
    const feedState = feed.status === 'live' && tickFresh ? 'CONNECTED' : feed.status === 'idle' ? 'CHECKING' : ['live', 'connecting', 'reconnecting', 'stale'].includes(feed.status) ? 'DEGRADED' : 'DISCONNECTED';
    const ov = overview(rows, opps.list.length, opps.directional, feedState);
    const sessions = sessionStates(now);
    const risk = riskAssessment(rows, cal, sessions, now);
    const brief = briefing(rows, opps, risk, cal, sessions, now);
    const h1Count = rows.filter(r => r.tfs.H1 && (r.tfs.H1.status === 'AVAILABLE' || r.tfs.H1.status === 'STALE')).length;
    if (this.started && h1Count > 0) this.briefAt = now;
    const scan = this.deps.scanState();
    const broker = this.deps.broker();
    const hosted = this.deps.hosted();
    const facts: AnalysisFacts = { ...this.analysisFacts };
    const health = buildHealth({
      now, hosted, buildId: this.deps.buildId(), frontendErrors: this.frontendErrors, api: this.api, sniper: this.sniper, feed,
      analyses: facts, scan, broker, brief: { at: this.briefAt, h1: h1Count }, operating: this.operating,
      marketProviders: this.marketProviders.last?.body, marketInstruments: this.marketInstruments.last?.body
    });
    return {
      version: ++this.version, now, watch: this.watch, rows, filters: this.filters, overview: ov, prevOverview: this.prevOverview,
      opps, risk, brief, sessions, calendar: cal, news: this.deps.news(), newsWanted: this.newsWanted, health, execution: this.evidence(rows), feed, broker, scan,
      chart: this.chartState(), indicators: this.indicators, matrixSymbols: this.matrixSymbols(), matrixFocus: this.matrixFocus,
      analysesPending: this.inFlight + this.queue.length, nextCycleAt: this.visible ? this.nextCycleAt : null, lastCycleAt: this.lastCycleAt,
      visible: this.visible, hosted
    };
  }

  private chartState(): ChartState {
    const symbol = this.chartSymbol, tf = this.chartTf;
    if (!this.deps.canAnalyze(symbol, tf === 'W1' ? 'D1' : tf)) {
      const detail = this.deps.canAnalyze(symbol)
        ? 'No ' + tf + ' candles for this market on this surface: only daily candles (D1, and W1 built from them) come from its free public source.'
        : 'No candle provider for this market on this surface.';
      return { symbol, tf, state: 'unsupported', analysis: null, bars: [], source: '', detail };
    }
    if (tf === 'W1') {
      const w = this.weekly.get(symbol);
      if (!w) return { symbol, tf, state: this.visible ? 'loading' : 'idle', analysis: this.analysis(symbol, 'D1'), bars: [], source: '', detail: '' };
      if (w.pending && !w.bars.length) return { symbol, tf, state: 'loading', analysis: this.analysis(symbol, 'D1'), bars: [], source: '', detail: '' };
      return { symbol, tf, state: w.failed ? 'failed' : 'ready', analysis: this.analysis(symbol, 'D1'), bars: w.bars, source: w.source, detail: w.detail };
    }
    const e = this.cache.get(`${symbol}|${tf}`);
    if (!e) return { symbol, tf, state: this.visible ? 'loading' : 'idle', analysis: null, bars: [], source: '', detail: '' };
    if (e.pending && !e.value) return { symbol, tf, state: 'loading', analysis: null, bars: [], source: '', detail: '' };
    const a = this.analysis(symbol, tf); /* STALE once overdue, as everywhere else */
    const bars = a && Array.isArray(a.chart) ? withAtr(a.chart as readonly ChartBar[]) : [];
    return { symbol, tf, state: e.failed ? 'failed' : 'ready', analysis: a, bars, source: a?.source ?? '', detail: a?.detail ?? '' };
  }

  private wantChart(): void {
    if (!this.visible || !this.started) return;
    const s = this.chartSymbol;
    if (this.chartTf === 'W1') this.loadWeekly(s);
    else this.want(s, this.chartTf, true);
    for (const tf of MATRIX_TIMEFRAMES) this.want(s, tf, false);
    this.pump();
  }

  private loadWeekly(symbol: string): void {
    const w = this.weekly.get(symbol);
    const now = this.deps.now();
    if (w && (w.pending || now - w.at < (w.failed ? FAILED_TTL_MS : ANALYSIS_CAP_MS))) return;
    if (!this.deps.canAnalyze(symbol, 'D1')) return;
    this.weekly.set(symbol, { at: w?.at ?? 0, bars: w?.bars ?? [], source: w?.source ?? '', failed: false, pending: true, detail: '' });
    Promise.resolve().then(() => this.deps.dailyCandles(symbol)).then(res => {
      const weeks = weeklyFromDaily(res.candles, Math.floor(this.deps.now() / 1000));
      const bars = barsFromCandles(weeks);
      this.weekly.set(symbol, { at: this.deps.now(), bars, source: res.source + ' · weekly bars built from D1 candles', failed: bars.length < 2, pending: false,
        detail: bars.length < 2 ? 'Not enough finished weeks in the daily history.' : bars.length + ' finished weeks' });
    }, (e: unknown) => {
      this.weekly.set(symbol, { at: this.deps.now(), bars: [], source: '', failed: true, pending: false, detail: 'Daily candle history could not be read (' + String((e as Error)?.message || e).slice(0, 100) + ').' });
    }).finally(() => { if (!this.disposed) this.refresh(); });
  }

  private requestAnalyses(): void {
    if (this.disposed || !this.visible || !this.started) return;
    /* Timeframe analyses follow the first scan, so the scan settles which feed this page can use. */
    const s = this.deps.scanState();
    if (!s.lastAt && !s.failed) return;
    if (this.chartTf === 'W1') this.loadWeekly(this.chartSymbol); else this.want(this.chartSymbol, this.chartTf, true); /* the visible, selected chart goes first */
    for (const sym of this.matrixSymbols()) for (const tf of MATRIX_TIMEFRAMES) this.want(sym, tf, false);
    for (const tf of CORE_TIMEFRAMES) for (const w of this.watch) if (w.symbol) this.want(w.symbol, tf, false);
    if (this.matrixFocus) for (const tf of MATRIX_TIMEFRAMES) this.want(this.matrixFocus, tf, true);
    this.pump();
  }
  private want(symbol: string, tf: EngineTf, front: boolean): void {
    if (!this.deps.canAnalyze(symbol, tf)) return;
    const key = `${symbol}|${tf}`;
    const e = this.cache.get(key);
    if (e && (e.pending || this.deps.now() < e.expires)) return;
    const i = this.queue.findIndex(q => q.symbol === symbol && q.tf === tf);
    if (i >= 0) { if (!front) return; this.queue.splice(i, 1); }
    if (front) this.queue.unshift({ symbol, tf }); else this.queue.push({ symbol, tf });
  }
  private pump(): void {
    while (!this.disposed && this.visible && this.inFlight < MAX_IN_FLIGHT && this.queue.length) {
      const job = this.queue.shift() as { symbol: string; tf: EngineTf };
      const key = `${job.symbol}|${job.tf}`;
      const prev = this.cache.get(key);
      this.cache.set(key, { at: prev?.at ?? 0, expires: prev?.expires ?? 0, value: prev?.value ?? null, pending: true, failed: prev?.failed ?? false });
      this.inFlight++;
      const retry = this.retryKeys.delete(key);
      let deadline: unknown = null;
      const timedOut = new Promise<never>((_, reject) => {
        deadline = this.deps.setTimeout(() => reject(new Error('No answer within ' + Math.round(ANALYSIS_DEADLINE_MS / 1000) + ' s; the read was abandoned and is retried next cycle.')), ANALYSIS_DEADLINE_MS);
      });
      Promise.race([Promise.resolve().then(() => this.deps.analyze(job.symbol, job.tf, retry ? { retry: true } : undefined)), timedOut]).then(
        (value) => {
          const now = this.deps.now();
          const ok = !!value && typeof value === 'object' && value.symbol === job.symbol && value.timeframe === job.tf;
          const failed = !ok || value.status === 'UNAVAILABLE';
          const engineError = ok && (value as TfAnalysis & { engine?: string }).engine === 'ERROR' && !/insufficient data|not enough closed candles|invalid candle integrity|no candles|no closed candle/i.test(String(value.detail || ''));
          this.cache.set(key, { at: now, expires: failed ? now + FAILED_TTL_MS : analysisExpiry(job.tf, now), value: ok ? value : null, pending: false, failed });
          if (failed) {
            this.analysisFacts.failed++; this.analysisFacts.lastError = job.symbol + ' ' + job.tf + ': ' + String((ok && value.detail) || 'no analysis').slice(0, 140);
            this.analysisFacts.lastFailureAt = now; this.analysisFacts.lastFailureKind = engineError ? 'ENGINE' : 'UPSTREAM';
            if (engineError) { this.analysisFacts.engineErrors = (this.analysisFacts.engineErrors ?? 0) + 1; this.analysisFacts.lastEngineError = this.analysisFacts.lastError; }
          } else {
            this.analysisFacts.ok++; this.analysisFacts.lastOkAt = now; this.analysisFacts.source = String(value.source || '').slice(0, 80);
            this.analysisFacts.lastEngineError = ''; this.analysisFacts.engineErrors = 0; this.analysisFacts.lastFailureAt = null; this.analysisFacts.lastFailureKind = '';
            const candleAt = Array.isArray(value.chart) && value.chart.length ? value.chart[value.chart.length - 1]?.t : null;
            if (candleAt !== null && candleAt !== undefined && Number.isFinite(candleAt) && candleAt > 0 && candleAt <= now) {
              this.analysisFacts.lastDataAt = now; this.analysisFacts.lastDataSource = this.analysisFacts.source; this.analysisFacts.lastDataStale = value.status === 'STALE';
              if (value.status === 'AVAILABLE') { this.analysisFacts.lastFreshAt = now; this.analysisFacts.lastFreshSource = this.analysisFacts.source; }
            }
          }
        },
        (e: unknown) => {
          const now = this.deps.now();
          this.cache.set(key, { at: now, expires: now + FAILED_TTL_MS, value: { status: 'UNAVAILABLE', symbol: job.symbol, timeframe: job.tf, detail: 'Candle history could not be read.' }, pending: false, failed: true });
          this.analysisFacts.failed++; this.analysisFacts.lastError = job.symbol + ' ' + job.tf + ': ' + String((e as Error)?.message || e).slice(0, 140);
          this.analysisFacts.lastFailureAt = now; this.analysisFacts.lastFailureKind = 'UPSTREAM';
        }
      ).finally(() => { this.deps.clearTimeout(deadline); this.inFlight--; if (!this.disposed) { this.refresh(); this.pump(); } });
    }
  }
  private clearCycle(): void { if (this.cycleTimer !== null) { this.deps.clearTimeout(this.cycleTimer); this.cycleTimer = null; } }
  private clearIntegrity(): void { if (this.integrityTimer !== null) { this.deps.clearTimeout(this.integrityTimer); this.integrityTimer = null; } }

  private readSettings(): { filters: WatchFilters; symbol: string; tf: ChartTf; indicators: ChartIndicators } {
    let raw: Record<string, unknown> = {};
    try { const t = this.deps.storage?.getItem(SETTINGS_KEY); raw = t ? JSON.parse(t) as Record<string, unknown> : {}; } catch { raw = {}; }
    const f = raw.filters && typeof raw.filters === 'object' ? raw.filters as Record<string, unknown> : {};
    const pick = <T extends string>(v: unknown, allowed: readonly T[], d: T): T => (typeof v === 'string' && (allowed as readonly string[]).includes(v) ? v as T : d);
    const filters: WatchFilters = {
      query: '',
      category: pick(f.category, ['ALL', 'FAVOURITES', 'Forex', 'Metals', 'Indices', 'Commodities', 'Crypto'] as const, 'ALL'),
      trend: pick(f.trend, ['ALL', 'BULLISH', 'BEARISH', 'SIDEWAYS', 'UNKNOWN'] as const, 'ALL'),
      vol: pick(f.vol, ['ALL', 'HIGH', 'MODERATE', 'LOW', 'UNKNOWN'] as const, 'ALL'),
      sort: pick(f.sort, ['default', 'change', 'volatility', 'symbol'] as const, 'default'),
      dir: pick(f.dir, ['asc', 'desc'] as const, 'desc')
    };
    const symbols = this.watch.map(w => w.symbol).filter((s): s is string => !!s);
    const symbol = typeof raw.symbol === 'string' && symbols.includes(raw.symbol) ? raw.symbol : (symbols.includes('XAU/USD') ? 'XAU/USD' : symbols[0] ?? 'XAU/USD');
    const tf = pick(raw.tf, CHART_TIMEFRAMES, 'H1');
    const ind = raw.indicators && typeof raw.indicators === 'object' ? raw.indicators as Record<string, unknown> : {};
    const indicators = Object.fromEntries(Object.entries(DEFAULT_INDICATORS).map(([k, v]) => [k, typeof ind[k] === 'boolean' ? ind[k] : v])) as unknown as ChartIndicators;
    return { filters, symbol, tf, indicators };
  }
  private writeSettings(): void {
    try { this.deps.storage?.setItem(SETTINGS_KEY, JSON.stringify({ filters: { ...this.filters, query: '' }, symbol: this.chartSymbol, tf: this.chartTf, indicators: this.indicators })); } catch { /* storage blocked: settings stay for this session */ }
  }
}
