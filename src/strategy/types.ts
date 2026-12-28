/*
 * Strategy Builder · Gold / USD: multi-timeframe strength, structure,
 * liquidity and confirmation engine. Shared types and constants.
 *
 * Educational market analysis only. No type here describes an order, and
 * no part of this module can place, modify or close one.
 */

import type { MaStrategy } from '../command/indicators.ts';

export type Tf = 'D1' | 'H4' | 'H3' | 'H1' | 'M15' | 'M5' | 'M1';
export const TFS: readonly Tf[] = ['D1', 'H4', 'H3', 'H1', 'M15', 'M5', 'M1'];
export const TF_SEC: Readonly<Record<Tf, number>> = { D1: 86400, H4: 14400, H3: 10800, H1: 3600, M15: 900, M5: 300, M1: 60 };
export const TF_LABEL: Readonly<Record<Tf, string>> = { D1: 'Daily', H4: 'Four hours', H3: 'Three hours', H1: 'One hour', M15: 'Fifteen minutes', M5: 'Five minutes', M1: 'One minute' };
export const TF_ROLE: Readonly<Record<Tf, string>> = {
  D1: 'Major market direction and key price levels',
  H4: 'Primary trend and market structure',
  H3: 'Intermediate trend alignment and structural validation',
  H1: 'Reversal zones and structural refinement',
  M15: 'Setup identification and refinement',
  M5: 'Lower-timeframe structural confirmation',
  M1: 'Microstructure observation and final confirmation'
};

/** One OHLC candle; `t` = open time in UNIX seconds (UTC). */
export interface Candle { readonly t: number; readonly o: number; readonly h: number; readonly l: number; readonly c: number; readonly v?: number | undefined }

export type SeriesStatus = 'OK' | 'INSUFFICIENT' | 'STALE' | 'UNAVAILABLE' | 'INVALID';

/** How a series was built when it is not served directly (H3). */
export interface Derivation {
  readonly from: Tf;
  readonly rule: string;
  readonly complete: number;
  readonly sessionShortened: number;
  readonly incompleteDropped: number;
  readonly closureHoursUtc: readonly number[];
}

/** Closed candles of one timeframe, as validated. The forming candle is kept apart. */
export interface Series {
  readonly tf: Tf;
  readonly candles: readonly Candle[];
  readonly forming: Candle | null;
  readonly source: string;
  readonly fetchedAt: number;
  readonly status: SeriesStatus;
  readonly reason: string | null;
  readonly derived: Derivation | null;
  /** Rows the provider returned that failed validation (dropped, never repaired). */
  readonly rejected: number;
  readonly sample: boolean;
}

export type Dir = 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'CONFLICTING' | 'INSUFFICIENT';
export type EvidenceState = 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'CONFLICTING' | 'UNAVAILABLE';

export type ComponentId = 'trend' | 'structure' | 'breaks' | 'liquidity' | 'zones' | 'momentum' | 'candle';
export const COMPONENTS: readonly ComponentId[] = ['trend', 'structure', 'breaks', 'liquidity', 'zones', 'momentum', 'candle'];
export const COMPONENT_LABEL: Readonly<Record<ComponentId, string>> = {
  trend: 'Trend direction & EMA alignment',
  structure: 'Market structure & swing sequence',
  breaks: 'BOS / CHOCH confirmation',
  liquidity: 'Liquidity analysis',
  zones: 'Order Block & FVG evidence',
  momentum: 'Momentum indicators',
  candle: 'Candlestick confirmation'
};

/** One scored component: bull + bear ≤ 1; unevaluated components carry no weight. */
export interface ComponentScore {
  readonly id: ComponentId;
  readonly weight: number;
  readonly evaluated: boolean;
  readonly bull: number;
  readonly bear: number;
  readonly state: EvidenceState;
  readonly value: string;
  readonly explanation: string;
  /** The exact inputs the score was computed from (for reproduction). */
  readonly inputs: Readonly<Record<string, number | string | boolean | null>>;
}

export type SwingKind = 'HIGH' | 'LOW';
export type SwingLabel = 'HH' | 'LH' | 'HL' | 'LL' | null;
export interface Swing { readonly i: number; readonly t: number; readonly price: number; readonly kind: SwingKind; readonly label: SwingLabel; readonly confirmedAt: number }

