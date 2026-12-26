/*
 * The paper centre module (src/manualcentre — retained but no longer mounted in the
 * Manual Trading Centre view, which is now the MT5 broker workstation by default) and
 * the Settings & Automation Centre (src/settingscentre), mounted under jsdom and bundled with
 * esbuild as Vite does. Checks: the Manual Centre keeps its chart workspace
 * apart from the Chart Desk (namespaced storage), opens on the configured
 * defaults, refuses timeframes outside D1–M1, toggles overlays; the screens
 * label everything PAPER, show N/A instead of invented numbers, carry no
 * execution control and no order wording; every Settings section opens,
 * toggles persist through the central settings service with an audit entry,
 * the emergency stop needs a second click and halts automation; and the
 * static wiring in index.html / main.js.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
const dom = new JSDOM('<!doctype html><html><head></head><body><section id="view-trade" class="view active"><div class="view-head">head</div><div id="paperCentreRoot"></div><div id="tradeLegacy">classic</div></section><section id="view-settings"><div id="settingsCentreRoot"></div></section></body></html>', { url: 'http://127.0.0.1:8788/app', pretendToBeVisual: true });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLCanvasElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
dom.window.HTMLCanvasElement.prototype.getContext = () => null;
globalThis.IS_REACT_ACT_ENVIRONMENT = false;

const dir = mkdtempSync(join(tmpdir(), 'paper-centres-'));
const entry = join(dir, 'entry.ts');
const at = (p) => JSON.stringify(join(root, 'src', p));
writeFileSync(entry, [
  `export { createPaperHub } from ${at('paper/hub.ts')};`,
  `export { tfSettings } from ${at('paper/signals.ts')};`,
  `export { defaultConfig, SETTINGS_KEY } from ${at('paper/config.ts')};`,
  `export { McStore, namespacedStorage, MC_STORAGE_PREFIX, MC_OVERLAYS } from ${at('manualcentre/store.ts')};`,
  `export { mountPaperCentre } from ${at('manualcentre/mount.tsx')};`,
  `export { mountSettingsCentre } from ${at('settingscentre/mount.tsx')};`,
  `export { SC_SECTIONS } from ${at('settingscentre/store.ts')};`,
  `export { STORAGE_KEYS } from ${at('chartdesk/types.ts')};`,
  `export { INSTRUMENTS } from ${JSON.stringify(join(root, 'server/lib/symbols.js'))};`
].join('\n'));
const out = join(dir, 'm.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => { rmSync(dir, { recursive: true, force: true }); dom.window.close(); });

const NOW = Math.floor(Date.UTC(2026, 10, 24, 10, 7, 30) / 1000); /* Tuesday, London session */
const settle = (ms = 25) => new Promise(r => setTimeout(r, ms));
function rows(g, n, base = 2640) {
  const outRows = []; let p = base;
  const t0 = Math.floor(NOW / g) * g - (n - 1) * g;
  for (let i = 0; i < n; i++) { const o = p, c = +(o * (1 + Math.sin(i / 5) * 0.001)).toFixed(5); outRows.push({ time: t0 + i * g, open: o, high: +(Math.max(o, c) * 1.001).toFixed(5), low: +(Math.min(o, c) * 0.999).toFixed(5), close: c }); p = c; }
  return outRows;
}
function memStorage() { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: k => { m.delete(k); }, key: i => [...m.keys()][i] ?? null, get length() { return m.size; }, _m: m }; }

