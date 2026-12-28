/*
 * Chart Desk store: workspace document, per-pane runtime (data, viewport,
 * derived overlays), drawings, markers, the right / bottom panel models and
 * the refresh cycle. React reads snapshots (useSyncExternalStore); the canvas
 * panes draw imperatively from the same snapshot and talk to each other
 * through the crosshair / time buses without re-rendering React.
 *
 * Read-only by construction: the only outbound calls are the candle reads of
 * the data layer (and the Timeframe Strength Matrix through the same budget).
 */
import type { Bar, BottomTab, ChartType, DeskDoc, DrawKind, Drawing, GridId, IndKind, IndicatorInst, PaneCfg, RightTab, SmcLayer, SourcePref, TfId, UiCfg, Workspace } from './types.ts';
import { GRID_PANES } from './types.ts';
import { DeskData, chooseSource, marketOpen, PAGE_TIERS, type DataDeps, type SeriesView, type Quote, type DataStats } from './data.ts';
import { buildInstruments, resolveInstrument, type CatalogueItem, type DeskInstrument } from './instruments.ts';
import { TF } from './timeframes.ts';
import { IND_DEFS, compute, heikinAshi, newIndicator, type IndOut } from './indicators.ts';
import { analyzeSmc, type SmcResult } from './smc.ts';
import { chartIntel, type Intel, type IntelNews } from './intel.ts';
import * as W from './workspace.ts';
import * as D from './drawings.ts';
import type { Marker, PriceLevel, Viewport } from './render.ts';
import { trendViewFor } from './trendview.ts';
import { maViewFor } from './mawview.ts';
import { buildMatrix, type MatrixView } from '../strategy/matrix.ts';
import { matrixConfig } from '../strategy/matrix.ts';
import type { RawCache } from '../strategy/store.ts';
import type { StrategyConfig } from '../strategy/config.ts';

export interface AlertLike { readonly id: string; readonly instrument: string; readonly title: string; readonly explanation: string; readonly status: string; readonly kind: string; readonly timeframe: string; readonly direction: string | null; readonly createdAt: number; readonly updatedAt: number; readonly sourceEngine: string; readonly demo?: boolean | undefined }
export interface CalendarLike { readonly t?: unknown; readonly country?: unknown; readonly event?: unknown; readonly impact?: unknown; readonly forecast?: unknown; readonly previous?: unknown; readonly actual?: unknown }
export interface WatchRowLike { readonly display: string; readonly last: number | null; readonly change: number | null; readonly market: string; readonly quoteSource: string }

export interface DeskDeps {
  readonly catalogue: readonly CatalogueItem[];
  app: DataDeps['app'];
  mt5: DataDeps['mt5'];
  mt5Ready(): boolean;
  /** The page's live quote of an app symbol (Deriv public stream). */
  quote(appSymbol: string): { price: number | null; at: number };
  feed(): { status: string; lastTickAt: number };
  /** Existing Watchlist service: the user's current list (display ids) and rows. */
  watchlist(): { name: string; symbols: readonly string[]; rows: readonly WatchRowLike[] } | null;
  /** Existing Sniper Alert Centre ledger. */
  alerts(): readonly AlertLike[] | null;
  /** Existing economic calendar (the same entries the Command Centre and Sniper read). */
  calendar(): { entries: readonly CalendarLike[] | null; source: string; error: string };
  storage: Storage | null;
  visible(): boolean;
  now(): number;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(id: unknown): void;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
  nav(target: 'sniper' | 'news' | 'signals' | 'trade' | 'watch', symbol: string | null): void;
  /** One candle data layer shared with other screens (one request budget for the page). Not disposed by this store. */
  readonly sharedData?: DeskData | undefined;
}

export interface QuoteInfo {
  readonly price: number | null;
  readonly at: number;
  readonly state: 'LIVE' | 'DELAYED' | 'CLOSED' | 'NO QUOTE';
  readonly provider: string;
  readonly change: number | null;
  readonly changePct: number | null;
  readonly changeBasis: string;
}

export interface PaneView {
  readonly index: number;
  readonly cfg: PaneCfg;
  readonly inst: DeskInstrument | null;
  readonly series: SeriesView;
  readonly sourceReason: string;
  readonly display: readonly Bar[];
  readonly overlays: readonly { readonly inst: IndicatorInst; readonly out: IndOut }[];
  readonly subs: readonly { readonly inst: IndicatorInst; readonly out: IndOut }[];
  readonly smc: SmcResult | null;
  readonly compare: { readonly label: string; readonly closes: readonly (number | null)[]; readonly status: string; readonly feed: string; readonly note: string } | null;
  readonly markers: readonly Marker[];
  /** MEGA PRO trend plan levels (entry / SL / TP) for the latest confirmed closed-candle setup; [] otherwise. */
  readonly trendLevels: readonly PriceLevel[];
  /** MA-crossover monitor lines (blue fast / white slow EMA 9/21 by default), aligned to closed bars; [] when unavailable. */
  readonly maFast: readonly (number | null)[];
  readonly maSlow: readonly (number | null)[];
  readonly drawings: readonly Drawing[];
  readonly drawingKey: string;
  readonly quote: QuoteInfo;
  readonly marketOpen: boolean;
  readonly canLoadMore: boolean;
}

