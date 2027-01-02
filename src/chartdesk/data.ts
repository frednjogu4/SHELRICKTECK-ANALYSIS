/*
 * Chart Desk data layer: candle retrieval, validation, cache, de-duplication,
 * request budget, incremental (forming-candle) updates, aggregation, health
 * and stale detection.
 *
 * Sources (never mixed inside one series):
 *   app  — the app's own history path (main.js historyCandles: Deriv public
 *          candles read by this browser on the hosted site, the app server on
 *          the PC). Shares the server's 12 requests / minute budget with the
 *          other modules, so this layer keeps to DESK_APP_BUDGET per minute.
 *   mt5  — the local MT5 bridge's read-only history (broker candles with tick
 *          volume), only when the bridge is connected in this tab.
 *
 * Failures are reported, not cached as data: a failed request is retried no
 * sooner than FAIL_BACKOFF_MS and the chart shows the reason. Nothing is
 * interpolated or filled in.
 */
import type { Bar, SourcePref, TfId } from './types.ts';
import type { DeskInstrument } from './instruments.ts';
import { TF, TF_REFRESH_MS, aggregate, baseCount, bucketEnd, bucketStart, splitForming } from './timeframes.ts';
import { fxWeekOpen } from '../command/sessions.ts';

export const DESK_APP_BUDGET = 8;          /* requests per rolling minute through the app history path */
export const DESK_MT5_BUDGET = 30;
export const APP_CAP = 2000;               /* the app server accepts 50 … 2000 candles per request */
export const MT5_CAP = 300;                /* the bridge returns 50 … 300 candles */
export const FAIL_BACKOFF_MS = 30_000;
export const PAGE_TIERS: readonly number[] = [500, 1000, 2000];
export const MAX_TTL_MS = 5 * 60_000;
export const STALE_PERIODS = 3;

export interface DataDeps {
  app(appSymbol: string, granularity: number, count: number): Promise<unknown>;
  mt5(base: string, tf: string, count: number): Promise<unknown>;
  mt5Ready(): boolean;
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
}

export type SeriesStatus = 'IDLE' | 'LOADING' | 'QUEUED' | 'OK' | 'STALE' | 'INSUFFICIENT' | 'UNAVAILABLE' | 'ERROR';
export type VolumeKind = 'REAL' | 'TICK' | 'NONE';

export interface SeriesView {
  readonly key: string;
  readonly status: SeriesStatus;
  /** Closed candles, then the forming candle (when there is one). */
  readonly bars: readonly Bar[];
  /** The closed candles only (stable identity between ticks, for memoised analysis). */
  readonly closed: readonly Bar[];
  readonly formingIndex: number;
  readonly closedCount: number;
  readonly source: 'app' | 'mt5' | null;
  readonly feed: string;
  readonly fetchedAt: number | null;
  readonly derivation: string | null;
  readonly built: { readonly from: TfId; readonly complete: number; readonly shortened: number; readonly dropped: number } | null;
  readonly rejected: number;
  readonly error: string | null;
  readonly note: string;
  readonly volume: VolumeKind;
  readonly requested: number;
  readonly fromCache: boolean;
  readonly latencyMs: number | null;
  /** Last closed candle end (UTC s) and whether it is older than STALE_PERIODS periods while the market is open. */
  readonly lastCloseEnd: number | null;
  readonly stale: boolean;
  /** A tick shows a new candle has opened but the provider has not sent it yet. */
  readonly awaitingProvider: boolean;
  readonly liveTick: boolean;
}

export interface Quote { readonly price: number | null; readonly at: number; readonly source: string }

interface Entry {
  bars: Bar[];
  feed: string;
  fetchedAt: number;
  count: number;
  expires: number;
  inflight: Promise<void> | null;
  error: string | null;
  errorUntil: number;
  rejected: number;
  volume: VolumeKind;
  version: number;
  latencyMs: number | null;
  queued: boolean;
}

export interface DataStats { requests: number; cacheHits: number; deduped: number; failures: number; queuedNow: number; rejectedRows: number; lastLatencyMs: number | null; avgLatencyMs: number | null; budgetUsed: number; budget: number; mt5Requests: number }

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const msg = (e: unknown) => String((e as Error)?.message || e || 'request failed').replace(/[\u0000-\u001f<>]/g, ' ').slice(0, 160);

