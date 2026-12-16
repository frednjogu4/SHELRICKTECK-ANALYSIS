/*
 * Calculator Lab store: preferences, calculation history, templates, saved
 * formulas, favourites (localStorage `shelricktech-calclab-v1`), the candle
 * loader (the Market State loader over the app's own history path) and the
 * read-only data context handed to calculators.
 *
 * User data is never discarded silently: an unreadable stored document is
 * copied to `shelricktech-calclab-v1-unreadable` before a new one is started,
 * and history is deleted only through deleteHistory(), which the UI calls
 * after an explicit confirmation.
 */
import { MsLoader, sourceLabel } from '../marketstate/data.ts';
import { MS_TF, type MsSeries, type MsTf } from '../marketstate/types.ts';
import { CALCLAB_VERSION, calcById } from './registry.ts';
import { quoteState, specOf } from './market.ts';
import { readPaperHistory } from './paperhistory.ts';
import type { CalcCtx, CalcDef, CalcResult, HistoryEntry, MsInstrumentInfo, QuoteInfo, SavedFormula, Template, Values } from './types.ts';

export const CALCLAB_KEY = 'shelricktech-calclab-v1';
export const CALCLAB_SCHEMA = 'calclab-v1';
export const MAX_HISTORY = 500, MAX_TEMPLATES = 100, MAX_FORMULAS = 50, MAX_RECENT = 8, MAX_AUDIT = 200;

export type LabMode = 'lab' | 'classic';
export interface LabPrefs { readonly mode: LabMode; readonly favourites: readonly string[]; readonly recent: readonly string[] }
export interface AuditEntry { readonly at: number; readonly calcId: string; readonly version: string; readonly ms: number; readonly outcome: 'OK' | 'INVALID' | 'PENDING' | 'ERROR' }

export interface CalcLabDeps {
  instruments(): readonly MsInstrumentInfo[];
  /** The app's candle history path (as for Market State); rejects when unavailable. */
  candles(symbol: string, granularity: number, count: number): Promise<unknown>;
  /** The app's price stream for a symbol (epoch ms; 0 = none). */
  quote(symbol: string): { price: number | null; at: number };
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  now(): number;
  download?(name: string, mime: string, text: string): void;
  copy?(text: string): Promise<boolean>;
}