function env({ storage = memStorage(), quote = () => ({ price: null, at: 0 }) } = {}) {
  const notes = [], navs = [];
  const timers = new Set();
  const base = {
    catalogue: M.INSTRUMENTS,
    app: (sym, g, count) => Promise.resolve({ source: 'deriv-public', candles: rows(g, Math.min(count, 300)) }),
    mt5: () => Promise.reject(new Error('not connected')),
    mt5Ready: () => false,
    quote, feed: () => ({ status: 'idle', lastTickAt: 0 }),
    storage, visible: () => true, now: () => NOW * 1000,
    setInterval: () => 1, clearInterval: () => {},
    setTimeout: (fn, ms) => { const id = setTimeout(fn, Math.min(ms, 5)); timers.add(id); return id; },
    clearTimeout: id => clearTimeout(id)
  };
  const hub = M.createPaperHub({ ...base, notify: n => notes.push(n) });
  const nav = Object.assign((target, symbol) => navs.push([target, symbol]), { settings: () => navs.push(['settings']) });
  const deskDeps = { ...base, hub, watchlist: () => null, alerts: () => null, calendar: () => ({ entries: null, source: 'test', error: '' }), nav };
  return { storage, hub, notes, navs, nav, deskDeps, dispose: () => { hub.dispose(); for (const t of timers) clearTimeout(t); } };
}
const click = (el) => el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
const byText = (rootEl, sel, re) => [...rootEl.querySelectorAll(sel)].find(e => re.test(e.textContent));
const FORBIDDEN_LABEL = /\b(buy|sell|place|execute|submit|order|modify)\b|close position/i;

/* ---------------------------------------------------------------- store */
test('McStore: chart workspace stored under mtc-paper: (the Chart Desk layout is untouched), configured defaults on first visit', async () => {
  const e = env();
  const store = new M.McStore(e.deskDeps);
  try {
    store.start(); store.setTf('H1'); await settle(40);
    const keys = [...e.storage._m.keys()];
    assert.ok(keys.some(k => k === M.MC_STORAGE_PREFIX + M.STORAGE_KEYS.doc), keys.join(','));
    assert.ok(!keys.includes(M.STORAGE_KEYS.doc), 'the Chart Desk workspace key is never written by the Manual Centre');
    const s = store.getSnapshot();
    assert.equal(s.symbol, M.defaultConfig().general.defaultInstrument);
    assert.equal(s.tf, 'H1');
  } finally { store.dispose(); e.dispose(); }
  /* the namespaced storage forwards only its own prefix */
  const base = memStorage(); base.setItem(M.STORAGE_KEYS.doc, 'desk');
  const ns = M.namespacedStorage(base, 'p:');
  assert.equal(ns.getItem(M.STORAGE_KEYS.doc), null, 'the Chart Desk layout is not read as the Manual Centre layout');
  ns.setItem(M.STORAGE_KEYS.doc, 'manual');
  assert.equal(base.getItem('p:' + M.STORAGE_KEYS.doc), 'manual'); assert.equal(base.getItem(M.STORAGE_KEYS.doc), 'desk');
  ns.setItem('shelricktech-paper-ledger-v1', 'x'); assert.equal(base.getItem('shelricktech-paper-ledger-v1'), 'x', 'the shared paper keys are not namespaced');
});

test('McStore: a second visit keeps the saved instrument; timeframes outside D1–M1 are refused; overlays toggle on and off', async () => {
  const storage = memStorage();
  let e = env({ storage });
  let store = new M.McStore(e.deskDeps);
  store.select('EURUSD'); store.setTf('M5'); await settle(30);
  store.dispose(); e.dispose();
  e = env({ storage });
  store = new M.McStore(e.deskDeps);
  try {
    assert.equal(store.getSnapshot().symbol, 'EURUSD', 'not reset to the default instrument');
    assert.equal(store.getSnapshot().tf, 'M5');
    store.setTf('W1'); store.setTf('H2');
    assert.equal(store.getSnapshot().tf, 'M5', 'W1 / H2 are not Manual Centre timeframes');
    const ov = M.MC_OVERLAYS[0];
    const was = store.overlayOn(ov.id);
    store.toggleOverlay(ov.id); assert.equal(store.overlayOn(ov.id), !was);
    store.toggleOverlay(ov.id); assert.equal(store.overlayOn(ov.id), was);
  } finally { store.dispose(); e.dispose(); }
});

