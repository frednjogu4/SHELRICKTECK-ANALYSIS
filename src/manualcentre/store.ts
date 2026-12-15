/*
 * Manual Trading Centre (paper) — screen state.
 *
 * Combines three existing sources into one snapshot for the React view:
 *   - a Chart Desk store (src/chartdesk) for the central chart, indicators,
 *     smart-money overlays, the seven-timeframe matrix and the rules-based
 *     chart reading; it shares the page's candle data layer (one request budget)
 *     and keeps its own layout under a separate storage key;
 *   - the paper hub (src/paper): settings, paper ledger, automation;
 *   - the page's verified quotes.
 *
 * Simulation only: nothing here reaches a broker or the bridge's trade commands.
 */
import { DeskStore, type DeskDeps, type DeskSnap } from '../chartdesk/store.ts';
import { chooseSource } from '../chartdesk/data.ts';
import { STORAGE_KEYS, type ChartType, type IndKind, type SmcLayer, type TfId } from '../chartdesk/types.ts';
import type { PaperHub } from '../paper/hub.ts';
import type { CentreConfig } from '../paper/config.ts';
import { MANUAL_TFS } from '../paper/config.ts';
import type { Snapshot } from '../paper/ledger.ts';
import type { PaperQuote, ScenarioInput } from '../paper/types.ts';
import { computeSignal, type TfSignal } from '../paper/signals.ts';

export const MC_STORAGE_PREFIX = 'mtc-paper:';
export type McTab = 'positions' | 'portfolio' | 'history' | 'settings' | 'audit';
export const MC_TABS: readonly McTab[] = ['positions', 'portfolio', 'history', 'audit', 'settings'];
export const MC_TAB_LABEL: Readonly<Record<McTab, string>> = { positions: 'Paper positions', portfolio: 'Virtual portfolio', history: 'Simulation history', audit: 'Audit trail', settings: 'Paper settings' };
export const MC_CHART_TYPES: readonly ChartType[] = ['candles', 'ohlc', 'line', 'heikin'];
export const MC_OVERLAYS: readonly { readonly id: string; readonly label: string; readonly kind: IndKind; readonly params: Record<string, number>; readonly color: string }[] = [
  { id: 'ema20', label: 'EMA 20', kind: 'EMA', params: { period: 20 }, color: '#E0B45C' },
  { id: 'ema50', label: 'EMA 50', kind: 'EMA', params: { period: 50 }, color: '#5FC9E0' },
  { id: 'ema200', label: 'EMA 200', kind: 'EMA', params: { period: 200 }, color: '#B58CFF' },
  { id: 'sma50', label: 'SMA 50', kind: 'SMA', params: { period: 50 }, color: '#7FA7FF' },
  { id: 'bb', label: 'Bollinger', kind: 'BB', params: { period: 20, mult: 2 }, color: '#8B95A7' },
  { id: 'rsi', label: 'RSI', kind: 'RSI', params: { period: 14 }, color: '#B58CFF' },
  { id: 'macd', label: 'MACD', kind: 'MACD', params: { fast: 12, slow: 26, signal: 9 }, color: '#5FC9E0' },
  { id: 'atr', label: 'ATR', kind: 'ATR', params: { period: 14 }, color: '#E0B45C' }
];
export const MC_LAYERS: readonly { readonly id: SmcLayer; readonly label: string }[] = [
  { id: 'sd', label: 'Support / resistance zones' }, { id: 'bos', label: 'BOS' }, { id: 'choch', label: 'CHOCH' },
  { id: 'liquidity', label: 'Liquidity' }, { id: 'ob', label: 'Order blocks' }, { id: 'fvg', label: 'Fair value gaps' }
];

/** Storage view that keeps the Chart Desk's own keys apart from the Chart Desk page (other keys pass through). */
export function namespacedStorage(base: Storage | null, prefix: string): Storage | null {
  if (!base) return null;
  const map = (k: string) => (k.startsWith('shelricktech-chartdesk') ? prefix + k : k);
  return {
    get length() { return base.length; },
    clear: () => { /* never clear the shared browser storage from here */ },
    key: (i: number) => base.key(i),
    getItem: (k: string) => base.getItem(map(k)),
    setItem: (k: string, v: string) => base.setItem(map(k), v),
    removeItem: (k: string) => base.removeItem(map(k))
  } as Storage;
}

export interface McSnap {
  readonly version: number;
  readonly desk: DeskSnap;
  readonly ledger: Snapshot;
  readonly cfg: CentreConfig;
  readonly symbol: string;
  readonly tf: TfId;
  readonly quote: PaperQuote | null;
  readonly tab: McTab;
  readonly signal: TfSignal | null;
  readonly now: number;
  readonly running: boolean;
  readonly flash: { readonly id: number; readonly tone: 'good' | 'warn' | 'bad'; readonly text: string } | null;
  /** Daily statistics from verified D1 candles (null fields when unavailable). */
  readonly daily: { readonly high: number | null; readonly low: number | null; readonly prevClose: number | null; readonly status: string; readonly feed: string };
}

