/*
 * Timeframe Strength Matrix: the Sniper Entry page's seven-timeframe view
 * (D1, H4, H3, H1, M15, M5, M1) of the instrument selected on that page.
 *
 * It applies the Strategy Builder's engine and settings: the same scoring, the
 * same timeframe weights, H3 built from closed H1 candles (never H4 or H1 in its
 * place), and only closed candles confirm. Strength is the share of the
 * weighted evidence that points one way. It is not a probability of profit and
 * not an instruction. Missing data shows N/A, never a guess.
 *
 * Read-only: candles in, an explained table out. Nothing here can place,
 * modify or close an order.
 */
import type { StrategyConfig } from './config.ts';
import { DEFAULT_CONFIG, configVersion, sanitizeConfig } from './config.ts';
import { aggregateH3, buildSeries, finishSeries, splitClosed, unavailableSeries, validateRows, type RawRow } from './candles.ts';
import { analyze } from './engine.ts';
import { cachedFetch, DERIV_REQUEST, type RawCache } from './store.ts';
import { fmt, iso } from './structure.ts';
import type { Analysis, Confirmation, Dir, EvidenceState, OutputClass, OverallClass, Series, SeriesStatus, StrengthClass, Tf, TrendState } from './types.ts';
import { COMPONENT_LABEL, ENGINE_VERSION, STORAGE_KEYS, TFS } from './types.ts';
import type { MaStrategy } from '../command/indicators.ts';

export interface MatrixDeps {
  /** The app's candle history for one instrument ({ source, candles } or rows); rejects when unavailable. */
  candles(symbol: string, granularity: number, count: number): Promise<unknown>;
}

const DIRECT: readonly Exclude<Tf, 'H3'>[] = ['D1', 'H4', 'H1', 'M15', 'M5', 'M1'];
/**
 * Timeframes of M15 and above are reused until one of their candles closes
 * (at most RAW_CACHE_SEC). Until then a new request would return the same
 * closed candles, which are the only ones that confirm anything. This keeps the
 * one-minute cycle inside the app server's history rate limit.
 */
export const MATRIX_CACHE_MIN_G = 900;
const msg = (e: unknown) => String((e as Error)?.message || e || 'request failed').slice(0, 160);

/** Provider name of a history response. The transport (browser or app server) is kept apart from the feed. */
export function feedOf(source: string): string {
  return /deriv/i.test(source) ? 'Deriv public candles' : /mt5|exness/i.test(source) ? 'Exness MT5' : source.slice(0, 60) || 'Provider candle history';
}
function transportOf(source: string): string {
  return /browser/i.test(source) ? 'read by this browser' : source === 'deriv-public' ? 'via the app server' : '';
}

interface Fetched { readonly rows: RawRow[]; readonly source: string }
function unwrap(r: unknown): Fetched {
  if (Array.isArray(r)) return { rows: r as RawRow[], source: 'Provider candle history' };
  const o = r as { candles?: unknown; source?: unknown } | null;
  if (!o || !Array.isArray(o.candles)) throw new Error('The history service returned no candles.');
  return { rows: o.candles as RawRow[], source: typeof o.source === 'string' && o.source.trim() ? o.source.trim().slice(0, 80) : 'Provider candle history' };
}

export interface MatrixLoad {
  readonly series: Record<Tf, Series>;
  /** The provider of the candles (one name when every timeframe agrees). */
  readonly feed: string;
  /** Per timeframe: where its candles came from, or null when it has none. */
  readonly sources: Readonly<Record<Tf, string | null>>;
  readonly note: string | null;
}

