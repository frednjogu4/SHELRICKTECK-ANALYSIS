// Owner-authorized local manual execution (local-manual-v1): frontend gating only.
// UX gating is not authorization; the bridge enforces the same scope (see
// tests/test_local_manual_market_orders.py). No network, broker or credentials.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const root = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

const CAPABILITY = Object.freeze({
  version: 'local-manual-v1', enabled: true, local_app_only: true, environments: ['demo', 'real'], actions: ['order', 'close'],
  order_types: ['MARKET'], pending_orders: false, modifications: false, automatic_entries: false, automatic_closures: false,
  one_click: false, per_order_confirmation: true, max_lots_per_order: 0.1, max_risk_pct: 1, max_daily_loss_pct: 3, max_open_positions: 1
});

async function withOrigin(origin, fn) {
  const had = Object.hasOwn(globalThis, 'location');
  const old = globalThis.location;
  Object.defineProperty(globalThis, 'location', { value: origin == null ? undefined : { origin }, configurable: true, writable: true });
  try { return await fn(); } finally {
    if (had) Object.defineProperty(globalThis, 'location', { value: old, configurable: true, writable: true });
    else delete globalThis.location;
  }
}

test('capability is honoured only on the PC-local app origin', async () => {
  const lm = await import('../../src/localmanual.js');
  for (const origin of ['https://cloudflare-staging.frednjogu4.workers.dev', 'https://shelricktech.onrender.com',
    'http://127.0.0.1:5173', 'http://192.168.1.4:8788', 'http://127.0.0.1:8787', null]) {
    await withOrigin(origin, () => {
      assert.equal(lm.setLocalManualCapability(CAPABILITY), null, String(origin));
      assert.equal(lm.localManualAvailable('order', 'demo'), false);
      assert.throws(() => lm.assertLocalManual('order', 'real'), { code: 'LOCAL_MANUAL_UNAVAILABLE' });
    });
  }
  await withOrigin('http://127.0.0.1:8788', () => {
    assert.ok(lm.setLocalManualCapability(CAPABILITY));
    assert.equal(lm.localManualAvailable('order', 'demo'), true);
    assert.equal(lm.localManualAvailable('order', 'real'), true);
    assert.equal(lm.localManualAvailable('close', 'real'), true);
    assert.equal(lm.localManualAvailable('place_pending', 'demo'), false);
    assert.match(lm.localManualLimitsText(), /0\.1 lots per order, 1% .*3% realized daily loss/);
    lm.setLocalManualCapability(null);
    assert.equal(lm.localManualAvailable('order', 'demo'), false);
  });
});

test('malformed or widened capabilities fail closed', async () => {
  const lm = await import('../../src/localmanual.js');
  await withOrigin('http://localhost:8788', () => {
    for (const bad of [
      { ...CAPABILITY, automatic_entries: true }, { ...CAPABILITY, automatic_closures: true }, { ...CAPABILITY, pending_orders: true },
      { ...CAPABILITY, one_click: true }, { ...CAPABILITY, modifications: true }, { ...CAPABILITY, max_lots_per_order: 0.5 },
      { ...CAPABILITY, max_risk_pct: 5.5 }, { ...CAPABILITY, max_daily_loss_pct: 81 }, { ...CAPABILITY, max_risk_pct: 0 }, { ...CAPABILITY, version: 'x' },
      { ...CAPABILITY, enabled: 'true' }, { ...CAPABILITY, environments: [] }, { ...CAPABILITY, local_app_only: false },
      { ...CAPABILITY, per_order_confirmation: false }, { version: null, enabled: false }, null, 'local-manual-v1'
    ]) {
      assert.equal(lm.setLocalManualCapability(bad), null, JSON.stringify(bad));
    }
  });
});

