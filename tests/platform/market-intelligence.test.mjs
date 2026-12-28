import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { maStrategy } from '../../server/lib/mastrategy.js';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const dir = await mkdtemp(join(tmpdir(), 'market-intelligence-'));
const out = join(dir, 'workspace.cjs');
await build({ stdin: { contents: [
  `export * from ${JSON.stringify(join(root, 'src/marketintelligence/model.ts'))};`,
  `export * from ${JSON.stringify(join(root, 'src/marketintelligence/store.ts'))};`,
  `export { Workspace } from ${JSON.stringify(join(root, 'src/marketintelligence/Workspace.tsx'))};`,
  `export { mountWorkspace } from ${JSON.stringify(join(root, 'src/marketintelligence/mount.tsx'))};`,
  `export { mountSniperShell } from ${JSON.stringify(join(root, 'src/sniperdesk/shell.ts'))};`,
  `export { recordOf } from ${JSON.stringify(join(root, 'src/intel/history.ts'))};`,
  `export { default as React } from 'react'; export { createRoot } from 'react-dom/client'; export { flushSync } from 'react-dom'; export { renderToStaticMarkup } from 'react-dom/server';`
].join('\n'), resolveDir: root, loader: 'ts' }, bundle: true, format: 'cjs', platform: 'node', jsx: 'automatic', outfile: out, logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });

const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url: 'http://127.0.0.1:8788/app' });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'HTMLSelectElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
const M = (await import(pathToFileURL(out).href)).default;
test.after(async () => { dom.window.close(); await rm(dir, { recursive: true, force: true }); });

const NOW = Date.UTC(2026, 11, 25, 12, 0, 0);
const ID = 'a'.repeat(64), OTHER = 'b'.repeat(64);
const service = (over = {}) => ({ id: ID, signal_id: ID, symbol: 'EUR/USD', timeframe: 'M15', side: 'BUY', generated_at: NOW - 60_000, createdAt: NOW - 60_000, candleCloseAt: NOW - 60_000, entry: 1.1, stop_loss: 1.09, tp1: 1.12, tp2: 1.13, status: 'ACTIVE', source: 'fixture provider', evidence: { closedCandles: 200, breakoutConfirmed: true, readings: { observedAt: NOW - 60_000, rsi: 55, ema20: 1.08, volume: null } }, ...over });
const scan = (over = {}) => ({ id: 'scan-1', symbol: 'EURUSD', timeframe: 'M15', side: 'BUY', entry: 1.1, stopLoss: 1.09, tp1: 1.12, tp2: 1.13, generatedAt: NOW - 60_000, expiresAt: NOW + 60_000, source: 'scanner fixture', status: 'SIM_TP', closedAt: NOW - 10_000, ...over });
const perf = (over = {}) => ({ id: 'EURUSD|M15|BUY|1', display: 'EURUSD', tf: 'M15', direction: 'BUY', at: NOW - 60_000, entry: 1.1, sl: 1.09, tp: 1.12, score: 72, models: [{ id: 'ema-rsi', vote: 'BULLISH' }], outcome: 'CORRECT', rrAchieved: 2, resolvedAt: NOW - 10_000, ...over });
const storage = data => ({ getItem: key => Object.hasOwn(data, key) ? typeof data[key] === 'string' ? data[key] : JSON.stringify(data[key]) : null, setItem() { assert.fail('workspace must never write'); }, removeItem() { assert.fail('workspace must never remove'); } });
const fixtureStore = (over = {}) => new M.WorkspaceStore({ storage: storage({}), now: () => NOW, service: async () => [], lookup: async () => null, ...over });
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setTimeout(resolve, 0)); };

function staticPage(store, prefix = 'mi-test') {
  const html = M.renderToStaticMarkup(M.React.createElement(M.Workspace, { store, prefix, active: false }));
  return new JSDOM(html).window.document;
}
function selectValue(el, value) {
  el.value = value;
  el.dispatchEvent(new window.Event('change', { bubbles: true }));
}
function inputValue(el, value) {
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, value);
  el.dispatchEvent(new window.Event('input', { bubbles: true }));
}

