/*
 * Manual Trading Centre (src/manual/**, React + TypeScript): the broker-fact
 * risk calculator, ticket validation against broker rules and the bridge caps,
 * and the mounted workstation with its execution discipline:
 *   hosted / disconnected → no execution, no broker calls;
 *   local + verified account → preview → review → explicit confirm → submit →
 *   acknowledged → verified in the refreshed MT5 book; never a retry.
 * The sources are bundled with esbuild (as Vite does) so the shipped code is tested.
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

const dom = new JSDOM('<!doctype html><html><head></head><body><section id="view-trade" class="view active"><div class="view-head">head</div><div id="manualCentreRoot"></div><div id="tradeLegacy"><button id="placeOrderBtn">legacy</button></div></section></body></html>', { url: 'http://127.0.0.1:8788/app', pretendToBeVisual: true });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = false;

const dir = mkdtempSync(join(tmpdir(), 'manual-test-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, [
  `export * from ${JSON.stringify(join(root, 'src/manual/risk.ts'))};`,
  `export * from ${JSON.stringify(join(root, 'src/manual/adapters.ts'))};`,
  `export { ManualStore, MARKETS, DEFAULT_TICKET, DEFAULT_SETTINGS } from ${JSON.stringify(join(root, 'src/manual/store.ts'))};`,
  `export { mountManualCentre } from ${JSON.stringify(join(root, 'src/manual/mount.tsx'))};`
].join('\n'));
const out = join(dir, 'manual.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

/* ------------------------------------------------------------- fixtures */
const NOW = Date.UTC(2026, 11, 15, 9, 0, 0); // Tuesday
const XAU = { brokerSymbol: 'XAUUSDm', digits: 3, point: 0.001, tickSize: 0.001, tickValue: 0.1, tickValueLoss: null, contractSize: 100, volumeMin: 0.01, volumeMax: 200, volumeStep: 0.01,
  stopsLevel: 0, freezeLevel: 0, expirationMode: 15, tradeMode: 4, currencyProfit: 'USD', currencyMargin: 'XAU' };
const EUR = { ...XAU, brokerSymbol: 'EURUSDm', digits: 5, point: 0.00001, tickSize: 0.00001, tickValue: 1, contractSize: 100000, volumeMax: 200, currencyMargin: 'EUR' };
const CAP = { version: 'local-manual-v2', environments: ['demo', 'real'], actions: ['order', 'close', 'pending', 'modify', 'partial_close', 'cancel_pending'],
  orderTypes: ['MARKET', 'BUY_LIMIT', 'SELL_LIMIT', 'BUY_STOP', 'SELL_STOP'], maxLotsPerOrder: 0.1, maxRiskPct: 1, maxDailyLossPct: 3, maxOpenPositions: 1 };
const ACCOUNT = { environment: 'demo', demo: true, currency: 'USD', account_masked: '****3456', server: 'Exness-MT5Trial7', balance: 10000, equity: 10000, margin: 0, margin_free: 10000,
  margin_level: 0, profit: 0, daily_realized_pl: 0, leverage: 200, journal_account_key: 'ab'.repeat(16), entry_fee_configured: true, open_positions_count: 0, pending_orders_count: 0 };
const accountFacts = (over = {}) => M.accountFrom({ ...ACCOUNT, ...over }, NOW);
const quote = (bid, ask, at = NOW) => ({ bid, ask, at, dayHigh: null, dayLow: null, changePct: null, source: 'bridge' });
const ticket = (over = {}) => ({ ...M.DEFAULT_TICKET, ...over });

/* ------------------------------------------------------------- pure risk maths */
test('money at the stop uses the broker tick size and tick value (no fixed pip values)', () => {
  assert.equal(M.moneyPerLot(EUR, 0.0020), 200, 'EURUSD: 20 pips = 200 ticks × $1');
  assert.equal(Math.round(M.moneyPerLot(XAU, 10)), 1000, 'XAUUSD: $10 move = 10 000 ticks × $0.10');
  assert.equal(M.moneyPerLot({ ...XAU, tickValue: null }, 10), null, 'a missing broker fact is unavailable, never guessed');
  assert.equal(M.floorToStep(0.0399999, 0.01), 0.03);
  assert.equal(M.floorToStep(0.04, 0.01), 0.04);
  assert.equal(M.decimalsOf(0.00001), 5);
  assert.deepEqual(M.tpLadder('BUY', 2650.3, 2640.3, XAU, 3), [2670.3, 2680.3, 2690.3]);
  assert.deepEqual(M.tpLadder('SELL', 1.1, 1.102, EUR, 5), [1.096, 1.094, 1.092]);
});

