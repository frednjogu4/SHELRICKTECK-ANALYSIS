/*
 * Per-timeframe Market State analysis. Every number comes from CLOSED candles
 * of one timeframe through the app's existing engines — no indicator is
 * re-implemented here:
 *   indicators  chartdesk/indicators.ts (EMA, SMA, RSI, MACD, ADX/DMI, ATR,
 *               Bollinger, Stochastic, ROC) — the Chart Desk's library
 *   structure   chartdesk/smc.analyzeSmc → strategy/structure (swings, BOS /
 *               CHOCH with the Strategy Builder's confirmation rule), strategy/
 *               liquidity (swing liquidity, EQH / EQL), strategy/zones (OB, FVG)
 * This file only combines those outputs with the documented rules in RULES.
 * Strength / confidence values are evidence measures, not a probability of profit.
 */
import { adx, atr, bollinger, ema, macd, roc, rsi, sma, stochastic, hasVolume, type Line } from '../chartdesk/indicators.ts';
import { analyzeSmc, type SmcResult } from '../chartdesk/smc.ts';
import type { Bar } from '../chartdesk/types.ts';
import type { StrategyConfig } from '../strategy/config.ts';
import type { Candle, StructureEvent, Swing } from '../strategy/types.ts';
import type { MsThresholds } from './config.ts';
import type { Basis, Dir, LiqStatus, MsSeries, MsTf, PressureSide, RegimeId, TrendWord, VolClass, VolTrend } from './types.ts';
import { MS_TF } from './types.ts';
import { maStrategy, type MaStrategy } from '../../server/lib/mastrategy.js';
export { maStrategyText, readMaStrategy, type MaStrategy } from '../../server/lib/mastrategy.js';

export const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const lastOf = (l: Line): number | null => { const v = l[l.length - 1]; return fin(v) ? v : null; };
const at = (l: Line, back: number): number | null => { const v = l[l.length - 1 - back]; return fin(v) ? v : null; };
const clamp = (v: number, lo = -1, hi = 1) => Math.max(lo, Math.min(hi, v));
const sign = (v: number) => (v > 0 ? 1 : v < 0 ? -1 : 0);

/** Percent of the `window` values before the newest that were smaller than the newest (null when too few). */
export function percentile(l: Line, window = 200, minN = 50): number | null {
  const cur = lastOf(l);
  if (cur === null) return null;
  const prev = l.slice(Math.max(0, l.length - 1 - window), l.length - 1).filter(fin);
  if (prev.length < minN) return null;
  return Math.round((prev.filter(v => v < cur).length / prev.length) * 100);
}

export interface Indicators {
  readonly close: number | null;
  readonly ema9: number | null; readonly ema20: number | null; readonly ema50: number | null; readonly ema100: number | null; readonly ema200: number | null;
  readonly sma50: number | null; readonly sma200: number | null;
  readonly rsi: number | null;
  readonly macd: number | null; readonly macdSignal: number | null; readonly macdHist: number | null;
  readonly adx: number | null; readonly plusDi: number | null; readonly minusDi: number | null;
  readonly atr: number | null;
  readonly bbUpper: number | null; readonly bbLower: number | null; readonly bbWidthPct: number | null;
  readonly stochK: number | null; readonly stochD: number | null;
  readonly roc: number | null;
}

export interface Vote { readonly name: string; readonly value: -1 | 0 | 1; readonly detail: string }

export interface TrendRead {
  readonly word: TrendWord;
  readonly dir: Dir;
  /** Net vote −1 … +1 (null when fewer than 4 votes could be evaluated). */
  readonly net: number | null;
  readonly votes: readonly Vote[];
  /** 0–100 evidence measure: 60 × |net vote| + 40 × min(ADX, 50) / 50. */
  readonly strength: number | null;
  /** Share (%) of the last 20 closes on the trend's side of EMA 20. */
  readonly consistency: number | null;
  readonly momentum: 'RISING' | 'FALLING' | 'FLAT' | 'UNKNOWN';
  readonly acceleration: 'ACCELERATING' | 'DECELERATING' | 'STEADY' | 'UNKNOWN';
  readonly exhaustion: string | null;
  readonly reversal: 'LOW' | 'MODERATE' | 'ELEVATED' | 'UNKNOWN';
  readonly reversalWhy: string;
  readonly emaAlign: 'BULLISH STACK' | 'BEARISH STACK' | 'MIXED' | 'N/A';
  readonly emaAlignDetail: string;
}

export interface StructureRead {
  readonly lastHigh: Swing | null;
  readonly lastLow: Swing | null;
  /** e.g. HH / HL. */
  readonly word: string;
  readonly bias: Dir;
  readonly events: readonly StructureEvent[];
  readonly latest: StructureEvent | null;
  /** Market structure shift: a confirmed CHOCH followed by a confirmed BOS in the same new direction. */
  readonly mss: { readonly choch: StructureEvent; readonly bos: StructureEvent } | null;
  readonly rule: string;
}

export interface LiqLevel {
  readonly id: string;
  readonly price: number;
  readonly kind: string;
  readonly side: 'BUY-SIDE' | 'SELL-SIDE';
  readonly tf: string;
  readonly t: number;
  readonly status: LiqStatus;
  readonly statusT: number | null;
  readonly basis: Basis;
  readonly note: string;
  /** Zones (FVG / OB) carry a bottom; levels do not. */
  readonly bottom?: number | undefined;
}

export interface VolRead {
  readonly atr: number | null;
  readonly atrPct: number | null;
  readonly atrPctile: number | null;
  readonly bbWidthPct: number | null;
  readonly bbPctile: number | null;
  /** Standard deviation of the last 20 log returns, % per candle. */
  readonly hv: number | null;
  readonly hvPctile: number | null;
  /** Range of the newest closed candle in ATR. */
  readonly rangeAtr: number | null;
  /** ATR now vs `volLookback` candles ago (fraction). */
  readonly atrChange: number | null;
  readonly cls: VolClass;
  readonly trend: VolTrend;
  readonly why: string;
}

