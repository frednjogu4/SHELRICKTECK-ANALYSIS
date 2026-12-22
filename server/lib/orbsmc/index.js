/* ================================================================
 * ORB + SMC research module — public entry point.
 *
 * Everything the platform needs to classify an instrument/timeframe from
 * closed candles, and nothing it needs to trade. Import from here rather
 * than reaching into individual engine files:
 *
 *   from server/lib/orbsmc/index.js  (a directory-relative specifier is
 *   deliberately not written here: the packaging check reads import strings
 *   out of every file under server/, comment included)
 *
 * Layering (kept deliberately separate):
 *   ../orb/*    PART A — opening range, breakout, retest, bias, sessions, quality
 *   ../smc/*    PART B — liquidity sweep, displacement, BOS/CHoCH, FVG, plan, sequence
 *   ./combine.js PART C — classification that keeps both reads identifiable
 *   ./card.js    PART C — the universal signal card
 *   ./backtest.js PART D — out-of-sample / walk-forward validation
 * ================================================================ */

/* ---- PART A ---- */
export { analyzeOrb, orbVerdict, orbSummaryRow, ORB_DURATIONS, ORB_REPORT_VERSION } from '../orb/orb.js';
export { ORB_ENGINE_VERSION } from '../orb/range.js';
export { computeOpeningRange, historicalOpeningRanges, inferGranularitySec } from '../orb/range.js';
export { analyzeBreakouts, resolveConfirmMethod, BREAKOUT_DEFAULTS, BREAKOUT_ENGINE_VERSION } from '../orb/breakout.js';
export { assessRangeQuality, currentAtr, QUALITY_DEFAULTS, QUALITY_ENGINE_VERSION } from '../orb/quality.js';
export { computeDailyBias, BIAS_DEFAULTS, BIAS_ENGINE_VERSION } from '../orb/bias.js';
export {
  SESSION_DEFINITIONS, SESSION_IDS, sessionDefinitionFor, resolveSessionWindows, sessionAt,
  sessionIntelligence, previousSessionWindows, sessionOffsetReport, currentSessionLabel
} from '../orb/sessions.js';
export { tzOffsetSeconds, utcFromWallTime, isDaylightSaving } from '../orb/timezone.js';

/* ---- PART B ---- */
export { analyzeSmcFlow, SMC_DEFAULTS, SMC_ENGINE_VERSION, sequenceConfidence } from '../smc/engine.js';
export { buildLiquidityMap, sweepEvents, swingPoints, weeklyFromDaily, LIQUIDITY_DEFAULTS } from '../smc/liquidity.js';
export { detectDisplacement, DISPLACEMENT_DEFAULTS } from '../smc/displacement.js';
export { detectBos, relevantSwing, BOS_DEFAULTS } from '../smc/structure.js';
export { detectFairValueGaps, mitigationState, FVG_DEFAULTS } from '../smc/fvg.js';
export { buildTradePlan, PLAN_DEFAULTS } from '../smc/plan.js';
export { validateSequence, nextRequiredCondition, isTerminal, STAGES, SEQUENCE_STATUSES } from '../smc/sequence.js';
export { setupId, hash32, timeframeLabel } from '../smc/setupId.js';

/* ---- PART C ---- */
export { analyzeCombined, CLASSIFICATIONS, COMBINE_ENGINE_VERSION } from './combine.js';
export { evaluateSupport } from '../orbsmc/combine.js';
export { buildSignalCard, REQUIRED_FIELDS, CARD_VERSION } from './card.js';

/* ---- PART D ---- */
export { runOrbSmcBacktest, outcomeMetrics, smcFunnel, slippageSensitivity, volatilityRegime, REGIMES, COST_DEFAULTS, BACKTEST_VERSION } from './backtest.js';

import { analyzeOrb } from '../orb/orb.js';
import { analyzeSmcFlow } from '../smc/engine.js';
import { analyzeCombined } from './combine.js';
import { buildSignalCard } from './card.js';

/**
 * One call for the whole research stack.
 *
 * Returns the combined classification, the universal card, and both engine
 * reads side by side. The individual engines are exported above so a caller
 * that only needs one of them can ask for one — the ORB-only and SMC-only
 * answers must remain reachable, never only the merged view.
 *
 * @param {object} args  symbol, instrument, candles, daily?, htf?, granularitySec,
 *                       durations?, sessionId?, nowSec?, account?, platformRisk?,
 *                       newsEvents?, tickSize?, decimals?, config?
 */
export function analyzeInstrument(args = {}) {
  const combined = analyzeCombined(args);
  const orbOnly = analyzeOrb(args);
  const smcOnly = analyzeSmcFlow(Object.assign({}, args, {
    sessionWindows: orbOnly.session && orbOnly.session.available ? orbOnly.session.windows : args.sessionWindows,
    openingRange: orbOnly.available && orbOnly.ranges && orbOnly.ranges[0] ? orbOnly.ranges[0].range : null
  }));
  const card = buildSignalCard(combined, {
    nowSec: args.nowSec,
    sourceModule: args.sourceModule || 'ORB Intelligence'
  });
  return { combined, card, orbOnly, smcOnly, analysisOnly: true, executionImplied: false };
}

export const ORB_SMC_MODULE_VERSION = 'orb-smc-module-v1';
