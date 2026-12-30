/*
 * Timeframes and genuine candle aggregation.
 *
 * Native timeframes are read from the provider as they are. The others are
 * built from CLOSED provider candles of a finer native timeframe, aligned to
 * UTC, by the documented rule below. Nothing is ever filled in: a bucket with
 * a provider gap is dropped and counted, never interpolated. H3 is built from
 * H1 (00/03/…/21 UTC) — never an H4 or H1 candle shown in its place.
 */
import type { Bar, TfId } from './types.ts';
import { recurringClosureHours } from '../strategy/candles.ts';

export interface TfDef {
  readonly id: TfId;
  readonly label: string;
  readonly short: string;
  /** Nominal length in seconds (MN1: 31 days for spacing only; real buckets are calendar months). */
  readonly sec: number;
  /** Native granularity of the app's history path, or null when built. */
  readonly app: number | null;
  /** How the app path builds it when not native. */
  readonly appFrom: { readonly base: TfId; readonly rule: 'hours' | 'week' | 'month' | 'minutes' } | null;
  /** Native MT5 bridge timeframe, or null when built. */
  readonly mt5: string | null;
  readonly mt5From: { readonly base: TfId; readonly rule: 'hours' | 'week' | 'month' | 'minutes' } | null;
}

const def = (id: TfId, label: string, short: string, sec: number, app: number | null, appFrom: TfDef['appFrom'], mt5: string | null, mt5From: TfDef['mt5From']): TfDef => ({ id, label, short, sec, app, appFrom, mt5, mt5From });

export const TF: Readonly<Record<TfId, TfDef>> = {
  M1: def('M1', 'One minute', '1m', 60, 60, null, 'M1', null),
  M3: def('M3', 'Three minutes', '3m', 180, 180, null, null, { base: 'M1', rule: 'minutes' }),
  M5: def('M5', 'Five minutes', '5m', 300, 300, null, 'M5', null),
  M15: def('M15', 'Fifteen minutes', '15m', 900, 900, null, 'M15', null),
  M30: def('M30', 'Thirty minutes', '30m', 1800, 1800, null, 'M30', null),
  H1: def('H1', 'One hour', '1H', 3600, 3600, null, 'H1', null),
  H2: def('H2', 'Two hours', '2H', 7200, null, { base: 'H1', rule: 'hours' }, null, { base: 'H1', rule: 'hours' }),
  H3: def('H3', 'Three hours', '3H', 10800, null, { base: 'H1', rule: 'hours' }, null, { base: 'H1', rule: 'hours' }),
  H4: def('H4', 'Four hours', '4H', 14400, 14400, null, 'H4', null),
  H6: def('H6', 'Six hours', '6H', 21600, null, { base: 'H1', rule: 'hours' }, null, { base: 'H1', rule: 'hours' }),
  H8: def('H8', 'Eight hours', '8H', 28800, null, { base: 'H4', rule: 'hours' }, null, { base: 'H4', rule: 'hours' }),
  H12: def('H12', 'Twelve hours', '12H', 43200, null, { base: 'H4', rule: 'hours' }, null, { base: 'H4', rule: 'hours' }),
  D1: def('D1', 'Daily', '1D', 86400, 86400, null, 'D1', null),
  W1: def('W1', 'Weekly', '1W', 604800, null, { base: 'D1', rule: 'week' }, 'W1', null),
  MN1: def('MN1', 'Monthly', '1M', 2678400, null, { base: 'D1', rule: 'month' }, null, { base: 'D1', rule: 'month' })
};

/** Start (UTC seconds) of the bucket of `tf` that contains `t`. */
export function bucketStart(tf: TfId, t: number): number {
  if (tf === 'W1') { const day = Math.floor(t / 86400); return (day - ((day + 3) % 7)) * 86400; } /* Monday 00:00 UTC (1970-01-01 was a Thursday) */
  if (tf === 'MN1') { const d = new Date(t * 1000); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000; }
  const s = TF[tf].sec;
  return Math.floor(t / s) * s;
}
/** End (exclusive) of the bucket starting at `start`. */
export function bucketEnd(tf: TfId, start: number): number {
  if (tf === 'MN1') { const d = new Date(start * 1000); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000; }
  return start + TF[tf].sec;
}

/** Closed candles vs the forming one; candles that start in the future (clock skew) are dropped, never shown. */
export function splitForming(bars: readonly Bar[], tf: TfId, nowSec: number): { closed: Bar[]; forming: Bar | null } {
  const closed: Bar[] = [];
  let forming: Bar | null = null;
  for (const b of bars) {
    const end = bucketEnd(tf, bucketStart(tf, b.t));
    if (end <= nowSec) closed.push(b);
    else if (b.t <= nowSec) forming = b;
  }
  return { closed, forming };
}

export interface Aggregation {
  readonly closed: Bar[];
  readonly forming: Bar | null;
  readonly complete: number;
  readonly shortened: number;
  readonly dropped: number;
  readonly rule: string;
}

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function fold(start: number, list: readonly Bar[]): Bar {
  const s = list.slice().sort((a, b) => a.t - b.t);
  const first = s[0] as Bar, last = s[s.length - 1] as Bar;
  let h = -Infinity, l = Infinity;
  for (const b of s) { if (b.h > h) h = b.h; if (b.l < l) l = b.l; }
  const base = { t: start, o: first.o, h, l, c: last.c };
  return s.every(b => fin(b.v)) ? { ...base, v: s.reduce((a, b) => a + (b.v as number), 0) } : base;
}

