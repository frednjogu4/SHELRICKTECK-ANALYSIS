/** OFFLINE MODEL ONLY. Not mounted by any HTTP/WS handler and never authorizes live execution.
 * Reuses the private fsynced journal interface; the only accepted sender is code-owned memory simulation. */
import { randomBytes, createHash } from 'node:crypto';
import { ENTRY_POLICY } from '../entrypolicy.js';
import { ACTIONS, TIMEFRAMES, fail, finite, positive, text, fresh, identityKey } from './evidence.js';
import { isOfflineBroker } from './simulator.js';
const copy = value => structuredClone(value);
const nonnegative = value => finite(value) && value >= 0;
const hash = value => createHash('sha256').update(value).digest('hex');
const STATUSES = new Set(['PREPARED', 'SIMULATED_ACKNOWLEDGED', 'SIMULATED_REJECTED', 'SIMULATED_OUTCOME_UNKNOWN']);
function restoredState(value) {
  if (value === null) return { schema: 'offline-intents-v1', halted: false, intents: [], exposure: null };
  if (!value || value.schema !== 'offline-intents-v1' || typeof value.halted !== 'boolean'
    || !Array.isArray(value.intents) || value.intents.length > 256
    || value.intents.some(row => !row || !/^[a-f0-9]{64}$/.test(row.intentHash) || !STATUSES.has(row.status))
    || new Set(value.intents.map(row => row.intentHash)).size !== value.intents.length) fail('JOURNAL_CORRUPT');
  return copy(value);
}
export function createOfflineExecutionHarness({ runtime = 'local-offline', broker, journal, now = Date.now } = {}) {
  if (runtime !== 'local-offline' || !isOfflineBroker(broker)) fail('OFFLINE_CODE_OWNED_SIMULATOR_REQUIRED');
  if (!journal || typeof journal.load !== 'function' || typeof journal.save !== 'function') fail('DURABLE_JOURNAL_REQUIRED');
  const prior = journal.load(), state = restoredState(prior), grants = new Map();
  let busy = false, generation = 0, broken = false;
  let reconciliation = !!prior && (state.intents.length > 0 || state.exposure !== null);
  function persist() {
    try { if (journal.save(copy(state)) !== undefined) fail('SYNCHRONOUS_DURABILITY_REQUIRED'); }
    catch { broken = true; reconciliation = true; grants.clear(); generation++; fail('JOURNAL_FAILED'); }
  }
  function available() {
    if (broken) fail('JOURNAL_FAILED');
    if (state.halted) fail('STOP_LATCHED');
    if (reconciliation) fail('RECONCILIATION_REQUIRED');
  }
  function account(snapshot) {
    const a = snapshot?.account;
    if (!a || a.schema !== 'offline-account-v1' || a.simulationOnly !== true || a.executionAuthorized !== false
      || a.source !== 'SIMULATED_ONLY' || a.verified !== true || !fresh(a.observedAt, now())
      || a.connected !== true || a.permissionsVerified !== true || a.snapshotComplete !== true
      || !text(a.sessionId) || a.stopped !== false || a.currency !== 'USD'
      || !positive(a.equity) || !positive(a.dayStartEquity) || !fresh(a.riskObservedAt, now()) || !nonnegative(a.freeMargin) || !nonnegative(a.dailyLoss)
      || !Number.isInteger(a.consecutiveLosses) || a.consecutiveLosses < 0
      || !Array.isArray(a.positions) || !Array.isArray(a.pendingOrders)
      || [...a.positions, ...a.pendingOrders].some(id => !text(id))) fail('FRESH_ACCOUNT_EVIDENCE_REQUIRED');
    identityKey(a.identity); return a;
  }
  function check(snapshot, request, grant, token) {
    available();
    if (token !== generation || !grants.has(request.grant) || now() >= grant.expiresAt
      || !grant.actions.includes(request.action)) fail('AUTHORIZATION_REVOKED_OR_EXPIRED');
    let a;
    try { a = account(snapshot); }
    catch (error) { grants.clear(); generation++; throw error; }
    const binding = identityKey(a.identity);
    if (binding !== grant.binding || a.sessionId !== grant.sessionId) { grants.clear(); generation++; fail('ACCOUNT_OR_SESSION_CHANGED'); }
    const q = snapshot.quote, s = snapshot.signal, i = snapshot.instrument;
    if (!q || q.source !== 'SIMULATED_ONLY' || q.symbol !== request.symbol || !fresh(q.observedAt, now())
      || !positive(q.bid) || !positive(q.ask) || q.ask < q.bid) fail('FRESH_QUOTE_REQUIRED');
    if (!s || s.source !== 'SIMULATED_ONLY' || !text(s.id) || s.symbol !== request.symbol
      || !['BUY', 'SELL'].includes(s.direction) || s.direction !== request.direction
      || !fresh(s.observedAt, now()) || !Number.isSafeInteger(s.expiresAt) || s.expiresAt <= now()
      || s.complete !== true || s.repaintFree !== true || !Array.isArray(s.timeframes)
      || s.timeframes.length !== TIMEFRAMES.length || new Set(s.timeframes.map(t => t.timeframe)).size !== TIMEFRAMES.length
      || TIMEFRAMES.some(tf => !s.timeframes.some(t => t.timeframe === tf && t.closed === true
        && t.direction === s.direction && fresh(t.observedAt, now())
        && Number.isSafeInteger(t.closedAt) && t.closedAt > 0 && t.closedAt <= now()))
      || !positive(s.entry) || !positive(s.stop) || !positive(s.takeProfit)
      || !(s.direction === 'BUY' ? s.stop < s.entry && s.takeProfit > s.entry : s.stop > s.entry && s.takeProfit < s.entry)) fail('CURRENT_COMPLETE_DIRECTIONAL_SIGNAL_REQUIRED');
    if (!i || i.source !== 'SIMULATED_ONLY' || i.liveSupported !== false || i.kind !== 'SIMULATED_LINEAR'
      || i.symbol !== request.symbol || !fresh(i.observedAt, now()) || i.tradable !== true
      || !positive(i.minQuantity) || !positive(i.maxQuantity) || i.maxQuantity < i.minQuantity
      || !positive(i.quantityStep) || !positive(i.cashPerPriceUnit) || !positive(i.marginPerUnit)
      || i.costsVerified !== true || !nonnegative(i.feesPerUnit) || !nonnegative(i.slippagePerUnit)) fail('UNSUPPORTED_OR_UNVERIFIED_PRODUCT');
    const stopDistance = Math.abs(s.entry - s.stop);
    if ((q.ask - q.bid) / stopDistance > ENTRY_POLICY.maxSpreadStopRatio) fail('SPREAD_LIMIT');
    if (request.action === 'TARGET_CLOSE') {
      const p = snapshot.position, owned = state.exposure;
      if (!owned || (request.quantity !== undefined && request.quantity !== owned.quantity) || request.positionId !== owned.positionId || owned.binding !== binding
        || owned.symbol !== request.symbol || owned.direction !== s.direction
        || a.pendingOrders.length !== 0 || a.positions.length !== 1 || a.positions[0] !== owned.positionId
        || !p || p.source !== 'SIMULATED_ONLY' || p.positionId !== owned.positionId
        || p.binding !== binding || p.symbol !== owned.symbol || p.direction !== owned.direction
        || p.quantity !== owned.quantity || !fresh(p.observedAt, now()) || p.closeable !== true
        || p.costsVerified !== true || !finite(p.targetComparableNet) || !positive(request.targetUsd)
        || p.targetComparableNet < request.targetUsd) fail('OWNED_CLOSEABLE_TARGET_POSITION_REQUIRED');
      return { binding, account: a, quote: q, signal: s, quantity: owned.quantity,
        side: s.direction === 'BUY' ? 'SELL' : 'BUY', positionId: owned.positionId };
    }
    if (request.positionId !== undefined || request.targetUsd !== undefined) fail('ACTION_FIELDS_MISMATCH');
    if (state.exposure || a.positions.length >= ENTRY_POLICY.maxAccountExposure || a.pendingOrders.length) fail('ACCOUNT_EXPOSURE_LIMIT');
    if (a.dailyLoss / Math.min(a.equity, a.dayStartEquity) * 100 >= ENTRY_POLICY.maxDailyLossPct || a.consecutiveLosses >= 3) fail('DAILY_OR_CONSECUTIVE_LOSS_HALT');
    const quantity = request.quantity;
    if (!positive(quantity) || quantity < i.minQuantity || quantity > i.maxQuantity
      || Math.abs(quantity / i.quantityStep - Math.round(quantity / i.quantityStep)) > 1e-8) fail('EXACT_NATIVE_SIZE_REQUIRED');
    const price = s.direction === 'BUY' ? q.ask : q.bid;
    if (Math.abs(price - s.entry) / stopDistance > ENTRY_POLICY.maxEntryDriftR) fail('ENTRY_DRIFT_LIMIT');
    const loss = (s.direction === 'BUY' ? price - s.stop : s.stop - price) * quantity * i.cashPerPriceUnit;
    const reward = (s.direction === 'BUY' ? s.takeProfit - price : price - s.takeProfit) * quantity * i.cashPerPriceUnit;
    const costs = (i.feesPerUnit + i.slippagePerUnit) * quantity;
    if (!positive(loss) || !positive(reward) || !positive(loss + costs)
      || !finite(reward - costs) || (reward - costs) / (loss + costs) < ENTRY_POLICY.minNetRR
      || (loss + costs) / a.equity * 100 > ENTRY_POLICY.maxRiskPct) fail('ENTRY_RISK_OR_NET_RR_LIMIT');
    if (quantity * i.marginPerUnit > a.freeMargin * ENTRY_POLICY.maxFreeMarginFraction) fail('FREE_MARGIN_LIMIT');
    return { binding, account: a, quote: q, signal: s, quantity, side: s.direction };
  }
  return Object.freeze({
    async authorize({ identity, sessionId, actions, ttlMs, confirmed, purpose } = {}) {
      available();
      if (confirmed !== true || purpose !== 'OFFLINE_ONLY' || !Array.isArray(actions) || !actions.length
        || new Set(actions).size !== actions.length || actions.some(action => !ACTIONS.includes(action))
        || !Number.isInteger(ttlMs) || ttlMs < 1 || ttlMs > 60000) fail('EXPLICIT_SCOPED_OFFLINE_AUTHORIZATION_REQUIRED');
      const token = generation, a = account(await broker.read()); available();
      if (token !== generation) fail('AUTHORIZATION_REVOKED_OR_EXPIRED');
      const binding = identityKey(identity);
      if (binding !== identityKey(a.identity) || sessionId !== a.sessionId) fail('ACCOUNT_OR_SESSION_CHANGED');
      const id = randomBytes(32).toString('hex'), expiresAt = now() + ttlMs;
      grants.set(id, { binding, sessionId, actions: [...actions], expiresAt });
      return { id, expiresAt, simulationOnly: true, executionAuthorized: false };
    },
    revoke(id) { grants.delete(id); generation++; },
    stop() { state.halted = true; grants.clear(); generation++; persist(); },
    status() { return { simulationOnly: true, executionAuthorized: false, brokerSubmitted: false,
      halted: state.halted, reconciliationRequired: reconciliation, journalFailed: broken,
      intentCount: state.intents.length, exposure: copy(state.exposure) }; },
    async execute(request) {
      available();
      if (busy) fail('ANOTHER_INTENT_IN_FLIGHT');
      if (!request || Object.keys(request).some(k => !['intentId', 'grant', 'action', 'symbol', 'direction', 'quantity', 'positionId', 'targetUsd'].includes(k))
        || !/^[A-Za-z0-9_-]{16,80}$/.test(request.intentId || '') || !ACTIONS.includes(request.action)
        || !text(request.symbol)) fail('INVALID_INTENT');
      const intentHash = hash(request.intentId);
      if (state.intents.some(r => r.intentHash === intentHash)) fail('DUPLICATE_INTENT');
      if (state.intents.length >= 256) fail('JOURNAL_CAPACITY_REVIEW_REQUIRED');
      const grant = grants.get(request.grant);
      if (!grant) fail('EXPLICIT_OFFLINE_AUTHORIZATION_REQUIRED');
      const token = generation; busy = true;
      try {
        const first = check(await broker.read(), request, grant, token);
        const commitSnapshot = await broker.read();
        const current = check(commitSnapshot, request, grant, token);
        // Re-reading may not silently switch the reviewed signal, even if direction is unchanged.
        if (first.signal.id !== current.signal.id) fail('SIGNAL_CHANGED');
        const payload = { intentHash, action: request.action, binding: current.binding, symbol: request.symbol,
          side: current.side, quantity: current.quantity, positionId: current.positionId || null,
          quoteAt: current.quote.observedAt, signalId: current.signal.id, simulationOnly: true };
        const record = { ...payload, status: 'PREPARED' }; state.intents.push(record); persist();
        // Fsync may consume freshness/authorization time; recheck after persistence too.
        try { check(commitSnapshot, request, grant, token); }
        catch (error) { reconciliation = true; grants.clear(); generation++; throw error; }
        // No await between this final check and the code-owned in-memory send.
        let ack;
        try { ack = broker.send(payload); }
        catch { ack = { status: 'SIMULATED_OUTCOME_UNKNOWN', intentHash, simulationOnly: true, brokerSubmitted: false }; }
        record.status = ack.status;
        if (ack.status === 'SIMULATED_OUTCOME_UNKNOWN') { reconciliation = true; grants.clear(); generation++; }
        if (ack.status === 'SIMULATED_ACKNOWLEDGED') state.exposure = request.action === 'TARGET_CLOSE' ? null
          : { positionId: ack.positionId, binding: current.binding, symbol: request.symbol, direction: current.signal.direction, quantity: current.quantity };
        persist();
        return { ...ack, executionAuthorized: false, realizedBrokerPnl: null };
      } finally { busy = false; }
    }
  });
}
