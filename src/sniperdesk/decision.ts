/*
 * Sniper Entry — selected-timeframe decision (owner correction, 21 Dec 2026).
 *
 * "The selected timeframe must drive the analysis. D1/H4 must not be mandatory for every signal."
 *
 * One pure function, decide(), inside the existing Sniper engine module. It reads the shared timeframe
 * analyses the rest of the app already uses (src/signalanalyzermodel.js buildAnalysis → evidenceFrom) and
 * the existing market-structure engine (src/strategy/structure.ts: swings, BOS / CHoCH, liquidity sweeps).
 * It fetches nothing, invents no price and never forces a BUY or SELL.
 *
 *   - Selected timeframe = essential data. Missing or stale → WAIT with the exact reason (and no order).
 *   - Timing / confirmation / context timeframes (TF_PLAN) are analytical relationships, not dependencies:
 *     unavailable → listed as a limitation and the score is reduced; all available context AGAINST → WAIT.
 *   - Four independent indicator models, each shown separately (EMA+RSI, MACD+RSI, ADX+Stochastic,
 *     Bollinger+RSI), combined by one central score that counts RSI once and discounts the EMA/MACD overlap
 *     (both are moving averages of the same closes).
 *   - Levels: entry = live broker quote (else the last close, labelled), stop beyond the last confirmed swing
 *     (ATR-bounded, else 1.5 ATR), target = minimum R:R (default 1:2). A nearer opposing level that blocks
 *     the target → WAIT. No signal without entry, stop and target.
 *   - Signal gates (server/lib/signalgates.js, shared with the Signal Analyzer and the scan / Gold / bridge
 *     reading): a BUY / SELL must also pass structure (no mid-range trade in a RANGING market), alignment,
 *     extension (≤ 1.5×ATR from EMA 200) and structural reward:risk (≥ 1.5), anchored on the selected
 *     timeframe. A failed gate → WAIT with the gate's reason. Missing gate data fails closed.
 *   - MEGA PRO trend engine (server/lib/trendcore.js, ma-crossover-trend-v1): an EMA-crossover reading
 *     on the selected timeframe's closed candles with structure / RSI / MACD / ADX / multi-timeframe
 *     confirmation. Like S1 it is shown as supporting/conflicting evidence, never scored, and it
 *     never changes the direction the gates above produce.
 *   - Confidence is a model score (0-100), not a probability.
 *
 * The house decision S1 (gold-card-technical-mtf-v1) is listed as supporting / conflicting evidence but
 * not scored (it is built from the same EMA / RSI / MACD inputs). Sniper AUTO in the bridge still trades only the house decision (unchanged).
 */
import { detectBreaks, findSwings } from '../strategy/structure.ts';
import { GATE_RULES, evaluateSignalGates, type GateFrame, type GateRules } from '../../server/lib/signalgates.js';
import { ANALYSIS_MAX_MIN_RR, ANALYSIS_MIN_RR } from '../../server/lib/rrpolicy.js';
import { evaluateTrendDecision, TREND_STRATEGY, TREND_TIMEFRAME_SECONDS } from '../../server/lib/trendcore.js';
import type { Candle, Tf } from '../strategy/types.ts';
import type { ChartBar, Decision, DeskSignal, EvidenceTf, HouseReading, ModelLine, TfEvidence, TrendRead, VolumeEvidence } from './engine.ts';

export const SNIPER_ENGINE = 'sniper-tf-models-v1';
export const SNIPER_ENGINE_LABEL = 'Sniper Entry engine · selected timeframe · 4 indicator models + structure';
export const SELECTABLE_TFS = ['D1', 'H4', 'H2', 'H1', 'M30', 'M15', 'M5', 'M1'] as const;
export type SelectableTf = (typeof SELECTABLE_TFS)[number];
export type Role = 'timing' | 'confirmation' | 'context';
export const ROLE_TEXT: Readonly<Record<Role, string>> = { timing: 'entry timing', confirmation: 'confirmation', context: 'broader context' };

/** Analytical relationships per selected timeframe (owner spec, 21 Dec 2026). */
export const TF_PLAN: Readonly<Record<SelectableTf, readonly { readonly tf: EvidenceTf; readonly role: Role }[]>> = {
  M1: [{ tf: 'M5', role: 'confirmation' }, { tf: 'M15', role: 'context' }],
  M5: [{ tf: 'M15', role: 'confirmation' }, { tf: 'H1', role: 'context' }],
  M15: [{ tf: 'M5', role: 'timing' }, { tf: 'H1', role: 'context' }, { tf: 'H4', role: 'context' }],
  M30: [{ tf: 'M15', role: 'timing' }, { tf: 'H1', role: 'context' }, { tf: 'H4', role: 'context' }],
  H1: [{ tf: 'M15', role: 'timing' }, { tf: 'H4', role: 'context' }, { tf: 'D1', role: 'context' }],
  H2: [{ tf: 'M15', role: 'timing' }, { tf: 'H4', role: 'context' }, { tf: 'D1', role: 'context' }],
  H4: [{ tf: 'H1', role: 'timing' }, { tf: 'D1', role: 'context' }],
  D1: [{ tf: 'H4', role: 'timing' }]
};
export const isSelectableTf = (v: unknown): v is SelectableTf => typeof v === 'string' && (SELECTABLE_TFS as readonly string[]).includes(v);
/** The timeframes one decision needs: the selected one first, then its plan. */
export const planTfs = (tf: SelectableTf): EvidenceTf[] => [tf, ...TF_PLAN[tf].map(p => p.tf)];

export const DEFAULT_MIN_RR = 2;
/** The owner may raise or lower the desk minimum, never below the analysis floor (server/lib/rrpolicy.js). */
export const MIN_RR_RANGE: readonly [number, number] = [ANALYSIS_MIN_RR, ANALYSIS_MAX_MIN_RR];

/** Gate frame keys per evidence timeframe (src/signalanalyzermodel.js gateFrameOf). */
const GATE_KEY: Readonly<Record<SelectableTf, string>> = { M1: '1m', M5: '5m', M15: '15m', M30: '30m', H1: '1h', H2: '2h', H4: '4h', D1: '1d' };

/**
 * The shared gate rules anchored on the selected timeframe: its range, ATR, EMA 200 and close are the
 * context, and it must agree with its timing / confirmation timeframes (TF_PLAN; context timeframes are
 * judged separately below). Same thresholds as the Signal Analyzer (GATE_RULES).
 */
export function gateRulesFor(tf: SelectableTf): GateRules {
  const key = GATE_KEY[tf];
  const lower = TF_PLAN[tf].filter(p => p.role !== 'context').map(p => GATE_KEY[p.tf as SelectableTf]).filter((k): k is string => typeof k === 'string');
  return { ...GATE_RULES, contextFrame: key, priceFrame: key, alignmentFrames: [key, ...lower] };
}

export interface SniperGates {
  readonly actionable: boolean;
  readonly headline: string;
  readonly reasons: readonly string[];
  readonly details: readonly string[];
  /** Structural reward:risk the gate measured (range stop / opposite side), or null. */
  readonly rr: number | null;
  readonly frames: readonly string[];
}
export const MIN_BARS = 50;
/** Combined score needed for a direction (of ±100). */
export const DIRECTION_THRESHOLD = 40;
const QUOTE_FRESH_MS = 15_000;