export interface PressureComponent { readonly name: string; readonly value: number; readonly detail: string }
export interface MomentumRead {
  readonly rsi: number | null; readonly macdHist: number | null; readonly stochK: number | null; readonly stochD: number | null; readonly roc: number | null;
  readonly adx: number | null; readonly plusDi: number | null; readonly minusDi: number | null;
  /** Mean signed body / range of the last 10 closed candles (−1 … +1). */
  readonly candle: number | null;
  readonly volume: string;
  readonly macdState: Dir | 'N/A';
  readonly pressure: { readonly score: number | null; readonly buyers: number | null; readonly sellers: number | null; readonly side: PressureSide; readonly components: readonly PressureComponent[] };
}

export interface SrLevel {
  readonly price: number;
  readonly kind: 'SUPPORT' | 'RESISTANCE';
  readonly strength: 'MAJOR' | 'MINOR';
  readonly touches: number;
  readonly reactions: number;
  readonly lastT: number;
  readonly tf: string;
  readonly source: string;
}

export interface RegimeRead {
  readonly id: RegimeId;
  /** Evidence agreement (%) — shown only when data quality allows it. */
  readonly confidence: number | null;
  readonly confidenceNote: string;
  readonly supporting: readonly string[];
  readonly conflicting: readonly string[];
  readonly quality: 'GOOD' | 'DEGRADED' | 'INSUFFICIENT';
}

export interface TfAnalysis {
  readonly tf: MsTf;
  readonly ok: boolean;
  readonly reason: string | null;
  readonly closedCount: number;
  readonly lastT: number | null;
  readonly ind: Indicators;
  readonly maStrategy?: MaStrategy;
  readonly trend: TrendRead;
  readonly structure: StructureRead;
  readonly liquidity: readonly LiqLevel[];
  readonly volatility: VolRead;
  readonly momentum: MomentumRead;
  readonly sr: readonly SrLevel[];
  readonly phase: 'TRENDING UP' | 'TRENDING DOWN' | 'PULLBACK IN UPTREND' | 'PULLBACK IN DOWNTREND' | 'CONSOLIDATION' | 'BREAKOUT' | 'FAILED BREAKOUT' | 'UNKNOWN';
  readonly regime: RegimeRead;
  readonly smc: SmcResult | null;
}

/** The documented rules, shown in the centre's methodology panel. */
export const RULES: readonly { readonly name: string; readonly rule: string }[] = [
  { name: 'Closed candles only', rule: 'Every indicator, structure, liquidity, volatility and regime value is computed from closed candles. The forming candle is drawn on the chart (marked) and is never used in a calculation.' },
  { name: 'Trend votes', rule: 'Five votes of +1 / 0 / −1: close vs EMA 50, EMA 20 vs EMA 50, EMA 50 vs EMA 200, swing structure (HH+HL / LH+LL) and +DI vs −DI. Net vote = sum ÷ evaluated votes (at least 4). UPTREND when the net vote ≥ the trend-vote threshold and ADX ≥ the ranging threshold; DOWNTREND for the mirror; otherwise SIDEWAYS.' },
  { name: 'Trend strength', rule: '60 × |net vote| + 40 × min(ADX, 50) ÷ 50, from 0 to 100. An evidence measure of how much agrees, not a probability.' },
  { name: 'EMA alignment', rule: 'EMA 9 > 20 > 50 > 100 > 200 = BULLISH STACK; the reverse = BEARISH STACK; anything else = MIXED. EMAs without enough closed candles are left out and named.' },
  { name: 'Structure', rule: 'Swing points, BOS and CHOCH from the Strategy Builder engine with its saved settings (swing sensitivity, close confirmation, minimum break in ATR). A break is CONFIRMED only when a closed candle meets the configured condition. MSS = a confirmed CHOCH followed by a confirmed BOS in the same new direction.' },
  { name: 'Liquidity', rule: 'DETECTED levels are observed price extremes (swing highs / lows, previous day / week high and low, session high / low). INFERRED pools are EQH / EQL clusters (two swings within the equal-level tolerance), where resting orders are only assumed. Status: UNTESTED (not reached), SWEPT (a wick went beyond and the candle closed back), INVALIDATED (a candle closed beyond), MITIGATED (a fair value gap partly filled / an order block traded into). The app has no order-book data.' },
  { name: 'Volatility', rule: 'ATR 14 percentile against the previous 200 ATR values: VERY LOW / LOW / NORMAL / HIGH / EXTREME at the configured percentiles. EXPANDING / COMPRESSING when ATR changed by at least the configured fraction over the lookback; ABNORMAL when the newest closed candle spans at least the sudden-change ATR multiple or ATR is at the 98th percentile or above.' },
  { name: 'Buyer / seller pressure', rule: 'Mean of six components in −1 … +1: (RSI − 50) ÷ 50; MACD histogram ÷ (0.25 × ATR); (Stochastic %K − 50) ÷ 50; 12-candle change ÷ (2 × ATR); (+DI − −DI) ÷ (+DI + −DI); mean signed body ÷ range of the last 10 candles. Buyers = 50 + 50 × mean. An indicator-derived measure from candles — NOT exchange order flow or volume delta.' },
  { name: 'Support / resistance', rule: 'Swing highs and lows merged when within the merge distance (ATR). A touch = a candle whose wick reaches the level band and whose close stays on its side; a reaction = price then moves at least the reaction size (ATR) away within the reaction window. MAJOR = at least the configured number of reactions; otherwise MINOR. Dynamic levels are EMA 20 / 50 / 200.' },
  { name: 'Regime', rule: 'Ten rule-based regimes evaluated in order: insufficient data → volatility expansion → breakout development → potential reversal → strong / weak bullish or bearish trend → volatility contraction → sideways → uncertain. Confidence = supporting ÷ (supporting + conflicting) evidence, shown only for fresh data with at least five evaluated items. No AI model replaces these calculations.' },
  { name: 'Multi-timeframe alignment', rule: 'Weighted direction of the available timeframes (1D 25, 4H 20, 2H 15, 1H 15, 15M 12, 5M 8, 1M 5). BULLISH / BEARISH when the weighted direction passes the alignment edge, otherwise RANGING; VOLATILE when two of 4H / 1H / 15M are HIGH or EXTREME and expanding (or one is ABNORMAL); TRANSITIONAL when the higher (1D, 4H) and middle (1H, 15M) timeframes point opposite ways or 4H / 1H shows a confirmed CHOCH within the recent window; UNKNOWN with fewer than four timeframes or none of 1D / 4H / 1H.' },
  { name: '2H', rule: 'Built from closed 1H candles in UTC-aligned 2-hour buckets (chartdesk/timeframes.aggregate). A bucket with a missing hour is dropped unless the gap is a market closure. Never replaced by another timeframe.' }
];

