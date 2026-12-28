/*
 * Pro Scalper signal engine (deterministic, documented in METHOD).
 *
 *   BUY / SELL        every gate passed, confidence ≥ threshold
 *   WAIT              evidence is conflicting, weak, stale or a filter blocks
 *   INSUFFICIENT DATA a required timeframe / too little evidence is available
 *
 * WAIT is a valid result: nothing here manufactures a signal to fill the
 * dashboard. A BUY / SELL needs agreement of several independent factors
 * across at least two timeframes — never a single indicator flip — and the
 * 1M chart never represents or overrides the higher-timeframe bias.
 * Confidence is an evidence-agreement score (0–100), NOT a probability.
 * Analysis only: no function here can place, modify or close an order.
 */
import type { MsThresholds } from '../marketstate/config.ts';
import type { LiqLevel, MaStrategy, TfAnalysis } from '../marketstate/analysis.ts';
import type { QuoteRead } from '../marketstate/context.ts';
import type { DataStatus, Dir, MsSeries, MsTf } from '../marketstate/types.ts';
import { MS_TF } from '../marketstate/types.ts';
import { contractOf } from '../paper/math.ts';
import type { Candle } from '../strategy/types.ts';
import { FACTORS, FACTOR_LABEL, HTFS, PS_ENGINE, TF_LABEL, TF_ROLE, type FactorId, type HtfId, type PsSettings, type SignalTf } from './config.ts';
import { lastOf, type Pack } from './indicators.ts';

import { ema200Of, macdOf, psarOf, type Ema200Read, type MacdRead, type PsarRead } from './panels.ts';

export type Direction = 'BUY' | 'SELL' | 'WAIT' | 'INSUFFICIENT DATA';
export type Band = 'Very Strong' | 'Strong' | 'Moderate' | 'Weak' | 'Insufficient Agreement';
export function bandOf(c: number | null): Band | null {
  if (c === null) return null;
  return c >= 85 ? 'Very Strong' : c >= 70 ? 'Strong' : c >= 55 ? 'Moderate' : c >= 40 ? 'Weak' : 'Insufficient Agreement';
}

const clamp = (v: number, lo = -1, hi = 1) => Math.max(lo, Math.min(hi, v));
const sgn = (v: number) => (v > 0 ? 1 : v < 0 ? -1 : 0);
const dirVal = (d: Dir | string): number => (d === 'BULLISH' ? 1 : d === 'BEARISH' ? -1 : 0);
const fx = (v: number | null, d: number) => (v === null || !Number.isFinite(v) ? 'N/A' : v.toFixed(Math.max(0, Math.min(8, d))));

/* ---------------- timeframe matrix ---------------- */
export type Quality = 'GOOD' | 'DEGRADED' | 'INSUFFICIENT';
export interface TfRow {
  readonly tf: MsTf;
  readonly label: string;
  readonly role: string;
  readonly status: DataStatus;
  readonly statusWhy: string;
  readonly usable: boolean;
  readonly dir: Dir | null;
  readonly trend: string;
  readonly strength: number | null;
  readonly emaAlign: string;
  readonly maStrategy?: MaStrategy | undefined;
  readonly rsi: number | null;
  readonly macd: string;
  readonly psar: PsarRead;
  readonly atr: number | null;
  readonly atrPct: number | null;
  readonly structure: string;
  readonly liquidity: string;
  readonly momentum: string;
  readonly volatility: string;
  readonly quality: Quality;
  readonly qualityWhy: string;
  readonly closed: number;
  readonly lastT: number | null;
  readonly source: string | null;
}

export interface EngineInput {
  readonly symbol: string;
  readonly digits: number;
  readonly settings: PsSettings;
  readonly th: MsThresholds;
  readonly series: Readonly<Record<MsTf, MsSeries>>;
  readonly analyses: Readonly<Record<MsTf, TfAnalysis>>;
  readonly packs: Readonly<Record<MsTf, Pack>>;
  readonly status: Readonly<Record<MsTf, { readonly status: DataStatus; readonly why: string }>>;
  readonly quote: QuoteRead;
  /** Verified two-sided spread (ask − bid) of a fresh quote, or null. */
  readonly spread: number | null;
  /** Session / previous-day liquidity levels (Market State context). */
  readonly context: readonly LiqLevel[];
  readonly nowMs: number;
}

function qualityOf(s: MsSeries, a: TfAnalysis, emaPeriod: number): { q: Quality; why: string } {
  if (!a.ok) return { q: 'INSUFFICIENT', why: s.reason ?? 'No usable candles.' };
  const issues: string[] = [];
  if (s.status === 'STALE') issues.push('newest closed candle is old');
  if (s.refreshFailed) issues.push('latest refresh failed (cached candles)');
  if (s.rejected) issues.push(`${s.rejected} invalid provider rows dropped`);
  if (s.closed.length < emaPeriod) issues.push(`${s.closed.length} closed candles — EMA ${emaPeriod} unavailable`);
  if (s.derived && s.derived.dropped) issues.push(`${s.derived.dropped} incomplete 2H buckets dropped`);
  return issues.length ? { q: 'DEGRADED', why: issues.join('; ') + '.' } : { q: 'GOOD', why: `${s.closed.length} closed candles, current, validated.` };
}

