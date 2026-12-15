/*
 * Strategy Builder service of the browser: the centralised candle loader for
 * the seven timeframes, the active configuration (validated, versioned,
 * audited), the analysis ledger and the auto-refresh cycle.
 *
 * Data source: the one the Gold page is set to (Exness MT5 local bridge, or
 * Deriv public candles). If MT5 is selected but the bridge cannot serve the
 * symbol, the whole analysis uses Deriv and says so — timeframes from
 * different feeds are never mixed in one analysis. H3 is aggregated from
 * closed H1 candles of the same feed. SAMPLE data is used only when the user
 * switches to demonstration mode, and is never written to the live ledger.
 * Nothing here can place, modify or close an order.
 */
import type { StrategyConfig } from './config.ts';
import { DEFAULT_CONFIG, configDiff, configVersion, sanitizeConfig, validateConfig, canonical, fnv } from './config.ts';
import { aggregateH3, buildSeries, finishSeries, hashCandles, splitClosed, unavailableSeries, validateRows, type RawRow } from './candles.ts';
import { analyze } from './engine.ts';
import { demoSeries } from './demo.ts';
import { historyFor, type HistoryReport } from './history.ts';
import type { Analysis, Series, Tf } from './types.ts';
import { ENGINE_VERSION, STORAGE_KEYS, TFS } from './types.ts';

export interface VerifiedQuote { readonly value: number; readonly at: number; readonly source: string; readonly digits?: number | undefined; readonly spread?: number | null | undefined }

export interface StrategyDeps {
  /** The Gold page's data-source setting, resolved: 'mt5' or 'deriv'. */
  source(): 'mt5' | 'deriv';
  /** Deriv public candles for XAU/USD (rows with time/open/high/low/close) — via the app's history path. */
  deriv(granularity: number, count: number): Promise<unknown>;
  /** Resolves the broker's XAUUSD symbol; throws when the bridge cannot. */
  mt5Symbol(): Promise<string>;
  /** MT5 bridge history: { candles: [...] } (count 50–300). */
  mt5(symbol: string, tf: string, count: number): Promise<unknown>;
  /** A verified, fresh quote, or null — never an estimate. */
  quote(): VerifiedQuote | null;
  /** Whether the Gold view is on screen (auto-refresh runs only then). */
  visible(): boolean;
  storage: Storage | null;
  now(): number;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(id: unknown): void;
}

/* -------------------------------------------------------------- loader */

export const DERIV_REQUEST: Readonly<Record<Exclude<Tf, 'H3'>, { g: number; n: number }>> = {
  D1: { g: 86400, n: 400 }, H4: { g: 14400, n: 400 }, H1: { g: 3600, n: 600 }, M15: { g: 900, n: 400 }, M5: { g: 300, n: 400 }, M1: { g: 60, n: 400 }
};
export const MT5_COUNT = 300;
const DIRECT: readonly Exclude<Tf, 'H3'>[] = ['D1', 'H4', 'H1', 'M15', 'M5', 'M1'];
const msg = (e: unknown) => String((e as Error)?.message || e || 'request failed').slice(0, 160);

export interface LoadResult { readonly series: Record<Tf, Series>; readonly feed: string; readonly note: string | null }

/**
 * Rows of the slow timeframes (H1 and above) are reused for up to RAW_CACHE_SEC
 * while no candle of that timeframe has closed since they were fetched, which
 * keeps the one-minute cycle within the history rate limit. A boundary crossing
 * always re-fetches, so a candle that has since closed is never taken from a
 * copy made while it was forming.
 */
export const RAW_CACHE_SEC = 180;
export type RawCache = Map<string, { at: number; rows: unknown }>;
export function cachedFetch(cache: RawCache | null, key: string, g: number, nowSec: number, fetch: () => Promise<unknown>, minG = 3600): Promise<unknown> {
  if (!cache || g < minG) return fetch();
  const hit = cache.get(key);
  if (hit && nowSec - hit.at < RAW_CACHE_SEC && Math.floor(hit.at / g) === Math.floor(nowSec / g)) return Promise.resolve(hit.rows);
  return fetch().then(rows => { cache.set(key, { at: nowSec, rows }); return rows; });
}

