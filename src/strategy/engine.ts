/*
 * Multi-timeframe analysis engine: independent per-timeframe analysis, then
 * the overall alignment. Pure and deterministic — the same (series, config,
 * time) always gives the same result and the same hash, so any stored
 * analysis can be reproduced.
 */
import { emaSeries, rsiSeries, macdSeries, atrSeries, maStrategy } from '../command/indicators.ts';
import type { StrategyConfig } from './config.ts';
import { canonical, configVersion, fnv } from './config.ts';
import { countGaps, hashCandles } from './candles.ts';
import { contextLiquidity, tfLiquidity } from './liquidity.ts';
import { scoreBreaks, scoreCandle, scoreLiquidity, scoreMomentum, scoreStructure, scoreTrend, scoreZones, aggregate, classifyStrength, candlePattern, directionOf } from './scoring.ts';
import { detectBreaks, findSwings, readRange, trendFromSwings, fmt, iso } from './structure.ts';
import { detectFvgs, detectOrderBlocks } from './zones.ts';
import type { Analysis, Candle, Confirmation, DataQuality, Dir, Indicators, Level, LiquidityLevel, Output, OutputClass, Overall, OverallClass, Series, Swing, Tf, TfAnalysis, Volatility } from './types.ts';
import { ENGINE_VERSION, SYMBOL, TFS, TF_SEC } from './types.ts';

const last = <T,>(a: readonly (T | null)[]): T | null => { for (let i = a.length - 1; i >= 0; i--) { const v = a[i]; if (v !== null && v !== undefined) return v as T; } return null; };
const median = (a: number[]) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)] as number; };

function supportResistance(tf: Tf, swings: readonly Swing[], close: number | null, atr: number | null): Level[] {
  if (close === null || atr === null) return [];
  const tol = 0.25 * atr;
  const clusters: { price: number; touches: number; lastT: number }[] = [];
  for (const s of swings.slice(-40)) {
    const c = clusters.find(x => Math.abs(x.price - s.price) <= tol);
    if (c) { c.price = (c.price * c.touches + s.price) / (c.touches + 1); c.touches++; c.lastT = Math.max(c.lastT, s.t); }
    else clusters.push({ price: s.price, touches: 1, lastT: s.t });
  }
  const above = clusters.filter(c => c.price > close).sort((a, b) => a.price - b.price).slice(0, 3).map(c => ({ ...c, kind: 'RESISTANCE' as const, tf }));
  const below = clusters.filter(c => c.price < close).sort((a, b) => b.price - a.price).slice(0, 3).map(c => ({ ...c, kind: 'SUPPORT' as const, tf }));
  return [...above, ...below];
}