export type BreakType = 'BOS' | 'CHOCH';
export type Scope = 'external' | 'internal';
export interface StructureEvent {
  readonly id: string;
  readonly tf: Tf;
  readonly type: BreakType;
  readonly dir: 'BULLISH' | 'BEARISH';
  readonly scope: Scope;
  readonly level: number;
  /** The swing that was broken. */
  readonly swingT: number;
  /** Source candle: the candle whose close confirmed the break. */
  readonly t: number;
  readonly close: number;
  readonly status: 'CONFIRMED' | 'PROVISIONAL';
  readonly evidence: string;
  readonly initial: boolean;
}

export interface Sweep {
  readonly id: string;
  readonly tf: Tf;
  readonly side: 'BUY_SIDE' | 'SELL_SIDE';
  readonly level: number;
  readonly swingT: number;
  readonly t: number;
  readonly extreme: number;
  readonly close: number;
  readonly evidence: string;
}

export type RangeState = 'TRENDING' | 'CONSOLIDATION' | 'RANGE_BREAKOUT' | 'FAILED_BREAKOUT' | 'UNKNOWN';
export interface RangeRead { readonly state: RangeState; readonly high: number | null; readonly low: number | null; readonly bars: number; readonly evidence: string }

export type ZoneStatus = 'ACTIVE' | 'RETESTED_HELD' | 'MITIGATED' | 'INVALIDATED';
export interface OrderBlock {
  readonly id: string;
  readonly tf: Tf;
  readonly dir: 'BULLISH' | 'BEARISH';
  readonly t: number;
  readonly top: number;
  readonly bottom: number;
  readonly breakT: number;
  readonly breakType: BreakType;
  readonly status: ZoneStatus;
  readonly retestT: number | null;
  readonly evidence: string;
}
export interface Fvg {
  readonly id: string;
  readonly tf: Tf;
  readonly dir: 'BULLISH' | 'BEARISH';
  /** Middle candle of the three. */
  readonly t: number;
  readonly top: number;
  readonly bottom: number;
  readonly filledPct: number;
  readonly status: 'UNFILLED' | 'PARTIAL' | 'FILLED';
  readonly relevance: 'CURRENT' | 'DISTANT' | 'SPENT';
  readonly evidence: string;
}

export type LiquidityKind = 'EQH' | 'EQL' | 'SWING_HIGH' | 'SWING_LOW' | 'PDH' | 'PDL' | 'PWH' | 'PWL' | 'SESSION_HIGH' | 'SESSION_LOW';
export const LIQ_LABEL: Readonly<Record<LiquidityKind, string>> = {
  EQH: 'Equal highs', EQL: 'Equal lows', SWING_HIGH: 'Swing high', SWING_LOW: 'Swing low', PDH: 'Previous day high', PDL: 'Previous day low',
  PWH: 'Previous week high', PWL: 'Previous week low', SESSION_HIGH: 'Session high', SESSION_LOW: 'Session low'
};
export interface LiquidityLevel {
  readonly id: string;
  readonly tf: Tf | 'D1/W1' | 'Session';
  readonly kind: LiquidityKind;
  readonly side: 'BUY_SIDE' | 'SELL_SIDE';
  readonly price: number;
  readonly t: number;
  readonly status: 'UNTAKEN' | 'SWEPT' | 'TAKEN';
  readonly statusT: number | null;
  readonly note: string;
}

export interface Level { readonly price: number; readonly kind: 'SUPPORT' | 'RESISTANCE'; readonly touches: number; readonly lastT: number; readonly tf: Tf }

export type CandlePattern = 'BULLISH_ENGULFING' | 'BEARISH_ENGULFING' | 'HAMMER' | 'SHOOTING_STAR' | 'STRONG_BULL_CLOSE' | 'STRONG_BEAR_CLOSE' | 'NONE';
export const PATTERN_LABEL: Readonly<Record<CandlePattern, string>> = {
  BULLISH_ENGULFING: 'Bullish engulfing', BEARISH_ENGULFING: 'Bearish engulfing', HAMMER: 'Hammer / bullish pin bar', SHOOTING_STAR: 'Shooting star / bearish pin bar',
  STRONG_BULL_CLOSE: 'Strong bullish close', STRONG_BEAR_CLOSE: 'Strong bearish close', NONE: 'No confirmation pattern'
};

export type StrengthClass = 'VERY STRONG' | 'STRONG' | 'MODERATE' | 'WEAK' | 'VERY WEAK';
export type Confirmation = 'CONFIRMED' | 'DEVELOPING' | 'NOT CONFIRMED' | 'STALE' | 'N/A';
export type Volatility = 'HIGH' | 'NORMAL' | 'LOW' | 'UNKNOWN';
export type TrendState = 'UPTREND' | 'DOWNTREND' | 'RANGE' | 'UNKNOWN';

