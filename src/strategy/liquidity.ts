/*
 * Liquidity map. A liquidity LEVEL is a price where resting orders are commonly
 * assumed (swing extremes, equal highs/lows, previous day/week/session
 * extremes). It is a reference level — the app has no order-book data and
 * claims nothing about orders actually resting there.
 * Status from later candles: SWEPT = a wick went beyond and the candle closed
 * back; TAKEN = a candle closed beyond; UNTAKEN = not reached.
 */
import type { Candle, LiquidityLevel, Swing, Tf } from './types.ts';
import { fmt, iso } from './structure.ts';

export function levelStatus(price: number, side: 'BUY_SIDE' | 'SELL_SIDE', after: readonly Candle[]): { status: LiquidityLevel['status']; t: number | null } {
  let swept: number | null = null;
  for (const b of after) {
    if (side === 'BUY_SIDE' ? b.c > price : b.c < price) return { status: 'TAKEN', t: b.t };
    if (swept === null && (side === 'BUY_SIDE' ? b.h > price : b.l < price)) swept = b.t;
  }
  return swept === null ? { status: 'UNTAKEN', t: null } : { status: 'SWEPT', t: swept };
}

/** Swing liquidity and equal highs/lows of one timeframe. */
export function tfLiquidity(tf: Tf, c: readonly Candle[], swings: readonly Swing[], atr: number | null, equalTolAtr: number): LiquidityLevel[] {
  const out: LiquidityLevel[] = [];
  const afterIdx = (i: number) => c.slice(i + 1);
  const highs = swings.filter(s => s.kind === 'HIGH').slice(-8);
  const lows = swings.filter(s => s.kind === 'LOW').slice(-8);
  for (const s of [...highs, ...lows]) {
    const side = s.kind === 'HIGH' ? 'BUY_SIDE' : 'SELL_SIDE';
    const st = levelStatus(s.price, side, afterIdx(s.i));
    out.push({ id: `${tf}-SW-${s.kind[0]}-${s.t}`, tf, kind: s.kind === 'HIGH' ? 'SWING_HIGH' : 'SWING_LOW', side, price: s.price, t: s.t, status: st.status, statusT: st.t, note: `${s.label ?? 'First'} swing ${s.kind === 'HIGH' ? 'high' : 'low'} of ${iso(s.t)}` });
  }
  if (atr !== null && atr > 0) {
    const tol = equalTolAtr * atr;
    for (const [list, kind] of [[highs, 'EQH'], [lows, 'EQL']] as const) {
      for (let x = 1; x < list.length; x++) {
        const a = list[x - 1] as Swing, b = list[x] as Swing;
        if (Math.abs(a.price - b.price) > tol) continue;
        const side = kind === 'EQH' ? 'BUY_SIDE' : 'SELL_SIDE';
        const price = kind === 'EQH' ? Math.max(a.price, b.price) : Math.min(a.price, b.price);
        const st = levelStatus(price, side, afterIdx(b.i));
        out.push({ id: `${tf}-${kind}-${b.t}`, tf, kind, side, price, t: b.t, status: st.status, statusT: st.t, note: `Swings of ${iso(a.t)} and ${iso(b.t)} within ${fmt(Math.abs(a.price - b.price))} (≤ ${equalTolAtr} ATR)` });
      }
    }
  }
  return out;
}

/** Finished weeks (Monday 00:00 UTC) from daily candles; the open week is dropped. */
export function weeksFromDaily(d1: readonly Candle[], nowSec: number): Candle[] {
  const weeks = new Map<number, Candle>();
  for (const c of d1) {
    const day = Math.floor(c.t / 86400);
    const monday = (day - (((day + 4) % 7) + 6) % 7) * 86400;
    const w = weeks.get(monday);
    weeks.set(monday, w ? { t: monday, o: w.o, h: Math.max(w.h, c.h), l: Math.min(w.l, c.l), c: c.c } : { t: monday, o: c.o, h: c.h, l: c.l, c: c.c });
  }
  return [...weeks.values()].filter(w => w.t + 7 * 86400 <= nowSec).sort((a, b) => a.t - b.t);
}

export const SESSIONS: readonly { readonly id: string; readonly from: number; readonly to: number }[] = [
  { id: 'Asia', from: 0, to: 7 }, { id: 'London', from: 7, to: 12 }, { id: 'New York', from: 12, to: 21 }
];

/** Previous day / week extremes and today's session extremes. `fine` = the finest closed series available (M5 or M15). */
export function contextLiquidity(d1: readonly Candle[], fine: readonly Candle[], nowSec: number): LiquidityLevel[] {
  const out: LiquidityLevel[] = [];
  const pd = d1[d1.length - 1];
  if (pd) {
    const after = fine.filter(b => b.t >= pd.t + 86400);
    for (const [kind, side, price] of [['PDH', 'BUY_SIDE', pd.h], ['PDL', 'SELL_SIDE', pd.l]] as const) {
      const st = levelStatus(price, side, after);
      out.push({ id: `${kind}-${pd.t}`, tf: 'D1/W1', kind, side, price, t: pd.t, status: st.status, statusT: st.t, note: `Daily candle of ${new Date(pd.t * 1000).toISOString().slice(0, 10)}` });
    }
  }
  const weeks = weeksFromDaily(d1, nowSec);
  const pw = weeks[weeks.length - 1];
  if (pw) {
    const after = [...d1.filter(b => b.t >= pw.t + 7 * 86400)];
    for (const [kind, side, price] of [['PWH', 'BUY_SIDE', pw.h], ['PWL', 'SELL_SIDE', pw.l]] as const) {
      const st = levelStatus(price, side, after);
      out.push({ id: `${kind}-${pw.t}`, tf: 'D1/W1', kind, side, price, t: pw.t, status: st.status, statusT: st.t, note: `Week from ${new Date(pw.t * 1000).toISOString().slice(0, 10)} (built from daily candles)` });
    }
  }
  const lastFine = fine[fine.length - 1];
  if (lastFine) {
    const day = Math.floor(lastFine.t / 86400) * 86400;
    for (const s of SESSIONS) {
      const from = day + s.from * 3600, to = day + s.to * 3600;
      const bars = fine.filter(b => b.t >= from && b.t < to);
      if (!bars.length) continue;
      const done = nowSec >= to;
      const hi = Math.max(...bars.map(b => b.h)), lo = Math.min(...bars.map(b => b.l));
      const after = fine.filter(b => b.t >= to);
      for (const [kind, side, price] of [['SESSION_HIGH', 'BUY_SIDE', hi], ['SESSION_LOW', 'SELL_SIDE', lo]] as const) {
        const st = done ? levelStatus(price, side, after) : { status: 'UNTAKEN' as const, t: null };
        out.push({ id: `${kind}-${s.id}-${day}`, tf: 'Session', kind, side, price, t: from, status: st.status, statusT: st.t, note: `${s.id} session ${new Date(day * 1000).toISOString().slice(0, 10)} (${String(s.from).padStart(2, '0')}:00–${String(s.to).padStart(2, '0')}:00 UTC)${done ? '' : ' — session still open, level still forming'}` });
      }
    }
  }
  return out;
}