export interface MarkerDetail { readonly pane: number; readonly kind: Marker['kind']; readonly title: string; readonly rows: readonly [string, string][]; readonly link: 'sniper' | 'news' }
export interface MtfState { readonly symbol: string; readonly status: 'IDLE' | 'LOADING' | 'READY' | 'ERROR' | 'UNAVAILABLE'; readonly view: MatrixView | null; readonly error: string | null; readonly at: number | null }

export interface DeskSnap {
  readonly version: number;
  readonly running: boolean;
  readonly doc: DeskDoc;
  readonly ws: Workspace;
  readonly instruments: readonly DeskInstrument[];
  readonly panes: readonly PaneView[];
  readonly active: PaneView;
  readonly tool: DrawKind | null;
  readonly selected: { readonly pane: number; readonly id: string } | null;
  readonly detail: MarkerDetail | null;
  readonly flash: { readonly id: number; readonly tone: 'good' | 'warn' | 'bad'; readonly text: string } | null;
  readonly note: string | null;
  readonly mtf: MtfState;
  readonly intel: Intel | null;
  readonly news: readonly IntelNews[];
  readonly newsMeta: { readonly source: string; readonly error: string; readonly loaded: boolean };
  readonly stats: DataStats;
  readonly renderMs: number | null;
  readonly watch: { readonly name: string; readonly rows: readonly { readonly id: string; readonly name: string; readonly price: number | null; readonly change: number | null; readonly market: string; readonly source: string }[] } | null;
  readonly mt5: boolean;
  readonly feed: { readonly status: string; readonly lastTickAt: number };
  readonly now: number;
}

