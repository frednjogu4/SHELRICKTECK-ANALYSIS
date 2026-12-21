/*
 * Manual Trading Centre — risk calculator and ticket validation (pure).
 *
 * Money at a stop is computed from the broker's own contract facts:
 *   loss per lot = |entry − stop| / tick size × tick value
 * where tick value is the deposit-currency value of one tick for one lot, as
 * MT5 reports it (SymbolInfo.trade_tick_value[_loss]). No fixed pip values.
 * When a fact is missing the result is "unavailable", never a guess.
 *
 * These are previews. The local bridge recomputes risk with order_calc_profit,
 * adds its cost reserves and refuses anything over its hard caps.
 */
import type { AccountFacts, LocalCapability, MarketQuote, OrderType, PendingOrder, Position, RiskSettings, Side, SymbolSpec, Ticket } from './types.ts';

export const RISK_PRESETS: readonly number[] = [0.25, 0.5, 0.75, 1];
export const MIN_NET_RR = 2.0;
export const MAX_QUOTE_AGE_MS = 60_000;
export const MAX_PENDING_EXPIRY_MS = 30 * 86_400_000;
/** The bridge reserves 25 % on top of the broker stop loss for spread/slippage/fees. */
export const BRIDGE_RISK_BUFFER = 1.25;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const positive = (v: unknown): v is number => finite(v) && v > 0;

export function num(text: string | number | null | undefined): number | null {
  if (typeof text === 'number') return Number.isFinite(text) ? text : null;
  if (typeof text !== 'string' || !text.trim()) return null;
  const v = Number(text.trim().replace(',', '.'));
  return Number.isFinite(v) ? v : null;
}

/** Decimal places of a step such as 0.01 → 2, 0.00001 → 5, 1 → 0. */
export function decimalsOf(step: number): number {
  if (!positive(step)) return 0;
  const s = step.toString();
  if (s.includes('e-')) return Number(s.split('e-')[1]) || 0;
  const i = s.indexOf('.');
  return i < 0 ? 0 : s.length - i - 1;
}

export function onGrid(value: number, step: number): boolean {
  if (!positive(step) || !finite(value)) return false;
  const k = value / step;
  return Math.abs(k - Math.round(k)) < 1e-6;
}

/** Floor to the broker volume step (never rounds a size up). */
export function floorToStep(value: number, step: number): number {
  if (!positive(step) || !finite(value)) return 0;
  return Number((Math.floor(value / step + 1e-9) * step).toFixed(decimalsOf(step)));
}

/** Round a price onto the broker tick grid and digits. */
export function roundPrice(price: number, spec: SymbolSpec | null, fallbackDigits = 5): number {
  if (!finite(price)) return price;
  const tick = spec && positive(spec.tickSize) ? spec.tickSize : null;
  const digits = spec && Number.isInteger(spec.digits) ? (spec.digits as number) : fallbackDigits;
  const snapped = tick ? Math.round(price / tick) * tick : price;
  return Number(snapped.toFixed(digits));
}

export function priceOnGrid(price: number, spec: SymbolSpec | null): boolean {
  if (!spec || !positive(spec.tickSize) || !Number.isInteger(spec.digits)) return true;
  return onGrid(price, spec.tickSize) && onGrid(price, 10 ** -(spec.digits as number));
}

/** Deposit-currency money for a price distance on one lot (loss side uses tick_value_loss when supplied). */
export function moneyPerLot(spec: SymbolSpec | null, distance: number, lossSide = true): number | null {
  if (!spec || !positive(spec.tickSize) || !finite(distance)) return null;
  const tv = lossSide && positive(spec.tickValueLoss) ? spec.tickValueLoss : spec.tickValue;
  if (!positive(tv)) return null;
  return (Math.abs(distance) / spec.tickSize) * tv;
}

/** Notional in deposit currency (price × value of one price unit per lot) — margin estimate input. */
export function notionalPerLot(spec: SymbolSpec | null, price: number): number | null {
  if (!spec || !positive(spec.tickSize) || !positive(spec.tickValue) || !positive(price)) return null;
  return price * (spec.tickValue / spec.tickSize);
}

