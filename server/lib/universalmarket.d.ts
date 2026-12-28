/* Types for server/lib/universalmarket.js (Universal Market Execution Intelligence — analysis only). */

export type UniversalStrategyId = 'momentum' | 'mean-reversion' | 'trend-following' | 'pairs' | 'breakout' | 'grid';

export type UniversalRegime =
  | 'STRONG_BULLISH_TREND' | 'STRONG_BEARISH_TREND' | 'WEAK_BULLISH_TREND' | 'WEAK_BEARISH_TREND'
  | 'RANGING' | 'BREAKOUT' | 'CONSOLIDATION' | 'HIGH_VOLATILITY' | 'LOW_LIQUIDITY' | 'UNCERTAIN';

export type UniversalSide = 'BUY' | 'SELL' | 'WAIT';

export interface UniversalCandleInput {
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
  readonly volume?: number;
  readonly v?: number;
}

export interface UniversalSpec {
  readonly digits?: number;
  readonly tickSize?: number;
  readonly pipSize?: number;
  readonly minVolume?: number;
  readonly volumeStep?: number;
  readonly maxSpread?: number;
}

export interface UniversalConfigInput {
  readonly emaFast?: number;
  readonly emaSlow?: number;
  readonly emaTrend?: number;
  readonly slopeBars?: number;
  readonly atrPeriod?: number;
  readonly adxPeriod?: number;
  readonly rsiPeriod?: number;
  readonly donchianLookback?: number;
  readonly rangeLookback?: number;
  readonly volMedianLookback?: number;
  readonly thresholds?: Readonly<Record<string, number>>;
  readonly strategies?: Readonly<Record<string, Readonly<Record<string, number | boolean>>>>;
  readonly risk?: { readonly atrStopMult?: number; readonly rrTargets?: readonly number[]; readonly minRR?: number };
  readonly costs?: { readonly spreadPips?: number; readonly commissionPips?: number; readonly slippagePips?: number };
  readonly auto?: { readonly minSignalScore?: number; readonly minScoreGap?: number };
  readonly freshness?: { readonly maxAgeTfMultiple?: number };
}

export interface UniversalConfig {
  readonly emaFast: number;
  readonly emaSlow: number;
  readonly emaTrend: number;
  readonly slopeBars: number;
  readonly atrPeriod: number;
  readonly adxPeriod: number;
  readonly rsiPeriod: number;
  readonly donchianLookback: number;
  readonly rangeLookback: number;
  readonly volMedianLookback: number;
  readonly thresholds: Readonly<Record<string, number>>;
  readonly strategies: Readonly<Record<string, Readonly<Record<string, number | boolean>>>>;
  readonly risk: { readonly atrStopMult: number; readonly rrTargets: readonly number[]; readonly minRR: number };
  readonly costs: { readonly spreadPips: number; readonly commissionPips: number; readonly slippagePips: number };
  readonly auto: { readonly minSignalScore: number; readonly minScoreGap: number };
  readonly freshness: { readonly maxAgeTfMultiple: number };
}

export interface UniversalScoreComponent {
  readonly id: string;
  readonly weight: number;
  readonly evaluated: boolean;
  readonly bull: number;
  readonly bear: number;
  readonly note: string;
}

export interface UniversalSignal {
  readonly strategyId: string;
  readonly side: UniversalSide;
  readonly instrument: string | null;
  readonly timeframe: string | null;
  readonly score: number;
  readonly buyScore: number | null;
  readonly sellScore: number | null;
  readonly evidence: readonly string[];
  readonly confirmation: string;
  readonly marketRegime: UniversalRegime | null;
  readonly entry: number | null;
  readonly entryZone: readonly [number | null, number | null] | null;
  readonly stopLoss: number | null;
  readonly takeProfits: readonly number[];
  readonly riskReward: number | null;
  readonly invalidation: string | null;
  readonly createdAt: number | null;
  readonly expiryBars: number | null;
  readonly rejectionReasons: readonly string[];
  readonly dataSource: string | null;
  readonly freshness: unknown;
  readonly gridLevels?: readonly number[];
  readonly legs?: { readonly long: string | null; readonly short: string | null } | null;
  readonly zScore?: number | null;
}

export interface UniversalEvaluation {
  readonly status: 'READY' | 'STALE' | 'INSUFFICIENT' | 'ERROR';
  readonly side: UniversalSide;
  readonly strategyId: string | null;
  readonly instrument: string | null;
  readonly timeframe: string | null;
  readonly marketRegime: UniversalRegime;
  readonly regimeEvidence: readonly string[];
  readonly metrics: Readonly<Record<string, number | string | null>>;
  readonly buyScore: number | null;
  readonly sellScore: number | null;
  readonly scores: { readonly components: readonly UniversalScoreComponent[]; readonly buyScore: number | null; readonly sellScore: number | null; readonly coverageWeight: number } | null;
  readonly signal: UniversalSignal | null;
  readonly strategies: readonly UniversalSignal[];
  readonly pairs: UniversalSignal | null;
  readonly evidence: readonly string[];
  readonly rejectionReasons: readonly string[];
  readonly dataSource: string | null;
  readonly freshness: { readonly lastClosedAt: number | null; readonly ageSec: number | null; readonly stale: boolean; readonly timeframeSeconds: number | null; readonly closedBars?: number; readonly formingExcluded?: boolean } | null;
  readonly session: unknown;
  readonly htf: readonly { readonly timeframe: string; readonly direction: string }[];
  readonly createdAt: number | null;
}