export function tfRowOf(tf: MsTf, inp: EngineInput): TfRow {
  const s = inp.series[tf], a = inp.analyses[tf], p = inp.packs[tf], st = inp.status[tf];
  const ps = psarOf(p, s.closed, inp.settings.psar);
  const q = qualityOf(s, a, inp.settings.ema200.period);
  const line = lastOf(p.lines.macd), sig = lastOf(p.lines.macdSignal), hist = lastOf(p.lines.macdHist);
  const macd = line === null || sig === null || hist === null ? 'N/A' : `${line > sig ? 'Above signal' : 'Below signal'} · ${line >= 0 ? '>0' : '<0'} · hist ${hist >= 0 ? '+' : '−'}`;
  const ev = a.structure.latest;
  const liqUp = a.liquidity.filter(l => l.side === 'BUY-SIDE' && l.status === 'UNTESTED' && !l.kind.includes('FVG') && !l.kind.includes('OB')).slice(-1)[0];
  const liqDn = a.liquidity.filter(l => l.side === 'SELL-SIDE' && l.status === 'UNTESTED' && !l.kind.includes('FVG') && !l.kind.includes('OB')).slice(-1)[0];
  const swept = a.smc?.sweeps.slice(-1)[0];
  return {
    tf, label: TF_LABEL[tf], role: TF_ROLE[tf], status: st.status, statusWhy: st.why, usable: a.ok,
    dir: a.ok ? a.trend.dir : null, trend: a.ok ? a.trend.word : 'UNKNOWN', strength: a.ok ? a.trend.strength : null, emaAlign: a.ok ? a.trend.emaAlign : 'N/A', maStrategy: a.maStrategy,
    rsi: lastOf(p.lines.rsi), macd, psar: ps, atr: lastOf(p.lines.atr), atrPct: a.volatility.atrPct,
    structure: a.ok ? `${a.structure.word}${ev ? ` · ${ev.type} ${ev.dir === 'BULLISH' ? '↑' : '↓'}` : ''}` : 'N/A',
    liquidity: a.ok ? `${liqUp ? 'Above ' + fx(liqUp.price, inp.digits) : 'Above —'} / ${liqDn ? 'below ' + fx(liqDn.price, inp.digits) : 'below —'}${swept ? ` · last sweep ${swept.side === 'BUY_SIDE' ? 'buy-side' : 'sell-side'}` : ''}` : 'N/A',
    momentum: a.ok ? `${a.momentum.pressure.side}${a.momentum.pressure.buyers !== null ? ` ${a.momentum.pressure.buyers}/${a.momentum.pressure.sellers}` : ''} · ${a.trend.momentum}` : 'N/A',
    volatility: a.ok ? `${a.volatility.cls} · ${a.volatility.trend}` : 'N/A',
    quality: q.q, qualityWhy: q.why, closed: s.closed.length, lastT: a.lastT, source: s.source
  };
}

/* ---------------- factors and confidence ---------------- */
export interface Factor {
  readonly id: FactorId;
  readonly label: string;
  readonly weight: number;
  readonly available: boolean;
  /** −1 … +1 (bearish … bullish); for volatility a 0 … 1 quality. */
  readonly value: number | null;
  readonly tfs: readonly MsTf[];
  readonly evidence: readonly string[];
  /** Signed points toward the confidence (after the lean is known). */
  readonly points: number;
  /** Share of the confidence score (points ÷ available weight × 100). */
  readonly share: number;
  readonly stance: 'AGREES' | 'CONFLICTS' | 'NEUTRAL' | 'QUALITY' | 'UNAVAILABLE';
}

export interface Gate { readonly id: string; readonly label: string; readonly pass: boolean | null; readonly detail: string; readonly critical: boolean }

export interface SignalRead {
  readonly engine: string;
  readonly symbol: string;
  readonly tf: SignalTf;
  readonly direction: Direction;
  /** The side the weighted evidence leans to (also when the result is WAIT). */
  readonly lean: 'BUY' | 'SELL' | null;
  readonly confidence: number | null;
  readonly band: Band | null;
  readonly quality: Quality;
  readonly coverage: number;
  readonly factors: readonly Factor[];
  readonly gates: readonly Gate[];
  readonly conflicts: readonly string[];
  readonly warnings: readonly string[];
  readonly why: readonly string[];
  readonly headline: string;
  readonly trend: string;
  readonly momentum: string;
  readonly volatility: string;
  readonly htfAlignment: string;
  readonly ema200: Ema200Read;
  readonly macd: MacdRead;
  readonly psar: PsarRead;
  /** Open time (UTC s) of the newest closed signal-timeframe candle used. */
  readonly candleT: number | null;
  readonly close: number | null;
  /** After this time (UTC s) the reading is stale unless recomputed from newer candles. */
  readonly validUntil: number | null;
  readonly computedAt: number;
}

