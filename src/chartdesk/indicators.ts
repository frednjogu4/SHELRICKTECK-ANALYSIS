/*
 * Chart Desk indicators — pure functions of candles, standard textbook
 * definitions (Wilder smoothing where the original indicator uses it). Every
 * series is aligned to the candles; a value is null until enough candles
 * exist. Volume-based indicators return UNAVAILABLE when the provider sends no
 * volume (Deriv public candles carry none; MT5 sends tick volume, labelled as
 * such) — they are never computed from a substitute.
 *
 * Results are memoised per (candles array, indicator, parameters).
 */
import type { Bar, IndKind, IndicatorInst } from './types.ts';

export type Line = (number | null)[];

export interface IndParam { readonly key: string; readonly label: string; readonly min: number; readonly max: number; readonly step: number; readonly def: number }
export interface IndDef {
  readonly kind: IndKind;
  readonly label: string;
  readonly place: 'overlay' | 'pane';
  readonly needsVolume: boolean;
  readonly params: readonly IndParam[];
  readonly color: string;
  /** Fixed reference levels drawn in the pane (RSI 30/70 …). */
  readonly levels?: readonly number[];
  readonly doc: string;
}

const P = (key: string, label: string, min: number, max: number, def: number, step = 1): IndParam => ({ key, label, min, max, step, def });

