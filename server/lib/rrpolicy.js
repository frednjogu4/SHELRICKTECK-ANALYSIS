/**
 * SHELRICKTECH — the one analysis reward:risk floor (audit SIG-03, 21 Dec 2026).
 *
 * Every analysis surface (signal gates, scan / Worker / Gold reading, AI plan validation, Sniper Entry
 * desk, Market Scanner) uses this floor. A surface may ask for MORE (the Sniper desk defaults to 1:2, the
 * manual ticket to 2.0, the entry policy to 2.0) but never less. The bridge's order-side floor (1.2 in
 * bridge/mt5_bridge.py) is an execution setting and changes only with the owner's approval (Phase 2).
 */
export const ANALYSIS_MIN_RR = 1.5;

/** Highest minimum a user may ask for on the analysis surfaces. */
export const ANALYSIS_MAX_MIN_RR = 5;

/** A requested minimum R:R, clamped to [ANALYSIS_MIN_RR, ANALYSIS_MAX_MIN_RR]; `fallback` when not a number. */
export function clampMinRR(value, fallback = ANALYSIS_MIN_RR) {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.max(ANALYSIS_MIN_RR, Math.min(ANALYSIS_MAX_MIN_RR, n));
}
