import test from 'node:test';
import assert from 'node:assert/strict';
import { SNIPER_AUTOMATION_DRAFT as profile, reviewSniperAutomationRisk as review } from '../lib/sniperautomationplan.js';
import { RELEASE_POLICY } from '../lib/releasepolicy.js';
import { createApp, configFromEnv } from '../app.js';

// Entirely synthetic account/spec/cost evidence. No terminal or broker transport.
function evidence() {
  const nowMs = 1800000000000, binding = 'synthetic-account-binding';
  return { nowMs,
    account: { binding, observedAt: nowMs, verified: true, broker: 'mt5', environment: 'real', currency: 'USD',
      connected: true, stopped: false, permissionsVerified: true, snapshotComplete: true,
      dailyNetVerified: true, dailyNetPnlUsd: 0, equityUsd: 1000, openPositionIds: [], pendingOrderCount: 0 },
    settings: { binding, observedAt: nowMs, verified: true, maxDailyLossUsd: 50, protectedMaxDailyLossUsd: 100, protectedMaxRiskPercent: 2 },
    proposal: { binding, observedAt: nowMs, verified: true, appSupported: true, brokerTradable: true,
      brokerSymbol: 'MOCK_EURUSD', costsVerified: true, brokerEstimatedStopLossUsd: 18, feesAndSlippageBufferUsd: 2 },
  };
}
test('requested draft is 2% equity, not $5, all supported tradable markets and one position account-wide', () => {
  assert.equal(Object.isFrozen(profile), true);
  assert.equal(profile.plannedRiskPercentOfEquity, 2);
  assert.equal(profile.separateDollarRiskCap, null);
  assert.equal(profile.maxOpenPositionsAccountWide, 1);
  assert.equal(profile.marketScope, 'ALL_APP_SUPPORTED_BROKER_VERIFIED_TRADABLE');
  assert.equal(profile.dailyLossLimitSource, 'VERIFIED_SAVED_MAX_DAILY_LOSS_USD');
  const result = review(evidence());
  assert.equal(result.withinRiskPlan, true); assert.equal(result.riskBudgetUsd, 20);
  assert.equal(result.plannedLossUsd, 20); assert.equal(result.executionAuthorized, false);
  assert.equal(RELEASE_POLICY.executionAvailable, false); assert.equal(RELEASE_POLICY.realExecution, false);
});
test('risk review is side-effect-free and never execution authorization, even with extra enable flags', () => {
  const input = evidence(), before = structuredClone(input);
  const result = review({ ...input, executionAvailable: true, enabled: true, realExecution: true });
  assert.deepEqual(input, before); assert.equal(result.executionAuthorized, false);
  assert.equal(result.requiresIndependentExecutionChecks, true);
  assert.equal(JSON.stringify(result).includes(input.account.binding), false);
});
test('stricter protected limits remain in effect; 2% is a ceiling, not a minimum', () => {
  const input = evidence(); input.settings.protectedMaxRiskPercent = 1;
  const result = review(input);
  assert.equal(result.effectiveRiskPercent, 1); assert.equal(result.riskBudgetUsd, 10);
  assert.ok(result.reasons.includes('PER_TRADE_RISK_LIMIT'));
});
test('any existing account-wide position or pending order blocks a new-entry risk review', () => {
  for (const patch of [{ openPositionIds: ['manual-other-market'] }, { pendingOrderCount: 1 }]) {
    const input = evidence(); Object.assign(input.account, patch);
    assert.equal(review(input).withinRiskPlan, false);
  }
});
test('saved daily loss includes current losses and enough remaining budget for the proposed stop plus costs', () => {
  const input = evidence(); input.account.dailyNetPnlUsd = -31;
  let result = review(input); assert.equal(result.remainingDailyLossUsd, 19);
  assert.ok(result.reasons.includes('DAILY_LOSS_BUDGET'));
  input.settings.maxDailyLossUsd = 51; result = review(input); assert.equal(result.withinRiskPlan, true);
  input.account.dailyNetPnlUsd = -51; assert.equal(review(input).remainingDailyLossUsd, 0);
  input.account.dailyNetPnlUsd = 100; assert.equal(review(input).remainingDailyLossUsd, 51, 'profits do not enlarge the saved loss budget');
});
test('costs count against per-trade cap and equity changes are re-evaluated', () => {
  const input = evidence(); input.proposal.feesAndSlippageBufferUsd = 2.01;
  assert.ok(review(input).reasons.includes('PER_TRADE_RISK_LIMIT'));
  input.proposal.feesAndSlippageBufferUsd = 2; input.account.equityUsd = 500;
  assert.equal(review(input).riskBudgetUsd, 10); assert.equal(review(input).withinRiskPlan, false);
});
test('missing, stale, future, mismatched, incomplete or non-USD evidence fails closed', () => {
  for (const group of ['account', 'settings', 'proposal']) {
    for (const patch of [{ verified: false }, { observedAt: 0 }, { observedAt: 1799999994999 }, { observedAt: 1800000000001 }, { binding: 'different' }]) {
      const input = evidence(); Object.assign(input[group], patch);
      assert.equal(review(input).withinRiskPlan, false, JSON.stringify({group,patch}));
    }
    const input = evidence(); delete input[group]; assert.equal(review(input).withinRiskPlan, false);
  }
  for (const patch of [{ currency: 'KES' }, { stopped: true }, { stopped: null }, { snapshotComplete: false },
    { permissionsVerified: false }, { dailyNetVerified: false }, { environment: 'demo' }, { broker: 'deriv' },
    { binding: 'different' }, { openPositionIds: null }, { pendingOrderCount: undefined }]) {
    const input = evidence(); Object.assign(input.account, patch); assert.equal(review(input).withinRiskPlan, false);
  }
});
test('numeric strings, zero/missing daily loss and invalid calculated numbers never get defaults', () => {
  for (const value of [undefined, null, 0, -1, NaN, Infinity, '50']) {
    const input = evidence(); input.settings.maxDailyLossUsd = value; assert.equal(review(input).withinRiskPlan, false);
  }
  for (const value of [undefined, null, 0, -1, NaN, Infinity, '1000']) {
    const input = evidence(); input.account.equityUsd = value; assert.equal(review(input).withinRiskPlan, false);
  }
  const input = evidence(); input.proposal.brokerEstimatedStopLossUsd = Number.MAX_VALUE;
  input.proposal.feesAndSlippageBufferUsd = Number.MAX_VALUE;
  assert.ok(review(input).reasons.includes('RISK_CALCULATION_INVALID'));
});
test('all-market scope does not bypass supported-symbol, tradability, costs or freshness evidence', () => {
  for (const patch of [{ brokerTradable: false }, { appSupported: false }, { costsVerified: false },
    { brokerSymbol: '' }, { brokerEstimatedStopLossUsd: 0 }, { feesAndSlippageBufferUsd: -1 }]) {
    const input = evidence(); Object.assign(input.proposal, patch); assert.equal(review(input).withinRiskPlan, false);
  }
  assert.equal(review({ ...evidence(), maxAgeMs: 60000 }).withinRiskPlan, false);
  assert.equal(review({ ...evidence(), nowMs: undefined }).withinRiskPlan, false);
});
test('plan endpoint is authenticated, read-only, no-store and cannot arm the production loop', async t => {
  const token = 'synthetic-plan-test-token';
  const app = createApp({ store: {}, config: { ...configFromEnv({}), localApiToken: token }, feed: {} });
  const server = app.listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r));
  t.after(async () => { app.locals.sniperLoop.dispose(); await new Promise(r => server.close(r)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(base + '/api/sniper/automation-plan')).status, 401);
  const headers = { 'x-aurum-local-api-token': token };
  const result = await fetch(base + '/api/sniper/automation-plan', { headers });
  assert.equal(result.status, 200); assert.equal(result.headers.get('cache-control'), 'no-store');
  const body = await result.json(); assert.equal(body.status, 'DRAFT_ONLY'); assert.equal(body.executionAuthorized, false);
  assert.equal(body.plannedRiskPercentOfEquity, 2); assert.equal(body.maxOpenPositionsAccountWide, 1);
  assert.equal((await fetch(base + '/api/sniper/automation-plan', { method: 'POST', headers })).status, 404);
  assert.equal(app.locals.sniperLoop.status().enabled, false); assert.equal(app.locals.sniperLoop.status().registeredAccounts, 0);
  const start = await fetch(base + '/api/sniper/loop/start', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ binding: { broker: 'mt5', environment: 'real', accountId: 'synthetic-account' },
      targetUsd: 3, maxSessionLossUsd: 50, executionAvailable: true, realExecution: true }) });
  assert.equal(start.status, 403); assert.equal(app.locals.sniperLoop.status().enabled, false);
});

test('saved daily loss cannot relax a stricter protected backend daily cap', () => {
  const input = evidence(); input.settings.protectedMaxDailyLossUsd = 10;
  let result = review(input); assert.equal(result.effectiveDailyLossLimitUsd, 10);
  assert.ok(result.reasons.includes('DAILY_LOSS_BUDGET'));
  delete input.settings.protectedMaxDailyLossUsd;
  result = review(input); assert.ok(result.reasons.includes('SAVED_RISK_LIMITS_UNVERIFIED'));
});
