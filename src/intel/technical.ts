/*
 * Technical analysis engine of the Intelligence Centre.
 *
 * Indicator values come from the SHARED indicator suite
 * (server/lib/intel/indicatorsuite.js) that the server-side Market Intelligence
 * engine also uses, so the browser readings and API readings cannot drift.
 * Structure / smart-money readings come from the Strategy Builder engine
 * (src/strategy). Only closed candles are used, so every reading is confirmed
 * by a closed candle.
 * A timeframe whose series is stale, insufficient or unavailable produces no
 * interpretation: its rows read N/A with the reason.
 *
 * Interpretation rules (documented, fixed):
 *   Moving averages — the last close above the average is bullish evidence, below is bearish.
 *   EMA stack — EMA 20 > 50 > 200 bullish alignment; 20 < 50 < 200 bearish; otherwise mixed.
 *   RSI 14 — ≥ 55 bullish momentum, ≤ 45 bearish, between neutral; ≥ 70 / ≤ 30 flagged as stretched.
 *   MACD 12/26/9 — histogram > 0 bullish, < 0 bearish.
 *   Stochastic 14/3/3 — %K above %D bullish, below bearish; ≥ 80 / ≤ 20 flagged as stretched.
 *   Momentum 10 / ROC 10 — sign of the change over 10 closed candles.
 *   ATR 14 — ratio to its 100-bar median: ≥ 1.3 expansion, ≤ 0.75 contraction (no direction).
 *   Bollinger 20/2 — %B position and band width relative to its 100-bar median (no direction unless outside a band).
 *   Average range 14 — the mean high–low range versus its 50-bar mean (no direction).
 */
import { atrSeries, bollingerSeries, emaAligned, macdSeries, momentum, roc, rsiSeries, smaSeries, stochastic, type CandleLike, type NumLine } from '../../server/lib/intel/indicatorsuite.js';
import { avgRange } from '../chartdesk/indicators.ts';
import type { Analysis, Candle, Series, Tf, TfAnalysis } from '../strategy/types.ts';
import { LIQ_LABEL, TF_SEC } from '../strategy/types.ts';
import { fin, fmtPx } from './types.ts';
import { maStrategy, maStrategyText, type MaStrategy } from '../../server/lib/mastrategy.js';

export type TechGroup = 'Trend' | 'Momentum' | 'Volatility' | 'Structure' | 'Smart money';
export const TECH_GROUPS: readonly TechGroup[] = ['Trend', 'Momentum', 'Volatility', 'Structure', 'Smart money'];
export type TechDir = 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'N/A';

export interface TechReading {
  readonly id: string;
  readonly group: TechGroup;
  readonly label: string;
  readonly tf: Tf;
  readonly value: string;
  readonly interpretation: string;
  readonly dir: TechDir;
  /** Close time (ms) of the candle the reading was taken on, or the detection candle for structure. */
  readonly at: number | null;
  readonly confirmation: 'CLOSED CANDLE' | 'N/A';
}

export interface TfTechnical {
  readonly tf: Tf;
  readonly usable: boolean;
  readonly reason: string;
  readonly readings: readonly TechReading[];
  readonly bull: number;
  readonly bear: number;
  readonly neutral: number;
  readonly maStrategy?: MaStrategy;
  /** Raw numbers other modules reuse (reasoning, comparison, assistant). */
  readonly raw: { readonly close: number | null; readonly rsi: number | null; readonly macdHist: number | null; readonly atrRatio: number | null; readonly bbWidthRatio: number | null; readonly ema20: number | null; readonly ema50: number | null; readonly ema200: number | null };
}

const last = (l: NumLine): number | null => { for (let i = l.length - 1; i >= 0; i--) { const v = l[i]; if (fin(v)) return v; } return null; };
function median(l: NumLine, n: number): number | null {
  const v = l.slice(-n).filter((x): x is number => fin(x)).sort((a, b) => a - b);
  if (v.length < Math.min(20, n)) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] as number : ((v[m - 1] as number) + (v[m] as number)) / 2;
}
const mean = (l: NumLine, n: number): number | null => { const v = l.slice(-n).filter((x): x is number => fin(x)); return v.length >= Math.min(10, n) ? v.reduce((a, b) => a + b, 0) / v.length : null; };

export const usableTf = (a: TfAnalysis | undefined): boolean => !!a && a.status === 'OK';

