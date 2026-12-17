/*
 * Trading & Portfolio — the single calculation engine.
 *
 * Pure functions over the broker records the shared book (./store.ts) holds:
 *   - order / position / history repositories (de-duplicated by broker ticket),
 *   - floating P/L (open positions only) and realized P/L (exit deals only),
 *   - the order lifecycle (MT5 ORDER_STATE_*), closed-trade reconstruction from deals,
 *   - the risk engine (built on the Manual Trading Centre's positionRisk / riskMonitor maths),
 *   - the performance-analytics engine (realized results only; floating P/L is never included),
 *   - reconciliation of the account snapshot against the position list,
 *   - history filters and CSV export.
 *
 * Nothing here reads the network, the DOM or a clock: every input is passed in, so each figure
 * can be checked against the broker record it came from. A missing broker fact stays null
 * (shown as N/A); nothing is estimated or filled in.
 */
import type { AccountFacts, Deal, LocalCapability, PendingOrder, Position, Side, SymbolSpec } from '../manual/types.ts';
import { positionRisk, riskMonitor } from '../manual/risk.ts';
import { DEFAULT_SETTINGS } from '../manual/store.ts';

export type Env = 'demo' | 'real';
const EPS = 1e-9;
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const round2 = (v: number) => Math.round(v * 100) / 100;

/* ------------------------------------------------------------------ repositories */

/** One row per broker ticket (the last copy wins). Returns the rows and how many duplicates were merged. */
export function dedupeBy<T>(rows: readonly T[], key: (row: T) => number | string): { rows: T[]; merged: number } {
  const map = new Map<number | string, T>();
  for (const r of rows) map.set(key(r), r);
  return { rows: [...map.values()], merged: rows.length - map.size };
}

export const PENDING_TYPES = Object.freeze(['BUY_LIMIT', 'SELL_LIMIT', 'BUY_STOP', 'SELL_STOP']);

/**
 * Pending orders only: BUY/SELL LIMIT and STOP. A ticket that is an open position is never an
 * order (MT5 reuses the order ticket for the position it opens), and market orders are excluded.
 */
export function ordersOnly(orders: readonly PendingOrder[], positions: readonly Position[]): { rows: PendingOrder[]; excluded: number } {
  const open = new Set(positions.map(p => p.ticket));
  const rows = orders.filter(o => PENDING_TYPES.includes(String(o.type)) && !open.has(o.ticket));
  return { rows, excluded: orders.length - rows.length };
}

/* ------------------------------------------------------------------ order lifecycle */

export type OrderStatus = 'PENDING' | 'ACCEPTED' | 'PARTIALLY_FILLED' | 'IN_BOOK' | 'FILLED' | 'CANCELLED' | 'EXPIRED' | 'REJECTED' | 'UNKNOWN';

export const ORDER_STATUS_TEXT: Readonly<Record<OrderStatus, string>> = Object.freeze({
  PENDING: 'Pending (request in progress at the broker)',
  ACCEPTED: 'Accepted (placed in the broker order book)',
  PARTIALLY_FILLED: 'Partially filled',
  IN_BOOK: 'In the broker order book (state not reported by this bridge)',
  FILLED: 'Filled — became a position',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Expired',
  REJECTED: 'Rejected by the broker',
  UNKNOWN: 'State not reported'
});

/**
 * Broker status of an order from MT5 ORDER_STATE_*. `live` = listed in the live order book
 * (orders_get). A live order whose current volume is below its initial volume is partially filled.
 */
export function orderStatus(state: string | null | undefined, live: boolean, volume?: number | null, volumeInitial?: number | null): OrderStatus {
  const s = typeof state === 'string' ? state.toUpperCase() : '';
  if (s === 'PARTIAL') return 'PARTIALLY_FILLED';
  if (live && finite(volume) && finite(volumeInitial) && volumeInitial - volume > EPS && volume > 0) return 'PARTIALLY_FILLED';
  if (s === 'STARTED' || s === 'REQUEST_ADD' || s === 'REQUEST_MODIFY' || s === 'REQUEST_CANCEL') return 'PENDING';
  if (s === 'PLACED') return 'ACCEPTED';
  if (s === 'FILLED') return 'FILLED';
  if (s === 'CANCELED' || s === 'CANCELLED') return 'CANCELLED';
  if (s === 'EXPIRED') return 'EXPIRED';
  if (s === 'REJECTED') return 'REJECTED';
  return live ? 'IN_BOOK' : 'UNKNOWN';
}

