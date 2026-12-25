/*
 * IntelStore — orchestration of the AI Market Intelligence centre.
 *
 * Data flow (one source of truth per concern, no duplicated engine):
 *   candles ............ deps.candles → the app's history path (historyCandles)
 *   MTF / structure .... src/strategy loadMatrixSeries + analyze (Strategy Builder engine & settings)
 *   indicators ......... src/chartdesk/indicators.ts (technical.ts)
 *   core readings ...... deps.coreReading → sharedAnalysis (Command Centre / Scanner cache)
 *   calendar / news .... /api/news/intel/* (News & Economic Intelligence service)
 *   prices ............. deps.quote → the page's price stream
 *   watchlist .......... deps.pinned / deps.togglePin → the existing Watchlist
 * Nothing here can place, modify or close an order.
 */
import { asCalendar, asFeed } from '../news/store.ts';
import type { CalendarPayload, FeedPayload } from '../news/types.ts';
import { llmEngines } from '../command/health.ts';
import { dominantSession, sessionStates } from '../command/sessions.ts';
import { analyze } from '../strategy/engine.ts';
import { loadMatrixSeries, matrixConfig } from '../strategy/matrix.ts';
import type { RawCache } from '../strategy/store.ts';
import type { Series, Tf } from '../strategy/types.ts';
import { TFS } from '../strategy/types.ts';
import { compare, type Comparison } from './compare.ts';
import { ask, type Answer } from './assistant.ts';
import { buildFundamentals, type Fundamentals } from './fundamentals.ts';
import { EMPTY_OP, buildIntelHealth, recordOp, type OpStat } from './health.ts';
import { HISTORY_KEY, appendRecord, readHistory, recordOf, shouldRecord, type HistoryRecord } from './history.ts';
import { CORE_TFS, breadth, quoteState, type CoreMap, type CoreReading, type CoreTf, type QuoteState } from './overview.ts';
import { buildBrief } from './reason.ts';
import { REPORTS_KEY, instrumentReport, marketReport, readReports, reportMarkdown, type Report, type ReportKind, type Workup } from './reports.ts';
import { crossCheck, validateBrief } from './schema.ts';
import { SETTINGS_KEY, changeSettings, readSettings, type ChangeEntry, type IntelSettings } from './settings.ts';
import { technicalAll } from './technical.ts';
import type { AssetClass, HealthItem, IntelInstrument, Section } from './types.ts';
import { INTEL_ENGINE_VERSION } from './types.ts';
import { addable, buildUniverse, type CatalogueItem } from './universe.ts';
import {
  EMPTY_BACKEND, idle, loading, interpret, obj, str, parseBuildIdentity,
  type BackendSnap, type JsonObj, type Loadable
} from './backend.ts';

export interface IntelDeps {
  readonly catalogue: readonly CatalogueItem[];
  candles(symbol: string, granularity: number, count: number): Promise<unknown>;
  coreReading(symbol: string, tf: CoreTf): Promise<CoreReading>;
  canAnalyze(symbol: string): boolean;
  quote(symbol: string): { price: number | null; at: number };
  feed(): { status: string; lastTickAt: number };
  request(path: string, signal?: AbortSignal): Promise<Response>;
  pinned(): readonly string[];
  togglePin(symbol: string): void;
  readonly storage: Storage | null;
  hosted(): boolean;
  now(): number;
  hidden(): boolean;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
  download(name: string, mime: string, text: string): void;
  notify?: ((title: string, body: string) => void) | undefined;
  nav(target: 'news' | 'gold' | 'watch' | 'tv' | 'signals', symbol?: string): void;
}

export interface FullWorkup extends Workup { readonly series: Readonly<Record<Tf, Series>>; readonly sources: Readonly<Record<Tf, string | null>>; readonly feedNote: string | null; readonly quoteState: QuoteState }
export interface RunState { readonly loading: boolean; readonly error: string | null; readonly validation: readonly string[]; readonly startedAt: number | null }

export interface IntelSnap {
  readonly v: number;
  readonly section: Section;
  readonly settings: IntelSettings;
  readonly log: readonly ChangeEntry[];
  readonly universe: readonly IntelInstrument[];
  readonly addable: readonly { symbol: string; label: string }[];
  readonly selected: string;
  readonly current: FullWorkup | null;
  readonly workups: readonly FullWorkup[];
  readonly run: RunState;
  readonly core: CoreMap;
  readonly corePending: number;
  readonly coreDone: number;
  readonly fund: Fundamentals | null;
  readonly calendar: CalendarPayload | null;
  readonly feedPayload: FeedPayload | null;
  readonly history: readonly HistoryRecord[];
  readonly historyError: string | null;
  readonly reports: readonly Report[];
  readonly answers: readonly Answer[];
  readonly comparePair: readonly [string, string];
  readonly comparison: Comparison | null;
  readonly compareRun: RunState;
  readonly health: readonly HealthItem[];
  readonly session: string;
  readonly now: number;
  readonly hosted: boolean;
  readonly strategyNote: string | null;
  readonly strategyWeights: { readonly tf: Readonly<Record<Tf, number>>; readonly comp: Readonly<Record<string, number>>; readonly minCoverage: number };
  readonly backend: BackendSnap;
}