export function analyzeTimeframe(s: Series, cfg: StrategyConfig, nowSec: number): TfAnalysis {
  const c = s.candles;
  const sec = TF_SEC[s.tf];
  const lastC = c[c.length - 1];
  const lastCloseT = lastC ? lastC.t + sec : null;
  const quality: DataQuality = {
    closed: c.length, required: cfg.minBars, lastCloseT, ageSec: lastCloseT === null ? null : Math.max(0, nowSec - lastCloseT),
    stale: s.status === 'STALE', gaps: countGaps(c, s.tf), formingPresent: !!s.forming, rejected: s.rejected,
    note: s.reason ?? `${c.length} closed candles validated${s.rejected ? `, ${s.rejected} rejected rows dropped` : ''}${s.forming ? '; the forming candle is excluded from confirmation' : ''}.`
  };
  const usable = s.status === 'OK' || s.status === 'STALE';
  const closes = c.map(b => b.c);
  const strategy = maStrategy(s.status === 'INVALID' || s.status === 'UNAVAILABLE' ? [] : closes, { stale: s.status === 'STALE', invalid: s.status === 'INVALID' });
  const atrS = usable ? atrSeries(c.map(b => ({ h: b.h, l: b.l, c: b.c })), cfg.atrPeriod) : [];
  const ema20 = usable ? last(emaSeries(closes, cfg.emaFast)) : null;
  const ema50 = usable ? last(emaSeries(closes, cfg.emaSlow)) : null;
  const ema200 = usable ? last(emaSeries(closes, cfg.emaTrend)) : null;
  const rsi = usable ? last(rsiSeries(closes, cfg.rsiPeriod)) : null;
  const macdHist = usable && closes.length >= 35 ? last(macdSeries(closes).histogram) : null;
  const atr = last(atrS);
  const atrMedian = median(atrS.slice(-100).filter((v): v is number => typeof v === 'number'));
  const indicators: Indicators = { close: lastC ? lastC.c : null, ema20, ema50, ema200, rsi, macdHist, atr, atrMedian };
  const swings = usable ? findSwings(c, cfg.swingStrength) : [];
  const ext = usable ? detectBreaks(s.tf, c, swings, atrS, cfg.swingStrength, { closeConfirm: cfg.bosCloseConfirm, bosMinAtr: cfg.bosMinAtr, chochMinAtr: cfg.chochMinAtr, scope: 'external', forming: s.forming }) : { events: [], sweeps: [], trendAfter: null };
  const intSwings = usable ? findSwings(c, cfg.internalSwingStrength) : [];
  const int = usable ? detectBreaks(s.tf, c, intSwings, atrS, cfg.internalSwingStrength, { closeConfirm: cfg.bosCloseConfirm, bosMinAtr: cfg.bosMinAtr, chochMinAtr: cfg.chochMinAtr, scope: 'internal', forming: null }) : { events: [], sweeps: [], trendAfter: null };
  const trend = usable ? trendFromSwings(swings) : 'UNKNOWN';
  const range = readRange(c, atr, ext.events, trend);
  const orderBlocks = usable ? detectOrderBlocks(s.tf, c, ext.events, swings, atrS, cfg.obDisplacementAtr) : [];
  const fvgs = usable ? detectFvgs(s.tf, c, atrS, cfg.fvgMinAtr, cfg.zoneNearAtr) : [];
  const liquidity = usable ? tfLiquidity(s.tf, c, swings, atr, cfg.equalTolAtr) : [];
  const levels = usable ? supportResistance(s.tf, swings, indicators.close, atr) : [];
  const pattern = usable ? candlePattern(c[c.length - 2], lastC) : null;
  const volatility: Volatility = atr === null || atrMedian === null || atrMedian <= 0 ? 'UNKNOWN' : atr > 1.5 * atrMedian ? 'HIGH' : atr < 0.67 * atrMedian ? 'LOW' : 'NORMAL';
  const idx = new Map<number, number>(); c.forEach((b, i) => idx.set(b.t, i));
  const barsSince = (t: number) => { const i = idx.get(t); return i === undefined ? Infinity : c.length - 1 - i; };
  const haveSwings = swings.some(x => x.kind === 'HIGH') && swings.some(x => x.kind === 'LOW');
  const why = s.reason ?? 'not analysed';
  const components = usable ? [
    scoreTrend(indicators, cfg),
    scoreStructure(swings, cfg),
    scoreBreaks(ext.events, swings, barsSince, cfg),
    scoreLiquidity(ext.sweeps, barsSince, cfg, haveSwings),
    scoreZones(orderBlocks, fvgs, indicators.close, atr, barsSince, cfg),
    scoreMomentum(indicators, cfg),
    scoreCandle(pattern, cfg, lastC ? lastC.t : null)
  ] : (['trend', 'structure', 'breaks', 'liquidity', 'zones', 'momentum', 'candle'] as const).map(id => ({ id, weight: cfg.componentWeights[id], evaluated: false, bull: 0, bear: 0, state: 'UNAVAILABLE' as const, value: 'Unavailable', explanation: 'Series ' + s.status.toLowerCase() + ': ' + why, inputs: {} }));
  const agg = aggregate(components, cfg);
  const lastExt = [...ext.events].reverse().find(e => e.status === 'CONFIRMED');
  let confirmation: Confirmation, confirmationWhy: string;
  if (agg.dir === 'INSUFFICIENT') { confirmation = 'N/A'; confirmationWhy = usable ? `Evidence coverage ${agg.coverage}% is below the ${cfg.minCoverage}% minimum.` : why; }
  else if (s.status === 'STALE') { confirmation = 'STALE'; confirmationWhy = 'Data is stale: readings stand as of the last closed candle and confirm nothing new.'; }
  else if (agg.dir === 'BULLISH' || agg.dir === 'BEARISH') {
    const candleAgainst = components.find(x => x.id === 'candle')?.state === (agg.dir === 'BULLISH' ? 'BEARISH' : 'BULLISH');
    const breakWith = lastExt && lastExt.dir === agg.dir && barsSince(lastExt.t) <= cfg.recentBars * 3;
    if (breakWith && !candleAgainst) { confirmation = 'CONFIRMED'; confirmationWhy = `${lastExt.dir === 'BULLISH' ? 'Bullish' : 'Bearish'} ${lastExt.type} confirmed on candle close ${iso(lastExt.t)} and the last candle does not oppose it.`; }
    else { confirmation = 'DEVELOPING'; confirmationWhy = breakWith ? 'The last closed candle opposes the direction.' : 'Directional evidence without a recent structure break in the same direction.'; }
  } else { confirmation = 'NOT CONFIRMED'; confirmationWhy = agg.dir === 'CONFLICTING' ? 'Heavy evidence on both sides.' : 'No dominant direction.'; }
  const core = {
    tf: s.tf, status: s.status, reason: s.reason, source: s.source, sample: s.sample, quality, derived: s.derived, indicators, maStrategy: strategy, trend, swings, events: ext.events, internalEvents: int.events,
    sweeps: ext.sweeps, range, orderBlocks, fvgs, liquidity, levels, pattern: pattern ?? 'NONE', volatility, components,
    bull: agg.bull, bear: agg.bear, neutral: agg.neutral, coverage: agg.coverage, unavailable: agg.unavailable, dir: agg.dir, strength: agg.strength, strengthClass: classifyStrength(agg.strength),
    confirmation, confirmationWhy, alignment: ''
  };
  const hash = fnv(canonical({ tf: s.tf, candles: hashCandles(c), forming: s.forming, status: s.status, cfg: configVersion(cfg), bull: agg.bull, bear: agg.bear, comps: components.map(x => [x.id, x.evaluated, x.bull, x.bear]) }));
  return { ...core, hash };
}