export interface EndedOrder {
  readonly ticket: number;
  readonly symbol: string;
  readonly type: string;
  readonly side: Side;
  readonly status: OrderStatus;
  readonly volumeInitial: number | null;
  readonly volumeCurrent: number | null;
  readonly price: number | null;
  readonly sl: number | null;
  readonly tp: number | null;
  readonly setupAt: number | null;
  readonly doneAt: number | null;
  readonly expiresAt: number | null;
  readonly positionId: number | null;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): number | null => (finite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const posNum = (v: unknown): number | null => { const n = num(v); return n !== null && n > 0 ? n : null; };
const msOf = (v: unknown): number | null => { const n = num(v); if (n === null || n <= 0) return null; return n < 1e11 ? n * 1000 : n; };

/** Ended pending orders from the bridge's read-only `orders_history` reply (null when the reply is not one). */
export function parseOrderHistory(reply: unknown): EndedOrder[] | null {
  if (!isObj(reply) || reply.type !== 'orders_history' || !Array.isArray(reply.list)) return null;
  const out: EndedOrder[] = [];
  for (const o of reply.list) {
    if (!isObj(o)) continue;
    const ticket = num(o.ticket), type = typeof o.order_type === 'string' ? o.order_type : '';
    if (ticket === null || !Number.isInteger(ticket) || !PENDING_TYPES.includes(type)) continue;
    const side: Side = type.startsWith('BUY') ? 'BUY' : 'SELL';
    out.push({
      ticket, symbol: typeof o.symbol === 'string' ? o.symbol.slice(0, 40) : '', type, side,
      status: orderStatus(typeof o.state === 'string' ? o.state : null, false, num(o.volume_current), num(o.volume_initial)),
      volumeInitial: num(o.volume_initial), volumeCurrent: num(o.volume_current), price: posNum(o.price_open), sl: posNum(o.sl), tp: posNum(o.tp),
      setupAt: msOf(o.time_setup), doneAt: msOf(o.time_done), expiresAt: msOf(o.time_expiration), positionId: posNum(o.position_id)
    });
  }
  return out;
}

/* ------------------------------------------------------------------ floating P/L (open positions only) */

export interface Floating {
  readonly count: number;
  /** Σ broker position profit (price P/L). */
  readonly gross: number | null;
  readonly swap: number | null;
  readonly commission: number | null;
  readonly fee: number | null;
  /** Σ net P/L (profit + swap + commission + fee) — null unless every position's costs are verified. */
  readonly net: number | null;
  readonly costsVerified: boolean;
}

export function floatingOf(positions: readonly Position[]): Floating {
  let gross: number | null = 0, swap: number | null = 0, commission: number | null = 0, fee: number | null = 0, net: number | null = 0;
  let verified = true;
  for (const p of positions) {
    gross = gross !== null && finite(p.profit) ? gross + p.profit : null;
    swap = swap !== null && finite(p.swap) ? swap + p.swap : null;
    const ok = p.costsVerified !== false && finite(p.commission) && finite(p.netProfit);
    if (!ok) verified = false;
    commission = commission !== null && finite(p.commission) ? commission + p.commission : null;
    fee = fee !== null && (p.fee === undefined || finite(p.fee)) ? fee + (p.fee ?? 0) : null;
    net = net !== null && ok ? net + (p.netProfit as number) : null;
  }
  const r = (v: number | null) => (v === null ? null : round2(v));
  return { count: positions.length, gross: r(gross), swap: r(swap), commission: r(commission), fee: r(fee), net: verified ? r(net) : null, costsVerified: verified };
}

/** Net P/L of one position: the bridge's verified net, else null (never a guess). */
export function positionNet(p: Position): number | null {
  return p.costsVerified !== false && finite(p.netProfit) ? p.netProfit : null;
}

/* ------------------------------------------------------------------ realized P/L (closed trades from deals) */

export const DEAL_REASONS: Readonly<Record<string, string>> = Object.freeze({
  '0': 'Manual (desktop)', '1': 'Manual (mobile)', '2': 'Manual (web)', '3': 'Expert / app', '4': 'Stop-loss', '5': 'Take-profit',
  '6': 'Stop-out', '7': 'Rollover', '8': 'Variation margin', '9': 'Split'
});

export function closingReason(reason: string | undefined, comment: string): string {
  const r = (reason ?? '').trim();
  if (r && DEAL_REASONS[r]) return DEAL_REASONS[r] as string;
  const c = comment.toLowerCase();
  if (c.startsWith('[sl')) return 'Stop-loss';
  if (c.startsWith('[tp')) return 'Take-profit';
  if (c.startsWith('[so')) return 'Stop-out';
  return 'Not reported';
}

export interface ClosedTrade {
  /** MT5 position id (the ticket of the position). */
  readonly ticket: number;
  readonly symbol: string;
  readonly side: Side | null;
  /** Volume that was closed (Σ exit deals). */
  readonly volume: number;
  readonly volumeOpened: number | null;
  readonly entry: number | null;
  readonly exit: number | null;
  readonly gross: number;
  readonly commission: number;
  readonly swap: number;
  readonly fee: number;
  /** Realized P/L after commission, swap and fees (Σ broker net of the exit deals). */
  readonly net: number;
  readonly reason: string;
  readonly openedAt: number | null;
  readonly closedAt: number;
  readonly durationMs: number | null;
  /** closed = fully closed; partial = the position is still open and this is its realized part. */
  readonly status: 'closed' | 'partial';
  /** False when the entry deal (and so its commission) is outside the loaded history window. */
  readonly costsComplete: boolean;
  readonly reversal: boolean;
  readonly deals: number;
}

const vwap = (rows: readonly Deal[]): number | null => {
  const v = rows.reduce((a, d) => a + d.volume, 0);
  if (!(v > 0)) return null;
  return rows.reduce((a, d) => a + d.price * d.volume, 0) / v;
};

/**
 * Closed trades from MT5 deals, one per position id. The bridge folds each position's entry-deal
 * costs into its exit deals (entry_costs_included), so the realized P/L is the sum of the exit
 * deals' broker net — entry deals are never added a second time.
 */
export function buildTrades(deals: readonly Deal[], openTickets: ReadonlySet<number> = new Set()): ClosedTrade[] {
  const byPos = new Map<number, Deal[]>();
  for (const d of dedupeBy(deals, x => x.deal).rows) {
    if (!(d.positionId > 0) || !d.symbol) continue;
    const list = byPos.get(d.positionId);
    if (list) list.push(d); else byPos.set(d.positionId, [d]);
  }
  const out: ClosedTrade[] = [];
  for (const [id, list] of byPos) {
    list.sort((a, b) => a.at - b.at || a.deal - b.deal);
    const ins = list.filter(d => d.entry === 'IN');
    const outs = list.filter(d => d.entry === 'OUT' || d.entry === 'INOUT' || d.entry === 'OUT_BY');
    if (!outs.length) continue; // still fully open: floating, not realized
    const sideIn = ins[0]?.side;
    const sideOut = outs[0]?.side;
    const side: Side | null = sideIn === 'BUY' || sideIn === 'SELL' ? sideIn : sideOut === 'BUY' ? 'SELL' : sideOut === 'SELL' ? 'BUY' : null;
    const sum = (k: 'profit' | 'commission' | 'swap' | 'fee' | 'net') => round2(outs.reduce((a, d) => a + d[k], 0));
    const volume = Number(outs.reduce((a, d) => a + d.volume, 0).toFixed(8));
    const volumeOpened = ins.length ? Number(ins.reduce((a, d) => a + d.volume, 0).toFixed(8)) : null;
    const last = outs[outs.length - 1] as Deal;
    const openedAt = ins[0]?.at ?? null;
    const stillOpen = openTickets.has(id) || (volumeOpened !== null && volume < volumeOpened - EPS);
    out.push({
      ticket: id, symbol: last.symbol, side, volume, volumeOpened, entry: vwap(ins), exit: vwap(outs),
      gross: sum('profit'), commission: sum('commission'), swap: sum('swap'), fee: sum('fee'), net: sum('net'),
      reason: closingReason(last.reason, last.comment), openedAt, closedAt: last.at, durationMs: openedAt ? Math.max(0, last.at - openedAt) : null,
      status: stillOpen ? 'partial' : 'closed', costsComplete: ins.length > 0 && outs.every(d => d.entryCostsIncluded !== false),
      reversal: outs.some(d => d.entry === 'INOUT'), deals: list.length
    });
  }
  return out.sort((a, b) => b.closedAt - a.closedAt);
}

/* ------------------------------------------------------------------ periods (UTC) */

export function startOfUtcDay(now: number): number { const d = new Date(now); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); }
export function startOfUtcWeek(now: number): number { const s = startOfUtcDay(now); const wd = (new Date(s).getUTCDay() + 6) % 7; return s - wd * 86_400_000; }
export function startOfUtcMonth(now: number): number { const d = new Date(now); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); }

