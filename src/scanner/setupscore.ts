/*
 * Shared setup score — one weighted quality score layered on top of the
 * existing signal engine.
 *
 *   The engine (scanSignalsPreferred → localDecision) still decides
 *   BUY / SELL / WAIT and the entry, stop and targets. This module only
 *   grades how well the evidence around that decision lines up, and it is the
 *   single implementation used by the Market Scanner, the Signal Analyzer and
 *   Sniper Entry. Alerts and replay figures keep the engine's own confidence.
 *
 * Weights (total 100):
 *   HTF trend 20 · price action 20 · setup 20 · indicators 15 ·
 *   entry confirmation 15 · news / conditions 10
 *
 * Classes: 80–100 STRONG · 70–79 VALID · 50–69 WEAK · below 50 NO TRADE.
 * A failed critical confirmation or risk check forces NO TRADE whatever the
 * score. Missing data scores zero — nothing is estimated or filled in.
 */
import type { CalendarRisk, Direction, Quote, Reading, Side, TfAnalysis, Tone } from './types.ts';
import { alignment, priceAction, type PriceAction } from './priceaction.ts';
import { ANALYSIS_MIN_RR } from '../../server/lib/rrpolicy.js';

export const SCORE_WEIGHTS = Object.freeze({ htf: 20, priceAction: 20, setup: 20, indicators: 15, entry: 15, conditions: 10 });
export type SetupClass = 'STRONG' | 'VALID' | 'WEAK' | 'NO TRADE';
export const SETUP_CLASSES: readonly SetupClass[] = ['STRONG', 'VALID', 'WEAK', 'NO TRADE'];

export interface ScoreComponent {
  readonly key: keyof typeof SCORE_WEIGHTS;
  readonly label: string;
  readonly weight: number;
  readonly points: number;
  readonly detail: string;
}

export interface SetupScore {
  /** 0–100, or null when there is no validated engine reading to grade. */
  readonly score: number | null;
  readonly cls: SetupClass;
  readonly tone: Tone;
  /** Direction graded: the engine side, or its lean for a WAIT. */
  readonly side: Side;
  readonly components: readonly ScoreComponent[];
  /** Failed critical / risk checks. Any entry forces NO TRADE. */
  readonly overrides: readonly string[];
  /** Reward : risk to TP1 from the engine's levels, or null. */
  readonly rr: number | null;
  readonly summary: string;
}

