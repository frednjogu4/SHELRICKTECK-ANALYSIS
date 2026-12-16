/*
 * Market structure MEASUREMENTS: fractal swing points, HH / HL / LH / LL
 * labels, break of structure (BOS) and change of character (CHOCH) on closes.
 * Pure functions of closed candles; no interpretation lives here.
 *
 *  Swing high at i: high[i] is strictly greater than the `k` highs on each side
 *  (confirmed only once k later candles have closed). Swing low likewise.
 *  BOS:   a close beyond the latest unbroken swing in the direction of the
 *         current structure (or the first break when none is known yet).
 *  CHOCH: a close beyond the latest unbroken swing AGAINST the current structure.
 */
import type { Candle } from '../strategy/types.ts';

export interface SwingPt { readonly i: number; readonly t: number; readonly price: number; readonly kind: 'H' | 'L'; readonly label: 'HH' | 'LH' | 'EH' | 'HL' | 'LL' | 'EL' | 'H' | 'L' }
export interface StructEvent { readonly i: number; readonly t: number; readonly kind: 'BOS' | 'CHOCH'; readonly dir: 'UP' | 'DOWN'; readonly level: number; readonly swingI: number; readonly close: number }

export function findSwings(b: readonly Candle[], k: number): SwingPt[] {
  const out: SwingPt[] = [];
  let lastH: number | null = null, lastL: number | null = null;
  for (let i = k; i < b.length - k; i++) {
    const x = b[i] as Candle;
    let hi = true, lo = true;
    for (let j = 1; j <= k; j++) {
      const a = b[i - j] as Candle, c = b[i + j] as Candle;
      if (!(x.h > a.h && x.h > c.h)) hi = false;
      if (!(x.l < a.l && x.l < c.l)) lo = false;
    }
    if (hi) { out.push({ i, t: x.t, price: x.h, kind: 'H', label: lastH === null ? 'H' : x.h > lastH ? 'HH' : x.h < lastH ? 'LH' : 'EH' }); lastH = x.h; }
    if (lo) { out.push({ i, t: x.t, price: x.l, kind: 'L', label: lastL === null ? 'L' : x.l > lastL ? 'HL' : x.l < lastL ? 'LL' : 'EL' }); lastL = x.l; }
  }
  return out;
}

export function structureEvents(b: readonly Candle[], swings: readonly SwingPt[], k: number): { events: StructEvent[]; trend: 'UP' | 'DOWN' | 'NONE' } {
  const events: StructEvent[] = [];
  let trend: 'UP' | 'DOWN' | 'NONE' = 'NONE';
  let sh: SwingPt | null = null, sl: SwingPt | null = null;
  let p = 0;
  for (let i = 0; i < b.length; i++) {
    /* a swing becomes known when its k right-hand candles have closed */
    while (p < swings.length && (swings[p] as SwingPt).i + k <= i) {
      const s = swings[p] as SwingPt;
      if (s.kind === 'H') sh = s; else sl = s;
      p++;
    }
    const c = (b[i] as Candle).c;
    if (sh && c > sh.price) {
      events.push({ i, t: (b[i] as Candle).t, kind: trend === 'DOWN' ? 'CHOCH' : 'BOS', dir: 'UP', level: sh.price, swingI: sh.i, close: c });
      trend = 'UP'; sh = null;
    } else if (sl && c < sl.price) {
      events.push({ i, t: (b[i] as Candle).t, kind: trend === 'UP' ? 'CHOCH' : 'BOS', dir: 'DOWN', level: sl.price, swingI: sl.i, close: c });
      trend = 'DOWN'; sl = null;
    }
  }
  return { events, trend };
}

/** Labels for a manually entered alternating sequence of swing prices. */
export function labelSequence(prices: readonly number[], firstIsHigh: boolean): { price: number; kind: 'H' | 'L'; label: string }[] {
  let lastH: number | null = null, lastL: number | null = null;
  return prices.map((price, idx) => {
    const kind: 'H' | 'L' = (idx % 2 === 0) === firstIsHigh ? 'H' : 'L';
    let label: string;
    if (kind === 'H') { label = lastH === null ? 'H' : price > lastH ? 'HH' : price < lastH ? 'LH' : 'EH'; lastH = price; }
    else { label = lastL === null ? 'L' : price > lastL ? 'HL' : price < lastL ? 'LL' : 'EL'; lastL = price; }
    return { price, kind, label };
  });
}
