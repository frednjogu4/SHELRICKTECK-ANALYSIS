/*
 * Schema validation of the structured intelligence output.
 *
 * Every brief is validated before it is rendered, stored in history or
 * exported, and again when it is read back from storage. A brief that fails is
 * never shown: the centre shows the validation errors instead. `crossCheck`
 * additionally verifies that the brief's numbers equal the engine's numbers,
 * so reasoning text can never stand in for (or contradict) a verified value.
 */
import type { Analysis } from '../strategy/types.ts';
import type { Brief } from './types.ts';
import { SCENARIO_LABEL, SUMMARY_CLASSES } from './types.ts';

const KINDS = ['FACT', 'INTERPRETATION', 'HYPOTHESIS', 'LIMITATION'];
const REF_KINDS = ['candles', 'indicator', 'structure', 'liquidity', 'news', 'calendar', 'quote', 'breadth', 'config'];
const TONES = ['bull', 'bear', 'neutral', 'warn'];
const FITS = ['SUPPORTED', 'PARTLY SUPPORTED', 'NOT SUPPORTED', 'CANNOT ASSESS'];
const TFS = ['D1', 'H4', 'H3', 'H1', 'M15', 'M5', 'M1'];
const SECTION_KEYS = ['observation', 'technical', 'fundamental', 'agreement', 'conflicting', 'uncertainty', 'final'];

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, max = 2000): v is string => typeof v === 'string' && v.length <= max;
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function checkRef(r: unknown, path: string, errs: string[]): void {
  if (!isObj(r)) { errs.push(path + ': not an object'); return; }
  if (!REF_KINDS.includes(r.kind as string)) errs.push(path + '.kind invalid');
  if (!str(r.label, 300)) errs.push(path + '.label invalid');
  if (!str(r.source, 300)) errs.push(path + '.source invalid');
  if (!(r.at === null || num(r.at))) errs.push(path + '.at must be a number or null');
  if (r.tf !== undefined && !TFS.includes(r.tf as string)) errs.push(path + '.tf invalid');
}
function checkItems(v: unknown, path: string, errs: string[], requireRefs: boolean): void {
  if (!Array.isArray(v)) { errs.push(path + ': not an array'); return; }
  if (v.length > 60) errs.push(path + ': too many items');
  v.forEach((it, i) => {
    const p = path + '[' + i + ']';
    if (!isObj(it)) { errs.push(p + ': not an object'); return; }
    if (!KINDS.includes(it.kind as string)) errs.push(p + '.kind invalid');
    if (!str(it.text, 1200) || !(it.text as string).trim()) errs.push(p + '.text invalid');
    if (it.tone !== undefined && !TONES.includes(it.tone as string)) errs.push(p + '.tone invalid');
    if (!Array.isArray(it.refs)) { errs.push(p + '.refs missing'); return; }
    (it.refs as unknown[]).forEach((r, j) => checkRef(r, p + '.refs[' + j + ']', errs));
    /* a FACT must be traceable to at least one input */
    if (requireRefs && it.kind === 'FACT' && !(it.refs as unknown[]).length && !/unavailable|no high-relevance|calendar unavailable/i.test(String(it.text))) errs.push(p + ': FACT without a data reference');
  });
}
const strList = (v: unknown, path: string, errs: string[]) => { if (!Array.isArray(v) || v.some(x => !str(x, 600))) errs.push(path + ': must be a list of strings'); };

export function validateBrief(v: unknown): { ok: true; brief: Brief } | { ok: false; errors: string[] } {
  const errs: string[] = [];
  if (!isObj(v)) return { ok: false, errors: ['brief is not an object'] };
  if (v.schema !== 'intel-brief-v1') errs.push('schema must be intel-brief-v1');
  for (const k of ['engineVersion', 'strategyEngineVersion', 'strategyConfigVersion', 'instrument', 'symbol', 'session', 'dir', 'hash']) if (!str(v[k], 200)) errs.push(k + ' invalid');
  if (!num(v.at) || (v.at as number) <= 0) errs.push('at invalid');
  if (!SUMMARY_CLASSES.includes(v.classification as never)) errs.push('classification not in the allowed set');
  if (!num(v.coverage) || (v.coverage as number) < 0 || (v.coverage as number) > 100) errs.push('coverage must be 0–100');
  if (!(v.strength === null || (num(v.strength) && (v.strength as number) >= 0 && (v.strength as number) <= 100))) errs.push('strength must be 0–100 or null');
  checkItems(v.classificationWhy, 'classificationWhy', errs, true);
  if (!Array.isArray(v.summary) || v.summary.some(r => !isObj(r) || !str(r.k, 80) || !str(r.v, 400))) errs.push('summary rows invalid');
  if (!isObj(v.sections)) errs.push('sections missing');
  else for (const k of SECTION_KEYS) checkItems((v.sections as Record<string, unknown>)[k], 'sections.' + k, errs, true);
  if (!Array.isArray(v.questions) || v.questions.length !== 12) errs.push('questions must hold the 12 reasoning questions');
  else v.questions.forEach((q, i) => { if (!isObj(q) || !str(q.q, 200)) errs.push('questions[' + i + '].q invalid'); else checkItems(q.a, 'questions[' + i + '].a', errs, true); });
  strList(v.invalidation, 'invalidation', errs);
  if (!Array.isArray(v.scenarios) || v.scenarios.length !== 6) errs.push('scenarios must hold six scenarios');
  else v.scenarios.forEach((s, i) => {
    const p = 'scenarios[' + i + ']';
    if (!isObj(s)) { errs.push(p + ' invalid'); return; }
    if (!Object.keys(SCENARIO_LABEL).includes(s.id as string)) errs.push(p + '.id invalid');
    if (!FITS.includes(s.fit as string)) errs.push(p + '.fit invalid');
    for (const k of ['supporting', 'conflicting', 'technical', 'economic']) checkItems(s[k], p + '.' + k, errs, true);
    for (const k of ['confirmation', 'invalidation', 'limitations']) strList(s[k], p + '.' + k, errs);
    /* scenarios carry no probabilities or price targets */
    const text = JSON.stringify(s);
    if (/\d+(\.\d+)?\s*%\s*(chance|probab|likel)/i.test(text) || /\b(probability|target price|take[- ]profit)\b/i.test(text.replace(/not a prediction, target or probability/gi, ''))) errs.push(p + ': probabilities or targets are not allowed');
  });
  if (!Array.isArray(v.dataSources)) errs.push('dataSources missing');
  else (v.dataSources as unknown[]).forEach((r, i) => checkRef(r, 'dataSources[' + i + ']', errs));
  return errs.length ? { ok: false, errors: errs.slice(0, 20) } : { ok: true, brief: v as unknown as Brief };
}

/** The brief's numbers must equal the engine's. */
export function crossCheck(b: Brief, an: Analysis): string[] {
  const errs: string[] = [];
  const o = an.overall;
  if (b.coverage !== o.coverage) errs.push(`coverage ${b.coverage} ≠ engine ${o.coverage}`);
  const s = o.bull !== null && o.bear !== null ? Math.max(o.bull, o.bear) : null;
  if (b.strength !== s) errs.push(`strength ${b.strength} ≠ engine ${s}`);
  if (b.symbol !== an.symbol) errs.push('symbol mismatch');
  if (b.strategyEngineVersion !== an.engineVersion) errs.push('engine version mismatch');
  return errs;
}
