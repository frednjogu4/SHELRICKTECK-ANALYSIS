/*
 * Intelligence report generator. A report is assembled only from a validated
 * brief and the engine readings behind it (instrument reports) or from the
 * shared core-timeframe readings (asset-class and all-market reports). Every
 * report carries its generation time, the engine versions and the timestamps
 * of its inputs. Sections that were not measured say so.
 */
import type { Analysis, Tf } from '../strategy/types.ts';
import { TF_SEC } from '../strategy/types.ts';
import type { Fundamentals } from './fundamentals.ts';
import type { CoreMap, Share } from './overview.ts';
import { CORE_TFS, breadth, coreDir, coreUsable, coreVol } from './overview.ts';
import type { TfTechnical } from './technical.ts';
import type { AssetClass, Brief, IntelInstrument, ReasonItem } from './types.ts';
import { INTEL_ENGINE_VERSION, INTEL_NOTICE, hashOf, isoUtc } from './types.ts';

export const REPORTS_KEY = 'shelricktech-intel-reports-v1';
export type ReportKind = 'instrument' | 'tf' | 'mtf' | 'class' | 'all';
export const REPORT_KIND_LABEL: Readonly<Record<ReportKind, string>> = { instrument: 'Single instrument', tf: 'Single timeframe', mtf: 'Selected timeframes', class: 'Asset class', all: 'All markets' };
export const REPORT_SECTIONS = ['Market overview', 'Current market condition', 'Technical analysis', 'Trend strength', 'Market structure', 'Liquidity analysis', 'Indicator analysis',
  'Fundamental analysis', 'Sentiment analysis', 'Multi-timeframe analysis', 'Conflicting evidence', 'Possible scenarios', 'Data quality', 'Final conclusion'] as const;

export interface ReportSection { readonly title: string; readonly lines: readonly string[] }
export interface Report {
  readonly id: string; readonly at: number; readonly kind: ReportKind; readonly scope: string; readonly title: string;
  readonly engineVersion: string; readonly strategyEngineVersion: string | null; readonly sections: readonly ReportSection[]; readonly inputs: readonly string[]; readonly hash: string;
}

export interface Workup { readonly inst: IntelInstrument; readonly brief: Brief; readonly analysis: Analysis; readonly tech: Readonly<Record<Tf, TfTechnical>>; readonly fund: Fundamentals; readonly breadth: Share | null }

const items = (xs: readonly ReasonItem[]) => xs.map(x => `[${x.kind}] ${x.text}` + (x.refs.length ? ' (' + x.refs.slice(0, 3).map(r => (r.tf ? r.tf + ' ' : '') + r.label.replace(/^(D1|H4|H3|H1|M15|M5|M1) /, '') + ' @ ' + isoUtc(r.at)).join('; ') + ')' : ''));

