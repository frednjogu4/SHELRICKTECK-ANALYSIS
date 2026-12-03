/** Continuous execution coordinator. Transport-neutral; never trusts browser signals.
 * Adapters are server-owned and must independently enforce broker risk/permission checks.
 * No production adapter is registered by default. A tested coordinator is not a live fill.
 */
import { randomUUID } from 'node:crypto';

const finite = x => typeof x === 'number' && Number.isFinite(x);
const positive = x => finite(x) && x > 0;
const fail = code => { throw Object.assign(new Error(code), { code }); };
const copy = value => structuredClone(value);
export const LOOP_CONTRACT = 'sniper-loop-v1';
export function accountKey({ broker, accountId, environment } = {}) {
  if (!['deriv', 'mt5'].includes(broker) || !['real', 'demo'].includes(environment)
    || typeof accountId !== 'string' || !accountId.trim() || accountId !== accountId.trim()) return null;
  return JSON.stringify([broker, accountId, environment]);
}

/** journal: {load(), save(snapshot)} synchronous durable write-before-send storage.
 * A journal is single-owner for its entire lifetime; no journal => no execution.
 * adapters: Map keyed by exact accountKey, never a default/fallback account.
 * authorize: independent server-side risk/news/permissions gate, run before each mutation.
 * Every timestamp is UTC epoch milliseconds. Account currency must be USD: no inferred FX.
 */
