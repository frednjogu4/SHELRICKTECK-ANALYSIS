/*
 * Strength scoring engine.
 *
 * Each of the seven components produces separate bullish and bearish evidence
 * (each 0…1, bull + bear ≤ 1) or is UNAVAILABLE. A timeframe's strengths are
 * the weight-averaged evidence over the components that could be evaluated:
 *   bull% = Σ wᵢ·bullᵢ / Σ wᵢ(evaluated) × 100,  bear% likewise,
 *   unresolved% = 100 − bull% − bear%,  coverage = Σ wᵢ(evaluated).
 * Unavailable components never add evidence and never count as neutral
 * confirmation: they lower coverage, and below the minimum coverage the
 * timeframe shows N/A. The score measures the directional evidence present —
 * not a probability of profit or of reaching any price.
 */
import type { StrategyConfig } from './config.ts';
import type { CandlePattern, ComponentId, ComponentScore, Dir, EvidenceState, Fvg, Indicators, OrderBlock, StrengthClass, StructureEvent, Swing, Sweep } from './types.ts';
import { PATTERN_LABEL } from './types.ts';
import { fmt } from './structure.ts';

const r2 = (v: number) => Math.round(v * 100) / 100;
function stateOf(bull: number, bear: number): EvidenceState {
  if (bull > 0 && bear > 0 && Math.abs(bull - bear) < 1e-9) return 'CONFLICTING';
  if (bull > bear) return 'BULLISH';
  if (bear > bull) return 'BEARISH';
  return 'NEUTRAL';
}
function comp(id: ComponentId, cfg: StrategyConfig, bull: number, bear: number, value: string, explanation: string, inputs: ComponentScore['inputs']): ComponentScore {
  const b = r2(Math.max(0, Math.min(1, bull))), s = r2(Math.max(0, Math.min(1 - b, bear)));
  return { id, weight: cfg.componentWeights[id], evaluated: true, bull: b, bear: s, state: stateOf(b, s), value, explanation, inputs };
}
function na(id: ComponentId, cfg: StrategyConfig, why: string, inputs: ComponentScore['inputs'] = {}): ComponentScore {
  return { id, weight: cfg.componentWeights[id], evaluated: false, bull: 0, bear: 0, state: 'UNAVAILABLE', value: 'Unavailable', explanation: why, inputs };
}

export function scoreTrend(ind: Indicators, cfg: StrategyConfig): ComponentScore {
  const { close, ema20, ema50, ema200 } = ind;
  if (close === null || ema20 === null || ema50 === null) return na('trend', cfg, `EMA${cfg.emaFast} / EMA${cfg.emaSlow} need at least ${cfg.emaSlow} closed candles.`, { close, ema20, ema50 });
  const subs: [string, number][] = [
    [`close ${close > ema20 ? '>' : close < ema20 ? '<' : '='} EMA${cfg.emaFast}`, Math.sign(close - ema20)],
    [`close ${close > ema50 ? '>' : close < ema50 ? '<' : '='} EMA${cfg.emaSlow}`, Math.sign(close - ema50)],
    [`EMA${cfg.emaFast} ${ema20 > ema50 ? '>' : ema20 < ema50 ? '<' : '='} EMA${cfg.emaSlow}`, Math.sign(ema20 - ema50)]
  ];
  if (ema200 !== null) subs.push([`EMA${cfg.emaSlow} ${ema50 > ema200 ? '>' : ema50 < ema200 ? '<' : '='} EMA${cfg.emaTrend}`, Math.sign(ema50 - ema200)]);
  const n = subs.length;
  const bull = subs.filter(s => s[1] > 0).length / n, bear = subs.filter(s => s[1] < 0).length / n;
  return comp('trend', cfg, bull, bear, `${subs.filter(s => s[1] > 0).length} of ${n} bullish · ${subs.filter(s => s[1] < 0).length} bearish`,
    subs.map(s => s[0]).join(' · ') + (ema200 === null ? ` · EMA${cfg.emaTrend} not computable (too few candles) — that check is skipped, not counted` : ''),
    { close, ema20: r2(ema20), ema50: r2(ema50), ema200: ema200 === null ? null : r2(ema200) });
}

