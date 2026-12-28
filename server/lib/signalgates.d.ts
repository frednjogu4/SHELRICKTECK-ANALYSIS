/* Types for server/lib/signalgates.js (imported by the TypeScript Sniper Entry desk). */
export interface GateRules {
  readonly rangeEdgeFraction: number;
  readonly alignmentFrames: readonly string[];
  readonly oneMinuteWaitMinScore: number;
  readonly extensionAtr: number;
  readonly stopAtrBuffer: number;
  readonly minRewardRisk: number;
  readonly contextFrame: string;
  readonly priceFrame: string;
  readonly trendTargetEnabled?: boolean;
  readonly trendStructures?: readonly string[];
  readonly pullbackStopEnabled?: boolean;
}
export interface GateFib {
  readonly swingHigh?: number | null; readonly swingLow?: number | null; readonly structure?: string | null;
  /** Most recent confirmed pivot low / high: the last pullback the trend stop sits beyond (option 3). */
  readonly lastPivotLow?: number | null; readonly lastPivotHigh?: number | null;
}
/** One evaluateSingleTimeframe()-shaped frame (server/lib/tfevaluation.js). */
export interface GateFrame {
  readonly key?: string;
  readonly available?: boolean;
  readonly stale?: boolean;
  readonly direction?: string;
  readonly score?: number | null;
  readonly close?: number | null;
  readonly indicators?: { readonly fib?: GateFib | null; readonly atr?: number | null; readonly ema200?: number | null } | null;
}
export interface GateResult {
  readonly gate: string;
  readonly pass: boolean;
  readonly code: string;
  readonly short: string;
  readonly detail: string;
}
export interface GateLevels {
  readonly entry: number; readonly stop: number; readonly target: number; readonly stopDistance: number; readonly rr: number | null;
  /** Target rule: 'trend-measured-move' | 'range-opposite-edge'. Stop rule: 'trend-pullback' | 'range-extreme'. */
  readonly basis: string; readonly stopBasis: string;
}
export interface GatedVerdict {
  readonly confluenceVerdict: string | null;
  readonly verdict: 'BUY' | 'SELL' | 'WAIT';
  readonly actionable: boolean;
  readonly actionability: 'ACTIONABLE' | 'BLOCKED';
  readonly headline: string;
  readonly setup: string | null;
  readonly reasons: readonly string[];
  readonly gates: { readonly structure: GateResult; readonly alignment: GateResult; readonly extension: GateResult; readonly rr: GateResult & { readonly rr: number | null } };
  readonly levels: GateLevels | null;
}
export declare const GATE_RULES: GateRules;
export declare const INFORMATIONAL_LABEL: string;
export declare function evaluateSignalGates(input: {
  readonly direction: string | null;
  readonly frames: readonly GateFrame[] | Readonly<Record<string, GateFrame | null | undefined>>;
  readonly rules?: GateRules;
}): GatedVerdict;
export declare function rewardRisk(input: { direction: string; entry: number; stop: number; target: number }): number | null;
