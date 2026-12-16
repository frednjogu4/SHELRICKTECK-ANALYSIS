/*
 * System health of the Intelligence Centre. Every status is derived from an
 * operation this centre actually performed (or a probe it actually made): a
 * service that has not been exercised reads IDLE / UNKNOWN, never OK.
 */
import type { HealthItem } from './types.ts';
import { ago } from './types.ts';

export interface OpStat { readonly okAt: number | null; readonly errorAt: number | null; readonly error: string; readonly ms: number | null; readonly count: number; readonly failures: number }
export const EMPTY_OP: OpStat = { okAt: null, errorAt: null, error: '', ms: null, count: 0, failures: 0 };
export function recordOp(prev: OpStat, ok: boolean, ms: number | null, error: string, now: number): OpStat {
  return ok ? { ...prev, okAt: now, ms, count: prev.count + 1 } : { ...prev, errorAt: now, error: error.slice(0, 200), ms, count: prev.count + 1, failures: prev.failures + 1 };
}

export interface HealthInput {
  readonly now: number;
  readonly feed: { readonly status: string; readonly lastTickAt: number };
  readonly candles: OpStat & { readonly tfOk: number; readonly tfTotal: number; readonly missing: readonly string[] };
  readonly calendar: OpStat & { readonly fetchedAt: number | null; readonly stale: boolean; readonly demo: boolean };
  readonly news: OpStat & { readonly fetchedAt: number | null; readonly stale: boolean; readonly demo: boolean };
  readonly indicators: { readonly at: number | null; readonly usable: number; readonly total: number };
  readonly mtf: OpStat & { readonly coverage: number | null; readonly quality: string | null };
  readonly reasoning: OpStat & { readonly lastErrors: readonly string[] };
  readonly api: OpStat & { readonly llm: string };
  readonly history: { readonly ok: boolean | null; readonly records: number; readonly error: string | null; readonly tampered: number };
  readonly cache: { readonly entries: number; readonly requests: number; readonly network: number };
  readonly hosted: boolean;
}

const st = (o: OpStat, freshMs: number, now: number): HealthItem['state'] => (!o.count ? 'IDLE' : o.okAt === null ? 'DOWN' : (o.errorAt ?? 0) > o.okAt ? 'DEGRADED' : now - o.okAt > freshMs ? 'DEGRADED' : 'OK');

