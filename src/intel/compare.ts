/*
 * Market comparison: two instruments side by side from their validated briefs
 * and engine readings. The timestamps of both sides are shown, and a visible
 * warning is raised whenever one side is stale, a timeframe is stale on one side
 * only, or the two analyses were made more than five minutes apart.
 */
import type { Tf } from '../strategy/types.ts';
import { breadth, type CoreMap } from './overview.ts';
import type { Workup } from './reports.ts';
import type { IntelInstrument } from './types.ts';
import { ago, isoUtc } from './types.ts';

export const PRESET_PAIRS: readonly [string, string][] = [['XAUUSD', 'XAGUSD'], ['EURUSD', 'GBPUSD'], ['NAS100', 'US500'], ['US30', 'GER40']];

export interface CompareRow { readonly k: string; readonly a: string; readonly b: string; readonly same: boolean | null }
export interface Comparison { readonly rows: readonly CompareRow[]; readonly warnings: readonly string[]; readonly aAt: number; readonly bAt: number }

const tfState = (w: Workup, tf: Tf) => w.analysis.tfs[tf].status;

export function compare(a: Workup, b: Workup, universe: readonly IntelInstrument[], core: CoreMap, now: number): Comparison {
  const warnings: string[] = [];
  if (Math.abs(a.brief.at - b.brief.at) > 5 * 60_000) warnings.push(`The analyses were made ${ago(Math.min(a.brief.at, b.brief.at), now)} and ${ago(Math.max(a.brief.at, b.brief.at), now)} — more than five minutes apart. Refresh both before comparing.`);
  const tfs = Object.keys(a.analysis.tfs) as Tf[];
  const mixed = tfs.filter(tf => (tfState(a, tf) === 'STALE') !== (tfState(b, tf) === 'STALE'));
  if (mixed.length) warnings.push('Stale and fresh data are mixed on ' + mixed.join(', ') + ': ' + mixed.map(tf => `${tf} ${a.inst.id} ${tfState(a, tf)} vs ${b.inst.id} ${tfState(b, tf)}`).join('; ') + '. Those rows are not like-for-like.');
  for (const w of [a, b]) if (w.analysis.overall.quality === 'STALE' || w.analysis.overall.quality === 'POOR') warnings.push(`${w.inst.id} data quality is ${w.analysis.overall.quality.toLowerCase()}: ${w.analysis.overall.qualityWhy}`);
  const t = (w: Workup, tf: 'H1' | 'H4') => w.tech[tf];
  const rsi = (w: Workup, tf: 'H1' | 'H4') => (t(w, tf)?.usable && t(w, tf)?.raw.rsi != null ? (t(w, tf)?.raw.rsi as number).toFixed(1) : 'N/A');
  const vol = (w: Workup) => { const r = t(w, 'H4')?.raw.atrRatio; return r == null ? 'N/A' : '×' + r.toFixed(2) + ' median ATR (H4)'; };
  const sent = (w: Workup) => { const s = breadth(universe, core, 'H4', w.inst.cls); return s.n ? `${w.inst.cls}: ${s.bull}% bull / ${s.bear}% bear (${s.n})` : 'UNAVAILABLE'; };
  const news = (w: Workup) => w.fund.calendarError ? 'Calendar unavailable' : `${w.fund.events.filter(e => e.at >= now && e.relevance === 'HIGH').length} high-relevance upcoming · ${w.fund.headlines.length} related headlines`;
  const mk = (k: string, f: (w: Workup) => string, cmp = true): CompareRow => { const x = f(a), y = f(b); return { k, a: x, b: y, same: cmp ? x === y : null }; };
  const rows: CompareRow[] = [
    mk('Assessment', w => w.brief.classification),
    mk('Trend (D1 / H4)', w => (['D1', 'H4'] as const).map(tf => tf + ' ' + (w.analysis.tfs[tf].status === 'OK' ? w.analysis.tfs[tf].trend.toLowerCase() : 'N/A')).join(' · ')),
    mk('Strength', w => (w.brief.strength === null ? 'N/A' : w.brief.strength + '% · ' + w.brief.dir.toLowerCase()), false),
    mk('Momentum (RSI H1 / H4)', w => rsi(w, 'H1') + ' / ' + rsi(w, 'H4'), false),
    mk('Volatility', vol, false),
    mk('Sentiment (measured breadth)', sent),
    mk('Market structure', w => w.analysis.overall.structure || 'N/A', false),
    mk('News exposure', news, false),
    mk('Timeframe alignment', w => `${w.analysis.overall.aligned} aligned · ${w.analysis.overall.opposed} opposed`, false),
    mk('Coverage', w => w.brief.coverage + '%', false),
    mk('Analysis time', w => isoUtc(w.brief.at), false)
  ];
  return { rows, warnings, aAt: a.brief.at, bAt: b.brief.at };
}
