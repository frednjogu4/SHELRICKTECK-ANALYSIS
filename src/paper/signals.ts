/*
 * Multi-timeframe technical signal engine (1D, 4H, 2H, 15M, 5M, 1M).
 *
 * Each timeframe is read on its own closed candles only — the forming candle
 * never votes — and produces BUY, SELL or WAIT with the evidence behind it.
 *
 *   Every enabled directional indicator votes +1 (bullish), −1 (bearish) or 0
 *   (neutral / stretched); an indicator without data does not vote.
 *   Indicator agreement = votes on the leading side ÷ indicators that voted.
 *   Technical strength  = |bullish − bearish| ÷ indicators that voted × 100.
 *   Coverage            = indicators that voted ÷ enabled directional indicators.
 *   Confidence          = agreement × coverage (only when the data is VALID).
 *
 * Confidence is the share of the configured evidence that agrees. It is a
 * classification of evidence, NOT a probability of profit. WAIT is returned
 * when indicators conflict, data is stale or unavailable, too few indicators
 * voted, or a threshold is not met.
 */
import type { Bar, TfId } from '../chartdesk/types.ts';
import { TF } from '../chartdesk/timeframes.ts';
import { adx, atr, bollinger, ema, macd, parabolicSar, rsi, sma, stochastic } from '../chartdesk/indicators.ts';
import { analyzeSmc } from '../chartdesk/smc.ts';
import type { CentreConfig, IndicatorId } from './config.ts';
import { bandOf, INDICATOR_LABEL } from './config.ts';
import { fin } from './math.ts';

export type Signal = 'BUY' | 'SELL' | 'WAIT';
export type Quality = 'VALID' | 'STALE' | 'UNAVAILABLE';
export const SIGNAL_METHOD = 'Each enabled indicator votes bullish, bearish or neutral on closed candles. Agreement = leading-side votes ÷ votes; strength = |bullish − bearish| ÷ votes; confidence = agreement × coverage of the enabled indicators, only on valid data. Confidence classifies evidence; it is not a probability of profit.';
export const MIN_BARS = 60;

export interface Contribution {
  readonly id: IndicatorId;
  readonly label: string;
  /** +1 bullish, −1 bearish, 0 neutral; null = no data (does not vote). */
  readonly vote: 1 | -1 | 0 | null;
  readonly directional: boolean;
  readonly value: string;
  readonly why: string;
}

export interface SignalInput {
  readonly status: string;           /* data-layer status: OK, STALE, … */
  readonly closed: readonly Bar[];
  readonly stale: boolean;
  readonly feed: string;
  readonly lastCloseEnd: number | null;
  readonly note: string;
  readonly hasVolume: boolean;
}

export interface TfSignal {
  readonly tf: TfId;
  readonly signal: Signal;
  readonly trend: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'N/A';
  readonly strength: number | null;
  readonly confidence: number | null;
  readonly agreement: number | null;
  readonly band: string;
  readonly quality: Quality;
  readonly qualityNote: string;
  readonly contributors: readonly Contribution[];
  readonly bull: number;
  readonly bear: number;
  readonly voted: number;
  readonly support: number | null;
  readonly resistance: number | null;
  readonly atr: number | null;
  readonly lastClose: number | null;
  readonly lastClosedT: number | null;
  readonly nextReviewT: number | null;
  readonly reasons: readonly string[];
  readonly feed: string;
  readonly closedBars: number;
  readonly structure: string;
  readonly lastBreak: { readonly type: 'BOS' | 'CHOCH'; readonly dir: 'BULLISH' | 'BEARISH'; readonly t: number; readonly level: number } | null;
  readonly breakout: 1 | -1 | 0 | null;
  readonly enabled: boolean;
}

const lastOf = (l: readonly (number | null)[]): number | null => { for (let i = l.length - 1; i >= 0; i--) { const v = l[i]; if (fin(v)) return v; } return null; };
const at = (l: readonly (number | null)[], i: number): number | null => { const v = l[i]; return fin(v) ? v : null; };
const fmt = (v: number | null, d = 2): string => (v === null ? 'N/A' : v.toFixed(d));

