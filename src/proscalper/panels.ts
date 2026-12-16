/*
 * Pro Scalper panel reads: EMA 200 filter, MACD, Parabolic SAR, structure &
 * liquidity, momentum & volatility. Each read is computed from one
 * timeframe's indicator pack (closed candles) and the shared Market State
 * analysis of that timeframe (marketstate/analysis.analyzeTf — the same
 * trend, structure, liquidity, volatility and pressure values the Market
 * State centre shows, so the two pages never disagree).
 */
import type { LiqLevel, TfAnalysis } from '../marketstate/analysis.ts';
import type { MsSeries, MsTf } from '../marketstate/types.ts';
import type { Candle, Swing } from '../strategy/types.ts';
import type { PsSettings } from './config.ts';
import { backOf, fin, lastOf, type Pack } from './indicators.ts';

/* ---------------- EMA 200 filter ---------------- */
export type Ema200Class = 'ABOVE' | 'BELOW' | 'NEAR' | 'INSUFFICIENT DATA';
export interface Ema200Read {
  readonly tf: MsTf;
  readonly period: number;
  readonly value: number | null;
  readonly close: number | null;
  readonly cls: Ema200Class;
  readonly distance: number | null;
  readonly distanceAtr: number | null;
  readonly distancePct: number | null;
  /** EMA now − EMA `slopeBars` candles ago. */
  readonly slope: number | null;
  readonly slopeAtr: number | null;
  readonly slopeDir: 'RISING' | 'FALLING' | 'FLAT' | 'N/A';
  /** The last `confirmBars` closes are all on the current side. */
  readonly confirmed: boolean;
  readonly closesOnSide: number;
  readonly conflict: string | null;
  readonly why: string;
  readonly candleT: number | null;
}

export function ema200Of(pack: Pack, cfg: PsSettings['ema200']): Ema200Read {
  const L = pack.lines, n = pack.n;
  const value = lastOf(L.ema200), close = n ? (L.closes[n - 1] as number) : null, atrV = lastOf(L.atr);
  const base = { tf: pack.tf, period: cfg.period, value, close, candleT: pack.lastT };
  if (value === null || close === null || atrV === null) {
    return { ...base, cls: 'INSUFFICIENT DATA', distance: null, distanceAtr: null, distancePct: null, slope: null, slopeAtr: null, slopeDir: 'N/A', confirmed: false, closesOnSide: 0, conflict: null, why: `EMA ${cfg.period} needs ${cfg.period} closed candles (and ATR); ${n} available. No filter value is assumed.` };
  }
  const distance = close - value, distanceAtr = distance / atrV, distancePct = (distance / value) * 100;
  const cls: Ema200Class = Math.abs(distanceAtr) <= cfg.nearAtr ? 'NEAR' : distance > 0 ? 'ABOVE' : 'BELOW';
  const back = backOf(L.ema200, cfg.slopeBars);
  const slope = back === null ? null : value - back, slopeAtr = slope === null ? null : slope / atrV;
  const slopeDir = slopeAtr === null ? 'N/A' : slopeAtr > 0.05 ? 'RISING' : slopeAtr < -0.05 ? 'FALLING' : 'FLAT';
  let onSide = 0;
  const side = Math.sign(distance);
  for (let k = 0; k < Math.min(50, n); k++) {
    const c = L.closes[n - 1 - k] as number, e = L.ema200[n - 1 - k];
    if (!fin(e) || Math.sign(c - e) !== side || side === 0) break;
    onSide++;
  }
  const confirmed = cls !== 'NEAR' && onSide >= cfg.confirmBars;
  const conflict = cls === 'ABOVE' && slopeDir === 'FALLING' ? `Price is above EMA ${cfg.period} but the EMA is falling (${slopeAtr?.toFixed(2)} ATR over ${cfg.slopeBars} candles).`
    : cls === 'BELOW' && slopeDir === 'RISING' ? `Price is below EMA ${cfg.period} but the EMA is rising (+${slopeAtr?.toFixed(2)} ATR over ${cfg.slopeBars} candles).` : null;
  const why = `Close ${distance >= 0 ? 'above' : 'below'} EMA ${cfg.period} by ${Math.abs(distanceAtr).toFixed(2)} ATR (NEAR band ±${cfg.nearAtr} ATR); ${onSide} consecutive close${onSide === 1 ? '' : 's'} on this side (${cfg.confirmBars} confirm); EMA ${slopeDir.toLowerCase()} over ${cfg.slopeBars} candles.`;
  return { ...base, cls, distance, distanceAtr, distancePct, slope, slopeAtr, slopeDir, confirmed, closesOnSide: onSide, conflict, why };
}

