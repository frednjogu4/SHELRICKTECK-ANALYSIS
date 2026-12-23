/*
 * Manual Trading Centre — external store (useSyncExternalStore).
 *
 * Data sources, all existing:
 *  - Broker quotes, contract specs, candles, positions, pending orders and deal history:
 *    the local Exness MT5 bridge through src/bridge.js (PC-local app only).
 *  - Public prices and candle analysis when no bridge is connected: the app feed and the
 *    shared analysis (the same as the Command Centre); these are labelled "indicative".
 *  - Execution: bridge previews / orders / closes / pending orders and the guarded
 *    management preview/submit. Every action is preview → review → explicit confirm →
 *    submit → broker-confirmed refresh. Nothing is retried automatically.
 */
import type { ChartIndicators, ChartState } from '../command/store.ts';
import { DEFAULT_INDICATORS } from '../command/store.ts';
import { barsFromCandles, weeklyFromDaily, withAtr } from '../command/indicators.ts';
import type { ChartBar, RawCandle } from '../command/types.ts';
import { CHART_TIMEFRAMES, TF_SEC } from '../command/types.ts';
import type {
  AccountFacts, AuditEntry, BottomTab, CatalogueEntry, Category, ChartTf, ConnectionFacts, Deal, EngineTf, Environment, ExecRecord, ExecStatus,
  Flow, FlowKind, Listed, LocalCapability, MarketQuote, MobileTab, PendingOrder, Position, RiskSettings, SymbolSpec, TfAnalysis, Ticket, WatchRow, SharedBook } from './types.ts';
import { accountFrom, errorText, parseDeals, parsePending, parsePositions, parseQuotes, quoteFromBridge, replyError, specFromQuote } from './adapters.ts';
import { MAX_QUOTE_AGE_MS, RISK_PRESETS, calcRisk, effectiveRiskPct, floorToStep, num, orderTypeOf, referencePrice, roundPrice, selectedTp, tpLadder, validateTicket } from './risk.ts';
import type { RiskResult, Validation } from './risk.ts';
import { fxWeekOpen } from '../command/sessions.ts';
import { marketHoliday } from '../../server/lib/markethours.js';

type Obj = Record<string, unknown>;

/** The markets of the workstation: display name, catalogue symbol, broker-name candidates. */
interface Spec { readonly display: string; readonly symbol: string; readonly category: Category; readonly aliases: readonly string[]; readonly name?: string }
export const MARKETS: readonly Spec[] = [
  { display: 'EURUSD', symbol: 'EUR/USD', category: 'Forex', aliases: ['EURUSD'] },
  { display: 'GBPUSD', symbol: 'GBP/USD', category: 'Forex', aliases: ['GBPUSD'] },
  { display: 'USDJPY', symbol: 'USD/JPY', category: 'Forex', aliases: ['USDJPY'] },
  { display: 'GBPJPY', symbol: 'GBP/JPY', category: 'Forex', aliases: ['GBPJPY'] },
  { display: 'AUDUSD', symbol: 'AUD/USD', category: 'Forex', aliases: ['AUDUSD'] },
  { display: 'USDCAD', symbol: 'USD/CAD', category: 'Forex', aliases: ['USDCAD'] },
  { display: 'USDCHF', symbol: 'USD/CHF', category: 'Forex', aliases: ['USDCHF'] },
  { display: 'NZDUSD', symbol: 'NZD/USD', category: 'Forex', aliases: ['NZDUSD'] },
  { display: 'XAUUSD', symbol: 'XAU/USD', category: 'Metals', aliases: ['XAUUSD'] },
  { display: 'XAGUSD', symbol: 'XAG/USD', category: 'Metals', aliases: ['XAGUSD'] },
  { display: 'US30', symbol: 'US30', category: 'Indices', aliases: ['US30'] },
  { display: 'NAS100', symbol: 'NAS100', category: 'Indices', aliases: ['NAS100', 'USTEC', 'US100'] },
  { display: 'US500', symbol: 'SPX500', category: 'Indices', aliases: ['US500', 'SPX500'] },
  { display: 'GER40', symbol: 'GER40', category: 'Indices', aliases: ['GER40', 'DE40', 'DE30'] },
  { display: 'UK100', symbol: 'UK100', category: 'Indices', aliases: ['UK100'] },
  { display: 'USOIL', symbol: 'USOIL', category: 'Commodities', aliases: ['USOIL', 'XTIUSD', 'WTI'], name: 'WTI crude oil' },
  { display: 'UKOIL', symbol: 'UKOIL', category: 'Commodities', aliases: ['UKOIL', 'XBRUSD', 'BRENT'], name: 'Brent crude oil' },
  { display: 'BTCUSD', symbol: 'BTC/USD', category: 'Crypto', aliases: ['BTCUSD'] },
  { display: 'ETHUSD', symbol: 'ETH/USD', category: 'Crypto', aliases: ['ETHUSD'] }
];
export const CATEGORY_ORDER: readonly Category[] = ['Forex', 'Metals', 'Indices', 'Commodities', 'Crypto'];

export interface LiveQuoteLike { readonly price: number | null; readonly bid: number | null; readonly ask: number | null; readonly at: number }

export interface BridgeApi {
  readonly status: () => string;
  readonly quotes: (symbols: string[]) => Promise<unknown>;
  readonly positions: () => Promise<unknown>;
  readonly pending: () => Promise<unknown>;
  readonly deals: (days: number) => Promise<unknown>;
  readonly history: (symbol: string, tf: string, count: number) => Promise<unknown>;
  readonly previewOrder: (o: Obj) => Promise<unknown>;
  readonly placeOrder: (o: Obj) => Promise<unknown>;
  readonly closeOrder: (o: Obj) => Promise<unknown>;
  readonly previewPending: (o: Obj) => Promise<unknown>;
  readonly placePending: (o: Obj) => Promise<unknown>;
  readonly management: (stage: 'preview' | 'submit', payload: Obj) => Promise<unknown>;
}

export interface ManualDeps {
  readonly instruments: readonly CatalogueEntry[];
  readonly feedQuote: (symbol: string) => LiveQuoteLike;
  readonly canAnalyze: (symbol: string) => boolean;
  readonly analyze: (symbol: string, tf: EngineTf) => Promise<TfAnalysis>;
  readonly dailyCandles: (symbol: string) => Promise<{ readonly candles: readonly RawCandle[]; readonly source: string }>;
  readonly bridge: BridgeApi;
  /** The verified broker snapshot (state.broker.account) when the connected broker is MT5. */
  readonly account: () => unknown;
  readonly brokerType: () => string | null;
  readonly capability: () => LocalCapability | null;
  readonly localApp: () => boolean;
  readonly hosted: () => boolean;
  readonly snapshotFailed: () => boolean;
  readonly refreshAccount: () => Promise<unknown>;
  readonly audit: (action: string, detail: Obj) => void;
  readonly notify: (title: string, body: string, kind: 'ok' | 'warn' | 'err') => void;
  readonly openConnections: () => void;
  readonly storage: Storage | null;
  readonly now: () => number;
  readonly setInterval: (fn: () => void, ms: number) => unknown;
  readonly clearInterval: (id: unknown) => void;
  readonly setTimeout: (fn: () => void, ms: number) => unknown;
  /** The shared broker book (src/portfolio). When present, positions / pending / deals come from it: one broker sync for the app. */
  readonly book?: SharedBook;
}

export interface Filters { readonly category: Category | 'All' | 'Favourites'; readonly search: string }

export interface ManualSnapshot {
  readonly version: number;
  readonly now: number;
  readonly rows: readonly WatchRow[];
  readonly visibleRows: readonly WatchRow[];
  readonly favourites: readonly string[];
  readonly filters: Filters;
  readonly selected: WatchRow;
  readonly chart: ChartState;
  readonly indicators: ChartIndicators;
  readonly account: AccountFacts | null;
  readonly connection: ConnectionFacts;
  readonly ticket: Ticket;
  readonly risk: RiskResult;
  readonly validation: Validation;
  readonly settings: RiskSettings;
  readonly positions: Listed<Position>;
  readonly pending: Listed<PendingOrder>;
  readonly deals: Listed<Deal>;
  readonly historyDays: number;
  readonly flow: Flow | null;
  readonly execLog: readonly ExecRecord[];
  readonly audit: readonly AuditEntry[];
  readonly bottomTab: BottomTab;
  readonly mobileTab: MobileTab;
  readonly executionReady: boolean;
  readonly executionBlocker: string;
  readonly visible: boolean;
  readonly busy: boolean;
}

