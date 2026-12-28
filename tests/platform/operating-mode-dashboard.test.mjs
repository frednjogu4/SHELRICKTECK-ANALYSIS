import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { MessageChannel as NodeMessageChannel } from 'node:worker_threads';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'operating-dashboard-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, [
  `export { OperatingMode } from ${JSON.stringify(join(root, 'src/command/components/OperatingMode.tsx'))};`,
  `export { COMMAND_CSS } from ${JSON.stringify(join(root, 'src/command/styles.ts'))};`,
  `export { default as React, act } from 'react';`,
  `export { createRoot } from 'react-dom/client';`,
  `export { renderToStaticMarkup } from 'react-dom/server';`
].join('\n'));
const out = join(dir, 'dashboard.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"test"' }, nodePaths: [join(root, 'node_modules')] });
const bootstrap = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://127.0.0.1:8788/' });
const previous = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement, act: globalThis.IS_REACT_ACT_ENVIRONMENT, channel: globalThis.MessageChannel };
const channels = [];
class FixtureMessageChannel extends NodeMessageChannel { constructor() { super(); channels.push(this); } }
globalThis.window = bootstrap.window; globalThis.document = bootstrap.window.document; globalThis.HTMLElement = bootstrap.window.HTMLElement; globalThis.IS_REACT_ACT_ENVIRONMENT = true; globalThis.MessageChannel = FixtureMessageChannel;
const M = await import(pathToFileURL(out).href);
test.after(() => { channels.forEach(c => { c.port1.close(); c.port2.close(); }); bootstrap.window.close(); globalThis.window = previous.window; globalThis.document = previous.document; globalThis.HTMLElement = previous.HTMLElement; globalThis.IS_REACT_ACT_ENVIRONMENT = previous.act; globalThis.MessageChannel = previous.channel; rmSync(dir, { recursive: true, force: true }); });

const state = (over = {}) => ({ schema: 'aurum-operating-mode-v1', runtime: 'local', mode: 'SIGNALS_ONLY', main: 'ENABLED', runtimeState: 'RUNNING', systemHealth: 'DEGRADED', account: 'DEMO', aiIntelligence: { status: 'ACTIVE', at: Date.now() }, monitoring: { status: 'ACTIVE', at: Date.now() }, mt5: { status: 'CONNECTED', at: Date.now() }, demoExecution: 'BLOCKED', liveExecution: 'LOCKED', killSwitch: false, configuration: { main: true, marketAnalysis: true, monitoring: true, demoExecution: true, liveExecution: false }, features: { main: { status: 'ENABLED' }, marketAnalysis: { status: 'ACTIVE' }, demoExecution: { status: 'BLOCKED' }, liveExecution: { status: 'LOCKED' } }, components: {market:{status:'HEALTHY',provider:'Deriv'},modelA:{status:'CONFIGURATION_REQUIRED',code:'MODEL_NOT_CONFIGURED'}}, mt5Diagnostics:{process:{status:'HEALTHY'},heartbeat:{status:'STALE',code:'MT5_HEARTBEAT_STALE'}}, services: {}, models: [{ role: 'A', configured: true, available: true, verified: true, model: 'fixture' }], failures: [{ service: 'mt5', code: 'FEE_UNCONFIGURED' }], storage: { durable: true }, at: Date.now(), ...over });
const probe = body => ({ ok: true, status: 200, body, ms: 1, error: '' });