export const IND_DEFS: Readonly<Record<IndKind, IndDef>> = {
  EMA: { kind: 'EMA', label: 'Exponential moving average', place: 'overlay', needsVolume: false, params: [P('period', 'Period', 1, 500, 20)], color: '#E0B45C', doc: 'EMA of the close; seeded with the simple average of the first period.' },
  SMA: { kind: 'SMA', label: 'Simple moving average', place: 'overlay', needsVolume: false, params: [P('period', 'Period', 1, 500, 50)], color: '#7FA7FF', doc: 'Arithmetic mean of the last N closes.' },
  BB: { kind: 'BB', label: 'Bollinger Bands', place: 'overlay', needsVolume: false, params: [P('period', 'Period', 2, 200, 20), P('mult', 'Std. deviations', 0.5, 5, 2, 0.1)], color: '#8B95A7', doc: 'SMA ± k population standard deviations of the close.' },
  KC: { kind: 'KC', label: 'Keltner Channels', place: 'overlay', needsVolume: false, params: [P('period', 'EMA period', 2, 200, 20), P('atr', 'ATR period', 2, 100, 10), P('mult', 'ATR multiple', 0.5, 5, 2, 0.1)], color: '#B58CFF', doc: 'EMA of the close ± k × ATR (Wilder).' },
  SAR: { kind: 'SAR', label: 'Parabolic SAR', place: 'overlay', needsVolume: false, params: [P('step', 'Step', 0.005, 0.1, 0.02, 0.005), P('max', 'Maximum', 0.05, 0.5, 0.2, 0.01)], color: '#F4F6FA', doc: 'Wilder\'s stop-and-reverse with acceleration step / maximum.' },
  ICHI: { kind: 'ICHI', label: 'Ichimoku Kinko Hyo', place: 'overlay', needsVolume: false, params: [P('tenkan', 'Conversion', 2, 100, 9), P('kijun', 'Base', 2, 200, 26), P('senkou', 'Span B', 2, 300, 52)], color: '#5FC9E0', doc: 'Conversion / base lines (mid of high-low), spans A/B shifted forward by the base period, lagging span shifted back.' },
  VWAP: { kind: 'VWAP', label: 'VWAP (daily, UTC)', place: 'overlay', needsVolume: true, params: [], color: '#FF9F5A', doc: 'Σ(typical price × volume) / Σ volume, reset at 00:00 UTC. Needs provider volume.' },
  VPROFILE: { kind: 'VPROFILE', label: 'Volume profile (visible range)', place: 'overlay', needsVolume: true, params: [P('rows', 'Rows', 10, 100, 32)], color: '#8B95A7', doc: 'Volume of each visible candle spread evenly over its high-low range, binned by price. Needs provider volume.' },
  RSI: { kind: 'RSI', label: 'Relative Strength Index', place: 'pane', needsVolume: false, params: [P('period', 'Period', 2, 100, 14)], color: '#B58CFF', levels: [30, 50, 70], doc: 'Wilder RSI of the close.' },
  MACD: { kind: 'MACD', label: 'MACD', place: 'pane', needsVolume: false, params: [P('fast', 'Fast', 2, 100, 12), P('slow', 'Slow', 3, 200, 26), P('signal', 'Signal', 2, 100, 9)], color: '#5FC9E0', levels: [0], doc: 'EMA(fast) − EMA(slow); signal = EMA of MACD; histogram = MACD − signal.' },
  STOCH: { kind: 'STOCH', label: 'Stochastic', place: 'pane', needsVolume: false, params: [P('k', '%K period', 2, 100, 14), P('smooth', '%K smoothing', 1, 20, 3), P('d', '%D period', 1, 20, 3)], color: '#E0B45C', levels: [20, 80], doc: 'Slow stochastic: %K = SMA(smoothing) of 100 × (close − lowest low) / (highest high − lowest low); %D = SMA of %K.' },
  MOM: { kind: 'MOM', label: 'Momentum', place: 'pane', needsVolume: false, params: [P('period', 'Period', 1, 200, 10)], color: '#7FA7FF', levels: [0], doc: 'Close − close N candles ago.' },
  ROC: { kind: 'ROC', label: 'Rate of change', place: 'pane', needsVolume: false, params: [P('period', 'Period', 1, 200, 12)], color: '#5FC9E0', levels: [0], doc: '100 × (close − close N ago) / close N ago.' },
  CCI: { kind: 'CCI', label: 'Commodity Channel Index', place: 'pane', needsVolume: false, params: [P('period', 'Period', 2, 200, 20)], color: '#FF9F5A', levels: [-100, 0, 100], doc: '(typical price − SMA) / (0.015 × mean absolute deviation).' },
  ATR: { kind: 'ATR', label: 'Average True Range', place: 'pane', needsVolume: false, params: [P('period', 'Period', 1, 200, 14)], color: '#E0B45C', doc: 'Wilder average of the true range.' },
  ADR: { kind: 'ADR', label: 'Average range', place: 'pane', needsVolume: false, params: [P('period', 'Period', 1, 200, 14)], color: '#8B95A7', doc: 'Simple average of high − low over N candles (on D1: average daily range).' },
  ADX: { kind: 'ADX', label: 'ADX / DMI', place: 'pane', needsVolume: false, params: [P('period', 'Period', 2, 100, 14)], color: '#F4F6FA', levels: [20, 25], doc: 'Wilder +DI, −DI and ADX.' },
  VOL: { kind: 'VOL', label: 'Volume + volume SMA', place: 'pane', needsVolume: true, params: [P('sma', 'SMA period', 1, 200, 20)], color: '#8B95A7', doc: 'Provider volume per candle (MT5: tick volume) and its simple average.' },
  OBV: { kind: 'OBV', label: 'On-balance volume', place: 'pane', needsVolume: true, params: [], color: '#5FC9E0', doc: 'Cumulative volume added on up closes, subtracted on down closes. Needs provider volume.' }
};

