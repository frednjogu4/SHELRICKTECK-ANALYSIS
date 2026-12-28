/*
 * Pro Scalper store: settings and signal history (localStorage
 * `shelricktech-proscalper-v1`), the candle loader (the Market State loader
 * over the app's own history path — cache, request sharing and backoff), and
 * the derived reading the page renders.
 *
 * User data is never discarded silently: an unreadable stored document is
 * copied to `shelricktech-proscalper-v1-unreadable` before a new one starts,
 * history is deleted only through deleteHistory() after the page's explicit
 * confirmation, and the classic Pro Scalper records (aurum-proscalper-*) are
 * read only — never rewritten or deleted.
 *
 * Analysis only: the dependencies contain no order, bridge or broker function.
 */
import { analyzeTf, readMaStrategy, type LiqLevel, type MaStrategy, type TfAnalysis } from '../marketstate/analysis.ts';
import { DEFAULT_THRESHOLDS, loadPrefs as loadMsPrefs, type MsThresholds } from '../marketstate/config.ts';
import { contextLevels, dailyRange, dataStatus, quoteRead, sessionLevels, sessionsRead, type QuoteRead } from '../marketstate/context.ts';
import { MsLoader } from '../marketstate/data.ts';
import type { DataStatus, MsInstrument, MsSeries, MsTf } from '../marketstate/types.ts';
import { MS_TF, MS_TFS } from '../marketstate/types.ts';
import { matrixConfig } from '../strategy/matrix.ts';
import type { StrategyConfig } from '../strategy/config.ts';
import { dominantSession, sessionStates } from '../command/sessions.ts';
import { DEFAULT_SETTINGS, LEGACY_AUDIT_KEY, LEGACY_PAPER_KEY, PS_ENGINE, PS_SCHEMA, PS_STORAGE_KEY, TF_LABEL, sanitizeSettings, settingsErrors, settingsHash, type ChartTf, type PsSettings, type SignalTf } from './config.ts';
import { evaluate, targetsOf, tfRowOf, type Direction, type EngineInput, type SignalRead, type TargetsRead, type TfRow } from './engine.ts';
import { packOf, type Pack } from './indicators.ts';
import { momVolOf, structureOf, type MomVolPanel, type StructurePanel } from './panels.ts';
import { boardRank, boardReadingOf, movementOf, neededTfs, type BoardReading } from './board.ts';
import type { TechCard } from './technical.ts';

export type PsInstrument = MsInstrument & { readonly category?: string | undefined };

/** One market on the Market Direction board (computed by the same engine as the dashboard). */
export interface BoardEntry {
  readonly symbol: string;
  readonly name: string;
  readonly category: string;
  readonly digits: number;
  readonly reading: BoardReading;
  readonly confidence: number | null;
  readonly band: string | null;
  readonly tf: SignalTf;
  readonly price: number | null;
  readonly quoteState: QuoteRead['state'];
  readonly quoteAt: number;
  readonly move: { readonly h1: number | null; readonly h4: number | null };
  readonly trend: string;
  readonly htf: string;
  readonly candleT: number | null;
  readonly evaluatedAt: number | null;
  readonly selected: boolean;
  readonly loading: boolean;
}
export interface BoardState {
  readonly entries: readonly BoardEntry[];
  readonly evaluated: number;
  readonly total: number;
  /** Candle requests the board made in the last minute and its budget. */
  readonly used: number;
  readonly budget: number;
  readonly scanning: readonly string[];
  readonly leanMin: number;
}
interface BoardRow { readonly signal: SignalRead; readonly m15: MsSeries; readonly evaluatedAt: number; readonly key: string; readonly dataVersion: string }

export interface PsQuote { readonly price: number | null; readonly at: number; readonly bid?: number | null | undefined; readonly ask?: number | null | undefined }

