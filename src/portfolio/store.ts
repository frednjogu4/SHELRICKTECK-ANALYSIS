/*
 * Trading & Portfolio — the shared broker book and portfolio state (one instance for the app).
 *
 * Repositories: positions, pending orders, ended orders, deals (history), symbol specs/quotes.
 * Broker sync: ONE mechanism. main.js's refreshMt5Snapshot() reads account + positions + pending
 * from the PC bridge and hands the replies to ingest(); deals and ended orders are read here on
 * demand and once a minute while a Trading & Portfolio page is open. The Manual Trading Centre
 * reads the same book through the SharedBook interface instead of polling on its own.
 *
 * Account isolation: every repository belongs to the account scope (the verified identity's
 * authKey — broker + bridge account key + DEMO/REAL). When the scope changes, everything is
 * cleared before the new account's rows are accepted; replies that arrive for a previous scope,
 * or rows the bridge tagged with another account key, are discarded. Nothing is mixed.
 */
import type { AccountFacts, Deal, Listed, LocalCapability, MarketQuote, PendingOrder, Position, SharedBook, SymbolSpec } from '../manual/types.ts';
import { accountFrom, errorText, parseDeals, parsePending, parsePositions, parseQuotes, quoteFromBridge, replyError, specFromQuote } from '../manual/adapters.ts';
import {
  analyticsOf, buildTrades, dedupeBy, DEFAULT_FILTER, filterTrades, floatingOf, maskAccount, ordersOnly, parseOrderHistory, realizedSince, reconcile, riskReport,
  startOfUtcDay, startOfUtcMonth, type Analytics, type ClosedTrade, type EndedOrder, type Env, type Floating, type PeriodRealized, type Reconciliation,
  type RiskReport, type TradeFilter
} from './engine.ts';

type Obj = Record<string, unknown>;

export interface Identity {
  readonly connected: boolean;
  readonly broker: string | null;
  readonly brokerLabel?: string;
  readonly accountId?: string | null;
  readonly environment?: string | null;
  readonly authKey?: string | null;
  readonly currency?: string | null;
}

export interface Integration { readonly id: string; readonly label: string; readonly status: string; readonly tone: 'good' | 'warn' | 'bad' | 'mute'; readonly detail: string }

export interface PortfolioDeps {
  /** The app's authoritative account identity (main.js getActiveBrokerIdentity). */
  readonly identity: () => Identity;
  /** The verified MT5 account snapshot (state.broker.account) when MT5 is the connected broker. */
  readonly account: () => unknown;
  readonly bridgeStatus: () => string;
  readonly hosted: () => boolean;
  readonly localApp: () => boolean;
  readonly capability: () => LocalCapability | null;
  readonly snapshotFailed: () => boolean;
  /** The one broker sync (main.js refreshMt5Snapshot): account + positions + pending → ingest(). */
  readonly syncBroker: () => Promise<unknown>;
  readonly deals: (days: number) => Promise<unknown>;
  readonly ordersHistory: (days: number) => Promise<unknown>;
  readonly quotes: (symbols: readonly string[]) => Promise<unknown>;
  readonly integrations: () => readonly Integration[];
  readonly now: () => number;
  readonly setInterval: (fn: () => void, ms: number) => unknown;
  readonly clearInterval: (id: unknown) => void;
}

export interface Scope {
  readonly key: string;
  readonly broker: string;
  readonly brokerLabel: string;
  readonly environment: Env | null;
  readonly accountMasked: string;
  readonly currency: string | null;
}

export type ConnStatus = 'live' | 'stale' | 'syncing' | 'failed' | 'disconnected' | 'unavailable' | 'readonly';