const STORE_KEY = 'aurum.mtc.v1';
const LOG_KEY = 'aurum.mtc.exec.v1';
const AUDIT_KEY = 'aurum.mtc.audit.v1';
const QUOTE_MS = 2000;
const BOOK_MS = 5000;
const DEALS_MS = 60_000;
const PREVIEW_MS = 30_000;
const CHART_COUNT = 300;
const HISTORY_TTL = 60_000;

export const DEFAULT_TICKET: Ticket = {
  side: 'BUY', type: 'MARKET', entry: '', lots: '', sl: '', tp1: '', tp2: '', tp3: '', tpChoice: 'TP1', expiry: 'GTC', expiryAt: '', comment: '',
  riskPreset: 0.5, customRisk: ''
};
export const DEFAULT_SETTINGS: RiskSettings = { dailyLossPct: 2, maxLots: 0.1, defaultRiskPct: 0.5, confirmDemo: true };

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 8);

interface ResolveState { aliasIndex: number; resolved: string | null; message: string }
interface ChartEntry { at: number; bars: ChartBar[]; source: string; failed: boolean; pending: boolean; detail: string }

export class ManualStore {
  private readonly deps: ManualDeps;
  private readonly listeners = new Set<() => void>();
  private readonly catalogue: Map<string, CatalogueEntry>;
  private readonly resolve = new Map<string, ResolveState>();
  private readonly bridgeQuotes = new Map<string, Obj>();
  private readonly charts = new Map<string, ChartEntry>();
  private readonly analyses = new Map<string, { at: number; value: TfAnalysis | null; pending: boolean }>();
  private snap: ManualSnapshot | null = null;
  private version = 0;
  private visible = false;
  private disposed = false;
  private timers: unknown[] = [];
  private selectedDisplay = 'XAUUSD';
  private tf: ChartTf = 'M15';
  private indicators: ChartIndicators = { ...DEFAULT_INDICATORS, atr: false, macd: false };
  private filters: Filters = { category: 'All', search: '' };
  private favourites: string[] = ['XAUUSD', 'EURUSD', 'NAS100'];
  private ticket: Ticket = DEFAULT_TICKET;
  private settings: RiskSettings = DEFAULT_SETTINGS;
  private positions: Listed<Position> = { items: [], state: 'idle', at: null, error: '' };
  private pending: Listed<PendingOrder> = { items: [], state: 'idle', at: null, error: '' };
  private deals: Listed<Deal> = { items: [], state: 'idle', at: null, error: '' };
  private historyDays = 7;
  private flow: Flow | null = null;
  private execLog: ExecRecord[] = [];
  private auditLog: AuditEntry[] = [];
  private bottomTab: BottomTab = 'positions';
  private mobileTab: MobileTab = 'chart';
  private busy = false;
  private quoteInFlight = false;
  private bookInFlight = false;
  private lastDeals = 0;
  private lastStatus = '';
  /** Acknowledged actions awaiting evidence in the refreshed MT5 book (record id → expectation). */
  private verify = new Map<string, { flowId: string; ticket: number; expect: 'position' | 'pending' | 'no_position' | 'no_pending' | 'sltp' | 'volume'; sl?: number; tp?: number; volume?: number; until: number }>();

  private bookOff: (() => void) | null = null;

  constructor(deps: ManualDeps) {
    this.deps = deps;
    this.catalogue = new Map(deps.instruments.map(i => [i.s, i]));
    this.load();
    if (deps.book) this.bookOff = deps.book.subscribe(() => { if (!this.disposed) this.onBook(); });
  }

  /** Copy the shared book (src/portfolio) and verify acknowledged actions against it. */
  private onBook(): void {
    const book = this.deps.book;
    if (!book) return;
    const L = book.lists();
    this.positions = L.positions; this.pending = L.pending;
    const since = this.deps.now() - this.historyDays * 86_400_000;
    this.deals = { ...L.deals, items: L.deals.items.filter(d => d.at >= since) };
    if (this.verify.size && L.positions.state === 'ready' && L.pending.state === 'ready') this.reconcile(L.positions.items, L.pending.items);
    this.emit();
  }

  /* ------------------------------------------------------------ store plumbing */
  readonly subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  readonly getSnapshot = (): ManualSnapshot => { if (!this.snap) this.snap = this.build(); return this.snap; };
  private emit(): void { this.snap = null; this.version++; for (const fn of [...this.listeners]) { try { fn(); } catch { /* listener errors never stop the store */ } } }
  refresh(): void { if (!this.disposed) this.emit(); }

  private load(): void {
    try {
      const raw = this.deps.storage?.getItem(STORE_KEY);
      if (raw) {
        const s = JSON.parse(raw) as Obj;
        if (typeof s.selected === 'string' && MARKETS.some(m => m.display === s.selected)) this.selectedDisplay = s.selected;
        if (typeof s.tf === 'string' && (CHART_TIMEFRAMES as readonly string[]).includes(s.tf)) this.tf = s.tf as ChartTf;
        if (Array.isArray(s.favourites)) this.favourites = s.favourites.filter((f): f is string => typeof f === 'string' && MARKETS.some(m => m.display === f));
        if (s.indicators && typeof s.indicators === 'object') this.indicators = { ...this.indicators, ...(s.indicators as Partial<ChartIndicators>) };
        if (s.settings && typeof s.settings === 'object') {
          const x = s.settings as Partial<RiskSettings>;
          this.settings = {
            dailyLossPct: clamp(Number(x.dailyLossPct), 0.1, 10, DEFAULT_SETTINGS.dailyLossPct),
            maxLots: clamp(Number(x.maxLots), 0.01, 100, DEFAULT_SETTINGS.maxLots),
            defaultRiskPct: clamp(Number(x.defaultRiskPct), 0.05, 1, DEFAULT_SETTINGS.defaultRiskPct),
            confirmDemo: x.confirmDemo !== false
          };
        }
      }
      const log = this.deps.storage?.getItem(LOG_KEY);
      if (log) { const a = JSON.parse(log); if (Array.isArray(a)) this.execLog = a.slice(0, 50); }
      const au = this.deps.storage?.getItem(AUDIT_KEY);
      if (au) { const a = JSON.parse(au); if (Array.isArray(a)) this.auditLog = a.slice(0, 200); }
    } catch { /* corrupt storage is ignored */ }
    const preset = this.settings.defaultRiskPct;
    this.ticket = { ...this.ticket, riskPreset: RISK_PRESETS.includes(preset) ? preset : 'custom', customRisk: RISK_PRESETS.includes(preset) ? '' : String(preset) };
  }

  private save(): void {
    try {
      this.deps.storage?.setItem(STORE_KEY, JSON.stringify({ selected: this.selectedDisplay, tf: this.tf, favourites: this.favourites, indicators: this.indicators, settings: this.settings }));
    } catch { /* storage full or blocked */ }
  }
  private saveLogs(): void {
    try {
      this.deps.storage?.setItem(LOG_KEY, JSON.stringify(this.execLog.slice(0, 50)));
      this.deps.storage?.setItem(AUDIT_KEY, JSON.stringify(this.auditLog.slice(0, 200)));
    } catch { /* ignore */ }
  }

  /* ------------------------------------------------------------ lifecycle */
  start(): void {
    if (this.disposed || this.visible) { this.emit(); return; }
    this.visible = true;
    this.timers.push(this.deps.setInterval(() => this.pollQuotes(), QUOTE_MS));
    this.timers.push(this.deps.setInterval(() => this.pollBook(false), BOOK_MS));
    this.timers.push(this.deps.setInterval(() => this.tick(), 1000));
    this.pollQuotes(); this.pollBook(true); this.wantChart();
    this.emit();
  }
  stop(): void {
    this.visible = false;
    for (const t of this.timers) this.deps.clearInterval(t);
    this.timers = [];
    this.emit();
  }
  dispose(): void { this.stop(); this.disposed = true; this.listeners.clear(); if (this.bookOff) { this.bookOff(); this.bookOff = null; } }

