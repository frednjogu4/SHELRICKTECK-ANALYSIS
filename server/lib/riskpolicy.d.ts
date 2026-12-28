/**
 * Types for server/lib/riskpolicy.js (MEGA PRO phase 2: the one risk policy).
 * The PC bridge (bridge/entry_policy.json + bridge/autotrade_policy.json via
 * bridge/autotrader.py) is the execution authority; advisory engines clamp
 * their ceilings to these values and can never be configured looser.
 */

export interface RiskPolicy {
  readonly source: string;
  readonly maxRiskPct: number;
  readonly maxDailyLossPct: number;
  readonly maxPositions: number;
  readonly maxConsecutiveLosses: number;
  readonly minNetRR: number;
  readonly maxSpreadStopRatio: number;
  readonly maxFreeMarginFraction: number;
  readonly maxSlippagePoints: number;
  readonly maxQuoteAgeSeconds: number;
  readonly maxSignalAgeSeconds: number;
}

export const RISK_POLICY: RiskPolicy;

/** Clamp an advisory engine's config to the authority. Ceilings get min(), floors (net R:R) get max(). */
export function clampToRiskPolicy<T extends Record<string, unknown>>(cfg?: T): T;

export interface RiskPolicyLimit {
  readonly id: string;
  readonly label: string;
  readonly value: number | null;
  readonly unit: string;
  readonly note: string;
}

export interface RiskPolicyView {
  readonly authority: string;
  readonly source: string;
  readonly limits: RiskPolicyLimit[];
  readonly advisoryEngines: string[];
  readonly realAutomation: string;
}

/** The view shown in Settings: what is enforced, where, and by whom. Static policy facts only (no account data). */
export function riskPolicyView(): RiskPolicyView;
