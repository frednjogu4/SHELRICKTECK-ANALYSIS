/*
 * Indicator series for the Command Centre chart.
 *
 * The same formulas as server/lib/indicators.js and src/signalanalyzermodel.js
 * (SMA-seeded EMA, Wilder RSI and ATR, MACD 12/26/9, Bollinger 20 / 2σ
 * population). They are used only where the engine does not already supply
 * the series: the ATR sub-pane and weekly (W1) bars, which the engine does not
 * analyse. tests/platform/command-centre-terminal.test.mjs checks that these
 * series equal the engine's on the same candles.
 */
import type { ChartBar, RawCandle } from './types.ts';
export { maStrategy, maStrategyText, type MaStrategy } from '../../server/lib/mastrategy.js';

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** SMA-seeded EMA aligned to the input (null until `period` values exist). */
export function emaSeries(values: readonly number[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array<number | null>(values.length).fill(null);
  if (period <= 0 || values.length < period || !values.every(finite)) return out;
  const k = 2 / (period + 1);
  let prev = 0;
  for (let i = 0; i < period; i++) prev += values[i] as number;
  prev /= period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) { prev = (values[i] as number) * k + prev * (1 - k); out[i] = prev; }
  return out;
}

/** Wilder RSI aligned to the closes. */
export function rsiSeries(closes: readonly number[], period = 14): (number | null)[] {
  const out: (number | null)[] = new Array<number | null>(closes.length).fill(null);
  if (closes.length < period + 1 || !closes.every(finite)) return out;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) { const ch = (closes[i] as number) - (closes[i - 1] as number); if (ch > 0) gain += ch; else loss -= ch; }
  gain /= period; loss /= period;
  const value = () => (gain === 0 && loss === 0 ? 50 : loss === 0 ? 100 : gain === 0 ? 0 : 100 - 100 / (1 + gain / loss));
  out[period] = value();
  for (let i = period + 1; i < closes.length; i++) {
    const ch = (closes[i] as number) - (closes[i - 1] as number);
    gain = (gain * (period - 1) + Math.max(ch, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-ch, 0)) / period;
    out[i] = value();
  }
  return out;
}

/** MACD line, signal and histogram aligned to the closes. */
export function macdSeries(closes: readonly number[], fast = 12, slow = 26, signal = 9): { line: (number | null)[]; signal: (number | null)[]; histogram: (number | null)[] } {
  const n = closes.length;
  const f = emaSeries(closes, fast), s = emaSeries(closes, slow);
  const line: (number | null)[] = new Array<number | null>(n).fill(null);
  for (let i = 0; i < n; i++) { const a = f[i], b = s[i]; if (a !== null && a !== undefined && b !== null && b !== undefined) line[i] = a - b; }
  const start = line.findIndex(v => v !== null);
  const sig: (number | null)[] = new Array<number | null>(n).fill(null);
  if (start >= 0) {
    const tail = line.slice(start) as number[];
    const e = emaSeries(tail, signal);
    e.forEach((v, i) => { sig[start + i] = v; });
  }
  const histogram = line.map((v, i) => { const g = sig[i]; return v !== null && g !== null && g !== undefined ? v - g : null; });
  return { line, signal: sig, histogram };
}

/** Bollinger Bands (SMA 20 ± 2 population standard deviations). */
export function bollingerSeries(closes: readonly number[], period = 20, mult = 2): { upper: (number | null)[]; mid: (number | null)[]; lower: (number | null)[] } {
  const n = closes.length;
  const upper: (number | null)[] = new Array<number | null>(n).fill(null), mid = upper.slice(), lower = upper.slice();
  for (let i = period - 1; i < n; i++) {
    const slice = closes.slice(i - period + 1, i + 1);
    const m = slice.reduce((a, b) => a + b, 0) / period;
    const sd = Math.sqrt(slice.reduce((a, v) => a + (v - m) * (v - m), 0) / period);
    mid[i] = m; upper[i] = m + sd * mult; lower[i] = m - sd * mult;
  }
  return { upper, mid, lower };
}

/** Wilder ATR aligned to the bars. Documented convention (aligned with server/lib/indicators.js
 * atr()): TR[0] is the first bar's high-low; seed = mean of the first `period` true ranges, first
 * value at bar period − 1; then Wilder smoothing. */
export function atrSeries(bars: readonly { h: number; l: number; c: number }[], period = 14): (number | null)[] {
  const out: (number | null)[] = new Array<number | null>(bars.length).fill(null);
  if (bars.length < period) return out;
  const tr = (i: number): number => {
    const b = bars[i] as { h: number; l: number; c: number };
    if (i === 0) return b.h - b.l;
    const p = (bars[i - 1] as { c: number }).c;
    return Math.max(b.h - b.l, Math.abs(b.h - p), Math.abs(b.l - p));
  };
  let value = 0;
  for (let i = 0; i < period; i++) value += tr(i);
  value /= period;
  out[period - 1] = value;
  for (let i = period; i < bars.length; i++) { value = (value * (period - 1) + tr(i)) / period; out[i] = value; }
  return out;
}