function factorList(inp: EngineInput, S: SignalTf): { raw: { id: FactorId; value: number | null; tfs: MsTf[]; evidence: string[] }[]; ema200: Ema200Read; macd: MacdRead; psar: PsarRead } {
  const cfg = inp.settings, a = inp.analyses[S], p = inp.packs[S], s = inp.series[S], L = p.lines, dg = inp.digits;
  const out: { id: FactorId; value: number | null; tfs: MsTf[]; evidence: string[] }[] = [];
  /* 1. higher-timeframe trend: trend direction of the enabled higher timeframes, weighted 1D 25 / 4H 20 / 1H 15 */
  { const ev: string[] = []; let sw = 0, sv = 0; const tfs: MsTf[] = [];
    for (const h of HTFS) {
      if (!cfg.tfRules.htf[h]) continue;
      const ha = inp.analyses[h];
      if (!ha.ok) { ev.push(`${TF_LABEL[h]} unavailable (${inp.series[h].reason ?? 'no data'})`); continue; }
      const w = MS_TF[h].weight; sw += w; sv += w * dirVal(ha.trend.dir); tfs.push(h);
      ev.push(`${TF_LABEL[h]} ${ha.trend.word}${ha.trend.strength !== null ? ` (strength ${ha.trend.strength})` : ''}`);
    }
    out.push({ id: 'htf', value: sw > 0 ? sv / sw : null, tfs, evidence: ev }); }
  /* 2. EMA alignment on the signal timeframe: stack order of EMA 9/20/50/100/200 and the EMA 200 filter class */
  const e2 = ema200Of(p, cfg.ema200);
  { const named: [string, number | null][] = [['9', lastOf(L.ema9)], ['20', lastOf(L.ema20)], ['50', lastOf(L.ema50)], ['100', lastOf(L.ema100)], [String(cfg.ema200.period), lastOf(L.ema200)]];
    const have = named.filter((x): x is [string, number] => x[1] !== null);
    const parts: number[] = [], ev: string[] = [];
    if (have.length >= 3) {
      let up = 0, dn = 0;
      for (let i = 1; i < have.length; i++) { const x = (have[i - 1] as [string, number])[1], y = (have[i] as [string, number])[1]; if (x > y) up++; else if (x < y) dn++; }
      const pairs = have.length - 1; parts.push((up - dn) / pairs);
      ev.push(`EMA ${have.map(x => x[0]).join('/')} — ${up} of ${pairs} pairs bullish, ${dn} bearish`);
    }
    if (e2.cls !== 'INSUFFICIENT DATA') { parts.push(e2.cls === 'ABOVE' ? 1 : e2.cls === 'BELOW' ? -1 : 0); ev.push(`price ${e2.cls} EMA ${cfg.ema200.period} (${fx(e2.distanceAtr, 2)} ATR)`); }
    else ev.push(`EMA ${cfg.ema200.period} unavailable`);
    out.push({ id: 'ema', value: parts.length ? parts.reduce((x, y) => x + y, 0) / parts.length : null, tfs: [S], evidence: ev }); }
  /* 3. structure: swing bias of the signal and setup (15M) timeframes and the latest confirmed BOS / CHOCH on the signal timeframe */
  { const parts: number[] = [], ev: string[] = [], tfs: MsTf[] = [];
    if (a.ok && a.smc) { parts.push(dirVal(a.structure.bias)); tfs.push(S); ev.push(`${TF_LABEL[S]} swings ${a.structure.word} (${a.structure.bias.toLowerCase()})`);
      const last = a.structure.latest, recentFrom = s.closed.length > 30 ? (s.closed[s.closed.length - 30] as Candle).t : 0;
      if (last && last.t >= recentFrom) { parts.push(dirVal(last.dir)); ev.push(`${TF_LABEL[S]} confirmed ${last.type} ${last.dir.toLowerCase()} at ${fx(last.level, dg)}`); } }
    if (S !== 'M15') { const m = inp.analyses.M15; if (m.ok && m.smc) { parts.push(dirVal(m.structure.bias)); tfs.push('M15'); ev.push(`15M swings ${m.structure.word} (${m.structure.bias.toLowerCase()})`); } }
    out.push({ id: 'structure', value: parts.length ? parts.reduce((x, y) => x + y, 0) / parts.length : null, tfs, evidence: ev }); }
  /* 4. MACD on the signal timeframe */
  const md = macdOf(p, s.closed, a.smc?.swings ?? []);
  { if (md.line === null || md.signal === null || md.hist === null || md.prevHist === null) out.push({ id: 'macd', value: null, tfs: [S], evidence: ['MACD unavailable'] });
    else {
      const acc = md.state.startsWith('ACCELERATING');
      const v = (sgn(md.line - md.signal) + sgn(md.line) + sgn(md.hist) * (acc ? 1 : 0.5)) / 3;
      out.push({ id: 'macd', value: v, tfs: [S], evidence: [`line ${md.line > md.signal ? 'above' : 'below'} signal, ${md.zone.toLowerCase()}, ${md.state.toLowerCase()}${md.signalCross ? `; last ${md.signalCross.dir.toLowerCase()} cross ${md.signalCross.barsAgo} candles ago` : ''}`] });
    } }
  /* 5. RSI on the signal timeframe */
  { const r = lastOf(L.rsi), R = cfg.rsi;
    const v = r === null ? null : r >= R.overbought ? 0.5 : r >= R.bull ? 1 : r <= R.oversold ? -0.5 : r <= R.bear ? -1 : 0;
    out.push({ id: 'rsi', value: v, tfs: [S], evidence: [r === null ? 'RSI unavailable' : `RSI ${r.toFixed(1)}${r >= R.overbought ? ' — overbought (half weight: exhaustion risk)' : r <= R.oversold ? ' — oversold (half weight: exhaustion risk)' : r >= R.bull ? ` ≥ ${R.bull}` : r <= R.bear ? ` ≤ ${R.bear}` : ` neutral (${R.bear}–${R.bull})`}`] }); }
  /* 6. Parabolic SAR on the signal timeframe */
  const ps = psarOf(p, s.closed, cfg.psar);
  { if (ps.state === 'N/A') out.push({ id: 'psar', value: null, tfs: [S], evidence: ['PSAR unavailable'] });
    else { let v = ps.state === 'BULLISH' ? 1 : -1; if (!ps.confirmed) v *= 0.5; if (ps.whipsaw) v *= 0.5;
      out.push({ id: 'psar', value: v, tfs: [S], evidence: [`SAR ${ps.relation.toLowerCase()}${ps.flipAgo !== null ? `, flipped ${ps.flipAgo} candles ago` : ''}${!ps.confirmed ? ' (unconfirmed: half weight)' : ''}${ps.whipsaw ? ' (whipsaw: half weight)' : ''}`] }); } }
  /* 7. liquidity / price action on the signal timeframe: newest candle body, recent sweep, range breakout */
  { const parts: number[] = [], ev: string[] = [], c = s.closed, last = c[c.length - 1];
    if (last && last.h > last.l) { const body = (last.c - last.o) / (last.h - last.l); parts.push(Math.abs(body) >= 0.3 ? sgn(body) : 0); ev.push(`newest closed candle body ${(body * 100).toFixed(0)}% of its range`); }
    const recentFrom = c.length > 10 ? (c[c.length - 10] as Candle).t : 0;
    const sw = a.smc?.sweeps.filter(x => x.t >= recentFrom).slice(-1)[0];
    if (sw) { parts.push(sw.side === 'SELL_SIDE' ? 1 : -1); ev.push(`${sw.side === 'SELL_SIDE' ? 'sell-side' : 'buy-side'} liquidity swept at ${fx(sw.level, dg)} within 10 candles`); }
    const rg = a.smc?.range;
    if (rg && rg.state === 'RANGE_BREAKOUT' && last && rg.high !== null && rg.low !== null) { const v = last.c > rg.high ? 1 : last.c < rg.low ? -1 : 0; if (v) { parts.push(v); ev.push(`confirmed range breakout ${v > 0 ? 'above' : 'below'} ${fx(v > 0 ? rg.high : rg.low, dg)}`); } }
    out.push({ id: 'liquidity', value: parts.length ? parts.reduce((x, y) => x + y, 0) / parts.length : null, tfs: [S], evidence: ev }); }
  /* 8. volatility conditions (quality, not direction) */
  { const v = a.volatility;
    const q = !a.ok || v.cls === 'UNKNOWN' ? null : v.trend === 'ABNORMAL' || v.cls === 'EXTREME' || v.cls === 'VERY LOW' ? 0 : v.cls === 'LOW' || v.trend === 'COMPRESSING' ? 0.5 : 1;
    out.push({ id: 'volatility', value: q, tfs: [S], evidence: [a.ok ? `${TF_LABEL[S]} volatility ${v.cls} / ${v.trend}${v.atrPctile !== null ? ` (ATR percentile ${v.atrPctile})` : ''}` : 'volatility unavailable'] }); }
  return { raw: out, ema200: e2, macd: md, psar: ps };
}

