/*
 * Sniper Alert Centre — store + mounted UI (src/alerts/store.ts, mount.tsx,
 * components). Fake app dependencies: durable engine subscription, health,
 * calendar, notification channels. Checks: alerts only from the engines, no
 * duplicates from repeats, notifications once per event on enabled channels
 * (rate limit, categories, monitor gate), persistence of history and
 * preferences, demo isolation, hosted / disconnected / stale states, filters,
 * detail with traceable source, and no execution control anywhere.
 * Bundled with esbuild (as Vite does), so the shipped code is tested.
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
const read = (p) => readFileSync(join(root, p), 'utf8');
const dom = new JSDOM('<!doctype html><html><head></head><body><section id="view-sniper" class="view active"><div class="view-head"></div><div id="sniperAlertsRoot"></div><div id="sniperMonitorHead"></div><table><tbody id="sniperWatchList"></tbody></table><div id="sniperSignalList"></div></section></body></html>', { url: 'http://127.0.0.1:8788/app', pretendToBeVisual: true });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'localStorage']) {
  if (!(key in globalThis) || key === 'window' || key === 'document' || key === 'localStorage') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = false;

const dir = mkdtempSync(join(tmpdir(), 'alerts-ui-'));
const entry = join(dir, 'entry.ts');
const src = (p) => JSON.stringify(join(root, 'src/alerts', p));
writeFileSync(entry, [
  `export { AlertStore, cleanPrefs, readPrefs, loadLedger, trimLedger, categoryOf, prefsAllow, DEFAULT_PREFS } from ${src('store.ts')};`,
  `export { mountSniperAlerts } from ${src('mount.tsx')};`,
  `export { STORAGE_KEYS } from ${src('types.ts')};`
].join('\n'));
const out = join(dir, 'ui.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const NOW0 = Date.UTC(2026, 10, 23, 9, 0, 0);
const MIN = 60_000;
const HEX = (n) => n.toString(16).padStart(64, 'b');
function sig(p) {
  return { id: HEX(1), symbol: 'EUR/USD', timeframe: 'M15', side: 'BUY', strategy: 'closed-breakout-atr-v1', source: 'Deriv public candles', entry: 1.085, stop_loss: 1.083, tp1: 1.089, tp2: 1.091, rr: 2,
    createdAt: NOW0 - MIN, candleCloseAt: NOW0 - MIN, expiresAt: NOW0 + 44 * MIN, updatedAt: NOW0 - MIN, status: 'ACTIVE', revision: 1, confidence: null, rationale: 'Closed-candle breakout.',
    evidence: { trend: 'UPTREND', biasScore: 4, breakoutConfirmed: true, notice: 'Analytical reference only.', readings: { observedAt: NOW0 - MIN, price: 1.0851, rsi: 61.2, macd: { line: 0.0004, signal: 0.0002, histogram: 0.0002 }, bollinger: { upper: 1.086, mid: 1.084, lower: 1.082 }, ema20: 1.0844, ema50: 1.0839, ema200: null, atr: 0.0008, breakout: { previousHigh: 1.0848, previousLow: 1.0838, close: 1.0851, open: 1.0841 }, swing: { high: 1.0852, low: 1.0832, bars: 10 }, volume: null } }, ...p };
}

/** A fake app around the store. */
function fakeApp(opts = {}) {
  const t = { now: opts.now ?? NOW0 };
  const calls = { inApp: [], browser: [], chime: [], nav: [], requests: [] };
  let handlers = null;
  const subs = { started: 0, disposed: 0 };
  const health = {
    feed: { status: 'live', detail: '', lastTickAt: t.now - 2000 },
    broker: { transport: 'DISCONNECTED', broker: 'DISCONNECTED', execution: 'UNAVAILABLE' },
    monitor: { on: true, intervalMs: 30000, minConfidence: 70, watched: ['EUR/USD', 'XAU/USD'] },
    calendar: { loaded: true, fetchedAt: t.now - MIN, error: '' },
    ...opts.health
  };
  const newsBy = { ...opts.news };
  const routes = { '/api/sniper/signals/status': { phase: 'WAITING', reason: null, lastCycleCompletedAt: t.now - 5000, counters: { duplicatesPrevented: 7, unavailableReads: 1, startedAt: t.now - 3600e3 } }, '/api/sniper/signals/stats': { total: 3, revisions: 5, byStatus: { ACTIVE: 1, EXPIRED: 2 }, byStrategy: {}, first: t.now - 86400e3, last: t.now }, ...opts.routes };
  let perm = opts.permission ?? 'default';
  const storage = opts.storage ?? dom.window.localStorage;
  const deps = {
    request: async (path, signal) => {
      calls.requests.push(path);
      if (signal?.aborted) throw new Error('aborted');
      const key = Object.keys(routes).find(k => path.startsWith(k));
      if (!key) return new dom.window.Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
      const body = typeof routes[key] === 'function' ? routes[key](path) : routes[key];
      return { ok: true, status: 200, json: async () => body };
    },
    hosted: () => !!opts.hosted,
    health: () => health,
    news: (sym) => newsBy[sym] ?? { phase: 'clear', detail: 'No high-impact release within 3 hours' },
    market: (sym) => ({ price: 1.0852, bid: null, ask: null, at: t.now - 1000, digits: 5, source: 'Public price feed' }),
    session: () => 'London',
    assetClassOf: (s) => (/^XA/.test(s) ? 'metals' : /\//.test(s) ? 'forex' : 'other'),
    inApp: (title, body, o) => calls.inApp.push({ title, body, o }),
    browserPermission: () => perm,
    requestBrowserPermission: async () => { perm = opts.grant ?? 'granted'; return perm; },
    browserNotify: (title, body, tag) => { const n = { title, body, tag, onshow: null, onerror: null, onclick: null, close() {} }; calls.browser.push(n); return n; },
    chime: (k) => calls.chime.push(k),
    nav: (target, sym) => { calls.nav.push([target, sym]); return true; },
    storage,
    now: () => t.now,
    setInterval: () => 1, clearInterval: () => {}, setTimeout: (fn, ms) => 1, clearTimeout: () => {},
    subscribe: (h) => { handlers = h; return { start() { subs.started++; }, dispose() { subs.disposed++; } }; }
  };
  return { t, calls, deps, health, newsBy, subs, get h() { return handlers; }, setPerm: (p) => { perm = p; } };
}
const flush = () => new Promise(r => setTimeout(r, 0));
const reset = () => dom.window.localStorage.clear();

/* ------------------------------------------------------------- store */

test('durable stream: snapshot + events → alerts; repeated revisions do not duplicate; notifications once per event', async () => {
  reset();
  const app = fakeApp();
  const store = new M.AlertStore(app.deps);
  store.start(true);
  assert.equal(app.subs.started, 1);
  app.h.onStatus('CONNECTED');
  app.h.onSnapshot({ cursor: 3, signals: [sig()], active: [sig()] });
  let s = store.getSnapshot();
  assert.equal(s.alerts.length, 1);
  assert.equal(s.alerts[0].id, 'd-' + HEX(1));
  assert.equal(s.durable.state, 'CONNECTED');
  assert.equal(app.calls.inApp.length, 1, 'new durable signal notified in-app');
  assert.match(app.calls.inApp[0].title, /^New signal · EUR\/USD BUY M15/);
  assert.match(app.calls.inApp[0].body, /no order was placed/);
  /* the same revision again (reconnect replay) */
  app.h.onEvent({ type: 'signal.updated', seq: 4, data: sig() });
  app.h.onSnapshot({ cursor: 4, signals: [sig()], active: [sig()] });
  s = store.getSnapshot();
  assert.equal(s.alerts.length, 1);
  assert.equal(s.alerts[0].events.length, 2);
  assert.equal(app.calls.inApp.length, 1, 'no repeat notification for an unchanged alert');
  /* TP1 then stop */
  app.t.now += 5 * MIN;
  app.h.onEvent({ type: 'signal.updated', seq: 5, data: sig({ revision: 2, status: 'TP1_OBSERVED', updatedAt: app.t.now }) });
  app.t.now += MIN;
  app.h.onEvent({ type: 'signal.updated', seq: 6, data: sig({ revision: 3, status: 'INVALIDATED', reason: 'STOP_REFERENCE_OBSERVED_NOT_A_FILL', updatedAt: app.t.now }) });
  s = store.getSnapshot();
  assert.deepEqual(s.alerts[0].events.map(e => e.type), ['CREATED', 'CONFIRMED', 'TARGET_REACHED', 'STOP_REACHED', 'INVALIDATED']);
  assert.equal(s.alerts[0].status, 'INVALIDATED');
  assert.equal(app.calls.inApp.length, 3);
  assert.match(app.calls.inApp[2].title, /Level reached \(simulated\)/);
  /* an older revision arriving late changes nothing */
  app.h.onEvent({ type: 'signal.updated', seq: 7, data: sig({ revision: 2, status: 'TP1_OBSERVED' }) });
  assert.equal(store.getSnapshot().alerts[0].events.length, 5);
  /* history loaded on first contact (old signal) is not notified */
  app.h.onSnapshot({ cursor: 9, signals: [sig({ id: HEX(9), createdAt: NOW0 - 3 * 3600e3, candleCloseAt: NOW0 - 3 * 3600e3, updatedAt: NOW0 - 3 * 3600e3, expiresAt: NOW0 - 2 * 3600e3, status: 'EXPIRED', revision: 2 })], active: [] });
  assert.equal(store.getSnapshot().alerts.length, 2);
  assert.equal(app.calls.inApp.length, 3);
  store.dispose();
  assert.equal(app.subs.disposed, 1);
});

test('durable status/stats read; counters shown; worker fault raises a critical warning; disconnect after connect warns', async () => {
  reset();
  const app = fakeApp();
  const store = new M.AlertStore(app.deps);
  store.start(true);
  await flush(); await flush();
  let s = store.getSnapshot();
  assert.equal(s.durable.counters.duplicatesPrevented, 7);
  assert.equal(s.durable.stats.total, 3);
  app.h.onStatus('CONNECTED');
  app.h.onEvent({ type: 'scanner', seq: null, data: { phase: 'CLOCK_UNSAFE', reason: 'CLOCK_MOVED_BACKWARDS' } });
  store.tick();
  s = store.getSnapshot();
  const fault = s.alerts.find(a => a.key === 'engine:worker');
  assert.ok(fault && fault.status === 'ACTIVE' && fault.severity === 'critical');
  app.h.onEvent({ type: 'scanner', seq: null, data: { phase: 'WAITING', reason: null } });
  app.h.onStatus('RECONNECTING');
  app.t.now += 10_000;
  app.h.onStatus('CONNECTED');
  assert.ok(!store.getSnapshot().alerts.some(a => a.key === 'engine:durable'), 'a brief reconnect raises no alert');
  app.h.onStatus('SERVICE_UNAVAILABLE');
  assert.ok(!store.getSnapshot().alerts.some(a => a.key === 'engine:durable'), 'within the grace period');
  app.t.now += 46_000;
  store.tick();
  s = store.getSnapshot();
  assert.equal(s.alerts.find(a => a.key === 'engine:worker').status, 'RESOLVED');
  assert.equal(s.alerts.find(a => a.key === 'engine:durable' && a.status === 'ACTIVE').category, 'system');
  assert.ok(app.calls.inApp.some(c => /Durable analysis engine disconnected/.test(c.title)));
  store.dispose();
});

test('hosted deployment: no durable subscription, engine shown as hosted-unavailable; never "connected"', () => {
  reset();
  const app = fakeApp({ hosted: true });
  const store = new M.AlertStore(app.deps);
  store.start(true);
  assert.equal(app.subs.started, 0);
  assert.equal(store.getSnapshot().durable.state, 'HOSTED');
  assert.ok(!app.calls.requests.some(p => p.startsWith('/api/sniper/signals')), 'no requests to a route the Worker does not provide');
  store.dispose();
});

test('browser monitor: observe + monitor notifier gate (categories, rate limit, delivery records linked to the alert)', () => {
  reset();
  const app = fakeApp({ permission: 'granted' });
  const store = new M.AlertStore(app.deps);
  const reading = (p) => ({ symbol: 'EUR/USD', signal: 'BUY', confidence: 78, entry: 1.085, stop_loss: 1.083, tp1: 1.089, tp2: 1.091, tf: 'MTF 1m/5m/1h', data_source: 'Deriv public candles', price: 1.0852, ...p });
  const d1 = store.monitorDelivery('confirmation', 'EUR/USD', 'Sniper entry setup · EUR/USD');
  assert.deepEqual(d1, { allowed: true, inApp: true, browser: true, sound: false });
  store.observeMonitor([reading()], ['EUR/USD'], 70, ['EUR/USD']);
  let s = store.getSnapshot();
  assert.equal(s.alerts.length, 1);
  assert.equal(s.alerts[0].status, 'CONFIRMED');
  assert.equal(app.calls.inApp.length, 0, 'the centre does not re-send what the monitor notifier delivered');
  const linked = s.deliveries.filter(d => d.alertId === s.alerts[0].id);
  assert.deepEqual(linked.map(d => d.channel).sort(), ['browser', 'inApp']);
  assert.equal(linked.find(d => d.channel === 'browser').status, 'pending', 'not claimed as shown without browser confirmation');
  /* rescans: duplicates refused, counted */
  store.observeMonitor([reading()], ['EUR/USD'], 70, ['EUR/USD']);
  store.observeMonitor([reading()], ['EUR/USD'], 70, ['EUR/USD']);
  s = store.getSnapshot();
  assert.equal(s.alerts.length, 1);
  assert.equal(s.counters.duplicatesPrevented, 2);
  /* category off → monitor notifier told not to notify */
  store.setPrefs({ categories: { ...s.prefs.categories, levels: false } });
  assert.equal(store.monitorDelivery('levels', 'EUR/USD', 'Sniper TP1 reached · EUR/USD').allowed, false);
  assert.equal(store.getSnapshot().deliveries[0].status, 'suppressed');
  /* rate limit */
  store.setPrefs({ maxPerMinute: 1, categories: { ...s.prefs.categories, levels: true } });
  assert.equal(store.monitorDelivery('levels', 'EUR/USD', 'x').allowed, false, 'already one this minute');
  app.t.now += 61_000;
  assert.equal(store.monitorDelivery('levels', 'EUR/USD', 'y').allowed, true);
  store.dispose();
});

test('browser developing setups notify only when that category is on; expiry is applied by policy and notified', () => {
  reset();
  const app = fakeApp();
  const store = new M.AlertStore(app.deps);
  store.setPrefs({ categories: { ...M.DEFAULT_PREFS.categories, developing: true, expiry: true } });
  store.observeMonitor([{ symbol: 'EUR/USD', signal: 'BUY', confidence: 60, tf: 'MTF 1m/5m/1h', data_source: 'Deriv public candles' }], [], 70, ['EUR/USD']);
  assert.equal(app.calls.inApp.length, 1);
  assert.match(app.calls.inApp[0].title, /^Developing setup · EUR\/USD BUY/);
  app.t.now += 6 * MIN;
  store.tick();
  const a = store.getSnapshot().alerts.find(x => x.origin === 'browser');
  assert.equal(a.status, 'EXPIRED');
  assert.equal(app.calls.inApp.length, 2);
  assert.match(app.calls.inApp[1].title, /^Signal expired/);
  store.dispose();
});

test('warnings: stale feed while monitoring, broker lost after connected, news / volatility windows per watched market', () => {
  reset();
  const app = fakeApp({ news: { 'XAU/USD': { phase: 'aside', detail: 'High-impact release US CPI — stand aside until 15:45 EAT' }, 'EUR/USD': { phase: 'ahead', detail: 'High-impact release EU ECB at 16:15 EAT' } } });
  const store = new M.AlertStore(app.deps);
  store.tick();
  let s = store.getSnapshot();
  assert.ok(s.alerts.find(a => a.key === 'vol:XAU/USD' && a.category === 'volatility' && a.assetClass === 'metals'));
  assert.ok(s.alerts.find(a => a.key === 'news:EUR/USD' && a.category === 'news'));
  assert.equal(s.staleMarket, false);
  app.health.feed = { status: 'stale', detail: 'no valid tick received in the last 30 seconds', lastTickAt: app.t.now - 40_000 };
  app.health.broker = { transport: 'CONNECTED', broker: 'CONNECTED', execution: 'UNAVAILABLE' };
  store.tick();
  app.health.broker = { transport: 'DISCONNECTED', broker: 'DISCONNECTED', execution: 'UNAVAILABLE' };
  store.tick();
  assert.ok(!store.getSnapshot().alerts.some(a => a.key === 'data:feed' || a.key === 'broker:bridge'), 'connection health is debounced (no alert for a brief drop)');
  /* a flap back to live and down again inside the window is still one outage */
  app.t.now += 10_000;
  app.health.feed = { status: 'live', detail: '', lastTickAt: app.t.now }; store.tick();
  app.health.feed = { status: 'stale', detail: 'no valid tick received in the last 30 seconds', lastTickAt: app.t.now - 40_000 }; store.tick();
  app.t.now += 21_000;
  store.tick();
  s = store.getSnapshot();
  assert.equal(s.alerts.filter(a => a.key === 'data:feed').length, 1);
  assert.equal(s.staleMarket, true);
  assert.ok(s.alerts.find(a => a.key === 'data:feed' && a.status === 'ACTIVE'));
  assert.ok(s.alerts.find(a => a.key === 'broker:bridge' && a.status === 'ACTIVE' && a.category === 'broker'));
  const n = s.alerts.length;
  store.tick(); store.tick();
  assert.equal(store.getSnapshot().alerts.length, n, 'one open warning per condition');
  /* recovery for less than the resolve window keeps the same alert open */
  app.health.feed = { status: 'live', detail: '', lastTickAt: app.t.now }; store.tick();
  app.t.now += 5_000; app.health.feed = { status: 'stale', detail: 'again', lastTickAt: app.t.now - 40_000 }; store.tick();
  assert.equal(store.getSnapshot().alerts.filter(a => a.key === 'data:feed').length, 1);
  app.health.feed = { status: 'live', detail: '', lastTickAt: app.t.now }; store.tick();
  app.t.now += 16_000; store.tick();
  assert.equal(store.getSnapshot().alerts.find(a => a.key === 'data:feed').status, 'RESOLVED');
  /* market removed from the watch list → its warnings resolve */
  app.health.monitor = { ...app.health.monitor, watched: ['EUR/USD'] };
  store.tick();
  assert.equal(store.getSnapshot().alerts.find(a => a.key === 'vol:XAU/USD').status, 'RESOLVED');
  store.dispose();
});

test('persistence: ledger + preferences survive a reload; demo alerts never stored; corrupted storage is tolerated', () => {
  reset();
  const app = fakeApp();
  let store = new M.AlertStore(app.deps);
  store.start(true);
  app.h.onSnapshot({ cursor: 1, signals: [sig()], active: [sig()] });
  store.setPrefs({ channels: { inApp: true, browser: false, sound: true }, markets: ['forex'], demo: true });
  assert.equal(store.getSnapshot().alerts.length, 8, 'demo shows the eight samples');
  assert.ok(store.getSnapshot().alerts.every(a => a.demo));
  store.markSeen(['demo-new']);
  store.dispose();
  const raw = JSON.parse(dom.window.localStorage.getItem(M.STORAGE_KEYS.ledger));
  assert.equal(raw.alerts.length, 1);
  assert.ok(raw.alerts.every(a => !a.demo && a.origin !== 'demo'), 'samples never enter the live ledger');
  assert.ok(!raw.seen.includes('demo-new'));
  store = new M.AlertStore(fakeApp().deps);
  const s = store.getSnapshot();
  assert.equal(s.prefs.demo, true);
  assert.deepEqual(s.prefs.markets, ['forex']);
  assert.equal(s.prefs.channels.sound, true);
  store.setPrefs({ demo: false });
  assert.equal(store.getSnapshot().alerts.length, 1);
  assert.equal(store.getSnapshot().alerts[0].events.length, 2);
  store.dispose();
  dom.window.localStorage.setItem(M.STORAGE_KEYS.ledger, '{not json');
  dom.window.localStorage.setItem(M.STORAGE_KEYS.prefs, '{"categories":{"news":"yes"},"maxPerMinute":999,"channels":{"browser":"x"}}');
  store = new M.AlertStore(fakeApp().deps);
  assert.equal(store.getSnapshot().alerts.length, 0);
  assert.equal(store.getSnapshot().prefs.categories.news, true);
  assert.equal(store.getSnapshot().prefs.maxPerMinute, 6);
  store.dispose();
  /* a full storage reports itself instead of failing silently */
  const full = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); }, removeItem() {} };
  store = new M.AlertStore(fakeApp({ storage: full }).deps);
  store.observeMonitor([{ symbol: 'EUR/USD', signal: 'BUY', confidence: 60, tf: 'MTF 1m/5m/1h', data_source: 'x' }], [], 70, ['EUR/USD']);
  assert.match(store.getSnapshot().storageError, /could not be saved/);
  store.dispose();
});

