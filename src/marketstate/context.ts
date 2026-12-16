/*
 * Cross-timeframe Market State: previous day / week levels, sessions (DST-aware,
 * command/sessions.ts), data status per timeframe, multi-timeframe confluence,
 * the overall state badge and the evidence-based commentary. Everything is
 * derived from the per-timeframe analyses (analysis.ts) and closed candles.
 */
import { SESSION_DEFS, dominantSession, inSessionHours, sessionStates, type SessionState } from '../command/sessions.ts';
import { levelStatus, weeksFromDaily } from '../strategy/liquidity.ts';
import type { Candle } from '../strategy/types.ts';
import type { LiqLevel, TfAnalysis } from './analysis.ts';
import { fin } from './analysis.ts';
import type { MsThresholds } from './config.ts';
import type { DataStatus, Dir, MsSeries, MsTf, OverallState } from './types.ts';
import { MS_TF, MS_TFS, REGIME_LABEL } from './types.ts';

export const LIVE_MS = 15_000;
export const DELAYED_MS = 120_000;

const toStatus = (s: 'UNTAKEN' | 'SWEPT' | 'TAKEN'): LiqLevel['status'] => (s === 'UNTAKEN' ? 'UNTESTED' : s === 'SWEPT' ? 'SWEPT' : 'INVALIDATED');
const day = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);

/** Previous day / week high and low (DETECTED levels from closed daily candles), status from the finest closed series after them. */
export function contextLevels(d1: readonly Candle[], fine: readonly Candle[], nowSec: number): LiqLevel[] {
  const out: LiqLevel[] = [];
  const pd = d1[d1.length - 1];
  if (pd) {
    const after = fine.filter(b => b.t >= pd.t + 86400);
    for (const [kind, side, price] of [['PDH', 'BUY-SIDE', pd.h], ['PDL', 'SELL-SIDE', pd.l]] as const) {
      const st = levelStatus(price, side === 'BUY-SIDE' ? 'BUY_SIDE' : 'SELL_SIDE', after);
      out.push({ id: `${kind}-${pd.t}`, price, kind, side, tf: '1D', t: pd.t, status: toStatus(st.status), statusT: st.t, basis: 'DETECTED', note: `Daily candle of ${day(pd.t)} (UTC)` });
    }
  }
  const weeks = weeksFromDaily(d1, nowSec);
  const pw = weeks[weeks.length - 1];
  if (pw) {
    const after = d1.filter(b => b.t >= pw.t + 7 * 86400);
    for (const [kind, side, price] of [['PWH', 'BUY-SIDE', pw.h], ['PWL', 'SELL-SIDE', pw.l]] as const) {
      const st = levelStatus(price, side === 'BUY-SIDE' ? 'BUY_SIDE' : 'SELL_SIDE', after);
      out.push({ id: `${kind}-${pw.t}`, price, kind, side, tf: '1W', t: pw.t, status: toStatus(st.status), statusT: st.t, basis: 'DETECTED', note: `Week from ${day(pw.t)} built from closed daily candles` });
    }
  }
  return out;
}

export interface SessionRead {
  readonly id: string;
  readonly label: string;
  readonly state: SessionState;
  /** Latest session window seen in the closed 15M candles. */
  readonly from: number | null;
  readonly to: number | null;
  readonly forming: boolean;
  readonly high: number | null;
  readonly low: number | null;
  readonly range: number | null;
  /** Range against the average of up to three earlier windows. */
  readonly avgRange: number | null;
  readonly volatility: 'ABOVE AVERAGE' | 'AVERAGE' | 'BELOW AVERAGE' | 'UNKNOWN';
  readonly trend: 'UP' | 'DOWN' | 'FLAT' | 'UNKNOWN';
  readonly highStatus: LiqLevel['status'] | 'FORMING' | null;
  readonly lowStatus: LiqLevel['status'] | 'FORMING' | null;
}

/** Contiguous blocks of closed candles inside a session's local hours (DST handled by command/sessions). */
function blocks(c: readonly Candle[], within: (ms: number) => boolean, sec: number): Candle[][] {
  const out: Candle[][] = [];
  let cur: Candle[] = [];
  for (const b of c) {
    if (!within(b.t * 1000)) continue;
    const prev = cur[cur.length - 1];
    if (prev && b.t - prev.t > 3 * 3600) { out.push(cur); cur = []; }
    cur.push(b);
  }
  if (cur.length) out.push(cur);
  return out.filter(x => x.length * sec >= 3600);
}

