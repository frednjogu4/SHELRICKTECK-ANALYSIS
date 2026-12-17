/*
 * Trading & Portfolio (src/portfolio/**): the single engine, the shared broker book and the
 * seven pages, checked against broker-shaped records (the reply formats of bridge/mt5_bridge.py).
 *
 *   K1/K2  no duplicate orders / positions (one row per broker ticket; a position is never an order)
 *   K3     no DEMO/REAL or cross-account mixing (scope change clears; foreign rows are refused)
 *   K4/K5  floating P/L (open positions only) and realized P/L (exit deals only) are exact
 *   K6/K7  order lifecycle (MT5 ORDER_STATE_*) and position lifecycle (open → partial → closed)
 *   K8     reconciliation of the account snapshot against the lists
 *   K9     filters, CSV, navigation hooks;  K10 management goes through the single execution store
 *   K11    reports (analytics, risk) from the same records
 * The sources are bundled with esbuild (as Vite does) so the shipped code is what is tested.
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

const PAGES = ['overview', 'positions', 'orders', 'history', 'risk', 'analytics', 'accounts'];
const dom = new JSDOM('<!doctype html><html><head></head><body>' + PAGES.map(p => `<section class="view" id="pf-${p}"><div data-portfolio-page="${p}"></div></section>`).join('') + '</body></html>', { url: 'http://127.0.0.1:8788/app' });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = false;

const dir = mkdtempSync(join(tmpdir(), 'portfolio-test-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, [
  `export * from ${JSON.stringify(join(root, 'src/portfolio/engine.ts'))};`,
  `export { PortfolioStore, HISTORY_DAYS } from ${JSON.stringify(join(root, 'src/portfolio/store.ts'))};`,
  `export { mountPortfolio, createPortfolioStore } from ${JSON.stringify(join(root, 'src/portfolio/mount.tsx'))};`,
  `export { createManualStore } from ${JSON.stringify(join(root, 'src/manual/mount.tsx'))};`,
  `export { parseDeals, parsePositions, parsePending, accountFrom } from ${JSON.stringify(join(root, 'src/manual/adapters.ts'))};`
].join('\n'));
const out = join(dir, 'portfolio.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

/* ------------------------------------------------------------- broker-shaped fixtures */
const NOW = Date.UTC(2026, 11, 15, 9, 0, 0); // Tuesday 09:00 UTC
const H = 3_600_000;
const sec = (ms) => Math.floor(ms / 1000);
const KEY = 'ab'.repeat(16);
const OTHER_KEY = 'cd'.repeat(16);
const CAP = { version: 'local-manual-v2', environments: ['demo', 'real'], actions: ['order', 'close', 'pending', 'modify', 'partial_close', 'cancel_pending'],
  orderTypes: ['MARKET', 'BUY_LIMIT', 'SELL_LIMIT', 'BUY_STOP', 'SELL_STOP'], maxLotsPerOrder: 0.1, maxRiskPct: 1, maxDailyLossPct: 3, maxOpenPositions: 1 };
const ACCOUNT = { environment: 'demo', demo: true, currency: 'USD', account_masked: '****3456', server: 'Exness-MT5Trial7', balance: 10000, equity: 10012.5, margin: 50,
  margin_free: 9962.5, margin_level: 20025, profit: 12.5, daily_realized_pl: 4.93, leverage: 200, journal_account_key: KEY, entry_fee_configured: true,
  open_positions_count: 2, pending_orders_count: 1, margin_so_call: 60, margin_so_so: 0, ts: sec(NOW) };
const POS = (over = {}) => ({ ticket: 501, journal_account_key: KEY, symbol: 'XAUUSDm', side: 'BUY', volume: 0.02, price: 2640, current_price: 2646, profit: 12, swap: -0.5,
  commission: -0.14, fee: 0, net_profit: 11.36, costs_verified: true, sl: 2635, tp: 2660, time: sec(NOW - 2 * H), magic: 0, comment: '', ...over });
const POSITIONS = () => ({ type: 'positions', list: [
  POS(),
  POS({ ticket: 502, symbol: 'EURUSDm', side: 'SELL', volume: 0.1, price: 1.1, current_price: 1.0995, profit: 0.5, swap: 0, commission: -0.7, net_profit: -0.2, sl: 0, tp: 1.09, time: sec(NOW - 5 * H) }),
  POS() // the same ticket twice in one reply: one position
] });
const ORDER = (over = {}) => ({ ticket: 601, symbol: 'XAUUSDm', order_type: 'BUY_LIMIT', side: 'BUY', volume: 0.01, price_open: 2600, sl: 2590, tp: 2650, time_setup: sec(NOW - 3 * H),
  time_expiration: 0, comment: '', state: 'PLACED', volume_initial: 0.01, ...over });