const PARENT: Readonly<Partial<Record<Tf, readonly Tf[]>>> = { H4: ['D1'], H3: ['D1', 'H4'], H1: ['H4', 'H3'], M15: ['H1'], M5: ['M15'], M1: ['M5'] };
const dirWord = (d: Dir) => d === 'BULLISH' ? 'bullish' : d === 'BEARISH' ? 'bearish' : d === 'CONFLICTING' ? 'conflicting' : d === 'NEUTRAL' ? 'neutral' : 'N/A';

function alignmentText(tf: Tf, tfs: Readonly<Record<Tf, TfAnalysis>>): string {
  const parents = PARENT[tf];
  const me = tfs[tf].dir;
  if (me === 'INSUFFICIENT') return 'No reading on this timeframe.';
  if (!parents) return 'Top timeframe — sets the reference direction.';
  return parents.map(p => {
    const pd = tfs[p].dir;
    if (pd === 'INSUFFICIENT') return `${p} N/A`;
    if ((me === 'BULLISH' || me === 'BEARISH') && pd === me) return `aligned with ${p} (${dirWord(pd)})`;
    if ((me === 'BULLISH' && pd === 'BEARISH') || (me === 'BEARISH' && pd === 'BULLISH')) return `against ${p} (${dirWord(pd)})`;
    return `${p} ${dirWord(pd)}`;
  }).join(' · ');
}

/** Combine two timeframes into one direction (higher-timeframe pair, intermediate pair). */
function pairDir(a: TfAnalysis, b: TfAnalysis): Dir {
  const d = [a.dir, b.dir].filter(x => x !== 'INSUFFICIENT');
  if (!d.length) return 'INSUFFICIENT';
  if (d.includes('BULLISH') && d.includes('BEARISH')) return 'CONFLICTING';
  if (d.includes('BULLISH')) return 'BULLISH';
  if (d.includes('BEARISH')) return 'BEARISH';
  return d.includes('CONFLICTING') ? 'CONFLICTING' : 'NEUTRAL';
}

