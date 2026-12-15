/*
 * Market structure engine.
 *
 * Swings: a pivot high at bar i is higher than the `k` bars before it and not
 * exceeded by the `k` bars after it (lows mirrored). It is only KNOWN once bar
 * i + k has closed — the engine never uses a swing before that.
 *
 * Breaks: a BOS / CHOCH needs a candle CLOSE beyond the most recent confirmed,
 * unbroken swing by at least `minAtr` × ATR (wick-only breaks when the close
 * rule is switched off). A break against the current structural trend is a
 * CHOCH, with it a BOS; the first break of a series establishes the trend
 * (BOS, flagged initial). A wick beyond the swing that closes back inside is a
 * liquidity SWEEP, not a break. The forming candle can only give PROVISIONAL
 * breaks, never confirmed ones.
 */
import type { BreakType, Candle, RangeRead, Scope, StructureEvent, Swing, Sweep, Tf, TrendState } from './types.ts';

export function findSwings(c: readonly Candle[], k: number): Swing[] {
  const out: Swing[] = [];
  for (let i = k; i < c.length - k; i++) {
    const bar = c[i] as Candle;
    let hi = true, lo = true;
    for (let j = i - k; j < i && (hi || lo); j++) { const b = c[j] as Candle; if (b.h >= bar.h) hi = false; if (b.l <= bar.l) lo = false; }
    for (let j = i + 1; j <= i + k && (hi || lo); j++) { const b = c[j] as Candle; if (b.h > bar.h) hi = false; if (b.l < bar.l) lo = false; }
    const confirmedAt = (c[i + k] as Candle).t;
    if (hi) out.push({ i, t: bar.t, price: bar.h, kind: 'HIGH', label: null, confirmedAt });
    if (lo) out.push({ i, t: bar.t, price: bar.l, kind: 'LOW', label: null, confirmedAt });
  }
  /* HH / LH / HL / LL against the previous swing of the same kind */
  let ph: Swing | null = null, pl: Swing | null = null;
  return out.map(s => {
    if (s.kind === 'HIGH') { const label = ph ? (s.price > ph.price ? 'HH' : 'LH') : null; const r = { ...s, label } as Swing; ph = s; return r; }
    const label = pl ? (s.price > pl.price ? 'HL' : 'LL') : null; const r = { ...s, label } as Swing; pl = s; return r;
  });
}

export interface StructureResult { readonly events: StructureEvent[]; readonly sweeps: Sweep[]; readonly trendAfter: 'UP' | 'DOWN' | null }

export function detectBreaks(tf: Tf, c: readonly Candle[], swings: readonly Swing[], atr: readonly (number | null)[], k: number, opts: { closeConfirm: boolean; bosMinAtr: number; chochMinAtr: number; scope: Scope; forming: Candle | null }): StructureResult {
  const byConfirm = new Map<number, Swing[]>();
  for (const s of swings) { const at = s.i + k; byConfirm.set(at, [...(byConfirm.get(at) ?? []), s]); }
  const events: StructureEvent[] = [];
  const sweeps: Sweep[] = [];
  let trend: 'UP' | 'DOWN' | null = null;
  let hi: Swing | null = null, lo: Swing | null = null;
  const sweptHi = new Set<number>(), sweptLo = new Set<number>();
  const atrAt = (j: number): number | null => { for (let x = j; x >= 0; x--) { const v = atr[x]; if (typeof v === 'number') return v; } return null; };
  const ev = (bar: Candle, s: Swing, dir: 'BULLISH' | 'BEARISH', status: 'CONFIRMED' | 'PROVISIONAL'): StructureEvent => {
    const against = (dir === 'BULLISH' && trend === 'DOWN') || (dir === 'BEARISH' && trend === 'UP');
    const type: BreakType = against ? 'CHOCH' : 'BOS';
    const by = dir === 'BULLISH' ? bar.c - s.price : s.price - bar.c;
    return {
      id: `${tf}-${opts.scope}-${type}-${dir[0]}-${bar.t}`, tf, type, dir, scope: opts.scope, level: s.price, swingT: s.t, t: bar.t, close: bar.c, status,
      evidence: `${status === 'PROVISIONAL' ? 'Forming candle trades' : 'Candle closed'} ${dir === 'BULLISH' ? 'above' : 'below'} the ${opts.scope} swing ${dir === 'BULLISH' ? 'high' : 'low'} ${fmt(s.price)} (swing of ${iso(s.t)}) by ${fmt(by)}${trend === null ? ' — first break: establishes the structure' : against ? ' — against the prior ' + (trend === 'UP' ? 'bullish' : 'bearish') + ' structure (change of character)' : ' — continues the ' + (trend === 'UP' ? 'bullish' : 'bearish') + ' structure'}.`,
      initial: trend === null
    };
  };
  for (let j = 0; j < c.length; j++) {
    const bar = c[j] as Candle;
    const a = atrAt(j);
    if (a !== null) {
      if (hi) {
        const need = hi.price + (trend === 'DOWN' ? opts.chochMinAtr : opts.bosMinAtr) * a;
        const probe = opts.closeConfirm ? bar.c : bar.h;
        if (probe > need) { events.push(ev(bar, hi, 'BULLISH', 'CONFIRMED')); trend = 'UP'; hi = null; }
        else if (bar.h > hi.price && bar.c <= hi.price && !sweptHi.has(hi.t)) {
          sweptHi.add(hi.t);
          sweeps.push({ id: `${tf}-SWB-${bar.t}`, tf, side: 'BUY_SIDE', level: hi.price, swingT: hi.t, t: bar.t, extreme: bar.h, close: bar.c, evidence: `Wick to ${fmt(bar.h)} above the swing high ${fmt(hi.price)}, close back below at ${fmt(bar.c)}: buy-side liquidity swept, no break.` });
        }
      }
      if (lo) {
        const need = lo.price - (trend === 'UP' ? opts.chochMinAtr : opts.bosMinAtr) * a;
        const probe = opts.closeConfirm ? bar.c : bar.l;
        if (probe < need) { events.push(ev(bar, lo, 'BEARISH', 'CONFIRMED')); trend = 'DOWN'; lo = null; }
        else if (bar.l < lo.price && bar.c >= lo.price && !sweptLo.has(lo.t)) {
          sweptLo.add(lo.t);
          sweeps.push({ id: `${tf}-SWS-${bar.t}`, tf, side: 'SELL_SIDE', level: lo.price, swingT: lo.t, t: bar.t, extreme: bar.l, close: bar.c, evidence: `Wick to ${fmt(bar.l)} below the swing low ${fmt(lo.price)}, close back above at ${fmt(bar.c)}: sell-side liquidity swept, no break.` });
        }
      }
    }
    for (const s of byConfirm.get(j) ?? []) { if (s.kind === 'HIGH') hi = s; else lo = s; }
  }
  /* provisional: only the forming candle, only while the close rule is on */
  const f = opts.forming;
  const a = atrAt(c.length - 1);
  if (f && opts.closeConfirm && a !== null) {
    if (hi && f.c > hi.price + opts.bosMinAtr * a) events.push(ev(f, hi, 'BULLISH', 'PROVISIONAL'));
    else if (lo && f.c < lo.price - opts.bosMinAtr * a) events.push(ev(f, lo, 'BEARISH', 'PROVISIONAL'));
  }
  return { events, sweeps, trendAfter: trend };
}