const NA = 'N/A';

function indicatorsOf(c: readonly Candle[]): { ind: Indicators; lines: { ema20: Line; atr: Line; bbw: Line; hist: Line; rsi: Line; closes: number[] } } {
  const closes = c.map(b => b.c);
  const e9 = ema(closes, 9), e20 = ema(closes, 20), e50 = ema(closes, 50), e100 = ema(closes, 100), e200 = ema(closes, 200);
  const s50 = sma(closes, 50), s200 = sma(closes, 200);
  const r = rsi(closes, 14), m = macd(closes, 12, 26, 9), d = adx(c as readonly Bar[], 14), a = atr(c as readonly Bar[], 14);
  const bb = bollinger(closes, 20, 2), st = stochastic(c as readonly Bar[], 14, 3, 3), rc = roc(closes, 12);
  const bbw: Line = bb.mid.map((mid, i) => (fin(mid) && mid !== 0 && fin(bb.upper[i]) && fin(bb.lower[i]) ? (((bb.upper[i] as number) - (bb.lower[i] as number)) / mid) * 100 : null));
  const close = closes.length ? closes[closes.length - 1] as number : null;
  return {
    ind: {
      close, ema9: lastOf(e9), ema20: lastOf(e20), ema50: lastOf(e50), ema100: lastOf(e100), ema200: lastOf(e200), sma50: lastOf(s50), sma200: lastOf(s200),
      rsi: lastOf(r), macd: lastOf(m.line), macdSignal: lastOf(m.signal), macdHist: lastOf(m.hist), adx: lastOf(d.adx), plusDi: lastOf(d.plus), minusDi: lastOf(d.minus),
      atr: lastOf(a), bbUpper: lastOf(bb.upper), bbLower: lastOf(bb.lower), bbWidthPct: lastOf(bbw), stochK: lastOf(st.k), stochD: lastOf(st.d), roc: lastOf(rc)
    },
    lines: { ema20: e20, atr: a, bbw, hist: m.hist, rsi: r, closes }
  };
}

function emaAlignment(ind: Indicators): { label: TrendRead['emaAlign']; detail: string } {
  const named: [string, number | null][] = [['EMA 9', ind.ema9], ['EMA 20', ind.ema20], ['EMA 50', ind.ema50], ['EMA 100', ind.ema100], ['EMA 200', ind.ema200]];
  const have = named.filter((x): x is [string, number] => fin(x[1]));
  const missing = named.filter(x => !fin(x[1])).map(x => x[0]);
  if (have.length < 3) return { label: 'N/A', detail: `Not enough closed candles for the EMAs (${missing.join(', ')} unavailable).` };
  let up = 0, dn = 0;
  for (let i = 1; i < have.length; i++) { if ((have[i - 1] as [string, number])[1] > (have[i] as [string, number])[1]) up++; else if ((have[i - 1] as [string, number])[1] < (have[i] as [string, number])[1]) dn++; }
  const pairs = have.length - 1;
  const label = up === pairs ? 'BULLISH STACK' : dn === pairs ? 'BEARISH STACK' : 'MIXED';
  return { label, detail: `${have.map(x => x[0]).join(' / ')}: ${up} of ${pairs} pairs in bullish order, ${dn} in bearish order${missing.length ? ` (${missing.join(', ')} unavailable)` : ''}.` };
}