test('position sizing: the chosen % with the bridge cost reserve, floored to the step, inside the broker and bridge caps', () => {
  const account = accountFacts();
  const r = M.calcRisk({ side: 'BUY', entry: 2650.3, sl: 2640.3, tp: 2680.3, lots: null, riskPct: 0.5, spec: XAU, account, capability: CAP });
  assert.equal(r.available, true);
  assert.equal(Math.round(r.lossPerLot), 1000);
  assert.equal(r.recommendedLots, 0.04, '$50 / ($1000 × 1.25) = 0.04 lots');
  assert.equal(r.maxLots, 0.08, 'the 1% bridge cap with its reserve allows 0.08 lots here');
  assert.ok(Math.abs(r.rr - 3) < 1e-9);
  assert.ok(Math.abs(r.riskPct - 0.4) < 1e-9 && Math.abs(r.bufferedRiskPct - 0.5) < 1e-9);
  const big = M.calcRisk({ side: 'BUY', entry: 1.1, sl: 1.098, tp: 1.106, lots: null, riskPct: 5, spec: EUR, account, capability: CAP });
  assert.equal(big.recommendedLots, 0.1, 'never above the 0.10-lot bridge cap');
  assert.match(big.notes.join(' '), /above the bridge hard cap of 1%/);
  assert.equal(M.calcRisk({ side: 'BUY', entry: 1.1, sl: 1.102, tp: 1.2, lots: 0.1, riskPct: 1, spec: EUR, account, capability: CAP }).available, false, 'stop on the wrong side');
  assert.equal(M.calcRisk({ side: 'BUY', entry: 1.1, sl: 1.09, tp: 1.2, lots: 0.1, riskPct: 1, spec: null, account, capability: CAP }).available, false);
});

function validate(over = {}) {
  const t = ticket({ side: 'BUY', type: 'MARKET', lots: '0.04', sl: '2640.300', tp1: '2680.300', ...over.ticket });
  const q = over.quote ?? quote(2650.1, 2650.3);
  const spec = over.spec === undefined ? XAU : over.spec;
  const account = over.account ?? accountFacts();
  const capability = over.capability === undefined ? CAP : over.capability;
  const risk = M.calcRisk({ side: t.side, entry: M.referencePrice(t, q), sl: M.num(t.sl), tp: M.selectedTp(t), lots: M.num(t.lots), riskPct: M.effectiveRiskPct(t), spec, account, capability });
  return M.validateTicket({ ticket: t, quote: q, spec, account, capability, settings: M.DEFAULT_SETTINGS, positions: over.positions ?? [], pending: over.pending ?? [], risk, now: over.now ?? NOW, category: 'Metals' });
}

