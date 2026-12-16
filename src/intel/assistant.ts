/*
 * Intelligence assistant: answers questions from the data loaded in this
 * centre only — the validated brief, the engine readings, the filtered calendar
 * and headlines and the measured breadth. It does not call a language model and
 * cannot invent: when the data for a question is missing it says so. Every
 * answer lists its sources with their timestamps. It gives no trade
 * instructions, entries, targets or stops.
 */
import type { CoreMap } from './overview.ts';
import { breadth, currencyStrength } from './overview.ts';
import type { Workup } from './reports.ts';
import type { EvidenceRef, IntelInstrument, ReasonItem } from './types.ts';
import { isoUtc } from './types.ts';

export interface Answer { readonly q: string; readonly at: number; readonly items: readonly ReasonItem[]; readonly refs: readonly EvidenceRef[]; readonly missing: boolean; readonly load?: string | undefined }

const L = (text: string): ReasonItem => ({ kind: 'LIMITATION', text, refs: [], tone: 'warn' });
const F = (text: string, refs: EvidenceRef[] = []): ReasonItem => ({ kind: 'FACT', text, refs });
const TOPICS = 'market condition, higher / lower timeframes, alignment, trend or range, liquidity, BOS / CHOCH, indicators (RSI, MACD, EMA, ATR…), fundamentals and events, sentiment, conflicts, missing data, scenarios and invalidation';

export function ask(qRaw: string, ctx: { workups: readonly Workup[]; current: Workup | null; universe: readonly IntelInstrument[]; core: CoreMap; now: number }): Answer {
  const q = qRaw.trim().slice(0, 300);
  const s = q.toLowerCase();
  const done = (items: ReasonItem[], missing = false, load?: string): Answer => {
    const refs: EvidenceRef[] = [];
    for (const it of items) for (const r of it.refs) if (!refs.some(x => x.label === r.label && x.at === r.at)) refs.push(r);
    return { q, at: ctx.now, items, refs: refs.slice(0, 12), missing, ...(load ? { load } : {}) };
  };
  if (!q) return done([L('Type a question about the loaded instrument.')], true);
  /* which instrument is asked about */
  const named = ctx.universe.find(i => new RegExp('\\b' + i.id.toLowerCase() + '\\b').test(s) || (i.symbol && s.includes(i.symbol.toLowerCase())) || s.includes(i.name.toLowerCase()));
  let w = ctx.current;
  if (named) {
    const found = ctx.workups.find(x => x.inst.id === named.id);
    if (!found) return done([L(`No analysis of ${named.id} is loaded in this centre, so I cannot answer about it. Load ${named.id} first.`)], true, named.id);
    w = found;
  }
  if (/\b(buy|sell|long|short|entry|enter|should i|take profit|stop loss|target|tp|sl|lot size|position size)\b/.test(s)) {
    const items: ReasonItem[] = [L('This centre gives no trade instructions, entries, targets, stops or position sizes. It describes evidence only.')];
    if (w) items.push(...(w.brief.questions[0]?.a ?? []));
    return done(items, false);
  }
  if (/sentiment|breadth|positioning|cot|risk[- ]?(on|off)|currency strength/.test(s)) {
    const items: ReasonItem[] = [];
    const ref: EvidenceRef = { kind: 'breadth', label: 'Shared timeframe analysis (H4)', at: ctx.now, source: 'App engine' };
    const cls = w?.inst.cls;
    const b = breadth(ctx.universe, ctx.core, 'H4', cls);
    items.push(b.n ? F(`${cls ?? 'All'} H4 breadth: ${b.bull}% bullish, ${b.bear}% bearish, ${b.neutral}% neutral across ${b.n} of ${b.of} instruments.`, [ref]) : L('Breadth has not been measured yet — open the Global overview to load the core readings.'));
    const cs = currencyStrength(ctx.universe, ctx.core);
    if (cs.length) items.push(F('Currency strength (H4 pair directions): ' + cs.map(c => `${c.ccy} ${c.score >= 0 ? '+' : ''}${c.score.toFixed(2)} (${c.pairs})`).join(', ') + '.', [ref]));
    items.push(L('Positioning (COT / retail), risk-appetite indices and public sentiment indicators are not connected, so I have no data on them.'));
    return done(items, !b.n);
  }
  if (!w) return done([L('No instrument analysis is loaded yet. Select an instrument and run the analysis; I can only answer from loaded data.')], true);
  const b = w.brief;
  const Q = (i: number) => [...(b.questions[i]?.a ?? [])];
  let items: ReasonItem[] | null = null;
  if (/invalidat/.test(s)) items = Q(11);
  else if (/scenario|bull case|bear case|reversal|continuation/.test(s)) items = b.scenarios.map(sc => F(`${sc.label}: ${sc.fit.toLowerCase()} — ${sc.supporting.length} supporting, ${sc.conflicting.length} conflicting item(s). Confirmation: ${sc.confirmation[0] ?? 'N/A'}`, sc.supporting.flatMap(x => x.refs).slice(0, 2)));
  else if (/missing|data quality|unavailable|stale|coverage/.test(s)) items = [...Q(10), F(`Coverage ${b.coverage}%.`, b.dataSources.filter(r => r.kind === 'candles'))];
  else if (/conflict|disagree|oppos/.test(s)) items = Q(9);
  else if (/news|fundamental|calendar|cpi|inflation|payroll|nfp|employment|gdp|central bank|fed|ecb|boe|boj|rate decision|event/.test(s)) {
    items = Q(8);
    for (const e of w.fund.events.filter(x => x.at >= ctx.now).slice(0, 3)) items.push(F(`${isoUtc(e.at)} · ${e.currency ?? e.country} · ${e.title} (impact ${e.impact}, relevance ${e.relevance})`, [{ kind: 'calendar', label: e.title, at: e.at, source: e.source }]));
  } else if (/rsi|macd|ema|sma|stoch|momentum|roc|atr|bollinger|indicator|volatil/.test(s)) {
    const hits = (['D1', 'H4', 'H1', 'M15'] as const).flatMap(tf => (w.tech[tf]?.readings ?? []).filter(r => s.split(/\W+/).some(word => word.length >= 3 && r.label.toLowerCase().includes(word))));
    items = hits.length ? hits.slice(0, 8).map(r => F(`${r.tf} ${r.label}: ${r.value} — ${r.interpretation}`, [{ kind: 'indicator', label: r.label, tf: r.tf, at: r.at, source: w.analysis.tfs[r.tf].source }])) : Q(7);
  } else if (/liquid|sweep|eqh|eql|pdh|pdl|pwh|pwl|bsl|ssl/.test(s)) items = Q(5);
  else if (/bos|choch|break of structure|change of character|structure/.test(s)) items = Q(6);
  else if (/trending|ranging|range|consolidat/.test(s)) items = Q(4);
  else if (/align|agree/.test(s)) items = Q(3);
  else if (/lower|ltf|m15|m5|m1|intraday|short[- ]term/.test(s)) items = Q(2);
  else if (/higher|htf|daily|d1|h4|trend/.test(s)) items = Q(1);
  else if (/\b(condition|summary|overview|outlook|status|assessment|classification)\b|\bhow (is|does)\b.*\b(look|looking|doing|trading)\b/.test(s)) items = [...Q(0), ...b.sections.final];
  if (!items) return done([L(`I can only answer from the data loaded in this centre. I don't have an answer for that question. Topics I can answer: ${TOPICS}.`)], true);
  if (!items.length) return done([L('The loaded data has nothing on that.')], true);
  return done([F(`${w.inst.id} · analysis of ${isoUtc(b.at)}`, []), ...items]);
}