function trendOf(c: readonly Candle[], ind: Indicators, lines: ReturnType<typeof indicatorsOf>['lines'], smc: SmcResult | null, th: MsThresholds, recentBars: number): TrendRead {
  const votes: Vote[] = [];
  const v = (name: string, val: number | null, detail: string) => { if (val !== null) votes.push({ name, value: sign(val) as -1 | 0 | 1, detail }); };
  const f = (x: number | null) => (x === null ? NA : x.toPrecision(6));
  if (ind.close !== null && ind.ema50 !== null) v('Close vs EMA 50', ind.close - ind.ema50, `close ${f(ind.close)} ${ind.close >= ind.ema50 ? '≥' : '<'} EMA 50 ${f(ind.ema50)}`);
  if (ind.ema20 !== null && ind.ema50 !== null) v('EMA 20 vs EMA 50', ind.ema20 - ind.ema50, `EMA 20 ${f(ind.ema20)} vs EMA 50 ${f(ind.ema50)}`);
  if (ind.ema50 !== null && ind.ema200 !== null) v('EMA 50 vs EMA 200', ind.ema50 - ind.ema200, `EMA 50 ${f(ind.ema50)} vs EMA 200 ${f(ind.ema200)}`);
  if (smc?.ok && smc.trend !== 'UNKNOWN') v('Swing structure', smc.trend === 'UPTREND' ? 1 : smc.trend === 'DOWNTREND' ? -1 : 0, `swing structure ${smc.trend === 'UPTREND' ? 'HH + HL' : smc.trend === 'DOWNTREND' ? 'LH + LL' : 'mixed (range)'}`);
  if (ind.plusDi !== null && ind.minusDi !== null) v('+DI vs −DI', ind.plusDi - ind.minusDi, `+DI ${ind.plusDi.toFixed(1)} vs −DI ${ind.minusDi.toFixed(1)}`);
  const net = votes.length >= 4 ? votes.reduce((a, x) => a + x.value, 0) / votes.length : null;
  const adxV = ind.adx;
  let word: TrendWord = 'UNKNOWN';
  if (net !== null && adxV !== null) word = net >= th.trendVote && adxV >= th.adxRange ? 'UPTREND' : net <= -th.trendVote && adxV >= th.adxRange ? 'DOWNTREND' : 'SIDEWAYS';
  const dir: Dir = word === 'UPTREND' ? 'BULLISH' : word === 'DOWNTREND' ? 'BEARISH' : 'NEUTRAL';
  const strength = net !== null && adxV !== null ? Math.round(60 * Math.abs(net) + 40 * Math.min(adxV, 50) / 50) : null;
  /* consistency: share of the last 20 closes on the trend's side of EMA 20 */
  let consistency: number | null = null;
  if (dir !== 'NEUTRAL') {
    let n = 0, k = 0;
    for (let i = Math.max(0, c.length - 20); i < c.length; i++) { const e = lines.ema20[i]; if (!fin(e)) continue; n++; if (dir === 'BULLISH' ? (c[i] as Candle).c > e : (c[i] as Candle).c < e) k++; }
    consistency = n >= 10 ? Math.round((k / n) * 100) : null;
  }
  const h0 = at(lines.hist, 0), h1 = at(lines.hist, 1), h2 = at(lines.hist, 2);
  const momentum: TrendRead['momentum'] = h0 === null || h1 === null ? 'UNKNOWN' : h0 > h1 ? 'RISING' : h0 < h1 ? 'FALLING' : 'FLAT';
  let acceleration: TrendRead['acceleration'] = 'UNKNOWN';
  if (h0 !== null && h1 !== null && h2 !== null) {
    const s = dir === 'BEARISH' ? -1 : 1;
    const d1 = (h0 - h1) * s, d2 = (h1 - h2) * s;
    acceleration = dir === 'NEUTRAL' ? 'STEADY' : d1 > 0 && d2 > 0 ? 'ACCELERATING' : d1 < 0 && d2 < 0 ? 'DECELERATING' : 'STEADY';
  }
  let exhaustion: string | null = null;
  if (ind.rsi !== null) {
    if (dir === 'BULLISH' && ind.rsi >= 70) exhaustion = `RSI ${ind.rsi.toFixed(1)} ≥ 70 in an uptrend${acceleration === 'DECELERATING' ? ' with a decelerating MACD histogram' : ''}`;
    if (dir === 'BEARISH' && ind.rsi <= 30) exhaustion = `RSI ${ind.rsi.toFixed(1)} ≤ 30 in a downtrend${acceleration === 'DECELERATING' ? ' with a decelerating MACD histogram' : ''}`;
  }
  let reversal: TrendRead['reversal'] = 'UNKNOWN', reversalWhy = 'Not enough evidence.';
  if (net !== null) {
    const lastBar = c[c.length - 1];
    const recentFrom = c.length > recentBars ? (c[c.length - recentBars] as Candle).t : 0;
    const against = smc?.ok ? smc.events.filter(e => e.status === 'CONFIRMED' && e.type === 'CHOCH' && !e.initial && e.t >= recentFrom && (dir === 'BULLISH' ? e.dir === 'BEARISH' : dir === 'BEARISH' ? e.dir === 'BULLISH' : false)) : [];
    const crossed = lastBar && ind.ema50 !== null && (dir === 'BULLISH' ? lastBar.c < ind.ema50 : dir === 'BEARISH' ? lastBar.c > ind.ema50 : false);
    const points = (against.length ? 2 : 0) + (crossed ? 1 : 0) + (exhaustion ? 1 : 0);
    reversal = dir === 'NEUTRAL' ? 'MODERATE' : points >= 2 ? 'ELEVATED' : points === 1 ? 'MODERATE' : 'LOW';
    reversalWhy = dir === 'NEUTRAL' ? 'No established trend to reverse; direction can resolve either way.'
      : [against.length ? `confirmed CHOCH against the trend within the last ${recentBars} candles` : '', crossed ? 'close on the other side of EMA 50' : '', exhaustion ?? ''].filter(Boolean).join('; ') || 'No CHOCH against the trend, close on the trend side of EMA 50, no exhaustion reading.';
  }
  const al = emaAlignment(ind);
  return { word, dir, net, votes, strength, consistency, momentum, acceleration, exhaustion, reversal, reversalWhy, emaAlign: al.label, emaAlignDetail: al.detail };
}

function structureOf(smc: SmcResult | null, cfg: StrategyConfig): StructureRead {
  const rule = `Swing sensitivity ${cfg.swingStrength}; a break needs a ${cfg.bosCloseConfirm ? 'candle CLOSE' : 'wick (Strategy Builder setting: close confirmation off)'} beyond the swing by ≥ ${cfg.bosMinAtr} ATR (BOS) / ${cfg.chochMinAtr} ATR (CHOCH).`;
  if (!smc?.ok) return { lastHigh: null, lastLow: null, word: NA, bias: 'NEUTRAL', events: [], latest: null, mss: null, rule };
  const highs = smc.swings.filter(s => s.kind === 'HIGH'), lows = smc.swings.filter(s => s.kind === 'LOW');
  const lastHigh = highs[highs.length - 1] ?? null, lastLow = lows[lows.length - 1] ?? null;
  const word = `${lastHigh?.label ?? '—'} / ${lastLow?.label ?? '—'}`;
  const bias: Dir = smc.trend === 'UPTREND' ? 'BULLISH' : smc.trend === 'DOWNTREND' ? 'BEARISH' : 'NEUTRAL';
  const events = smc.events.filter(e => e.status === 'CONFIRMED');
  const latest = events[events.length - 1] ?? null;
  let mss: StructureRead['mss'] = null;
  for (let i = events.length - 1; i >= 1 && !mss; i--) {
    const b = events[i] as StructureEvent;
    if (b.type !== 'BOS') continue;
    for (let j = i - 1; j >= 0; j--) {
      const ch = events[j] as StructureEvent;
      if (ch.dir !== b.dir) break;
      if (ch.type === 'CHOCH' && !ch.initial) { mss = { choch: ch, bos: b }; break; }
    }
  }
  return { lastHigh, lastLow, word, bias, events: events.slice(-12), latest, mss, rule };
}

