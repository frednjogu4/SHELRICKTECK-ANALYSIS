/*
 * Watchlist price alerts — pure evaluation. No DOM, no network, no clock.
 *
 * An alert fires on a *change* of its condition, never on its level:
 *   - price / daily-move / day-break alerts fire when the condition goes from
 *     false (observed on this device with fresh data) to true. An alert whose
 *     condition is already true when it is created waits for it to reset.
 *     Stale or missing data leaves the last observation unchanged, so a
 *     reconnect or a repeated poll with the same price fires nothing.
 *   - indicator alerts (RSI, EMA cross, ATR) are read on closed candles: they
 *     fire when the crossing happened between the last two closed candles and
 *     that candle closed after the alert was created. The candle time is the
 *     de-duplication key, so the same crossing is reported once.
 *   - daily alerts (daily move, day high / low break) fire at most once per
 *     UTC trading day and direction.
 * The caller additionally claims each key in shared storage before notifying,
 * so two open tabs report one occurrence once.
 */
import type { ChartBar, EngineTf } from '../command/types.ts';
import { TF_SEC } from '../command/types.ts';
import type { AlertKind, AlertRule, AlertRuntime, AlertTrigger } from './types.ts';
import { BAR_KINDS, THRESHOLD_KINDS } from './types.ts';

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export interface AlertInput {
  /** Fresh live price (≤ 60 s old) or null. */
  readonly price: number | null;
  /** Daily change in % (broker day statistics or the H1 rule), or null. */
  readonly change: number | null;
  /** Today's high / low from closed H1 candles only (the live price excluded), or null. */
  readonly priorHigh: number | null;
  readonly priorLow: number | null;
  /** UTC trading day of the observation, e.g. "2026-12-15". */
  readonly dayKey: string;
  /** Closed candles of the rule's timeframe with indicator values, or null when not loaded. */
  readonly bars: readonly ChartBar[] | null;
  readonly digits: number;
}

export interface AlertResult { readonly runtime: AlertRuntime; readonly fire: AlertTrigger | null }

export function needsTf(kind: AlertKind): boolean { return BAR_KINDS.includes(kind); }
export function needsThreshold(kind: AlertKind): boolean { return THRESHOLD_KINDS.includes(kind); }

/** Validate a draft before it is saved. Returns plain-language errors. */
export function validateAlert(d: { display: string; kind: AlertKind; threshold: number | null; tf: EngineTf | null }, knownDisplay: (s: string) => boolean): string[] {
  const e: string[] = [];
  if (!knownDisplay(d.display)) e.push('Choose an instrument from the list.');
  if (needsThreshold(d.kind)) {
    if (!fin(d.threshold)) e.push('Enter a number for the threshold.');
    else if ((d.kind === 'PRICE_ABOVE' || d.kind === 'PRICE_BELOW') && d.threshold <= 0) e.push('A price level must be above zero.');
    else if (d.kind === 'PCT_CHANGE' && (d.threshold <= 0 || d.threshold > 50)) e.push('A daily move must be between 0 and 50%.');
    else if ((d.kind === 'RSI_ABOVE' || d.kind === 'RSI_BELOW') && (d.threshold <= 0 || d.threshold >= 100)) e.push('An RSI level must be between 0 and 100.');
    else if (d.kind === 'ATR_ABOVE' && (d.threshold <= 0 || d.threshold > 50)) e.push('An ATR level must be between 0 and 50% of price.');
  }
  if (needsTf(d.kind) && !d.tf) e.push('Choose the timeframe of the candles.');
  return e;
}

export function describeAlert(r: Pick<AlertRule, 'display' | 'kind' | 'threshold' | 'tf'>, digits: number): string {
  const t = r.threshold;
  const p = (v: number | null) => (fin(v) ? v.toFixed(digits) : '—');
  switch (r.kind) {
    case 'PRICE_ABOVE': return r.display + ' at or above ' + p(t);
    case 'PRICE_BELOW': return r.display + ' at or below ' + p(t);
    case 'PCT_CHANGE': return r.display + ' moves ±' + (fin(t) ? t : '—') + '% on the day';
    case 'DAY_HIGH_BREAK': return r.display + ' breaks today\'s high';
    case 'DAY_LOW_BREAK': return r.display + ' breaks today\'s low';
    case 'RSI_ABOVE': return r.display + ' RSI 14 (' + r.tf + ') crosses above ' + (fin(t) ? t : '—');
    case 'RSI_BELOW': return r.display + ' RSI 14 (' + r.tf + ') crosses below ' + (fin(t) ? t : '—');
    case 'EMA_CROSS_UP': return r.display + ' EMA 20 crosses above EMA 50 (' + r.tf + ')';
    case 'EMA_CROSS_DOWN': return r.display + ' EMA 20 crosses below EMA 50 (' + r.tf + ')';
    case 'ATR_ABOVE': return r.display + ' ATR 14 (' + r.tf + ') above ' + (fin(t) ? t : '—') + '% of price';
  }
}

