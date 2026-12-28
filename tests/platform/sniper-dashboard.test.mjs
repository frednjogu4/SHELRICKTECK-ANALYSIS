/* Canonical read-only Sniper Entry dashboard: model, mounted controller and page wiring. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { analyzeTimeframe } from '../../server/lib/analyzer.js';
import {
  closedCandles, marketAnalysis, signalAnalysis, referenceLevels, historyView, accountView, healthView,
  volatilityState, SD_TIMEFRAMES, SD_SIGNAL_STATUSES, SD_LEVEL_NOTICE
} from '../../src/sniperdashboardmodel.js';
import { mountSniperDashboard } from '../../src/sniperdashboard.js';

const root = new URL('../../', import.meta.url);
const read = p => readFileSync(new URL(p, root), 'utf8');
const NOW = Date.UTC(2026, 11, 14, 12, 0, 0);

function series(count, gran, { endSec = Math.floor(NOW / 1000 / gran) * gran, base = 2650, step = 0.9 } = {}) {
  const out = []; let p = base;
  for (let i = count - 1; i >= 0; i--) {
    const o = p, c = p + Math.sin(i / 5) * step + 0.05;
    out.push({ time: endSec - i * gran, open: o, high: Math.max(o, c) + 0.4, low: Math.min(o, c) - 0.4, close: c, volume: 10 });
    p = c;
  }
  return out;
}
const buy = (extra = {}) => ({ symbol: 'XAU/USD', signal: 'BUY', confidence: 72, entry: 2650, stop_loss: 2645, tp1: 2662.5, tp2: 2670,
  aster: { publishable: true }, votes: '1m +3 BUY · 5m +4 BUY · 1h +3 BUY', bias: 'BULLISH', source: 'Deriv public candles', tf: 'MTF 1m/5m/1h',
  latest_candle_time: NOW / 1000 - 90, ...extra });

test('closed-candle validation rejects corrupt series and drops the forming candle', () => {
  const rows = series(30, 60);
  const ok = closedCandles(rows, 60, NOW / 1000);
  assert.equal(ok.candles.length, 29, 'the newest candle is still forming at NOW');
  assert.equal(closedCandles([...rows.slice(0, 5), { ...rows[5], high: rows[5].low - 1 }], 60, NOW / 1000).error, 'INVALID_CANDLES');
  assert.equal(closedCandles([rows[1], rows[0]], 60, NOW / 1000).error, 'INVALID_CANDLES');
  assert.equal(closedCandles([{ ...rows[0], time: NOW / 1000 + 600 }], 60, NOW / 1000).error, 'INVALID_CANDLES');
  assert.equal(closedCandles([], 60, NOW / 1000).error, 'NO_CANDLES');
  assert.equal(closedCandles(null, 60, NOW / 1000).error, 'NO_CANDLES');
});

test('market analysis shows the existing analyzer values, marks stale data, and never invents a price', () => {
  const gran = SD_TIMEFRAMES['15m'];
  const m = marketAnalysis({ symbol: 'XAU/USD', timeframe: '15m', history: { source: 'Deriv public candles', candles: series(260, gran) }, analyze: analyzeTimeframe, nowMs: NOW });
  assert.equal(m.status, 'AVAILABLE');
  for (const key of ['price', 'ema20', 'ema50', 'ema200', 'rsi', 'atr']) assert.ok(Number.isFinite(m[key]), key);
  assert.ok(Number.isFinite(m.macd.line) && Number.isFinite(m.macd.signal) && Number.isFinite(m.macd.histogram));
  assert.ok(['UPTREND', 'DOWNTREND', 'CONSOLIDATION'].includes(m.trend));
  assert.ok(['BULLISH', 'BEARISH', 'NEUTRAL'].includes(m.direction));
  assert.ok(['NORMAL', 'ELEVATED', 'SUBDUED'].includes(m.volatility.label));
  assert.equal(new Set(m.support.map(v => v.toFixed(2))).size, m.support.length, 'support levels are distinct');
  assert.ok(m.series.length > 1 && m.series.length <= 80);
  const short = marketAnalysis({ symbol: 'XAU/USD', timeframe: '15m', history: { candles: series(120, gran) }, analyze: analyzeTimeframe, nowMs: NOW });
  assert.equal(short.ema200, null, 'EMA 200 is unavailable, not estimated, with fewer than 200 candles');
  const old = marketAnalysis({ symbol: 'XAU/USD', timeframe: '15m', history: { candles: series(260, gran, { endSec: NOW / 1000 - 3 * 86400 }) }, analyze: analyzeTimeframe, nowMs: NOW });
  assert.equal(old.status, 'STALE'); assert.equal(old.stale, true);
  for (const history of [null, { candles: [] }, { candles: series(10, gran) }]) {
    const u = marketAnalysis({ symbol: 'XAU/USD', timeframe: '15m', history, analyze: analyzeTimeframe, nowMs: NOW });
    assert.equal(u.status, 'UNAVAILABLE'); assert.equal(u.price, undefined);
  }
  assert.equal(marketAnalysis({ symbol: '<script>', timeframe: '15m', history: {}, analyze: analyzeTimeframe, nowMs: NOW }).status, 'UNAVAILABLE');
  assert.equal(volatilityState([], 1).label, 'UNAVAILABLE');
});

test('signal status is WAIT, WATCH, ANALYSIS COMPLETE or DATA UNAVAILABLE and levels are informational', () => {
  assert.deepEqual(SD_SIGNAL_STATUSES, ['WAIT', 'WATCH', 'ANALYSIS COMPLETE', 'DATA UNAVAILABLE']);
  const complete = signalAnalysis(buy(), NOW);
  assert.equal(complete.status, 'ANALYSIS COMPLETE'); assert.equal(complete.direction, 'BULLISH');
  assert.equal(complete.levels.ok, true); assert.equal(complete.levels.rr1, 2.5); assert.equal(complete.confidence, 72);
  assert.equal(complete.ageMs, 90000);
  assert.equal(signalAnalysis(buy({ signal: 'WAIT', wait_detail: 'Timeframes disagree.' }), NOW).status, 'WAIT');
  assert.equal(signalAnalysis(buy({ aster: { publishable: false } }), NOW).status, 'WATCH');
  const inconsistent = signalAnalysis(buy({ stop_loss: 2655 }), NOW);
  assert.equal(inconsistent.status, 'WATCH'); assert.equal(inconsistent.levels.ok, false, 'inconsistent levels are never shown');
  assert.equal(referenceLevels(buy({ signal: 'SELL' })).ok, false);
  assert.equal(signalAnalysis(buy({ confidence: 140 }), NOW).confidence, null);
  assert.equal(signalAnalysis({ symbol: 'XAU/USD', error: 'FEED_ERROR', detail: 'down' }, NOW).status, 'DATA UNAVAILABLE');
  assert.equal(signalAnalysis({ symbol: 'XAU/USD', error: 'STALE_DATA' }, NOW).status, 'DATA UNAVAILABLE');
  assert.equal(signalAnalysis(null, NOW).status, 'DATA UNAVAILABLE');
  assert.match(SD_LEVEL_NOTICE, /not an order/); assert.match(SD_LEVEL_NOTICE, /cannot place, modify or close orders/);
});

test('history validates records, filters by instrument, date and timeframe, and labels outcomes as observations', () => {
  const at = Date.UTC(2026, 11, 13, 10);
  const rows = [
    { id: 'a', symbol: 'XAU/USD', timeframe: 'M5', side: 'BUY', entry: 1, stop_loss: 0.9, tp1: 1.2, status: 'TP1_OBSERVED', candleCloseAt: at },
    { id: 'b', symbol: 'EUR/USD', timeframe: 'M15', side: 'SELL', entry: 1, stop_loss: 1.1, tp1: 0.8, status: 'INVALIDATED', candleCloseAt: at - 86400000 },
    { id: 'b', symbol: 'EUR/USD', timeframe: 'M15', side: 'SELL', status: 'INVALIDATED', candleCloseAt: at - 86400000 },
    { id: 'c', symbol: '<img src=x>', timeframe: 'M5', side: 'BUY', candleCloseAt: at },
    { id: 'd', symbol: 'XAU/USD', timeframe: 'M5', side: 'HOLD', candleCloseAt: at },
    { id: 'e', symbol: 'XAU/USD', timeframe: 'M5', side: 'BUY', status: 'NEW_STATE', candleCloseAt: at - 1000 }
  ];
  const all = historyView(rows);
  assert.equal(all.total, 3); assert.equal(all.rejected, 2);
  assert.deepEqual(all.rows.map(r => r.id), ['a', 'e', 'b']);
  assert.match(all.rows[0].outcome[0], /not a fill/); assert.match(all.rows[2].outcome[0], /not a fill/);
  assert.match(all.rows[1].outcome[0], /not interpreted/);
  assert.deepEqual(historyView(rows, { symbol: 'EUR/USD' }).rows.map(r => r.id), ['b']);
  assert.deepEqual(historyView(rows, { timeframe: 'M5' }).rows.map(r => r.id), ['a', 'e']);
  assert.deepEqual(historyView(rows, { date: '2026-12-12' }).rows.map(r => r.id), ['b']);
});

test('account panel shows only read-only verification facts, never balances', () => {
  const verified = accountView({ connection: 'VERIFIED / READ-ONLY', identity: '••••7284', mode: 'DEMO', server: 'Exness-MT5Trial', verifiedAt: '2026-12-14T12:00:00.000Z' });
  assert.equal(verified.identification, 'Identified · ••••7284'); assert.equal(verified.mode, 'DEMO'); assert.equal(verified.verified, true);
  const none = accountView({ connection: 'NOT VERIFIED / RESTRICTED', identity: 'WITHHELD', mode: 'UNVERIFIED' });
  assert.equal(none.identification, 'Not identified'); assert.equal(none.mode, 'UNVERIFIED');
  assert.match(accountView(null, { hosted: true }).source, /only in the PC app/);
  for (const view of [verified, none]) assert.deepEqual(Object.keys(view).sort(), ['connection', 'identification', 'mode', 'source', 'verified', 'verifiedAt']);
});

test('system health summary', () => {
  const ok = { state: 'OK' }, down = { state: 'DOWN' }, na = { state: 'N/A' };
  assert.equal(healthView({ app: ok, api: ok, database: na, market: ok }).overall, 'OPERATIONAL');
  assert.equal(healthView({ app: ok, api: ok, database: down, market: ok }).overall, 'DEGRADED');
  assert.equal(healthView({ app: ok, api: down, database: na, market: down }).overall, 'DEGRADED');
  assert.equal(healthView({ app: ok, api: { state: 'UNKNOWN' }, database: na, market: ok }).overall, 'CHECKING');
});

function dashboardFixture({ hidden = false, scanResult, historyStatus = 200, candleRows } = {}) {
  const html = read('index.html');
  const start = html.indexOf('<section class="view" id="view-automation"');
  const end = html.indexOf('<!-- ======= SETTINGS ======= -->', start);
  const dom = new JSDOM(`<body>${html.slice(start, end)}</body>`, { url: 'http://127.0.0.1:8788/app' });
  const doc = dom.window.document;
  Object.defineProperty(doc, 'hidden', { configurable: true, get: () => hidden });
  const calls = [], intervals = [];
  let now = NOW;
  const gran = SD_TIMEFRAMES['15m'];
  const controller = mountSniperDashboard({
    root: doc.getElementById('sniperDashboard'),
    instruments: [{ s: 'XAU/USD', n: 'Gold spot' }, { s: 'EUR/USD', n: 'Euro' }],
    scan: async symbols => { calls.push(['scan', symbols.join()]); return scanResult ?? [buy({ source: '<img src=x onerror=alert(1)>' })]; },
    candles: async (symbol, g, count) => { calls.push(['candles', symbol, g, count]); return { source: 'Deriv public candles', candles: candleRows ?? series(260, gran) }; },
    analyze: analyzeTimeframe,
    request: async (path, options = {}) => {
      calls.push(['request', options.method || 'GET', path]);
      if (path.startsWith('/api/sniper/signals/history')) return { ok: historyStatus === 200, status: historyStatus, json: async () => ({ signals: [{ id: 'h1', symbol: 'XAU/USD', timeframe: 'M5', side: 'BUY', entry: 2650, stop_loss: 2645, tp1: 2660, status: 'ACTIVE', candleCloseAt: NOW - 60000 }], nextBefore: null }) };
      return { ok: true, status: 200, json: async () => ({ ok: true, runtime: 'local' }) };
    },
    account: () => ({ presentation: { connection: 'NOT VERIFIED / RESTRICTED', identity: 'WITHHELD', mode: 'UNVERIFIED' }, bridgeState: 'disconnected' }),
    isHosted: async () => false, now: () => now, storage: null,
    timers: { setInterval: fn => { intervals.push(fn); return intervals.length; }, clearInterval: id => { intervals[id - 1] = null; } }
  });
  const q = k => doc.querySelector(`[data-sd="${k}"]`);
  return { dom, doc, controller, calls, intervals, q, tick: () => intervals.forEach(fn => fn?.()), advance: ms => { now += ms; } };
}
const settle = () => new Promise(r => setTimeout(r, 30));

test('mounted dashboard renders verified values as text and uses only read-only GET requests', async () => {
  const f = dashboardFixture();
  try {
    await f.controller.start(); await settle(); await settle();
    assert.equal(f.q('signalStatus').textContent, 'ANALYSIS COMPLETE');
    assert.equal(f.q('marketState').textContent, 'FRESH DATA');
    assert.match(f.q('price').textContent, /^\d+\.\d+$/);
    assert.equal(f.q('refEntry').textContent, '2650.00');
    assert.match(f.q('levelsDetail').textContent, /not an order/);
    assert.equal(f.q('historyRows').querySelectorAll('tr').length, 1);
    assert.equal(f.doc.querySelector('img'), null, 'provider text is never parsed as HTML');
    assert.match(f.q('signalSource').textContent, /<img src=x/);
    assert.equal(f.q('acctMode').textContent, 'UNVERIFIED');
    assert.equal(f.q('systemStatus').textContent, 'OPERATIONAL');
    const requests = f.calls.filter(c => c[0] === 'request');
    assert.ok(requests.length >= 3);
    for (const [, method, path] of requests) {
      assert.equal(method, 'GET');
      assert.match(path, /^\/api\/(health|sniper\/signals\/(status|snapshot|events\?.*|history\?limit=100.*))$/, 'panel mount may add read-only GETs; still no order path');
    }
    assert.equal(f.calls.filter(c => c[0] === 'scan').length, 1, 'one scan per refresh');
  } finally { f.controller.dispose(); f.dom.window.close(); }
});

test('dashboard shows DATA UNAVAILABLE and records errors when sources fail', async () => {
  const f = dashboardFixture({ scanResult: [], historyStatus: 503, candleRows: [] });
  try {
    await f.controller.start(); await settle(); await settle();
    assert.equal(f.q('marketState').textContent, 'DATA UNAVAILABLE');
    assert.equal(f.q('price').textContent, 'DATA UNAVAILABLE');
    assert.equal(f.q('signalStatus').textContent, 'DATA UNAVAILABLE');
    assert.equal(f.q('refEntry').textContent, '—');
    assert.match(f.q('historyEmpty').textContent, /unavailable/i);
    assert.ok(f.q('errors').querySelectorAll('li').length >= 2);
    assert.notEqual(f.q('systemStatus').textContent, 'OPERATIONAL');
  } finally { f.controller.dispose(); f.dom.window.close(); }
});

test('polling stops when the view is left and never runs while the tab is hidden', async () => {
  const f = dashboardFixture();
  try {
    await f.controller.start(); await settle(); await settle();
    const scans = () => f.calls.filter(c => c[0] === 'scan').length;
    assert.equal(scans(), 1);
    f.advance(30000); f.tick(); await settle();
    assert.equal(scans(), 1, 'no refresh before 60 seconds');
    f.advance(31000); f.tick(); await settle(); await settle();
    assert.equal(scans(), 2, 'refreshes once after 60 seconds');
    f.controller.stop();
    assert.equal(f.intervals.filter(Boolean).length, 0, 'timer cleared on leaving Sniper Entry');
    f.advance(120000); f.tick(); await settle();
    assert.equal(scans(), 2);
  } finally { f.controller.dispose(); f.dom.window.close(); }
  const hidden = dashboardFixture({ hidden: true });
  try {
    await hidden.controller.start(); await settle();
    assert.equal(hidden.calls.filter(c => c[0] === 'scan').length, 0, 'no request while the tab is hidden');
  } finally { hidden.controller.dispose(); hidden.dom.window.close(); }
});

test('the page has exactly one Sniper Entry screen and no execution controls on it', () => {
  const html = read('index.html');
  assert.equal((html.match(/id="view-automation"/g) || []).length, 1);
  assert.equal((html.match(/class="nav-item[^"]*" data-view="automation"/g) || []).length, 1);
  for (const legacy of ['sniperReadOnlyAnalysis', 'sniperExecDeck', 'exnessDemoAutoEntry', 'sniperDemoExecute', 'sniperExecToggle', 'sniperSaveRulesBtn', 'sniperProfitTargetCard'])
    assert.ok(!html.includes(`id="${legacy}"`), legacy + ' removed');
  const start = html.indexOf('<section class="view" id="view-automation"');
  const view = html.slice(start, html.indexOf('<!-- ======= SETTINGS ======= -->', start));
  assert.match(view, /SHELRICKTECK ANALYSIS/);
  assert.doesNotMatch(view, /data-conn|data-side|id="sideBuy"|id="sideSell"|placeOrder|One-Click|1-Click/i);
  // Analysis controls never carry direct order verbs; execution buttons live ONLY in the separated
  // Market Execution panel (data-lc-sec="execution"), which delegates to the shared preview + confirm store.
  const execStart = view.indexOf('data-lc-sec="execution"');
  const execEnd = view.indexOf('</section>', execStart);
  const analysisPart = execStart > 0 ? view.slice(0, execStart) + view.slice(execEnd) : view;
  const buttons = [...analysisPart.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map(m => m[1].replace(/<[^>]+>/g, '').trim());
  for (const label of buttons) assert.doesNotMatch(label, /\b(buy|sell|place|execute|submit|close position|modify)\b/i, label);
  assert.doesNotMatch(view, /type="submit"|data-sd="(submit|placeOrder|closePosition)"/);
  const settings = html.slice(html.indexOf('<section class="view" id="view-settings">'));
  for (const moved of ['id="connGrid"', 'id="botGrid"', 'id="settingsToolPanels"', 'data-conn="mt5"']) assert.ok(settings.includes(moved), moved + ' is in Settings');
  assert.match(html, /id="topBarSwitchBrokerBtn" data-goto="settings" data-goto-section="settingsConnectionsTools"/);
});

test('dashboard modules have no broker, order or HTML-injection path', () => {
  for (const file of ['src/sniperdashboard.js', 'src/sniperdashboardmodel.js']) {
    const src = read(file);
    assert.doesNotMatch(src, /from '\.\/(bridge|localmanual|exnessdemoauto|demosniperui|sniperengine)\.js'/);
    assert.doesNotMatch(src, /innerHTML|insertAdjacentHTML|outerHTML|eval\(|new Function/);
    assert.doesNotMatch(src, /method:\s*'(POST|PUT|PATCH|DELETE)'/);
    assert.doesNotMatch(src, /\/api\/(mt5|deriv|orders?|trade|execute|positions)/);
  }
  const main = read('src/main.js');
  assert.match(main, /automation:\['Sniper Entry','Sniper Command Centre · multi-market signals and independent paper simulation; live execution disabled'\]/);
  assert.doesNotMatch(main, /sniperanalysisui/);
  assert.match(main, /getElementById\('settingsToolPanels'\)/);
  assert.match(main, /if\(sniperDashboardController\)\{ if\(view==='automation'&&!sniperCommand\)void sniperDashboardController\.start\(\); else sniperDashboardController\.stop\(\); \}/);
});

test('history view reads the real durable signal store and its pagination cursor without modifying records', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createSniperSignalStore } = await import('../../server/lib/snipersignalstore.js');
  const { createSniperSignalWorker } = await import('../../server/lib/snipersignalworker.js');
  const { SIGNAL_TIMEFRAMES } = await import('../../server/lib/snipersignalstrategy.js');
  const T = 1800000030000, SOURCE = 'SYNTHETIC TEST FIXTURE — NOT LIVE';
  const catalog = [{ symbol: 'EUR/USD', supported: true, source: SOURCE }];
  const rising = tf => { const step = SIGNAL_TIMEFRAMES[tf], end = Math.floor(T / 1000 / step) * step;
    return Array.from({ length: 260 }, (_, i) => { const p = 100 + i * .1 + i * i * .001 + Math.sin(i / 4) * .01; return { time: end - (259 - i) * step, open: p - .04, high: p + .08, low: p - .08, close: p + .04, volume: 0 }; }); };
  const dir = mkdtempSync(join(tmpdir(), 'sniper-dashboard-history-'));
  const store = createSniperSignalStore(join(dir, 'private.sqlite'), { defaults: { enabled: true, symbols: ['EUR/USD'], timeframes: ['M1', 'M5'], intervalMs: 10000 }, now: () => T });
  const worker = createSniperSignalWorker({ store, catalog, now: () => T, fetchHistory: async (_s, tf) => ({ candles: rising(tf), source: SOURCE }) });
  try {
    for (let i = 0; i < 4; i++) await worker.tick();
    const before = JSON.stringify(store.history());
    const stored = store.history({ limit: 100 });
    assert.ok(stored.length >= 1, 'the real strategy persisted at least one signal');
    const view = historyView(stored);
    assert.equal(view.rejected, 0, 'every durable record passes dashboard validation');
    assert.equal(view.total, stored.length);
    for (const row of view.rows) {
      assert.equal(row.symbol, 'EUR/USD'); assert.ok(['M1', 'M5'].includes(row.timeframe));
      assert.ok(row.entry > 0 && row.sl > 0 && row.tp1 > 0); assert.match(row.outcome[0], /awaiting outcome|not a fill|no outcome inferred/);
    }
    assert.ok(stored.every(r => Number.isSafeInteger(r.historyCursor)), 'pagination cursor shape used by "Load older records"');
    assert.equal(JSON.stringify(store.history()), before, 'reading history never changes stored records');
  } finally { await worker.close(); store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('Settings > Connections & tools is a real settings category and dashboard links open it', async () => {
  const { initSettingsPanels } = await import('../../src/tradingcommand.js');
  const dom = new JSDOM(read('index.html')); const doc = dom.window.document;
  try {
    const panels = initSettingsPanels(doc);
    const tools = doc.getElementById('settingsConnectionsTools');
    assert.equal(tools.hidden, true, 'hidden while another category is selected');
    assert.equal(panels.select('settingsConnectionsTools'), true);
    assert.equal(tools.hidden, false);
    assert.equal(doc.getElementById('settingsConnections').hidden, true);
    assert.ok(tools.querySelector('#connGrid') && tools.querySelector('#botGrid') && tools.querySelector('#settingsToolPanels'));
  } finally { dom.window.close(); }
  const main = read('src/main.js');
  assert.match(main, /const target=g\.dataset\.gotoSection;\n    if\(target\)setTimeout\(\(\)=>\{ if\(\/\^\[A-Za-z\]\[\\w-\]\*\$\/\.test\(target\)\)document\.querySelector\(`#settingsSubnav \[data-set-jump="\$\{target\}"\]`\)\?\.click\(\);/);
});