export function sessionsRead(m15: readonly Candle[], nowMs: number): { sessions: SessionRead[]; current: string; overlaps: string[] } {
  const states = sessionStates(nowMs);
  const sessions = SESSION_DEFS.map((def, i): SessionRead => {
    const state = states[i] as SessionState;
    const bl = blocks(m15, ms => inSessionHours(def, ms), 900);
    const last = bl[bl.length - 1];
    if (!last) return { id: def.id, label: def.label, state, from: null, to: null, forming: false, high: null, low: null, range: null, avgRange: null, volatility: 'UNKNOWN', trend: 'UNKNOWN', highStatus: null, lowStatus: null };
    const from = (last[0] as Candle).t, to = (last[last.length - 1] as Candle).t + 900;
    const forming = state.status === 'OPEN' && !!state.window && state.window.open / 1000 <= from + 60;
    const high = Math.max(...last.map(b => b.h)), low = Math.min(...last.map(b => b.l));
    const range = high - low;
    const prev = bl.slice(-4, -1).map(x => Math.max(...x.map(b => b.h)) - Math.min(...x.map(b => b.l)));
    const avgRange = prev.length ? prev.reduce((a, x) => a + x, 0) / prev.length : null;
    const volatility = avgRange === null || avgRange <= 0 ? 'UNKNOWN' : range > 1.25 * avgRange ? 'ABOVE AVERAGE' : range < 0.75 * avgRange ? 'BELOW AVERAGE' : 'AVERAGE';
    const move = (last[last.length - 1] as Candle).c - (last[0] as Candle).o;
    const trend = range <= 0 ? 'FLAT' : move / range > 0.3 ? 'UP' : move / range < -0.3 ? 'DOWN' : 'FLAT';
    const after = m15.filter(b => b.t >= to);
    const hs = forming ? 'FORMING' : toStatus(levelStatus(high, 'BUY_SIDE', after).status);
    const ls = forming ? 'FORMING' : toStatus(levelStatus(low, 'SELL_SIDE', after).status);
    return { id: def.id, label: def.label, state, from, to, forming, high, low, range, avgRange, volatility, trend, highStatus: hs, lowStatus: ls };
  });
  const open = sessions.filter(s => s.state.status === 'OPEN').map(s => s.label);
  return { sessions, current: dominantSession(states), overlaps: open.length >= 2 ? open : [] };
}

/** Session highs / lows as DETECTED liquidity levels. */
export function sessionLevels(r: readonly SessionRead[]): LiqLevel[] {
  const out: LiqLevel[] = [];
  for (const s of r) {
    if (s.high === null || s.low === null || s.from === null) continue;
    const st = (x: SessionRead['highStatus']): LiqLevel['status'] => (x === 'FORMING' || x === null ? 'UNTESTED' : x);
    out.push({ id: `SH-${s.id}-${s.from}`, price: s.high, kind: `${s.label} high`, side: 'BUY-SIDE', tf: 'Session', t: s.from, status: st(s.highStatus), statusT: null, basis: 'DETECTED', note: s.forming ? 'Session in progress (high can still change)' : 'Latest completed session window' });
    out.push({ id: `SL-${s.id}-${s.from}`, price: s.low, kind: `${s.label} low`, side: 'SELL-SIDE', tf: 'Session', t: s.from, status: st(s.lowStatus), statusT: null, basis: 'DETECTED', note: s.forming ? 'Session in progress (low can still change)' : 'Latest completed session window' });
  }
  return out;
}

export interface QuoteRead { readonly price: number | null; readonly at: number; readonly state: 'LIVE' | 'DELAYED' | 'STALE' | 'UNAVAILABLE' }
export function quoteRead(q: { price: number | null; at: number }, nowMs: number): QuoteRead {
  if (!fin(q.price) || q.price <= 0 || !(q.at > 0)) return { price: null, at: 0, state: 'UNAVAILABLE' };
  const age = nowMs - q.at;
  return { price: q.price, at: q.at, state: age <= LIVE_MS ? 'LIVE' : age <= DELAYED_MS ? 'DELAYED' : 'STALE' };
}