function weightedDir(list: readonly TfAnalysis[], cfg: StrategyConfig): Dir {
  const av = list.filter(t => t.bull !== null && t.bear !== null);
  const W = av.reduce((s, t) => s + cfg.tfWeights[t.tf], 0);
  if (!W) return 'INSUFFICIENT';
  const bull = av.reduce((s, t) => s + cfg.tfWeights[t.tf] * (t.bull as number), 0) / W;
  const bear = av.reduce((s, t) => s + cfg.tfWeights[t.tf] * (t.bear as number), 0) / W;
  return directionOf(bull, bear, cfg.directionMargin);
}

export function overallOf(tfs: Readonly<Record<Tf, TfAnalysis>>, cfg: StrategyConfig): Overall {
  const all = TFS.map(tf => tfs[tf]);
  const av = all.filter(t => t.bull !== null && t.bear !== null);
  const W = av.reduce((s, t) => s + cfg.tfWeights[t.tf], 0);
  const coverage = Math.round(all.reduce((s, t) => s + cfg.tfWeights[t.tf] * t.coverage / 100, 0) * 10) / 10;
  const counts = { bullish: 0, bearish: 0, neutral: 0, conflicting: 0, insufficient: 0 };
  for (const t of all) counts[t.dir === 'BULLISH' ? 'bullish' : t.dir === 'BEARISH' ? 'bearish' : t.dir === 'NEUTRAL' ? 'neutral' : t.dir === 'CONFLICTING' ? 'conflicting' : 'insufficient']++;
  const bull = W ? Math.round(av.reduce((s, t) => s + cfg.tfWeights[t.tf] * (t.bull as number), 0) / W) : null;
  const bear = W ? Math.round(av.reduce((s, t) => s + cfg.tfWeights[t.tf] * (t.bear as number), 0) / W) : null;
  const neutral = bull === null || bear === null ? null : Math.max(0, 100 - bull - bear);
  const d1 = tfs.D1, h4 = tfs.H4;
  const htfConflict = (d1.dir === 'BULLISH' && h4.dir === 'BEARISH') || (d1.dir === 'BEARISH' && h4.dir === 'BULLISH') ? `D1 is ${dirWord(d1.dir)} (${d1.strength}%) while H4 is ${dirWord(h4.dir)} (${h4.strength}%).` : null;
  const why: string[] = [];
  let classification: OverallClass;
  const staleW = all.filter(t => t.status === 'STALE').reduce((s, t) => s + cfg.tfWeights[t.tf], 0);
  if (bull === null || bear === null || coverage < cfg.minCoverage || (d1.bull === null && h4.bull === null)) {
    classification = 'INSUFFICIENT DATA';
    why.push(`Weighted evidence coverage is ${coverage}% (minimum ${cfg.minCoverage}%)${d1.bull === null && h4.bull === null ? ' and neither D1 nor H4 has a reading' : ''}. No direction is forced.`);
  } else if (htfConflict) {
    classification = 'CONFLICTING';
    why.push('Higher-timeframe conflict: ' + htfConflict);
  } else {
    const m = bull - bear;
    if (Math.abs(m) < cfg.directionMargin) {
      classification = bull >= 35 && bear >= 35 ? 'CONFLICTING' : 'NEUTRAL';
      why.push(`Weighted bullish ${bull}% vs bearish ${bear}%: the ${Math.abs(m)}-point difference is below the ${cfg.directionMargin}-point margin.`);
    } else {
      const up = m > 0;
      const htfAgainst = (['D1', 'H4', 'H3'] as const).filter(tf => tfs[tf].dir === (up ? 'BEARISH' : 'BULLISH'));
      const strong = (up ? bull : bear) >= 70 && !htfAgainst.length;
      classification = up ? (strong ? 'STRONG BULLISH' : 'BULLISH') : (strong ? 'STRONG BEARISH' : 'BEARISH');
      why.push(`Weighted ${up ? 'bullish' : 'bearish'} evidence ${up ? bull : bear}% vs ${up ? bear : bull}% (margin ${Math.abs(m)} ≥ ${cfg.directionMargin}).`);
      if (strong) why.push('Strong: dominant evidence ≥ 70% and no higher timeframe (D1 / H4 / H3) opposes it.');
      else if (htfAgainst.length) why.push(`Not strong: ${htfAgainst.join(', ')} oppose${htfAgainst.length === 1 ? 's' : ''} it.`);
    }
  }
  const dom: Dir = classification.includes('BULLISH') ? 'BULLISH' : classification.includes('BEARISH') ? 'BEARISH' : 'NEUTRAL';
  const aligned = dom === 'NEUTRAL' ? 0 : all.filter(t => t.dir === dom).length;
  const opposed = dom === 'NEUTRAL' ? 0 : all.filter(t => t.dir === (dom === 'BULLISH' ? 'BEARISH' : 'BULLISH')).length;
  const quality: Overall['quality'] = staleW >= 50 ? 'STALE' : coverage >= 85 ? 'GOOD' : coverage >= cfg.minCoverage ? 'PARTIAL' : 'POOR';
  const qualityWhy = staleW >= 50 ? `${staleW}% of the timeframe weight is stale.` : `Weighted evidence coverage ${coverage}% · ${counts.insufficient} timeframe(s) without a reading.`;
  let confirmation: Confirmation;
  if (classification === 'INSUFFICIENT DATA') confirmation = 'N/A';
  else if (quality === 'STALE') confirmation = 'STALE';
  else if (dom === 'NEUTRAL') confirmation = 'NOT CONFIRMED';
  else confirmation = (d1.dir === dom || h4.dir === dom) && (['H3', 'H1'] as const).some(tf => tfs[tf].confirmation === 'CONFIRMED' && tfs[tf].dir === dom) ? 'CONFIRMED' : 'DEVELOPING';
  const structure = (['D1', 'H4', 'H1'] as const).map(tf => `${tf} ${tfs[tf].trend === 'UNKNOWN' ? 'n/a' : tfs[tf].trend.toLowerCase()}`).join(' · ');
  const sweeps = (['H4', 'H1', 'M15'] as const).flatMap(tf => tfs[tf].sweeps.slice(-1).map(s => ({ s, tf })));
  const lastSweep = sweeps.sort((a, b) => b.s.t - a.s.t)[0];
  const liquidity = lastSweep ? `Latest sweep: ${lastSweep.tf} ${lastSweep.s.side === 'SELL_SIDE' ? 'sell-side' : 'buy-side'} at ${fmt(lastSweep.s.level)} (${iso(lastSweep.s.t)})` : 'No sweep recorded on H4 / H1 / M15';
  return { bull, bear, neutral, coverage, classification, why, counts, aligned, opposed, htfConflict, structure, liquidity, confirmation, quality, qualityWhy };
}

