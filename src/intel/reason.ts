/*
 * AI reasoning engine (deterministic, rules-based).
 *
 * Builds the structured intelligence brief from measured inputs only: the
 * Strategy Builder analysis (structure, liquidity, strength per timeframe), the
 * technical readings, the filtered calendar / headlines and measured breadth.
 * Every item is typed FACT / INTERPRETATION / HYPOTHESIS / LIMITATION and
 * carries references to the data it came from. Numbers are copied from the
 * engines, never produced here; text never replaces a number.
 *
 * Classification (fixed precedence, documented):
 *   1. INSUFFICIENT DATA — the strategy engine reports insufficient data, overall
 *      coverage is below the configured minimum, or neither D1 nor H4 is usable.
 *   2. CONFLICTING CONDITIONS — the engine reports conflicting timeframes or D1 / H4 oppose.
 *   3. HIGH VOLATILITY — at least two of H4, H1, M15 read high volatility.
 *   4. CONSOLIDATION — H4 and H1 both read consolidation, or the engine's output is consolidation.
 *   5. otherwise the engine's overall class: STRONG BULLISH / BULLISH / NEUTRAL /
 *      BEARISH / STRONG BEARISH → the matching STRUCTURE class.
 * Strength bands are the engine's (85 / 70 / 55 / 40). Nothing is a probability.
 */
import type { Analysis, Tf, TfAnalysis } from '../strategy/types.ts';
import { TF_SEC } from '../strategy/types.ts';
import { classifyStrength } from '../strategy/scoring.ts';
import type { Fundamentals } from './fundamentals.ts';
import { fundamentalFacts } from './fundamentals.ts';
import type { Share } from './overview.ts';
import type { TfTechnical } from './technical.ts';
import type { Brief, EvidenceRef, IntelInstrument, ReasonItem, Scenario, ScenarioId, SummaryClass, SummaryRow } from './types.ts';
import { INTEL_ENGINE_VERSION, SCENARIO_LABEL, fmtPx, hashOf, isoUtc } from './types.ts';

export interface ReasonInput {
  readonly inst: IntelInstrument;
  readonly analysis: Analysis;
  readonly tech: Readonly<Record<Tf, TfTechnical>>;
  readonly fund: Fundamentals;
  readonly breadth: Share | null;
  readonly quote: { readonly price: number | null; readonly at: number; readonly state: string; readonly source: string };
  readonly session: string;
  readonly now: number;
  readonly minCoverage: number;
}

const HTF: readonly Tf[] = ['D1', 'H4'];
const MID: readonly Tf[] = ['H3', 'H1'];
const LTF: readonly Tf[] = ['M15', 'M5', 'M1'];
const ok = (a: TfAnalysis | undefined): boolean => !!a && a.status === 'OK' && a.strength !== null;
const word = (d: string) => d.toLowerCase();

export function tfRef(a: TfAnalysis, label = 'closed candles'): EvidenceRef {
  return { kind: 'candles', label: a.tf + ' ' + label, tf: a.tf, at: a.quality.lastCloseT !== null ? a.quality.lastCloseT * 1000 : null, source: a.source };
}
const F = (text: string, refs: EvidenceRef[], tone?: ReasonItem['tone']): ReasonItem => ({ kind: 'FACT', text, refs, ...(tone ? { tone } : {}) });
const I = (text: string, refs: EvidenceRef[], tone?: ReasonItem['tone']): ReasonItem => ({ kind: 'INTERPRETATION', text, refs, ...(tone ? { tone } : {}) });
const H = (text: string, refs: EvidenceRef[]): ReasonItem => ({ kind: 'HYPOTHESIS', text, refs });
const L = (text: string, refs: EvidenceRef[] = []): ReasonItem => ({ kind: 'LIMITATION', text, refs, tone: 'warn' });
const toneOf = (d: string): ReasonItem['tone'] => (d === 'BULLISH' ? 'bull' : d === 'BEARISH' ? 'bear' : d === 'CONFLICTING' ? 'warn' : 'neutral');