  private tick(): void {
    const st = this.connectedStatus();
    if (st !== this.lastStatus) { this.lastStatus = st; if (st === 'connected') { this.pollBook(true); this.charts.clear(); this.wantChart(); } }
    if (this.flow && this.flow.stage === 'review' && this.flow.expiresAt && this.deps.now() > this.flow.expiresAt) {
      this.flow = { ...this.flow, stage: 'failed', message: 'The 30-second preview expired. Nothing was sent. Review again for fresh broker checks.' };
    }
    this.emit();
  }

  private connectedStatus(): string { try { return this.deps.bridge.status(); } catch { return 'error'; } }
  private bridgeReady(): boolean { return this.connectedStatus() === 'connected' && this.deps.brokerType() === 'mt5' && !this.deps.hosted(); }

  /* ------------------------------------------------------------ quotes */
  private candidate(display: string): string {
    const spec = MARKETS.find(m => m.display === display) as Spec;
    const r = this.resolve.get(display);
    if (r?.resolved) return r.resolved;
    return spec.aliases[Math.min(r?.aliasIndex ?? 0, spec.aliases.length - 1)] as string;
  }

  private async pollQuotes(): Promise<void> {
    if (!this.visible || this.quoteInFlight || !this.bridgeReady()) return;
    this.quoteInFlight = true;
    const requested = MARKETS.map(m => this.candidate(m.display));
    try {
      const { quotes, unresolved } = parseQuotes(await this.deps.bridge.quotes(requested));
      MARKETS.forEach((m, i) => {
        const name = requested[i] as string;
        const q = quotes.get(name);
        const r = this.resolve.get(m.display) ?? { aliasIndex: 0, resolved: null, message: '' };
        if (q) { this.bridgeQuotes.set(m.display, q); this.resolve.set(m.display, { ...r, resolved: typeof q.symbol === 'string' ? q.symbol : name, message: '' }); }
        else if (unresolved.has(name)) {
          const next = r.resolved ? r.aliasIndex : Math.min(r.aliasIndex + 1, m.aliases.length);
          this.resolve.set(m.display, { aliasIndex: next, resolved: r.resolved, message: unresolved.get(name) || 'Not offered by the connected MT5 terminal.' });
        }
      });
    } catch { /* transport errors are shown by the connection state */ }
    finally { this.quoteInFlight = false; this.emit(); }
  }

  private rowFor(spec: Spec, now: number): WatchRow {
    const entry = this.catalogue.get(spec.symbol) ?? null;
    const digitsCat = entry && Number.isInteger(entry.d) ? entry.d : 2;
    const bq = this.bridgeQuotes.get(spec.display);
    const res = this.resolve.get(spec.display);
    const bridge = this.bridgeReady();
    let quote: MarketQuote = { bid: null, ask: null, at: 0, dayHigh: null, dayLow: null, changePct: null, source: 'none' };
    let specFacts: SymbolSpec | null = null;
    if (bridge && bq) { quote = quoteFromBridge(bq); specFacts = specFromQuote(bq); }
    else if (entry) {
      const f = this.deps.feedQuote(spec.symbol);
      quote = { bid: f.bid, ask: f.ask, at: f.at, dayHigh: null, dayLow: null, changePct: null, source: f.price || f.bid ? 'feed' : 'none' };
      if (!f.bid && f.price) quote = { ...quote, bid: f.price, ask: f.price };
    }
    const digits = specFacts?.digits ?? digitsCat;
    let status: WatchRow['status'] = 'UNAVAILABLE', detail = '';
    const age = quote.at ? now - quote.at : Infinity;
    const notOffered = bridge && !res?.resolved && res && res.aliasIndex >= spec.aliases.length;
    if (notOffered) { status = 'NOT_OFFERED'; detail = res?.message || 'The connected MT5 terminal does not offer this symbol.'; }
    else if (quote.source === 'none') { status = bridge ? 'UNAVAILABLE' : entry ? 'UNAVAILABLE' : 'NO_BRIDGE'; detail = entry ? 'No price received yet.' : 'Prices for this market come only from the PC bridge (MT5).'; }
    else if (age <= MAX_QUOTE_AGE_MS) { status = 'LIVE'; detail = quote.source === 'bridge' ? 'Broker bid/ask from the local MT5 terminal.' : 'Public feed price (indicative; not your broker\u2019s executable bid/ask).'; }
    else {
      const weekend = spec.category !== 'Crypto' && !fxWeekOpen(now);
      status = weekend ? 'CLOSED' : 'STALE';
      detail = weekend ? 'Market closed for ' + (marketHoliday('forex', now)?.name ?? 'the weekend') + '; last price shown.' : 'No tick for over 60 s; the last price is shown as stale.';
    }
    if (specFacts && specFacts.tradeMode === 0) { status = 'CLOSED'; detail = 'The broker reports trading disabled for this symbol.'; }
    return {
      display: spec.display, appSymbol: entry ? spec.symbol : null, bridgeSymbol: res?.resolved ?? this.candidate(spec.display),
      name: spec.name ?? entry?.n ?? spec.display, category: spec.category, digits, quote, spec: specFacts, status, detail
    };
  }

  /* ------------------------------------------------------------ positions, pending, deals */
  private async pollBook(force: boolean): Promise<void> {
    if ((!this.visible && !force) || this.bookInFlight) return;
    if (!this.bridgeReady()) {
      const state = this.deps.hosted() ? 'unavailable' : 'idle';
      this.positions = { ...this.positions, state, items: [] }; this.pending = { ...this.pending, state, items: [] };
      return;
    }
    if (this.deps.book) {
      // One broker sync for the whole app: the shared book reads MT5 and notifies every view.
      this.bookInFlight = true;
      try { await this.deps.book.sync(force); } catch { /* the book records its own failure state */ } finally { this.bookInFlight = false; this.onBook(); }
      return;
    }
    this.bookInFlight = true;
    if (this.positions.state === 'idle') this.positions = { ...this.positions, state: 'loading' };
    if (this.pending.state === 'idle') this.pending = { ...this.pending, state: 'loading' };
    const now = this.deps.now();
    try {
      const [p, o] = await Promise.allSettled([this.deps.bridge.positions(), this.deps.bridge.pending()]);
      const pl = p.status === 'fulfilled' ? parsePositions(p.value) : null;
      const ol = o.status === 'fulfilled' ? parsePending(o.value) : null;
      this.positions = pl ? { items: pl, state: 'ready', at: now, error: '' } : { ...this.positions, state: 'failed', error: p.status === 'rejected' ? errorText(p.reason).message : (replyError(p.value)?.message ?? 'Positions could not be verified.') };
      this.pending = ol ? { items: ol, state: 'ready', at: now, error: '' } : { ...this.pending, state: 'failed', error: o.status === 'rejected' ? errorText(o.reason).message : (replyError(o.value)?.message ?? 'Pending orders could not be verified.') };
      if (pl && ol) this.reconcile(pl, ol);
      if (force || now - this.lastDeals > DEALS_MS) await this.loadDeals();
    } finally { this.bookInFlight = false; this.emit(); }
  }