export interface McDeps extends DeskDeps { readonly hub: PaperHub }

export class McStore {
  readonly desk: DeskStore;
  readonly hub: PaperHub;
  private tab: McTab = 'positions';
  private version = 0;
  private snap: McSnap | null = null;
  private running = false;
  private flashMsg: McSnap['flash'] = null;
  private flashSeq = 0;
  private readonly listeners = new Set<() => void>();
  private readonly offs: (() => void)[] = [];
  private readonly deps: McDeps;
  private sigCache: { key: string; sig: TfSignal | null } = { key: '', sig: null };

  constructor(deps: McDeps) {
    this.deps = deps;
    this.hub = deps.hub;
    const storage = namespacedStorage(deps.storage, MC_STORAGE_PREFIX);
    let firstVisit = true;
    try { firstVisit = !storage?.getItem(STORAGE_KEYS.doc); } catch { /* storage blocked: treat as first visit */ }
    this.desk = new DeskStore({ ...deps, storage, sharedData: deps.hub.data() });
    const ws = this.desk.ws();
    if (ws.grid !== '1') this.desk.setGrid('1');
    const cfg = this.hub.config();
    const pane = ws.panes[ws.active];
    if (pane && firstVisit) {
      /* first visit: the configured default instrument and timeframe */
      if (pane.symbol !== cfg.general.defaultInstrument) this.desk.setSymbol(cfg.general.defaultInstrument);
      if (pane.tf !== cfg.general.defaultTimeframe) this.desk.setTf(cfg.general.defaultTimeframe);
    }
    if (!MANUAL_TFS.includes(this.desk.ws().panes[this.desk.ws().active]?.tf as TfId)) this.desk.setTf('M15');
    this.offs.push(this.desk.subscribe(() => this.emit()));
    this.offs.push(this.hub.ledger.subscribe(() => this.emit()));
    this.offs.push(this.hub.settings.subscribe(() => this.emit()));
    this.offs.push(this.hub.automation.subscribe(() => this.emit()));
  }

  readonly subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  readonly getSnapshot = (): McSnap => { if (!this.snap) this.snap = this.build(); return this.snap; };
  private emit(): void { this.version++; this.snap = null; for (const fn of this.listeners) fn(); }

  start(): void { this.running = true; this.desk.start(); this.desk.loadMtf(false); this.loadDaily(); this.emit(); }
  private dailySrc() {
    const inst = this.desk.getSnapshot().active.inst;
    return { inst, src: chooseSource(inst, this.hub.config().marketData.source, this.hub.mt5Ready()) };
  }
  private loadDaily(): void {
    const { inst, src } = this.dailySrc();
    if (inst && src.source && this.hub.data().due(src.source, inst, 'D1', 30)) void this.hub.data().load(src.source, inst, 'D1', 30).catch(() => { /* shown as UNAVAILABLE */ });
  }
  stop(): void { this.running = false; this.desk.stop(); this.emit(); }
  dispose(): void { this.stop(); for (const off of this.offs.splice(0)) off(); this.desk.dispose(); this.listeners.clear(); }
  onTick(): void { this.desk.onTick(); if (this.running) this.loadDaily(); }

  flash(text: string, tone: 'good' | 'warn' | 'bad' = 'good'): void {
    const id = ++this.flashSeq;
    this.flashMsg = { id, tone, text: String(text).slice(0, 300) };
    this.emit();
    this.deps.setTimeout(() => { if (this.flashMsg?.id === id) { this.flashMsg = null; this.emit(); } }, 5200);
  }

