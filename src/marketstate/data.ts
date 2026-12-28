/*
 * Market State candle loader. One request per native timeframe through the
 * app's own candle history path (the same provider and transport as the
 * Strategy Builder matrix, the Chart Desk app path and AI Market Intelligence):
 *   1D, 4H, 1H, 15M, 5M, 1M — six requests; 2H is BUILT from closed 1H candles
 *   (chartdesk/timeframes.aggregate, UTC-aligned 2-hour buckets; a bucket with a
 *   missing hour is dropped unless the gap is a market closure). No timeframe
 *   is ever substituted by another, and nothing is generated when a series is
 *   missing: it is UNAVAILABLE with the provider's reason.
 *
 * Rows are validated by strategy/candles.validateRows (invalid rows are dropped
 * and counted, never repaired) and split into closed candles and the forming
 * one (strategy/candles.splitClosed) at the time the provider answered. Only
 * closed candles reach any calculation; status rules (INSUFFICIENT below the
 * Strategy Builder minimum, STALE after its freshness periods) match
 * strategy/candles.finishSeries.
 *
 * Cache: a series is reused until a newer candle of its timeframe can have
 * closed (at most 30 minutes). Identical requests in flight are shared. A
 * failed refresh keeps the candles received before, marked as such; a failure
 * backs off (60 s after a rate-limit reply, 20 s otherwise).
 */
import { aggregate } from '../chartdesk/timeframes.ts';
import type { Bar } from '../chartdesk/types.ts';
import { countGaps, splitClosed, validateRows, type RawRow } from '../strategy/candles.ts';
import { feedOf } from '../strategy/matrix.ts';
import type { Candle } from '../strategy/types.ts';
import type { MsSeries, MsTf } from './types.ts';
import { MS_TF, MS_TFS } from './types.ts';

interface Entry {
  rows: RawRow[] | null;
  source: string | null;
  at: number;              /* epoch ms of the last successful fetch */
  bucket: number;          /* the timeframe bucket (UTC s) at that fetch */
  error: string | null;
  errorAt: number;
  backoffUntil: number;
  inflight: Promise<void> | null;
  version: number;
  awaitingClose: boolean;  /* fetched just after a close, before the provider showed that candle */
}

export interface LoadStats { requests: number; cacheHits: number; deduped: number; failures: number; lastLatencyMs: number | null }

const MAX_REUSE_MS = 30 * 60_000;
const AWAIT_RETRY_MS = 20_000;
/* How many candle requests one look may have in flight at once. Six at the same instant is a burst: a
   server that meters candle reads per minute sees the whole minute spent before the first answer lands,
   and every series afterwards is refused. Never more than two at a time, in MS_TFS order. */
const MAX_INFLIGHT = 2;
/* A refusal is retried after a minute (rate limit) or twenty seconds (anything else), staggered per
   timeframe: otherwise all six series come back to the server in the same millisecond and are refused
   again together. The offsets are fixed, so the behaviour stays the same from one run to the next. */
const RETRY_STAGGER_MS: Readonly<Record<MsTf, number>> = Object.freeze({ D1: 0, H4: 1_500, H2: 0, H1: 3_000, M15: 4_500, M5: 6_000, M1: 7_500 });
const msg = (e: unknown) => String((e as Error)?.message || e || 'request failed').replace(/[\u0000-\u001f<>]/g, ' ').slice(0, 180);

function unwrap(r: unknown): { rows: RawRow[]; source: string } {
  if (Array.isArray(r)) return { rows: r as RawRow[], source: 'Provider candle history' };
  const o = r as { candles?: unknown; source?: unknown; error?: unknown; detail?: unknown; ok?: unknown } | null;
  /* The service's sentence is shown when it has one ("Too many candle requests in one minute …"); the bare
     code only when it has not. */
  if (o && o.ok === false) throw new Error(String(o.detail || o.error || 'the history service refused the request'));
  if (!o || !Array.isArray(o.candles)) throw new Error('The history service returned no candles.');
  return { rows: o.candles as RawRow[], source: typeof o.source === 'string' && o.source.trim() ? o.source.trim().slice(0, 80) : 'Provider candle history' };
}

export class MsLoader {
  private readonly cache = new Map<string, Entry>();
  readonly stats: LoadStats = { requests: 0, cacheHits: 0, deduped: 0, failures: 0, lastLatencyMs: null };
  private readonly fetchRows: (symbol: string, g: number, n: number) => Promise<unknown>;
  private readonly now: () => number;
  private readonly minBars: () => number;
  private readonly freshness: () => number;
  private disposed = false;
  private readonly built = new Map<string, { v: string; s: MsSeries }>();
  /** Requests actually waiting on the provider (MAX_INFLIGHT at a time). */
  private active = 0;
  private readonly slots: (() => void)[] = [];

