/*
 * Chart Intelligence — a deterministic, rules-based reading of the chart's
 * own evidence (structure, zones, liquidity, indicators, data quality and
 * scheduled news). No language model or remote service is called; every line
 * cites the measurement it comes from, and missing evidence is said to be
 * missing. It describes context; it never tells anyone to buy or sell.
 */
import type { Bar, TfId } from './types.ts';
import type { SmcResult } from './smc.ts';
import { atr, ema, rsi } from './indicators.ts';
import { fmt, iso } from '../strategy/structure.ts';
import { maStrategy, maStrategyText } from '../../server/lib/mastrategy.js';

export interface IntelLine { readonly tone: 'bull' | 'bear' | 'neutral' | 'warn'; readonly topic: string; readonly text: string }
export interface IntelNews { readonly title: string; readonly currency: string; readonly impact: string; readonly at: number }
export interface Intel {
  readonly ok: boolean;
  readonly lines: readonly IntelLine[];
  readonly bias: { readonly bull: number; readonly bear: number; readonly read: number; readonly label: string };
  readonly caveats: readonly string[];
  readonly method: string;
}

const lastOf = (a: readonly (number | null)[]): number | null => { for (let i = a.length - 1; i >= 0; i--) { const v = a[i]; if (typeof v === 'number') return v; } return null; };

export const INTEL_METHOD = 'Rules-based reading of the closed candles on this chart: EMA 20/50/200 stack, RSI 14 zones (≥ 55 / ≤ 45), structure trend from swing labels, the latest confirmed BOS / CHOCH, position in the dealing range, unmitigated zones near price (≤ 3 ATR) and untaken liquidity. Each item counts as one piece of bullish, bearish or neutral context. No AI model is used and nothing here is a trade instruction or a probability of profit.';