export const PRESETS: readonly { readonly label: string; readonly kind: IndKind; readonly params: Record<string, number>; readonly color: string }[] = [
  { label: 'EMA 9', kind: 'EMA', params: { period: 9 }, color: '#F4F6FA' },
  { label: 'EMA 20', kind: 'EMA', params: { period: 20 }, color: '#E0B45C' },
  { label: 'EMA 50', kind: 'EMA', params: { period: 50 }, color: '#5FC9E0' },
  { label: 'EMA 100', kind: 'EMA', params: { period: 100 }, color: '#B58CFF' },
  { label: 'EMA 200', kind: 'EMA', params: { period: 200 }, color: '#F0616D' },
  { label: 'SMA 20', kind: 'SMA', params: { period: 20 }, color: '#FFD08A' },
  { label: 'SMA 50', kind: 'SMA', params: { period: 50 }, color: '#7FA7FF' },
  { label: 'SMA 200', kind: 'SMA', params: { period: 200 }, color: '#FF7FA7' }
];

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function sma(v: readonly number[], n: number): Line {
  const out: Line = new Array(v.length).fill(null);
  let s = 0;
  for (let i = 0; i < v.length; i++) { s += v[i] as number; if (i >= n) s -= v[i - n] as number; if (i >= n - 1) out[i] = s / n; }
  return out;
}
export function ema(v: readonly number[], n: number): Line {
  const out: Line = new Array(v.length).fill(null);
  if (v.length < n || n < 1) return out;
  const k = 2 / (n + 1);
  let prev = 0;
  for (let i = 0; i < n; i++) prev += v[i] as number;
  prev /= n; out[n - 1] = prev;
  for (let i = n; i < v.length; i++) { prev = (v[i] as number) * k + prev * (1 - k); out[i] = prev; }
  return out;
}
/** EMA over a series with leading nulls (MACD signal line). */
function emaOfLine(v: Line, n: number): Line {
  const start = v.findIndex(fin);
  const out: Line = new Array(v.length).fill(null);
  if (start < 0) return out;
  const tail = ema(v.slice(start).map(x => (fin(x) ? x : 0)), n);
  tail.forEach((x, i) => { out[start + i] = x; });
  return out;
}
function smaOfLine(v: Line, n: number): Line {
  const start = v.findIndex(fin);
  const out: Line = new Array(v.length).fill(null);
  if (start < 0) return out;
  sma(v.slice(start).map(x => (fin(x) ? x : 0)), n).forEach((x, i) => { out[start + i] = x; });
  return out;
}
/** Wilder smoothing (RMA) seeded with the simple average. */
function rma(v: readonly number[], n: number, from = 0): Line {
  const out: Line = new Array(v.length).fill(null);
  if (v.length - from < n) return out;
  let prev = 0;
  for (let i = from; i < from + n; i++) prev += v[i] as number;
  prev /= n; out[from + n - 1] = prev;
  for (let i = from + n; i < v.length; i++) { prev = (prev * (n - 1) + (v[i] as number)) / n; out[i] = prev; }
  return out;
}
export function trueRange(b: readonly Bar[]): number[] {
  return b.map((x, i) => (i === 0 ? x.h - x.l : Math.max(x.h - x.l, Math.abs(x.h - (b[i - 1] as Bar).c), Math.abs(x.l - (b[i - 1] as Bar).c))));
}
/* Canonical alignment (server/lib/indicators.js): TR[0] is the first candle's high-low (there is
 * no previous close), the seed is the mean of TR[0..n-1] and the first ATR value sits at index
 * n-1 — the documented Wilder convention (TradingView ta.atr), verified against independent
 * hand/reference calculations in tests/platform/proscalper-engine.test.mjs. ADX below keeps its
 * own bar-1 anchoring for TR/+DM/-DM smoothing: directional movement has no bar-0 value. */