type Vote = 'BULLISH' | 'BEARISH' | 'NEUTRAL';
const sign = (v: Vote): number => (v === 'BULLISH' ? 1 : v === 'BEARISH' ? -1 : 0);
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const r1 = (v: number) => Math.round(v * 10) / 10;

export interface StructureRead {
  readonly bias: Vote;
  readonly strength: number;
  readonly detail: string;
  readonly lastEvent: string | null;
  readonly sweep: string | null;
  readonly sweepSide: Vote;
  readonly swingLow: number | null;
  readonly swingHigh: number | null;
  readonly swingHighs: readonly number[];
  readonly swingLows: readonly number[];
}

export interface ContextRow { readonly tf: EvidenceTf; readonly role: Role; readonly status: TfEvidence['status'] | 'MISSING'; readonly vote: Vote; readonly agrees: boolean | null; readonly detail: string }

export interface SniperDecision {
  readonly symbol: string;
  readonly tf: SelectableTf;
  readonly engine: string;
  readonly direction: Decision;
  /** Signed combined score, -100 (bearish) … +100 (bullish). */
  readonly score: number;
  /** Model score 0-100 for the stronger side, after limitation / conflict penalties. Not a probability. */
  readonly confidence: number;
  readonly dataQuality: 'FULL' | 'PARTIAL' | 'INSUFFICIENT' | 'STALE';
  readonly essentialMissing: string | null;
  readonly models: readonly ModelLine[];
  readonly structure: StructureRead | null;
  readonly context: readonly ContextRow[];
  readonly supporting: readonly string[];
  readonly conflicting: readonly string[];
  readonly limitations: readonly string[];
  /** Why the result is WAIT (empty for BUY / SELL). */
  readonly reasons: readonly string[];
  readonly entry: number | null;
  readonly entrySource: 'BROKER_QUOTE' | 'MARKET_QUOTE' | 'LAST_CLOSE' | null;
  readonly sl: number | null;
  /** Minimum-R:R target (TP1). */
  readonly tp: number | null;
  /** Optional second target from the next measured opposing structural level; null when none qualifies. */
  readonly tp2: number | null;
  readonly rr: number | null;
  readonly minRR: number;
  readonly atr: number | null;
  readonly price: number | null;
  /** Close time of the selected timeframe's newest closed candle (ms) = the signal time. */
  readonly at: number | null;
  /** The signal expires when the next selected-timeframe candle has closed (+1 min grace). */
  readonly expiresAt: number | null;
  readonly fresh: boolean;
  readonly house: { readonly signal: Decision; readonly confidence: number | null; readonly note: string } | null;
  /** The shared signal gates for the direction the models found (null when they found none). */
  readonly gates: SniperGates | null;
  /** MEGA PRO MA-crossover trend reading (closed candles); evidence only, never scored. */
  readonly trend: TrendRead | null;
  /** Volume Analysis Engine evidence for the selected timeframe (null when the analysis carried none). */
  readonly volume: VolumeEvidence | null;
}

/* ------------------------------------------------------------------ four indicator models */
function rsiNote(rsi: number | null): string { return rsi === null ? 'RSI n/a' : 'RSI ' + r1(rsi); }

/** RSI as ONE momentum component (counted once in the central score). */
export function rsiVote(rsi: number | null): { vote: Vote; strength: number; detail: string } {
  if (rsi === null) return { vote: 'NEUTRAL', strength: 0, detail: 'RSI unavailable' };
  if (rsi >= 75) return { vote: 'NEUTRAL', strength: 0, detail: 'RSI ' + r1(rsi) + ' overbought: momentum stretched, no fresh long edge' };
  if (rsi <= 25) return { vote: 'NEUTRAL', strength: 0, detail: 'RSI ' + r1(rsi) + ' oversold: momentum stretched, no fresh short edge' };
  if (rsi >= 55) return { vote: 'BULLISH', strength: 1, detail: 'RSI ' + r1(rsi) + ' above 55: bullish momentum' };
  if (rsi <= 45) return { vote: 'BEARISH', strength: 1, detail: 'RSI ' + r1(rsi) + ' below 45: bearish momentum' };
  return { vote: rsi > 50 ? 'BULLISH' : rsi < 50 ? 'BEARISH' : 'NEUTRAL', strength: 0.4, detail: 'RSI ' + r1(rsi) + ' near 50: weak momentum' };
}

const rsiAgrees = (v: Vote, rsi: number | null): string => {
  if (rsi === null || v === 'NEUTRAL') return rsiNote(rsi);
  const ok = v === 'BULLISH' ? rsi >= 50 && rsi < 75 : rsi <= 50 && rsi > 25;
  return rsiNote(rsi) + (ok ? ' confirms' : ' does not confirm');
};

export function emaRsiModel(e: TfEvidence, price: number | null): ModelLine {
  const name = 'Model 1 · EMA 20/50/200 + RSI 14';
  if (price === null || e.ema20 === null || e.ema50 === null) return { id: 'EMA_RSI', name, vote: 'NEUTRAL', strength: 0, available: false, detail: 'EMA 20/50 unavailable on this timeframe.' };
  const bull = price > e.ema20 && e.ema20 > e.ema50, bear = price < e.ema20 && e.ema20 < e.ema50;
  const vote: Vote = bull ? 'BULLISH' : bear ? 'BEARISH' : 'NEUTRAL';
  let strength = vote === 'NEUTRAL' ? 0 : 0.7;
  let long = '';
  if (vote !== 'NEUTRAL' && e.ema200 !== null) {
    const with200 = bull ? price > e.ema200 : price < e.ema200;
    strength = with200 ? 1 : 0.45;
    long = with200 ? ', with EMA 200' : ', against EMA 200';
  } else if (e.ema200 === null) long = ', EMA 200 n/a';
  const detail = (bull ? 'Price > EMA20 > EMA50' : bear ? 'Price < EMA20 < EMA50' : 'EMAs not aligned (price ' + (price > e.ema20 ? 'above' : 'below') + ' EMA20, EMA20 ' + (e.ema20 > e.ema50 ? 'above' : 'below') + ' EMA50)') + long + ' · ' + rsiAgrees(vote, e.rsi);
  return { id: 'EMA_RSI', name, vote, strength, available: true, detail };
}

/** Bearish / bullish RSI divergence over the last 30 closed bars (new price extreme in the last 10 bars, RSI lower / higher). */
export function divergence(chart: readonly ChartBar[]): Vote {
  if (chart.length < 30) return 'NEUTRAL';
  const w = chart.slice(-30), recent = w.slice(-10), prior = w.slice(0, 20);
  const maxBy = (a: readonly ChartBar[], k: 'h' | 'rsi') => Math.max(...a.map(b => (k === 'h' ? b.h : b.rsi ?? -Infinity)));
  const minBy = (a: readonly ChartBar[], k: 'l' | 'rsi') => Math.min(...a.map(b => (k === 'l' ? b.l : b.rsi ?? Infinity)));
  if (maxBy(recent, 'h') > maxBy(prior, 'h') && Number.isFinite(maxBy(recent, 'rsi')) && maxBy(recent, 'rsi') < maxBy(prior, 'rsi') - 2) return 'BEARISH';
  if (minBy(recent, 'l') < minBy(prior, 'l') && Number.isFinite(minBy(recent, 'rsi')) && minBy(recent, 'rsi') > minBy(prior, 'rsi') + 2) return 'BULLISH';
  return 'NEUTRAL';
}