test('ticket validation: a protected market ticket passes; each broker or bridge rule is reported in plain words', () => {
  assert.deepEqual(validate().errors, []);
  const has = (v, re) => assert.ok(v.errors.some(e => re.test(e)), re + ' in ' + JSON.stringify(v.errors));
  has(validate({ capability: null }), /PC-local app/);
  has(validate({ ticket: { sl: '' } }), /stop-loss is required/);
  has(validate({ ticket: { sl: '2655.000' } }), /stop-loss must be below the entry/);
  has(validate({ ticket: { lots: '0.005' } }), /below the broker minimum/);
  has(validate({ ticket: { lots: '0.015' } }), /multiple of the broker step/);
  has(validate({ ticket: { lots: '0.2' } }), /bridge cap of 0.1/);
  has(validate({ ticket: { lots: '0.09' } }), /above the bridge cap of 1%/);
  has(validate({ ticket: { tp1: '2660.300' } }), /requires at least 2.0/);
  has(validate({ ticket: { sl: '2640.3005' } }), /not on the broker price grid/);
  has(validate({ quote: quote(2650.1, 2650.3, NOW - 120000) }), /No fresh broker bid\/ask/);
  has(validate({ account: accountFacts({ daily_realized_pl: -300 }) }), /reached the bridge's 3% daily limit/);
  has(validate({ account: accountFacts({ entry_fee_configured: false }) }), /Round-trip fees are not configured/);
  has(validate({ positions: [{ ticket: 1 }] }), /allows 1 open position or pending order/);
  has(validate({ account: accountFacts({ environment: 'real', demo: false }), capability: { ...CAP, environments: ['demo'] } }), /mode is not enabled/);
});

test('pending validation: trigger side vs the live price, expiry rules from the broker expiration mode, v2 capability', () => {
  const p = (over) => validate({ ticket: { type: 'LIMIT', entry: '2645.000', sl: '2635.000', tp1: '2675.000', lots: '0.04', ...over } });
  assert.deepEqual(p({}).errors, []);
  assert.equal(p({}).orderType, 'BUY_LIMIT');
  assert.equal(p({}).expiresAt, null, 'good till cancelled');
  assert.ok(p({ entry: '2655.000', sl: '2645.000', tp1: '2685.000' }).errors.some(e => /BUY LIMIT must be below the current ask/.test(e)));
  assert.ok(validate({ ticket: { type: 'STOP', entry: '2645.000', sl: '2635.000', tp1: '2675.000' } }).errors.some(e => /BUY STOP must be above the current ask/.test(e)));
  assert.ok(validate({ spec: { ...XAU, expirationMode: 4 }, ticket: { type: 'LIMIT', entry: '2645.000', sl: '2635.000', tp1: '2675.000' } }).errors.some(e => /good-till-cancelled/.test(e)));
  const at = new Date(NOW + 2 * 3600000).toISOString().slice(0, 16);
  assert.equal(p({ expiry: 'CUSTOM', expiryAt: at + 'Z' }).expiresAt, Math.floor((NOW + 2 * 3600000) / 1000));
  assert.ok(p({ expiry: 'CUSTOM', expiryAt: new Date(NOW + 40 * 86400000).toISOString() }).errors.some(e => /at most 30 days/.test(e)));
  assert.ok(validate({ capability: { ...CAP, actions: ['order', 'close'] }, ticket: { type: 'LIMIT', entry: '2645.000', sl: '2635.000', tp1: '2675.000' } }).errors.some(e => /local-manual-v2/.test(e)));
});

test('modify only tightens; partial close keeps a broker-valid remainder', () => {
  const pos = { ticket: 7, symbol: 'XAUUSDm', side: 'BUY', volume: 0.05, entry: 2640, current: 2652, sl: 2630, tp: 2670 };
  const q = quote(2652, 2652.2);
  assert.deepEqual(M.validateModify(pos, 2641, 2675, q, XAU), []);
  assert.ok(M.validateModify(pos, 2625, 2675, q, XAU).some(e => /only allows moving the stop-loss toward profit/.test(e)));
  assert.ok(M.validateModify(pos, null, 2675, q, XAU).some(e => /cannot be removed/.test(e)));
  assert.ok(M.validateModify(pos, 2653, 2675, q, XAU).some(e => /losing side/.test(e)));
  assert.deepEqual(M.validatePartial(pos, 0.02, XAU), []);
  assert.ok(M.validatePartial(pos, 0.05, XAU).some(e => /smaller than the position/.test(e)));
  assert.ok(M.validatePartial({ ...pos, volume: 0.015 }, 0.01, XAU).some(e => /remaining/.test(e)));
});

test('bridge adapters read the real reply shapes and turn codes into plain words', () => {
  const spec = M.specFromQuote({ symbol: 'XAUUSDm', digits: 3, point: 0.001, tick_size: 0.001, tick_value: 0.1, volume_min: 0.01, volume_max: 200, volume_step: 0.01, trade_stops_level: 0, trade_freeze_level: 0, expiration_mode: 15, trade_mode: 4 });
  assert.equal(spec.tickValue, 0.1); assert.equal(spec.stopsLevel, 0); assert.equal(spec.expirationMode, 15);
  assert.equal(M.parsePositions({ type: 'error' }), null);
  assert.equal(M.parsePositions({ type: 'positions', list: [{ ticket: 5, side: 'BUY', volume: 0.01, price: 2650, sl: 0, tp: 0, symbol: 'XAUUSDm', time: NOW / 1000 }] })[0].sl, null, 'a zero SL is "none", not a price');
  assert.equal(M.parsePending({ type: 'pending_orders', list: [{ ticket: 9, side: 'SELL', order_type: 'SELL_LIMIT', price_open: 2660, volume: 0.01, time_expiration: 0 }] })[0].expiresAt, null);
  assert.match(M.errorText({ code: 'STOP_RISK_INCREASE_FORBIDDEN', message: 'STOP_RISK_INCREASE_FORBIDDEN' }).message, /toward profit/);
  assert.equal(M.accountFrom({ ...ACCOUNT, journal_account_key: 'not-hex' }, NOW).bindingKey, null);
});

/* ------------------------------------------------------------- mounted workstation */
function makeDeps(over = {}) {
  let now = NOW;
  const intervals = [];
  const calls = { quotes: [], previewOrder: [], placeOrder: [], closeOrder: [], previewPending: [], placePending: [], management: [], history: [], positions: 0, deals: 0, refresh: 0, audit: [] };
  const book = { positions: [], pending: [] };
  const quotes = {
    XAUUSD: { requested_symbol: 'XAUUSD', symbol: 'XAUUSDm', bid: 2650.1, ask: 2650.3, digits: 3, point: 0.001, tick_size: 0.001, tick_value: 0.1, volume_min: 0.01, volume_max: 200, volume_step: 0.01, trade_stops_level: 0, trade_freeze_level: 0, expiration_mode: 15, trade_mode: 4 },
    EURUSD: { requested_symbol: 'EURUSD', symbol: 'EURUSDm', bid: 1.1, ask: 1.10008, digits: 5, point: 0.00001, tick_size: 0.00001, tick_value: 1, volume_min: 0.01, volume_max: 200, volume_step: 0.01, trade_stops_level: 0, trade_freeze_level: 0, expiration_mode: 15, trade_mode: 4 },
    USTEC: { requested_symbol: 'USTEC', symbol: 'USTECm', bid: 21000, ask: 21001, digits: 2, point: 0.01, tick_size: 0.01, tick_value: 0.01, volume_min: 0.01, volume_max: 100, volume_step: 0.01, trade_stops_level: 0, trade_freeze_level: 0, expiration_mode: 15, trade_mode: 4 }
  };
  const state = { status: 'connected', brokerType: 'mt5', account: { ...ACCOUNT }, capability: CAP, localApp: true, hosted: false, ...over.state };
  const bridge = {
    status: () => state.status,
    quotes: async (syms) => { calls.quotes.push(syms); return { type: 'quotes', quotes: syms.filter(s => quotes[s]).map(s => ({ ...quotes[s], time: Math.floor(now / 1000), time_msc: now })), unresolved: syms.filter(s => !quotes[s]).map(s => ({ requested: s, message: 'No MT5 symbol ' + s })) }; },
    positions: async () => { calls.positions++; return { type: 'positions', list: book.positions }; },
    pending: async () => ({ type: 'pending_orders', list: book.pending }),
    deals: async () => { calls.deals++; return { type: 'deals_history', deals: [] }; },
    history: async (symbol, tf, count) => { calls.history.push([symbol, tf, count]); return { type: 'history', symbol, timeframe: tf, candles: Array.from({ length: 60 }, (_, i) => ({ time: Math.floor(now / 1000) - (61 - i) * 900, open: 2600 + i, high: 2602 + i, low: 2598 + i, close: 2601 + i, volume: 10 })) }; },
    previewOrder: async (o) => { calls.previewOrder.push(o); return { type: 'order_preview', preview_id: 'preview-0123456789abcdef', environment: o.environment, demo: o.environment === 'demo', side: o.side, symbol: o.symbol, lots: o.lots, price: 2650.3, sl: o.sl, tp: o.tp, risk_amount: 50, risk_pct: 0.5, reward_amount: 120, rr: 3, margin: 53, currency: 'USD', local_manual: true, manual_only: true }; },
    placeOrder: async (o) => { calls.placeOrder.push(o); return { type: 'filled', ticket: 4242, price: 2650.35, slippage: 0.05, lots: o.lots, environment: o.environment, demo: true }; },
    closeOrder: async (o) => { calls.closeOrder.push(o); return { type: 'closed', ticket: o.ticket, price: 2655 }; },
    previewPending: async (o) => { calls.previewPending.push(o); return { type: 'pending_preview', preview_id: 'pending-0123456789abcdef', environment: o.environment, order_type: o.orderType, symbol: o.symbol, lots: o.lots, entry_price: o.entryPrice, sl: o.sl, tp: o.tp, expiration: 0, risk_amount: 40, risk_pct: 0.4, currency: 'USD', local_manual: true }; },
    placePending: async (o) => { calls.placePending.push(o); return { type: 'pending_placed', ticket: 777, order_type: o.orderType, entry_price: o.entryPrice }; },
    management: async (stage, payload) => {
      calls.management.push([stage, payload]);
      if (stage === 'preview') return { type: 'management_result', ok: true, request_id: 'r'.repeat(32), data: { intent_id: 'intent-'.padEnd(43, 'x'), order_sent: false, request: { price: 2652 }, position_side: 'BUY' } };
      return { type: 'management_result', ok: true, request_id: 's'.repeat(32), data: { status: 'ACKNOWLEDGED', code: 'BROKER_DONE' } };
    },
    ...over.bridge
  };
  const deps = {
    instruments: [{ s: 'XAU/USD', n: 'Gold', d: 2, deriv: 'frxXAUUSD' }, { s: 'EUR/USD', n: 'Euro / US Dollar', d: 5, deriv: 'frxEURUSD' }, { s: 'NAS100', n: 'Nasdaq 100', d: 2 }],
    feedQuote: (sym) => (sym === 'EUR/USD' ? { price: 1.1, bid: null, ask: null, at: now } : { price: null, bid: null, ask: null, at: 0 }),
    canAnalyze: () => false,
    analyze: async () => { throw new Error('not used'); },
    dailyCandles: async () => ({ candles: [], source: 'none' }),
    bridge,
    account: () => state.account, brokerType: () => state.brokerType, capability: () => state.capability, localApp: () => state.localApp, hosted: () => state.hosted,
    snapshotFailed: () => false,
    refreshAccount: async () => { calls.refresh++; },
    audit: (action, detail) => calls.audit.push([action, detail]),
    notify: () => {}, openConnections: () => {},
    storage: null,
    now: () => now,
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    clearInterval: (id) => { if (intervals[id - 1]) intervals[id - 1].fn = () => {}; },
    setTimeout: (fn) => { fn(); return 0; }
  };
  return { deps, calls, book, quotes, state, advance: (ms) => { now += ms; }, tick: (ms) => { for (const it of intervals) if (it.ms === ms) it.fn(); } };
}
const settle = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 0)); };
const click = (el) => el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
const host = () => document.getElementById('manualCentreRoot');