function unavailable(tf: TfId, enabled: boolean, quality: Quality, note: string, feed: string, closedBars: number, lastClosedT: number | null): TfSignal {
  return {
    tf, signal: 'WAIT', trend: 'N/A', strength: null, confidence: null, agreement: null, band: 'N/A', quality, qualityNote: note, contributors: [], bull: 0, bear: 0, voted: 0,
    support: null, resistance: null, atr: null, lastClose: null, lastClosedT, nextReviewT: null, reasons: [note], feed, closedBars, structure: 'N/A', lastBreak: null, breakout: null, enabled
  };
}

/** Swing pivots (fractal of `k` bars each side) for support / resistance and Fibonacci context. */
function pivots(b: readonly Bar[], k: number, from: number): { highs: number[]; lows: number[] } {
  const highs: number[] = [], lows: number[] = [];
  for (let i = Math.max(from, k); i < b.length - k; i++) {
    const x = b[i] as Bar; let hi = true, lo = true;
    for (let j = i - k; j <= i + k; j++) { if (j === i) continue; const y = b[j] as Bar; if (y.h >= x.h) hi = false; if (y.l <= x.l) lo = false; }
    if (hi) highs.push(x.h); if (lo) lows.push(x.l);
  }
  return { highs, lows };
}

export function tfSettings(cfg: CentreConfig, tf: TfId): { enabled: boolean; minConfidence: number } {
  return (cfg.timeframes as Readonly<Record<string, { enabled: boolean; minConfidence: number }>>)[tf] ?? { enabled: true, minConfidence: cfg.scanner.minConfidence };
}

