/*
 * Strategy configuration: every rule the engine applies is a field here, so an
 * analysis can be reproduced exactly from (candles, config). The version is a
 * hash of the canonical config: any change produces a new version.
 */
import type { ComponentId, Tf } from './types.ts';
import { COMPONENTS, TFS } from './types.ts';

export interface StrategyConfig {
  /** Pivot strength: a swing high needs this many lower highs on each side (external structure). */
  readonly swingStrength: number;
  /** Pivot strength for internal structure (smaller swings inside the external leg). */
  readonly internalSwingStrength: number;
  /** A BOS needs a candle CLOSE beyond the swing (true) — or a wick (false, not recommended). */
  readonly bosCloseConfirm: boolean;
  /** Minimum distance beyond the swing for a break, in ATR. */
  readonly bosMinAtr: number;
  /** CHOCH uses the same close rule; this is its minimum break in ATR. */
  readonly chochMinAtr: number;
  /** Equal highs/lows: two swings within this many ATR. */
  readonly equalTolAtr: number;
  /** Bars a sweep or break stays "recent" for scoring. */
  readonly recentBars: number;
  /** Order block: the break leg must travel at least this many ATR. */
  readonly obDisplacementAtr: number;
  /** Fair value gap: minimum gap size in ATR. */
  readonly fvgMinAtr: number;
  /** FVG / OB counts as current within this many ATR of price. */
  readonly zoneNearAtr: number;
  readonly emaFast: number;
  readonly emaSlow: number;
  readonly emaTrend: number;
  readonly rsiPeriod: number;
  readonly atrPeriod: number;
  readonly rsiBull: number;
  readonly rsiBear: number;
  /** Component weights, % — must total 100. */
  readonly componentWeights: Readonly<Record<ComponentId, number>>;
  /** Timeframe weights for the overall score, % — must total 100. */
  readonly tfWeights: Readonly<Record<Tf, number>>;
  /** Below this share of evaluated evidence (%), a timeframe shows N/A. */
  readonly minCoverage: number;
  /** Closed candles a timeframe needs before it is analysed. */
  readonly minBars: number;
  /** A timeframe is stale when its newest closed candle is older than this many periods (plus closures — see candles.ts). */
  readonly freshnessPeriods: number;
  /** Dominant direction needs at least this many points more than the other side. */
  readonly directionMargin: number;
}

export const DEFAULT_CONFIG: StrategyConfig = Object.freeze({
  swingStrength: 3,
  internalSwingStrength: 1,
  bosCloseConfirm: true,
  bosMinAtr: 0.05,
  chochMinAtr: 0.05,
  equalTolAtr: 0.1,
  recentBars: 20,
  obDisplacementAtr: 1.5,
  fvgMinAtr: 0.15,
  zoneNearAtr: 3,
  emaFast: 20,
  emaSlow: 50,
  emaTrend: 200,
  rsiPeriod: 14,
  atrPeriod: 14,
  rsiBull: 55,
  rsiBear: 45,
  componentWeights: Object.freeze({ trend: 20, structure: 20, breaks: 15, liquidity: 15, zones: 10, momentum: 10, candle: 10 }),
  tfWeights: Object.freeze({ D1: 25, H4: 20, H3: 15, H1: 15, M15: 10, M5: 10, M1: 5 }),
  minCoverage: 60,
  minBars: 60,
  freshnessPeriods: 3,
  directionMargin: 15
});

interface NumRule { readonly min: number; readonly max: number; readonly int?: boolean; readonly label: string }
export const NUM_RULES: Readonly<Record<Exclude<keyof StrategyConfig, 'bosCloseConfirm' | 'componentWeights' | 'tfWeights'>, NumRule>> = {
  swingStrength: { min: 2, max: 10, int: true, label: 'Swing sensitivity (external pivot strength)' },
  internalSwingStrength: { min: 1, max: 5, int: true, label: 'Internal swing pivot strength' },
  bosMinAtr: { min: 0, max: 2, label: 'BOS minimum break (ATR)' },
  chochMinAtr: { min: 0, max: 2, label: 'CHOCH minimum break (ATR)' },
  equalTolAtr: { min: 0.01, max: 1, label: 'Equal highs / lows tolerance (ATR)' },
  recentBars: { min: 3, max: 100, int: true, label: 'Recent window (bars)' },
  obDisplacementAtr: { min: 0.5, max: 5, label: 'Order block displacement (ATR)' },
  fvgMinAtr: { min: 0.01, max: 2, label: 'FVG minimum size (ATR)' },
  zoneNearAtr: { min: 0.5, max: 20, label: 'Zone relevance distance (ATR)' },
  emaFast: { min: 2, max: 100, int: true, label: 'EMA fast period' },
  emaSlow: { min: 5, max: 200, int: true, label: 'EMA slow period' },
  emaTrend: { min: 50, max: 400, int: true, label: 'EMA trend period' },
  rsiPeriod: { min: 2, max: 50, int: true, label: 'RSI period' },
  atrPeriod: { min: 2, max: 50, int: true, label: 'ATR period' },
  rsiBull: { min: 50, max: 80, label: 'RSI bullish momentum above' },
  rsiBear: { min: 20, max: 50, label: 'RSI bearish momentum below' },
  minCoverage: { min: 30, max: 100, int: true, label: 'Minimum evidence coverage (%)' },
  minBars: { min: 30, max: 300, int: true, label: 'Minimum closed candles per timeframe' },
  freshnessPeriods: { min: 1, max: 20, int: true, label: 'Data freshness (periods)' },
  directionMargin: { min: 0, max: 50, int: true, label: 'Direction margin (points)' }
};