  setTab(t: McTab): void { if (MC_TABS.includes(t)) { this.tab = t; this.emit(); } }
  select(symbol: string): boolean { const ok = this.desk.setSymbol(symbol); if (ok) { this.desk.loadMtf(false); this.loadDaily(); } return ok; }
  setTf(tf: TfId): void { if (MANUAL_TFS.includes(tf)) this.desk.setTf(tf); }
  setChartType(t: ChartType): void { if (MC_CHART_TYPES.includes(t)) this.desk.setChartType(t); }
  overlayOn(id: string): boolean {
    const o = MC_OVERLAYS.find(x => x.id === id); if (!o) return false;
    const p = this.desk.getSnapshot().active.cfg;
    return p.indicators.some(i => i.kind === o.kind && Object.entries(o.params).every(([k, v]) => i.params[k] === v));
  }
  toggleOverlay(id: string): void {
    const o = MC_OVERLAYS.find(x => x.id === id); if (!o) return;
    const p = this.desk.getSnapshot().active.cfg;
    const hit = p.indicators.find(i => i.kind === o.kind && Object.entries(o.params).every(([k, v]) => i.params[k] === v));
    if (hit) this.desk.removeIndicator(hit.id); else this.desk.addIndicator(o.kind, o.params, o.color);
  }
  toggleLayer(l: SmcLayer): void { this.desk.toggleSmc(l); }
  /* ---------- paper actions (simulation only; the ledger validates everything) ---------- */
  createScenario(input: ScenarioInput): boolean {
    const q = this.hub.quote(input.symbol);
    const r = this.hub.ledger.createScenario(input, q, this.hub.config().paper.costs, { origin: 'MANUAL', conditions: this.conditionsText(input.symbol), key: null });
    if (r.ok) { this.flash(`Paper scenario ${r.value.id} recorded (${r.value.status === 'OPEN' ? 'simulated entry at the verified price' : 'waiting for its entry level'}). PAPER / DEMO — no broker order.`); this.setTab('positions'); return true; }
    this.flash(r.errors.join(' '), 'bad'); return false;
  }
  closePosition(id: string): void {
    const p = this.hub.ledger.position(id); if (!p) return;
    const r = this.hub.ledger.close(id, this.hub.quote(p.symbol), 'Ended by the user');
    if (r.ok) this.flash(`Paper position ${id} ended · simulated result USD ${(r.value.realised ?? 0).toFixed(2)}.`); else this.flash(r.errors.join(' '), 'bad');
  }
  addNote(id: string, text: string): boolean { const r = this.hub.ledger.addNote(id, text); if (!r.ok) this.flash(r.errors.join(' '), 'bad'); return r.ok; }
  reset(phrase: string, balance: number): boolean {
    const r = this.hub.ledger.reset(phrase, balance);
    if (r.ok) { this.hub.settings.record('AUTOMATION_EVENT', { event: 'PAPER_PORTFOLIO_RESET', startingBalance: balance }); this.flash('Virtual portfolio reset. Earlier records stay in the history.'); } else this.flash(r.errors.join(' '), 'bad');
    return r.ok;
  }
  startNewLedger(phrase: string, balance: number): boolean { const r = this.hub.ledger.startNewLedger(phrase, balance); if (!r.ok) this.flash(r.errors.join(' '), 'bad'); return r.ok; }
  /** Verified market facts at creation time (stored with the scenario). */
  private conditionsText(symbol: string): string {
    const d = this.desk.getSnapshot(), q = this.hub.quote(symbol);
    const parts = [`Quote ${q?.state ?? 'UNAVAILABLE'}${q && q.price !== null ? ' ' + q.price : ''} (${q?.provider ?? 'none'})`];
    if (d.active.cfg.symbol === symbol) {
      parts.push(`${d.active.cfg.tf} candles ${d.active.series.status} · ${d.active.series.closedCount} closed · ${d.active.series.feed || 'no feed'}`);
      const sig = this.getSnapshot().signal;
      if (sig) parts.push(`technical reading ${sig.signal} · confidence ${sig.confidence ?? 'N/A'} % (${sig.band}) · ${sig.structure}`);
      const ov = d.mtf.view?.overall; if (ov && d.mtf.symbol === symbol) parts.push(`timeframe matrix ${ov.classification}${ov.htfConflict ? ' · ' + ov.htfConflict : ''}`);
    }
    return parts.join(' · ');
  }

  refresh(): void { this.desk.refresh(); this.desk.loadMtf(true); this.flash('Refreshing candles and the timeframe matrix within the request budget.'); }

  private build(): McSnap {
    const desk = this.desk.getSnapshot();
    const symbol = desk.active.cfg.symbol, tf = desk.active.cfg.tf;
    const cfg = this.hub.config();
    /* the chart timeframe's own technical reading (the same engine as the scanner) */
    let signal: TfSignal | null = null;
    const ser = desk.active.series;
    const key = `${symbol}|${tf}|${ser.key}|${ser.closedCount}|${ser.status}|${cfg.updatedAt}`;
    if (this.sigCache.key === key) signal = this.sigCache.sig;
    else {
      signal = ser.status === 'OK' || ser.status === 'STALE'
        ? computeSignal(tf, { status: ser.status, closed: ser.closed, stale: ser.stale, feed: ser.feed, lastCloseEnd: ser.lastCloseEnd, note: ser.error || ser.note, hasVolume: ser.volume !== 'NONE' }, cfg, desk.active.inst?.digits ?? 5)
        : null;
      this.sigCache = { key, sig: signal };
    }
    const { inst: dInst, src: dSrc } = this.dailySrc();
    const dv = this.hub.data().view(dSrc.source, dInst, 'D1', 30, dSrc.reason, null);
    const okD = dv.status === 'OK' || dv.status === 'STALE';
    const forming = okD && dv.formingIndex >= 0 ? dv.bars[dv.formingIndex] ?? null : null;
    const lastClosed = okD ? dv.closed[dv.closed.length - 1] ?? null : null;
    const daily = { high: forming ? forming.h : null, low: forming ? forming.l : null, prevClose: lastClosed ? lastClosed.c : null, status: dv.status, feed: dv.feed || dv.error || dv.note || '' };
    return {
      daily, version: this.version, desk, ledger: this.hub.ledger.getSnapshot(), cfg, symbol, tf, quote: this.hub.quote(symbol), tab: this.tab, signal,
      now: this.deps.now(), running: this.running, flash: this.flashMsg
    };
  }
}