export interface PortfolioSnapshot {
  readonly version: number;
  readonly now: number;
  readonly scope: Scope | null;
  readonly scopeChangedAt: number | null;
  readonly connection: { readonly status: ConnStatus; readonly text: string; readonly bridge: string; readonly hosted: boolean; readonly localApp: boolean; readonly capability: LocalCapability | null };
  readonly account: AccountFacts | null;
  readonly marginCall: number | null;
  readonly stopOut: number | null;
  readonly positions: Listed<Position>;
  readonly orders: Listed<PendingOrder>;
  readonly endedOrders: Listed<EndedOrder>;
  readonly deals: Listed<Deal>;
  readonly trades: readonly ClosedTrade[];
  readonly filtered: readonly ClosedTrade[];
  readonly filter: TradeFilter;
  readonly symbols: readonly string[];
  readonly reasons: readonly string[];
  readonly floating: Floating;
  readonly realizedToday: PeriodRealized;
  readonly realizedMonth: PeriodRealized;
  readonly analytics: Analytics;
  readonly risk: RiskReport;
  readonly reconcile: Reconciliation;
  readonly dealWindow: { readonly days: number; readonly start: number | null; readonly truncated: boolean };
  readonly merged: { readonly positions: number; readonly orders: number; readonly deals: number; readonly excludedOrders: number };
  readonly bookAt: number | null;
  readonly bookAgeMs: number | null;
  readonly integrations: readonly Integration[];
  readonly specFor: (symbol: string) => SymbolSpec | null;
  readonly quoteFor: (symbol: string) => MarketQuote;
}

export const HISTORY_DAYS = 90;           // the bridge's maximum deal window
const HISTORY_MS = 60_000;
const QUOTE_MS = 5_000;
const MIN_SYNC_MS = 4_000;
const STALE_MS = 45_000;
const NO_QUOTE: MarketQuote = Object.freeze({ bid: null, ask: null, at: 0, dayHigh: null, dayLow: null, changePct: null, source: 'none' }) as MarketQuote;