export function instrumentReport(w: Workup, kind: 'instrument' | 'tf' | 'mtf', tfs: readonly Tf[], detail: boolean, now: number): Report {
  const b = w.brief, an = w.analysis;
  const sel = kind === 'instrument' ? (Object.keys(an.tfs) as Tf[]) : tfs;
  const tfLine = (tf: Tf) => { const a = an.tfs[tf]; return a.status !== 'OK' ? `${tf}: ${a.status} — ${a.reason ?? 'no data'}` : `${tf}: ${a.dir.toLowerCase()} · strength ${a.strength ?? 'N/A'}% (${a.strengthClass ?? 'N/A'}) · bull ${a.bull ?? 'N/A'}% / bear ${a.bear ?? 'N/A'}% / unresolved ${a.neutral ?? 'N/A'}% · coverage ${a.coverage}% · last close ${isoUtc(a.quality.lastCloseT !== null ? a.quality.lastCloseT * 1000 : null)}`; };
  const s: ReportSection[] = [
    { title: REPORT_SECTIONS[0], lines: items(b.sections.observation) },
    { title: REPORT_SECTIONS[1], lines: [b.classification, ...items(b.classificationWhy)] },
    { title: REPORT_SECTIONS[2], lines: items(b.sections.technical) },
    { title: REPORT_SECTIONS[3], lines: sel.map(tf => { const a = an.tfs[tf]; return `${tf}: ${a.strength === null ? 'N/A' : a.strength + '% · ' + a.strengthClass}`; }).concat(['Strength measures evidence, not a probability of profit.']) },
    { title: REPORT_SECTIONS[4], lines: sel.map(tf => { const a = an.tfs[tf]; const e = [...a.events].reverse().find(x => x.status === 'CONFIRMED'); return `${tf}: ${a.trend.toLowerCase()} · swings ${a.swings.filter(x => x.label).slice(-4).map(x => x.label).join(' ') || 'none'} · last break ${e ? e.type + ' ' + e.dir.toLowerCase() + ' @ ' + e.level + ' (' + isoUtc((e.t + TF_SEC[tf]) * 1000) + ')' : 'none'}`; }) },
    { title: REPORT_SECTIONS[5], lines: [an.overall.liquidity || 'N/A', ...an.liquidity.filter(l => l.status === 'UNTAKEN').slice(0, detail ? 12 : 5).map(l => `${l.kind} ${l.price} (${l.tf}, ${l.side === 'BUY_SIDE' ? 'buy-side' : 'sell-side'}, ${isoUtc(l.t * 1000)})`)] },
    { title: REPORT_SECTIONS[6], lines: sel.flatMap(tf => { const t = w.tech[tf]; if (!t) return []; if (!t.usable) return [`${tf}: ${t.reason}`]; return t.readings.filter(r => r.group === 'Trend' || r.group === 'Momentum' || r.group === 'Volatility').slice(0, detail ? 99 : 6).map(r => `${tf} ${r.label}: ${r.value} — ${r.interpretation} [${r.dir}]`); }) },
    { title: REPORT_SECTIONS[7], lines: [...items(b.sections.fundamental), ...w.fund.events.slice(0, detail ? 10 : 4).map(e => `${isoUtc(e.at)} · ${e.currency ?? e.country} · ${e.title} · impact ${e.impact} · relevance ${e.relevance} · ${e.source}`)] },
    { title: REPORT_SECTIONS[8], lines: [w.breadth && w.breadth.n ? `${w.inst.cls} H4 breadth (measured): ${w.breadth.bull}% bullish / ${w.breadth.bear}% bearish / ${w.breadth.neutral}% neutral across ${w.breadth.n} of ${w.breadth.of} instruments.` : 'Breadth not measured yet.', 'Positioning, risk-appetite and public sentiment sources are not connected (UNAVAILABLE).'] },
    { title: REPORT_SECTIONS[9], lines: [...sel.map(tfLine), ...items(b.sections.agreement)] },
    { title: REPORT_SECTIONS[10], lines: items(b.sections.conflicting) },
    { title: REPORT_SECTIONS[11], lines: b.scenarios.flatMap(sc => [`${sc.label}: ${sc.fit}`, ...(detail ? [...sc.confirmation.map(c => '  Confirmation: ' + c), ...sc.invalidation.map(c => '  Invalidation: ' + c)] : [])]).concat(['Scenarios are conditional frameworks — not predictions, targets or probabilities.']) },
    { title: REPORT_SECTIONS[12], lines: [`${an.overall.quality}: ${an.overall.qualityWhy}`, ...items(b.sections.uncertainty)] },
    { title: REPORT_SECTIONS[13], lines: items(b.sections.final) }
  ];
  const scope = kind === 'instrument' ? w.inst.id : w.inst.id + ' · ' + sel.join(', ');
  const inputs = b.dataSources.map(r => `${r.tf ? r.tf + ' ' : ''}${r.label} · ${r.source} · ${isoUtc(r.at)}`);
  const body = { at: now, kind, scope, title: `${REPORT_KIND_LABEL[kind]} report — ${scope}`, engineVersion: INTEL_ENGINE_VERSION, strategyEngineVersion: b.strategyEngineVersion, sections: s, inputs };
  return { ...body, id: 'rp-' + now.toString(36) + '-' + hashOf(body).slice(0, 6), hash: hashOf(body) };
}