export function outputOf(tfs: Readonly<Record<Tf, TfAnalysis>>, overall: Overall, cfg: StrategyConfig, liq: readonly LiquidityLevel[], price: number | null): Output {
  const htf = pairDir(tfs.D1, tfs.H4);
  const intermediate = pairDir(tfs.H3, tfs.H1);
  const ltf = weightedDir([tfs.M15, tfs.M5, tfs.M1], cfg);
  const why: string[] = [];
  const chochAgainst = (dir: 'BULLISH' | 'BEARISH') => (['H3', 'H1'] as const).find(tf => { const e = [...tfs[tf].events].reverse().find(x => x.status === 'CONFIRMED' && x.scope === 'external'); return e && e.type === 'CHOCH' && e.dir !== dir; });
  let classification: OutputClass;
  if (overall.classification === 'INSUFFICIENT DATA') { classification = 'INSUFFICIENT DATA'; why.push(...overall.why); }
  else if (htf === 'CONFLICTING' || htf === 'INSUFFICIENT') { classification = htf === 'INSUFFICIENT' ? 'INSUFFICIENT DATA' : 'CONFLICTING TIMEFRAMES'; why.push(htf === 'INSUFFICIENT' ? 'Neither D1 nor H4 has a reading.' : overall.htfConflict ?? 'D1 and H4 disagree.'); }
  else if (htf === 'BULLISH' || htf === 'BEARISH') {
    const up = htf === 'BULLISH', opp: Dir = up ? 'BEARISH' : 'BULLISH';
    const ch = chochAgainst(htf);
    if (intermediate === opp && ch) { classification = 'POTENTIAL REVERSAL'; why.push(`Higher timeframes ${dirWord(htf)}, but the intermediate timeframes turned ${dirWord(opp)} with a confirmed CHOCH on ${ch}.`); }
    else if (ltf === opp || intermediate === opp) { classification = up ? 'PULLBACK WITHIN BULLISH STRUCTURE' : 'PULLBACK WITHIN BEARISH STRUCTURE'; why.push(`D1 / H4 ${dirWord(htf)}; ${intermediate === opp ? 'H3 / H1' : 'M15 / M5 / M1'} ${dirWord(opp)} without a confirmed intermediate CHOCH — read as a counter-move inside the higher-timeframe structure.`); }
    else if (intermediate === htf && ltf !== opp) { classification = up ? 'BULLISH ALIGNMENT' : 'BEARISH ALIGNMENT'; why.push(`D1 / H4 and H3 / H1 are ${dirWord(htf)}; the lower timeframes are ${dirWord(ltf)}.`); }
    else { classification = 'CONSOLIDATION'; why.push(`Higher timeframes ${dirWord(htf)}, intermediate ${dirWord(intermediate)}, lower ${dirWord(ltf)}: no alignment yet.`); }
  } else {
    const ch = intermediate === 'BULLISH' || intermediate === 'BEARISH' ? chochAgainst(intermediate === 'BULLISH' ? 'BEARISH' : 'BULLISH') : undefined;
    if ((intermediate === 'BULLISH' || intermediate === 'BEARISH') && ltf === intermediate && ch) { classification = 'POTENTIAL REVERSAL'; why.push(`Higher timeframes neutral; H3 / H1 and the lower timeframes are ${dirWord(intermediate)} with a CHOCH on ${ch}.`); }
    else if (htf === 'NEUTRAL' && overall.classification !== 'CONFLICTING') { classification = 'CONSOLIDATION'; why.push(`D1 / H4 show no dominant direction${tfs.H4.range.state === 'CONSOLIDATION' ? ' and H4 is inside a range' : ''}.`); }
    else { classification = 'CONFLICTING TIMEFRAMES'; why.push('Timeframes disagree without a higher-timeframe lead.'); }
  }
  const sr = (['H4', 'H1'] as const).flatMap(tf => tfs[tf].levels.slice(0, 6));
  const res = sr.filter(l => l.kind === 'RESISTANCE').sort((a, b) => a.price - b.price)[0];
  const sup = sr.filter(l => l.kind === 'SUPPORT').sort((a, b) => b.price - a.price)[0];
  const breaks = (['D1', 'H4', 'H1'] as const).map(tf => { const e = [...tfs[tf].events].reverse().find(x => x.status === 'CONFIRMED' && x.scope === 'external'); return `${tf}: ${e ? (e.dir === 'BULLISH' ? 'bullish ' : 'bearish ') + e.type + ' ' + iso(e.t).slice(5, 16) : 'none'}`; }).join(' · ');
  const zones = TFS.reduce((a, tf) => ({ ob: a.ob + tfs[tf].orderBlocks.filter(o => o.status === 'ACTIVE' || o.status === 'RETESTED_HELD').length, fvg: a.fvg + tfs[tf].fvgs.filter(f => f.status !== 'FILLED').length }), { ob: 0, fvg: 0 });
  const mom = TFS.map(tf => tfs[tf].components.find(c => c.id === 'momentum')).filter(c => c?.evaluated);
  const conflicting = TFS.filter(tf => tfs[tf].dir === 'CONFLICTING' || (overall.classification.includes('BULL') && tfs[tf].dir === 'BEARISH') || (overall.classification.includes('BEAR') && tfs[tf].dir === 'BULLISH'));
  const near = (side: 'BUY_SIDE' | 'SELL_SIDE') => price === null ? undefined : liq.filter(l => l.side === side && l.status !== 'TAKEN' && (side === 'BUY_SIDE' ? l.price > price : l.price < price)).sort((a, b) => Math.abs(a.price - price) - Math.abs(b.price - price))[0];
  const bsl = near('BUY_SIDE'), ssl = near('SELL_SIDE');
  const lines = [
    { k: 'Higher-timeframe direction (D1 / H4)', v: `${dirWord(htf)} — D1 ${dirWord(tfs.D1.dir)}${tfs.D1.strength !== null ? ' ' + tfs.D1.strength + '%' : ''}, H4 ${dirWord(tfs.H4.dir)}${tfs.H4.strength !== null ? ' ' + tfs.H4.strength + '%' : ''}` },
    { k: 'Intermediate trend (H3 / H1)', v: `${dirWord(intermediate)} — H3 ${tfs.H3.trend.toLowerCase()}, H1 ${tfs.H1.trend.toLowerCase()}` },
    { k: 'Lower-timeframe condition (M15 / M5 / M1)', v: `${dirWord(ltf)} — ${(['M15', 'M5', 'M1'] as const).map(tf => tf + ' ' + dirWord(tfs[tf].dir)).join(', ')}` },
    { k: 'Liquidity condition', v: overall.liquidity + (bsl ? ` · nearest buy-side ${fmt(bsl.price)} (${bsl.kind})` : '') + (ssl ? ` · nearest sell-side ${fmt(ssl.price)} (${ssl.kind})` : '') },
    { k: 'Market structure', v: overall.structure },
    { k: 'Important support / resistance', v: `${sup ? 'support ' + fmt(sup.price) + ' (' + sup.tf + ', ' + sup.touches + ' touch' + (sup.touches > 1 ? 'es' : '') + ')' : 'no support below'} · ${res ? 'resistance ' + fmt(res.price) + ' (' + res.tf + ', ' + res.touches + ' touch' + (res.touches > 1 ? 'es' : '') + ')' : 'no resistance above'}` },
    { k: 'BOS / CHOCH status', v: breaks },
    { k: 'OB / FVG status', v: `${zones.ob} active / held order block(s) · ${zones.fvg} unfilled or partly filled FVG(s) across all timeframes` },
    { k: 'Momentum alignment', v: `${mom.filter(c => c?.state === 'BULLISH').length} bullish · ${mom.filter(c => c?.state === 'BEARISH').length} bearish · ${mom.filter(c => c?.state === 'NEUTRAL' || c?.state === 'CONFLICTING').length} neutral of ${mom.length} timeframes with RSI / MACD` },
    { k: 'Evidence coverage', v: `${overall.coverage}% weighted · ${overall.counts.insufficient} timeframe(s) N/A` },
    { k: 'Conflicting timeframes', v: conflicting.length ? conflicting.join(', ') : 'none' }
  ];
  return { classification, why, htf, intermediate, ltf, lines };
}