export function orderTypeOf(side: Side, type: Ticket['type']): OrderType {
  if (type === 'MARKET') return 'MARKET';
  return (side + '_' + type) as OrderType;
}

/** Execution reference price: market BUY at ask, SELL at bid; pending at the entered trigger. */
export function referencePrice(ticket: Ticket, quote: MarketQuote): number | null {
  if (ticket.type !== 'MARKET') return num(ticket.entry);
  const p = ticket.side === 'BUY' ? quote.ask : quote.bid;
  return positive(p) ? p : null;
}

export function selectedTp(ticket: Ticket): number | null {
  return num(ticket.tpChoice === 'TP1' ? ticket.tp1 : ticket.tpChoice === 'TP2' ? ticket.tp2 : ticket.tp3);
}

export function effectiveRiskPct(ticket: Ticket): number | null {
  const v = ticket.riskPreset === 'custom' ? num(ticket.customRisk) : ticket.riskPreset;
  return positive(v) ? v : null;
}

export interface RiskInput {
  readonly side: Side;
  readonly entry: number | null;
  readonly sl: number | null;
  readonly tp: number | null;
  readonly lots: number | null;
  readonly riskPct: number | null;
  readonly spec: SymbolSpec | null;
  readonly account: AccountFacts | null;
  readonly capability: LocalCapability | null;
}

export interface RiskResult {
  readonly available: boolean;
  readonly reason: string;
  readonly lossPerLot: number | null;
  readonly riskMoneyTarget: number | null;
  /** Lots that risk the chosen % at the stop (broker step, within broker and bridge limits), or null. */
  readonly recommendedLots: number | null;
  /** Largest size allowed by broker max, the bridge lot cap and the bridge risk cap. */
  readonly maxLots: number | null;
  readonly riskMoney: number | null;
  readonly riskPct: number | null;
  /** The same risk with the bridge's 25 % cost reserve — what the bridge compares with its cap. */
  readonly bufferedRiskPct: number | null;
  readonly rewardMoney: number | null;
  readonly rr: number | null;
  readonly marginEstimate: number | null;
  readonly marginLevelAfter: number | null;
  readonly notes: readonly string[];
}