export interface UniversalEvaluationInput {
  readonly symbol?: string | null;
  readonly timeframe?: string | null;
  readonly candles?: readonly UniversalCandleInput[];
  readonly forming?: UniversalCandleInput | null;
  readonly source?: string | null;
  readonly nowSec?: number;
  readonly config?: UniversalConfigInput | UniversalConfig;
  readonly spec?: UniversalSpec | null;
  readonly spread?: number | null;
  readonly htfCandles?: Readonly<Record<string, readonly UniversalCandleInput[]>>;
  readonly pairCandles?: { readonly symbol?: string | null; readonly candles?: readonly UniversalCandleInput[] } | null;
}

export interface UniversalTrade {
  readonly strategyId: string;
  readonly side: string;
  readonly signalIndex: number;
  readonly entryIndex: number;
  readonly exitIndex: number;
  readonly entryPrice: number;
  readonly exitPrice: number;
  readonly exitReason: string;
  readonly grossPrice: number;
  readonly netPrice: number;
  readonly rMultiple: number;
  readonly signalTime: number;
  readonly entryTime: number;
}

export interface UniversalSimMetrics {
  readonly trades: number;
  readonly wins: number;
  readonly losses: number;
  readonly winRatePct: number | null;
  readonly profitFactor: number | null;
  readonly netPrice: number;
  readonly netPips: number | null;
  readonly expectancyPrice: number | null;
  readonly avgR: number | null;
  readonly maxDrawdownPrice: number;
  readonly maxDrawdownPips: number | null;
  readonly totalCostsPips: number;
}

export interface UniversalSimResult {
  readonly strategyId: string;
  readonly symbol: string | null;
  readonly timeframe: string | null;
  readonly trades: readonly UniversalTrade[];
  readonly metrics: UniversalSimMetrics | null;
  readonly rejectionReasons: readonly string[];
  readonly pipSize?: number | null;
  readonly simulated?: boolean;
  readonly note?: string;
}

export declare const UNIVERSAL_STRATEGIES: readonly UniversalStrategyId[];
export declare const UNIVERSAL_REGIMES: readonly UniversalRegime[];
export declare const UNIVERSAL_DEFAULTS: UniversalConfig;

export function validateUniversalConfig(input?: UniversalConfigInput): UniversalConfig;
export function normalizeUniversalCandles(input: readonly UniversalCandleInput[]): { candles?: readonly Record<string, number>[]; error?: string };
export function prepareUniversalContext(candles: readonly UniversalCandleInput[], config?: UniversalConfigInput | UniversalConfig): { ctx?: Record<string, unknown>; cfg: UniversalConfig; error?: string };
export function classifyRegimeAt(ctx: Record<string, unknown>, index: number, extra?: { readonly volRatio?: number | null; readonly spread?: number | null }): { regime: UniversalRegime; metrics: Record<string, unknown>; evidence: readonly string[] };
export function evaluateUniversalMarket(input: UniversalEvaluationInput): UniversalEvaluation;
export function evaluatePairsMarket(input?: {
  readonly symbolA?: string | null;
  readonly symbolB?: string | null;
  readonly candlesA?: readonly UniversalCandleInput[] | null;
  readonly candlesB?: readonly UniversalCandleInput[] | null;
  readonly timeframe?: string | null;
  readonly source?: string | null;
  readonly config?: UniversalConfigInput | UniversalConfig;
  readonly spec?: UniversalSpec | null;
}): UniversalSignal;
export function universalSignalKey(input?: { readonly symbol?: string; readonly timeframe?: string; readonly lastClosedAt?: number | null; readonly strategyId?: string; readonly config?: UniversalConfigInput | UniversalConfig }): string;
export function scanUniversalEvaluations(inputs: readonly UniversalEvaluationInput[]): UniversalEvaluation[];
export function executionReadiness(input?: { readonly signal?: UniversalSignal | null; readonly account?: Record<string, unknown> | null; readonly quote?: Record<string, unknown> | null; readonly risk?: Record<string, unknown> | null; readonly nowSec?: number | null }): { executionAuthorized: false; eligibleForGatewayPreview: boolean; note: string; mode: unknown; checks: readonly { readonly code: string; readonly ok: boolean; readonly detail: string }[]; blockedReasons: readonly string[] };
export function simulateUniversalHistory(input?: { readonly candles?: readonly UniversalCandleInput[]; readonly config?: UniversalConfigInput | UniversalConfig; readonly strategyId?: string; readonly pipSize?: number | null; readonly spec?: UniversalSpec | null; readonly symbol?: string | null; readonly timeframe?: string | null }): UniversalSimResult;
export function walkForwardUniversalHistory(input?: { readonly candles?: readonly UniversalCandleInput[]; readonly config?: UniversalConfigInput | UniversalConfig; readonly strategyId?: string; readonly pipSize?: number | null; readonly spec?: UniversalSpec | null; readonly symbol?: string | null; readonly timeframe?: string | null; readonly splitRatio?: number }): { error?: string; splitRatio?: number; splitIndex?: number; splitTime?: number | null; inSample?: UniversalSimResult | null; outOfSample?: UniversalSimResult | null; note?: string };
