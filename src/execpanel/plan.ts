/*
 * Market-execution panel — pure planning rules (owner request 18 Dec 2026).
 *
 * Every analysis view gets one "Market execution" button. The panel shows the market direction
 * (BUY / SELL / WAIT) from the house decision S1 — the same engine and the same HTF gate the Sniper
 * desk uses (src/sniperdesk/engine.ts buildSignal); no new signal engine — and always fills the
 * stop-loss and take-profit from the analysis for the side the operator picks:
 *
 *   1. side = the house direction        → the signal's own stop and target (TP2, else TP1);
 *   2. the reading has levels, other side → the signal's stop / target DISTANCES mirrored around the
 *                                           current price for the chosen side;
 *   3. no levels (e.g. WAIT)              → an ATR template: stop 1.5 × ATR(M15), target 2R — the same
 *                                           1.5 ATR / 2R the manual ticket uses (store.stopFromAtr / tpLadder);
 *   4. nothing measurable                 → UNAVAILABLE: no levels, no order.
 *
 * Both sides are allowed. Trading against the house direction, or while it says WAIT, needs an extra
 * acknowledgement. The broker / bridge still validate every level and the caps (0.10 lots per order,
 * your risk limit at the stop) on preview and again on confirm. Nothing here sends anything.
 */
import type { DeskSignal, HouseReading } from '../sniperdesk/engine.ts';

export type Side = 'BUY' | 'SELL';
export type Direction = Side | 'WAIT';
export type LevelSource = 'SIGNAL' | 'SIGNAL_MIRRORED' | 'ATR_TEMPLATE' | 'UNAVAILABLE';

export const TEMPLATE_STOP_ATR = 1.5;
export const TEMPLATE_TARGET_R = 2;
/** Default risk used to prefill the lot size while the owner has not set a risk per trade (canonical 0.25%). */
export const PREFILL_RISK_PCT = 0.25;

/**
 * Risk used to prefill the lots: the owner-set risk per trade once it is set (bridge/ownerlimits.py, owner
 * decision 18 Dec 2026), else 0.25 %; never above the bridge-reported cap. The operator may lower the lots.
 */
export function prefillRiskPct(cap: { readonly maxRiskPct: number; readonly riskOwnerSet?: boolean } | null | undefined): number {
  if (!cap || !Number.isFinite(cap.maxRiskPct) || cap.maxRiskPct <= 0) return PREFILL_RISK_PCT;
  return cap.riskOwnerSet === true ? cap.maxRiskPct : Math.min(PREFILL_RISK_PCT, cap.maxRiskPct);
}

export interface LevelInput {
  readonly side: Side;
  readonly signal: DeskSignal | null;
  readonly reading: Pick<HouseReading, 'entry' | 'sl' | 'tp1' | 'tp2'> | null;
  readonly bid: number | null;
  readonly ask: number | null;
  /** ATR of the selected-timeframe analysis (closed candles), if available. */
  readonly atr: number | null;
  readonly tickSize: number | null;
  readonly digits: number | null;
}

export interface LevelPlan {
  readonly sl: number | null;
  readonly tp: number | null;
  readonly source: LevelSource;
  readonly note: string;
}

const pos = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

export function roundPrice(price: number, tickSize: number | null, digits: number | null): number {
  let p = price;
  if (pos(tickSize)) p = Math.round(p / tickSize) * tickSize;
  const d = typeof digits === 'number' && Number.isInteger(digits) && digits >= 0 && digits <= 10 ? digits : 8;
  return Number(p.toFixed(d));
}

/** Round onto the tick grid in one direction: 1 = up, -1 = down (a level never moves past where it was meant to be). */
export function roundPriceDir(price: number, tickSize: number | null, digits: number | null, dir: 1 | -1): number {
  const d = typeof digits === 'number' && Number.isInteger(digits) && digits >= 0 && digits <= 10 ? digits : 8;
  const tick = pos(tickSize) ? tickSize : Math.pow(10, -d);
  const n = price / tick;
  const k = dir > 0 ? Math.ceil(n - 1e-7) : Math.floor(n + 1e-7);
  return Number((k * tick).toFixed(d));
}

/** Stop-loss and take-profit for the chosen side, always from the analysis (see the header).
 *  Both levels round in the trade's direction (up for a BUY, down for a SELL): the stop moves towards the entry and the
 *  target away from it, so rounding never pushes the reward:risk below the designed minimum. */
export function levelsFor(input: LevelInput): LevelPlan {
  const { side, signal, reading, bid, ask, atr, tickSize, digits } = input;
  const ref = side === 'BUY' ? ask : bid;
  const dir = side === 'BUY' ? 1 : -1;
  const r = (v: number) => roundPrice(v, tickSize, digits);
  const rl = (v: number) => roundPriceDir(v, tickSize, digits, dir as 1 | -1);
  if (signal && signal.direction === side && pos(signal.sl) && pos(signal.tp)) {
    return { sl: rl(signal.sl), tp: rl(signal.tp), source: 'SIGNAL', note: 'Stop and target of the ' + side + ' signal (structure stop, minimum-R:R target).' };
  }
  if (!pos(ref)) return { sl: null, tp: null, source: 'UNAVAILABLE', note: 'No live ' + (side === 'BUY' ? 'ask' : 'bid') + ' price; levels cannot be placed.' };
  const tgt = reading ? (pos(reading.tp2) ? reading.tp2 : reading.tp1) : null;
  if (reading && pos(reading.entry) && pos(reading.sl) && pos(tgt)) {
    const stop = Math.abs(reading.entry - reading.sl), target = Math.abs(tgt - reading.entry);
    if (stop > 0 && target > 0) {
      return { sl: rl(ref - dir * stop), tp: rl(ref + dir * target), source: 'SIGNAL_MIRRORED',
        note: 'The signal\'s stop (' + r(stop) + ') and target (' + r(target) + ') distances, placed around the current price for a ' + side + '.' };
    }
  }
  if (pos(atr)) {
    const stop = atr * TEMPLATE_STOP_ATR;
    return { sl: rl(ref - dir * stop), tp: rl(ref + dir * stop * TEMPLATE_TARGET_R), source: 'ATR_TEMPLATE',
      note: 'No signal levels for a ' + side + ': stop ' + TEMPLATE_STOP_ATR + ' × ATR (selected timeframe) = ' + r(stop) + ', target ' + TEMPLATE_TARGET_R + 'R.' };
  }
  return { sl: null, tp: null, source: 'UNAVAILABLE', note: 'The analysis has no stop / target and no ATR for this market; nothing can be filled.' };
}

/** Warning when the chosen side disagrees with the market direction ('' when they agree). */
export function directionWarning(direction: Direction, side: Side): string {
  if (direction === 'WAIT') return 'The analysis says WAIT: there is no confirmed ' + side + ' setup. You would be trading without a signal.';
  if (direction !== side) return 'You are about to ' + side + ' against the ' + direction + ' signal.';
  return '';
}

/** Parse the operator's lot field; null when it is not a positive number. */
export function parseLots(v: string): number | null {
  const n = Number(String(v).trim());
  return Number.isFinite(n) && n > 0 ? n : null;
}