/** Validate provider rows. Invalid rows are rejected and counted; duplicates keep the newer row; order is by time. */
export function validateRows(raw: unknown, volumeKind: 'REAL' | 'TICK'): { bars: Bar[]; rejected: number; volume: VolumeKind; feed: string } {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
  const rows = Array.isArray(raw) ? raw : Array.isArray(obj?.candles) ? obj?.candles as unknown[] : [];
  const feed = typeof obj?.source === 'string' ? String(obj.source).slice(0, 80) : '';
  const byT = new Map<number, Bar>();
  let rejected = 0, withVol = 0;
  for (const r of rows) {
    const x = r && typeof r === 'object' ? r as Record<string, unknown> : {};
    const t = Number(x.time ?? x.epoch), o = Number(x.open), h = Number(x.high), l = Number(x.low), c = Number(x.close);
    const vRaw = x.volume ?? x.tick_volume;
    const v = vRaw === undefined || vRaw === null || vRaw === '' ? NaN : Number(vRaw);
    if (![t, o, h, l, c].every(Number.isFinite) || t <= 0 || t !== Math.floor(t) || Math.min(o, h, l, c) <= 0 || h < Math.max(o, c, l) || l > Math.min(o, c, h)) { rejected++; continue; }
    if (v > 0) withVol++;
    byT.set(t, Number.isFinite(v) && v >= 0 ? { t, o, h, l, c, v } : { t, o, h, l, c });
  }
  let bars = [...byT.values()].sort((a, b) => a.t - b.t);
  /* Volume only when the provider really sends it: most candles carry a positive value. Deriv candles carry none (0). */
  const realVol = bars.length > 0 && withVol / bars.length >= 0.9;
  if (!realVol) bars = bars.map(b => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c }));
  return { bars, rejected, volume: realVol ? volumeKind : 'NONE', feed };
}

export function feedLabel(source: 'app' | 'mt5', raw: string): string {
  if (source === 'mt5') return 'Exness MT5 broker candles (local bridge)';
  return /browser/i.test(raw) ? 'Deriv public candles (read by this browser)' : /deriv/i.test(raw) ? 'Deriv public candles (app server)' : (raw || 'App candle history');
}

/** Which source a pane uses, or why none can. */
export function chooseSource(inst: DeskInstrument | null, pref: SourcePref, mt5Ready: boolean): { source: 'app' | 'mt5' | null; reason: string } {
  if (!inst) return { source: null, reason: 'Unknown instrument.' };
  if (pref === 'mt5') return mt5Ready ? { source: 'mt5', reason: '' } : { source: null, reason: 'MT5 bridge is not connected in this tab (needed for broker candles).' };
  if (pref === 'app') return inst.appCandles && inst.appSymbol ? { source: 'app', reason: '' } : { source: null, reason: `The app has no public candle provider for ${inst.id}.` };
  if (inst.appCandles && inst.appSymbol) return { source: 'app', reason: '' };
  if (mt5Ready) return { source: 'mt5', reason: '' };
  return { source: null, reason: `No candle provider for ${inst.id} in this session: the app has no public feed for it and the MT5 bridge is not connected. Nothing is drawn rather than an estimate.` };
}

export function marketOpen(inst: DeskInstrument | null, nowMs: number): boolean {
  if (!inst) return false;
  return inst.group === 'Crypto' || inst.group === 'Synthetics' ? true : fxWeekOpen(nowMs);
}

export class DeskData {
  private readonly cache = new Map<string, Entry>();
  private readonly appStamps: number[] = [];
  private readonly mt5Stamps: number[] = [];
  private readonly waiters: { src: 'app' | 'mt5'; resolve: () => void }[] = [];
  private pump: unknown = null;
  private latencies: number[] = [];
  readonly stats: DataStats = { requests: 0, cacheHits: 0, deduped: 0, failures: 0, queuedNow: 0, rejectedRows: 0, lastLatencyMs: null, avgLatencyMs: null, budgetUsed: 0, budget: DESK_APP_BUDGET, mt5Requests: 0 };
  private disposed = false;
  private readonly deps: DataDeps;
  private readonly onChange: () => void;
  private readonly subs = new Set<() => void>();
  constructor(deps: DataDeps, onChange: () => void = () => {}) { this.deps = deps; this.onChange = onChange; }
  /** Further listeners: one DeskData can serve several screens (Chart Desk, Manual Trading Centre, paper automation) under one request budget. */
  subscribe(fn: () => void): () => void { this.subs.add(fn); return () => { this.subs.delete(fn); }; }
  private changed(): void { if (this.disposed) return; this.onChange(); for (const fn of this.subs) fn(); }

  dispose(): void { this.disposed = true; this.cache.clear(); this.waiters.splice(0).forEach(w => w.resolve()); }