export interface PeriodRealized { readonly net: number; readonly trades: number; readonly complete: boolean }

/** Realized P/L since a UTC boundary. `complete` is false when the loaded deal window starts after it. */
export function realizedSince(trades: readonly ClosedTrade[], since: number, windowStart: number | null): PeriodRealized {
  const rows = trades.filter(t => t.closedAt >= since);
  return { net: round2(rows.reduce((a, t) => a + t.net, 0)), trades: rows.length, complete: windowStart !== null && windowStart <= since };
}

/* ------------------------------------------------------------------ history filters + CSV */

export interface TradeFilter {
  readonly symbol: string;         // 'ALL' or a symbol
  readonly side: 'ALL' | Side;
  readonly result: 'ALL' | 'WIN' | 'LOSS' | 'BREAKEVEN';
  readonly status: 'ALL' | 'closed' | 'partial';
  readonly reason: string;         // 'ALL' or a closing-reason label
  readonly from: number | null;    // ms, inclusive
  readonly to: number | null;      // ms, inclusive
}
export const DEFAULT_FILTER: TradeFilter = Object.freeze({ symbol: 'ALL', side: 'ALL', result: 'ALL', status: 'ALL', reason: 'ALL', from: null, to: null });

export function filterTrades(trades: readonly ClosedTrade[], f: TradeFilter): ClosedTrade[] {
  return trades.filter(t => (f.symbol === 'ALL' || t.symbol === f.symbol)
    && (f.side === 'ALL' || t.side === f.side)
    && (f.status === 'ALL' || t.status === f.status)
    && (f.reason === 'ALL' || t.reason === f.reason)
    && (f.result === 'ALL' || (f.result === 'WIN' ? t.net > 0 : f.result === 'LOSS' ? t.net < 0 : t.net === 0))
    && (f.from === null || t.closedAt >= f.from)
    && (f.to === null || t.closedAt <= f.to));
}