/**
 * Confidence (documented): with the lean s = sign(Σ wᵢvᵢ over directional factors),
 *   points = Σ wᵢ·max(0, s·vᵢ) − penalty × Σ wᵢ·max(0, −s·vᵢ) + w_vol·q
 *   confidence = round(100 × clamp(points ÷ Σ w_available, 0, 1))
 * Unavailable factors are left out of Σ w_available (normalised over the
 * available weights); coverage = Σ w_available ÷ Σ w_configured.
 */
export function scoreOf(raw: { id: FactorId; value: number | null; tfs: MsTf[]; evidence: string[] }[], weights: Readonly<Record<FactorId, number>>, penalty: number): { factors: Factor[]; lean: 'BUY' | 'SELL' | null; confidence: number | null; coverage: number; net: number | null } {
  const totalW = FACTORS.reduce((a, f) => a + weights[f], 0);
  const avail = raw.filter(r => r.value !== null && weights[r.id] > 0);
  const W = avail.reduce((a, r) => a + weights[r.id], 0);
  const dirs = avail.filter(r => r.id !== 'volatility');
  const dW = dirs.reduce((a, r) => a + weights[r.id], 0);
  const net = dW > 0 ? dirs.reduce((a, r) => a + weights[r.id] * (r.value as number), 0) / dW : null;
  const s = net === null ? 0 : sgn(Math.round(net * 1e9) / 1e9);
  let pts = 0;
  const factors: Factor[] = raw.map(r => {
    const w = weights[r.id];
    const available = r.value !== null && w > 0;
    let points = 0, stance: Factor['stance'] = 'UNAVAILABLE';
    if (available) {
      const v = r.value as number;
      if (r.id === 'volatility') { points = s ? w * v : 0; stance = 'QUALITY'; }
      else if (!s || v === 0) { points = 0; stance = 'NEUTRAL'; }
      else if (s * v > 0) { points = w * Math.abs(v); stance = 'AGREES'; }
      else { points = -penalty * w * Math.abs(v); stance = 'CONFLICTS'; }
    }
    pts += points;
    return { id: r.id, label: FACTOR_LABEL[r.id], weight: w, available, value: r.value, tfs: r.tfs, evidence: r.evidence, points: Math.round(points * 100) / 100, share: W > 0 ? Math.round((points / W) * 1000) / 10 : 0, stance };
  });
  const confidence = W > 0 && s ? Math.round(100 * clamp(pts / W, 0, 1)) : null;
  return { factors, lean: s > 0 ? 'BUY' : s < 0 ? 'SELL' : null, confidence, coverage: totalW > 0 ? W / totalW : 0, net };
}