export interface Indicators {
  readonly close: number | null;
  readonly ema20: number | null;
  readonly ema50: number | null;
  readonly ema200: number | null;
  readonly rsi: number | null;
  readonly macdHist: number | null;
  readonly atr: number | null;
  readonly atrMedian: number | null;
}

export interface DataQuality {
  readonly closed: number;
  readonly required: number;
  readonly lastCloseT: number | null;
  readonly ageSec: number | null;
  readonly stale: boolean;
  readonly gaps: number;
  readonly formingPresent: boolean;
  readonly rejected: number;
  readonly note: string;
}

export interface TfAnalysis {
  readonly tf: Tf;
  readonly status: SeriesStatus;
  readonly reason: string | null;
  readonly source: string;
  readonly sample: boolean;
  readonly quality: DataQuality;
  readonly derived: Derivation | null;
  readonly indicators: Indicators;
  readonly maStrategy?: MaStrategy;
  readonly trend: TrendState;
  readonly swings: readonly Swing[];
  readonly events: readonly StructureEvent[];
  readonly internalEvents: readonly StructureEvent[];
  readonly sweeps: readonly Sweep[];
  readonly range: RangeRead;
  readonly orderBlocks: readonly OrderBlock[];
  readonly fvgs: readonly Fvg[];
  readonly liquidity: readonly LiquidityLevel[];
  readonly levels: readonly Level[];
  readonly pattern: CandlePattern;
  readonly volatility: Volatility;
  readonly components: readonly ComponentScore[];
  /** Weighted bullish / bearish / unresolved shares of the evaluated evidence (0–100), or null = N/A. */
  readonly bull: number | null;
  readonly bear: number | null;
  readonly neutral: number | null;
  /** Share of the component weight that could be evaluated (0–100). */
  readonly coverage: number;
  readonly unavailable: number;
  readonly dir: Dir;
  readonly strength: number | null;
  readonly strengthClass: StrengthClass | null;
  readonly confirmation: Confirmation;
  readonly confirmationWhy: string;
  readonly alignment: string;
  readonly hash: string;
}

export type OverallClass = 'STRONG BULLISH' | 'BULLISH' | 'NEUTRAL' | 'BEARISH' | 'STRONG BEARISH' | 'CONFLICTING' | 'INSUFFICIENT DATA';
export type OutputClass = 'BULLISH ALIGNMENT' | 'BEARISH ALIGNMENT' | 'PULLBACK WITHIN BULLISH STRUCTURE' | 'PULLBACK WITHIN BEARISH STRUCTURE' | 'POTENTIAL REVERSAL' | 'CONSOLIDATION' | 'CONFLICTING TIMEFRAMES' | 'INSUFFICIENT DATA';

export interface Overall {
  readonly bull: number | null;
  readonly bear: number | null;
  readonly neutral: number | null;
  readonly coverage: number;
  readonly classification: OverallClass;
  readonly why: readonly string[];
  readonly counts: Readonly<Record<'bullish' | 'bearish' | 'neutral' | 'conflicting' | 'insufficient', number>>;
  readonly aligned: number;
  readonly opposed: number;
  readonly htfConflict: string | null;
  readonly structure: string;
  readonly liquidity: string;
  readonly confirmation: Confirmation;
  readonly quality: 'GOOD' | 'PARTIAL' | 'POOR' | 'STALE';
  readonly qualityWhy: string;
}

export interface Output {
  readonly classification: OutputClass;
  readonly why: readonly string[];
  readonly htf: Dir;
  readonly intermediate: Dir;
  readonly ltf: Dir;
  readonly lines: readonly { readonly k: string; readonly v: string }[];
}

export interface Analysis {
  readonly id: string;
  readonly at: number;
  readonly symbol: string;
  readonly configVersion: string;
  readonly engineVersion: string;
  readonly sample: boolean;
  readonly price: { readonly value: number; readonly source: string; readonly at: number; readonly verified: boolean } | null;
  readonly tfs: Readonly<Record<Tf, TfAnalysis>>;
  readonly overall: Overall;
  readonly output: Output;
  readonly liquidity: readonly LiquidityLevel[];
  readonly hash: string;
}

export const ENGINE_VERSION = 'mtf-structure-v1';
export const SYMBOL = 'XAU/USD';
export const INFORMATIONAL = 'Educational multi-timeframe analysis only — not a trade instruction, signal to buy or sell, or probability of profit. No order can be placed from this page.';
export const STORAGE_KEYS = Object.freeze({ config: 'shelricktech-strategy-config-v1', ledger: 'shelricktech-strategy-ledger-v1', ui: 'shelricktech-strategy-ui-v1' });
