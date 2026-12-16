/*
 * Global overview and measured sentiment.
 *
 * Readings come from the app's shared timeframe analysis (sharedAnalysis in
 * main.js: historyCandles + the server analyzer + buildAnalysis) — the same,
 * de-duplicated reads the Market Command Centre and Scanner use, on its core
 * timeframes (H1, H4, D1). Nothing here is a new analysis engine.
 *
 * Sentiment is MEASURED only from those engine readings:
 *   breadth            — share of instruments (with a usable H4 reading) whose
 *                        H4 direction is bullish / bearish / neutral;
 *   currency strength  — for every FX pair with a usable H4 reading, +1 to the
 *                        base and −1 to the quote when bullish (reverse when
 *                        bearish); the score is the mean over that currency's pairs;
 *   volatility         — share of instruments whose H4 volatility reads high.
 * Positioning (COT / retail), risk-appetite indices and public sentiment
 * indicators have no connected source and read UNAVAILABLE. Headline counts are
 * shown as counts — a percentage is never derived from headlines.
 */
import type { TfAnalysis as CoreReading } from '../scanner/types.ts';
import type { AssetClass, IntelInstrument } from './types.ts';
import { fin } from './types.ts';

export type { CoreReading };
export type CoreTf = 'H1' | 'H4' | 'D1';
export const CORE_TFS: readonly CoreTf[] = ['D1', 'H4', 'H1'];

export interface CoreCell { readonly reading: CoreReading | null; readonly error: string; readonly at: number; readonly pending: boolean }
export type CoreMap = Readonly<Record<string, Partial<Record<CoreTf, CoreCell>>>>;

export const coreUsable = (c: CoreCell | undefined): c is CoreCell & { reading: CoreReading } => !!c && !!c.reading && c.reading.status === 'AVAILABLE';
export const coreDir = (c: CoreCell | undefined): 'BULLISH' | 'BEARISH' | 'NEUTRAL' | null => (coreUsable(c) ? c.reading.direction ?? 'NEUTRAL' : null);
export function coreVol(c: CoreCell | undefined): string | null {
  if (!coreUsable(c)) return null;
  const v = c.reading.volatility;
  return v && typeof v.label === 'string' && v.label !== 'UNAVAILABLE' ? v.label : null;
}
export const highVol = (label: string | null): boolean => !!label && /high|elevated|expan/i.test(label);

export interface Share { readonly bull: number | null; readonly bear: number | null; readonly neutral: number | null; readonly n: number; readonly of: number }
export function breadth(universe: readonly IntelInstrument[], core: CoreMap, tf: CoreTf, cls?: AssetClass): Share {
  const list = universe.filter(i => i.symbol && (!cls || i.cls === cls));
  const dirs = list.map(i => coreDir(core[i.symbol as string]?.[tf])).filter((d): d is 'BULLISH' | 'BEARISH' | 'NEUTRAL' => d !== null);
  const n = dirs.length;
  if (!n) return { bull: null, bear: null, neutral: null, n: 0, of: list.length };
  const pct = (d: string) => Math.round((100 * dirs.filter(x => x === d).length) / n);
  const bull = pct('BULLISH'), bear = pct('BEARISH');
  return { bull, bear, neutral: 100 - bull - bear, n, of: list.length };
}

export interface CurrencyScore { readonly ccy: string; readonly score: number; readonly pairs: number }
export function currencyStrength(universe: readonly IntelInstrument[], core: CoreMap, tf: CoreTf = 'H4'): CurrencyScore[] {
  const acc = new Map<string, { s: number; n: number }>();
  for (const i of universe) {
    if (i.cls !== 'Forex' || !i.symbol || i.currencies.length !== 2) continue;
    const d = coreDir(core[i.symbol]?.[tf]);
    if (d === null) continue;
    const v = d === 'BULLISH' ? 1 : d === 'BEARISH' ? -1 : 0;
    const [b, q] = i.currencies as [string, string];
    for (const [c, x] of [[b, v], [q, -v]] as const) { const e = acc.get(c) ?? { s: 0, n: 0 }; e.s += x; e.n += 1; acc.set(c, e); }
  }
  return [...acc.entries()].map(([ccy, e]) => ({ ccy, score: e.n ? e.s / e.n : 0, pairs: e.n })).sort((a, b) => b.score - a.score);
}

export function volatilityShare(universe: readonly IntelInstrument[], core: CoreMap, tf: CoreTf = 'H4'): { high: number | null; n: number } {
  const labels = universe.filter(i => i.symbol).map(i => coreVol(core[i.symbol as string]?.[tf])).filter((l): l is string => l !== null);
  return labels.length ? { high: Math.round((100 * labels.filter(highVol).length) / labels.length), n: labels.length } : { high: null, n: 0 };
}

/** Oldest and newest reading time of a set of cells, for stale / fresh mixing warnings. */
export function readingSpan(cells: readonly (CoreCell | undefined)[]): { oldest: number | null; newest: number | null } {
  const ts = cells.map(c => (coreUsable(c) && fin(c.reading.analysedAt) ? c.reading.analysedAt : null)).filter((t): t is number => t !== null);
  return ts.length ? { oldest: Math.min(...ts), newest: Math.max(...ts) } : { oldest: null, newest: null };
}

export const SENTIMENT_UNAVAILABLE: readonly { id: string; label: string; why: string }[] = [
  { id: 'positioning', label: 'Positioning (COT / retail)', why: 'No positioning data source (CFTC COT, broker retail ratios) is connected to this app.' },
  { id: 'risk', label: 'Risk-on / risk-off index', why: 'No measured risk-appetite index (e.g. VIX, credit spreads) is connected. Cross-asset breadth below is shown instead, without a risk label.' },
  { id: 'public', label: 'Public sentiment indicators', why: 'No public sentiment survey or index feed is connected.' }
];

export type QuoteState = 'LIVE' | 'DELAYED' | 'STALE' | 'NO DATA';
export function quoteState(at: number, now: number, liveSec: number, delayedSec: number): QuoteState {
  if (!at) return 'NO DATA';
  const age = (now - at) / 1000;
  return age <= liveSec ? 'LIVE' : age <= delayedSec ? 'DELAYED' : 'STALE';
}