/** Uptrend = last swing high HH and last swing low HL; downtrend = LH and LL. */
export function trendFromSwings(swings: readonly Swing[]): TrendState {
  const highs = swings.filter(s => s.kind === 'HIGH'), lows = swings.filter(s => s.kind === 'LOW');
  const h = highs[highs.length - 1], l = lows[lows.length - 1];
  if (!h?.label || !l?.label) return 'UNKNOWN';
  if (h.label === 'HH' && l.label === 'HL') return 'UPTREND';
  if (h.label === 'LH' && l.label === 'LL') return 'DOWNTREND';
  return 'RANGE';
}

/**
 * Consolidation: the 20 closed bars before the last 3 span ≤ 4 ATR with no
 * external break inside. A close outside that box in the last 3 bars is a
 * range breakout; a breakout followed by a close back inside is a failed one.
 */
export function readRange(c: readonly Candle[], atr: number | null, events: readonly StructureEvent[], trend: TrendState): RangeRead {
  const W = 20, tail = 3;
  if (c.length < W + tail || atr === null || atr <= 0) return { state: 'UNKNOWN', high: null, low: null, bars: 0, evidence: 'Not enough closed candles or ATR for a range read.' };
  const box = c.slice(-(W + tail), -tail);
  const high = Math.max(...box.map(b => b.h)), low = Math.min(...box.map(b => b.l));
  const t0 = (box[0] as Candle).t, t1 = (box[box.length - 1] as Candle).t;
  const brokeInside = events.some(e => e.status === 'CONFIRMED' && e.t >= t0 && e.t <= t1);
  const width = (high - low) / atr;
  if (width > 4 || brokeInside) return { state: trend === 'UPTREND' || trend === 'DOWNTREND' ? 'TRENDING' : 'UNKNOWN', high: null, low: null, bars: 0, evidence: `The last ${W} bars span ${width.toFixed(1)} ATR${brokeInside ? ' and contain a structure break' : ''}: not a consolidation.` };
  const last = c.slice(-tail);
  const outIdx = last.findIndex(b => b.c > high || b.c < low);
  if (outIdx < 0) return { state: 'CONSOLIDATION', high, low, bars: W, evidence: `${W} bars inside ${fmt(low)}–${fmt(high)} (${width.toFixed(1)} ATR) with no break; the last ${tail} closes stay inside.` };
  const back = last.slice(outIdx + 1).some(b => b.c <= high && b.c >= low);
  const up = (last[outIdx] as Candle).c > high;
  return back
    ? { state: 'FAILED_BREAKOUT', high, low, bars: W, evidence: `A close ${up ? 'above' : 'below'} the ${W}-bar range ${fmt(low)}–${fmt(high)} was followed by a close back inside: failed breakout.` }
    : { state: 'RANGE_BREAKOUT', high, low, bars: W, evidence: `Close ${up ? 'above' : 'below'} the ${W}-bar range ${fmt(low)}–${fmt(high)} (${width.toFixed(1)} ATR wide): range breakout ${up ? 'upward' : 'downward'}.` };
}

export const fmt = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(2) : Math.abs(v) >= 1 ? v.toFixed(4) : v.toFixed(5));
export const iso = (t: number) => new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