/* ---------------- MACD ---------------- */
export interface MacdCross { readonly dir: 'BULLISH' | 'BEARISH'; readonly barsAgo: number; readonly t: number }
export interface MacdRead {
  readonly tf: MsTf;
  readonly line: number | null; readonly signal: number | null; readonly hist: number | null; readonly prevHist: number | null;
  readonly zone: 'ABOVE ZERO' | 'BELOW ZERO' | 'AT ZERO' | 'N/A';
  readonly signalCross: MacdCross | null;
  readonly zeroCross: MacdCross | null;
  readonly state: 'ACCELERATING BULLISH' | 'WEAKENING BULLISH' | 'ACCELERATING BEARISH' | 'WEAKENING BEARISH' | 'FLAT' | 'N/A';
  readonly divergence: { readonly dir: 'BULLISH' | 'BEARISH'; readonly detail: string } | null;
  readonly divergenceNote: string;
  readonly candleT: number | null;
}

function lastCross(a: readonly (number | null)[], b: readonly (number | null)[] | 0, closed: readonly Candle[], within = 60): MacdCross | null {
  const n = a.length;
  for (let i = n - 1; i >= Math.max(1, n - within); i--) {
    const x = a[i], px = a[i - 1], y = b === 0 ? 0 : b[i], py = b === 0 ? 0 : b[i - 1];
    if (!fin(x) || !fin(px) || !fin(y) || !fin(py)) return null;
    if (px <= py && x > y) return { dir: 'BULLISH', barsAgo: n - 1 - i, t: (closed[i] as Candle).t };
    if (px >= py && x < y) return { dir: 'BEARISH', barsAgo: n - 1 - i, t: (closed[i] as Candle).t };
  }
  return null;
}

/**
 * MACD read. Divergence is reported only where it is reliable: two CONFIRMED
 * swing highs (or lows) of the shared structure engine within the last 60
 * candles, with MACD values at both, price making the higher high (lower low)
 * and the MACD line the lower high (higher low). Otherwise none is claimed.
 */
export function macdOf(pack: Pack, closed: readonly Candle[], swings: readonly Swing[]): MacdRead {
  const L = pack.lines;
  const line = lastOf(L.macd), signal = lastOf(L.macdSignal), hist = lastOf(L.macdHist), prevHist = backOf(L.macdHist, 1);
  const zone = line === null ? 'N/A' : line > 0 ? 'ABOVE ZERO' : line < 0 ? 'BELOW ZERO' : 'AT ZERO';
  let state: MacdRead['state'] = 'N/A';
  if (hist !== null && prevHist !== null) state = hist > 0 ? (hist > prevHist ? 'ACCELERATING BULLISH' : hist < prevHist ? 'WEAKENING BULLISH' : 'FLAT') : hist < 0 ? (hist < prevHist ? 'ACCELERATING BEARISH' : hist > prevHist ? 'WEAKENING BEARISH' : 'FLAT') : 'FLAT';
  const idx = new Map(closed.map((b, i) => [b.t, i] as const));
  const n = closed.length;
  const recent = (s: Swing) => { const i = idx.get(s.t); return i !== undefined && n - 1 - i <= 60 && fin(L.macd[i]) ? i : null; };
  let divergence: MacdRead['divergence'] = null, note = 'No reliable divergence: needs two confirmed swings within the last 60 candles with MACD values at both.';
  const highs = swings.filter(s => s.kind === 'HIGH'), lows = swings.filter(s => s.kind === 'LOW');
  const h2 = highs[highs.length - 1], h1 = highs[highs.length - 2], l2 = lows[lows.length - 1], l1 = lows[lows.length - 2];
  const cands: { dir: 'BULLISH' | 'BEARISH'; t: number; detail: string }[] = [];
  if (h1 && h2) {
    const i1 = recent(h1), i2 = recent(h2);
    if (i1 !== null && i2 !== null) {
      const m1 = L.macd[i1] as number, m2 = L.macd[i2] as number;
      if (h2.price > h1.price && m2 < m1) cands.push({ dir: 'BEARISH', t: h2.t, detail: `Price higher high (${h1.price} → ${h2.price}) while the MACD line made a lower high (${m1.toPrecision(4)} → ${m2.toPrecision(4)}).` });
    }
  }
  if (l1 && l2) {
    const i1 = recent(l1), i2 = recent(l2);
    if (i1 !== null && i2 !== null) {
      const m1 = L.macd[i1] as number, m2 = L.macd[i2] as number;
      if (l2.price < l1.price && m2 > m1) cands.push({ dir: 'BULLISH', t: l2.t, detail: `Price lower low (${l1.price} → ${l2.price}) while the MACD line made a higher low (${m1.toPrecision(4)} → ${m2.toPrecision(4)}).` });
    }
  }
  if (cands.length) { const c = cands.sort((a, b) => b.t - a.t)[0] as typeof cands[number]; divergence = { dir: c.dir, detail: c.detail }; note = 'Between the two most recent confirmed swings of the structure engine.'; }
  else if ((h1 && h2) || (l1 && l2)) note = 'No divergence between the two most recent confirmed swings.';
  return { tf: pack.tf, line, signal, hist, prevHist, zone, signalCross: lastCross(L.macd, L.macdSignal, closed), zeroCross: lastCross(L.macd, 0, closed), state, divergence, divergenceNote: note, candleT: pack.lastT };
}

