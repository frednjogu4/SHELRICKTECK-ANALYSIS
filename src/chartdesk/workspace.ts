/*
 * Workspace document: saved chart layouts (grid, eight pane configurations,
 * sync options, panel sizes) and indicator templates. Stored in this browser
 * under a versioned key, like the app's other settings (Watchlist, Sniper
 * Alerts, Strategy Builder); every load and import is re-validated, so a
 * damaged or edited copy can never put an unknown value into the desk.
 */
import type { BottomTab, ChartType, DeskDoc, GridId, IndKind, IndicatorInst, IndicatorTemplate, PaneCfg, RightTab, SmcLayer, SourcePref, SyncCfg, TfId, UiCfg, Workspace } from './types.ts';
import { BOTTOM_TABS, CHART_TYPES, GRIDS, RIGHT_TABS, SMC_LAYERS, STORAGE_KEYS, TF_IDS } from './types.ts';
import { IND_DEFS, newIndicator } from './indicators.ts';
import { cleanColor, cleanText } from './drawings.ts';

export const MAX_LAYOUTS = 20;
export const MAX_TEMPLATES = 20;
export const MAX_INDICATORS = 16;
export const PANES = 8;

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
const pick = <T extends string>(v: unknown, allowed: readonly T[], d: T): T => (typeof v === 'string' && (allowed as readonly string[]).includes(v) ? v as T : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);

export const DEFAULT_SMC: Readonly<Record<SmcLayer, boolean>> = { bos: true, choch: true, swings: false, ob: true, fvg: true, liquidity: false, sweeps: false, eqhl: false, pd: false, sd: false };
const DEFAULT_TFS: readonly TfId[] = ['H1', 'H4', 'M15', 'D1', 'M5', 'H3', 'M1', 'W1'];

let seq = 0;
export function newId(prefix: string): string { seq = (seq + 1) % 1e6; return `${prefix}${Date.now().toString(36)}${seq.toString(36)}`; }

export function defaultIndicators(): IndicatorInst[] {
  return [newIndicator('EMA', { period: 20 }, '#E0B45C'), newIndicator('EMA', { period: 50 }, '#5FC9E0'), newIndicator('EMA', { period: 200 }, '#F0616D')];
}

export function defaultPane(i: number, symbol = 'XAUUSD'): PaneCfg {
  return { symbol, tf: DEFAULT_TFS[i] ?? 'H1', chartType: 'candles', indicators: i === 0 ? defaultIndicators() : [], smc: { ...DEFAULT_SMC }, showVolume: true, source: 'auto', mode: 'desk', compare: null };
}
export const DEFAULT_SYNC: SyncCfg = { symbol: true, crosshair: true, time: false, drawings: false, tf: false };
export const DEFAULT_UI: UiCfg = { left: true, right: true, bottom: true, watch: false, rightW: 340, bottomH: 220, rightTab: 'overview', bottomTab: 'rsi' };

export function defaultWorkspace(now: number, name = 'Main workspace'): Workspace {
  return { id: newId('w'), name, grid: '1', panes: Array.from({ length: PANES }, (_, i) => defaultPane(i)), active: 0, sync: { ...DEFAULT_SYNC }, ui: { ...DEFAULT_UI }, updatedAt: now };
}
export function defaultDoc(now: number): DeskDoc {
  const w = defaultWorkspace(now);
  return { v: 1, current: w.id, layouts: [w], templates: [] };
}

export function sanitizeIndicator(raw: unknown): IndicatorInst | null {
  const r = obj(raw);
  const kind = typeof r.kind === 'string' && Object.hasOwn(IND_DEFS, r.kind) ? r.kind as IndKind : null;
  if (!kind) return null;
  const params: Record<string, number> = {};
  const p = obj(r.params);
  for (const d of IND_DEFS[kind].params) params[d.key] = fin(p[d.key]) ? Math.min(d.max, Math.max(d.min, p[d.key] as number)) : d.def;
  const id = typeof r.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(r.id) ? r.id : newIndicator(kind).id;
  return { id, kind, params, color: cleanColor(r.color, IND_DEFS[kind].color), visible: r.visible !== false };
}
function sanitizeIndicators(raw: unknown): IndicatorInst[] {
  const out: IndicatorInst[] = [];
  for (const x of Array.isArray(raw) ? raw : []) { const i = sanitizeIndicator(x); if (i && !out.some(o => o.id === i.id)) out.push(i); if (out.length >= MAX_INDICATORS) break; }
  return out;
}

