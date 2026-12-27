/**
 * Types for server/lib/macrossover.js — the configurable fast/slow moving-average
 * crossover monitor (analysis only): aligned MA series, slopes, separation,
 * trend state, sideways classification, confirmed/developing signals, and the
 * historical simulation with costs, false-signal follow-through and drawdown.
 */

export interface MaCandle {
  readonly time?: number;
  readonly t?: number;
  readonly open?: number;
  readonly o?: number;
  readonly high?: number;
  readonly h?: number;
  readonly low?: number;
  readonly l?: number;
  readonly close?: number;
  readonly c?: number;
}

export interface MaFilters {
  readonly sideways: boolean;
  readonly adx: boolean;
  readonly separation: boolean;
  readonly slope: boolean;
  readonly repeatedCrossovers: boolean;
  readonly priceSide: boolean;
}

export interface MaSidewaysConfig {
  readonly adxMax: number;
  readonly minSeparationAtr: number;
  readonly maxSlopeAtrPerBar: number;
  readonly lookbackBars: number;
  readonly maxCrossovers: number;
}

export interface MaFalseSignalConfig {
  readonly horizonBars: number;
  readonly favorableAtr: number;
  readonly adverseAtr: number;
}

export interface MaCosts {
  readonly spreadPips: number;
  readonly commissionPips: number;
  readonly slippagePips: number;
}

export interface MaConfig {
  readonly method: 'EMA' | 'SMA';
  readonly fastPeriod: number;
  readonly slowPeriod: number;
  readonly atrPeriod: number;
  readonly adxPeriod: number;
  readonly slopeBars: number;
  readonly filters: MaFilters;
  readonly sideways: MaSidewaysConfig;
  readonly falseSignal: MaFalseSignalConfig;
  readonly costs: MaCosts;
  readonly includeHistory: boolean;
}

export interface MaConfigInput {
  readonly method?: 'EMA' | 'SMA';
  readonly fastPeriod?: number;
  readonly slowPeriod?: number;
  readonly atrPeriod?: number;
  readonly adxPeriod?: number;
  readonly slopeBars?: number;
  readonly filters?: Partial<MaFilters>;
  readonly sideways?: Partial<MaSidewaysConfig>;
  readonly falseSignal?: Partial<MaFalseSignalConfig>;
  readonly costs?: Partial<MaCosts>;
  readonly includeHistory?: boolean;
}

export const MA_CROSSOVER_DEFAULTS: {
  readonly method: 'EMA' | 'SMA';
  readonly fastPeriod: number;
  readonly slowPeriod: number;
  readonly atrPeriod: number;
  readonly adxPeriod: number;
  readonly slopeBars: number;
  readonly filters: MaFilters;
  readonly sideways: MaSidewaysConfig;
  readonly falseSignal: MaFalseSignalConfig;
  readonly costs: MaCosts;
};

export function validateMaConfig(input?: MaConfigInput): MaConfig;

/** Pip size for a display-digit count (5 → 0.0001, JPY 3 → 0.01, 2 → 0.01, 0 → 1); null when invalid. */
export function pipSizeForDigits(digits: number): number | null;

export function toPips(priceDelta: number, pipSize: number): number | null;

/** Aligned (full-length, null-padded) moving-average series for closes. */
export function maAlignedSeries(closes: readonly number[], period: number, method: 'EMA' | 'SMA'): (number | null)[];

/** Aligned Wilder ATR series (lib convention); last value equals lib atr(). */
export function atrSeries(candles: readonly MaCandle[], period: number): (number | null)[];

/** Aligned Wilder ADX series; last value equals lib adx(). */
export function adxSeries(candles: readonly MaCandle[], period: number): (number | null)[];

/** Stable identity of a simulation run over a candle set + config (refresh-safe dedupe). */
export function maSimulationKey(args: {
  readonly symbol?: string;
  readonly timeframe?: string;
  readonly candles: readonly MaCandle[];
  readonly config: MaConfig | MaConfigInput;
  readonly pipSize?: number;
}): string;

export type MaSide = 'UP' | 'DOWN';
export type MaDirection = 'BUY' | 'SELL';

export interface MaCrossoverMark {
  readonly index: number;
  readonly time: number;
  readonly side: MaSide;
}

export interface MaSidewaysTest {
  readonly id: 'ADX' | 'SEPARATION' | 'SLOPE' | 'REPEATED_CROSSOVERS';
  readonly enabled: boolean;
  readonly ranging: boolean | null;
  readonly value: number | null;
}

export interface MaClassifiedCrossover {
  readonly index: number;
  readonly time: number;
  readonly side: MaSide;
  readonly direction: MaDirection;
  readonly sideways: boolean;
  readonly sidewaysTests: readonly MaSidewaysTest[];
  readonly priceSideOk: boolean;
  readonly taken: boolean;
  readonly filteredReasons: readonly string[];
}