  /** Upgrade ACKNOWLEDGED records to BROKER_CONFIRMED once the MT5 book shows the outcome. */
  private reconcile(pl: readonly Position[], ol: readonly PendingOrder[]): void {
    const now = this.deps.now();
    for (const [id, v] of [...this.verify]) {
      const pos = pl.find(p => p.ticket === v.ticket), ord = ol.find(o => o.ticket === v.ticket);
      const ok = v.expect === 'position' ? !!pos : v.expect === 'pending' ? !!ord : v.expect === 'no_position' ? !pos : v.expect === 'no_pending' ? !ord
        : v.expect === 'sltp' ? !!(pos ?? ord) && Math.abs(((pos ?? ord) as Position).sl! - (v.sl ?? 0)) < 1e-9 && Math.abs(((pos ?? ord) as Position).tp! - (v.tp ?? 0)) < 1e-9
          : !!pos && Math.abs(pos.volume - (v.volume ?? -1)) < 1e-9;
      if (!ok && now < v.until) continue;
      this.verify.delete(id);
      const status: ExecStatus = ok ? 'BROKER_CONFIRMED' : 'UNVERIFIED';
      this.execLog = this.execLog.map(r => (r.id === id ? { ...r, status, message: r.message + (ok ? ' · verified in MT5' : ' · not seen in MT5 within 60 s; check the terminal') } : r));
      this.auditLog = this.auditLog.map((a, i) => (i < 20 && a.requestId === (this.execLog.find(r => r.id === id)?.requestId) && a.status === 'ACKNOWLEDGED' ? { ...a, status } : a));
      if (this.flow && this.flow.id === v.flowId && this.flow.stage === 'acknowledged') this.flow = { ...this.flow, stage: ok ? 'confirmed' : 'failed', message: this.flow.message + (ok ? ' Verified in MT5.' : ' Not yet visible in MT5 — check the terminal.') };
    }
    this.saveLogs();
  }

  async loadDeals(days = this.historyDays): Promise<void> {
    if (!this.bridgeReady()) { this.deals = { ...this.deals, state: this.deps.hosted() ? 'unavailable' : 'idle' }; this.emit(); return; }
    this.historyDays = days; this.lastDeals = this.deps.now();
    if (this.deps.book) {
      try { await this.deps.book.loadDeals(days); } catch { /* recorded by the book */ }
      this.onBook();
      return;
    }
    this.deals = { ...this.deals, state: 'loading' }; this.emit();
    try {
      const r = await this.deps.bridge.deals(days);
      const list = parseDeals(r);
      this.deals = list ? { items: list, state: 'ready', at: this.deps.now(), error: '' } : { ...this.deals, state: 'failed', error: replyError(r)?.message ?? 'Deal history could not be read.' };
    } catch (e) { this.deals = { ...this.deals, state: 'failed', error: errorText(e).message }; }
    this.emit();
  }

  /* ------------------------------------------------------------ chart */
  private wantChart(): void {
    if (!this.visible) return;
    const row = this.selectedRow();
    const key = this.chartKey(row);
    const e = this.charts.get(key);
    const now = this.deps.now();
    const ttl = Math.min(HISTORY_TTL, TF_SEC[this.tf] * 1000);
    if (e && (e.pending || now - e.at < (e.failed ? 20_000 : ttl))) return;
    this.charts.set(key, { at: e?.at ?? 0, bars: e?.bars ?? [], source: e?.source ?? '', failed: false, pending: true, detail: '' });
    const tf = this.tf;
    const finish = (bars: ChartBar[], source: string, detail = '') => {
      this.charts.set(key, { at: this.deps.now(), bars, source, failed: bars.length < 2, pending: false, detail: bars.length < 2 ? (detail || 'Not enough candles.') : detail });
      this.emit();
    };
    const fail = (msg: string) => { this.charts.set(key, { at: this.deps.now(), bars: [], source: '', failed: true, pending: false, detail: msg }); this.emit(); };
    if (this.bridgeReady() && row.status !== 'NOT_OFFERED') {
      this.deps.bridge.history(row.bridgeSymbol, tf, CHART_COUNT).then(r => {
        const o = r as Obj | null;
        if (!o || o.type !== 'history' || !Array.isArray(o.candles)) { fail(replyError(r)?.message ?? 'The MT5 terminal returned no candles.'); return; }
        const candles = (o.candles as Obj[]).map(c => ({ time: Number(c.time), open: Number(c.open), high: Number(c.high), low: Number(c.low), close: Number(c.close), volume: Number(c.volume) }))
          .filter(c => [c.time, c.open, c.high, c.low, c.close].every(Number.isFinite));
        // The newest MT5 bar is still forming: chart closed candles only (the live price is a separate line).
        const nowSec = Math.floor(this.deps.now() / 1000);
        const closed = candles.filter(c => c.time + TF_SEC[tf] <= nowSec);
        finish(barsFromCandles(closed, 200), 'Exness MT5 terminal candles (' + String(o.symbol || row.bridgeSymbol) + ')', closed.length + ' closed ' + tf + ' candles');
      }, e => fail(errorText(e).message));
    } else if (row.appSymbol && this.deps.canAnalyze(row.appSymbol)) {
      const sym = row.appSymbol;
      if (tf === 'W1') {
        this.deps.dailyCandles(sym).then(res => {
          const bars = barsFromCandles(weeklyFromDaily(res.candles, Math.floor(this.deps.now() / 1000)));
          finish(bars, res.source + ' · weekly bars built from D1 candles');
        }, e => fail('Daily candle history could not be read (' + errorText(e).message + ').'));
      } else {
        this.deps.analyze(sym, tf).then(a => {
          this.analyses.set(sym + '|' + tf, { at: this.deps.now(), value: a, pending: false });
          const bars = Array.isArray(a?.chart) ? withAtr(a.chart as readonly ChartBar[]) : [];
          finish(bars, a?.source ?? '', a?.status === 'AVAILABLE' ? '' : (a?.reason || a?.detail || ''));
        }, e => fail(errorText(e).message));
      }
    } else {
      fail(row.appSymbol ? 'No candle provider for this market on this surface.' : 'Candles for ' + row.display + ' come only from the PC bridge (connect MT5 on the PC-local app).');
    }
  }

  private chartKey(row: WatchRow): string { return (this.bridgeReady() ? 'mt5:' + row.bridgeSymbol : 'pub:' + row.display) + '|' + this.tf; }

  private chartState(row: WatchRow): ChartState {
    const e = this.charts.get(this.chartKey(row));
    const analysis = row.appSymbol ? (this.analyses.get(row.appSymbol + '|' + (this.tf === 'W1' ? 'D1' : this.tf))?.value ?? null) : null;
    if (!e) return { symbol: row.display, tf: this.tf, state: this.visible ? 'loading' : 'idle', analysis, bars: [], source: '', detail: '' };
    if (e.pending && !e.bars.length) return { symbol: row.display, tf: this.tf, state: 'loading', analysis, bars: [], source: '', detail: '' };
    return { symbol: row.display, tf: this.tf, state: e.failed ? 'failed' : 'ready', analysis, bars: e.bars, source: e.source, detail: e.detail };
  }

  /* ------------------------------------------------------------ snapshot */
  private selectedRow(now = this.deps.now()): WatchRow {
    const spec = MARKETS.find(m => m.display === this.selectedDisplay) ?? (MARKETS[8] as Spec);
    return this.rowFor(spec, now);
  }

  private connection(): ConnectionFacts {
    return { bridge: this.connectedStatus(), brokerType: this.deps.brokerType(), hosted: this.deps.hosted(), localApp: this.deps.localApp(),
      capability: this.deps.capability(), snapshotFailed: this.deps.snapshotFailed() };
  }

  private build(): ManualSnapshot {
    const now = this.deps.now();
    const rows = MARKETS.map(m => this.rowFor(m, now));
    const selected = rows.find(r => r.display === this.selectedDisplay) ?? (rows[8] as WatchRow);
    const connection = this.connection();
    const account = connection.brokerType === 'mt5' && !connection.hosted ? accountFrom(this.deps.account(), null) : null;
    const capability = connection.capability;
    const ticket = this.ticket;
    const entry = referencePrice(ticket, selected.quote);
    const risk = calcRisk({ side: ticket.side, entry, sl: num(ticket.sl), tp: selectedTp(ticket), lots: num(ticket.lots), riskPct: effectiveRiskPct(ticket), spec: selected.spec, account, capability });
    const validation = validateTicket({ ticket, quote: selected.quote, spec: selected.spec, account, capability, settings: this.settings,
      positions: this.positions.items, pending: this.pending.items, risk, now, category: selected.category });
    const q = this.filters.search.trim().toLowerCase();
    const visibleRows = rows.filter(r => (this.filters.category === 'All' || (this.filters.category === 'Favourites' ? this.favourites.includes(r.display) : r.category === this.filters.category))
      && (!q || r.display.toLowerCase().includes(q) || r.name.toLowerCase().includes(q)));
    const { ready, blocker } = this.executionState(connection, account);
    return {
      version: this.version, now, rows, visibleRows, favourites: this.favourites, filters: this.filters, selected,
      chart: this.chartState(selected), indicators: this.indicators, account, connection, ticket, risk, validation, settings: this.settings,
      positions: this.positions, pending: this.pending, deals: this.deals, historyDays: this.historyDays, flow: this.flow,
      execLog: this.execLog, audit: this.auditLog, bottomTab: this.bottomTab, mobileTab: this.mobileTab,
      executionReady: ready, executionBlocker: blocker, visible: this.visible, busy: this.busy
    };
  }