export function durationText(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return 'N/A';
  const m = Math.floor(ms / 60_000);
  if (m < 1) return '< 1 min';
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  return d ? d + ' d ' + h + ' h' : h ? h + ' h ' + mm + ' min' : mm + ' min';
}

/** One CSV cell: quoted when needed; text that a spreadsheet would run as a formula is neutralised. */
export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export const CSV_HEADER = Object.freeze(['Ticket', 'Instrument', 'Direction', 'Entry', 'Exit', 'Volume', 'Realized_PL', 'Gross_PL', 'Commission', 'Swap', 'Fee',
  'Closing_reason', 'Duration', 'Opened_UTC', 'Closed_UTC', 'Status', 'Costs_complete', 'Currency', 'Account', 'Environment']);

export function tradesCsv(trades: readonly ClosedTrade[], meta: { currency: string | null; account: string | null; environment: Env | null }): string {
  const iso = (ms: number | null) => (ms ? new Date(ms).toISOString().replace('T', ' ').slice(0, 19) : '');
  const rows = trades.map(t => [t.ticket, t.symbol, t.side ?? '', t.entry, t.exit, t.volume, t.net, t.gross, t.commission, t.swap, t.fee, t.reason,
    durationText(t.durationMs), iso(t.openedAt), iso(t.closedAt), t.status, t.costsComplete ? 'yes' : 'no', meta.currency ?? '', meta.account ?? '', (meta.environment ?? '').toUpperCase()]);
  return [CSV_HEADER as readonly unknown[], ...rows].map(r => r.map(csvCell).join(',')).join('\n');
}