export function calcRisk(input: RiskInput): RiskResult {
  const { side, entry, sl, tp, lots, spec, account, capability } = input;
  const notes: string[] = [];
  const empty = (reason: string): RiskResult => ({ available: false, reason, lossPerLot: null, riskMoneyTarget: null, recommendedLots: null, maxLots: null,
    riskMoney: null, riskPct: null, bufferedRiskPct: null, rewardMoney: null, rr: null, marginEstimate: null, marginLevelAfter: null, notes });
  if (!spec) return empty('Broker contract specifications are unavailable (connect the PC bridge).');
  if (!positive(spec.tickSize) || !positive(spec.tickValue)) return empty('The broker did not report tick size / tick value for this symbol, so money at risk cannot be computed here. The bridge preview still computes it.');
  if (!positive(entry)) return empty('Enter or wait for a valid entry price.');
  if (!positive(sl)) return empty('Set a stop-loss to size the position.');
  const dir = side === 'BUY' ? 1 : -1;
  if ((entry - sl) * dir <= 0) return empty('The stop-loss is on the wrong side of the entry.');
  const lossPerLot = moneyPerLot(spec, entry - sl, true);
  if (!positive(lossPerLot)) return empty('Money per lot at the stop is unavailable.');
  const equity = account && positive(account.equity) ? account.equity : null;
  const hardRisk = capability ? capability.maxRiskPct : null;
  const capLots = capability ? capability.maxLotsPerOrder : null;
  const vmin = positive(spec.volumeMin) ? spec.volumeMin : null;
  const vmax = positive(spec.volumeMax) ? spec.volumeMax : null;
  const step = positive(spec.volumeStep) ? spec.volumeStep : null;

  let riskPct = input.riskPct;
  if (positive(riskPct) && positive(hardRisk) && riskPct > hardRisk) {
    notes.push(`The chosen ${riskPct}% is above the bridge hard cap of ${hardRisk}%; sizing uses ${hardRisk}%.`);
    riskPct = hardRisk;
  }
  const riskMoneyTarget = equity && positive(riskPct) ? (equity * riskPct) / 100 : null;
  // The bridge compares the stop loss plus a 25 % cost reserve with its cap, so size with the same reserve.
  const rawRecommended = riskMoneyTarget && step ? floorToStep(riskMoneyTarget / (lossPerLot * BRIDGE_RISK_BUFFER), step) : null;
  const capByRisk = equity && positive(hardRisk) && step ? floorToStep(((equity * hardRisk) / 100) / (lossPerLot * BRIDGE_RISK_BUFFER), step) : null;
  const limits = [vmax, capLots, capByRisk].filter(positive);
  const maxLots = limits.length ? Math.min(...limits) : null;
  let recommendedLots: number | null = null;
  if (rawRecommended !== null) {
    if (vmin !== null && rawRecommended < vmin) notes.push(`At this stop distance the broker minimum (${vmin} lots) risks more than the chosen percentage.`);
    else recommendedLots = maxLots !== null ? Math.min(rawRecommended, maxLots) : rawRecommended;
  } else if (!equity) notes.push('Account equity is unavailable, so a recommended size cannot be computed.');
  if (maxLots !== null && vmin !== null && maxLots < vmin) notes.push('No broker-valid size fits within the bridge caps at this stop distance.');

  const size = positive(lots) ? lots : recommendedLots;
  const riskMoney = positive(size) ? lossPerLot * size : null;
  const riskPctAt = riskMoney !== null && equity ? (riskMoney / equity) * 100 : null;
  const bufferedRiskPct = riskPctAt !== null ? riskPctAt * BRIDGE_RISK_BUFFER : null;
  let rewardMoney: number | null = null, rr: number | null = null;
  if (positive(tp) && (tp - entry) * dir > 0 && positive(size)) {
    const perLot = moneyPerLot(spec, tp - entry, false);
    if (positive(perLot)) { rewardMoney = perLot * size; rr = perLot / lossPerLot; }
  }
  const npl = notionalPerLot(spec, entry);
  const lev = account && positive(account.leverage) ? account.leverage : null;
  const marginEstimate = positive(size) && npl !== null && lev ? (npl * size) / lev : null;
  const usedMargin = account && finite(account.margin) ? account.margin : null;
  const marginLevelAfter = marginEstimate !== null && equity && usedMargin !== null && usedMargin + marginEstimate > 0
    ? (equity / (usedMargin + marginEstimate)) * 100 : null;
  return { available: true, reason: '', lossPerLot, riskMoneyTarget, recommendedLots, maxLots, riskMoney, riskPct: riskPctAt, bufferedRiskPct,
    rewardMoney, rr, marginEstimate, marginLevelAfter, notes };
}

/** TP ladder at R multiples of the stop distance (default 2R/3R/4R: every rung meets the bridge's 2.0 minimum). */
export function tpLadder(side: Side, entry: number | null, sl: number | null, spec: SymbolSpec | null, digits: number, multiples: readonly number[] = [2, 3, 4]): (number | null)[] {
  if (!positive(entry) || !positive(sl)) return multiples.map(() => null);
  const dir = side === 'BUY' ? 1 : -1;
  const d = (entry - sl) * dir;
  if (d <= 0) return multiples.map(() => null);
  return multiples.map(m => roundPrice(entry + dir * d * m, spec, digits));
}

/** Distance in points (broker point) and in pips (10 points on 3/5-digit FX, else = points). */
export function distanceFacts(a: number | null, b: number | null, spec: SymbolSpec | null, category: string): { price: number | null; points: number | null; pips: number | null } {
  if (!positive(a) || !positive(b)) return { price: null, points: null, pips: null };
  const price = Math.abs(a - b);
  const point = spec && positive(spec.point) ? spec.point : null;
  const points = point ? Math.round(price / point) : null;
  const digits = spec?.digits ?? null;
  const pips = points === null ? null : category === 'Forex' && (digits === 5 || digits === 3) ? points / 10 : points;
  return { price, points, pips };
}