/** Read-only page inputs. There is no order, bridge or broker function here. */
export interface PsDeps {
  instruments(): readonly PsInstrument[];
  /** The app's candle history path ({ source, candles } or rows); rejects when unavailable. */
  candles(symbol: string, granularity: number, count: number): Promise<unknown>;
  /** Latest price of the app's price stream (epoch ms; 0 = none) with the broker's own bid / ask when two-sided. */
  quote(symbol: string): PsQuote;
  subscribe?(symbol: string, onTick: () => void): (() => void) | null;
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  notify(title: string, body: string): void;
  now(): number;
  hidden(): boolean;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(id: unknown): void;
  /** Optional navigation to the Market State page for the same instrument. */
  openMarketState?(symbol: string): void;
  /** The app's TECHNICAL SIGNAL card of a market (M1 / M5 / H1 scan, as on the Gold page), or null. */
  technical?(symbol: string): TechCard | null;
}

export interface HistEntry {
  readonly id: string;
  readonly at: number;
  readonly symbol: string;
  readonly tf: SignalTf;
  readonly direction: Direction;
  readonly lean: 'BUY' | 'SELL' | null;
  readonly confidence: number | null;
  readonly band: string | null;
  readonly maStrategy?: MaStrategy;
  readonly candleT: number | null;
  readonly close: number | null;
  /** Market condition of the signal timeframe (shared regime label). */
  readonly condition: string;
  readonly agreement: string;
  readonly htf: string;
  readonly explanation: readonly string[];
  readonly quality: string;
  readonly factors: readonly { readonly id: string; readonly value: number | null; readonly points: number }[];
  readonly levels: { readonly entry: number; readonly invalidation: number; readonly t1: number; readonly t2: number } | null;
  readonly engine: string;
  readonly settings: string;
}

export interface LegacyEntry { readonly at: string; readonly symbol: string; readonly tf: string; readonly signal: string; readonly confidence: number | null; readonly note: string; readonly maStrategy?: MaStrategy }

interface Doc { schema: string; settings: PsSettings; history: HistEntry[] }

export interface PsCore {
  readonly symbol: string;
  readonly inst: MsInstrument | null;
  readonly cfg: StrategyConfig;
  readonly th: MsThresholds;
  readonly series: Readonly<Record<MsTf, MsSeries>>;
  readonly analyses: Readonly<Record<MsTf, TfAnalysis>>;
  readonly packs: Readonly<Record<MsTf, Pack>>;
  readonly context: readonly LiqLevel[];
  readonly computedAt: number;
  readonly dataVersion: string;
}

export interface PsReading {
  readonly key: string;
  readonly rows: readonly TfRow[];
  readonly signal: SignalRead;
  readonly targets: TargetsRead;
  readonly structure: StructurePanel;
  readonly momvol: MomVolPanel;
}

export interface PsLive {
  readonly quote: QuoteRead;
  readonly spread: number | null;
  readonly status: Readonly<Record<MsTf, { readonly status: DataStatus; readonly why: string }>>;
  /** Top-bar status: LIVE / DELAYED / CACHED / UNAVAILABLE (STALE and LOADING shown as such). */
  readonly topStatus: DataStatus;
  readonly prevClose: number | null;
  readonly change: number | null;
  readonly price: number | null;
  readonly session: string;
  readonly provider: string | null;
  readonly lastUpdate: number | null;
  readonly loading: boolean;
  readonly now: number;
}

export interface PsSnapshot {
  readonly v: number;
  readonly settings: PsSettings;
  readonly instruments: readonly MsInstrument[];
  readonly core: PsCore | null;
  readonly reading: PsReading | null;
  readonly live: PsLive | null;
  readonly history: readonly HistEntry[];
  readonly legacy: { readonly audit: readonly LegacyEntry[]; readonly paperOpen: number; readonly paperSettled: number };
  readonly note: string | null;
  readonly running: boolean;
  readonly stats: MsLoader['stats'];
  readonly lastAlert: string | null;
  readonly canOpenMarketState: boolean;
  readonly board: BoardState;
}