test('hosted page: read-only workstation, explicit notice, no broker calls, execution controls carry data-mtc-exec', async () => {
  const f = makeDeps({ state: { hosted: true, status: 'not_running', brokerType: null, account: null, capability: null, localApp: false } });
  const mc = M.mountManualCentre(host(), f.deps);
  try {
    mc.start(); await settle();
    assert.equal(document.getElementById('tradeLegacy').hidden, true);
    assert.ok(document.getElementById('view-trade').classList.contains('mtc-host'));
    assert.match(host().textContent, /analysis-only/);
    const place = host().querySelector('.mtc-place');
    assert.equal(place.dataset.mtcExec, 'order');
    assert.ok(place.classList.contains('blocked'));
    assert.equal(place.hasAttribute('disabled'), false, 'React never owns `disabled` on execution controls (the release policy does)');
    assert.equal(f.calls.quotes.length + f.calls.positions + f.calls.history.length, 0, 'no bridge traffic from a hosted page');
    click(place); await settle();
    assert.equal(f.calls.previewOrder.length, 0);
    assert.match(host().querySelector('.mtc-dialog').textContent, /analysis-only/);
    assert.equal(host().querySelectorAll('.mtc-wl li').length, 19);
  } finally { mc.dispose(); }
  assert.equal(document.getElementById('tradeLegacy').hidden, false);
});