test('operating panel is prominent and does not confuse operating evidence with generic policy', () => {
  const html = M.renderToStaticMarkup(M.React.createElement(M.OperatingMode, { request: async () => probe(state()), active: false }));
  const dom = new JSDOM(html); const d = dom.window.document;
  assert.equal(d.querySelector('#mccOperatingTitle').textContent, 'Main operating mode');
  assert.match(d.querySelector('.mcc-op-head p').textContent, /ANALYSIS_ONLY/);
  assert.match(d.querySelector('.mcc-op-head p').textContent, /Hosted copies remain read-only/);
  assert.equal(d.querySelector('[data-operating-field="live"] [data-state]').dataset.state, 'LOCKED');
  assert.equal(d.querySelector('[data-operating-field="mt5"] [data-state]').dataset.state, 'UNVERIFIED');
  assert.equal(d.querySelector('[aria-label="Enable main operating mode"]').disabled, true);
  const hosted = new JSDOM(M.renderToStaticMarkup(M.React.createElement(M.OperatingMode, { request: async () => probe(state()), active: false, hosted: true })));
  assert.equal(hosted.window.document.querySelector('[data-operating-field="runtime"] [data-state]').dataset.state, 'READ_ONLY');
  assert.equal(hosted.window.document.querySelector('[data-operating-field="demo"] [data-state]').dataset.state, 'BLOCKED');
  assert.equal(hosted.window.document.querySelector('[aria-label="Enable main operating mode"]').disabled, true);
  assert.match(M.COMMAND_CSS, /mcc-operating/); dom.window.close(); hosted.window.close();
});

test('dashboard shows backend evidence, failures and an explicit STOP action without inferring a connection', async () => {
  const dom = bootstrap;
  const host = dom.window.document.getElementById('root'); const react = M.createRoot(host); let stopped = 0;
  try {
    await M.act(async () => { react.render(M.React.createElement(M.OperatingMode, { request: async () => probe(state()), stop: async () => { stopped++; return { ok: true }; }, active: true })); await Promise.resolve(); });
    assert.equal(host.querySelector('[data-operating-field="runtime"] [data-state]').dataset.state, 'RUNNING');
    assert.equal(host.querySelector('[data-operating-field="ai"] [data-state]').dataset.state, 'ACTIVE');
    assert.equal(host.querySelector('[data-operating-field="mt5"] [data-state]').dataset.state, 'CONNECTED');
    assert.equal(host.querySelector('[data-operating-field="account"] [data-state]').dataset.state, 'DEMO');
    assert.equal(host.querySelector('[data-operating-field="demo"] [data-state]').dataset.state, 'BLOCKED');
    assert.equal(host.querySelector('[data-operating-field="dependency-modelA"] [data-state]').dataset.state, 'CONFIGURATION_REQUIRED');
    assert.match(host.querySelector('[data-operating-field="mt5-heartbeat"]').parentElement.textContent,/MT5_HEARTBEAT_STALE/);
    assert.match(host.querySelector('.mcc-op-failures').textContent, /FEE UNCONFIGURED/);
    await M.act(async () => { host.querySelector('[aria-label="Emergency STOP"]').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); await Promise.resolve(); });
    assert.equal(stopped, 1); assert.match(host.textContent, /Durable STOP confirmed/);
  } finally { await M.act(async () => react.unmount()); }
});