const PENDING = () => ({ type: 'pending_orders', journal_account_key: KEY, list: [ORDER()] });
const DEAL = (over) => ({ order: 0, fee: 0, swap: 0, commission: 0, profit: 0, comment: '', reason: '', entry_costs_included: false, ...over });
const DEALS = (over = {}) => ({ type: 'deals_history', journal_account_key: KEY, truncated: false, days: 90, deals: [
  DEAL({ deal: 9001, position_id: 401, symbol: 'XAUUSDm', side: 'BUY', entry_kind: 'IN', volume: 0.02, price: 2600, commission: -0.14, net_profit: -0.14, time: sec(NOW - 72 * H), reason: '3' }),
  DEAL({ deal: 9002, position_id: 401, symbol: 'XAUUSDm', side: 'SELL', entry_kind: 'OUT', volume: 0.02, price: 2610, profit: 20, commission: -0.28, swap: -1, net_profit: 18.72, time: sec(NOW - 48 * H), reason: '5', entry_costs_included: true }),
  DEAL({ deal: 9002, position_id: 401, symbol: 'XAUUSDm', side: 'SELL', entry_kind: 'OUT', volume: 0.02, price: 2610, profit: 20, commission: -0.28, swap: -1, net_profit: 18.72, time: sec(NOW - 48 * H), reason: '5', entry_costs_included: true }),
  DEAL({ deal: 9003, position_id: 402, symbol: 'EURUSDm', side: 'SELL', entry_kind: 'IN', volume: 0.1, price: 1.1, commission: -0.35, net_profit: -0.35, time: sec(NOW - 24 * H), reason: '0' }),
  DEAL({ deal: 9004, position_id: 402, symbol: 'EURUSDm', side: 'BUY', entry_kind: 'OUT', volume: 0.1, price: 1.102, profit: -20, commission: -0.7, net_profit: -20.7, time: sec(NOW - 20 * H), reason: '4', entry_costs_included: true }),
  DEAL({ deal: 9005, position_id: 501, symbol: 'XAUUSDm', side: 'BUY', entry_kind: 'IN', volume: 0.03, price: 2640, commission: -0.21, net_profit: -0.21, time: sec(NOW - 2 * H), reason: '3' }),
  DEAL({ deal: 9006, position_id: 501, symbol: 'XAUUSDm', side: 'SELL', entry_kind: 'OUT', volume: 0.01, price: 2645, profit: 5, commission: -0.14, net_profit: 4.93, time: sec(NOW - 1 * H), reason: '0', entry_costs_included: true })
], ...over });
const ORDERS_HISTORY = () => ({ type: 'orders_history', journal_account_key: KEY, truncated: false, days: 90, list: [
  { ticket: 701, symbol: 'XAUUSDm', order_type: 'SELL_STOP', side: 'SELL', state: 'EXPIRED', volume_initial: 0.01, volume_current: 0.01, price_open: 2550, sl: 2560, tp: 2520, time_setup: sec(NOW - 30 * H), time_done: sec(NOW - 6 * H), time_expiration: sec(NOW - 6 * H), position_id: 0 },
  { ticket: 702, symbol: 'EURUSDm', order_type: 'BUY_LIMIT', side: 'BUY', state: 'CANCELED', volume_initial: 0.1, volume_current: 0.1, price_open: 1.09, sl: 1.08, tp: 1.12, time_setup: sec(NOW - 40 * H), time_done: sec(NOW - 39 * H), time_expiration: 0, position_id: 0 },
  { ticket: 703, symbol: 'XAUUSDm', order_type: 'BUY_LIMIT', side: 'BUY', state: 'FILLED', volume_initial: 0.03, volume_current: 0, price_open: 2640, sl: 2635, tp: 2660, time_setup: sec(NOW - 3 * H), time_done: sec(NOW - 2 * H), time_expiration: 0, position_id: 501 },
  { ticket: 704, symbol: 'XAUUSDm', order_type: 'SELL_LIMIT', side: 'SELL', state: 'REJECTED', volume_initial: 0.01, volume_current: 0.01, price_open: 2700, sl: 2710, tp: 2680, time_setup: sec(NOW - 50 * H), time_done: sec(NOW - 50 * H), time_expiration: 0, position_id: 0 },
  { ticket: 705, symbol: 'XAUUSDm', order_type: 'BUY', side: 'BUY', state: 'FILLED', volume_initial: 0.01, volume_current: 0, price_open: 2600, sl: 0, tp: 0, time_setup: 1, time_done: 2, time_expiration: 0, position_id: 9 }
] });
const QUOTES = (syms) => ({ type: 'quotes', quotes: syms.map(s => ({ requested_symbol: s, symbol: s, bid: s.startsWith('XAU') ? 2646 : 1.0995, ask: s.startsWith('XAU') ? 2646.2 : 1.09958,
  digits: s.startsWith('XAU') ? 3 : 5, point: s.startsWith('XAU') ? 0.001 : 0.00001, tick_size: s.startsWith('XAU') ? 0.001 : 0.00001, tick_value: s.startsWith('XAU') ? 0.1 : 1,
  volume_min: 0.01, volume_max: 200, volume_step: 0.01, trade_stops_level: 0, trade_freeze_level: 0, expiration_mode: 15, trade_mode: 4, contract_size: s.startsWith('XAU') ? 100 : 100000,
  currency_profit: 'USD', time: sec(NOW), time_msc: NOW })), unresolved: [] });

