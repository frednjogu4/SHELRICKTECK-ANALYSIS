/*
 * Indicators the shared Chart Desk engine does not have yet (WMA, VWMA,
 * Williams %R, rolling standard deviation, historical volatility). Same
 * conventions as src/chartdesk/indicators.ts: aligned to the candles, null
 * until enough candles exist, IEEE doubles. Everything else is reused from
 * Chart Desk so the lab and the charts show identical values.
 */
import type { Bar } from '../chartdesk/types.ts';

export type Line = (number | null)[];
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Linearly weighted moving average: Σ(wᵢ × xᵢ) ÷ Σ wᵢ, newest weight n. */
export function wma(v: readonly number[], n: number): Line {
  const out: Line = new Array(v.length).fill(null);
  if (n < 1) return out;
  const den = (n * (n + 1)) / 2;
  for (let i = n - 1; i < v.length; i++) {
    let s = 0;
    for (let j = 0; j < n; j++) s += (v[i - j] as number) * (n - j);
    out[i] = s / den;
  }
  return out;
}

/** Volume-weighted moving average of the close; null wherever the window has no positive volume. Requires volume on every bar. */
export function vwma(b: readonly Bar[], n: number): Line {
  const out: Line = new Array(b.length).fill(null);
  for (let i = n - 1; i < b.length; i++) {
    let pv = 0, vol = 0;
    for (let j = i - n + 1; j <= i; j++) { const x = b[j] as Bar; if (!fin(x.v)) { pv = NaN; break; } pv += x.c * x.v; vol += x.v; }
    out[i] = fin(pv) && vol > 0 ? pv / vol : null;
  }
  return out;
}

/** Williams %R: −100 × (highest high − close) ÷ (highest high − lowest low) over n. */
export function williamsR(b: readonly Bar[], n: number): Line {
  return b.map((x, i) => {
    if (i < n - 1) return null;
    let h = -Infinity, l = Infinity;
    for (let j = i - n + 1; j <= i; j++) { h = Math.max(h, (b[j] as Bar).h); l = Math.min(l, (b[j] as Bar).l); }
    return h === l ? -50 : (-100 * (h - x.c)) / (h - l);
  });
}

/** Rolling standard deviation (population, like Bollinger Bands; sample with `sample`). */
export function stdev(v: readonly number[], n: number, sample = false): Line {
  const out: Line = new Array(v.length).fill(null);
  if (n < 2) return out;
  for (let i = n - 1; i < v.length; i++) {
    let m = 0;
    for (let j = i - n + 1; j <= i; j++) m += v[j] as number;
    m /= n;
    let s = 0;
    for (let j = i - n + 1; j <= i; j++) s += ((v[j] as number) - m) ** 2;
    out[i] = Math.sqrt(s / (sample ? n - 1 : n));
  }
  return out;
}

/** Log returns ln(cᵢ ÷ cᵢ₋₁), first element null. */
export function logReturns(c: readonly number[]): Line {
  return c.map((x, i) => (i === 0 || !((c[i - 1] as number) > 0) || !(x > 0) ? null : Math.log(x / (c[i - 1] as number))));
}

/** Historical volatility: sample stdev of n log returns × √(periods per year) × 100 (%). */
export function historicalVol(c: readonly number[], n: number, periodsPerYear: number): Line {
  const r = logReturns(c);
  const out: Line = new Array(c.length).fill(null);
  for (let i = n; i < c.length; i++) {
    const w = r.slice(i - n + 1, i + 1);
    if (!w.every(fin)) continue;
    const m = (w as number[]).reduce((a, x) => a + x, 0) / n;
    const s = (w as number[]).reduce((a, x) => a + (x - m) ** 2, 0) / (n - 1);
    out[i] = Math.sqrt(s) * Math.sqrt(periodsPerYear) * 100;
  }
  return out;
}

/** Periods per year for annualising by timeframe (24/7 markets use calendar time; FX-style sessions 252 days). */
export function periodsPerYear(tfSec: number, allWeek: boolean): number {
  return (allWeek ? 365 : 252) * (86400 / tfSec);
}