  private budgetFree(src: 'app' | 'mt5', now: number): number {
    const stamps = src === 'app' ? this.appStamps : this.mt5Stamps;
    while (stamps.length && now - (stamps[0] as number) >= 60_000) stamps.shift();
    const cap = src === 'app' ? DESK_APP_BUDGET : DESK_MT5_BUDGET;
    if (src === 'app') this.stats.budgetUsed = stamps.length;
    return stamps.length < cap ? 0 : 60_000 - (now - (stamps[0] as number)) + 50;
  }
  /** Wait for a request slot inside the per-minute budget. */
  private slot(src: 'app' | 'mt5'): Promise<void> {
    const now = this.deps.now();
    if (this.budgetFree(src, now) === 0) { (src === 'app' ? this.appStamps : this.mt5Stamps).push(now); return Promise.resolve(); }
    return new Promise<void>(resolve => { this.waiters.push({ src, resolve }); this.stats.queuedNow = this.waiters.length; this.schedulePump(); });
  }
  private schedulePump(): void {
    if (this.pump !== null || this.disposed) return;
    const now = this.deps.now();
    const wait = Math.max(200, Math.min(...this.waiters.map(w => this.budgetFree(w.src, now) || 200)));
    this.pump = this.deps.setTimeout(() => {
      this.pump = null;
      const t = this.deps.now();
      for (let i = 0; i < this.waiters.length;) {
        const w = this.waiters[i] as { src: 'app' | 'mt5'; resolve: () => void };
        if (this.budgetFree(w.src, t) === 0) { (w.src === 'app' ? this.appStamps : this.mt5Stamps).push(t); this.waiters.splice(i, 1); w.resolve(); }
        else i++;
      }
      this.stats.queuedNow = this.waiters.length;
      if (this.waiters.length) this.schedulePump();
      this.changed();
    }, wait);
  }
  /** Seconds until the next app request slot (0 = free now). */
  nextSlotSec(): number { return Math.ceil(this.budgetFree('app', this.deps.now()) / 1000); }

  private baseOf(source: 'app' | 'mt5', tf: TfId): { base: TfId; rule: 'native' | 'hours' | 'minutes' | 'week' | 'month' } {
    const d = TF[tf];
    if (source === 'app') return d.app !== null ? { base: tf, rule: 'native' } : { base: (d.appFrom as NonNullable<typeof d.appFrom>).base, rule: (d.appFrom as NonNullable<typeof d.appFrom>).rule };
    return d.mt5 !== null ? { base: tf, rule: 'native' } : { base: (d.mt5From as NonNullable<typeof d.mt5From>).base, rule: (d.mt5From as NonNullable<typeof d.mt5From>).rule };
  }

  private ttl(base: TfId, now: number, lastT: number | null): number {
    const sec = TF[base].sec;
    const nextClose = lastT !== null ? bucketEnd(base, bucketStart(base, Math.max(lastT, Math.floor(now / 1000)))) * 1000 : now + sec * 1000;
    /* Expire just after the next candle closes, but never sooner than the
       canonical refresh cadence for this timeframe (and never later than
       MAX_TTL_MS): the browser re-reads at the server's rhythm. */
    const floor = TF_REFRESH_MS[base] ?? 15_000;
    return Math.max(now + floor, Math.min(now + MAX_TTL_MS, nextClose + 8_000));
  }

