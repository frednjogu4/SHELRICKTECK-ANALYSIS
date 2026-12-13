import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeMt5Fixture, normalizeDerivFixture, identityKey, TIMEFRAMES } from '../lib/localexecution/evidence.js';
import { createOfflineBroker } from '../lib/localexecution/simulator.js';
import { createOfflineExecutionHarness } from '../lib/localexecution/coordinator.js';
import { createSniperLoopJournal } from '../lib/sniperloopjournal.js';
const AT = 1800000000000;
function rawFixture(broker = 'EXNESS_MT5', mode = 'DEMO') {
  return { fixture: true, observedAt: AT, sessionId: 'fixture-session-A', connected: true,
    snapshotComplete: true, stopped: false, positions: [], pendingOrders: [], appId: 'fixture-app',
    account: { login: 101, server: 'Exness-Fixture', company: 'Exness Test', currency: 'USD',
      trade_mode: mode === 'DEMO' ? 0 : 2, trade_allowed: true, trade_expert: true },
    terminal: { connected: true, trade_allowed: true, tradeapi_disabled: false },
    authorize: { loginid: mode === 'DEMO' ? 'VRT-fixture' : 'CR-fixture', is_virtual: mode === 'DEMO' ? 1 : 0,
      currency: 'USD', scopes: ['read', 'trade'] },
    riskEvidence: { source: 'SIMULATED_ONLY', verified: true, observedAt: AT, currency: 'USD',
      equity: 10000, dayStartEquity: 10000, freeMargin: 9000, dailyLoss: 0, consecutiveLosses: 0 } };
}
function normalized(raw, broker) {
  return broker === 'EXNESS_MT5' ? normalizeMt5Fixture(raw, { expectedServer: 'Exness-Fixture', expectedCompany: 'Exness Test', now: AT })
    : normalizeDerivFixture(raw, { expectedAppId: 'fixture-app', now: AT });
}
function snapshot(broker = 'EXNESS_MT5', mode = 'DEMO', direction = 'BUY') {
  return { account: normalized(rawFixture(broker, mode), broker),
    quote: { source: 'SIMULATED_ONLY', symbol: 'EURUSD', observedAt: AT, bid: 99.99, ask: 100.01 },
    signal: { source: 'SIMULATED_ONLY', id: 'fixture-signal-A', symbol: 'EURUSD', observedAt: AT,
      expiresAt: AT + 30000, direction, entry: 100, stop: direction === 'BUY' ? 99 : 101,
      takeProfit: direction === 'BUY' ? 103 : 97, complete: true, repaintFree: true,
      timeframes: TIMEFRAMES.map(timeframe => ({ timeframe, observedAt: AT, closedAt: AT - 1000, closed: true, direction })) },
    instrument: { source: 'SIMULATED_ONLY', symbol: 'EURUSD', kind: 'SIMULATED_LINEAR', liveSupported: false,
      observedAt: AT, tradable: true, minQuantity: 1, maxQuantity: 100, quantityStep: 1, cashPerPriceUnit: 10,
      marginPerUnit: 100, costsVerified: true, feesPerUnit: 0.1, slippagePerUnit: 0.1 } };
}
function memoryJournal(hook) {
  let saved = null, writes = 0;
  return { load: () => structuredClone(saved), save(s) { writes++; hook?.(writes, s); saved = structuredClone(s); },
    saved: () => structuredClone(saved) };
}
function fixture({ broker = 'EXNESS_MT5', mode = 'DEMO', direction = 'BUY', outcomes, journal = memoryJournal() } = {}) {
  let time = AT;const initial = snapshot(broker, mode, direction), simulation = createOfflineBroker({ snapshot: initial, outcomes });
  const harness = createOfflineExecutionHarness({ broker: simulation, journal, now: () => time });
  const authorize = (actions = ['MANUAL_ENTRY'], override = {}) => harness.authorize({ identity: initial.account.identity,
    sessionId: initial.account.sessionId, actions, ttlMs: 30000, confirmed: true, purpose: 'OFFLINE_ONLY', ...override });
  const request = grant => ({ intentId: 'fixture-intent-00000001', grant: grant.id, action: 'MANUAL_ENTRY', symbol: 'EURUSD', direction, quantity: 1 });
  return { initial, simulation, harness, authorize, request, journal, setTime: t => time = t };
}
for (const broker of ['EXNESS_MT5', 'DERIV']) for (const mode of ['DEMO', 'REAL']) for (const direction of ['BUY', 'SELL']) {
  test(`${broker} ${mode} ${direction}: explicit offline grant, fresh dual read, synthetic one-click result only`, async () => {
    const f = fixture({ broker, mode, direction }), grant = await f.authorize();
    const ack = await f.harness.execute(f.request(grant));
    assert.equal(ack.status, 'SIMULATED_ACKNOWLEDGED');assert.equal(ack.brokerSubmitted, false);
    assert.equal(ack.executionAuthorized, false);assert.equal(ack.realizedBrokerPnl, null);
    assert.equal(f.simulation.trace().calls.length, 1);assert.equal(f.simulation.trace().reads, 3);
    assert.equal(f.harness.status().exposure.quantity, 1);
    assert.doesNotMatch(JSON.stringify(f.journal.saved()), new RegExp(grant.id));
    assert.equal(JSON.parse(f.simulation.trace().calls[0].binding)[3], mode);
  });
}
test('rejects cloud/production runtimes and forged/native sender objects, never invokes their send', () => {
  let sends = 0;const foreign = { read() {}, send() { sends++; } };
  for (const runtime of ['local', 'cloudflare-readonly', 'production', 'render'])
    assert.throws(() => createOfflineExecutionHarness({ runtime, broker: foreign, journal: memoryJournal() }), /OFFLINE/);
  assert.throws(() => createOfflineExecutionHarness({ broker: foreign, journal: memoryJournal() }), /OFFLINE/);
  assert.throws(() => createOfflineBroker({ snapshot: snapshot(), send() { sends++; } }), /NO_TRANSPORT/);
  assert.equal(sends, 0);
});
test('normalizers require synthetic inputs and native mode, not caller REAL/DEMO labels', () => {
  let raw = rawFixture();raw.fixture = false;assert.throws(() => normalized(raw, 'EXNESS_MT5'), /SYNTHETIC/);
  raw = rawFixture();raw.environment = 'REAL';assert.equal(normalized(raw, 'EXNESS_MT5').identity.mode, 'DEMO');
  raw.account.trade_mode = 1;assert.throws(() => normalized(raw, 'EXNESS_MT5'), /MT5_NATIVE/);
  raw = rawFixture('DERIV');raw.authorize.is_virtual = '1';assert.throws(() => normalized(raw, 'DERIV'), /DERIV_NATIVE/);
  raw = rawFixture('DERIV');delete raw.riskEvidence;raw.authorize.balance = 10000;
  assert.throws(() => normalized(raw, 'DERIV'), /RISK_EVIDENCE/);
});
test('normalizers reject permissions, wrong server/company, missing trade scope and unknown margin', () => {
  for (const change of [r => r.terminal.tradeapi_disabled = true, r => r.account.trade_expert = false,
    r => r.account.server = 'Other', r => r.account.company = 'Other', r => r.positions = null,
    r => r.riskEvidence.freeMargin = null, r => r.riskEvidence.observedAt = AT + 1]) {
    const raw = rawFixture();change(raw);assert.throws(() => normalized(raw, 'EXNESS_MT5'));
  }
  const raw = rawFixture('DERIV');raw.authorize.scopes = ['read'];assert.throws(() => normalized(raw, 'DERIV'));
});
test('untrusted risk extras cannot overwrite normalized native identity or permission evidence', () => {
  const raw = rawFixture();raw.riskEvidence.identity = { broker: 'DERIV', mode: 'REAL' };
  raw.riskEvidence.permissionsVerified = false;raw.riskEvidence.sessionId = 'injected-session';
  const a = normalized(raw, 'EXNESS_MT5');assert.equal(a.identity.broker, 'EXNESS_MT5');
  assert.equal(a.identity.mode, 'DEMO');assert.equal(a.sessionId, 'fixture-session-A');
});
test('no default authority, explicit grant scope/mode and expiry required; manual does not arm Sniper', async () => {
  const f = fixture();assert.equal(f.harness.status().executionAuthorized, false);
  await assert.rejects(f.harness.execute(f.request({ id: 'unknown' })), /AUTHORIZATION/);
  for (const override of [{ confirmed: false }, { purpose: 'LIVE' }, { ttlMs: 60001 }, { actions: ['ALL'] }])
    await assert.rejects(f.authorize(undefined, override));
  await assert.rejects(f.authorize(undefined, { identity: { ...f.initial.account.identity, mode: 'REAL' } }), /ACCOUNT_OR_SESSION/);
  const grant = await f.authorize();await assert.rejects(f.harness.execute({ ...f.request(grant), action: 'SNIPER_ENTRY' }), /AUTHORIZATION/);
  f.setTime(AT + 30000);await assert.rejects(f.harness.execute(f.request(grant)), /AUTHORIZATION/);
});
test('explicit offline Sniper authority is separate and remains synthetic', async () => {
  const f = fixture();const grant = await f.authorize(['SNIPER_ENTRY']);
  const result = await f.harness.execute({ ...f.request(grant), action: 'SNIPER_ENTRY' });
  assert.equal(result.simulationOnly, true);assert.equal(result.brokerSubmitted, false);
});
const failures = [
  ['stale quote', s => s.quote.observedAt = AT - 5001], ['future quote', s => s.quote.observedAt = AT + 1],
  ['crossed quote', s => s.quote.bid = 101], ['missing quote', s => s.quote = null],
  ['WAIT direction', s => s.signal.direction = 'WAIT'], ['wrong direction', s => s.signal.direction = 'SELL'],
  ['expired signal', s => s.signal.expiresAt = AT], ['missing M30', s => s.signal.timeframes.splice(3, 1)],
  ['duplicate timeframe', s => s.signal.timeframes[3].timeframe = 'M5'], ['open candle', s => s.signal.timeframes[0].closed = false],
  ['contradictory timeframe', s => s.signal.timeframes[0].direction = 'SELL'], ['future candle', s => s.signal.timeframes[0].closedAt = AT + 1],
  ['incomplete signal', s => s.signal.complete = false], ['repaint not excluded', s => s.signal.repaintFree = false],
  ['bad stop geometry', s => s.signal.stop = 101], ['spread too large', s => s.quote.ask = 100.3],
  ['no margin', s => s.account.freeMargin = 1], ['missing margin', s => s.account.freeMargin = null],
  ['daily loss halt', s => s.account.dailyLoss = 100], ['day-start cap cannot increase with equity gains', s => { s.account.equity = 20000;s.account.dailyLoss = 100; }],
  ['stale risk evidence', s => s.account.riskObservedAt = AT - 5001], ['three-loss halt', s => s.account.consecutiveLosses = 3],
  ['other position', s => s.account.positions = ['other-position']], ['pending order', s => s.account.pendingOrders = ['pending-one']],
  ['unsupported native Deriv contract', s => s.instrument.kind = 'NATIVE_DIGIT_CONTRACT'],
  ['cannot claim live instrument', s => s.instrument.liveSupported = true], ['missing costs', s => s.instrument.costsVerified = false],
  ['nonfinite fee', s => s.instrument.feesPerUnit = NaN], ['net RR below two', s => s.signal.takeProfit = 101.5],
  ['oversized stop risk', s => s.instrument.cashPerPriceUnit = 100], ['entry drift', s => { s.quote.bid = 100.4;s.quote.ask = 100.42; }]
];
for (const [label, change] of failures) test(`pre-send rejection: ${label}; zero simulated sends`, async () => {
  const f = fixture(), grant = await f.authorize(), changed = structuredClone(f.initial);change(changed);f.simulation.replaceSnapshot(changed);
  await assert.rejects(f.harness.execute(f.request(grant)));assert.equal(f.simulation.trace().calls.length, 0);
});
test('no size increase, volume-step bypass, direct override or unsupported action fields', async () => {
  for (const override of [{ quantity: 0.5 }, { quantity: 1.1 }, { quantity: 3 }, { direct: true }, { targetUsd: 3 }]) {
    const f = fixture(), g = await f.authorize();await assert.rejects(f.harness.execute({ ...f.request(g), ...override }));
    assert.equal(f.simulation.trace().calls.length, 0);
  }
});
test('account, session and permission changes revoke old grants; reconnect never silently resumes', async () => {
  for (const change of [s => s.account.identity.mode = 'REAL', s => s.account.identity.accountId = '202',
    s => s.account.sessionId = 'other-session', s => s.account.connected = false,
    s => s.account.stopped = true, s => s.account.permissionsVerified = false]) {
    const f = fixture(), g = await f.authorize(), changed = structuredClone(f.initial);change(changed);f.simulation.replaceSnapshot(changed);
    await assert.rejects(f.harness.execute(f.request(g)));f.simulation.replaceSnapshot(f.initial);
    await assert.rejects(f.harness.execute(f.request(g)), /AUTHORIZATION/);assert.equal(f.simulation.trace().calls.length, 0);
  }
});
test('refetch catches a changed signal or quote after the first read', async () => {
  for (const change of [s => s.signal.id = 'new-signal', s => s.quote.observedAt = AT - 6000]) {
    const f = fixture(), g = await f.authorize();const pending = f.harness.execute(f.request(g));
    const next = structuredClone(f.initial);change(next);f.simulation.replaceSnapshot(next);
    await assert.rejects(pending);assert.equal(f.simulation.trace().calls.length, 0);assert.equal(f.simulation.trace().reads, 3);
  }
});
test('revoke or STOP during awaited work prevents send, STOP has no clear/recovery bypass', async () => {
  for (const stop of [false, true]) { const f = fixture(), g = await f.authorize();const pending = f.harness.execute(f.request(g));
    if (stop) f.harness.stop();else f.harness.revoke(g.id);
    await assert.rejects(pending);assert.equal(f.simulation.trace().calls.length, 0);
    if (stop) { assert.equal(f.harness.status().halted, true);await assert.rejects(f.authorize(), /STOP/); }
  }
});
test('duplicate/concurrent click yields one modeled dispatch; open exposure blocks a second intent', async () => {
  const f = fixture(), g = await f.authorize(), request = f.request(g);const first = f.harness.execute(request);
  await assert.rejects(f.harness.execute(request), /IN_FLIGHT/);await first;
  await assert.rejects(f.harness.execute(request), /DUPLICATE/);
  await assert.rejects(f.harness.execute({ ...request, intentId: 'fixture-intent-00000002' }), /EXPOSURE/);
  assert.equal(f.simulation.trace().calls.length, 1);
});
for (const outcome of ['UNKNOWN', 'THROW']) test(`${outcome}: persist uncertainty and never resend or re-enter`, async () => {
  const f = fixture({ outcomes: [outcome] }), g = await f.authorize();
  assert.equal((await f.harness.execute(f.request(g))).status, 'SIMULATED_OUTCOME_UNKNOWN');
  assert.equal(f.harness.status().reconciliationRequired, true);
  await assert.rejects(f.harness.execute(f.request(g)), /RECONCILIATION/);await assert.rejects(f.authorize(), /RECONCILIATION/);
  assert.equal(f.simulation.trace().calls.length, 1);
});
test('journal failure before and after dispatch cannot permit a retry', async () => {
  for (const failAt of [1, 2]) { const f = fixture({ journal: memoryJournal(n => { if (n === failAt) throw Error('synthetic disk failure'); }) });
    const g = await f.authorize();await assert.rejects(f.harness.execute(f.request(g)), /JOURNAL_FAILED/);
    assert.equal(f.simulation.trace().calls.length, failAt === 1 ? 0 : 1);
    await assert.rejects(f.harness.execute(f.request(g)), /JOURNAL_FAILED/);
  }
});
test('fsync delay or authorization revocation after intent persistence prevents dispatch', async () => {
  for (const expire of [true, false]) { let f, grant;
    const journal = memoryJournal(n => { if (n === 1) { if (expire) f.setTime(AT + 6000);else f.harness.revoke(grant.id); } });
    f = fixture({ journal });grant = await f.authorize();await assert.rejects(f.harness.execute(f.request(grant)));
    assert.equal(f.simulation.trace().calls.length, 0);assert.equal(f.harness.status().reconciliationRequired, true);
  }
});
async function closeFixture(broker = 'EXNESS_MT5', mode = 'DEMO') {
  const f = fixture({ broker, mode }), g = await f.authorize(['MANUAL_ENTRY', 'TARGET_CLOSE']);
  const entered = await f.harness.execute(f.request(g)), next = structuredClone(f.initial);
  next.account.positions = [entered.positionId];next.position = { source: 'SIMULATED_ONLY', positionId: entered.positionId,
    binding: identityKey(next.account.identity), symbol: 'EURUSD', direction: 'BUY', quantity: 1, observedAt: AT,
    closeable: true, costsVerified: true, targetComparableNet: 3.1 };
  f.simulation.replaceSnapshot(next);
  return { ...f, next, closeRequest: { intentId: 'fixture-target-00000001', grant: g.id, action: 'TARGET_CLOSE',
    symbol: 'EURUSD', direction: 'BUY', positionId: entered.positionId, targetUsd: 3 } };
}
for (const broker of ['EXNESS_MT5', 'DERIV']) for (const mode of ['REAL', 'DEMO']) test(`${broker} ${mode}: target close is owned, fresh and simulated, never realized profit`, async () => {
  const f = await closeFixture(broker, mode), ack = await f.harness.execute(f.closeRequest);
  assert.equal(ack.brokerSubmitted, false);assert.equal(ack.realizedBrokerPnl, null);
  assert.equal(f.simulation.trace().calls[1].side, 'SELL');assert.equal(f.harness.status().exposure, null);
  await assert.rejects(f.harness.execute(f.closeRequest), /DUPLICATE/);assert.equal(f.simulation.trace().calls.length, 2);
});
for (const [label, change] of [['not closeable', s => s.position.closeable = false], ['net unknown', s => s.position.costsVerified = false],
  ['below target', s => s.position.targetComparableNet = 2.9], ['wrong position mode', s => s.position.binding = 'other'],
  ['position stale', s => s.position.observedAt = AT - 6000], ['signal expired', s => s.signal.expiresAt = AT],
  ['signal direction changed', s => s.signal.direction = 'SELL'], ['close quote stale', s => s.quote.observedAt = AT - 6000]]) {
  test(`profit close rejects ${label}`, async () => { const f = await closeFixture();change(f.next);f.simulation.replaceSnapshot(f.next);
    await assert.rejects(f.harness.execute(f.closeRequest));assert.equal(f.simulation.trace().calls.length, 1); });
}
test('private disk journal preserves STOP, duplicate history and unresolved restart; no grants survive', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'offline-execution-')), path = join(dir, 'intents.jsonl');let a, b;
  try { a = createSniperLoopJournal(path);const f = fixture({ journal: a }), g = await f.authorize();await f.harness.execute(f.request(g));
    f.harness.stop();assert.doesNotMatch(readFileSync(path, 'utf8'), new RegExp(g.id));a.close();
    b = createSniperLoopJournal(path);const reloaded = createOfflineExecutionHarness({ broker: f.simulation, journal: b, now: () => AT });
    assert.equal(reloaded.status().halted, true);assert.equal(reloaded.status().reconciliationRequired, true);
    await assert.rejects(reloaded.execute(f.request(g)), /STOP/);assert.equal(f.simulation.trace().calls.length, 1);
  } finally { a?.close();b?.close();rmSync(dir, { recursive: true, force: true }); }
});
test('torn/corrupt journal and missing durable storage fail closed; no automatic native activation', () => {
  const f = fixture();assert.throws(() => createOfflineExecutionHarness({ broker: f.simulation }), /DURABLE/);
  assert.throws(() => createOfflineExecutionHarness({ broker: f.simulation, journal: { load: () => ({ schema: 'bad' }), save() {} } }), /CORRUPT/);
  const dir = mkdtempSync(join(tmpdir(), 'offline-corrupt-')), path = join(dir, 'intents.jsonl');let journal;
  try { writeFileSync(path, '{torn');journal = createSniperLoopJournal(path);
    assert.throws(() => createOfflineExecutionHarness({ broker: f.simulation, journal }), /TORN/);
  } finally { journal?.close();rmSync(dir, { recursive: true, force: true }); }
  assert.equal(JSON.parse(readFileSync(new URL('../../bridge/release_policy.json', import.meta.url))).executionAvailable, false);
  assert.equal(JSON.parse(readFileSync(new URL('../lib/release_policy.json', import.meta.url))).realExecution, false);
});