export function scoreStructure(swings: readonly Swing[], cfg: StrategyConfig): ComponentScore {
  const highs = swings.filter(s => s.kind === 'HIGH'), lows = swings.filter(s => s.kind === 'LOW');
  const h = highs[highs.length - 1], l = lows[lows.length - 1];
  if (!h?.label || !l?.label) return na('structure', cfg, 'At least two confirmed swing highs and two swing lows are needed to read the sequence.', { swingHighs: highs.length, swingLows: lows.length });
  const bull = (h.label === 'HH' ? 0.5 : 0) + (l.label === 'HL' ? 0.5 : 0);
  const bear = (h.label === 'LH' ? 0.5 : 0) + (l.label === 'LL' ? 0.5 : 0);
  return comp('structure', cfg, bull, bear, `${h.label} + ${l.label}`,
    `Last swing high ${fmt(h.price)} is a ${h.label === 'HH' ? 'higher high' : 'lower high'}; last swing low ${fmt(l.price)} is a ${l.label === 'HL' ? 'higher low' : 'lower low'}.${h.label === 'HH' && l.label === 'LL' ? ' Expanding structure: both sides.' : h.label === 'LH' && l.label === 'HL' ? ' Contracting structure: neither side.' : ''}`,
    { lastHigh: h.price, lastHighLabel: h.label, lastLow: l.price, lastLowLabel: l.label });
}

export function scoreBreaks(events: readonly StructureEvent[], swings: readonly Swing[], barsSince: (t: number) => number, cfg: StrategyConfig): ComponentScore {
  if (swings.filter(s => s.kind === 'HIGH').length < 1 || swings.filter(s => s.kind === 'LOW').length < 1) return na('breaks', cfg, 'No confirmed swing high and low yet, so no break can be evaluated.');
  const confirmed = events.filter(e => e.status === 'CONFIRMED' && e.scope === 'external');
  const last = confirmed[confirmed.length - 1];
  const window = cfg.recentBars * 3;
  if (!last || barsSince(last.t) > window) return comp('breaks', cfg, 0, 0, 'No recent break', `No confirmed external BOS / CHOCH in the last ${window} closed candles.`, { lastBreak: last ? last.t : null, window });
  const w = last.type === 'BOS' ? 1 : 0.8;
  const bull = last.dir === 'BULLISH' ? w : 0, bear = last.dir === 'BEARISH' ? w : 0;
  return comp('breaks', cfg, bull, bear, `${last.dir === 'BULLISH' ? 'Bullish' : 'Bearish'} ${last.type}${last.initial ? ' (initial)' : ''}`,
    `${last.evidence} ${barsSince(last.t)} candle(s) ago. ${last.type === 'CHOCH' ? 'A CHOCH counts 0.8: the new structure is not yet continued.' : 'A BOS counts in full.'}`,
    { type: last.type, dir: last.dir, level: last.level, at: last.t, barsAgo: barsSince(last.t) });
}

export function scoreLiquidity(sweeps: readonly Sweep[], barsSince: (t: number) => number, cfg: StrategyConfig, haveSwings: boolean): ComponentScore {
  if (!haveSwings) return na('liquidity', cfg, 'No confirmed swings yet, so no liquidity level can be swept.');
  const recent = sweeps.filter(s => barsSince(s.t) <= cfg.recentBars);
  const ss = recent.filter(s => s.side === 'SELL_SIDE'), bs = recent.filter(s => s.side === 'BUY_SIDE');
  if (!recent.length) return comp('liquidity', cfg, 0, 0, 'No recent sweep', `No swing high or low was swept (wick beyond, close back inside) in the last ${cfg.recentBars} candles.`, { window: cfg.recentBars });
  if (ss.length && bs.length) return comp('liquidity', cfg, 0.5, 0.5, 'Both sides swept', `Sell-side and buy-side liquidity were both swept in the last ${cfg.recentBars} candles: evidence on both sides.`, { sellSide: ss.length, buySide: bs.length });
  const s = (ss[ss.length - 1] ?? bs[bs.length - 1]) as Sweep;
  const bull = s.side === 'SELL_SIDE' ? 1 : 0;
  return comp('liquidity', cfg, bull, 1 - bull, s.side === 'SELL_SIDE' ? 'Sell-side swept' : 'Buy-side swept', s.evidence + ` ${barsSince(s.t)} candle(s) ago — ${s.side === 'SELL_SIDE' ? 'a rejected move lower (bullish evidence)' : 'a rejected move higher (bearish evidence)'}.`, { side: s.side, level: s.level, at: s.t, barsAgo: barsSince(s.t) });
}