test('local + verified DEMO: broker quotes with alias resolution, preview → review → confirm → acknowledged → verified in MT5', async () => {
  const f = makeDeps();
  const mc = M.mountManualCentre(host(), f.deps);
  const store = mc.store();
  try {
    mc.start(); await settle();
    assert.equal(f.calls.quotes[0].length, 19);
    assert.ok(f.calls.quotes[0].includes('NAS100'));
    f.tick(2000); await settle();
    assert.ok(f.calls.quotes[1].includes('USTEC'), 'an unresolved name moves on to the next broker alias');
    const s0 = store.getSnapshot();
    assert.equal(s0.rows.find(r => r.display === 'NAS100').bridgeSymbol, 'USTECm');
    assert.equal(s0.selected.display, 'XAUUSD');
    assert.equal(s0.selected.status, 'LIVE');
    assert.equal(s0.selected.spec.tickValue, 0.1);
    assert.ok(f.calls.history.some(([s, tf]) => s === 'XAUUSD' || s === 'XAUUSDm'), 'chart candles come from the MT5 terminal');
    assert.equal(s0.executionReady, true);

    store.setTicket({ side: 'BUY', type: 'MARKET', sl: '2640.300', tp1: '2680.300' });
    store.applyRecommendedLots();
    assert.equal(store.getSnapshot().ticket.lots, '0.04');
    assert.deepEqual(store.getSnapshot().validation.errors, []);
    await settle();
    click(host().querySelector('.mtc-place')); await settle();
    assert.equal(f.calls.previewOrder.length, 1);
    assert.deepEqual({ ...f.calls.previewOrder[0] }, { environment: 'demo', symbol: 'XAUUSDm', sl: 2640.3, tp: 2680.3, lots: 0.04, volume: 0, strictMinVolume: false, side: 'BUY' });
    const dlg = host().querySelector('.mtc-dialog');
    assert.match(dlg.textContent, /Risk at stop \(bridge\)50\.00 USD · 0\.50% of equity/);
    assert.equal(f.calls.placeOrder.length, 0, 'the preview sends nothing');
    // DEMO confirmation tick-box is on by default.
    click(dlg.querySelector('.mtc-dialog footer [data-mtc-exec="order"]')); await settle();
    assert.equal(f.calls.placeOrder.length, 0, 'no send without the tick-box');
    store.setLiveAck(true); await settle();
    click(host().querySelector('.mtc-dialog footer [data-mtc-exec="order"]')); await settle();
    assert.equal(f.calls.placeOrder.length, 1);
    const sent = f.calls.placeOrder[0];
    assert.equal(sent.previewId, 'preview-0123456789abcdef'); assert.equal(sent.manualConfirmed, true); assert.ok(sent.intentId.length >= 16); assert.equal(sent.direct, undefined);
    let s = store.getSnapshot();
    assert.equal(s.flow.stage, 'acknowledged');
    assert.equal(s.execLog[0].status, 'ACKNOWLEDGED');
    assert.equal(s.execLog[0].slippage, 0.05);
    // The refreshed MT5 book shows the ticket → verified.
    f.book.positions = [{ ticket: 4242, symbol: 'XAUUSDm', side: 'BUY', volume: 0.04, price: 2650.35, current_price: 2650.4, sl: 2640.3, tp: 2680.3, profit: 0.2, magic: 1 }];
    f.tick(5000); await settle();
    s = store.getSnapshot();
    assert.equal(s.execLog[0].status, 'BROKER_CONFIRMED');
    assert.equal(s.flow.stage, 'confirmed');
    assert.ok(f.calls.audit.some(([a]) => a === 'MANUAL_ORDER'));
    assert.ok(s.audit.every(a => !/3456\d|login/i.test(a.account)), 'the audit keeps the masked account only');
    store.closeFlow();
    // One exposure account-wide: a second entry is refused locally.
    assert.ok(store.getSnapshot().validation.errors.some(e => /1 open position or pending order/.test(e)));
  } finally { mc.dispose(); }
});