const sum = (o: Readonly<Record<string, number>>) => Object.values(o).reduce((a, b) => a + b, 0);

/** Every problem with a config; empty = valid. */
export function validateConfig(c: StrategyConfig): string[] {
  const errs: string[] = [];
  for (const [k, r] of Object.entries(NUM_RULES) as [keyof typeof NUM_RULES, NumRule][]) {
    const v = c[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < r.min || v > r.max || (r.int && !Number.isInteger(v))) errs.push(`${r.label} must be ${r.int ? 'a whole number ' : ''}between ${r.min} and ${r.max}.`);
  }
  if (typeof c.bosCloseConfirm !== 'boolean') errs.push('Candle-close confirmation must be on or off.');
  if (c.emaFast >= c.emaSlow) errs.push('EMA fast period must be shorter than the slow period.');
  if (c.emaSlow >= c.emaTrend) errs.push('EMA slow period must be shorter than the trend period.');
  if (c.internalSwingStrength >= c.swingStrength) errs.push('Internal swing strength must be smaller than the external swing strength.');
  if (c.rsiBear >= c.rsiBull) errs.push('RSI bearish threshold must be below the bullish threshold.');
  for (const id of COMPONENTS) { const w = c.componentWeights?.[id]; if (typeof w !== 'number' || !Number.isFinite(w) || w < 0 || w > 100) errs.push(`Component weight "${id}" must be 0–100.`); }
  for (const tf of TFS) { const w = c.tfWeights?.[tf]; if (typeof w !== 'number' || !Number.isFinite(w) || w < 0 || w > 100) errs.push(`Timeframe weight ${tf} must be 0–100.`); }
  if (c.componentWeights && Math.abs(sum(c.componentWeights) - 100) > 1e-9) errs.push(`Component weights total ${round(sum(c.componentWeights))}% — they must total 100%.`);
  if (c.tfWeights && Math.abs(sum(c.tfWeights) - 100) > 1e-9) errs.push(`Timeframe weights total ${round(sum(c.tfWeights))}% — they must total 100%.`);
  return errs;
}
const round = (v: number) => Math.round(v * 100) / 100;

/** A config from storage / a form: unknown or invalid input falls back to the defaults, never half-applied. */
export function sanitizeConfig(raw: unknown): { config: StrategyConfig; errors: string[] } {
  if (!raw || typeof raw !== 'object') return { config: DEFAULT_CONFIG, errors: [] };
  const r = raw as Record<string, unknown>;
  const pick = <T,>(k: string, d: T): T => (k in r ? r[k] as T : d);
  const merged: StrategyConfig = {
    ...DEFAULT_CONFIG,
    ...Object.fromEntries(Object.keys(NUM_RULES).map(k => [k, pick(k, (DEFAULT_CONFIG as unknown as Record<string, number>)[k])])),
    bosCloseConfirm: pick('bosCloseConfirm', DEFAULT_CONFIG.bosCloseConfirm),
    componentWeights: { ...DEFAULT_CONFIG.componentWeights, ...(typeof r.componentWeights === 'object' && r.componentWeights ? r.componentWeights as Record<ComponentId, number> : {}) },
    tfWeights: { ...DEFAULT_CONFIG.tfWeights, ...(typeof r.tfWeights === 'object' && r.tfWeights ? r.tfWeights as Record<Tf, number> : {}) }
  } as StrategyConfig;
  const errors = validateConfig(merged);
  return errors.length ? { config: DEFAULT_CONFIG, errors } : { config: merged, errors: [] };
}

/** Canonical JSON (sorted keys) — the input of the version hash and of reproduction. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v as object).sort().map(k => JSON.stringify(k) + ':' + canonical((v as Record<string, unknown>)[k])).join(',') + '}';
  return JSON.stringify(v ?? null);
}

/** FNV-1a 32-bit, hex. Deterministic across browsers; used for versions and reproduction checks (not security). */
export function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

export function configVersion(c: StrategyConfig): string { return 'cfg-' + fnv(canonical(c)); }

/** Field-by-field differences, for the audit log. */
export function configDiff(a: StrategyConfig, b: StrategyConfig): string[] {
  const out: string[] = [];
  for (const k of Object.keys(NUM_RULES) as (keyof typeof NUM_RULES)[]) if (a[k] !== b[k]) out.push(`${NUM_RULES[k].label}: ${a[k]} → ${b[k]}`);
  if (a.bosCloseConfirm !== b.bosCloseConfirm) out.push(`Candle-close confirmation: ${a.bosCloseConfirm ? 'on' : 'off'} → ${b.bosCloseConfirm ? 'on' : 'off'}`);
  for (const id of COMPONENTS) if (a.componentWeights[id] !== b.componentWeights[id]) out.push(`Weight ${id}: ${a.componentWeights[id]}% → ${b.componentWeights[id]}%`);
  for (const tf of TFS) if (a.tfWeights[tf] !== b.tfWeights[tf]) out.push(`Weight ${tf}: ${a.tfWeights[tf]}% → ${b.tfWeights[tf]}%`);
  return out;
}
