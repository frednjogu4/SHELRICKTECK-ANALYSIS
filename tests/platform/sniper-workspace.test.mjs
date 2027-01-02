/*
 * Sniper Entry workspace redesign (owner request 23 Nov 2026: "redesign Sniper Entry dashboard" → whole page,
 * tabbed workspace, SHELRICKTECH palette).
 *
 *   W1 status strip: real values only, unknowns say what is missing (pure kpiView / badgeView)
 *   W2 tabs on the real index.html markup: one panel set per tab, ARIA state, keyboard, persistence
 *   W3 a section jump to a card on another tab opens that tab
 *   W4 tab switches never redraw a module: the scanner's drop-down node, its value and a running scan survive
 *   W5 the strip follows a real scan (scanner summary)
 *   W6 static wiring: every existing card is still on the page, once; the per-tab CSS exists; no order path in the shell
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = f => readFileSync(join(root, f), 'utf8');
const html = read('index.html');
const vStart = html.indexOf('<section class="view" id="view-automation"');
const view = html.slice(vStart, html.indexOf('<!-- ======= SETTINGS ======= -->', vStart));

const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url: 'http://127.0.0.1:8788/app' });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'HTMLSelectElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
const dir = mkdtempSync(join(tmpdir(), 'sniper-ws-test-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, [
  `export * from ${JSON.stringify(join(root, 'src/sniperdesk/shell.ts'))};`,
  `export { mountSniperScanner } from ${JSON.stringify(join(root, 'src/sniperdesk/scanner.ts'))};`,
  `export { buildAnalysis, SA_TIMEFRAMES } from ${JSON.stringify(join(root, 'src/signalanalyzermodel.js'))};`,
  `export { analyzeTimeframe } from ${JSON.stringify(join(root, 'server/lib/analyzer.js'))};`
].join('\n'));
const out = join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, logLevel: 'silent', nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const NOW = Date.UTC(2026, 10, 23, 10, 7, 0);
const settle = async (n = 20) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 0)); };
const click = el => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const change = el => el.dispatchEvent(new window.Event('change', { bubbles: true }));
function memStorage() { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), clear: () => m.clear(), key: i => [...m.keys()][i] ?? null, get length() { return m.size; } }; }
const SUM = (over = {}) => ({ running: false, paused: false, tf: 'M15', selected: 5, total: 0, done: 0, failed: 0, buy: 0, sell: 0, wait: 0, validated: 0, picked: 0, queued: 0, finishedAt: null,
  environment: 'demo', equity: 10000, currency: 'USD', positions: 1, positionCap: 3, loss: { level: 'OK', dailyPct: 0.12, weeklyPct: 0.4, detail: 'Daily 0.12% of 1% · weekly 0.40% of 3%.' },
  dailyLimitPct: 1, weeklyLimitPct: 3, ordersToday: 2, ...over });

/** The real Sniper Entry markup from index.html, mounted in a fresh document. */
function page(storage = memStorage()) {
  document.body.innerHTML = view;
  const el = document.getElementById('sniperDashboard');
  return { el, storage, q: s => el.querySelector(s), tab: t => el.querySelector('#seTab-' + t), panel: id => el.querySelector('#' + id) };
}
const visiblePanels = el => [...el.querySelectorAll('[data-se-panel]')].filter(p => !p.hidden).map(p => p.id);

