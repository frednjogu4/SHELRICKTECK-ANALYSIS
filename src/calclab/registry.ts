/* The calculator library: every calculator, its category and formula version, in one list. */
import { FORMULA_CALCS } from './calculators/formula.ts';
import { INDICATOR_CALCS } from './calculators/indicators.ts';
import { LEVEL_CALCS } from './calculators/levels.ts';
import { MATH_CALCS } from './calculators/math.ts';
import { PIP_CALCS, PNL_CALCS } from './calculators/pnl.ts';
import { PORTFOLIO_CALCS } from './calculators/portfolio.ts';
import { RISK_CALCS, SIZING_CALCS } from './calculators/risk.ts';
import { SCENARIO_CALCS } from './calculators/scenario.ts';
import { STRUCTURE_CALCS } from './calculators/structure.ts';
import { VOL_CALCS } from './calculators/volatility.ts';
import { CATEGORIES, type CalcDef, type CategoryId, type Values } from './types.ts';

export const CALCLAB_VERSION = 'calclab-1.0.0';

export const CALCULATORS: readonly CalcDef[] = [
  ...MATH_CALCS, ...RISK_CALCS, ...SIZING_CALCS, ...INDICATOR_CALCS, ...VOL_CALCS, ...LEVEL_CALCS,
  ...PIP_CALCS, ...PNL_CALCS, ...STRUCTURE_CALCS, ...PORTFOLIO_CALCS, ...SCENARIO_CALCS, ...FORMULA_CALCS
];

const BY_ID = new Map(CALCULATORS.map(c => [c.id, c] as const));
export const calcById = (id: string): CalcDef | null => BY_ID.get(id) ?? null;
export const calcsIn = (cat: CategoryId): CalcDef[] => CALCULATORS.filter(c => c.category === cat);
export const categoryLabel = (cat: CategoryId): string => CATEGORIES.find(c => c.id === cat)?.label ?? cat;

/** Default values of a calculator's fields. */
export function defaults(c: CalcDef): Values { return Object.fromEntries(c.fields.map(f => [f.key, f.def])); }

/** Library search: name, summary, keywords and category (all words must match). */
export function searchCalcs(q: string): CalcDef[] {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
  if (!words.length) return [...CALCULATORS];
  return CALCULATORS.filter(c => {
    const hay = `${c.name} ${c.summary} ${c.keywords.join(' ')} ${categoryLabel(c.category)}`.toLowerCase();
    return words.every(w => hay.includes(w));
  });
}