/** Attach Wilder ATR(14) to chart bars that do not carry it. */
export function withAtr(bars: readonly ChartBar[]): ChartBar[] {
  const a = atrSeries(bars);
  const closes = bars.map(b => b.c);
  const e9 = emaSeries(closes, 9), e21 = emaSeries(closes, 21);
  return bars.map((b, i) => ({ ...b, atr: a[i] ?? null, ema9: e9[i] ?? null, ema21: e21[i] ?? null }));
}

/**
 * Weekly bars from verified daily candles. A week runs Monday 00:00 UTC to
 * the next Monday; the newest week is dropped while it is still open, so
 * every bar is a finished week. Open = first daily open, close = last daily
 * close, high / low = extremes. Nothing is interpolated.
 */
export function weeklyFromDaily(daily: readonly RawCandle[], nowSec: number): RawCandle[] {
  const weeks = new Map<number, RawCandle>();
  const sorted = daily.filter(c => c && [c.time, c.open, c.high, c.low, c.close].every(finite) && c.high >= c.low).slice().sort((a, b) => a.time - b.time);
  for (const c of sorted) {
    const day = Math.floor(c.time / 86400);
    const dow = (day + 4) % 7; /* 1970-01-01 was a Thursday: 0 = Sunday */
    const monday = (day - ((dow + 6) % 7)) * 86400;
    const w = weeks.get(monday);
    const vol = finite(c.volume) ? c.volume : undefined;
    if (!w) weeks.set(monday, vol === undefined ? { time: monday, open: c.open, high: c.high, low: c.low, close: c.close } : { time: monday, open: c.open, high: c.high, low: c.low, close: c.close, volume: vol });
    else {
      const v = finite(w.volume) && vol !== undefined ? w.volume + vol : w.volume;
      const next: RawCandle = { time: monday, open: w.open, high: Math.max(w.high, c.high), low: Math.min(w.low, c.low), close: c.close };
      weeks.set(monday, v === undefined ? next : { ...next, volume: v });
    }
  }
  return [...weeks.values()].filter(w => w.time + 7 * 86400 <= nowSec).sort((a, b) => a.time - b.time);
}

/** Chart bars with every indicator from raw candles (used for W1). */
export function barsFromCandles(candles: readonly RawCandle[], points = 120): ChartBar[] {
  const closes = candles.map(c => c.close);
  const e9 = emaSeries(closes, 9), e21 = emaSeries(closes, 21), e20 = emaSeries(closes, 20), e50 = emaSeries(closes, 50), e200 = emaSeries(closes, 200);
  const bb = bollingerSeries(closes), r = rsiSeries(closes), m = macdSeries(closes);
  const full = candles.map(c => ({ h: c.high, l: c.low, c: c.close }));
  const a = atrSeries(full);
  const start = Math.max(0, candles.length - points);
  const out: ChartBar[] = [];
  for (let i = start; i < candles.length; i++) {
    const c = candles[i] as RawCandle;
    out.push({
      t: c.time * 1000, o: c.open, h: c.high, l: c.low, c: c.close, v: finite(c.volume) ? c.volume : null,
      ema9: e9[i] ?? null, ema21: e21[i] ?? null,
      ema20: e20[i] ?? null, ema50: e50[i] ?? null, ema200: e200[i] ?? null,
      bbUpper: bb.upper[i] ?? null, bbMid: bb.mid[i] ?? null, bbLower: bb.lower[i] ?? null,
      rsi: r[i] ?? null, macd: m.line[i] ?? null, macdSignal: m.signal[i] ?? null, macdHist: m.histogram[i] ?? null, atr: a[i] ?? null
    });
  }
  return out;
}

/**
 * Trendline through the two most recent confirmed swing lows (uptrend) or
 * swing highs (downtrend) of the bars. A swing point is a bar whose low
 * (high) is the lowest (highest) of the `w` bars on each side. Returns null
 * when no two qualifying swings exist or the line does not slope with them.
 */
export function trendline(bars: readonly ChartBar[], direction: 'up' | 'down', w = 3): { i1: number; p1: number; i2: number; p2: number } | null {
  const idx: number[] = [];
  for (let i = w; i < bars.length - w; i++) {
    const b = bars[i] as ChartBar;
    let ok = true;
    for (let k = i - w; k <= i + w && ok; k++) {
      if (k === i) continue;
      const o = bars[k] as ChartBar;
      ok = direction === 'up' ? b.l <= o.l : b.h >= o.h;
    }
    if (ok) idx.push(i);
  }
  if (idx.length < 2) return null;
  const i2 = idx[idx.length - 1] as number, i1 = idx[idx.length - 2] as number;
  const p1 = direction === 'up' ? (bars[i1] as ChartBar).l : (bars[i1] as ChartBar).h;
  const p2 = direction === 'up' ? (bars[i2] as ChartBar).l : (bars[i2] as ChartBar).h;
  if (direction === 'up' ? p2 <= p1 : p2 >= p1) return null;
  return { i1, p1, i2, p2 };
}
