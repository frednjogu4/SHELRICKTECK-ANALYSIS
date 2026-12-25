import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const main = readFileSync(new URL('../../src/main.js', import.meta.url), 'utf8');
const part = (from, to) => main.slice(main.indexOf(from), main.indexOf(to, main.indexOf(from) + from.length));
const stop = part('function applyBrowserEmergencyStop()', 'async function executeSupervisedSniperEntry(');
const probe = part('async function commandProbe(', 'function ensureCommandCentre()');
const handlers = part("  $('#sniperExecToggle')?.addEventListener('change'", "  $('#sniperNetTargetPrimary')?.addEventListener('change'") + part("  $('#autoProfitCloseChk')?.addEventListener('change'", "  $('#profitPresetRow')?.addEventListener('click'");
const auto = part('function enableAutoTrade(', 'let sniperScanCursor');
const resume = part('function resumeAutoTrade()', 'function atBrokerPath()');

function fixture({ node = true, python = true } = {}) {
  const calls = [], requests = [], elements = new Map(), listeners = new Map();
  const $ = key => { if (!elements.has(key)) elements.set(key, { checked: false, value: '3' }); return elements.get(key); };
  const config = { execEnabled: true, autoProfitCloseEnabled: true, emergencyHalted: false };
  const ctx = { sniperExecConfig: config, state: { user: 'owner', settings: { autotrade: { on: true } } }, $,
    saveSniperExecConfig: () => calls.push('save'), sniperRuntime: { emergencyReset: () => calls.push('reset') },
    disableAutoTrade: () => calls.push('disable'), syncSniperUiControls: () => calls.push('sync'), recordPlatformAudit: (...a) => calls.push(a),
    toast: (...a) => calls.push(a), notify: (...a) => calls.push(a), commandHosted: () => false,
    bridge: { emergencyStopBridge: async () => { calls.push('python'); return { type: 'emergency_stopped', persisted: python }; } },
    api: async (path, options) => { calls.push('node'); requests.push([path, options]); return { ok: node, status: node ? 200 : 503, json: async () => ({ ok: node, enabled: node, killSwitch: node }) }; },
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ killSwitch: true }) }), AbortSignal, performance, Promise, Date,
    atCfg: () => ctx.state.settings.autotrade, save: () => calls.push('save-auto'), atTimer: null, atSession: null, atFails: 0,
    atStatusUI: () => {}, clearInterval, setInterval, autoTradeCycle: () => calls.push('scan'), renderSniperMonitorUi: () => {}, AT_INTERVAL: 1000,
    AUTOMATION_REPAIR_LOCK: false, getActiveBrokerIdentity: () => ({ connected: true, authKey: 'fixture' }), automationSnapshotCheck: () => ({ ok: true }),
    readRulesFromInputs: () => {}, runDynamicProfitTargetWatcher: async () => {}, isCloudflareReadonlyMode: () => false };
  const withListener = selector => ({ ...$(selector), addEventListener: (event, fn) => listeners.set(selector, fn) });
  ctx.$ = selector => selector === '#sniperExecToggle' || selector === '#autoProfitCloseChk' ? withListener(selector) : $(selector);
  vm.createContext(ctx); vm.runInContext(stop + probe + resume + auto, ctx);
  return { ctx, calls, requests, listeners, $, config };
}

test('global STOP disarms browser immediately and confirms either durable backend independently', async () => {
  for (const [node, python, confirmed] of [[true, false, true], [false, true, true], [false, false, false]]) {
    const f = fixture({ node, python });
    const result = await f.ctx.triggerEmergencyStopAll('fixture');
    assert.equal(f.config.emergencyHalted, true); assert.equal(f.config.execEnabled, false); assert.equal(f.config.autoProfitCloseEnabled, false);
    assert.equal(result.ok, confirmed); assert.equal(result.persisted, confirmed); assert.equal(result.nodePersisted, node); assert.equal(result.bridgePersisted, python);
    assert.ok(f.calls.includes('node')); assert.ok(f.calls.includes('python')); assert.ok(f.calls.includes('reset'));
  }
});

test('dashboard status applies an independently persisted STOP and browser settings cannot clear it', async () => {
  const f = fixture();
  const body = await f.ctx.commandProbe('/api/operating-mode/status');
  assert.equal(body.body.killSwitch, true); assert.equal(f.config.emergencyHalted, true); assert.equal(f.config.execEnabled, false);
  const calls = f.calls.length; f.ctx.resumeAutoTrade(); f.ctx.enableAutoTrade(); assert.equal(f.calls.length, calls + 1, 'explicit enable may warn but cannot rearm');
  assert.equal(f.ctx.atTimer, null); assert.equal(f.config.emergencyHalted, true);
  vm.runInContext(handlers, f.ctx);
  const arm = f.listeners.get('#sniperExecToggle'), close = f.listeners.get('#autoProfitCloseChk');
  const target = { checked: true }; arm({ target }); assert.equal(target.checked, false); target.checked = true; close({ target }); assert.equal(target.checked, false);
  target.checked = false; close({ target }); assert.equal(f.config.emergencyHalted, true);
});

test('operating configuration forwards an object to the API serializer and exposes backend conflict codes', async () => {
  const f = fixture();
  f.ctx.api = async (path, options) => { f.requests.push([path, options]); return { ok: false, status: 409, json: async () => ({ ok: false, code: 'OPERATING_CONFIGURATION_CONFLICT' }) }; };
  const payload = { revision: 7, configuration: { main: false } };
  const result = await f.ctx.commandProbe('/api/operating-mode', { method: 'POST', body: payload });
  assert.equal(f.requests[0][0], '/api/operating-mode'); assert.equal(f.requests[0][1].method, 'POST'); assert.equal(f.requests[0][1].body, payload);
  assert.equal(f.requests[0][1].body.revision, 7); assert.equal(f.requests[0][1].body.configuration.main, false); assert.equal(result.error, 'OPERATING_CONFIGURATION_CONFLICT');
});