/** Evaluate the signal for the configured signal timeframe. Pure: the same inputs always give the same result. */
export function evaluate(inp: EngineInput): SignalRead {
  const cfg = inp.settings, S = cfg.signalTf, sS = inp.series[S], aS = inp.analyses[S], dg = inp.digits;
  const { raw, ema200, macd, psar } = factorList(inp, S);
  const sc = scoreOf(raw, cfg.confidence.weights, cfg.confidence.penalty);
  const gates: Gate[] = [];
  const conflicts: string[] = [], warnings: string[] = [];
  const g = (id: string, label: string, pass: boolean | null, detail: string, critical = false) => gates.push({ id, label, pass, detail, critical });
  const nowSec = Math.floor(inp.nowMs / 1000);
  const close = sS.closed.length ? (sS.closed[sS.closed.length - 1] as Candle).c : null;
  const candleT = aS.lastT;
  const validUntil = sS.lastCloseEnd !== null ? sS.lastCloseEnd + MS_TF[S].sec + 30 : null;

  /* data gates */
  const sOk = sS.status === 'OK' && aS.ok;
  g('data', `${TF_LABEL[S]} candles`, sS.status === 'STALE' ? false : sOk, sOk ? `${sS.closed.length} closed ${TF_LABEL[S]} candles, newest ended ${sS.lastCloseEnd ? new Date(sS.lastCloseEnd * 1000).toISOString().slice(11, 16) + ' UTC' : 'N/A'}.` : sS.reason ?? `${TF_LABEL[S]} candles unavailable.`, sS.status !== 'STALE');
  const missingHtf = HTFS.filter(h => cfg.tfRules.htf[h] && !inp.analyses[h].ok);
  g('htfdata', 'Confirming timeframes', missingHtf.length ? false : true, missingHtf.length ? `Required ${missingHtf.map(h => TF_LABEL[h]).join(', ')} unavailable: ${missingHtf.map(h => inp.series[h].reason ?? 'no data').join('; ')}` : `${HTFS.filter(h => cfg.tfRules.htf[h]).map(h => TF_LABEL[h]).join(', ')} available.`, true);
  const covOk = sc.coverage >= cfg.confidence.minCoverage;
  g('coverage', 'Evidence coverage', covOk, `${Math.round(sc.coverage * 100)}% of the configured factor weight could be evaluated (minimum ${Math.round(cfg.confidence.minCoverage * 100)}%).`, true);
  if (validUntil !== null && nowSec > validUntil) g('fresh', 'Signal freshness', false, `No newer ${TF_LABEL[S]} candle since ${new Date((sS.lastCloseEnd as number) * 1000).toISOString().slice(11, 16)} UTC — the previous reading has expired.`);
  const q = inp.quote;
  if (cfg.freshness.blockStaleQuote) g('quote', 'Price stream', q.state === 'LIVE' || q.state === 'DELAYED', q.state === 'UNAVAILABLE' ? 'No price from the app’s price stream.' : `Price stream ${q.state} (last tick ${Math.round((inp.nowMs - q.at) / 1000)} s ago).`);
  else warnings.push(`Price stream ${q.state}; the freshness filter is off in Settings.`);

  const lean = sc.lean, s = lean === 'BUY' ? 1 : lean === 'SELL' ? -1 : 0;
  /* agreement */
  const conf = sc.confidence;
  g('confidence', 'Confidence threshold', conf === null ? false : conf >= cfg.confidence.threshold, conf === null ? 'No directional lean: the weighted evidence is balanced or unavailable.' : `${conf} vs threshold ${cfg.confidence.threshold}.`);
  const agree = sc.factors.filter(f => f.stance === 'AGREES');
  const tfsAgree = new Set(agree.flatMap(f => f.tfs));
  g('factors', 'Independent agreement', agree.length >= cfg.confidence.minFactors && tfsAgree.size >= 2, `${agree.length} factor${agree.length === 1 ? '' : 's'} agree (${agree.map(f => f.label).join(', ') || 'none'}) across ${tfsAgree.size} timeframe${tfsAgree.size === 1 ? '' : 's'}; ${cfg.confidence.minFactors} factors on 2+ timeframes are needed.`);
  /* timeframe conflicts */
  const htfRows = HTFS.filter(h => cfg.tfRules.htf[h] && inp.analyses[h].ok);
  for (const h of htfRows) { const d = dirVal(inp.analyses[h].trend.dir); if (s && d === -s) conflicts.push(`${TF_LABEL[h]} ${inp.analyses[h].trend.word} opposes the ${lean} lean.`); }
  const htfF = sc.factors.find(f => f.id === 'htf');
  if (cfg.tfRules.requireHtfAgreement) g('htf', 'Higher-timeframe agreement', !s || !htfF?.available ? false : (htfF.value as number) * s > 0 && !htfRows.some(h => dirVal(inp.analyses[h].trend.dir) === -s), !s ? 'No lean to compare.' : !htfF?.available ? 'Higher-timeframe trend unavailable.' : `Weighted HTF direction ${fx(htfF.value, 2)} (${htfF.evidence.join(', ')}).`);
  if (cfg.tfRules.requireSetupAgreement && S !== 'M15') {
    const m = inp.analyses.M15;
    const d = m.ok ? dirVal(m.trend.dir) : null;
    if (s && d === -s) conflicts.push(`15M ${m.trend.word} (setup timeframe) opposes the ${lean} lean.`);
    g('setup', '15M setup not opposed', !s ? false : d === null ? false : d !== -s, d === null ? '15M unavailable.' : `15M ${m.trend.word}.`);
  }
  if (S !== 'M5' && inp.analyses.M5.ok && s && dirVal(inp.analyses.M5.trend.dir) === -s) conflicts.push(`5M ${inp.analyses.M5.trend.word} opposes the ${lean} lean.`);
  if (S !== 'M1' && inp.analyses.M1.ok && s && dirVal(inp.analyses.M1.trend.dir) === -s) warnings.push(`1M ${inp.analyses.M1.trend.word} against the lean (1M never overrides the higher timeframes).`);
  /* EMA 200 filter */
  const mode = cfg.ema200.mode;
  if (mode !== 'info') {
    const okFilter = ema200.cls === 'INSUFFICIENT DATA' ? false : !s ? false : mode === 'require' ? (s > 0 ? ema200.cls === 'ABOVE' : ema200.cls === 'BELOW') : (s > 0 ? ema200.cls !== 'BELOW' : ema200.cls !== 'ABOVE');
    g('ema200', `EMA ${cfg.ema200.period} filter`, okFilter, ema200.cls === 'INSUFFICIENT DATA' ? ema200.why : `Price ${ema200.cls} EMA ${cfg.ema200.period}${s ? ` — a ${lean} needs ${mode === 'require' ? (s > 0 ? 'ABOVE' : 'BELOW') : (s > 0 ? 'ABOVE or NEAR' : 'BELOW or NEAR')}` : ''}.`);
  } else if (ema200.cls !== 'INSUFFICIENT DATA' && s && ((s > 0 && ema200.cls === 'BELOW') || (s < 0 && ema200.cls === 'ABOVE'))) warnings.push(`Price ${ema200.cls} EMA ${cfg.ema200.period} against the ${lean} lean (filter set to informational).`);
  if (ema200.conflict) warnings.push(ema200.conflict);
  /* candle confirmation */
  const last = sS.closed[sS.closed.length - 1];
  if (cfg.tfRules.requireCandle) {
    const body = last && last.h > last.l ? (last.c - last.o) / (last.h - last.l) : null;
    g('candle', 'Candle confirmation', body === null || !s ? false : body * s >= 0.3, body === null ? 'No closed candle.' : `Newest closed ${TF_LABEL[S]} candle body ${(body * 100).toFixed(0)}% of range${s ? ` (a ${lean} needs ≥ 30% ${s > 0 ? 'bullish' : 'bearish'})` : ''}.`);
  }
  /* volatility filters */
  const vol = aS.volatility;
  if (cfg.volatility.blockExtreme) g('volx', 'Volatility not extreme', vol.cls === 'UNKNOWN' ? null : !(vol.cls === 'EXTREME' || vol.trend === 'ABNORMAL'), `${vol.cls} / ${vol.trend}.`);
  if (cfg.volatility.blockVeryLow) g('voll', 'Volatility not too low', vol.cls === 'UNKNOWN' ? null : vol.cls !== 'VERY LOW', `${vol.cls}.`);
  /* spread filter */
  const atrS = lastOf(inp.packs[S].lines.atr);
  if (inp.spread !== null && atrS) g('spread', 'Spread filter', inp.spread <= cfg.spread.maxAtr * atrS, `Verified spread ${fx(inp.spread, dg)} = ${(inp.spread / atrS).toFixed(2)} ATR (maximum ${cfg.spread.maxAtr} ATR).`);
  else if (cfg.spread.requireVerified) g('spread', 'Spread filter', false, 'No verified two-sided quote: the spread is unknown and Settings require it.');
  else warnings.push('Spread not verified (no fresh two-sided quote) — the spread filter could not be applied.');
  /* warnings from the panels */
  if (psar.warning) warnings.push(`PSAR: ${psar.warning}`);
  if (macd.divergence && s && dirVal(macd.divergence.dir) === -s) warnings.push(`MACD ${macd.divergence.dir.toLowerCase()} divergence against the lean: ${macd.divergence.detail}`);
  const rsiV = lastOf(inp.packs[S].lines.rsi);
  if (rsiV !== null && s > 0 && rsiV >= cfg.rsi.overbought) warnings.push(`RSI ${rsiV.toFixed(1)} overbought — exhaustion risk for a BUY.`);
  if (rsiV !== null && s < 0 && rsiV <= cfg.rsi.oversold) warnings.push(`RSI ${rsiV.toFixed(1)} oversold — exhaustion risk for a SELL.`);
  if (sS.refreshFailed) warnings.push(`Latest ${TF_LABEL[S]} refresh failed: cached candles are used (${sS.refreshFailed}).`);

  /* outcome */
  const critFail = gates.some(x => x.critical && x.pass === false);
  const anyFail = gates.some(x => x.pass === false);
  const direction: Direction = critFail ? 'INSUFFICIENT DATA' : anyFail || !lean ? 'WAIT' : lean;
  const quality: Quality = critFail ? 'INSUFFICIENT' : sc.coverage < 1 || warnings.some(w => /cached|unverified|not verified/i.test(w)) || sS.status !== 'OK' ? 'DEGRADED' : 'GOOD';

  /* explanation, built only from the values above */
  const why: string[] = [];
  const fl = sc.factors;
  if (direction === 'BUY' || direction === 'SELL') {
    for (const f of fl.filter(x => x.stance === 'AGREES')) why.push(`${f.label} (+${f.points.toFixed(1)} of ${f.weight}): ${f.evidence.join('; ')}.`);
    const vq = fl.find(f => f.id === 'volatility'); if (vq?.available) why.push(`${vq.label} (${vq.points >= 0 ? '+' : ''}${vq.points.toFixed(1)} of ${vq.weight}): ${vq.evidence.join('; ')}.`);
    for (const f of fl.filter(x => x.stance === 'CONFLICTS')) why.push(`Against: ${f.label} (${f.points.toFixed(1)}): ${f.evidence.join('; ')}.`);
    why.push(`All ${gates.filter(x => x.pass !== null).length} filters passed.`);
  } else if (direction === 'WAIT') {
    for (const x of gates.filter(y => y.pass === false)) why.push(`${x.label}: ${x.detail}`);
    for (const c of conflicts) why.push(`Conflict: ${c}`);
    const mf = fl.find(f => f.id === 'macd'); if (mf?.available && Math.abs(mf.value as number) < 0.5) why.push(`Weak momentum: ${mf.evidence.join('; ')}.`);
    const lq = fl.find(f => f.id === 'liquidity'); if (lq?.available && lq.value === 0) why.push(`Missing price-action confirmation: ${lq.evidence.join('; ')}.`);
    if (!lean) why.push('The weighted evidence is balanced: no side leads.');
  } else {
    for (const x of gates.filter(y => y.critical && y.pass === false)) why.push(`${x.label}: ${x.detail}`);
    why.push('No BUY or SELL is produced without the required data.');
  }
  const S_ = TF_LABEL[S];
  const headline = direction === 'BUY' || direction === 'SELL'
    ? `${direction} conditions on ${S_}: ${agree.length} factors agree across ${tfsAgree.size} timeframes (confidence ${conf}, ${bandOf(conf)}).`
    : direction === 'WAIT' ? `WAIT on ${S_}: ${gates.filter(x => x.pass === false).map(x => x.label.toLowerCase()).slice(0, 3).join(', ') || 'no directional lean'}${lean ? ` (evidence leans ${lean})` : ''}.`
      : `INSUFFICIENT DATA on ${S_}: ${gates.filter(x => x.critical && x.pass === false).map(x => x.label.toLowerCase()).join(', ')}.`;
  const htfAlignment = htfRows.length ? htfRows.map(h => `${TF_LABEL[h]} ${inp.analyses[h].trend.dir}`).join(' · ') : 'UNAVAILABLE';
  return {
    engine: PS_ENGINE, symbol: inp.symbol, tf: S, direction, lean, confidence: direction === 'INSUFFICIENT DATA' ? null : conf, band: direction === 'INSUFFICIENT DATA' ? null : bandOf(conf),
    quality, coverage: sc.coverage, factors: sc.factors, gates, conflicts, warnings, why, headline,
    trend: aS.ok ? `${aS.trend.word}${aS.trend.strength !== null ? ` · ${aS.trend.strength}` : ''}` : 'UNKNOWN',
    momentum: macd.state === 'N/A' ? 'N/A' : `${macd.state}${rsiV !== null ? ` · RSI ${rsiV.toFixed(1)}` : ''}`,
    volatility: aS.ok ? `${vol.cls} · ${vol.trend}` : 'UNKNOWN', htfAlignment,
    ema200, macd, psar, candleT, close, validUntil, computedAt: inp.nowMs
  };
}

