/*
 * Market State store: owns the loader, the refresh schedule, the analyses,
 * regime history and alerts for the selected instrument. React reads it
 * through subscribe / getSnapshot. Read-only: no order, bridge or broker path.
 *
 * Refresh: a one-second clock checks which timeframes can have a new closed
 * candle (the loader's bucket rule) and requests only those, while the view is
 * open and the page is visible. Heavy analysis is recomputed only when candles
 * change; the live quote only refreshes the price and data-status fields.
 */
import { matrixConfig } from '../strategy/matrix.ts';
import type { StrategyConfig } from '../strategy/config.ts';
import type { TfAnalysis, LiqLevel } from './analysis.ts';
import { analyzeTf } from './analysis.ts';
import type { AlertMemory, MsAlert } from './alerts.ts';
import { detectAlerts, loadAlertHistory, mergeAlerts, saveAlertHistory } from './alerts.ts';
import type { AlertPrefs, Layer, MsPrefs, MsThresholds } from './config.ts';
import { MS_REGIMES_KEY, loadPrefs, savePrefs, thresholdErrors } from './config.ts';
import type { CommentaryItem, Confluence, OverallRead, QuoteRead, SessionRead } from './context.ts';
import { commentaryOf, confluenceOf, contextLevels, dailyRange, dataStatus, overallOf, quoteRead, sessionLevels, sessionsRead } from './context.ts';
import { MsLoader } from './data.ts';
import type { DataStatus, MsDeps, MsInstrument, MsSeries, MsTf, RegimeId } from './types.ts';
import { MS_TF, MS_TFS } from './types.ts';

export interface RegimeChange { readonly symbol: string; readonly tf: MsTf; readonly from: RegimeId | null; readonly to: RegimeId; readonly at: number; readonly candleT: number | null }

export interface MsCore {
  readonly symbol: string;
  readonly inst: MsInstrument | null;
  readonly cfg: StrategyConfig;
  readonly cfgNote: string | null;
  readonly th: MsThresholds;
  readonly series: Readonly<Record<MsTf, MsSeries>>;
  readonly analyses: Readonly<Record<MsTf, TfAnalysis>>;
  readonly context: readonly LiqLevel[];
  readonly sessions: { readonly sessions: readonly SessionRead[]; readonly current: string; readonly overlaps: readonly string[] };
  readonly confluence: Confluence;
  readonly overall: OverallRead;
  /** When this analysis was computed (epoch ms). */
  readonly computedAt: number;
  readonly dataVersion: string;
}

export interface MsLive {
  readonly quote: QuoteRead;
  readonly status: Readonly<Record<MsTf, { readonly status: DataStatus; readonly why: string }>>;
  readonly daily: { readonly high: number | null; readonly low: number | null; readonly prevClose: number | null };
  readonly change: number | null;
  readonly loading: boolean;
  readonly now: number;
}

export interface MsSnapshot {
  readonly version: number;
  readonly prefs: MsPrefs;
  readonly instruments: readonly MsInstrument[];
  readonly core: MsCore | null;
  readonly live: MsLive | null;
  readonly commentary: readonly CommentaryItem[];
  readonly commentaryAt: number | null;
  readonly alerts: readonly MsAlert[];
  readonly regimes: readonly RegimeChange[];
  readonly stats: MsLoader['stats'];
  readonly running: boolean;
  readonly note: string | null;
}

const REGIME_MAX = 300;

export class MsStore {
  private readonly deps: MsDeps;
  private readonly loader: MsLoader;
  private prefs: MsPrefs;
  private cfg: StrategyConfig;
  private cfgNote: string | null;
  private timer: unknown = null;
  private unsubTick: (() => void) | null = null;
  private readonly listeners = new Set<() => void>();
  private snap: MsSnapshot;
  private core: MsCore | null = null;
  private commentary: { key: string; items: readonly CommentaryItem[]; at: number } | null = null;
  private alerts: MsAlert[];
  private regimes: RegimeChange[];
  private memory: AlertMemory | null = null;
  private lastQuoteKey = '';
  private lastEmit = 0;
  private note: string | null = null;
  private disposed = false;
  private version = 0;

  constructor(deps: MsDeps) {
    this.deps = deps;
    this.prefs = loadPrefs(deps.storage);
    const mc = matrixConfig(deps.storage);
    this.cfg = mc.config; this.cfgNote = mc.note;
    this.loader = new MsLoader({ candles: deps.candles, now: deps.now, minBars: () => this.cfg.minBars, freshnessPeriods: () => this.cfg.freshnessPeriods });
    this.alerts = loadAlertHistory(deps.storage);
    this.regimes = this.loadRegimes();
    const list = deps.instruments();
    if (!list.some(i => i.symbol === this.prefs.symbol)) this.prefs = { ...this.prefs, symbol: list.find(i => i.symbol === 'XAU/USD')?.symbol ?? list[0]?.symbol ?? '' };
    this.snap = this.build();
  }