test('archive hides an ended alert but keeps it and records the transition; open alerts cannot be archived', () => {
  reset();
  const app = fakeApp();
  const store = new M.AlertStore(app.deps);
  store.start(true);
  app.h.onSnapshot({ cursor: 1, signals: [sig(), sig({ id: HEX(2), status: 'EXPIRED', revision: 2, reason: 'SIGNAL_LIFETIME_ENDED_NO_TRADE_OUTCOME_INFERRED' })], active: [sig()] });
  store.archive('d-' + HEX(1));
  assert.equal(store.getSnapshot().archived.size, 0, 'open alert not archived');
  store.archive('d-' + HEX(2));
  const s = store.getSnapshot();
  assert.ok(s.archived.has('d-' + HEX(2)));
  const a = s.alerts.find(x => x.id === 'd-' + HEX(2));
  assert.equal(a.status, 'ARCHIVED');
  assert.equal(a.events.at(-1).by, 'user');
  store.dispose();
});

test('revisions: the detail loads the full history from /revisions/:id (validated id)', async () => {
  reset();
  const app = fakeApp({ routes: { '/api/sniper/signals/revisions/': { revisions: [{ seq: 1, type: 'signal.created', data: sig() }, { seq: 4, type: 'signal.updated', data: sig({ revision: 2, status: 'TP1_OBSERVED', updatedAt: NOW0 }) }, { seq: 9, type: 'signal.updated', data: sig({ revision: 3, status: 'TP2_OBSERVED', updatedAt: NOW0 + MIN }) }] } } });
  const store = new M.AlertStore(app.deps);
  store.start(true);
  app.h.onSnapshot({ cursor: 9, signals: [sig({ revision: 3, status: 'TP2_OBSERVED' })], active: [] });
  assert.ok(store.getSnapshot().alerts[0].events.some(e => /earlier revisions not loaded/.test(e.explanation)));
  await store.loadRevisions('d-' + HEX(1));
  const a = store.getSnapshot().alerts[0];
  assert.equal(store.getSnapshot().revisions['d-' + HEX(1)].count, 3);
  assert.deepEqual(a.events.filter(e => e.type === 'TARGET_REACHED').map(e => e.level.name), ['TP1', 'TP2']);
  assert.ok(!a.events.some(e => /earlier revisions not loaded/.test(e.explanation)));
  await store.loadRevisions('d-nothex');
  assert.ok(!app.calls.requests.some(p => p.includes('nothex')));
  store.dispose();
});