export interface ValidationContext {
  readonly ticket: Ticket;
  readonly quote: MarketQuote;
  readonly spec: SymbolSpec | null;
  readonly account: AccountFacts | null;
  readonly capability: LocalCapability | null;
  readonly settings: RiskSettings;
  readonly positions: readonly Position[];
  readonly pending: readonly PendingOrder[];
  readonly risk: RiskResult;
  readonly now: number;
  readonly category: string;
}

export interface Validation {
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
  readonly orderType: OrderType;
  readonly entry: number | null;
  readonly lots: number | null;
  readonly sl: number | null;
  readonly tp: number | null;
  readonly expiresAt: number | null;
}

/** Ticket validation against broker rules and the bridge's published limits (preview only). */
export function validateTicket(ctx: ValidationContext): Validation {
  const { ticket, quote, spec, account, capability, settings, risk, now } = ctx;
  const errors: string[] = [];
  const warnings: string[] = [];
  const orderType = orderTypeOf(ticket.side, ticket.type);
  const pendingKind = orderType !== 'MARKET';
  const entry = referencePrice(ticket, quote);
  const lots = num(ticket.lots);
  const sl = num(ticket.sl);
  const tp = selectedTp(ticket);
  const env = account?.environment ?? null;
  let expiresAt: number | null = null;

  if (!capability) errors.push('Manual execution is available only in the PC-local app connected to a verified Exness account (local bridge with local-manual permission).');
  else {
    if (!env || !capability.environments.includes(env)) errors.push('The connected account mode is not enabled for manual execution.');
    const needed = pendingKind ? 'pending' : 'order';
    if (!capability.actions.includes(needed)) errors.push(pendingKind ? 'Pending orders are not enabled by this bridge (update the local bridge to local-manual-v2).' : 'Market orders are not enabled by this bridge.');
  }
  if (account?.emergencyStopped) errors.push('The bridge EMERGENCY STOP is latched; no order can be sent.');
  if (account && account.feeConfigured !== true) errors.push('Round-trip fees are not configured for this account; set the trading cost once in Sniper Entry → Execution → Trading cost. The bridge blocks new entries until it is set.');
  const fresh = positive(quote.bid) && positive(quote.ask) && quote.at > 0 && now - quote.at <= MAX_QUOTE_AGE_MS;
  if (!fresh) errors.push('No fresh broker bid/ask (≤ 60 s) for this symbol.');
  if (!spec || !positive(spec.volumeMin) || !positive(spec.volumeMax) || !positive(spec.volumeStep)) errors.push('Broker volume rules (min / max / step) are unavailable.');

  // Volume
  if (!positive(lots)) errors.push('Enter a lot size.');
  else if (spec && positive(spec.volumeMin) && positive(spec.volumeMax) && positive(spec.volumeStep)) {
    if (lots < spec.volumeMin - 1e-12) errors.push(`Lots are below the broker minimum of ${spec.volumeMin}.`);
    if (lots > spec.volumeMax + 1e-12) errors.push(`Lots exceed the broker maximum of ${spec.volumeMax}.`);
    if (!onGrid(lots, spec.volumeStep)) errors.push(`Lots must be a multiple of the broker step ${spec.volumeStep}.`);
  }
  if (positive(lots) && capability && lots > capability.maxLotsPerOrder + 1e-9) errors.push(`Lots exceed the bridge cap of ${capability.maxLotsPerOrder} per order.`);
  if (positive(lots) && lots > settings.maxLots + 1e-9) warnings.push(`Lots exceed your own ${settings.maxLots}-lot setting (a warning; the bridge cap is ${capability?.maxLotsPerOrder ?? 0.1}).`);

  // Prices
  if (pendingKind && !positive(entry)) errors.push('Enter the pending trigger (entry) price.');
  if (!positive(sl)) errors.push('A stop-loss is required (the bridge refuses entries without SL and TP).');
  if (!positive(tp)) errors.push('A take-profit is required for the selected target.');
  for (const [label, value] of [['Entry', pendingKind ? entry : null], ['Stop-loss', sl], ['Take-profit', tp]] as const) {
    if (positive(value) && !priceOnGrid(value, spec)) errors.push(`${label} ${value} is not on the broker price grid (tick ${spec?.tickSize}).`);
  }
  const dir = ticket.side === 'BUY' ? 1 : -1;
  const point = spec && positive(spec.point) ? spec.point : 0;
  const spread = positive(quote.bid) && positive(quote.ask) ? quote.ask - quote.bid : 0;
  const stops = spec && finite(spec.stopsLevel) ? spec.stopsLevel * point : 0;
  if (positive(entry)) {
    if (positive(sl) && (entry - sl) * dir <= 0) errors.push(ticket.side === 'BUY' ? 'For a BUY the stop-loss must be below the entry.' : 'For a SELL the stop-loss must be above the entry.');
    if (positive(tp) && (tp - entry) * dir <= 0) errors.push(ticket.side === 'BUY' ? 'For a BUY the take-profit must be above the entry.' : 'For a SELL the take-profit must be below the entry.');
    const minDist = Math.max(point, stops) + spread;
    if (positive(sl) && (entry - sl) * dir > 0 && Math.abs(entry - sl) < minDist) errors.push('The stop-loss is closer than the broker stop level plus spread.');
    if (positive(tp) && (tp - entry) * dir > 0 && Math.abs(tp - entry) < minDist) errors.push('The take-profit is closer than the broker stop level plus spread.');
  }
  if (pendingKind && positive(entry) && fresh) {
    const ask = quote.ask as number, bid = quote.bid as number;
    if (orderType === 'BUY_LIMIT' && entry >= ask - stops) errors.push('A BUY LIMIT must be below the current ask (beyond the broker stop level).');
    if (orderType === 'BUY_STOP' && entry <= ask + stops) errors.push('A BUY STOP must be above the current ask (beyond the broker stop level).');
    if (orderType === 'SELL_LIMIT' && entry <= bid + stops) errors.push('A SELL LIMIT must be above the current bid (beyond the broker stop level).');
    if (orderType === 'SELL_STOP' && entry >= bid - stops) errors.push('A SELL STOP must be below the current bid (beyond the broker stop level).');
  }
  if (pendingKind) {
    const mode = spec?.expirationMode ?? null;
    if (ticket.expiry === 'GTC') {
      if (mode !== null && !(mode & 1)) errors.push('The broker does not allow good-till-cancelled orders on this symbol; choose an expiry.');
    } else {
      const at = ticket.expiry === 'TODAY' ? endOfUtcDay(now) : Date.parse(ticket.expiryAt);
      if (!Number.isFinite(at)) errors.push('Choose a valid expiry date and time.');
      else if (at <= now + 60_000) errors.push('The expiry must be at least one minute ahead.');
      else if (at > now + MAX_PENDING_EXPIRY_MS) errors.push('The expiry can be at most 30 days ahead.');
      else expiresAt = Math.floor(at / 1000);
      if (mode !== null && !(mode & 4)) errors.push('The broker does not allow a specified expiry time on this symbol.');
    }
  }

  // Risk, reward, account
  if (risk.available) {
    if (risk.bufferedRiskPct !== null && capability && risk.bufferedRiskPct > capability.maxRiskPct + 1e-9) {
      errors.push(`Estimated risk with the bridge's 25 % cost reserve is ${risk.bufferedRiskPct.toFixed(2)}% of equity — above the bridge cap of ${capability.maxRiskPct}%. Reduce lots or move the stop.`);
    }
    const userRisk = effectiveRiskPct(ticket);
    if (risk.riskPct !== null && userRisk !== null && risk.riskPct > userRisk + 1e-9) warnings.push(`Risk at the stop (${risk.riskPct.toFixed(2)}%) is above your chosen ${userRisk}%.`);
    if (risk.rr !== null && risk.rr < MIN_NET_RR) errors.push(`Reward:risk is ${risk.rr.toFixed(2)}; the bridge requires at least ${MIN_NET_RR.toFixed(1)} after costs.`);
    else if (risk.rr !== null && risk.rr < MIN_NET_RR + 0.3) warnings.push(`Reward:risk ${risk.rr.toFixed(2)} is close to the bridge's ${MIN_NET_RR.toFixed(1)} net minimum; costs may push it below.`);
    if (risk.marginLevelAfter !== null && risk.marginLevelAfter < 200) warnings.push(`Estimated margin level after the order is ${risk.marginLevelAfter.toFixed(0)}%.`);
    if (risk.marginEstimate !== null && account && positive(account.freeMargin) && risk.marginEstimate > account.freeMargin * 0.8) errors.push('Estimated margin is above 80% of free margin (the bridge refuses this).');
  } else if (risk.reason) warnings.push(risk.reason);
  if (account && positive(account.equity) && finite(account.dailyRealized)) {
    const loss = -Math.min(0, account.dailyRealized);
    const pct = (loss / account.equity) * 100;
    if (capability && pct >= capability.maxDailyLossPct - 1e-9) errors.push(`Today's realized loss (${pct.toFixed(2)}%) reached the bridge's ${capability.maxDailyLossPct}% daily limit; new orders are refused until tomorrow (UTC).`);
    else if (pct >= settings.dailyLossPct - 1e-9) warnings.push(`Today's realized loss (${pct.toFixed(2)}%) reached your ${settings.dailyLossPct}% daily warning.`);
  }
  // Realised + unrealised (floating, net of swap/commission as the broker reports it) against the daily stop.
  if (account && capability && positive(account.equity) && finite(account.dailyRealized) && finite(account.floating)) {
    const total = account.dailyRealized + account.floating;
    const pct = (-Math.min(0, total) / account.equity) * 100;
    if (pct >= capability.maxDailyLossPct - 1e-9 && (-Math.min(0, account.dailyRealized) / account.equity) * 100 < capability.maxDailyLossPct - 1e-9) {
      errors.push(`Today's realised + open loss (${pct.toFixed(2)}%) has reached the ${capability.maxDailyLossPct}% daily loss limit; new orders are blocked until it recovers or the day ends (UTC).`);
    }
  }
  const demoCap = capability && env === 'demo' && Number.isInteger(capability.demoMaxOpenPositions) && (capability.demoMaxOpenPositions as number) > 1 ? capability.demoMaxOpenPositions as number : null;
  if (capability && demoCap !== null) {
    if (ctx.pending.length > 0) errors.push('A pending order is open; protected entry allows no new order while it exists. Cancel it first.');
    else if (ctx.positions.length >= demoCap) errors.push(`DEMO position limit reached: ${ctx.positions.length} open (your Sniper setting allows ${demoCap}). Close one first.`);
    else if (spec?.brokerSymbol && ctx.positions.some(p => p.symbol === spec.brokerSymbol)) errors.push(`${spec.brokerSymbol} already has an open position; one position per market.`);
    else if (ctx.positions.some(p => !positive(p.sl))) errors.push('An open position has no stop-loss, so the combined risk cannot be checked; add a stop to it first.');
  } else if (capability && (ctx.positions.length + ctx.pending.length) >= capability.maxOpenPositions) {
    errors.push(`Protected entry allows ${capability.maxOpenPositions} open position or pending order account-wide; close or cancel the existing one first.`);
  }
  return { errors: dedupe(errors), warnings: dedupe(warnings), orderType, entry, lots, sl, tp, expiresAt };
}