export async function loadSeries(deps: StrategyDeps, cfg: StrategyConfig, nowSec: number, cache: RawCache | null = null): Promise<LoadResult> {
  const fetchedAt = nowSec * 1000;
  let feed = 'Deriv public candles';
  let note: string | null = null;
  let get: (tf: Exclude<Tf, 'H3'>) => Promise<unknown>;
  if (deps.source() === 'mt5') {
    try {
      const sym = await deps.mt5Symbol();
      feed = `Exness MT5 local bridge (${sym})`;
      /* validated before caching: an error reply is never kept */
      get = tf => cachedFetch(cache, 'mt5|' + sym + '|' + tf, DERIV_REQUEST[tf].g, nowSec, () => deps.mt5(sym, tf, MT5_COUNT).then(r => {
        const rr = r as { candles?: unknown; error?: unknown; ok?: unknown } | null;
        if (!rr || !Array.isArray(rr.candles)) throw new Error(typeof rr?.error === 'string' ? rr.error : 'The bridge returned no candles.');
        return rr.candles;
      }));
    } catch (e) {
      note = `Exness MT5 is selected but unavailable (${msg(e)}). This whole analysis uses Deriv public candles instead; no timeframe mixes the two feeds.`;
      get = tf => cachedFetch(cache, 'deriv|' + tf, DERIV_REQUEST[tf].g, nowSec, () => deps.deriv(DERIV_REQUEST[tf].g, DERIV_REQUEST[tf].n));
    }
  } else get = tf => cachedFetch(cache, 'deriv|' + tf, DERIV_REQUEST[tf].g, nowSec, () => deps.deriv(DERIV_REQUEST[tf].g, DERIV_REQUEST[tf].n));
  const opts = { source: feed, fetchedAt, nowSec, minBars: cfg.minBars, freshnessPeriods: cfg.freshnessPeriods };
  const results = await Promise.all(DIRECT.map(tf => get(tf).then(rows => ({ tf, rows, err: null as string | null }), (e: unknown) => ({ tf, rows: null, err: msg(e) }))));
  const out: Partial<Record<Tf, Series>> = {};
  for (const r of results) out[r.tf] = r.err !== null ? unavailableSeries(r.tf, feed, `${feed}: ${r.err}`, fetchedAt) : buildSeries(r.tf, r.rows as RawRow[], opts);
  const h1raw = results.find(r => r.tf === 'H1');
  if (!h1raw || h1raw.err !== null) out.H3 = unavailableSeries('H3', feed, 'H3 is built from H1 candles, which are unavailable: ' + (h1raw?.err ?? 'no H1 request'), fetchedAt);
  else {
    const v = validateRows(h1raw.rows as RawRow[], 'H1');
    if (v.problem) out.H3 = unavailableSeries('H3', feed, 'H3 is built from H1 candles, which failed validation: ' + v.problem, fetchedAt);
    else {
      const { closed, forming } = splitClosed(v.candles, 'H1', nowSec);
      const h3 = aggregateH3(closed, forming, nowSec);
      out.H3 = finishSeries('H3', h3.closed, h3.forming, h3.derivation, 0, null, { ...opts, source: feed + ' · H3 aggregated from H1' });
    }
  }
  return { series: out as Record<Tf, Series>, feed, note };
}

/* -------------------------------------------------------------- ledger */

export interface LedgerEntry {
  readonly id: string;
  readonly at: number;
  readonly key: string;
  readonly hash: string;
  readonly configVersion: string;
  readonly engineVersion: string;
  readonly feed: string;
  readonly overall: { readonly cls: string; readonly bull: number | null; readonly bear: number | null; readonly coverage: number };
  readonly output: string;
  readonly tfs: Readonly<Record<string, { readonly dir: string; readonly bull: number | null; readonly bear: number | null; readonly cov: number; readonly hash: string; readonly candles: string; readonly n: number; readonly last: number | null; readonly status: string }>>;
}
export interface AuditEntry { readonly at: number; readonly from: string; readonly to: string; readonly changes: readonly string[] }
export interface Inputs { readonly nowSec: number; readonly config: StrategyConfig; readonly series: Record<Tf, Series>; readonly price: Analysis['price']; readonly sample: boolean }

export const LEDGER_MAX = 60;
export const AUDIT_MAX = 40;