export async function loadMatrixSeries(deps: MatrixDeps, symbol: string, cfg: StrategyConfig, nowSec: number, cache: RawCache | null = null): Promise<MatrixLoad> {
  const fetchedAt = nowSec * 1000;
  /* validated before caching: a failed or empty reply is never kept */
  const get = (tf: Exclude<Tf, 'H3'>) => cachedFetch(cache, symbol + '|' + tf, DERIV_REQUEST[tf].g, nowSec, () => deps.candles(symbol, DERIV_REQUEST[tf].g, DERIV_REQUEST[tf].n).then(unwrap), MATRIX_CACHE_MIN_G) as Promise<Fetched>;
  const results = await Promise.all(DIRECT.map(tf => get(tf).then(f => ({ tf, f, err: null as string | null }), (e: unknown) => ({ tf, f: null as Fetched | null, err: msg(e) }))));
  const feeds = [...new Set(results.flatMap(r => (r.f ? [feedOf(r.f.source)] : [])))];
  const feed = feeds.length === 1 ? feeds[0] as string : feeds.length ? feeds.join(' + ') : 'Unavailable';
  const note = feeds.length > 1 ? `The timeframes came from different feeds (${feeds.join(' / ')}). Each row names its own source.` : null;
  const out: Partial<Record<Tf, Series>> = {};
  const sources: Partial<Record<Tf, string | null>> = {};
  for (const r of results) {
    const label = r.f ? [feedOf(r.f.source), transportOf(r.f.source)].filter(Boolean).join(' · ') : null;
    sources[r.tf] = label;
    const opts = { source: label ?? feed, fetchedAt, nowSec, minBars: cfg.minBars, freshnessPeriods: cfg.freshnessPeriods };
    out[r.tf] = r.f ? buildSeries(r.tf, r.f.rows, opts) : unavailableSeries(r.tf, feed, `${symbol} ${r.tf}: ${r.err}`, fetchedAt);
  }
  const h1 = results.find(r => r.tf === 'H1');
  sources.H3 = null;
  if (!h1?.f) out.H3 = unavailableSeries('H3', feed, 'H3 is built from H1 candles, which are unavailable: ' + (h1?.err ?? 'no H1 request'), fetchedAt);
  else {
    const v = validateRows(h1.f.rows, 'H1');
    if (v.problem) out.H3 = unavailableSeries('H3', feed, 'H3 is built from H1 candles, which failed validation: ' + v.problem, fetchedAt);
    else {
      const { closed, forming } = splitClosed(v.candles, 'H1', nowSec);
      const h3 = aggregateH3(closed, forming, nowSec);
      sources.H3 = (sources.H1 ?? feed) + ' · aggregated from closed H1';
      out.H3 = finishSeries('H3', h3.closed, h3.forming, h3.derivation, 0, null, { source: sources.H3, fetchedAt, nowSec, minBars: cfg.minBars, freshnessPeriods: cfg.freshnessPeriods });
    }
  }
  return { series: out as Record<Tf, Series>, feed, sources: sources as Record<Tf, string | null>, note };
}

/** The Strategy Builder's saved settings (same engine, same weights), or the defaults. */
export function matrixConfig(storage: Pick<Storage, 'getItem'> | null): { config: StrategyConfig; note: string | null } {
  let raw: unknown = null;
  try { raw = JSON.parse(storage?.getItem(STORAGE_KEYS.config) || 'null'); } catch { return { config: DEFAULT_CONFIG, note: 'The saved Strategy Builder settings could not be read, so the defaults are used.' }; }
  const saved = raw && typeof raw === 'object' ? (raw as { config?: unknown }).config : undefined;
  if (saved === undefined) return { config: DEFAULT_CONFIG, note: null };
  const s = sanitizeConfig(saved);
  return { config: s.config, note: s.errors.length ? 'Some saved Strategy Builder settings were invalid, so their defaults are used: ' + s.errors.slice(0, 3).join('; ') : null };
}

/* -------------------------------------------------------------- view model */

export interface MatrixComponent { readonly id: string; readonly label: string; readonly weight: number; readonly state: EvidenceState; readonly value: string; readonly explanation: string }
export interface MatrixRow {
  readonly tf: Tf;
  readonly weight: number;
  readonly status: SeriesStatus;
  readonly reason: string | null;
  readonly dir: Dir;
  readonly bull: number | null;
  readonly bear: number | null;
  readonly neutral: number | null;
  readonly strength: number | null;
  readonly strengthClass: StrengthClass | null;
  readonly coverage: number;
  readonly unavailable: number;
  readonly trend: TrendState;
  readonly maStrategy?: MaStrategy | undefined;
  /** The latest labelled swings, oldest first (e.g. "HL · HH · HL · HH"), or null. */
  readonly structure: string | null;
  readonly lastBreak: { readonly text: string; readonly when: string; readonly type: 'BOS' | 'CHOCH'; readonly dir: 'BULLISH' | 'BEARISH'; readonly status: 'CONFIRMED' | 'PROVISIONAL' } | null;
  readonly momentum: EvidenceState;
  readonly confirmation: Confirmation;
  readonly confirmationWhy: string;
  readonly closed: number;
  readonly lastCloseT: number | null;
  readonly ageSec: number | null;
  readonly source: string | null;
  readonly note: string;
  readonly alignment: string;
  readonly components: readonly MatrixComponent[];
}
export interface MatrixView {
  readonly symbol: string;
  readonly at: number;
  readonly feed: string;
  readonly notes: readonly string[];
  readonly configVersion: string;
  readonly engineVersion: string;
  readonly rows: readonly MatrixRow[];
  readonly overall: {
    readonly classification: OverallClass;
    readonly bull: number | null;
    readonly bear: number | null;
    readonly neutral: number | null;
    readonly coverage: number;
    readonly counts: Readonly<Record<'bullish' | 'bearish' | 'neutral' | 'conflicting' | 'insufficient', number>>;
    readonly aligned: number;
    readonly opposed: number;
    readonly htfConflict: string | null;
    readonly confirmation: Confirmation;
    readonly quality: string;
    readonly why: readonly string[];
  };
  readonly posture: { readonly classification: OutputClass; readonly why: readonly string[] };
  readonly hash: string;
}