export interface MaSignalSummary {
  readonly direction: MaDirection;
  readonly side: MaSide;
  readonly index: number;
  readonly time: number;
  readonly confirmed: boolean;
  readonly filteredReasons: readonly string[];
  readonly sideways: boolean;
}

export interface MaTrade {
  readonly side: MaSide;
  readonly direction: MaDirection;
  readonly signalIndex: number;
  readonly signalTime: number;
  readonly entryIndex: number;
  readonly entryTime: number;
  readonly entryPrice: number;
  readonly exitIndex?: number;
  readonly exitTime?: number;
  readonly exitPrice?: number;
  readonly exitReason?: string;
  readonly grossPips: number | null;
  readonly netPips: number | null;
  readonly grossPrice: number;
  readonly netPrice: number;
  readonly outcome: 'WIN' | 'LOSS' | 'FLAT';
  /** true = follow-through failed (false signal); false = follow-through succeeded; null = unresolved. */
  readonly falseSignal: boolean | null;
  readonly open: boolean;
}

export interface MaDevelopingPosition {
  readonly side: MaSide;
  readonly direction: MaDirection;
  readonly signalIndex: number;
  readonly signalTime: number;
  readonly entryIndex: number;
  readonly entryTime: number;
  readonly entryPrice: number;
  readonly markPrice: number;
  readonly unrealizedGrossPips: number | null;
  readonly unrealizedNetPips: number | null;
  readonly unrealizedPrice: number;
  readonly falseSignal: boolean | null;
  readonly open: true;
}

export interface MaHistory {
  readonly available: boolean;
  readonly reason: string;
  readonly simulationKey: string | null;
  readonly periodStart: number | null;
  readonly periodEnd: number | null;
  readonly sampleSize: number;
  readonly signalsEvaluated: number;
  readonly taken: number;
  readonly filtered: number;
  readonly filteredReasons: readonly string[];
  readonly wins: number;
  readonly losses: number;
  readonly flats: number;
  readonly winRate: number | null;
  readonly grossPips: number | null;
  readonly netPips: number | null;
  readonly cumulativePips: number | null;
  readonly maxDrawdownPips: number | null;
  readonly maxDrawdownPct: number | null;
  readonly falseSignals: number;
  readonly falseSignalRate: number | null;
  readonly sidewaysOccurrences: number;
  readonly sidewaysBars: number;
  readonly filteredBySideways: number;
  readonly pendingNoBar: number;
  readonly trades: readonly MaTrade[];
  readonly equityPips: readonly (number | null)[];
  readonly developingPosition: MaDevelopingPosition | null;
  readonly lastSignal: MaSignalSummary | null;
  readonly lastConfirmedSignal: MaSignalSummary | null;
  readonly confirmedCrossovers?: number;
}

export interface MaTrend {
  readonly direction: 'UP' | 'DOWN' | 'FLAT';
  readonly strength: number | null;
  readonly separation: number | null;
  readonly separationAtr: number | null;
  readonly fastSlope: number | null;
  readonly slowSlope: number | null;
}

export interface MaDevelopingSignal {
  readonly direction: MaDirection;
  readonly confirmed: false;
  readonly detail: string;
}

export interface MaSignal {
  readonly state: MaDirection | 'WAIT';
  readonly confirmed: boolean;
  readonly filtered: { readonly reasons: readonly string[]; readonly sideways: boolean } | null;
  readonly developing: MaDevelopingSignal | null;
  readonly reasons: readonly string[];
}

export interface MaEvaluation {
  readonly available: boolean;
  readonly reason: string;
  readonly candleCount: number;
  readonly method: 'EMA' | 'SMA';
  readonly fastPeriod: number;
  readonly slowPeriod: number;
  readonly fast: (number | null)[] | null;
  readonly slow: (number | null)[] | null;
  readonly atr: (number | null)[] | null;
  readonly adx: (number | null)[] | null;
  readonly separation: (number | null)[] | null;
  readonly separationAtr: (number | null)[] | null;
  readonly fastSlope: (number | null)[] | null;
  readonly slowSlope: (number | null)[] | null;
  readonly crossovers: readonly MaCrossoverMark[];
  readonly classified: readonly MaClassifiedCrossover[];
  readonly trend: MaTrend;
  readonly sideways: {
    readonly atLastBar: boolean;
    readonly reasons: readonly string[];
    readonly tests: readonly MaSidewaysTest[];
  };
  readonly signal: MaSignal;
  readonly lastSignal: MaSignalSummary | null;
  readonly lastConfirmedSignal: MaSignalSummary | null;
  readonly history: MaHistory | null;
}

export function simulateMaCrossoverHistory(args: {
  readonly candles: readonly MaCandle[];
  readonly config?: MaConfig | MaConfigInput;
  readonly pipSize?: number;
}): MaHistory;

export function evaluateMaCrossover(args: {
  readonly candles: readonly MaCandle[];
  readonly config?: MaConfig | MaConfigInput;
  readonly pipSize?: number;
  readonly currentCandle?: MaCandle;
}): MaEvaluation;