export interface ScoreInput {
  readonly reading: Reading | null;
  /** Selected timeframe. */
  readonly analysis: TfAnalysis | null;
  readonly h4: TfAnalysis | null;
  readonly d1: TfAnalysis | null;
  readonly calendar: CalendarRisk;
  readonly quote?: Quote | null;
  readonly nowMs: number;
  /** Quotes older than this are not used for the entry-distance check. Default 2 minutes. */
  readonly quoteMaxAgeMs?: number;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const usable = (a: TfAnalysis | null | undefined): a is TfAnalysis => !!a && a.status === 'AVAILABLE' && !a.stale;

export function classify(score: number | null, overrides: readonly string[] = []): SetupClass {
  if (score === null || overrides.length) return 'NO TRADE';
  return score >= 80 ? 'STRONG' : score >= 70 ? 'VALID' : score >= 50 ? 'WEAK' : 'NO TRADE';
}
export const classTone = (cls: SetupClass): Tone => (cls === 'STRONG' ? 'good' : cls === 'VALID' ? 'gold' : cls === 'WEAK' ? 'warn' : 'muted');

/** Reward : risk to TP1, null unless entry / stop / TP1 are ordered for the side. */
export function rewardRisk(side: Side, entry: number | null, stop: number | null, tp1: number | null): number | null {
  if (side === 'WAIT' || !finite(entry) || !finite(stop) || !finite(tp1) || entry <= 0 || stop <= 0 || tp1 <= 0) return null;
  const ordered = side === 'BUY' ? stop < entry && entry < tp1 : tp1 < entry && entry < stop;
  if (!ordered) return null;
  return Math.round((Math.abs(tp1 - entry) / Math.abs(entry - stop)) * 100) / 100;
}

function htfFrame(side: 'BUY' | 'SELL', a: TfAnalysis | null, name: string): { points: number; text: string } {
  if (!usable(a)) return { points: 0, text: `${name} unavailable` };
  const trendDir: Direction = a.trend === 'UPTREND' ? 'BULLISH' : a.trend === 'DOWNTREND' ? 'BEARISH' : 'NEUTRAL';
  const t = alignment(side, trendDir), d = alignment(side, a.direction);
  if (t === 1) return { points: 10, text: `${name} ${a.trend?.toLowerCase()}` };
  if (t === -1 || d === -1) return { points: 0, text: `${name} against (${(a.trend || 'n/a').toLowerCase()}, ${(a.direction || 'n/a').toLowerCase()})` };
  if (d === 1) return { points: 6, text: `${name} leans with the side (consolidating)` };
  return { points: 3, text: `${name} neutral` };
}

/** Directional indicator reads graded by the scanner (the brief's EMA 9/21/50/200 and SMA 20/50/200, RSI, MACD). */
export const INDICATOR_READS = 8;
/** Eight directional indicator reads, worded as the Signal Analyzer table words them. Each is one vote; together
 *  they are worth SCORE_WEIGHTS.indicators (15), so no single indicator — and no single crossover — can carry a setup. */
export function indicatorVotes(a: TfAnalysis | null): { bull: number; bear: number; available: number; detail: string[] } {
  const out = { bull: 0, bear: 0, available: 0, detail: [] as string[] };
  if (!usable(a)) return out;
  const p = a.price;
  const vote = (name: string, dir: Direction | null) => {
    if (dir === null) { out.detail.push(`${name} unavailable`); return; }
    out.available++;
    if (dir === 'BULLISH') out.bull++; else if (dir === 'BEARISH') out.bear++;
    out.detail.push(`${name} ${dir.toLowerCase()}`);
  };
  const rsi = a.rsi;
  vote('RSI', !finite(rsi) ? null : rsi >= 70 || rsi <= 30 ? 'NEUTRAL' : rsi >= 55 ? 'BULLISH' : rsi <= 45 ? 'BEARISH' : 'NEUTRAL');
  const h = a.macd?.histogram;
  vote('MACD', !finite(h) ? null : h > 0 ? 'BULLISH' : h < 0 ? 'BEARISH' : 'NEUTRAL');
  const e9 = a.ema9, e21 = a.ema21;
  vote('EMA 9/21', !finite(e9) || !finite(e21) ? null : e9 > e21 ? 'BULLISH' : e9 < e21 ? 'BEARISH' : 'NEUTRAL');
  for (const [name, v] of [['EMA 50', a.ema50], ['EMA 200', a.ema200], ['SMA 20', a.sma20], ['SMA 50', a.sma50], ['SMA 200', a.sma200]] as const) {
    vote(name, !finite(v) || !finite(p) ? null : p > v ? 'BULLISH' : p < v ? 'BEARISH' : 'NEUTRAL');
  }
  return out;
}

/**
 * Grade one instrument. Pure: the same input always gives the same score.
 */
export function setupScore(input: ScoreInput): SetupScore {
  const { reading, analysis, h4, d1, calendar, quote, nowMs } = input;
  const quoteMaxAgeMs = input.quoteMaxAgeMs ?? 120000;
  const overrides: string[] = [];
  const empty = (summary: string, extra: string[] = []): SetupScore => ({
    score: null, cls: 'NO TRADE', tone: 'muted', side: 'WAIT', components: [], overrides: [summary, ...extra], rr: null, summary
  });
  if (!reading || !reading.ok) return empty(reading?.detail ? `No validated engine reading: ${reading.detail}` : 'No validated engine reading.');
  if (reading.dailyOnly) return empty('Daily context only — the engine gives no intraday setup for this market here.');

  const engineSide = reading.side;
  const side: 'BUY' | 'SELL' | null = engineSide === 'BUY' || engineSide === 'SELL' ? engineSide
    : reading.bias === 'BULLISH' ? 'BUY' : reading.bias === 'BEARISH' ? 'SELL' : null;
  if (engineSide === 'WAIT') overrides.push(`Engine: WAIT${reading.waitReason ? ` (${reading.waitReason.replace(/_/g, ' ').toLowerCase()})` : ''} — no setup to trade.`);
  if (analysis?.status === 'INVALID_DATA') overrides.push(`Selected timeframe has invalid candle evidence${analysis.detail ? `: ${analysis.detail}` : '.'}`);
  else if (!analysis || analysis.status === 'UNAVAILABLE') overrides.push(`Selected timeframe has no verified candles${analysis?.detail ? `: ${analysis.detail}` : '.'}`);
  else if (analysis.stale || analysis.status === 'STALE') overrides.push('Selected timeframe data is stale (market closed or feed paused).');

  const comps: ScoreComponent[] = [];
  const push = (key: keyof typeof SCORE_WEIGHTS, label: string, points: number, detail: string) => {
    const weight = SCORE_WEIGHTS[key];
    comps.push({ key, label, weight, points: Math.max(0, Math.min(weight, Math.round(points))), detail });
  };

  /* 1. HTF trend (20): H4 and D1, 10 each. */
  if (side) {
    const a = htfFrame(side, h4, 'H4'), b = htfFrame(side, d1, 'D1');
    push('htf', 'Higher-timeframe trend', a.points + b.points, `${a.text} · ${b.text}`);
  } else push('htf', 'Higher-timeframe trend', 0, 'No direction to grade.');

  /* 2. Price action (20): structure 8, candle confirmation 6, breakout / pullback 6, opposing reversal or structure change zeroes the last two. */
  const pa: PriceAction | null = usable(analysis) ? priceAction(analysis) : null;
  if (side && pa) {
    let pts = 0; const why: string[] = [];
    const s = alignment(side, pa.structureDirection);
    if (s === 1) { pts += 8; why.push('structure with the side'); } else if (s === -1) why.push('structure against the side'); else why.push('structure ranging');
    const c = alignment(side, pa.candle);
    if (c === 1) { pts += 6; why.push('confirming candle'); } else if (c === -1) why.push('last candle against');
    const ctx = alignment(side, pa.breakout) === 1 || alignment(side, pa.pullback) === 1 || alignment(side, pa.structureChange) === 1;
    if (ctx) { pts += 6; why.push(pa.breakout ? 'breakout' : pa.pullback ? 'pullback entry' : 'structure change'); }
    const against = alignment(side, pa.reversal) === -1 || alignment(side, pa.structureChange) === -1;
    if (against) { pts = Math.min(pts, 8); why.push('opposing reversal pattern'); }
    push('priceAction', 'Price action', pts, why.join(' · '));
  } else push('priceAction', 'Price action', 0, side ? 'Not enough verified closed candles.' : 'No direction to grade.');

  /* 3. Setup (20): complete ordered levels 8, reward:risk up to 6, engine MTF confirmation up to 6. */
  const rr = rewardRisk(engineSide, reading.entry, reading.stopLoss, reading.tp1);
  if (engineSide === 'BUY' || engineSide === 'SELL') {
    let pts = 0; const why: string[] = [];
    if (rr !== null) { pts += 8; why.push('entry / stop / TP1 ordered'); } else { why.push('levels missing or inconsistent'); overrides.push('Engine levels are missing or inconsistent with the side.'); }
    if (rr !== null) {
      pts += rr >= 2 ? 6 : rr >= 1.5 ? 4 : rr >= 1 ? 2 : 0;
      why.push(`R:R 1:${rr.toFixed(2)}`);
      if (rr < ANALYSIS_MIN_RR) overrides.push(`Risk check: reward to TP1 (1:${rr.toFixed(2)}) is below the 1:${ANALYSIS_MIN_RR} analysis minimum.`);
    }
    const m = reading.mtfSignal;
    if (/_CONFIRMED$/.test(m)) { pts += 6; why.push('engine timeframes confirmed'); } else if (/_LEAN$/.test(m)) { pts += 3; why.push('engine timeframes lean'); }
    push('setup', 'Setup quality', pts, why.join(' · '));
  } else push('setup', 'Setup quality', 0, 'The engine has no setup (WAIT).');

  /* 4. Indicators (15): RSI, MACD, EMA 9/21, price vs EMA 50 / 200 and SMA 20 / 50 / 200 — the share of the
     eight reads that agree with the side, scaled to 15. A missing read counts as not agreeing (never assumed). */
  if (side && usable(analysis)) {
    const v = indicatorVotes(analysis);
    const withSide = side === 'BUY' ? v.bull : v.bear;
    push('indicators', 'Indicators', Math.round((withSide / INDICATOR_READS) * SCORE_WEIGHTS.indicators), `${withSide} of ${v.available} directional reads with the side (${v.detail.join(', ')})`);
  } else push('indicators', 'Indicators', 0, side ? 'Indicators unavailable on the selected timeframe.' : 'No direction to grade.');

  /* 5. Entry confirmation (15): selected timeframe agrees 9 (neutral 4), live price still near the entry 6. */
  if (side && usable(analysis)) {
    let pts = 0; const why: string[] = [];
    const d = alignment(side, analysis.direction);
    if (d === 1) { pts += 9; why.push(`${analysis.timeframe} agrees`); }
    else if (d === 0) { pts += 4; why.push(`${analysis.timeframe} neutral`); }
    else { why.push(`${analysis.timeframe} contradicts`); if (engineSide !== 'WAIT') overrides.push(`Critical confirmation failed: ${analysis.timeframe} reads ${String(analysis.direction).toLowerCase()} against the ${engineSide}.`); }
    const px = quote && finite(quote.price) && quote.price > 0 && quote.at > 0 && nowMs - quote.at <= quoteMaxAgeMs ? quote.price : null;
    const atr = analysis.atr;
    if ((engineSide === 'BUY' || engineSide === 'SELL') && px !== null && finite(reading.entry) && finite(atr) && atr > 0) {
      const moved = (px - reading.entry) * (engineSide === 'BUY' ? 1 : -1);
      if (finite(reading.stopLoss) && (engineSide === 'BUY' ? px <= reading.stopLoss : px >= reading.stopLoss)) {
        why.push('live price is past the stop reference');
        overrides.push('Risk check: the live price is already past the stop reference.');
      } else if (Math.abs(moved) <= 0.5 * atr) { pts += 6; why.push('live price within 0.5 ATR of entry'); }
      else if (moved > 0) { pts += 2; why.push('price has run past the entry (chasing)'); }
      else why.push('price moved against the entry');
    } else if (engineSide === 'BUY' || engineSide === 'SELL') why.push('no fresh live price to check the entry');
    push('entry', 'Entry confirmation', pts, why.join(' · '));
  } else push('entry', 'Entry confirmation', 0, side ? 'Selected timeframe unavailable.' : 'No direction to grade.');

  /* 6. News / conditions (10): calendar 6, volatility 4. */
  {
    let pts = 0; const why: string[] = [];
    if (calendar.phase === 'clear') { pts += 6; why.push('no high-impact release within 3 h'); }
    else if (calendar.phase === 'ahead') { pts += 3; why.push(calendar.detail || 'high-impact release ahead'); }
    else if (calendar.phase === 'aside') { why.push(calendar.detail || 'inside a stand-aside window'); overrides.push(`Risk check: ${calendar.detail || 'inside a high-impact news stand-aside window'}.`); }
    else why.push('calendar unavailable — not graded');
    const vol = usable(analysis) ? analysis.volatility?.label : undefined;
    if (vol === 'NORMAL') { pts += 4; why.push('volatility normal'); }
    else if (vol === 'SUBDUED') { pts += 2; why.push('volatility subdued'); }
    else if (vol === 'ELEVATED') { pts += 1; why.push('volatility elevated'); }
    else why.push('volatility unavailable');
    push('conditions', 'News & conditions', pts, why.join(' · '));
  }

  const score = comps.reduce((s, c) => s + c.points, 0);
  const cls = classify(score, overrides);
  const gradedSide: Side = engineSide !== 'WAIT' ? engineSide : side ?? 'WAIT';
  const summary = overrides.length ? `NO TRADE — ${overrides[0]}` : `${cls} ${gradedSide} setup (${score}/100).`;
  return { score, cls, tone: classTone(cls), side: gradedSide, components: comps, overrides, rr, summary };
}