  private executionState(c: ConnectionFacts, account: AccountFacts | null): { ready: boolean; blocker: string } {
    if (c.hosted) return { ready: false, blocker: 'This hosted page is analysis-only. Manual execution runs only in the PC-local app (http://127.0.0.1:8788/app) next to MetaTrader 5.' };
    if (!c.localApp) return { ready: false, blocker: 'Manual execution runs only in the PC-local app at http://127.0.0.1:8788/app.' };
    if (c.bridge !== 'connected') return { ready: false, blocker: 'The local MT5 bridge is not connected. Start it and connect your Exness account in Settings → Connections.' };
    if (c.brokerType !== 'mt5' || !account) return { ready: false, blocker: 'Connect and verify your Exness MT5 account (DEMO or REAL) first.' };
    if (c.snapshotFailed) return { ready: false, blocker: 'The last broker snapshot failed; reconnect the account before trading.' };
    if (!c.capability) return { ready: false, blocker: 'The connected bridge does not advertise local manual execution. Update the local bridge (local-manual-v2).' };
    if (!account.environment || !c.capability.environments.includes(account.environment)) return { ready: false, blocker: 'The connected account mode is not enabled for manual execution.' };
    if (account.emergencyStopped) return { ready: false, blocker: 'The bridge EMERGENCY STOP is latched.' };
    return { ready: true, blocker: '' };
  }

  /* ------------------------------------------------------------ UI actions */
  select(display: string): void {
    if (!MARKETS.some(m => m.display === display) || display === this.selectedDisplay) { this.mobileTab = 'chart'; this.emit(); return; }
    this.selectedDisplay = display;
    // Levels belong to one instrument: a symbol switch clears them instead of carrying them over.
    this.ticket = { ...this.ticket, entry: '', lots: '', sl: '', tp1: '', tp2: '', tp3: '' };
    if (this.flow && this.flow.stage === 'review') this.flow = null;
    this.save(); this.wantChart(); this.emit();
  }
  setTf(tf: ChartTf): void { if (tf === this.tf) return; this.tf = tf; this.save(); this.wantChart(); this.emit(); }
  setIndicators(patch: Partial<ChartIndicators>): void { this.indicators = { ...this.indicators, ...patch }; this.save(); this.emit(); }
  setFilters(patch: Partial<Filters>): void { this.filters = { ...this.filters, ...patch }; this.emit(); }
  toggleFavourite(display: string): void {
    this.favourites = this.favourites.includes(display) ? this.favourites.filter(f => f !== display) : [...this.favourites, display];
    this.save(); this.emit();
  }
  setTicket(patch: Partial<Ticket>): void { this.ticket = { ...this.ticket, ...patch }; this.emit(); }
  setSettings(patch: Partial<RiskSettings>): void { this.settings = { ...this.settings, ...patch }; this.save(); this.emit(); }
  setBottomTab(t: BottomTab): void { this.bottomTab = t; if (t === 'history' || t === 'risk') { if (this.deals.state === 'idle') this.loadDeals(); } this.emit(); }
  setMobileTab(t: MobileTab): void { this.mobileTab = t; this.emit(); }
  reloadChart(): void { this.charts.delete(this.chartKey(this.selectedRow())); this.wantChart(); this.emit(); }
  refreshBook(): void { this.pollBook(true); }
  openConnections(): void { this.deps.openConnections(); }

