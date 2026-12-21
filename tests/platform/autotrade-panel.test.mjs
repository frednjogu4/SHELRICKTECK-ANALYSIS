/*
 * Exness MT5 automatic trading panel (src/autotradepanel.js) under jsdom, with a MOCK
 * command function (no bridge, no broker). Checks: hosted pages get no controls; the
 * panel shows only what the bridge reported (N/A / UNVERIFIED otherwise); ON needs the
 * exact phrase, the acknowledgement and a confirm dialog; OFF and STOP are always
 * reachable; button labels avoid order wording; the static wiring in index.html / main.js.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
const dom = new JSDOM('<!doctype html><html><head></head><body><section id="autoTradeRoot"></section></body></html>', { url: 'http://127.0.0.1:8788/app' });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event']) {
  Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
const { mountAutoTradePanel, describeEvent } = await import('../../src/autotradepanel.js');
const tick = () => new Promise((r) => setTimeout(r, 0));

const POLICY = { confirm_phrases: { demo: 'ENABLE DEMO AUTO TRADING', real: 'ENABLE REAL AUTO TRADING' },
  limits: { max_risk_pct: 0.25, max_daily_loss_pct: 1, max_positions_account_wide: 1, exits: [] } };
function snapshot(over = {}) {
  return { automation: { ...POLICY, state: 'OFF', reason: 'Automation is switched OFF.', on: false, environment: null, enabled_at: null,
    halted_day: null, open_trade: null, unresolved_order: null, journal: { ok: true, error: null, events: 2 }, last_scan: null,
    emergency_stop: false, ...over } };
}
const dialogs = [];
function mount({ local = true, session = { environment: 'demo' }, replies = {}, confirm = true } = {}) {
  const host = document.getElementById('autoTradeRoot');
  const calls = [];
  const deps = {
    command: async (stage, payload) => { calls.push([stage, payload]); const r = replies[stage]; return typeof r === 'function' ? r(payload) : r || { type: 'autotrade', ok: true, events: [], ...snapshot() }; },
    stop: async () => { calls.push(['stop']); return { type: 'emergency_stopped', persisted: true }; },
    isLocalApp: () => local, connected: () => session, confirm: (text) => { dialogs.push(text); return confirm; }
  };
  return { panel: mountAutoTradePanel(host, deps), host, calls };
}

test('hosted / non-local pages get an explanation and no controls', () => {
  const { host } = mount({ local: false });
  assert.match(host.textContent, /only in the PC-local app/);
  assert.equal(host.querySelectorAll('button').length, 0);
});

test('status shows only bridge-reported values; failures read UNVERIFIED', async () => {
  const events = [{ seq: 1, at: 1800000000, event: 'ENABLED', environment: 'demo' }, { seq: 2, at: 1800000300, event: 'SCAN', chosen: null, markets: 3 }];
  const { panel, host } = mount({ replies: { log: { type: 'autotrade_log', ok: true, events, ...snapshot({ state: 'ON', on: true, environment: 'demo', enabled_at: 1800000000 }) } } });
  await panel.refresh();
  assert.match(host.textContent, /LIVE BROKER ORDERS/);
  assert.match(host.textContent, /State\s*ON/);
  assert.match(host.textContent, /0\.25% \/ trade · 1% \/ day · 1 position/);
  assert.match(host.textContent, /at most 0\.25% of equity per trade/);
  assert.match(host.textContent, /after a 1% daily loss/);
  assert.doesNotMatch(host.textContent, /\b2% of equity|5% daily/);
  assert.match(host.textContent, /Type exactly: ENABLE DEMO AUTO TRADING/);
  const rows = host.querySelectorAll('tbody tr');
  assert.equal(rows.length, 2);
  assert.match(rows[0].textContent, /SCAN/); // newest first
  const failing = mount({ replies: { log: async () => { throw new Error('Bridge response timed out; outcome unverified.'); } } });
  await failing.panel.refresh();
  assert.match(failing.host.textContent, /UNVERIFIED/);
  assert.doesNotMatch(failing.host.textContent, /State\s*ON/);
});

test('ON needs the exact phrase, the acknowledgement and the confirm dialog', async () => {
  const { panel, host, calls } = mount();
  await panel.refresh();
  const on = host.querySelector('#atOn');
  const phrase = host.querySelector('input[type=text]');
  on.click(); await tick();
  assert.ok(!calls.some(([s]) => s === 'enable'), 'no phrase: nothing sent');
  phrase.value = 'enable demo auto trading';
  host.querySelector('#atAck').checked = true;
  on.click(); await tick();
  assert.ok(!calls.some(([s]) => s === 'enable'), 'lowercase: nothing sent');
  assert.match(host.textContent, /Type the exact confirmation phrase shown below the controls: ENABLE DEMO AUTO TRADING \(capital letters\)\. Nothing was switched on\./);
  host.querySelector('#atAck').checked = false;
  phrase.value = ' ENABLE DEMO AUTO TRADING  ';
  on.click(); await tick();
  assert.ok(!calls.some(([s]) => s === 'enable'), 'no acknowledgement: nothing sent');
  host.querySelector('#atAck').checked = true;
  on.click(); await tick(); await tick();
  const enable = calls.find(([s]) => s === 'enable');
  assert.deepEqual(enable[1], { environment: 'demo', confirmed: true, acknowledge_risk: true, confirm_phrase: 'ENABLE DEMO AUTO TRADING' });
  assert.match(dialogs.at(-1), /max 0\.25% planned loss per trade, one position, 1% daily loss limit/, 'the dialog quotes the bridge-reported limits');
  const cancelled = mount({ confirm: false });
  await cancelled.panel.refresh();
  cancelled.host.querySelector('input[type=text]').value = 'ENABLE DEMO AUTO TRADING';
  cancelled.host.querySelector('#atAck').checked = true;
  cancelled.host.querySelector('#atOn').click(); await tick();
  assert.ok(!cancelled.calls.some(([s]) => s === 'enable'), 'dialog cancelled: nothing sent');
});

test('OFF and STOP stay reachable without a session; labels avoid order wording', async () => {
  const { panel, host, calls } = mount({ session: null });
  await panel.refresh();
  assert.equal(host.querySelector('#atOn').disabled, true);
  assert.equal(host.querySelector('#atOff').disabled, false);
  host.querySelector('#atOff').click(); await tick();
  host.querySelector('#atStop').click(); await tick();
  assert.ok(calls.some(([s]) => s === 'disable'));
  assert.ok(calls.some(([s]) => s === 'stop'));
  for (const b of host.querySelectorAll('button')) assert.doesNotMatch(b.textContent, /\b(buy|sell|place|execute|submit|order|modify)\b|close position/i, b.textContent);
});

test('journal rows are described from their own fields only', () => {
  assert.equal(describeEvent({ event: 'SKIPPED', symbol: 'US30', code: 'NET_RR', at: 1 }), 'symbol=US30 · code=NET_RR');
  assert.equal(describeEvent({}), '');
});

test('static wiring: index.html toggle + root, main.js mounts with the bridge command', () => {
  const html = read('index.html'), main = read('src/main.js'), bridge = read('src/bridge.js'), panel = read('src/autotradepanel.js');
  assert.match(html, /id="autoTradeToggle"[^>]*aria-controls="autoTradeRoot"/);
  assert.match(html, /<section id="autoTradeRoot"[^>]*hidden>/);
  assert.match(main, /mountAutoTradePanel\(root,\{\s*command:\(stage,payload\)=>bridge\.autotradeCommand\(stage,payload\)/);
  assert.match(bridge, /export async function autotradeCommand/);
  assert.doesNotMatch(panel, /^import /m, 'the panel imports no bridge or broker code');
  assert.doesNotMatch(panel, /innerHTML|eval\(|new Function/);
});
