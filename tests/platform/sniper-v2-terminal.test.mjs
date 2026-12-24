/*
 * Sniper Entry V2 Intelligence Terminal: Phase 1 contract tests.
 *
 * Plain tests are guards that must hold before and after every phase.
 * The former `todo` targets of docs/SNIPER_V2_TERMINAL_SPEC.md are plain tests since phases 3-7 landed.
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

test('Orders & risk has its own panel, not the Scanner panel', () => {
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

test('analysis covers 1D, 4H, 2H, 15M, 5M and 1M', async () => {
  const mod = await import('../../src/sniperdashboardmodel.js');
  for (const tf of ['1d', '4h', '2h', '15m', '5m', '1m']) {
    assert.ok(Object.hasOwn(mod.SD_TIMEFRAMES, tf), `timeframe ${tf} is missing`);
  }
});

test('market-wide ranking and freshness are pure functions in a terminal model', async () => {
  const mod = await import('../../src/sniperterminalmodel.js');
  assert.equal(typeof mod.rankSignals, 'function');
  assert.equal(typeof mod.signalFreshness, 'function');
});

test('ranking is deterministic: identical input gives identical order', async () => {
  const { rankSignals } = await import('../../src/sniperterminalmodel.js');
  const rows = [
    { symbol: 'XAU/USD', score: 70, ageMs: 1000 },
    { symbol: 'EUR/USD', score: 70, ageMs: 1000 },
    { symbol: 'NAS100', score: 80, ageMs: 2000 }
  ];
  assert.deepEqual(rankSignals(rows).map(r => r.symbol), rankSignals([...rows].reverse()).map(r => r.symbol));
});

test('stale rows are never ranked above fresh rows', async () => {
  const { rankSignals } = await import('../../src/sniperterminalmodel.js');
  const ranked = rankSignals([
    { symbol: 'STALE', score: 99, ageMs: 10 * 60 * 1000, stale: true },
    { symbol: 'FRESH', score: 10, ageMs: 1000, stale: false }
  ]);
  assert.equal(ranked[0].symbol, 'FRESH');
});

test('an unknown price or score is reported as unavailable, never zero', async () => {
  const { rankSignals } = await import('../../src/sniperterminalmodel.js');
  const [row] = rankSignals([{ symbol: 'X', score: null, ageMs: 1000 }]);
  assert.equal(row.scoreText, 'unavailable');
});

// ---- Targets (Phase 4: signal cards and levels) ----

test('stop, target and volume are rejected when levels are inconsistent', async () => {
  const { riskPlan } = await import('../../src/sniperterminalmodel.js');
  const bad = riskPlan({ side: 'BUY', entry: 100, stop: 101, target: 110, riskAmount: 50 });
  assert.equal(bad.status, 'DATA UNAVAILABLE');
  assert.equal(bad.volume, undefined);
});

test('volume estimate is risk amount divided by stop distance, with its inputs', async () => {
  const { riskPlan } = await import('../../src/sniperterminalmodel.js');
  const plan = riskPlan({ side: 'BUY', entry: 100, stop: 99, target: 103, riskAmount: 50 });
  assert.equal(plan.volume, 50);
  assert.deepEqual(plan.inputs, { entry: 100, stop: 99, riskAmount: 50 });
});

test('indicators with too few candles return null, not an estimate', async () => {
  const { indicatorEvidence } = await import('../../src/sniperterminalmodel.js');
  const evidence = indicatorEvidence([]);
  assert.equal(evidence.ema200, null);
  assert.equal(evidence.rsi, null);
});

// ---- Targets (Phase 5: safety boundaries of the new surfaces) ----

test('Real identity is read-only in the terminal model', async () => {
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

test('no order endpoint is reachable from the terminal model', () => {
  for (const file of ['src/sniperterminalmodel.js', 'src/sniperterminalview.js']) assert.doesNotMatch(read(file), /fetch\(|\/api\/|innerHTML|localStorage|WebSocket|order_send/, file);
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

// ---- Terminal model and view: behaviour on scanner results ----

const NOW = Date.UTC(2026, 11, 24, 9, 7, 0);
const decision = (over = {}) => ({ tf: 'M15', direction: 'BUY', score: 70, confidence: 71, dataQuality: 'FULL', essentialMissing: null, reasons: [], supporting: ['M5 entry timing agrees.'], conflicting: [], limitations: [],
  models: ['BULLISH', 'BULLISH', 'NEUTRAL', 'BULLISH'].map(vote => ({ vote, available: true })), structure: { bias: 'BULLISH', detail: 'BOS bullish 1 bars ago' },
  entry: 2394.966, sl: 2389.314, tp: 2406.27, rr: 2, fresh: true, at: NOW - 7 * 60000, expiresAt: NOW + 9 * 60000, gates: { actionable: true }, ...over });
const input = (display, d, over = {}) => ({ display, symbol: display.slice(0, 3) + '/' + display.slice(3), category: 'Forex', tf: 'M15', status: 'DONE', error: '', decision: d, analysis: null, picked: false, ...over });

test('a market without data is unavailable, not a WAIT, and gets no score', async () => {
  const { signalRow, marketSummary, signalFreshness } = await import('../../src/sniperterminalmodel.js');
  const none = signalRow(input('EURUSD', decision({ direction: 'WAIT', essentialMissing: 'M15', dataQuality: 'INSUFFICIENT', confidence: 0, reasons: ['M15 data unavailable: provider refused'] })), NOW);
  assert.equal(none.side, null); assert.equal(none.score, null); assert.equal(signalFreshness(none), 'UNAVAILABLE'); assert.match(none.reason, /provider refused/);
  const s = marketSummary([none]);
  assert.deepEqual([s.buy, s.sell, s.wait, s.up, s.current, s.headline], [null, null, null, null, 0, 'No current reading'], 'unknown counts are not zero');
});

test('an expired BUY stops counting, loses its side and falls below every current reading', async () => {
  const { signalRow, rankSignals, marketSummary } = await import('../../src/sniperterminalmodel.js');
  const old = signalRow(input('XAUUSD', decision({ confidence: 99 })), NOW + 10 * 60000), wait = signalRow(input('EURUSD', decision({ direction: 'WAIT', confidence: 5, reasons: ['No valid setup.'], expiresAt: NOW + 3600000 })), NOW + 10 * 60000);
  assert.equal(old.side, null); assert.equal(old.stale, true); assert.equal(old.data, 'HISTORICAL');
  assert.deepEqual(rankSignals([old, wait]).map(r => r.display), ['EURUSD', 'XAUUSD']);
  assert.equal(marketSummary([old, wait]).buy, 0);
});

test('ranking: BUY / SELL before WAIT, then score; ties keep the chosen market order in any arrival order', async () => {
  const { signalRow, rankSignals } = await import('../../src/sniperterminalmodel.js');
  const rows = [['XAUUSD', {}], ['EURUSD', {}], ['GBPUSD', { direction: 'SELL', confidence: 80 }], ['AUDUSD', { direction: 'WAIT', confidence: 95, reasons: ['x'] }]].map(([d, o], order) => signalRow({ ...input(d, decision(o)), order }, NOW));
  const want = ['GBPUSD', 'XAUUSD', 'EURUSD', 'AUDUSD'];
  assert.deepEqual(rankSignals(rows).map(r => r.display), want);
  assert.deepEqual(rankSignals([...rows].reverse()).map(r => r.display), want);
});

test('WAIT names the blocking condition and the direction it held back; BUY names what carries it', async () => {
  const { signalRow } = await import('../../src/sniperterminalmodel.js');
  const w = signalRow(input('XAUUSD', decision({ direction: 'WAIT', gates: { actionable: false }, reasons: ['Signal gates blocked the BUY (overextended): BUY blocked: price is 7.81×ATR above EMA200 (limit 1.5×ATR).'] })), NOW);
  assert.equal(w.held, 'BUY'); assert.equal(w.reason, 'price is 7.81×ATR above EMA200 (limit 1.5×ATR).');
  assert.equal(signalRow(input('XAUUSD', decision()), NOW).reason, '3 of 4 indicator models are bullish. BOS bullish 1 bars ago.');
});

test('a card never says nothing is against a BUY while its own indicators read bearish', async () => {
  const { signalRow, againstSignal } = await import('../../src/sniperterminalmodel.js');
  const row = signalRow(input('XAUUSD', decision({ conflicting: ['H4 disagrees.'] })), NOW);
  const evidence = { rows: [{ name: 'EMA 200', label: 'Bearish' }, { name: 'Market structure', label: 'Bearish' }, { name: 'RSI (14)', label: 'Bullish' }] };
  assert.deepEqual(againstSignal(row, evidence), ['H4 disagrees.', 'EMA 200, Market structure read bearish on 15M.']);
  assert.deepEqual(againstSignal(signalRow(input('XAUUSD', decision({ direction: 'SELL' })), NOW), evidence), ['RSI (14) reads bullish on 15M.']);
});

test('volume: broker lots are rounded down and capped; below the minimum, or in another currency, nothing is made up', async () => {
  const { riskPlan, riskBudget } = await import('../../src/sniperterminalmodel.js');
  const spec = { tickSize: 0.01, tickValue: 1, volumeMin: 0.01, volumeMax: 50, volumeStep: 0.01 }, levels = { side: 'BUY', entry: 2400, stop: 2395, target: 2410, spec };
  const p = riskPlan({ ...levels, riskAmount: 29 });
  assert.equal(p.lossPerLot, 500); assert.equal(p.lots, 0.05); assert.equal(p.lossAtStop, 25); assert.equal(p.gainAtTarget, 50);
  const big = riskPlan({ ...levels, riskAmount: 5000 }); assert.equal(big.lots, 0.1); assert.equal(big.capped, true);
  const small = riskPlan({ ...levels, riskAmount: 2 }); assert.equal(small.lots, null); assert.match(small.lotsReason, /not rounded up/);
  const jpy = riskPlan({ side: 'SELL', entry: 150, stop: 151, target: 148, riskAmount: 50, quoteCurrency: 'JPY', accountCurrency: 'USD' });
  assert.equal(jpy.volume, undefined); assert.match(jpy.unitsNote, /priced in JPY/);
  assert.equal(riskPlan({ ...levels, riskAmount: null }).status, 'DATA UNAVAILABLE');
  assert.deepEqual(riskBudget({ equity: null, startingCapital: 10000, riskPct: 2, bridgeMaxRiskPct: 1 }), { amount: 100, pct: 1, basis: 10000, source: 'PLANNING_CAPITAL', capped: true });
});

test('hit rate: no resolved signal gives no percentage, withdrawn signals are excluded, small samples are flagged', async () => {
  const { outcomeSummary } = await import('../../src/sniperterminalmodel.js');
  assert.equal(outcomeSummary([]).targetPct, null);
  const s = outcomeSummary([{ status: 'TP1_OBSERVED' }, { status: 'INVALIDATED', outcome: ['Stop reached'] }, { status: 'INVALIDATED', outcome: ['Withdrawn by the service'] }, { status: 'ACTIVE' }]);
  assert.deepEqual([s.target, s.stop, s.other, s.active, s.targetPct, s.small], [1, 1, 1, 1, 50, true]);
});

test('the terminal view paints the scan, the ladder and the estimate from the scanner handle only', async () => {
  const { JSDOM } = await import('jsdom');
  const { mountTerminalView } = await import('../../src/sniperterminalview.js');
  const { signalRow, rankSignals, riskPlan, riskBudget, levelValue } = await import('../../src/sniperterminalmodel.js');
  const root = new JSDOM(html).window.document.getElementById('sniperDashboard'), q = k => root.querySelector(`[data-sc="${k}"]`);
  let rows = [], environment = null; const calls = [];
  const steps = ['1D', '4H', '2H', '15M', '5M', '1M'].map(label => ({ tf: label, label, status: 'AVAILABLE', bias: 'UP', trend: 'UPTREND', rsi: 57, detail: '' }));
  const handle = { terminal: () => ({ rows, tf: 'M15', running: false, done: rows.length, finishedAt: NOW, sources: rows.length ? ['deriv-public'] : [], environment, local: true, currency: 'USD' }),
    scan: () => calls.push('scan'), open: d => calls.push('open ' + d), ladder: () => ({ words: '6 of 6 point up', steps }),
    size: d => { const row = rows.find(r => r.display === d), x = row.decision, budget = riskBudget({ equity: 10000, startingCapital: 1, riskPct: 0.25 }); return { row, budget, lotCap: null, plan: riskPlan({ side: x.direction, entry: levelValue(x.entry), stop: levelValue(x.sl, x.entry), target: levelValue(x.tp, x.entry), riskAmount: budget.amount }) }; } };
  const view = mountTerminalView({ root, scanner: () => handle, now: () => NOW, openTab: t => calls.push('tab ' + t), openWorkstation: () => calls.push('workstation') });
  view.paint();
  assert.equal(q('buy').textContent, '—', 'no scan: a dash, not zero'); assert.equal(q('szVolume').textContent, '—'); assert.equal(q('sizeMarket').textContent, 'No current signal');
  rows = rankSignals([input('XAUUSD', decision()), input('EURUSD', decision({ direction: 'WAIT', reasons: ['<img src=x>'] }))].map(i => signalRow(i, NOW)));
  view.paint();
  assert.equal(q('headline').textContent, '1 BUY signal'); assert.equal(q('buy').textContent, '1'); assert.equal(q('sell').textContent, '0'); assert.match(q('sources').textContent, /deriv-public/);
  assert.equal(q('top').querySelectorAll('[data-sc-market]').length, 2); assert.equal(root.querySelector('img[src="x"]'), null, 'provider text is never markup');
  assert.equal(q('ladder').children.length, 6);
  assert.equal(q('szEntry').textContent, '2394.97'); assert.equal(q('szStop').textContent, '2389.31'); assert.match(q('szSteps').textContent, /\|2394\.97 − 2389\.31\| = 5\.66/, 'the printed subtraction is right');
  assert.match(q('szSteps').textContent, /0\.25% of 10,000\.00 \(account equity\) = 25\.00/);
  environment = 'real'; view.paint();
  assert.equal(q('accessMode').textContent, 'REAL · READ-ONLY');
  root.querySelector('[data-sc-act="scan"]').click(); root.querySelector('[data-sc-act="card"]').click(); root.querySelector('[data-sc-act="workstation"]').click();
  assert.deepEqual(calls, ['scan', 'open XAUUSD', 'tab scanner', 'workstation']);
  assert.deepEqual([view.health().state, view.health().at], ['OK', NOW]);
  rows = []; assert.equal(view.health().at, null);
  view.dispose(); root.querySelector('[data-sc-act="scan"]').click(); assert.equal(calls.length, 4, 'disposed: no listener left');
});

test('no sample market value is written into the page: every terminal figure starts as a dash or empty', () => {
  const start = html.indexOf('id="sdCommand"'), end = html.indexOf('id="sePanel-desk"');
  assert.ok(start > 0 && end > start);
  assert.doesNotMatch(html.slice(start, end), />\s*\d+\.\d{2,}\s*</);
  for (const f of ['src/sniperterminalmodel.js', 'src/sniperterminalview.js']) assert.doesNotMatch(read(f), /Math\.random/);
});