/** Readings for one timeframe. `series` holds the closed candles the engine analysed. */
export function tfTechnical(series: Series, a: TfAnalysis): TfTechnical {
  const tf = series.tf;
  const empty = (reason: string): TfTechnical => ({ tf, usable: false, reason, readings: [], bull: 0, bear: 0, neutral: 0, maStrategy: a.maStrategy ?? maStrategy([], { stale: a.status === 'STALE', invalid: a.status === 'INVALID' }), raw: { close: null, rsi: null, macdHist: null, atrRatio: null, bbWidthRatio: null, ema20: null, ema50: null, ema200: null } });
  if (!usableTf(a)) return empty(a.status === 'STALE' ? 'Stale: ' + (a.quality.note || 'the newest closed candle is too old') + ' — not interpreted.' : (a.reason || a.status + ' — not interpreted.'));
  const c: readonly Candle[] = series.candles;
  if (c.length < 30) return empty('Fewer than 30 closed candles — not interpreted.');
  const closes: number[] = c.map(x => x.c);
  const ohlc: readonly CandleLike[] = c.map(x => ({ time: x.t, open: x.o, high: x.h, low: x.l, close: x.c }));
  const lastBar = c[c.length - 1] as Candle;
  const at = (lastBar.t + TF_SEC[tf]) * 1000;
  const close = lastBar.c;
  const rows: TechReading[] = [];
  const add = (id: string, group: TechGroup, label: string, value: string, interpretation: string, dir: TechDir, when: number | null = at) =>
    rows.push({ id: tf + ':' + id, group, label, tf, value, interpretation, dir, at: when, confirmation: when === null ? 'N/A' : 'CLOSED CANDLE' });
  const na = (id: string, group: TechGroup, label: string, why: string) => add(id, group, label, 'N/A', why, 'N/A', null);

  /* ---- trend: moving averages */
  const ma: Record<string, number | null> = {};
  for (const [kind, n] of [['EMA', 9], ['EMA', 20], ['EMA', 50], ['EMA', 100], ['EMA', 200], ['SMA', 20], ['SMA', 50], ['SMA', 200]] as const) {
    const line = c.length >= n ? (kind === 'EMA' ? emaAligned(closes, n) : smaSeries(closes, n)) : null;
    const v = line ? last(line) : null;
    ma[kind + n] = v;
    if (v === null) { na(kind.toLowerCase() + n, 'Trend', kind + ' ' + n, 'Needs ' + n + ' closed candles; ' + c.length + ' available.'); continue; }
    const above = close > v, eq = close === v;
    add(kind.toLowerCase() + n, 'Trend', kind + ' ' + n, fmtPx(v), eq ? 'Close is at the average.' : 'Close ' + fmtPx(close) + ' is ' + (above ? 'above' : 'below') + ' the ' + kind + ' ' + n + '.', eq ? 'NEUTRAL' : above ? 'BULLISH' : 'BEARISH');
  }
  const e20 = ma.EMA20 ?? null, e50 = ma.EMA50 ?? null, e200 = ma.EMA200 ?? null;
  const strategy = a.maStrategy ?? maStrategy(closes, { stale: series.status === 'STALE', invalid: series.status === 'INVALID' });
  if (strategy.available) add('maStrategy', 'Trend', 'EMA 20/50 strategy', maStrategyText(strategy), strategy.detail, strategy.direction === 'BUY' ? 'BULLISH' : strategy.direction === 'SELL' ? 'BEARISH' : 'NEUTRAL');
  else na('maStrategy', 'Trend', 'EMA 20/50 strategy', maStrategyText(strategy) + ' · ' + strategy.detail);
  if (e20 !== null && e50 !== null && e200 !== null) {
    const bull = e20 > e50 && e50 > e200, bear = e20 < e50 && e50 < e200;
    add('stack', 'Trend', 'EMA alignment 20/50/200', bull ? '20 > 50 > 200' : bear ? '20 < 50 < 200' : 'Mixed', bull ? 'Averages are stacked bullishly.' : bear ? 'Averages are stacked bearishly.' : 'Averages are not stacked in one direction.', bull ? 'BULLISH' : bear ? 'BEARISH' : 'NEUTRAL');
  } else na('stack', 'Trend', 'EMA alignment 20/50/200', 'Needs EMA 20, 50 and 200.');

  /* ---- momentum (shared server/UI indicator suite) */
  const rsiLine = rsiSeries(closes, 14);
  const r = rsiLine ? last(rsiLine) : null;
  if (r === null) na('rsi', 'Momentum', 'RSI 14', 'Not enough closed candles.');
  else add('rsi', 'Momentum', 'RSI 14', r.toFixed(1), (r >= 55 ? 'Bullish momentum' : r <= 45 ? 'Bearish momentum' : 'Neutral momentum') + (r >= 70 ? ' — stretched (≥ 70); stretched readings can persist in strong trends.' : r <= 30 ? ' — stretched (≤ 30); stretched readings can persist in strong trends.' : '.'), r >= 55 ? 'BULLISH' : r <= 45 ? 'BEARISH' : 'NEUTRAL');
  const m = macdSeries(closes, 12, 26, 9);
  const hist = m ? last(m.hist) : null, line = m ? last(m.line) : null, sig = m ? last(m.signal) : null;
  if (hist === null || line === null || sig === null) na('macd', 'Momentum', 'MACD 12/26/9', 'Not enough closed candles.');
  else add('macd', 'Momentum', 'MACD 12/26/9', 'hist ' + hist.toPrecision(3), 'MACD line is ' + (line > sig ? 'above' : line < sig ? 'below' : 'at') + ' its signal; histogram ' + (hist > 0 ? 'positive' : hist < 0 ? 'negative' : 'flat') + '.', hist > 0 ? 'BULLISH' : hist < 0 ? 'BEARISH' : 'NEUTRAL');
  const st = stochastic(ohlc, 14, 3, 3);
  const k = st?.k ?? null, d = st?.d ?? null;
  if (k === null || d === null) na('stoch', 'Momentum', 'Stochastic 14/3/3', 'Not enough closed candles.');
  else add('stoch', 'Momentum', 'Stochastic 14/3/3', '%K ' + k.toFixed(1) + ' / %D ' + d.toFixed(1), '%K ' + (k > d ? 'above' : k < d ? 'below' : 'at') + ' %D' + (k >= 80 ? '; stretched (≥ 80).' : k <= 20 ? '; stretched (≤ 20).' : '.'), k > d ? 'BULLISH' : k < d ? 'BEARISH' : 'NEUTRAL');
  const mo = momentum(ohlc, 10);
  if (mo === null) na('mom', 'Momentum', 'Momentum 10', 'Not enough closed candles.');
  else add('mom', 'Momentum', 'Momentum 10', fmtPx(mo), 'Close is ' + (mo > 0 ? 'higher' : mo < 0 ? 'lower' : 'unchanged') + ' than 10 closed candles ago.', mo > 0 ? 'BULLISH' : mo < 0 ? 'BEARISH' : 'NEUTRAL');
  const rc = roc(ohlc, 10);
  if (rc === null) na('roc', 'Momentum', 'Rate of change 10', 'Not enough closed candles.');
  else add('roc', 'Momentum', 'Rate of change 10', rc.toFixed(2) + '%', 'Change over 10 closed candles.', rc > 0 ? 'BULLISH' : rc < 0 ? 'BEARISH' : 'NEUTRAL');

  /* ---- volatility (no direction) */
  const atrL = atrSeries(ohlc, 14) ?? [];
  const atrV = last(atrL), atrMed = median(atrL, 100);
  const atrRatio = atrV !== null && atrMed ? atrV / atrMed : null;
  if (atrV === null) na('atr', 'Volatility', 'ATR 14', 'Not enough closed candles.');
  else add('atr', 'Volatility', 'ATR 14', fmtPx(atrV) + (atrRatio !== null ? ' (×' + atrRatio.toFixed(2) + ' of median)' : ''), atrRatio === null ? 'No 100-bar median yet.' : atrRatio >= 1.3 ? 'Volatility expansion versus the 100-bar median.' : atrRatio <= 0.75 ? 'Volatility contraction versus the 100-bar median.' : 'Volatility near its 100-bar median.', 'NEUTRAL');
  const bb = bollingerSeries(closes, 20, 2);
  const up = bb ? last(bb.upper) : null, lo = bb ? last(bb.lower) : null, mid = bb ? last(bb.mid) : null;
  let bbWidthRatio: number | null = null;
  if (!bb || up === null || lo === null || mid === null || up === lo) na('bb', 'Volatility', 'Bollinger 20/2', 'Not enough closed candles.');
  else {
    const widths: NumLine = bb.upper.map((u, i) => { const l = bb.lower[i], md = bb.mid[i]; return fin(u) && fin(l) && fin(md) && md !== 0 ? (u - l) / md : null; });
    const wMed = median(widths, 100), w = (up - lo) / mid;
    bbWidthRatio = wMed ? w / wMed : null;
    const pb = (close - lo) / (up - lo);
    add('bb', 'Volatility', 'Bollinger 20/2', '%B ' + pb.toFixed(2) + (bbWidthRatio !== null ? ' · width ×' + bbWidthRatio.toFixed(2) : ''),
      (pb > 1 ? 'Close above the upper band.' : pb < 0 ? 'Close below the lower band.' : 'Close inside the bands.') + (bbWidthRatio === null ? '' : bbWidthRatio <= 0.75 ? ' Bands are narrow (contraction).' : bbWidthRatio >= 1.3 ? ' Bands are wide (expansion).' : ''),
      pb > 1 ? 'BULLISH' : pb < 0 ? 'BEARISH' : 'NEUTRAL');
  }
  const ar = avgRange(c, 14);
  const arV = last(ar), arM = mean(ar, 50);
  if (arV === null) na('range', 'Volatility', 'Average range 14', 'Not enough closed candles.');
  else add('range', 'Volatility', 'Average range 14', fmtPx(arV), arM ? 'Average high–low range is ×' + (arV / arM).toFixed(2) + ' of its 50-bar mean.' : 'No 50-bar mean yet.', 'NEUTRAL');

  /* ---- structure (Strategy Builder engine readings) */
  const ms = (t: number) => (t + TF_SEC[tf]) * 1000;
  const labelled = a.swings.filter(s => s.label).slice(-4);
  add('swings', 'Structure', 'Swing sequence', labelled.length ? labelled.map(s => s.label).join(' → ') : 'None labelled', labelled.length ? 'Last labelled swings (pivot strength from the Strategy Builder settings).' : 'No labelled swings on the analysed candles.',
    a.trend === 'UPTREND' ? 'BULLISH' : a.trend === 'DOWNTREND' ? 'BEARISH' : 'NEUTRAL', labelled.length ? ms((labelled[labelled.length - 1] as { t: number }).t) : at);
  const lastBreak = (type: 'BOS' | 'CHOCH') => [...a.events].reverse().find(e => e.type === type && e.status === 'CONFIRMED');
  for (const type of ['BOS', 'CHOCH'] as const) {
    const e = lastBreak(type);
    if (!e) add(type.toLowerCase(), 'Structure', type === 'BOS' ? 'Break of structure' : 'Change of character', 'None', 'No confirmed ' + type + ' on the analysed candles.', 'NEUTRAL');
    else add(type.toLowerCase(), 'Structure', type === 'BOS' ? 'Break of structure' : 'Change of character', e.dir + ' @ ' + fmtPx(e.level), e.evidence, e.dir, ms(e.t));
  }
  const highs = a.swings.filter(s => s.kind === 'HIGH').slice(-2), lows = a.swings.filter(s => s.kind === 'LOW').slice(-2);
  const tl = lows.length === 2 && (lows[1] as { price: number }).price > (lows[0] as { price: number }).price ? 'Rising lows (ascending trendline support)'
    : highs.length === 2 && (highs[1] as { price: number }).price < (highs[0] as { price: number }).price ? 'Falling highs (descending trendline resistance)' : null;
  add('trendline', 'Structure', 'Trendline (last two swings)', tl ?? 'None', tl ? 'Drawn through the last two confirmed swing lows / highs.' : 'The last two swings do not form a rising-low or falling-high line.', tl?.startsWith('Rising') ? 'BULLISH' : tl ? 'BEARISH' : 'NEUTRAL');
  const rs = a.range;
  const rangeDir: TechDir = rs.state === 'RANGE_BREAKOUT' && fin(rs.high) && close > rs.high ? 'BULLISH' : rs.state === 'RANGE_BREAKOUT' && fin(rs.low) && close < rs.low ? 'BEARISH' : 'NEUTRAL';
  add('range-state', 'Structure', 'Range / breakout', ({ TRENDING: 'Trending', CONSOLIDATION: 'Consolidation', RANGE_BREAKOUT: 'Breakout', FAILED_BREAKOUT: 'Failed breakout', UNKNOWN: 'Unknown' } as const)[rs.state] + (fin(rs.high) && fin(rs.low) ? ' (' + fmtPx(rs.low) + '–' + fmtPx(rs.high) + ')' : ''), rs.evidence || 'No range read.', rangeDir);

  /* ---- smart money (Strategy Builder engine) */
  const obs = a.orderBlocks.filter(o => o.status === 'ACTIVE' || o.status === 'RETESTED_HELD');
  const lastOb = obs[obs.length - 1];
  add('ob', 'Smart money', 'Order block', lastOb ? lastOb.dir + ' ' + fmtPx(lastOb.bottom) + '–' + fmtPx(lastOb.top) : 'None active', lastOb ? lastOb.evidence : 'No active order block on the analysed candles.', lastOb ? lastOb.dir : 'NEUTRAL', lastOb ? ms(lastOb.t) : at);
  const fv = a.fvgs.filter(f => f.status !== 'FILLED' && f.relevance === 'CURRENT');
  const lastFvg = fv[fv.length - 1];
  add('fvg', 'Smart money', 'Fair value gap', lastFvg ? lastFvg.dir + ' ' + fmtPx(lastFvg.bottom) + '–' + fmtPx(lastFvg.top) + ' (' + Math.round(lastFvg.filledPct) + '% filled)' : 'None current', lastFvg ? lastFvg.evidence : 'No unfilled gap near price.', lastFvg ? lastFvg.dir : 'NEUTRAL', lastFvg ? ms(lastFvg.t) : at);
  const untaken = a.liquidity.filter(l => l.status === 'UNTAKEN');
  const bsl = untaken.filter(l => l.side === 'BUY_SIDE' && l.price > close).sort((x, y) => x.price - y.price)[0];
  const ssl = untaken.filter(l => l.side === 'SELL_SIDE' && l.price < close).sort((x, y) => y.price - x.price)[0];
  add('bsl', 'Smart money', 'Buy-side liquidity (nearest above)', bsl ? fmtPx(bsl.price) + ' · ' + LIQ_LABEL[bsl.kind] : 'None found', bsl ? bsl.note : 'No untaken buy-side level above the close.', 'NEUTRAL', bsl ? bsl.t * 1000 : at);
  add('ssl', 'Smart money', 'Sell-side liquidity (nearest below)', ssl ? fmtPx(ssl.price) + ' · ' + LIQ_LABEL[ssl.kind] : 'None found', ssl ? ssl.note : 'No untaken sell-side level below the close.', 'NEUTRAL', ssl ? ssl.t * 1000 : at);
  const sw = a.sweeps[a.sweeps.length - 1];
  add('sweep', 'Smart money', 'Liquidity sweep', sw ? (sw.side === 'BUY_SIDE' ? 'Buy-side' : 'Sell-side') + ' @ ' + fmtPx(sw.level) : 'None', sw ? sw.evidence : 'No sweep on the analysed candles.', sw ? (sw.side === 'SELL_SIDE' ? 'BULLISH' : 'BEARISH') : 'NEUTRAL', sw ? ms(sw.t) : at);
  const eq = a.liquidity.filter(l => (l.kind === 'EQH' || l.kind === 'EQL') && l.status === 'UNTAKEN');
  add('eq', 'Smart money', 'Equal highs / lows', eq.length ? eq.slice(-2).map(l => l.kind + ' ' + fmtPx(l.price)).join(', ') : 'None untaken', eq.length ? 'Equal swing extremes within the Strategy Builder tolerance; resting liquidity, not a direction.' : 'No untaken equal highs or lows.', 'NEUTRAL');
  const demand = obs.filter(o => o.dir === 'BULLISH').length, supply = obs.filter(o => o.dir === 'BEARISH').length;
  add('sd', 'Smart money', 'Supply / demand zones', demand + ' demand · ' + supply + ' supply', 'Demand = active bullish order blocks, supply = active bearish order blocks (Strategy Builder displacement rule).', demand > supply ? 'BULLISH' : supply > demand ? 'BEARISH' : 'NEUTRAL');

  const dirs = rows.filter(x => x.id !== tf + ':maStrategy' && x.dir !== 'N/A' && (x.group === 'Trend' || x.group === 'Momentum'));
  return {
    tf, usable: true, reason: '', readings: rows, maStrategy: strategy,
    bull: dirs.filter(x => x.dir === 'BULLISH').length, bear: dirs.filter(x => x.dir === 'BEARISH').length, neutral: dirs.filter(x => x.dir === 'NEUTRAL').length,
    raw: { close, rsi: r, macdHist: hist, atrRatio, bbWidthRatio, ema20: e20, ema50: e50, ema200: e200 }
  };
}

export function technicalAll(series: Readonly<Record<Tf, Series>>, an: Analysis): Record<Tf, TfTechnical> {
  const out = {} as Record<Tf, TfTechnical>;
  for (const tf of Object.keys(an.tfs) as Tf[]) out[tf] = tfTechnical(series[tf], an.tfs[tf]);
  return out;
}