export function computeSignal(tf: TfId, input: SignalInput, cfg: CentreConfig, digits: number): TfSignal {
  const enabled = tfSettings(cfg, tf).enabled;
  const b = input.closed;
  const lastT = b.length ? (b[b.length - 1] as Bar).t : null;
  if (input.status !== 'OK' && input.status !== 'STALE') return unavailable(tf, enabled, 'UNAVAILABLE', input.note || `No candle data (${input.status}).`, input.feed, b.length, lastT);
  if (b.length < MIN_BARS) return unavailable(tf, enabled, 'UNAVAILABLE', `Only ${b.length} closed candles (at least ${MIN_BARS} are needed).`, input.feed, b.length, lastT);
  const quality: Quality = input.stale || input.status === 'STALE' ? 'STALE' : 'VALID';
  const I = cfg.indicators;
  const closes = b.map(x => x.c);
  const n = b.length, last = b[n - 1] as Bar, c = last.c;
  const atrL = atr(b, I.atr.period), A = lastOf(atrL);
  const tol = A !== null ? A * 0.05 : 0;
  const out: Contribution[] = [];
  const push = (id: IndicatorId, vote: Contribution['vote'], directional: boolean, value: string, why: string) => out.push({ id, label: INDICATOR_LABEL[id], vote, directional, value, why });

  if (I.ema.enabled) {
    const [p1, p2, p3, p4] = I.ema.periods as [number, number, number, number];
    const e1 = lastOf(ema(closes, p1)), e2 = lastOf(ema(closes, p2)), e3 = lastOf(ema(closes, p3)), e4 = n >= p4 ? lastOf(ema(closes, p4)) : null;
    if (e1 === null || e2 === null || e3 === null) push('ema', null, true, 'N/A', 'Not enough candles.');
    else {
      const up = e1 > e2 && e2 > e3 && c > e2, dn = e1 < e2 && e2 < e3 && c < e2;
      const long = e4 === null ? `EMA ${p4} needs ${p4} candles` : c > e4 ? `price above EMA ${p4}` : `price below EMA ${p4}`;
      push('ema', up ? 1 : dn ? -1 : 0, true, `${fmt(e1, digits)} / ${fmt(e2, digits)} / ${fmt(e3, digits)}${e4 !== null ? ' / ' + fmt(e4, digits) : ''}`, `${up ? `Bullish stack EMA ${p1} > ${p2} > ${p3}` : dn ? `Bearish stack EMA ${p1} < ${p2} < ${p3}` : 'EMAs mixed'}; ${long}.`);
    }
  }
  if (I.sma.enabled) {
    const s = lastOf(sma(closes, I.sma.period));
    push('sma', s === null ? null : c > s + tol ? 1 : c < s - tol ? -1 : 0, true, fmt(s, digits), s === null ? 'Not enough candles.' : `Close ${c > s ? 'above' : 'below'} SMA ${I.sma.period}.`);
  }
  if (I.rsi.enabled) {
    const r = lastOf(rsi(closes, I.rsi.period));
    const v: Contribution['vote'] = r === null ? null : r >= I.rsi.overbought || r <= I.rsi.oversold ? 0 : r >= 55 ? 1 : r <= 45 ? -1 : 0;
    push('rsi', v, true, fmt(r, 1), r === null ? 'Not enough candles.' : r >= I.rsi.overbought ? `Overbought (≥ ${I.rsi.overbought}): stretched, no fresh bullish vote.` : r <= I.rsi.oversold ? `Oversold (≤ ${I.rsi.oversold}): stretched, no fresh bearish vote.` : r >= 55 ? 'Bullish momentum zone (≥ 55).' : r <= 45 ? 'Bearish momentum zone (≤ 45).' : 'Neutral zone (45–55).');
  }
  if (I.macd.enabled) {
    const m = macd(closes, I.macd.fast, I.macd.slow, I.macd.signal);
    const h = lastOf(m.hist), l = lastOf(m.line), s = lastOf(m.signal);
    push('macd', h === null || l === null || s === null ? null : h > 0 && l > s ? 1 : h < 0 && l < s ? -1 : 0, true, h === null ? 'N/A' : `hist ${h.toFixed(digits + 1)}`, h === null ? 'Not enough candles.' : h > 0 ? 'MACD above its signal line.' : h < 0 ? 'MACD below its signal line.' : 'MACD flat.');
  }
  if (I.bollinger.enabled) {
    const bb = bollinger(closes, I.bollinger.period, I.bollinger.k);
    const u = lastOf(bb.upper), mid = lastOf(bb.mid), lo = lastOf(bb.lower);
    const v: Contribution['vote'] = u === null || mid === null || lo === null ? null : c > u || c < lo ? 0 : c > mid ? 1 : c < mid ? -1 : 0;
    push('bollinger', v, true, mid === null ? 'N/A' : `${fmt(lo, digits)} – ${fmt(u, digits)}`, mid === null ? 'Not enough candles.' : c > (u as number) ? 'Close above the upper band: stretched.' : c < (lo as number) ? 'Close below the lower band: stretched.' : `Close ${c > mid ? 'above' : 'below'} the middle band.`);
  }
  if (I.atr.enabled) push('atr', 0, false, A === null ? 'N/A' : `${A.toFixed(digits)} (${((A / c) * 100).toFixed(2)} %)`, 'Volatility context for stops; not a directional vote.');
  if (I.adx.enabled) {
    const d = adx(b, I.adx.period);
    const a = lastOf(d.adx), p = lastOf(d.plus), m = lastOf(d.minus);
    const v: Contribution['vote'] = a === null || p === null || m === null ? null : a < I.adx.trendMin ? 0 : p > m ? 1 : -1;
    push('adx', v, true, a === null ? 'N/A' : `ADX ${a.toFixed(1)} · +DI ${fmt(p, 1)} · −DI ${fmt(m, 1)}`, a === null ? 'Not enough candles.' : a < I.adx.trendMin ? `ADX below ${I.adx.trendMin}: no trend.` : `Trending; ${(p as number) > (m as number) ? '+DI' : '−DI'} leads.`);
  }
  if (I.stochastic.enabled) {
    const s = stochastic(b, I.stochastic.k, I.stochastic.smooth, I.stochastic.d);
    const k = lastOf(s.k), d = lastOf(s.d);
    const v: Contribution['vote'] = k === null || d === null ? null : k > d && k < 80 ? 1 : k < d && k > 20 ? -1 : 0;
    push('stochastic', v, true, k === null ? 'N/A' : `%K ${k.toFixed(1)} · %D ${fmt(d, 1)}`, k === null ? 'Not enough candles.' : v === 1 ? '%K above %D below 80.' : v === -1 ? '%K below %D above 20.' : 'Stretched or crossing.');
  }
  if (I.psar.enabled) {
    const s = lastOf(parabolicSar(b, I.psar.step, I.psar.max));
    push('psar', s === null ? null : s < c ? 1 : -1, true, fmt(s, digits), s === null ? 'Not enough candles.' : `SAR ${s < c ? 'below' : 'above'} price.`);
  }
  /* structure (shared smart-money rules of the Chart Desk / Strategy Builder) */
  const smc = I.structure.enabled || I.supportResistance.enabled || I.fibonacci.enabled ? analyzeSmc(tf, b, null) : null;
  let lastBreak: TfSignal['lastBreak'] = null;
  let structure = 'N/A';
  if (smc && smc.ok) {
    const ev = [...smc.events].filter(e => e.status === 'CONFIRMED').pop();
    if (ev) lastBreak = { type: ev.type, dir: ev.dir, t: ev.t, level: ev.level };
    structure = `${smc.trend === 'UPTREND' ? 'Uptrend' : smc.trend === 'DOWNTREND' ? 'Downtrend' : smc.trend === 'RANGE' ? 'Range' : 'Unclear'}${ev ? ` · last ${ev.type} ${ev.dir.toLowerCase()} at ${ev.level.toFixed(digits)}` : ''}`;
  }
  if (I.structure.enabled) {
    push('structure', !smc || !smc.ok ? null : smc.trend === 'UPTREND' ? 1 : smc.trend === 'DOWNTREND' ? -1 : 0, true, structure, !smc || !smc.ok ? (smc?.reason || 'Not enough swings.') : 'Trend from confirmed swing structure (closed-candle BOS / CHOCH).');
  }
  /* support / resistance */
  const look = Math.max(0, n - I.supportResistance.lookback);
  const pv = pivots(b, 2, look);
  const resistance = pv.highs.filter(h => h > c).sort((x, y) => x - y)[0] ?? null;
  const support = pv.lows.filter(l => l < c).sort((x, y) => y - x)[0] ?? null;
  if (I.supportResistance.enabled) push('supportResistance', 0, false, `S ${fmt(support, digits)} · R ${fmt(resistance, digits)}`, `Nearest swing levels in the last ${I.supportResistance.lookback} candles (context).`);
  if (I.fibonacci.enabled) {
    const seg = b.slice(look);
    const hi = Math.max(...seg.map(x => x.h)), lo = Math.min(...seg.map(x => x.l));
    const pos = hi > lo ? ((c - lo) / (hi - lo)) * 100 : null;
    push('fibonacci', 0, false, pos === null ? 'N/A' : `${pos.toFixed(1)} % of range`, pos === null ? 'Flat range.' : `Price at ${pos.toFixed(1)} % of the ${seg.length}-candle range (${pos > 61.8 ? 'above 61.8 %' : pos < 38.2 ? 'below 38.2 %' : 'between 38.2 % and 61.8 %'}; context).`);
  }
  if (I.volume.enabled) {
    if (!input.hasVolume) push('volume', null, true, 'N/A', 'The provider sends no volume for this market: volume does not vote.');
    else {
      const vs = lastOf(sma(b.map(x => x.v ?? 0), I.volume.period)), v = last.v ?? 0;
      const dir: 1 | -1 | 0 = last.c > last.o ? 1 : last.c < last.o ? -1 : 0;
      push('volume', vs === null ? null : v > vs ? dir : 0, true, vs === null ? 'N/A' : `${v.toFixed(0)} vs avg ${vs.toFixed(0)}`, vs === null ? 'Not enough candles.' : v > vs ? 'Above-average volume confirms the last candle.' : 'Volume below average: no confirmation.');
    }
  }
  /* breakout and retest */
  let breakout: TfSignal['breakout'] = null;
  if (I.breakout.enabled) {
    const L = I.breakout.lookback;
    if (n < L + 6) push('breakout', null, true, 'N/A', 'Not enough candles.');
    else {
      const prev = b.slice(n - 1 - L, n - 1);
      const hi = Math.max(...prev.map(x => x.h)), lo = Math.min(...prev.map(x => x.l));
      let v: 1 | -1 | 0 = c > hi ? 1 : c < lo ? -1 : 0;
      let why = v === 1 ? `Close broke above the ${L}-candle high ${hi.toFixed(digits)}.` : v === -1 ? `Close broke below the ${L}-candle low ${lo.toFixed(digits)}.` : 'Inside the recent range.';
      if (v === 0 && A !== null) {
        for (let k = n - 6; k < n - 1; k++) {
          const w = b.slice(Math.max(0, k - L), k), x = b[k] as Bar;
          if (w.length < L) continue;
          const wh = Math.max(...w.map(y => y.h)), wl = Math.min(...w.map(y => y.l));
          if (x.c > wh && last.l <= wh + 0.3 * A && c > wh) { v = 1; why = `Broke above ${wh.toFixed(digits)} and the retest held.`; break; }
          if (x.c < wl && last.h >= wl - 0.3 * A && c < wl) { v = -1; why = `Broke below ${wl.toFixed(digits)} and the retest held.`; break; }
        }
      }
      breakout = v;
      push('breakout', v, true, v === 1 ? 'Bullish' : v === -1 ? 'Bearish' : 'None', why);
    }
  }

  const dir = out.filter(x => x.directional);
  const voted = dir.filter(x => x.vote !== null);
  const bull = voted.filter(x => x.vote === 1).length, bear = voted.filter(x => x.vote === -1).length;
  const nv = voted.length;
  const agreement = nv ? (Math.max(bull, bear) / nv) * 100 : null;
  const strength = nv ? (Math.abs(bull - bear) / nv) * 100 : null;
  const coverage = dir.length ? nv / dir.length : 0;
  const confidence = quality === 'VALID' && agreement !== null ? Math.round(agreement * coverage) : null;
  const trend: TfSignal['trend'] = smc && smc.ok && smc.trend !== 'UNKNOWN' && I.structure.enabled ? (smc.trend === 'UPTREND' ? 'BULLISH' : smc.trend === 'DOWNTREND' ? 'BEARISH' : 'NEUTRAL') : bull > bear ? 'BULLISH' : bear > bull ? 'BEARISH' : 'NEUTRAL';
  const reasons: string[] = [];
  const thr = tfSettings(cfg, tf).minConfidence;
  if (!enabled) reasons.push('Timeframe disabled in settings.');
  if (quality !== 'VALID') reasons.push(`Data ${quality.toLowerCase()}: ${input.note || 'the last closed candle is older than the stale limit'}.`);
  if (nv < cfg.confidence.minIndicators) reasons.push(`Only ${nv} indicators voted (minimum ${cfg.confidence.minIndicators}).`);
  if (bull === bear) reasons.push(`Indicators conflict (${bull} bullish, ${bear} bearish).`);
  if (agreement !== null && agreement < cfg.confidence.minAgreement) reasons.push(`Agreement ${agreement.toFixed(0)} % is below ${cfg.confidence.minAgreement} %.`);
  if (confidence !== null && confidence < thr) reasons.push(`Confidence ${confidence} % is below the ${thr} % threshold for this timeframe.`);
  const signal: Signal = reasons.length ? 'WAIT' : bull > bear ? 'BUY' : 'SELL';
  const sec = TF[tf].sec;
  return {
    tf, signal, trend, strength: strength === null ? null : Math.round(strength), confidence, agreement: agreement === null ? null : Math.round(agreement),
    band: bandOf(cfg, confidence), quality, qualityNote: quality === 'VALID' ? 'Closed candles are current.' : input.note || 'The last closed candle is older than the stale limit.',
    contributors: out, bull, bear, voted: nv, support, resistance, atr: A, lastClose: c, lastClosedT: lastT,
    nextReviewT: input.lastCloseEnd !== null ? input.lastCloseEnd + sec : null, reasons, feed: input.feed, closedBars: n, structure, lastBreak, breakout, enabled
  };
}

/** Plain-words summary of how the timeframes relate (conflicts are reported, never forced to agree). */
export function alignmentOf(rows: readonly TfSignal[]): { text: string; tone: 'bull' | 'bear' | 'neutral' | 'warn' } {
  const active = rows.filter(r => r.enabled && r.quality === 'VALID');
  const buys = active.filter(r => r.signal === 'BUY').map(r => r.tf), sells = active.filter(r => r.signal === 'SELL').map(r => r.tf);
  if (!active.length) return { text: 'No timeframe has valid current data.', tone: 'warn' };
  if (buys.length && sells.length) return { text: `Conflicting timeframes: BUY on ${buys.join(', ')} · SELL on ${sells.join(', ')}.`, tone: 'warn' };
  if (buys.length) return { text: `BUY evidence on ${buys.join(', ')}; the others WAIT.`, tone: 'bull' };
  if (sells.length) return { text: `SELL evidence on ${sells.join(', ')}; the others WAIT.`, tone: 'bear' };
  return { text: 'Every active timeframe is WAIT.', tone: 'neutral' };
}

export { at as valueAt };
