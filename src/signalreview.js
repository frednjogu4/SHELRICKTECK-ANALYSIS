/**
 * SHELRICKTECH — manual-execution discipline helpers (pure, no I/O, no order path).
 *
 * Builds the INFORMATIONAL review ticket for a gated signal and runs the pre-trade checklist rules,
 * the one-trade-at-a-time rule, the 3-losses-a-day circuit breaker and the local trade log.
 * Nothing here can send, stage or modify an order. The owner enters any trade by hand in MT5.
 */
import { GATE_RULES, INFORMATIONAL_LABEL } from './signalgates.js';
import { formatPrice, priceDigits } from './sniperdashboardmodel.js';

export const DAILY_LOSS_LIMIT = 3;
export const DAILY_LOSS_MESSAGE = 'Daily loss limit reached — trading paused until tomorrow.';
export const ONE_TRADE_MESSAGE = 'A position is already open — one trade at a time. Close or finish it before taking a new signal.';
export const REVIEW_AFTER_TRADES = 20;
export const TRADE_LOG_MAX = 500;
export const DEFAULT_RISK_PCT = 0.25;

export const PENDING_ORDER_CHEAT_SHEET = Object.freeze([
  Object.freeze({ type: 'Sell Limit', where: 'ABOVE the current price', use: 'sell a rally into resistance' }),
  Object.freeze({ type: 'Sell Stop', where: 'BELOW the current price', use: 'sell a break of support' }),
  Object.freeze({ type: 'Buy Limit', where: 'BELOW the current price', use: 'buy a dip into support' }),
  Object.freeze({ type: 'Buy Stop', where: 'ABOVE the current price', use: 'buy a break of resistance' }),
]);

export const CHECKLIST_ITEMS = Object.freeze([
  Object.freeze({ id: 'a', text: 'F9 order window: the order type is explicitly "{side} — Market" (Market Execution) — not a Limit or Stop order.' }),
  Object.freeze({ id: 'b', text: 'Stop Loss and Take Profit are both typed into the SAME order form before sending.' }),
  Object.freeze({ id: 'c', text: 'Reward:risk is at least 1.5 (this ticket: {rr}). Below 1.5 the trade is rejected.' }),
  Object.freeze({ id: 'd', text: 'After sending, the Trade tab row shows the intended type, volume, S/L and T/P. If any differs I close it immediately.' }),
]);

const finite = value => typeof value === 'number' && Number.isFinite(value);
const isSide = value => value === 'BUY' || value === 'SELL';

/** Size = (balance × risk%) ÷ SL distance, in price units. Lots only when the contract size is known. */
export function positionSize({ balance, riskPct, stopDistance, contractSize = null } = {}) {
  if (!finite(balance) || balance <= 0 || !finite(riskPct) || riskPct <= 0 || riskPct > 100 || !finite(stopDistance) || stopDistance <= 0) return null;
  const riskAmount = balance * riskPct / 100;
  const units = riskAmount / stopDistance;
  const lots = finite(contractSize) && contractSize > 0 ? units / contractSize : null;
  return { riskAmount: Number(riskAmount.toFixed(2)), units: Number(units.toFixed(4)), lots: lots === null ? null : Math.floor(lots * 100) / 100 };
}

/**
 * Informational ticket for an ACTIONABLE gated signal. Returns { ok:false, reason } when the signal is
 * blocked or the levels are not usable. Never invents a price.
 */