// Model: exact source fields, no repairs and explicit provenance/freshness.
test('EMA strategy is source-backed in historical projections and visible in both previews', () => {
  const strategy = maStrategy(Array.from({ length: 60 }, (_, i) => 100 + i));
  assert.deepEqual(M.serviceRecord(service({ evidence: { readings: { maStrategy: strategy } } })).maStrategy, strategy);
  assert.deepEqual(M.localRecord('scanner', scan({ maStrategy: strategy })).maStrategy, strategy);
  assert.equal(M.localRecord('scanner', scan()).maStrategy, null);
  assert.equal(M.serviceRecord(service({ maStrategy: { direction: 'BUY' } })).maStrategy, null);
  const store = fixtureStore({ storage: storage({ 'shelricktech-market-scanner-history-v1': [scan({ maStrategy: strategy })] }) });
  store.select('scanner:scan-1');
  const doc = staticPage(store), values = [...doc.querySelectorAll('.mi-details dt')].filter(e => e.textContent === 'EMA 20/50 strategy').map(e => e.nextElementSibling.textContent);
  assert.deepEqual(values, ['BUY (+1)', 'BUY (+1)']); store.dispose();
});

test('catalogue and canonical timeframe aliases are exact; no oil provider is inferred', () => {
  assert.deepEqual(M.MARKETS.map(m => m.display), ['EURUSD','GBPUSD','USDJPY','GBPJPY','AUDUSD','USDCAD','USDCHF','NZDUSD','XAUUSD','XAGUSD','US30','NAS100','US500','GER40','UK100','USOIL','UKOIL','BTCUSD','ETHUSD']);
  assert.deepEqual(Object.keys(M.TIMEFRAMES), ['M1','M5','M15','M30','H1','H2','H4','D1']);
  for (const [raw, want] of [['1m','M1'],['15m','M15'],['30M','M30'],['2h','H2'],['4H','H4'],['1D','D1']]) assert.equal(M.timeframe(raw), want);
  assert.equal(M.timeframe('H3'), null);
  assert.equal(M.marketDisplay('EUR/USD'), 'EURUSD'); assert.equal(M.marketDisplay('SPX500'), 'US500');
  assert.equal(M.marketValid('XYZ'), false);
  const oil = M.withFreshness(M.localRecord('scanner', scan({ symbol: 'USOIL' })), NOW);
  assert.equal(oil.marketValidation, 'VALID'); assert.equal(oil.providerValidation, 'INVALID'); assert.match(oil.quality.join(' '), /No price or candle provider/);
  assert.equal(M.selectRecord([oil], oil.key).ok, false);
});

test('durable signal fields and exact identity are preserved; invalid, stale and mismatched records are not repaired', () => {
  const r = M.withFreshness(M.serviceRecord(service()), NOW);
  assert.deepEqual([r.id, r.market, r.symbol, r.timeframe, r.at, r.dataAt, r.entry, r.sl, r.tp1, r.tp2, r.provider, r.indicator], [ID,'EURUSD','EUR/USD','M15',NOW-60_000,NOW-60_000,1.1,1.09,1.12,1.13,'fixture provider','rsi, ema20']);
  assert.equal(r.freshness, 'FRESH'); assert.equal(r.providerValidation, 'VALID'); assert.equal(r.indicatorValidation, 'VALID'); assert.equal(r.outcomeAt, null);
  assert.equal(M.serviceRecord(service({ signal_id: OTHER })), null); assert.equal(M.serviceRecord(service({ id: 'short' })), null);
  assert.equal(M.serviceRecord(service({ symbol: 'XYZ' })).marketValidation, 'INVALID');
  assert.equal(M.serviceRecord(service({ timeframe: 'H3' })).timeframeValidation, 'INVALID');
  assert.equal(M.sameOriginal(r, M.serviceRecord(service({ symbol: 'EURUSD' }))), true);
  for (const change of [{ id: OTHER, signal_id: OTHER }, { symbol: 'GBP/USD' }, { timeframe: 'H1' }, { generated_at: NOW - 120_000 }, { entry: 1.11 }, { stop_loss: 1.08 }, { tp1: 1.14 }, { tp2: 1.15 }]) assert.equal(M.sameOriginal(r, M.serviceRecord(service(change))), false, JSON.stringify(change));
  const old = M.withFreshness(M.serviceRecord(service({ candleCloseAt: NOW - 2_000_000 })), NOW);
  assert.equal(old.freshness, 'STALE'); assert.equal(M.selectRecord([old], old.key).ok, false); assert.match(M.selectRecord([old], old.key).reason, /Stale market data/); assert.equal(M.selectRecord([old], old.key).record.id, ID);
  assert.equal(M.freshnessOf({ at: NOW, dataAt: null, expiresAt: null, timeframe: 'M15', stale: null, status: 'ACTIVE' }, NOW).state, 'UNVERIFIED');
  assert.equal(M.freshnessOf({ at: NOW, dataAt: NOW, expiresAt: null, timeframe: 'M15', stale: false, status: 'ACTIVE' }, NOW).state, 'FRESH');
  assert.equal(M.freshnessOf({ at: NOW, dataAt: NOW, expiresAt: NOW - 1, timeframe: 'M15', stale: false, status: 'ACTIVE' }, NOW).state, 'STALE');
});