  /** Ensure the base series is loaded (de-duplicated, budgeted). Resolves when done or failed. */
  private ensure(source: 'app' | 'mt5', inst: DeskInstrument, base: TfId, count: number, force: boolean): Promise<void> {
    const key = `${source}|${inst.id}|${base}`;
    const now = this.deps.now();
    let e = this.cache.get(key);
    if (!e) { e = { bars: [], feed: '', fetchedAt: 0, count: 0, expires: 0, inflight: null, error: null, errorUntil: 0, rejected: 0, volume: 'NONE', version: 0, latencyMs: null, queued: false }; this.cache.set(key, e); }
    const entry = e;
    if (entry.inflight) { this.stats.deduped++; return entry.inflight; }
    const fresh = entry.fetchedAt > 0 && now < entry.expires && entry.count >= count;
    if (fresh && !force) { this.stats.cacheHits++; return Promise.resolve(); }
    if (entry.error && now < entry.errorUntil && !force) return Promise.resolve();
    const want = Math.max(count, entry.count);
    entry.queued = true;
    const run = async () => {
      await this.slot(source);
      entry.queued = false;
      if (this.disposed) return;
      this.changed();
      const t0 = this.deps.now();
      this.stats.requests++;
      if (source === 'mt5') this.stats.mt5Requests++;
      try {
        const raw = source === 'app'
          ? await this.deps.app(inst.appSymbol as string, TF[base].app as number, Math.min(APP_CAP, want))
          : await this.deps.mt5(inst.mt5, TF[base].mt5 as string, Math.min(MT5_CAP, want));
        const okObj = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
        if (okObj && okObj.ok === false) throw new Error(String(okObj.error || okObj.code || 'provider refused the request'));
        const v = validateRows(raw, source === 'mt5' ? 'TICK' : 'REAL');
        this.stats.rejectedRows += v.rejected;
        if (!v.bars.length) throw new Error(v.rejected ? `the provider returned ${v.rejected} invalid candle rows and no valid ones` : 'the provider returned no candles');
        entry.bars = v.bars; entry.rejected = v.rejected; entry.volume = v.volume;
        entry.feed = feedLabel(source, v.feed);
        entry.fetchedAt = this.deps.now(); entry.count = want; entry.error = null; entry.errorUntil = 0; entry.version++;
        entry.expires = this.ttl(base, entry.fetchedAt, (v.bars[v.bars.length - 1] as Bar).t);
      } catch (err) {
        this.stats.failures++;
        entry.error = msg(err); entry.errorUntil = this.deps.now() + FAIL_BACKOFF_MS;
      } finally {
        const ms = this.deps.now() - t0;
        entry.latencyMs = ms; this.stats.lastLatencyMs = ms;
        this.latencies = [...this.latencies.slice(-29), ms];
        this.stats.avgLatencyMs = Math.round(this.latencies.reduce((a, x) => a + x, 0) / this.latencies.length);
        entry.inflight = null;
        if (!this.disposed) this.changed();
      }
    };
    entry.inflight = run();
    return entry.inflight;
  }

  /** Start / refresh loading the candles a pane needs. */
  load(source: 'app' | 'mt5', inst: DeskInstrument, tf: TfId, n: number, force = false): Promise<void> {
    const { base, rule } = this.baseOf(source, tf);
    const cap = source === 'app' ? APP_CAP : MT5_CAP;
    const count = rule === 'native' ? Math.min(cap, Math.max(50, n)) : baseCount(tf, base, n, cap);
    return this.ensure(source, inst, base, count, force);
  }

  /** One budgeted read through the app history path (used by the multi-timeframe matrix). */
  async raw(appSymbol: string, granularity: number, count: number): Promise<unknown> {
    await this.slot('app');
    if (this.disposed) throw new Error('chart desk closed');
    this.stats.requests++;
    const t0 = this.deps.now();
    try { return await this.deps.app(appSymbol, granularity, Math.min(APP_CAP, count)); }
    catch (e) { this.stats.failures++; throw e; }
    finally { const ms = this.deps.now() - t0; this.stats.lastLatencyMs = ms; this.changed(); }
  }

  /** Whether a pane's data should be reloaded now (cache expired, not failing, not in flight). */
  due(source: 'app' | 'mt5', inst: DeskInstrument, tf: TfId, n = 0): boolean {
    const { base, rule } = this.baseOf(source, tf);
    const e = this.cache.get(`${source}|${inst.id}|${base}`);
    const now = this.deps.now();
    if (!e) return true;
    if (e.inflight || e.queued) return false;
    if (e.error) return now >= e.errorUntil;
    /* a smaller read of the same base series (e.g. the daily-change lookup) does not satisfy a chart that needs more */
    const cap = source === 'app' ? APP_CAP : MT5_CAP;
    const need = n <= 0 ? 0 : rule === 'native' ? Math.min(cap, Math.max(50, n)) : baseCount(tf, base, n, cap);
    return now >= e.expires || e.count < need;
  }

  /** Version of the base series behind a pane (changes when new candles arrive). */
  version(source: 'app' | 'mt5', inst: DeskInstrument, tf: TfId): number {
    const { base } = this.baseOf(source, tf);
    return this.cache.get(`${source}|${inst.id}|${base}`)?.version ?? 0;
  }

  private derived = new Map<string, SeriesView>();

