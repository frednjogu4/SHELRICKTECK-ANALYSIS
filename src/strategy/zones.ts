/*
 * Order block and fair value gap engine — documented, consistent rules.
 *
 * ORDER BLOCK (bullish; bearish mirrored). Only a leg that produced a
 * CONFIRMED external BOS / CHOCH can create one:
 *   1. origin = the lowest low between the broken swing high and the break candle;
 *   2. the OB is the last bearish candle (close < open) at or before that origin,
 *      within the leg;
 *   3. the leg from the origin low to the break close must travel at least
 *      `obDisplacementAtr` × ATR, otherwise there is no OB;
 *   zone = that candle's full range. Status after the break:
 *      INVALIDATED  a later candle CLOSED below the zone;
 *      MITIGATED    a later wick traded through the whole zone, close stayed above;
 *      RETESTED_HELD a later low entered the zone and the zone held;
 *      ACTIVE       not revisited.
 *
 * FAIR VALUE GAP (bullish; bearish mirrored). Three closed candles A, B, C with
 * A.high < C.low, the gap at least `fvgMinAtr` × ATR, and B a bullish
 * displacement candle (close > open, body ≥ 50 % of its range). Zone =
 * A.high … C.low. Filled % = deepest later retrace into the gap. Relevance:
 * SPENT when 100 % filled, CURRENT within `zoneNearAtr` ATR of the last close,
 * otherwise DISTANT.
 */
import type { Candle, Fvg, OrderBlock, StructureEvent, Swing, Tf } from './types.ts';
import { fmt, iso } from './structure.ts';

export function detectOrderBlocks(tf: Tf, c: readonly Candle[], events: readonly StructureEvent[], swings: readonly Swing[], atr: readonly (number | null)[], displacementAtr: number): OrderBlock[] {
  const idx = new Map<number, number>();
  c.forEach((b, i) => idx.set(b.t, i));
  const swingIdx = new Map<number, number>();
  for (const s of swings) swingIdx.set(s.t * 10 + (s.kind === 'HIGH' ? 1 : 2), s.i);
  const out: OrderBlock[] = [];
  for (const e of events) {
    if (e.status !== 'CONFIRMED' || e.scope !== 'external') continue;
    const j = idx.get(e.t);
    const si = swingIdx.get(e.swingT * 10 + (e.dir === 'BULLISH' ? 1 : 2));
    if (j === undefined || si === undefined || j - si < 2) continue;
    const a = atr[j];
    if (typeof a !== 'number' || a <= 0) continue;
    const bull = e.dir === 'BULLISH';
    let m = si + 1;
    for (let x = si + 1; x < j; x++) { const b = c[x] as Candle, best = c[m] as Candle; if (bull ? b.l < best.l : b.h > best.h) m = x; }
    let obI = -1;
    for (let x = m; x > si; x--) { const b = c[x] as Candle; if (bull ? b.c < b.o : b.c > b.o) { obI = x; break; } }
    if (obI < 0) continue;
    const originPx = bull ? (c[m] as Candle).l : (c[m] as Candle).h;
    const travel = bull ? (c[j] as Candle).c - originPx : originPx - (c[j] as Candle).c;
    if (travel < displacementAtr * a) continue;
    const ob = c[obI] as Candle;
    const top = ob.h, bottom = ob.l;
    let status: OrderBlock['status'] = 'ACTIVE';
    let retestT: number | null = null;
    for (let x = j + 1; x < c.length; x++) {
      const b = c[x] as Candle;
      if (bull ? b.c < bottom : b.c > top) { status = 'INVALIDATED'; retestT = retestT ?? b.t; break; }
      if (bull ? b.l < bottom : b.h > top) { status = 'MITIGATED'; retestT = retestT ?? b.t; continue; }
      if (bull ? b.l <= top : b.h >= bottom) { if (status === 'ACTIVE') status = 'RETESTED_HELD'; retestT = retestT ?? b.t; }
    }
    out.push({
      id: `${tf}-OB-${bull ? 'B' : 'S'}-${ob.t}`, tf, dir: e.dir, t: ob.t, top, bottom, breakT: e.t, breakType: e.type, status, retestT,
      evidence: `Last ${bull ? 'bearish' : 'bullish'} candle (${iso(ob.t)}) before a ${(travel / a).toFixed(1)} ATR ${bull ? 'rally' : 'decline'} that confirmed a ${e.type} at ${fmt(e.level)} on ${iso(e.t)}.`
    });
  }
  return out.sort((x, y) => y.t - x.t).slice(0, 12);
}

export function detectFvgs(tf: Tf, c: readonly Candle[], atr: readonly (number | null)[], minAtr: number, nearAtr: number): Fvg[] {
  const out: Fvg[] = [];
  const n = c.length;
  if (n < 3) return out;
  const last = c[n - 1] as Candle;
  const lastAtr = [...atr].reverse().find((v): v is number => typeof v === 'number') ?? null;
  for (let i = Math.max(2, n - 300); i < n; i++) {
    const A = c[i - 2] as Candle, B = c[i - 1] as Candle, C = c[i] as Candle;
    const a = atr[i - 1];
    if (typeof a !== 'number' || a <= 0) continue;
    const range = B.h - B.l;
    const body = Math.abs(B.c - B.o);
    if (range <= 0 || body < 0.5 * range) continue;
    for (const bull of [true, false]) {
      if (bull ? !(B.c > B.o && A.h < C.l) : !(B.c < B.o && A.l > C.h)) continue;
      const bottom = bull ? A.h : C.h, top = bull ? C.l : A.l;
      const gap = top - bottom;
      if (gap < minAtr * a) continue;
      let deepest = bull ? Infinity : -Infinity;
      for (let x = i + 1; x < n; x++) { const b = c[x] as Candle; deepest = bull ? Math.min(deepest, b.l) : Math.max(deepest, b.h); }
      const into = bull ? top - deepest : deepest - bottom;
      const filledPct = Number.isFinite(into) ? Math.max(0, Math.min(100, (into / gap) * 100)) : 0;
      const status: Fvg['status'] = filledPct >= 100 ? 'FILLED' : filledPct > 0 ? 'PARTIAL' : 'UNFILLED';
      const dist = last.c > top ? last.c - top : last.c < bottom ? bottom - last.c : 0;
      const relevance: Fvg['relevance'] = status === 'FILLED' ? 'SPENT' : lastAtr !== null && dist <= nearAtr * lastAtr ? 'CURRENT' : 'DISTANT';
      out.push({ id: `${tf}-FVG-${bull ? 'B' : 'S'}-${B.t}`, tf, dir: bull ? 'BULLISH' : 'BEARISH', t: B.t, top, bottom, filledPct: Math.round(filledPct), status, relevance, evidence: `${bull ? 'Bullish' : 'Bearish'} displacement candle ${iso(B.t)} left a ${(gap / a).toFixed(2)} ATR gap between ${fmt(bottom)} and ${fmt(top)} (candle 1 ${bull ? 'high' : 'low'} vs candle 3 ${bull ? 'low' : 'high'}).` });
    }
  }
  return out.sort((x, y) => y.t - x.t).slice(0, 16);
}