test('a REAL review needs its own tick-box, an expired preview sends nothing, and a symbol switch clears the levels', async () => {
  const f = makeDeps({ state: { account: { ...ACCOUNT, environment: 'real', demo: false } } });
  const mc = M.mountManualCentre(host(), f.deps);
  const store = mc.store();
  try {
    mc.start(); await settle();
    assert.match(host().textContent, /REAL ACCOUNT/);
    store.setSettings({ confirmDemo: false });
    store.setTicket({ sl: '2640.300', tp1: '2680.300', lots: '0.04' });
    await store.reviewOrder(); await settle();
    assert.equal(store.getSnapshot().flow.liveAck, false, 'REAL always needs the tick-box');
    assert.ok(host().querySelector('.mtc-dialog.real'));
    assert.match(host().querySelector('.mtc-dialog').textContent, /REAL-money order/);
    store.setLiveAck(true);
    f.advance(31000);
    await store.confirm(); await settle();
    assert.equal(f.calls.placeOrder.length, 0);
    assert.match(store.getSnapshot().flow.message, /expired/);
    store.closeFlow();
    store.select('EURUSD');
    const t = store.getSnapshot().ticket;
    assert.equal(t.sl + t.tp1 + t.lots, '', 'levels belong to one instrument');
  } finally { mc.dispose(); }
});