export function sanitizePane(raw: unknown, i: number, known: (s: string) => boolean): PaneCfg {
  const r = obj(raw), d = defaultPane(i);
  const sym = typeof r.symbol === 'string' && known(r.symbol) ? r.symbol : d.symbol;
  const smcIn = obj(r.smc);
  const smc = Object.fromEntries(SMC_LAYERS.map(k => [k, bool(smcIn[k], DEFAULT_SMC[k])])) as Record<SmcLayer, boolean>;
  return {
    symbol: sym, tf: pick<TfId>(r.tf, TF_IDS, d.tf), chartType: pick<ChartType>(r.chartType, CHART_TYPES, 'candles'),
    indicators: Array.isArray(r.indicators) ? sanitizeIndicators(r.indicators) : d.indicators, smc, showVolume: bool(r.showVolume, true),
    source: pick<SourcePref>(r.source, ['auto', 'app', 'mt5'], 'auto'), mode: pick<'desk' | 'reference'>(r.mode, ['desk', 'reference'], 'desk'),
    compare: typeof r.compare === 'string' && known(r.compare) && r.compare !== sym ? r.compare : null
  };
}

export function sanitizeWorkspace(raw: unknown, now: number, known: (s: string) => boolean): Workspace | null {
  const r = obj(raw);
  const name = cleanText(r.name);
  if (!name) return null;
  const panesIn = Array.isArray(r.panes) ? r.panes : [];
  const panes = Array.from({ length: PANES }, (_, i) => sanitizePane(panesIn[i], i, known));
  const s = obj(r.sync), u = obj(r.ui);
  const grid = pick<GridId>(r.grid, GRIDS, '1');
  return {
    id: typeof r.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(r.id) ? r.id : newId('w'),
    name, grid, panes,
    active: fin(r.active) ? Math.max(0, Math.min(PANES - 1, Math.round(r.active))) : 0,
    sync: { symbol: bool(s.symbol, DEFAULT_SYNC.symbol), crosshair: bool(s.crosshair, DEFAULT_SYNC.crosshair), time: bool(s.time, DEFAULT_SYNC.time), drawings: bool(s.drawings, DEFAULT_SYNC.drawings), tf: bool(s.tf, DEFAULT_SYNC.tf) },
    ui: {
      left: bool(u.left, true), right: bool(u.right, true), bottom: bool(u.bottom, true), watch: bool(u.watch, false),
      rightW: fin(u.rightW) ? Math.max(260, Math.min(560, Math.round(u.rightW))) : DEFAULT_UI.rightW,
      bottomH: fin(u.bottomH) ? Math.max(140, Math.min(480, Math.round(u.bottomH))) : DEFAULT_UI.bottomH,
      rightTab: pick<RightTab>(u.rightTab, RIGHT_TABS, 'overview'), bottomTab: pick<BottomTab>(u.bottomTab, BOTTOM_TABS, 'rsi')
    },
    updatedAt: fin(r.updatedAt) ? r.updatedAt : now
  };
}

export function sanitizeDoc(raw: unknown, now: number, known: (s: string) => boolean): DeskDoc {
  const r = obj(raw);
  const layouts: Workspace[] = [];
  for (const x of Array.isArray(r.layouts) ? r.layouts : []) {
    const w = sanitizeWorkspace(x, now, known);
    if (w && !layouts.some(l => l.id === w.id)) layouts.push(w);
    if (layouts.length >= MAX_LAYOUTS) break;
  }
  if (!layouts.length) return defaultDoc(now);
  const templates: IndicatorTemplate[] = [];
  for (const x of Array.isArray(r.templates) ? r.templates : []) {
    const t = obj(x), name = cleanText(t.name);
    if (!name) continue;
    templates.push({ id: typeof t.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(t.id) ? t.id : newId('t'), name, indicators: sanitizeIndicators(t.indicators) });
    if (templates.length >= MAX_TEMPLATES) break;
  }
  const current = typeof r.current === 'string' && layouts.some(l => l.id === r.current) ? r.current : (layouts[0] as Workspace).id;
  return { v: 1, current, layouts, templates };
}

export function loadDoc(storage: Pick<Storage, 'getItem'> | null, now: number, known: (s: string) => boolean): { doc: DeskDoc; note: string | null } {
  let raw: string | null = null;
  try { raw = storage?.getItem(STORAGE_KEYS.doc) ?? null; } catch { return { doc: defaultDoc(now), note: 'Browser storage is not available: layouts are kept for this visit only.' }; }
  if (!raw) return { doc: defaultDoc(now), note: null };
  try { return { doc: sanitizeDoc(JSON.parse(raw), now, known), note: null }; } catch { return { doc: defaultDoc(now), note: 'The saved Chart Desk layouts could not be read and were reset to the default.' }; }
}
export function saveDoc(storage: Pick<Storage, 'setItem'> | null, doc: DeskDoc): string | null {
  try { storage?.setItem(STORAGE_KEYS.doc, JSON.stringify(doc)); return null; } catch (e) { return 'Layout not saved in this browser (' + String((e as Error)?.message || e).slice(0, 80) + ').'; }
}