function dedupe(list: string[]): string[] { return [...new Set(list)]; }

export function endOfUtcDay(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 23, 59, 0);
}

/** Open risk of a position at its stop, in deposit currency (null when SL or specs are missing). */
export function positionRisk(p: Position, spec: SymbolSpec | null): number | null {
  if (!positive(p.sl) || !positive(p.entry)) return null;
  const dir = p.side === 'BUY' ? 1 : -1;
  const ref = positive(p.current) ? p.current : p.entry;
  const dist = (ref - p.sl) * dir;
  if (dist <= 0) return 0; // stop already at or beyond break-even: no loss to the stop
  const perLot = moneyPerLot(spec, dist, true);
  return perLot === null ? null : perLot * p.volume;
}

/** Validation of an SL/TP change (the bridge only lets a stop tighten, never widen or disappear). */
export function validateModify(p: Position, sl: number | null, tp: number | null, quote: MarketQuote, spec: SymbolSpec | null): string[] {
  const errs: string[] = [];
  if (!positive(sl) || !positive(tp)) errs.push('Both stop-loss and take-profit are required; protection cannot be removed.');
  if (!positive(p.sl)) errs.push('This position has no broker stop-loss to amend from the app; manage it in MT5.');
  const dir = p.side === 'BUY' ? 1 : -1;
  const ref = p.side === 'BUY' ? quote.bid : quote.ask;
  if (positive(sl) && positive(p.sl) && (sl - p.sl) * dir < -1e-12) errs.push('The bridge only allows moving the stop-loss toward profit (tightening); widening it increases risk.');
  if (positive(sl) && positive(ref) && (ref - sl) * dir <= 0) errs.push('The stop-loss must stay on the losing side of the current price.');
  if (positive(tp) && positive(ref) && (tp - ref) * dir <= 0) errs.push('The take-profit must stay on the winning side of the current price.');
  for (const v of [sl, tp]) if (positive(v) && !priceOnGrid(v, spec)) errs.push(`${v} is not on the broker price grid.`);
  return errs;
}

