/*
 * Candle data service: validation, closed / forming split, H3 aggregation,
 * freshness and quality. Real candles only — rows that fail validation are
 * dropped and counted, never repaired, and nothing is interpolated.
 */
import type { Candle, Derivation, Series, SeriesStatus, Tf } from './types.ts';
import { TF_SEC } from './types.ts';
import { fnv } from './config.ts';

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export interface RawRow { readonly time?: unknown; readonly epoch?: unknown; readonly open?: unknown; readonly high?: unknown; readonly low?: unknown; readonly close?: unknown; readonly volume?: unknown }

/** Provider rows → validated candles (sorted, unique, aligned). Returns the number of rejected rows. */
export function validateRows(rows: readonly RawRow[] | null | undefined, tf: Tf): { candles: Candle[]; rejected: number; problem: string | null } {
  if (!Array.isArray(rows)) return { candles: [], rejected: 0, problem: 'The provider returned no candle series.' };
  const sec = TF_SEC[tf];
  let rejected = 0;
  const byT = new Map<number, Candle>();
  let conflicting = 0;
  for (const r of rows) {
    const tRaw = Number(r?.time ?? r?.epoch);
    const t = tRaw > 1e12 ? Math.floor(tRaw / 1000) : tRaw;
    const o = Number(r?.open), h = Number(r?.high), l = Number(r?.low), c = Number(r?.close);
    const v = Number(r?.volume);
    const ok = fin(t) && t > 0 && [o, h, l, c].every(x => fin(x) && x > 0) && h >= Math.max(o, c, l) && l <= Math.min(o, c, h);
    /* Daily candles align to 00:00 UTC; intraday to their period. */
    const aligned = ok && t % (tf === 'D1' ? 86400 : sec) === 0;
    if (!ok || !aligned) { rejected++; continue; }
    const candle: Candle = fin(v) && v > 0 ? { t, o, h, l, c, v } : { t, o, h, l, c };
    const prev = byT.get(t);
    if (prev && (prev.o !== o || prev.h !== h || prev.l !== l || prev.c !== c)) conflicting++;
    byT.set(t, candle);
  }
  const candles = [...byT.values()].sort((a, b) => a.t - b.t);
  return { candles, rejected, problem: conflicting ? `${conflicting} timestamps arrived twice with different prices.` : null };
}

/** Closed candles end at or before `nowSec`; the newest unfinished candle is returned apart. */
export function splitClosed(candles: readonly Candle[], tf: Tf, nowSec: number): { closed: Candle[]; forming: Candle | null } {
  const sec = TF_SEC[tf];
  const closed: Candle[] = [];
  let forming: Candle | null = null;
  for (const c of candles) {
    if (c.t + sec <= nowSec) closed.push(c);
    else if (c.t <= nowSec) forming = c;
    /* candles starting in the future are dropped (clock skew), never shown */
  }
  return { closed, forming };
}

/**
 * Hours of the UTC day in which this market recurrently has no H1 candle (a
 * daily break), learnt from the data itself: an hour missing on ≥ 80 % of the
 * fully observed trading days (at least 5). Weekend closures are not daily
 * hours and are never treated as such.
 */
export function recurringClosureHours(h1: readonly Candle[]): number[] {
  if (h1.length < 48) return [];
  const days = new Map<number, Set<number>>();
  for (const c of h1) {
    const d = Math.floor(c.t / 86400);
    const set = days.get(d) ?? new Set<number>();
    set.add(Math.floor((c.t % 86400) / 3600));
    days.set(d, set);
  }
  const keys = [...days.keys()].sort((a, b) => a - b).slice(1, -1); /* first / last day are partial */
  /* trading days: weekdays with most hours present (a short Sunday open / Friday close is excluded) */
  const full = keys.filter(d => { const dow = (d + 4) % 7; return dow >= 1 && dow <= 4 && (days.get(d)?.size ?? 0) >= 18; });
  if (full.length < 5) return [];
  const out: number[] = [];
  for (let hr = 0; hr < 24; hr++) {
    const missing = full.filter(d => !days.get(d)?.has(hr)).length;
    if (missing / full.length >= 0.8) out.push(hr);
  }
  return out.length <= 3 ? out : [];
}

/**
 * Genuine three-hour candles from validated H1 candles. Buckets are aligned to
 * 00:00 / 03:00 / … / 21:00 UTC (the MT5 H3 convention). A bucket becomes an
 * H3 candle only when all of its hours are present — or the missing hour is
 * this market's recurring daily break (counted as session-shortened). Any
 * other gap (weekend open/close, provider gap) drops the bucket: it is never
 * filled in. The bucket containing `nowSec` is the forming candle and is not
 * used for confirmation.
 */