function world(over = {}) {
  let now = NOW;
  const intervals = [];
  const st = { connected: true, broker: 'mt5', environment: 'demo', key: KEY, bridge: 'connected', hosted: false, localApp: true, capability: CAP, account: { ...ACCOUNT }, failed: false, ...over };
  const calls = { sync: 0, deals: 0, ordersHistory: 0, quotes: [], closeOrder: [], management: [] };
  const replies = { positions: POSITIONS(), pending: PENDING(), deals: DEALS(), ordersHistory: ORDERS_HISTORY() };
  let store = null;
  const deps = {
    identity: () => st.connected ? { connected: true, broker: st.broker, brokerLabel: st.broker === 'mt5' ? 'EXNESS MT5' : 'DERIV · READ-ONLY', accountId: '••••3456', environment: st.environment,
      authKey: st.broker + ':' + st.key + ':' + st.environment, currency: 'USD' } : { connected: false, broker: null, brokerLabel: 'Disconnected', accountId: null, environment: null, authKey: null },
    account: () => (st.connected && st.broker === 'mt5' ? st.account : null),
    bridgeStatus: () => st.bridge, hosted: () => st.hosted, localApp: () => st.localApp, capability: () => st.capability, snapshotFailed: () => st.failed,
    syncBroker: async () => { calls.sync++; store.ingest({ positions: replies.positions, pending: replies.pending }); return true; },
    deals: async () => { calls.deals++; return replies.deals; },
    ordersHistory: async () => { calls.ordersHistory++; return replies.ordersHistory; },
    quotes: async (syms) => { calls.quotes.push(syms); return QUOTES(syms); },
    integrations: () => [{ id: 'mt5', label: 'Exness MT5 (PC-local bridge)', status: 'VERIFIED · DEMO', tone: 'good', detail: 'test' }],
    now: () => now,
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    clearInterval: (id) => { if (intervals[id - 1]) intervals[id - 1].fn = () => {}; }
  };
  store = new M.PortfolioStore(deps);
  return { store, deps, st, calls, replies, advance: (ms) => { now += ms; }, tick: (ms) => { for (const it of intervals) if (it.ms === ms) it.fn(); } };
}
const settle = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 0)); };
const click = (el) => el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
const page = (p) => document.querySelector(`[data-portfolio-page="${p}"]`);

/* ------------------------------------------------------------- engine: repositories + lifecycle */
test('K1/K2: one row per broker ticket; a position or a market order is never listed as an order', () => {
  const positions = M.parsePositions(POSITIONS());
  const d = M.dedupeBy(positions, p => p.ticket);
  assert.equal(d.rows.length, 2);
  assert.equal(d.merged, 1);
  const pend = M.parsePending({ type: 'pending_orders', list: [ORDER(), ORDER(), ORDER({ ticket: 501 }), ORDER({ ticket: 602, order_type: 'BUY' }), ORDER({ ticket: 603, order_type: 'SELL_STOP', side: 'SELL' })] });
  const only = M.ordersOnly(M.dedupeBy(pend, o => o.ticket).rows, d.rows);
  assert.deepEqual(only.rows.map(o => o.ticket), [601, 603]);
  assert.equal(only.excluded, 2, 'the open-position ticket and the market order are excluded');
});

test('K6: the order lifecycle follows MT5 ORDER_STATE_*; unknown states are never guessed', () => {
  assert.equal(M.orderStatus('PLACED', true, 0.01, 0.01), 'ACCEPTED');
  assert.equal(M.orderStatus('STARTED', true), 'PENDING');
  assert.equal(M.orderStatus('REQUEST_MODIFY', true), 'PENDING');
  assert.equal(M.orderStatus('PARTIAL', true, 0.01, 0.03), 'PARTIALLY_FILLED');
  assert.equal(M.orderStatus(null, true, 0.01, 0.03), 'PARTIALLY_FILLED', 'remaining volume below the requested volume');
  assert.equal(M.orderStatus(null, true, 0.01, 0.01), 'IN_BOOK');
  assert.equal(M.orderStatus(null, false), 'UNKNOWN');
  assert.equal(M.orderStatus('CANCELED', false), 'CANCELLED');
  assert.equal(M.orderStatus('EXPIRED', false), 'EXPIRED');
  assert.equal(M.orderStatus('REJECTED', false), 'REJECTED');
  assert.equal(M.orderStatus('FILLED', false), 'FILLED');
  const ended = M.parseOrderHistory(ORDERS_HISTORY());
  assert.deepEqual(ended.map(o => [o.ticket, o.status]), [[701, 'EXPIRED'], [702, 'CANCELLED'], [703, 'FILLED'], [704, 'REJECTED']], 'the market order 705 is not a pending order');
  assert.equal(ended[2].positionId, 501, 'a filled order points at the position it created');
  assert.equal(M.parseOrderHistory({ type: 'error', message: 'x' }), null);
});

/* ------------------------------------------------------------- engine: P/L */
test('K4: floating P/L is the sum of the open positions; net is withheld unless every cost is verified', () => {
  const positions = M.dedupeBy(M.parsePositions(POSITIONS()), p => p.ticket).rows;
  const f = M.floatingOf(positions);
  assert.deepEqual([f.count, f.gross, f.swap, f.commission, f.net, f.costsVerified], [2, 12.5, -0.5, -0.84, 11.16, true]);
  const unverified = M.floatingOf([...positions, ...M.parsePositions({ type: 'positions', list: [POS({ ticket: 503, costs_verified: false, commission: null, net_profit: null })] })]);
  assert.equal(unverified.net, null, 'never a partial net shown as the total');
  assert.equal(unverified.costsVerified, false);
  assert.equal(M.positionNet(positions[1]), -0.2);
});