test('source projections retain scanner references, Sniper outcomes, multi-timeframe evidence and intelligence integrity', () => {
  const scanner = M.localRecord('scanner', scan());
  assert.deepEqual([scanner.sl, scanner.tp1, scanner.tp2, scanner.outcome, scanner.reachedReference, scanner.outcomeAt], [1.09,1.12,1.13,'REACHED','TP1',NOW-10_000]);
  assert.match(scanner.outcomeText, /not a fill/);
  const sniper = M.localRecord('sniper', perf());
  assert.deepEqual([sniper.id, sniper.tp1, sniper.outcome, sniper.outcomeR, sniper.outcomeAt, sniper.indicatorValidation], [perf().id,1.12,'REACHED',2,NOW-10_000,'UNVERIFIED']);
  assert.match(sniper.quality.join(' '), /Model: ema-rsi/);
  const ps = M.localRecord('proscalper', { id: 'p1', symbol: 'GBP/USD', tf: 'H1', at: NOW, candleT: (NOW-60_000)/1000, direction: 'SELL', levels: { entry: 1.2, invalidation: 1.21, t1: 1.18, t2: 1.17 }, factors: [{ id: 'rsi', value: 41 }, { id: 'empty', value: null }] });
  assert.deepEqual([ps.sl, ps.tp2, ps.dataAt, ps.indicator], [1.21,1.17,NOW-60_000,'rsi']);
  const alert = M.localRecord('alerts', { id: 'alert-1', instrument: 'XAU/USD', timeframe: 'MTF M1/M5/H1', frames: ['M1','M5','H1'], createdAt: NOW, direction: 'BUY', status: 'CONFIRMED', origin: 'browser', levels: { entry: 2400, stop: 2390, tp1: 2420 } });
  assert.deepEqual([alert.timeframe, alert.rawTimeframe, alert.timeframeValidation], ['', 'MTF M1/M5/H1', 'UNVERIFIED']);
  assert.equal(M.localRecord('alerts', { id: 'demo', instrument: 'EURUSD', origin: 'demo' }), null);
  assert.equal(M.localRecord('alerts', { id: 'system', instrument: 'System', origin: 'system' }), null);
  const brief = { at: NOW, hash: 'abcdef123', instrument: 'XAUUSD', symbol: 'XAU/USD', session: 'LONDON', dataSources: [{ kind: 'candles', tf: 'H1', label: 'x', at: NOW }], classification: 'BULLISH STRUCTURE', dir: 'UP', strength: 60, coverage: 80, sections: { technical: [], fundamental: [], final: [] }, engineVersion: '1', strategyEngineVersion: '1', strategyConfigVersion: '1' };
  const rec = M.recordOf(brief, 2400, NOW, 50), key = 'shelricktech-intel-history-v1';
  const data = M.collectWorkspace(storage({ [key]: [rec] }), [], NOW);
  assert.equal(data.analyses[0].direction, 'BUY'); assert.match(data.analyses[0].quality.join(' '), /80%/); assert.equal(data.rejected, 0);
  const changed = M.collectWorkspace(storage({ [key]: [{ ...rec, classification: 'STRONG BEARISH STRUCTURE' }] }), [], NOW);
  assert.equal(changed.analyses.length, 0); assert.equal(changed.rejected, 1);
});

test('collection isolates unreadable sources and links Sniper order attempts without claiming broker fills', () => {
  const data = M.collectWorkspace(storage({ 'sniperScan.perf.v1': [perf()], 'sniperScan.orders.v1': [{ key: perf().id, display: 'EURUSD', at: NOW, status: 'ACCEPTED', detail: 'sent to DEMO' }, { key: 'unlinked', display: 'GBPUSD', at: NOW, status: 'REJECTED', detail: '' }], 'shelricktech-market-scanner-history-v1': '{bad', 'shelricktech-sniper-alerts-v1': { alerts: [{ id: 'demo', instrument: 'EURUSD', origin: 'demo' }, { id: 'system', instrument: 'System', origin: 'system' }] } }), [], NOW);
  assert.deepEqual(data.unreadable, ['Market Scanner']); assert.equal(data.rejected, 0); assert.equal(data.analyses.length, 1); assert.equal(data.orders.length, 2);
  assert.equal(data.orders[0].analysisId, perf().id); assert.equal(data.orders[0].analysisKey, 'sniper:' + perf().id); assert.equal(data.orders[1].analysisId, null);
  assert.equal(data.history.find(h => h.kind === 'order' && h.id === perf().id).entry, 1.1);
  assert.equal(data.history.find(h => h.kind === 'order' && h.id === 'unlinked').entry, null);
  assert.match(data.history.find(h => h.kind === 'order' && h.id === 'unlinked').outcome, /not a fill/);
});

