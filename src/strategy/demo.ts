/*
 * SAMPLE series for demonstration mode — synthetic, deterministic, labelled
 * SAMPLE DATA everywhere they appear, never stored with or mixed into live
 * analyses. They exist so the engine can be shown working when no market data
 * is connected. The scenario: higher timeframes drift up, lower timeframes
 * pull back (all series end at the same price). The H1 sample skips 21:00 UTC
 * (a daily break) so H3 aggregation and closure detection run as they would.
 */
import type { StrategyConfig } from './config.ts';
import { aggregateH3, buildSeries, finishSeries, splitClosed } from './candles.ts';
import type { Candle, Series, Tf } from './types.ts';
import { TF_SEC } from './types.ts';

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const gauss = (r: () => number) => { const u = Math.max(1e-9, r()), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

/** Generated backwards from the end price, so every timeframe ends at the same level. */
function walk(times: readonly number[], endPrice: number, drift: number, vol: number, seed: number, wave: number): Candle[] {
  const r = rng(seed);
  const closes: number[] = new Array<number>(times.length);
  closes[times.length - 1] = endPrice;
  for (let i = times.length - 1; i > 0; i--) {
    const d = drift + wave * Math.sin(i / 9) + vol * gauss(r);
    closes[i - 1] = (closes[i] as number) / (1 + d);
  }
  return times.map((t, i) => {
    const c = closes[i] as number;
    const o = i === 0 ? c * (1 - drift) : (closes[i - 1] as number);
    const span = Math.abs(gauss(r)) * vol * c * 0.7;
    const h = Math.max(o, c) + span * r(), l = Math.min(o, c) - span * r();
    const f = (x: number) => Math.round(x * 100) / 100;
    return { t, o: f(o), h: f(Math.max(h, o, c)), l: f(Math.min(l, o, c)), c: f(c) };
  });
}

function times(tf: Tf, count: number, endOpen: number, skipHour: number | null): number[] {
  const sec = TF_SEC[tf], out: number[] = [];
  for (let t = endOpen; out.length < count; t -= sec) { if (skipHour !== null && Math.floor((t % 86400) / 3600) === skipHour) continue; out.push(t); }
  return out.reverse();
}

const SPEC: Readonly<Record<Exclude<Tf, 'H3'>, { count: number; drift: number; vol: number; wave: number; seed: number }>> = {
  D1: { count: 300, drift: 0.0011, vol: 0.008, wave: 0.004, seed: 11 },
  H4: { count: 300, drift: 0.00045, vol: 0.0035, wave: 0.002, seed: 23 },
  H1: { count: 900, drift: 0.00016, vol: 0.0016, wave: 0.0011, seed: 37 },
  M15: { count: 400, drift: -0.00016, vol: 0.0008, wave: 0.0005, seed: 41 },
  M5: { count: 400, drift: -0.0001, vol: 0.00045, wave: 0.0003, seed: 53 },
  M1: { count: 400, drift: -0.00005, vol: 0.00022, wave: 0.00015, seed: 67 }
};
export const SAMPLE_SOURCE = 'SAMPLE DATA — synthetic demonstration candles, not a market feed';
export const SAMPLE_END_PRICE = 2650;

export function demoSeries(nowSec: number, cfg: StrategyConfig): Record<Tf, Series> {
  const opts = { source: SAMPLE_SOURCE, fetchedAt: nowSec * 1000, nowSec, minBars: cfg.minBars, freshnessPeriods: cfg.freshnessPeriods, sample: true };
  const out: Partial<Record<Tf, Series>> = {};
  for (const tf of Object.keys(SPEC) as (keyof typeof SPEC)[]) {
    const sp = SPEC[tf], sec = TF_SEC[tf];
    const endOpen = Math.floor(nowSec / sec) * sec; /* includes the forming candle */
    const rows = walk(times(tf, sp.count, endOpen, tf === 'H1' ? 21 : null), SAMPLE_END_PRICE, sp.drift, sp.vol, sp.seed, sp.wave);
    out[tf] = buildSeries(tf, rows.map(c => ({ time: c.t, open: c.o, high: c.h, low: c.l, close: c.c })), opts);
  }
  const h1 = out.H1 as Series;
  const all = [...h1.candles, ...(h1.forming ? [h1.forming] : [])];
  const { closed, forming } = splitClosed(all, 'H1', nowSec);
  const h3 = aggregateH3(closed, forming, nowSec);
  out.H3 = finishSeries('H3', h3.closed, h3.forming, h3.derivation, 0, null, opts);
  return out as Record<Tf, Series>;
}