export function buildReviewTicket({ symbol, gated, balance = null, riskPct = DEFAULT_RISK_PCT, contractSize = null, rules = GATE_RULES } = {}) {
  if (!gated || !gated.actionable || !isSide(gated.verdict)) return { ok: false, reason: gated ? `Signal is ${gated.actionability || 'BLOCKED'}: ${(gated.reasons || []).join(', ') || 'no actionable verdict'}.` : 'No gated signal.' };
  const levels = gated.levels;
  if (!levels || ![levels.entry, levels.stop, levels.target, levels.stopDistance].every(finite) || !finite(levels.rr)) return { ok: false, reason: 'Ticket levels are unavailable.' };
  if (levels.rr < rules.minRewardRisk) return { ok: false, reason: `Reward:risk ${levels.rr.toFixed(2)} is below ${rules.minRewardRisk}. Rejected.` };
  const side = gated.verdict;
  const px = value => formatPrice(value, priceDigits(levels.entry));
  return {
    ok: true,
    label: INFORMATIONAL_LABEL,
    symbol: String(symbol || ''),
    direction: side,
    orderType: side === 'SELL' ? 'Sell — Market' : 'Buy — Market',
    setup: gated.setup || side,
    entry: levels.entry,
    stopLoss: levels.stop,
    takeProfit: levels.target,
    stopDistance: levels.stopDistance,
    rr: levels.rr,
    stopRule: side === 'SELL' ? `Range high ${px(gated.context.swingHigh)} + ${rules.stopAtrBuffer}×ATR (${px(gated.context.atr)})` : `Range low ${px(gated.context.swingLow)} − ${rules.stopAtrBuffer}×ATR (${px(gated.context.atr)})`,
    targetRule: side === 'SELL' ? 'Range low' : 'Range high',
    contextFrame: gated.context.frame,
    riskPct: finite(riskPct) ? riskPct : null,
    balance: finite(balance) ? balance : null,
    size: positionSize({ balance, riskPct, stopDistance: levels.stopDistance, contractSize }),
  };
}

/** The checklist passes only when a–d are all ticked AND the ticket's RR is at least 1.5. */
export function checklistResult(ticket, checked = {}, rules = GATE_RULES) {
  if (!ticket?.ok) return { ok: false, reason: ticket?.reason || 'No ticket.' };
  if (!finite(ticket.rr) || ticket.rr < rules.minRewardRisk) return { ok: false, reason: `Reward:risk below ${rules.minRewardRisk} — rejected.` };
  const missing = CHECKLIST_ITEMS.filter(item => checked[item.id] !== true).map(item => item.id);
  if (missing.length) return { ok: false, reason: `Acknowledge every item first (missing: ${missing.join(', ')}).` };
  return { ok: true, reason: '' };
}

export function checklistText(item, ticket) {
  const side = ticket?.direction === 'SELL' ? 'Sell' : 'Buy';
  return item.text.replace('{side}', side).replace('{rr}', finite(ticket?.rr) ? ticket.rr.toFixed(2) : '—');
}

/* ---------------- day boundaries ---------------- */
export function localDayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Losing trades closed today from raw MT5 `deals_history` rows. A trade is one position: every
 * OUT/INOUT deal of that position is summed (partial closes count once). The bridge's net_profit
 * already includes commission, swap and fee. Loss = net < 0, and the position's last exit was today.
 */
export function losingTradesToday(deals, nowMs) {
  if (!Array.isArray(deals)) return null;
  const today = localDayKey(nowMs);
  const byPosition = new Map();
  for (const d of deals) {
    if (!d || (d.entry_kind !== 'OUT' && d.entry_kind !== 'INOUT')) continue;
    const time = Number(d.time) * 1000;
    if (!Number.isFinite(time) || time <= 0) continue;
    const net = Number.isFinite(Number(d.net_profit)) ? Number(d.net_profit) : Number(d.profit || 0) + Number(d.commission || 0) + Number(d.swap || 0) + Number(d.fee || 0);
    const key = Number(d.position_id) > 0 ? `p${d.position_id}` : `d${d.deal ?? d.deal_id ?? time}`;
    const row = byPosition.get(key) || { net: 0, last: 0 };
    row.net += net; row.last = Math.max(row.last, time);
    byPosition.set(key, row);
  }
  let losses = 0;
  for (const row of byPosition.values()) if (row.net < -1e-9 && localDayKey(row.last) === today) losses++;
  return losses;
}

/**
 * Trading guard. `account` comes from the connected MT5 account when available:
 * { source:'mt5', openPositions:number, deals:[…] }. Without it the trade log is the record
 * (taken and not yet closed = open; outcome 'loss' recorded today = loss).
 */