/* ------------------------------------------------------------------ W1 */
test('W1 status strip: real values; unknowns are said, never guessed', () => {
  const off = M.kpiView(null);
  assert.deepEqual(Object.keys(off), ['account', 'positions', 'loss', 'scanner', 'signals', 'orders']);
  assert.ok(Object.values(off).every(c => c.value === '—' && c.tone === 'muted'));
  const k = M.kpiView(SUM());
  assert.deepEqual([k.account.value, k.account.sub, k.account.tone], ['DEMO', 'Equity 10,000.00 USD', 'good']);
  assert.deepEqual([k.positions.value, k.positions.tone], ['1 / 3', 'muted']);
  assert.deepEqual([k.loss.value, k.loss.sub, k.loss.tone], ['0.12% / 1%', 'Weekly 0.40% / 3%', 'good']);
  assert.deepEqual([k.scanner.value, k.scanner.sub], ['Idle', '5 markets selected · M15']);
  assert.deepEqual([k.signals.value, k.signals.sub], ['—', 'No scan results yet']);
  assert.deepEqual([k.orders.value, k.orders.sub], ['0 selected', '0 in review · 2 sent today (DEMO)']);
  const real = M.kpiView(SUM({ environment: 'real' }));
  assert.equal(real.account.tone, 'bad');
  assert.match(real.account.sub, /scanner orders are DEMO only/);
  const none = M.kpiView(SUM({ environment: null, equity: null, positions: null, loss: { level: 'UNKNOWN', dailyPct: null, weeklyPct: null, detail: 'Account equity is not available yet (connect the PC bridge to a verified DEMO account).' } }));
  assert.equal(none.account.value, 'Not connected');
  assert.equal(none.positions.sub, 'Open positions not loaded yet');
  assert.equal(none.loss.value, '—');
  assert.match(none.loss.sub, /^Account equity is not available yet/);
  const blocked = M.kpiView(SUM({ loss: { level: 'BLOCKED', dailyPct: 1.05, weeklyPct: 1.05, detail: 'x' }, positions: 3 }));
  assert.deepEqual([blocked.loss.tone, blocked.loss.sub], ['bad', 'Weekly 1.05% / 3% · approvals blocked']);
  assert.deepEqual([blocked.positions.sub, blocked.positions.tone], ['Position limit reached', 'warn']);
  const run = M.kpiView(SUM({ running: true, total: 5, done: 2 }));
  assert.deepEqual([run.scanner.value, run.scanner.tone], ['Scanning 2/5', 'gold']);
  assert.equal(M.kpiView(SUM({ running: true, paused: true, total: 5, done: 2 })).scanner.value, 'Paused 2/5');
  const done = M.kpiView(SUM({ total: 5, done: 4, failed: 1, finishedAt: NOW, buy: 2, sell: 1, wait: 1, validated: 3 }));
  assert.deepEqual([done.scanner.value, done.scanner.sub, done.scanner.tone], ['Completed', '4/5 · M15 · 10:07 UTC · 1 failed', 'warn']);
  assert.deepEqual([done.signals.value, done.signals.sub, done.signals.tone], ['2 BUY · 1 SELL', '1 WAIT · 3 validated', 'good']);
  assert.deepEqual(M.badgeView(null, 'good'), { overview: '', scanner: '', orders: '', desk: '', performance: '', system: '' });
  const b = M.badgeView(SUM({ validated: 3, picked: 2 }), 'bad');
  assert.deepEqual([b.scanner, b.orders, b.system], ['3', '2', '!']);
  assert.equal(M.badgeView(SUM({ running: true, total: 5, done: 1 }), null).scanner, '1/5');
  assert.equal(M.badgeView(SUM({ picked: 2, queued: 1 }), null).orders, '1', 'orders in review take precedence');
});

