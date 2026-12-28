/*
 * Paper simulation — calculations. Pure functions, no I/O.
 *
 * Fill model (stated with every result):
 *   BUY fills at reference + (spread / 2 + slippage) pips, exits at reference − (spread / 2 + slippage);
 *   SELL is the mirror image. Commission (USD per lot, round turn) is charged at close.
 *   P/L (quote currency) = direction × (exit − entry) × lots × units per lot;
 *   USD P/L = quote P/L × conversion (1 for USD-quoted markets, 1 / price for USD-based pairs,
 *   otherwise a verified XXXUSD / USDXXX quote; without one the P/L is UNAVAILABLE).
 */
import type { Assumptions, ContractSpec, CostModel, PaperDir, Result, ScenarioInput } from './types.ts';
import { PAPER_ENGINE_VERSION } from './types.ts';

export const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export const sgn = (d: PaperDir): 1 | -1 => (d === 'BUY' ? 1 : -1);
export const LOT_STEP = 0.01;
export const MAX_LOTS = 100;
export const FILL_MODEL = 'BUY fills at the verified price + half the assumed spread + slippage and exits at the price − half spread − slippage (SELL mirrored); commission is charged at close; a gap through the stop fills at the observed price.';

const FX = new Set(['EUR', 'GBP', 'USD', 'JPY', 'CHF', 'AUD', 'CAD', 'NZD']);

/** Contract assumptions for an instrument id (EURUSD, XAUUSD, US500 …). Null = not supported by the simulation. */
export function contractOf(id: string, digits: number): ContractSpec | null {
  const s = String(id || '').toUpperCase();
  const d = Math.max(0, Math.min(8, Math.round(fin(digits) ? digits : 5)));
  if (/^[A-Z]{6}$/.test(s) && FX.has(s.slice(0, 3)) && FX.has(s.slice(3))) {
    const quote = s.slice(3), base = s.slice(0, 3);
    return { units: 100_000, pip: quote === 'JPY' ? 0.01 : 0.0001, base, quote, digits: d, label: `Forex: 1.00 lot = 100,000 ${base}; 1 pip = ${quote === 'JPY' ? '0.01' : '0.0001'}` };
  }
  if (s === 'XAUUSD') return { units: 100, pip: 0.1, base: 'XAU', quote: 'USD', digits: d, label: 'Gold: 1.00 lot = 100 oz; 1 pip = 0.10' };
  if (s === 'XAGUSD') return { units: 5000, pip: 0.01, base: 'XAG', quote: 'USD', digits: d, label: 'Silver: 1.00 lot = 5,000 oz; 1 pip = 0.01' };
  if (['US30', 'NAS100', 'US500', 'SPX500'].includes(s)) return { units: 1, pip: 1, base: s, quote: 'USD', digits: d, label: `${s}: 1.00 lot = USD 1 per index point; 1 pip = 1 point` };
  if (s === 'GER40') return { units: 1, pip: 1, base: s, quote: 'EUR', digits: d, label: 'GER40: 1.00 lot = EUR 1 per index point; 1 pip = 1 point' };
  if (s === 'UK100') return { units: 1, pip: 1, base: s, quote: 'GBP', digits: d, label: 'UK100: 1.00 lot = GBP 1 per index point; 1 pip = 1 point' };
  if (s === 'USOIL' || s === 'UKOIL') return { units: 1000, pip: 0.01, base: s, quote: 'USD', digits: d, label: `${s}: 1.00 lot = 1,000 barrels; 1 pip = 0.01` };
  if (s === 'BTCUSD' || s === 'ETHUSD') return { units: 1, pip: 1, base: s.slice(0, 3), quote: 'USD', digits: d, label: `${s.slice(0, 3)}: 1.00 lot = 1 coin; 1 pip = 1.00` };
  return null;
}

/** USD value of one unit of the quote currency, or null when no verified rate exists. */
export function quoteToUsd(spec: ContractSpec, price: number, rate: (pair: string) => number | null): { factor: number | null; how: string } {
  if (spec.quote === 'USD') return { factor: 1, how: 'Priced in USD (no conversion).' };
  if (spec.base === 'USD' && fin(price) && price > 0) return { factor: 1 / price, how: `${spec.quote} P/L converted at 1 / the ${spec.base}${spec.quote} price.` };
  const direct = rate(spec.quote + 'USD');
  if (fin(direct) && direct > 0) return { factor: direct, how: `${spec.quote} P/L converted at the verified ${spec.quote}USD quote.` };
  const inverse = rate('USD' + spec.quote);
  if (fin(inverse) && inverse > 0) return { factor: 1 / inverse, how: `${spec.quote} P/L converted at 1 / the verified USD${spec.quote} quote.` };
  return { factor: null, how: `No verified ${spec.quote}USD rate: USD P/L is unavailable.` };
}