export function buildIntelHealth(i: HealthInput): HealthItem[] {
  const n = i.now;
  const out: HealthItem[] = [];
  const tickFresh = i.feed.lastTickAt > 0 && n - i.feed.lastTickAt <= 30_000;
  out.push({ id: 'market', label: 'Market data (price stream)', state: i.feed.status === 'live' ? (tickFresh ? 'OK' : 'DEGRADED') : i.feed.status === 'idle' ? 'IDLE' : i.feed.status === 'disabled' ? 'NOT CONFIGURED' : i.feed.status === 'connecting' || i.feed.status === 'reconnecting' || i.feed.status === 'stale' ? 'DEGRADED' : 'DOWN',
    lastOkAt: i.feed.lastTickAt || null, lastError: i.feed.status === 'live' || i.feed.status === 'idle' ? '' : 'Stream state: ' + i.feed.status, freshness: i.feed.lastTickAt ? 'last tick ' + ago(i.feed.lastTickAt, n) : 'no tick received', ms: null,
    missing: 'Index CFDs and oil have no public tick stream', limits: 'Public Deriv ticks; a quote older than the delayed limit is shown as STALE' });
  const c = i.candles;
  out.push({ id: 'candles', label: 'Historical candles', state: !c.count ? 'IDLE' : c.tfTotal && !c.tfOk ? 'DOWN' : c.tfOk < c.tfTotal ? 'DEGRADED' : st(c, 15 * 60_000, n),
    lastOkAt: c.okAt, lastError: c.error, freshness: c.okAt ? 'loaded ' + ago(c.okAt, n) : 'not loaded', ms: c.ms, missing: c.missing.length ? 'Unavailable: ' + c.missing.join(', ') : c.count ? 'None' : '—',
    limits: i.hosted ? 'Read by this browser from the public Deriv feed' : 'App server history (rate-limited); MT5 history has no H3 — H3 is always built from closed H1' });
  for (const [id, label, o] of [['calendar', 'Economic calendar', i.calendar], ['news', 'News feed', i.news]] as const) {
    out.push({ id, label, state: o.demo ? 'DEGRADED' : o.stale && o.okAt ? 'DEGRADED' : st(o, 30 * 60_000, n), lastOkAt: o.okAt, lastError: o.demo ? 'DEMO data — not shown as real' : o.error,
      freshness: o.fetchedAt ? 'provider data ' + ago(o.fetchedAt, n) + (o.stale ? ' (served stale)' : '') : 'not loaded', ms: o.ms, missing: id === 'calendar' ? 'Coverage depends on the provider week' : 'Headlines only from configured sources',
      limits: 'News & Economic Intelligence service (/api/news/intel), 60 requests / min' });
  }
  const ind = i.indicators;
  out.push({ id: 'indicators', label: 'Indicators', state: ind.at === null ? 'IDLE' : ind.usable === 0 ? 'DOWN' : ind.usable < ind.total ? 'DEGRADED' : 'OK', lastOkAt: ind.usable ? ind.at : null, lastError: ind.at !== null && ind.usable < ind.total ? `${ind.total - ind.usable} timeframe(s) not interpreted (stale / unavailable)` : '',
    freshness: ind.at ? 'computed ' + ago(ind.at, n) : 'not computed', ms: null, missing: '—', limits: 'Chart Desk indicator functions on closed candles' });
  out.push({ id: 'mtf', label: 'Multi-timeframe engine', state: st(i.mtf, 15 * 60_000, n), lastOkAt: i.mtf.okAt, lastError: i.mtf.error, freshness: i.mtf.okAt ? 'analysed ' + ago(i.mtf.okAt, n) : 'not run', ms: i.mtf.ms,
    missing: i.mtf.coverage !== null ? 'coverage ' + i.mtf.coverage + '% · quality ' + (i.mtf.quality ?? 'N/A') : '—', limits: 'Strategy Builder engine; strength is evidence, not probability' });
  out.push({ id: 'reasoning', label: 'AI reasoning (inference)', state: st(i.reasoning, 15 * 60_000, n), lastOkAt: i.reasoning.okAt, lastError: i.reasoning.lastErrors.length ? 'Schema validation: ' + i.reasoning.lastErrors.slice(0, 2).join('; ') : i.reasoning.error,
    freshness: i.reasoning.okAt ? 'brief validated ' + ago(i.reasoning.okAt, n) : 'no brief yet', ms: i.reasoning.ms, missing: '—', limits: 'Deterministic rules engine in this browser; ' + i.api.llm + ' — not used by this centre' });
  out.push({ id: 'api', label: 'Backend API', state: st(i.api, 10 * 60_000, n), lastOkAt: i.api.okAt, lastError: i.api.error, freshness: i.api.okAt ? 'answered ' + ago(i.api.okAt, n) : 'not probed', ms: i.api.ms, missing: '—', limits: 'GET /api/health' });
  const h = i.history;
  out.push({ id: 'history', label: 'History store', state: h.ok === null ? 'IDLE' : h.ok ? (h.tampered ? 'DEGRADED' : 'OK') : 'DOWN', lastOkAt: h.ok ? n : null, lastError: h.error ?? (h.tampered ? h.tampered + ' record(s) failed the integrity check and are not shown' : ''),
    freshness: h.records + ' record(s)', ms: null, missing: '—', limits: 'Kept in this browser; not synced between devices' });
  out.push({ id: 'database', label: 'Database', state: 'LOCAL', lastOkAt: null, lastError: '', freshness: '—', ms: null, missing: '—',
    limits: 'This centre writes no server database: history, reports and settings live in browser storage. Server records are untouched.' });
  const k = i.cache;
  out.push({ id: 'cache', label: 'Candle cache', state: k.requests ? 'OK' : 'IDLE', lastOkAt: null, lastError: '', freshness: k.entries + ' cached series', ms: null,
    missing: k.requests ? `${k.requests - k.network} of ${k.requests} timeframe reads served from cache` : '—', limits: 'M15 and above reused until a candle closes (max 180 s)' });
  return out;
}