test('owner-set risk limits (18 Dec 2026): risk up to 5 % and daily loss up to 80 % are accepted; the 0.10-lot cap is not', async () => {
  const lm = await import('../../src/localmanual.js');
  await withOrigin('http://localhost:8788', () => {
    const cap = lm.setLocalManualCapability({ ...CAPABILITY, max_risk_pct: 2, max_daily_loss_pct: 40 });
    assert.equal(cap.maxRiskPct, 2);
    assert.equal(cap.maxDailyLossPct, 40);
    assert.equal(cap.maxLotsPerOrder, 0.1);
    assert.equal(lm.setLocalManualCapability({ ...CAPABILITY, max_risk_pct: 5, max_daily_loss_pct: 80 }).maxDailyLossPct, 80);
    assert.equal(lm.setLocalManualCapability({ ...CAPABILITY, max_lots_per_order: 0.2 }), null);
  });
});

test('read-only controls unlock only the ticket and MT5 close buttons, only with a local capability', async () => {
  const lm = await import('../../src/localmanual.js');
  const { installReadOnlyControls } = await import('../../src/releasepolicy.js');
  const dom = new JSDOM(`<!doctype html><body>
    <button id="placeOrderBtn">Place</button><button id="mobOrderBtn">New</button><button data-goto="trade">Trade</button>
    <button data-close-mt5-ticket="5">Close</button><button class="mt5-pos-close">Close</button>
    <button id="mt5CloseAllBtn">Close all</button><input type="checkbox" id="oneClickChk"><input type="checkbox" id="ticketOneClickChk">
    <button id="sniperExecToggle">Auto</button><input type="checkbox" id="autoProfitCloseChk"><button data-cancel-pending="1">Cancel</button>
    <button id="sniperDemoExecute">Sniper</button></body>`, { url: 'http://127.0.0.1:8788/app' });
  const doc = dom.window.document;
  const oldEvent = globalThis.Event, oldDocument = globalThis.document;
  globalThis.Event = dom.window.Event; globalThis.document = doc;
  try {
    await withOrigin('http://127.0.0.1:8788', async () => {
      lm.setLocalManualCapability(null);
      const dispose = installReadOnlyControls(doc);
      const all = ['#placeOrderBtn', '#mobOrderBtn', '[data-goto="trade"]', '[data-close-mt5-ticket]', '.mt5-pos-close'];
      for (const sel of all) assert.equal(doc.querySelector(sel).disabled, true, sel);
      lm.setLocalManualCapability(CAPABILITY);
      for (const sel of all) {
        const node = doc.querySelector(sel);
        assert.equal(node.disabled, false, sel); assert.equal(node.hidden, false, sel); assert.equal(node.hasAttribute('inert'), false, sel);
      }
      for (const sel of ['#mt5CloseAllBtn', '#oneClickChk', '#ticketOneClickChk', '#sniperExecToggle', '#autoProfitCloseChk', '[data-cancel-pending]', '#sniperDemoExecute']) {
        assert.equal(doc.querySelector(sel).disabled, true, sel);
      }
      // Clicks on still-blocked controls are swallowed; allowed controls are not.
      let clicked = 0;
      doc.querySelector('#placeOrderBtn').addEventListener('click', () => clicked++);
      doc.querySelector('#sniperExecToggle').addEventListener('click', () => clicked += 100);
      doc.querySelector('#placeOrderBtn').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      doc.querySelector('#sniperExecToggle').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      assert.equal(clicked, 1);
      lm.setLocalManualCapability(null);
      for (const sel of all) assert.equal(doc.querySelector(sel).disabled, true, sel);
      dispose();
    });
  } finally { globalThis.Event = oldEvent; globalThis.document = oldDocument; }
});