function groupDir(tfs: readonly Tf[], an: Analysis): { dir: 'BULLISH' | 'BEARISH' | 'MIXED' | 'NEUTRAL' | 'UNAVAILABLE'; read: TfAnalysis[] } {
  const read = tfs.map(tf => an.tfs[tf]).filter(ok);
  if (!read.length) return { dir: 'UNAVAILABLE', read };
  const b = read.filter(a => a.dir === 'BULLISH').length, s = read.filter(a => a.dir === 'BEARISH').length;
  return { dir: b && s ? 'MIXED' : b > 0 && b >= read.length / 2 ? 'BULLISH' : s > 0 && s >= read.length / 2 ? 'BEARISH' : b || s ? 'MIXED' : 'NEUTRAL', read };
}
const lastConfirmed = (a: TfAnalysis, type?: 'BOS' | 'CHOCH') => [...a.events].reverse().find(e => e.status === 'CONFIRMED' && (!type || e.type === type));
const swingOf = (a: TfAnalysis, kind: 'HIGH' | 'LOW') => [...a.swings].reverse().find(s => s.kind === kind);

export function classify(input: ReasonInput): { cls: SummaryClass; why: ReasonItem[] } {
  const an = input.analysis, o = an.overall;
  const why: ReasonItem[] = [];
  const d1 = an.tfs.D1, h4 = an.tfs.H4;
  const htfRead = [d1, h4].filter(ok);
  if (o.classification === 'INSUFFICIENT DATA' || o.coverage < input.minCoverage || !htfRead.length) {
    why.push(F(`Overall evidence coverage is ${o.coverage}% (minimum ${input.minCoverage}%); usable higher timeframes: ${htfRead.map(a => a.tf).join(', ') || 'none'}.`, [tfRef(d1), tfRef(h4)]));
    for (const tf of HTF) { const a = an.tfs[tf]; if (!ok(a)) why.push(L(`${tf}: ${a.reason ?? a.status}`, [tfRef(a)])); }
    return { cls: 'INSUFFICIENT DATA', why };
  }
  if (o.classification === 'CONFLICTING' || o.htfConflict) {
    why.push(F(o.htfConflict ? 'Higher timeframes oppose: ' + o.htfConflict : `The engine classifies the timeframes as conflicting (${o.aligned} aligned, ${o.opposed} opposed).`, htfRead.map(a => tfRef(a)), 'warn'));
    return { cls: 'CONFLICTING CONDITIONS', why };
  }
  const volTfs = (['H4', 'H1', 'M15'] as const).filter(tf => input.tech[tf]?.usable && (input.tech[tf]?.raw.atrRatio ?? 0) >= 1.3);
  if (volTfs.length >= 2) {
    why.push(F(`ATR 14 is at least 1.3× its 100-bar median on ${volTfs.join(' and ')}: ` + volTfs.map(tf => tf + ' ×' + (input.tech[tf]?.raw.atrRatio ?? 0).toFixed(2)).join(', ') + '.', volTfs.map(tf => tfRef(an.tfs[tf], 'ATR 14'))));
    why.push(I(`Underlying engine class: ${o.classification} (bull ${o.bull ?? 'N/A'}% / bear ${o.bear ?? 'N/A'}%). Expanded ranges make structure less reliable until they settle.`, [tfRef(h4)], 'warn'));
    return { cls: 'HIGH VOLATILITY', why };
  }
  const h1 = an.tfs.H1;
  if ((ok(h4) && ok(h1) && h4.range.state === 'CONSOLIDATION' && h1.range.state === 'CONSOLIDATION') || an.output.classification === 'CONSOLIDATION') {
    why.push(F(ok(h4) && h4.range.state === 'CONSOLIDATION' ? 'H4: ' + h4.range.evidence + (ok(h1) ? ' H1: ' + h1.range.evidence : '') : 'Engine output: ' + an.output.why.join(' '), [tfRef(h4), tfRef(h1)]));
    return { cls: 'CONSOLIDATION', why };
  }
  const map: Readonly<Record<string, SummaryClass>> = { 'STRONG BULLISH': 'STRONG BULLISH STRUCTURE', BULLISH: 'BULLISH STRUCTURE', NEUTRAL: 'NEUTRAL MARKET', BEARISH: 'BEARISH STRUCTURE', 'STRONG BEARISH': 'STRONG BEARISH STRUCTURE' };
  const cls = map[o.classification] ?? 'NEUTRAL MARKET';
  why.push(F(`Weighted evidence across timeframes: bullish ${o.bull ?? 'N/A'}%, bearish ${o.bear ?? 'N/A'}%, unresolved ${o.neutral ?? 'N/A'}% at ${o.coverage}% coverage.`, htfRead.map(a => tfRef(a)), toneOf(o.classification.replace('STRONG ', ''))));
  for (const w of o.why.slice(0, 3)) why.push(I(w, htfRead.map(a => tfRef(a))));
  return { cls, why };
}