test('a known synthetic rejection cannot be replayed; it does not create modeled exposure', async () => {
  const f = fixture({ outcomes: ['REJECT'] }), g = await f.authorize();
  assert.equal((await f.harness.execute(f.request(g))).status, 'SIMULATED_REJECTED');
  assert.equal(f.harness.status().exposure, null);await assert.rejects(f.harness.execute(f.request(g)), /DUPLICATE/);
  assert.equal(f.simulation.trace().calls.length, 1);
});
test('restart with an unresolved intent does not resume or accept client-supplied recovery', async () => {
  const journal = memoryJournal(), f = fixture({ journal, outcomes: ['UNKNOWN'] }), g = await f.authorize();
  await f.harness.execute(f.request(g));
  const reloaded = createOfflineExecutionHarness({ broker: f.simulation, journal, now: () => AT });
  assert.equal(reloaded.status().reconciliationRequired, true);await assert.rejects(reloaded.authorize({ confirmed: true }), /RECONCILIATION/);
  assert.equal(typeof reloaded.clearStop, 'undefined');assert.equal(typeof reloaded.forceReconcile, 'undefined');
  assert.equal(f.simulation.trace().calls.length, 1);
});
test('profit-close quantity, target and position identifiers cannot be silently corrected', async () => {
  for (const override of [{ quantity: 2 }, { quantity: 0.5 }, { targetUsd: 0 }, { targetUsd: NaN }, { positionId: 'foreign-position' }]) {
    const f = await closeFixture();await assert.rejects(f.harness.execute({ ...f.closeRequest, ...override }));
    assert.equal(f.simulation.trace().calls.length, 1);
  }
});