/** Data status of one timeframe (documented in the data report). */
export function dataStatus(s: MsSeries, quote: QuoteRead, nowSec: number): { status: DataStatus; why: string } {
  if (s.status === 'LOADING') return { status: 'LOADING', why: s.reason ?? 'Loading.' };
  if (s.status === 'UNAVAILABLE' || s.status === 'INVALID' || s.status === 'INSUFFICIENT') return { status: 'UNAVAILABLE', why: s.reason ?? 'No usable candles.' };
  if (s.status === 'STALE') return { status: 'STALE', why: s.reason ?? 'The newest closed candle is old.' };
  if (s.refreshFailed) return { status: 'CACHED', why: `The latest refresh failed (${s.refreshFailed}); the candles received at ${s.fetchedAt ? new Date(s.fetchedAt).toISOString().slice(11, 19) + ' UTC' : 'an earlier time'} are shown.` };
  const sec = MS_TF[s.tf].sec;
  const current = s.lastCloseEnd !== null && s.lastCloseEnd >= Math.floor(nowSec / sec) * sec;
  if (current && quote.state === 'LIVE') return { status: 'LIVE', why: 'Newest closed candle is the latest possible and live ticks are arriving (≤ 15 s).' };
  return { status: 'DELAYED', why: current ? `Candles are current but the price stream is ${quote.state.toLowerCase()}.` : 'The provider has not delivered the newest closed candle yet.' };
}

export interface Confluence {
  readonly rows: readonly { readonly tf: MsTf; readonly dir: Dir | null; readonly weight: number }[];
  readonly bull: number; readonly bear: number; readonly neutral: number; readonly missing: readonly MsTf[];
  /** Weighted direction −1 … +1 over the available timeframes (null when unknown). */
  readonly score: number | null;
  readonly alignment: 'BULLISH' | 'BEARISH' | 'MIXED' | 'UNKNOWN';
  readonly htf: 'BULLISH' | 'BEARISH' | 'MIXED' | 'UNKNOWN';
  readonly ltf: 'BULLISH' | 'BEARISH' | 'MIXED' | 'UNKNOWN';
  readonly conflicts: readonly string[];
  readonly htfInfluence: string;
  readonly ltfMomentum: string;
}

function groupDir(list: readonly (Dir | null)[]): Confluence['htf'] {
  const have = list.filter((d): d is Dir => d !== null);
  if (!have.length) return 'UNKNOWN';
  const b = have.filter(d => d === 'BULLISH').length, s = have.filter(d => d === 'BEARISH').length;
  return b > 0 && s === 0 && b >= have.length / 2 ? 'BULLISH' : s > 0 && b === 0 && s >= have.length / 2 ? 'BEARISH' : 'MIXED';
}

export function confluenceOf(a: Readonly<Record<MsTf, TfAnalysis>>, th: MsThresholds): Confluence {
  const rows = MS_TFS.map(tf => ({ tf, dir: a[tf].ok && a[tf].trend.word !== 'UNKNOWN' ? a[tf].trend.dir : null, weight: MS_TF[tf].weight }));
  const have = rows.filter(r => r.dir !== null);
  const W = have.reduce((x, r) => x + r.weight, 0);
  const score = have.length >= 4 && W > 0 ? have.reduce((x, r) => x + r.weight * (r.dir === 'BULLISH' ? 1 : r.dir === 'BEARISH' ? -1 : 0), 0) / W : null;
  const alignment = score === null ? 'UNKNOWN' : score >= th.alignEdge ? 'BULLISH' : score <= -th.alignEdge ? 'BEARISH' : 'MIXED';
  const dirOf = (tf: MsTf) => rows.find(r => r.tf === tf)?.dir ?? null;
  const htf = groupDir(['D1', 'H4', 'H2'].map(t => dirOf(t as MsTf)));
  const ltf = groupDir(['M15', 'M5', 'M1'].map(t => dirOf(t as MsTf)));
  const conflicts: string[] = [];
  for (let i = 0; i < have.length; i++) for (let j = i + 1; j < have.length; j++) {
    const x = have[i] as typeof have[number], y = have[j] as typeof have[number];
    if ((x.dir === 'BULLISH' && y.dir === 'BEARISH') || (x.dir === 'BEARISH' && y.dir === 'BULLISH')) conflicts.push(`${MS_TF[x.tf].label} ${x.dir?.toLowerCase()} vs ${MS_TF[y.tf].label} ${y.dir?.toLowerCase()}`);
  }
  const htfInfluence = htf === 'UNKNOWN' ? 'Higher timeframes unavailable.' : htf === 'MIXED' ? 'Higher timeframes disagree, so they give no directional backdrop.'
    : `Higher timeframes are ${htf.toLowerCase()}; lower-timeframe moves against them are counter-trend relative to that backdrop.`;
  const lp = ['M5', 'M1'].map(t => a[t as MsTf].momentum.pressure).filter(p => p.score !== null);
  const ltfMomentum = lp.length ? `5M/1M indicator pressure: ${lp.map(p => `${p.side.toLowerCase()} (${p.buyers}/${p.sellers})`).join(', ')}.` : 'Lower-timeframe momentum unavailable.';
  return { rows, bull: have.filter(r => r.dir === 'BULLISH').length, bear: have.filter(r => r.dir === 'BEARISH').length, neutral: have.filter(r => r.dir === 'NEUTRAL').length, missing: rows.filter(r => r.dir === null).map(r => r.tf), score, alignment, htf, ltf, conflicts: conflicts.slice(0, 8), htfInfluence, ltfMomentum };
}

