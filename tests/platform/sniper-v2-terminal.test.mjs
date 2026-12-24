/*
 * Sniper Entry V2 Intelligence Terminal: Phase 1 contract tests.
 *
 * Plain tests are guards that must hold before and after every phase.
 * Tests marked `todo` are targets from docs/SNIPER_V2_TERMINAL_SPEC.md; they
 * run, report as pending, and must be promoted to plain tests when their phase
 * lands. A todo test that unexpectedly passes is a signal to promote it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const read = p => readFileSync(new URL(p, root), 'utf8');
const html = read('index.html');
const main = read('src/main.js');

// ---- Guards (must hold now and after every phase) ----

test('six Sniper Entry tabs exist in the spec order', () => {
  const tabs = [...html.matchAll(/data-se-tab="([a-z]+)"/g)].map(m => m[1]);
  const unique = [...new Set(tabs)];
  assert.deepEqual(unique, ['overview', 'scanner', 'orders', 'desk', 'performance', 'system']);
});

test('the controller root keeps its existing identifiers', () => {
  assert.match(html, /id="sniperDashboard"[^>]*data-sd-root/);
  assert.match(html, /id="view-automation"/);
});

test('the Sniper Entry screen stays read-only: no order-submission control is added to it', () => {
  // The whole view, not only its first nested section.
  const start = html.indexOf('id="view-automation"');
  const end = html.indexOf('id="view-', start + 1);
  assert.ok(start > 0 && end > start, 'the Sniper Entry view is found');
  const screen = html.slice(start, end);
  for (const tab of ['desk', 'performance', 'system']) assert.match(screen, new RegExp(`data-se-panel="[^"]*${tab}`), `${tab} panel is inside the checked range`);
  assert.doesNotMatch(screen, /data-sd="(submit|placeOrder|closePosition)"/);
  assert.doesNotMatch(screen, /type="submit"/);
});

test('Markets scanner mount is untouched by this change', () => {
  assert.match(main, /mountMarketScanner\(root,/);
  assert.match(html, /id="marketScannerRoot"/);
});

test('the strength matrix root is unchanged', () => {
  assert.match(html, /id="sniperStrengthMatrixRoot"/);
});

// ---- Targets (Phases 1-2: single controller and tab ownership) ----

test('Orders & risk has its own panel, not the Scanner panel', { todo: 'Phase 2' }, () => {
  const tab = html.match(/data-se-tab="orders"[^>]*aria-controls="([^"]+)"/);
  assert.ok(tab, 'orders tab exists');
  assert.notEqual(tab[1], 'sePanel-scan', 'orders must not share the scanner panel');
});

test('the controller alone owns the Sniper Entry shell', () => {
  // main.js injects the shell factory once and never mounts, shows or hides the shell itself.
  assert.doesNotMatch(main, /mountSniperShell\(/);
  assert.doesNotMatch(main, /ensureSniperShell/);
  assert.match(main, /mountShell: mountSniperShell,/);
  const controllerSrc = read('src/sniperdashboard.js');
  assert.equal((controllerSrc.match(/mountShell\(root/g) ?? []).length, 1, 'the controller mounts the shell once');
  assert.match(controllerSrc, /shell\?\.hide\(\)/);
  assert.match(controllerSrc, /shell\?\.dispose\(\)/);
});

test('scanner, desk and strength-matrix roots sit inside the controller root', async () => {
  const { JSDOM } = await import('jsdom');
  const doc = new JSDOM(html).window.document;
  const controller = doc.getElementById('sniperDashboard');
  assert.ok(controller, 'controller root exists');
  for (const id of ['sniperScanRoot', 'sniperDeskRoot', 'sniperStrengthMatrixRoot']) {
    assert.ok(controller.contains(doc.getElementById(id)), `${id} must be inside #sniperDashboard`);
  }
});

test('the model lists the six tabs in the same order as the shell', async () => {
  const mod = await import('../../src/sniperdashboardmodel.js');
  const shell = read('src/sniperdesk/shell.ts');
  const shellTabs = shell.match(/SHELL_TABS = \[([^\]]+)\]/)[1].match(/'([a-z]+)'/g).map(s => s.slice(1, -1));
  assert.deepEqual([...mod.SD_TABS], shellTabs);
  assert.deepEqual([...mod.SD_TABS], ['overview', 'scanner', 'orders', 'desk', 'performance', 'system']);
});

// ---- Targets (Phase 3: timeframes and market-wide view models) ----

test('analysis covers 1D, 4H, 2H, 15M, 5M and 1M', { todo: 'Phase 4' }, async () => {
  const mod = await import('../../src/sniperdashboardmodel.js');
  for (const tf of ['1d', '4h', '2h', '15m', '5m', '1m']) {
    assert.ok(Object.hasOwn(mod.SD_TIMEFRAMES, tf), `timeframe ${tf} is missing`);
  }
});

test('market-wide ranking and freshness are pure functions in a terminal model', { todo: 'Phase 3' }, async () => {
  const mod = await import('../../src/sniperterminalmodel.js');
  assert.equal(typeof mod.rankSignals, 'function');
  assert.equal(typeof mod.signalFreshness, 'function');
});

test('ranking is deterministic: identical input gives identical order', { todo: 'Phase 3' }, async () => {
  const { rankSignals } = await import('../../src/sniperterminalmodel.js');
  const rows = [
    { symbol: 'XAU/USD', score: 70, ageMs: 1000 },
    { symbol: 'EUR/USD', score: 70, ageMs: 1000 },
    { symbol: 'NAS100', score: 80, ageMs: 2000 }
  ];
  assert.deepEqual(rankSignals(rows).map(r => r.symbol), rankSignals([...rows].reverse()).map(r => r.symbol));
});

test('stale rows are never ranked above fresh rows', { todo: 'Phase 3' }, async () => {
  const { rankSignals } = await import('../../src/sniperterminalmodel.js');
  const ranked = rankSignals([
    { symbol: 'STALE', score: 99, ageMs: 10 * 60 * 1000, stale: true },
    { symbol: 'FRESH', score: 10, ageMs: 1000, stale: false }
  ]);
  assert.equal(ranked[0].symbol, 'FRESH');
});

test('an unknown price or score is reported as unavailable, never zero', { todo: 'Phase 3' }, async () => {
  const { rankSignals } = await import('../../src/sniperterminalmodel.js');
  const [row] = rankSignals([{ symbol: 'X', score: null, ageMs: 1000 }]);
  assert.equal(row.scoreText, 'unavailable');
});

// ---- Targets (Phase 4: signal cards and levels) ----

test('stop, target and volume are rejected when levels are inconsistent', { todo: 'Phase 6' }, async () => {
  const { riskPlan } = await import('../../src/sniperterminalmodel.js');
  const bad = riskPlan({ side: 'BUY', entry: 100, stop: 101, target: 110, riskAmount: 50 });
  assert.equal(bad.status, 'DATA UNAVAILABLE');
  assert.equal(bad.volume, undefined);
});

test('volume estimate is risk amount divided by stop distance, with its inputs', { todo: 'Phase 6' }, async () => {
  const { riskPlan } = await import('../../src/sniperterminalmodel.js');
  const plan = riskPlan({ side: 'BUY', entry: 100, stop: 99, target: 103, riskAmount: 50 });
  assert.equal(plan.volume, 50);
  assert.deepEqual(plan.inputs, { entry: 100, stop: 99, riskAmount: 50 });
});

test('indicators with too few candles return null, not an estimate', { todo: 'Phase 4' }, async () => {
  const { indicatorEvidence } = await import('../../src/sniperterminalmodel.js');
  const evidence = indicatorEvidence([]);
  assert.equal(evidence.ema200, null);
  assert.equal(evidence.rsi, null);
});

// ---- Targets (Phase 5: safety boundaries of the new surfaces) ----

test('Real identity is read-only in the terminal model', { todo: 'Phase 5' }, async () => {
  const { terminalAccessMode } = await import('../../src/sniperterminalmodel.js');
  assert.equal(terminalAccessMode({ identity: 'real' }).canTrade, false);
  assert.equal(terminalAccessMode({ identity: 'real' }).canSubmit, false);
});

test('no order endpoint is reachable from the dashboard controller or its model', () => {
  for (const file of ['src/sniperdashboard.js', 'src/sniperdashboardmodel.js', 'src/sniperdesk/shell.ts']) {
    const source = read(file);
    assert.ok(source.length > 1000, `${file} is read`);
    assert.doesNotMatch(source, /\/api\/(orders|trade|execute|manual|sniper\/execute)/, file);
  }
});

test('no order endpoint is reachable from the terminal model', { todo: 'Phase 5' }, () => {
  // Reads the file directly: while it does not exist this is pending, not a pass.
  assert.doesNotMatch(read('src/sniperterminalmodel.js'), /\/api\/(orders|trade|execute)/);
});

test('the controller mounts the shell once and drives its show, hide and dispose', async () => {
  const { JSDOM } = await import('jsdom');
  const { mountSniperDashboard } = await import('../../src/sniperdashboard.js');
  const dom = new JSDOM('<div id="d" data-sd-root data-se-root data-se-tab="overview"></div>');
  const root = dom.window.document.getElementById('d');
  const calls = [];
  let mounts = 0;
  const mountShell = () => {
    mounts++;
    calls.push('mount');
    return { show() { calls.push('show'); }, hide() { calls.push('hide'); }, dispose() { calls.push('dispose'); } };
  };
  const controller = mountSniperDashboard({
    root, instruments: [], scan: async () => [], candles: async () => ({ candles: [] }),
    analyze: () => null, request: async () => ({ ok: false, status: 404, json: async () => ({}) }),
    isHosted: async () => true, storage: null, mountShell, shellDeps: {},
    timers: { setInterval: () => 0, clearInterval() {} }
  });
  await controller.start();
  controller.stop();
  await controller.start();
  controller.dispose();
  assert.equal(mounts, 1, 'the shell is mounted exactly once');
  // start, stop, restart, then dispose (which stops and disposes): hide comes from stop inside dispose.
  assert.deepEqual(calls, ['mount', 'show', 'hide', 'show', 'hide', 'dispose']);
});

test('main.js starts the scanner before the dashboard, and rebuilds the dashboard after a browser Back restore', () => {
  const view = main.slice(main.indexOf('syncRiskLimits(view);\n'));
  const scanner = view.indexOf('syncSniperDesk(view);');
  const rebuild = view.indexOf('initializeRestoredDemoSniper.released)initializeRestoredDemoSniper();');
  const dashboard = view.indexOf('sniperDashboardController.start()');
  assert.ok(scanner > 0 && scanner < rebuild && rebuild < dashboard, 'scanner, rebuild, dashboard, in that order');
  assert.match(main, /controller\.dispose\(\);initializeRestoredDemoSniper\.controller=null;sniperDashboardController=null;initializeRestoredDemoSniper\.released=true;/);
});