test('K5/K7: realized P/L comes from exit deals only; a partly closed position is realized in part and still open', () => {
  const deals = M.parseDeals(DEALS());
  const trades = M.buildTrades(deals, new Set([501, 502]));
  assert.equal(trades.length, 3, 'duplicate deal 9002 counted once; one row per position');
  const by = Object.fromEntries(trades.map(t => [t.ticket, t]));
  assert.equal(by[401].net, 18.72);
  assert.equal(by[401].status, 'closed');
  assert.equal(by[401].side, 'BUY');
  assert.equal(by[401].reason, 'Take-profit');
  assert.equal(by[401].durationMs, 24 * H);
  assert.equal(by[401].costsComplete, true);
  assert.equal(by[402].net, -20.7);
  assert.equal(by[402].reason, 'Stop-loss');
  assert.equal(by[402].side, 'SELL');
  assert.equal(by[501].status, 'partial');
  assert.equal(by[501].net, 4.93);
  assert.equal(by[501].volume, 0.01);
  assert.equal(by[501].volumeOpened, 0.03);
  assert.equal(by[501].reason, 'Manual (desktop)', 'DEAL_REASON 0 is a real value');
  const realizedToday = M.realizedSince(trades, M.startOfUtcDay(NOW), NOW - 90 * 24 * H);
  assert.deepEqual(realizedToday, { net: 4.93, trades: 1, complete: true });
  assert.equal(M.realizedSince(trades, M.startOfUtcMonth(NOW), NOW - 90 * 24 * H).net, 2.95);
  assert.equal(M.realizedSince(trades, M.startOfUtcMonth(NOW), null).complete, false, 'a truncated window cannot prove a period complete');
  const noEntry = M.buildTrades(deals.filter(d => d.deal !== 9003));
  assert.equal(noEntry.find(t => t.ticket === 402).costsComplete, false, 'entry deal outside the window: costs flagged incomplete');
});

test('K11: analytics use closed trades for win rate / profit factor, include partial realized P/L in the net, never floating P/L', () => {
  const a = M.analyticsOf(M.buildTrades(M.parseDeals(DEALS()), new Set([501, 502])));
  assert.equal(a.trades, 2);
  assert.equal(a.wins, 1);
  assert.equal(a.losses, 1);
  assert.equal(a.winRate, 50);
  assert.equal(a.grossProfit, 18.72);
  assert.equal(a.grossLoss, 20.7);
  assert.ok(Math.abs(a.profitFactor - 18.72 / 20.7) < 1e-12);
  assert.equal(a.avgWin, 18.72);
  assert.equal(a.avgLoss, -20.7);
  assert.equal(a.netRealized, 2.95);
  assert.equal(a.partialRealized, 4.93);
  assert.equal(a.maxDrawdown, 20.7);
  assert.deepEqual(a.curve.map(p => p.cum), [18.72, -1.98, 2.95]);
  assert.deepEqual(a.daily.map(b => [b.key, b.net]), [['2026-12-13', 18.72], ['2026-12-14', -20.7], ['2026-12-15', 4.93]]);
  assert.deepEqual(a.monthly.map(b => [b.key, b.net]), [['2026-12', 2.95]]);
  assert.deepEqual(a.bySymbol.map(s => [s.symbol, s.trades, s.net]), [['XAUUSDm', 1, 18.72], ['EURUSDm', 1, -20.7]]);
  const none = M.analyticsOf([]);
  assert.deepEqual([none.winRate, none.profitFactor, none.avgWin, none.netRealized], [null, null, null, 0]);
  const onlyWins = M.analyticsOf(M.buildTrades(M.parseDeals(DEALS()).filter(d => d.positionId === 401)));
  assert.equal(onlyWins.profitFactor, Infinity);
});