export function marketReport(universe: readonly IntelInstrument[], core: CoreMap, cls: AssetClass | null, workups: readonly Workup[], now: number): Report {
  const list = universe.filter(i => !cls || i.cls === cls);
  const row = (i: IntelInstrument) => {
    if (!i.symbol) return `${i.id}: no provider`;
    const c = core[i.symbol] ?? {};
    return `${i.id}: ` + CORE_TFS.map(tf => `${tf} ${coreDir(c[tf])?.toLowerCase() ?? 'N/A'}`).join(' · ') + ` · H4 volatility ${coreVol(c.H4)?.toLowerCase() ?? 'N/A'}`;
  };
  const times = list.flatMap(i => (i.symbol ? CORE_TFS.map(tf => core[i.symbol as string]?.[tf]) : [])).filter(coreUsable).map(c => c.reading.analysedAt ?? 0).filter(t => t > 0);
  const b4 = breadth(universe, core, 'H4', cls ?? undefined), bD = breadth(universe, core, 'D1', cls ?? undefined);
  const wu = workups.filter(w => !cls || w.inst.cls === cls);
  const notFull = 'Not computed for multi-instrument reports: the full seven-timeframe analysis runs per instrument. ' + (wu.length ? 'Full analyses loaded this session: ' + wu.map(w => w.inst.id + ' ' + w.brief.classification).join('; ') + '.' : 'No full analysis loaded this session.');
  const s: ReportSection[] = [
    { title: REPORT_SECTIONS[0], lines: list.map(row) },
    { title: REPORT_SECTIONS[1], lines: wu.length ? wu.map(w => `${w.inst.id}: ${w.brief.classification} (${isoUtc(w.brief.at)})`) : [notFull] },
    { title: REPORT_SECTIONS[2], lines: ['Core-timeframe engine readings (H1, H4, D1) per instrument are listed under Market overview.'] },
    { title: REPORT_SECTIONS[3], lines: wu.length ? wu.map(w => `${w.inst.id}: ${w.brief.strength ?? 'N/A'}% · coverage ${w.brief.coverage}%`) : [notFull] },
    { title: REPORT_SECTIONS[4], lines: list.filter(i => i.symbol).map(i => `${i.id}: ${coreUsable(core[i.symbol as string]?.H4) ? (core[i.symbol as string]?.H4?.reading?.structure ?? 'N/A') : 'N/A'}`) },
    { title: REPORT_SECTIONS[5], lines: [notFull] },
    { title: REPORT_SECTIONS[6], lines: list.filter(i => i.symbol).map(i => { const r = core[i.symbol as string]?.H4; return coreUsable(r) ? `${i.id} H4: RSI ${r.reading.rsi?.toFixed?.(1) ?? 'N/A'} · MACD hist ${r.reading.macd?.histogram?.toPrecision?.(3) ?? 'N/A'}` : `${i.id} H4: N/A`; }) },
    { title: REPORT_SECTIONS[7], lines: ['See the instrument reports; the economic calendar is filtered per instrument.'] },
    { title: REPORT_SECTIONS[8], lines: [`H4 breadth: ${b4.n ? `${b4.bull}% bull / ${b4.bear}% bear / ${b4.neutral}% neutral (${b4.n}/${b4.of})` : 'not measured'}`, `D1 breadth: ${bD.n ? `${bD.bull}% bull / ${bD.bear}% bear / ${bD.neutral}% neutral (${bD.n}/${bD.of})` : 'not measured'}`] },
    { title: REPORT_SECTIONS[9], lines: list.filter(i => i.symbol).map(i => { const ds = CORE_TFS.map(tf => coreDir(core[i.symbol as string]?.[tf])); const read = ds.filter(Boolean); return `${i.id}: ${read.length ? (new Set(read).size === 1 ? 'aligned ' + (read[0] as string).toLowerCase() : 'mixed') : 'N/A'} across ${read.length}/3 core timeframes`; }) },
    { title: REPORT_SECTIONS[10], lines: list.filter(i => i.symbol && (() => { const ds = CORE_TFS.map(tf => coreDir(core[i.symbol as string]?.[tf])); return ds.includes('BULLISH') && ds.includes('BEARISH'); })()).map(i => `${i.id}: core timeframes disagree`) },
    { title: REPORT_SECTIONS[11], lines: ['Scenarios are built per instrument from the full analysis; see the instrument reports.'] },
    { title: REPORT_SECTIONS[12], lines: [`${times.length} usable core readings` + (times.length ? `, from ${isoUtc(Math.min(...times))} to ${isoUtc(Math.max(...times))}` : ''), ...list.filter(i => !i.symbol).map(i => `${i.id}: ${i.reason}`)] },
    { title: REPORT_SECTIONS[13], lines: [b4.n ? `Measured H4 breadth leans ${b4.bull !== null && b4.bear !== null && b4.bull > b4.bear ? 'bullish' : b4.bull !== null && b4.bear !== null && b4.bear > b4.bull ? 'bearish' : 'neither way'} across ${b4.n} instruments. This is a description of engine readings, not a forecast.` : 'No conclusion: no core readings are available yet.'] }
  ];
  const kind: ReportKind = cls ? 'class' : 'all';
  const scope = cls ?? 'All markets';
  const body = { at: now, kind, scope, title: `${REPORT_KIND_LABEL[kind]} report — ${scope}`, engineVersion: INTEL_ENGINE_VERSION, strategyEngineVersion: null, sections: s, inputs: ['Shared timeframe analysis (H1 / H4 / D1)'] };
  return { ...body, id: 'rp-' + now.toString(36) + '-' + hashOf(body).slice(0, 6), hash: hashOf(body) };
}

export function reportMarkdown(r: Report): string {
  const out = [`# ${r.title}`, '', `Generated ${isoUtc(r.at)} · intelligence engine ${r.engineVersion}` + (r.strategyEngineVersion ? ` · structure engine ${r.strategyEngineVersion}` : '') + ` · report ${r.id}`, '', `> ${INTEL_NOTICE}`, ''];
  r.sections.forEach((s, i) => { out.push(`## ${i + 1}. ${s.title}`, ''); for (const l of s.lines.length ? s.lines : ['N/A']) out.push('- ' + l); out.push(''); });
  out.push('## Inputs', '', ...r.inputs.map(x => '- ' + x), '');
  return out.join('\n');
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
export function readReports(storage: Pick<Storage, 'getItem'> | null): Report[] {
  try {
    const raw = JSON.parse(storage?.getItem(REPORTS_KEY) || '[]') as unknown;
    return Array.isArray(raw) ? raw.filter((r): r is Report => isObj(r) && typeof r.id === 'string' && typeof r.at === 'number' && Array.isArray(r.sections) && typeof r.hash === 'string') : [];
  } catch { return []; }
}