export function ledgerEntry(a: Analysis, series: Readonly<Record<Tf, Series>>, feed: string): LedgerEntry {
  const tfs: Record<string, LedgerEntry['tfs'][string]> = {};
  for (const tf of TFS) {
    const x = a.tfs[tf], s = series[tf];
    tfs[tf] = { dir: x.dir, bull: x.bull, bear: x.bear, cov: x.coverage, hash: x.hash, candles: hashCandles(s.candles), n: s.candles.length, last: s.candles.length ? (s.candles[s.candles.length - 1] as { t: number }).t : null, status: s.status };
  }
  const key = fnv(canonical({ cfg: a.configVersion, tfs: TFS.map(tf => a.tfs[tf].hash) }));
  return { id: a.id, at: a.at, key, hash: a.hash, configVersion: a.configVersion, engineVersion: a.engineVersion, feed, overall: { cls: a.overall.classification, bull: a.overall.bull, bear: a.overall.bear, coverage: a.overall.coverage }, output: a.output.classification, tfs };
}

/* -------------------------------------------------------------- store */

export type Overlay = 'sr' | 'swings' | 'breaks' | 'liquidity' | 'ob' | 'fvg' | 'trendlines' | 'ema' | 'pdh';
export const OVERLAYS: readonly { id: Overlay; label: string }[] = [
  { id: 'sr', label: 'Support / resistance' }, { id: 'swings', label: 'Swing points' }, { id: 'breaks', label: 'BOS / CHOCH' }, { id: 'liquidity', label: 'Liquidity' },
  { id: 'ob', label: 'Order blocks' }, { id: 'fvg', label: 'Fair value gaps' }, { id: 'trendlines', label: 'Trendlines' }, { id: 'ema', label: 'EMA' }, { id: 'pdh', label: 'PDH / PDL / PWH / PWL' }
];
export type Tab = 'analysis' | 'history' | 'settings';

export interface Snapshot {
  readonly phase: 'idle' | 'loading' | 'ready' | 'error';
  readonly analysis: Analysis | null;
  readonly inputs: Inputs | null;
  readonly feed: string;
  readonly note: string | null;
  readonly error: string | null;
  readonly sample: boolean;
  readonly auto: boolean;
  readonly running: boolean;
  readonly lastRunAt: number | null;
  readonly config: StrategyConfig;
  readonly version: string;
  readonly audit: readonly AuditEntry[];
  readonly configNote: string | null;
  readonly ledger: readonly LedgerEntry[];
  readonly history: HistoryReport | null;
  readonly selectedTf: Tf;
  readonly chartTf: Tf;
  readonly overlays: Readonly<Record<Overlay, boolean>>;
  readonly tab: Tab;
  readonly verify: { readonly id: string; readonly ok: boolean; readonly detail: string } | null;
  readonly quote: VerifiedQuote | null;
  readonly nextAutoAt: number | null;
}

const DEFAULT_OVERLAYS: Record<Overlay, boolean> = { sr: true, swings: true, breaks: true, liquidity: false, ob: true, fvg: true, trendlines: false, ema: true, pdh: true };
export const AUTO_MS = 60_000;
export const QUOTE_MS = 5_000;

export class StrategyStore {
  private snap: Snapshot;
  private listeners = new Set<() => void>();
  private timer: unknown = null;
  private seq = 0;
  private readonly raw: RawCache = new Map();
  private readonly deps: StrategyDeps;

  constructor(deps: StrategyDeps) {
    this.deps = deps;
    const saved = this.read<{ config?: unknown; audit?: unknown }>(STORAGE_KEYS.config);
    const s = sanitizeConfig(saved?.config ?? DEFAULT_CONFIG);
    const audit = Array.isArray(saved?.audit) ? (saved.audit as AuditEntry[]).filter(a => a && typeof a.to === 'string').slice(-AUDIT_MAX) : [];
    const ledger = this.read<unknown[]>(STORAGE_KEYS.ledger);
    const ui = this.read<{ auto?: unknown; chartTf?: unknown; overlays?: unknown; selectedTf?: unknown }>(STORAGE_KEYS.ui) ?? {};
    const tfOk = (v: unknown, d: Tf): Tf => (TFS as readonly unknown[]).includes(v) ? v as Tf : d;
    const ov = { ...DEFAULT_OVERLAYS };
    if (ui.overlays && typeof ui.overlays === 'object') for (const k of Object.keys(ov) as Overlay[]) { const v = (ui.overlays as Record<string, unknown>)[k]; if (typeof v === 'boolean') ov[k] = v; }
    this.snap = {
      phase: 'idle', analysis: null, inputs: null, feed: '', note: null, error: null, sample: false,
      auto: ui.auto !== false, running: false, lastRunAt: null,
      config: s.config, version: configVersion(s.config), audit,
      configNote: s.errors.length ? 'Stored settings were invalid and were reset where needed: ' + s.errors.join(' ') : null,
      ledger: Array.isArray(ledger) ? (ledger as LedgerEntry[]).filter(e => e && typeof e.id === 'string' && e.tfs).slice(-LEDGER_MAX) : [],
      history: null, selectedTf: tfOk(ui.selectedTf, 'H1'), chartTf: tfOk(ui.chartTf, 'H1'), overlays: ov, tab: 'analysis', verify: null, quote: null, nextAutoAt: null
    };
  }

  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getSnapshot = (): Snapshot => this.snap;
  private set(p: Partial<Snapshot>): void { this.snap = { ...this.snap, ...p }; for (const l of this.listeners) l(); }