export function createSniperLoop({ adapters = new Map(), policy, journal, authorize,
  now = Date.now, id = randomUUID, schedule = setTimeout, unschedule = clearTimeout,
  intervalMs = 2000, maxEvidenceAgeMs = 5000 } = {}) {
  let generation = 0, busy = false, timer = null, disposed = false;
  let state = { contract: LOOP_CONTRACT, sessionId: null, enabled: false, phase: 'OFF', reason: 'NOT_STARTED',
    binding: null, targetUsd: null, minStrength: null, maxCycles: null, maxSessionLossUsd: null,
    active: null, pending: null, best: null, completedCycles: 0, sessionProfitUsd: 0,
    nextCheckAt: null, events: [], usedSignalIds: [] };
  try {
    const saved = journal?.load();
    if (saved) {
      if (saved.contract !== LOOP_CONTRACT || !Array.isArray(saved.events)
        || !Array.isArray(saved.usedSignalIds) || !Number.isInteger(saved.completedCycles)
        || !finite(saved.sessionProfitUsd)) fail('JOURNAL_INVALID');
      // Never silently resume after a restart, even if the previous request looked successful.
      state = { ...state, ...copy(saved), enabled: false, nextCheckAt: null, phase: 'RECONCILE_REQUIRED', reason: 'PROCESS_RESTART_REQUIRES_RECONCILIATION' };
    }
  } catch { state.phase = 'RECONCILE_REQUIRED'; state.reason = 'JOURNAL_UNREADABLE'; }

  function event(type, detail = {}) {
    state.events.unshift({ type, at: now(), ...detail });
    state.events.length = Math.min(state.events.length, 200);
  }
  function persist() {
    try { if (!journal) fail('DURABLE_JOURNAL_REQUIRED'); journal.save(copy(state)); }
    catch {
      state.enabled = false; state.phase = 'RECONCILE_REQUIRED'; state.reason = 'JOURNAL_WRITE_FAILED';
      generation++; clearTimer(); fail('JOURNAL_WRITE_FAILED');
    }
  }
  function clearTimer() { if (timer !== null) unschedule(timer); timer = null; state.nextCheckAt = null; }
  function halt(reason, reconcile = false) {
    state.enabled = false; state.phase = reconcile ? 'RECONCILE_REQUIRED' : 'PAUSED'; state.reason = reason;
    generation++; clearTimer(); event(state.phase, { reason });
    try { persist(); } catch { /* State stays fail-closed even if the disk has failed. */ }
  }
  const fresh = at => finite(at) && now() >= at && now() - at <= maxEvidenceAgeMs;
  const live = token => !disposed && state.enabled && generation === token;
  function requireLive(token) { if (!live(token)) fail('LOOP_CANCELLED'); }
  function releaseAllowed(binding) {
    if (policy?.executionAvailable !== true || policy?.automaticEntries !== true
      || policy?.automaticClosures !== true || binding?.environment === 'real' && policy?.realExecution !== true) fail('RELEASE_EXECUTION_UNAVAILABLE');
  }
  function adapterFor(binding) {
    const adapter = adapters.get(accountKey(binding));
    if (!adapter || adapter.contract !== LOOP_CONTRACT
      || !['context', 'catalogue', 'scan', 'prepare', 'enter', 'position', 'close', 'settlement'].every(k => typeof adapter[k] === 'function')) fail('BROKER_LOOP_ADAPTER_UNAVAILABLE');
    return adapter;
  }
  async function context(adapter, token) {
    requireLive(token); releaseAllowed(state.binding);
    const c = await adapter.context(); requireLive(token);
    if (accountKey(c) !== accountKey(state.binding) || !fresh(c.observedAt)
      || c.connected !== true || c.permissionsVerified !== true || c.stopped !== false
      || c.currency !== 'USD' || c.snapshotComplete !== true || c.pendingOrders !== 0
      || !Array.isArray(c.openPositionIds)) fail('ACCOUNT_EVIDENCE_UNVERIFIED');
    const expected = state.active ? String(state.active.positionId) : null;
    if (c.openPositionIds.some(p => String(p) !== expected)) fail('UNMANAGED_POSITION_OR_PENDING_ORDER');
    return c;
  }
  async function gate(adapter, token, action, evidence) {
    const c = await context(adapter, token);
    if (typeof authorize !== 'function') fail('INDEPENDENT_RISK_GATE_REQUIRED');
    const decision = await authorize({ action, binding: copy(state.binding), context: c, evidence: copy(evidence), targetUsd: state.targetUsd });
    requireLive(token); releaseAllowed(state.binding);
    if (!fresh(c.observedAt) || decision?.ok !== true || !fresh(decision.observedAt) || accountKey(decision.binding) !== accountKey(state.binding)) fail('INDEPENDENT_RISK_GATE_DENIED');
    return c;
  }
  function validSignal(s, symbols) {
    if (!s || !symbols.has(s.symbol) || !['BUY', 'SELL'].includes(s.direction)
      || typeof s.signalId !== 'string' || !s.signalId || typeof s.timeframe !== 'string' || !s.timeframe
      || !finite(s.strength) || s.strength < state.minStrength || s.strength > 100
      || !fresh(s.observedAt) || !finite(s.expiresAt) || s.expiresAt <= now()
      || s.expiresAt - s.observedAt > 300_000 || !positive(s.entry) || !positive(s.stopLoss) || !positive(s.takeProfit)
      || state.usedSignalIds.includes(s.signalId)) return false;
    const risk = s.direction === 'BUY' ? s.entry - s.stopLoss : s.stopLoss - s.entry;
    const reward = s.direction === 'BUY' ? s.takeProfit - s.entry : s.entry - s.takeProfit;
    return risk > 0 && reward / risk >= 2;
  }
  function ackMatches(ack, request) {
    return ack && ack.intentId === request.intentId && accountKey(ack.binding) === accountKey(state.binding)
      && ack.symbol === request.symbol && ack.direction === request.direction
      && fresh(ack.observedAt);
  }
  function armTimer(delay = intervalMs) {
    clearTimer(); if (!state.enabled || disposed) return;
    state.nextCheckAt = now() + delay;
    timer = schedule(() => { timer = null; void tick(); }, delay); timer?.unref?.();
  }
  async function enterBest(adapter, token) {
    state.phase = 'SCANNING'; state.best = null;
    await context(adapter, token);
    const catalogue = await adapter.catalogue(); requireLive(token);
    if (!catalogue || !fresh(catalogue.observedAt) || catalogue.complete !== true
      || !Array.isArray(catalogue.symbols) || !catalogue.symbols.length
      || catalogue.symbols.some(s => typeof s !== 'string' || !s)
      || new Set(catalogue.symbols).size !== catalogue.symbols.length) fail('CATALOGUE_INCOMPLETE');
    const symbols = [...catalogue.symbols];
    // The adapter must finish the entire eligible catalogue; a partial batch cannot claim best.
    const scan = await adapter.scan({ symbols: [...symbols] }); requireLive(token);
    if (!scan || !fresh(scan.observedAt) || scan.complete !== true || !Array.isArray(scan.results)
      || scan.results.length !== symbols.length || new Set(scan.results.map(s => s.symbol)).size !== symbols.length
      || scan.results.some(s => !symbols.includes(s.symbol))) fail('SCAN_INCOMPLETE');
    const valid = scan.results.filter(s => validSignal(s, new Set(symbols)))
      .sort((a, b) => b.strength - a.strength || a.symbol.localeCompare(b.symbol));
    if (!valid.length) { state.phase = 'WAITING'; state.reason = 'NO_FRESH_ELIGIBLE_SETUP'; return; }
    const candidate = valid[0]; state.best = copy(candidate);
    // Prepare must refresh signal + quote + broker sizing. A changed direction is not substituted.
    const plan = await adapter.prepare(copy(candidate)); requireLive(token);
    if (!validSignal(plan, new Set(symbols)) || plan.signalId !== candidate.signalId
      || plan.symbol !== candidate.symbol || plan.direction !== candidate.direction
      || plan.strength !== candidate.strength) fail('SIGNAL_CHANGED_RESCAN_REQUIRED');
    await gate(adapter, token, 'ENTER', plan);
    requireLive(token);
    if (!validSignal(plan, new Set(symbols))) fail('SIGNAL_EXPIRED_BEFORE_SEND');
    if (state.completedCycles >= state.maxCycles || state.sessionProfitUsd <= -state.maxSessionLossUsd) fail('SESSION_LIMIT_REACHED');
    const request = { ...copy(plan), binding: copy(state.binding), intentId: id(), targetUsd: state.targetUsd };
    state.phase = 'ENTERING'; state.pending = { kind: 'ENTER', request: copy(request) };
    state.usedSignalIds.push(plan.signalId); event('ENTRY_REQUESTED', { intentId: request.intentId, symbol: request.symbol, direction: request.direction });
    persist(); // Must reach durable storage before the adapter can send.
    requireLive(token);
    const ack = await adapter.enter(copy(request));
    // Even OFF during send cannot erase the eventual broker acknowledgment.
    if (!ackMatches(ack, request) || ack.status !== 'FILLED' || !ack.positionId || !positive(ack.entryPrice)
      || !finite(ack.entryAt) || ack.entryAt > now() || ack.entryAt < request.observedAt) fail('ENTRY_OUTCOME_UNKNOWN');
    state.active = { positionId: String(ack.positionId), symbol: ack.symbol, direction: ack.direction,
      entryPrice: ack.entryPrice, entryAt: ack.entryAt, strength: plan.strength, timeframe: plan.timeframe,
      targetUsd: state.targetUsd, netProfitUsd: null };
    state.pending = null; event('ENTRY_FILLED', copy(state.active)); persist();
    if (live(token)) { state.phase = 'MONITORING'; state.reason = 'BROKER_CONFIRMED_ENTRY'; }
  }
  async function settle(adapter, token) {
    const active = state.active;
    state.phase = 'SETTLING';
    const proof = await adapter.settlement({ positionId: active.positionId, binding: copy(state.binding) });
    requireLive(token);
    if (proof?.status === 'PENDING') { state.reason = 'FINAL_BROKER_HISTORY_PENDING'; return false; }
    if (proof?.status !== 'SETTLED' || proof.positionId !== active.positionId || !fresh(proof.observedAt)
      || accountKey(proof.binding) !== accountKey(state.binding) || proof.currency !== 'USD'
      || proof.costsVerified !== true || !finite(proof.realizedNetUsd) || !positive(proof.exitPrice)
      || !finite(proof.closedAt) || proof.closedAt < active.entryAt || proof.closedAt > now()
      || proof.flatVerified !== true || typeof proof.dealId !== 'string' || !proof.dealId) fail('SETTLEMENT_UNVERIFIED');
    // Separately re-read broker exposure before considering another entry.
    const c = await context(adapter, token);
    if (c.openPositionIds.length !== 0) { state.reason = 'WAITING_FOR_VERIFIED_FLAT'; return false; }
    state.completedCycles++; state.sessionProfitUsd = Math.round((state.sessionProfitUsd + proof.realizedNetUsd) * 100) / 100;
    event('CYCLE_COMPLETED', { ...copy(active), realizedNetUsd: proof.realizedNetUsd, closedAt: proof.closedAt,
      exitPrice: proof.exitPrice, dealId: proof.dealId });
    state.active = null; state.pending = null; state.reason = 'CLOSE_AND_FLAT_CONFIRMED'; persist();
    return true;
  }
  async function monitor(adapter, token) {
    if (state.phase === 'SETTLING') return settle(adapter, token);
    await context(adapter, token);
    const p = await adapter.position({ positionId: state.active.positionId, binding: copy(state.binding) }); requireLive(token);
    if (!p || p.positionId !== state.active.positionId || accountKey(p.binding) !== accountKey(state.binding)
      || !fresh(p.observedAt)) fail('POSITION_EVIDENCE_UNVERIFIED');
    if (p.status === 'CLOSED') return settle(adapter, token); // Broker SL/TP/expiry may close first.
    if (p.status !== 'OPEN' || p.symbol !== state.active.symbol || p.direction !== state.active.direction
      || p.currency !== 'USD' || p.costsVerified !== true || !finite(p.netProfitUsd)) fail('POSITION_EVIDENCE_UNVERIFIED');
    state.active.netProfitUsd = p.netProfitUsd; state.phase = 'MONITORING';
    if (p.netProfitUsd < state.active.targetUsd) return false;
    if (p.closeable !== true) { state.reason = 'BROKER_RESALE_OR_CLOSE_UNAVAILABLE'; return false; }
    await gate(adapter, token, 'CLOSE', p);
    const request = { binding: copy(state.binding), positionId: p.positionId, symbol: p.symbol,
      direction: p.direction, intentId: id(), targetUsd: state.active.targetUsd };
    state.phase = 'CLOSING'; state.pending = { kind: 'CLOSE', request: copy(request) };
    event('CLOSE_REQUESTED', { intentId: request.intentId, positionId: p.positionId, triggerNetUsd: p.netProfitUsd }); persist();
    requireLive(token);
    const ack = await adapter.close(copy(request));
    if (!ackMatches(ack, request) || ack.positionId !== p.positionId) fail('CLOSE_OUTCOME_UNKNOWN');
    if (ack.status === 'NOT_SENT' && ['NET_TARGET_NOT_REACHED', 'CLOSE_UNAVAILABLE'].includes(ack.reason)) {
      state.pending = null; state.phase = 'MONITORING'; state.reason = ack.reason; persist(); return false;
    }
    if (ack.status !== 'CLOSED') fail('CLOSE_OUTCOME_UNKNOWN');
    state.pending = null; state.phase = 'SETTLING'; event('CLOSE_ACKNOWLEDGED', { positionId: p.positionId }); persist();
    if (!live(token)) {
      state.phase = 'RECONCILE_REQUIRED'; state.reason = 'OFF_AFTER_CLOSE_ACKNOWLEDGMENT'; persist(); return false;
    }
    return settle(adapter, token);
  }
  async function tick() {
    if (busy || !state.enabled || disposed) return;
    clearTimer(); busy = true; const token = generation;
    try {
      releaseAllowed(state.binding); const adapter = adapterFor(state.binding);
      if (state.active && !await monitor(adapter, token)) return;
      requireLive(token);
      if (state.completedCycles >= state.maxCycles || state.sessionProfitUsd <= -state.maxSessionLossUsd) fail('SESSION_LIMIT_REACHED');
      // Close -> final history -> flat -> fresh full scan -> entry, in the same iteration.
      await enterBest(adapter, token);
      if (live(token)) persist();
    } catch (e) {
      if (e.code !== 'LOOP_CANCELLED') halt(e.code || 'BROKER_OR_TRANSPORT_ERROR', !!state.pending || !!state.active);
    } finally { busy = false; if (state.enabled) armTimer(); }
  }
  function start({ binding, targetUsd, minStrength = 75, maxCycles = 10, maxSessionLossUsd } = {}) {
    if (disposed) fail('LOOP_DISPOSED');
    if (busy || state.enabled) fail('LOOP_ALREADY_RUNNING');
    if (state.active || state.pending || state.phase === 'RECONCILE_REQUIRED') fail('RECONCILIATION_REQUIRED');
    if (!accountKey(binding)) fail('EXPLICIT_ACCOUNT_BINDING_REQUIRED');
    // Do not journal arbitrary client fields (e.g. a mistakenly included credential).
    binding = { broker: binding.broker, accountId: binding.accountId, environment: binding.environment };
    if (!positive(targetUsd) || !finite(minStrength) || minStrength < 50 || minStrength > 100
      || !Number.isInteger(maxCycles) || maxCycles < 1 || maxCycles > 200 || !positive(maxSessionLossUsd)) fail('INVALID_SESSION_RULES');
    releaseAllowed(binding); adapterFor(binding);
    if (!journal || typeof journal.save !== 'function' || typeof journal.load !== 'function') fail('DURABLE_JOURNAL_REQUIRED');
    if (typeof authorize !== 'function') fail('INDEPENDENT_RISK_GATE_REQUIRED');
    generation++;
    state = { ...state, sessionId: id(), enabled: true, phase: 'SCANNING', reason: 'SESSION_AUTHORIZED',
      binding: copy(binding), targetUsd, minStrength, maxCycles, maxSessionLossUsd,
      best: null, completedCycles: 0, sessionProfitUsd: 0, events: [] };
    event('SESSION_STARTED', { binding: copy(binding), targetUsd }); persist(); armTimer(0);
    return status();
  }
  function stop() {
    generation++; clearTimer(); state.enabled = false;
    state.phase = state.pending || state.active ? 'RECONCILE_REQUIRED' : 'OFF';
    state.reason = state.pending ? 'OFF_WITH_REQUEST_IN_FLIGHT' : state.active ? 'OFF_WITH_OPEN_POSITION' : 'USER_OFF';
    event('SESSION_STOPPED', { reason: state.reason });
    if (journal) { try { persist(); } catch { /* Already fail-closed. */ } }
    return status();
  }
  function status() {
    return { ...copy(state), busy, serverTime: now(),
      available: policy?.executionAvailable === true && policy?.automaticEntries === true && policy?.automaticClosures === true && adapters.size > 0 && !!journal && typeof authorize === 'function',
      registeredAccounts: adapters.size, notice: 'Targets trigger close requests, not guaranteed fill prices or exact realized profit. OFF stops this coordinator, not broker SL/TP. No automatic restart or unknown-outcome retry.' };
  }
  return { start, stop, tick, status, dispose() { stop(); disposed = true; } };
}