/* ------------------------------------------------------------------ W2 */
test('W2 tabs: one panel set per tab, ARIA state, arrow keys, the last tab is remembered', () => {
  const p = page();
  const sh = M.mountSniperShell(p.el, { scanner: () => ({ summary: () => SUM() }), storage: p.storage, setInterval: () => 0, clearInterval: () => {} });
  try {
    assert.equal(p.el.dataset.seTab, 'overview');
    assert.deepEqual(visiblePanels(p.el), ['sePanel-overview']);
    assert.equal(p.tab('overview').getAttribute('aria-selected'), 'true');
    assert.equal(p.tab('scanner').tabIndex, -1);
    const expect = { overview: ['sePanel-overview'], scanner: ['sePanel-scan'], orders: ['sePanel-orders', 'sePanel-scan'], desk: ['sePanel-desk'], performance: ['sePanel-scan', 'sePanel-performance'], system: ['sePanel-system'] };
    for (const [t, panels] of Object.entries(expect)) {
      click(p.tab(t));
      assert.equal(p.el.dataset.seTab, t);
      assert.deepEqual(visiblePanels(p.el), panels, t);
      assert.equal(p.tab(t).getAttribute('aria-selected'), 'true');
      assert.equal([...p.el.querySelectorAll('[role=tab][aria-selected=true]')].length, 1);
      assert.equal(p.q('[data-se="intro"]').textContent, M.SHELL_INTRO[t]);
    }
    assert.equal(p.storage.getItem(M.SHELL_TAB_KEY), 'system');
    // Keyboard: ArrowRight wraps, ArrowLeft, Home, End; focus follows.
    p.tab('system').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    assert.equal(sh.tab(), 'overview');
    assert.equal(document.activeElement, p.tab('overview'));
    p.tab('overview').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    assert.equal(sh.tab(), 'system');
    p.tab('system').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    assert.equal(sh.tab(), 'overview');
    p.tab('overview').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    assert.equal(sh.tab(), 'system');
    // The strip and header pill show the summary.
    sh.paint();
    assert.equal(p.q('[data-se-kpi="account"] [data-se-v]').textContent, 'DEMO');
    assert.equal(p.q('[data-se-kpi="account"]').dataset.tone, 'good');
    assert.equal(p.q('[data-se-kpi="loss"] [data-se-v]').textContent, '0.12% / 1%');
    assert.equal(p.q('[data-se="mode"]').textContent, 'DEMO');
    // Dashboard's own system status drives the System badge.
    p.q('[data-sd="systemStatus"]').dataset.tone = 'bad'; sh.paint();
    assert.equal(p.tab('system').querySelector('[data-se-badge]').hidden, false);
  } finally { sh.dispose(); }
  assert.deepEqual(visiblePanels(p.el).length, 6, 'disposed: every section visible again (no hidden dead ends)');
  // "Refresh": a new mount opens the remembered tab; an unknown saved value falls back to Overview.
  const again = page(p.storage);
  const sh2 = M.mountSniperShell(again.el, { scanner: () => null, storage: p.storage, setInterval: () => 0, clearInterval: () => {} });
  try {
    assert.equal(sh2.tab(), 'system');
    assert.equal(again.q('[data-se-kpi="account"] [data-se-v]').textContent, '—', 'no scanner yet: nothing invented');
  } finally { sh2.dispose(); }
  p.storage.setItem(M.SHELL_TAB_KEY, '<script>');
  const third = page(p.storage);
  const sh3 = M.mountSniperShell(third.el, { scanner: () => null, storage: p.storage, setInterval: () => 0, clearInterval: () => {} });
  try { assert.equal(sh3.tab(), 'overview'); } finally { sh3.dispose(); }
});

/* ------------------------------------------------------------------ W3 */
test('W3 a jump to a card on another tab opens that tab first', () => {
  const p = page();
  const sh = M.mountSniperShell(p.el, { scanner: () => null, storage: p.storage, setInterval: () => 0, clearInterval: () => {} });
  try {
    click(p.q('[data-sd-jump="sdHistory"]'));
    assert.equal(sh.tab(), 'performance');
    assert.equal(p.panel('sePanel-performance').hidden, false);
    sh.activate('overview');
    click(p.q('[data-sd-jump="sdHealth"]'));
    assert.equal(sh.tab(), 'system');
    sh.activate('overview');
    click(p.q('[data-sd-jump="sdMarket"]'));
    assert.equal(sh.tab(), 'overview', 'a card on the current tab never switches tab');
  } finally { sh.dispose(); }
});