export const AGG_RULES: Readonly<Record<'hours' | 'minutes' | 'week' | 'month', string>> = {
  hours: 'Consecutive closed base candles in a UTC-aligned bucket (e.g. H3 = 00/03/06/…/21 UTC from H1; H8 = 00/08/16 UTC from H4). Open = first open, close = last close, high/low = extremes, volume = sum when every base candle has volume. A bucket with a missing base candle is dropped, unless every missing slot is explained by a market closure: the market\'s recurring daily break (learnt from the data) or a closure of 12 hours or more (weekend / holiday) next to the bucket.',
  minutes: 'Closed one-minute candles in a UTC-aligned bucket. A minute in which the market traded no ticks has no candle, so a bucket is built from the minutes that exist (the broker builds its own minute charts the same way); a bucket with no candle at all does not exist.',
  week: 'All closed daily candles of the UTC week starting Monday 00:00. The current week is the forming candle.',
  month: 'All closed daily candles of the UTC calendar month. The current month is the forming candle.'
};

/**
 * Build `target` candles from closed `base` candles (and the forming base candle).
 * `rule` decides the completeness test (see AGG_RULES).
 */
export function aggregate(target: TfId, base: TfId, baseClosed: readonly Bar[], baseForming: Bar | null, nowSec: number, rule: 'hours' | 'minutes' | 'week' | 'month'): Aggregation {
  const baseSec = TF[base].sec;
  const buckets = new Map<number, Bar[]>();
  for (const b of baseClosed) {
    const k = bucketStart(target, b.t);
    const list = buckets.get(k);
    if (list) list.push(b); else buckets.set(k, [b]);
  }
  const closure = rule === 'hours' && base === 'H1' ? new Set(recurringClosureHours(baseClosed)) : new Set<number>();
  /* closures of 12 h or more between consecutive base candles (weekend, holiday) */
  const longGaps: { from: number; to: number }[] = [];
  for (let i = 1; i < baseClosed.length; i++) {
    const a = baseClosed[i - 1] as Bar, b = baseClosed[i] as Bar;
    if (b.t - (a.t + baseSec) >= 12 * 3600) longGaps.push({ from: a.t + baseSec, to: b.t });
  }
  const inLongGap = (slot: number) => longGaps.some(g => slot >= g.from && slot < g.to);
  const closed: Bar[] = [];
  let forming: Bar | null = null, complete = 0, shortened = 0, dropped = 0;
  const formingKey = baseForming ? bucketStart(target, baseForming.t) : null;
  for (const [k, list] of [...buckets.entries()].sort((x, y) => x[0] - y[0])) {
    const end = bucketEnd(target, k);
    if (end > nowSec) {
      forming = fold(k, formingKey === k && baseForming ? [...list, baseForming] : list);
      continue;
    }
    if (rule === 'week' || rule === 'month' || rule === 'minutes') { complete++; closed.push(fold(k, list)); continue; }
    const have = new Set(list.map(b => b.t));
    const missing: number[] = [];
    for (let s = k; s < end; s += baseSec) if (!have.has(s)) missing.push(s);
    if (!missing.length) { complete++; closed.push(fold(k, list)); continue; }
    const explained = missing.every(s => closure.has(Math.floor((s % 86400) / 3600)) || inLongGap(s) || s >= (baseClosed[baseClosed.length - 1]?.t ?? 0) + baseSec || s < (baseClosed[0]?.t ?? 0));
    /* slots before the first or after the last base candle are outside the history, not closures */
    const outside = missing.some(s => s < (baseClosed[0]?.t ?? 0) || s >= (baseClosed[baseClosed.length - 1]?.t ?? 0) + baseSec);
    if (explained && !outside) { shortened++; closed.push(fold(k, list)); }
    else dropped++;
  }
  if (!forming && baseForming && formingKey !== null && bucketEnd(target, formingKey) > nowSec) forming = fold(formingKey, [baseForming]);
  return { closed, forming, complete, shortened, dropped, rule: AGG_RULES[rule] };
}

/** Number of base candles needed for `n` target candles (capped by the provider's limit). */
export function baseCount(target: TfId, base: TfId, n: number, cap: number): number {
  const ratio = target === 'W1' ? 5.5 : target === 'MN1' ? 23 : TF[target].sec / TF[base].sec;
  return Math.min(cap, Math.max(50, Math.ceil(n * ratio * 1.15) + 2));
}

export function tfLabel(tf: TfId): string { return TF[tf].short; }

/** Refresh cadence by timeframe (ms), mirrored from the canonical server
 * table MD_REFRESH_MS (server/lib/marketdata/timeframes.js). The chart
 * cache expires a series at the earlier of its next candle close and this
 * cadence's floor, so the browser re-reads at the same rhythm the server
 * re-fetching upstream. */
export const TF_REFRESH_MS: Readonly<Record<TfId, number>> = {
  M1: 10_000, M3: 15_000, M5: 15_000, M15: 30_000, M30: 45_000, H1: 90_000, H2: 120_000,
  H3: 180_000, H4: 240_000, H6: 300_000, H8: 300_000, H12: 300_000, D1: 600_000, W1: 600_000, MN1: 600_000
};