export function scoreZones(obs: readonly OrderBlock[], fvgs: readonly Fvg[], close: number | null, atr: number | null, barsSince: (t: number) => number, cfg: StrategyConfig): ComponentScore {
  if (close === null || atr === null) return na('zones', cfg, 'ATR is needed to judge zone relevance.');
  const near = (top: number, bottom: number) => (close > top ? close - top : close < bottom ? bottom - close : 0) <= cfg.zoneNearAtr * atr;
  const zoneScore = (dir: 'BULLISH' | 'BEARISH'): { s: number; why: string } => {
    let s = 0, why = '';
    for (const o of obs.filter(o => o.dir === dir)) {
      if (o.status === 'RETESTED_HELD' && o.retestT !== null && barsSince(o.retestT) <= cfg.recentBars) { if (s < 1) { s = 1; why = `${dir === 'BULLISH' ? 'Bullish' : 'Bearish'} OB ${fmt(o.bottom)}–${fmt(o.top)} retested and held ${barsSince(o.retestT)} candle(s) ago`; } }
      else if ((o.status === 'ACTIVE' || o.status === 'RETESTED_HELD') && near(o.top, o.bottom) && s < 0.5) { s = 0.5; why = `Active ${dir.toLowerCase()} OB ${fmt(o.bottom)}–${fmt(o.top)} within ${cfg.zoneNearAtr} ATR`; }
    }
    for (const f of fvgs.filter(f => f.dir === dir && f.relevance === 'CURRENT')) {
      const holding = dir === 'BULLISH' ? close >= f.bottom : close <= f.top;
      if (f.status === 'PARTIAL' && holding && s < 0.75) { s = 0.75; why = `${dir === 'BULLISH' ? 'Bullish' : 'Bearish'} FVG ${fmt(f.bottom)}–${fmt(f.top)} ${f.filledPct}% filled and holding`; }
      else if (f.status === 'UNFILLED' && s < 0.5) { s = 0.5; why = `Unfilled ${dir.toLowerCase()} FVG ${fmt(f.bottom)}–${fmt(f.top)} near price`; }
    }
    return { s, why };
  };
  const b = zoneScore('BULLISH'), s = zoneScore('BEARISH');
  if (!b.s && !s.s) return comp('zones', cfg, 0, 0, 'No relevant zone', `No order block or FVG within ${cfg.zoneNearAtr} ATR is active, holding or recently retested.`, { obs: obs.length, fvgs: fvgs.length });
  const both = b.s > 0 && s.s > 0;
  return comp('zones', cfg, both ? b.s / 2 : b.s, both ? s.s / 2 : s.s, both ? 'Zones on both sides' : b.s ? 'Bullish zone' : 'Bearish zone', [b.why, s.why].filter(Boolean).join(' · ') + (both ? ' — evidence on both sides, each halved.' : '.'), { bullZone: b.s, bearZone: s.s });
}

export function scoreMomentum(ind: Indicators, cfg: StrategyConfig): ComponentScore {
  const subs: [string, number][] = [];
  if (ind.rsi !== null) subs.push([`RSI ${ind.rsi.toFixed(1)} (${ind.rsi > cfg.rsiBull ? '> ' + cfg.rsiBull + ' bullish' : ind.rsi < cfg.rsiBear ? '< ' + cfg.rsiBear + ' bearish' : 'between ' + cfg.rsiBear + ' and ' + cfg.rsiBull + ': neutral'}${ind.rsi > 70 ? ', overbought' : ind.rsi < 30 ? ', oversold' : ''})`, ind.rsi > cfg.rsiBull ? 1 : ind.rsi < cfg.rsiBear ? -1 : 0]);
  if (ind.macdHist !== null) subs.push([`MACD histogram ${ind.macdHist > 0 ? '+' : ''}${fmt(ind.macdHist)}`, Math.sign(ind.macdHist)]);
  if (!subs.length) return na('momentum', cfg, 'RSI and MACD need more closed candles.');
  const n = subs.length;
  return comp('momentum', cfg, subs.filter(s => s[1] > 0).length / n, subs.filter(s => s[1] < 0).length / n, subs.map(s => s[1] > 0 ? '▲' : s[1] < 0 ? '▼' : '•').join(' '), subs.map(s => s[0]).join(' · ') + (n < 2 ? ' · one indicator unavailable (skipped, not counted)' : ''), { rsi: ind.rsi === null ? null : r2(ind.rsi), macdHist: ind.macdHist });
}

