/*
 * Pro Scalper indicator pack: one set of indicator lines per timeframe,
 * computed from that timeframe's CLOSED candles with the app's shared
 * indicator library (chartdesk/indicators.ts — the same functions the Chart
 * Desk, Market State and the chart use). Nothing is re-implemented here; this
 * file only selects periods, memoises per closed-candle array and describes
 * each value (current, previous, direction, interpretation).
 */
import { adx, atr, avgRange, bollinger, ema, macd, momentum, parabolicSar, roc, rsi, sma, stochastic, type Line } from '../chartdesk/indicators.ts';
import type { Bar } from '../chartdesk/types.ts';
import type { MsTf } from '../marketstate/types.ts';
import type { Candle } from '../strategy/types.ts';
import type { Periods } from './config.ts';

export const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export const lastOf = (l: Line | undefined): number | null => { if (!l) return null; const v = l[l.length - 1]; return fin(v) ? v : null; };
export const backOf = (l: Line | undefined, k: number): number | null => { if (!l) return null; const v = l[l.length - 1 - k]; return fin(v) ? v : null; };

export interface PackLines {
  readonly closes: readonly number[];
  readonly ema9: Line; readonly ema20: Line; readonly ema50: Line; readonly ema100: Line; readonly ema200: Line;
  readonly sma50: Line; readonly sma200: Line;
  readonly rsi: Line;
  readonly macd: Line; readonly macdSignal: Line; readonly macdHist: Line;
  readonly stochK: Line; readonly stochD: Line;
  readonly mom: Line; readonly roc: Line;
  readonly atr: Line;
  readonly bbUpper: Line; readonly bbMid: Line; readonly bbLower: Line;
  readonly stdev: Line;
  readonly range: Line;
  readonly avgRange: Line;
  readonly adx: Line; readonly plusDi: Line; readonly minusDi: Line;
  readonly psar: Line;
}

export interface Pack {
  readonly tf: MsTf;
  readonly n: number;
  /** Open time (UTC s) of the newest closed candle the pack was computed from. */
  readonly lastT: number | null;
  readonly lines: PackLines;
  readonly key: string;
}

const memo = new WeakMap<readonly Candle[], Map<string, Pack>>();

/** The indicator lines of one timeframe (memoised per closed-candle array and parameter set: incremental across ticks). */
export function packOf(tf: MsTf, closed: readonly Candle[], P: Periods, ema200Period: number, sar: { step: number; max: number }): Pack {
  const key = JSON.stringify(P) + '|' + ema200Period + '|' + sar.step + '|' + sar.max;
  let m = memo.get(closed);
  if (!m) { m = new Map(); memo.set(closed, m); }
  const hit = m.get(key);
  if (hit && hit.tf === tf) return hit;
  const b = closed as readonly Bar[];
  const closes = closed.map(x => x.c);
  const md = macd(closes, P.macdFast, P.macdSlow, P.macdSignal);
  const st = stochastic(b, P.stochK, P.stochSmooth, P.stochD);
  const bb = bollinger(closes, P.bb, P.bbMult);
  /* population standard deviation of the close = Bollinger(n, 1) upper − mid (same library) */
  const sd1 = bollinger(closes, P.stdev, 1);
  const stdev: Line = sd1.upper.map((u, i) => (fin(u) && fin(sd1.mid[i]) ? u - (sd1.mid[i] as number) : null));
  const dmi = adx(b, P.adx);
  const lines: PackLines = {
    closes,
    ema9: ema(closes, 9), ema20: ema(closes, 20), ema50: ema(closes, 50), ema100: ema(closes, 100), ema200: ema(closes, ema200Period),
    sma50: sma(closes, 50).map((v, i) => (i >= 49 ? v : null)), sma200: sma(closes, 200).map((v, i) => (i >= 199 ? v : null)),
    rsi: rsi(closes, P.rsi),
    macd: md.line, macdSignal: md.signal, macdHist: md.hist,
    stochK: st.k, stochD: st.d,
    mom: momentum(closes, P.momentum), roc: roc(closes, P.roc),
    atr: atr(b, P.atr),
    bbUpper: bb.upper, bbMid: bb.mid, bbLower: bb.lower,
    stdev,
    range: closed.map(x => x.h - x.l),
    avgRange: avgRange(b, P.range),
    adx: dmi.adx, plusDi: dmi.plus, minusDi: dmi.minus,
    psar: parabolicSar(b, sar.step, sar.max)
  };
  const out: Pack = { tf, n: closed.length, lastT: closed.length ? (closed[closed.length - 1] as Candle).t : null, lines, key };
  m.set(key, out);
  return out;
}