/* ------------------------------------------------------------- mounted UI */

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];
const click = (el) => el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));

test('mounted UI: header, summary cards, priority, feed, filters, detail with factors and lifecycle; no execution control', async (t) => {
  reset();
  const app = fakeApp();
  const ctl = M.mountSniperAlerts($('#sniperAlertsRoot'), app.deps);
  t.after(() => ctl.dispose());
  ctl.start();
  app.h.onStatus('CONNECTED');
  app.h.onSnapshot({ cursor: 2, signals: [sig(), sig({ id: HEX(3), symbol: 'XAU/USD', side: 'SELL', timeframe: 'H1', status: 'EXPIRED', revision: 2, createdAt: NOW0 - 3 * 3600e3, candleCloseAt: NOW0 - 3 * 3600e3, updatedAt: NOW0 - 2 * 3600e3, expiresAt: NOW0 - 2 * 3600e3 })], active: [sig()] });
  ctl.observe([{ symbol: 'XAU/USD', signal: 'BUY', confidence: 55, tf: 'MTF 1m/5m/1h', data_source: 'Deriv public candles' }], [], 70, ['EUR/USD', 'XAU/USD']);
  await flush();
  assert.ok($('#view-sniper').classList.contains('sac-host'));
  assert.ok(document.getElementById('sac-style') && document.getElementById('nix-style') && document.getElementById('mcc-style'));
  const text = $('#sniperAlertsRoot').textContent;
  assert.match(text, /SNIPER ALERT CENTRE/);
  assert.match(text, /Alert engineCONNECTED/);
  assert.match(text, /Market dataLIVE/);
  assert.match(text, /SessionLondon/);
  const card = (id) => $(`[data-sac-card="${id}"] .v`).textContent;
  assert.equal(card('all'), '3');
  assert.equal(card('active'), '1');
  assert.equal(card('developing'), '1');
  assert.equal(card('expired'), '1');
  assert.equal(card('warnings'), '0');
  /* priority: the confirmed durable BUY, classified by the engine */
  const prio = $('.sac-prio');
  assert.match(prio.textContent, /EUR\/USDBUY analysis/);
  assert.match(prio.textContent, /Durable server engine/);
  assert.match(prio.textContent, /n\/a/, 'no invented confidence');
  /* feed rows */
  assert.equal($$('[data-sac-alert]').length, 3);
  /* expired card → only the expired alert, not presented as fresh */
  click($('[data-sac-card="expired"]'));
  await flush();
  const rows = $$('[data-sac-alert]');
  assert.equal(rows.length, 1);
  assert.ok(rows[0].classList.contains('ended'));
  assert.ok(!rows[0].classList.contains('unseen'));
  assert.match(rows[0].textContent, /Expired/);
  /* status tab + market pill */
  click($('[data-sac-status="all"]'));
  await flush();
  click($$('.nix-pill').find(b => b.textContent === 'Metals'));
  await flush();
  assert.equal($$('[data-sac-alert]').length, 2);
  click($$('.nix-pill').find(b => b.textContent === 'All'));
  await flush();
  /* detail */
  click($(`[data-sac-alert="d-${HEX(1)}"]`));
  await flush();
  const dlg = $('[role="dialog"]');
  assert.ok(dlg);
  const dt = dlg.textContent;
  assert.match(dt, new RegExp('d-' + HEX(1)));
  assert.match(dt, /closed-breakout-atr-v1/);
  assert.match(dt, /Deriv public candles/);
  assert.match(dt, /Not published by this engine/);
  const factor = (k) => dlg.querySelector(`[data-sac-factor="${k}"]`).textContent;
  assert.match(factor('rsi'), /61\.2.*PASS/);
  assert.match(factor('volume'), /UNAVAILABLE/);
  assert.match(factor('ema'), /EMA200 not computed/);
  assert.match(dt, /Created/);
  assert.match(dt, /Confirmed by: closed-candle breakout/);
  assert.equal(dlg.querySelectorAll('.sac-tl li').length, 2);
  assert.match(dt, /never an instruction and cannot place, modify or close an order/);
  /* opening marks it read */
  assert.equal(card('all'), '3');
  click([...dlg.querySelectorAll('button')].find(b => b.textContent === 'Close'));
  await flush();
  assert.equal($('[role="dialog"]'), null);
  /* no execution affordance anywhere */
  const labels = $$('#sniperAlertsRoot button').map(b => b.textContent.toLowerCase());
  for (const l of labels) assert.ok(!/\b(buy now|sell now|execute|place order|open trade|close position|trade now)\b/.test(l), 'no execution button: ' + l);
  ctl.dispose();
  assert.ok(!$('#view-sniper').classList.contains('sac-host'));
});