test('hosted release, broker scope and automation locks are unchanged', async () => {
  const release = JSON.parse(read('server/lib/release_policy.json'));
  assert.equal(release.mode, 'ANALYSIS_ONLY');
  for (const key of ['executionAvailable', 'automaticEntries', 'automaticClosures', 'realExecution']) assert.equal(release[key], false, key);
  assert.deepEqual(JSON.parse(read('bridge/release_policy.json')), release);
  const { BROKER_SCOPE } = await import('../../server/lib/brokerscope.js');
  assert.equal(BROKER_SCOPE.financialTransactions, false);
  const main = read('src/main.js');
  assert.match(main, /const AUTOMATION_REPAIR_LOCK = true;/);
  const py = read('bridge/mt5_bridge.py');
  assert.match(py, /^AUTOMATION_REPAIR_LOCK = True$/m);
  assert.match(py, /^MT5_MANUAL_ORDER_EXECUTION_ENABLED = False/m);
  assert.match(py, /^REAL_EXECUTION_DISABLED = True/m);
  assert.match(read('bridge/accountsession.py'), /^ACCOUNT_MODE_ONLY = True/m);
});

test('client keeps one-click and net-target closes outside the local scope; pending needs the v2 pending capability', () => {
  const bridge = read('src/bridge.js');
  assert.match(bridge, /if \(msg\.net_target_usd != null \|\| msg\.direct === true \|\| msg\.demo_daily_loss_override === true\) return false;/);
  const lm = read('src/localmanual.js');
  assert.match(lm, /LOCAL_MANUAL_BRIDGE_COMMANDS = Object\.freeze\(\{\n  preview_order: 'order', order: 'order', close: 'close', preview_pending: 'pending', place_pending: 'pending'\n\}\)/);
  assert.doesNotMatch(lm, /cancel_pending: 'pending'|sniper_|net_target/);
  const main = read('src/main.js');
  assert.match(main, /if\(orderKind!=='MARKET'&&RELEASE_POLICY\.executionAvailable!==true&&!localManualAvailable\('pending',environment\)\)\{/);
  assert.match(main, /const pendPreview=await bridge\.previewBridgePendingOrder\(pendingOrder\);/);
  assert.match(main, /const directOneClick=RELEASE_POLICY\.executionAvailable===true&&!!state\.settings\.oneClick/);
  assert.match(main, /if\(localManualClose\)skipConfirm=false;/);
  // closeAll and every automated path keep the generic READ-ONLY boundary.
  const closeAll = main.slice(main.indexOf('async function closeAllMt5BrokerPositions(){'));
  assert.match(closeAll.slice(0, 200), /assertExecutionAvailable\(\);/);
  const supervised = main.slice(main.indexOf('async function executeSupervisedSniperEntry(candidate) {'));
  assert.match(supervised.slice(0, 200), /assertExecutionAvailable\(\);/);
});

test('order ticket status line follows the local manual capability and returns to the blocked text without it', async () => {
  const vm = await import('node:vm');
  const main = read('src/main.js');
  const start = main.indexOf('// Owner-authorized local manual scope');
  const block = main.slice(start, main.indexOf('/* ====', start));
  const dom = new JSDOM(read('index.html'));
  let cap = null;
  const ctx = { document: dom.window.document, isLocalAppOrigin: () => true, localManualCapability: () => cap };
  vm.createContext(ctx); vm.runInContext(block, ctx);
  const status = dom.window.document.getElementById('ticketExecutionStatus'), sub = dom.window.document.getElementById('ticketOneClickSub');
  const fire = () => dom.window.document.dispatchEvent(new dom.window.Event('aurum:local-manual-change'));
  try {
    assert.match(status.textContent, /DEMO BLOCKED/);
    cap = { environments: ['demo', 'real'], maxLotsPerOrder: 0.1, maxRiskPct: 1, maxDailyLossPct: 3 }; fire();
    assert.match(status.textContent, /^LOCAL MANUAL ENABLED — Exness DEMO \+ REAL market orders: fresh preview \+ your confirmation for each \(max 0\.1 lots, 1% risk, 3% daily-loss stop\)/);
    assert.doesNotMatch(status.textContent, /BLOCKED|automatic/i);
    assert.match(sub.textContent, /every order needs its own confirmation/);
    cap = null; fire();
    assert.match(status.textContent, /DEMO BLOCKED/);
    assert.match(sub.textContent, /DEMO release blocked/);
  } finally { dom.window.close(); }
});