function scenario(id: ScenarioId, input: ReasonInput, ctx: Ctx): Scenario {
  const an = input.analysis;
  const sup: ReasonItem[] = [], con: ReasonItem[] = [], tech: ReasonItem[] = [], eco: ReasonItem[] = [];
  const confirmation: string[] = [], invalidation: string[] = [], limitations: string[] = [];
  const h4 = an.tfs.H4, h1 = an.tfs.H1, d1 = an.tfs.D1;
  const bullish = id === 'bull-continuation' || id === 'bull-reversal';
  const want = bullish ? 'BULLISH' : 'BEARISH';
  const opp = bullish ? 'BEARISH' : 'BULLISH';
  if (id === 'bull-continuation' || id === 'bear-continuation') {
    for (const a of [d1, h4, an.tfs.H3, h1]) {
      if (!ok(a)) continue;
      if (a.dir === want) sup.push(F(`${a.tf} reads ${word(a.dir)} (${a.strength}%, ${a.strengthClass?.toLowerCase()}).`, [tfRef(a)], toneOf(a.dir)));
      else if (a.dir === opp) con.push(F(`${a.tf} reads ${word(a.dir)} (${a.strength}%).`, [tfRef(a)], toneOf(a.dir)));
    }
  } else if (id === 'bull-reversal' || id === 'bear-reversal') {
    /* a reversal needs an opposing higher-timeframe structure to reverse, and lower timeframes turning */
    for (const a of [d1, h4]) {
      if (!ok(a)) continue;
      if (a.dir === opp) tech.push(F(`${a.tf} structure is ${word(a.dir)} (${a.strength}%) — the structure a ${bullish ? 'bullish' : 'bearish'} reversal would have to overturn.`, [tfRef(a)], toneOf(a.dir)));
      else if (a.dir === want) con.push(F(`${a.tf} already reads ${word(a.dir)} (${a.strength}%): there is no ${word(opp)} higher-timeframe structure to reverse.`, [tfRef(a)], toneOf(a.dir)));
    }
    for (const a of [an.tfs.H3, h1, an.tfs.M15]) {
      if (!ok(a)) continue;
      const htfOpp = [d1, h4].some(x => ok(x) && x.dir === opp);
      if (a.dir === want && htfOpp) sup.push(F(`${a.tf} has turned ${word(a.dir)} (${a.strength}%) against the ${word(opp)} higher timeframes.`, [tfRef(a)], toneOf(a.dir)));
    }
  }
  const ch = ok(h1) ? lastConfirmed(h1, 'CHOCH') : undefined;
  const bos = ok(h4) ? lastConfirmed(h4, 'BOS') : undefined;
  if (id === 'bull-continuation' || id === 'bear-continuation') {
    if (bos) (bos.dir === want ? sup : con).push(F(`Last confirmed H4 BOS: ${word(bos.dir)} at ${fmtPx(bos.level)} (${isoUtc((bos.t + TF_SEC.H4) * 1000)}).`, [tfRef(h4, 'BOS')], toneOf(bos.dir)));
    const sw = ok(h1) ? swingOf(h1, bullish ? 'HIGH' : 'LOW') : undefined;
    const inv = ok(h4) ? swingOf(h4, bullish ? 'LOW' : 'HIGH') : undefined;
    confirmation.push(sw ? `A closed H1 candle beyond the last H1 swing ${bullish ? 'high' : 'low'} at ${fmtPx(sw.price)} (a new ${word(want)} BOS).` : `A new confirmed ${word(want)} BOS on H1 (no H1 swing is available yet).`);
    invalidation.push(inv ? `A close ${bullish ? 'below' : 'above'} the last H4 swing ${bullish ? 'low' : 'high'} at ${fmtPx(inv.price)}, or a confirmed ${word(opp)} CHOCH on H4.` : `A confirmed ${word(opp)} CHOCH on H4.`);
  } else if (id === 'bull-reversal' || id === 'bear-reversal') {
    const htfOpp = [d1, h4].some(x => ok(x) && x.dir === opp);
    if (ch && htfOpp) (ch.dir === want ? sup : con).push(F(`Last confirmed H1 CHOCH: ${word(ch.dir)} at ${fmtPx(ch.level)} (${isoUtc((ch.t + TF_SEC.H1) * 1000)}).`, [tfRef(h1, 'CHOCH')], toneOf(ch.dir)));
    const sweeps = ok(h1) ? h1.sweeps.slice(-3) : [];
    const sw = sweeps.filter(s => (bullish ? s.side === 'SELL_SIDE' : s.side === 'BUY_SIDE')).pop();
    if (sw && htfOpp) sup.push(F(`${bullish ? 'Sell' : 'Buy'}-side liquidity swept on H1 at ${fmtPx(sw.level)} (${isoUtc((sw.t + TF_SEC.H1) * 1000)}).`, [tfRef(h1, 'sweep')]));
    if (!htfOpp) limitations.push(`No ${word(opp)} higher-timeframe structure is present, so a ${bullish ? 'bullish' : 'bearish'} reversal is not the framework that fits the current evidence.`);
    confirmation.push(`A confirmed ${word(want)} CHOCH on H4 (closed candle), followed by a ${word(want)} BOS on H1.`);
    const ext = ok(h1) ? swingOf(h1, bullish ? 'LOW' : 'HIGH') : undefined;
    invalidation.push(ext ? `A close ${bullish ? 'below' : 'above'} the H1 swing ${bullish ? 'low' : 'high'} at ${fmtPx(ext.price)} that formed the potential reversal point.` : 'No H1 reference swing is available; the reversal cannot be framed.');
  } else if (id === 'consolidation') {
    for (const a of [h4, h1]) {
      if (!ok(a)) continue;
      if (a.range.state === 'CONSOLIDATION') sup.push(F(`${a.tf}: ${a.range.evidence}`, [tfRef(a)]));
      else if (a.range.state === 'TRENDING' || a.range.state === 'RANGE_BREAKOUT') con.push(F(`${a.tf}: ${a.range.evidence || a.range.state.toLowerCase()}`, [tfRef(a)]));
    }
    const bw = input.tech.H1?.raw.bbWidthRatio;
    if (bw !== null && bw !== undefined) (bw <= 0.75 ? sup : con).push(F(`H1 Bollinger width is ×${bw.toFixed(2)} of its 100-bar median.`, [tfRef(h1, 'Bollinger 20/2')]));
    const rr = ok(h1) ? h1.range : null;
    confirmation.push(rr && rr.high !== null && rr.low !== null ? `Closed H1 candles staying inside ${fmtPx(rr.low)}–${fmtPx(rr.high)}.` : 'Closed candles staying inside a defined H1 range (no range is defined yet).');
    invalidation.push('A confirmed BOS out of the range on H1 or H4 (closed candle).');
  } else {
    for (const tf of ['H4', 'H1', 'M15'] as const) {
      const t = input.tech[tf];
      if (!t?.usable || t.raw.atrRatio === null) continue;
      (t.raw.atrRatio >= 1.3 ? sup : con).push(F(`${tf} ATR 14 is ×${t.raw.atrRatio.toFixed(2)} of its 100-bar median.`, [tfRef(an.tfs[tf], 'ATR 14')]));
    }
    confirmation.push('ATR on H1 and H4 staying at or above 1.3× its median, with wide-range closed candles.');
    invalidation.push('ATR returning towards its median on H1 and H4.');
  }
  /* technical conditions: momentum on the reference timeframes */
  for (const tf of ['H4', 'H1'] as const) {
    const t = input.tech[tf];
    if (!t?.usable) continue;
    if (t.raw.rsi !== null) tech.push(F(`${tf} RSI 14 = ${t.raw.rsi.toFixed(1)}; ${t.bull} bullish / ${t.bear} bearish of ${t.bull + t.bear + t.neutral} trend & momentum readings.`, [tfRef(an.tfs[tf], 'RSI 14')]));
  }
  /* economic developments: scheduled events only, never a predicted outcome */
  const ff = fundamentalFacts(input.fund, input.now);
  if (ff.nextHigh) eco.push(F(`Next high-relevance event: ${ff.nextHigh.title} (${ff.nextHigh.currency ?? ff.nextHigh.country}) at ${isoUtc(ff.nextHigh.at)}. Its outcome is unknown; releases can move ${input.inst.id} in either direction.`, [{ kind: 'calendar', label: ff.nextHigh.title, at: ff.nextHigh.at, source: ff.nextHigh.source }]));
  else eco.push(F(input.fund.calendarError ? 'Calendar unavailable: ' + input.fund.calendarError : 'No high-relevance scheduled event in the look-ahead window.', []));
  limitations.push('A scenario is a conditional framework, not a prediction, target or probability.');
  if (ctx.missing.length) limitations.push('Missing timeframes: ' + ctx.missing.join(', ') + '.');
  if (ff.high24) limitations.push(ff.high24 + ' high-relevance event(s) in the next 24 h can override technical structure.');
  const fit: Scenario['fit'] = ctx.insufficient ? 'CANNOT ASSESS' : !sup.length ? 'NOT SUPPORTED' : sup.length >= 3 && con.length <= 1 ? 'SUPPORTED' : sup.length > con.length ? 'PARTLY SUPPORTED' : con.length >= 2 * sup.length ? 'NOT SUPPORTED' : 'PARTLY SUPPORTED';
  return { id, label: SCENARIO_LABEL[id], fit, supporting: sup, conflicting: con, technical: tech, economic: eco, confirmation, invalidation, limitations };
}