export interface AnalyzeInput {
  readonly series: Readonly<Record<Tf, Series>>;
  readonly config: StrategyConfig;
  readonly nowSec: number;
  readonly price: Analysis['price'];
  readonly sample: boolean;
  /** The analysed instrument (default XAU/USD, the Strategy Builder's). */
  readonly symbol?: string | undefined;
}

export function analyze(input: AnalyzeInput): Analysis {
  const { series, config, nowSec } = input;
  const base = Object.fromEntries(TFS.map(tf => [tf, analyzeTimeframe(series[tf], config, nowSec)])) as Record<Tf, TfAnalysis>;
  const tfs = Object.fromEntries(TFS.map(tf => [tf, { ...base[tf], alignment: alignmentText(tf, base) }])) as Record<Tf, TfAnalysis>;
  const overall = overallOf(tfs, config);
  const fine = series.M5.candles.length ? series.M5.candles : series.M15.candles;
  const ctx = series.D1.candles.length ? contextLiquidity(series.D1.candles, fine, nowSec) : [];
  const refPrice = input.price?.value ?? (series.M1.candles[series.M1.candles.length - 1] as Candle | undefined)?.c ?? null;
  const liquidity = [...ctx, ...(['D1', 'H4', 'H1', 'M15'] as const).flatMap(tf => tfs[tf].liquidity)];
  const output = outputOf(tfs, overall, config, liquidity, refPrice);
  const hash = fnv(canonical({ v: ENGINE_VERSION, cfg: configVersion(config), at: nowSec, tfs: TFS.map(tf => tfs[tf].hash), overall: [overall.bull, overall.bear, overall.classification], output: output.classification }));
  return { id: 'an-' + nowSec.toString(36) + '-' + hash.slice(0, 6), at: nowSec * 1000, symbol: input.symbol ?? SYMBOL, configVersion: configVersion(config), engineVersion: ENGINE_VERSION, sample: input.sample, price: input.price, tfs, overall, output, liquidity, hash };
}
