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
const account = (key = KEY, at = Date.now(), environment = 'demo') => ({ trusted: true, accountKey: key, server: 'ExnessDemo', currency: 'USD', environment, timestamp: at, executionAvailable: true, feeConfigured: true, emergencyStopped: false });
function timers() { let id = 0; const map = new Map(); return { set: (fn, delay) => { const n = ++id; map.set(n, { fn, delay }); return n; }, clear: n => map.delete(n), map, run: () => { const list = [...map.values()]; map.clear(); list.forEach(x => x.fn()); } }; }
function fixture(over = {}) {
  const dir = temp(), path = join(dir, 'operating.sqlite'), store = openOperatingStore(path);
  let now = Date.now(), killed = false, key = KEY, running = false, completed = null;
  const calls = [], t = timers();
  const intelligence = { start() { running = true; return { started: true }; }, stop() { running = false; }, status() { return { running, monitor: completed ? { status: 'RUNNING', completedAt: completed, fresh: 1 } : null, monitorConfig: { intervalMs: 15000 }, models: [{ role: 'A', configured: true, available: true, verified: true }] }; }, async analyze() { calls.push('analyze'); return { status: 200, body: { id: 'analysis-1', status: 'WAIT', dataVerified: true, agents: { 'market-structure': { status: 'AVAILABLE' } } } }; } };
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
    assert.ok(f.calls.includes('scanner:start')); assert.ok(f.calls.includes('signals:start')); assert.ok(f.calls.includes('watch:start')); assert.ok(f.calls.includes('automation:start'));
    await f.service.probeBroker(); f.complete(); await f.service.analyzeOnce();
    const s = f.service.status();
    assert.equal(s.main, 'ENABLED'); assert.equal(s.runtimeState, 'RUNNING'); assert.equal(s.aiIntelligence.status, 'ACTIVE'); assert.equal(s.monitoring.status, 'ACTIVE'); assert.equal(s.mt5.status, 'CONNECTED'); assert.equal(s.account, 'DEMO'); assert.equal(s.demoExecution, 'ENABLED'); assert.equal(s.liveExecution, 'LOCKED'); assert.equal(s.systemHealth, 'HEALTHY'); assert.equal(s.storage.durable, true);
    assert.equal(s.models[0].role, 'A'); assert.equal(s.accountBinding.accountKey, KEY); assert.equal(s.services.automation.status, 'STARTED');
    assert.equal((await f.service.account()).accountKey, KEY);
    assert.equal((await f.service.market('EUR/USD', 'DEMO')).accountKey, KEY);
    assert.equal(await f.service.market('EUR/USD', 'LIVE'), null);
    assert.equal(f.service.executionGuard('LIVE'), 'LIVE_EXECUTION_LOCKED'); assert.equal(f.service.executionGuard('DEMO'), null);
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
    f.service.start(); await f.service.probeBroker(); assert.equal(f.service.status().accountBinding.accountKey, KEY);
    f.setKey(OTHER); await f.service.probeBroker(); assert.equal(f.service.status().mt5.detail, 'MT5_ACCOUNT_CHANGED'); assert.equal(f.service.status().accountBinding.accountKey, KEY);
    assert.equal((await f.service.rebind(false)).code, 'EXPLICIT_ACCOUNT_REBIND_REQUIRED');
    assert.equal((await f.service.rebind(true)).ok, true); assert.equal(f.service.status().accountBinding.accountKey, OTHER);
  } finally { f.close(); }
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
  const calls = []; const fake = { start: () => { calls.push('start'); }, stop: () => { calls.push('stop'); }, halt: () => { calls.push('halt'); }, resume: () => { calls.push('resume'); }, close: () => { calls.push('close'); }, status: () => ({ schema: 'aurum-operating-mode-v1', main: 'ENABLED' }), configure: (patch, revision) => revision === 1 ? { ok: true, configuration: patch } : { ok: false, code: 'OPERATING_CONFIGURATION_CONFLICT' } };
  mountOperatingModeApi(app, { service: fake, env: { AURUM_OPERATING_DATABASE: path } });
  const srv = app.listen(0, '127.0.0.1'); await once(srv, 'listening'); const base = 'http://127.0.0.1:' + srv.address().port;
  try {
    assert.equal((await fetch(base + '/api/operating-mode/status').then(r => r.json())).main, 'ENABLED');
    assert.equal((await fetch(base + '/api/operating-mode', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ revision: 1, configuration: { main: false } }) })).status, 200);
    assert.equal((await fetch(base + '/api/operating-mode', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ revision: 2, configuration: { main: false } }) })).status, 409);
    app.locals.operatingMode.start(); app.locals.operatingMode.halt(); app.locals.operatingMode.resume(); app.locals.operatingMode.close(); assert.deepEqual(calls, ['start', 'halt', 'resume', 'close']);
  } finally { await new Promise(r => srv.close(r)); rmSync(dir, { recursive: true, force: true }); }
});