export function validatePartial(p: Position, lots: number | null, spec: SymbolSpec | null): string[] {
  const errs: string[] = [];
  if (!positive(lots)) return ['Enter the lots to close.'];
  if (!spec || !positive(spec.volumeMin) || !positive(spec.volumeStep)) return ['Broker volume rules are unavailable.'];
  if (lots >= p.volume - 1e-12) errs.push('A partial close must be smaller than the position; use Close for the full position.');
  if (lots < spec.volumeMin - 1e-12) errs.push(`Below the broker minimum of ${spec.volumeMin} lots.`);
  if (!onGrid(lots, spec.volumeStep)) errs.push(`Must be a multiple of the broker step ${spec.volumeStep}.`);
  const rest = Number((p.volume - lots).toFixed(8));
  if (rest > 0 && rest < spec.volumeMin - 1e-12) errs.push(`The remaining ${rest} lots would be below the broker minimum.`);
  return errs;
}

export interface RiskMonitor {
  readonly dailyRealized: number | null;
  readonly floating: number | null;
  readonly openRisk: number | null;
  readonly openRiskPct: number | null;
  readonly marginUsePct: number | null;
  readonly exposure: readonly { readonly symbol: string; readonly side: Side; readonly lots: number; readonly notional: number | null }[];
  readonly consecutiveLosses: number | null;
  readonly dailyLossPct: number | null;
  readonly bridgeDailyCapPct: number | null;
  readonly userDailyPct: number;
}

