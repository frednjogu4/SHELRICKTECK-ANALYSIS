import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import express from 'express';
import { createOperatingModeService } from '../lib/operatingmode.js';
import { openOperatingStore, OPERATING_DEFAULTS } from '../lib/operatingstore.js';
import { createOperatingBroker, brokerGatewayUrl } from '../lib/operatingbroker.js';
import { mountOperatingModeApi } from '../operatingmodeapi.js';

const KEY = 'a'.repeat(32), OTHER = 'b'.repeat(32), TOKEN = 'mock-operating-token';
const temp = () => mkdtempSync(join(tmpdir(), 'operating-mode-'));
const account = (key = KEY, at = Date.now(), environment = 'demo') => ({ trusted: true, identityVerified: true, accountKey: key, accountMasked: key === KEY ? '••••3210' : '••••6543', server: 'ExnessDemo', currency: 'USD', environment, timestamp: at, executionAvailable: true, feeConfigured: true, emergencyStopped: false });
function timers() { let id = 0; const map = new Map(); return { set: (fn, delay) => { const n = ++id; map.set(n, { fn, delay }); return n; }, clear: n => map.delete(n), map, run: () => { const list = [...map.values()]; map.clear(); list.forEach(x => x.fn()); } }; }
function fixture(over = {}) {
  const dir = temp(), path = join(dir, 'operating.sqlite'), store = openOperatingStore(path);
  let now = Date.now(), killed = false, key = KEY, running = false, completed = null;
  const calls = [], t = timers();
  const intelligence = { start() { running = true; return { started: true }; }, stop() { running = false; }, status() { return { running, monitor: completed ? { status: 'RUNNING', completedAt: completed, fresh: 1 } : null, monitorConfig: { intervalMs: 15000 }, models: [{ role: 'A', configured: true, available: true, verified: true }, { role: 'B', configured: true, available: true, verified: true }] }; }, async analyze() { calls.push('analyze'); return { status: 200, body: { id: 'analysis-1', status: 'WAIT', dataVerified: true, agents: { 'market-structure': { status: 'AVAILABLE' } } } }; } };
  const broker = { configured: () => true, async account(expected) { calls.push(['broker', expected]); return { connected: true, verified: true, account: account(key, now) }; }, async market(symbol, expected) { return { accountKey: expected, quote: { verified: true, timestamp: now, price: 1.1 }, instrument: { symbol } }; } };
  const svc = (name) => ({ start() { calls.push(name + ':start'); return { started: true }; }, startBackground() { calls.push(name + ':start'); return { enabled: true }; }, stop() { calls.push(name + ':stop'); } });
  const opts = { env: {}, store, broker, intelligence, marketIntelligence: svc('scanner'), signalService: svc('signals'), watch: svc('watch'), automationMonitor: svc('automation'), killSwitch: () => killed, clock: () => now, setTimer: t.set, clearTimer: t.clear, ...over };
  const service = createOperatingModeService(opts);
  return { dir, path, store, service, calls, timers: t, setKey: v => { key = v; }, setKilled: v => { killed = v; }, setTime: v => { now = v; }, complete: () => { completed = now; }, close() { service.close(); store.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test('operating defaults and revisions are durable across reopen; live cannot be enabled', () => {
  const dir = temp(), path = join(dir, 'operating.sqlite');
  try {
    let s = openOperatingStore(path, { now: () => 1000 });
    assert.deepEqual(Object.fromEntries(Object.keys(OPERATING_DEFAULTS).map(k => [k, s.get()[k]])), OPERATING_DEFAULTS);
    assert.equal(s.get().revision, 1);
    assert.throws(() => s.configure({ liveExecution: true }), e => e.code === 'LIVE_EXECUTION_LOCKED');
    const next = s.configure({ monitoring: false }, 1); assert.equal(next.revision, 2); assert.equal(next.monitoring, false); s.close();
    s = openOperatingStore(path); assert.equal(s.get().monitoring, false); assert.equal(s.get().revision, 2); assert.equal(s.get().liveExecution, false);
    assert.throws(() => s.configure({ main: false }, 1), e => e.code === 'OPERATING_CONFIGURATION_CONFLICT'); s.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('coordinator starts safe services, verifies AI/monitor/broker and reports demo capability separately', async () => {
  const f = fixture();
  try {
    assert.equal(f.service.start().started, true);
    assert.ok(f.calls.includes('scanner:start')); assert.ok(f.calls.includes('signals:start')); assert.ok(f.calls.includes('watch:start')); assert.ok(f.calls.includes('automation:start'), 'automation monitor is actually started by the coordinator');
    await f.service.probeBroker(); f.complete(); await f.service.analyzeOnce();
    const s = f.service.status();
    assert.equal(s.main, 'ENABLED'); assert.equal(s.runtimeState, 'RUNNING'); assert.equal(s.aiIntelligence.status, 'ACTIVE'); assert.equal(s.monitoring.status, 'ACTIVE'); assert.equal(s.mt5.status, 'CONNECTED'); assert.equal(s.account, 'UNVERIFIED'); assert.equal(s.demoExecution, 'BLOCKED'); assert.equal(s.liveExecution, 'LOCKED'); assert.equal(s.systemHealth, 'HEALTHY'); assert.equal(s.storage.durable, true);
    assert.equal(s.models[0].role, 'A'); assert.equal(s.accountBinding, null); assert.equal(s.services.automation.status, 'STARTED');
    assert.equal(await f.service.account(), null); assert.equal(await f.service.market('EUR/USD', 'DEMO'), null);
assert.equal((await f.service.rebind(true)).ok, true); assert.equal(f.service.status().accountBinding.accountKey, KEY); assert.equal(f.service.status().account, 'DEMO');
    assert.equal((await f.service.account()).accountKey, KEY); assert.equal((await f.service.market('EUR/USD', 'DEMO')).accountKey, KEY);
    assert.equal(await f.service.market('EUR/USD', 'LIVE'), null);
    assert.equal(f.service.executionGuard('LIVE'), 'LIVE_EXECUTION_LOCKED'); assert.equal(f.service.executionGuard('DEMO'), 'DEMO_NOT_ARMED', 'bound+verified demo still needs explicit arming'); assert.equal(f.service.status().authorization.stage, 'ARMED');
  } finally { f.close(); }
});

test('STOP halts services, blocks configuration restart and resumes only after recovery', async () => {
  const f = fixture();
  try {
    f.service.start(); await f.service.probeBroker(); f.complete(); await f.service.analyzeOnce();
    f.setKilled(true); f.service.halt();
    assert.ok(f.calls.includes('scanner:stop')); assert.ok(f.calls.includes('signals:stop')); assert.ok(f.calls.includes('watch:stop')); assert.ok(f.calls.includes('automation:stop'));
    assert.equal(f.timers.map.size, 0); assert.equal(f.service.status().runtimeState, 'HALTED'); assert.equal(f.service.status().monitoring.status, 'HALTED'); assert.equal(f.service.status().aiIntelligence.status, 'HALTED'); assert.equal(f.service.status().mt5.status, 'HALTED'); assert.equal(f.service.executionGuard('DEMO'), 'EMERGENCY_STOP');
    assert.equal(f.service.configure({ main: true }).ok, true); assert.equal(f.service.status().runtimeState, 'HALTED'); assert.equal(f.service.resume(), null);
    f.setKilled(false); assert.equal(f.service.resume().started, true); assert.equal(f.service.status().runtimeState, 'RUNNING');
  } finally { f.close(); }
});

test('account change is not silently rebound; explicit rebind needs confirmation and fresh evidence', async () => {
  const f = fixture();
  try {
    f.service.start(); await f.service.probeBroker(); assert.equal(f.service.status().accountBinding, null); assert.equal((await f.service.rebind(true)).ok, true); assert.equal(f.service.status().accountBinding.accountKey, KEY);
    f.setKey(OTHER); await f.service.probeBroker(); assert.equal(f.service.status().mt5.detail, 'MT5_ACCOUNT_CHANGED'); assert.equal(f.service.status().accountBinding.accountKey, KEY);
    assert.equal((await f.service.rebind(false)).code, 'EXPLICIT_ACCOUNT_REBIND_REQUIRED');
    assert.equal((await f.service.rebind(true)).ok, true); assert.equal(f.service.status().accountBinding.accountKey, OTHER);
  } finally { f.close(); }
});

test('binding follows only a fresh explicit observation and never accepts an unverified kill switch', async () => {
  const f = fixture();
  try {
    f.service.start(); await f.service.probeBroker();
    assert.equal(f.service.status().mt5Diagnostics.accountKey, KEY);
    assert.equal((await f.service.rebind(true, OTHER)).code, 'MT5_ACCOUNT_CHANGED'); assert.equal(f.service.status().accountBinding, null);
    assert.equal((await f.service.rebind(true, KEY)).ok, true); assert.equal(f.service.status().accountBinding.accountKey, KEY);
    f.setKey(OTHER); await f.service.probeBroker();
    assert.equal(f.service.status().mt5Diagnostics.accountKey, OTHER); assert.equal(f.service.status().mt5Diagnostics.binding.code, 'MT5_ACCOUNT_CHANGED'); assert.equal(f.service.status().account, 'UNVERIFIED');
    assert.equal((await f.service.rebind(true, KEY)).code, 'MT5_ACCOUNT_CHANGED'); assert.equal(f.service.status().accountBinding.accountKey, KEY);
    assert.equal((await f.service.rebind(true, OTHER)).ok, true); assert.equal(f.service.status().accountBinding.accountKey, OTHER);
    f.setKilled(null); assert.equal(f.service.status().killSwitch, null); assert.equal((await f.service.rebind(true, OTHER)).code, 'KILL_SWITCH_UNVERIFIED'); assert.equal(f.service.executionGuard('DEMO'), 'KILL_SWITCH_UNVERIFIED');
    f.setKilled(true); assert.equal((await f.service.rebind(true, OTHER)).code, 'EMERGENCY_STOP'); assert.equal(f.service.executionGuard('DEMO'), 'EMERGENCY_STOP');
  } finally { f.close(); }
});

test('a broker mismatch is observed without silently binding and the unbound observation remains explicit', async () => {
  let key = KEY; const requests = [];
  const broker = { configured: () => true, async account(expected) { requests.push(expected); if (expected && expected !== key) return { connected: false, verified: false, code: 'MT5_ACCOUNT_CHANGED' }; return { connected: true, verified: true, account: account(key) }; } };
  const f = fixture({ broker });
  try {
    f.service.start(); await f.service.probeBroker(); assert.equal((await f.service.rebind(true, KEY)).ok, true);
    key = OTHER; await f.service.probeBroker(); assert.deepEqual(requests.slice(-2), [KEY, null]);
    assert.equal(f.service.status().accountBinding.accountKey, KEY); assert.equal(f.service.status().account, 'UNVERIFIED'); assert.equal(f.service.status().mt5Diagnostics.accountKey, OTHER); assert.equal(f.service.status().mt5Diagnostics.binding.code, 'MT5_ACCOUNT_CHANGED');
    assert.equal((await f.service.rebind(true, OTHER)).ok, true); assert.equal(f.service.status().accountBinding.accountKey, OTHER);
  } finally { f.close(); }
});

test('a failed unbound diagnostic does not erase the explicit account mismatch', async () => {
  let key = KEY; const broker = { configured: () => true, async account(expected) { if (expected && expected !== key) return { connected: false, verified: false, code: 'MT5_ACCOUNT_CHANGED' }; if (key === OTHER) throw Error('diagnostic unavailable'); return { connected: true, verified: true, account: account(key) }; } };
  const f = fixture({ broker });
  try { f.service.start(); await f.service.probeBroker(); await f.service.rebind(true, KEY); key = OTHER; await f.service.probeBroker(); assert.equal(f.service.status().mt5.detail, 'MT5_ACCOUNT_CHANGED'); assert.equal(f.service.status().mt5Diagnostics.binding.code, 'MT5_ACCOUNT_CHANGED'); assert.equal(f.service.status().accountBinding.accountKey, KEY); } finally { f.close(); }
});

test('hosted operating defaults are read-only and never claim broker or demo execution', () => {
  const service = createOperatingModeService({ env: {}, hosted: true, killSwitch: () => false, setTimer: () => 1, clearTimer: () => {} });
  assert.equal(service.status().main, 'ENABLED'); assert.equal(service.status().storage.durable, false); assert.equal(service.status().demoExecution, 'BLOCKED'); assert.equal(service.status().demoExecutionReason, 'HOSTED_READ_ONLY'); assert.equal(service.status().mt5.detail, 'HOSTED_READ_ONLY'); assert.equal(service.configure({ main: false }).code, 'HOSTED_READ_ONLY'); service.close();
});

test('broker client is loopback-only, authenticated, fresh and bound to the exact account', async () => {
  assert.equal(brokerGatewayUrl('https://example.test'), null); assert.equal(brokerGatewayUrl('http://127.0.0.1:8788/evil'), null); assert.equal(brokerGatewayUrl('http://localhost:8788'), 'http://localhost:8788');
  const seen = [];
  const broker = createOperatingBroker({ env: { AURUM_MT5_GATEWAY_URL: 'http://127.0.0.1:8788', AURUM_BRIDGE_TOKEN: TOKEN }, fetchImpl: async (url, opts) => { seen.push([url, opts]); return Response.json({ schema: 'aurum-operating-broker-v1', connected: true, verified: true, broker: 'EXNESS', terminalConnected: true, account: { identityVerified: true, ...account() } }); } });
  assert.equal((await broker.account(KEY)).verified, true); assert.equal(seen[0][1].headers['x-aurum-local-api-token'], TOKEN); assert.equal(seen[0][1].headers['x-aurum-account-binding'], KEY); assert.equal(seen[0][1].redirect, 'error');
  assert.equal((await broker.account(OTHER)).code, 'MT5_ACCOUNT_CHANGED');
  const stale = createOperatingBroker({ env: { AURUM_BRIDGE_TOKEN: TOKEN }, fetchImpl: async () => Response.json({ schema: 'aurum-operating-broker-v1', connected: true, verified: true, broker: 'EXNESS', terminalConnected: true, account: { identityVerified: true, ...account(KEY, Date.now() - 60000) } }) });
  assert.equal((await stale.account()).verified, false);
});

test('operating API lazy lifecycle does not accidentally create a service for STOP and supports revision conflict', async () => {
  const dir = temp(), path = join(dir, 'api.sqlite'); const app = express(); app.use(express.json());
  const calls = []; const fake = { start: () => { calls.push('start'); }, stop: () => { calls.push('stop'); }, halt: () => { calls.push('halt'); }, resume: () => { calls.push('resume'); }, close: () => { calls.push('close'); }, status: () => ({ schema: 'aurum-operating-mode-v1', main: 'ENABLED' }), configure: (patch, revision) => revision === 1 ? { ok: true, configuration: patch } : { ok: false, code: 'OPERATING_CONFIGURATION_CONFLICT' }, rebind: (confirmed, key) => { calls.push(['rebind', confirmed, key]); return { ok: true }; } };
  mountOperatingModeApi(app, { service: fake, env: { AURUM_OPERATING_DATABASE: path } });
  const srv = app.listen(0, '127.0.0.1'); await once(srv, 'listening'); const base = 'http://127.0.0.1:' + srv.address().port;
  try {
    assert.equal((await fetch(base + '/api/operating-mode/status').then(r => r.json())).main, 'ENABLED');
    assert.equal((await fetch(base + '/api/operating-mode', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ revision: 1, configuration: { main: false } }) })).status, 200);
    assert.equal((await fetch(base + '/api/operating-mode', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ revision: 2, configuration: { main: false } }) })).status, 409);
    assert.equal((await fetch(base + '/api/operating-mode/rebind', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirmed: false }) })).status, 400);
    assert.equal((await fetch(base + '/api/operating-mode/rebind', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirmed: true, accountKey: 'bad' }) })).status, 400);
    assert.equal((await fetch(base + '/api/operating-mode/rebind', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirmed: true, accountKey: KEY }) })).status, 200);
    assert.equal((await fetch(base + '/api/operating-mode/arm', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirmed: false }) })).status, 400);
    assert.equal((await fetch(base + '/api/operating-mode/arm', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirmed: true }) })).status, 409, 'fake service has no armDemo: endpoint fails closed, never throws');
    assert.equal(typeof app.locals.operatingMode.armDemo, 'function'); assert.equal(typeof app.locals.operatingMode.disarmDemo, 'function');
    app.locals.operatingMode.start(); app.locals.operatingMode.halt(); app.locals.operatingMode.resume(); app.locals.operatingMode.close(); assert.deepEqual(calls, [['rebind', true, KEY], 'start', 'halt', 'resume', 'close']);
  } finally { await new Promise(r => srv.close(r)); rmSync(dir, { recursive: true, force: true }); }
});