/* ------------------------------------------------------------------ W4 / W5: real scanner underneath */
function series(tf, n = 300, { drift = 0.25, amp = 1.5, period = 4, end = 2640, scale = 4 } = {}) {
  const g = M.SA_TIMEFRAMES[tf], last = Math.floor(NOW / 1000 / g) * g, out = [];
  const d = drift * scale, A = amp * scale, off = end - (d * n + A * Math.sin(n / period));
  const lvl = i => off + d * i + A * Math.sin(i / period);
  for (let i = 0; i <= n; i++) { const o = lvl(i - 1), c = lvl(i), r = Math.abs(c - o) * 0.3 + 0.08 * scale; out.push({ time: last - (n - i) * g, open: o, high: Math.max(o, c) + r, low: Math.min(o, c) - r, close: c }); }
  return out;
}
function fakeStore() {
  const listeners = new Set();
  return {
    getSnapshot: () => ({ visible: false, flow: null, account: { environment: 'demo', equity: 10000, balance: 10000, margin: 0, freeMargin: 10000, dailyRealized: -20, floating: -10, currency: 'USD' },
      connection: { capability: { maxDailyLossPct: 3, maxRiskPct: 1, demoMaxOpenPositions: 5 } }, positions: { items: [], state: 'ready' }, pending: { items: [], state: 'ready' }, deals: { items: [], state: 'ready' },
      rows: [] }),
    subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn); }, start: () => {}, stop: () => {},
    stageSignal: async () => null, confirm: async () => {}, closeFlow: () => {}, setLiveAck: () => {}
  };
}

test('W4 + W5 switching tabs never redraws the scanner: same drop-down node and value, the scan keeps running; the strip follows it', async () => {
  const p = page();
  const gate = { open: null };
  const hold = new Promise(r => { gate.open = r; });
  const scanner = M.mountSniperScanner(p.q('#sniperScanRoot'), {
    analyze: async (sym, tf) => { await hold; return M.buildAnalysis({ symbol: sym, timeframe: tf, history: { candles: series(tf), source: 'fixture' }, analyze: M.analyzeTimeframe, nowMs: NOW }); },
    manual: fakeStore(), localApp: () => true, hosted: () => false, audit: () => {}, storage: p.storage, now: () => NOW
  });
  scanner.show();
  const sh = M.mountSniperShell(p.el, { scanner: () => scanner, storage: p.storage, setInterval: () => 0, clearInterval: () => {} });
  try {
    sh.activate('scanner');
    const sel = p.q('[data-ssc="tf"]');
    assert.ok(sel, 'the scanner timeframe drop-down is on the Scanner tab');
    sel.value = 'M5'; change(sel); await settle(2);
    const node = p.q('[data-ssc="tf"]');
    node.focus();
    click(p.q('[data-ssc-act="start"]')); await settle(4);
    sh.paint();
    assert.match(p.q('[data-se-kpi="scanner"] [data-se-v]').textContent, /^Scanning 0\/19$/, 'the full required market universe is scanned by default');
    assert.equal(p.tab('scanner').querySelector('[data-se-badge]').textContent, '0/19');
    for (const t of ['orders', 'desk', 'performance', 'system', 'overview', 'scanner']) { click(p.tab(t)); await settle(1); }
    assert.equal(p.q('[data-ssc="tf"]'), node, 'the same <select> node: a tab switch never re-renders the scanner');
    assert.equal(node.value, 'M5');
    assert.equal(scanner.state().running, true, 'the scan kept running through every tab switch');
    gate.open(); await settle(120);
    sh.paint();
    assert.equal(scanner.state().running, false);
    assert.equal(p.q('[data-se-kpi="scanner"] [data-se-v]').textContent, 'Completed');
    assert.match(p.q('[data-se-kpi="scanner"] [data-se-s]').textContent, /^19\/19 · M5 · 10:07 UTC$/);
    assert.match(p.q('[data-se-kpi="signals"] [data-se-v]').textContent, /^\d+ BUY · \d+ SELL$/);
    assert.equal(p.q('[data-se-kpi="loss"] [data-se-v]').textContent, '0.30% / 1%', 'realised + open (−20 − 10) of 10 000');
    assert.equal(p.q('[data-se-kpi="positions"] [data-se-v]').textContent, '0 / 3');
    // Orders tab shows the scanner's order sections (CSS); the sections exist under the same root.
    for (const k of ['F', 'G', 'H', 'P']) assert.ok(p.q('[data-ssc-sec="' + k + '"]'), k);
  } finally { sh.dispose(); scanner.dispose(); }
});