test('mounted UI: hosted shows UNAVAILABLE; stale data banner; demo banner + SAMPLE labels; notification preferences persist', async (t) => {
  reset();
  const app = fakeApp({ hosted: true, health: { feed: { status: 'stale', detail: 'no valid tick', lastTickAt: NOW0 - 90_000 } } });
  const ctl = M.mountSniperAlerts($('#sniperAlertsRoot'), app.deps);
  t.after(() => ctl.dispose());
  ctl.start();
  ctl.observe([{ symbol: 'EUR/USD', signal: 'BUY', confidence: 80, entry: 1.085, stop_loss: 1.083, tp1: 1.089, tf: 'MTF 1m/5m/1h', data_source: 'Deriv public candles' }], ['EUR/USD'], 70, ['EUR/USD']);
  await flush();
  const text = () => $('#sniperAlertsRoot').textContent;
  assert.match(text(), /Alert engineUNAVAILABLE/);
  assert.doesNotMatch(text(), /Alert engineCONNECTED/);
  assert.match(text(), /Market dataSTALE/);
  assert.doesNotMatch(text(), /Market dataLIVE/);
  assert.match(text(), /Market data is not live/);
  /* notification centre */
  click($('#sac-tab-notifications'));
  await flush();
  const box = $('[data-sac-cat="expiry"]');
  assert.equal(box.checked, false);
  click(box);
  await flush();
  assert.equal(JSON.parse(dom.window.localStorage.getItem(M.STORAGE_KEYS.prefs)).categories.expiry, true);
  assert.match(text(), /Email and Telegram are not offered/);
  /* demo */
  click([...document.querySelectorAll('.nix-check')].find(l => /SAMPLE alerts/.test(l.textContent)).querySelector('input'));
  await flush();
  click($('#sac-tab-feed'));
  await flush();
  assert.match(text(), /DEMONSTRATION MODE/);
  assert.equal($$('[data-sac-alert]').length, 8);
  for (const r of $$('[data-sac-alert]')) assert.match(r.textContent, /SAMPLE/);
  assert.match(text(), /SAMPLE ONLY/);
  assert.match(text(), /Alert engineDEMONSTRATION/);
  ctl.dispose();
  const ledger = JSON.parse(dom.window.localStorage.getItem(M.STORAGE_KEYS.ledger));
  assert.ok(ledger.alerts.every(a => !a.demo));
});