export function tradingGuard({ account = null, log = [], nowMs }) {
  const today = localDayKey(nowMs);
  const fromAccount = account && account.source === 'mt5' && finite(account.openPositions) && Array.isArray(account.deals);
  const losses = fromAccount ? losingTradesToday(account.deals, nowMs) : log.filter(row => row?.outcome === 'loss' && finite(row.outcomeAt) && localDayKey(row.outcomeAt) === today).length;
  const open = fromAccount ? account.openPositions : log.filter(row => row?.taken === true && !row.outcome).length;
  const breaker = losses >= DAILY_LOSS_LIMIT;
  return {
    source: fromAccount ? 'MT5 account (live read)' : 'Trade log on this device',
    lossesToday: losses,
    openPositions: open,
    breaker,
    oneTradeBlock: open > 0,
    blocked: breaker || open > 0,
    message: breaker ? DAILY_LOSS_MESSAGE : open > 0 ? ONE_TRADE_MESSAGE : '',
  };
}

/* ---------------- trade log ---------------- */
const gateSummary = gated => Object.fromEntries(Object.entries(gated?.gates || {}).map(([key, gate]) => [key, gate.pass ? 'PASS' : 'BLOCK']));
const signature = row => [row.symbol, row.confluenceVerdict, row.verdict, row.actionability, ...(row.reasons || [])].join('|');

/** A log row for a signal (an engine BUY/SELL lean, actionable or blocked). */
export function logEntry({ symbol, model, nowMs }) {
  const gated = model?.gates;
  if (!gated || !isSide(gated.confluenceVerdict)) return null;
  return {
    id: `${symbol}-${model.generatedAt || nowMs}`,
    at: nowMs,
    symbol: String(symbol || ''),
    confluenceVerdict: gated.confluenceVerdict,
    verdict: gated.verdict,
    actionability: gated.actionability,
    reasons: [...(gated.reasons || [])],
    gates: gateSummary(gated),
    score: finite(model.qualityScore) ? model.qualityScore : null,
    taken: false,
    outcome: null,
    outcomeAt: null,
  };
}

/** Append when the signal state for that symbol changed (no row per identical refresh). Newest first. */
export function appendLog(log, entry) {
  const rows = Array.isArray(log) ? log : [];
  if (!entry) return rows;
  const last = rows.find(row => row.symbol === entry.symbol);
  if (last && signature(last) === signature(entry) && !last.taken) return rows;
  return [entry, ...rows].slice(0, TRADE_LOG_MAX);
}

export function markTaken(log, id) {
  return log.map(row => row.id === id ? { ...row, taken: true } : row);
}

export function recordOutcome(log, id, outcome, nowMs) {
  if (!['win', 'loss', 'breakeven'].includes(outcome)) return log;
  return log.map(row => row.id === id && row.taken ? { ...row, outcome, outcomeAt: nowMs } : row);
}

/** Review statistics. Unlocks after REVIEW_AFTER_TRADES taken trades. */
export function logReview(log) {
  const rows = Array.isArray(log) ? log : [];
  const taken = rows.filter(row => row.taken);
  const closed = taken.filter(row => row.outcome);
  const wins = closed.filter(row => row.outcome === 'win').length;
  const losses = closed.filter(row => row.outcome === 'loss').length;
  const blockedBy = {};
  for (const row of rows) for (const [gate, state] of Object.entries(row.gates || {})) if (state === 'BLOCK') blockedBy[gate] = (blockedBy[gate] || 0) + 1;
  const takenBlocked = taken.filter(row => row.actionability !== 'ACTIONABLE').length;
  return {
    unlocked: taken.length >= REVIEW_AFTER_TRADES,
    signals: rows.length,
    actionable: rows.filter(row => row.actionability === 'ACTIONABLE').length,
    taken: taken.length,
    closed: closed.length,
    wins,
    losses,
    breakeven: closed.length - wins - losses,
    takenBlocked,
    blockedBy,
    remaining: Math.max(0, REVIEW_AFTER_TRADES - taken.length),
  };
}

export function parseLog(raw) {
  try {
    const rows = JSON.parse(raw || '[]');
    return Array.isArray(rows) ? rows.filter(row => row && typeof row.id === 'string' && typeof row.symbol === 'string').slice(0, TRADE_LOG_MAX) : [];
  } catch { return []; }
}
