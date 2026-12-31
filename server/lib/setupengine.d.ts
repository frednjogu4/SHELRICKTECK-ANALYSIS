/* Type declarations for the pure best-setup scoring engine (setupengine.js),
 * mirroring the runtime exports so browser/TS consumers stay typed. */
export const SETUP_WEIGHTS: Readonly<{ htfTrend: number; priceAction: number; setupQuality: number; indicators: number; entryConfirmation: number; eventRisk: number }>;
export const SETUP_THRESHOLDS: Readonly<Record<string, number>>;
export const SETUP_TIMEFRAME_ROLES: Readonly<Record<string, string>>;

export interface SetupGate { code: string; detail: string }
export interface SetupVerdict {
  symbol: string;
  assetClass: string;
  state: 'QUALIFIED' | 'WAIT' | 'UNAVAILABLE';
  verdict: 'BUY' | 'SELL' | 'WAIT';
  direction: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  bullishScore: number | null;
  bearishScore: number | null;
  confidenceScore: number | null;
  confidenceNote: string;
  confirmation: 'CONFIRMED' | 'DEVELOPING' | 'NONE';
  components: { bull: Record<string, number | null>; bear: Record<string, number | null> };
  htfTrend: string;
  bestTimeframe: string | null;
  alignment: Record<string, string>;
  conflicts: string[];
  reasons: string[];
  missingConditions: string[];
  invalidationConditions: string[];
  gates: SetupGate[];
  entryReference: number | null;
  entryZone: { low: number; high: number } | null;
  invalidationLevel: number | null;
  targets: number[];
  riskReward: number | null;
  atr: number | null;
  volatilityLabel: string | null;
  volatilityRatio: number | null;
  spread: number | null;
  price: number | null;
  priceSource: string;
  dataTimestampMs: number | null;
  analysisTimestampMs: number;
  quoteAgeMs: number | null;
  dataQuality: 'VERIFIED' | 'PARTIAL' | 'LIMITED' | 'STALE' | 'UNAVAILABLE';
  eventRisk: string;
  [key: string]: unknown;
}

export interface SetupInput {
  symbol: string;
  assetClass?: string;
  analyses: Record<string, unknown>;
  quote?: { price?: number | null; at?: number | null; bid?: number | null; ask?: number | null; spread?: number | null; source?: string } | null;
  spread?: number | null;
  eventRisk?: 'low' | 'elevated' | 'critical';
  eventDetail?: string;
  now?: number;
}

export function evaluateSetup(input: SetupInput): SetupVerdict;
export function rankSetups(verdicts: readonly SetupVerdict[]): {
  ranked: SetupVerdict[];
  unranked: SetupVerdict[];
  best: SetupVerdict | null;
  strongestBuy: SetupVerdict | null;
  strongestSell: SetupVerdict | null;
};