  constructor(opts: { candles: (symbol: string, g: number, n: number) => Promise<unknown>; now: () => number; minBars: () => number; freshnessPeriods: () => number }) {
    this.fetchRows = opts.candles; this.now = opts.now; this.minBars = opts.minBars; this.freshness = opts.freshnessPeriods;
  }
  dispose(): void { this.disposed = true; this.cache.clear(); this.built.clear(); this.splits.clear(); this.slots.splice(0).forEach(r => r()); }

  /** Wait for one of the MAX_INFLIGHT request slots. */
  private async slot(): Promise<void> {
    if (this.active < MAX_INFLIGHT) { this.active++; return; }
    await new Promise<void>(r => this.slots.push(r));
  }
  private release(): void { const next = this.slots.shift(); if (next) next(); else this.active = Math.max(0, this.active - 1); }

  private entry(key: string): Entry {
    let e = this.cache.get(key);
    if (!e) { e = { rows: null, source: null, at: 0, bucket: -1, error: null, errorAt: 0, backoffUntil: 0, inflight: null, version: 0, awaitingClose: false }; this.cache.set(key, e); }
    return e;
  }

  /** Whether a native series should be requested now. */
  due(symbol: string, tf: MsTf, force = false): boolean {
    const d = MS_TF[tf];
    if (!d.native) return false;
    const e = this.cache.get(symbol + '|' + tf);
    const now = this.now();
    if (!e) return true;
    if (e.inflight) return false;
    if (now < e.backoffUntil) return false;
    if (force) return true;
    if (e.error && !e.rows) return true;
    if (!e.rows) return true;
    if (e.awaitingClose && now - e.at >= AWAIT_RETRY_MS) return true;
    const bucket = Math.floor(now / 1000 / d.sec) * d.sec;
    return bucket !== e.bucket || now - e.at >= MAX_REUSE_MS;
  }

  /** Request one native series (shared when the same request is in flight). */
  load(symbol: string, tf: MsTf, force = false): Promise<void> {
    const d = MS_TF[tf];
    if (!d.native || this.disposed) return Promise.resolve();
    const e = this.entry(symbol + '|' + tf);
    if (e.inflight) { this.stats.deduped++; return e.inflight; }
    if (!this.due(symbol, tf, force)) { this.stats.cacheHits++; return Promise.resolve(); }
    const t0 = this.now();
    this.stats.requests++;
    const run = (async () => {
      await this.slot();
      try {
        if (this.disposed) return;
        const got = unwrap(await this.fetchRows(symbol, d.sec, d.count));
        if (this.disposed) return;
        const v = validateRows(got.rows, d.native as NonNullable<typeof d.native>);
        if (!v.candles.length) throw new Error(v.problem || (v.rejected ? `the provider returned ${v.rejected} invalid rows and no valid candle` : 'the provider returned no candles'));
        const now = this.now(), nowSec = Math.floor(now / 1000);
        const bucket = Math.floor(nowSec / d.sec) * d.sec;
        const split = splitClosed(v.candles, d.native as NonNullable<typeof d.native>, nowSec);
        const last = split.closed[split.closed.length - 1];
        e.rows = got.rows; e.source = got.source; e.at = now; e.bucket = bucket; e.error = null; e.backoffUntil = 0; e.version++;
        /* the provider has not shown the candle that closed at this bucket start yet: ask again soon */
        e.awaitingClose = !!last && last.t + d.sec < bucket && nowSec - bucket < 180 && tf !== 'D1';
      } catch (err) {
        if (this.disposed) return;
        this.stats.failures++;
        const m = msg(err);
        e.error = m; e.errorAt = this.now();
        e.backoffUntil = this.now() + (/rate.?limit|too many|429/i.test(m) ? 60_000 : 20_000) + (RETRY_STAGGER_MS[tf] ?? 0);
        e.version++;
      } finally {
        this.stats.lastLatencyMs = this.now() - t0;
        e.inflight = null;
        this.release();
      }
    })();
    e.inflight = run;
    return run;
  }

  /** Load every series of a symbol that is due (2H follows 1H). */
  async loadAll(symbol: string, force = false): Promise<void> {
    await Promise.all(MS_TFS.filter(tf => MS_TF[tf].native).map(tf => this.load(symbol, tf, force)));
  }

  inflight(symbol: string): boolean { return MS_TFS.some(tf => !!this.cache.get(symbol + '|' + tf)?.inflight); }
  version(symbol: string): string { return MS_TFS.map(tf => this.cache.get(symbol + '|' + tf)?.version ?? 0).join('.'); }