test('tfSettings: a timeframe without its own settings falls back to enabled + the scanner minimum confidence', () => {
  const cfg = M.defaultConfig();
  assert.deepEqual(M.tfSettings(cfg, 'H3'), { enabled: true, minConfidence: cfg.scanner.minConfidence });
  const own = Object.keys(cfg.timeframes)[0];
  assert.deepEqual(M.tfSettings(cfg, own), cfg.timeframes[own]);
});

/* ---------------------------------------------------------------- Manual Trading Centre */
test('Manual Trading Centre renders the paper workstation: header, PAPER mode, six record-based cards, no execution control', async () => {
  const e = env();
  const host = document.getElementById('paperCentreRoot');
  const pc = M.mountPaperCentre(host, e.deskDeps);
  try {
    pc.start(); await settle(60);
    const text = host.textContent;
    assert.match(text, /MANUAL TRADING CENTRE/);
    assert.match(text, /PAPER TRADING MODE/);
    assert.equal(document.getElementById('tradeLegacy').hidden, true);
    assert.ok(document.getElementById('view-trade').classList.contains('mp-host'));
    const cards = [...host.querySelectorAll('.mp-sum')].map(c => c.querySelector('small').textContent);
    for (const k of ['Virtual balance', 'Available funds', 'Open positions', 'Unrealised P/L', 'Realised P/L', 'Historical results']) assert.ok(cards.some(c => c.startsWith(k)), k);
    assert.match(host.querySelector('.mp-sum b').textContent, /10,000/, 'virtual balance from the ledger start, not hardcoded elsewhere');
    /* no verified quote in this test: nothing is invented */
    assert.doesNotMatch(text, /\bLIVE\b(?! quote)/, 'nothing claims LIVE without a verified quote');
    for (const b of host.querySelectorAll('button')) assert.doesNotMatch(b.textContent, FORBIDDEN_LABEL, 'button: ' + b.textContent);
    assert.equal(host.querySelectorAll('[data-mtc-exec]').length, 0);
    for (const t of ['D1', 'H4', 'H3', 'H1', 'M15', 'M5', 'M1']) assert.ok(byText(host, '.mp-tfs button', new RegExp('^' + t + '$', 'i')), 'TF ' + t);
    /* settings button routes to the Settings & Automation Centre */
    click(byText(host, '.mp-head button', /^Settings$/));
    assert.deepEqual(e.navs.at(-1), ['settings']);
    /* tabs switch */
    click(byText(host, '.mp-tabs button', /Audit trail/)); await settle();
    assert.equal(pc.store.getSnapshot().tab, 'audit');
  } finally {
    pc.dispose(); e.dispose();
  }
  assert.equal(document.getElementById('tradeLegacy').hidden, false, 'dispose restores the classic page');
  assert.ok(!document.getElementById('view-trade').classList.contains('mp-host'));
});

test('Manual Trading Centre: a scenario is a paper record from a verified quote, and is refused without one', async () => {
  let price = null;
  const e = env({ quote: () => ({ price, at: price === null ? 0 : NOW * 1000 }) });
  const pc = M.mountPaperCentre(document.getElementById('paperCentreRoot'), e.deskDeps);
  try {
    const base = { symbol: 'XAUUSD', timeframe: 'M15', dir: 'BUY', entryMode: 'MARKET', entry: 2000, stop: 1990, target: 2020, lots: 0.01, description: 'Test', evidence: 'Synthetic', expiryHours: 24 };
    assert.equal(pc.store.createScenario(base), false, 'no verified quote: refused');
    assert.equal(e.hub.ledger.getSnapshot().positions.length, 0);
    price = 2000;
    assert.equal(pc.store.createScenario(base), true);
    const p = e.hub.ledger.getSnapshot().positions[0];
    assert.equal(p.symbol, 'XAUUSD'); assert.equal(p.status, 'OPEN'); assert.equal(p.origin, 'MANUAL');
  } finally { pc.dispose(); e.dispose(); }
});