test('account binding shows masked observations, requires fresh explicit confirmation and resets when identity changes', async () => {
  const dom = bootstrap, host = dom.window.document.getElementById('root'), react = M.createRoot(host);
  const key = 'a'.repeat(32), other = 'b'.repeat(32); let current = state({ mt5Diagnostics: { accountKey: key, accountMasked: '••••3210', serverName: 'ExnessDemo', binding: { status: 'CONFIGURATION_REQUIRED', code: 'MT5_ACCOUNT_NOT_BOUND' } } }); const requests = [];
  const checkbox = () => host.querySelector('.mcc-op-binding input'); const button = () => host.querySelector('[aria-label="Confirm MT5 account binding"]');
  const refresh = async () => { await M.act(async () => { host.querySelector('[aria-label="Refresh operating status"]').click(); await Promise.resolve(); }); };
  try {
    await M.act(async () => { react.render(M.React.createElement(M.OperatingMode, { active: true, request: async () => probe(current), rebind: async (confirmed, observed) => { requests.push([confirmed, observed]); if (observed === other) return { ok: false, status: 409, body: null, ms: 1, error: 'MT5_ACCOUNT_CHANGED' }; current = state({ accountBinding: { accountKey: key, server: 'ExnessDemo' }, mt5Diagnostics: { accountKey: key, accountMasked: '••••3210', serverName: 'ExnessDemo', binding: { status: 'HEALTHY' } } }); return probe({ status: current }); } })); await Promise.resolve(); });
    assert.match(host.querySelector('[data-operating-observed]').textContent, /••••3210 · ExnessDemo/); assert.equal(checkbox().disabled, false); assert.equal(button().disabled, true);
    await M.act(async () => { checkbox().click(); await Promise.resolve(); }); assert.equal(button().disabled, false);
    current = state({ mt5Diagnostics: { accountKey: other, accountMasked: '••••6543', serverName: 'ExnessReal', binding: { status: 'INVALID_DATA', code: 'MT5_ACCOUNT_CHANGED' } } }); await refresh();
    assert.equal(checkbox().checked, false); assert.equal(button().disabled, true); assert.match(host.querySelector('[data-operating-observed]').textContent, /••••6543 · ExnessReal/);
    await M.act(async () => { checkbox().click(); await Promise.resolve(); }); await M.act(async () => { button().click(); await Promise.resolve(); });
    assert.deepEqual(requests, [[true, other]]); assert.match(host.textContent, /MT5_ACCOUNT_CHANGED/);
    current = state({ mt5Diagnostics: { accountKey: key, accountMasked: '••••3210', serverName: 'ExnessDemo' } }); await refresh();
    await M.act(async () => { checkbox().click(); await Promise.resolve(); }); await M.act(async () => { button().click(); await Promise.resolve(); });
    assert.deepEqual(requests, [[true, other], [true, key]]); assert.match(host.textContent, /Account binding confirmed/); assert.equal(checkbox().checked, false); assert.equal(button().disabled, true);
    current = state({ killSwitch: null, mt5Diagnostics: { accountKey: key, accountMasked: '••••3210', serverName: 'ExnessDemo' } }); await refresh(); assert.equal(checkbox().disabled, true); assert.equal(button().disabled, true);
    current = state({ killSwitch: true, mt5Diagnostics: { accountKey: key, accountMasked: '••••3210', serverName: 'ExnessDemo' } }); await refresh(); assert.equal(checkbox().disabled, true); assert.equal(button().disabled, true);
    current = state({ killSwitch: false, mt5Diagnostics: {} }); await refresh(); assert.equal(checkbox().disabled, true); assert.equal(button().disabled, true); assert.match(host.querySelector('[data-operating-observed]').textContent, /Account unverified · Server unverified/);
  } finally { await M.act(async () => react.unmount()); }
});

test('dashboard main configuration is explicit, revisioned and unavailable during STOP', async () => {
  const dom = bootstrap, host = dom.window.document.getElementById('root'), react = M.createRoot(host);
  let revision = 3, main = true, killed = false; const requests = [];
  const status = () => probe(state({ main: main ? 'ENABLED' : 'DISABLED', configuration: { revision, main }, killSwitch: killed }));
  try {
    await M.act(async () => { react.render(M.React.createElement(M.OperatingMode, { active: true, request: async () => status(), configure: async (enabled, expected) => { requests.push([enabled, expected]); main = enabled; revision++; return probe({ status: status().body }); } })); await Promise.resolve(); });
    assert.equal(host.querySelector('[aria-label="Disable main operating mode"]').disabled, false);
    await M.act(async () => { host.querySelector('[aria-label="Disable main operating mode"]').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); await Promise.resolve(); });
    assert.deepEqual(requests, [[false, 3]]); assert.match(host.textContent, /Main operating mode disabled on this PC/);
    await M.act(async () => { host.querySelector('[aria-label="Enable main operating mode"]').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); await Promise.resolve(); });
    assert.deepEqual(requests, [[false, 3], [true, 4]]); assert.match(host.textContent, /Main operating mode enabled on this PC/);
    killed = true;
    await M.act(async () => { host.querySelector('[aria-label="Refresh operating status"]').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); await Promise.resolve(); });
    assert.equal(host.querySelector('[aria-label="Disable main operating mode"]').disabled, true);
  } finally { await M.act(async () => react.unmount()); }
});