  /** The series of one timeframe built from the cache (stable object until its candles or the closed set change). */
  series(symbol: string, tf: MsTf): MsSeries {
    const d = MS_TF[tf];
    const baseTf = d.native ? tf : (d.from as MsTf);
    const e = this.cache.get(symbol + '|' + baseTf);
    const nowSec = Math.floor(this.now() / 1000);
    const bucket = Math.floor(nowSec / d.sec) * d.sec;
    const v = `${e?.version ?? -1}|${bucket}|${e?.inflight ? 1 : 0}|${this.minBars()}|${this.freshness()}`;
    const key = symbol + '|' + tf;
    const hit = this.built.get(key);
    if (hit && hit.v === v) return hit.s;
    const s = this.build(key, tf, e ?? null, nowSec);
    this.built.set(key, { v, s });
    return s;
  }

  private readonly splits = new Map<string, { v: number; closed: Candle[]; forming: Candle | null; derived: MsSeries['derived']; rejected: number; gaps: number; problem: string | null }>();

  /**
   * Closed / forming split of the cached rows. The cut is the FETCH time, not
   * the clock: a candle that was still forming when the provider answered is
   * never promoted to "closed" later with its partial OHLC — it stays the
   * forming candle until the next request returns it complete.
   */
  private split(key: string, tf: MsTf, e: Entry) {
    const hit = this.splits.get(key);
    if (hit && hit.v === e.version) return hit;
    const d = MS_TF[tf];
    const baseNative = (d.native ?? MS_TF[d.from as MsTf].native) as NonNullable<typeof d.native>;
    const v = validateRows(e.rows, baseNative);
    const cut = Math.floor(e.at / 1000);
    const sp = splitClosed(v.candles, baseNative, cut);
    let closed: Candle[] = sp.closed, forming: Candle | null = sp.forming, derived: MsSeries['derived'] = null;
    if (!d.native) {
      const a = aggregate(d.desk, MS_TF[d.from as MsTf].desk, sp.closed as Bar[], sp.forming as Bar | null, cut, 'hours');
      closed = a.closed as Candle[]; forming = a.forming as Candle | null;
      derived = { from: d.from as MsTf, rule: a.rule, complete: a.complete, shortened: a.shortened, dropped: a.dropped };
    }
    const out = { v: e.version, closed, forming, derived, rejected: v.rejected, gaps: d.native ? countGaps(closed, baseNative) : gapsOf(closed, d.sec), problem: v.candles.length ? null : v.problem };
    this.splits.set(key, out);
    return out;
  }

  private build(key: string, tf: MsTf, e: Entry | null, nowSec: number): MsSeries {
    const d = MS_TF[tf];
    const blank = (status: MsSeries['status'], reason: string | null): MsSeries => ({ tf, status, closed: [], forming: null, source: e?.source ? sourceLabel(e.source) : null, fetchedAt: e?.at || null, reason, rejected: 0, gaps: 0, lastCloseEnd: null, refreshFailed: null, derived: null });
    if (!e || (!e.rows && !e.error)) return blank('LOADING', e?.inflight ? 'Requesting candles…' : 'Not requested yet.');
    if (!e.rows) return blank('UNAVAILABLE', `${d.from ? `${d.label} is built from ${MS_TF[d.from].label} candles, which are unavailable: ` : ''}${e.error ?? 'no candles'}`);
    const sp = this.split(key, tf, e);
    if (sp.problem) return { ...blank('INVALID', sp.problem), rejected: sp.rejected };
    const minBars = this.minBars(), periods = this.freshness();
    const closed = sp.closed;
    const last = closed[closed.length - 1];
    let status: MsSeries['status'] = 'OK', reason: string | null = null;
    if (!closed.length) { status = 'UNAVAILABLE'; reason = d.native ? 'No closed candles were returned.' : 'No complete 2-hour bucket could be built from the closed 1H candles.'; }
    else if (closed.length < minBars) { status = 'INSUFFICIENT'; reason = `${closed.length} closed ${d.label} candles — at least ${minBars} are required (Strategy Builder minimum).`; }
    else if (nowSec - ((last as Candle).t + d.sec) > periods * d.sec) { status = 'STALE'; reason = `The newest closed ${d.label} candle ended more than ${periods} periods ago (market closed or feed paused).`; }
    return {
      tf, status, closed, forming: sp.forming, source: sourceLabel(e.source ?? '') + (sp.derived ? ' · built from closed 1H' : ''), fetchedAt: e.at, reason,
      rejected: sp.rejected, gaps: sp.gaps, lastCloseEnd: last ? last.t + d.sec : null, refreshFailed: e.error, derived: sp.derived
    };
  }
}

function gapsOf(c: readonly Candle[], sec: number): number { let g = 0; for (let i = 1; i < c.length; i++) if ((c[i] as Candle).t - (c[i - 1] as Candle).t > sec) g++; return g; }

/** Feed and transport of a history reply, e.g. "Deriv public candles · read by this browser". */
export function sourceLabel(source: string): string {
  const transport = /browser/i.test(source) ? 'read by this browser' : /api|server|cloud|deriv-public/i.test(source) ? 'via the app server' : '';
  return [feedOf(source), transport].filter(Boolean).join(' · ');
}
