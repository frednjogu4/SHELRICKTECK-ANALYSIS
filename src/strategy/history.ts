/*
 * Historical observation (educational). Counts what followed structure events
 * and sweeps IN THE LOADED HISTORY, with the same engine rules. In-sample only:
 * no out-of-sample test, no costs, no execution model — these are frequencies
 * of past behaviour, not predictive accuracy and not a profitability claim.
 */
import { atrSeries } from '../command/indicators.ts';
import type { StrategyConfig } from './config.ts';
import { configVersion } from './config.ts';
import { candlePattern } from './scoring.ts';
import type { Candle, CandlePattern, Series, Tf, TfAnalysis } from './types.ts';
import { ENGINE_VERSION } from './types.ts';

export const LOOKAHEAD = 10;

export interface Outcome { readonly continued: number; readonly reversed: number; readonly unresolved: number }
export interface HistoryRow {
  readonly tf: Tf;
  readonly bars: number;
  readonly from: number | null;
  readonly to: number | null;
  readonly gaps: number;
  readonly bos: number;
  readonly choch: number;
  readonly perHundred: number;
  readonly breakOutcome: Outcome;
  readonly sweeps: number;
  readonly sweepOutcome: Outcome;
  readonly fvgFormed: number;
  readonly fvgFilled: number;
  readonly patterns: Readonly<Partial<Record<CandlePattern, number>>>;
  readonly status: string;
}
export interface HistoryReport { readonly rows: readonly HistoryRow[]; readonly configVersion: string; readonly engineVersion: string; readonly lookahead: number; readonly note: string }

/** +1 ATR in `dir` from `from` before −1 ATR → continued; the reverse → reversed; neither within the window → unresolved. */
export function followThrough(c: readonly Candle[], j: number, from: number, dir: 1 | -1, atr: number, n = LOOKAHEAD): 'continued' | 'reversed' | 'unresolved' {
  for (let x = j + 1; x <= Math.min(c.length - 1, j + n); x++) {
    const b = c[x] as Candle;
    const fav = dir > 0 ? b.h >= from + atr : b.l <= from - atr;
    const adv = dir > 0 ? b.l <= from - atr : b.h >= from + atr;
    if (fav && adv) return 'unresolved'; /* same candle: order unknown, not guessed */
    if (fav) return 'continued';
    if (adv) return 'reversed';
  }
  return 'unresolved';
}

export function historyFor(series: Readonly<Record<Tf, Series>>, tfs: Readonly<Record<Tf, TfAnalysis>>, cfg: StrategyConfig): HistoryReport {
  const rows: HistoryRow[] = (Object.keys(tfs) as Tf[]).map(tf => {
    const s = series[tf], a = tfs[tf], c = s.candles;
    const usable = (s.status === 'OK' || s.status === 'STALE') && c.length >= cfg.minBars;
    const empty: Outcome = { continued: 0, reversed: 0, unresolved: 0 };
    if (!usable) return { tf, bars: c.length, from: null, to: null, gaps: a.quality.gaps, bos: 0, choch: 0, perHundred: 0, breakOutcome: empty, sweeps: 0, sweepOutcome: empty, fvgFormed: 0, fvgFilled: 0, patterns: {}, status: s.reason ?? 'not enough data' };
    const atr = atrSeries(c.map(b => ({ h: b.h, l: b.l, c: b.c })), cfg.atrPeriod);
    const idx = new Map<number, number>(); c.forEach((b, i) => idx.set(b.t, i));
    const bo = { continued: 0, reversed: 0, unresolved: 0 };
    const confirmed = a.events.filter(e => e.status === 'CONFIRMED' && e.scope === 'external');
    for (const e of confirmed) {
      const j = idx.get(e.t), v = j === undefined ? null : atr[j];
      if (j === undefined || typeof v !== 'number') { bo.unresolved++; continue; }
      bo[followThrough(c, j, e.close, e.dir === 'BULLISH' ? 1 : -1, v)]++;
    }
    const so = { continued: 0, reversed: 0, unresolved: 0 };
    for (const sw of a.sweeps) {
      const j = idx.get(sw.t), v = j === undefined ? null : atr[j];
      if (j === undefined || typeof v !== 'number') { so.unresolved++; continue; }
      /* "continued" here = the rejection held: price moved 1 ATR away from the swept level */
      so[followThrough(c, j, sw.close, sw.side === 'SELL_SIDE' ? 1 : -1, v)]++;
    }
    const patterns: Partial<Record<CandlePattern, number>> = {};
    for (let i = 1; i < c.length; i++) { const p = candlePattern(c[i - 1], c[i]); if (p && p !== 'NONE') patterns[p] = (patterns[p] ?? 0) + 1; }
    return {
      tf, bars: c.length, from: (c[0] as Candle).t, to: (c[c.length - 1] as Candle).t, gaps: a.quality.gaps,
      bos: confirmed.filter(e => e.type === 'BOS').length, choch: confirmed.filter(e => e.type === 'CHOCH').length,
      perHundred: Math.round(confirmed.length / c.length * 1000) / 10,
      breakOutcome: bo, sweeps: a.sweeps.length, sweepOutcome: so,
      fvgFormed: a.fvgs.length, fvgFilled: a.fvgs.filter(f => f.status === 'FILLED').length, patterns, status: s.status === 'STALE' ? 'stale data (historical only)' : 'ok'
    };
  });
  return { rows, configVersion: configVersion(cfg), engineVersion: ENGINE_VERSION, lookahead: LOOKAHEAD, note: `In-sample observation on the candles currently loaded, with the engine rules of ${configVersion(cfg)}. "Continued" = price travelled 1 ATR in the break's direction before 1 ATR against within ${LOOKAHEAD} candles; for sweeps, "held" = 1 ATR away from the swept level first. A candle touching both is unresolved (intrabar order unknown). No out-of-sample validation, costs or execution model: not a measure of predictive accuracy or profit.` };
}