export function currentOf(doc: DeskDoc): Workspace { return doc.layouts.find(l => l.id === doc.current) ?? (doc.layouts[0] as Workspace); }

export function replaceCurrent(doc: DeskDoc, w: Workspace): DeskDoc {
  return { ...doc, layouts: doc.layouts.map(l => (l.id === w.id ? w : l)) };
}

/* ---- layout manager operations (each returns a new doc or an error) ---- */
export type Op = { ok: true; doc: DeskDoc } | { ok: false; error: string };
const uniqueName = (doc: DeskDoc, name: string, except?: string) => !doc.layouts.some(l => l.id !== except && l.name.toLowerCase() === name.toLowerCase());

export function saveAs(doc: DeskDoc, name: string, now: number): Op {
  const n = cleanText(name);
  if (!n) return { ok: false, error: 'Give the layout a name.' };
  if (!uniqueName(doc, n)) return { ok: false, error: `A layout named “${n}” already exists.` };
  if (doc.layouts.length >= MAX_LAYOUTS) return { ok: false, error: `At most ${MAX_LAYOUTS} layouts can be saved.` };
  const w = { ...currentOf(doc), id: newId('w'), name: n, updatedAt: now };
  return { ok: true, doc: { ...doc, current: w.id, layouts: [...doc.layouts, w] } };
}
export function renameLayout(doc: DeskDoc, id: string, name: string, now: number): Op {
  const n = cleanText(name);
  if (!n) return { ok: false, error: 'Give the layout a name.' };
  if (!uniqueName(doc, n, id)) return { ok: false, error: `A layout named “${n}” already exists.` };
  if (!doc.layouts.some(l => l.id === id)) return { ok: false, error: 'Layout not found.' };
  return { ok: true, doc: { ...doc, layouts: doc.layouts.map(l => (l.id === id ? { ...l, name: n, updatedAt: now } : l)) } };
}
export function duplicateLayout(doc: DeskDoc, id: string, now: number): Op {
  const src = doc.layouts.find(l => l.id === id);
  if (!src) return { ok: false, error: 'Layout not found.' };
  if (doc.layouts.length >= MAX_LAYOUTS) return { ok: false, error: `At most ${MAX_LAYOUTS} layouts can be saved.` };
  let n = cleanText(src.name + ' copy'), k = 2;
  while (!uniqueName(doc, n)) n = cleanText(`${src.name} copy ${k++}`);
  const w = { ...src, id: newId('w'), name: n, updatedAt: now };
  return { ok: true, doc: { ...doc, layouts: [...doc.layouts, w] } };
}
export function deleteLayout(doc: DeskDoc, id: string): Op {
  if (doc.layouts.length <= 1) return { ok: false, error: 'The last layout cannot be deleted.' };
  if (!doc.layouts.some(l => l.id === id)) return { ok: false, error: 'Layout not found.' };
  const layouts = doc.layouts.filter(l => l.id !== id);
  return { ok: true, doc: { ...doc, layouts, current: doc.current === id ? (layouts[0] as Workspace).id : doc.current } };
}
export function restoreLayout(doc: DeskDoc, id: string): Op {
  if (!doc.layouts.some(l => l.id === id)) return { ok: false, error: 'Layout not found.' };
  return { ok: true, doc: { ...doc, current: id } };
}
export function saveTemplate(doc: DeskDoc, name: string, indicators: readonly IndicatorInst[]): Op {
  const n = cleanText(name);
  if (!n) return { ok: false, error: 'Give the template a name.' };
  if (!indicators.length) return { ok: false, error: 'The chart has no indicators to save.' };
  const others = doc.templates.filter(t => t.name.toLowerCase() !== n.toLowerCase());
  if (others.length >= MAX_TEMPLATES) return { ok: false, error: `At most ${MAX_TEMPLATES} templates can be saved.` };
  return { ok: true, doc: { ...doc, templates: [...others, { id: newId('t'), name: n, indicators: sanitizeIndicators(indicators) }] } };
}
export function deleteTemplate(doc: DeskDoc, id: string): DeskDoc { return { ...doc, templates: doc.templates.filter(t => t.id !== id) }; }