/* ---------------- Parabolic SAR ---------------- */
export interface PsarRead {
  readonly tf: MsTf;
  readonly value: number | null; readonly prev: number | null;
  readonly relation: 'BELOW PRICE' | 'ABOVE PRICE' | 'N/A';
  readonly state: 'BULLISH' | 'BEARISH' | 'N/A';
  /** Closed candles since the latest flip (0 = flipped on the newest closed candle). */
  readonly flipAgo: number | null;
  readonly flipT: number | null;
  readonly confirmed: boolean;
  readonly flips20: number;
  readonly whipsaw: boolean;
  readonly warning: string | null;
  readonly step: number; readonly max: number;
  readonly candleT: number | null;
}

export function psarOf(pack: Pack, closed: readonly Candle[], cfg: PsSettings['psar']): PsarRead {
  const L = pack.lines, n = pack.n;
  const value = lastOf(L.psar), prev = backOf(L.psar, 1), close = n ? (L.closes[n - 1] as number) : null;
  const base = { tf: pack.tf, value, prev, step: cfg.step, max: cfg.max, candleT: pack.lastT };
  if (value === null || close === null) return { ...base, relation: 'N/A', state: 'N/A', flipAgo: null, flipT: null, confirmed: false, flips20: 0, whipsaw: false, warning: 'PSAR needs at least 3 closed candles.' };
  const st = (i: number): number => { const s = L.psar[i], c = L.closes[i]; return fin(s) && fin(c) ? (s < c ? 1 : -1) : 0; };
  const cur = st(n - 1);
  let flipAgo: number | null = null, flipT: number | null = null, flips20 = 0;
  for (let i = n - 1; i >= 1; i--) {
    const a = st(i), b = st(i - 1);
    if (!a || !b) break;
    if (a !== b) { if (flipAgo === null) { flipAgo = n - 1 - i; flipT = (closed[i] as Candle).t; } if (n - 1 - i < 20) flips20++; }
    if (n - 1 - i >= 20 && flipAgo !== null) break;
  }
  const confirmed = flipAgo === null || flipAgo >= cfg.confirmBars;
  const whipsaw = flips20 >= cfg.whipsawFlips;
  const warning = whipsaw ? `False-reversal risk: ${flips20} PSAR flips in the last 20 candles (choppy market).` : !confirmed ? `Recent flip ${flipAgo} candle${flipAgo === 1 ? '' : 's'} ago — not yet confirmed (${cfg.confirmBars} needed).` : null;
  return { ...base, relation: cur > 0 ? 'BELOW PRICE' : 'ABOVE PRICE', state: cur > 0 ? 'BULLISH' : 'BEARISH', flipAgo, flipT, confirmed, flips20, whipsaw, warning };
}

/* ---------------- Structure & liquidity ---------------- */
export interface Developing { readonly kind: string; readonly dir: 'BULLISH' | 'BEARISH'; readonly level: number; readonly detail: string }
export interface StructurePanel {
  readonly tf: MsTf;
  readonly word: string;
  readonly bias: string;
  readonly swings: readonly Swing[];
  readonly confirmed: TfAnalysis['structure']['events'];
  readonly developing: readonly Developing[];
  readonly sweeps: readonly { readonly side: string; readonly level: number; readonly t: number; readonly evidence: string }[];
  readonly equal: readonly LiqLevel[];
  readonly levels: readonly LiqLevel[];
  readonly breakout: string;
  readonly rule: string;
}

/**
 * Confirmed events come from closed candles (the shared engine). DEVELOPING
 * items come only from the forming candle and are labelled as such — they
 * never count as a break in any score.
 */