test('profit-target demonstration uses recorded directional R only and never infers missing history', () => {
  const buy = M.withFreshness(M.localRecord('scanner', scan({ status: 'ACTIVE' })), NOW);
  assert.equal(M.targetDemo(buy, '2', NOW).targetPrice, 1.12); assert.equal(M.targetDemo(buy, '2', NOW).state, 'UNKNOWN');
  const sell = M.withFreshness(M.localRecord('scanner', scan({ side: 'SELL', entry: 1.1, stopLoss: 1.11, tp1: 1.08 })), NOW);
  assert.equal(M.targetDemo(sell, '2', NOW).targetPrice, 1.08);
  for (const bad of ['', '0', '-1', '100.01', 'NaN', 'Infinity']) assert.equal(M.targetDemo(buy, bad, NOW).ok, false, bad);
  assert.equal(M.targetDemo({ ...buy, sl: buy.entry }, '2', NOW).ok, false);
  assert.equal(M.targetDemo({ ...buy, sl: 1.11 }, '2', NOW).ok, false);
  assert.equal(M.targetDemo({ ...buy, freshness: 'STALE' }, '2', NOW).ok, false);
  assert.equal(M.targetDemo({ ...buy, providerValidation: 'INVALID' }, '2', NOW).ok, false);
  assert.equal(M.targetDemo({ ...buy, at: NOW + 60_000 }, '2', NOW).ok, false);
  const reached = M.withFreshness(M.localRecord('scanner', scan()), NOW);
  assert.equal(M.targetDemo(reached, '1', NOW).state, 'REACHED'); assert.equal(M.targetDemo(reached, '3', NOW).state, 'UNKNOWN');
  const measured = M.withFreshness(M.localRecord('sniper', perf()), NOW);
  assert.deepEqual([M.targetDemo(measured, '2', NOW).state, M.targetDemo(measured, '3', NOW).state, M.targetDemo(measured, '3', NOW).progress], ['REACHED','NOT_REACHED',66.66666666666666]);
});

// Store: shared, read-only, race-safe and preserves originals on failed lookups.
test('store shares exact selection, normalizes filters, coalesces refreshes and audits without writes', async () => {
  let calls = 0; const audits = [];
  const store = fixtureStore({ storage: storage({ 'shelricktech-market-scanner-history-v1': [scan()] }), service: async () => { calls++; return []; }, audit: (event, detail) => audits.push([event, detail]) });
  let changes = 0; const off = store.subscribe(() => changes++);
  const a = store.refresh(), b = store.refresh(); assert.equal(a, b); await a; assert.equal(calls, 1); assert.equal(store.getSnapshot().service, 'ready');
  store.filter('EUR/USD', '15m'); assert.deepEqual([store.getSnapshot().market, store.getSnapshot().timeframe], ['EURUSD','M15']);
  store.select('scanner:scan-1'); assert.equal(store.getSnapshot().selected.id, 'scan-1'); assert.equal(store.getSnapshot().selectionError, null);
  assert.deepEqual(audits, [['selection', { source: 'scanner', id: 'scan-1' }]]); assert.ok(changes > 0);
  store.filter('GBPUSD', 'M15'); assert.equal(store.getSnapshot().selected, null); off(); store.dispose();
});