export function macdRsiModel(e: TfEvidence): ModelLine {
  const name = 'Model 2 · MACD 12/26/9 + RSI 14';
  const ch = e.chart ?? [];
  const last = ch.slice(-4).filter(b => b.macd !== null && b.macdSignal !== null && b.macdHist !== null);
  if (last.length < 2) return { id: 'MACD_RSI', name, vote: 'NEUTRAL', strength: 0, available: false, detail: 'MACD series unavailable on this timeframe.' };
  const now = last[last.length - 1] as ChartBar, prev = last[last.length - 2] as ChartBar;
  const hist = now.macdHist as number, rising = hist > (prev.macdHist as number);
  const crossUp = last.some((b, i) => i > 0 && (last[i - 1] as ChartBar).macd! <= (last[i - 1] as ChartBar).macdSignal! && b.macd! > b.macdSignal!);
  const crossDn = last.some((b, i) => i > 0 && (last[i - 1] as ChartBar).macd! >= (last[i - 1] as ChartBar).macdSignal! && b.macd! < b.macdSignal!);
  let vote: Vote = 'NEUTRAL', strength = 0, what = '';
  if (hist > 0) { vote = 'BULLISH'; strength = crossUp ? 1 : rising ? 0.7 : 0.35; what = crossUp ? 'Bullish MACD crossover (last 3 bars)' : 'Histogram positive, ' + (rising ? 'rising' : 'fading'); }
  else if (hist < 0) { vote = 'BEARISH'; strength = crossDn ? 1 : !rising ? 0.7 : 0.35; what = crossDn ? 'Bearish MACD crossover (last 3 bars)' : 'Histogram negative, ' + (!rising ? 'falling' : 'fading'); }
  else what = 'Histogram flat';
  const div = divergence(ch);
  if (div !== 'NEUTRAL' && sign(div) !== sign(vote) && vote !== 'NEUTRAL') { strength = Math.max(0, strength - 0.5); what += '; ' + div.toLowerCase() + ' RSI divergence against it'; }
  else if (div !== 'NEUTRAL') what += '; ' + div.toLowerCase() + ' RSI divergence';
  return { id: 'MACD_RSI', name, vote, strength, available: true, detail: what + ' · ' + rsiAgrees(vote, e.rsi), divergence: div };
}

export function adxStochModel(e: TfEvidence): ModelLine {
  const name = 'Model 3 · ADX 14 (+DI / −DI) + Stochastic 14/3/3';
  const a = e.adx ?? null, s = e.stoch ?? null;
  if (!a) return { id: 'ADX_STOCH', name, vote: 'NEUTRAL', strength: 0, available: false, detail: 'ADX unavailable (needs 29+ closed candles).' };
  const diVote: Vote = a.plusDI > a.minusDI ? 'BULLISH' : a.plusDI < a.minusDI ? 'BEARISH' : 'NEUTRAL';
  const stochTxt = s ? 'Stoch %K ' + r1(s.k) + ' / %D ' + r1(s.d) : 'Stochastic n/a';
  if (a.adx < 20) return { id: 'ADX_STOCH', name, vote: 'NEUTRAL', strength: 0, available: true, detail: 'ADX ' + r1(a.adx) + ' below 20: no trend (+DI ' + r1(a.plusDI) + ' / −DI ' + r1(a.minusDI) + ') · ' + stochTxt };
  let strength = clamp(0.5 + (a.adx - 20) / 30, 0.5, 1);
  let stochNote = '';
  if (s && diVote !== 'NEUTRAL') {
    const bull = diVote === 'BULLISH';
    const crossed = bull ? s.kPrev <= s.dPrev && s.k > s.d : s.kPrev >= s.dPrev && s.k < s.d;
    const withIt = bull ? s.k > s.d : s.k < s.d;
    const stretched = bull ? s.k > 85 : s.k < 15;
    if (stretched) { strength *= 0.6; stochNote = ' · stochastic stretched (' + r1(s.k) + ')'; }
    else if (crossed) stochNote = ' · stochastic crossed ' + (bull ? 'up' : 'down') + ' (confirms)';
    else if (withIt) stochNote = ' · stochastic confirms';
    else { strength *= 0.5; stochNote = ' · stochastic against'; }
  }
  return { id: 'ADX_STOCH', name, vote: diVote, strength: diVote === 'NEUTRAL' ? 0 : strength, available: true,
    detail: 'ADX ' + r1(a.adx) + (a.adxPrev !== null ? (a.adx >= a.adxPrev ? ' rising' : ' falling') : '') + ', ' + (diVote === 'BULLISH' ? '+DI > −DI' : diVote === 'BEARISH' ? '−DI > +DI' : '+DI = −DI') + ' (' + r1(a.plusDI) + ' / ' + r1(a.minusDI) + ') · ' + stochTxt + stochNote };
}

export function bbRsiModel(e: TfEvidence, price: number | null): ModelLine {
  const name = 'Model 4 · Bollinger Bands 20/2 + RSI 14';
  const U = e.bbUpper, L = e.bbLower, M = e.bbMid ?? (U !== null && L !== null ? (U + L) / 2 : null);
  if (price === null || U === null || L === null || M === null || !(M > 0) || !(U > L)) return { id: 'BB_RSI', name, vote: 'NEUTRAL', strength: 0, available: false, detail: 'Bollinger Bands unavailable on this timeframe.' };
  const width = (U - L) / M;
  const ch = e.chart ?? [];
  const back = ch.length >= 6 ? ch[ch.length - 6] : null;
  const prevWidth = back && back.bbUpper !== null && back.bbLower !== null && back.bbMid ? (back.bbUpper - back.bbLower) / back.bbMid : null;
  const expanding = prevWidth !== null && width > prevWidth * 1.05, contracting = prevWidth !== null && width < prevWidth * 0.95;
  const bw = 'bandwidth ' + (width * 100).toFixed(2) + '%' + (expanding ? ' expanding' : contracting ? ' contracting' : '');
  let vote: Vote = 'NEUTRAL', strength = 0, what: string;
  const rsi = e.rsi;
  if (price > U) {
    if (rsi !== null && rsi >= 75) what = 'Close above the upper band with RSI ' + r1(rsi) + ': stretched, not a fresh entry';
    else { vote = 'BULLISH'; strength = expanding ? 1 : 0.6; what = 'Breakout above the upper band'; }
  } else if (price < L) {
    if (rsi !== null && rsi <= 25) what = 'Close below the lower band with RSI ' + r1(rsi) + ': stretched, not a fresh entry';
    else { vote = 'BEARISH'; strength = expanding ? 1 : 0.6; what = 'Breakdown below the lower band'; }
  } else if (contracting && Math.abs(price - M) < (U - L) * 0.15) what = 'Squeeze around the middle band (consolidation)';
  else if (price > M) { vote = 'BULLISH'; strength = 0.45; what = 'Price above the middle band'; }
  else if (price < M) { vote = 'BEARISH'; strength = 0.45; what = 'Price below the middle band'; }
  else what = 'Price on the middle band';
  return { id: 'BB_RSI', name, vote, strength, available: true, detail: what + ' · ' + bw + ' · ' + rsiAgrees(vote, rsi), squeeze: contracting };
}

