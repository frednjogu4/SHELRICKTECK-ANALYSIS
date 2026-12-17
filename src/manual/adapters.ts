/*
 * Manual Trading Centre — adapters from bridge replies (src/bridge.js) to the
 * typed facts of ./types.ts. Unknown or malformed values become null; nothing
 * is filled in.
 */
import type { AccountFacts, Deal, MarketQuote, PendingOrder, Position, Side, SymbolSpec } from './types.ts';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
export const fin = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const pos = (v: unknown): number | null => { const n = fin(v); return n !== null && n > 0 ? n : null; };
const int = (v: unknown): number | null => { const n = fin(v); return n !== null && Number.isInteger(n) ? n : null; };
const str = (v: unknown, max = 80): string => (typeof v === 'string' ? v.slice(0, max) : '');
const ms = (v: unknown): number | null => { const n = fin(v); if (n === null || n <= 0) return null; return n < 1e11 ? n * 1000 : n; };

export function specFromQuote(q: Obj): SymbolSpec {
  return {
    brokerSymbol: str(q.symbol) || null,
    digits: int(q.digits), point: pos(q.point), tickSize: pos(q.tick_size), tickValue: pos(q.tick_value), tickValueLoss: pos(q.tick_value_loss),
    contractSize: pos(q.contract_size), volumeMin: pos(q.volume_min), volumeMax: pos(q.volume_max), volumeStep: pos(q.volume_step),
    stopsLevel: (() => { const n = fin(q.trade_stops_level); return n !== null && n >= 0 ? n : null; })(),
    freezeLevel: (() => { const n = fin(q.trade_freeze_level); return n !== null && n >= 0 ? n : null; })(),
    expirationMode: int(q.expiration_mode), tradeMode: int(q.trade_mode),
    currencyProfit: str(q.currency_profit, 8) || null, currencyMargin: str(q.currency_margin, 8) || null
  };
}

export function quoteFromBridge(q: Obj): MarketQuote {
  const at = fin(q.time_msc) && (fin(q.time_msc) as number) > 0 ? (fin(q.time_msc) as number) : (ms(q.time) ?? 0);
  return { bid: pos(q.bid), ask: pos(q.ask), at, dayHigh: pos(q.day_high), dayLow: pos(q.day_low), changePct: fin(q.price_change_pct), source: 'bridge' };
}

export function parseQuotes(reply: unknown): { quotes: Map<string, Obj>; unresolved: Map<string, string> } {
  const quotes = new Map<string, Obj>();
  const unresolved = new Map<string, string>();
  if (!isObj(reply)) return { quotes, unresolved };
  for (const q of Array.isArray(reply.quotes) ? reply.quotes : []) if (isObj(q) && typeof q.requested_symbol === 'string') quotes.set(q.requested_symbol, q);
  for (const u of Array.isArray(reply.unresolved) ? reply.unresolved : []) if (isObj(u) && typeof u.requested === 'string') unresolved.set(u.requested, str(u.message, 200));
  return { quotes, unresolved };
}

const sideOf = (v: unknown): Side | null => (v === 'BUY' || v === 'SELL' ? v : null);

export function parsePositions(reply: unknown): Position[] | null {
  if (!isObj(reply) || reply.type !== 'positions' || !Array.isArray(reply.list)) return null;
  const out: Position[] = [];
  for (const p of reply.list) {
    if (!isObj(p)) continue;
    const ticket = int(p.ticket), side = sideOf(p.side), volume = pos(p.volume), entry = pos(p.price);
    if (ticket === null || !side || volume === null || entry === null) continue;
    out.push({
      ticket, symbol: str(p.symbol), side, volume, entry, current: pos(p.current_price), sl: pos(p.sl), tp: pos(p.tp),
      profit: fin(p.profit), swap: fin(p.swap), commission: fin(p.commission), netProfit: fin(p.net_profit),
      openedAt: ms(p.time ?? p.time_open ?? p.opened_at), magic: int(p.magic), comment: str(p.comment),
      fee: fin(p.fee), costsVerified: p.costs_verified === true, accountKey: typeof p.journal_account_key === 'string' ? p.journal_account_key.slice(0, 80) : null
    });
  }
  return out;
}