/* ---------------------------------------------------------------- Settings & Automation Centre */
test('Settings & Automation Centre: all 16 sections open, no order wording, status shows real states', async () => {
  const e = env();
  const host = document.getElementById('settingsCentreRoot');
  const sc = M.mountSettingsCentre(host, { hub: e.hub, now: () => NOW * 1000, setTimeout: (f, ms) => setTimeout(f, Math.min(ms, 5)), setInterval: () => 1, clearInterval: () => {}, nav: { manual: s => e.navs.push(['manual', s]), security: () => e.navs.push(['security']), connections: () => e.navs.push(['connections']) } });
  try {
    sc.start(); await settle();
    assert.match(host.textContent, /SETTINGS & AUTOMATION CENTRE/);
    assert.match(host.textContent, /PAPER TRADING MODE/);
    const navBtns = [...host.querySelectorAll('.sc-nav button')];
    assert.equal(navBtns.length, 16);
    assert.equal(M.SC_SECTIONS.length, 16);
    for (const [id, label] of M.SC_SECTIONS) {
      click(byText(host, '.sc-nav button', new RegExp('^' + label.replace(/[/]/g, '\\/'))));
      await settle(5);
      assert.equal(sc.store.getSnapshot().section, id, label);
      assert.ok(host.querySelector('.sc-content').textContent.length > 20, 'section has content: ' + label);
      for (const b of host.querySelectorAll('button')) assert.doesNotMatch(b.textContent, FORBIDDEN_LABEL, label + ' button: ' + b.textContent);
      assert.equal(host.querySelectorAll('[data-mtc-exec]').length, 0);
    }
    /* MEGA PRO phase 2: one read-only view of the bridge risk policy (no inputs, no network). */
    sc.open('riskLimits'); await settle(5);
    const risk = host.querySelector('[data-risk-policy]');
    assert.ok(risk, 'risk policy table present');
    const val = id => risk.querySelector(`[data-limit="${id}"] b`)?.textContent;
    assert.equal(val('risk_per_trade'), '0.25%');
    assert.equal(val('daily_loss'), '1%');
    assert.equal(val('positions'), '1');
    assert.equal(val('consecutive_losses'), '3');
    assert.equal(val('net_rr'), '1 : 2');
    assert.equal(val('news'), 'Fail-closed');
    assert.equal(host.querySelectorAll('.sc-content input, .sc-content select').length, 0, 'the policy view is read-only');
    /* scanner idle and feed idle: nothing claims connected or live */
    assert.doesNotMatch(host.querySelector('.sc-head').textContent, /\bCONNECTED\b/);
  } finally { sc.dispose(); e.dispose(); }
});

test('Settings & Automation Centre: a toggle persists through the central settings service with an audit entry', async () => {
  const e = env();
  const host = document.getElementById('settingsCentreRoot');
  const sc = M.mountSettingsCentre(host, { hub: e.hub, now: () => NOW * 1000, setTimeout: (f, ms) => setTimeout(f, Math.min(ms, 5)), setInterval: () => 1, clearInterval: () => {}, nav: { manual() {}, security() {}, connections() {} } });
  try {
    sc.open('notifications'); await settle();
    const before = e.hub.settings.get().notifications.sound;
    const label = byText(host, '.sc-content label', /sound/i);
    assert.ok(label, 'sound toggle present');
    click(label.querySelector('input[type=checkbox]')); await settle();
    assert.equal(e.hub.settings.get().notifications.sound, !before);
    const stored = JSON.parse(e.storage.getItem(M.SETTINGS_KEY));
    assert.equal((stored.config || stored).notifications.sound, !before, 'persisted');
    assert.ok(e.hub.settings.auditTrail().some(a => JSON.stringify(a.payload).includes('notifications.sound')), 'audited');
  } finally { sc.dispose(); e.dispose(); }
});