/* ------------------------------------------------------------------ W6 */
test('W6 static: every card once, tab order, per-tab CSS, palette, wiring; the shell has no order or HTML path', () => {
  for (const id of ['sdMatrix', 'sdMarket', 'sdSignal', 'sdAccount', 'sdHealth', 'sdHistory', 'sniperScanRoot', 'sniperDeskRoot', 'sniperStrengthMatrixRoot', 'sniperStopAllBtn', 'sdTitle'])
    assert.equal((html.match(new RegExp('id="' + id + '"', 'g')) || []).length, 1, id);
  for (const id of ['sdMatrix', 'sdMarket', 'sdSignal', 'sdAccount', 'sdHealth', 'sdHistory', 'sniperScanRoot', 'sniperDeskRoot']) assert.ok(view.includes('id="' + id + '"'), id + ' on Sniper Entry');
  const tabs = [...view.matchAll(/role="tab" id="seTab-(\w+)"[^>]*>([^<]+)</g)].map(m => m[1] + ':' + m[2]);
  assert.deepEqual(tabs, ['overview:Overview', 'scanner:Scanner', 'orders:Orders &amp; risk', 'desk:Sniper desk', 'performance:Performance', 'system:System']);
  assert.ok(view.indexOf('id="sePanel-overview"') < view.indexOf('id="sdMatrix"') && view.indexOf('id="sdMatrix"') < view.indexOf('id="sdMarket"'));
  assert.ok(!/data-se-panel="[^"]*"[^>]*\shidden/.test(view), 'no panel is hidden in the markup: without the shell everything stays reachable');
  assert.doesNotMatch(view, /READ-ONLY/, 'the page orders DEMO trades now; the old READ-ONLY badge is replaced by the account pill');
  for (const k of ['scanner', 'orders', 'performance']) assert.ok(html.includes('.se[data-se-tab=' + k + '] #sniperScanRoot'), k + ' CSS');
  assert.match(html, /\.se #sniperScanRoot \.ssc-grid\{display:contents\}/);
  assert.match(html, /\.se-panel\[hidden\]\{display:none\}/);
  const wsCss = html.slice(html.indexOf('/* ===== Sniper Entry workspace'), html.indexOf('@media (max-width:560px){.se{'));
  assert.ok(wsCss.length > 1000);
  assert.doesNotMatch(wsCss, /:is\(|:where\(|:has\(/, 'plain selector lists only: jsdom-based checks of other pages compute styles through this sheet');
  for (const c of ['#0A0E16', '#10151F', '#141A26', '#1A2130', '#E0B45C', '#2ECC8F', '#F0616D']) assert.ok(html.includes(c), c);
  const main = read('src/main.js');
  assert.match(main, /import \{mountSniperShell\} from '\.\/sniperdesk\/shell\.ts';/);
  // The controller owns the shell (mountSniperDashboard mounts, shows, hides and disposes it); main.js only injects it.
  assert.match(main, /const command=ensureSniperCommand\(\);[\s\S]{0,120}if\(command\)\{ command\.start\(\); return; \}/);
  assert.doesNotMatch(main, /ensureSniperScanner\(\)\?\.show\(\)/, 'automation must not fall back to the legacy broker scanner');
  assert.doesNotMatch(main, /ensureSniperDesk\(\)\?\.show\(\)/, 'automation must not fall back to the legacy broker desk');
  assert.match(main, /mountShell: mountSniperShell,/);
  assert.doesNotMatch(main, /ensureSniperShell/);
  assert.match(main, /scanner:\(\)=>sniperScanner,/);
  const shell = read('src/sniperdesk/shell.ts');
  assert.doesNotMatch(shell, /innerHTML|insertAdjacentHTML|outerHTML|eval\(|new Function|fetch\(|stageSignal|confirm\(|placeOrder/);
});
