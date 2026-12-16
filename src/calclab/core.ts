/*
 * Calculator building blocks: validated input reading and the uniform result
 * structure (INPUTS · FORMULA · CALCULATION · RESULT · INTERPRETATION · DATA QUALITY).
 */
import { Dec, ROUNDING_NOTE, fmt, parseDec } from './decimal.ts';
import type { CalcResult, ChartSpec, DataSource, Row, Values } from './types.ts';

export interface NumOpts {
  readonly unit?: string;
  /** Strictly greater than. */
  readonly gt?: number;
  /** Greater or equal. */
  readonly min?: number;
  readonly max?: number;
  readonly nonzero?: boolean;
  readonly int?: boolean;
  readonly optional?: boolean;
  /** Display decimals for the input row (default: as typed). */
  readonly dp?: number;
}

/** Collects validated inputs and their display rows. */
export class Reader {
  readonly errors: string[] = [];
  readonly rows: Row[] = [];
  private readonly v: Values;
  constructor(v: Values) { this.v = v; }

  raw(key: string): string { return String(this.v[key] ?? '').trim(); }

  num(key: string, label: string, o: NumOpts = {}): Dec | null {
    const text = this.raw(key);
    if (!text) {
      if (!o.optional) this.errors.push(`${label}: a value is required.`);
      else this.rows.push({ label, value: '—', unit: 'not supplied' });
      return null;
    }
    const d = parseDec(text);
    if (!d) { this.errors.push(`${label}: “${text.slice(0, 24)}” is not a number.`); return null; }
    if (o.gt !== undefined && !d.gt(o.gt)) this.errors.push(`${label}: must be greater than ${o.gt}.`);
    else if (o.min !== undefined && d.lt(o.min)) this.errors.push(`${label}: must be at least ${o.min}.`);
    else if (o.max !== undefined && d.gt(o.max)) this.errors.push(`${label}: must be at most ${o.max}.`);
    else if (o.nonzero && d.isZero()) this.errors.push(`${label}: must not be zero.`);
    else if (o.int && !d.isInteger()) this.errors.push(`${label}: must be a whole number.`);
    this.rows.push({ label, value: o.dp !== undefined ? fmt(d, o.dp) : d.toString(), unit: o.unit });
    return d;
  }

  /** A whole number for periods / counts (as a JS number). */
  int(key: string, label: string, min: number, max: number): number | null {
    const d = this.num(key, label, { min, max, int: true });
    return d && d.isInteger() && d.gte(min) && d.lte(max) ? d.toNumber() : null;
  }

  pick<T extends string>(key: string, label: string, allowed: readonly T[], show?: (x: T) => string): T {
    const r = this.raw(key) as T;
    const x = allowed.includes(r) ? r : (allowed[0] as T);
    this.rows.push({ label, value: show ? show(x) : x });
    return x;
  }

  text(key: string, label: string, opts: { required?: boolean; max?: number } = {}): string {
    const t = this.raw(key).slice(0, opts.max ?? 2000);
    if (opts.required && !t) this.errors.push(`${label}: required.`);
    return t;
  }

  row(r: Row): void { this.rows.push(r); }
  error(msg: string): void { this.errors.push(msg); }
  get ok(): boolean { return this.errors.length === 0; }
}

export interface Done {
  readonly formula: readonly string[];
  readonly steps: readonly string[];
  readonly results: readonly Row[];
  readonly interpretation: string;
  readonly assumptions?: readonly string[];
  readonly limitations?: readonly string[];
  readonly missing?: readonly string[];
  readonly chart?: ChartSpec | undefined;
  readonly table?: CalcResult['table'];
  readonly sources?: readonly DataSource[];
  readonly instrument?: string | null;
  readonly tf?: string | null;
  readonly rounding?: string;
}

export function done(r: Reader, d: Done): CalcResult {
  if (!r.ok) return failed(r, d.formula);
  return {
    ok: true, errors: [], inputs: r.rows, formula: d.formula, steps: d.steps, results: d.results, interpretation: d.interpretation,
    quality: { missing: d.missing ?? [], assumptions: d.assumptions ?? [], limitations: d.limitations ?? [] },
    rounding: d.rounding ?? ROUNDING_NOTE, chart: d.chart, table: d.table, sources: d.sources, instrument: d.instrument ?? null, tf: d.tf ?? null
  };
}

export function failed(r: Reader, formula: readonly string[] = [], extra: Partial<CalcResult> = {}): CalcResult {
  return {
    ok: false, errors: r.errors.length ? r.errors : ['The calculation could not be completed.'], inputs: r.rows, formula, steps: [], results: [], interpretation: '',
    quality: { missing: [], assumptions: [], limitations: [] }, rounding: ROUNDING_NOTE, ...extra
  };
}

export function pending(r: Reader, formula: readonly string[], why: string, sources: readonly DataSource[] = []): CalcResult {
  return { ok: false, errors: [], pending: why, inputs: r.rows, formula, steps: [], results: [], interpretation: '', quality: { missing: [], assumptions: [], limitations: [] }, rounding: ROUNDING_NOTE, sources };
}

/** Tone of a signed number. */
export const toneOf = (d: Dec | number | null): Row['tone'] => {
  if (d === null) return 'muted';
  const x = typeof d === 'number' ? d : d.toNumber();
  return x > 0 ? 'bull' : x < 0 ? 'bear' : 'neutral';
};

export const pct = (d: Dec | null, dp = 2, sign = true): string => (d === null ? 'N/A' : fmt(d, dp, { sign }) + '%');
export const ONE = new Dec(1);
export const HUNDRED = new Dec(100);