test('exact service lookup rejects mismatches, preserves originals on absence/failure and ignores superseded selections', async () => {
  let response = service({ entry: 1.11 }); const lookups = [];
  const store = fixtureStore({ service: async () => [service()], lookup: async id => { lookups.push(id); return response; } });
  await store.refresh(); store.select('service:' + ID); await settle();
  assert.deepEqual(lookups, [ID]); assert.equal(store.getSnapshot().lookup, 'mismatch'); assert.equal(store.getSnapshot().selected.entry, 1.1); assert.match(store.getSnapshot().selectionError, /did not match/);
  response = null; store.select('service:' + ID); await settle(); assert.equal(store.getSnapshot().lookup, 'absent'); assert.equal(store.getSnapshot().selected.id, ID);
  store.dispose();
  const pending = []; const second = fixtureStore({ service: async () => [service(), service({ id: OTHER, signal_id: OTHER, generated_at: NOW - 120_000 })], lookup: id => new Promise(resolve => { pending.push({ id, resolve }); }) });
  await second.refresh(); second.select('service:' + ID); second.select('service:' + OTHER); assert.deepEqual(pending.map(p => p.id), [ID,OTHER]); pending[0].resolve(service()); await settle();
  assert.equal(second.getSnapshot().selected.id, OTHER); assert.equal(second.getSnapshot().lookup, 'loading'); pending[1].resolve(service({ id: OTHER, signal_id: OTHER, generated_at: NOW - 120_000 })); await settle(); assert.equal(second.getSnapshot().lookup, 'ready'); second.clear(); second.dispose();
  const failed = fixtureStore({ service: async () => [service()], lookup: async () => { throw Error('private fixture'); } });
  await failed.refresh(); failed.select('service:' + ID); await settle(); assert.equal(failed.getSnapshot().lookup, 'failed'); assert.equal(failed.getSnapshot().selected.id, ID); failed.dispose();
});

test('store withdraws a current selection when the recorded data ages without deleting history', () => {
  let now = NOW; const store = fixtureStore({ now: () => now, storage: storage({ 'shelricktech-market-scanner-history-v1': [scan({ status: 'ACTIVE', expiresAt: NOW + 3_600_000 })] }) });
  store.select('scanner:scan-1'); assert.equal(store.getSnapshot().selectionError, null);
  now += 2_000_000; store.tick(); assert.equal(store.getSnapshot().selected.freshness, 'STALE'); assert.match(store.getSnapshot().selectionError, /Stale market data/); assert.equal(store.getSnapshot().history.length, 1); store.dispose();
});

// React: same store, no transactions, accessible controls and shell lifecycle.
test('two rendered workspaces share the exact selection and target while keeping controls read-only', () => {
  const store = fixtureStore({ storage: storage({ 'shelricktech-market-scanner-history-v1': [scan()] }) });
  const first = document.createElement('div'), second = document.createElement('div'); document.body.append(first, second);
  const a = M.createRoot(first), b = M.createRoot(second);
  M.flushSync(() => { a.render(M.React.createElement(M.Workspace, { store, prefix: 'mi-command', active: false })); b.render(M.React.createElement(M.Workspace, { store, prefix: 'mi-sniper', active: false })); });
  try {
    assert.equal(first.querySelector('[data-market-intelligence]').dataset.mode, 'ANALYSIS_ONLY');
    assert.match(first.textContent, /No financial account connection or transactions/);
    assert.equal(first.querySelectorAll('button').length, 3); assert.ok(first.querySelector('[data-goto="automation"]')); assert.equal(second.querySelector('[data-goto="automation"]'), null);
    M.flushSync(() => selectValue(first.querySelector('[aria-label="Existing analysis"]'), 'scanner:scan-1'));
    assert.equal(first.querySelector('[data-mi-field="id"]').textContent, 'scan-1'); assert.equal(second.querySelector('[data-mi-field="shared-id"]').textContent, 'scan-1');
    M.flushSync(() => inputValue(second.querySelector('[aria-label="Example target in R"]'), '2'));
    assert.equal(first.querySelector('[data-mi-field="target-price"]').textContent, '1.12'); assert.equal(second.querySelector('[data-mi-field="target-price"]').textContent, '1.12');
    assert.equal(first.querySelectorAll('button').length, 4, 'history link and clear selection only');
    assert.doesNotMatch(first.textContent, /Place order|Close position|Modify order|Breakeven/);
    assert.equal(document.querySelectorAll('#market-intelligence-workspace-style').length, 1);
    assert.match(document.querySelector('#market-intelligence-workspace-style').textContent, /scroll-margin-top:100px/);
  } finally { M.flushSync(() => { a.unmount(); b.unmount(); }); first.remove(); second.remove(); store.dispose(); }
});