/* ------------------------------------------------------------------ analytics engine (realized only) */

export interface Bucket { readonly key: string; readonly start: number; readonly net: number; readonly trades: number; readonly wins: number }
export interface SymbolStats { readonly symbol: string; readonly trades: number; readonly wins: number; readonly losses: number; readonly net: number; readonly winRate: number | null; readonly profitFactor: number | null }

export interface Analytics {
  /** Fully closed trades (partials are realized but not yet a finished trade). */
  readonly trades: number;
  readonly wins: number;
  readonly losses: number;
  readonly breakeven: number;
  readonly winRate: number | null;
  readonly grossProfit: number;
  readonly grossLoss: number;
  /** grossProfit / grossLoss; Infinity when there are wins and no losses; null with no trades. */
  readonly profitFactor: number | null;
  readonly avgWin: number | null;
  readonly avgLoss: number | null;
  readonly expectancy: number | null;
  readonly largestWin: number | null;
  readonly largestLoss: number | null;
  /** Σ realized net of every closed and partially closed position in the window. */
  readonly netRealized: number;
  readonly partialRealized: number;
  /** Largest peak-to-trough fall of the cumulative realized P/L curve (money, ≥ 0). */
  readonly maxDrawdown: number;
  readonly curve: readonly { readonly at: number; readonly cum: number }[];
  readonly daily: readonly Bucket[];
  readonly weekly: readonly Bucket[];
  readonly monthly: readonly Bucket[];
  readonly bySymbol: readonly SymbolStats[];
  readonly costsIncomplete: number;
}

function buckets(trades: readonly ClosedTrade[], startOf: (ms: number) => number, label: (ms: number) => string): Bucket[] {
  const map = new Map<number, { net: number; trades: number; wins: number }>();
  for (const t of trades) {
    const k = startOf(t.closedAt);
    const b = map.get(k) ?? { net: 0, trades: 0, wins: 0 };
    b.net += t.net; b.trades++; if (t.net > 0) b.wins++;
    map.set(k, b);
  }
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([start, b]) => ({ key: label(start), start, net: round2(b.net), trades: b.trades, wins: b.wins }));
}
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function analyticsOf(all: readonly ClosedTrade[]): Analytics {
  const closed = all.filter(t => t.status === 'closed');
  const wins = closed.filter(t => t.net > 0), losses = closed.filter(t => t.net < 0);
  const gp = round2(wins.reduce((a, t) => a + t.net, 0));
  const gl = round2(Math.abs(losses.reduce((a, t) => a + t.net, 0)));
  const ordered = [...all].sort((a, b) => a.closedAt - b.closedAt);
  let cum = 0, peak = 0, dd = 0;
  const curve: { at: number; cum: number }[] = [];
  for (const t of ordered) { cum = round2(cum + t.net); peak = Math.max(peak, cum); dd = Math.max(dd, peak - cum); curve.push({ at: t.closedAt, cum }); }
  const symbols = [...new Set(closed.map(t => t.symbol))].sort();
  const bySymbol: SymbolStats[] = symbols.map(symbol => {
    const rows = closed.filter(t => t.symbol === symbol);
    const w = rows.filter(t => t.net > 0), l = rows.filter(t => t.net < 0);
    const g1 = w.reduce((a, t) => a + t.net, 0), g2 = Math.abs(l.reduce((a, t) => a + t.net, 0));
    return { symbol, trades: rows.length, wins: w.length, losses: l.length, net: round2(rows.reduce((a, t) => a + t.net, 0)),
      winRate: rows.length ? (w.length / rows.length) * 100 : null, profitFactor: g2 > 0 ? g1 / g2 : w.length ? Infinity : null };
  }).sort((a, b) => b.net - a.net);
  return {
    trades: closed.length, wins: wins.length, losses: losses.length, breakeven: closed.length - wins.length - losses.length,
    winRate: closed.length ? (wins.length / closed.length) * 100 : null,
    grossProfit: gp, grossLoss: gl, profitFactor: closed.length ? (gl > 0 ? gp / gl : wins.length ? Infinity : null) : null,
    avgWin: wins.length ? round2(gp / wins.length) : null, avgLoss: losses.length ? -round2(gl / losses.length) : null,
    expectancy: closed.length ? round2(closed.reduce((a, t) => a + t.net, 0) / closed.length) : null,
    largestWin: wins.length ? Math.max(...wins.map(t => t.net)) : null, largestLoss: losses.length ? Math.min(...losses.map(t => t.net)) : null,
    netRealized: round2(all.reduce((a, t) => a + t.net, 0)), partialRealized: round2(all.filter(t => t.status === 'partial').reduce((a, t) => a + t.net, 0)),
    maxDrawdown: round2(dd), curve,
    daily: buckets(all, startOfUtcDay, isoDay), weekly: buckets(all, startOfUtcWeek, ms => 'Week of ' + isoDay(ms)), monthly: buckets(all, startOfUtcMonth, ms => isoDay(ms).slice(0, 7)),
    bySymbol, costsIncomplete: all.filter(t => !t.costsComplete).length
  };
}

