/** Supplemental, closed-candle EMA 20/50 strategy. It never changes existing signals or gates. */
export interface MaStrategy {
  readonly type: 'EMA';
  readonly fastPeriod: 20;
  readonly slowPeriod: 50;
  readonly requiredCandles: 50;
  readonly available: boolean;
  readonly candleCount: number;
  readonly direction: 'BUY' | 'SELL' | 'HOLD';
  readonly value: -1 | 0 | 1;
  readonly fast: number | null;
  readonly slow: number | null;
  readonly previousFast: number | null;
  readonly previousSlow: number | null;
  readonly previousValue: -1 | 0 | 1 | null;
  readonly crossover: 'BUY' | 'SELL' | null;
  readonly reason: 'AVAILABLE' | 'INSUFFICIENT_HISTORY' | 'INVALID_CLOSES' | 'STALE_DATA';
  readonly detail: string;
}
export const MA_STRATEGY: Readonly<{ type: 'EMA'; fastPeriod: 20; slowPeriod: 50; requiredCandles: 50 }>;
export const MA_STRATEGY_LABEL: string;
export const MA_STRATEGY_METHOD: string;
export function maStrategy(closes: readonly number[], options?: { readonly stale?: boolean; readonly invalid?: boolean }): MaStrategy;
export function staleMaStrategy(reading: unknown): MaStrategy | null;
export function readMaStrategy(reading: unknown): MaStrategy | null;
export function maStrategyText(reading: unknown): string;
