/*
 * Calculator Lab — shared types.
 *
 * Education and simulation only: every calculator is arithmetic on supplied or
 * clearly-sourced inputs. Nothing in src/calclab can place, modify or close an
 * order, and no result is a recommendation, a forecast or a probability of profit.
 */
import type { MsSeries, MsTf } from '../marketstate/types.ts';
import type { ContractSpec } from '../paper/types.ts';
import type { PaperRead } from './paperhistory.ts';

export type CategoryId =
  | 'math' | 'risk' | 'sizing' | 'indicators' | 'volatility' | 'levels' | 'pips'
  | 'pnl' | 'structure' | 'portfolio' | 'scenario' | 'formula';

export const CATEGORIES: readonly { readonly id: CategoryId; readonly label: string; readonly icon: string }[] = [
  { id: 'math', label: 'Trading Mathematics', icon: 'calc' },
  { id: 'risk', label: 'Risk & Reward Analysis', icon: 'scale' },
  { id: 'sizing', label: 'Position Sizing Education', icon: 'size' },
  { id: 'indicators', label: 'Technical Indicators', icon: 'wave' },
  { id: 'volatility', label: 'Market Volatility', icon: 'vol' },
  { id: 'levels', label: 'Fibonacci & Price Levels', icon: 'fib' },
  { id: 'pips', label: 'Currency & Pip Mathematics', icon: 'fx' },
  { id: 'pnl', label: 'Profit & Loss Simulation', icon: 'pnl' },
  { id: 'structure', label: 'Market Structure Measurements', icon: 'structure' },
  { id: 'portfolio', label: 'Portfolio & Performance Analytics', icon: 'portfolio' },
  { id: 'scenario', label: 'Historical Scenario Testing', icon: 'history' },
  { id: 'formula', label: 'Custom Formula Builder', icon: 'formula' }
];

export type Tone = 'bull' | 'bear' | 'gold' | 'muted' | 'warn' | 'neutral';
export interface Row { readonly label: string; readonly value: string; readonly unit?: string | undefined; readonly tone?: Tone | undefined; readonly note?: string | undefined }

export type ChartSpec =
  | { readonly kind: 'levels'; readonly digits: number; readonly levels: readonly { readonly label: string; readonly price: number; readonly tone: Tone }[]; readonly ref?: number | null | undefined; readonly bars?: readonly { readonly t: number; readonly o: number; readonly h: number; readonly l: number; readonly c: number }[] | undefined }
  | { readonly kind: 'line'; readonly digits: number; readonly series: readonly { readonly label: string; readonly color: string; readonly points: readonly (number | null)[]; readonly pane?: number | undefined }[]; readonly xLabels: readonly string[]; readonly hlines?: readonly { readonly y: number; readonly label: string; readonly pane?: number | undefined }[] | undefined }
  | { readonly kind: 'bars'; readonly unit: string; readonly digits: number; readonly bars: readonly { readonly label: string; readonly value: number | null; readonly tone: Tone }[] };

export interface DataSource { readonly provider: string; readonly at: number | null; readonly status: string; readonly detail?: string | undefined }

export interface CalcResult {
  readonly ok: boolean;
  /** Validation errors (nothing is computed while there are any). */
  readonly errors: readonly string[];
  /** Data still loading (not an error). */
  readonly pending?: string | undefined;
  readonly inputs: readonly Row[];
  readonly formula: readonly string[];
  readonly steps: readonly string[];
  /** The first row is the headline result. */
  readonly results: readonly Row[];
  readonly interpretation: string;
  readonly quality: { readonly missing: readonly string[]; readonly assumptions: readonly string[]; readonly limitations: readonly string[] };
  readonly rounding: string;
  readonly chart?: ChartSpec | undefined;
  readonly table?: { readonly head: readonly string[]; readonly rows: readonly (readonly string[])[] } | undefined;
  readonly sources?: readonly DataSource[] | undefined;
  readonly instrument?: string | null | undefined;
  readonly tf?: string | null | undefined;
}

export interface FieldDef {
  readonly key: string;
  readonly label: string;
  readonly kind: 'number' | 'select' | 'text' | 'textarea' | 'instrument' | 'tf';
  readonly def: string;
  readonly options?: readonly { readonly value: string; readonly label: string }[] | undefined;
  readonly unit?: string | undefined;
  readonly help?: string | undefined;
  readonly advanced?: boolean | undefined;
  readonly placeholder?: string | undefined;
  /** Instrument fields: “none” is allowed. */
  readonly optional?: boolean | undefined;
  /** Shown only when this returns true for the current values. */
  readonly showIf?: ((v: Values) => boolean) | undefined;
}

export type Values = Readonly<Record<string, string>>;

export interface MsInstrumentInfo { readonly symbol: string; readonly name: string; readonly digits: number; readonly category: string; readonly candles: boolean }

export interface QuoteInfo { readonly price: number | null; readonly at: number; readonly state: 'LIVE' | 'DELAYED' | 'STALE' | 'UNAVAILABLE'; readonly provider: string }

export interface SpecInfo {
  readonly spec: ContractSpec | null;
  /** 'standard' = the app's standard contract table (an assumption, not your broker's specification). */
  readonly source: 'standard' | 'none';
  readonly note: string;
  readonly kind: 'forex' | 'metal' | 'index' | 'crypto' | 'energy' | 'equity' | 'synthetic' | 'other';
}

export interface CalcCtx {
  readonly now: number;
  instruments(): readonly MsInstrumentInfo[];
  instrument(symbol: string): MsInstrumentInfo | null;
  spec(symbol: string): SpecInfo;
  quote(symbol: string): QuoteInfo;
  /** Closed-candle series from the app's history path (LOADING until requested and received). */
  series(symbol: string, tf: MsTf): MsSeries;
  readonly formulas: readonly SavedFormula[];
  /** Closed simulated trades of the Paper Trading ledger (read-only). */
  paperHistory(): PaperRead;
}

export interface CalcDef {
  readonly id: string;
  readonly name: string;
  readonly category: CategoryId;
  readonly summary: string;
  readonly keywords: readonly string[];
  /** Formula version: recorded with every history entry so a result can be reproduced. */
  readonly version: string;
  readonly fields: readonly FieldDef[];
  /** Candle series this calculation needs for the current values. */
  readonly needs?: ((v: Values) => readonly { readonly symbol: string; readonly tf: MsTf }[]) | undefined;
  compute(v: Values, ctx: CalcCtx): CalcResult;
}

export interface SavedFormula { readonly id: string; readonly name: string; readonly expr: string; readonly vars: string; readonly at: number }

export interface HistoryEntry {
  readonly id: string;
  readonly calcId: string;
  readonly calcName: string;
  readonly version: string;
  readonly inputs: Values;
  readonly inputRows: readonly Row[];
  readonly results: readonly Row[];
  readonly instrument: string | null;
  readonly tf: string | null;
  readonly sources: readonly DataSource[];
  readonly at: number;
  readonly favourite: boolean;
}

export interface Template { readonly id: string; readonly name: string; readonly calcId: string; readonly inputs: Values; readonly at: number }