/* ------------------------------------------------------------------ structure (existing engine) */
export function structureFrom(chart: readonly ChartBar[], tf: EvidenceTf): StructureRead | null {
  if (chart.length < 30) return null;
  const c: Candle[] = chart.map(b => ({ t: Math.round(b.t / 1000), o: b.o, h: b.h, l: b.l, c: b.c }));
  const atr: (number | null)[] = [];
  let trSum = 0;
  const trs: number[] = [];
  for (let i = 0; i < c.length; i++) {
    const b = c[i] as Candle, p = i > 0 ? (c[i - 1] as Candle) : null;
    const tr = p ? Math.max(b.h - b.l, Math.abs(b.h - p.c), Math.abs(b.l - p.c)) : b.h - b.l;
    trs.push(tr); trSum += tr;
    if (trs.length > 14) trSum -= trs[trs.length - 15] as number;
    atr.push(i >= 13 ? trSum / 14 : null);
  }
  const k = 3;
  const swings = findSwings(c, k);
  const res = detectBreaks(tf as unknown as Tf, c, swings, atr, k, { closeConfirm: true, bosMinAtr: 0.1, chochMinAtr: 0.1, scope: 'external', forming: null });
  const lastT = (c[c.length - 1] as Candle).t;
  const barSec = c.length > 1 ? (c[c.length - 1] as Candle).t - (c[c.length - 2] as Candle).t : 60;
  const barsAgo = (t: number) => Math.max(0, Math.round((lastT - t) / Math.max(1, barSec)));
  const confirmed = res.events.filter(e => e.status === 'CONFIRMED');
  const ev = confirmed[confirmed.length - 1] ?? null;
  let bias: Vote = 'NEUTRAL', strength = 0, detail = 'No confirmed break of structure in the last ' + c.length + ' candles';
  let lastEvent: string | null = null;
  if (ev && barsAgo(ev.t) <= 40) {
    bias = ev.dir === 'BULLISH' ? 'BULLISH' : 'BEARISH';
    const age = barsAgo(ev.t);
    strength = ev.type === 'CHOCH' ? (age <= 10 ? 1 : 0.7) : age <= 10 ? 0.85 : 0.6;
    lastEvent = (ev.type === 'CHOCH' ? 'CHoCH' : 'BOS') + ' ' + ev.dir.toLowerCase() + ' ' + age + ' bars ago';
    detail = lastEvent + ' (close beyond the swing ' + (ev.dir === 'BULLISH' ? 'high' : 'low') + ')';
  } else {
    const highs = swings.filter(s => s.kind === 'HIGH'), lows = swings.filter(s => s.kind === 'LOW');
    const h = highs[highs.length - 1], l = lows[lows.length - 1];
    if (h?.label === 'HH' && l?.label === 'HL') { bias = 'BULLISH'; strength = 0.5; detail = 'Higher highs and higher lows (no recent break)'; }
    else if (h?.label === 'LH' && l?.label === 'LL') { bias = 'BEARISH'; strength = 0.5; detail = 'Lower highs and lower lows (no recent break)'; }
  }
  const sw = res.sweeps[res.sweeps.length - 1] ?? null;
  let sweep: string | null = null, sweepSide: Vote = 'NEUTRAL';
  if (sw && barsAgo(sw.t) <= 5) {
    sweepSide = sw.side === 'SELL_SIDE' ? 'BULLISH' : 'BEARISH';
    sweep = (sw.side === 'SELL_SIDE' ? 'Sell-side liquidity swept and rejected' : 'Buy-side liquidity swept and rejected') + ' ' + barsAgo(sw.t) + ' bars ago';
  }
  const known = swings.filter(s => s.i + k <= c.length - 1);
  const swingLows = known.filter(s => s.kind === 'LOW').map(s => s.price), swingHighs = known.filter(s => s.kind === 'HIGH').map(s => s.price);
  return { bias, strength, detail, lastEvent, sweep, sweepSide, swingLow: swingLows[swingLows.length - 1] ?? null, swingHigh: swingHighs[swingHighs.length - 1] ?? null,
    swingLows: swingLows.slice(-6), swingHighs: swingHighs.slice(-6) };
}

/* ------------------------------------------------------------------ the decision */
const tfVote = (e: TfEvidence): Vote => {
  if (e.trend === 'UPTREND' || (e.trend !== 'DOWNTREND' && e.direction === 'BULLISH')) return 'BULLISH';
  if (e.trend === 'DOWNTREND' || (e.trend !== 'UPTREND' && e.direction === 'BEARISH')) return 'BEARISH';
  return 'NEUTRAL';
};

export interface DecideInput {
  readonly symbol: string;
  readonly tf: SelectableTf;
  readonly evidence: readonly TfEvidence[];
  readonly house?: HouseReading | null;
  readonly quote?: { readonly bid: number | null; readonly ask: number | null; readonly at: number | null; readonly price?: number | null; readonly source?: 'BROKER_QUOTE' | 'MARKET_QUOTE' } | null;
  /** The Command Centre fails closed without a current quote; legacy callers retain their explicitly labelled close fallback. */
  readonly allowLastClose?: boolean;
  readonly minRR?: number;
  readonly now: number;
}

/**
 * The MEGA PRO trend reading on the selected timeframe: the shared pure core
 * (server/lib/trendcore.js) over CLOSED candles only. Higher-timeframe evidence
 * that is available and strictly higher is supplied for confirmation; anything
 * missing simply is not supplied (the core reports it, never invents it).
 * Returns null only when the timeframe has no trend-core mapping (e.g. H2) or
 * fewer than two bars exist; every other outcome is a TrendRead, including HOLD.
 */
function trendReadFor(tf: SelectableTf, chart: readonly ChartBar[], byTf: ReadonlyMap<EvidenceTf, TfEvidence>, now: number, spread: number | null): TrendRead | null {
  const step = TREND_TIMEFRAME_SECONDS[tf];
  if (step === undefined || chart.length < 2) return null;
  const toCandles = (bars: readonly ChartBar[]) => bars.map(b => ({ time: Math.floor(b.t / 1000), open: b.o, high: b.h, low: b.l, close: b.c }));
  const htf: { timeframe: string; candles: ReturnType<typeof toCandles> }[] = [];
  for (const e of byTf.values()) {
    const hs = TREND_TIMEFRAME_SECONDS[e.tf];
    if (hs === undefined || hs <= step || e.status !== 'AVAILABLE' || !e.chart || e.chart.length < 2) continue;
    htf.push({ timeframe: e.tf, candles: toCandles(e.chart) });
  }
  try {
    const d = evaluateTrendDecision({ timeframe: tf, candles: toCandles(chart), nowMs: now, htf, spread });
    return {
      state: d.state, strength: d.strength,
      fastEma: d.indicators ? d.indicators.fastEma : null, slowEma: d.indicators ? d.indicators.slowEma : null,
      crossoverKind: d.crossover ? d.crossover.kind : null,
      crossoverAgeBars: d.crossover ? d.crossover.ageBars : null,
      code: d.code,
      plan: d.plan ? { entry: d.plan.entry, stopLoss: d.plan.stopLoss, tp1: d.plan.tp1, tp2: d.plan.tp2, rr: d.plan.rr } : null,
      mtfAgreeing: d.mtf ? d.mtf.agreeing : [], mtfOpposing: d.mtf ? d.mtf.opposing : [],
      note: d.reasons.length ? d.reasons.map(r => r.detail).join(' ') : d.code,
    };
  } catch { return null; }
}