test('K9: history filters and the CSV export (formula cells neutralised, UTC times, account masked)', () => {
  const trades = M.buildTrades(M.parseDeals(DEALS()), new Set([501, 502]));
  const f = (patch) => M.filterTrades(trades, { ...M.DEFAULT_FILTER, ...patch }).map(t => t.ticket).sort();
  assert.deepEqual(f({}), [401, 402, 501]);
  assert.deepEqual(f({ symbol: 'EURUSDm' }), [402]);
  assert.deepEqual(f({ side: 'BUY' }), [401, 501]);
  assert.deepEqual(f({ result: 'LOSS' }), [402]);
  assert.deepEqual(f({ status: 'partial' }), [501]);
  assert.deepEqual(f({ reason: 'Take-profit' }), [401]);
  assert.deepEqual(f({ from: M.startOfUtcDay(NOW) }), [501]);
  assert.deepEqual(f({ to: NOW - 30 * H }), [401]);
  const csv = M.tradesCsv(trades, { currency: 'USD', account: '••••3456', environment: 'demo' }).split('\n');
  assert.equal(csv[0], M.CSV_HEADER.join(','));
  assert.equal(csv.length, 4);
  assert.match(csv.find(l => l.startsWith('401,')), /^401,XAUUSDm,BUY,2600,2610,0\.02,18\.72,20,-0\.28,-1,0,Take-profit,1 d 0 h,2026-12-12 09:00:00,2026-12-13 09:00:00,closed,yes,USD,••••3456,DEMO$/);
  assert.equal(M.csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(M.csvCell('-1+2'), "'-1+2");
  assert.equal(M.csvCell(-1.5), '-1.5');
  assert.equal(M.csvCell(NaN), '');
});

test('K11: the risk engine — money at the stop, missing stops, exposure, margin alerts; unknown risk is never estimated', () => {
  const positions = M.dedupeBy(M.parsePositions(POSITIONS()), p => p.ticket).rows;
  const account = M.accountFrom(ACCOUNT, NOW);
  const spec = { digits: 3, point: 0.001, tickSize: 0.001, tickValue: 0.1, tickValueLoss: null, contractSize: 100, volumeMin: 0.01, volumeMax: 200, volumeStep: 0.01, stopsLevel: 0, freezeLevel: 0 };
  const r = M.riskReport({ account, marginCall: 60, stopOut: 0, positions, specFor: s => (s === 'XAUUSDm' ? spec : null), capability: CAP, realizedMaxDrawdown: 20.7, bookAgeMs: 1000, reconcile: null });
  assert.equal(r.openRisk, null, 'one position has no stop: the total is unavailable');
  assert.equal(r.openRiskKnown, 22, 'XAU: from the current price 2646 to the stop 2635 = 11 000 ticks × $0.10 × 0.02 lots (broker tick value, no assumed pip value)');
  assert.equal(r.unknownRisk, 1);
  assert.deepEqual(r.missingStops, [502]);
  assert.deepEqual(r.alerts.map(a => a.code).sort(), ['NO_STOP', 'RISK_UNKNOWN']);
  assert.equal(r.alerts.find(a => a.code === 'NO_STOP').level, 'critical');
  assert.deepEqual(r.exposure.map(e => [e.symbol, e.buyLots, e.sellLots, e.netLots, e.missingStops]), [['EURUSDm', 0, 0.1, -0.1, 1], ['XAUUSDm', 0.02, 0, 0.02, 0]]);
  assert.equal([r.longPositions, r.shortPositions].join('/'), '1/1');
  assert.equal(r.marginLevel, 20025);
  assert.equal(r.floatingDrawdown, 0, 'equity above balance: no floating drawdown');
  const low = M.riskReport({ account: { ...account, marginLevel: 80 }, marginCall: 60, stopOut: 0, positions: [], specFor: () => null, capability: CAP, realizedMaxDrawdown: null, bookAgeMs: 60_000, reconcile: { status: 'mismatch', checks: [{ label: 'Open positions', ok: false, detail: '' }] } });
  assert.deepEqual(low.alerts.map(a => a.code).sort(), ['MARGIN_CALL', 'RECONCILE', 'STALE_BOOK']);
});

test('K8: reconciliation of the account snapshot against the lists read in the same sync', () => {
  const positions = M.dedupeBy(M.parsePositions(POSITIONS()), p => p.ticket).rows;
  const orders = M.parsePending(PENDING());
  const ok = M.reconcile(M.accountFrom(ACCOUNT, NOW), positions, orders);
  assert.equal(ok.status, 'ok');
  assert.deepEqual(ok.checks.map(c => c.label), ['Open positions', 'Pending orders', 'Floating P/L']);
  const bad = M.reconcile(M.accountFrom({ ...ACCOUNT, open_positions_count: 3, profit: 40 }, NOW), positions, orders);
  assert.equal(bad.status, 'mismatch');
  assert.deepEqual(bad.checks.filter(c => !c.ok).map(c => c.label), ['Open positions', 'Floating P/L']);
  assert.equal(M.reconcile(null, positions, orders).status, 'unavailable');
});

test('account identifiers are masked; the binding key is shown only as a short fingerprint', () => {
  assert.equal(M.maskAccount('12345678'), '••••5678');
  assert.equal(M.maskAccount('****3456'), '••••3456');
  assert.equal(M.maskAccount(''), 'MASKED');
  assert.equal(M.keyFingerprint(KEY), 'abab…abab');
  assert.equal(M.keyFingerprint(null), 'N/A');
});

/* ------------------------------------------------------------- the shared book */
test('the shared book: one broker sync → positions, orders, deals, trades, risk and analytics for the verified account', async () => {
  const w = world();
  w.store.start(); await settle();
  const s = w.store.getSnapshot();
  assert.equal(w.calls.sync, 1, 'one broker sync');
  assert.equal(w.calls.deals, 1);
  assert.equal(w.calls.ordersHistory, 1);
  assert.equal(s.connection.status, 'live');
  assert.equal(s.scope.environment, 'demo');
  assert.equal(s.scope.accountMasked, '••••3456');
  assert.equal(s.positions.items.length, 2);
  assert.equal(s.merged.positions, 1);
  assert.deepEqual(s.orders.items.map(o => o.ticket), [601]);
  assert.equal(s.floating.net, 11.16);
  assert.equal(s.trades.length, 3);
  assert.equal(s.trades.find(t => t.ticket === 501).status, 'partial', 'the open ticket marks its realized part as partial');
  assert.deepEqual([s.realizedToday.net, s.realizedToday.complete, s.realizedMonth.net], [4.93, true, 2.95]);
  assert.equal(s.analytics.netRealized, 2.95);
  assert.equal(s.reconcile.status, 'ok');
  assert.equal(s.endedOrders.items.length, 4);
  assert.deepEqual(w.calls.quotes[0].sort(), ['EURUSDm', 'XAUUSDm'], 'broker specs for the symbols held');
  assert.equal(s.specFor('XAUUSDm').tickValue, 0.1);
  assert.equal(s.risk.openRisk, null);
  assert.deepEqual(s.risk.missingStops, [502]);
  assert.equal(s.stopOut, 0);
  assert.equal(s.marginCall, 60);
  // a truncated deal reply cannot prove today's / this month's figures complete
  w.replies.deals = DEALS({ truncated: true });
  w.advance(61_000); await w.store.loadHistory(); await settle();
  assert.equal(w.store.getSnapshot().realizedToday.complete, false);
  assert.equal(w.store.getSnapshot().dealWindow.truncated, true);
  w.store.dispose();
});

test('K3: switching account or DEMO/REAL clears every repository; replies for another account are refused', async () => {
  const w = world();
  w.store.start(); await settle();
  assert.equal(w.store.getSnapshot().positions.items.length, 2);
  // the same login switched to REAL (a different scope): nothing from DEMO survives
  w.st.environment = 'real'; w.st.account = { ...ACCOUNT, environment: 'real', demo: false };
  const s = w.store.getSnapshot();
  assert.equal(s.positions.items.length, 0);
  assert.equal(s.trades.length, 0);
  assert.equal(s.deals.state, 'idle');
  assert.equal(s.scope.environment, 'real');
  assert.ok(s.scopeChangedAt);
  // rows the bridge tagged with another account key are refused as a whole
  w.store.ingest({ positions: { type: 'positions', list: [POS({ journal_account_key: OTHER_KEY })] }, pending: { ...PENDING(), journal_account_key: OTHER_KEY } });
  const r = w.store.getSnapshot();
  assert.equal(r.positions.items.length, 0);
  assert.equal(r.positions.state, 'failed');
  assert.match(r.positions.error, /different account/);
  assert.equal(r.orders.state, 'failed');
  w.replies.deals = { ...DEALS(), journal_account_key: OTHER_KEY };
  w.advance(61_000); await w.store.loadHistory();
  assert.equal(w.store.getSnapshot().trades.length, 0);
  assert.match(w.store.getSnapshot().deals.error, /different account/);
  // a history reply that arrives after an account switch is discarded
  w.replies.deals = DEALS();
  let release; const gate = new Promise(r2 => { release = r2; });
  w.deps.deals = async () => { await gate; return DEALS(); };
  w.advance(61_000); const p = w.store.loadHistory();
  w.st.key = OTHER_KEY; w.st.account = { ...ACCOUNT, journal_account_key: OTHER_KEY, environment: 'real' };
  release(); await p; await settle();
  assert.equal(w.store.getSnapshot().trades.length, 0, 'the late reply belonged to the previous account');
  w.store.dispose();
});

test('hosted page / other broker / failed sync: honest states, no broker calls from a hosted page, last values marked failed', async () => {
  const hosted = world({ hosted: true });
  hosted.store.start(); await settle();
  const h = hosted.store.getSnapshot();
  assert.equal(h.connection.status, 'unavailable');
  assert.equal(h.positions.state, 'unavailable');
  assert.equal(hosted.calls.sync + hosted.calls.deals + hosted.calls.quotes.length, 0);
  hosted.store.dispose();
  const deriv = world({ broker: 'deriv' });
  deriv.store.start(); await settle();
  assert.equal(deriv.store.getSnapshot().connection.status, 'readonly');
  assert.equal(deriv.store.getSnapshot().positions.state, 'unavailable');
  assert.equal(deriv.calls.sync + deriv.calls.deals, 0);
  deriv.store.dispose();
  const off = world({ connected: false });
  off.store.start(); await settle();
  assert.equal(off.store.getSnapshot().connection.status, 'disconnected');
  assert.equal(off.store.getSnapshot().scope, null);
  off.store.dispose();
  const w = world();
  w.store.start(); await settle();
  w.store.ingestFailure('MT5 terminal closed');
  const f = w.store.getSnapshot();
  assert.equal(f.connection.status, 'failed');
  assert.equal(f.positions.items.length, 2, 'the last confirmed rows stay visible');
  assert.equal(f.positions.error, 'MT5 terminal closed');
  w.advance(50_000);
  w.store.ingest({ positions: POSITIONS() });
  assert.equal(w.store.getSnapshot().orders.items.length, 1, 'a sync without a pending read keeps the order list');
  w.store.ingestPending({ type: 'error', message: 'MT5 pending orders could not be verified.' });
  assert.equal(w.store.getSnapshot().orders.state, 'failed');
  assert.equal(w.store.getSnapshot().positions.state, 'ready', 'a pending failure never discards the positions');
  w.store.dispose();
});

/* ------------------------------------------------------------- the pages */
function execDeps(w, calls) {
  return {
    instruments: [{ s: 'XAU/USD', n: 'Gold', d: 2 }, { s: 'EUR/USD', n: 'Euro / US Dollar', d: 5 }],
    feedQuote: () => ({ price: null, bid: null, ask: null, at: 0 }), canAnalyze: () => false, analyze: async () => { throw new Error('not used'); },
    dailyCandles: async () => ({ candles: [], source: 'none' }),
    bridge: {
      status: () => w.st.bridge, quotes: async (syms) => QUOTES(syms), positions: async () => { throw new Error('the shared book is the only reader'); },
      pending: async () => { throw new Error('the shared book is the only reader'); }, deals: async () => { throw new Error('the shared book is the only reader'); },
      history: async () => ({ type: 'history', candles: [] }), previewOrder: async () => { throw new Error('no'); }, placeOrder: async () => { throw new Error('no'); },
      closeOrder: async (o) => { calls.closeOrder.push(o); return { type: 'closed', ticket: o.ticket, price: 2646 }; },
      previewPending: async () => { throw new Error('no'); }, placePending: async () => { throw new Error('no'); },
      management: async (stage, payload) => {
        calls.management.push([stage, payload]);
        if (stage === 'preview') return { type: 'management_result', ok: true, request_id: 'r'.repeat(32), data: { intent_id: 'intent-'.padEnd(43, 'x'), order_sent: false, request: {} } };
        return { type: 'management_result', ok: true, request_id: 's'.repeat(32), data: { status: 'ACKNOWLEDGED', code: 'BROKER_DONE' } };
      }
    },
    account: () => w.deps.account(), brokerType: () => (w.st.connected ? w.st.broker : null), capability: () => w.st.capability, localApp: () => w.st.localApp, hosted: () => w.st.hosted,
    snapshotFailed: () => false, refreshAccount: async () => {}, audit: () => {}, notify: () => {}, openConnections: () => {}, storage: null,
    now: () => w.deps.now(), setInterval: () => 0, clearInterval: () => {}, setTimeout: (fn) => { fn(); return 0; },
    book: w.store
  };
}

test('the seven pages: overview cards, positions, orders, history, risk, analytics, accounts — from the same book', async () => {
  const w = world();
  const calls = { closeOrder: [], management: [] };
  const exec = M.createManualStore(execDeps(w, calls));
  const nav = [];
  const pc = M.mountPortfolio(document, w.store, exec, { goto: v => nav.push(v), openConnections: () => nav.push('settings') });
  try {
    pc.start(); await settle();
    assert.ok(document.getElementById('pf-style') && document.getElementById('mtc-style'));
    for (const p of PAGES) {
      assert.ok(page(p).querySelector('.pf-context'), p + ': the context bar');
      assert.match(page(p).querySelector('.pf-context').textContent, /DEMO/);
      assert.match(page(p).querySelector('.pf-context').textContent, /••••3456/);
      assert.doesNotMatch(page(p).textContent, new RegExp(KEY), p + ': the binding key is never shown');
    }
    const ov = page('overview');
    assert.equal(ov.querySelectorAll('table').length, 0, 'the overview has no tables');
    for (const label of ['Balance', 'Equity', 'Floating P/L', 'Realized P/L', 'Used margin', 'Free margin', 'Margin level', 'Active positions', 'Pending orders']) assert.match(ov.textContent, new RegExp(label.replace('/', '\\/')), label);
    assert.match(ov.textContent, /Balance10,000\.00 USD/);
    assert.match(ov.textContent, /Equity10,012\.50 USD/);
    assert.match(ov.textContent, /Floating P\/L\+12\.50 USD/);
    assert.match(ov.textContent, /Realized P\/L · today \(UTC\)\+4\.93 USD/);
    assert.match(ov.textContent, /month to date\+2\.95 USD/);
    assert.match(ov.textContent, /Margin level20025%/);
    click([...ov.querySelectorAll('.pf-kpi-link')].find(k => /Active positions/.test(k.textContent)));
    assert.deepEqual(nav, ['positions']);

    const pos = page('positions');
    const rows = pos.querySelectorAll('tbody tr');
    assert.equal(rows.length, 2, 'only the two open broker positions (the duplicate is merged)');
    assert.match(pos.textContent, /#501/);
    assert.match(pos.textContent, /NONE/, 'a missing stop-loss is shown, not hidden');
    for (const h of ['Ticket', 'Symbol', 'Volume', 'Entry', 'Current', 'SL', 'TP', 'Floating', 'Swap', 'Commission', 'Net P/L', 'Duration']) assert.ok([...pos.querySelectorAll('th')].some(th => th.textContent.includes(h)), 'column ' + h);
    assert.equal(pos.querySelectorAll('[data-mtc-exec]').length, 6, 'SL/TP, partial and full close for each position — all gated execution controls');

    const ord = page('orders');
    assert.match(ord.textContent, /#601/);
    assert.match(ord.textContent, /ACCEPTED/);
    assert.doesNotMatch(ord.querySelector('.pf-card').textContent, /#501/, 'a position is never an order');
    for (const s of ['EXPIRED', 'CANCELLED', 'FILLED', 'REJECTED']) assert.match(ord.textContent, new RegExp(s));
    assert.match(ord.textContent, /Position #501/, 'the filled order links to its position');

    const hist = page('history');
    assert.equal(hist.querySelectorAll('tbody tr').length, 3);
    assert.match(hist.textContent, /Take-profit/);
    assert.match(hist.textContent, /Stop-loss/);
    const sel = hist.querySelector('select');
    sel.value = 'EURUSDm'; sel.dispatchEvent(new dom.window.Event('change', { bubbles: true })); await settle();
    assert.equal(hist.querySelectorAll('tbody tr').length, 1, 'the instrument filter applies');
    w.store.resetFilter(); await settle();
    assert.equal(hist.querySelectorAll('tbody tr').length, 3);

    const risk = page('risk');
    assert.match(risk.textContent, /NO_STOP|no broker stop-loss/);
    assert.match(risk.textContent, /EURUSDm/);
    const an = page('analytics');
    assert.match(an.textContent, /50(\.0)?%/);
    assert.match(an.textContent, /\+?2\.95 USD/);
    assert.ok(an.querySelector('svg'), 'the equity curve');
    const acc = page('accounts');
    assert.match(acc.textContent, /Exness-MT5Trial7/);
    assert.match(acc.textContent, /abab…abab/);
    assert.match(acc.textContent, /VERIFIED · DEMO/);
    // trading words appear only on gated execution controls
    for (const p of PAGES) for (const b of page(p).querySelectorAll('button')) {
      if (/\b(buy|sell|place|execute|submit|order)\b|close position/i.test(b.textContent)) assert.ok(b.hasAttribute('data-mtc-exec'), p + ': "' + b.textContent + '" is gated');
    }
  } finally { pc.dispose(); exec.dispose(); }
});

test('K10: management runs through the single execution store — review, explicit confirm, one request, broker re-sync', async () => {
  const w = world();
  const calls = { closeOrder: [], management: [] };
  const exec = M.createManualStore(execDeps(w, calls));
  const pc = M.mountPortfolio(document, w.store, exec, { goto: () => {}, openConnections: () => {} });
  try {
    pc.start(); await settle();
    assert.equal(exec.getSnapshot().executionReady, true);
    assert.equal(exec.getSnapshot().positions.items.length, 2, 'the execution store reads the shared book');
    const syncs = w.calls.sync;
    // full close of #501 from the Open Positions page
    click(page('positions').querySelector('button[data-mtc-exec="close"]')); await settle();
    const dialogs = document.querySelectorAll('.mtc-dialog');
    assert.equal(dialogs.length, 1, 'one review dialog, on the page that asked for it');
    assert.ok(page('positions').contains(dialogs[0]));
    assert.match(dialogs[0].textContent, /#501/);
    assert.equal(calls.closeOrder.length, 0, 'nothing is sent before the confirmation');
    const ack = dialogs[0].querySelector('input[type="checkbox"]');
    if (ack && !ack.checked) { click(ack); await settle(); }
    const confirm = dialogs[0].querySelector('button.primary[data-mtc-exec]');
    w.replies.positions = { type: 'positions', list: [POSITIONS().list[1]] };
    click(confirm); click(confirm); await settle(12);
    assert.equal(calls.closeOrder.length, 1, 'a double click sends one request');
    assert.equal(calls.closeOrder[0].ticket, 501);
    assert.ok(w.calls.sync > syncs, 'the book is re-read from the broker after the action');
    await settle();
    assert.deepEqual(w.store.getSnapshot().positions.items.map(p => p.ticket), [502], 'the closed position left the book');
    const close = [...document.querySelectorAll('.mtc-dialog button')].find(b => b.textContent === 'Close');
    if (close) { click(close); await settle(); }
    // cancel a pending order from the Orders page: guarded preview first
    click(page('orders').querySelector('button[data-mtc-exec="cancel_pending"]')); await settle();
    assert.deepEqual(calls.management.map(([stage, p]) => [stage, p.action, p.ticket, p.binding]), [['preview', 'cancel_pending', 601, KEY]]);
    assert.ok(page('orders').querySelector('.mtc-dialog'));
    assert.equal(page('positions').querySelector('.mtc-dialog'), null);
  } finally { pc.dispose(); exec.dispose(); }
});

test('read-only states: hosted and disconnected pages show why, with no management controls and no figures invented', async () => {
  const w = world({ hosted: true, localApp: false });
  const exec = M.createManualStore(execDeps(w, { closeOrder: [], management: [] }));
  const pc = M.mountPortfolio(document, w.store, exec, { goto: () => {}, openConnections: () => {} });
  try {
    pc.start(); await settle();
    for (const p of PAGES) assert.equal(page(p).querySelectorAll('[data-mtc-exec]').length, 0, p + ': no execution controls');
    assert.match(page('positions').textContent, /PC-local app/);
    assert.match(page('overview').textContent, /N\/A|UNAVAILABLE/);
    assert.doesNotMatch(page('overview').textContent, /\$0\.00/, 'no zero shown in place of a missing figure');
  } finally { pc.dispose(); exec.dispose(); }
});

test('disconnected: no account means N/A everywhere — no measured zero, no "every position has a stop", no direction count', async () => {
  const w = world({ connected: false });
  const exec = M.createManualStore(execDeps(w, { closeOrder: [], management: [] }));
  const pc = M.mountPortfolio(document, w.store, exec, { goto: () => {}, openConnections: () => {} });
  try {
    pc.start(); await settle();
    for (const p of PAGES) assert.equal(page(p).querySelectorAll('[data-mtc-exec]').length, 0, p + ': no execution controls');
    const ov = page('overview').textContent;
    assert.match(ov, /Open risk at stopsN\/A/);
    assert.doesNotMatch(ov, /\b0\.00\b/, 'no zero shown in place of a missing figure');
    const risk = page('risk').textContent;
    assert.match(risk, /DirectionN\/A/);
    assert.match(risk, /Stops missingN\/A/);
    assert.doesNotMatch(risk, /Every open position has a broker stop-loss|0 long|No margin in use/);
    assert.equal(w.calls.deals, 0, 'no history read without an account');
  } finally { pc.dispose(); exec.dispose(); }
});

/* ------------------------------------------------------------- wiring (source checks) */
test('wiring: one book, one execution store, one broker sync; the pages live in the existing views', () => {
  const main = read('src/main.js');
  const html = read('index.html');
  assert.match(main, /import \{createPortfolioStore,mountPortfolio\} from '\.\/portfolio\/mount\.tsx';/);
  assert.equal((main.match(/createPortfolioStore\(/g) || []).length, 1, 'one shared book');
  assert.equal((main.match(/createManualStore\(/g) || []).length, 1, 'one execution store');
  assert.match(main, /mountManualCentre\(root,manualDeps\(\),ensureSharedManualStore\(\)\)/, 'the workstation reuses the shared execution store');
  assert.match(main, /book:ensurePortfolioBook\(\)/);
  assert.match(main, /syncBroker:\(\)=>refreshMt5Snapshot\(false\)/, 'the book has no sync of its own');
  assert.match(main, /ingestPortfolioBook\(epoch,positions\);/);
  for (const [view, pageId] of [['portfolio', 'overview'], ['positions', 'positions'], ['pending', 'orders'], ['history', 'history'], ['risk', 'risk'], ['analytics', 'analytics'], ['accounts', 'accounts']]) {
    const i = html.indexOf(`<section class="view" id="view-${view}">`);
    assert.ok(i > 0, view);
    const j = html.indexOf('</section>', i);
    assert.ok(html.slice(i, j).includes(`data-portfolio-page="${pageId}"`), view + ' hosts ' + pageId);
  }
  assert.equal((html.match(/data-portfolio-page="/g) || []).length, 7);
  for (const f of ['engine.ts', 'store.ts', 'mount.tsx', 'PortfolioApp.tsx']) assert.doesNotMatch(read('src/portfolio/' + f), /from '[^']*(bridge|derivws|sniper)[^']*'/, f + ' imports no transport');
  assert.doesNotMatch(read('src/portfolio/engine.ts'), /Date\.now|fetch\(|document\./, 'the engine is pure');
});