test('pending orders go through preview_pending → confirm → place_pending with the preview id; GTC by default', async () => {
  const f = makeDeps();
  const mc = M.mountManualCentre(host(), f.deps);
  const store = mc.store();
  try {
    mc.start(); await settle();
    store.setTicket({ type: 'LIMIT', entry: '2645.000', sl: '2635.000', tp1: '2675.000', lots: '0.04' });
    await settle();
    assert.equal(host().querySelector('.mtc-place').dataset.mtcExec, 'pending');
    await store.reviewOrder();
    assert.equal(f.calls.previewPending.length, 1);
    assert.equal(f.calls.previewPending[0].orderType, 'BUY_LIMIT');
    assert.equal(f.calls.previewPending[0].entryPrice, 2645);
    assert.match(store.getSnapshot().flow.lines.map(l => l.value).join(' '), /Good till cancelled/);
    store.setLiveAck(true);
    await store.confirm();
    assert.equal(f.calls.placePending.length, 1);
    assert.equal(f.calls.placePending[0].previewId, 'pending-0123456789abcdef');
    assert.equal(store.getSnapshot().execLog[0].status, 'ACKNOWLEDGED');
  } finally { mc.dispose(); }
});

test('management actions use the ordermanagement contract: exact ticket, binding, intent from the preview, no retry', async () => {
  const f = makeDeps();
  f.book.positions = [{ ticket: 55, symbol: 'XAUUSDm', side: 'BUY', volume: 0.05, price: 2640, current_price: 2652, sl: 2630, tp: 2670, profit: 60, magic: 1 }];
  f.book.pending = [{ ticket: 66, symbol: 'XAUUSDm', side: 'SELL', order_type: 'SELL_LIMIT', price_open: 2670, volume: 0.02, sl: 2680, tp: 2640, time_expiration: 0 }];
  const mc = M.mountManualCentre(host(), f.deps);
  const store = mc.store();
  try {
    mc.start(); await settle();
    const pos = store.getSnapshot().positions.items[0];
    await store.reviewManagement('modify', pos, { sl: 2641, tp: 2675 });
    const [stage, payload] = f.calls.management[0];
    assert.equal(stage, 'preview');
    assert.deepEqual(payload, { action: 'modify_position', environment: 'demo', ticket: 55, binding: 'ab'.repeat(16), sl: 2641, tp: 2675 });
    store.setLiveAck(true);
    await store.confirm();
    const [st2, sub] = f.calls.management[1];
    assert.equal(st2, 'submit');
    assert.equal(sub.intent_id, 'intent-'.padEnd(43, 'x'), 'the submit uses the preview intent');
    assert.equal(sub.confirmed, true);
    assert.equal(store.getSnapshot().execLog[0].status, 'ACKNOWLEDGED');
    store.closeFlow();

    await store.reviewManagement('partial_close', pos, { lots: 0.02 });
    assert.deepEqual(f.calls.management[2][1], { action: 'partial_close', environment: 'demo', ticket: 55, binding: 'ab'.repeat(16), lots: 0.02 }, 'the position volume used for verification is not sent');
    store.setLiveAck(true); await store.confirm();
    assert.equal('positionVolume' in f.calls.management[3][1], false);
    store.closeFlow();

    const ord = store.getSnapshot().pending.items[0];
    await store.reviewManagement('cancel_pending', ord, {});
    assert.deepEqual(f.calls.management[4][1], { action: 'cancel_pending', environment: 'demo', ticket: 66, binding: 'ab'.repeat(16) });
    store.closeFlow();
    assert.equal(store.getSnapshot().execLog[0].status, 'CANCELLED', 'cancelling at review is logged and nothing is sent');

    // A broker rejection on submit is reported once; nothing is retried.
    f.deps.bridge.management = async (stage2, p2) => { f.calls.management.push([stage2, p2]); if (stage2 === 'preview') return { type: 'management_result', ok: true, request_id: 'x', data: { intent_id: 'i'.repeat(43), order_sent: false, request: {} } }; return { type: 'management_result', ok: true, request_id: 'y', data: { status: 'REJECTED', code: 'BROKER_REJECTED_NO_RETRY' } }; };
    const n = f.calls.management.length;
    await store.reviewManagement('modify', pos, { sl: 2641, tp: 2675 });
    store.setLiveAck(true); await store.confirm();
    assert.equal(f.calls.management.length, n + 2);
    assert.equal(store.getSnapshot().execLog[0].status, 'REJECTED');
    assert.match(store.getSnapshot().flow.message, /Nothing was retried/);
  } finally { mc.dispose(); }
});

