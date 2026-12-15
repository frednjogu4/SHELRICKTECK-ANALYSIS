/*
 * Price-action and oscillator readings derived from closed candles.
 *
 * Pure functions over the chart points of one timeframe analysis (the last
 * closed candles returned by buildAnalysis). They describe what the candles
 * show; they never decide BUY / SELL / WAIT — that stays with the engine.
 */
import type { ChartPoint, Direction, TfAnalysis } from './types.ts';

export interface Stochastic { readonly k: number; readonly d: number }

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Slow stochastic (14, 3, 3). Returns null with fewer than 18 candles or a flat window. */
export function stochastic(points: readonly ChartPoint[], period = 14, smoothK = 3, smoothD = 3): Stochastic | null {
  if (!Array.isArray(points) || points.length < period + smoothK + smoothD - 2) return null;
  const raw: number[] = [];
  for (let i = period - 1; i < points.length; i++) {
    const win = points.slice(i - period + 1, i + 1);
    const hi = Math.max(...win.map(p => p.h));
    const lo = Math.min(...win.map(p => p.l));
    const close = points[i]?.c;
    if (!finite(hi) || !finite(lo) || !finite(close)) return null;
    if (hi === lo) { raw.push(50); continue; }
    raw.push(((close - lo) / (hi - lo)) * 100);
  }
  const sma = (values: readonly number[], n: number): number[] => {
    const out: number[] = [];
    for (let i = n - 1; i < values.length; i++) out.push(values.slice(i - n + 1, i + 1).reduce((a, b) => a + b, 0) / n);
    return out;
  };
  const slowK = sma(raw, smoothK);
  const d = sma(slowK, smoothD);
  const k = slowK[slowK.length - 1];
  const dl = d[d.length - 1];
  if (!finite(k) || !finite(dl)) return null;
  return { k, d: dl };
}

export type StructureRead = 'HIGHER_HIGHS' | 'LOWER_LOWS' | 'EXPANDING' | 'INSIDE' | 'UNKNOWN';
function structureOf(points: readonly ChartPoint[]): StructureRead {
  if (points.length < 20) return 'UNKNOWN';
  const half = Math.floor(points.length / 2);
  const a = points.slice(0, half), b = points.slice(half);
  const hi = (s: readonly ChartPoint[]) => Math.max(...s.map(p => p.h));
  const lo = (s: readonly ChartPoint[]) => Math.min(...s.map(p => p.l));
  const hh = hi(b) > hi(a), hl = lo(b) > lo(a), lh = hi(b) < hi(a), ll = lo(b) < lo(a);
  if (hh && hl) return 'HIGHER_HIGHS';
  if (lh && ll) return 'LOWER_LOWS';
  if (hh && ll) return 'EXPANDING';
  return 'INSIDE';
}

export interface PriceAction {
  /** Swing structure of the last 40 closed candles. */
  readonly structure: StructureRead;
  readonly structureDirection: Direction;
  /** Close beyond the high / low of the previous 20 closed candles. */
  readonly breakout: 'UP' | 'DOWN' | null;
  /** Pullback to EMA 20 inside an EMA 20 / 50 trend. */
  readonly pullback: 'UP' | 'DOWN' | null;
  /** Engulfing candle against the previous candle. */
  readonly reversal: 'BULLISH' | 'BEARISH' | null;
  /** Last closed candle closes in its direction with a body of at least half its range. */
  readonly candle: 'BULLISH' | 'BEARISH' | null;
  /** Structure of the last 20 candles opposite to the 20 before (change of character). */
  readonly structureChange: 'BULLISH' | 'BEARISH' | null;
  readonly notes: readonly string[];
}