const idle = <T>(): Listed<T> => ({ items: [], state: 'idle', at: null, error: '' });
const fin = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export class PortfolioStore implements SharedBook {
  private readonly deps: PortfolioDeps;
  private readonly listeners = new Set<() => void>();
  private snap: PortfolioSnapshot | null = null;
  private version = 0;
  private visible = false;
  private disposed = false;
  private timers: unknown[] = [];

  private scopeKey: string | null = null;
  private scopeChangedAt: number | null = null;
  private positions: Listed<Position> = idle();
  private pending: Listed<PendingOrder> = idle();
  private ended: Listed<EndedOrder> = idle();
  private dealList: Listed<Deal> = idle();
  private dealsTruncated = false;
  private merged = { positions: 0, orders: 0, deals: 0 };
  private bookAt: number | null = null;
  private syncing = false;
  private historyInFlight: Promise<void> | null = null;
  private lastHistory = 0;
  private quoteInFlight = false;
  private lastQuotes = 0;
  private readonly specs = new Map<string, SymbolSpec>();
  private readonly quotes = new Map<string, MarketQuote>();
  private filter: TradeFilter = DEFAULT_FILTER;
  private memo: { deals: Listed<Deal> | null; open: string; trades: ClosedTrade[]; analytics: Analytics | null } = { deals: null, open: '', trades: [], analytics: null };

  constructor(deps: PortfolioDeps) { this.deps = deps; }

  /* ---------------------------------------------------------------- plumbing */
  readonly subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  readonly getSnapshot = (): PortfolioSnapshot => { this.checkScope(); if (!this.snap) this.snap = this.build(); return this.snap; };
  private emit(): void { this.snap = null; this.version++; for (const fn of [...this.listeners]) { try { fn(); } catch { /* a listener never stops the store */ } } }
  refresh(): void { if (!this.disposed) { this.checkScope(); this.emit(); } }

  start(): void {
    if (this.disposed) return;
    if (!this.visible) {
      this.visible = true;
      this.timers.push(this.deps.setInterval(() => { if (this.deps.now() - this.lastHistory >= HISTORY_MS) void this.loadHistory(); }, 5_000));
      this.timers.push(this.deps.setInterval(() => this.emit(), 1_000)); // ages and durations
    }
    void this.sync(false);
    if (this.deps.now() - this.lastHistory >= HISTORY_MS || this.dealList.state === 'idle') void this.loadHistory();
    this.emit();
  }
  stop(): void { this.visible = false; for (const t of this.timers) this.deps.clearInterval(t); this.timers = []; }
  dispose(): void { this.stop(); this.disposed = true; this.listeners.clear(); }
  isVisible(): boolean { return this.visible; }

  /* ---------------------------------------------------------------- account scope (isolation) */
  private mt5Scope(): Scope | null {
    const id = this.deps.identity();
    if (!id || !id.connected || !id.authKey) return null;
    const env = id.environment === 'demo' || id.environment === 'real' ? id.environment : null;
    return { key: id.authKey, broker: String(id.broker ?? ''), brokerLabel: id.brokerLabel || String(id.broker ?? '').toUpperCase(), environment: env,
      accountMasked: maskAccount(id.accountId), currency: id.currency ?? null };
  }

  /** Clear every repository when the verified account changes (or disconnects). */
  private checkScope(): void {
    const key = this.mt5Scope()?.key ?? null;
    if (key === this.scopeKey) return;
    const had = this.scopeKey !== null;
    this.scopeKey = key;
    this.positions = idle(); this.pending = idle(); this.ended = idle(); this.dealList = idle();
    this.dealsTruncated = false; this.merged = { positions: 0, orders: 0, deals: 0 }; this.bookAt = null; this.lastHistory = 0;
    this.specs.clear(); this.quotes.clear();
    this.memo = { deals: null, open: '', trades: [], analytics: null };
    if (had || key) this.scopeChangedAt = this.deps.now();
    this.snap = null;
  }

  private mt5Ready(): boolean {
    const id = this.deps.identity();
    return !!id?.connected && id.broker === 'mt5' && !!id.authKey && !this.deps.hosted() && this.deps.bridgeStatus() === 'connected';
  }

  private accountKey(): string | null {
    const a = this.deps.account() as Obj | null;
    return a && typeof a.journal_account_key === 'string' && a.journal_account_key ? a.journal_account_key : null;
  }

  /** Rows the bridge tagged for another account are refused (the whole list: it cannot be trusted). */
  private sameAccount(rowKeys: readonly (string | null | undefined)[], replyKey: unknown): boolean {
    const k = this.accountKey();
    if (!k) return false;
    if (typeof replyKey === 'string' && replyKey && replyKey !== k) return false;
    return rowKeys.every(r => !r || r === k);
  }

  /* ---------------------------------------------------------------- broker sync */
  /**
   * Results of the one broker sync (main.js refreshMt5Snapshot), read for the verified account.
   * `pending` undefined = not read in this sync (the previous list is kept); a failed pending read
   * marks only the order list failed — positions are still accepted.
   */
  ingest(replies: { positions: unknown; pending?: unknown }): void {
    if (this.disposed) return;
    this.checkScope();
    if (!this.mt5Ready()) { this.emit(); return; }
    const now = this.deps.now();
    const pl = parsePositions(replies.positions);
    if (pl && this.sameAccount(pl.map(p => p.accountKey), null)) {
      const d = dedupeBy(pl, p => p.ticket);
      this.positions = { items: d.rows, state: 'ready', at: now, error: '' };
      this.merged = { ...this.merged, positions: d.merged };
      this.bookAt = now;
    } else {
      this.positions = { ...this.positions, state: 'failed', error: pl ? 'The bridge returned positions for a different account; they were discarded.' : (replyError(replies.positions)?.message ?? 'Open positions could not be verified.') };
    }
    if (replies.pending !== undefined) this.takePending(replies.pending, now);
    this.wantQuotes();
    this.emit();
  }

  /** The pending-order read of the same sync (it may arrive after the positions). */
  ingestPending(reply: unknown): void {
    if (this.disposed) return;
    this.checkScope();
    if (!this.mt5Ready()) { this.emit(); return; }
    this.takePending(reply, this.deps.now());
    this.wantQuotes();
    this.emit();
  }

  private takePending(reply: unknown, now: number): void {
    const ol = parsePending(reply);
    if (ol && this.sameAccount([], (reply as Obj | null)?.journal_account_key)) {
      const d = dedupeBy(ol, o => o.ticket);
      this.pending = { items: d.rows, state: 'ready', at: now, error: '' };
      this.merged = { ...this.merged, orders: d.merged };
    } else {
      this.pending = { ...this.pending, state: 'failed', error: ol ? 'The bridge returned orders for a different account; they were discarded.' : (replyError(reply)?.message ?? 'Pending orders could not be verified.') };
    }
  }

  /** The broker sync failed: the last confirmed rows stay visible, marked out of date. */
  ingestFailure(message: string): void {
    if (this.disposed) return;
    this.checkScope();
    const m = message.slice(0, 200) || 'The broker sync failed.';
    if (this.positions.state !== 'idle') this.positions = { ...this.positions, state: 'failed', error: m };
    if (this.pending.state !== 'idle') this.pending = { ...this.pending, state: 'failed', error: m };
    this.emit();
  }

  /** SharedBook: ask the one broker sync for a fresh book. */
  async sync(force: boolean): Promise<void> {
    this.checkScope();
    if (!this.mt5Ready() || this.syncing) { this.emit(); return; }
    if (!force && this.bookAt !== null && this.deps.now() - this.bookAt < MIN_SYNC_MS) return;
    this.syncing = true;
    if (this.positions.state === 'idle') this.positions = { ...this.positions, state: 'loading' };
    if (this.pending.state === 'idle') this.pending = { ...this.pending, state: 'loading' };
    this.emit();
    try { await this.deps.syncBroker(); } catch (e) { this.ingestFailure(errorText(e).message); } finally { this.syncing = false; this.emit(); }
  }

  /** SharedBook: deals for at least `days` (the shared window is the bridge maximum). */
  async loadDeals(_days: number): Promise<void> { await this.loadHistory(); }

  /** History repository: MT5 deals and ended pending orders for the current account. */
  loadHistory(): Promise<void> {
    if (this.historyInFlight) return this.historyInFlight;
    this.checkScope();
    if (!this.mt5Ready()) { this.emit(); return Promise.resolve(); }
    const key = this.scopeKey;
    this.lastHistory = this.deps.now();
    if (this.dealList.state !== 'ready') this.dealList = { ...this.dealList, state: 'loading' };
    if (this.ended.state !== 'ready') this.ended = { ...this.ended, state: 'loading' };
    this.emit();
    const run = (async () => {
      const [d, o] = await Promise.allSettled([this.deps.deals(HISTORY_DAYS), this.deps.ordersHistory(HISTORY_DAYS)]);
      this.checkScope();
      if (key !== this.scopeKey) return; // the account changed while reading: discard
      const now = this.deps.now();
      if (d.status === 'fulfilled') {
        const list = parseDeals(d.value);
        if (list && this.sameAccount([], (d.value as Obj).journal_account_key)) {
          const dd = dedupeBy(list, x => x.deal);
          this.dealList = { items: dd.rows, state: 'ready', at: now, error: '' };
          this.merged = { ...this.merged, deals: dd.merged };
          this.dealsTruncated = (d.value as Obj).truncated === true;
        } else this.dealList = { ...this.dealList, state: 'failed', error: list ? 'The bridge returned history for a different account; it was discarded.' : (replyError(d.value)?.message ?? 'Deal history could not be read.') };
      } else this.dealList = { ...this.dealList, state: 'failed', error: errorText(d.reason).message };
      if (o.status === 'fulfilled') {
        const list = parseOrderHistory(o.value);
        if (list && this.sameAccount([], (o.value as Obj).journal_account_key)) this.ended = { items: dedupeBy(list, x => x.ticket).rows, state: 'ready', at: now, error: '' };
        else this.ended = { ...this.ended, state: 'failed', error: list ? 'The bridge returned orders for a different account; they were discarded.' : (replyError(o.value)?.message ?? 'Order history is not available from this bridge version.') };
      } else this.ended = { ...this.ended, state: 'failed', error: errorText(o.reason).message };
    })().finally(() => { this.historyInFlight = null; this.emit(); });
    this.historyInFlight = run;
    return run;
  }

  /** Broker quotes + symbol specs for the symbols held (tick value for risk, grid/volume rules for validation). */
  private wantQuotes(): void {
    if (!this.visible || this.quoteInFlight || !this.mt5Ready() || this.deps.now() - this.lastQuotes < QUOTE_MS) return;
    const symbols = [...new Set([...this.positions.items, ...this.pending.items].map(r => r.symbol).filter(Boolean))].slice(0, 20);
    if (!symbols.length) return;
    const key = this.scopeKey;
    this.quoteInFlight = true; this.lastQuotes = this.deps.now();
    this.deps.quotes(symbols).then(reply => {
      if (key !== this.scopeKey) return;
      const { quotes } = parseQuotes(reply);
      for (const [sym, q] of quotes) { this.specs.set(sym, specFromQuote(q)); this.quotes.set(sym, quoteFromBridge(q)); }
    }, () => undefined).finally(() => { this.quoteInFlight = false; this.emit(); });
  }

  lists(): { positions: Listed<Position>; pending: Listed<PendingOrder>; deals: Listed<Deal> } {
    this.checkScope();
    return { positions: this.positions, pending: this.pending, deals: this.dealList };
  }

  /* ---------------------------------------------------------------- history filter */
  setFilter(patch: Partial<TradeFilter>): void { this.filter = { ...this.filter, ...patch }; this.emit(); }
  resetFilter(): void { this.filter = DEFAULT_FILTER; this.emit(); }

  /* ---------------------------------------------------------------- snapshot */
  private connectionFacts(scope: Scope | null): PortfolioSnapshot['connection'] {
    const bridge = (() => { try { return this.deps.bridgeStatus(); } catch { return 'error'; } })();
    const hosted = this.deps.hosted(), localApp = this.deps.localApp(), capability = this.deps.capability();
    const base = { bridge, hosted, localApp, capability };
    const id = this.deps.identity();
    if (hosted && (!scope || scope.broker === 'mt5')) return { ...base, status: 'unavailable', text: 'Hosted page: broker positions, orders and deal history are read only by the PC-local app next to MetaTrader 5.' };
    if (!scope) return { ...base, status: 'disconnected', text: id?.brokerLabel && id.brokerLabel !== 'Disconnected' ? id.brokerLabel + ' — account not verified.' : 'No broker account is connected.' };
    if (scope.broker !== 'mt5') return { ...base, status: 'readonly', text: scope.brokerLabel + ': account facts only. Positions, orders and deal history in this centre come from the Exness MT5 bridge.' };
    if (bridge !== 'connected') return { ...base, status: 'disconnected', text: 'The local MT5 bridge is not connected.' };
    if (this.deps.snapshotFailed() || this.positions.state === 'failed') return { ...base, status: 'failed', text: this.positions.error || 'The last broker sync failed; the last confirmed values are shown.' };
    if (this.syncing && this.bookAt === null) return { ...base, status: 'syncing', text: 'Reading the account from MT5…' };
    const age = this.bookAt === null ? null : this.deps.now() - this.bookAt;
    if (age === null) return { ...base, status: 'syncing', text: 'Waiting for the first broker sync.' };
    if (age > STALE_MS) return { ...base, status: 'stale', text: `Last broker sync ${Math.round(age / 1000)} s ago.` };
    return { ...base, status: 'live', text: `Broker book synced ${Math.max(0, Math.round(age / 1000))} s ago.` };
  }

  private derived(openKey: string): { trades: ClosedTrade[]; analytics: Analytics } {
    if (this.memo.deals !== this.dealList || this.memo.open !== openKey || !this.memo.analytics) {
      const trades = buildTrades(this.dealList.items, new Set(this.positions.items.map(p => p.ticket)));
      this.memo = { deals: this.dealList, open: openKey, trades, analytics: analyticsOf(trades) };
    }
    return { trades: this.memo.trades, analytics: this.memo.analytics as Analytics };
  }

  private build(): PortfolioSnapshot {
    const now = this.deps.now();
    const scope = this.mt5Scope();
    const connection = this.connectionFacts(scope);
    const mt5 = !!scope && scope.broker === 'mt5' && !connection.hosted;
    const raw = mt5 ? (this.deps.account() as Obj | null) : null;
    const account = raw ? accountFrom(raw, null) : null;
    const unavailable = (): Listed<never> => ({ items: [], state: connection.hosted || (scope && !mt5) ? 'unavailable' : 'idle', at: null, error: '' });
    const positions = mt5 ? this.positions : unavailable();
    const pendingAll = mt5 ? this.pending : unavailable();
    const only = ordersOnly(pendingAll.items, positions.items);
    const orders: Listed<PendingOrder> = { ...pendingAll, items: only.rows };
    const deals = mt5 ? this.dealList : unavailable();
    const ended = mt5 ? this.ended : unavailable();
    const { trades, analytics } = mt5 ? this.derived(positions.items.map(p => p.ticket).join(',')) : { trades: [] as ClosedTrade[], analytics: analyticsOf([]) };
    // A truncated reply (the bridge returns the newest 300 deals) cannot prove a period is complete.
    const windowStart = deals.state === 'ready' && deals.at !== null && !this.dealsTruncated ? deals.at - HISTORY_DAYS * 86_400_000 : null;
    const specFor = (s: string) => this.specs.get(s) ?? null;
    const quoteFor = (s: string) => this.quotes.get(s) ?? NO_QUOTE;
    const rec = reconcile(account, positions.state === 'ready' ? positions.items : null, pendingAll.state === 'ready' ? pendingAll.items : null);
    const bookAgeMs = this.bookAt === null ? null : now - this.bookAt;
    const risk = riskReport({ account, marginCall: raw ? fin(raw.margin_so_call) : null, stopOut: raw ? fin(raw.margin_so_so) : null, positions: positions.items, specFor,
      capability: connection.capability, realizedMaxDrawdown: deals.state === 'ready' ? analytics.maxDrawdown : null, bookAgeMs, reconcile: rec });
    return {
      version: this.version, now, scope, scopeChangedAt: this.scopeChangedAt, connection, account,
      marginCall: raw ? fin(raw.margin_so_call) : null, stopOut: raw ? fin(raw.margin_so_so) : null,
      positions, orders, endedOrders: ended, deals, trades, filtered: filterTrades(trades, this.filter), filter: this.filter,
      symbols: [...new Set(trades.map(t => t.symbol))].sort(), reasons: [...new Set(trades.map(t => t.reason))].sort(),
      floating: floatingOf(positions.items),
      realizedToday: realizedSince(trades, startOfUtcDay(now), windowStart), realizedMonth: realizedSince(trades, startOfUtcMonth(now), windowStart),
      analytics, risk, reconcile: rec,
      dealWindow: { days: HISTORY_DAYS, start: windowStart, truncated: this.dealsTruncated },
      merged: { ...this.merged, excludedOrders: only.excluded }, bookAt: this.bookAt, bookAgeMs,
      integrations: this.deps.integrations(), specFor, quoteFor
    };
  }
}