export type Tone = 'bull' | 'bear' | 'neutral' | 'gold' | 'warn' | 'muted';
export type Slope = 'RISING' | 'FALLING' | 'FLAT' | 'N/A';

export interface IndReading {
  readonly key: string;
  readonly group: 'Trend' | 'Momentum' | 'Volatility' | 'Strength';
  readonly label: string;
  readonly tf: MsTf;
  readonly current: number | null;
  readonly previous: number | null;
  readonly direction: Slope;
  readonly interpretation: string;
  readonly tone: Tone;
  /** Open time (UTC s) of the candle the value was computed on. */
  readonly candleT: number | null;
  /** 'price' = format with the instrument digits; a number = fixed decimals. */
  readonly fmt: 'price' | number;
  /** Closed candles needed before the value exists. */
  readonly needs: number;
}

const slope = (cur: number | null, prev: number | null, eps = 0): Slope => (cur === null || prev === null ? 'N/A' : cur - prev > eps ? 'RISING' : prev - cur > eps ? 'FALLING' : 'FLAT');
const f = (v: number | null, d: number) => (v === null ? 'N/A' : v.toFixed(Math.max(0, Math.min(8, d))));

/** Every indicator of the pack as a described reading (shown in the indicator table). */
export function readingsOf(pack: Pack, P: Periods, th: { overbought: number; oversold: number; bull: number; bear: number; adxTrend: number; adxRange: number }, digits: number, ema200Period: number): IndReading[] {
  const L = pack.lines, out: IndReading[] = [];
  const close = pack.n ? (L.closes[pack.n - 1] as number) : null;
  const atrV = lastOf(L.atr);
  const add = (r: Omit<IndReading, 'tf' | 'candleT'>) => out.push({ ...r, tf: pack.tf, candleT: r.current === null ? null : pack.lastT });
  const unavailable = (needs: number) => `UNAVAILABLE — needs ${needs} closed candles, ${pack.n} available.`;
  const maRead = (key: string, label: string, line: Line, needs: number) => {
    const c = lastOf(line), p = backOf(line, 1);
    let interp = unavailable(needs), tone: Tone = 'muted';
    if (c !== null && close !== null) {
      const d = close - c, inAtr = atrV ? ` (${(d / atrV).toFixed(2)} ATR)` : '';
      interp = `Close ${d >= 0 ? 'above' : 'below'} by ${f(Math.abs(d), digits)}${inAtr}; average ${slope(c, p).toLowerCase()}.`;
      tone = d > 0 ? 'bull' : d < 0 ? 'bear' : 'neutral';
    }
    add({ key, group: 'Trend', label, current: c, previous: p, direction: slope(c, p), interpretation: interp, tone, fmt: 'price', needs });
  };
  maRead('ema9', 'EMA 9', L.ema9, 9); maRead('ema20', 'EMA 20', L.ema20, 20); maRead('ema50', 'EMA 50', L.ema50, 50);
  maRead('ema100', 'EMA 100', L.ema100, 100); maRead('ema200', `EMA ${ema200Period}`, L.ema200, ema200Period);
  maRead('sma50', 'SMA 50', L.sma50, 50); maRead('sma200', 'SMA 200', L.sma200, 200);

  { const c = lastOf(L.rsi), p = backOf(L.rsi, 1);
    const interp = c === null ? unavailable(P.rsi + 1) : c >= th.overbought ? `Overbought zone (≥ ${th.overbought}).` : c <= th.oversold ? `Oversold zone (≤ ${th.oversold}).` : c >= th.bull ? `Bullish momentum (≥ ${th.bull}).` : c <= th.bear ? `Bearish momentum (≤ ${th.bear}).` : `Neutral (${th.bear}–${th.bull}).`;
    const tone: Tone = c === null ? 'muted' : c >= th.overbought || c <= th.oversold ? 'warn' : c >= th.bull ? 'bull' : c <= th.bear ? 'bear' : 'neutral';
    add({ key: 'rsi', group: 'Momentum', label: `RSI ${P.rsi}`, current: c, previous: p, direction: slope(c, p), interpretation: interp, tone, fmt: 1, needs: P.rsi + 1 }); }

  { const l = lastOf(L.macd), s = lastOf(L.macdSignal), h = lastOf(L.macdHist), ph = backOf(L.macdHist, 1), pl = backOf(L.macd, 1), ps = backOf(L.macdSignal, 1);
    const needs = P.macdSlow + P.macdSignal;
    add({ key: 'macd', group: 'Momentum', label: `MACD ${P.macdFast}/${P.macdSlow}`, current: l, previous: pl, direction: slope(l, pl), interpretation: l === null || s === null ? unavailable(needs) : `Line ${l >= s ? 'above' : 'below'} signal, ${l >= 0 ? 'above' : 'below'} zero.`, tone: l === null || s === null ? 'muted' : l > s && l > 0 ? 'bull' : l < s && l < 0 ? 'bear' : 'neutral', fmt: 'price', needs });
    add({ key: 'macdSignal', group: 'Momentum', label: `MACD signal ${P.macdSignal}`, current: s, previous: ps, direction: slope(s, ps), interpretation: s === null ? unavailable(needs) : `EMA ${P.macdSignal} of the MACD line.`, tone: 'neutral', fmt: 'price', needs });
    add({ key: 'macdHist', group: 'Momentum', label: 'MACD histogram', current: h, previous: ph, direction: slope(h, ph), interpretation: h === null || ph === null ? unavailable(needs) : `${h >= 0 ? 'Positive' : 'Negative'} and ${Math.abs(h) > Math.abs(ph) ? 'expanding' : Math.abs(h) < Math.abs(ph) ? 'contracting' : 'unchanged'}.`, tone: h === null ? 'muted' : h > 0 ? 'bull' : h < 0 ? 'bear' : 'neutral', fmt: 'price', needs }); }

  { const k = lastOf(L.stochK), d = lastOf(L.stochD), pk = backOf(L.stochK, 1), pd = backOf(L.stochD, 1), needs = P.stochK + P.stochSmooth + P.stochD - 2;
    add({ key: 'stochK', group: 'Momentum', label: `Stochastic %K ${P.stochK}`, current: k, previous: pk, direction: slope(k, pk), interpretation: k === null || d === null ? unavailable(needs) : `${k >= 80 ? 'Overbought (≥ 80)' : k <= 20 ? 'Oversold (≤ 20)' : 'Mid-range'}; %K ${k >= d ? 'above' : 'below'} %D.`, tone: k === null ? 'muted' : k >= 80 || k <= 20 ? 'warn' : k >= (d ?? k) ? 'bull' : 'bear', fmt: 1, needs });
    add({ key: 'stochD', group: 'Momentum', label: `Stochastic %D ${P.stochD}`, current: d, previous: pd, direction: slope(d, pd), interpretation: d === null ? unavailable(needs) : `SMA ${P.stochD} of %K.`, tone: 'neutral', fmt: 1, needs }); }

  { const c = lastOf(L.mom), p = backOf(L.mom, 1);
    add({ key: 'mom', group: 'Momentum', label: `Momentum ${P.momentum}`, current: c, previous: p, direction: slope(c, p), interpretation: c === null ? unavailable(P.momentum + 1) : `Close ${c >= 0 ? 'higher' : 'lower'} than ${P.momentum} candles ago by ${f(Math.abs(c), digits)}.`, tone: c === null ? 'muted' : c > 0 ? 'bull' : c < 0 ? 'bear' : 'neutral', fmt: 'price', needs: P.momentum + 1 }); }
  { const c = lastOf(L.roc), p = backOf(L.roc, 1);
    add({ key: 'roc', group: 'Momentum', label: `ROC ${P.roc} (%)`, current: c, previous: p, direction: slope(c, p), interpretation: c === null ? unavailable(P.roc + 1) : `${c >= 0 ? '+' : ''}${c.toFixed(3)}% over ${P.roc} candles.`, tone: c === null ? 'muted' : c > 0 ? 'bull' : c < 0 ? 'bear' : 'neutral', fmt: 3, needs: P.roc + 1 }); }

  { const c = atrV, p = backOf(L.atr, 1);
    add({ key: 'atr', group: 'Volatility', label: `ATR ${P.atr}`, current: c, previous: p, direction: slope(c, p), interpretation: c === null || close === null ? unavailable(P.atr + 1) : `${((c / close) * 100).toFixed(3)}% of price per candle; ${slope(c, p) === 'RISING' ? 'expanding' : slope(c, p) === 'FALLING' ? 'contracting' : 'unchanged'}.`, tone: 'neutral', fmt: 'price', needs: P.atr + 1 }); }
  { const u = lastOf(L.bbUpper), lo = lastOf(L.bbLower), m = lastOf(L.bbMid), pu = backOf(L.bbUpper, 1), pl = backOf(L.bbLower, 1);
    const w = u !== null && lo !== null && m ? ((u - lo) / m) * 100 : null, pw = pu !== null && pl !== null && backOf(L.bbMid, 1) ? ((pu - pl) / (backOf(L.bbMid, 1) as number)) * 100 : null;
    const pb = u !== null && lo !== null && close !== null && u > lo ? (close - lo) / (u - lo) : null;
    add({ key: 'bbWidth', group: 'Volatility', label: `Bollinger ${P.bb}/${P.bbMult} width (%)`, current: w, previous: pw, direction: slope(w, pw), interpretation: w === null ? unavailable(P.bb) : `Bands ${f(lo, digits)} – ${f(u, digits)}; close at ${pb === null ? 'N/A' : (pb * 100).toFixed(0) + '%'} of the band (%B).`, tone: pb === null ? 'muted' : pb > 1 || pb < 0 ? 'warn' : 'neutral', fmt: 3, needs: P.bb }); }
  { const c = lastOf(L.stdev), p = backOf(L.stdev, 1);
    add({ key: 'stdev', group: 'Volatility', label: `Std. deviation ${P.stdev}`, current: c, previous: p, direction: slope(c, p), interpretation: c === null ? unavailable(P.stdev) : `Population standard deviation of the last ${P.stdev} closes.`, tone: 'neutral', fmt: 'price', needs: P.stdev }); }
  { const avg = lastOf(L.avgRange);
    const cur = lastOf(L.range), prev = backOf(L.range, 1);
    add({ key: 'range', group: 'Volatility', label: `Candle range (avg ${P.range})`, current: cur, previous: prev, direction: slope(cur, prev), interpretation: cur === null || avg === null ? unavailable(P.range) : `Newest closed range ${f(cur, digits)} = ${(cur / avg).toFixed(2)}× the ${P.range}-candle average ${f(avg, digits)}.`, tone: cur !== null && avg !== null && cur > 2 * avg ? 'warn' : 'neutral', fmt: 'price', needs: P.range }); }

  { const a = lastOf(L.adx), pa = backOf(L.adx, 1), p = lastOf(L.plusDi), m = lastOf(L.minusDi), needs = 2 * P.adx;
    add({ key: 'adx', group: 'Strength', label: `ADX ${P.adx}`, current: a, previous: pa, direction: slope(a, pa), interpretation: a === null ? unavailable(needs) : `${a >= th.adxTrend ? `Trending (≥ ${th.adxTrend})` : a < th.adxRange ? `Ranging (< ${th.adxRange})` : 'Developing'}; ${p !== null && m !== null ? (p >= m ? '+DI leads' : '−DI leads') : 'DMI N/A'}.`, tone: a === null ? 'muted' : a >= th.adxTrend ? (p !== null && m !== null && p >= m ? 'bull' : 'bear') : 'neutral', fmt: 1, needs });
    add({ key: 'plusDi', group: 'Strength', label: '+DI', current: p, previous: backOf(L.plusDi, 1), direction: slope(p, backOf(L.plusDi, 1)), interpretation: p === null ? unavailable(needs) : 'Directional movement up (Wilder).', tone: 'bull', fmt: 1, needs });
    add({ key: 'minusDi', group: 'Strength', label: '−DI', current: m, previous: backOf(L.minusDi, 1), direction: slope(m, backOf(L.minusDi, 1)), interpretation: m === null ? unavailable(needs) : 'Directional movement down (Wilder).', tone: 'bear', fmt: 1, needs }); }

  { const c = lastOf(L.psar), p = backOf(L.psar, 1);
    add({ key: 'psar', group: 'Trend', label: 'Parabolic SAR', current: c, previous: p, direction: slope(c, p), interpretation: c === null || close === null ? unavailable(3) : `SAR ${c < close ? 'below' : 'above'} the close (${c < close ? 'bullish' : 'bearish'} state).`, tone: c === null || close === null ? 'muted' : c < close ? 'bull' : 'bear', fmt: 'price', needs: 3 }); }
  return out;
}
