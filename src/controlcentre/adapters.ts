/*
 * Ports onto the modules that own their settings, so the Control Centre edits
 * the real configuration instead of keeping a copy:
 *   • AI Market Intelligence settings (src/intel/settings.ts) — through the live
 *     Intelligence store when it is mounted, otherwise through its own storage
 *     functions (same sanitiser, same change log);
 *   • the Chart Desk workspace (src/chartdesk) — through the live DeskStore when
 *     it is mounted, otherwise through the workspace load/save functions.
 */
import { changeSettings, readSettings, sanitizeSettings, SETTINGS_KEY as INTEL_KEY, type IntelSettings } from '../intel/settings.ts';
import type { IntelStore } from '../intel/store.ts';
import type { DeskStore } from '../chartdesk/store.ts';
import { CHART_TYPES, GRID_PANES, GRIDS, TF_IDS, type ChartType, type GridId, type PaneCfg, type SyncCfg, type TfId, type IndKind } from '../chartdesk/types.ts';
import { currentOf, loadDoc, replaceCurrent, saveDoc } from '../chartdesk/workspace.ts';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/* ---------------------------------------------------------------- AI settings */
export interface IntelPort {
  read(): IntelSettings;
  write(patch: Partial<IntelSettings>): { ok: boolean; error: string | null };
  /** Replace the whole settings object (restore / import): sanitised like any change. */
  replace(v: unknown): { ok: boolean; error: string | null };
  log(): readonly { at: number; key: string; from: string; to: string; engineVersion: string }[];
}
export function createIntelPort(storage: Store | null, live: () => IntelStore | null, now: () => number): IntelPort {
  const read = (): IntelSettings => { const s = live(); return s ? s.getSnapshot().settings : readSettings(storage).settings; };
  const write = (patch: Partial<IntelSettings>): { ok: boolean; error: string | null } => {
    const s = live();
    if (s) { s.updateSettings(patch); return { ok: true, error: null }; }
    const cur = readSettings(storage);
    const r = changeSettings(cur.settings, cur.log, patch, now());
    try { storage?.setItem(INTEL_KEY, JSON.stringify({ settings: r.settings, log: r.log })); return { ok: true, error: null }; }
    catch (e) { return { ok: false, error: `AI settings not saved (${String((e as Error)?.message || e).slice(0, 80)}).` }; }
  };
  return {
    read, write,
    replace(v: unknown) { const next = sanitizeSettings(v); return write({ ...next }); },
    log() { const s = live(); return s ? s.getSnapshot().log : readSettings(storage).log; }
  };
}

/* ---------------------------------------------------------------- Chart Desk */
export interface ChartPrefs {
  readonly layoutName: string;
  readonly grid: GridId;
  readonly chartType: ChartType;
  readonly showVolume: boolean;
  readonly tf: TfId;
  readonly ui: { readonly left: boolean; readonly right: boolean; readonly bottom: boolean; readonly watch: boolean };
  readonly sync: SyncCfg;
  readonly indicators: readonly { readonly id: string; readonly kind: IndKind; readonly visible: boolean; readonly params: Readonly<Record<string, number>> }[];
  /** Drawings on the charts (only known while the Chart Desk is open in this visit). */
  readonly drawings: number | null;
  readonly live: boolean;
}
export interface ChartPort {
  read(): ChartPrefs | null;
  write(next: ChartPrefs): { ok: boolean; error: string | null };
}
export function chartPrefsErrors(p: ChartPrefs): string[] {
  const e: string[] = [];
  if (!GRIDS.includes(p.grid)) e.push('Unknown chart layout.');
  if (!CHART_TYPES.includes(p.chartType)) e.push('Unknown chart type.');
  if (!TF_IDS.includes(p.tf)) e.push('Unknown timeframe.');
  return e;
}
function prefsOf(ws: ReturnType<typeof currentOf>, drawings: number | null, live: boolean): ChartPrefs {
  const p = ws.panes[ws.active] as PaneCfg;
  return {
    layoutName: ws.name, grid: ws.grid, chartType: p.chartType, showVolume: p.showVolume, tf: p.tf,
    ui: { left: ws.ui.left, right: ws.ui.right, bottom: ws.ui.bottom, watch: ws.ui.watch }, sync: ws.sync,
    indicators: p.indicators.map(i => ({ id: i.id, kind: i.kind, visible: i.visible, params: i.params })), drawings, live
  };
}
export function createChartPort(storage: Store | null, live: () => DeskStore | null, now: () => number, known: (s: string) => boolean): ChartPort {
  return {
    read() {
      const s = live();
      if (s) return prefsOf(s.ws(), s.getSnapshot().panes.reduce((n, p) => n + p.drawings.length, 0), true);
      try { return prefsOf(currentOf(loadDoc(storage, now(), known).doc), null, false); } catch { return null; }
    },
    write(next: ChartPrefs) {
      const errors = chartPrefsErrors(next);
      if (errors.length) return { ok: false, error: errors.join(' ') };
      const s = live();
      if (s) {
        const ws = s.ws(), p = ws.panes[ws.active] as PaneCfg;
        if (ws.grid !== next.grid) s.setGrid(next.grid);
        if (p.chartType !== next.chartType) s.setChartType(next.chartType);
        if (p.showVolume !== next.showVolume) s.toggleVolume();
        if (p.tf !== next.tf) s.setTf(next.tf);
        const ui = s.ws().ui;
        if (ui.left !== next.ui.left || ui.right !== next.ui.right || ui.bottom !== next.ui.bottom || ui.watch !== next.ui.watch) s.setUi({ ...next.ui });
        for (const k of Object.keys(next.sync) as (keyof SyncCfg)[]) if (s.ws().sync[k] !== next.sync[k]) s.setSync(k, next.sync[k]);
        for (const i of next.indicators) { const cur = (s.ws().panes[s.ws().active] as PaneCfg).indicators.find(x => x.id === i.id); if (cur && cur.visible !== i.visible) s.updateIndicator(i.id, { visible: i.visible }); }
        s.saveNow();
        return { ok: true, error: null };
      }
      const { doc } = loadDoc(storage, now(), known);
      const ws = currentOf(doc);
      const panes = ws.panes.map((p, idx) => {
        const tf = ws.sync.tf || idx === ws.active ? next.tf : p.tf;
        if (idx !== ws.active) return { ...p, tf };
        return { ...p, tf, chartType: next.chartType, showVolume: next.showVolume, indicators: p.indicators.map(x => { const n = next.indicators.find(y => y.id === x.id); return n ? { ...x, visible: n.visible } : x; }) };
      });
      const updated = { ...ws, grid: next.grid, active: Math.min(ws.active, GRID_PANES[next.grid] - 1), panes, ui: { ...ws.ui, ...next.ui }, sync: { ...next.sync }, updatedAt: now() };
      const err = saveDoc(storage, replaceCurrent(doc, updated));
      return err ? { ok: false, error: err } : { ok: true, error: null };
    }
  };
}