/* ------------------------------------------------------------------ risk engine */

export interface SymbolExposure {
  readonly symbol: string;
  readonly positions: number;
  readonly buyLots: number;
  readonly sellLots: number;
  readonly netLots: number;
  readonly floating: number | null;
  readonly risk: number | null;
  readonly riskShare: number | null;
  readonly missingStops: number;
}
export interface RiskAlert { readonly level: 'critical' | 'warn' | 'info'; readonly code: string; readonly text: string }
export interface RiskReport {
  readonly openRisk: number | null;
  readonly openRiskKnown: number;
  readonly openRiskPct: number | null;
  readonly unknownRisk: number;
  readonly marginUsed: number | null;
  readonly freeMargin: number | null;
  readonly marginLevel: number | null;
  readonly marginUtilizationPct: number | null;
  readonly exposure: readonly SymbolExposure[];
  readonly longPositions: number;
  readonly shortPositions: number;
  readonly largestRiskShare: { readonly symbol: string; readonly pct: number } | null;
  readonly missingStops: readonly number[];
  readonly floatingDrawdown: number | null;
  readonly floatingDrawdownPct: number | null;
  readonly realizedMaxDrawdown: number | null;
  readonly dailyRealized: number | null;
  readonly dailyLossPct: number | null;
  readonly dailyCapPct: number | null;
  readonly perTradeCapPct: number | null;
  readonly alerts: readonly RiskAlert[];
}

export interface RiskInput {
  readonly account: AccountFacts | null;
  readonly marginCall: number | null;
  readonly stopOut: number | null;
  readonly positions: readonly Position[];
  readonly specFor: (symbol: string) => SymbolSpec | null;
  readonly capability: LocalCapability | null;
  readonly realizedMaxDrawdown: number | null;
  readonly bookAgeMs: number | null;
  readonly reconcile: Reconciliation | null;
}