/* ---------------- hypothetical entry / targets (non-executing) ---------------- */
export interface TargetLevel { readonly label: string; readonly price: number; readonly rr: number; readonly distance: number; readonly distanceAtr: number | null; readonly basis: string }
export interface DollarScenario { readonly usd: number; readonly move: number | null; readonly price: number | null; readonly atr: number | null; readonly rr: number | null; readonly note: string }
export interface TargetsRead {
  readonly available: boolean;
  readonly reason: string;
  readonly side: 'BUY' | 'SELL' | null;
  readonly entryLow: number | null; readonly entryHigh: number | null; readonly entryRef: number | null;
  readonly invalidation: number | null; readonly invalidationBasis: string;
  readonly stopDistance: number | null; readonly stopAtr: number | null;
  readonly targets: readonly TargetLevel[];
  readonly priceNow: number | null; readonly fromPrice: number | null;
  readonly spec: string;
  readonly specOk: boolean;
  readonly riskUsd: number | null;
  readonly dollars: readonly DollarScenario[];
  readonly supporting: readonly string[];
}

export const DOLLAR_TARGETS = [2, 3, 4, 5, 10] as const;

/**
 * Hypothetical entry zone, invalidation and targets for a BUY / SELL reading.
 * Pure arithmetic shown for study: it is never sent anywhere and cannot place
 * an order. Nothing is produced for WAIT / INSUFFICIENT DATA.
 */