interface Ctx { readonly missing: string[]; readonly insufficient: boolean }

export function buildBrief(input: ReasonInput): Brief {
  const an = input.analysis, o = an.overall;
  const { cls, why } = classify(input);
  const missing = (Object.keys(an.tfs) as Tf[]).filter(tf => !ok(an.tfs[tf]));
  const ctx: Ctx = { missing, insufficient: cls === 'INSUFFICIENT DATA' };
  const htf = groupDir(HTF, an), mid = groupDir(MID, an), ltf = groupDir(LTF, an);
  const h4 = an.tfs.H4, h1 = an.tfs.H1;
  const ff = fundamentalFacts(input.fund, input.now);
  const strength = o.bull !== null && o.bear !== null ? Math.max(o.bull, o.bear) : null;
  const sc = classifyStrength(strength);
  const priceRef: EvidenceRef = { kind: 'quote', label: 'Price stream', at: input.quote.at || null, source: input.quote.source };
  const allRefs = (Object.keys(an.tfs) as Tf[]).map(tf => tfRef(an.tfs[tf]));

  /* MARKET OBSERVATION */
  const observation: ReasonItem[] = [];
  observation.push(input.quote.price !== null
    ? F(`${input.inst.id} last price ${fmtPx(input.quote.price, input.inst.digits)} (${input.quote.state}, ${isoUtc(input.quote.at)}).`, [priceRef])
    : L(`No current price for ${input.inst.id} from the price stream; the analysis uses closed candles only.`, [priceRef]));
  for (const a of [an.tfs.D1, h4]) if (ok(a)) observation.push(F(`${a.tf} trend ${a.trend.toLowerCase()}, ${word(a.dir)} evidence ${a.strength}% (${a.strengthClass?.toLowerCase()}), coverage ${a.coverage}%.`, [tfRef(a)], toneOf(a.dir)));
  observation.push(F('Engine output: ' + an.output.classification.toLowerCase() + '.', allRefs));

  /* TECHNICAL EVIDENCE */
  const technical: ReasonItem[] = [];
  for (const tf of ['D1', 'H4', 'H1', 'M15'] as const) {
    const t = input.tech[tf];
    if (!t) continue;
    if (!t.usable) { technical.push(L(`${tf}: ${t.reason}`, [tfRef(an.tfs[tf])])); continue; }
    const r = t.raw;
    technical.push(F(`${tf}: ${t.bull} bullish, ${t.bear} bearish, ${t.neutral} neutral trend/momentum readings; RSI ${r.rsi?.toFixed(1) ?? 'N/A'}, MACD histogram ${r.macdHist === null ? 'N/A' : r.macdHist > 0 ? 'positive' : r.macdHist < 0 ? 'negative' : 'flat'}, close ${r.close !== null && r.ema200 !== null ? (r.close > r.ema200 ? 'above' : 'below') + ' EMA 200' : 'vs EMA 200 N/A'}.`, [tfRef(an.tfs[tf], 'indicators')], t.bull > t.bear ? 'bull' : t.bear > t.bull ? 'bear' : 'neutral'));
  }
  if (ok(h4)) { const e = lastConfirmed(h4); if (e) technical.push(F(`Last confirmed H4 ${e.type}: ${word(e.dir)} at ${fmtPx(e.level)} (${isoUtc((e.t + TF_SEC.H4) * 1000)}).`, [tfRef(h4, e.type)], toneOf(e.dir))); }

  /* FUNDAMENTAL EVIDENCE */
  const fundamental: ReasonItem[] = [];
  if (input.fund.calendarError) fundamental.push(L('Economic calendar unavailable: ' + input.fund.calendarError));
  if (input.fund.feedError) fundamental.push(L('Headline feed unavailable: ' + input.fund.feedError));
  if (ff.nextHigh) fundamental.push(F(`Next high-relevance release: ${ff.nextHigh.title} (${ff.nextHigh.currency ?? ''}) at ${isoUtc(ff.nextHigh.at)}${ff.nextHigh.forecast ? ', forecast ' + ff.nextHigh.forecast : ''}${ff.nextHigh.previous ? ', previous ' + ff.nextHigh.previous : ''}.`, [{ kind: 'calendar', label: ff.nextHigh.title, at: ff.nextHigh.at, source: ff.nextHigh.source }]));
  if (!input.fund.calendarError) fundamental.push(F(`${ff.high24} high-relevance event(s) for ${input.inst.currencies.join('/') || input.inst.id} in the next 24 h; ${ff.released} recent release(s) with an actual value.`, [{ kind: 'calendar', label: 'Economic calendar', at: input.fund.calendarAt, source: 'News & Economic Intelligence' }]));
  if (!input.fund.feedError) fundamental.push(F(`Related headlines: ${ff.confirmed} confirmed news, ${ff.opinion} opinion / analysis, ${ff.unverified} unverified. Headline counts are not a sentiment measure.`, [{ kind: 'news', label: 'Headline feed', at: input.fund.feedAt, source: 'News & Economic Intelligence' }]));
  for (const h of input.fund.headlines.filter(x => x.kind === 'CONFIRMED NEWS').slice(0, 2)) fundamental.push(F(`${h.publisher}: “${h.title}”`, [{ kind: 'news', label: h.publisher, at: h.at, source: h.publisher }]));

  /* MULTI-TIMEFRAME AGREEMENT */
  const agreement: ReasonItem[] = [F(`Aligned with the dominant side: ${o.aligned}; opposed: ${o.opposed}. Counts — bullish ${o.counts.bullish}, bearish ${o.counts.bearish}, neutral ${o.counts.neutral}, conflicting ${o.counts.conflicting}, insufficient ${o.counts.insufficient}.`, allRefs)];
  agreement.push(I(`Higher timeframes (D1/H4) ${word(htf.dir)}; intermediate (H3/H1) ${word(mid.dir)}; lower timeframes (M15/M5/M1) ${word(ltf.dir)}. Lower-timeframe moves do not override higher-timeframe structure.`, allRefs));

  /* CONFLICTING EVIDENCE */
  const dom = o.bull !== null && o.bear !== null ? (o.bull > o.bear ? 'BULLISH' : o.bear > o.bull ? 'BEARISH' : null) : null;
  const conflicting: ReasonItem[] = [];
  if (o.htfConflict) conflicting.push(F(o.htfConflict, [tfRef(an.tfs.D1), tfRef(h4)], 'warn'));
  if (dom) for (const tf of Object.keys(an.tfs) as Tf[]) { const a = an.tfs[tf]; if (ok(a) && a.dir !== dom && (a.dir === 'BULLISH' || a.dir === 'BEARISH')) conflicting.push(F(`${tf} reads ${word(a.dir)} (${a.strength}%) against the ${word(dom)} majority.`, [tfRef(a)], toneOf(a.dir))); }
  for (const tf of ['H4', 'H1'] as const) { const t = input.tech[tf]; if (t?.usable && dom && ((dom === 'BULLISH' && t.bear > t.bull) || (dom === 'BEARISH' && t.bull > t.bear))) conflicting.push(F(`${tf} indicators lean ${dom === 'BULLISH' ? 'bearish' : 'bullish'} (${t.bull} bull / ${t.bear} bear).`, [tfRef(an.tfs[tf], 'indicators')])); }
  if (!conflicting.length) conflicting.push(F('No timeframe or indicator group opposes the dominant evidence.', allRefs));

  /* MARKET UNCERTAINTY */
  const uncertainty: ReasonItem[] = [];
  for (const tf of missing) { const a = an.tfs[tf]; uncertainty.push(L(`${tf} unavailable: ${a.reason ?? a.status}`, [tfRef(a)])); }
  if (o.quality !== 'GOOD') uncertainty.push(L(`Data quality ${o.quality.toLowerCase()}: ${o.qualityWhy}`));
  if (ff.high24) uncertainty.push(L(`${ff.high24} high-relevance scheduled event(s) within 24 h.`, ff.nextHigh ? [{ kind: 'calendar', label: ff.nextHigh.title, at: ff.nextHigh.at, source: ff.nextHigh.source }] : []));
  if (an.sample) uncertainty.push(L('SAMPLE data — not market data.'));
  if (input.quote.state !== 'LIVE') uncertainty.push(L(`Price stream state: ${input.quote.state}.`, [priceRef]));
  uncertainty.push(L('Sentiment positioning data is not connected; sentiment is limited to measured engine breadth.'));

  /* FINAL */
  const final: ReasonItem[] = [];
  final.push(I(`${input.inst.id}: ${cls}. ` + (strength !== null ? `Dominant evidence ${strength}% (${sc?.toLowerCase()}) at ${o.coverage}% coverage. ` : '') + (o.htfConflict ? 'Higher timeframes disagree, so no direction is assumed. ' : '') + `Confirmation state: ${o.confirmation.toLowerCase()}.`, allRefs, toneOf(dom ?? 'NEUTRAL')));
  final.push(H('This summary describes the evidence at the analysis time; it is not a forecast or an instruction.', []));

  const questions = [
    { q: 'What is the current market condition?', a: [why[0] ?? F(cls, allRefs)] },
    { q: 'What is the higher-timeframe trend?', a: htf.read.length ? htf.read.map(a => F(`${a.tf}: ${a.trend.toLowerCase()}, ${word(a.dir)} ${a.strength}%.`, [tfRef(a)], toneOf(a.dir))) : [L('No usable D1 or H4 data.')] },
    { q: 'What is the lower-timeframe trend?', a: ltf.read.length ? ltf.read.map(a => F(`${a.tf}: ${a.trend.toLowerCase()}, ${word(a.dir)} ${a.strength}%.`, [tfRef(a)], toneOf(a.dir))) : [L('No usable M15, M5 or M1 data.')] },
    { q: 'Are the timeframes aligned?', a: agreement },
    { q: 'Is the market trending or ranging?', a: [ok(h4) ? F(`H4: ${h4.range.state.toLowerCase().replace('_', ' ')} — ${h4.range.evidence}`, [tfRef(h4)]) : L('H4 unavailable.'), ok(h1) ? F(`H1: ${h1.range.state.toLowerCase().replace('_', ' ')} — ${h1.range.evidence}`, [tfRef(h1)]) : L('H1 unavailable.')] },
    { q: 'Where is liquidity?', a: [F(o.liquidity || 'No liquidity reading.', allRefs)] },
    { q: 'Has structure broken (BOS / CHOCH)?', a: (['H4', 'H1', 'M15'] as const).map(tf => { const a = an.tfs[tf]; const e = ok(a) ? lastConfirmed(a) : undefined; return ok(a) ? (e ? F(`${tf}: last confirmed ${e.type} ${word(e.dir)} at ${fmtPx(e.level)}.`, [tfRef(a, e.type)], toneOf(e.dir)) : F(`${tf}: no confirmed break on the analysed candles.`, [tfRef(a)])) : L(`${tf} unavailable.`); }) },
    { q: 'What do the indicators show?', a: technical.filter(x => x.kind !== 'LIMITATION').slice(0, 4) },
    { q: 'What do fundamentals indicate?', a: fundamental.length ? fundamental.slice(0, 3) : [L('No fundamental data loaded.')] },
    { q: 'Which evidence conflicts?', a: conflicting },
    { q: 'What data is missing?', a: uncertainty.filter(x => x.kind === 'LIMITATION').slice(0, 5) },
    { q: 'What would invalidate the current assessment?', a: [] as ReasonItem[] }
  ];
  const scenarios = (['bull-continuation', 'bear-continuation', 'bull-reversal', 'bear-reversal', 'consolidation', 'high-volatility'] as const).map(id => scenario(id, input, ctx));
  const invalidation: string[] = [];
  if (dom === 'BULLISH') invalidation.push(...(scenarios.find(s => s.id === 'bull-continuation')?.invalidation ?? []));
  else if (dom === 'BEARISH') invalidation.push(...(scenarios.find(s => s.id === 'bear-continuation')?.invalidation ?? []));
  else invalidation.push('No dominant direction: a confirmed BOS on H4 in either direction would change the assessment.');
  const lastQ = questions[questions.length - 1];
  if (lastQ) lastQ.a = invalidation.map(t => H(t, [tfRef(h4)]));

  const summary: SummaryRow[] = [
    { k: 'Market condition', v: cls, tone: toneOf(dom ?? 'NEUTRAL') },
    { k: 'Dominant evidence', v: dom ? `${word(dom)} ${strength}%` : 'None dominant', tone: toneOf(dom ?? 'NEUTRAL') },
    { k: 'Trend strength', v: strength !== null ? `${strength}% · ${sc}` : 'N/A' },
    { k: 'Market structure', v: o.structure || 'N/A' },
    { k: 'Momentum', v: input.tech.H1?.usable && input.tech.H1.raw.rsi !== null ? `H1 RSI ${input.tech.H1.raw.rsi.toFixed(1)} · H4 RSI ${input.tech.H4?.raw.rsi?.toFixed(1) ?? 'N/A'}` : 'N/A' },
    { k: 'Volatility', v: (['H4', 'H1'] as const).map(tf => tf + ' ' + (input.tech[tf]?.raw.atrRatio != null ? '×' + (input.tech[tf]?.raw.atrRatio as number).toFixed(2) : 'N/A')).join(' · ') + ' of median ATR' },
    { k: 'Liquidity', v: o.liquidity || 'N/A' },
    { k: 'Fundamental influence', v: input.fund.calendarError ? 'Calendar unavailable' : `${ff.high24} high-relevance event(s) in 24 h` },
    { k: 'Sentiment (measured)', v: input.breadth && input.breadth.n ? `${input.inst.cls} H4 breadth: ${input.breadth.bull}% bull / ${input.breadth.bear}% bear (${input.breadth.n}/${input.breadth.of})` : 'UNAVAILABLE — breadth not measured yet' },
    { k: 'Timeframe alignment', v: `${o.aligned} aligned · ${o.opposed} opposed` },
    { k: 'Data confidence', v: `${o.quality} · coverage ${o.coverage}%`, tone: o.quality === 'GOOD' ? 'neutral' : 'warn' },
    { k: 'Limitations', v: missing.length ? 'Missing: ' + missing.join(', ') : 'None reported by the engines', tone: missing.length ? 'warn' : 'neutral' }
  ];
  const body = {
    schema: 'intel-brief-v1' as const, engineVersion: INTEL_ENGINE_VERSION, strategyEngineVersion: an.engineVersion, strategyConfigVersion: an.configVersion,
    instrument: input.inst.id, symbol: an.symbol, at: input.now, session: input.session, classification: cls, classificationWhy: why, summary,
    sections: { observation, technical, fundamental, agreement, conflicting, uncertainty, final }, questions, invalidation, scenarios,
    dataSources: [...allRefs, priceRef, { kind: 'calendar' as const, label: 'Economic calendar', at: input.fund.calendarAt, source: 'News & Economic Intelligence' }, { kind: 'news' as const, label: 'Headline feed', at: input.fund.feedAt, source: 'News & Economic Intelligence' }],
    coverage: o.coverage, strength, dir: dom ?? 'NONE'
  };
  return { ...body, hash: hashOf({ a: an.hash, c: cls, s: strength, f: input.fund.events.map(e => e.id), q: input.quote.price }) };
}