  private read<T>(key: string): T | null { try { const v = this.deps.storage?.getItem(key); return v ? JSON.parse(v) as T : null; } catch { return null; } }
  private write(key: string, v: unknown): void { try { this.deps.storage?.setItem(key, JSON.stringify(v)); } catch { /* quota / private mode: in-memory only */ } }
  private saveUi(): void { const s = this.snap; this.write(STORAGE_KEYS.ui, { auto: s.auto, chartTf: s.chartTf, overlays: s.overlays, selectedTf: s.selectedTf }); }

  /** Run one analysis now (manual refresh, auto cycle or first visit). */
  async refresh(): Promise<void> {
    const my = ++this.seq;
    const cfg = this.snap.config;
    const nowMs = this.deps.now(), nowSec = Math.floor(nowMs / 1000);
    this.set({ running: true, phase: this.snap.analysis ? this.snap.phase : 'loading', error: null });
    try {
      let series: Record<Tf, Series>, feed: string, note: string | null = null;
      if (this.snap.sample) { series = demoSeries(nowSec, cfg); feed = 'SAMPLE DATA'; }
      else ({ series, feed, note } = await loadSeries(this.deps, cfg, nowSec, this.raw));
      if (my !== this.seq) return;
      const q = this.snap.sample ? null : this.deps.quote();
      const price = q && q.value > 0 && Number.isFinite(q.value) ? { value: q.value, at: q.at, source: q.source, verified: true } : null;
      const analysis = analyze({ series, config: cfg, nowSec, price, sample: this.snap.sample });
      const inputs: Inputs = { nowSec, config: cfg, series, price, sample: this.snap.sample };
      let ledger = this.snap.ledger;
      const anyData = TFS.some(tf => series[tf].candles.length > 0);
      if (!this.snap.sample && anyData) {
        const e = ledgerEntry(analysis, series, feed);
        const prev = ledger[ledger.length - 1];
        if (!prev || prev.key !== e.key) { ledger = [...ledger, e].slice(-LEDGER_MAX); this.write(STORAGE_KEYS.ledger, ledger); }
      }
      this.set({ analysis, inputs, feed, note, ledger, running: false, lastRunAt: nowMs, phase: anyData ? 'ready' : 'error', error: anyData ? null : 'No timeframe returned candles from ' + feed + '. Nothing is shown in their place.', history: this.snap.tab === 'history' ? historyFor(series, analysis.tfs, cfg) : null, verify: null });
    } catch (e) {
      if (my !== this.seq) return;
      this.set({ running: false, phase: this.snap.analysis ? 'ready' : 'error', error: 'Analysis failed: ' + msg(e) });
    }
  }

  /** 5-second heartbeat: verified quote for the header; the analysis re-runs every AUTO_MS while auto-refresh is on and the view is visible. */
  start(): void {
    if (this.timer === null) this.timer = this.deps.setInterval(() => this.tick(), QUOTE_MS);
    this.readQuote();
    if (!this.snap.analysis && !this.snap.running) void this.refresh();
  }
  tick(): void {
    if (!this.deps.visible()) return;
    this.readQuote();
    const now = this.deps.now();
    if (this.snap.auto && !this.snap.running && this.snap.lastRunAt !== null && now - this.snap.lastRunAt >= AUTO_MS) void this.refresh();
    else this.set({ nextAutoAt: this.snap.auto && this.snap.lastRunAt !== null ? this.snap.lastRunAt + AUTO_MS : null });
  }
  readQuote(): void {
    if (this.snap.sample) { if (this.snap.quote) this.set({ quote: null }); return; }
    let q: VerifiedQuote | null = null;
    try { q = this.deps.quote(); } catch { q = null; }
    const ok = q && Number.isFinite(q.value) && q.value > 0 && Number.isFinite(q.at) && q.at > 0 ? q : null;
    const cur = this.snap.quote;
    if (ok?.value !== cur?.value || ok?.at !== cur?.at) this.set({ quote: ok });
  }
  stop(): void { if (this.timer !== null) { this.deps.clearInterval(this.timer); this.timer = null; } }
  dispose(): void { this.stop(); this.seq++; this.listeners.clear(); }

