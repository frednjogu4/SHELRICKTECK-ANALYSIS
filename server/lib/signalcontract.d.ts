export type SignalTimeframe = 'D1' | 'H4' | 'H2' | 'H1' | 'M30' | 'M15' | 'M5' | 'M1';
export type SignalClassification = 'BUY' | 'SELL' | 'WAIT' | 'UNAVAILABLE' | 'STALE' | 'INVALID_DATA';
export type SignalResultClassification = 'BUY' | 'SELL' | 'WAIT' | 'NO_SIGNAL' | 'DATA_UNAVAILABLE' | 'STALE_DATA' | 'UNSUPPORTED' | 'ANALYSIS_ERROR';
export const SIGNAL_RESULT_CLASSIFICATIONS: readonly SignalResultClassification[];
export const TIMEFRAME_NOT_SUPPORTED: 'TIMEFRAME_NOT_SUPPORTED';
export function signalResultClassification(options?: { signal?: unknown; side?: unknown; ok?: boolean; code?: unknown; errorCode?: unknown }): SignalResultClassification;
export interface Candle { time: number; open: number; high: number; low: number; close: number; volume?: number | null; }
export interface Freshness { status: 'FRESH' | 'STALE' | 'UNAVAILABLE'; ageMs: number | null; thresholdMs: number | null; marketOpen?: boolean; }
export interface StrictCandleResult { ok: boolean; code: string; index?: number | null; candles: Candle[]; closed: Candle[]; forming: Candle[]; gaps: Array<{ from: number; to: number; missing: number }>; volume: 'unavailable' | 'zero' | 'provided'; }
export const SIGNAL_TIMEFRAMES: Readonly<Record<SignalTimeframe, number>>;
export const SIGNAL_TIMEFRAME_ORDER: readonly SignalTimeframe[];
export const SIGNAL_CLASSIFICATIONS: readonly SignalClassification[];
export const SIGNAL_TIMEFRAME_ALIASES: Readonly<Record<string, SignalTimeframe>>;
export function canonicalTimeframe(value: unknown): SignalTimeframe | null;
export function apiTimeframe(value: unknown): string | null;
export function timeframeSeconds(value: unknown): number | null;
export function sameCandlePeriod(at: number, now: number, sec: number): boolean;
export function candleFreshness(options?: { timeframe?: unknown; lastClosedTime?: unknown; nowMs?: number; marketOpen?: boolean; settleSec?: number; staleFactor?: number }): Freshness;
export function signalClassification(value: unknown): SignalClassification | null;
export function invalidCandleReason(reason: unknown): boolean;
export function evidenceContract(options?: Record<string, unknown>): Record<string, unknown>;
export function strictCandleSeries(rows: unknown, options?: { granularitySec?: number | null; nowMs?: number | null; alignment?: 'utc' | 'none'; minClosed?: number }): StrictCandleResult;