export function scoreCandle(pattern: CandlePattern | null, cfg: StrategyConfig, t: number | null): ComponentScore {
  if (pattern === null) return na('candle', cfg, 'At least two closed candles are needed.');
  const bull = pattern === 'BULLISH_ENGULFING' || pattern === 'HAMMER' ? 1 : pattern === 'STRONG_BULL_CLOSE' ? 0.6 : 0;
  const bear = pattern === 'BEARISH_ENGULFING' || pattern === 'SHOOTING_STAR' ? 1 : pattern === 'STRONG_BEAR_CLOSE' ? 0.6 : 0;
  return comp('candle', cfg, bull, bear, PATTERN_LABEL[pattern], `Last closed candle${t ? ' (' + new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC)' : ''}: ${PATTERN_LABEL[pattern].toLowerCase()}. Engulfing / pin bars count 1, a strong close 0.6. The forming candle is never used.`, { pattern, candle: t });
}

export function classifyStrength(v: number | null): StrengthClass | null {
  if (v === null) return null;
  return v >= 85 ? 'VERY STRONG' : v >= 70 ? 'STRONG' : v >= 55 ? 'MODERATE' : v >= 40 ? 'WEAK' : 'VERY WEAK';
}

/** Weighted shares of evaluated evidence. */
export function aggregate(components: readonly ComponentScore[], cfg: StrategyConfig): { bull: number | null; bear: number | null; neutral: number | null; coverage: number; unavailable: number; dir: Dir; strength: number | null } {
  const ev = components.filter(c => c.evaluated);
  const W = ev.reduce((a, c) => a + c.weight, 0);
  const coverage = Math.round(W * 10) / 10;
  const unavailable = components.length - ev.length;
  if (W <= 0 || coverage < cfg.minCoverage) return { bull: null, bear: null, neutral: null, coverage, unavailable, dir: 'INSUFFICIENT', strength: null };
  const bull = Math.round(ev.reduce((a, c) => a + c.weight * c.bull, 0) / W * 100);
  const bear = Math.round(ev.reduce((a, c) => a + c.weight * c.bear, 0) / W * 100);
  const neutral = Math.max(0, 100 - bull - bear);
  return { bull, bear, neutral, coverage, unavailable, dir: directionOf(bull, bear, cfg.directionMargin), strength: Math.max(bull, bear) };
}

/** Dominant side only with a clear margin; heavy evidence on both sides is CONFLICTING. */
export function directionOf(bull: number, bear: number, margin: number): Dir {
  if (bull - bear >= margin && bull > 0) return 'BULLISH';
  if (bear - bull >= margin && bear > 0) return 'BEARISH';
  if (bull >= 35 && bear >= 35) return 'CONFLICTING';
  return 'NEUTRAL';
}

/** Last two closed candles → confirmation pattern (context-free, documented). */
export function candlePattern(prev: { o: number; h: number; l: number; c: number } | undefined, cur: { o: number; h: number; l: number; c: number } | undefined): CandlePattern | null {
  if (!prev || !cur) return null;
  const range = cur.h - cur.l;
  if (range <= 0) return 'NONE';
  const body = Math.abs(cur.c - cur.o), pBody = Math.abs(prev.c - prev.o);
  const upper = cur.h - Math.max(cur.o, cur.c), lower = Math.min(cur.o, cur.c) - cur.l;
  if (prev.c < prev.o && cur.c > cur.o && cur.c >= prev.o && cur.o <= prev.c && body > pBody) return 'BULLISH_ENGULFING';
  if (prev.c > prev.o && cur.c < cur.o && cur.c <= prev.o && cur.o >= prev.c && body > pBody) return 'BEARISH_ENGULFING';
  if (body > 0 && lower >= 2 * body && upper <= 0.3 * range && Math.min(cur.o, cur.c) >= cur.l + range * 2 / 3) return 'HAMMER';
  if (body > 0 && upper >= 2 * body && lower <= 0.3 * range && Math.max(cur.o, cur.c) <= cur.l + range / 3) return 'SHOOTING_STAR';
  if (body >= 0.6 * range) return cur.c > cur.o ? 'STRONG_BULL_CLOSE' : 'STRONG_BEAR_CLOSE';
  return 'NONE';
}
