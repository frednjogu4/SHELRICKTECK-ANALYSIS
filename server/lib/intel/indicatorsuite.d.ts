/* Type declarations for the shared, browser-safe indicator suite (server/lib/intel/indicatorsuite.js).
 * The implementation is pure ESM with no Node built-ins; the Intelligence Centre imports the same
 * functions the server engine uses so browser and server readings cannot drift. */
export interface CandleLike { readonly time: number; readonly open: number; readonly high: number; readonly low: number; readonly close: number }
export type NumLine = readonly (number | null)[];
export interface MacdSeries { readonly line: NumLine; readonly signal: NumLine; readonly hist: NumLine }
export interface BollingerSeries { readonly upper: NumLine; readonly mid: NumLine; readonly lower: NumLine }
export interface StochasticValue { readonly k: number | null; readonly d: number | null; readonly prevK?: number | null; readonly prevD?: number | null }

export const VOLUME_KINDS: readonly string[];
export function validCandles(candles: unknown): boolean;
export function closedOnly(candles: readonly CandleLike[], granularitySec: number, nowMs: number): CandleLike[];
export function smaSeries(values: NumLine, period: number): NumLine | null;
export function emaAligned(values: NumLine, period: number): NumLine | null;
export function rsiSeries(values: NumLine, period?: number): NumLine | null;
export function macdSeries(closes: NumLine, fastPeriod?: number, slowPeriod?: number, signalPeriod?: number): MacdSeries | null;
export function bollingerSeries(closes: NumLine, period?: number, stdDevMult?: number): BollingerSeries | null;
export function atrSeries(candles: readonly CandleLike[], period?: number): NumLine | null;
export function stochastic(candles: readonly CandleLike[], kPeriod?: number, smoothK?: number, dPeriod?: number): StochasticValue | null;
export function momentum(candles: readonly CandleLike[], period?: number): number | null;
export function roc(candles: readonly CandleLike[], period?: number): number | null;
export function indicatorSnapshot(candles: readonly CandleLike[], opts?: { volumeKind?: string; periodsPerYear?: number }): Record<string, unknown>;