test('an unclear send outcome is UNKNOWN, never retried, and the book is re-read', async () => {
  const f = makeDeps({ bridge: { placeOrder: async () => { throw Object.assign(new Error('MT5 outcome unverified'), { code: 'BROKER_OUTCOME_UNKNOWN' }); } } });
  const mc = M.mountManualCentre(host(), f.deps);
  const store = mc.store();
  try {
    mc.start(); await settle();
    store.setTicket({ sl: '2640.300', tp1: '2680.300', lots: '0.04' });
    await store.reviewOrder(); store.setLiveAck(true);
    const before = f.calls.positions;
    await store.confirm(); await settle();
    assert.equal(store.getSnapshot().execLog[0].status, 'UNKNOWN');
    assert.match(store.getSnapshot().flow.message, /Nothing was retried/);
    assert.ok(f.calls.positions > before);
  } finally { mc.dispose(); }
});

test('wiring: page root, legacy fallback, release-policy selectors and the v2 local controls', () => {
  const html = read('index.html');
  /* The Manual Trading Centre IS the MT5 broker workstation: visible by default (its mode is the
     verified DEMO or REAL account), first in #view-trade, and no paper workstation root remains. */
  const tradeHtml = html.slice(html.indexOf('id="view-trade"'), html.indexOf('id="tradeLegacy"'));
  assert.match(tradeHtml, /id="manualCentreRoot"/, 'broker workstation root in the trade view');
  assert.doesNotMatch(tradeHtml, /id="manualCentreRoot"[^>]*hidden/, 'broker workstation shown by default, not behind a toggle');
  assert.doesNotMatch(tradeHtml, /paperCentreRoot|PAPER TRADING MODE/, 'no paper trading mode on the Manual Trading Centre page');
  assert.ok(tradeHtml.indexOf('id="manualCentreRoot"') < tradeHtml.indexOf('id="autoTradeRoot"'), 'broker workstation comes before the automatic-trading panel');
  assert.doesNotMatch(read('src/main.js'), /ensurePaperCentre|mountPaperCentre/, 'main.js no longer mounts a paper centre on the trade page');
  assert.match(read('src/main.js'), /let paperHub=null, settingsCentre=null, mt5WorkstationOpen=true;/, 'broker workstation starts open as the Manual Trading Centre');
  const main = read('src/main.js');
  assert.match(main, /import \{mountManualCentre\} from '\.\/manual\/mount\.tsx';/);
  assert.match(main, /management:\(stage,payload\)=>bridge\.localManagementCommand\(stage,payload\)/);
  assert.match(main, /if\(manualCentre&&view!=='trade'\)manualCentre\.stop\(\);/);
  const rp = read('src/releasepolicy.js');
  assert.match(rp, /'\[data-mtc-exec\]'/);
  assert.match(rp, /'preview_pending', 'place_pending'/);
  const lm = read('src/localmanual.js');
  for (const a of ['order', 'close', 'pending', 'modify', 'partial_close', 'cancel_pending']) assert.match(lm, new RegExp(`\\[data-mtc-exec="${a}"\\]`));
  const src = ['Ticket', 'Book', 'Review'].map(n => read('src/manual/components/' + n + '.tsx')).join('\n');
  for (const m of src.matchAll(/<button[^>]*data-mtc-exec[^>]*>/g)) assert.doesNotMatch(m[0], /\sdisabled[=\s>]/, 'no React disabled prop on ' + m[0].slice(0, 80));
});