export function riskReport(i: RiskInput): RiskReport {
  // The base figures come from the Manual Trading Centre's risk monitor (same maths, one engine).
  const base = riskMonitor(i.account, i.positions, i.specFor, null, i.capability, DEFAULT_SETTINGS);
  const equity = i.account && finite(i.account.equity) && i.account.equity > 0 ? i.account.equity : null;
  const balance = i.account && finite(i.account.balance) && i.account.balance > 0 ? i.account.balance : null;
  const perRisk = i.positions.map(p => ({ p, risk: positionRisk(p, i.specFor(p.symbol)) }));
  const known = perRisk.filter(x => x.risk !== null).reduce((a, x) => a + (x.risk as number), 0);
  const unknown = perRisk.filter(x => x.risk === null).length;
  const symbols = [...new Set(i.positions.map(p => p.symbol))].sort();
  const exposure: SymbolExposure[] = symbols.map(symbol => {
    const rows = perRisk.filter(x => x.p.symbol === symbol);
    const buy = rows.filter(x => x.p.side === 'BUY').reduce((a, x) => a + x.p.volume, 0);
    const sell = rows.filter(x => x.p.side === 'SELL').reduce((a, x) => a + x.p.volume, 0);
    const risk = rows.some(x => x.risk === null) ? null : rows.reduce((a, x) => a + (x.risk as number), 0);
    const fl = rows.some(x => !finite(x.p.profit)) ? null : round2(rows.reduce((a, x) => a + (x.p.profit as number), 0));
    return { symbol, positions: rows.length, buyLots: Number(buy.toFixed(8)), sellLots: Number(sell.toFixed(8)), netLots: Number((buy - sell).toFixed(8)),
      floating: fl, risk: risk === null ? null : round2(risk), riskShare: risk !== null && known > 0 ? (risk / known) * 100 : null,
      missingStops: rows.filter(x => !(x.p.sl && x.p.sl > 0)).length };
  });
  const largest = exposure.filter(e => e.riskShare !== null).sort((a, b) => (b.riskShare as number) - (a.riskShare as number))[0];
  const missingStops = i.positions.filter(p => !(p.sl && p.sl > 0)).map(p => p.ticket);
  const fdd = balance !== null && equity !== null ? Math.max(0, balance - equity) : null;
  const alerts: RiskAlert[] = [];
  for (const t of missingStops) {
    const p = i.positions.find(x => x.ticket === t) as Position;
    alerts.push({ level: 'critical', code: 'NO_STOP', text: `#${t} ${p.symbol} ${p.side} has no broker stop-loss: the loss is not limited.` });
  }
  const ml = i.account?.marginLevel ?? null, margin = i.account?.margin ?? null;
  if (finite(ml) && finite(margin) && margin > 0) {
    if (finite(i.stopOut) && i.stopOut > 0 && ml <= i.stopOut * 1.5) alerts.push({ level: 'critical', code: 'MARGIN_STOP_OUT', text: `Margin level ${ml.toFixed(0)}% is close to the broker stop-out level of ${i.stopOut}%.` });
    else if (finite(i.marginCall) && i.marginCall > 0 && ml <= i.marginCall * 1.5) alerts.push({ level: 'warn', code: 'MARGIN_CALL', text: `Margin level ${ml.toFixed(0)}% is near the broker margin-call level of ${i.marginCall}%.` });
    if (!finite(i.marginCall) && !finite(i.stopOut)) alerts.push({ level: 'info', code: 'MARGIN_LEVELS_UNREPORTED', text: 'The bridge did not report the broker margin-call / stop-out levels; margin alerts use the level only.' });
  }
  const cap = i.capability?.maxRiskPct ?? null;
  if (cap !== null && equity !== null) {
    for (const x of perRisk) if (x.risk !== null && (x.risk / equity) * 100 > cap + 1e-9) alerts.push({ level: 'warn', code: 'RISK_ABOVE_CAP', text: `#${x.p.ticket} ${x.p.symbol}: ${((x.risk / equity) * 100).toFixed(2)}% of equity at the stop, above the bridge per-trade cap of ${cap}%.` });
  }
  const dcap = i.capability?.maxDailyLossPct ?? null;
  if (dcap !== null && base.dailyLossPct !== null) {
    if (base.dailyLossPct >= dcap) alerts.push({ level: 'critical', code: 'DAILY_LOSS_LIMIT', text: `Today's realized loss is ${base.dailyLossPct.toFixed(2)}% of equity — at or beyond the bridge daily limit of ${dcap}%.` });
    else if (base.dailyLossPct >= dcap * 0.75) alerts.push({ level: 'warn', code: 'DAILY_LOSS_NEAR', text: `Today's realized loss is ${base.dailyLossPct.toFixed(2)}% of equity (bridge daily limit ${dcap}%).` });
  }
  if (unknown) alerts.push({ level: 'info', code: 'RISK_UNKNOWN', text: `Money at the stop is unavailable for ${unknown} position(s) (no stop-loss or no broker tick value); it is not estimated.` });
  if (i.bookAgeMs !== null && i.bookAgeMs > 45_000) alerts.push({ level: 'warn', code: 'STALE_BOOK', text: `The broker book is ${Math.round(i.bookAgeMs / 1000)} s old; figures may be out of date.` });
  if (i.reconcile && i.reconcile.status === 'mismatch') alerts.push({ level: 'warn', code: 'RECONCILE', text: 'The position list does not reconcile with the account snapshot: ' + i.reconcile.checks.filter(c => !c.ok).map(c => c.label).join('; ') + '.' });
  return {
    openRisk: unknown ? null : round2(known), openRiskKnown: round2(known), openRiskPct: !unknown && equity ? (known / equity) * 100 : null, unknownRisk: unknown,
    marginUsed: i.account?.margin ?? null, freeMargin: i.account?.freeMargin ?? null, marginLevel: finite(ml) && finite(margin) && margin > 0 ? ml : null,
    marginUtilizationPct: base.marginUsePct,
    exposure, longPositions: i.positions.filter(p => p.side === 'BUY').length, shortPositions: i.positions.filter(p => p.side === 'SELL').length,
    largestRiskShare: largest ? { symbol: largest.symbol, pct: largest.riskShare as number } : null,
    missingStops, floatingDrawdown: fdd === null ? null : round2(fdd), floatingDrawdownPct: fdd !== null && balance ? (fdd / balance) * 100 : null,
    realizedMaxDrawdown: i.realizedMaxDrawdown, dailyRealized: base.dailyRealized, dailyLossPct: base.dailyLossPct, dailyCapPct: dcap, perTradeCapPct: cap,
    alerts
  };
}