test('Open in Sniper Entry targets the Overview tab button, not the shell root with the same dataset', async () => {
  const store = fixtureStore(), command = document.createElement('div'), shell = document.createElement('div');
  shell.id = 'sniperDashboard'; shell.dataset.seTab = 'scanner';
  shell.innerHTML = '<button type="button" role="tab" data-se-tab="overview">Overview</button><div data-mi-sniper="1"></div>';
  document.body.append(command, shell);
  let tabClicks = 0, rootClicks = 0, scrolled = 0;
  const tab = shell.querySelector('button'), host = shell.querySelector('[data-mi-sniper]');
  tab.addEventListener('click', () => tabClicks++); shell.addEventListener('click', e => { if (e.target === shell) rootClicks++; });
  host.scrollIntoView = () => scrolled++;
  const react = M.createRoot(command);
  M.flushSync(() => react.render(M.React.createElement(M.Workspace, { store, prefix: 'mi-command', active: false })));
  try {
    M.flushSync(() => command.querySelector('button[data-goto="automation"]').click()); await settle();
    assert.deepEqual([tabClicks, rootClicks, scrolled], [1, 0, 1]);
  } finally { M.flushSync(() => react.unmount()); command.remove(); shell.remove(); store.dispose(); }
});

test('empty, stale and unavailable states are explicit and never fabricated', () => {
  const empty = fixtureStore(); const doc = staticPage(empty);
  assert.match(doc.body.textContent, /No position or order history is recorded here yet/); assert.match(doc.body.textContent, /No analysis selected/); assert.equal(doc.querySelector('[data-mi-field="target-price"]').textContent, 'Not recorded'); empty.dispose();
  const store = fixtureStore({ storage: storage({ 'shelricktech-market-scanner-history-v1': [scan({ status: 'ACTIVE', generatedAt: NOW-2_000_000, expiresAt: NOW-1_000_000 })] }) });
  store.select('scanner:scan-1'); const stale = staticPage(store);
  assert.match(stale.querySelector('[role="alert"]').textContent, /Stale market data/); assert.match(stale.body.textContent, /Historical inspection only/); assert.equal(stale.querySelector('[data-mi-field="target-price"]').textContent, 'Not recorded'); store.dispose();
});

test('Sniper shell mounts once in Overview, activates only when shown there and disposes its React host', async () => {
  M.resetWorkspaceStore();
  const old = globalThis.fetch; const calls = []; globalThis.fetch = async path => { calls.push(path); return new Response(JSON.stringify({ signals: [] }), { status: 200, headers: { 'content-type': 'application/json' } }); };
  const historyCalls = () => calls.filter(path => path === '/api/sniper/signals/history?limit=100');
  const phaseCalls = () => calls.filter(path => path.startsWith('/api/sniper/intelligence/'));
  const host = document.createElement('div'); host.innerHTML = '<div role="tablist"><button role="tab" data-se-tab="overview">Overview</button><button role="tab" data-se-tab="scanner">Scanner</button></div><div data-se-panel="overview"><p id="original">Original overview</p></div><div data-se-panel="scanner"><p>Scanner</p></div>';
  document.body.append(host);
  const shell = M.mountSniperShell(host, { scanner: () => null, storage: null, setInterval: () => 1, clearInterval: () => {} });
  try {
    assert.equal(host.querySelectorAll('[data-mi-sniper]').length, 1); assert.equal(host.querySelector('[data-se-panel="overview"]').firstElementChild.dataset.miSniper, '1'); assert.ok(host.querySelector('#original')); assert.equal(host.querySelectorAll('[data-sniper-intelligence]').length, 1);
    await settle(); assert.equal(calls.length, 0, 'mounting a hidden shell does not request service data');
    shell.show(); await settle(); assert.equal(historyCalls().length, 1); assert.equal(historyCalls()[0], '/api/sniper/signals/history?limit=100'); assert.deepEqual(phaseCalls().sort(), ['/api/sniper/intelligence/decisions?limit=20','/api/sniper/intelligence/monitor','/api/sniper/intelligence/status']);
    shell.activate('scanner'); assert.equal(host.querySelector('[data-se-panel="overview"]').hidden, true); assert.equal(host.querySelector('[data-mi-sniper]').textContent.includes('Market Intelligence workspace'), true);
    shell.activate('overview'); await settle(); assert.equal(historyCalls().length, 2); assert.equal(phaseCalls().length, 6); shell.hide(); await settle(); assert.equal(historyCalls().length, 2); assert.equal(phaseCalls().length, 6);
  } finally { shell.dispose(); host.remove(); M.resetWorkspaceStore(); globalThis.fetch = old; }
  assert.equal(host.querySelector('[data-mi-sniper]'), null); assert.equal(host.querySelector('[data-sniper-intelligence]'), null); assert.ok(host.querySelector('#original'));
});