interface Doc { schema: string; prefs: LabPrefs; history: HistoryEntry[]; templates: Template[]; formulas: SavedFormula[] }
const DEFAULT_PREFS: LabPrefs = { mode: 'lab', favourites: [], recent: [] };
const cleanText = (v: unknown, n: number) => String(v ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').slice(0, n);
const isStrRec = (o: unknown): o is Record<string, string> => !!o && typeof o === 'object' && !Array.isArray(o) && Object.values(o as object).every(x => typeof x === 'string');

/** Strict reading of a stored document: malformed entries are dropped, the rest kept. */
export function readDoc(raw: string | null): { doc: Doc; problem: string | null } {
  const empty: Doc = { schema: CALCLAB_SCHEMA, prefs: DEFAULT_PREFS, history: [], templates: [], formulas: [] };
  if (!raw) return { doc: empty, problem: null };
  let o: unknown;
  try { o = JSON.parse(raw); } catch { return { doc: empty, problem: 'unreadable' }; }
  const d = o as Partial<Doc>;
  if (!d || typeof d !== 'object' || d.schema !== CALCLAB_SCHEMA) return { doc: empty, problem: 'unknown format' };
  const p = (d.prefs ?? {}) as Partial<LabPrefs>;
  const ids = (xs: unknown) => (Array.isArray(xs) ? xs.filter((x): x is string => typeof x === 'string' && !!calcById(x)).slice(0, 100) : []);
  const prefs: LabPrefs = { mode: p.mode === 'classic' ? 'classic' : 'lab', favourites: ids(p.favourites), recent: ids(p.recent).slice(0, MAX_RECENT) };
  const history = (Array.isArray(d.history) ? d.history : []).filter((h): h is HistoryEntry => !!h && typeof h.id === 'string' && typeof h.calcId === 'string' && typeof h.at === 'number' && isStrRec(h.inputs) && Array.isArray(h.results)).slice(0, MAX_HISTORY);
  const templates = (Array.isArray(d.templates) ? d.templates : []).filter((t): t is Template => !!t && typeof t.id === 'string' && typeof t.calcId === 'string' && isStrRec(t.inputs)).slice(0, MAX_TEMPLATES);
  const formulas = (Array.isArray(d.formulas) ? d.formulas : []).filter((f): f is SavedFormula => !!f && typeof f.id === 'string' && typeof f.expr === 'string' && typeof f.vars === 'string').slice(0, MAX_FORMULAS);
  return { doc: { schema: CALCLAB_SCHEMA, prefs, history, templates, formulas }, problem: null };
}

let seq = 0;
const newId = (p: string, now: number) => `${p}-${now.toString(36)}-${(seq = (seq + 1) % 1e6).toString(36)}`;

export interface LabSnapshot {
  readonly v: number;
  readonly prefs: LabPrefs;
  readonly history: readonly HistoryEntry[];
  readonly templates: readonly Template[];
  readonly formulas: readonly SavedFormula[];
  readonly persist: string | null;
  readonly audit: readonly AuditEntry[];
  readonly lastCalcAt: number | null;
}

export class CalcLabStore {
  readonly deps: CalcLabDeps;
  readonly loader: MsLoader;
  private doc: Doc;
  private persistNote: string | null = null;
  private audit: AuditEntry[] = [];
  private lastCalcAt: number | null = null;
  private version = 0;
  private snap: LabSnapshot | null = null;
  private readonly listeners = new Set<() => void>();
  private running = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private wanted: { symbol: string; tf: MsTf }[] = [];
  private disposed = false;

  constructor(deps: CalcLabDeps) {
    this.deps = deps;
    /* minBars 1: each calculator applies its own minimum and refuses below it */
    this.loader = new MsLoader({ candles: (s, g, n) => deps.candles(s, g, n), now: () => deps.now(), minBars: () => 1, freshnessPeriods: () => 3 });
    let raw: string | null = null;
    try { raw = deps.storage?.getItem(CALCLAB_KEY) ?? null; } catch { this.persistNote = 'Browser storage is not available: history and templates last for this visit only.'; }
    const { doc, problem } = readDoc(raw);
    this.doc = doc;
    if (problem && raw) {
      try { deps.storage?.setItem(CALCLAB_KEY + '-unreadable', raw); this.persistNote = `The stored Calculator Lab data was ${problem}; it was kept as a copy (${CALCLAB_KEY}-unreadable) and a new history was started.`; }
      catch { this.persistNote = `The stored Calculator Lab data was ${problem} and could not be copied; it was left untouched and nothing will be saved this visit.`; this.readOnly = true; }
    }
  }
  private readOnly = false;

  readonly subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  readonly getSnapshot = (): LabSnapshot => {
    if (!this.snap) this.snap = { v: this.version, prefs: this.doc.prefs, history: this.doc.history, templates: this.doc.templates, formulas: this.doc.formulas, persist: this.persistNote, audit: this.audit, lastCalcAt: this.lastCalcAt };
    return this.snap;
  };
  private emit(): void { this.version++; this.snap = null; for (const fn of [...this.listeners]) fn(); }

  private save(): void {
    if (this.readOnly) return;
    try { this.deps.storage?.setItem(CALCLAB_KEY, JSON.stringify(this.doc)); if (this.persistNote?.startsWith('Saving failed')) this.persistNote = null; }
    catch (e) { this.persistNote = `Saving failed (${cleanText((e as Error)?.message, 60)}): recent changes are kept for this visit only.`; }
  }
  private update(fn: (d: Doc) => Doc): void { this.doc = fn(this.doc); this.save(); this.emit(); }

  /* ---------------- preferences ---------------- */
  prefs(): LabPrefs { return this.doc.prefs; }
  setMode(mode: LabMode): void { if (mode !== this.doc.prefs.mode) this.update(d => ({ ...d, prefs: { ...d.prefs, mode } })); }
  toggleFavourite(calcId: string): void {
    if (!calcById(calcId)) return;
    this.update(d => { const f = d.prefs.favourites.includes(calcId) ? d.prefs.favourites.filter(x => x !== calcId) : [...d.prefs.favourites, calcId]; return { ...d, prefs: { ...d.prefs, favourites: f } }; });
  }
  touchRecent(calcId: string): void {
    if (!calcById(calcId) || this.doc.prefs.recent[0] === calcId) return;
    this.update(d => ({ ...d, prefs: { ...d.prefs, recent: [calcId, ...d.prefs.recent.filter(x => x !== calcId)].slice(0, MAX_RECENT) } }));
  }

  /* ---------------- history ---------------- */
  addHistory(calc: CalcDef, inputs: Values, res: CalcResult): HistoryEntry | null {
    if (!res.ok) return null;
    const now = this.deps.now();
    const h: HistoryEntry = {
      id: newId('H', now), calcId: calc.id, calcName: calc.name, version: calc.version, inputs: { ...inputs },
      inputRows: res.inputs.slice(0, 40), results: res.results.slice(0, 30), instrument: res.instrument ?? null, tf: res.tf ?? null,
      sources: (res.sources ?? []).slice(0, 8), at: now, favourite: false
    };
    this.update(d => ({ ...d, history: [h, ...d.history].slice(0, MAX_HISTORY) }));
    return h;
  }
  toggleHistoryFavourite(id: string): void { this.update(d => ({ ...d, history: d.history.map(h => (h.id === id ? { ...h, favourite: !h.favourite } : h)) })); }
  /** Deletes the given entries. The UI calls this only after the user confirmed. */
  deleteHistory(ids: readonly string[]): number {
    const set = new Set(ids);
    const before = this.doc.history.length;
    this.update(d => ({ ...d, history: d.history.filter(h => !set.has(h.id)) }));
    return before - this.doc.history.length;
  }

  /* ---------------- templates & formulas ---------------- */
  addTemplate(calc: CalcDef, name: string, inputs: Values): Template {
    const t: Template = { id: newId('T', this.deps.now()), name: cleanText(name, 60).trim() || calc.name, calcId: calc.id, inputs: { ...inputs }, at: this.deps.now() };
    this.update(d => ({ ...d, templates: [t, ...d.templates].slice(0, MAX_TEMPLATES) }));
    return t;
  }
  deleteTemplate(id: string): void { this.update(d => ({ ...d, templates: d.templates.filter(t => t.id !== id) })); }
  saveFormula(name: string, expr: string, vars: string): SavedFormula {
    const f: SavedFormula = { id: newId('F', this.deps.now()), name: cleanText(name, 60).trim() || 'Formula', expr: String(expr).slice(0, 600), vars: String(vars).slice(0, 3000), at: this.deps.now() };
    this.update(d => ({ ...d, formulas: [f, ...d.formulas.filter(x => x.name !== f.name)].slice(0, MAX_FORMULAS) }));
    return f;
  }
  deleteFormula(id: string): void { this.update(d => ({ ...d, formulas: d.formulas.filter(f => f.id !== id) })); }

  /* ---------------- calculation & audit ---------------- */
  run(calc: CalcDef, values: Values): CalcResult {
    const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    let res: CalcResult;
    try { res = calc.compute(values, this.ctx()); }
    catch (e) {
      res = { ok: false, errors: [`The calculation failed unexpectedly (${cleanText((e as Error)?.message, 120)}). Nothing was computed.`], inputs: [], formula: [], steps: [], results: [], interpretation: '', quality: { missing: [], assumptions: [], limitations: [] }, rounding: '' };
    }
    const ms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
    const outcome: AuditEntry['outcome'] = res.ok ? 'OK' : res.pending ? 'PENDING' : res.errors.some(x => x.startsWith('The calculation failed unexpectedly')) ? 'ERROR' : 'INVALID';
    const last = this.audit[0];
    if (!(last && last.calcId === calc.id && last.outcome === outcome && outcome !== 'OK' && this.deps.now() - last.at < 2000)) {
      this.audit = [{ at: this.deps.now(), calcId: calc.id, version: calc.version, ms: Math.round(ms * 100) / 100, outcome }, ...this.audit].slice(0, MAX_AUDIT);
    }
    if (res.ok) this.lastCalcAt = this.deps.now();
    this.snap = null;
    return res;
  }

  /* ---------------- data ---------------- */
  instruments(): readonly MsInstrumentInfo[] { try { return this.deps.instruments(); } catch { return []; } }
  quote(symbol: string): QuoteInfo {
    let q: { price: number | null; at: number } = { price: null, at: 0 };
    try { q = this.deps.quote(symbol); } catch { /* unavailable */ }
    const price = typeof q.price === 'number' && Number.isFinite(q.price) && q.price > 0 ? q.price : null;
    return { price, at: q.at || 0, state: quoteState(price, q.at || 0, this.deps.now()), provider: 'App price stream' };
  }
  ctx(): CalcCtx {
    const list = this.instruments();
    const by = new Map(list.map(i => [i.symbol, i] as const));
    return {
      now: this.deps.now(),
      instruments: () => list,
      instrument: s => by.get(s) ?? null,
      spec: s => specOf(by.get(s) ?? null),
      quote: s => this.quote(s),
      series: (s, tf) => this.series(s, tf),
      formulas: this.doc.formulas,
      paperHistory: () => readPaperHistory(this.deps.storage)
    };
  }
  series(symbol: string, tf: MsTf): MsSeries { return this.loader.series(symbol, tf); }
  /** Declare the series the open calculator needs; they are requested (cached, de-duplicated) while the lab runs. */
  want(needs: readonly { symbol: string; tf: MsTf }[]): void {
    const inst = new Set(this.instruments().filter(i => i.candles).map(i => i.symbol));
    this.wanted = needs.filter(n => inst.has(n.symbol)).slice(0, 7);
    if (this.running) this.pump();
  }
  private pump(): void {
    if (this.disposed) return;
    for (const n of this.wanted) {
      const tf = MS_TF[n.tf].native ? n.tf : (MS_TF[n.tf].from as MsTf);
      if (this.loader.due(n.symbol, tf)) void this.loader.load(n.symbol, tf).then(() => this.emit());
    }
  }
  loadStats() { return this.loader.stats; }
  sourceOf(s: MsSeries): string { return s.source ?? sourceLabel(''); }

  start(): void {
    if (this.running || this.disposed) return;
    this.running = true;
    this.pump();
    this.timer = setInterval(() => { this.pump(); this.emit(); }, 15_000);
  }
  stop(): void { this.running = false; if (this.timer) clearInterval(this.timer); this.timer = null; }
  isRunning(): boolean { return this.running; }
  dispose(): void { this.stop(); this.disposed = true; this.loader.dispose(); this.listeners.clear(); }
  versionLabel(): string { return CALCLAB_VERSION; }
}