export function parsePending(reply: unknown): PendingOrder[] | null {
  if (!isObj(reply) || reply.type !== 'pending_orders' || !Array.isArray(reply.list)) return null;
  const out: PendingOrder[] = [];
  for (const o of reply.list) {
    if (!isObj(o)) continue;
    const ticket = int(o.ticket), side = sideOf(o.side), price = pos(o.price_open);
    if (ticket === null || !side || price === null) continue;
    out.push({ ticket, symbol: str(o.symbol), type: str(o.order_type, 16), side, volume: fin(o.volume) ?? 0, price, sl: pos(o.sl), tp: pos(o.tp),
      setupAt: ms(o.time_setup), expiresAt: ms(o.time_expiration), comment: str(o.comment),
      state: typeof o.state === 'string' ? o.state.slice(0, 20) : null, volumeInitial: fin(o.volume_initial) });
  }
  return out;
}

export function parseDeals(reply: unknown): Deal[] | null {
  if (!isObj(reply) || reply.type !== 'deals_history' || !Array.isArray(reply.deals)) return null;
  const out: Deal[] = [];
  for (const d of reply.deals) {
    if (!isObj(d)) continue;
    const deal = int(d.deal);
    if (deal === null) continue;
    out.push({
      deal, order: int(d.order) ?? 0, positionId: int(d.position_id) ?? 0, symbol: str(d.symbol), side: str(d.side, 8), entry: str(d.entry_kind, 8),
      volume: fin(d.volume) ?? 0, price: fin(d.price) ?? 0, profit: fin(d.profit) ?? 0, commission: fin(d.commission) ?? 0, swap: fin(d.swap) ?? 0,
      fee: fin(d.fee) ?? 0, net: fin(d.net_profit) ?? 0, at: ms(d.time) ?? 0, comment: str(d.comment),
      reason: str(d.reason, 12), entryCostsIncluded: d.entry_costs_included === true
    });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Account facts from the app's verified broker snapshot (state.broker.account, refreshed by main.js). */
export function accountFrom(raw: unknown, at: number | null): AccountFacts | null {
  if (!isObj(raw)) return null;
  const env = raw.environment === 'demo' || raw.environment === 'real' ? raw.environment : null;
  return {
    environment: env, demo: env === null ? null : env === 'demo', currency: str(raw.currency, 8) || null,
    accountMasked: str(raw.account_masked ?? raw.account, 24) || null, server: str(raw.server, 60) || null,
    broker: 'Exness MT5',
    balance: fin(raw.balance), equity: fin(raw.equity), margin: fin(raw.margin), freeMargin: fin(raw.margin_free),
    marginLevel: fin(raw.margin_level), floating: fin(raw.profit), dailyRealized: fin(raw.daily_realized_pl), leverage: pos(raw.leverage),
    openPositions: int(raw.open_positions_count), pendingOrders: int(raw.pending_orders_count),
    bindingKey: typeof raw.journal_account_key === 'string' && /^[a-f0-9]{16,64}$/.test(raw.journal_account_key) ? raw.journal_account_key : null,
    feeConfigured: raw.entry_fee_configured === true, entryPolicy: str(raw.entry_quality_policy, 40) || null,
    emergencyStopped: raw.emergency_stopped === true, at: ms(raw.ts) ?? at, verifiedAt: ms(raw.verified_at)
  };
}

/** Readable text of a bridge refusal / management code (codes are bridge/ordermanagement.py's). */
const CODE_TEXT: Readonly<Record<string, string>> = {
  STOP_RISK_INCREASE_FORBIDDEN: 'The bridge only lets a stop-loss move toward profit; widening it is refused.',
  PROTECTION_REMOVAL_FORBIDDEN: 'Stop-loss and take-profit cannot be removed.',
  EXISTING_STOP_UNVERIFIED: 'The position has no broker stop-loss to amend from the app.',
  STOPS_OR_FREEZE_DISTANCE: 'The new levels are inside the broker stop/freeze distance.',
  POSITION_PROTECTION_FROZEN: 'The broker freeze level blocks changing these levels right now.',
  POSITION_OWNERSHIP_UNVERIFIED: 'Only orders placed by this app can be amended here; manage this ticket in MT5.',
  EXACT_OPEN_TICKET_REQUIRED: 'The ticket is no longer open at the broker.',
  CLOSE_VOLUME_INVALID: 'The lots are not a broker-valid size for this position.',
  PARTIAL_CLOSE_REMAINDER_INVALID: 'The remaining volume would be below the broker minimum.',
  PENDING_ORDER_FROZEN: 'The pending order is inside the broker freeze level.',
  PENDING_PRICE_OR_EXPIRY_INVALID: 'The new pending price or expiry is not valid (an expiry can be kept or shortened, never extended).',
  PENDING_EXPIRY_EXTENSION_FORBIDDEN: 'A pending expiry can be kept or shortened, never extended.',
  PENDING_PRICE_OR_PROTECTION_INVALID: 'The pending price or its protection is too close to the market.',
  PENDING_STOP_RISK_INCREASE_OR_UNKNOWN: 'The change would increase the money at risk at the stop.',
  PENDING_RISK_COST_OR_DAILY_LIMIT: 'The change fails the risk/cost check or the daily-loss limit.',
  QUOTE_STALE_OR_INVALID: 'No fresh broker quote (≤ 30 s) for this symbol.',
  ORDER_CHECK_REJECTED: 'MT5 order_check rejected the request.',
  OUTCOME_RECONCILIATION_REQUIRED: 'A previous outcome is unresolved. Inspect MT5 and restart the bridge after reconciling.',
  FRESH_CONFIRMED_MANAGEMENT_PREVIEW_REQUIRED: 'The preview expired (30 s). Review again.',
  POSITION_OR_PENDING_ORDER_CHANGED: 'The position changed since the preview. Review again.',
  MANAGEMENT_PLAN_CHANGED: 'The request changed since the preview. Review again.',
  CLOSE_QUOTE_MOVED: 'The price moved beyond the confirmation tolerance. Review again.',
  ACCOUNT_BINDING_MISMATCH: 'The account changed. Refresh the account and review again.',
  ACCOUNT_MODE_MISMATCH: 'The selected account mode does not match what MT5 reports.',
  LOCAL_APP_REQUIRED: 'Only the PC-local app (http://127.0.0.1:8788/app) can send manual actions.',
  LOCAL_MANUAL_ACTION_DISABLED: 'This action is not enabled for local manual execution.',
  MANUAL_PREVIEW_REQUIRED: 'A fresh preview and explicit confirmation are required.',
  MANUAL_CONFIRMATION_REQUIRED: 'Explicit confirmation is required.',
  PREVIEW_PATH_OR_ACTION_CHANGED: 'The preview was made for a different action. Review again.',
  MANAGEMENT_JOURNAL_BUSY: 'The bridge management journal is busy. Try again in a moment.',
  EMERGENCY_STOP: 'The bridge EMERGENCY STOP is latched.',
  RELEASE_EXECUTION_UNAVAILABLE: 'Execution is unavailable on this surface (analysis-only).',
  FINANCIAL_TRANSACTIONS_DISABLED: 'Execution is unavailable on this surface (analysis-only).',
  LOT_CAP: 'The size exceeds the bridge lot cap.',
  BROKER_REJECTED: 'MT5 explicitly rejected the request; nothing was retried.',
  BROKER_OUTCOME_UNKNOWN: 'MT5 did not report a definite outcome. Inspect MT5; nothing was retried.'
};

export function errorText(e: unknown): { code: string; message: string } {
  const err = e as { code?: unknown; message?: unknown; result?: unknown } | null;
  const code = typeof err?.code === 'string' ? err.code : '';
  const raw = typeof err?.message === 'string' ? err.message : String(e ?? 'Unknown error');
  const message = (code && CODE_TEXT[code]) || (CODE_TEXT[raw] ?? raw);
  return { code: code || (CODE_TEXT[raw] ? raw : ''), message: message.slice(0, 300) };
}

export function replyError(reply: unknown): { code: string; message: string } | null {
  if (!isObj(reply)) return { code: 'NO_REPLY', message: 'The bridge returned no reply; the outcome is unverified.' };
  if (reply.type !== 'error') return null;
  const code = str(reply.code, 60);
  return { code, message: ((code && CODE_TEXT[code]) || str(reply.message, 300) || 'The bridge refused the request.') };
}
