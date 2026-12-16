/* Custom Formula Builder — the safe parser in ../formula.ts only (no eval, no code execution). */
import { fmt } from '../decimal.ts';
import { Reader, done } from '../core.ts';
import { CONSTS, FUNCS, FormulaError, runFormula } from '../formula.ts';
import type { CalcDef } from '../types.ts';

export const formulaBuilder: CalcDef = {
  id: 'formula', name: 'Custom formula builder', category: 'formula', version: 'formula@1',
  summary: 'Define variables, write a formula with + − × ÷ ^ and whitelisted functions, validate, run, save and reuse it. Arithmetic only — never code.',
  keywords: ['formula', 'custom', 'expression', 'builder', 'variables'],
  fields: [
    { key: 'name', label: 'Formula name', kind: 'text', def: 'Risk per pip', placeholder: 'used when you save it' },
    { key: 'vars', label: 'Variables (one per line: name = value or expression)', kind: 'textarea', def: 'balance = 10000\nrisk_pct = 1\nstop_pips = 25\npip_value = 10' },
    { key: 'expr', label: 'Formula', kind: 'text', def: 'balance * risk_pct / 100 / (stop_pips * pip_value)' },
    { key: 'dp', label: 'Display decimals', kind: 'number', def: '4', advanced: true }
  ],
  compute(v) {
    const r = new Reader(v);
    const name = r.text('name', 'Name', { max: 60 });
    const expr = r.text('expr', 'Formula', { required: true, max: 600 });
    const dp = r.int('dp', 'Display decimals', 0, 12) ?? 4;
    r.row({ label: 'Formula', value: expr || '—', unit: name || undefined });
    if (!r.ok) return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    try {
      const out = runFormula(expr, r.raw('vars'));
      for (const x of out.vars) r.row({ label: x.name, value: x.value.toString(), unit: x.expr !== x.value.toString() ? `= ${x.expr}` : undefined });
      return done(r, {
        formula: [expr, `Allowed functions: ${Object.keys(FUNCS).join(', ')} · constants: ${Object.keys(CONSTS).join(', ')}`],
        steps: [...out.vars.map(x => `${x.name} = ${x.expr} = ${x.value}`), `${expr} = ${out.value}`],
        results: [{ label: name || 'Result', value: fmt(out.value, dp), tone: 'gold', note: `full precision ${out.value.toSignificantDigits(20).toString()}` }, { label: 'Variables used', value: out.used.length ? out.used.join(', ') : 'none' }],
        interpretation: 'Evaluated by the lab’s own arithmetic parser with Decimal precision. Nothing in the formula can run code, read data or reach the network.',
        assumptions: ['Operator precedence: ^ (right-associative), then unary −, then × ÷, then + −.']
      });
    } catch (e) {
      r.error(e instanceof FormulaError ? e.message : 'The formula could not be evaluated.');
      return done(r, { formula: [expr], steps: [], results: [], interpretation: '' });
    }
  }
};

export const FORMULA_CALCS: readonly CalcDef[] = [formulaBuilder];