export interface OverallRead {
  readonly state: OverallState;
  readonly reasons: readonly string[];
  /** Weighted alignment (%) — only when at least five timeframes are fresh. */
  readonly confidence: number | null;
  readonly confidenceNote: string;
}

export function overallOf(a: Readonly<Record<MsTf, TfAnalysis>>, series: Readonly<Record<MsTf, MsSeries>>, conf: Confluence, th: MsThresholds, recentBars: number): OverallRead {
  const reasons: string[] = [];
  const okCount = MS_TFS.filter(tf => a[tf].ok).length;
  const fresh = MS_TFS.filter(tf => series[tf].status === 'OK').length;
  const anchor = (['D1', 'H4', 'H1'] as MsTf[]).some(tf => a[tf].ok);
  const confidence = conf.score !== null && fresh >= 5 ? Math.round(Math.abs(conf.score) * 100) : null;
  const confidenceNote = confidence !== null ? `Weighted agreement of ${okCount} timeframes (evidence measure, not a probability).` : fresh < 5 ? `No confidence shown: only ${fresh} of 7 timeframes have fresh data.` : 'No confidence shown: alignment unknown.';
  if (okCount < 4 || !anchor) { reasons.push(`${okCount} of 7 timeframes analysable${anchor ? '' : '; none of 1D / 4H / 1H available'}.`); return { state: 'UNKNOWN', reasons, confidence: null, confidenceNote: 'No confidence: insufficient data.' }; }
  const vol = (['H4', 'H1', 'M15'] as MsTf[]).filter(tf => a[tf].ok);
  const hot = vol.filter(tf => (a[tf].volatility.cls === 'HIGH' || a[tf].volatility.cls === 'EXTREME') && (a[tf].volatility.trend === 'EXPANDING' || a[tf].volatility.trend === 'ABNORMAL'));
  const abnormal = vol.filter(tf => a[tf].volatility.trend === 'ABNORMAL');
  if (hot.length >= 2 || abnormal.length >= 1) {
    reasons.push(`${(hot.length >= 2 ? hot : abnormal).map(tf => MS_TF[tf].label).join(', ')}: volatility ${hot.length >= 2 ? 'high and expanding' : 'abnormal (sudden change)'}.`);
    return { state: 'VOLATILE', reasons, confidence, confidenceNote };
  }
  const g = (list: MsTf[]) => { const d = list.filter(tf => a[tf].ok).map(tf => a[tf].trend.dir); const s = d.reduce((x, v) => x + (v === 'BULLISH' ? 1 : v === 'BEARISH' ? -1 : 0), 0); return d.length ? s / d.length : 0; };
  const hi = g(['D1', 'H4']), mid = g(['H1', 'M15']);
  const choch = (['H4', 'H1'] as MsTf[]).filter(tf => {
    const x = a[tf];
    if (!x.ok) return false;
    const c = series[tf].closed;
    const from = c.length > recentBars ? (c[c.length - recentBars] as Candle).t : 0;
    return x.structure.events.some(e => e.type === 'CHOCH' && !e.initial && e.t >= from);
  });
  if ((hi > 0.4 && mid < -0.4) || (hi < -0.4 && mid > 0.4) || choch.length) {
    if ((hi > 0.4 && mid < -0.4) || (hi < -0.4 && mid > 0.4)) reasons.push(`Higher timeframes (1D/4H) ${hi > 0 ? 'bullish' : 'bearish'} while 1H/15M are ${mid > 0 ? 'bullish' : 'bearish'}.`);
    if (choch.length) reasons.push(`Confirmed CHOCH within the last ${recentBars} candles on ${choch.map(tf => MS_TF[tf].label).join(', ')}.`);
    return { state: 'TRANSITIONAL', reasons, confidence, confidenceNote };
  }
  if (conf.score !== null && conf.score >= th.alignEdge) { reasons.push(`Weighted direction +${conf.score.toFixed(2)} (${conf.bull} bullish, ${conf.bear} bearish, ${conf.neutral} neutral).`); return { state: 'BULLISH', reasons, confidence, confidenceNote }; }
  if (conf.score !== null && conf.score <= -th.alignEdge) { reasons.push(`Weighted direction ${conf.score.toFixed(2)} (${conf.bull} bullish, ${conf.bear} bearish, ${conf.neutral} neutral).`); return { state: 'BEARISH', reasons, confidence, confidenceNote }; }
  reasons.push(`Weighted direction ${conf.score === null ? 'unknown' : conf.score.toFixed(2)} inside ±${th.alignEdge}: no dominant side.`);
  return { state: 'RANGING', reasons, confidence, confidenceNote };
}