export function matrixView(a: Analysis, load: Pick<MatrixLoad, 'feed' | 'sources' | 'note'>, cfg: StrategyConfig, configNote: string | null = null): MatrixView {
  const rows = TFS.map((tf): MatrixRow => {
    const t = a.tfs[tf];
    const labelled = t.swings.filter(s => s.label !== null).slice(-4);
    const ev = [...t.events].sort((x, y) => x.t - y.t);
    const last = ev[ev.length - 1];
    const mom = t.components.find(c => c.id === 'momentum');
    return {
      tf, weight: cfg.tfWeights[tf], status: t.status, reason: t.reason, dir: t.dir, bull: t.bull, bear: t.bear, neutral: t.neutral,
      strength: t.strength, strengthClass: t.strengthClass, coverage: t.coverage, unavailable: t.unavailable, trend: t.trend, maStrategy: t.maStrategy,
      structure: labelled.length ? labelled.map(s => s.label).join(' · ') : null,
      lastBreak: last ? { text: `${last.type} ${last.dir === 'BULLISH' ? '▲' : '▼'} ${fmt(last.level)}`, when: iso(last.t), type: last.type, dir: last.dir, status: last.status } : null,
      momentum: mom && mom.evaluated ? mom.state : 'UNAVAILABLE',
      confirmation: t.confirmation, confirmationWhy: t.confirmationWhy,
      closed: t.quality.closed, lastCloseT: t.quality.lastCloseT, ageSec: t.quality.ageSec,
      source: load.sources[tf], note: t.quality.note + (t.derived ? ` H3: ${t.derived.complete} complete, ${t.derived.sessionShortened} shortened by the daily break${t.derived.closureHoursUtc.length ? ' (' + t.derived.closureHoursUtc.map(h => String(h).padStart(2, '0') + ':00').join(', ') + ' UTC)' : ''}, ${t.derived.incompleteDropped} dropped as incomplete.` : ''),
      alignment: t.alignment,
      components: t.components.map(c => ({ id: c.id, label: COMPONENT_LABEL[c.id], weight: c.weight, state: c.evaluated ? c.state : 'UNAVAILABLE', value: c.value, explanation: c.explanation }))
    };
  });
  const o = a.overall;
  const notes = [load.note, configNote].filter((n): n is string => !!n);
  return {
    symbol: a.symbol, at: a.at, feed: load.feed, notes, configVersion: configVersion(cfg), engineVersion: ENGINE_VERSION, rows,
    overall: { classification: o.classification, bull: o.bull, bear: o.bear, neutral: o.neutral, coverage: o.coverage, counts: o.counts, aligned: o.aligned, opposed: o.opposed, htfConflict: o.htfConflict, confirmation: o.confirmation, quality: o.quality, why: o.why },
    posture: { classification: a.output.classification, why: a.output.why },
    hash: a.hash
  };
}

/** Loads and analyses one instrument on all seven timeframes. */
export async function buildMatrix(deps: MatrixDeps, symbol: string, storage: Pick<Storage, 'getItem'> | null, nowSec: number, cache: RawCache | null = null): Promise<MatrixView> {
  const { config, note } = matrixConfig(storage);
  const load = await loadMatrixSeries(deps, symbol, config, nowSec, cache);
  const a = analyze({ series: load.series, config, nowSec, price: null, sample: false, symbol });
  return matrixView(a, load, config, note);
}