  setAuto(on: boolean): void { this.set({ auto: on }); this.saveUi(); }
  setSample(on: boolean): void {
    if (on === this.snap.sample) return;
    this.seq++;
    this.set({ sample: on, analysis: null, inputs: null, history: null, verify: null, phase: 'idle', note: null, error: null, running: false });
    void this.refresh();
  }
  selectTf(tf: Tf): void { this.set({ selectedTf: tf }); this.saveUi(); }
  setChartTf(tf: Tf): void { this.set({ chartTf: tf }); this.saveUi(); }
  toggleOverlay(o: Overlay): void { this.set({ overlays: { ...this.snap.overlays, [o]: !this.snap.overlays[o] } }); this.saveUi(); }
  setTab(t: Tab): void {
    const s = this.snap;
    this.set({ tab: t, history: t === 'history' && s.inputs && s.analysis ? historyFor(s.inputs.series, s.analysis.tfs, s.inputs.config) : s.history });
  }

  /** Apply settings: validated (weights must total 100), versioned, audited, then re-analysed. Returns the problems, empty on success. */
  applyConfig(next: StrategyConfig): string[] {
    const errs = validateConfig(next);
    if (errs.length) return errs;
    const prev = this.snap.config;
    const changes = configDiff(prev, next);
    if (!changes.length) return [];
    const at = this.deps.now();
    const audit = [...this.snap.audit, { at, from: configVersion(prev), to: configVersion(next), changes }].slice(-AUDIT_MAX);
    const config = Object.freeze({ ...next, componentWeights: Object.freeze({ ...next.componentWeights }), tfWeights: Object.freeze({ ...next.tfWeights }) }) as StrategyConfig;
    this.write(STORAGE_KEYS.config, { config, audit });
    this.set({ config, version: configVersion(config), audit, configNote: null });
    void this.reanalyze();
    return [];
  }
  resetConfig(): string[] { return this.applyConfig(DEFAULT_CONFIG); }

  /** Re-run the engine on the candles already loaded (settings change) — no new request. */
  private async reanalyze(): Promise<void> {
    const s = this.snap;
    if (!s.inputs) { await this.refresh(); return; }
    const nowSec = Math.floor(this.deps.now() / 1000);
    const series = s.inputs.sample ? demoSeries(nowSec, s.config) : s.inputs.series;
    const analysis = analyze({ series, config: s.config, nowSec, price: s.inputs.price, sample: s.inputs.sample });
    this.set({ analysis, inputs: { ...s.inputs, nowSec, config: s.config, series }, history: s.tab === 'history' ? historyFor(series, analysis.tfs, s.config) : null, verify: null });
  }

  /** Recompute the current analysis from its stored inputs and compare hashes. */
  verifyCurrent(): void {
    const s = this.snap;
    if (!s.inputs || !s.analysis) return;
    const again = analyze({ series: s.inputs.series, config: s.inputs.config, nowSec: s.inputs.nowSec, price: s.inputs.price, sample: s.inputs.sample });
    const ok = again.hash === s.analysis.hash;
    this.set({ verify: { id: s.analysis.id, ok, detail: ok ? `Recomputed from the stored candles and ${s.inputs.config === s.config ? 'active' : 'stored'} settings: hash ${again.hash} matches.` : `Recomputed hash ${again.hash} differs from ${s.analysis.hash}.` } });
  }

  /** Full inputs of the current analysis as JSON (candles, settings, time) for offline reproduction. */
  exportInputs(): string | null {
    const s = this.snap;
    if (!s.inputs || !s.analysis) return null;
    return JSON.stringify({ kind: 'shelricktech-strategy-inputs', engineVersion: ENGINE_VERSION, analysisId: s.analysis.id, analysisHash: s.analysis.hash, configVersion: configVersion(s.inputs.config), ...s.inputs });
  }

  clearLedger(): void { this.write(STORAGE_KEYS.ledger, []); this.set({ ledger: [] }); }
}