/** Value of a bar-based condition on one closed candle, or null when the indicator is not available on it. */
function barCond(kind: AlertKind, b: ChartBar, th: number | null): { ok: boolean; value: number } | null {
  if (kind === 'RSI_ABOVE' || kind === 'RSI_BELOW') {
    if (!fin(b.rsi) || !fin(th)) return null;
    return { ok: kind === 'RSI_ABOVE' ? b.rsi > th : b.rsi < th, value: b.rsi };
  }
  if (kind === 'EMA_CROSS_UP' || kind === 'EMA_CROSS_DOWN') {
    if (!fin(b.ema20) || !fin(b.ema50)) return null;
    return { ok: kind === 'EMA_CROSS_UP' ? b.ema20 > b.ema50 : b.ema20 < b.ema50, value: b.ema20 - b.ema50 };
  }
  if (kind === 'ATR_ABOVE') {
    if (!fin(b.atr) || !fin(th) || !fin(b.c) || b.c <= 0) return null;
    const pct = (b.atr / b.c) * 100;
    return { ok: pct > th, value: pct };
  }
  return null;
}

export function evaluateAlert(rule: AlertRule, input: AlertInput, rt: AlertRuntime, now: number): AlertResult {
  if (!rule.active) return { runtime: { ...rt, status: 'Paused' }, fire: null };
  const th = rule.threshold;
  const d = input.digits;

  if (BAR_KINDS.includes(rule.kind)) {
    const bars = input.bars;
    if (!bars || bars.length < 2 || !rule.tf) return { runtime: { ...rt, status: 'Waiting for ' + (rule.tf ?? '') + ' candles' }, fire: null };
    const b2 = bars[bars.length - 1] as ChartBar, b1 = bars[bars.length - 2] as ChartBar;
    const c2 = barCond(rule.kind, b2, th), c1 = barCond(rule.kind, b1, th);
    if (!c2 || !c1) return { runtime: { ...rt, status: 'Indicator needs more closed candles' }, fire: null };
    const closedAt = b2.t + TF_SEC[rule.tf] * 1000;
    const key = rule.id + ':bar:' + b2.t;
    const status = c2.ok ? 'Condition true on the last closed ' + rule.tf + ' candle' : 'Watching closed ' + rule.tf + ' candles';
    if (!c1.ok && c2.ok && closedAt > rule.createdAt && rt.lastKey !== key) {
      const v = c2.value;
      const what = rule.kind === 'ATR_ABOVE' ? 'ATR ' + v.toFixed(2) + '% of price' : rule.kind.startsWith('RSI') ? 'RSI ' + v.toFixed(1) : 'EMA 20 − EMA 50 = ' + v.toFixed(d + 1);
      return { runtime: { prev: true, lastKey: key, lastFiredAt: now, status }, fire: { at: now, value: v, key, detail: what + ' on the ' + rule.tf + ' candle that closed ' + new Date(closedAt).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' } };
    }
    return { runtime: { ...rt, prev: c2.ok, status }, fire: null };
  }

  let cond: boolean | null = null, value: number | null = null, key = '', detail = '';
  switch (rule.kind) {
    case 'PRICE_ABOVE': case 'PRICE_BELOW':
      if (fin(input.price) && fin(th)) { value = input.price; cond = rule.kind === 'PRICE_ABOVE' ? input.price >= th : input.price <= th; key = rule.id + ':px:' + now; detail = 'Price ' + input.price.toFixed(d) + (rule.kind === 'PRICE_ABOVE' ? ' ≥ ' : ' ≤ ') + th.toFixed(d); }
      break;
    case 'PCT_CHANGE':
      if (fin(input.change) && fin(th)) { value = input.change; cond = Math.abs(input.change) >= th; key = rule.id + ':pct:' + input.dayKey + ':' + (input.change >= 0 ? 'up' : 'down'); detail = 'Daily change ' + (input.change > 0 ? '+' : '') + input.change.toFixed(2) + '% (threshold ±' + th + '%)'; }
      break;
    case 'DAY_HIGH_BREAK':
      if (fin(input.price) && fin(input.priorHigh)) { value = input.price; cond = input.price > input.priorHigh; key = rule.id + ':hi:' + input.dayKey; detail = 'Price ' + input.price.toFixed(d) + ' above today\'s high ' + input.priorHigh.toFixed(d) + ' (closed H1 candles)'; }
      break;
    case 'DAY_LOW_BREAK':
      if (fin(input.price) && fin(input.priorLow)) { value = input.price; cond = input.price < input.priorLow; key = rule.id + ':lo:' + input.dayKey; detail = 'Price ' + input.price.toFixed(d) + ' below today\'s low ' + input.priorLow.toFixed(d) + ' (closed H1 candles)'; }
      break;
    default: break;
  }
  if (cond === null || value === null) return { runtime: { ...rt, status: 'Waiting for fresh data' }, fire: null };
  const status = cond ? 'Condition true' : 'Watching';
  /* Edge: observed false before, true now; daily kinds also never repeat their day key. */
  if (cond && rt.prev === false && rt.lastKey !== key) {
    return { runtime: { prev: true, lastKey: key, lastFiredAt: now, status }, fire: { at: now, value, key, detail } };
  }
  return { runtime: { ...rt, prev: cond, status: rt.prev === null && cond ? 'Already true when first observed: waiting for it to reset' : status }, fire: null };
}

/** Today's high / low from closed H1 candles only (the live price excluded): the level a "break" is measured against. */
export function priorDayRange(h1Bars: readonly ChartBar[] | null, now: number): { high: number | null; low: number | null; dayKey: string } {
  const dayStart = Math.floor(now / 86_400_000) * 86_400_000;
  const dayKey = new Date(dayStart).toISOString().slice(0, 10);
  const today = (h1Bars ?? []).filter(b => b.t >= dayStart && b.t + 3_600_000 <= now);
  if (!today.length) return { high: null, low: null, dayKey };
  return { high: Math.max(...today.map(b => b.h)), low: Math.min(...today.map(b => b.l)), dayKey };
}
