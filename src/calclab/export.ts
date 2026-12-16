/* Copy / export formats for results and history. Every export carries the formula version and inputs, so it can be reproduced. */
import { CALCLAB_VERSION } from './registry.ts';
import type { CalcDef, CalcResult, HistoryEntry, Values } from './types.ts';

const iso = (t: number | null | undefined) => (t ? new Date(t).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : 'N/A');
const csvCell = (v: unknown) => {
  let s = String(v ?? '');
  /* spreadsheet formula injection guard */
  if (/^[=+\-@\t\r]/.test(s) && !/^[-+]?\d/.test(s)) s = "'" + s;
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function resultText(calc: CalcDef, res: CalcResult, at: number): string {
  const L: string[] = [`${calc.name} — ${calc.version} (${CALCLAB_VERSION})`, `Calculated ${iso(at)} · EDUCATIONAL / HYPOTHETICAL — not an order or advice`, ''];
  L.push('INPUTS'); res.inputs.forEach(r => L.push(`  ${r.label}: ${r.value}${r.unit ? ' ' + r.unit : ''}`));
  L.push('FORMULA'); res.formula.forEach(f => L.push('  ' + f));
  L.push('CALCULATION'); res.steps.forEach(s => L.push('  ' + s));
  L.push('RESULT'); res.results.forEach(r => L.push(`  ${r.label}: ${r.value}${r.unit ? ' ' + r.unit : ''}${r.note ? ` (${r.note})` : ''}`));
  if (res.interpretation) { L.push('INTERPRETATION'); L.push('  ' + res.interpretation); }
  L.push('DATA QUALITY');
  [...res.quality.missing.map(x => 'Missing: ' + x), ...res.quality.assumptions.map(x => 'Assumption: ' + x), ...res.quality.limitations.map(x => 'Limitation: ' + x), 'Rounding: ' + res.rounding].forEach(x => L.push('  ' + x));
  (res.sources ?? []).forEach(s => L.push(`  Source: ${s.provider} · ${s.status} · ${iso(s.at)}${s.detail ? ' · ' + s.detail : ''}`));
  return L.join('\n');
}

export function resultJson(calc: CalcDef, values: Values, res: CalcResult, at: number): string {
  return JSON.stringify({ app: 'SHELRICKTECK Calculator Lab', engine: CALCLAB_VERSION, calculator: calc.id, name: calc.name, formulaVersion: calc.version, calculatedAt: new Date(at).toISOString(), label: 'EDUCATIONAL / HYPOTHETICAL', inputs: values, result: res }, null, 2);
}

export function resultCsv(calc: CalcDef, res: CalcResult, at: number): string {
  const rows: unknown[][] = [['section', 'label', 'value', 'unit', 'note'], ['meta', 'calculator', calc.name, calc.version, iso(at)]];
  res.inputs.forEach(r => rows.push(['input', r.label, r.value, r.unit ?? '', '']));
  res.results.forEach(r => rows.push(['result', r.label, r.value, r.unit ?? '', r.note ?? '']));
  res.formula.forEach(f => rows.push(['formula', '', f, '', '']));
  res.steps.forEach(s => rows.push(['step', '', s, '', '']));
  if (res.table) { rows.push(['table', ...res.table.head]); res.table.rows.forEach(r => rows.push(['table', ...r])); }
  (res.sources ?? []).forEach(s => rows.push(['source', s.provider, s.status, iso(s.at), s.detail ?? '']));
  return rows.map(r => r.map(csvCell).join(',')).join('\n');
}

export function historyCsv(entries: readonly HistoryEntry[]): string {
  const rows: unknown[][] = [['time_utc', 'calculator', 'formula_version', 'instrument', 'tf', 'headline', 'headline_value', 'inputs_json', 'sources']];
  for (const h of entries) rows.push([iso(h.at), h.calcName, h.version, h.instrument ?? '', h.tf ?? '', h.results[0]?.label ?? '', h.results[0]?.value ?? '', JSON.stringify(h.inputs), h.sources.map(s => `${s.provider} ${s.status} ${iso(s.at)}`).join(' | ')]);
  return rows.map(r => r.map(csvCell).join(',')).join('\n');
}

export function historyJson(entries: readonly HistoryEntry[]): string {
  return JSON.stringify({ app: 'SHELRICKTECK Calculator Lab', engine: CALCLAB_VERSION, exportedAt: new Date().toISOString(), entries }, null, 2);
}
