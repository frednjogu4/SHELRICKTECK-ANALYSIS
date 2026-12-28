/* Types of the pure terminal model for the TypeScript scanner (src/sniperdesk/scanner.ts). */
import type { SniperDecision } from './sniperdesk/decision.ts';
import type { MaStrategy } from '../server/lib/mastrategy.js';
export type Tone = 'good' | 'bad' | 'warn' | 'gold' | 'muted';
export interface SignalInput { readonly display: string; readonly symbol: string; readonly category: string; readonly tf: string; readonly status: string; readonly error: string; readonly decision: SniperDecision | null; readonly analysis: unknown; readonly picked: boolean; readonly order?: number }
export interface SignalRow {
  readonly order: number | null;
  readonly display: string; readonly symbol: string; readonly category: string; readonly tf: string; readonly picked: boolean; readonly decision: SniperDecision | null;
  readonly side: 'BUY' | 'SELL' | 'WAIT' | null; readonly held: 'BUY' | 'SELL' | null; readonly state: 'ACTIVE' | 'WAIT' | 'SCANNING' | 'STALE' | 'UNAVAILABLE';
  readonly stale: boolean; readonly score: number | null; readonly scoreText: string; readonly lean: number; readonly closedAt: number | null; readonly expiresAt: number | null;
  readonly ageMs: number | null; readonly data: string; readonly reason: string; readonly rank?: number;
}
export interface LadderStep { readonly tf: string; readonly label: string; readonly bias: 'UP' | 'DOWN' | 'FLAT' | null; readonly trend: string; readonly rsi: number | null; readonly closedAt: number | null; readonly ageMs: number | null; readonly data: string; readonly status: string; readonly detail: string; readonly maStrategy?: MaStrategy | null }
export interface Ladder { readonly steps: readonly LadderStep[]; readonly up: number; readonly down: number; readonly flat: number; readonly available: number; readonly total: number; readonly direction: 'UP' | 'DOWN' | 'MIXED' | null; readonly words: string }
export interface EvidenceRow { readonly key: string; readonly name: string; readonly value: string; readonly detail: string; readonly label: string; readonly tone: Tone }
export const TERMINAL_TFS: readonly string[];
export const TF_LABEL: Readonly<Record<string, string>>;
export const RANK_RULE: string;
export const FILTERS: { readonly status: readonly (readonly [string, string])[]; readonly freshness: readonly (readonly [string, string])[] };
export function signalRow(result: SignalInput, now: number): SignalRow;
export function rankSignals(rows: readonly SignalRow[]): SignalRow[];
export function signalFreshness(row: SignalRow): 'CURRENT' | 'STALE' | 'PENDING' | 'UNAVAILABLE';
export function filterSignals(rows: readonly SignalRow[], filter: { status?: string; freshness?: string; category?: string; search?: string }): SignalRow[];
export function timeframeLadder(analyses: Readonly<Record<string, unknown>>, now: number): Ladder;
export function indicatorEvidence(analysis: unknown): { readonly source: string | null; readonly candleCount: number | null; readonly closedAt: number | null; readonly maStrategy?: MaStrategy | null; readonly rows: readonly EvidenceRow[] };
export interface RiskSpec { readonly tickSize?: number | null; readonly tickValue?: number | null; readonly tickValueLoss?: number | null; readonly volumeMin?: number | null; readonly volumeMax?: number | null; readonly volumeStep?: number | null }
export interface RiskPlan {
  readonly status: 'ESTIMATE' | 'DATA UNAVAILABLE'; readonly reason?: string; readonly side?: 'BUY' | 'SELL'; readonly distance?: number; readonly rr?: number;
  readonly inputs?: { readonly entry: number; readonly stop: number; readonly riskAmount: number | null }; readonly volume?: number; readonly unitsNote?: string; readonly lots?: number | null; readonly lotsReason?: string;
  readonly capped?: boolean; readonly allowedLots?: number; readonly lossPerLot?: number | null; readonly lossAtStop?: number | null; readonly gainAtTarget?: number | null;
}
export interface RiskBudget { readonly amount: number | null; readonly pct: number | null; readonly basis: number | null; readonly source: 'ACCOUNT_EQUITY' | 'PLANNING_CAPITAL' | 'UNKNOWN'; readonly capped: boolean }
export const MIN_SAMPLE: number;
export const LOT_CAP: number;
export function levelText(value: number | null): string;
export function levelValue(value: number | null, reference?: number | null): number | null;
export function againstSignal(row: SignalRow, evidence: { readonly rows: readonly EvidenceRow[] }): string[];
export function riskPlan(input: { side: string | null; entry: number | null; stop: number | null; target: number | null; riskAmount: number | null; spec?: RiskSpec | null; lotCap?: number; quoteCurrency?: string | null; accountCurrency?: string | null }): RiskPlan;
export function riskBudget(input: { equity: number | null; startingCapital: number; riskPct: number; bridgeMaxRiskPct?: number | null }): RiskBudget;