export function roundTo(price: number, digits: number): number { const f = 10 ** digits; return Math.round(price * f) / f; }
/** Round a price away from the entry so a target or stop never moves closer through rounding. */
export function roundAway(price: number, entry: number, digits: number): number {
  const f = 10 ** digits;
  return price >= entry ? Math.ceil(price * f - 1e-9) / f : Math.floor(price * f + 1e-9) / f;
}

export function entryFill(dir: PaperDir, ref: number, spec: ContractSpec, c: CostModel): number {
  return ref + sgn(dir) * (c.spreadPips / 2 + c.slippagePips) * spec.pip;
}
export function exitFill(dir: PaperDir, ref: number, spec: ContractSpec, c: CostModel): number {
  return ref - sgn(dir) * (c.spreadPips / 2 + c.slippagePips) * spec.pip;
}
/** Gross P/L in quote currency. */
export function grossQuote(dir: PaperDir, entry: number, exit: number, lots: number, spec: ContractSpec): number {
  return sgn(dir) * (exit - entry) * lots * spec.units;
}
export function commissionOf(lots: number, c: CostModel): number { return Math.round(lots * c.commissionPerLot * 100) / 100; }
export function fixedCostsOf(lots: number, c: CostModel): number { return money(commissionOf(lots, c) + (fin(c.otherCosts) && c.otherCosts >= 0 ? c.otherCosts : 0)); }
export const money = (v: number): number => Math.round(v * 100) / 100;

export function validLots(lots: number): boolean {
  return fin(lots) && lots >= LOT_STEP && lots <= MAX_LOTS && Math.abs(Math.round(lots / LOT_STEP) * LOT_STEP - lots) < 1e-9;
}

export function assumptionsOf(spec: ContractSpec, costs: CostModel, conversion: string): Assumptions {
  return { contract: spec, costs, conversion, fillModel: FILL_MODEL, engine: PAPER_ENGINE_VERSION };
}

export interface ScenarioMetrics {
  readonly riskPrice: number;
  readonly rewardPrice: number;
  readonly rr: number | null;
  readonly entryFill: number;
  readonly riskUsd: number | null;
  readonly rewardUsd: number | null;
  readonly costsUsd: number | null;
  readonly distance: number;          /* |entry − reference| */
  readonly distancePct: number;
  readonly targetMovePct: number;     /* (target − entry) / entry */
  readonly stopMovePct: number;
  readonly exposureUsd: number | null;
  readonly exposurePct: number | null;
  readonly riskPct: number | null;
  readonly conversion: string;
  readonly lines: readonly string[];  /* the calculation in plain words */
}

/** Validate a scenario's numbers; errors are plain sentences. */
export function validateScenario(s: ScenarioInput, ref: number | null, spec: ContractSpec | null): string[] {
  const e: string[] = [];
  if (!spec) e.push('This instrument is not supported by the paper simulation (no contract assumptions).');
  if (!fin(ref) || (ref as number) <= 0) e.push('No verified reference price: a scenario needs a live or delayed verified quote.');
  for (const [k, v] of [['Entry', s.entry], ['Stop (invalidation)', s.stop], ['Target', s.target]] as const) if (!fin(v) || v <= 0) e.push(`${k} must be a positive number.`);
  if (!validLots(s.lots)) e.push(`Size must be between ${LOT_STEP} and ${MAX_LOTS} lots in steps of ${LOT_STEP}.`);
  if (!(s.dir === 'BUY' || s.dir === 'SELL')) e.push('Choose a direction.');
  if (!(fin(s.expiryHours) && s.expiryHours >= 1 && s.expiryHours <= 24 * 30)) e.push('Expiry must be between 1 hour and 30 days.');
  if (e.length) return e;
  if (s.dir === 'BUY' && !(s.stop < s.entry && s.entry < s.target)) e.push('For a BUY hypothesis the stop must be below the entry and the target above it.');
  if (s.dir === 'SELL' && !(s.target < s.entry && s.entry < s.stop)) e.push('For a SELL hypothesis the target must be below the entry and the stop above it.');
  const r = ref as number;
  if (Math.abs(s.entry - r) / r > 0.2) e.push(`The entry is ${(Math.abs(s.entry - r) / r * 100).toFixed(1)} % away from the verified price (limit 20 %).`);
  if (s.entryMode === 'MARKET' && Math.abs(s.entry - r) / r > 0.002) e.push('A market scenario enters at the verified price: set the entry to the current reference price, or choose “wait for entry level”.');
  if (spec) {
    const minGap = spec.pip;
    if (Math.abs(s.entry - s.stop) < minGap) e.push('The stop is closer than one pip to the entry.');
    if (Math.abs(s.target - s.entry) < minGap) e.push('The target is closer than one pip to the entry.');
  }
  return e;
}