export function targetsOf(sig: SignalRead, inp: EngineInput): TargetsRead {
  const cfg = inp.settings, S = sig.tf, a = inp.analyses[S], atrV = lastOf(inp.packs[S].lines.atr), dg = inp.digits;
  const spec = contractOf(inp.symbol.replace('/', ''), dg);
  const specText = spec ? `${spec.label} (app standard table — an assumption; check your broker’s specification).` : `No contract specification for ${inp.symbol} in the app’s standard table — USD scenarios are unavailable.`;
  const none = (reason: string): TargetsRead => ({ available: false, reason, side: null, entryLow: null, entryHigh: null, entryRef: null, invalidation: null, invalidationBasis: '', stopDistance: null, stopAtr: null, targets: [], priceNow: inp.quote.price, fromPrice: null, spec: specText, specOk: !!spec, riskUsd: null, dollars: [], supporting: [] });
  if (sig.direction !== 'BUY' && sig.direction !== 'SELL') return none(`No hypothetical levels: the signal is ${sig.direction}. Levels are never produced to fill the panel.`);
  if (sig.close === null || !atrV) return none('No hypothetical levels: the newest close or ATR is unavailable.');
  const s = sig.direction === 'BUY' ? 1 : -1, entry = sig.close;
  const entryLow = s > 0 ? entry - 0.3 * atrV : entry, entryHigh = s > 0 ? entry : entry + 0.3 * atrV;
  const supporting: string[] = [];
  /* invalidation: the latest confirmed swing beyond the entry (+0.1 ATR buffer) when it lies 0.5 … max ATR away; otherwise ATR × multiple */
  const swing = a.smc ? [...a.smc.swings].reverse().find(x => x.kind === (s > 0 ? 'LOW' : 'HIGH') && (s > 0 ? x.price < entry : x.price > entry)) : undefined;
  let inval: number, basis: string;
  const structural = swing ? swing.price - s * 0.1 * atrV : null;
  const dStruct = structural === null ? null : Math.abs(entry - structural) / atrV;
  if (structural !== null && dStruct !== null && dStruct >= 0.5 && dStruct <= cfg.targets.maxStopAtr) { inval = structural; basis = `Beyond the confirmed ${TF_LABEL[S]} swing ${s > 0 ? 'low' : 'high'} ${fx(swing?.price ?? null, dg)} (+0.1 ATR buffer).`; supporting.push(`Invalidation anchored to the ${swing?.label ?? ''} swing at ${fx(swing?.price ?? null, dg)}.`); }
  else { inval = entry - s * cfg.targets.atrStop * atrV; basis = `${cfg.targets.atrStop} × ATR ${fx(atrV, dg)} from the entry reference${structural !== null ? ` (the nearest swing was ${fx(dStruct, 2)} ATR away — outside 0.5–${cfg.targets.maxStopAtr} ATR)` : ' (no confirmed swing on that side)'}.`; }
  const risk = Math.abs(entry - inval);
  const priceNow = inp.quote.price;
  const tl = (label: string, price: number, b: string): TargetLevel => ({ label, price, rr: Math.abs(price - entry) / risk, distance: priceNow === null ? price - entry : price - priceNow, distanceAtr: (priceNow === null ? price - entry : price - priceNow) / atrV, basis: b });
  const targets: TargetLevel[] = [tl('1R', entry + s * risk, '1 × the invalidation distance'), tl('2R', entry + s * 2 * risk, '2 × the invalidation distance')];
  /* structural target: the nearest untested opposite liquidity / S-R level at least 0.5 ATR beyond the entry */
  const pool = [
    ...a.sr.filter(x => (s > 0 ? x.kind === 'RESISTANCE' : x.kind === 'SUPPORT')).map(x => ({ price: x.price, what: `${x.strength.toLowerCase()} ${x.kind.toLowerCase()} (${x.tf})` })),
    ...[...a.liquidity, ...inp.context].filter(l => l.status === 'UNTESTED' && l.side === (s > 0 ? 'BUY-SIDE' : 'SELL-SIDE') && !l.kind.includes('FVG') && !l.kind.includes('OB')).map(l => ({ price: l.price, what: `${l.kind} (${l.tf}, ${l.basis.toLowerCase()})` }))
  ].filter(x => s * (x.price - entry) >= 0.5 * atrV).sort((x, y) => s * (x.price - y.price));
  const st = pool[0];
  if (st) { targets.push(tl('Structure', st.price, `Nearest untested ${st.what}`)); supporting.push(`Structural target: ${st.what} at ${fx(st.price, dg)}.`); }
  else supporting.push('No untested opposing level ≥ 0.5 ATR beyond the entry — no structural target.');
  /* USD scenarios with the contract assumption */
  let factor: number | null = null, conv = '';
  if (spec) { if (spec.quote === 'USD') { factor = 1; conv = 'priced in USD'; } else if (spec.base === 'USD') { factor = 1 / entry; conv = `${spec.quote} P/L converted at 1 / the entry reference`; } else conv = `no verified ${spec.quote}USD rate`; }
  const perUnit = spec && factor !== null ? spec.units * cfg.targets.lots * factor : null;
  const dollars: DollarScenario[] = [...DOLLAR_TARGETS, cfg.targets.custom].map(usd => {
    if (!spec) return { usd, move: null, price: null, atr: null, rr: null, note: 'No contract specification.' };
    if (perUnit === null || perUnit <= 0) return { usd, move: null, price: null, atr: null, rr: null, note: `Unavailable: ${conv}.` };
    const move = usd / perUnit;
    return { usd, move, price: entry + s * move, atr: move / atrV, rr: move / risk, note: `${cfg.targets.lots} lot × ${spec.units} units, ${conv}.` };
  });
  return {
    available: true, reason: '', side: sig.direction, entryLow, entryHigh, entryRef: entry, invalidation: inval, invalidationBasis: basis, stopDistance: risk, stopAtr: risk / atrV,
    targets, priceNow, fromPrice: priceNow === null ? null : priceNow - entry, spec: specText, specOk: !!spec, riskUsd: perUnit === null ? null : risk * perUnit, dollars, supporting
  };
}

