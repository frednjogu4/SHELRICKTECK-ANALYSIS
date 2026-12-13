/** Offline evidence contracts only. Inputs MUST be synthetic fixtures, never live credentials.
 * No terminal/provider connection is imported or constructed here. */
export const ACTIONS = Object.freeze(['MANUAL_ENTRY', 'SNIPER_ENTRY', 'TARGET_CLOSE']);
export const TIMEFRAMES = Object.freeze(['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1']);
export const finite = value => typeof value === 'number' && Number.isFinite(value);
export const positive = value => finite(value) && value > 0;
export const text = value => typeof value === 'string' && /^[A-Za-z0-9_.:@/ -]{1,128}$/.test(value) && value.trim() === value;
export function fail(code) { throw new Error(code); }
export function fresh(at, now, maxAge = 5000) {
  return Number.isSafeInteger(now) && Number.isSafeInteger(at) && at > 0 && at <= now && now - at <= maxAge;
}
export function identityKey(identity) {
  if (!identity || !['EXNESS_MT5', 'DERIV'].includes(identity.broker)
    || !['REAL', 'DEMO'].includes(identity.mode)
    || !text(identity.accountId) || !text(identity.server)) fail('EXACT_IDENTITY_REQUIRED');
  return JSON.stringify([identity.broker, identity.accountId, identity.server, identity.mode]);
}
function common(raw, identity, now) {
  if (raw?.fixture !== true) fail('SYNTHETIC_FIXTURE_REQUIRED');
  identityKey(identity);
  if (!fresh(raw.observedAt, now) || !text(raw.sessionId) || raw.connected !== true
    || raw.snapshotComplete !== true || typeof raw.stopped !== 'boolean') fail('ACCOUNT_EVIDENCE_REQUIRED');
  const r = raw.riskEvidence;
  // Neither Deriv balance nor MT5 login is a substitute for independently verified risk facts.
  if (!r || r.source !== 'SIMULATED_ONLY' || r.verified !== true || !fresh(r.observedAt, now)
    || !positive(r.equity) || !positive(r.dayStartEquity) || !finite(r.freeMargin) || r.freeMargin < 0
    || !finite(r.dailyLoss) || r.dailyLoss < 0 || !Number.isInteger(r.consecutiveLosses)
    || r.consecutiveLosses < 0 || r.currency !== 'USD') fail('RISK_EVIDENCE_REQUIRED');
  if (!Array.isArray(raw.positions) || !Array.isArray(raw.pendingOrders)
    || [...raw.positions, ...raw.pendingOrders].some(id => !text(id))
    || new Set(raw.positions).size !== raw.positions.length
    || new Set(raw.pendingOrders).size !== raw.pendingOrders.length) fail('COMPLETE_EXPOSURE_REQUIRED');
  return { schema: 'offline-account-v1', simulationOnly: true, executionAuthorized: false,
    identity: structuredClone(identity), sessionId: raw.sessionId, observedAt: raw.observedAt,
    connected: true, permissionsVerified: true, stopped: raw.stopped, snapshotComplete: true,
    source: 'SIMULATED_ONLY', verified: true, currency: r.currency, equity: r.equity, dayStartEquity: r.dayStartEquity, riskObservedAt: r.observedAt, freeMargin: r.freeMargin,
    dailyLoss: r.dailyLoss, consecutiveLosses: r.consecutiveLosses, positions: [...raw.positions], pendingOrders: [...raw.pendingOrders] };
}
export function normalizeMt5Fixture(raw, { expectedServer, expectedCompany, now } = {}) {
  const a = raw?.account, t = raw?.terminal;
  if (!a || !t || !Number.isSafeInteger(a.login) || a.login <= 0
    || !text(expectedServer) || a.server !== expectedServer
    || !text(expectedCompany) || !/^Exness(?: |$)/.test(expectedCompany) || a.company !== expectedCompany
    || a.currency !== 'USD' || a.trade_allowed !== true || a.trade_expert !== true
    || t.connected !== true || t.trade_allowed !== true || t.tradeapi_disabled !== false
    || ![0, 2].includes(a.trade_mode)) fail('MT5_NATIVE_IDENTITY_OR_PERMISSION_REQUIRED');
  return common(raw, { broker: 'EXNESS_MT5', accountId: String(a.login), server: a.server,
    mode: a.trade_mode === 0 ? 'DEMO' : 'REAL' }, now);
}
export function normalizeDerivFixture(raw, { expectedAppId, now } = {}) {
  const a = raw?.authorize;
  if (!a || !text(a.loginid) || !text(expectedAppId) || raw.appId !== expectedAppId
    || ![0, 1, true, false].includes(a.is_virtual) || a.currency !== 'USD'
    || !Array.isArray(a.scopes) || !a.scopes.includes('trade')) fail('DERIV_NATIVE_IDENTITY_OR_PERMISSION_REQUIRED');
  return common(raw, { broker: 'DERIV', accountId: a.loginid, server: 'classic:' + expectedAppId,
    mode: a.is_virtual === 1 || a.is_virtual === true ? 'DEMO' : 'REAL' }, now);
}