export function aggregateH3(h1Closed: readonly Candle[], h1Forming: Candle | null, nowSec: number): { closed: Candle[]; forming: Candle | null; derivation: Derivation } {
  const closure = new Set(recurringClosureHours(h1Closed));
  const buckets = new Map<number, Candle[]>();
  for (const c of h1Closed) {
    const b = Math.floor(c.t / 10800) * 10800;
    const list = buckets.get(b) ?? [];
    list.push(c);
    buckets.set(b, list);
  }
  const fold = (b: number, list: readonly Candle[]): Candle => {
    const s = list.slice().sort((x, y) => x.t - y.t);
    const vols = s.map(c => c.v).filter(fin);
    const base = { t: b, o: (s[0] as Candle).o, h: Math.max(...s.map(c => c.h)), l: Math.min(...s.map(c => c.l)), c: (s[s.length - 1] as Candle).c };
    return vols.length === s.length && vols.length ? { ...base, v: vols.reduce((a, x) => a + x, 0) } : base;
  };
  const closed: Candle[] = [];
  let complete = 0, shortened = 0, dropped = 0;
  let forming: Candle | null = null;
  for (const [b, list] of [...buckets.entries()].sort((x, y) => x[0] - y[0])) {
    if (b + 10800 > nowSec) {
      /* still forming: fold what has closed plus the forming hour */
      forming = fold(b, h1Forming && Math.floor(h1Forming.t / 10800) * 10800 === b ? [...list, h1Forming] : list);
      continue;
    }
    const hours = new Set(list.map(c => Math.floor((c.t % 86400) / 3600)));
    const startHr = Math.floor((b % 86400) / 3600);
    const missing = [startHr, startHr + 1, startHr + 2].filter(h => !hours.has(h));
    if (!missing.length) { complete++; closed.push(fold(b, list)); }
    else if (missing.every(h => closure.has(h)) && list.length >= 1) { shortened++; closed.push(fold(b, list)); }
    else dropped++;
  }
  if (!forming && h1Forming && Math.floor(h1Forming.t / 10800) * 10800 + 10800 > nowSec) forming = fold(Math.floor(h1Forming.t / 10800) * 10800, [h1Forming]);
  return {
    closed, forming,
    derivation: {
      from: 'H1',
      rule: 'Three consecutive closed H1 candles in a 00/03/06/09/12/15/18/21 UTC bucket; open = first open, close = last close, high/low = extremes. A bucket with a missing hour is dropped unless that hour is the market\'s recurring daily break.',
      complete, sessionShortened: shortened, incompleteDropped: dropped, closureHoursUtc: [...closure].sort((a, b) => a - b)
    }
  };
}

/** Intervals between consecutive closed candles longer than one period (includes market closures). */
export function countGaps(candles: readonly Candle[], tf: Tf): number {
  const sec = tf === 'D1' ? 86400 : TF_SEC[tf];
  let g = 0;
  for (let i = 1; i < candles.length; i++) if ((candles[i] as Candle).t - (candles[i - 1] as Candle).t > sec) g++;
  return g;
}

/** Stale = the newest closed candle ended more than `periods` periods ago. */
export function isStale(lastCloseT: number | null, tf: Tf, nowSec: number, periods: number): boolean {
  if (lastCloseT === null) return true;
  const sec = TF_SEC[tf];
  return nowSec - (lastCloseT + sec) > periods * sec;
}

export function weekend(nowSec: number): boolean {
  const d = new Date(nowSec * 1000);
  const dow = d.getUTCDay(), hr = d.getUTCHours();
  return dow === 6 || (dow === 0 && hr < 22) || (dow === 5 && hr >= 21);
}

export function hashCandles(candles: readonly Candle[]): string {
  let s = '';
  for (const c of candles) s += c.t + ',' + c.o + ',' + c.h + ',' + c.l + ',' + c.c + ';';
  return fnv(s);
}

/** Builds a Series from provider rows. */
export function buildSeries(tf: Tf, rows: readonly RawRow[] | null | undefined, opts: { source: string; fetchedAt: number; nowSec: number; minBars: number; freshnessPeriods: number; sample?: boolean }): Series {
  const v = validateRows(rows, tf);
  const { closed, forming } = splitClosed(v.candles, tf, opts.nowSec);
  return finishSeries(tf, closed, forming, null, v.rejected, v.problem, opts);
}

export function finishSeries(tf: Tf, closed: readonly Candle[], forming: Candle | null, derived: Derivation | null, rejected: number, problem: string | null, opts: { source: string; fetchedAt: number; nowSec: number; minBars: number; freshnessPeriods: number; sample?: boolean }): Series {
  let status: SeriesStatus = 'OK';
  let reason: string | null = null;
  const last = closed.length ? (closed[closed.length - 1] as Candle).t : null;
  if (problem) { status = 'INVALID'; reason = problem + ' The series is not analysed.'; }
  else if (!closed.length) { status = 'UNAVAILABLE'; reason = 'No closed candles were returned.'; }
  else if (closed.length < opts.minBars) { status = 'INSUFFICIENT'; reason = `${closed.length} closed candles — at least ${opts.minBars} are required.`; }
  else if (isStale(last, tf, opts.nowSec, opts.freshnessPeriods)) { status = 'STALE'; reason = 'The newest closed candle is older than ' + opts.freshnessPeriods + ' periods' + (weekend(opts.nowSec) ? ' (the market is closed for the weekend)' : '') + '. Readings are shown as of that candle and confirm nothing new.'; }
  return { tf, candles: closed, forming, source: opts.source, fetchedAt: opts.fetchedAt, status, reason, derived, rejected, sample: !!opts.sample };
}

export function unavailableSeries(tf: Tf, source: string, reason: string, fetchedAt: number, sample = false): Series {
  return { tf, candles: [], forming: null, source, fetchedAt, status: 'UNAVAILABLE', reason, derived: null, rejected: 0, sample };
}