test('authorization lifecycle: exact reasons, explicit arming, READY-only guard, disarm on stop and STOP recovery', async () => {
  const f = fixture();
  try {
    assert.equal(f.service.status().operatingState, 'OFF');
    assert.equal(f.service.status().authorization.stage, 'CONFIGURED');
    assert.equal(f.service.executionGuard('DEMO'), 'MAIN_OPERATING_MODE_NOT_STARTED');
    f.service.start(); await f.service.probeBroker();
    assert.equal(f.service.status().operatingState, 'STARTING');
    assert.equal(f.service.status().authorization.reason, 'ACCOUNT_NOT_BOUND');
    assert.equal(f.service.armDemo(true).code, 'ACCOUNT_NOT_BOUND', 'arming before binding is refused with the exact reason');
    assert.equal(f.service.armDemo(false).code, 'DEMO_ARM_CONFIRMATION_REQUIRED');
    assert.equal((await f.service.rebind(true)).ok, true);
    f.complete(); await f.service.analyzeOnce();
    assert.equal(f.service.status().operatingState, 'RUNNING');
    assert.equal(f.service.status().authorization.reason, 'DEMO_NOT_ARMED');
    assert.equal(f.service.status().authorization.stage, 'ARMED');
    assert.equal(f.service.executionGuard('DEMO'), 'DEMO_NOT_ARMED');
    assert.equal(f.service.status().demoExecution, 'BLOCKED');
    assert.equal(f.service.armDemo(true).ok, true);
    const s = f.service.status();
    assert.equal(s.authorization.stage, 'READY'); assert.equal(s.authorization.ready, true);
    assert.equal(s.demoExecution, 'ENABLED'); assert.equal(s.demoExecutionReason, null);
    assert.equal(s.mode, 'DEMO_READY');
    assert.equal(f.service.executionGuard('DEMO'), null, 'guard opens only at READY');
    assert.equal(f.service.executionGuard('LIVE'), 'LIVE_EXECUTION_LOCKED');
    f.setTime(Date.now() + 60000); // broker evidence now stale (>45s freshness window)
    assert.equal(f.service.executionGuard('DEMO'), 'MT5_NOT_CONNECTED');
    f.setTime(Date.now());
    assert.equal(f.service.executionGuard('DEMO'), null);
    assert.equal(f.service.disarmDemo().ok, true);
    assert.equal(f.service.executionGuard('DEMO'), 'DEMO_NOT_ARMED');
    assert.equal(f.service.armDemo(true).ok, true);
    f.setKilled(true); f.service.halt();
    assert.equal(f.service.executionGuard('DEMO'), 'EMERGENCY_STOP');
    assert.equal(f.service.status().operatingState, 'HALTED');
    f.setKilled(false); assert.equal(f.service.resume().started, true);
    assert.equal(f.service.executionGuard('DEMO'), 'DEMO_NOT_ARMED', 'recovery after STOP must not silently re-arm');
  } finally { f.close(); }
});