const IDLE_RUN: RunState = { loading: false, error: null, validation: [], startedAt: null };
const MAX_IN_FLIGHT = 2;
const NEWS_TTL = 10 * 60_000;
const msg = (e: unknown) => String((e as Error)?.message || e || 'failed').slice(0, 200);
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export class IntelStore {
  private readonly listeners = new Set<() => void>();
  private snap: IntelSnap | null = null;
  private v = 0;
  private section: Section = 'intelligence';
  private settings: IntelSettings;
  private log: ChangeEntry[];
  private selected: string;
  private readonly workups = new Map<string, FullWorkup>();
  private run: RunState = IDLE_RUN;
  private compareRun: RunState = IDLE_RUN;
  private comparePair: [string, string] = ['XAUUSD', 'XAGUSD'];
  private comparison: Comparison | null = null;
  private token = 0;
  private core: Record<string, Partial<Record<CoreTf, { reading: CoreReading | null; error: string; at: number; pending: boolean }>>> = {};
  private readonly queue: { symbol: string; tf: CoreTf }[] = [];
  private inFlight = 0;
  private coreDone = 0;
  private calendar: CalendarPayload | null = null;
  private feedPayload: FeedPayload | null = null;
  private newsPending: Promise<void> | null = null;
  private newsAbort: AbortController | null = null;
  private history: HistoryRecord[] = [];
  private historyError: string | null = null;
  private tampered = 0;
  private historyOk: boolean | null = null;
  private reports: Report[] = [];
  private answers: Answer[] = [];
  private readonly rawCache: RawCache = new Map();
  private cacheRequests = 0;
  private cacheNetwork = 0;
  private ops = { candles: EMPTY_OP, calendar: EMPTY_OP, news: EMPTY_OP, mtf: EMPTY_OP, reasoning: EMPTY_OP, api: EMPTY_OP };
  private candleTf = { ok: 0, total: 0, missing: [] as string[] };
  private lastValidation: string[] = [];
  private llm = 'language-model keys not checked';
  private timer: unknown = null;
  private started = false;
  private disposed = false;
  private backend: BackendSnap = EMPTY_BACKEND;
  private readonly backendFlights = new Map<string, Promise<void>>();
  private backendProbed = false;

  private readonly deps: IntelDeps;
  constructor(deps: IntelDeps) {
    this.deps = deps;
    const s = readSettings(deps.storage);
    this.settings = s.settings; this.log = s.log;
    this.selected = this.settings.defaultInstrument;
    const h = readHistory(deps.storage);
    this.history = h.records; this.historyError = h.error; this.tampered = h.tampered; this.historyOk = h.error ? false : true;
    this.reports = readReports(deps.storage);
  }

  readonly subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  readonly getSnapshot = (): IntelSnap => { if (!this.snap) this.snap = this.build(); return this.snap; };
  private emit(): void { if (this.disposed) return; this.v++; this.snap = null; for (const l of [...this.listeners]) { try { l(); } catch { /* a listener never breaks the store */ } } }

  private universe(): IntelInstrument[] { return buildUniverse(this.deps.catalogue, this.deps.pinned()); }
  private inst(id: string): IntelInstrument | undefined { return this.universe().find(i => i.id === id); }

  private build(): IntelSnap {
    const now = this.deps.now();
    const universe = this.universe();
    const current = this.workups.get(this.selected) ?? null;
    const sm = matrixConfig(this.deps.storage);
    return {
      v: this.v, section: this.section, settings: this.settings, log: this.log, universe, addable: addable(this.deps.catalogue, universe), selected: this.selected,
      current, workups: [...this.workups.values()], run: this.run, core: this.core, corePending: this.inFlight + this.queue.length, coreDone: this.coreDone,
      fund: current?.fund ?? null, calendar: this.calendar, feedPayload: this.feedPayload, history: this.history, historyError: this.historyError, reports: this.reports,
      answers: this.answers, comparePair: this.comparePair, comparison: this.comparison, compareRun: this.compareRun, health: this.healthItems(now),
      session: dominantSession(sessionStates(now)), now, hosted: this.deps.hosted(), strategyNote: sm.note,
      strategyWeights: { tf: sm.config.tfWeights, comp: sm.config.componentWeights, minCoverage: sm.config.minCoverage },
      backend: this.backend
    };
  }

  /* ------------------------------------------------------------ lifecycle */
  start(): void {
    if (this.disposed) return;
    this.started = true;
    void this.probeApi();
    void this.probeBackend();
    void this.ensureNews(false);
    if (!this.workups.has(this.selected) && !this.run.loading) void this.analyzeSelected(false);
    if (this.section === 'overview' || this.section === 'sentiment') this.loadCore(false);
    this.schedule();
    this.emit();
  }
  stop(): void { this.started = false; if (this.timer !== null) { this.deps.clearTimeout(this.timer); this.timer = null; } this.queue.length = 0; this.newsAbort?.abort(); }
  dispose(): void { this.stop(); this.disposed = true; this.listeners.clear(); }
  private schedule(): void {
    if (this.timer !== null) { this.deps.clearTimeout(this.timer); this.timer = null; }
    if (!this.started || !this.settings.refreshSec) return;
    this.timer = this.deps.setTimeout(() => {
      this.timer = null;
      if (!this.started) return;
      if (!this.deps.hidden()) {
        void this.analyzeSelected(false);
        void this.ensureNews(false);
        void this.refreshBackend();
        if (this.section === 'overview' || this.section === 'sentiment') this.loadCore(true);
      }
      this.schedule();
    }, this.settings.refreshSec * 1000);
  }

  setSection(s: Section): void {
    this.section = s;
    if ((s === 'overview' || s === 'sentiment') && this.started) this.loadCore(false);
    if (s === 'health') void this.probeApi();
    if (s === 'research') this.loadBackendResearch();
    if (s === 'registry' && this.started && this.backend.mode !== 'unavailable') void this.refreshBackend();
    this.emit();
  }
  select(id: string): void {
    if (!this.inst(id)) return;
    this.selected = id;
    this.emit();
    if (!this.workups.has(id)) void this.analyzeSelected(true);
    if (this.backend.mode === 'server') {
      void Promise.allSettled([
        this.loadBackendSlot('analysis', this.analysisPath(), 60_000),
        this.loadBackendSlot('history', this.historyPath(), 60_000)
      ]);
    }
  }

  /* ------------------------------------------------------------ fundamentals */
  private async ensureNews(force: boolean): Promise<void> {
    const now = this.deps.now();
    const fresh = (o: OpStat) => o.okAt !== null && now - o.okAt < NEWS_TTL && (o.errorAt ?? 0) <= o.okAt;
    if (!force && fresh(this.ops.calendar) && fresh(this.ops.news)) return;
    if (this.newsPending) return this.newsPending;
    this.newsAbort?.abort();
    const ac = new AbortController(); this.newsAbort = ac;
    const get = async (path: string): Promise<{ ok: boolean; status: number; json: unknown; ms: number }> => {
      const t0 = this.deps.now();
      const r = await this.deps.request(path, ac.signal);
      const json = await r.json().catch(() => null);
      return { ok: r.ok, status: r.status, json, ms: this.deps.now() - t0 };
    };
    const err = (r: { status: number; json: unknown }) => { const j = r.json as { detail?: unknown; error?: unknown } | null; return typeof j?.detail === 'string' ? j.detail : typeof j?.error === 'string' ? j.error : 'HTTP ' + r.status; };
    this.newsPending = (async () => {
      const from = isoDay(now - 86400_000), to = isoDay(now + 8 * 86400_000);
      await Promise.all([
        get('/api/news/intel/calendar?from=' + from + '&to=' + to).then(r => {
          const d = r.ok ? asCalendar(r.json) : null;
          if (d) this.calendar = d;
          this.ops.calendar = recordOp(this.ops.calendar, !!d, r.ms, d ? '' : r.ok ? 'The calendar answer could not be read.' : err(r), this.deps.now());
        }, e => { if (!ac.signal.aborted) this.ops.calendar = recordOp(this.ops.calendar, false, null, msg(e), this.deps.now()); }),
        get('/api/news/intel/feed').then(r => {
          const d = r.ok ? asFeed(r.json) : null;
          if (d) this.feedPayload = d;
          this.ops.news = recordOp(this.ops.news, !!d, r.ms, d ? '' : r.ok ? 'The news answer could not be read.' : err(r), this.deps.now());
        }, e => { if (!ac.signal.aborted) this.ops.news = recordOp(this.ops.news, false, null, msg(e), this.deps.now()); })
      ]);
    })().finally(() => { this.newsPending = null; this.refreshFundamentals(); this.emit(); });
    return this.newsPending;
  }
  private fundFor(inst: IntelInstrument): Fundamentals {
    const s = this.settings;
    const calErr = this.calendar ? null : this.ops.calendar.error || (this.ops.calendar.count ? 'Calendar unavailable' : 'Calendar not loaded yet');
    const feedErr = this.feedPayload ? null : this.ops.news.error || (this.ops.news.count ? 'Headlines unavailable' : 'Headlines not loaded yet');
    return buildFundamentals(inst, this.universe(), this.calendar?.demo ? null : this.calendar?.events ?? null, this.feedPayload?.demo ? null : this.feedPayload?.articles ?? null,
      { calendarAt: this.calendar?.fetched_at ?? null, feedAt: this.feedPayload?.fetched_at ?? null, calendarError: this.calendar?.demo ? 'Calendar service returned DEMO data — not used' : calErr,
        feedError: this.feedPayload?.demo ? 'News service returned DEMO data — not used' : feedErr, notes: this.calendar?.notes ?? [] },
      this.deps.now(), { impacts: s.impacts, lookaheadH: s.lookaheadH, topics: s.topics });
  }
  /** Re-filter loaded fundamentals into every workup (fundamental items only; technical numbers are untouched). */
  private refreshFundamentals(): void {
    for (const [id, w] of this.workups) this.workups.set(id, { ...w, fund: this.fundFor(w.inst) });
  }

  /* ------------------------------------------------------------ core readings (overview, sentiment) */
  loadCore(force: boolean): void {
    if (force) this.coreDone = 0;
    for (const i of this.universe()) {
      if (!i.symbol || !this.deps.canAnalyze(i.symbol)) continue;
      for (const tf of CORE_TFS) {
        const cell = this.core[i.symbol]?.[tf];
        if (cell?.pending) continue;
        if (!force && cell && (cell.reading || this.deps.now() - cell.at < 60_000)) continue;
        if (!this.queue.some(q => q.symbol === i.symbol && q.tf === tf)) this.queue.push({ symbol: i.symbol, tf });
      }
    }
    this.pump();
    this.emit();
  }
  private pump(): void {
    while (!this.disposed && this.started && this.inFlight < MAX_IN_FLIGHT && this.queue.length) {
      const job = this.queue.shift() as { symbol: string; tf: CoreTf };
      this.inFlight++;
      const prev = this.core[job.symbol] ?? {};
      this.core = { ...this.core, [job.symbol]: { ...prev, [job.tf]: { reading: prev[job.tf]?.reading ?? null, error: '', at: prev[job.tf]?.at ?? 0, pending: true } } };
      Promise.resolve().then(() => this.deps.coreReading(job.symbol, job.tf)).then(
        r => this.setCore(job.symbol, job.tf, r && typeof r === 'object' ? r : null, r && r.status === 'AVAILABLE' ? '' : (r?.reason || r?.detail || 'No verified reading')),
        e => this.setCore(job.symbol, job.tf, null, msg(e))
      ).finally(() => { this.inFlight--; this.coreDone++; this.pump(); this.emit(); });
    }
  }
  private setCore(symbol: string, tf: CoreTf, reading: CoreReading | null, error: string): void {
    const prev = this.core[symbol] ?? {};
    this.core = { ...this.core, [symbol]: { ...prev, [tf]: { reading, error: error.slice(0, 160), at: this.deps.now(), pending: false } } };
  }

  /* ------------------------------------------------------------ full analysis */
  private quoteOf(symbol: string): { price: number | null; at: number; state: QuoteState } {
    const q = this.deps.quote(symbol);
    const st = quoteState(q.at, this.deps.now(), this.settings.quoteLiveSec, this.settings.quoteDelayedSec);
    return { price: st === 'STALE' || st === 'NO DATA' ? null : q.price, at: q.at, state: st };
  }
  private async workup(inst: IntelInstrument, isCurrent: () => boolean): Promise<FullWorkup | { error: string; validation?: string[] }> {
    if (!inst.symbol) return { error: inst.reason };
    if (!this.deps.canAnalyze(inst.symbol)) return { error: `${inst.id}: the app has no candle provider for it here (index CFDs need the PC app with MT5 connected).` };
    const symbol = inst.symbol;
    const t0 = this.deps.now();
    const nowSec = Math.floor(t0 / 1000);
    const { config } = matrixConfig(this.deps.storage);
    const counting = { candles: (s: string, g: number, n: number) => { this.cacheNetwork++; return this.deps.candles(s, g, n); } };
    this.cacheRequests += 6;
    let load;
    try { load = await loadMatrixSeries(counting, symbol, config, nowSec, this.rawCache); }
    catch (e) { this.ops.candles = recordOp(this.ops.candles, false, this.deps.now() - t0, msg(e), this.deps.now()); return { error: 'Candle history failed: ' + msg(e) }; }
    if (!isCurrent()) return { error: 'superseded' };
    const series = load.series;
    const missing = TFS.filter(tf => series[tf].status === 'UNAVAILABLE' || series[tf].status === 'INVALID');
    this.candleTf = { ok: TFS.length - missing.length, total: TFS.length, missing: missing.map(tf => tf + ': ' + (series[tf].reason ?? series[tf].status).slice(0, 80)) };
    this.ops.candles = recordOp(this.ops.candles, missing.length < TFS.length, this.deps.now() - t0, missing.length ? (series[missing[0] as Tf].reason ?? 'unavailable') : '', this.deps.now());
    const q = this.quoteOf(symbol);
    const t1 = this.deps.now();
    const an = analyze({ series, config, nowSec, price: q.price !== null ? { value: q.price, source: 'Price stream', at: q.at, verified: q.state === 'LIVE' } : null, sample: false, symbol });
    this.ops.mtf = recordOp(this.ops.mtf, an.overall.classification !== 'INSUFFICIENT DATA', this.deps.now() - t1, an.overall.classification === 'INSUFFICIENT DATA' ? an.overall.qualityWhy : '', this.deps.now());
    const tech = technicalAll(series, an);
    await this.ensureNews(false).catch(() => undefined);
    if (!isCurrent()) return { error: 'superseded' };
    const fund = this.fundFor(inst);
    const b4 = this.settings.sentBreadth ? breadth(this.universe(), this.core, 'H4', inst.cls) : null;
    const t2 = this.deps.now();
    const brief = buildBrief({ inst, analysis: an, tech, fund, breadth: b4, quote: { ...q, source: 'Page price stream' }, session: dominantSession(sessionStates(t2)), now: t2, minCoverage: config.minCoverage });
    const v = validateBrief(JSON.parse(JSON.stringify(brief)));
    const cross = v.ok ? crossCheck(v.brief, an) : [];
    if (!v.ok || cross.length) {
      this.lastValidation = v.ok ? cross : v.errors;
      this.ops.reasoning = recordOp(this.ops.reasoning, false, this.deps.now() - t2, 'Output failed validation', this.deps.now());
      return { error: 'The reasoning output failed validation and is not shown.', validation: this.lastValidation };
    }
    this.lastValidation = [];
    this.ops.reasoning = recordOp(this.ops.reasoning, true, this.deps.now() - t2, '', this.deps.now());
    return { inst, brief: v.brief, analysis: an, tech, fund, breadth: b4, series, sources: load.sources, feedNote: load.note, quoteState: q.state };
  }

  async analyzeSelected(manual: boolean): Promise<void> {
    const inst = this.inst(this.selected);
    if (!inst) return;
    const my = ++this.token;
    this.run = { loading: true, error: null, validation: [], startedAt: this.deps.now() };
    this.emit();
    const r = await this.workup(inst, () => my === this.token && !this.disposed);
    if (my !== this.token || this.disposed) return;
    if ('error' in r) { this.run = { loading: false, error: r.error, validation: r.validation ?? [], startedAt: null }; this.emit(); return; }
    const prev = this.workups.get(inst.id);
    this.workups.set(inst.id, r);
    this.run = IDLE_RUN;
    this.record(r, manual);
    if (prev && prev.brief.classification !== r.brief.classification && this.settings.notifyClassChange && this.deps.notify) {
      try { this.deps.notify('Market intelligence: ' + inst.id, `Assessment changed from ${prev.brief.classification} to ${r.brief.classification}. Educational analysis only.`); } catch { /* notification is optional */ }
    }
    this.emit();
  }

  private record(w: FullWorkup, manual: boolean): void {
    if (!shouldRecord(this.history, w.brief, manual)) return;
    const q = this.quoteOf(w.inst.symbol as string);
    const rec = recordOf(w.brief, q.state === 'LIVE' ? q.price : null, q.state === 'LIVE' ? q.at : null, matrixConfig(this.deps.storage).config.minCoverage);
    const next = appendRecord(this.history, rec, { days: this.settings.retentionDays, max: this.settings.retentionMax }, this.deps.now());
    try {
      if (!this.deps.storage) throw new Error('Browser storage unavailable');
      this.deps.storage.setItem(HISTORY_KEY, JSON.stringify(next));
      this.history = next; this.historyOk = true; this.historyError = null;
    } catch (e) { this.history = next; this.historyOk = false; this.historyError = 'History could not be saved: ' + msg(e); }
  }

  /* ------------------------------------------------------------ comparison */
  setComparePair(a: string, b: string): void { this.comparePair = [a, b]; this.comparison = null; this.emit(); }
  async runCompare(): Promise<void> {
    const [a, b] = this.comparePair;
    const ia = this.inst(a), ib = this.inst(b);
    if (!ia || !ib || a === b) { this.compareRun = { ...IDLE_RUN, error: 'Choose two different instruments.' }; this.emit(); return; }
    this.compareRun = { loading: true, error: null, validation: [], startedAt: this.deps.now() };
    this.comparison = null;
    this.emit();
    const out: FullWorkup[] = [];
    for (const inst of [ia, ib]) {
      const cached = this.workups.get(inst.id);
      if (cached && this.deps.now() - cached.brief.at < 5 * 60_000) { out.push(cached); continue; }
      const r = await this.workup(inst, () => !this.disposed);
      if ('error' in r) { this.compareRun = { loading: false, error: inst.id + ': ' + r.error, validation: r.validation ?? [], startedAt: null }; this.emit(); return; }
      this.workups.set(inst.id, r);
      this.record(r, false);
      out.push(r);
    }
    this.comparison = compare(out[0] as FullWorkup, out[1] as FullWorkup, this.universe(), this.core, this.deps.now());
    this.compareRun = IDLE_RUN;
    this.emit();
  }

  /* ------------------------------------------------------------ reports */
  generateReport(kind: ReportKind, tfs: readonly Tf[], cls: AssetClass | null): string | null {
    const now = this.deps.now();
    let r: Report;
    if (kind === 'class' || kind === 'all') r = marketReport(this.universe(), this.core, kind === 'class' ? cls : null, [...this.workups.values()], now);
    else {
      const w = this.workups.get(this.selected);
      if (!w) return 'Run the analysis of ' + this.selected + ' first — a report is built only from a validated analysis.';
      if (kind !== 'instrument' && !tfs.length) return 'Choose at least one timeframe.';
      r = instrumentReport(w, kind, kind === 'tf' ? tfs.slice(0, 1) : tfs, this.settings.reportDetail, now);
    }
    this.reports = [r, ...this.reports].slice(0, 30);
    try { this.deps.storage?.setItem(REPORTS_KEY, JSON.stringify(this.reports)); } catch { /* report stays in memory */ }
    this.emit();
    return null;
  }
  exportReport(id: string, fmt: 'md' | 'json'): void {
    const r = this.reports.find(x => x.id === id);
    if (!r) return;
    if (fmt === 'md') this.deps.download(r.id + '.md', 'text/markdown', reportMarkdown(r));
    else this.deps.download(r.id + '.json', 'application/json', JSON.stringify(r, null, 2));
  }
  exportHistory(): void { this.deps.download('intel-history-' + isoDay(this.deps.now()) + '.json', 'application/json', JSON.stringify({ engineVersion: INTEL_ENGINE_VERSION, exportedAt: this.deps.now(), records: this.history }, null, 2)); }

  /* ------------------------------------------------------------ assistant */
  ask(q: string): void {
    const a = ask(q, { workups: [...this.workups.values()], current: this.workups.get(this.selected) ?? null, universe: this.universe(), core: this.core, now: this.deps.now() });
    this.answers = [...this.answers, a].slice(-20);
    this.emit();
  }
  clearAnswers(): void { this.answers = []; this.emit(); }

  /* ------------------------------------------------------------ settings, watchlist */
  updateSettings(patch: Partial<IntelSettings>): void {
    const r = changeSettings(this.settings, this.log, patch, this.deps.now());
    this.settings = r.settings; this.log = r.log;
    try { this.deps.storage?.setItem(SETTINGS_KEY, JSON.stringify({ settings: this.settings, log: this.log })); } catch { /* kept for this session */ }
    if ('impacts' in patch || 'lookaheadH' in patch || 'topics' in patch) this.refreshFundamentals();
    if ('refreshSec' in patch) this.schedule();
    this.emit();
  }
  togglePin(symbol: string): void { this.deps.togglePin(symbol); if (this.started) this.loadCore(false); this.emit(); }
  nav(target: 'news' | 'gold' | 'watch' | 'tv' | 'signals'): void { this.deps.nav(target, this.inst(this.selected)?.symbol ?? undefined); }
  refreshAll(): void { void this.ensureNews(true); void this.analyzeSelected(true); void this.refreshBackend(true); if (this.section === 'overview' || this.section === 'sentiment') this.loadCore(true); }
  priceOfAny = (symbol: string): { price: number | null; at: number } => this.deps.quote(symbol);
  priceOf = (symbol: string): number | null => { const q = this.quoteOf(symbol); return q.state === 'LIVE' ? q.price : null; };

  /* ------------------------------------------------------------ verified backend (Increment 2) */
  private patchBackend(patch: Partial<BackendSnap>): void {
    const next = { ...this.backend, ...patch };
    const times = [next.registry.sourceAt, next.overview.sourceAt, next.analysis.sourceAt, next.history.sourceAt,
      next.research.sourceAt, next.scanner.sourceAt, next.build?.observedAt ?? null].filter((t): t is number => t !== null && t > 0);
    this.backend = { ...next, lastSourceAt: times.length ? Math.max(...times) : null };
    this.emit();
  }
  private slotOf(slot: string): Loadable<JsonObj> {
    return this.backend[slot as 'registry' | 'overview' | 'analysis' | 'history' | 'research' | 'scanner'];
  }
  private updateSlot(slot: 'registry' | 'overview' | 'analysis' | 'history' | 'research' | 'scanner', value: Loadable<JsonObj>): void {
    this.patchBackend({ [slot]: value });
  }
  private markUnsupported(path: string): void {
    const name = path.split('?')[0] ?? path;
    const list = this.backend.unsupportedRoutes.includes(name) ? this.backend.unsupportedRoutes : [...this.backend.unsupportedRoutes, name];
    this.patchBackend({
      unsupportedRoutes: list,
      mode: this.backend.runtime === 'cloudflare-readonly' ? 'worker-static' : this.backend.mode === 'server' ? 'server' : 'unavailable'
    });
  }
  private unsupportedSlot(detail: string): Loadable<JsonObj> {
    return { state: 'UNSUPPORTED_SERVICE', body: null, error: detail, sourceAt: null, fetchedAt: this.deps.now(), stale: false };
  }
  private backendSymbol(): string {
    const inst = this.inst(this.selected);
    return inst?.symbol || inst?.id || this.selected;
  }
  private analysisPath(): string {
    return '/api/intel/analyze?symbol=' + encodeURIComponent(this.backendSymbol()) + '&tf=' + encodeURIComponent(this.backend.timeframe);
  }
  private historyPath(): string {
    return '/api/intel/history?symbol=' + encodeURIComponent(this.backendSymbol()) + '&tf=' + encodeURIComponent(this.backend.timeframe) + '&limit=100';
  }
  private registryPath(): string {
    const p = new URLSearchParams();
    if (this.backend.registryCategory) p.set('category', this.backend.registryCategory);
    if (this.backend.registryAvailable) p.set('available', this.backend.registryAvailable);
    const q = p.toString();
    return '/api/intel/registry' + (q ? '?' + q : '');
  }
  private researchPath(): string {
    const tf = ['1H', '4H', '1D'].includes(this.backend.timeframe) ? this.backend.timeframe : '1H';
    return '/api/intel/research?symbol=' + encodeURIComponent(this.backendSymbol()) + '&tf=' + tf + '&horizon=' + this.backend.researchHorizon;
  }
  private async loadBackendSlot(
    slot: 'registry' | 'overview' | 'analysis' | 'history' | 'research' | 'scanner',
    path: string, maxAgeMs: number
  ): Promise<void> {
    const name = path.split('?')[0] ?? path;
    if (this.backend.unsupportedRoutes.includes(name)) return;
    const flight = this.backendFlights.get(path);
    if (flight) return flight;
    if (this.disposed) return;
    this.updateSlot(slot, loading(this.slotOf(slot)));
    const p = (async () => {
      try {
        const r = await this.deps.request(path);
        const payload = await r.json().catch(() => null);
        const out = interpret<JsonObj>(r.status, payload, { now: this.deps.now(), maxAgeMs });
        this.updateSlot(slot, out.loadable);
        if (out.unsupported) this.markUnsupported(path);
      } catch (e) {
        if (!this.disposed) this.updateSlot(slot, {
          state: 'API_ERROR', body: null, error: msg(e), sourceAt: null, fetchedAt: this.deps.now(), stale: false
        });
      }
    })().finally(() => { this.backendFlights.delete(path); });
    this.backendFlights.set(path, p);
    return p;
  }

  async probeBackend(): Promise<void> {
    if (this.disposed) return;
    this.backendProbed = true;
    const now = this.deps.now();
    const [stRes, bjRes] = await Promise.allSettled([
      this.deps.request('/api/platform/status'), this.deps.request('/build.json')
    ]);
    const st = stRes.status === 'fulfilled' ? await stRes.value.json().catch(() => null) : null;
    const bj = bjRes.status === 'fulfilled' ? await bjRes.value.json().catch(() => null) : null;
    const identity = parseBuildIdentity(st, bj, now);
    const runtime = str(obj(st)?.runtime) || null;
    this.patchBackend({ build: identity, runtime });
    await this.loadBackendSlot('overview', '/api/intel/overview', 60_000);
    const ov = this.backend.overview;
    if (ov.state === 'UNSUPPORTED_SERVICE') {
      this.patchBackend({ mode: runtime === 'cloudflare-readonly' ? 'worker-static' : 'unavailable' });
      if (runtime === 'cloudflare-readonly') {
        await Promise.allSettled([
          this.loadBackendSlot('registry', this.registryPath(), 15 * 60_000),
          this.loadBackendSlot('analysis', this.analysisPath(), 0)
        ]);
        if (!this.backend.unsupportedRoutes.includes('/api/intel/analyze')) this.markUnsupported('/api/intel/analyze');
        const detail = 'Market Intelligence analysis, overview, history, scanner and research are not supported in this Cloudflare Worker (ephemeral runtime; no persistent store or background jobs). Use the PC local server.';
        for (const slot of ['history', 'research', 'scanner'] as const) this.updateSlot(slot, this.unsupportedSlot(detail));
      }
      return;
    }
    if (ov.state === 'API_ERROR' || ov.state === 'UNSUPPORTED_MARKET') {
      this.patchBackend({ mode: 'unavailable' });
      return;
    }
    this.patchBackend({ mode: 'server' });
    await Promise.allSettled([
      this.loadBackendSlot('registry', this.registryPath(), 5 * 60_000),
      this.loadBackendSlot('scanner', '/api/intel/scanner', 60_000),
      this.loadBackendSlot('analysis', this.analysisPath(), 60_000),
      this.loadBackendSlot('history', this.historyPath(), 60_000)
    ]);
  }
  async refreshBackend(force = false): Promise<void> {
    if (this.disposed) return;
    if (!this.backendProbed || force) { await this.probeBackend(); return; }
    if (this.backend.mode !== 'server' && this.backend.mode !== 'worker-static') return;
    const now = this.deps.now();
    const [stRes, bjRes] = await Promise.allSettled([
      this.deps.request('/api/platform/status'), this.deps.request('/build.json')
    ]);
    const st = stRes.status === 'fulfilled' ? await stRes.value.json().catch(() => null) : null;
    const bj = bjRes.status === 'fulfilled' ? await bjRes.value.json().catch(() => null) : null;
    const identity = parseBuildIdentity(st, bj, now);
    if (identity) this.patchBackend({ build: identity });
    const paths: readonly ['registry' | 'overview' | 'analysis' | 'history' | 'scanner', string, number][] = this.backend.mode === 'server'
      ? [['overview', '/api/intel/overview', 60_000], ['registry', this.registryPath(), 5 * 60_000], ['scanner', '/api/intel/scanner', 60_000],
        ['analysis', this.analysisPath(), 60_000], ['history', this.historyPath(), 60_000]]
      : [['registry', this.registryPath(), 15 * 60_000]];
    await Promise.allSettled(paths.map(([slot, path, ttl]) => this.loadBackendSlot(slot, path, ttl)));
  }
  setBackendTimeframe(tf: string): void {
    if (!/^(1D|4H|2H|1H|30M|15M|5M|1M)$/.test(tf)) return;
    this.patchBackend({ timeframe: tf });
    if (this.backend.mode === 'server') {
      void Promise.allSettled([this.loadBackendSlot('analysis', this.analysisPath(), 60_000), this.loadBackendSlot('history', this.historyPath(), 60_000)]);
    }
  }
  setBackendRegistryFilter(category: string | null, available: 'true' | 'false' | null): void {
    this.patchBackend({ registryCategory: category, registryAvailable: available });
    void this.loadBackendSlot('registry', this.registryPath(), 5 * 60_000);
  }
  loadBackendResearch(): void {
    if (this.backend.mode !== 'server') {
      this.updateSlot('research', this.unsupportedSlot('Historical research runs on the PC backend only. It is not available in this runtime.'));
      return;
    }
    void this.loadBackendSlot('research', this.researchPath(), 60 * 60_000);
  }
  setResearchHorizon(h: number): void {
    const horizon = Math.max(1, Math.min(48, Math.round(Number(h) || 12)));
    this.patchBackend({ researchHorizon: horizon, research: idle() });
    this.loadBackendResearch();
  }

  /* ------------------------------------------------------------ health */
  private async probeApi(): Promise<void> {
    const t0 = this.deps.now();
    try {
      const r = await this.deps.request('/api/health');
      const body = await r.json().catch(() => null);
      this.ops.api = recordOp(this.ops.api, r.ok, this.deps.now() - t0, r.ok ? '' : 'HTTP ' + r.status, this.deps.now());
      if (r.ok) this.llm = llmEngines(body);
    } catch (e) { this.ops.api = recordOp(this.ops.api, false, this.deps.now() - t0, msg(e), this.deps.now()); }
    this.emit();
  }
  private healthItems(now: number): HealthItem[] {
    const cur = this.workups.get(this.selected);
    const techList = cur ? Object.values(cur.tech) : [];
    return buildIntelHealth({
      now, feed: this.deps.feed(),
      candles: { ...this.ops.candles, tfOk: this.candleTf.ok, tfTotal: this.candleTf.total, missing: this.candleTf.missing },
      calendar: { ...this.ops.calendar, fetchedAt: this.calendar?.fetched_at ?? null, stale: !!this.calendar?.stale, demo: !!this.calendar?.demo },
      news: { ...this.ops.news, fetchedAt: this.feedPayload?.fetched_at ?? null, stale: !!this.feedPayload?.stale, demo: !!this.feedPayload?.demo },
      indicators: { at: cur ? cur.brief.at : null, usable: techList.filter(t => t.usable).length, total: techList.length },
      mtf: { ...this.ops.mtf, coverage: cur ? cur.analysis.overall.coverage : null, quality: cur ? cur.analysis.overall.quality : null },
      reasoning: { ...this.ops.reasoning, lastErrors: this.lastValidation },
      api: { ...this.ops.api, llm: this.llm },
      history: { ok: this.historyOk, records: this.history.length, error: this.historyError, tampered: this.tampered },
      cache: { entries: this.rawCache.size, requests: this.cacheRequests, network: this.cacheNetwork },
      hosted: this.deps.hosted()
    });
  }
}