const LIQ_KIND: Readonly<Record<string, string>> = { EQH: 'EQH', EQL: 'EQL', SWING_HIGH: 'Swing high', SWING_LOW: 'Swing low' };
function liquidityOf(tf: MsTf, smc: SmcResult | null): LiqLevel[] {
  if (!smc?.ok) return [];
  const label = MS_TF[tf].label;
  const out: LiqLevel[] = smc.liquidity.map(l => ({
    id: l.id, price: l.price, kind: LIQ_KIND[l.kind] ?? l.kind, side: l.side === 'BUY_SIDE' ? 'BUY-SIDE' : 'SELL-SIDE', tf: label, t: l.t,
    status: l.status === 'UNTAKEN' ? 'UNTESTED' : l.status === 'SWEPT' ? 'SWEPT' : 'INVALIDATED', statusT: l.statusT,
    basis: l.kind === 'EQH' || l.kind === 'EQL' ? 'INFERRED' : 'DETECTED', note: l.note
  }));
  for (const g of smc.fvgs.slice(-6)) out.push({
    id: g.id, price: g.top, bottom: g.bottom, kind: g.dir === 'BULLISH' ? 'Bullish FVG' : 'Bearish FVG', side: g.dir === 'BULLISH' ? 'SELL-SIDE' : 'BUY-SIDE', tf: label, t: g.t,
    status: g.status === 'UNFILLED' ? 'UNTESTED' : g.status === 'PARTIAL' ? 'MITIGATED' : 'INVALIDATED', statusT: null, basis: 'DETECTED', note: `${g.evidence} (${g.filledPct.toFixed(0)}% filled)`
  });
  for (const o of smc.obs.slice(-4)) out.push({
    id: o.id, price: o.top, bottom: o.bottom, kind: o.dir === 'BULLISH' ? 'Bullish OB' : 'Bearish OB', side: o.dir === 'BULLISH' ? 'SELL-SIDE' : 'BUY-SIDE', tf: label, t: o.t,
    status: o.status === 'ACTIVE' ? 'UNTESTED' : o.status === 'INVALIDATED' ? 'INVALIDATED' : 'MITIGATED', statusT: null, basis: 'INFERRED', note: o.evidence
  });
  return out;
}

function hvLine(closes: readonly number[], n = 20): Line {
  const r: number[] = closes.map((c, i) => (i === 0 || !(closes[i - 1] as number > 0) || !(c > 0) ? 0 : Math.log(c / (closes[i - 1] as number))));
  const out: Line = new Array(closes.length).fill(null);
  for (let i = n; i < closes.length; i++) {
    let s = 0, s2 = 0;
    for (let j = i - n + 1; j <= i; j++) { s += r[j] as number; s2 += (r[j] as number) ** 2; }
    const mean = s / n;
    out[i] = Math.sqrt(Math.max(0, s2 / n - mean * mean)) * 100;
  }
  return out;
}

function volatilityOf(c: readonly Candle[], ind: Indicators, lines: ReturnType<typeof indicatorsOf>['lines'], th: MsThresholds): VolRead {
  const atrPctile = percentile(lines.atr), bbPctile = percentile(lines.bbw);
  const hv = hvLine(lines.closes), hvNow = lastOf(hv), hvPctile = percentile(hv);
  const last = c[c.length - 1];
  const rangeAtr = last && ind.atr ? (last.h - last.l) / ind.atr : null;
  const atrBack = at(lines.atr, th.volLookback);
  const atrChange = ind.atr !== null && atrBack !== null && atrBack > 0 ? ind.atr / atrBack - 1 : null;
  const cls: VolClass = atrPctile === null ? 'UNKNOWN' : atrPctile < th.volVeryLow ? 'VERY LOW' : atrPctile < th.volLow ? 'LOW' : atrPctile < th.volHigh ? 'NORMAL' : atrPctile < th.volExtreme ? 'HIGH' : 'EXTREME';
  let trend: VolTrend = 'UNKNOWN';
  if (atrChange !== null) trend = (rangeAtr !== null && rangeAtr >= th.abnormalRangeAtr) || (atrPctile !== null && atrPctile >= 98) ? 'ABNORMAL' : atrChange >= th.volChange ? 'EXPANDING' : atrChange <= -th.volChange ? 'COMPRESSING' : 'STABILISING';
  const atrPct = ind.atr !== null && ind.close ? (ind.atr / ind.close) * 100 : null;
  const why = atrPctile === null ? 'Fewer than 50 earlier ATR values: no percentile, no class.'
    : `ATR 14 is larger than ${atrPctile}% of the previous ${Math.min(200, lines.atr.filter(fin).length - 1)} ATR values; ATR changed ${atrChange === null ? NA : (atrChange * 100).toFixed(1) + '%'} over ${th.volLookback} candles; newest candle range ${rangeAtr === null ? NA : rangeAtr.toFixed(2) + ' ATR'}.`;
  return { atr: ind.atr, atrPct, atrPctile, bbWidthPct: ind.bbWidthPct, bbPctile, hv: hvNow, hvPctile, rangeAtr, atrChange, cls, trend, why };
}

