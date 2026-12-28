/* Types for server/lib/trendcore.js (imported by the TypeScript Sniper Entry desk + Chart Desk).
   Pure core: no I/O. Invalid configuration throws INVALID_TREND_CONFIGURATION; missing data
   yields null fields, never estimates. */

export interface TrendCandle {
  readonly time: number; readonly open: number; readonly high: number; readonly low: number; readonly close: number;
  readonly volume?: number | null;
}

export interface TrendConfig {
  readonly enabled: boolean;
  readonly fastEma: number; readonly slowEma: number;
  readonly emaPeriods: readonly number[]; readonly smaPeriods: readonly number[];
  readonly signalTimeframes: readonly string[]; readonly confirmationTimeframes: readonly string[];
  readonly adxPeriod: number; readonly adxMin: number;
  readonly requireMacdAgree: boolean; readonly requireStructureBreak: boolean; readonly requireMtf: boolean;
  readonly rsiLongMin: number; readonly rsiOverbought: number;
  readonly confirmWindowBars: number; readonly cooldownBars: number;
  readonly whipsawMinSeparationAtr: number; readonly maxSpreadAtr: number;
  readonly minStrength: number; readonly swingWindow: number; readonly atrStopBuffer: number;
  readonly rrTp1: number; readonly rrTp2: number; readonly expiryBars: number;
}

export type TrendConfigInput = Partial<TrendConfig>;

export interface TrendPlan {
  readonly entry: number; readonly stopLoss: number; readonly tp1: number; readonly tp2: number;
  readonly rr: number; readonly risk: number; readonly atr: number;
}

export interface TrendReason { readonly code: string; readonly detail: string }

export interface TrendIndicators {
  readonly ema: Readonly<Record<number, number | null>>;
  readonly sma: Readonly<Record<number, number | null>>;
  readonly fastEma: number | null; readonly slowEma: number | null;
  readonly rsi: number | null;
  readonly macd: { readonly line: number; readonly signal: number; readonly histogram: number } | null;
  readonly adx: { readonly value: number | null; readonly plusDI: number | null; readonly minusDI: number | null } | null;
  readonly atr: number | null;
  readonly bollinger: { readonly upper: number; readonly mid: number; readonly lower: number } | null;
}

export interface TrendCrossover {
  readonly kind: 'UP' | 'DOWN'; readonly index: number; readonly time: number;
  readonly ageBars: number; readonly priceAtCross: number;
}

export type TrendState = 'BUY' | 'SELL' | 'HOLD' | 'WAITING_FOR_CONFIRMATION';

export interface TrendDecision {
  readonly ok: boolean; readonly code: string; readonly state: TrendState;
  readonly side: 'BUY' | 'SELL' | null;
  readonly symbol: string | null; readonly timeframe: string | null;
  readonly reasons: readonly TrendReason[]; readonly limitations: readonly string[];
  readonly indicators: TrendIndicators | null;
  readonly alignment: {
    readonly pairs: readonly { readonly kind: string; readonly shorter: number; readonly longer: number; readonly relation: string }[];
    readonly available: number; readonly favourable: number; readonly score: number | null;
  } | null;
  readonly mtf: {
    readonly required: boolean;
    readonly rows: readonly { readonly timeframe: string; readonly trend: string }[];
    readonly available: readonly string[]; readonly opposing: readonly string[]; readonly agreeing: readonly string[];
  } | null;
  readonly crossover: TrendCrossover | null;
  readonly strength: number | null;
  readonly plan: TrendPlan | null;
  readonly session: unknown; readonly volume: unknown;
  readonly supportResistance: { readonly support: number | null; readonly resistance: number | null } | null;
  readonly dataQuality: string; readonly closedCandles: number;
  readonly evaluatedAt: number | null; readonly lastCloseAt: number | null;
}

export interface EvaluateTrendInput {
  readonly symbol?: string | null;
  readonly timeframe: string;
  readonly candles: readonly TrendCandle[];
  readonly nowMs?: number | null;
  readonly cfg?: TrendConfigInput | null;
  readonly htf?: readonly { readonly timeframe: string; readonly candles: readonly TrendCandle[] }[];
  readonly spread?: number | null;
  readonly lastSignalCloseAt?: number | null;
}

export declare const TREND_STRATEGY: string;
export declare const TREND_TIMEFRAME_SECONDS: Readonly<Record<string, number>>;
export declare const TREND_STATES: readonly TrendState[];
export declare const TREND_DEFAULT_CONFIG: TrendConfig;

export declare function validateTrendConfig(input?: TrendConfigInput | null): TrendConfig;
export declare function alignSeries(series: readonly number[] | null | undefined, length: number): (number | null)[];
export declare function smaSeries(closes: readonly number[], period: number): (number | null)[];
export declare function movingAverageSeries(closes: readonly number[], config: TrendConfig): {
  readonly ema: Readonly<Record<number, (number | null)[]>>;
  readonly sma: Readonly<Record<number, (number | null)[]>>;
};
export declare function crossoverMarks(fast: readonly (number | null)[], slow: readonly (number | null)[]): { index: number; side: 'UP' | 'DOWN' }[];
export declare function sessionContext(candles: readonly TrendCandle[]): unknown;
export declare function volumeContext(candles: readonly TrendCandle[]): unknown;
export declare function evaluateTrendDecision(input: EvaluateTrendInput): TrendDecision;