  /** The series a pane draws, built from the cache (aggregated when not native). */
  view(source: 'app' | 'mt5' | null, inst: DeskInstrument | null, tf: TfId, n: number, unavailableReason: string, quote: Quote | null): SeriesView {
    const now = this.deps.now();
    const nowSec = Math.floor(now / 1000);
    const blank = (status: SeriesStatus, error: string | null, note: string): SeriesView => ({
      key: `${source}|${inst?.id}|${tf}`, status, bars: [], closed: [], formingIndex: -1, closedCount: 0, source, feed: '', fetchedAt: null, derivation: null, built: null,
      rejected: 0, error, note, volume: 'NONE', requested: n, fromCache: false, latencyMs: null, lastCloseEnd: null, stale: false, awaitingProvider: false, liveTick: false
    });
    if (!inst || !source) return blank('UNAVAILABLE', unavailableReason || 'No candle source.', '');
    const { base, rule } = this.baseOf(source, tf);
    const e = this.cache.get(`${source}|${inst.id}|${base}`);
    if (!e || (!e.bars.length && !e.error)) return blank(e?.queued ? 'QUEUED' : 'LOADING', null, e?.queued ? `Waiting for a request slot (the app history path allows ${DESK_APP_BUDGET} chart requests per minute; next in ${this.nextSlotSec()} s).` : 'Loading provider candles…');
    if (!e.bars.length && e.error) return { ...blank('ERROR', e.error, `Retry after ${Math.max(0, Math.ceil((e.errorUntil - now) / 1000))} s.`), latencyMs: e.latencyMs };
    /* derived series cached per (base version, minute, tf) */
    const dkey = `${source}|${inst.id}|${tf}|${n}|${e.version}|${Math.floor(nowSec / 15)}`;
    let v = this.derived.get(dkey);
    if (!v) {
      let closed: Bar[], forming: Bar | null, derivation: string | null = null, built: SeriesView['built'] = null;
      if (rule === 'native') { const s = splitForming(e.bars, tf, nowSec); closed = s.closed; forming = s.forming; }
      else {
        const s = splitForming(e.bars, base, nowSec);
        const a = aggregate(tf, base, s.closed, s.forming, nowSec, rule);
        closed = a.closed; forming = a.forming; derivation = a.rule;
        built = { from: base, complete: a.complete, shortened: a.shortened, dropped: a.dropped };
      }
      if (closed.length > n) closed = closed.slice(-n);
      const bars = forming ? [...closed, forming] : closed;
      const last = closed[closed.length - 1] ?? null;
      const lastCloseEnd = last ? bucketEnd(tf, bucketStart(tf, last.t)) : null;
      const open = marketOpen(inst, now);
      const stale = open && lastCloseEnd !== null && nowSec - lastCloseEnd > STALE_PERIODS * Math.min(TF[tf].sec, 86400) + 120;
      const minBars = 20;
      const status: SeriesStatus = closed.length < minBars ? 'INSUFFICIENT' : stale ? 'STALE' : 'OK';
      v = {
        key: `${source}|${inst.id}|${tf}`, status, bars, closed, formingIndex: forming ? bars.length - 1 : -1, closedCount: closed.length, source, feed: e.feed,
        fetchedAt: e.fetchedAt, derivation, built, rejected: e.rejected, error: e.error, volume: e.volume, requested: n, fromCache: true, latencyMs: e.latencyMs,
        note: status === 'INSUFFICIENT' ? `Only ${closed.length} closed candles — at least ${minBars} are needed to chart ${tf}.` : status === 'STALE' ? `Last closed candle ended ${Math.round((nowSec - (lastCloseEnd as number)) / 60)} min ago while the market is open: data delayed.` : e.error ? `Refresh failed (${e.error}); showing the candles of ${new Date(e.fetchedAt).toISOString().slice(11, 16)} UTC.` : '',
        lastCloseEnd, stale, awaitingProvider: false, liveTick: false
      };
      if (this.derived.size > 64) this.derived.delete(this.derived.keys().next().value as string);
      this.derived.set(dkey, v);
    }
    return source === 'app' ? withLiveTick(v, tf, quote, e.fetchedAt) : v;
  }
}

/**
 * Incremental update of the forming candle from the page's live tick of the
 * SAME provider (app source only). The tick may extend the forming candle's
 * high / low / close; it never creates a candle. A tick in a newer bucket
 * marks the series "awaiting provider candle" until the next fetch.
 */
export function withLiveTick(v: SeriesView, tf: TfId, quote: Quote | null, fetchedAt: number | null): SeriesView {
  if (!quote || !fin(quote.price) || quote.price <= 0 || !quote.at || !v.bars.length) return v;
  const tq = Math.floor(quote.at / 1000);
  if (fetchedAt && quote.at < fetchedAt - 2000) return v; /* older than the candles themselves */
  const b = bucketStart(tf, tq);
  const lastBar = v.bars[v.bars.length - 1] as Bar;
  if (v.formingIndex >= 0 && lastBar.t === b) {
    const p = quote.price;
    const f: Bar = { ...lastBar, h: Math.max(lastBar.h, p), l: Math.min(lastBar.l, p), c: p };
    return { ...v, bars: [...v.bars.slice(0, -1), f], liveTick: true };
  }
  if (b > lastBar.t) return { ...v, awaitingProvider: true };
  return v;
}