test('arming never persists across a restart (new service, same store); the explicit binding does', async () => {
  const dir = temp(), path = join(dir, 'restart.sqlite');
  const now = Date.now();
  const broker = { configured: () => true, async account() { return { connected: true, verified: true, account: account(KEY, now) }; } };
  const store1 = openOperatingStore(path); const t1 = timers();
  const svc1 = createOperatingModeService({ env: {}, store: store1, broker, killSwitch: () => false, clock: () => now, setTimer: t1.set, clearTimer: t1.clear });
  svc1.start(); await svc1.probeBroker(); assert.equal((await svc1.rebind(true)).ok, true);
  assert.equal(svc1.armDemo(true).ok, true); assert.equal(svc1.executionGuard('DEMO'), null);
  svc1.close(); store1.close();
  const store2 = openOperatingStore(path); const t2 = timers();
  const svc2 = createOperatingModeService({ env: {}, store: store2, broker, killSwitch: () => false, clock: () => now, setTimer: t2.set, clearTimer: t2.clear });
  try {
    svc2.start(); await svc2.probeBroker();
    assert.equal(svc2.status().accountBinding.accountKey, KEY, 'explicit binding persists');
    assert.equal(svc2.executionGuard('DEMO'), 'DEMO_NOT_ARMED', 'arming must not survive restart');
    assert.equal(svc2.status().authorization.armed, false);
  } finally { svc2.close(); store2.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('a bound REAL-environment account can never arm DEMO execution', async () => {
  const broker = { configured: () => true, async account() { return { connected: true, verified: true, account: account(KEY, Date.now(), 'real') }; } };
  const f = fixture({ broker });
  try {
    f.service.start(); await f.service.probeBroker(); assert.equal((await f.service.rebind(true)).ok, true);
    assert.equal(f.service.status().account, 'REAL');
    assert.equal(f.service.armDemo(true).code, 'ACCOUNT_ENVIRONMENT_NOT_DEMO');
    assert.equal(f.service.executionGuard('DEMO'), 'ACCOUNT_ENVIRONMENT_NOT_DEMO');
    assert.equal(f.service.executionGuard('LIVE'), 'LIVE_EXECUTION_LOCKED');
    assert.equal(f.service.status().liveExecution, 'LOCKED');
  } finally { f.close(); }
});