export const REFRESH_MS = 5000;
export const TICK_THROTTLE_MS = 500;
export const LIVE_TICK_MS = 15_000;
export const DELAYED_TICK_MS = 60_000;
export const MTF_TTL_MS = 5 * 60_000;

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const str = (v: unknown, n = 120): string => String(v ?? '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, n);

interface PaneRt { n: number; vp: Viewport | null; vpKey: string }

export class DeskStore {
  readonly data: DeskData;
  readonly instruments: DeskInstrument[];
  private doc: DeskDoc;
  private drawings: D.DrawingDoc;
  private rt: PaneRt[] = Array.from({ length: W.PANES }, () => ({ n: PAGE_TIERS[0] as number, vp: null, vpKey: '' }));
  private readonly listeners = new Set<() => void>();
  private snap: DeskSnap | null = null;
  private version = 0;
  private running = false;
  private timer: unknown = null;
  private saveTimer: unknown = null;
  private tickTimer: unknown = null;
  private tool: DrawKind | null = null;
  private selected: { pane: number; id: string } | null = null;
  private detail: MarkerDetail | null = null;
  private flashMsg: DeskSnap['flash'] = null;
  private flashSeq = 0;
  private note: string | null;
  private mtf: MtfState = { symbol: '', status: 'IDLE', view: null, error: null, at: null };
  private mtfGen = 0;
  private readonly mtfCache: RawCache = new Map();
  private renderMs: number | null = null;
  private cfgCache: { at: number; cfg: StrategyConfig } | null = null;
  private disposed = false;
  /* crosshair / time buses (no React render) */
  private readonly crossFns = new Set<(src: number, t: number | null) => void>();
  private readonly timeFns = new Set<(src: number, rightT: number, barW: number) => void>();
  private readonly viewFns = new Set<(src: number) => void>();

  readonly deps: DeskDeps;
  constructor(deps: DeskDeps) {
    this.deps = deps;
    this.instruments = buildInstruments(deps.catalogue);
    const known = (s: string) => this.instruments.some(i => i.id === s);
    const now = deps.now();
    const loaded = W.loadDoc(deps.storage, now, known);
    this.doc = loaded.doc; this.note = loaded.note;
    this.drawings = D.loadDrawings(deps.storage, now);
    if (deps.sharedData) { this.data = deps.sharedData; this.offData = deps.sharedData.subscribe(() => this.emit()); }
    else this.data = new DeskData({ app: deps.app, mt5: deps.mt5, mt5Ready: deps.mt5Ready, now: deps.now, setTimeout: deps.setTimeout }, () => this.emit());
  }
  private offData: (() => void) | null = null;

  /* ---------------- subscription ---------------- */
  readonly subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  readonly getSnapshot = (): DeskSnap => { if (!this.snap) this.snap = this.build(); return this.snap; };
  private emit(): void { if (this.disposed) return; this.version++; this.snap = null; for (const fn of this.listeners) fn(); }

  onCross(fn: (src: number, t: number | null) => void): () => void { this.crossFns.add(fn); return () => { this.crossFns.delete(fn); }; }
  cross(src: number, t: number | null): void { if (!this.ws().sync.crosshair && t !== null) return; for (const fn of this.crossFns) fn(src, t); }
  onTime(fn: (src: number, rightT: number, barW: number) => void): () => void { this.timeFns.add(fn); return () => { this.timeFns.delete(fn); }; }
  timeSync(src: number, rightT: number, barW: number): void { if (!this.ws().sync.time) return; for (const fn of this.timeFns) fn(src, rightT, barW); }
  /** A chart repainted with a new viewport (the bottom indicator panel follows the active chart). */
  onView(fn: (src: number) => void): () => void { this.viewFns.add(fn); return () => { this.viewFns.delete(fn); }; }
  viewChanged(src: number): void { for (const fn of this.viewFns) fn(src); }

  /* ---------------- lifecycle ---------------- */
  start(): void {
    if (this.disposed) return;
    if (!this.running) { this.running = true; this.timer = this.deps.setInterval(() => this.cycle(), REFRESH_MS); }
    this.cycle();
    this.emit();
  }
  stop(): void {
    if (this.timer !== null) this.deps.clearInterval(this.timer);
    this.timer = null; this.running = false;
    this.emit();
  }
  dispose(): void {
    this.stop();
    if (this.saveTimer !== null) { this.deps.clearTimeout(this.saveTimer); this.flushSave(); }
    if (this.tickTimer !== null) this.deps.clearTimeout(this.tickTimer);
    this.disposed = true; if (this.offData) { this.offData(); this.offData = null; } else this.data.dispose(); this.listeners.clear(); this.crossFns.clear(); this.timeFns.clear(); this.viewFns.clear();
  }
  /** A new price tick on the page (throttled). */
  onTick(): void {
    if (!this.running || this.tickTimer !== null) return;
    this.tickTimer = this.deps.setTimeout(() => { this.tickTimer = null; this.emit(); }, TICK_THROTTLE_MS);
  }
  private cycle(): void {
    if (!this.running || !this.deps.visible()) return;
    const ws = this.ws();
    const n = GRID_PANES[ws.grid];
    for (let i = 0; i < n; i++) this.loadPane(i, false);
    /* previous daily close of the active instrument (change %) */
    const act = ws.panes[ws.active] as PaneCfg;
    const inst = this.inst(act.symbol);
    const src = chooseSource(inst, act.source, this.deps.mt5Ready());
    if (inst && src.source && this.data.due(src.source, inst, 'D1')) void this.data.load(src.source, inst, 'D1', 60);
    if (ws.ui.right && ws.ui.rightTab === 'mtf') this.loadMtf(false);
    this.emit();
  }
  private loadPane(i: number, force: boolean): void {
    const cfg = this.ws().panes[i];
    if (!cfg || cfg.mode !== 'desk') return;
    const inst = this.inst(cfg.symbol);
    const src = chooseSource(inst, cfg.source, this.deps.mt5Ready());
    if (!inst || !src.source) return;
    if (force || this.data.due(src.source, inst, cfg.tf, (this.rt[i] as PaneRt).n)) void this.data.load(src.source, inst, cfg.tf, (this.rt[i] as PaneRt).n, force);
    if (cfg.compare) {
      const ci = this.inst(cfg.compare), cs = chooseSource(ci, 'auto', this.deps.mt5Ready());
      if (ci && cs.source && (force || this.data.due(cs.source, ci, cfg.tf, (this.rt[i] as PaneRt).n))) void this.data.load(cs.source, ci, cfg.tf, (this.rt[i] as PaneRt).n, force);
    }
  }

  /* ---------------- helpers ---------------- */
  ws(): Workspace { return W.currentOf(this.doc); }
  inst(id: string): DeskInstrument | null { return this.instruments.find(i => i.id === id) ?? null; }
  strategyConfig(): StrategyConfig {
    const now = this.deps.now();
    if (!this.cfgCache || now - this.cfgCache.at > 30_000) this.cfgCache = { at: now, cfg: matrixConfig(this.deps.storage).config };
    return this.cfgCache.cfg;
  }
  viewport(i: number): Viewport | null { return this.rt[i]?.vp ?? null; }
  setViewport(i: number, vp: Viewport, key: string): void { const r = this.rt[i]; if (r) { r.vp = vp; r.vpKey = key; } }
  viewportKey(i: number): string { return this.rt[i]?.vpKey ?? ''; }
  reportRender(ms: number): void { this.renderMs = Math.round(ms * 10) / 10; }

  private setWs(w: Workspace, persist = true): void {
    this.doc = W.replaceCurrent(this.doc, { ...w, updatedAt: this.deps.now() });
    if (persist) this.scheduleSave();
    this.emit();
  }
  private scheduleSave(): void {
    if (this.saveTimer !== null) this.deps.clearTimeout(this.saveTimer);
    this.saveTimer = this.deps.setTimeout(() => { this.saveTimer = null; this.flushSave(); }, 300);
  }
  private flushSave(): void { const err = W.saveDoc(this.deps.storage, this.doc); if (err) this.flash(err, 'warn'); }
  flash(text: string, tone: 'good' | 'warn' | 'bad' = 'good'): void {
    const id = ++this.flashSeq;
    this.flashMsg = { id, tone, text: str(text, 200) };
    this.emit();
    this.deps.setTimeout(() => { if (this.flashMsg?.id === id) { this.flashMsg = null; this.emit(); } }, 4200);
  }
  private patchPane(i: number, patch: Partial<PaneCfg>): void {
    const ws = this.ws();
    const panes = ws.panes.map((p, k) => (k === i ? { ...p, ...patch } : p));
    this.setWs({ ...ws, panes });
  }
  private patchPanes(fn: (p: PaneCfg, k: number) => PaneCfg): void { const ws = this.ws(); this.setWs({ ...ws, panes: ws.panes.map(fn) }); }

  /* ---------------- actions: panes ---------------- */
  setActive(i: number): void { const ws = this.ws(); if (i === ws.active || i < 0 || i >= GRID_PANES[ws.grid]) return; this.setWs({ ...ws, active: i }); this.selected = null; }
  setSymbol(raw: string, pane?: number): boolean {
    const id = resolveInstrument(this.instruments, raw);
    if (!id) { this.flash(`Unknown instrument “${str(raw, 24)}”.`, 'warn'); return false; }
    const ws = this.ws(), target = pane ?? ws.active;
    if (ws.sync.symbol) this.patchPanes(p => ({ ...p, symbol: id })); else this.patchPane(target, { symbol: id });
    this.rt.forEach(r => { r.vp = null; });
    this.selected = null;
    if (this.mtf.symbol !== id) this.mtf = { symbol: id, status: 'IDLE', view: null, error: null, at: null };
    this.cycle();
    return true;
  }
  setTf(tf: TfId, pane?: number): void {
    const ws = this.ws(), target = pane ?? ws.active;
    if (ws.sync.tf) this.patchPanes(p => ({ ...p, tf })); else this.patchPane(target, { tf });
    if (ws.sync.tf) this.rt.forEach(r => { r.vp = null; r.n = PAGE_TIERS[0] as number; }); else { const r = this.rt[target] as PaneRt; r.vp = null; r.n = PAGE_TIERS[0] as number; }
    this.selected = null;
    this.cycle();
  }
  setChartType(t: ChartType): void { this.patchPane(this.ws().active, { chartType: t }); }
  toggleVolume(): void { const p = this.ws().panes[this.ws().active] as PaneCfg; this.patchPane(this.ws().active, { showVolume: !p.showVolume }); }
  setSource(s: SourcePref): void { this.patchPane(this.ws().active, { source: s }); this.rt[this.ws().active]!.vp = null; this.cycle(); }
  setCompare(raw: string | null): void {
    const ws = this.ws(), p = ws.panes[ws.active] as PaneCfg;
    if (raw === null || raw === '') { this.patchPane(ws.active, { compare: null }); return; }
    const id = resolveInstrument(this.instruments, raw);
    if (!id) { this.flash(`Unknown instrument “${str(raw, 24)}”.`, 'warn'); return; }
    if (id === p.symbol) { this.flash('Choose a different instrument to compare.', 'warn'); return; }
    this.patchPane(ws.active, { compare: id });
    this.cycle();
  }
  setMode(m: 'desk' | 'reference'): void { this.patchPane(this.ws().active, { mode: m }); this.cycle(); }
  toggleSmc(layer: SmcLayer): void { const p = this.ws().panes[this.ws().active] as PaneCfg; this.patchPane(this.ws().active, { smc: { ...p.smc, [layer]: !p.smc[layer] } }); }
  setGrid(g: GridId): void { const ws = this.ws(); this.setWs({ ...ws, grid: g, active: Math.min(ws.active, GRID_PANES[g] - 1) }); this.cycle(); }
  setSync(k: keyof Workspace['sync'], v: boolean): void {
    const ws = this.ws();
    let next: Workspace = { ...ws, sync: { ...ws.sync, [k]: v } };
    const act = ws.panes[ws.active] as PaneCfg;
    if (v && k === 'symbol') next = { ...next, panes: next.panes.map(p => ({ ...p, symbol: act.symbol })) };
    if (v && k === 'tf') next = { ...next, panes: next.panes.map(p => ({ ...p, tf: act.tf })) };
    this.setWs(next);
    if (v && (k === 'symbol' || k === 'tf')) { this.rt.forEach(r => { r.vp = null; }); this.cycle(); }
  }
  setUi(patch: Partial<UiCfg>): void { const ws = this.ws(); this.setWs({ ...ws, ui: { ...ws.ui, ...patch } }); if (patch.rightTab === 'mtf') this.loadMtf(false); }
  setRightTab(t: RightTab): void { this.setUi({ rightTab: t, right: true }); }
  setBottomTab(t: BottomTab): void { this.setUi({ bottomTab: t, bottom: true }); }
  /** Older history: request the next page size (500 → 1000 → 2000 candles). */
  more(i: number): boolean {
    const r = this.rt[i];
    if (!r) return false;
    const next = PAGE_TIERS.find(t => t > r.n);
    if (!next) return false;
    r.n = next;
    this.loadPane(i, false);
    this.emit();
    return true;
  }
  refresh(i?: number): void {
    const ws = this.ws();
    if (i === undefined) for (let k = 0; k < GRID_PANES[ws.grid]; k++) this.loadPane(k, true);
    else this.loadPane(i, true);
    this.emit();
  }

  /* ---------------- indicators ---------------- */
  addIndicator(kind: IndKind, params: Record<string, number> = {}, color?: string): void {
    const ws = this.ws(), p = ws.panes[ws.active] as PaneCfg;
    if (p.indicators.length >= W.MAX_INDICATORS) { this.flash(`At most ${W.MAX_INDICATORS} indicators per chart.`, 'warn'); return; }
    this.patchPane(ws.active, { indicators: [...p.indicators, newIndicator(kind, params, color)] });
  }
  updateIndicator(id: string, patch: { params?: Record<string, number>; color?: string; visible?: boolean }): void {
    const ws = this.ws(), p = ws.panes[ws.active] as PaneCfg;
    this.patchPane(ws.active, {
      indicators: p.indicators.map(x => {
        if (x.id !== id) return x;
        const params = { ...x.params } as Record<string, number>;
        for (const d of IND_DEFS[x.kind].params) { const v = patch.params?.[d.key]; if (fin(v)) params[d.key] = Math.min(d.max, Math.max(d.min, v)); }
        return { ...x, params, color: patch.color && /^#[0-9a-f]{6}$/i.test(patch.color) ? patch.color : x.color, visible: patch.visible ?? x.visible };
      })
    });
  }
  removeIndicator(id: string): void { const ws = this.ws(), p = ws.panes[ws.active] as PaneCfg; this.patchPane(ws.active, { indicators: p.indicators.filter(x => x.id !== id) }); }
  saveTemplate(name: string): void {
    const ws = this.ws(), p = ws.panes[ws.active] as PaneCfg;
    const r = W.saveTemplate(this.doc, name, p.indicators);
    if (!r.ok) { this.flash(r.error, 'warn'); return; }
    this.doc = r.doc; this.scheduleSave(); this.flash(`Template “${str(name, 40)}” saved.`); this.emit();
  }
  applyTemplate(id: string): void {
    const t = this.doc.templates.find(x => x.id === id);
    if (!t) return;
    this.patchPane(this.ws().active, { indicators: t.indicators.map(x => newIndicator(x.kind, x.params as Record<string, number>, x.color)) });
    this.flash(`Template “${t.name}” applied.`);
  }
  deleteTemplate(id: string): void { this.doc = W.deleteTemplate(this.doc, id); this.scheduleSave(); this.emit(); }

  /* ---------------- layouts ---------------- */
  private op(r: W.Op, ok: string): boolean {
    if (!r.ok) { this.flash(r.error, 'warn'); return false; }
    this.doc = r.doc; this.rt.forEach(x => { x.vp = null; }); this.scheduleSave(); this.flash(ok); this.cycle(); return true;
  }
  saveLayoutAs(name: string): boolean { return this.op(W.saveAs(this.doc, name, this.deps.now()), `Layout “${str(name, 40)}” saved.`); }
  renameLayout(id: string, name: string): boolean { return this.op(W.renameLayout(this.doc, id, name, this.deps.now()), 'Layout renamed.'); }
  duplicateLayout(id: string): boolean { return this.op(W.duplicateLayout(this.doc, id, this.deps.now()), 'Layout duplicated.'); }
  deleteLayout(id: string): boolean { return this.op(W.deleteLayout(this.doc, id), 'Layout deleted.'); }
  restoreLayout(id: string): boolean { return this.op(W.restoreLayout(this.doc, id), 'Layout restored.'); }
  saveNow(): void { if (this.saveTimer !== null) this.deps.clearTimeout(this.saveTimer); this.saveTimer = null; const err = W.saveDoc(this.deps.storage, this.doc); this.flash(err ?? 'Layout saved in this browser.', err ? 'warn' : 'good'); }

  /* ---------------- drawings ---------------- */
  setTool(k: DrawKind | null): void { this.tool = k; if (k) this.selected = null; this.emit(); }
  select(pane: number, id: string | null): void { this.selected = id ? { pane, id } : null; this.emit(); }
  private keyOf(i: number): string { const ws = this.ws(), p = ws.panes[i] as PaneCfg; return D.drawingKey(p.symbol, p.tf, ws.sync.drawings); }
  private listOf(i: number): readonly Drawing[] { return this.drawings.byKey[this.keyOf(i)] ?? []; }
  private writeList(i: number, list: readonly Drawing[]): void {
    this.drawings = D.setList(this.drawings, this.keyOf(i), list);
    const err = D.saveDrawings(this.deps.storage, this.drawings);
    if (err) this.flash(err, 'warn');
    this.emit();
  }
  addDrawing(i: number, d: Drawing): void {
    const clean = D.sanitizeDrawing(d, this.deps.now());
    if (!clean) return;
    const list = this.listOf(i);
    if (list.length >= D.MAX_PER_KEY) { this.flash(`At most ${D.MAX_PER_KEY} drawings per chart.`, 'warn'); return; }
    this.writeList(i, [...list, clean]);
    this.selected = { pane: i, id: clean.id };
    this.tool = null;
    this.emit();
  }
  updateDrawing(i: number, d: Drawing): void {
    const clean = D.sanitizeDrawing(d, this.deps.now());
    if (!clean) return;
    const list = this.listOf(i);
    const old = list.find(x => x.id === clean.id);
    if (!old || (old.locked && clean.locked && JSON.stringify(old.pts) !== JSON.stringify(clean.pts))) return;
    this.writeList(i, list.map(x => (x.id === clean.id ? clean : x)));
  }
  patchDrawing(i: number, id: string, patch: Partial<Pick<Drawing, 'color' | 'width' | 'text' | 'hidden' | 'locked'>>): void {
    const d = this.listOf(i).find(x => x.id === id);
    if (d) this.updateDrawing(i, { ...d, ...patch, updatedAt: this.deps.now() });
  }
  deleteDrawing(i: number, id: string): void {
    const d = this.listOf(i).find(x => x.id === id);
    if (!d) return;
    if (d.locked) { this.flash('Unlock the drawing before deleting it.', 'warn'); return; }
    this.writeList(i, this.listOf(i).filter(x => x.id !== id));
    if (this.selected?.id === id) this.selected = null;
    this.emit();
  }
  clearDrawings(i: number): void {
    const keep = this.listOf(i).filter(d => d.locked);
    this.writeList(i, keep);
    this.selected = null;
    this.flash(keep.length ? `Drawings cleared; ${keep.length} locked drawing${keep.length > 1 ? 's' : ''} kept.` : 'Drawings cleared.');
  }
  exportDrawings(i: number): string { return D.exportDrawings(this.keyOf(i), this.listOf(i)); }
  importDrawings(i: number, text: string): void {
    const r = D.importDrawings(text, this.deps.now());
    if (!r.ok) { this.flash('Import refused: ' + r.error, 'bad'); return; }
    const list = [...this.listOf(i), ...r.drawings].slice(0, D.MAX_PER_KEY);
    this.writeList(i, list);
    this.flash(`${r.drawings.length} drawing${r.drawings.length === 1 ? '' : 's'} imported${r.refused ? `; ${r.refused} invalid entr${r.refused === 1 ? 'y' : 'ies'} refused` : ''}.`, r.refused ? 'warn' : 'good');
  }

  /* ---------------- markers ---------------- */
  openMarker(i: number, m: Marker): void {
    if (m.kind === 'alert') {
      const a = (this.deps.alerts() ?? []).find(x => 'a-' + x.id === m.id);
      if (!a) return;
      this.detail = {
        pane: i, kind: 'alert', title: str(a.title, 140), link: 'sniper',
        rows: [['Status', str(a.status, 30)], ['Kind', str(a.kind, 30)], ['Timeframe', str(a.timeframe, 30)], ['Direction (as reported)', a.direction ? str(a.direction, 12) : 'N/A'], ['Created', new Date(a.createdAt).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'], ['Engine', str(a.sourceEngine, 60)], ['Explanation', str(a.explanation, 400)], ...(a.demo ? [['Data', 'DEMO record — not live'] as [string, string]] : [])]
      };
    } else if (m.kind === 'buy' || m.kind === 'sell' || m.kind === 'crossUp' || m.kind === 'crossDown') {
      this.detail = {
        pane: i, kind: m.kind, title: m.label, link: 'sniper',
        rows: [['Reading', m.kind === 'buy' ? 'BUY arrow — MA trend confirmed on this timeframe' : m.kind === 'sell' ? 'SELL arrow — MA trend confirmed on this timeframe' : m.kind === 'crossUp' ? 'Bullish EMA crossover (fast EMA crossed above slow EMA)' : 'Bearish EMA crossover (fast EMA crossed below slow EMA)'], ['Time', new Date(m.t * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'], ['Scope', 'This timeframe only — higher-timeframe confirmation is applied in the Sniper Desk and the signal worker'], ['Engine', 'ma-crossover-trend-v1 — closed candles only; confirmed markers never move after the candle closes']]
      };
    } else {
      const e = this.newsFor(this.inst((this.ws().panes[i] as PaneCfg).symbol)).find(n => 'n-' + n.at + '-' + n.title === m.id);
      if (!e) return;
      const raw = (this.deps.calendar().entries ?? []).find(x => Number(x.t) === e.at && str(x.event) === e.title);
      this.detail = {
        pane: i, kind: 'news', title: e.title, link: 'news',
        rows: [['Currency', e.currency], ['Impact', e.impact], ['Time', new Date(e.at).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'], ['Forecast', str(raw?.forecast, 24) || 'N/A'], ['Previous', str(raw?.previous, 24) || 'N/A'], ['Actual', str(raw?.actual, 24) || 'N/A'], ['Source', str(this.deps.calendar().source, 60) || 'App economic calendar']]
      };
    }
    this.emit();
  }
  closeDetail(): void { this.detail = null; this.emit(); }

  private newsFor(inst: DeskInstrument | null): IntelNews[] {
    if (!inst) return [];
    const cal = this.deps.calendar();
    const out: IntelNews[] = [];
    for (const e of cal.entries ?? []) {
      const t = Number(e.t), cur = str(e.country, 8).toUpperCase();
      if (!fin(t) || t <= 0 || !inst.currencies.includes(cur)) continue;
      out.push({ title: str(e.event, 120), currency: cur, impact: str(e.impact, 12) || 'N/A', at: t });
    }
    return out.sort((a, b) => a.at - b.at).slice(0, 80);
  }
  private markersFor(inst: DeskInstrument | null, bars: readonly Bar[], extra: readonly Marker[] = []): Marker[] {
    if (!inst || !bars.length) return [];
    const out: Marker[] = [];
    const first = (bars[0] as Bar).t, nowSec = Math.floor(this.deps.now() / 1000);
    const keys = new Set([inst.id, ...(inst.appSymbol ? [inst.appSymbol] : []), ...inst.aliases].map(s => s.toUpperCase().replace(/[^A-Z0-9]/g, '')));
    for (const a of this.deps.alerts() ?? []) {
      const k = String(a.instrument || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!keys.has(k)) continue;
      const t = Math.floor(a.createdAt / 1000);
      if (t < first) continue;
      const tone = /INVALID|EXPIRED|STOP/.test(a.status + a.kind) ? '#F0616D' : /CONFIRMED|TARGET|COMPLETED/.test(a.status + a.kind) ? '#2ECC8F' : '#E0B45C';
      out.push({ id: 'a-' + a.id, t, kind: 'alert', color: a.demo ? '#8B95A7' : tone, label: str(a.title, 60), future: false });
      if (out.length > 120) break;
    }
    for (const n of this.newsFor(inst)) {
      const t = Math.floor(n.at / 1000);
      if (t < first) continue;
      out.push({ id: 'n-' + n.at + '-' + n.title, t, kind: 'news', color: /high/i.test(n.impact) ? '#F0616D' : /med/i.test(n.impact) ? '#E0B45C' : '#8B95A7', label: `${n.currency} ${n.title}`, future: t > nowSec });
    }
    for (const m of extra) out.push(m);
    return out;
  }

  /* ---------------- MTF (Timeframe Strength Matrix, same engine) ---------------- */
  loadMtf(force: boolean): void {
    const ws = this.ws(), p = ws.panes[ws.active] as PaneCfg, inst = this.inst(p.symbol);
    const now = this.deps.now();
    if (!inst) return;
    if (!inst.appCandles || !inst.appSymbol) { this.mtf = { symbol: inst.id, status: 'UNAVAILABLE', view: null, error: `The multi-timeframe matrix reads the app's candle history; ${inst.id} has no public candle provider.`, at: null }; this.emit(); return; }
    if (!force && this.mtf.symbol === inst.id && (this.mtf.status === 'LOADING' || (this.mtf.at !== null && now - this.mtf.at < MTF_TTL_MS))) return;
    if (!force && this.mtf.symbol === inst.id && this.mtf.status === 'ERROR' && this.mtf.at !== null && now - this.mtf.at < 60_000) return;
    const gen = ++this.mtfGen;
    this.mtf = { symbol: inst.id, status: 'LOADING', view: this.mtf.symbol === inst.id ? this.mtf.view : null, error: null, at: this.mtf.symbol === inst.id ? this.mtf.at : null };
    this.emit();
    const appSymbol = inst.appSymbol;
    buildMatrix({ candles: (sym, g, count) => this.data.raw(sym, g, count) }, appSymbol, this.deps.storage, Math.floor(now / 1000), this.mtfCache)
      .then(view => { if (gen !== this.mtfGen || this.disposed) return; this.mtf = { symbol: inst.id, status: 'READY', view, error: null, at: this.deps.now() }; this.emit(); })
      .catch(e => { if (gen !== this.mtfGen || this.disposed) return; this.mtf = { symbol: inst.id, status: 'ERROR', view: null, error: str((e as Error)?.message || e, 160), at: this.deps.now() }; this.emit(); });
  }

  /* ---------------- derived views ---------------- */
  private quoteOf(inst: DeskInstrument | null, series: SeriesView): QuoteInfo {
    const now = this.deps.now();
    const open = marketOpen(inst, now);
    let price: number | null = null, at = 0, provider = 'No live price stream for this instrument in the app (MT5 bridge quotes appear in the Watchlist).';
    if (inst?.appSymbol) {
      const q = this.deps.quote(inst.appSymbol);
      if (fin(q.price) && q.price > 0 && q.at > 0) { price = q.price; at = q.at; provider = inst.appCandles ? 'Deriv public tick (display price, not a broker quote)' : 'App price stream'; }
    }
    const state: QuoteInfo['state'] = !price ? 'NO QUOTE' : !open ? 'CLOSED' : now - at <= LIVE_TICK_MS ? 'LIVE' : 'DELAYED';
    /* change vs previous closed UTC daily candle of the same source */
    let change: number | null = null, changePct: number | null = null, basis = 'N/A — no daily candles loaded for this instrument yet.';
    const src = series.source;
    if (inst && src) {
      const d1 = this.data.view(src, inst, 'D1', 60, '', null);
      const prev = d1.bars[d1.closedCount - 1];
      const ref = price ?? series.bars[series.bars.length - 1]?.c ?? null;
      if (prev && fin(ref)) { change = ref - prev.c; changePct = (change / prev.c) * 100; basis = `vs previous closed UTC daily candle (${new Date(prev.t * 1000).toISOString().slice(0, 10)}, close ${prev.c.toFixed(inst.digits)}; ${d1.feed || 'provider candles'})${price ? '' : ' using the last candle close (no live tick)'}`; }
    }
    return { price, at, state, provider, change, changePct, changeBasis: basis };
  }

  private paneView(i: number, ws: Workspace): PaneView {
    const cfg = ws.panes[i] as PaneCfg;
    const inst = this.inst(cfg.symbol);
    const mt5 = this.deps.mt5Ready();
    const src = cfg.mode === 'desk' ? chooseSource(inst, cfg.source, mt5) : { source: null, reason: 'Reference widget mode.' };
    const quote0 = inst?.appSymbol && src.source === 'app' ? this.deps.quote(inst.appSymbol) : null;
    const q: Quote | null = quote0 && fin(quote0.price) ? { price: quote0.price, at: quote0.at, source: 'app' } : null;
    const rt = this.rt[i] as PaneRt;
    const series = this.data.view(src.source, inst, cfg.tf, rt.n, src.reason, q);
    const display = cfg.chartType === 'heikin' ? heikinAshi(series.bars) : series.bars;
    const overlays: { inst: IndicatorInst; out: IndOut }[] = [], subs: { inst: IndicatorInst; out: IndOut }[] = [];
    for (const ind of cfg.indicators) {
      const out = compute(series.bars, ind);
      (IND_DEFS[ind.kind].place === 'overlay' ? overlays : subs).push({ inst: ind, out });
    }
    const anySmc = Object.values(cfg.smc).some(Boolean);
    const smc = series.closed.length && (anySmc || i === ws.active) ? analyzeSmc(cfg.tf, series.closed, series.formingIndex >= 0 ? series.bars[series.formingIndex] as Bar : null, this.strategyConfig()) : null;
    const key = D.drawingKey(cfg.symbol, cfg.tf, ws.sync.drawings);
    let compare: PaneView['compare'] = null;
    if (cfg.compare && cfg.mode === 'desk' && series.bars.length) {
      const ci = this.inst(cfg.compare), cs = chooseSource(ci, 'auto', mt5);
      const cv = this.data.view(cs.source, ci, cfg.tf, rt.n, cs.reason, null);
      if (cv.bars.length) {
        const byT = new Map(cv.bars.map(b => [b.t, b.c]));
        compare = { label: cfg.compare, closes: series.bars.map(b => byT.get(b.t) ?? null), status: cv.status, feed: cv.feed, note: '' };
      } else compare = { label: cfg.compare, closes: [], status: cv.status, feed: cv.feed, note: cv.error || cv.note || cs.reason };
    }
    const trend = trendViewFor(cfg.symbol, cfg.tf, series.closed, this.deps.now());
    const maView = maViewFor(cfg.symbol, cfg.tf, series.closed, series.formingIndex >= 0 ? series.bars[series.formingIndex] as Bar : null, this.deps.now());
    return {
      index: i, cfg, inst, series, sourceReason: src.reason, display, overlays, subs, smc, compare,
      markers: this.markersFor(inst, series.bars, [...trend.markers, ...maView.markers]), drawings: this.drawings.byKey[key] ?? [], drawingKey: key,
      trendLevels: trend.levels, maFast: maView.fast, maSlow: maView.slow,
      quote: this.quoteOf(inst, series), marketOpen: marketOpen(inst, this.deps.now()),
      canLoadMore: series.status !== 'UNAVAILABLE' && PAGE_TIERS.some(t => t > rt.n)
    };
  }

  private build(): DeskSnap {
    const ws = this.ws();
    const count = GRID_PANES[ws.grid];
    const panes: PaneView[] = [];
    for (let i = 0; i < count; i++) panes.push(this.paneView(i, ws));
    const active = panes[Math.min(ws.active, count - 1)] as PaneView;
    const news = this.newsFor(active.inst);
    const cal = this.deps.calendar();
    const intel = active.series.bars.length ? chartIntel(active.cfg.tf, active.series.closed, active.smc, { status: active.series.status, stale: active.series.stale, awaiting: active.series.awaitingProvider, news, nowMs: this.deps.now(), digits: active.inst?.digits ?? 2 }) : null;
    const wl = this.deps.watchlist();
    const watch = wl ? {
      name: wl.name,
      rows: wl.symbols.map(id => {
        const inst = this.inst(id);
        const row = wl.rows.find(r => r.display === id);
        return { id, name: inst?.name ?? id, price: row?.last ?? null, change: row?.change ?? null, market: row?.market ?? 'N/A', source: row?.quoteSource ?? 'NONE' };
      })
    } : null;
    return {
      version: this.version, running: this.running, doc: this.doc, ws, instruments: this.instruments, panes, active,
      tool: this.tool, selected: this.selected, detail: this.detail, flash: this.flashMsg, note: this.note,
      mtf: this.mtf.symbol === active.cfg.symbol ? this.mtf : { symbol: active.cfg.symbol, status: 'IDLE', view: null, error: null, at: null },
      intel, news, newsMeta: { source: cal.source, error: cal.error, loaded: !!cal.entries }, stats: { ...this.data.stats }, renderMs: this.renderMs,
      watch, mt5: this.deps.mt5Ready(), feed: this.deps.feed(), now: this.deps.now()
    };
  }

  nav(target: 'sniper' | 'news' | 'signals' | 'trade' | 'watch'): void {
    const p = this.ws().panes[this.ws().active] as PaneCfg;
    const inst = this.inst(p.symbol);
    this.deps.nav(target, inst?.appSymbol ?? null);
  }
  tfSec(i: number): number { const p = this.ws().panes[i]; return p ? Math.min(TF[p.tf].sec, 2678400) : 3600; }
}