export function riskMonitor(account: AccountFacts | null, positions: readonly Position[], specFor: (symbol: string) => SymbolSpec | null,
  outcomes: readonly number[] | null, capability: LocalCapability | null, settings: RiskSettings): RiskMonitor {
  const equity = account && positive(account.equity) ? account.equity : null;
  let openRisk: number | null = 0;
  const exposure = positions.map(p => {
    const spec = specFor(p.symbol);
    const r = positionRisk(p, spec);
    if (r === null) openRisk = null; else if (openRisk !== null) openRisk += r;
    const npl = notionalPerLot(spec, positive(p.current) ? p.current : p.entry);
    return { symbol: p.symbol, side: p.side, lots: p.volume, notional: npl === null ? null : npl * p.volume };
  });
  let consecutive: number | null = null;
  if (outcomes) { consecutive = 0; for (let i = outcomes.length - 1; i >= 0; i--) { if ((outcomes[i] as number) < 0) consecutive++; else break; } }
  const dailyRealized = account && finite(account.dailyRealized) ? account.dailyRealized : null;
  return {
    dailyRealized, floating: account && finite(account.floating) ? account.floating : null,
    openRisk, openRiskPct: openRisk !== null && equity ? (openRisk / equity) * 100 : null,
    marginUsePct: account && equity && finite(account.margin) ? (account.margin / equity) * 100 : null,
    exposure, consecutiveLosses: consecutive,
    dailyLossPct: dailyRealized !== null && equity ? (-Math.min(0, dailyRealized) / equity) * 100 : null,
    bridgeDailyCapPct: capability ? capability.maxDailyLossPct : null, userDailyPct: settings.dailyLossPct
  };
}