/** Documented rules (Method tab). */
export const METHOD: readonly { readonly name: string; readonly rule: string }[] = [
  { name: 'Data', rule: 'Each timeframe uses its own closed candles from the app’s history path (the Market State loader): 1D, 4H, 1H, 15M, 5M and 1M are requested; 2H is built from closed 1H candles. The forming candle is drawn on the chart and never used in a calculation. A missing timeframe is UNAVAILABLE — it is never substituted by another timeframe.' },
  { name: 'Shared engines', rule: 'Indicators come from the shared library (chartdesk/indicators.ts). Trend, structure (swings, BOS, CHOCH), liquidity, volatility class and candle-based pressure come from the Market State analysis (marketstate/analysis.analyzeTf) with the Market State thresholds and the Strategy Builder structure settings — the same values the Market State page shows.' },
  { name: 'Factors (one input → one factor)', rule: 'Higher-timeframe trend: trend direction of the enabled 1D / 4H / 1H, weighted 25 / 20 / 15. EMA alignment: stack order of EMA 9/20/50/100/200 and the EMA 200 class on the signal timeframe. Structure: swing bias of the signal and 15M timeframes and the latest confirmed BOS / CHOCH (30 candles). MACD: line vs signal, line vs zero, histogram sign (half when weakening). RSI: ≥ bullish level +1, ≤ bearish level −1, overbought / oversold ±0.5, otherwise 0. PSAR: state ±1, half when the flip is unconfirmed, half again in a whipsaw. Liquidity / price action: newest candle body ≥ 30% of range, a sweep within 10 candles, a confirmed range breakout. Volatility: a 0–1 quality (NORMAL/HIGH 1, LOW or compressing 0.5, VERY LOW / EXTREME / ABNORMAL 0). No input is counted in two factors.' },
  { name: 'Confidence', rule: 'Lean = sign of the weighted mean of the directional factors. Points = Σ weight × agreement − penalty × Σ weight × contradiction + volatility weight × quality. Confidence = 100 × points ÷ the available weight (clamped 0–100). Unavailable factors are left out of the denominator; coverage = available ÷ configured weight. Bands: 85–100 Very Strong, 70–84 Strong, 55–69 Moderate, 40–54 Weak, below 40 Insufficient Agreement. An evidence-agreement score — not a probability of profit.' },
  { name: 'BUY / SELL', rule: 'Every filter must pass: data present and current, required higher timeframes available, coverage ≥ minimum, confidence ≥ threshold, at least the configured number of agreeing factors on two or more timeframes, higher-timeframe agreement, 15M not opposed, EMA 200 filter, candle confirmation, volatility filters, spread filter (when the spread is verified) and a live / delayed price stream. Otherwise WAIT, or INSUFFICIENT DATA when required data is missing.' },
  { name: 'Market direction board', rule: 'Every market is read with the same engine and settings. BUY / SELL = all filters passed. LEANING BUY / SELL = the weighted evidence favours one side with confidence at or above the clear-direction level but not every filter passed (not confirmed). WAIT = balanced evidence or confidence below that level. INSUFFICIENT DATA / STALE = required candles missing or the reading expired: no direction is shown. Markets are read in turn within the candle-request budget; 1h / 4h moves use closed 15M candles.' },
  { name: 'Staleness', rule: 'A reading is valid until one signal-timeframe candle after the newest closed candle (+30 s). Without newer candles it expires to WAIT; an old BUY / SELL is never kept as current. History keeps it as a past record.' },
  { name: 'EMA 200 filter', rule: 'ABOVE / BELOW when the close is beyond EMA 200 by more than the NEAR band (ATR); NEAR inside it; INSUFFICIENT DATA without enough candles. Slope over the lookback, consecutive closes on the side (confirmation) and slope conflict are shown. Modes: required, required with NEAR allowed, informational.' },
  { name: 'Divergence', rule: 'Only between the two most recent CONFIRMED swing highs (lows) of the structure engine within 60 candles, price making the higher high (lower low) and the MACD line the lower high (higher low).' },
  { name: 'Pressure', rule: 'Buying / selling pressure is the Market State candle-based estimate (RSI, MACD, stochastic, DMI, change, candle bodies). It is NOT exchange order flow or volume delta — the app has no order-book data.' },
  { name: 'Hypothetical levels', rule: 'Shown only for BUY / SELL. Entry zone: the newest close and 0.3 ATR toward a pullback. Invalidation: beyond the latest confirmed swing (+0.1 ATR) when 0.5 … max ATR away, otherwise ATR × multiple. Targets: 1R, 2R and the nearest untested opposing level. USD scenarios use the Paper Trading contract table and the scenario lot size; instruments without a specification or a verified conversion show UNAVAILABLE. Nothing here can place an order.' }
];

/** Every factor id in display order, with its documented weight. */
export const FACTOR_ORDER = FACTORS;
export type { HtfId };