export function chartIntel(tf: TfId, closed: readonly Bar[], smc: SmcResult | null, opts: { status: string; stale: boolean; awaiting: boolean; news: readonly IntelNews[]; nowMs: number; digits: number }): Intel {
  const lines: IntelLine[] = [];
  const caveats: string[] = [];
  let bull = 0, bear = 0, read = 0;
  const add = (tone: IntelLine['tone'], topic: string, text: string) => { lines.push({ tone, topic, text }); if (tone === 'bull') { bull++; read++; } else if (tone === 'bear') { bear++; read++; } else if (tone === 'neutral') read++; };
  const c = closed.map(b => b.c);
  const strategy = maStrategy(c, { stale: opts.stale || opts.status === 'STALE', invalid: opts.status === 'INVALID' });
  if (closed.length < 30) return { ok: false, lines: [{ tone: 'neutral', topic: 'EMA 20/50 strategy', text: maStrategyText(strategy) + ' · ' + strategy.detail }], bias: { bull: 0, bear: 0, read: 0, label: 'N/A' }, caveats: [`Only ${closed.length} closed ${tf} candles — not enough for a reading.`], method: INTEL_METHOD };
  lines.push({ tone: strategy.available ? (strategy.direction === 'BUY' ? 'bull' : strategy.direction === 'SELL' ? 'bear' : 'neutral') : 'neutral', topic: 'EMA 20/50 strategy', text: maStrategyText(strategy) + ' · ' + strategy.detail });
  const close = c[c.length - 1] as number;
  const e20 = lastOf(ema(c, 20)), e50 = lastOf(ema(c, 50)), e200 = lastOf(ema(c, 200));
  if (e20 !== null && e50 !== null && e200 !== null) {
    if (close > e20 && e20 > e50 && e50 > e200) add('bull', 'Trend (EMA)', `Close ${fmt(close)} above EMA 20 ${fmt(e20)} > EMA 50 ${fmt(e50)} > EMA 200 ${fmt(e200)}: bullish stack.`);
    else if (close < e20 && e20 < e50 && e50 < e200) add('bear', 'Trend (EMA)', `Close ${fmt(close)} below EMA 20 ${fmt(e20)} < EMA 50 ${fmt(e50)} < EMA 200 ${fmt(e200)}: bearish stack.`);
    else add('neutral', 'Trend (EMA)', `EMAs not stacked (close ${fmt(close)}, EMA 20 ${fmt(e20)}, 50 ${fmt(e50)}, 200 ${fmt(e200)}): mixed trend.`);
  } else caveats.push(`EMA 200 needs 200 closed candles; ${closed.length} available — EMA trend read is N/A.`);
  const r = lastOf(rsi(c, 14));
  if (r !== null) {
    if (r >= 70) add('warn', 'Momentum (RSI)', `RSI 14 = ${r.toFixed(1)}: stretched to the upside (≥ 70).`);
    else if (r <= 30) add('warn', 'Momentum (RSI)', `RSI 14 = ${r.toFixed(1)}: stretched to the downside (≤ 30).`);
    else if (r >= 55) add('bull', 'Momentum (RSI)', `RSI 14 = ${r.toFixed(1)} (≥ 55): bullish momentum.`);
    else if (r <= 45) add('bear', 'Momentum (RSI)', `RSI 14 = ${r.toFixed(1)} (≤ 45): bearish momentum.`);
    else add('neutral', 'Momentum (RSI)', `RSI 14 = ${r.toFixed(1)}: neutral momentum.`);
  }
  const a = lastOf(atr(closed, 14));
  if (a !== null && close > 0) lines.push({ tone: 'neutral', topic: 'Volatility (ATR)', text: `ATR 14 = ${fmt(a)} (${((a / close) * 100).toFixed(2)} % of price) per ${tf} candle.` });
  if (smc && smc.ok) {
    if (smc.trend === 'UPTREND') add('bull', 'Structure', 'Latest swings are a higher high and a higher low: uptrend structure.');
    else if (smc.trend === 'DOWNTREND') add('bear', 'Structure', 'Latest swings are a lower high and a lower low: downtrend structure.');
    else add('neutral', 'Structure', smc.trend === 'RANGE' ? 'Swing labels are mixed: ranging structure.' : 'Not enough labelled swings for a structure trend.');
    const ev = [...smc.events].reverse().find(e => e.status === 'CONFIRMED');
    if (ev) add(ev.dir === 'BULLISH' ? 'bull' : 'bear', 'Latest break', `${ev.type} ${ev.dir.toLowerCase()} — close ${fmt(ev.close)} beyond ${fmt(ev.level)} on ${iso(ev.t)}.`);
    const prov = smc.events.find(e => e.status === 'PROVISIONAL');
    if (prov) lines.push({ tone: 'warn', topic: 'Forming candle', text: `The forming candle trades beyond ${fmt(prov.level)} (${prov.type} ${prov.dir.toLowerCase()}) — PROVISIONAL until the candle closes.` });
    if (smc.pd) add(smc.pd.zone === 'DISCOUNT' ? 'bull' : smc.pd.zone === 'PREMIUM' ? 'bear' : 'neutral', 'Dealing range', smc.pd.evidence);
    if (smc.atr !== null) {
      const near = smc.obs.filter(o => o.status !== 'INVALIDATED' && Math.min(Math.abs(close - o.top), Math.abs(close - o.bottom)) <= 3 * (smc.atr as number));
      for (const o of near.slice(0, 2)) lines.push({ tone: o.dir === 'BULLISH' ? 'bull' : 'bear', topic: 'Order block nearby', text: `${o.dir === 'BULLISH' ? 'Bullish' : 'Bearish'} OB ${fmt(o.bottom)}–${fmt(o.top)} (${o.status.replace('_', ' ').toLowerCase()}), within 3 ATR of price.` });
      const gaps = smc.fvgs.filter(f => f.relevance === 'CURRENT');
      for (const f of gaps.slice(0, 2)) lines.push({ tone: 'neutral', topic: 'Fair value gap nearby', text: `${f.dir === 'BULLISH' ? 'Bullish' : 'Bearish'} FVG ${fmt(f.bottom)}–${fmt(f.top)}, ${f.filledPct} % filled.` });
    }
    const above = smc.liquidity.filter(l => l.status === 'UNTAKEN' && l.price > close).sort((x, y) => x.price - y.price)[0];
    const below = smc.liquidity.filter(l => l.status === 'UNTAKEN' && l.price < close).sort((x, y) => y.price - x.price)[0];
    if (above || below) lines.push({ tone: 'neutral', topic: 'Untaken liquidity', text: `${above ? `Nearest buy-side ${above.kind === 'EQH' ? 'equal highs' : 'swing high'} ${fmt(above.price)}` : 'No untaken buy-side level found'}; ${below ? `nearest sell-side ${below.kind === 'EQL' ? 'equal lows' : 'swing low'} ${fmt(below.price)}` : 'no untaken sell-side level found'}.` });
    const sw = smc.sweeps[smc.sweeps.length - 1];
    if (sw) lines.push({ tone: sw.side === 'BUY_SIDE' ? 'bear' : 'bull', topic: 'Latest sweep', text: sw.evidence });
  } else if (smc) caveats.push('Structure: ' + smc.reason);
  const soon = opts.news.filter(n => n.at > opts.nowMs && n.at - opts.nowMs <= 4 * 3600_000 && /high/i.test(n.impact));
  for (const n of soon.slice(0, 3)) lines.push({ tone: 'warn', topic: 'Scheduled news', text: `${n.currency} ${n.title} (high impact) at ${new Date(n.at).toISOString().slice(11, 16)} UTC — volatility risk around the release.` });
  if (opts.stale) caveats.push('Data is delayed: the last closed candle is older than three periods while the market is open.');
  if (opts.awaiting) caveats.push('A new candle has opened on the live tick but the provider has not sent it yet.');
  if (opts.status !== 'OK' && opts.status !== 'STALE') caveats.push(`Series status: ${opts.status}.`);
  const label = read === 0 ? 'N/A' : bull >= bear + 2 ? 'Mostly bullish context' : bear >= bull + 2 ? 'Mostly bearish context' : bull === bear ? 'Balanced / mixed context' : 'Mixed context';
  return { ok: true, lines, bias: { bull, bear, read, label }, caveats, method: INTEL_METHOD };
}