export interface CommentaryItem { readonly q: string; readonly a: string; readonly refs: readonly string[] }

const pf = (v: number | null, d: number) => (v === null ? 'N/A' : v.toFixed(d));

/**
 * Evidence-based commentary: ten fixed questions answered only from the
 * computed metrics (deterministic text; no external model is called, and it
 * never changes a number). `refs` name the panels each answer is drawn from.
 */
export function commentaryOf(sym: string, tf: MsTf, a: TfAnalysis, all: Readonly<Record<MsTf, TfAnalysis>>, overall: OverallRead, conf: Confluence, liq: readonly LiqLevel[], digits: number): CommentaryItem[] {
  const L = MS_TF[tf].label;
  if (!a.ok) return [{ q: 'Market condition', a: `${sym} ${L}: no analysis — ${a.reason ?? 'data unavailable'}. Nothing is estimated.`, refs: ['data'] }];
  const p = (v: number | null) => (v === null ? 'N/A' : v.toFixed(digits));
  const close = a.ind.close;
  const above = liq.filter(l => l.status === 'UNTESTED' && close !== null && l.price > close).sort((x, y) => x.price - y.price)[0];
  const below = liq.filter(l => l.status === 'UNTESTED' && close !== null && l.price < close).sort((x, y) => y.price - x.price)[0];
  const primary = all.D1, sec = all.H4;
  const t = a.trend, v = a.volatility, m = a.momentum, s = a.structure;
  const sup = a.sr.filter(x => x.kind === 'SUPPORT')[0], res = a.sr.filter(x => x.kind === 'RESISTANCE')[0];
  return [
    { q: 'What is the current market condition?', a: `Overall ${overall.state} (${overall.reasons[0] ?? ''}) ${L} regime: ${REGIME_LABEL[a.regime.id]}${a.regime.confidence !== null ? ` (${a.regime.confidence}% evidence agreement)` : ''}; phase ${a.phase.toLowerCase()}.`, refs: ['overview', 'regime'] },
    { q: 'What is the dominant trend?', a: `Primary (1D) ${primary.ok ? primary.trend.word.toLowerCase() : 'unavailable'}, secondary (4H) ${sec.ok ? sec.trend.word.toLowerCase() : 'unavailable'}, ${L} ${t.word.toLowerCase()} with strength ${t.strength ?? 'N/A'}/100 (net vote ${pf(t.net, 2)}, ADX ${pf(a.ind.adx, 1)}), EMA ${t.emaAlign.toLowerCase()}.`, refs: ['trend'] },
    { q: 'Are buyers or sellers in control?', a: `Indicator-derived pressure on ${L}: ${m.pressure.side.toLowerCase()}${m.pressure.buyers !== null ? ` — buyers ${m.pressure.buyers} / sellers ${m.pressure.sellers}` : ''} (RSI ${pf(m.rsi, 1)}, MACD histogram ${m.macdHist === null ? 'N/A' : m.macdHist.toPrecision(3)}, +DI ${pf(m.plusDi, 1)} / −DI ${pf(m.minusDi, 1)}). This is calculated from candles, not exchange order flow.`, refs: ['momentum'] },
    { q: 'What is the market structure?', a: `Latest swings ${s.word}; structure ${s.bias.toLowerCase()}. ${s.latest ? `Latest confirmed ${s.latest.type} ${s.latest.dir.toLowerCase()} at ${p(s.latest.level)} (${new Date(s.latest.t * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC).` : 'No confirmed break yet.'}${s.mss ? ' A market structure shift (CHOCH then BOS) is confirmed.' : ''}`, refs: ['structure'] },
    { q: 'Where is liquidity located?', a: `Nearest untested buy-side above: ${above ? `${above.kind} ${p(above.price)} (${above.tf}, ${above.basis.toLowerCase()})` : 'none found'}. Nearest untested sell-side below: ${below ? `${below.kind} ${p(below.price)} (${below.tf}, ${below.basis.toLowerCase()})` : 'none found'}.`, refs: ['liquidity'] },
    { q: 'How is volatility behaving?', a: `${L} volatility ${v.cls} and ${v.trend.toLowerCase()}: ATR ${p(v.atr)} (${pf(v.atrPct, 2)}% of price, percentile ${v.atrPctile ?? 'N/A'}), Bollinger width percentile ${v.bbPctile ?? 'N/A'}.`, refs: ['volatility'] },
    { q: 'Are the timeframes aligned?', a: `Alignment ${conf.alignment} (${conf.bull} bullish / ${conf.bear} bearish / ${conf.neutral} neutral${conf.missing.length ? `, ${conf.missing.map(x => MS_TF[x].label).join(', ')} unavailable` : ''}); higher timeframes ${conf.htf.toLowerCase()}, lower ${conf.ltf.toLowerCase()}.${conf.conflicts.length ? ` Conflicts: ${conf.conflicts.slice(0, 3).join('; ')}.` : ''}`, refs: ['confluence', 'matrix'] },
    { q: 'What evidence supports this view?', a: a.regime.supporting.slice(0, 4).join('; ') + (a.regime.conflicting.length ? `. Against: ${a.regime.conflicting.slice(0, 3).join('; ')}.` : '.'), refs: ['regime'] },
    { q: 'What would invalidate it?', a: t.dir === 'BULLISH' ? `A confirmed bearish CHOCH, or closes below ${sup ? `support ${p(sup.price)}` : 'the last higher low'}${s.lastLow ? ` / swing low ${p(s.lastLow.price)}` : ''}, would contradict the bullish reading.`
      : t.dir === 'BEARISH' ? `A confirmed bullish CHOCH, or closes above ${res ? `resistance ${p(res.price)}` : 'the last lower high'}${s.lastHigh ? ` / swing high ${p(s.lastHigh.price)}` : ''}, would contradict the bearish reading.`
      : `A confirmed break of ${res ? `resistance ${p(res.price)}` : 'the range high'} or ${sup ? `support ${p(sup.price)}` : 'the range low'} would end the sideways reading.`, refs: ['sr', 'structure'] },
    { q: 'What should be monitored next?', a: [above ? `reaction at ${above.kind} ${p(above.price)}` : '', below ? `reaction at ${below.kind} ${p(below.price)}` : '', v.trend === 'COMPRESSING' ? 'a volatility expansion out of the compression' : '', t.exhaustion ? 'momentum exhaustion' : '', 'the next confirmed BOS / CHOCH'].filter(Boolean).join('; ') + '. Informational only — not a trading instruction.', refs: ['liquidity', 'alerts'] }
  ];
}

/** Today's high / low: the provider's forming daily candle, extended (never created) by fresh live ticks. */
export function dailyRange(d1: MsSeries, q: QuoteRead, nowSec: number): { high: number | null; low: number | null; prevClose: number | null } {
  const prev = d1.closed[d1.closed.length - 1] ?? null;
  const f = d1.forming && d1.forming.t === Math.floor(nowSec / 86400) * 86400 ? d1.forming : null;
  let high = f ? f.h : null, low = f ? f.l : null;
  if (f && q.price !== null && q.state !== 'STALE' && q.at / 1000 >= f.t) { high = Math.max(high as number, q.price); low = Math.min(low as number, q.price); }
  return { high, low, prevClose: prev ? prev.c : null };
}