  /** Fill the lot field with the risk-based recommendation (broker step, within the caps). */
  applyRecommendedLots(): void {
    const s = this.getSnapshot();
    if (s.risk.recommendedLots !== null) this.setTicket({ lots: String(s.risk.recommendedLots) });
  }
  /** Fill TP1–TP3 at 2R / 3R / 4R from the entry and stop. */
  applyTpLadder(): void {
    const s = this.getSnapshot();
    const [a, b, c] = tpLadder(this.ticket.side, referencePrice(this.ticket, s.selected.quote), num(this.ticket.sl), s.selected.spec, s.selected.digits);
    const f = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v));
    this.setTicket({ tp1: f(a), tp2: f(b), tp3: f(c) });
  }
  /** Use the current bid/ask (rounded to the broker grid) as the pending trigger. */
  entryFromMarket(): void {
    const s = this.getSnapshot();
    const p = this.ticket.side === 'BUY' ? s.selected.quote.ask : s.selected.quote.bid;
    if (p) this.setTicket({ entry: String(roundPrice(p, s.selected.spec, s.selected.digits)) });
  }
  /** Use the chart's latest closed-bar ATR for a stop 1.5 ATR away. */
  stopFromAtr(): void {
    const s = this.getSnapshot();
    const last = [...s.chart.bars].reverse().find(b => b.atr !== null && b.atr !== undefined);
    const entry = referencePrice(this.ticket, s.selected.quote);
    if (!last?.atr || !entry) return;
    const dir = this.ticket.side === 'BUY' ? -1 : 1;
    this.setTicket({ sl: String(roundPrice(entry + dir * last.atr * 1.5, s.selected.spec, s.selected.digits)) });
  }

  /**
   * Sniper Entry MANUAL DEMO hand-off: put a house-engine (S1) signal on the ticket and ask the
   * bridge for its no-send preview. Nothing is sent here — the user still reviews and confirms
   * through the same review → confirm step as every manual order. DEMO accounts only; a REAL
   * account stays read-only for the Sniper desk. Returns a refusal code or null.
   */
  /** Sniper DEMO hand-off (kept for callers that must stay DEMO only). */
  stageDemoSignal(plan: { readonly symbol: string; readonly side: 'BUY' | 'SELL'; readonly sl: number; readonly tp: number; readonly riskPct: number }): Promise<string | null> {
    return this.stageSignal(plan, 'demo');
  }
  /**
   * Sniper hand-off to the normal review flow. `environment` is the mode the operator sees; it must
   * equal the verified account mode, so DEMO never becomes REAL silently. REAL reviews always need
   * the explicit confirmation box (needsAck), exactly like a REAL order from the ticket.
   */
  /** The bridge-reported risk per trade in force (owner-set, bridge/ownerlimits.py); 0.25 % until it is known. */
  private riskCeiling(): number {
    const c = this.deps.capability();
    return c && Number.isFinite(c.maxRiskPct) && c.maxRiskPct > 0 ? Math.min(5, c.maxRiskPct) : 0.25;
  }

  async stageSignal(plan: { readonly symbol: string; readonly side: 'BUY' | 'SELL'; readonly sl: number; readonly tp: number; readonly riskPct: number }, environment: Environment): Promise<string | null> {
    const s0 = this.getSnapshot();
    if (s0.account?.environment !== environment) return environment === 'demo' && s0.account?.environment === 'real' ? 'REAL_ACCOUNT_READ_ONLY' : 'ACCOUNT_MODE_MISMATCH';
    if (this.flow && this.flow.stage === 'submitting') return 'ORDER_IN_FLIGHT';
    const spec = MARKETS.find(m => m.symbol === plan.symbol || m.display === plan.symbol);
    if (!spec) return 'INSTRUMENT_NOT_IN_TICKET_CATALOGUE';
    if (!(Number.isFinite(plan.sl) && plan.sl > 0 && Number.isFinite(plan.tp) && plan.tp > 0)) return 'SLTP_INVALID';
    const risk = Math.min(this.riskCeiling(), Math.max(0.01, Number.isFinite(plan.riskPct) ? plan.riskPct : 0.25));
    this.select(spec.display);
    this.setTicket({ side: plan.side, type: 'MARKET', entry: '', sl: String(plan.sl), tp1: String(plan.tp), tp2: '', tp3: '', tpChoice: 'TP1', riskPreset: 'custom', customRisk: String(risk), comment: 'SNIPER-' + environment.toUpperCase() });
    const s1 = this.getSnapshot();
    if (s1.risk.recommendedLots === null) { this.flow = { ...blankFlow('order', s1), stage: 'failed', message: 'Risk sizing is unavailable for this ticket (needs equity, quote and broker tick value); nothing was sent.' }; this.emit(); return 'SIZING_UNAVAILABLE'; }
    this.applyRecommendedLots();
    await this.reviewOrder();
    const f = this.flow as Flow | null;
    if (f && f.stage === 'review' && f.environment !== environment) { this.flow = null; this.emit(); return 'ACCOUNT_MODE_MISMATCH'; }
    return null;
  }

  /**
   * Market-execution panel (owner request 18 Dec 2026, every analysis view): put an analysis plan on the
   * ticket and report the risk-sized lot size. Sends nothing and asks the bridge for nothing.
   */
  prefillMarket(plan: { readonly symbol: string; readonly side: 'BUY' | 'SELL'; readonly sl: number; readonly tp: number; readonly riskPct: number }): { code: string | null; lots: number | null; maxLots: number | null } {
    if (this.flow && (this.flow.stage === 'submitting' || this.flow.stage === 'previewing')) return { code: 'ORDER_IN_FLIGHT', lots: null, maxLots: null };
    const spec = MARKETS.find(m => m.symbol === plan.symbol || m.display === plan.symbol);
    if (!spec) return { code: 'INSTRUMENT_NOT_IN_TICKET_CATALOGUE', lots: null, maxLots: null };
    const risk = Math.min(this.riskCeiling(), Math.max(0.01, Number.isFinite(plan.riskPct) ? plan.riskPct : 0.25));
    this.select(spec.display);
    if (this.flow && this.flow.stage === 'review') this.flow = null;
    this.setTicket({ side: plan.side, type: 'MARKET', entry: '', sl: Number.isFinite(plan.sl) && plan.sl > 0 ? String(plan.sl) : '', tp1: Number.isFinite(plan.tp) && plan.tp > 0 ? String(plan.tp) : '',
      tp2: '', tp3: '', tpChoice: 'TP1', riskPreset: 'custom', customRisk: String(risk), lots: '' });
    const s = this.getSnapshot();
    if (s.risk.recommendedLots !== null) this.setTicket({ lots: String(s.risk.recommendedLots) });
    return { code: s.risk.recommendedLots === null ? 'SIZING_UNAVAILABLE' : null, lots: s.risk.recommendedLots, maxLots: s.risk.maxLots };
  }
  /** Update the panel's editable fields on the ticket (lots / side / SL / TP). Sends nothing. */
  editMarket(patch: { readonly side?: 'BUY' | 'SELL'; readonly lots?: string; readonly sl?: string; readonly tp?: string }): void {
    if (this.flow && (this.flow.stage === 'submitting' || this.flow.stage === 'previewing')) return;
    if (this.flow && this.flow.stage === 'review') this.flow = null;  // any change needs a fresh preview
    const t: Partial<Ticket> = { type: 'MARKET', tpChoice: 'TP1' };
    this.setTicket({ ...t, ...(patch.side ? { side: patch.side } : {}), ...(patch.lots !== undefined ? { lots: patch.lots } : {}),
      ...(patch.sl !== undefined ? { sl: patch.sl } : {}), ...(patch.tp !== undefined ? { tp1: patch.tp } : {}) });
  }
  /**
   * Ask the bridge for the no-send preview of the market order on the ticket. `environment` is the
   * mode the operator sees; it must equal the verified account mode (no silent DEMO→REAL).
   */
  async reviewMarket(symbol: string, environment: Environment): Promise<string | null> {
    const s0 = this.getSnapshot();
    if (s0.account?.environment !== environment) return 'ACCOUNT_MODE_MISMATCH';
    if (this.flow && (this.flow.stage === 'submitting' || this.flow.stage === 'previewing')) return 'ORDER_IN_FLIGHT';
    const spec = MARKETS.find(m => m.symbol === symbol || m.display === symbol);
    if (!spec || spec.display !== s0.selected.display) return 'INSTRUMENT_CHANGED';
    if (this.ticket.type !== 'MARKET') return 'NOT_A_MARKET_TICKET';
    await this.reviewOrder();
    const f = this.flow as Flow | null;
    if (f && f.stage === 'review' && f.environment !== environment) { this.flow = null; this.emit(); return 'ACCOUNT_MODE_MISMATCH'; }
    return null;
  }

  /* ------------------------------------------------------------ audit + log */
  private record(kind: FlowKind, env: Environment, symbol: string, requestId: string, status: ExecStatus, message: string, extra: Partial<ExecRecord> = {}): string {
    const rec: ExecRecord = { id: rid(), at: this.deps.now(), kind, environment: env, symbol, requestId, status, latencyMs: null, slippage: null, ticket: null, message: message.slice(0, 240), ...extra };
    this.execLog = [rec, ...this.execLog].slice(0, 50);
    const acc = this.getSnapshot().account;
    this.auditLog = [{ at: rec.at, user: 'local owner', mode: env.toUpperCase(), account: acc?.accountMasked ?? '—', symbol, action: kind, requestId, brokerResponse: message.slice(0, 160), status }, ...this.auditLog].slice(0, 200);
    this.saveLogs();
    try { this.deps.audit('MANUAL_' + kind.toUpperCase(), { symbol, environment: env, requestId, status, ticket: rec.ticket }); } catch { /* audit is best effort */ }
    return rec.id;
  }
  clearLogs(): void { this.execLog = []; this.auditLog = []; this.saveLogs(); this.emit(); }

  /* ------------------------------------------------------------ execution flows */
  closeFlow(): void {
    if (this.flow && this.flow.stage === 'submitting') return;
    if (this.flow && this.flow.stage === 'review') this.record(this.flow.kind, this.flow.environment, this.flow.symbol, this.flow.previewId ?? '-', 'CANCELLED', 'Cancelled at review; nothing was sent.');
    this.flow = null; this.emit();
  }
  setLiveAck(v: boolean): void { if (this.flow) { this.flow = { ...this.flow, liveAck: v }; this.emit(); } }

  private needsAck(env: Environment): boolean { return env === 'real' || this.settings.confirmDemo; }

  private startFlow(kind: FlowKind, env: Environment, symbol: string, title: string, request: Obj): void {
    this.flow = { id: rid(), kind, stage: 'previewing', environment: env, symbol, title, lines: [], previewId: null, intentId: null, expiresAt: null, message: 'Asking the bridge for a fresh, no-send preview…', liveAck: !this.needsAck(env), request };
    this.emit();
  }
  private failFlow(message: string, code = ''): void {
    if (!this.flow) return;
    this.record(this.flow.kind, this.flow.environment, this.flow.symbol, this.flow.previewId ?? '-', code === 'BROKER_OUTCOME_UNKNOWN' ? 'UNKNOWN' : 'REJECTED', message);
    this.flow = { ...this.flow, stage: 'failed', message };
    this.emit();
  }

  /** Market or pending order: validate locally, then a bridge preview for review. */
  async reviewOrder(): Promise<void> {
    const s = this.getSnapshot();
    if (!s.executionReady) { this.flow = { ...blankFlow('order', s), stage: 'failed', message: s.executionBlocker }; this.emit(); return; }
    const v = s.validation;
    if (v.errors.length) { this.flow = { ...blankFlow('order', s), stage: 'failed', message: 'Fix the ticket first: ' + v.errors[0] }; this.emit(); return; }
    const env = s.account?.environment as Environment;
    const symbol = s.selected.bridgeSymbol;
    const pendingKind = v.orderType !== 'MARKET';
    const base: Obj = { environment: env, symbol, sl: v.sl, tp: v.tp, lots: v.lots, volume: 0, strictMinVolume: false };
    const request: Obj = pendingKind ? { ...base, orderType: v.orderType, entryPrice: v.entry, expiresAt: v.expiresAt ?? undefined } : { ...base, side: s.ticket.side };
    const kind: FlowKind = pendingKind ? 'pending' : 'order';
    this.startFlow(kind, env, symbol, (pendingKind ? v.orderType.replace('_', ' ') : 'MARKET ' + s.ticket.side) + ' ' + s.selected.display, request);
    const t0 = this.deps.now();
    try {
      const p = (await (pendingKind ? this.deps.bridge.previewPending(request) : this.deps.bridge.previewOrder(request))) as Obj;
      const bad = replyError(p);
      if (bad) { this.failFlow(bad.message, bad.code); return; }
      const want = pendingKind ? 'pending_preview' : 'order_preview';
      if (p.type !== want || p.environment !== env || typeof p.preview_id !== 'string') { this.failFlow('The bridge did not return a matching preview for the selected account; nothing was sent.'); return; }
      if (!pendingKind && (p.side !== s.ticket.side || Math.abs(Number(p.lots) - Number(v.lots)) > 1e-8)) { this.failFlow('The preview does not match the ticket direction/size; nothing was sent.'); return; }
      const cur = String(p.currency || s.account?.currency || '');
      const money = (x: unknown) => (Number.isFinite(Number(x)) ? Number(x).toFixed(2) + ' ' + cur : '—');
      const lines: Flow['lines'][number][] = [
        { label: 'Account', value: env.toUpperCase() + ' · ' + (s.account?.accountMasked ?? '') + ' · ' + (s.account?.server ?? ''), tone: env === 'real' ? 'bad' : 'warn' },
        { label: 'Order', value: (pendingKind ? String(p.order_type).replace('_', ' ') : 'MARKET ' + String(p.side)) + ' · ' + String(p.symbol) },
        { label: 'Lots', value: String(p.lots) },
        { label: pendingKind ? 'Trigger' : 'Price now', value: String(pendingKind ? p.entry_price : p.price) },
        { label: 'Stop-loss', value: String(p.sl) }, { label: 'Take-profit', value: String(p.tp) },
        { label: 'Risk at stop (bridge)', value: money(p.risk_amount) + (Number.isFinite(Number(p.risk_pct)) ? ' · ' + Number(p.risk_pct).toFixed(2) + '% of equity' : ''), tone: 'warn' },
        { label: 'Reward at target', value: money(p.reward_amount) + (Number.isFinite(Number(p.rr)) ? ' · R:R ' + Number(p.rr).toFixed(2) : '') },
        { label: 'Margin (broker)', value: money(p.margin) }
      ];
      if (pendingKind) lines.push({ label: 'Expiry', value: Number(p.expiration) > 0 ? new Date(Number(p.expiration) * 1000).toLocaleString() : 'Good till cancelled' });
      if (p.spread_points !== undefined) lines.push({ label: 'Spread', value: String(p.spread_points) + ' points' });
      this.flow = { ...(this.flow as Flow), stage: 'review', previewId: p.preview_id, intentId: rid(), expiresAt: t0 + PREVIEW_MS, lines, brokerMargin: Number.isFinite(Number(p.margin)) && p.margin !== null && p.margin !== '' ? Number(p.margin) : null, message: 'Broker checks passed at this preview only. The bridge re-checks everything when you confirm.',
        request: { ...request, previewLots: p.lots, previewPrice: p.price } };
      this.record(kind, env, symbol, p.preview_id, 'PREVIEWED', 'Preview ' + String(p.lots) + ' lots, risk ' + money(p.risk_amount));
      this.emit();
    } catch (e) { const er = errorText(e); this.failFlow(er.message, er.code); }
  }

  /** Close a whole position (v1 close path). */
  async reviewClose(p: Position): Promise<void> {
    const s = this.getSnapshot();
    if (!s.executionReady) { this.flow = { ...blankFlow('close', s), stage: 'failed', message: s.executionBlocker }; this.emit(); return; }
    const env = s.account?.environment as Environment;
    const pnl = p.netProfit ?? p.profit;
    this.flow = { id: rid(), kind: 'close', stage: 'review', environment: env, symbol: p.symbol, title: 'Close ' + p.side + ' ' + p.symbol + ' #' + p.ticket,
      lines: [
        { label: 'Account', value: env.toUpperCase() + ' · ' + (s.account?.accountMasked ?? ''), tone: env === 'real' ? 'bad' : 'warn' },
        { label: 'Position', value: p.side + ' ' + p.volume + ' lots @ ' + p.entry },
        { label: 'Current', value: p.current === null ? '—' : String(p.current) },
        { label: 'Floating P/L', value: pnl === null ? '—' : pnl.toFixed(2) + ' ' + (s.account?.currency ?? ''), tone: pnl !== null && pnl < 0 ? 'bad' : 'good' }
      ],
      previewId: null, intentId: rid(), expiresAt: null, message: 'Closes the full volume at market. The final price can differ from the current price.', liveAck: !this.needsAck(env), request: { ticket: p.ticket } };
    this.emit();
  }

  /** Management actions (guarded preview/submit). */
  async reviewManagement(kind: 'modify' | 'modify_pending' | 'partial_close' | 'cancel_pending', target: Position | PendingOrder, values: { sl?: number | null; tp?: number | null; lots?: number | null; price?: number | null; expiresAt?: number | null }): Promise<void> {
    const s = this.getSnapshot();
    if (!s.executionReady || !s.account?.bindingKey) { this.flow = { ...blankFlow(kind, s), stage: 'failed', message: s.executionBlocker || 'The account binding is not verified yet; refresh the account.' }; this.emit(); return; }
    const env = s.account.environment as Environment;
    const action = kind === 'modify' ? 'modify_position' : kind;
    // Contract of bridge/ordermanagement.py: exact ticket, account binding, and the action's own fields.
    const payload: Obj = { action, environment: env, ticket: target.ticket, binding: s.account.bindingKey };
    if (kind === 'modify' || kind === 'modify_pending') { payload.sl = values.sl ?? 0; payload.tp = values.tp ?? 0; }
    if (kind === 'modify_pending') {
      payload.entry_price = values.price;
      // Keep the existing expiry unless a shorter one is chosen (0 = good till cancelled).
      const old = (target as PendingOrder).expiresAt;
      payload.expiration = values.expiresAt ?? (old ? Math.floor(old / 1000) : 0);
    }
    if (kind === 'partial_close') payload.lots = values.lots;
    const titles = { modify: 'Modify SL/TP', modify_pending: 'Modify pending order', partial_close: 'Partial close', cancel_pending: 'Cancel pending order' } as const;
    this.startFlow(kind, env, target.symbol, titles[kind] + ' · ' + target.symbol + ' #' + target.ticket, kind === 'partial_close' ? { ...payload, positionVolume: target.volume } : payload);
    try {
      const r = (await this.deps.bridge.management('preview', payload)) as Obj;
      const data = (r.data && typeof r.data === 'object' ? r.data : {}) as Obj;
      const req = (data.request && typeof data.request === 'object' ? data.request : {}) as Obj;
      if (typeof data.intent_id !== 'string' || data.order_sent !== false) { this.failFlow('The bridge did not return a valid management preview; nothing was sent.'); return; }
      const lines: Flow['lines'][number][] = [
        { label: 'Account', value: env.toUpperCase() + ' · ' + (s.account.accountMasked ?? ''), tone: env === 'real' ? 'bad' : 'warn' },
        { label: 'Ticket', value: '#' + target.ticket + ' · ' + target.symbol + (typeof data.position_side === 'string' ? ' · ' + data.position_side : '') }
      ];
      if (kind === 'modify' || kind === 'modify_pending') {
        lines.push({ label: 'Stop-loss', value: String(target.sl ?? '—') + ' → ' + String(payload.sl) });
        lines.push({ label: 'Take-profit', value: String(target.tp ?? '—') + ' → ' + String(payload.tp) });
      }
      if (kind === 'modify_pending') lines.push({ label: 'Trigger', value: String((target as PendingOrder).price) + ' → ' + String(payload.entry_price) });
      if (kind === 'partial_close') lines.push({ label: 'Close', value: String(values.lots) + ' of ' + String(target.volume) + ' lots' });
      if (kind === 'partial_close' && req.price !== undefined) lines.push({ label: 'Close price now', value: String(req.price) + ' (final price can differ)' });
      if (kind === 'modify_pending') lines.push({ label: 'Expiry', value: Number(payload.expiration) > 0 ? new Date(Number(payload.expiration) * 1000).toLocaleString() : 'Good till cancelled' });
      this.flow = { ...(this.flow as Flow), stage: 'review', previewId: String(r.request_id ?? ''), intentId: data.intent_id, expiresAt: this.deps.now() + PREVIEW_MS,
        lines, message: 'MT5 order_check accepted this change against the live ticket. Confirm within 30 seconds.' };
      this.record(kind, env, target.symbol, String(r.request_id ?? '-'), 'PREVIEWED', 'Management preview ' + action);
      this.emit();
    } catch (e) { const er = errorText(e); this.failFlow(er.message, er.code); }
  }

  /** The explicit confirmation. Never retried: an unclear outcome is reported, then reconciled from the broker. */
  async confirm(): Promise<void> {
    const f = this.flow;
    if (!f || f.stage !== 'review') return;
    if (!f.liveAck) { this.flow = { ...f, message: 'Tick the confirmation box first.' }; this.emit(); return; }
    if (f.expiresAt && this.deps.now() > f.expiresAt) { this.flow = { ...f, stage: 'failed', message: 'The 30-second preview expired. Nothing was sent. Review again.' }; this.emit(); return; }
    this.flow = { ...f, stage: 'submitting', message: 'Sending to MT5… do not close the page.' }; this.busy = true; this.emit();
    const t0 = this.deps.now();
    type Expect = { ticket: number; expect: 'position' | 'pending' | 'no_position' | 'no_pending' | 'sltp' | 'volume'; sl?: number; tp?: number; volume?: number };
    const done = (status: ExecStatus, message: string, extra: Partial<ExecRecord> = {}, expect: Expect | null = null) => {
      this.busy = false;
      const latency = this.deps.now() - t0;
      const id = this.record(f.kind, f.environment, f.symbol, f.intentId ?? '-', status, message, { latencyMs: latency, ...extra });
      if (status === 'ACKNOWLEDGED' && expect && expect.ticket > 0) this.verify.set(id, { flowId: f.id, ...expect, until: this.deps.now() + 60_000 });
      this.flow = { ...(this.flow as Flow), stage: status === 'BROKER_CONFIRMED' ? 'confirmed' : status === 'ACKNOWLEDGED' ? 'acknowledged' : 'failed', message };
      this.emit();
      if (status === 'BROKER_CONFIRMED' || status === 'ACKNOWLEDGED' || status === 'UNKNOWN') {
        this.deps.notify(f.title, message, status === 'UNKNOWN' ? 'warn' : 'ok');
        this.pollBook(true); this.deps.refreshAccount().catch(() => undefined).finally(() => this.emit());
      }
    };
    try {
      const rq = f.request;
      if (f.kind === 'order') {
        const r = (await this.deps.bridge.placeOrder({ ...rq, previewId: f.previewId, intentId: f.intentId, manualConfirmed: true })) as Obj;
        const bad = replyError(r);
        if (bad) { done(bad.code === 'BROKER_OUTCOME_UNKNOWN' ? 'UNKNOWN' : 'REJECTED', bad.message); return; }
        if (r.type !== 'filled' || r.environment !== f.environment) { done('UNKNOWN', 'The bridge did not verify a fill on the expected account. Check MT5 positions before doing anything else.'); return; }
        const slip = Number.isFinite(Number(r.slippage)) ? Number(r.slippage) : null;
        done('ACKNOWLEDGED', 'MT5 reported a fill: ' + String(r.lots) + ' lots @ ' + String(r.price) + ' · ticket #' + String(r.ticket), { ticket: Number(r.ticket) || null, slippage: slip },
          { ticket: Number(r.ticket) || 0, expect: 'position' });
      } else if (f.kind === 'pending') {
        const r = (await this.deps.bridge.placePending({ ...rq, previewId: f.previewId, intentId: f.intentId, manualConfirmed: true })) as Obj;
        const bad = replyError(r);
        if (bad) { done(bad.code === 'BROKER_OUTCOME_UNKNOWN' ? 'UNKNOWN' : 'REJECTED', bad.message); return; }
        if (r.type !== 'pending_placed') { done('UNKNOWN', 'The bridge did not confirm the pending order. Check MT5 orders before doing anything else.'); return; }
        done('ACKNOWLEDGED', 'MT5 accepted pending ' + String(r.order_type ?? '').replace('_', ' ') + ' · ticket #' + String(r.ticket) + ' @ ' + String(r.entry_price ?? ''), { ticket: Number(r.ticket) || null },
          { ticket: Number(r.ticket) || 0, expect: 'pending' });
      } else if (f.kind === 'close') {
        const r = (await this.deps.bridge.closeOrder({ ticket: rq.ticket, environment: f.environment, intentId: f.intentId, manualConfirmed: true })) as Obj;
        const bad = replyError(r);
        if (bad) { done(bad.code === 'BROKER_OUTCOME_UNKNOWN' ? 'UNKNOWN' : 'REJECTED', bad.message); return; }
        if (r.type !== 'closed') { done('UNKNOWN', 'The bridge did not confirm the close. Check MT5 positions.'); return; }
        done('ACKNOWLEDGED', 'MT5 reported the close of #' + String(r.ticket) + ' @ ' + String(r.price ?? ''), { ticket: Number(r.ticket) || null }, { ticket: Number(r.ticket) || 0, expect: 'no_position' });
      } else {
        const { positionVolume: _pv, ...mrq } = rq as Obj & { positionVolume?: unknown };
        const r = (await this.deps.bridge.management('submit', { ...mrq, intent_id: f.intentId, confirmed: true })) as Obj;
        const row = (r.data && typeof r.data === 'object' ? r.data : {}) as Obj;
        const st = String(row.status || '');
        const tk = Number(rq.ticket) || 0;
        const expect: Expect = f.kind === 'cancel_pending' ? { ticket: tk, expect: 'no_pending' }
          : f.kind === 'partial_close' ? { ticket: tk, expect: 'volume', volume: Number(((Number(rq.positionVolume) || 0) - (Number(rq.lots) || 0)).toFixed(8)) }
            : { ticket: tk, expect: 'sltp', sl: Number(rq.sl), tp: Number(rq.tp) };
        if (st === 'ACKNOWLEDGED') done('ACKNOWLEDGED', 'MT5 accepted the change (TRADE_RETCODE_DONE)' + (row.price ? ' @ ' + String(row.price) : '') + '. Checking the MT5 book…', { ticket: tk || null }, expect);
        else if (st === 'REJECTED') done('REJECTED', 'MT5 rejected the change (' + String(row.code || 'no code') + '). Nothing was retried.');
        else done('UNKNOWN', 'The outcome is not confirmed (' + String(row.code || st || 'no status') + '). Nothing was retried. Check MT5; the bridge blocks new orders until it is reconciled.');
      }
    } catch (e) {
      const er = errorText(e);
      const unknown = /UNVERIFIED|UNKNOWN|timeout|timed out/i.test(er.code + ' ' + er.message);
      done(unknown ? 'UNKNOWN' : 'REJECTED', unknown ? 'The outcome is not confirmed (' + er.message + '). Nothing was retried. Check MT5 before doing anything else.' : er.message);
    }
  }
}

function blankFlow(kind: FlowKind, s: ManualSnapshot): Flow {
  return { id: rid(), kind, stage: 'failed', environment: (s.account?.environment ?? 'demo') as Environment, symbol: s.selected.display, title: 'Order not sent', lines: [], previewId: null, intentId: null,
    expiresAt: null, message: '', liveAck: false, request: {} };
}

function clamp(v: number, lo: number, hi: number, d: number): number { return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; }

export { floorToStep, orderTypeOf, norm };