  /* ---------------- React external store ---------------- */
  readonly subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  readonly getSnapshot = (): MsSnapshot => this.snap;
  private emit(): void { if (this.disposed) return; this.version++; this.snap = this.build(); this.lastEmit = this.deps.now(); for (const fn of this.listeners) fn(); }

  /* ---------------- lifecycle ---------------- */
  start(): void {
    if (this.timer !== null || this.disposed) return;
    const mc = matrixConfig(this.deps.storage); /* Strategy Builder settings may have changed while away */
    this.cfg = mc.config; this.cfgNote = mc.note;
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
  running(): boolean { return this.timer !== null; }
  dispose(): void { this.stop(); this.disposed = true; this.loader.dispose(); this.listeners.clear(); }

  private subscribeTicks(): void {
    this.unsubTick?.(); this.unsubTick = null;
    if (!this.deps.subscribe || !this.prefs.symbol) return;
    try { this.unsubTick = this.deps.subscribe(this.prefs.symbol, () => {}) ?? null; } catch { this.unsubTick = null; }
  }

  private tick(force = false): void {
    if (this.disposed) return;
    const sym = this.prefs.symbol;
    if (!sym) { this.emit(); return; }
    let hidden = false;
    try { hidden = this.deps.hidden(); } catch { hidden = false; }
    const due = !hidden && MS_TFS.some(tf => this.loader.due(sym, tf, false));
    if (force || due) {
      const p = this.loader.loadAll(sym, force);
      this.emit();
      void p.then(() => { if (this.prefs.symbol === sym) this.recompute(); });
      return;
    }
    /* live fields: emit when the quote changed, or every 5 s so ages and countdowns stay true */
    const q = this.deps.quote(sym);
    const key = `${q.price}|${q.at}`;
    const now = this.deps.now();
    if (key !== this.lastQuoteKey || now - this.lastEmit >= 5000) { this.lastQuoteKey = key; this.emit(); }
  }

  /** Recompute the analyses after new candles; raise alerts and record regime changes. */
  private recompute(): void {
    if (this.disposed) return;
    this.core = null;
    const core = this.coreOf();
    if (core && core.dataVersion.split('.').some(v => v !== '0')) {
      const r = detectAlerts(this.memory && this.memory.symbol === core.symbol ? this.memory : null, core.symbol, core.analyses, core.series, core.overall.state, this.prefs.alerts, this.deps.now());
      this.memory = r.memory;
      if (r.alerts.length) {
        this.alerts = mergeAlerts(this.alerts, r.alerts);
        saveAlertHistory(this.deps.storage, this.alerts);
        if (this.prefs.alerts.notify) for (const a of r.alerts.slice(0, 3)) { try { this.deps.notify('Market State · ' + a.title, a.detail.slice(0, 180) + ' (informational, not a trading instruction)'); } catch { /* notification refused */ } }
      }
      this.recordRegimes(core);
    }
    this.emit();
  }

  private loadRegimes(): RegimeChange[] {
    try { const raw = JSON.parse(this.deps.storage?.getItem(MS_REGIMES_KEY) || '[]'); return Array.isArray(raw) ? raw.filter(x => x && typeof x.symbol === 'string' && typeof x.to === 'string' && typeof x.at === 'number').slice(0, REGIME_MAX) : []; } catch { return []; }
  }
  private recordRegimes(core: MsCore): void {
    let changed = false;
    for (const tf of MS_TFS) {
      const a = core.analyses[tf];
      if (!a.ok || core.series[tf].status !== 'OK') continue;
      const last = this.regimes.find(r => r.symbol === core.symbol && r.tf === tf);
      if (last && last.to === a.regime.id) continue;
      this.regimes.unshift({ symbol: core.symbol, tf, from: last ? last.to : null, to: a.regime.id, at: this.deps.now(), candleT: a.lastT });
      changed = true;
    }
    if (changed) { this.regimes = this.regimes.slice(0, REGIME_MAX); try { this.deps.storage?.setItem(MS_REGIMES_KEY, JSON.stringify(this.regimes)); } catch { /* kept in memory */ } }
  }

  /* ---------------- actions ---------------- */
  private save(p: MsPrefs): void { this.prefs = p; if (!savePrefs(this.deps.storage, p)) this.note = 'Preferences could not be saved in this browser; they apply to this session only.'; }
  setSymbol(symbol: string): boolean {
    if (!this.deps.instruments().some(i => i.symbol === symbol)) return false;
    if (symbol === this.prefs.symbol) return true;
    this.save({ ...this.prefs, symbol });
    this.core = null; this.commentary = null;
    this.subscribeTicks();
    if (this.timer !== null) this.tick(true); else this.emit();
    return true;
  }
  setTf(tf: MsTf): void { if (MS_TFS.includes(tf) && tf !== this.prefs.tf) { this.save({ ...this.prefs, tf }); this.emit(); } }
  setLayer(layer: Layer, on: boolean): void { this.save({ ...this.prefs, layers: { ...this.prefs.layers, [layer]: on } }); this.emit(); }
  setMode(mode: MsPrefs['mode']): void { this.save({ ...this.prefs, mode }); this.emit(); }
  /** Validated thresholds; returns the errors (nothing is saved when there are any). */
  setThresholds(t: MsThresholds): string[] {
    const errs = thresholdErrors(t);
    if (errs.length) return errs;
    this.save({ ...this.prefs, thresholds: { ...t } });
    this.core = null; this.memory = null; /* new rules: a new baseline, no alert burst */
    this.emit();
    return [];
  }
  setAlertPrefs(a: AlertPrefs): void { this.save({ ...this.prefs, alerts: a }); this.emit(); }
  clearAlerts(): void { this.alerts = []; saveAlertHistory(this.deps.storage, []); this.emit(); }
  clearRegimes(): void { this.regimes = this.regimes.filter(r => r.symbol !== this.prefs.symbol); try { this.deps.storage?.setItem(MS_REGIMES_KEY, JSON.stringify(this.regimes)); } catch { /* memory only */ } this.emit(); }
  refresh(): void { if (this.prefs.symbol) { const sym = this.prefs.symbol; const p = this.loader.loadAll(sym, true); this.emit(); void p.then(() => { if (this.prefs.symbol === sym) this.recompute(); }); } }
  prefsNow(): MsPrefs { return this.prefs; }

  /* ---------------- derived state ---------------- */
  private coreOf(): MsCore | null {
    const sym = this.prefs.symbol;
    if (!sym) return null;
    const dataVersion = this.loader.version(sym);
    const nowMs = this.deps.now();
    const minute = Math.floor(nowMs / 60000);
    const thKey = JSON.stringify(this.prefs.thresholds);
    if (this.core && this.core.symbol === sym && this.core.dataVersion === dataVersion && Math.floor(this.core.computedAt / 60000) === minute && JSON.stringify(this.core.th) === thKey && this.core.cfg === this.cfg) return this.core;
    const nowSec = Math.floor(nowMs / 1000);
    const series = Object.fromEntries(MS_TFS.map(tf => [tf, this.loader.series(sym, tf)])) as Record<MsTf, MsSeries>;
    const th = this.prefs.thresholds;
    const analyses = Object.fromEntries(MS_TFS.map(tf => [tf, analyzeTf(series[tf], this.cfg, th)])) as Record<MsTf, TfAnalysis>;
    const fine = series.M5.closed.length ? series.M5.closed : series.M15.closed;
    const sessions = sessionsRead(series.M15.closed, nowMs);
    const context = [...contextLevels(series.D1.closed, fine, nowSec), ...sessionLevels(sessions.sessions)];
    const confluence = confluenceOf(analyses, th);
    const overall = overallOf(analyses, series, confluence, th, this.cfg.recentBars);
    const inst = this.deps.instruments().find(i => i.symbol === sym) ?? null;
    this.core = { symbol: sym, inst, cfg: this.cfg, cfgNote: this.cfgNote, th, series, analyses, context, sessions, confluence, overall, computedAt: nowMs, dataVersion };
    return this.core;
  }

  private build(): MsSnapshot {
    const core = this.coreOf();
    let live: MsLive | null = null;
    let commentary: readonly CommentaryItem[] = [], commentaryAt: number | null = null;
    if (core) {
      const now = this.deps.now(), nowSec = Math.floor(now / 1000);
      const quote = quoteRead(this.deps.quote(core.symbol), now);
      const status = Object.fromEntries(MS_TFS.map(tf => [tf, dataStatus(core.series[tf], quote, nowSec)])) as MsLive['status'];
      const daily = dailyRange(core.series.D1, quote, nowSec);
      const price = quote.price ?? core.analyses.M1.ind.close ?? core.analyses.M5.ind.close;
      const change = price !== null && daily.prevClose ? ((price - daily.prevClose) / daily.prevClose) * 100 : null;
      live = { quote, status, daily, change, loading: this.loader.inflight(core.symbol), now };
      const tf = this.prefs.tf;
      const key = `${core.symbol}|${tf}|${core.dataVersion}|${core.computedAt}`;
      if (!this.commentary || this.commentary.key !== key) {
        const liq = [...core.analyses[tf].liquidity, ...core.context];
        this.commentary = { key, items: commentaryOf(core.symbol, tf, core.analyses[tf], core.analyses, core.overall, core.confluence, liq, core.inst?.digits ?? 2), at: core.computedAt };
      }
      commentary = this.commentary.items; commentaryAt = this.commentary.at;
    }
    return {
      version: this.version, prefs: this.prefs, instruments: this.deps.instruments(), core, live, commentary, commentaryAt,
      alerts: this.alerts, regimes: this.regimes.filter(r => r.symbol === this.prefs.symbol).slice(0, 60), stats: { ...this.loader.stats }, running: this.timer !== null, note: this.note
    };
  }
}

/** Distance of a level from a price: absolute, in ATR and in percent. */
export function distanceOf(price: number, ref: number | null, atrV: number | null): { abs: number | null; atr: number | null; pct: number | null } {
  if (ref === null) return { abs: null, atr: null, pct: null };
  const d = price - ref;
  return { abs: d, atr: atrV ? d / atrV : null, pct: ref ? (d / ref) * 100 : null };
}

export { MS_TF };