export function scenarioMetrics(s: ScenarioInput, ref: number, spec: ContractSpec, costs: CostModel, balance: number, rate: (pair: string) => number | null): ScenarioMetrics {
  const fill = s.entryMode === 'MARKET' ? entryFill(s.dir, ref, spec, costs) : entryFill(s.dir, s.entry, spec, costs);
  const conv = quoteToUsd(spec, ref, rate);
  const stopExit = exitFill(s.dir, s.stop, spec, costs);
  const tgtExit = exitFill(s.dir, s.target, spec, costs);
  const comm = fixedCostsOf(s.lots, costs);
  const riskQ = -grossQuote(s.dir, fill, stopExit, s.lots, spec);
  const rewardQ = grossQuote(s.dir, fill, tgtExit, s.lots, spec);
  const f = conv.factor;
  const riskUsd = f === null ? null : money(riskQ * f + comm);
  const rewardUsd = f === null ? null : money(rewardQ * f - comm);
  const spreadSlip = (costs.spreadPips + 2 * costs.slippagePips) * spec.pip * s.lots * spec.units;
  const costsUsd = f === null ? null : money(spreadSlip * f + comm);
  const riskPrice = Math.abs(s.entry - s.stop), rewardPrice = Math.abs(s.target - s.entry);
  const exposureUsd = f === null ? null : money(fill * s.lots * spec.units * f);
  const lines = [
    `Contract assumption: ${spec.label}.`,
    `Costs: spread ${costs.spreadPips} pips, slippage ${costs.slippagePips} pips per fill, commission USD ${costs.commissionPerLot} per lot round turn, other USD ${fin(costs.otherCosts) ? costs.otherCosts : 'not supplied (historical model)'}.`,
    `Simulated entry fill = ${s.entryMode === 'MARKET' ? 'reference' : 'entry level'} ${s.dir === 'BUY' ? '+' : '−'} (spread / 2 + slippage) × pip = ${fill.toFixed(spec.digits + 1)}.`,
    `Risk = |entry fill − stop exit| × ${s.lots} lots × ${spec.units} units${f !== null && f !== 1 ? ' × conversion' : ''} + commission${riskUsd !== null ? ' = USD ' + riskUsd.toFixed(2) : ''}.`,
    `Reward = |target exit − entry fill| × ${s.lots} lots × ${spec.units} units${f !== null && f !== 1 ? ' × conversion' : ''} − commission${rewardUsd !== null ? ' = USD ' + rewardUsd.toFixed(2) : ''}.`,
    `Price movement = |reference − entry| = ${Math.abs(s.entry - ref).toFixed(spec.digits)}.`,
    conv.how
  ];
  return {
    riskPrice, rewardPrice, rr: riskPrice > 0 ? rewardPrice / riskPrice : null, entryFill: fill,
    riskUsd, rewardUsd, costsUsd,
    distance: Math.abs(s.entry - ref), distancePct: (Math.abs(s.entry - ref) / ref) * 100,
    targetMovePct: ((s.target - s.entry) / s.entry) * 100, stopMovePct: ((s.stop - s.entry) / s.entry) * 100,
    exposureUsd, exposurePct: exposureUsd !== null && balance > 0 ? (exposureUsd / balance) * 100 : null,
    riskPct: riskUsd !== null && balance > 0 ? (riskUsd / balance) * 100 : null,
    conversion: conv.how, lines
  };
}

/**
 * Price level at which a position's net simulated P/L equals `usd` (a dollar target or a dollar stop).
 * Costs (exit spread / slippage and commission) are included, and the level is rounded away from
 * the entry so that reaching it really gives at least the target — never a rounding artefact.
 */
export function levelForUsd(dir: PaperDir, fill: number, usd: number, lots: number, spec: ContractSpec, costs: CostModel, factor: number, kind: 'target' | 'stop'): number | null {
  if (!(fin(usd) && usd > 0 && fin(factor) && factor > 0 && validLots(lots))) return null;
  const comm = fixedCostsOf(lots, costs);
  const exitCost = (costs.spreadPips / 2 + costs.slippagePips) * spec.pip;
  const perPrice = lots * spec.units * factor;
  if (kind === 'target') {
    const move = (usd + comm) / perPrice + exitCost;
    return roundAway(fill + sgn(dir) * move, fill, spec.digits);
  }
  const move = Math.max(0, (usd - comm) / perPrice - exitCost);
  if (move <= 0) return null;
  /* a dollar stop is rounded toward the entry: the planned loss never exceeds the amount set */
  const raw = fill - sgn(dir) * move, f = 10 ** spec.digits;
  const lvl = raw >= fill ? Math.floor(raw * f + 1e-9) / f : Math.ceil(raw * f - 1e-9) / f;
  return lvl === roundTo(fill, spec.digits) ? null : lvl;
}

export function ok<T>(value: T): Result<T> { return { ok: true, value }; }
export function fail<T>(...errors: string[]): Result<T> { return { ok: false, errors }; }