const cleanText = (v: unknown, n: number) => String(v ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').slice(0, n);
const DIRS: readonly Direction[] = ['BUY', 'SELL', 'WAIT', 'INSUFFICIENT DATA'];

export function readDoc(raw: string | null): { doc: Doc; problem: string | null; reset: string[] } {
  const empty: Doc = { schema: PS_SCHEMA, settings: DEFAULT_SETTINGS, history: [] };
  if (!raw) return { doc: empty, problem: null, reset: [] };
  let o: unknown;
  try { o = JSON.parse(raw); } catch { return { doc: empty, problem: 'unreadable', reset: [] }; }
  const d = o as Partial<Doc>;
  if (!d || typeof d !== 'object' || d.schema !== PS_SCHEMA) return { doc: empty, problem: 'in an unknown format', reset: [] };
  const { settings, reset } = sanitizeSettings(d.settings);
  const history = (Array.isArray(d.history) ? d.history : []).filter((h): h is HistEntry => !!h && typeof h.id === 'string' && typeof h.at === 'number' && typeof h.symbol === 'string' && DIRS.includes(h.direction) && Array.isArray(h.explanation) && Array.isArray(h.factors)).slice(0, settings.history.max).map(h => {
    const strategy = readMaStrategy(h.maStrategy), { maStrategy: _strategy, ...rest } = h;
    return strategy ? { ...rest, maStrategy: strategy } : rest;
  });
  return { doc: { schema: PS_SCHEMA, settings, history }, problem: null, reset };
}

/** Classic Pro Scalper records (read only). */
export function readLegacy(storage: Pick<Storage, 'getItem'> | null): PsSnapshot['legacy'] {
  const rows = (key: string): unknown[] => { try { const r = JSON.parse(storage?.getItem(key) || '[]'); return Array.isArray(r) ? r : []; } catch { return []; } };
  const audit = rows(LEGACY_AUDIT_KEY).filter((r): r is Record<string, unknown> => !!r && typeof r === 'object' && typeof (r as Record<string, unknown>).signal === 'string').slice(0, 100).map(r => ({
    at: cleanText(r.recordedAt, 40), symbol: cleanText(r.symbol, 24), tf: cleanText(r.timeframe, 8), signal: cleanText(r.signal, 12),
    confidence: typeof r.confidence === 'number' && Number.isFinite(r.confidence) ? r.confidence : null,
    ...(readMaStrategy(r.maStrategy) ? { maStrategy: readMaStrategy(r.maStrategy)! } : {}),
    note: Array.isArray(r.rejectionReasons) ? cleanText(r.rejectionReasons.join(' '), 200) : ''
  }));
  const paper = rows(LEGACY_PAPER_KEY) as { status?: unknown }[];
  return { audit, paperOpen: paper.filter(p => p && p.status === 'open').length, paperSettled: paper.filter(p => p && p.status === 'settled').length };
}

let seq = 0;
const newId = (now: number) => `PS-${now.toString(36)}-${(seq = (seq + 1) % 1e6).toString(36)}`;

export class PsStore {
  readonly deps: PsDeps;
  readonly loader: MsLoader;
  private doc: Doc;
  private readOnly = false;
  private note: string | null = null;
  private cfg: StrategyConfig;
  private th: MsThresholds = DEFAULT_THRESHOLDS;
  private timer: unknown = null;
  private unsubTick: (() => void) | null = null;
  private readonly listeners = new Set<() => void>();
  private snap: PsSnapshot | null = null;
  private core: PsCore | null = null;
  private reading: PsReading | null = null;
  private legacy: PsSnapshot['legacy'];
  private lastAlert: string | null = null;
  private lastEmit = 0;
  private lastQuoteKey = '';
  private lastTickAt = 0;
  private version = 0;
  private disposed = false;

  constructor(deps: PsDeps) {
    this.deps = deps;
    const mc = matrixConfig(deps.storage);
    this.cfg = mc.config;
    this.th = this.readThresholds();
    this.loader = new MsLoader({ candles: (s, g, n) => deps.candles(s, g, n), now: () => deps.now(), minBars: () => this.cfg.minBars, freshnessPeriods: () => this.cfg.freshnessPeriods });
    let raw: string | null = null;
    try { raw = deps.storage?.getItem(PS_STORAGE_KEY) ?? null; } catch { this.note = 'Browser storage is not available: settings and history last for this visit only.'; }
    const { doc, problem, reset } = readDoc(raw);
    this.doc = doc;
    if (problem && raw) {
      try { deps.storage?.setItem(PS_STORAGE_KEY + '-unreadable', raw); this.note = `The stored Pro Scalper data was ${problem}; it was kept as a copy (${PS_STORAGE_KEY}-unreadable) and default settings were started.`; }
      catch { this.note = `The stored Pro Scalper data was ${problem} and could not be copied; it was left untouched and nothing will be saved this visit.`; this.readOnly = true; }
    } else if (reset.length) this.note = `Stored settings failed validation and were reset to their defaults: ${reset.join(', ')}. Review them in Settings.`;
    this.legacy = readLegacy(deps.storage);
    const list = deps.instruments();
    if (!list.some(i => i.symbol === this.doc.settings.symbol)) this.doc = { ...this.doc, settings: { ...this.doc.settings, symbol: list.find(i => i.symbol === 'XAU/USD')?.symbol ?? list[0]?.symbol ?? '' } };
  }

  /** Market State thresholds (shared, so both pages classify volatility, trend and S/R the same way). */
  private readThresholds(): MsThresholds { try { return loadMsPrefs(this.deps.storage).thresholds; } catch { return DEFAULT_THRESHOLDS; } }

  /* ---------------- external store ---------------- */
  readonly subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  readonly getSnapshot = (): PsSnapshot => { if (!this.snap) this.snap = this.build(); return this.snap; };
  private emit(): void { if (this.disposed) return; this.version++; this.snap = null; this.lastEmit = this.deps.now(); for (const fn of [...this.listeners]) fn(); }

  private save(): void {
    if (this.readOnly) return;
    try { this.deps.storage?.setItem(PS_STORAGE_KEY, JSON.stringify(this.doc)); if (this.note?.startsWith('Saving failed')) this.note = null; }
    catch (e) { this.note = `Saving failed (${cleanText((e as Error)?.message, 60)}): recent changes are kept for this visit only.`; }
  }

  /* ---------------- lifecycle ---------------- */
  start(): void {
    if (this.timer !== null || this.disposed) return;
    this.cfg = matrixConfig(this.deps.storage).config; /* Strategy Builder / Market State settings may have changed while away */
    this.th = this.readThresholds();
    this.legacy = readLegacy(this.deps.storage);
    this.core = null; this.reading = null;
    this.timer = this.deps.setInterval(() => this.tick(), 1000);
    this.subscribeTicks();
    this.tick(true);
  }
  stop(): void {
    if (this.timer !== null) this.deps.clearInterval(this.timer);
    this.timer = null;
    this.unsubTick?.(); this.unsubTick = null;
    this.emit();
  }
  isRunning(): boolean { return this.timer !== null; }
  dispose(): void { this.stop(); this.disposed = true; this.loader.dispose(); this.listeners.clear(); }

  private subscribeTicks(): void {
    this.unsubTick?.(); this.unsubTick = null;
    const sym = this.doc.settings.symbol;
    if (!this.deps.subscribe || !sym) return;
    try { this.unsubTick = this.deps.subscribe(sym, () => {}) ?? null; } catch { this.unsubTick = null; }
  }

  private tick(force = false): void {
    if (this.disposed) return;
    const sym = this.doc.settings.symbol;
    if (!sym) { this.emit(); return; }
    let hidden = false;
    try { hidden = this.deps.hidden(); } catch { hidden = false; }
    const now = this.deps.now();
    if (!hidden && !force) this.boardStep();
    const due = !hidden && MS_TFS.some(tf => this.loader.due(sym, tf, false));
    if (force || due) {
      const p = this.loader.loadAll(sym, force);
      this.emit();
      void p.then(() => { if (this.doc.settings.symbol === sym) this.recompute(); });
      return;
    }
    if (now - this.lastTickAt < this.doc.settings.refreshSec * 1000) return;
    this.lastTickAt = now;
    const q = this.deps.quote(sym);
    const key = `${q.price}|${q.at}|${q.bid}|${q.ask}`;
    if (key !== this.lastQuoteKey || now - this.lastEmit >= 5000) { this.lastQuoteKey = key; this.recompute(false); }
  }

  /* ---------------- derived state ---------------- */
  private coreOf(): PsCore | null {
    const sym = this.doc.settings.symbol;
    if (!sym) return null;
    const dataVersion = this.loader.version(sym);
    const st = this.doc.settings;
    const pk = JSON.stringify([st.periods, st.ema200.period, st.psar.step, st.psar.max]);
    const nowMs = this.deps.now();
    const minute = Math.floor(nowMs / 60000);
    if (this.core && this.core.symbol === sym && this.core.dataVersion === dataVersion && Math.floor(this.core.computedAt / 60000) === minute && this.coreKey === pk + JSON.stringify(this.th) && this.core.cfg === this.cfg) return this.core;
    this.coreKey = pk + JSON.stringify(this.th);
    this.core = this.buildCore(sym);
    return this.core;
  }
  /** Series, shared analyses, indicator packs and context levels of one market (memoised underneath). */
  private buildCore(sym: string): PsCore {
    const st = this.doc.settings, nowMs = this.deps.now(), dataVersion = this.loader.version(sym);
    const series = Object.fromEntries(MS_TFS.map(tf => [tf, this.loader.series(sym, tf)])) as Record<MsTf, MsSeries>;
    const analyses = Object.fromEntries(MS_TFS.map(tf => [tf, analyzeTf(series[tf], this.cfg, this.th)])) as Record<MsTf, TfAnalysis>;
    const packs = Object.fromEntries(MS_TFS.map(tf => [tf, packOf(tf, series[tf].closed, st.periods, st.ema200.period, st.psar)])) as Record<MsTf, Pack>;
    const fine = series.M5.closed.length ? series.M5.closed : series.M15.closed;
    const sessions = sessionsRead(series.M15.closed, nowMs);
    const context = [...contextLevels(series.D1.closed, fine, Math.floor(nowMs / 1000)), ...sessionLevels(sessions.sessions)];
    const inst = this.deps.instruments().find(i => i.symbol === sym) ?? null;
    return { symbol: sym, inst, cfg: this.cfg, th: this.th, series, analyses, packs, context, computedAt: nowMs, dataVersion };
  }
  private coreKey = '';

  private quoteNow(sym: string): { q: QuoteRead; spread: number | null } {
    let raw: PsQuote = { price: null, at: 0 };
    try { raw = this.deps.quote(sym); } catch { raw = { price: null, at: 0 }; }
    const q = quoteRead(raw, this.deps.now());
    const bid = raw.bid, ask = raw.ask;
    const spread = (q.state === 'LIVE' || q.state === 'DELAYED') && typeof bid === 'number' && typeof ask === 'number' && bid > 0 && ask >= bid ? ask - bid : null;
    return { q, spread };
  }

  private readingOf(core: PsCore): PsReading {
    const st = this.doc.settings, now = this.deps.now(), nowSec = Math.floor(now / 1000);
    const { q, spread } = this.quoteNow(core.symbol);
    const status = Object.fromEntries(MS_TFS.map(tf => [tf, dataStatus(core.series[tf], q, nowSec)])) as Record<MsTf, { status: DataStatus; why: string }>;
    const S = st.signalTf;
    const expired = core.series[S].lastCloseEnd !== null && nowSec > (core.series[S].lastCloseEnd as number) + MS_TF[S].sec + 30;
    const key = `${core.symbol}|${core.dataVersion}|${core.computedAt}|${settingsHash(st)}|${st.targets.lots}|${st.targets.custom}|${q.state}|${spread === null ? '-' : spread.toPrecision(3)}|${expired}|${q.price}`;
    if (this.reading && this.reading.key === key) return this.reading;
    const inp = this.inputOf(core, q, spread, status);
    const signal = evaluate(inp);
    const rows = MS_TFS.map(tf => tfRowOf(tf, inp));
    const r: PsReading = { key, rows, signal, targets: targetsOf(signal, inp), structure: structureOf(core.analyses[S], core.series[S], core.context), momvol: momVolOf(core.analyses[S], core.packs[S], core.series[S].closed) };
    this.reading = r;
    return r;
  }

  private inputOf(core: PsCore, q: QuoteRead, spread: number | null, status: Record<MsTf, { status: DataStatus; why: string }>): EngineInput {
    return { symbol: core.symbol, digits: core.inst?.digits ?? 2, settings: this.doc.settings, th: core.th, series: core.series, analyses: core.analyses, packs: core.packs, status, quote: q, spread, context: core.context, nowMs: this.deps.now() };
  }

  /* ---------------- Market Direction board ---------------- */
  private board = new Map<string, BoardRow>();
  private boardReq: number[] = [];
  private boardBusy = new Set<string>();
  private boardKey(): string { return settingsHash(this.doc.settings) + JSON.stringify(this.th); }

  /** Evaluate one market from the loader's cache with the same engine and settings as the dashboard. */
  private evaluateBoard(sym: string): void {
    if (this.disposed) return;
    const core = this.buildCore(sym), nowSec = Math.floor(this.deps.now() / 1000);
    const { q, spread } = this.quoteNow(sym);
    const status = Object.fromEntries(MS_TFS.map(tf => [tf, dataStatus(core.series[tf], q, nowSec)])) as Record<MsTf, { status: DataStatus; why: string }>;
    const signal = evaluate(this.inputOf(core, q, spread, status));
    this.board.set(sym, { signal, m15: core.series.M15, evaluatedAt: this.deps.now(), key: this.boardKey(), dataVersion: core.dataVersion });
  }

  /** Load the next market whose candles are due, within the per-minute request budget. */
  private boardStep(): void {
    if (this.disposed || this.timer === null) return;
    const now = this.deps.now(), st = this.doc.settings, budget = st.board.budgetPerMin;
    this.boardReq = this.boardReq.filter(t => now - t < 60_000);
    if (this.boardBusy.size >= 2) return;
    /* the Dashboard market loads first and keeps its share of the request limit */
    if (this.loader.inflight(st.symbol) || MS_TFS.some(tf => this.loader.due(st.symbol, tf, false))) return;
    const need = neededTfs(st), key = this.boardKey();
    /* settings changed: re-evaluate from cached candles (no request) */
    for (const [sym, row] of this.board) if (row.key !== key && !this.boardBusy.has(sym)) this.evaluateBoard(sym);
    const list = this.deps.instruments().filter(i => i.symbol !== st.symbol && !this.boardBusy.has(i.symbol));
    const order = list.map((i, idx) => ({ i, idx, at: this.board.get(i.symbol)?.evaluatedAt ?? 0 })).sort((a, b) => a.at - b.at || a.idx - b.idx);
    for (const { i } of order) {
      const due = need.filter(tf => this.loader.due(i.symbol, tf, false));
      if (!due.length) {
        /* candles are current; re-evaluate when new data arrived elsewhere or the price stream moved on */
        const row = this.board.get(i.symbol);
        if (!row || row.dataVersion !== this.loader.version(i.symbol) || now - row.evaluatedAt >= 30_000) { this.evaluateBoard(i.symbol); this.emit(); }
        continue;
      }
      if (this.boardReq.length + due.length > budget) return; /* wait for budget: the oldest-read market keeps its turn */
      for (let k = 0; k < due.length; k++) this.boardReq.push(now);
      const sym = i.symbol;
      this.boardBusy.add(sym);
      this.emit();
      void Promise.all(due.map(tf => this.loader.load(sym, tf))).then(() => {
        this.boardBusy.delete(sym);
        if (this.disposed) return;
        this.evaluateBoard(sym); this.emit();
      });
      return;
    }
  }

  private boardState(): BoardState {
    const st = this.doc.settings, now = this.deps.now(), nowSec = Math.floor(now / 1000), leanMin = st.board.leanMin;
    const entries: BoardEntry[] = this.deps.instruments().map(inst => {
      const selected = inst.symbol === st.symbol;
      const sig = selected ? this.reading?.signal ?? null : this.board.get(inst.symbol)?.signal ?? null;
      const m15 = selected ? this.core?.series.M15 ?? null : this.board.get(inst.symbol)?.m15 ?? null;
      const evaluatedAt = selected ? (this.reading ? this.core?.computedAt ?? null : null) : this.board.get(inst.symbol)?.evaluatedAt ?? null;
      let qr: QuoteRead = { price: null, at: 0, state: 'UNAVAILABLE' };
      try { qr = quoteRead(this.deps.quote(inst.symbol), now); } catch { /* no price */ }
      const reading = boardReadingOf(sig, leanMin, nowSec);
      return {
        symbol: inst.symbol, name: inst.name, category: inst.category ?? '', digits: inst.digits, reading,
        confidence: reading.kind === 'INSUFFICIENT DATA' || reading.kind === 'STALE' || reading.kind === 'QUEUED' ? null : sig?.confidence ?? null,
        band: reading.kind === 'INSUFFICIENT DATA' || reading.kind === 'STALE' || reading.kind === 'QUEUED' ? null : sig?.band ?? null,
        tf: sig?.tf ?? st.signalTf, price: qr.price, quoteState: qr.state, quoteAt: qr.at, move: movementOf(m15),
        trend: sig?.trend ?? 'UNKNOWN', htf: sig?.htfAlignment ?? 'N/A', candleT: sig?.candleT ?? null, evaluatedAt, selected,
        loading: selected ? this.loader.inflight(inst.symbol) : this.boardBusy.has(inst.symbol)
      };
    });
    entries.sort((a, b) => boardRank(a.reading, a.confidence) - boardRank(b.reading, b.confidence) || a.symbol.localeCompare(b.symbol));
    return { entries, evaluated: entries.filter(e => e.reading.kind !== 'QUEUED').length, total: entries.length, used: this.boardReq.filter(t => now - t < 60_000).length, budget: st.board.budgetPerMin, scanning: [...this.boardBusy], leanMin };
  }

  /** Recompute after new candles / quote changes; record history and alerts. */
  private recompute(newData = true): void {
    if (this.disposed) return;
    if (newData) { this.core = null; }
    const core = this.coreOf();
    if (core) {
      const r = this.readingOf(core);
      const loading = MS_TFS.some(tf => core.series[tf].status === 'LOADING');
      if (!loading) this.record(r);
    }
    this.emit();
  }

  private record(r: PsReading): void {
    const s = r.signal, st = this.doc.settings;
    const last = this.doc.history.find(h => h.symbol === s.symbol && h.tf === s.tf);
    const actionable = s.direction === 'BUY' || s.direction === 'SELL';
    /* one entry per change of reading (a BUY run is one record; its end is recorded as the following WAIT) */
    if (last && last.direction === s.direction) return;
    if (!actionable && !st.history.recordWait && !(last && (last.direction === 'BUY' || last.direction === 'SELL'))) return;
    const agree = s.factors.filter(f => f.stance === 'AGREES').length, evald = s.factors.filter(f => f.available && f.stance !== 'QUALITY').length;
    const t = r.targets, strategy = readMaStrategy(this.core?.analyses[s.tf].maStrategy);
    const e: HistEntry = {
      id: newId(this.deps.now()), at: this.deps.now(), symbol: s.symbol, tf: s.tf, direction: s.direction, lean: s.lean, confidence: s.confidence, band: s.band,
      candleT: s.candleT, close: s.close, condition: this.core?.analyses[s.tf].regime.id ?? 'UNKNOWN', agreement: `${agree} of ${evald} directional factors agree`, htf: s.htfAlignment,
      ...(strategy ? { maStrategy: strategy } : {}),
      explanation: s.why.slice(0, 8).map(x => cleanText(x, 300)), quality: s.quality,
      factors: s.factors.map(f => ({ id: f.id, value: f.value === null ? null : Math.round(f.value * 1000) / 1000, points: f.points })),
      levels: t.available && t.entryRef !== null && t.invalidation !== null && t.targets[0] && t.targets[1] ? { entry: t.entryRef, invalidation: t.invalidation, t1: t.targets[0].price, t2: t.targets[1].price } : null,
      engine: PS_ENGINE, settings: settingsHash(st)
    };
    this.doc = { ...this.doc, history: [e, ...this.doc.history].slice(0, st.history.max) };
    this.save();
    if (actionable && st.alerts.notify && s.confidence !== null && s.confidence >= st.alerts.minConfidence) {
      const title = `Pro Scalper · ${s.symbol} ${TF_LABEL[s.tf]} ${s.direction}`;
      const body = `${s.headline} Analysis only — not a trading instruction; confidence is not a probability.`;
      this.lastAlert = `${title} — ${new Date(this.deps.now()).toISOString().slice(11, 19)} UTC`;
      try { this.deps.notify(title, body.slice(0, 220)); } catch { /* notification refused */ }
    }
  }

  private build(): PsSnapshot {
    const core = this.coreOf();
    let live: PsLive | null = null, reading: PsReading | null = null;
    if (core) {
      reading = this.readingOf(core);
      const now = this.deps.now(), nowSec = Math.floor(now / 1000);
      const { q, spread } = this.quoteNow(core.symbol);
      const status = Object.fromEntries(MS_TFS.map(tf => [tf, dataStatus(core.series[tf], q, nowSec)])) as Record<MsTf, { status: DataStatus; why: string }>;
      const S = this.doc.settings.signalTf;
      const daily = dailyRange(core.series.D1, q, nowSec);
      const price = q.price;
      const change = price !== null && daily.prevClose ? ((price - daily.prevClose) / daily.prevClose) * 100 : null;
      const fetched = MS_TFS.map(tf => core.series[tf].fetchedAt ?? 0).filter(x => x > 0);
      live = {
        quote: q, spread, status, topStatus: status[S].status, prevClose: daily.prevClose, change, price,
        session: dominantSession(sessionStates(now)), provider: core.series[S].source, lastUpdate: fetched.length ? Math.max(...fetched) : null, loading: this.loader.inflight(core.symbol), now
      };
    }
    return {
      v: this.version, settings: this.doc.settings, instruments: this.deps.instruments(), core, reading, live, history: this.doc.history, legacy: this.legacy,
      note: this.note, running: this.timer !== null, stats: { ...this.loader.stats }, lastAlert: this.lastAlert, canOpenMarketState: typeof this.deps.openMarketState === 'function', board: this.boardState()
    };
  }

  /* ---------------- actions ---------------- */
  settings(): PsSettings { return this.doc.settings; }
  setMode(mode: PsSettings['mode']): void { if (mode !== this.doc.settings.mode) { this.doc = { ...this.doc, settings: { ...this.doc.settings, mode } }; this.save(); this.emit(); } }
  setSymbol(symbol: string): boolean {
    if (!this.deps.instruments().some(i => i.symbol === symbol)) return false;
    if (symbol === this.doc.settings.symbol) return true;
    this.doc = { ...this.doc, settings: { ...this.doc.settings, symbol } }; this.save();
    this.core = null; this.reading = null;
    this.subscribeTicks();
    if (this.timer !== null) this.tick(true); else this.emit();
    return true;
  }
  setSignalTf(tf: SignalTf): void { this.update({ ...this.doc.settings, signalTf: tf }); }
  setChartTf(tf: ChartTf): void { if (tf !== this.doc.settings.chartTf) { this.doc = { ...this.doc, settings: { ...this.doc.settings, chartTf: tf } }; this.save(); this.emit(); } }
  setLayer(layer: keyof PsSettings['layers'], on: boolean): void { this.doc = { ...this.doc, settings: { ...this.doc.settings, layers: { ...this.doc.settings.layers, [layer]: on } } }; this.save(); this.emit(); }
  /** Validated settings; returns the errors (nothing is saved when there are any). */
  update(next: PsSettings): string[] {
    const errs = settingsErrors(next);
    if (errs.length) return errs;
    const symChanged = next.symbol !== this.doc.settings.symbol;
    this.doc = { ...this.doc, settings: next, history: this.doc.history.slice(0, next.history.max) };
    this.save();
    this.core = null; this.reading = null;
    if (symChanged) this.subscribeTicks();
    if (this.timer !== null && symChanged) this.tick(true); else this.recompute(false);
    return [];
  }
  resetSettings(): void { const keep = { mode: this.doc.settings.mode, symbol: this.doc.settings.symbol }; this.update({ ...DEFAULT_SETTINGS, ...keep }); }
  refresh(): void { const sym = this.doc.settings.symbol; if (!sym) return; const p = this.loader.loadAll(sym, true); this.emit(); void p.then(() => { if (this.doc.settings.symbol === sym) this.recompute(); }); }
  /** Delete history entries (all when ids is null). The page asks for confirmation first. */
  deleteHistory(ids: readonly string[] | null): number {
    const before = this.doc.history.length;
    this.doc = { ...this.doc, history: ids === null ? [] : this.doc.history.filter(h => !ids.includes(h.id)) };
    this.save(); this.emit();
    return before - this.doc.history.length;
  }
  /** The technical-signal card of a market from the app's scan; null when the app provides none. */
  technical(symbol: string): TechCard | null { try { return this.deps.technical?.(symbol) ?? null; } catch { return null; } }
  get hasTechnical(): boolean { return typeof this.deps.technical === 'function'; }
  openMarketState(): void { try { this.deps.openMarketState?.(this.doc.settings.symbol); } catch { /* navigation unavailable */ } }
}