/** Price action of the analysed timeframe. Null when the analysis has too few closed candles. */
export function priceAction(analysis: TfAnalysis | null | undefined): PriceAction | null {
  const pts = analysis && analysis.status !== 'UNAVAILABLE' && Array.isArray(analysis.chart) ? analysis.chart : null;
  if (!pts || pts.length < 41) return null;
  if (!pts.every(p => [p.o, p.h, p.l, p.c].every(finite) && p.h >= p.l)) return null;
  const last = pts[pts.length - 1] as ChartPoint;
  const prev = pts[pts.length - 2] as ChartPoint;
  const notes: string[] = [];

  const structure = structureOf(pts.slice(-40));
  const structureDirection: Direction = structure === 'HIGHER_HIGHS' ? 'BULLISH' : structure === 'LOWER_LOWS' ? 'BEARISH' : 'NEUTRAL';

  const prior = pts.slice(-21, -1);
  const priorHigh = Math.max(...prior.map(p => p.h)), priorLow = Math.min(...prior.map(p => p.l));
  const breakout = last.c > priorHigh ? 'UP' : last.c < priorLow ? 'DOWN' : null;
  if (breakout) notes.push(`Closed ${breakout === 'UP' ? 'above the high' : 'below the low'} of the previous 20 candles`);

  let pullback: 'UP' | 'DOWN' | null = null;
  const e20 = analysis?.ema20, e50 = analysis?.ema50, atr = analysis?.atr;
  if (finite(e20) && finite(e50) && finite(atr) && atr > 0) {
    const recent = pts.slice(-3);
    const touchedUp = recent.some(p => p.l <= e20 + 0.25 * atr);
    const touchedDown = recent.some(p => p.h >= e20 - 0.25 * atr);
    if (e20 > e50 && touchedUp && last.c > e50 && last.c >= e20 - 0.25 * atr) pullback = 'UP';
    else if (e20 < e50 && touchedDown && last.c < e50 && last.c <= e20 + 0.25 * atr) pullback = 'DOWN';
    if (pullback) notes.push(`Pullback to EMA 20 inside an ${pullback === 'UP' ? 'up' : 'down'}trend (EMA 20 ${pullback === 'UP' ? 'above' : 'below'} EMA 50)`);
  }

  const lastBody = last.c - last.o, prevBody = prev.c - prev.o;
  let reversal: 'BULLISH' | 'BEARISH' | null = null;
  if (prevBody < 0 && lastBody > 0 && last.c >= prev.o && last.o <= prev.c) reversal = 'BULLISH';
  else if (prevBody > 0 && lastBody < 0 && last.c <= prev.o && last.o >= prev.c) reversal = 'BEARISH';
  if (reversal) notes.push(`${reversal === 'BULLISH' ? 'Bullish' : 'Bearish'} engulfing candle`);

  const range = last.h - last.l;
  const candle = range > 0 && Math.abs(lastBody) >= 0.5 * range ? (lastBody > 0 ? 'BULLISH' : 'BEARISH') : null;
  if (candle) notes.push(`Last closed candle: strong ${candle === 'BULLISH' ? 'bullish' : 'bearish'} body`);

  const before = structureOf(pts.slice(-40, -20));
  const after = structureOf(pts.slice(-20));
  const structureChange = before === 'LOWER_LOWS' && after === 'HIGHER_HIGHS' ? 'BULLISH' : before === 'HIGHER_HIGHS' && after === 'LOWER_LOWS' ? 'BEARISH' : null;
  if (structureChange) notes.push(`Structure change: ${structureChange === 'BULLISH' ? 'lower lows turned into higher highs' : 'higher highs turned into lower lows'}`);

  return { structure, structureDirection, breakout, pullback, reversal, candle, structureChange, notes };
}

/** Same direction as a side: 1, opposite: -1, neither: 0. */
export function alignment(side: 'BUY' | 'SELL', dir: Direction | 'UP' | 'DOWN' | 'BULLISH' | 'BEARISH' | null | undefined): -1 | 0 | 1 {
  if (!dir || dir === 'NEUTRAL') return 0;
  const up = dir === 'BULLISH' || dir === 'UP';
  return (side === 'BUY') === up ? 1 : -1;
}