export function structureOf(a: TfAnalysis, s: MsSeries, context: readonly LiqLevel[]): StructurePanel {
  const smc = a.smc;
  const swings = smc ? smc.swings.slice(-12) : [];
  const developing: Developing[] = [];
  const f = s.forming;
  if (f && smc) {
    const hi = [...smc.swings].reverse().find(x => x.kind === 'HIGH'), lo = [...smc.swings].reverse().find(x => x.kind === 'LOW');
    if (hi && f.h > hi.price) developing.push({ kind: 'Breakout attempt', dir: 'BULLISH', level: hi.price, detail: `The forming candle trades above the latest swing high ${hi.price}${f.c > hi.price ? ' (currently above it)' : ' (currently back below it)'} — not confirmed until a candle closes beyond it.` });
    if (lo && f.l < lo.price) developing.push({ kind: 'Breakdown attempt', dir: 'BEARISH', level: lo.price, detail: `The forming candle trades below the latest swing low ${lo.price}${f.c < lo.price ? ' (currently below it)' : ' (currently back above it)'} — not confirmed until a candle closes beyond it.` });
  }
  const r = smc?.range;
  const breakout = !r ? 'N/A' : r.state === 'RANGE_BREAKOUT' ? `Range breakout (confirmed) — ${r.evidence}` : r.state === 'FAILED_BREAKOUT' ? `Failed breakout — ${r.evidence}` : r.state === 'CONSOLIDATION' ? `Consolidation ${r.low ?? 'N/A'} – ${r.high ?? 'N/A'} (${r.bars} candles)` : r.state === 'TRENDING' ? 'Trending (no active range)' : 'N/A';
  return {
    tf: a.tf, word: a.structure.word, bias: a.structure.bias, swings, confirmed: a.structure.events, developing,
    sweeps: smc ? smc.sweeps.slice(-6).map(x => ({ side: x.side === 'BUY_SIDE' ? 'BUY-SIDE' : 'SELL-SIDE', level: x.level, t: x.t, evidence: x.evidence })) : [],
    equal: a.liquidity.filter(l => l.kind === 'EQH' || l.kind === 'EQL'),
    levels: [...context, ...a.liquidity.filter(l => l.kind !== 'EQH' && l.kind !== 'EQL' && !l.kind.includes('OB') && !l.kind.includes('FVG')).slice(-8)],
    breakout, rule: a.structure.rule
  };
}

/* ---------------- Momentum & volatility ---------------- */
export interface MomVolPanel {
  readonly tf: MsTf;
  /** Candle-based pressure estimate (shared Market State measure) — NOT order flow. */
  readonly buyers: number | null; readonly sellers: number | null; readonly side: string;
  readonly components: TfAnalysis['momentum']['pressure']['components'];
  readonly rsi: number | null; readonly macdHist: number | null; readonly macdState: string;
  readonly atr: number | null; readonly atrPct: number | null; readonly atrPctile: number | null;
  readonly volClass: string; readonly volTrend: string; readonly volWhy: string;
  /** Signed body ÷ range of the newest closed candle (−1 … +1). */
  readonly candleStrength: number | null;
  readonly acceleration: string;
  /** 1 − efficiency ratio over 14 candles (0 = clean move, 1 = pure noise). */
  readonly noise: number | null;
  readonly volume: string;
}

export function momVolOf(a: TfAnalysis, pack: Pack, closed: readonly Candle[]): MomVolPanel {
  const last = closed[closed.length - 1];
  const candleStrength = last && last.h > last.l ? (last.c - last.o) / (last.h - last.l) : null;
  let noise: number | null = null;
  const n = closed.length;
  if (n > 15) {
    let path = 0;
    for (let i = n - 14; i < n; i++) path += Math.abs((closed[i] as Candle).c - (closed[i - 1] as Candle).c);
    const net = Math.abs((closed[n - 1] as Candle).c - (closed[n - 15] as Candle).c);
    noise = path > 0 ? 1 - net / path : null;
  }
  const p = a.momentum.pressure;
  return {
    tf: a.tf, buyers: p.buyers, sellers: p.sellers, side: p.side, components: p.components,
    rsi: lastOf(pack.lines.rsi), macdHist: lastOf(pack.lines.macdHist), macdState: a.momentum.macdState,
    atr: lastOf(pack.lines.atr), atrPct: a.volatility.atrPct, atrPctile: a.volatility.atrPctile,
    volClass: a.volatility.cls, volTrend: a.volatility.trend, volWhy: a.volatility.why,
    candleStrength, acceleration: a.trend.acceleration, noise, volume: a.momentum.volume
  };
}