test('static: no order / bridge-trade imports in the alert module; main.js wiring keeps the monitor notifier and legacy ids', () => {
  const files = ['store.ts', 'sources.ts', 'lifecycle.ts', 'model.ts', 'demo.ts', 'mount.tsx', 'AlertsApp.tsx', 'components/Feed.tsx', 'components/Detail.tsx', 'components/Priority.tsx', 'components/Notifications.tsx', 'components/History.tsx', 'components/bits.tsx'];
  for (const f of files) {
    const s = read('src/alerts/' + f);
    assert.ok(!/from ['"][^'"]*(bridge|mt5|deriv|executionjournal|tradingcommand|sniperengine)[^'"]*['"]/.test(s), f + ' imports no trading module');
    assert.ok(!/placeBridgeOrder|closeBridgeOrder|\/api\/deriv|\/order|sniper_auto_arm/.test(s), f + ' has no order path');
  }
  const main = read('src/main.js');
  assert.ok(main.includes("import {mountSniperAlerts} from './alerts/mount.tsx';"));
  assert.ok(main.includes("ensureSniperAlerts()?.observe(results,sigs.map(r=>r.symbol)"));
  assert.ok(main.includes("sniperNotify('confirmation',r.symbol,'Sniper entry setup · '+r.symbol,details,"));
  assert.ok(!main.includes("pushWA('🚨 SNIPER"));
  const html = read('index.html');
  for (const id of ['sniperAlertsRoot', 'sniperWatchList', 'sniperSignalList', 'sniperSelectedDetail', 'sniperMonitorState', 'sniperPickerToggle', 'sniperMonitorToggle', 'sniperRefreshMarkets', 'sniperMarketSearch']) assert.ok(html.includes('id="' + id + '"'), id);
  const ts = JSON.parse(read('tsconfig.json'));
  assert.ok(ts.include.includes('src/alerts/**/*.tsx'));
});

test('a burst of new signals in one update is one summary notification; each alert still gets its own delivery record', () => {
  reset();
  const app = fakeApp({ permission: 'granted' });
  const store = new M.AlertStore(app.deps);
  store.start(true);
  const many = ['EUR/USD', 'GBP/USD', 'XAU/USD', 'USD/JPY'].map((symbol, i) => sig({ id: HEX(100 + i), symbol }));
  app.h.onSnapshot({ cursor: 4, signals: many, active: many });
  assert.equal(app.calls.inApp.length, 1);
  assert.equal(app.calls.inApp[0].title, '4 new Sniper alerts');
  assert.match(app.calls.inApp[0].body, /• New signal · EUR\/USD BUY M15/);
  assert.match(app.calls.inApp[0].body, /no order was placed/);
  assert.equal(app.calls.browser.length, 1);
  const s = store.getSnapshot();
  for (const a of s.alerts) {
    assert.ok(s.deliveries.some(d => d.alertId === a.id && d.channel === 'inApp' && d.status === 'delivered'), a.id);
    assert.ok(s.deliveries.some(d => d.alertId === a.id && d.channel === 'browser' && d.status === 'pending'));
  }
  app.calls.browser[0].onshow();
  assert.ok(store.getSnapshot().deliveries.filter(d => d.channel === 'browser').every(d => d.status === 'shown'));
  /* replay: nothing again */
  app.h.onSnapshot({ cursor: 4, signals: many, active: many });
  assert.equal(app.calls.inApp.length, 1);
  store.dispose();
});