export function decide(input: DecideInput): SniperDecision {
  const { tf, now } = input;
  const minRR = fin(input.minRR) ? clamp(input.minRR, MIN_RR_RANGE[0], MIN_RR_RANGE[1]) : DEFAULT_MIN_RR;
  const byTf = new Map(input.evidence.map(e => [e.tf, e] as const));
  const sel = byTf.get(tf) ?? null;
  const supporting: string[] = [], conflicting: string[] = [], limitations: string[] = [], reasons: string[] = [];
  const h = input.house ?? null;
  const house = h ? { signal: h.error ? 'WAIT' as Decision : h.signal, confidence: h.confidence, note: h.error ? 'House check unavailable: ' + h.reason : 'House decision S1 says ' + h.signal + (h.confidence !== null ? ' (score ' + h.confidence + ')' : '') } : null;
  const base = { symbol: input.symbol, tf, engine: SNIPER_ENGINE, minRR, house, gates: null as SniperGates | null };
  const chart = sel?.chart ?? [];
  const lastBar = chart[chart.length - 1] ?? null;
  const price = lastBar ? lastBar.c : sel?.price ?? null;
  const gran = sel?.granularity ?? null;
  const at = sel?.closedAt ?? (lastBar && gran ? lastBar.t + gran * 1000 : null);
  const expiresAt = at !== null && gran ? at + gran * 1000 + 60_000 : null;
  const q = input.quote ?? null;
  const qFresh = !!q && q.at !== null && now - q.at >= 0 && now - q.at <= QUOTE_FRESH_MS && fin(q.bid) && fin(q.ask) && (q.bid as number) > 0 && (q.ask as number) >= (q.bid as number);
  const marketFresh = !!q && q.source === 'MARKET_QUOTE' && q.at !== null && now - q.at >= 0 && now - q.at <= QUOTE_FRESH_MS && fin(q.price) && (q.price as number) > 0;
  const trend = trendReadFor(tf, chart, byTf, now, qFresh ? (q as { ask: number }).ask - (q as { bid: number }).bid : null);

  // 1. Essential data: the selected timeframe itself.
  let essentialMissing: string | null = null;
  if (!sel || sel.status === 'UNAVAILABLE' || sel.status === 'NOT SERVED') essentialMissing = tf + ' data unavailable' + (sel?.detail ? ': ' + sel.detail : '.');
  else if (sel.status === 'STALE') essentialMissing = tf + ' data is stale (the feed has stopped); new order approval is blocked until fresh data arrives.';
  else if (chart.length < MIN_BARS || price === null) essentialMissing = tf + ' has ' + chart.length + ' closed candles; at least ' + MIN_BARS + ' are needed for the four models and structure.';
  if (essentialMissing) {
    return { ...base, direction: 'WAIT', score: 0, confidence: 0, dataQuality: sel?.status === 'STALE' ? 'STALE' : 'INSUFFICIENT', essentialMissing, models: [], structure: null, trend, volume: sel?.volume ?? null,
      context: contextRows(input.tf, byTf, 'NEUTRAL'), supporting, conflicting, limitations, reasons: [essentialMissing], entry: null, entrySource: null, sl: null, tp: null, tp2: null, rr: null,
      atr: sel?.atr ?? null, price, at, expiresAt, fresh: false };
  }
  const e = sel as TfEvidence;

  // 2. Four models + RSI (once) + structure → one score.
  const models = [emaRsiModel(e, price), macdRsiModel(e), adxStochModel(e), bbRsiModel(e, price)];
  const [m1, m2, m3, m4] = models as [ModelLine, ModelLine, ModelLine, ModelLine];
  const rsi = rsiVote(e.rsi);
  const structure = structureFrom(chart, tf);
  const W = { ema: 22, macd: 18, adx: 18, bb: 12, rsi: 10, structure: 20 };
  const c1 = sign(m1.vote) * m1.strength * W.ema, c2 = sign(m2.vote) * m2.strength * W.macd;
  // EMA and MACD are both moving averages of the same closes: when they agree, the weaker counts half.
  const trendMomentum = Math.sign(c1) === Math.sign(c2) && c1 !== 0 ? Math.sign(c1) * (Math.max(Math.abs(c1), Math.abs(c2)) + 0.5 * Math.min(Math.abs(c1), Math.abs(c2))) : c1 + c2;
  let structPts = 0;
  if (structure) {
    structPts = sign(structure.bias) * structure.strength * W.structure;
    if (structure.sweepSide !== 'NEUTRAL') structPts = clamp(structPts + sign(structure.sweepSide) * 5, -W.structure, W.structure);
  } else limitations.push('Market structure needs 30+ closed candles; not scored.');
  let score = trendMomentum + sign(m3.vote) * m3.strength * W.adx + sign(m4.vote) * m4.strength * W.bb + sign(rsi.vote) * rsi.strength * W.rsi + structPts;
  for (const m of models) if (!m.available) limitations.push(m.name + ': ' + m.detail);

  // 3. Timing / confirmation / context timeframes.
  const lean: Vote = score > 0 ? 'BULLISH' : score < 0 ? 'BEARISH' : 'NEUTRAL';
  const context = contextRows(tf, byTf, lean);
  let penalty = 0;
  for (const row of context) {
    if (row.status !== 'AVAILABLE') { limitations.push(row.tf + ' (' + ROLE_TEXT[row.role] + ') unavailable' + (row.detail ? ': ' + row.detail : '') + '; analysis continues on ' + tf + '.'); penalty += row.role === 'context' ? 5 : 8; continue; }
    if (row.agrees === true) { supporting.push(row.tf + ' ' + ROLE_TEXT[row.role] + ' agrees (' + row.detail + ').'); score += sign(lean) * (row.role === 'context' ? 4 : 3); }
    else if (row.agrees === false) { conflicting.push(row.tf + ' ' + ROLE_TEXT[row.role] + ' is against it (' + row.detail + ').'); penalty += row.role === 'context' ? 10 : 8; }
  }
  /* 3b. Volume Analysis Engine (selected timeframe, server/lib/volumeengine.js via buildAnalysis).
     Weighted confluence, never a hard gate: unavailable volume (Deriv publishes none) contributes
     exactly 0 and is named as a limitation, so Deriv markets decide exactly as before. When real
     volume exists it is scored conservatively: buy/sell imbalance max ±12 scaled by strength
     (halved when OBV divergence contradicts it), volume-profile position ±3, nearest-FVG
     alignment ±3. Multi-timeframe volume agreement is shown as evidence, not scored (the context
     directions above already are). FVG geometry is price-based and is scored the same way whether
     or not the feed carries volume. */
  const vol: VolumeEvidence | null = e.volume ?? null;
  const volSign = (b: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | null): number => (b === 'BULLISH' ? 1 : b === 'BEARISH' ? -1 : 0);
  if (vol) {
    if (!vol.available) {
      limitations.push('Volume unavailable on ' + tf + ' (' + vol.kindLabel + '): ' + (vol.reason || 'the feed publishes no volume') + ' Volume-profile and imbalance scoring is skipped; Fair Value Gap geometry (price-based) is still read.');
      const bullBelow = vol.nearestBullishFvg !== null && price !== null && vol.nearestBullishFvg < price;
      const bearAbove = vol.nearestBearishFvg !== null && price !== null && vol.nearestBearishFvg > price;
      const fvgPts = bullBelow && !bearAbove ? 3 : bearAbove && !bullBelow ? -3 : 0;
      if (fvgPts !== 0) {
        score += fvgPts;
        const fvgText = 'Fair Value Gaps (price geometry): ' + (vol.nearestBullishFvg !== null ? 'nearest bullish midpoint ' + fmtPx(vol.nearestBullishFvg) + ' (' + vol.bullishFvgUnfilled + ' unfilled)' : 'no live bullish FVG') + '; ' + (vol.nearestBearishFvg !== null ? 'nearest bearish midpoint ' + fmtPx(vol.nearestBearishFvg) + ' (' + vol.bearishFvgUnfilled + ' unfilled)' : 'no live bearish FVG') + '; weighted ' + (fvgPts > 0 ? '+' : '') + fvgPts + ' pts.';
        if (lean !== 'NEUTRAL') (fvgPts === sign(lean) ? supporting : conflicting).push(fvgText); else limitations.push(fvgText);
      }
    } else {
      let imbPts = volSign(vol.imbalanceBias) * Math.min(1, (vol.imbalanceStrengthPct ?? 0) / 100) * 12;
      if (imbPts !== 0 && vol.divergence && volSign(vol.divergence) !== Math.sign(imbPts)) imbPts *= 0.5;
      let profPts = 0;
      if (vol.poc !== null && price !== null) profPts = (price > vol.poc ? 1 : price < vol.poc ? -1 : 0) * 3;
      let fvgPts = 0;
      const bullBelow = vol.nearestBullishFvg !== null && price !== null && vol.nearestBullishFvg < price;
      const bearAbove = vol.nearestBearishFvg !== null && price !== null && vol.nearestBearishFvg > price;
      if (bullBelow && !bearAbove) fvgPts = 3; else if (bearAbove && !bullBelow) fvgPts = -3;
      const volPts = clamp(imbPts + profPts + fvgPts, -18, 18);
      score += volPts;
      const kindNote = ' (' + vol.kindLabel + (vol.stale ? ', stale candles' : '') + ')';
      const imbText = 'Volume imbalance ' + (vol.imbalanceBias ?? 'NEUTRAL').toLowerCase() + ': delta ' + (vol.deltaPct20 !== null ? (vol.deltaPct20 > 0 ? '+' : '') + r1(vol.deltaPct20) + '%' : 'n/a') + ' over 20 bars, strength ' + (vol.imbalanceStrengthPct !== null ? Math.round(vol.imbalanceStrengthPct) : 'n/a') + '/100' + kindNote + (volPts !== 0 ? '; weighted ' + (volPts > 0 ? '+' : '') + Math.round(volPts) + ' pts' : '') + '.';
      if (vol.imbalanceBias && vol.imbalanceBias !== 'NEUTRAL') (volSign(vol.imbalanceBias) === sign(lean) ? supporting : conflicting).push(imbText);
      else limitations.push(imbText + ' Movement is balanced; no volume edge scored.');
      if (vol.poc !== null && price !== null) {
        const profText = 'Volume profile: price ' + (price >= vol.poc ? 'above' : 'below') + ' POC ' + fmtPx(vol.poc) + (vol.vah !== null && vol.val !== null ? ' (VAH ' + fmtPx(vol.vah) + ' / VAL ' + fmtPx(vol.val) + ')' : '') + kindNote + '.';
        ((price > vol.poc ? 1 : -1) === sign(lean) && lean !== 'NEUTRAL' ? supporting : conflicting).push(profText);
      }
      if (vol.nearestBullishFvg !== null || vol.nearestBearishFvg !== null) {
        const fvgText = 'Fair Value Gaps: ' + (vol.nearestBullishFvg !== null ? 'nearest bullish midpoint ' + fmtPx(vol.nearestBullishFvg) + ' (' + vol.bullishFvgUnfilled + ' unfilled)' : 'no live bullish FVG') + '; ' + (vol.nearestBearishFvg !== null ? 'nearest bearish midpoint ' + fmtPx(vol.nearestBearishFvg) + ' (' + vol.bearishFvgUnfilled + ' unfilled)' : 'no live bearish FVG') + '.';
        if (fvgPts !== 0 && lean !== 'NEUTRAL') (fvgPts === sign(lean) ? supporting : conflicting).push(fvgText);
        else limitations.push(fvgText);
      }
      if (vol.absorption) limitations.push('Volume absorption on the last closed ' + tf + ' candle: ' + vol.absorption.replaceAll('_', ' ').toLowerCase() + kindNote + '.');
      if (vol.exhaustion) limitations.push('Volume exhaustion risk on the last closed ' + tf + ' candle: ' + vol.exhaustion.replaceAll('_', ' ').toLowerCase() + kindNote + '.');
      if (vol.divergence && vol.imbalanceBias && vol.divergence !== vol.imbalanceBias) limitations.push('OBV divergence (' + vol.divergence.toLowerCase() + ') contradicts the imbalance bias; imbalance points halved.');
      /* Multi-timeframe volume agreement (descriptive): context frames carrying real volume. */
      const mtfAgree = context.filter(r => volSign(byTf.get(r.tf)?.volume?.available ? byTf.get(r.tf)?.volume?.imbalanceBias ?? null : null) !== 0 && volSign(byTf.get(r.tf)?.volume?.imbalanceBias ?? null) === sign(lean) && lean !== 'NEUTRAL');
      const mtfAgainst = context.filter(r => { const b = byTf.get(r.tf)?.volume; return !!b?.available && volSign(b.imbalanceBias) !== 0 && lean !== 'NEUTRAL' && volSign(b.imbalanceBias) !== sign(lean); });
      if (mtfAgree.length) supporting.push('Volume imbalance agrees on ' + mtfAgree.map(r => r.tf).join(', ') + ' (' + vol.kindLabel.toLowerCase() + ', shown not scored).');
      if (mtfAgainst.length) conflicting.push('Volume imbalance is against the ' + (lean === 'BULLISH' ? 'bullish' : 'bearish') + ' lean on ' + mtfAgainst.map(r => r.tf).join(', ') + ' (shown, not scored).');
    }
  } else {
    limitations.push('No volume block on ' + tf + ' analysis; volume not scored.');
  }

  score = clamp(score, -100, 100);

  // Evidence lists for the models / structure.
  const dirWord = (v: Vote) => (v === 'BULLISH' ? 'bullish' : 'bearish');
  for (const m of models) if (m.available && m.vote !== 'NEUTRAL' && m.strength > 0) (sign(m.vote) === sign(lean) ? supporting : conflicting).push(m.name.replace(/^Model \d · /, '') + ' ' + dirWord(m.vote) + ': ' + m.detail);
  if (rsi.vote !== 'NEUTRAL' && rsi.strength >= 1) (sign(rsi.vote) === sign(lean) ? supporting : conflicting).push(rsi.detail + '.');
  if (structure && structure.bias !== 'NEUTRAL') (sign(structure.bias) === sign(lean) ? supporting : conflicting).push('Structure ' + dirWord(structure.bias) + ': ' + structure.detail + '.');
  if (structure?.sweep) (sign(structure.sweepSide) === sign(lean) ? supporting : conflicting).push(structure.sweep + '.');
  if (m2.divergence && m2.divergence !== 'NEUTRAL' && sign(m2.divergence) !== sign(lean)) penalty += 8;
  if (house && h && !h.error && h.signal !== 'WAIT') {
    // Shown, never scored: S1 is itself built from EMA / RSI / MACD votes, so scoring it would double-count them.
    if ((h.signal === 'BUY') === (lean === 'BULLISH') && lean !== 'NEUTRAL') supporting.push(house.note + ' (shown, not scored).');
    else if (lean !== 'NEUTRAL') conflicting.push(house.note + ' (against; shown, not scored).');
  } else if (house && h?.error) limitations.push(house.note);
  if (trend) {
    const tNote = 'Trend engine (' + TREND_STRATEGY + ', closed ' + tf + ' candles): ' + trend.note;
    if (trend.state === 'BUY' || trend.state === 'SELL') {
      if (lean !== 'NEUTRAL' && (trend.state === 'BUY') !== (lean === 'BULLISH')) conflicting.push(tNote + ' Shown, not scored.');
      else supporting.push(tNote + ' Shown, not scored.');
    } else limitations.push(tNote + ' Shown, not scored; the desk decision below is unchanged.');
  }

  // 4. Direction.
  let direction: Decision = score >= DIRECTION_THRESHOLD ? 'BUY' : score <= -DIRECTION_THRESHOLD ? 'SELL' : 'WAIT';
  const bulls = models.filter(m => m.vote === 'BULLISH' && m.strength > 0).length, bears = models.filter(m => m.vote === 'BEARISH' && m.strength > 0).length;
  const squeeze = (e.adx && e.adx.adx < 20) && m4.squeeze === true;
  if (direction === 'WAIT') {
    reasons.push(squeeze ? 'Market is consolidating: ADX ' + r1((e.adx as { adx: number }).adx) + ' (no trend) and the Bollinger Bands are contracting. No valid setup.'
      : 'No valid setup: combined score ' + (score > 0 ? '+' : '') + Math.round(score) + ' (needs ±' + DIRECTION_THRESHOLD + ').');
  }
  // Indicators against structure is always named, even when the score alone already gives WAIT.
  if (direction === 'WAIT' && lean !== 'NEUTRAL' && structure && structure.bias !== 'NEUTRAL' && sign(structure.bias) !== sign(lean) && structure.strength >= 0.5) {
    reasons.unshift('Conflict: ' + (lean === 'BULLISH' ? 'bullish indicators but bearish' : 'bearish indicators but bullish') + ' market structure (' + structure.detail + '). WAIT until they agree.');
  }
  if (direction !== 'WAIT' && bulls >= 2 && bears >= 2) { reasons.push('Indicators conflict materially (' + bulls + ' bullish, ' + bears + ' bearish models).'); direction = 'WAIT'; }
  if (direction !== 'WAIT' && structure && structure.bias !== 'NEUTRAL' && sign(structure.bias) !== (direction === 'BUY' ? 1 : -1) && structure.strength >= 0.5) {
    reasons.push((direction === 'BUY' ? 'Bullish indicators but bearish' : 'Bearish indicators but bullish') + ' market structure (' + structure.detail + '): WAIT for the structure to confirm.');
    direction = 'WAIT';
  }
  // Entry confirmation: a direction needs structure on its side, or a confirmed trend (ADX ≥ 25) when structure is neutral.
  if (direction !== 'WAIT' && (!structure || structure.bias === 'NEUTRAL') && !(e.adx && e.adx.adx >= 25 && sign(m3.vote) === (direction === 'BUY' ? 1 : -1))) {
    reasons.push('No structural confirmation: no recent break of structure or swing sequence on ' + tf + ', and ADX ' + (e.adx ? r1(e.adx.adx) : 'n/a') + ' does not confirm a trend (needs 25+). Treated as consolidation.');
    direction = 'WAIT';
  }
  const ctx = context.filter(r => r.role === 'context' && r.status === 'AVAILABLE');
  if (direction !== 'WAIT' && ctx.length && ctx.every(r => r.agrees === false)) {
    reasons.push('Every available higher timeframe (' + ctx.map(r => r.tf).join(', ') + ') is against the ' + direction + '; the selected timeframe does not override them.');
    direction = 'WAIT';
  }
  // 4b. The shared signal gates (same code as the Signal Analyzer and the scan / Gold / bridge reading).
  let gates: SniperGates | null = null;
  if (direction !== 'WAIT') {
    const rules = gateRulesFor(tf);
    const frames: Record<string, GateFrame | null> = {};
    for (const t of planTfs(tf)) { const ev = byTf.get(t); const k = GATE_KEY[t as SelectableTf]; if (k) frames[k] = ev?.gateFrame ?? null; }
    const g = evaluateSignalGates({ direction, frames, rules });
    const failed = Object.values(g.gates).filter(x => !x.pass);
    gates = { actionable: g.actionable, headline: g.headline, reasons: g.reasons, details: failed.map(x => x.detail), rr: g.levels?.rr ?? null, frames: rules.alignmentFrames };
    if (!g.actionable) {
      reasons.push('Signal gates blocked the ' + direction + ' (' + (g.reasons.join(', ') || 'gate failed') + '): ' + failed.map(x => x.detail).join(' '));
      direction = 'WAIT';
    }
  }

  // 5. Levels: entry, structure stop, minimum-R:R target.
  const atr = e.atr;
  let entry: number | null = null, entrySource: SniperDecision['entrySource'] = null, sl: number | null = null, tp: number | null = null, tp2: number | null = null, rr: number | null = null;
  if (direction !== 'WAIT') {
    const buy = direction === 'BUY';
    entry = qFresh ? (buy ? (q as { ask: number }).ask : (q as { bid: number }).bid) : marketFresh ? (q as { price: number }).price : input.allowLastClose === false ? null : price;
    entrySource = qFresh ? 'BROKER_QUOTE' : marketFresh ? 'MARKET_QUOTE' : input.allowLastClose === false ? null : 'LAST_CLOSE';
    if (!qFresh && !marketFresh && input.allowLastClose !== false) limitations.push('No fresh broker quote: the entry reference is the last ' + tf + ' close; the broker preview re-prices it.');
    if (entry === null && input.allowLastClose === false) { reasons.push('No verified current quote: no entry, stop or target is published.'); direction = 'WAIT'; }
    else if (!fin(atr) || !(atr > 0) || entry === null) { reasons.push('Stop-loss cannot be established: ATR unavailable on ' + tf + '.'); direction = 'WAIT'; }
    else {
      const swing = buy ? [...(structure?.swingLows ?? [])].reverse().find(v => v < (entry as number)) : [...(structure?.swingHighs ?? [])].reverse().find(v => v > (entry as number));
      let stop = swing !== undefined ? (buy ? swing - 0.2 * atr : swing + 0.2 * atr) : null;
      const dist = stop !== null ? Math.abs(entry - stop) : null;
      if (stop === null || dist === null || dist < 0.5 * atr || dist > 3 * atr) stop = buy ? entry - 1.5 * atr : entry + 1.5 * atr;
      const risk = Math.abs(entry - stop);
      const target = buy ? entry + minRR * risk : entry - minRR * risk;
      const levels = buy ? [...(e.resistances ?? []), ...(structure?.swingHighs ?? [])] : [...(e.supports ?? []), ...(structure?.swingLows ?? [])];
      const blocking = levels.filter(v => (buy ? v > entry! + 0.3 * risk && v < target : v < entry! - 0.3 * risk && v > target)).sort((a, b) => (buy ? a - b : b - a))[0];
      if (!(risk > 0)) { reasons.push('Stop-loss cannot be established (zero distance).'); direction = 'WAIT'; }
      else if (blocking !== undefined) {
        const got = Math.abs(blocking - entry) / risk;
        reasons.push('Risk-to-reward to the next ' + (buy ? 'resistance' : 'support') + ' (' + fmtPx(blocking) + ') is ' + got.toFixed(2) + ', below the 1:' + minRR + ' minimum.');
        direction = 'WAIT';
      } else {
        sl = stop; tp = target; rr = Math.round(minRR * 100) / 100;
        // TP2 is never invented: only the next measured opposing structural level beyond TP1, and only
        // when it offers at least 1.5x the minimum reward:risk. Otherwise it stays null ("not published").
        const beyond = levels.filter(v => (buy ? v > target + 0.25 * risk : v < target - 0.25 * risk))
          .sort((a, b) => (buy ? a - b : b - a))[0];
        if (beyond !== undefined && Math.abs(beyond - entry) / risk >= minRR * 1.5) tp2 = beyond;
      }
    }
    if (direction === 'WAIT') { entry = null; entrySource = null; sl = null; tp = null; tp2 = null; rr = null; }
  }
  const fresh = expiresAt !== null && now <= expiresAt;
  if (direction !== 'WAIT' && !fresh) { reasons.push('The ' + tf + ' reading has expired (next candle closed); rescan for a fresh signal.'); direction = 'WAIT'; entry = sl = tp = tp2 = rr = null; entrySource = null; }
  const agreeBonus = supporting.length >= 4 ? 4 : 0;
  const confidence = Math.round(clamp(Math.abs(score) + agreeBonus - penalty, 0, 100));
  const missingPlan = context.some(r => r.status !== 'AVAILABLE');
  return { ...base, gates, direction, score: Math.round(score), confidence, dataQuality: missingPlan ? 'PARTIAL' : 'FULL', essentialMissing: null, models, structure, trend, volume: vol, context,
    supporting, conflicting, limitations, reasons: direction === 'WAIT' ? reasons : [], entry, entrySource, sl, tp, tp2, rr, atr: fin(atr) ? atr : null, price, at, expiresAt, fresh };
}