/* ------------------------------------------------------------------ reconciliation */

export interface ReconcileCheck { readonly label: string; readonly ok: boolean; readonly detail: string }
export interface Reconciliation { readonly status: 'ok' | 'mismatch' | 'unavailable'; readonly checks: readonly ReconcileCheck[] }

/**
 * Cross-check of the account snapshot against the position and order lists read in the same
 * sync: the counts must match, and the account floating profit must equal Σ position profit
 * (MT5 reports it with or without swap depending on the server, so either is accepted within a
 * small timing tolerance — the two reads are milliseconds apart while prices move).
 */
export function reconcile(account: AccountFacts | null, positions: readonly Position[] | null, orders: readonly PendingOrder[] | null): Reconciliation {
  if (!account || !positions) return { status: 'unavailable', checks: [] };
  const checks: ReconcileCheck[] = [];
  if (account.openPositions !== null) checks.push({ label: 'Open positions', ok: account.openPositions === positions.length, detail: `account ${account.openPositions} · list ${positions.length}` });
  if (account.pendingOrders !== null && orders) checks.push({ label: 'Pending orders', ok: account.pendingOrders === orders.length, detail: `account ${account.pendingOrders} · list ${orders.length}` });
  if (finite(account.floating) && positions.every(p => finite(p.profit))) {
    const g = positions.reduce((a, p) => a + (p.profit as number), 0);
    const gs = positions.reduce((a, p) => a + (p.profit as number) + (finite(p.swap) ? p.swap : 0), 0);
    const tol = 0.05 + 0.01 * positions.length + 0.005 * Math.abs(account.floating);
    const ok = Math.abs(g - account.floating) <= tol || Math.abs(gs - account.floating) <= tol;
    checks.push({ label: 'Floating P/L', ok, detail: `account ${account.floating.toFixed(2)} · Σ positions ${g.toFixed(2)} (with swap ${gs.toFixed(2)})` });
  }
  if (!checks.length) return { status: 'unavailable', checks };
  return { status: checks.every(c => c.ok) ? 'ok' : 'mismatch', checks };
}

/* ------------------------------------------------------------------ account identifiers */

/** Masked account label (••••1234); anything that is not already masked is reduced to its last 4 characters. */
export function maskAccount(v: unknown): string {
  const s = typeof v === 'string' || typeof v === 'number' ? String(v) : '';
  if (!s) return 'MASKED';
  if (/^[•*]+[A-Za-z0-9]{0,4}$/.test(s)) return s.replace(/\*/g, '•');
  return '••••' + s.replace(/[^A-Za-z0-9]/g, '').slice(-4);
}

/** A short, non-reversible fingerprint of a binding key for display (first 4 + last 4 of a hex key). */
export function keyFingerprint(key: string | null): string {
  if (!key) return 'N/A';
  return key.length <= 8 ? '••••' : key.slice(0, 4) + '…' + key.slice(-4);
}