export function atr(b: readonly Bar[], n: number): Line { return rma(trueRange(b), n, 0); }
export function rsi(c: readonly number[], n: number): Line {
  const out: Line = new Array(c.length).fill(null);
  if (c.length <= n) return out;
  let g = 0, l = 0;
  for (let i = 1; i <= n; i++) { const d = (c[i] as number) - (c[i - 1] as number); if (d > 0) g += d; else l -= d; }
  g /= n; l /= n;
  /* A market that has not moved has no direction: 50, as in server/lib/indicators.js. It is not 100 (overbought). */
  const value = (): number => (l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l));
  out[n] = value();
  for (let i = n + 1; i < c.length; i++) {
    const d = (c[i] as number) - (c[i - 1] as number);
    g = (g * (n - 1) + Math.max(d, 0)) / n; l = (l * (n - 1) + Math.max(-d, 0)) / n;
    out[i] = value();
  }
  return out;
}
export function macd(c: readonly number[], f: number, s: number, sig: number): { line: Line; signal: Line; hist: Line } {
  const a = ema(c, f), b = ema(c, s);
  const line: Line = c.map((_, i) => (fin(a[i]) && fin(b[i]) ? (a[i] as number) - (b[i] as number) : null));
  const signal = emaOfLine(line, sig);
  const hist: Line = line.map((x, i) => (fin(x) && fin(signal[i]) ? x - (signal[i] as number) : null));
  return { line, signal, hist };
}
export function bollinger(c: readonly number[], n: number, k: number): { upper: Line; mid: Line; lower: Line } {
  const mid = sma(c, n);
  const upper: Line = new Array(c.length).fill(null), lower: Line = new Array(c.length).fill(null);
  for (let i = n - 1; i < c.length; i++) {
    const m = mid[i] as number;
    let s = 0;
    for (let j = i - n + 1; j <= i; j++) s += ((c[j] as number) - m) ** 2;
    const sd = Math.sqrt(s / n);
    upper[i] = m + k * sd; lower[i] = m - k * sd;
  }
  return { upper, mid, lower };
}
export function keltner(b: readonly Bar[], n: number, an: number, k: number): { upper: Line; mid: Line; lower: Line } {
  const mid = ema(b.map(x => x.c), n), a = atr(b, an);
  return {
    mid,
    upper: mid.map((m, i) => (fin(m) && fin(a[i]) ? m + k * (a[i] as number) : null)),
    lower: mid.map((m, i) => (fin(m) && fin(a[i]) ? m - k * (a[i] as number) : null))
  };
}
function highest(b: readonly Bar[], i: number, n: number): number { let h = -Infinity; for (let j = Math.max(0, i - n + 1); j <= i; j++) h = Math.max(h, (b[j] as Bar).h); return h; }
function lowest(b: readonly Bar[], i: number, n: number): number { let l = Infinity; for (let j = Math.max(0, i - n + 1); j <= i; j++) l = Math.min(l, (b[j] as Bar).l); return l; }
export function stochastic(b: readonly Bar[], kn: number, smooth: number, dn: number): { k: Line; d: Line } {
  const raw: Line = b.map((x, i) => {
    if (i < kn - 1) return null;
    const h = highest(b, i, kn), l = lowest(b, i, kn);
    return h === l ? 50 : (100 * (x.c - l)) / (h - l);
  });
  const k = smaOfLine(raw, smooth);
  return { k, d: smaOfLine(k, dn) };
}
export function momentum(c: readonly number[], n: number): Line { return c.map((x, i) => (i >= n ? x - (c[i - n] as number) : null)); }
export function roc(c: readonly number[], n: number): Line { return c.map((x, i) => (i >= n && (c[i - n] as number) !== 0 ? (100 * (x - (c[i - n] as number))) / (c[i - n] as number) : null)); }
export function cci(b: readonly Bar[], n: number): Line {
  const tp = b.map(x => (x.h + x.l + x.c) / 3);
  const m = sma(tp, n);
  return tp.map((x, i) => {
    if (!fin(m[i])) return null;
    let md = 0;
    for (let j = i - n + 1; j <= i; j++) md += Math.abs((tp[j] as number) - (m[i] as number));
    md /= n;
    return md === 0 ? 0 : (x - (m[i] as number)) / (0.015 * md);
  });
}
export function avgRange(b: readonly Bar[], n: number): Line { return sma(b.map(x => x.h - x.l), n); }
export function adx(b: readonly Bar[], n: number): { adx: Line; plus: Line; minus: Line } {
  const len = b.length;
  const plusDm: number[] = [0], minusDm: number[] = [0];
  for (let i = 1; i < len; i++) {
    const up = (b[i] as Bar).h - (b[i - 1] as Bar).h, dn = (b[i - 1] as Bar).l - (b[i] as Bar).l;
    plusDm.push(up > dn && up > 0 ? up : 0); minusDm.push(dn > up && dn > 0 ? dn : 0);
  }
  const tr = trueRange(b);
  const trS = rma(tr, n, 1), pS = rma(plusDm, n, 1), mS = rma(minusDm, n, 1);
  const plus: Line = trS.map((t, i) => (fin(t) && t > 0 && fin(pS[i]) ? (100 * (pS[i] as number)) / t : null));
  const minus: Line = trS.map((t, i) => (fin(t) && t > 0 && fin(mS[i]) ? (100 * (mS[i] as number)) / t : null));
  const dx: Line = plus.map((p, i) => (fin(p) && fin(minus[i]) && p + (minus[i] as number) > 0 ? (100 * Math.abs(p - (minus[i] as number))) / (p + (minus[i] as number)) : null));
  const start = dx.findIndex(fin);
  const out: Line = new Array(len).fill(null);
  if (start >= 0) rma(dx.slice(start).map(x => x as number), n).forEach((x, i) => { out[start + i] = x; });
  return { adx: out, plus, minus };
}
export function parabolicSar(b: readonly Bar[], step: number, max: number): Line {
  const out: Line = new Array(b.length).fill(null);
  if (b.length < 3) return out;
  let up = (b[1] as Bar).c >= (b[0] as Bar).c;
  let sar = up ? Math.min((b[0] as Bar).l, (b[1] as Bar).l) : Math.max((b[0] as Bar).h, (b[1] as Bar).h);
  let ep = up ? Math.max((b[0] as Bar).h, (b[1] as Bar).h) : Math.min((b[0] as Bar).l, (b[1] as Bar).l);
  let af = step;
  for (let i = 2; i < b.length; i++) {
    const x = b[i] as Bar, p1 = b[i - 1] as Bar, p2 = b[i - 2] as Bar;
    sar = sar + af * (ep - sar);
    if (up) {
      sar = Math.min(sar, p1.l, p2.l);
      if (x.l < sar) { up = false; sar = ep; ep = x.l; af = step; }
      else if (x.h > ep) { ep = x.h; af = Math.min(max, af + step); }
    } else {
      sar = Math.max(sar, p1.h, p2.h);
      if (x.h > sar) { up = true; sar = ep; ep = x.h; af = step; }
      else if (x.l < ep) { ep = x.l; af = Math.min(max, af + step); }
    }
    out[i] = sar;
  }
  return out;
}
/** Ichimoku lines aligned to candle index; spans are returned for index i + shift (array is longer by `kijun`). */
export function ichimoku(b: readonly Bar[], tn: number, kn: number, sn: number): { tenkan: Line; kijun: Line; spanA: Line; spanB: Line; lagging: Line; shift: number } {
  const mid = (i: number, n: number) => (i >= n - 1 ? (highest(b, i, n) + lowest(b, i, n)) / 2 : null);
  const tenkan: Line = b.map((_, i) => mid(i, tn));
  const kijun: Line = b.map((_, i) => mid(i, kn));
  const spanA: Line = new Array(b.length + kn).fill(null), spanB: Line = new Array(b.length + kn).fill(null);
  for (let i = 0; i < b.length; i++) {
    if (fin(tenkan[i]) && fin(kijun[i])) spanA[i + kn] = ((tenkan[i] as number) + (kijun[i] as number)) / 2;
    const m = mid(i, sn); if (fin(m)) spanB[i + kn] = m;
  }
  const lagging: Line = b.map((_, i) => (i + kn < b.length ? (b[i + kn] as Bar).c : null));
  return { tenkan, kijun, spanA, spanB, lagging, shift: kn };
}
export function vwap(b: readonly Bar[]): Line {
  let day = -1, pv = 0, vv = 0;
  return b.map(x => {
    const d = Math.floor(x.t / 86400);
    if (d !== day) { day = d; pv = 0; vv = 0; }
    if (!fin(x.v)) return null;
    pv += ((x.h + x.l + x.c) / 3) * x.v; vv += x.v;
    return vv > 0 ? pv / vv : null;
  });
}
export function obv(b: readonly Bar[]): Line {
  let s = 0;
  return b.map((x, i) => {
    if (!fin(x.v)) return null;
    if (i > 0) { const p = (b[i - 1] as Bar).c; s += x.c > p ? x.v : x.c < p ? -x.v : 0; }
    return s;
  });
}
export function volumeProfile(b: readonly Bar[], from: number, to: number, rows: number): { lo: number; hi: number; bins: number[]; poc: number } | null {
  const seg = b.slice(Math.max(0, from), Math.min(b.length, to + 1)).filter(x => fin(x.v));
  if (!seg.length) return null;
  const lo = Math.min(...seg.map(x => x.l)), hi = Math.max(...seg.map(x => x.h));
  if (!(hi > lo)) return null;
  const bins = new Array(rows).fill(0) as number[];
  const step = (hi - lo) / rows;
  for (const x of seg) {
    const a = Math.max(0, Math.min(rows - 1, Math.floor((x.l - lo) / step))), z = Math.max(0, Math.min(rows - 1, Math.floor((x.h - lo) / step)));
    const share = (x.v as number) / (z - a + 1);
    for (let k = a; k <= z; k++) bins[k] = (bins[k] as number) + share;
  }
  let poc = 0; bins.forEach((v, i) => { if (v > (bins[poc] as number)) poc = i; });
  return { lo, hi, bins, poc: lo + (poc + 0.5) * step };
}
export function heikinAshi(b: readonly Bar[]): Bar[] {
  const out: Bar[] = [];
  for (let i = 0; i < b.length; i++) {
    const x = b[i] as Bar;
    const c = (x.o + x.h + x.l + x.c) / 4;
    const o = i === 0 ? (x.o + x.c) / 2 : ((out[i - 1] as Bar).o + (out[i - 1] as Bar).c) / 2;
    out.push({ t: x.t, o, h: Math.max(x.h, o, c), l: Math.min(x.l, o, c), c, v: x.v });
  }
  return out;
}