function momentumOf(c: readonly Candle[], ind: Indicators, th: MsThresholds): MomentumRead {
  const tail = c.slice(-10);
  const bodies = tail.filter(b => b.h > b.l).map(b => (b.c - b.o) / (b.h - b.l));
  const candle = bodies.length >= 5 ? bodies.reduce((a, x) => a + x, 0) / bodies.length : null;
  const comps: PressureComponent[] = [];
  if (ind.rsi !== null) comps.push({ name: 'RSI 14', value: clamp((ind.rsi - 50) / 50), detail: `RSI ${ind.rsi.toFixed(1)}` });
  if (ind.macdHist !== null && ind.atr) comps.push({ name: 'MACD histogram', value: clamp(ind.macdHist / (0.25 * ind.atr)), detail: `hist ${ind.macdHist.toPrecision(4)} vs 0.25 ATR ${(0.25 * ind.atr).toPrecision(4)}` });
  if (ind.stochK !== null) comps.push({ name: 'Stochastic %K', value: clamp((ind.stochK - 50) / 50), detail: `%K ${ind.stochK.toFixed(1)}` });
  const back = c[c.length - 13], last = c[c.length - 1];
  if (back && last && ind.atr) comps.push({ name: '12-candle change', value: clamp((last.c - back.c) / (2 * ind.atr)), detail: `${(last.c - back.c).toPrecision(4)} vs 2 ATR ${(2 * ind.atr).toPrecision(4)}` });
  if (ind.plusDi !== null && ind.minusDi !== null && ind.plusDi + ind.minusDi > 0) comps.push({ name: 'DMI', value: clamp((ind.plusDi - ind.minusDi) / (ind.plusDi + ind.minusDi)), detail: `+DI ${ind.plusDi.toFixed(1)} / −DI ${ind.minusDi.toFixed(1)}` });
  if (candle !== null) comps.push({ name: 'Candle bodies', value: clamp(candle), detail: `mean signed body/range of ${bodies.length} candles ${candle.toFixed(2)}` });
  const score = comps.length >= 4 ? comps.reduce((a, x) => a + x.value, 0) / comps.length : null;
  const buyers = score === null ? null : Math.round(50 + 50 * score);
  const side: PressureSide = score === null ? 'UNKNOWN' : score >= th.pressureEdge ? 'BUYERS' : score <= -th.pressureEdge ? 'SELLERS' : 'NEUTRAL';
  const macdState: MomentumRead['macdState'] = ind.macd === null || ind.macdSignal === null ? 'N/A' : ind.macd > ind.macdSignal && ind.macd > 0 ? 'BULLISH' : ind.macd < ind.macdSignal && ind.macd < 0 ? 'BEARISH' : 'NEUTRAL';
  return {
    rsi: ind.rsi, macdHist: ind.macdHist, stochK: ind.stochK, stochD: ind.stochD, roc: ind.roc, adx: ind.adx, plusDi: ind.plusDi, minusDi: ind.minusDi, candle,
    volume: hasVolume(c as readonly Bar[]) ? 'Provider volume present (tick volume on MT5 feeds).' : 'UNAVAILABLE — these candles carry no volume (Deriv public candles have none).',
    macdState, pressure: { score, buyers, sellers: buyers === null ? null : 100 - buyers, side, components: comps }
  };
}

/** Swing-based support / resistance with touch and reaction counts (documented in RULES). */
export function srLevels(tf: MsTf, c: readonly Candle[], swings: readonly Swing[], atrV: number | null, th: MsThresholds): SrLevel[] {
  if (!atrV || atrV <= 0 || !c.length) return [];
  const close = (c[c.length - 1] as Candle).c;
  const tol = th.srMergeAtr * atrV;
  const groups: { price: number; n: number; lastT: number; kinds: Set<string> }[] = [];
  for (const s of swings.slice(-40)) {
    const g = groups.find(x => Math.abs(x.price - s.price) <= tol);
    if (g) { g.price = (g.price * g.n + s.price) / (g.n + 1); g.n++; g.lastT = Math.max(g.lastT, s.t); g.kinds.add(s.kind); }
    else groups.push({ price: s.price, n: 1, lastT: s.t, kinds: new Set([s.kind]) });
  }
  const out: SrLevel[] = [];
  for (const g of groups) {
    const kind: SrLevel['kind'] = g.price <= close ? 'SUPPORT' : 'RESISTANCE';
    let touches = 0, reactions = 0;
    for (let i = 0; i < c.length; i++) {
      const b = c[i] as Candle;
      const fromAbove = kind === 'SUPPORT';
      const touched = fromAbove ? b.l <= g.price + tol && b.c > g.price : b.h >= g.price - tol && b.c < g.price;
      if (!touched) continue;
      touches++;
      for (let j = i + 1; j <= Math.min(c.length - 1, i + th.srReactBars); j++) {
        const x = c[j] as Candle;
        if (fromAbove ? x.h >= g.price + th.srReactAtr * atrV : x.l <= g.price - th.srReactAtr * atrV) { reactions++; break; }
      }
      i += th.srReactBars; /* one touch per reaction window */
    }
    out.push({ price: g.price, kind, strength: reactions >= th.srMajorReactions ? 'MAJOR' : 'MINOR', touches, reactions, lastT: g.lastT, tf: MS_TF[tf].label, source: `${g.n} swing ${[...g.kinds].map(k => k.toLowerCase()).join('/')}${g.n > 1 ? 's' : ''}` });
  }
  return out.sort((a, b) => Math.abs(a.price - close) - Math.abs(b.price - close)).slice(0, 10);
}

function phaseOf(trend: TrendRead, ind: Indicators, smc: SmcResult | null): TfAnalysis['phase'] {
  const r = smc?.range?.state;
  if (r === 'RANGE_BREAKOUT') return 'BREAKOUT';
  if (r === 'FAILED_BREAKOUT') return 'FAILED BREAKOUT';
  if (r === 'CONSOLIDATION') return 'CONSOLIDATION';
  if (trend.word === 'UPTREND') return ind.close !== null && ind.ema20 !== null && ind.close < ind.ema20 ? 'PULLBACK IN UPTREND' : 'TRENDING UP';
  if (trend.word === 'DOWNTREND') return ind.close !== null && ind.ema20 !== null && ind.close > ind.ema20 ? 'PULLBACK IN DOWNTREND' : 'TRENDING DOWN';
  if (trend.word === 'SIDEWAYS') return 'CONSOLIDATION';
  return 'UNKNOWN';
}

