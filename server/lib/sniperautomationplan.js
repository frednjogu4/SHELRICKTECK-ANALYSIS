/** Owner-requested automation requirements, NOT an execution release or order authority.
 * This pure risk review does not size/send orders, register an adapter, arm a loop,
 * change settings, or clear STOP. Never feed browser assertions into a live risk gate.
 */
export const SNIPER_AUTOMATION_DRAFT = Object.freeze({
  schema: 'sniper-automation-draft-v1',
  status: 'DRAFT_ONLY',
  broker: 'mt5',
  environment: 'real',
  activation: 'EXPLICIT_OWNER_SWITCH_REQUIRED',
  entryMode: 'AUTOMATIC_AFTER_OWNER_ACTIVATION',
  marketScope: 'ALL_APP_SUPPORTED_BROKER_VERIFIED_TRADABLE',
  plannedRiskPercentOfEquity: 2,
  separateDollarRiskCap: null,
  maxOpenPositionsAccountWide: 1,
  pendingOrdersBeforeEntry: 0,
  dailyLossLimitSource: 'VERIFIED_SAVED_MAX_DAILY_LOSS_USD',
  stricterBackendLimitsApply: true,
  executionAuthorized: false,
});

const finite = n => typeof n === 'number' && Number.isFinite(n);
const positive = n => finite(n) && n > 0;
const nonnegative = n => finite(n) && n >= 0;
const bound = value => typeof value === 'string' && value.length > 0 && value === value.trim();

/** Review synthetic or already independently verified server evidence only.
 * observedAt is the evidence read time, not an inferred setting-save time.
 * USD accounts only; a non-USD implementation needs independently verified FX.
 * A successful review is NOT permission to trade: signal/news, authorization,
 * margin, catalogue, order_check, release and durable intent gates still apply.
 */
export function reviewSniperAutomationRisk({ account, settings, proposal, nowMs, maxAgeMs = 5000 } = {}) {
  const reasons = [];
  const fresh = value => finite(nowMs) && finite(maxAgeMs) && maxAgeMs > 0 && maxAgeMs <= 5000
    && finite(value) && value > 0 && value <= nowMs && nowMs - value <= maxAgeMs;
  const verdict = details => ({
    status: reasons.length ? 'BLOCKED' : 'WITHIN_DRAFT_RISK_LIMITS',
    withinRiskPlan: reasons.length === 0,
    executionAuthorized: false,
    requiresIndependentExecutionChecks: true,
    reasons: [...reasons],
    ...details,
  });
  if (!account || account.verified !== true || !fresh(account.observedAt)
    || !bound(account.binding) || account.broker !== 'mt5' || account.environment !== 'real'
    || account.currency !== 'USD' || account.connected !== true || account.stopped !== false
    || account.permissionsVerified !== true || account.snapshotComplete !== true
    || account.dailyNetVerified !== true || !finite(account.dailyNetPnlUsd)
    || !positive(account.equityUsd) || !Array.isArray(account.openPositionIds)
    || account.openPositionIds.some(id => !bound(id))
    || !Number.isInteger(account.pendingOrderCount) || account.pendingOrderCount < 0) {
    reasons.push('ACCOUNT_EVIDENCE_UNVERIFIED');
  }
  if (!settings || settings.verified !== true || !fresh(settings.observedAt)
    || !bound(settings.binding) || settings.binding !== account?.binding
    || !positive(settings.maxDailyLossUsd) || !positive(settings.protectedMaxDailyLossUsd)
    || !positive(settings.protectedMaxRiskPercent)
    || settings.protectedMaxRiskPercent > 100) {
    reasons.push('SAVED_RISK_LIMITS_UNVERIFIED');
  }
  if (!proposal || proposal.verified !== true || !fresh(proposal.observedAt)
    || !bound(proposal.binding) || proposal.binding !== account?.binding
    || proposal.appSupported !== true || proposal.brokerTradable !== true
    || !bound(proposal.brokerSymbol) || proposal.costsVerified !== true
    || !positive(proposal.brokerEstimatedStopLossUsd)
    || !nonnegative(proposal.feesAndSlippageBufferUsd)) {
    reasons.push('BROKER_PLAN_EVIDENCE_UNVERIFIED');
  }
  // Missing evidence never falls back to defaults, browser settings or invented prices.
  if (reasons.length) return verdict({});
  if (account.openPositionIds.length >= SNIPER_AUTOMATION_DRAFT.maxOpenPositionsAccountWide)
    reasons.push('ACCOUNT_POSITION_LIMIT');
  if (account.pendingOrderCount !== 0) reasons.push('PENDING_ORDERS_PRESENT');
  const effectiveRiskPercent = Math.min(SNIPER_AUTOMATION_DRAFT.plannedRiskPercentOfEquity, settings.protectedMaxRiskPercent);
  const riskBudgetUsd = account.equityUsd * (effectiveRiskPercent / 100);
  const plannedLossUsd = proposal.brokerEstimatedStopLossUsd + proposal.feesAndSlippageBufferUsd;
  const dailyLossUsedUsd = Math.max(0, -account.dailyNetPnlUsd);
  const effectiveDailyLossLimitUsd = Math.min(settings.maxDailyLossUsd, settings.protectedMaxDailyLossUsd);
  const remainingDailyLossUsd = Math.max(0, effectiveDailyLossLimitUsd - dailyLossUsedUsd);
  if (![riskBudgetUsd, plannedLossUsd, remainingDailyLossUsd].every(nonnegative)) {
    reasons.push('RISK_CALCULATION_INVALID');
    return verdict({});
  }
  if (plannedLossUsd > riskBudgetUsd) reasons.push('PER_TRADE_RISK_LIMIT');
  if (remainingDailyLossUsd === 0 || plannedLossUsd > remainingDailyLossUsd)
    reasons.push('DAILY_LOSS_BUDGET');
  return verdict({ effectiveRiskPercent, riskBudgetUsd, plannedLossUsd, effectiveDailyLossLimitUsd, remainingDailyLossUsd });
}