/** Output of one indicator instance: named lines, or UNAVAILABLE with the reason. */
export interface IndOut { readonly lines: Readonly<Record<string, Line>>; readonly unavailable: string | null; readonly shift?: number }

export function hasVolume(b: readonly Bar[]): boolean { return b.length > 0 && b.every(x => fin(x.v)); }

export function paramOf(inst: IndicatorInst, key: string): number {
  const d = IND_DEFS[inst.kind].params.find(p => p.key === key);
  const v = inst.params[key];
  if (!d) return fin(v) ? v : 0;
  return fin(v) ? Math.min(d.max, Math.max(d.min, v)) : d.def;
}

const memo = new WeakMap<readonly Bar[], Map<string, IndOut>>();

/** Compute one indicator over the candles (memoised per candles array). */
export function compute(b: readonly Bar[], inst: IndicatorInst): IndOut {
  const key = inst.kind + ':' + IND_DEFS[inst.kind].params.map(p => paramOf(inst, p.key)).join(',');
  let m = memo.get(b);
  if (!m) { m = new Map(); memo.set(b, m); }
  const hit = m.get(key);
  if (hit) return hit;
  const out = computeRaw(b, inst);
  m.set(key, out);
  return out;
}

function computeRaw(b: readonly Bar[], inst: IndicatorInst): IndOut {
  const p = (k: string) => paramOf(inst, k);
  const c = b.map(x => x.c);
  if (IND_DEFS[inst.kind].needsVolume && !hasVolume(b)) return { lines: {}, unavailable: 'UNAVAILABLE — this provider sends no volume for these candles (Deriv public candles carry none; connect the MT5 bridge for broker tick volume).' };
  switch (inst.kind) {
    case 'EMA': return { lines: { ema: ema(c, p('period')) }, unavailable: null };
    case 'SMA': return { lines: { sma: sma(c, p('period')) }, unavailable: null };
    case 'BB': { const r = bollinger(c, p('period'), p('mult')); return { lines: { upper: r.upper, mid: r.mid, lower: r.lower }, unavailable: null }; }
    case 'KC': { const r = keltner(b, p('period'), p('atr'), p('mult')); return { lines: { upper: r.upper, mid: r.mid, lower: r.lower }, unavailable: null }; }
    case 'SAR': return { lines: { sar: parabolicSar(b, p('step'), p('max')) }, unavailable: null };
    case 'ICHI': { const r = ichimoku(b, p('tenkan'), p('kijun'), p('senkou')); return { lines: { tenkan: r.tenkan, kijun: r.kijun, spanA: r.spanA, spanB: r.spanB, lagging: r.lagging }, unavailable: null, shift: r.shift }; }
    case 'VWAP': return { lines: { vwap: vwap(b) }, unavailable: null };
    case 'VPROFILE': return { lines: {}, unavailable: null };
    case 'RSI': return { lines: { rsi: rsi(c, p('period')) }, unavailable: null };
    case 'MACD': { const r = macd(c, p('fast'), p('slow'), p('signal')); return { lines: { macd: r.line, signal: r.signal, hist: r.hist }, unavailable: null }; }
    case 'STOCH': { const r = stochastic(b, p('k'), p('smooth'), p('d')); return { lines: { k: r.k, d: r.d }, unavailable: null }; }
    case 'MOM': return { lines: { mom: momentum(c, p('period')) }, unavailable: null };
    case 'ROC': return { lines: { roc: roc(c, p('period')) }, unavailable: null };
    case 'CCI': return { lines: { cci: cci(b, p('period')) }, unavailable: null };
    case 'ATR': return { lines: { atr: atr(b, p('period')) }, unavailable: null };
    case 'ADR': return { lines: { adr: avgRange(b, p('period')) }, unavailable: null };
    case 'ADX': { const r = adx(b, p('period')); return { lines: { adx: r.adx, plus: r.plus, minus: r.minus }, unavailable: null }; }
    case 'VOL': { const v = b.map(x => x.v as number); return { lines: { vol: v, sma: sma(v, p('sma')) }, unavailable: null }; }
    case 'OBV': return { lines: { obv: obv(b) }, unavailable: null };
  }
}

/** Short legend label, e.g. "EMA 20", "BB 20 2". */
export function indLabel(inst: IndicatorInst): string {
  const d = IND_DEFS[inst.kind];
  const ps = d.params.map(x => paramOf(inst, x.key));
  return inst.kind + (ps.length ? ' ' + ps.join(' ') : '');
}

let seq = 0;
export function newIndicator(kind: IndKind, params: Record<string, number> = {}, color?: string): IndicatorInst {
  const d = IND_DEFS[kind];
  const full: Record<string, number> = {};
  for (const x of d.params) full[x.key] = fin(params[x.key]) ? Math.min(x.max, Math.max(x.min, params[x.key] as number)) : x.def;
  seq = (seq + 1) % 1e6;
  return { id: `ind-${Date.now().toString(36)}-${seq.toString(36)}`, kind, params: full, color: color && /^#[0-9a-f]{6}$/i.test(color) ? color : d.color, visible: true };
}