test('Settings & Automation Centre: emergency stop needs a confirmation, halts paper automation, and can be cleared', async () => {
  const e = env();
  e.hub.settings.update(c => ({ ...c, automation: { ...c.automation, enabled: true } }), 'user');
  const host = document.getElementById('settingsCentreRoot');
  const sc = M.mountSettingsCentre(host, { hub: e.hub, now: () => NOW * 1000, setTimeout: (f, ms) => setTimeout(f, Math.min(ms, 5)), setInterval: () => 1, clearInterval: () => {}, nav: { manual() {}, security() {}, connections() {} } });
  try {
    await settle();
    click(host.querySelector('.sc-estop')); await settle();
    assert.equal(e.hub.settings.get().automation.emergency.active, false, 'first click only asks');
    click(byText(host, '.sc-emergency button', /Confirm emergency stop/)); await settle();
    assert.equal(e.hub.settings.get().automation.emergency.active, true);
    assert.match(host.textContent, /EMERGENCY STOP ACTIVE/);
    click(byText(host, '.sc-emergency button', /Clear emergency stop/)); await settle();
    assert.equal(e.hub.settings.get().automation.emergency.active, false);
  } finally { sc.dispose(); e.dispose(); }
});

/* ---------------------------------------------------------------- wiring and isolation */
test('wiring: broker workstation is the Manual Trading Centre default (no paper root in the trade view), paper hub stays simulation-only with no broker path', () => {
  const html = read('index.html'), main = read('src/main.js');
  const doc = new JSDOM(html).window.document;
  assert.equal(doc.querySelector('#view-trade #paperCentreRoot'), null, 'the paper workstation is no longer mounted in the Manual Trading Centre view');
  assert.ok(doc.getElementById('manualCentreRoot'), 'the MT5 broker workstation is the Manual Trading Centre');
  assert.ok(!doc.getElementById('manualCentreRoot').hasAttribute('hidden'), 'the broker workstation (verified DEMO or REAL account) is shown by default');
  assert.equal(doc.getElementById('mt5WorkstationToggle'), null, 'no toggle hides the broker workstation behind the paper view');
  assert.ok(doc.querySelector('#view-settings #settingsAutomationCentre #settingsCentreRoot'));
  assert.ok(doc.querySelector('#settingsSubnav [data-set-jump="settingsAutomationCentre"].active'));
  assert.match(main, /import \{createPaperHub\} from '\.\/paper\/hub\.ts';/);
  assert.doesNotMatch(main, /mountPaperCentre/, 'main.js no longer mounts the paper centre');
  assert.match(main, /import \{mountSettingsCentre\} from '\.\/settingscentre\/mount\.tsx';/);
  assert.doesNotMatch(main, /ensurePaperCentre|paperCentre\.onTick/, 'no paper centre lifecycle remains in main.js');
  assert.match(main, /let paperHub=null, settingsCentre=null, mt5WorkstationOpen=true;/, 'the broker workstation starts open as the Manual Trading Centre');
  for (const d of ['paper', 'manualcentre', 'settingscentre']) {
    for (const f of readdirSync(join(root, 'src', d))) {
      const s = read(`src/${d}/${f}`);
      assert.doesNotMatch(s, /innerHTML|dangerouslySetInnerHTML|\beval\(|new Function\(/, f);
      assert.doesNotMatch(s, /from ['"][^'"]*(bridge|derivws|derivproxy|\/manual\/|sniper|localmanual|releasepolicy)[^'"]*['"]/, `${d}/${f} imports no broker code`);
      assert.doesNotMatch(s, /placeOrder|order_send|bridgeOrder|method:\s*'POST'|fetch\(/, `${d}/${f}`);
    }
  }
  const paperBlock = main.slice(main.indexOf('let paperHub=null'), main.indexOf('/* Manual Trading Centre workstation (src/manual).'));
  assert.ok(paperBlock.length > 500);
  assert.doesNotMatch(paperBlock.replace(/bridge\.bridgeHistory\(/g, ''), /bridge\.|placeBridge|closeBridge|previewBridge|localManagementCommand/, 'the paper wiring passes only read-only candle history');
});