/** Rule-based regime with its evidence (RULES: Regime). */
export function regimeOf(s: Pick<MsSeries, 'status'>, trend: TrendRead, vol: VolRead, st: StructureRead, smc: SmcResult | null, ind: Indicators, th: MsThresholds, recentFromT: number): RegimeRead {
  const quality: RegimeRead['quality'] = s.status === 'OK' ? 'GOOD' : s.status === 'STALE' ? 'DEGRADED' : 'INSUFFICIENT';
  const sup: string[] = [], con: string[] = [];
  const done = (id: RegimeId): RegimeRead => {
    const n = sup.length + con.length;
    const allowed = quality === 'GOOD' && n >= 5 && id !== 'UNCERTAIN';
    return { id, confidence: allowed ? Math.round((sup.length / n) * 100) : null, confidenceNote: allowed ? `${sup.length} of ${n} evaluated items support it (evidence agreement, not a probability).` : quality !== 'GOOD' ? `No confidence: data quality is ${quality.toLowerCase()}.` : n < 5 ? `No confidence: only ${n} evidence items could be evaluated.` : 'No confidence for an uncertain regime.', supporting: sup, conflicting: con, quality };
  };
  if (quality === 'INSUFFICIENT' || trend.net === null || ind.adx === null) { sup.push('Not enough closed candles or indicators to classify.'); return done('UNCERTAIN'); }
  const adxV = ind.adx;
  const ev = (cond: boolean, yes: string, no: string) => { if (cond) sup.push(yes); else con.push(no); };
  /* volatility expansion */
  if ((vol.cls === 'HIGH' || vol.cls === 'EXTREME') && (vol.trend === 'EXPANDING' || vol.trend === 'ABNORMAL')) {
    sup.push(`ATR percentile ${vol.atrPctile}% (${vol.cls})`, `volatility ${vol.trend.toLowerCase()} (ATR ${vol.atrChange === null ? NA : (vol.atrChange * 100).toFixed(0) + '%'})`);
    ev(vol.bbPctile !== null && vol.bbPctile >= th.volHigh, `Bollinger width percentile ${vol.bbPctile}%`, `Bollinger width percentile ${vol.bbPctile ?? NA}% not high`);
    ev(adxV >= th.adxRange, `ADX ${adxV.toFixed(1)}`, `ADX ${adxV.toFixed(1)} below ${th.adxRange}`);
    ev(vol.hvPctile !== null && vol.hvPctile >= 50, `historical volatility percentile ${vol.hvPctile}%`, `historical volatility percentile ${vol.hvPctile ?? NA}%`);
    return done('VOL_EXPANSION');
  }
  /* breakout development */
  const range = smc?.range;
  if (range?.state === 'RANGE_BREAKOUT') {
    sup.push(range.evidence);
    ev(vol.trend === 'EXPANDING', 'volatility expanding', `volatility ${vol.trend.toLowerCase()}`);
    ev(adxV >= th.adxRange, `ADX ${adxV.toFixed(1)} rising past the ranging threshold`, `ADX ${adxV.toFixed(1)} still below ${th.adxRange}`);
    ev(trend.momentum !== 'UNKNOWN' && trend.momentum !== 'FLAT', `MACD histogram ${trend.momentum.toLowerCase()}`, 'MACD histogram flat');
    ev(st.latest !== null && st.latest.t >= recentFromT, `recent ${st.latest?.type ?? ''} confirmed`, 'no recent confirmed break');
    return done('BREAKOUT_DEVELOPMENT');
  }
  /* potential reversal */
  if (trend.reversal === 'ELEVATED') {
    sup.push(`reversal evidence: ${trend.reversalWhy}`);
    ev(trend.acceleration === 'DECELERATING', 'trend momentum decelerating', `momentum ${trend.acceleration.toLowerCase()}`);
    ev(!!trend.exhaustion, trend.exhaustion ?? '', 'no RSI exhaustion');
    ev(st.mss !== null && st.mss.bos.t >= recentFromT, 'market structure shift confirmed', 'no confirmed market structure shift');
    ev(trend.consistency !== null && trend.consistency < 60, `trend consistency ${trend.consistency}%`, `trend consistency ${trend.consistency ?? NA}%`);
    return done('POTENTIAL_REVERSAL');
  }
  if (trend.word === 'UPTREND' || trend.word === 'DOWNTREND') {
    const up = trend.word === 'UPTREND';
    sup.push(`net trend vote ${trend.net.toFixed(2)}`);
    ev(adxV >= th.adxTrend, `ADX ${adxV.toFixed(1)} ≥ ${th.adxTrend}`, `ADX ${adxV.toFixed(1)} below ${th.adxTrend}`);
    ev(trend.emaAlign === (up ? 'BULLISH STACK' : 'BEARISH STACK'), `EMA ${trend.emaAlign.toLowerCase()}`, `EMA alignment ${trend.emaAlign.toLowerCase()}`);
    ev(st.bias === (up ? 'BULLISH' : 'BEARISH'), `structure ${st.word}`, `structure ${st.word}`);
    ev(trend.consistency !== null && trend.consistency >= 70, `consistency ${trend.consistency}%`, `consistency ${trend.consistency ?? NA}%`);
    ev(trend.momentum === (up ? 'RISING' : 'FALLING'), `MACD histogram ${trend.momentum.toLowerCase()}`, `MACD histogram ${trend.momentum.toLowerCase()}`);
    const strong = adxV >= th.adxTrend && trend.emaAlign === (up ? 'BULLISH STACK' : 'BEARISH STACK') && st.bias === (up ? 'BULLISH' : 'BEARISH');
    return done(up ? (strong ? 'STRONG_BULL' : 'WEAK_BULL') : (strong ? 'STRONG_BEAR' : 'WEAK_BEAR'));
  }
  if ((vol.cls === 'VERY LOW' || vol.cls === 'LOW') && vol.trend === 'COMPRESSING') {
    sup.push(`ATR percentile ${vol.atrPctile}% (${vol.cls})`, 'volatility compressing');
    ev(vol.bbPctile !== null && vol.bbPctile <= th.volLow, `Bollinger width percentile ${vol.bbPctile}%`, `Bollinger width percentile ${vol.bbPctile ?? NA}%`);
    ev(adxV < th.adxRange, `ADX ${adxV.toFixed(1)} below ${th.adxRange}`, `ADX ${adxV.toFixed(1)}`);
    ev(range?.state === 'CONSOLIDATION', 'consolidation box detected', 'no consolidation box');
    return done('VOL_CONTRACTION');
  }
  if (trend.word === 'SIDEWAYS') {
    sup.push(`net trend vote ${trend.net.toFixed(2)} inside ±${th.trendVote}${adxV < th.adxRange ? ` / ADX ${adxV.toFixed(1)} below ${th.adxRange}` : ''}`);
    ev(adxV < th.adxRange, `ADX ${adxV.toFixed(1)} below ${th.adxRange}`, `ADX ${adxV.toFixed(1)} ≥ ${th.adxRange}`);
    ev(trend.emaAlign === 'MIXED', 'EMAs mixed', `EMA ${trend.emaAlign.toLowerCase()}`);
    ev(st.bias === 'NEUTRAL', `structure ${st.word} (no clear sequence)`, `structure ${st.word}`);
    ev(range?.state === 'CONSOLIDATION', 'consolidation box detected', 'no consolidation box');
    return done('SIDEWAYS');
  }
  sup.push('Evidence does not meet any regime rule.');
  return done('UNCERTAIN');
}