const fmtPx = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(2) : Math.abs(v) >= 1 ? v.toFixed(4) : v.toFixed(5));

function contextRows(tf: SelectableTf, byTf: ReadonlyMap<EvidenceTf, TfEvidence>, lean: Vote): ContextRow[] {
  return TF_PLAN[tf].map(p => {
    const e = byTf.get(p.tf);
    if (!e) return { tf: p.tf, role: p.role, status: 'MISSING' as const, vote: 'NEUTRAL' as Vote, agrees: null, detail: 'not requested' };
    if (e.status !== 'AVAILABLE') return { tf: p.tf, role: p.role, status: e.status, vote: 'NEUTRAL' as Vote, agrees: null, detail: e.status === 'STALE' ? 'stale' : (e.detail || e.status.toLowerCase()) };
    const v = tfVote(e);
    return { tf: p.tf, role: p.role, status: 'AVAILABLE' as const, vote: v, agrees: v === 'NEUTRAL' || lean === 'NEUTRAL' ? null : v === lean,
      detail: (e.trend ? e.trend.toLowerCase() : v.toLowerCase()) + (e.rsi !== null ? ', RSI ' + r1(e.rsi) : '') };
  });
}

/** The desk / panel signal shape (engine.ts DeskSignal) for a decision. */
export function toDeskSignal(d: SniperDecision, brokerSymbol: string, evidence: readonly TfEvidence[], now: number, digits: number | null = null): DeskSignal {
  const fmt = (v: number | null) => (v === null ? '—' : digits !== null ? v.toFixed(Math.max(0, Math.min(8, digits))) : fmtPx(v));
  const band = d.entry !== null && d.atr !== null ? d.atr * 0.25 : null;
  return {
    symbol: d.symbol, brokerSymbol, engine: d.engine, engineLabel: SNIPER_ENGINE_LABEL, direction: d.direction, houseSignal: d.house?.signal ?? 'WAIT',
    entryLow: d.entry !== null && band !== null ? d.entry - band : null, entryHigh: d.entry !== null && band !== null ? d.entry + band : null,
    entry: d.entry, sl: d.sl, tp: d.tp, tp1: d.tp, tp2: d.tp2, rr: d.rr, confidence: d.confidence, evidence,
    reasons: d.direction === 'WAIT' ? [...d.reasons, ...d.limitations.slice(0, 2)] : d.limitations.length ? d.limitations.map(l => 'Limitation: ' + l) : ['Validated on ' + d.tf + '.'],
    invalidation: d.direction === 'BUY' ? 'A trade through ' + fmt(d.sl) + ' (stop) invalidates the BUY; a new ' + d.tf + ' close against it withdraws it.'
      : d.direction === 'SELL' ? 'A trade through ' + fmt(d.sl) + ' (stop) invalidates the SELL; a new ' + d.tf + ' close against it withdraws it.' : 'No directional signal.',
    at: d.at, ageMs: d.at !== null ? Math.max(0, now - d.at) : null, fresh: d.fresh, complete: d.essentialMissing === null,
    tf: d.tf, expiresAt: d.expiresAt, dataQuality: d.dataQuality, score: d.score, models: d.models, supporting: d.supporting, conflicting: d.conflicting, limitations: d.limitations,
    context: d.context.map(r => ({ tf: r.tf, role: ROLE_TEXT[r.role], status: r.status, vote: r.vote, agrees: r.agrees, detail: r.detail })),
    structureText: d.structure ? d.structure.detail + (d.structure.sweep ? ' · ' + d.structure.sweep : '') : null, entrySource: d.entrySource, minRR: d.minRR, trend: d.trend
  };
}