const EMPTY_IND: Indicators = { close: null, ema9: null, ema20: null, ema50: null, ema100: null, ema200: null, sma50: null, sma200: null, rsi: null, macd: null, macdSignal: null, macdHist: null, adx: null, plusDi: null, minusDi: null, atr: null, bbUpper: null, bbLower: null, bbWidthPct: null, stochK: null, stochD: null, roc: null };

const memo = new WeakMap<readonly Candle[], Map<string, TfAnalysis>>();

/** Analyse one timeframe (memoised per closed-candle array, configuration and status). */
export function analyzeTf(s: MsSeries, cfg: StrategyConfig, th: MsThresholds): TfAnalysis {
  const key = s.status + '|' + JSON.stringify(th) + '|' + cfg.swingStrength + cfg.internalSwingStrength + String(cfg.bosCloseConfirm) + cfg.bosMinAtr + cfg.chochMinAtr + cfg.equalTolAtr + cfg.obDisplacementAtr + cfg.fvgMinAtr + cfg.recentBars;
  let m = memo.get(s.closed);
  if (!m) { m = new Map(); memo.set(s.closed, m); }
  const hit = m.get(key);
  if (hit) return hit;
  const out = run(s, cfg, th);
  m.set(key, out);
  return out;
}

function run(s: MsSeries, cfg: StrategyConfig, th: MsThresholds): TfAnalysis {
  const c = s.closed;
  const strategy = maStrategy(s.status === 'INVALID' || s.status === 'UNAVAILABLE' ? [] : c.map(b => b.c), { stale: s.status === 'STALE', invalid: s.status === 'INVALID' });
  const usable = (s.status === 'OK' || s.status === 'STALE') && c.length >= 30;
  if (!usable) {
    const trend: TrendRead = { word: 'UNKNOWN', dir: 'NEUTRAL', net: null, votes: [], strength: null, consistency: null, momentum: 'UNKNOWN', acceleration: 'UNKNOWN', exhaustion: null, reversal: 'UNKNOWN', reversalWhy: 'No data.', emaAlign: 'N/A', emaAlignDetail: 'No data.' };
    const vol: VolRead = { atr: null, atrPct: null, atrPctile: null, bbWidthPct: null, bbPctile: null, hv: null, hvPctile: null, rangeAtr: null, atrChange: null, cls: 'UNKNOWN', trend: 'UNKNOWN', why: 'No data.' };
    const st: StructureRead = { lastHigh: null, lastLow: null, word: NA, bias: 'NEUTRAL', events: [], latest: null, mss: null, rule: '' };
    return {
      tf: s.tf, ok: false, reason: s.reason ?? 'No data.', closedCount: c.length, lastT: c.length ? (c[c.length - 1] as Candle).t : null, ind: EMPTY_IND, maStrategy: strategy, trend, structure: st, liquidity: [], volatility: vol,
      momentum: momentumOf([], EMPTY_IND, th), sr: [], phase: 'UNKNOWN', regime: regimeOf(s, trend, vol, st, null, EMPTY_IND, th, 0), smc: null
    };
  }
  const { ind, lines } = indicatorsOf(c);
  const smc = analyzeSmc(MS_TF[s.tf].desk, c as readonly Bar[], null, cfg);
  const trend = trendOf(c, ind, lines, smc, th, cfg.recentBars);
  const structure = structureOf(smc, cfg);
  const volatility = volatilityOf(c, ind, lines, th);
  const momentum = momentumOf(c, ind, th);
  const sr = srLevels(s.tf, c, smc.ok ? smc.swings : [], ind.atr, th);
  const recentFromT = c.length > cfg.recentBars ? (c[c.length - cfg.recentBars] as Candle).t : 0;
  return {
    tf: s.tf, ok: true, reason: s.status === 'STALE' ? s.reason : null, closedCount: c.length, lastT: (c[c.length - 1] as Candle).t, ind, maStrategy: strategy, trend, structure,
    liquidity: liquidityOf(s.tf, smc), volatility, momentum, sr, phase: phaseOf(trend, ind, smc), regime: regimeOf(s, trend, volatility, structure, smc, ind, th, recentFromT), smc: smc.ok ? smc : null
  };
}
