/*
 * Market-execution panel (src/execpanel, owner request 18 Dec 2026): a "Market execution" button in
 * approved analysis views, never the read-only Signal Analyzer. Direction BUY / SELL / WAIT from the house engine; SL / TP always filled from
 * the analysis for the chosen side; lots prefilled from risk sizing and editable up to the caps;
 * Buy and Sell both allowed with a warning against the signal or on WAIT; execution only through the
 * shared execution store (fresh preview → explicit per-order confirmation), PC-local app only.
 *
 *   P*  pure rules (src/execpanel/plan.ts)
 *   X*  the panel in JSDOM on the REAL execution store with a fake broker-shaped bridge
 *   S*  static wiring in main.js / index.html
 * Sources are bundled with esbuild (as Vite does) so the shipped code is what is tested.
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
const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url: 'http://127.0.0.1:8788/app' });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'HTMLSelectElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
const dir = mkdtempSync(join(tmpdir(), 'exec-panel-test-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, [
  `export * from ${JSON.stringify(join(root, 'src/execpanel/plan.ts'))};`,
  `export { mountExecPanel, catalogueDisplay } from ${JSON.stringify(join(root, 'src/execpanel/panel.ts'))};`,
  `export { buildSignal, houseReadingFrom, evidenceFrom } from ${JSON.stringify(join(root, 'src/sniperdesk/engine.ts'))};`,
  `export { createManualStore } from ${JSON.stringify(join(root, 'src/manual/mount.tsx'))};`,
  `export { decide, planTfs } from ${JSON.stringify(join(root, 'src/sniperdesk/decision.ts'))};`,
  `export { buildAnalysis, SA_TIMEFRAMES } from ${JSON.stringify(join(root, 'src/signalanalyzermodel.js'))};`,
  `export { analyzeTimeframe } from ${JSON.stringify(join(root, 'server/lib/analyzer.js'))};`
].join('\n'));
const out = join(dir, 'panel.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const NOW = Date.UTC(2026, 11, 18, 9, 0, 0);
const sec = ms => Math.floor(ms / 1000);
const QUOTE = (over = {}) => ({ symbol: 'XAUUSDm', requested_symbol: 'XAU/USD', bid: 2640.0, ask: 2640.2, time: sec(NOW) - 1, time_msc: NOW - 1000, volume_min: 0.01, volume_max: 200, volume_step: 0.01,
  contract_size: 100, digits: 2, point: 0.01, tick_size: 0.01, tick_value: 1, tick_value_loss: 1, trade_stops_level: 20, trade_freeze_level: 0, trade_mode: 4, filling_mode: 2,
  category: 'Metals', currency_profit: 'USD', description: 'Gold vs US Dollar', spec_source: 'local MT5 terminal', ...over });
const AVAIL = (tf, trend, direction = 'NEUTRAL') => ({ status: 'AVAILABLE', symbol: 'XAU/USD', timeframe: tf, trend, direction, rsi: 55, macd: { histogram: 0.4 }, atr: 4, ema20: 2638, ema50: 2630,
  bb: { upper: 2650, lower: 2620 }, volatility: { label: 'NORMAL' }, structure: 'Higher highs', support: [2630], resistance: [2655] });
const READING = (signal = 'BUY', over = {}) => ({ engine: 'gold-card-technical-mtf-v1', symbol: 'XAU/USD', signal, confidence: 72, entry: 2640.1, stop_loss: signal === 'SELL' ? 2652 : 2628,
  tp1: signal === 'SELL' ? 2616 : 2664, tp2: signal === 'SELL' ? 2610 : 2670, candle_close: sec(NOW) - 60, votes: 'M5 +3 BUY, H1 +2 BUY', ...over });
/* 21 Dec 2026: the panel decides from real indicator analysis of candles on the selected timeframe (default M15) and its
   timing / context timeframes; these deterministic fixtures go through the real buildAnalysis + analyzer pipeline. */
function series(tf, n = 400, { drift = 0.25, amp = 1.5, period = 4, slow = 0, slowPeriod = 60, phase = 0, end = 2640, scale = 4 } = {}) {
  const g = M.SA_TIMEFRAMES[tf], last = Math.floor(NOW / 1000 / g) * g, out = [];
  const d = drift * scale, A = amp * scale, S = slow * scale;
  const raw = i => d * i + A * Math.sin(i / period) + S * Math.sin(i / slowPeriod + phase);
  const off = end - raw(n), lvl = i => off + raw(i);
  for (let i = 0; i <= n; i++) { const o = lvl(i - 1), c = lvl(i), r = Math.abs(c - o) * 0.3 + 0.08 * scale; out.push({ time: last - (n - i) * g, open: o, high: Math.max(o, c) + r, low: Math.min(o, c) - r, close: c }); }
  return out;
}
/* Phase 1 (21 Dec): a BUY / SELL must also pass the shared signal gates (server/lib/signalgates.js), so a
   straight trend (far above / below its EMA 200, price at the range edge) is a WAIT. BULL is a rising
   market back near its EMA 200 after a slow-wave pullback; BEAR is its exact mirror. */
const BULL = { drift: 0.13, amp: 1.88, period: 2.2, slow: 24.5, slowPeriod: 23.2, phase: 0.64 };
const BEAR = { ...BULL, drift: -BULL.drift, amp: -BULL.amp, slow: -BULL.slow }, FLAT = { drift: 0, amp: 0.4 };
const analysisOf = (tf, trend) => M.buildAnalysis({ symbol: 'XAU/USD', timeframe: tf, history: { candles: series(tf, 400, trend), source: 'fixture' }, analyze: M.analyzeTimeframe, nowMs: NOW });
const up2 = v => Math.ceil(Math.round(v * 1e7) / 1e5) / 100, down2 = v => Math.floor(Math.round(v * 1e7) / 1e5) / 100;
/** The decision the panel must show for M15, computed independently of the panel (same broker quote). */
const expected = trend => M.decide({ symbol: 'XAU/USD', tf: 'M15', evidence: M.planTfs('M15').map(tf => M.evidenceFrom(tf, analysisOf(tf, trend))),
  quote: { bid: 2640.0, ask: 2640.2, at: NOW - 1000 }, minRR: 2, now: NOW });
const CAP = { version: 'local-manual-v2', environments: ['demo', 'real'], actions: ['order', 'close'], orderTypes: ['MARKET'], maxLotsPerOrder: 0.1, maxRiskPct: 1, maxDailyLossPct: 3, maxOpenPositions: 1 };
const settle = async (n = 10) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 0)); };
const click = el => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const change = el => el.dispatchEvent(new window.Event('change', { bubbles: true }));
const input = (el, v) => { el.value = v; el.dispatchEvent(new window.Event('input', { bubbles: true })); };

/* ------------------------------------------------------------------ P: pure rules */
const signalOf = (reading, d1 = 'UPTREND', h4 = 'UPTREND') => M.buildSignal({ symbol: 'XAU/USD', brokerSymbol: 'XAUUSDm', reading: M.houseReadingFrom(reading, NOW),
  evidence: [M.evidenceFrom('D1', AVAIL('D1', d1)), M.evidenceFrom('H4', AVAIL('H4', h4))], now: NOW, digits: 2 });

test('P1 SL / TP for the chosen side always come from the analysis', () => {
  const buy = signalOf(READING('BUY')), reading = M.houseReadingFrom(READING('BUY'), NOW);
  const base = { signal: buy, reading, bid: 2640.0, ask: 2640.2, atr: 4, tickSize: 0.01, digits: 2 };
  assert.deepEqual(M.levelsFor({ ...base, side: 'BUY' }), { sl: 2628, tp: 2670, source: 'SIGNAL', note: 'Stop and target of the BUY signal (structure stop, minimum-R:R target).' });
  const sell = M.levelsFor({ ...base, side: 'SELL' });
  assert.equal(sell.source, 'SIGNAL_MIRRORED');
  assert.deepEqual([sell.sl, sell.tp], [2652.1, 2610.1], 'stop 12.1 and target 29.9 distances mirrored around the bid');
  const bare = M.houseReadingFrom(READING('WAIT', { entry: null, stop_loss: null, tp1: null, tp2: null }), NOW);
  const atr = M.levelsFor({ ...base, signal: signalOf(READING('WAIT')), reading: bare, side: 'BUY' });
  assert.deepEqual([atr.sl, atr.tp, atr.source], [2634.2, 2652.2, 'ATR_TEMPLATE'], 'stop 1.5 × ATR 4 = 6, target 2R from the ask');
  assert.equal(M.levelsFor({ ...base, signal: null, reading: bare, atr: null, side: 'SELL' }).source, 'UNAVAILABLE');
  assert.equal(M.levelsFor({ ...base, signal: null, reading: bare, bid: null, side: 'SELL' }).source, 'UNAVAILABLE', 'no price, no levels');
});

test('P2 direction warnings, lot parsing and the catalogue mapping', () => {
  assert.equal(M.directionWarning('BUY', 'BUY'), '');
  assert.match(M.directionWarning('BUY', 'SELL'), /SELL against the BUY signal/);
  assert.match(M.directionWarning('WAIT', 'BUY'), /analysis says WAIT/);
  assert.equal(M.parseLots('0.05'), 0.05);
  assert.equal(M.parseLots('-1'), null);
  assert.equal(M.parseLots('abc'), null);
  assert.equal(M.catalogueDisplay('XAU/USD'), 'XAUUSD');
  assert.equal(M.catalogueDisplay('xauusdm'), 'XAUUSD');
  assert.equal(M.catalogueDisplay('USTEC'), 'NAS100');
  assert.equal(M.catalogueDisplay('R_100'), null, 'never fabricates a market');
  assert.equal(M.PREFILL_RISK_PCT, 0.25);
});

/* ------------------------------------------------------------------ X: the panel on the real store */
function world(env = 'demo', over = {}) {
  const calls = { preview: [], place: [], audit: [], readingSymbols: [] };
  const w = { reading: READING('BUY'), trend: BULL, local: true, hosted: false, ...over };
  const acct = { environment: env, demo: env === 'demo', currency: 'USD', account_masked: '••••3456', server: 'Exness-MT5Trial7', balance: 10000, equity: 10000, margin: 0, margin_free: 9000, margin_level: 0,
    profit: 0, daily_realized_pl: 0, leverage: 200, journal_account_key: 'ab'.repeat(16), entry_fee_configured: true, open_positions_count: 0, pending_orders_count: 0, ts: sec(NOW) };
  w.acct = acct;
  const store = M.createManualStore({
    instruments: [{ s: 'XAU/USD', n: 'Gold', d: 2 }],
    feedQuote: () => ({ price: null, bid: null, ask: null, at: 0 }), canAnalyze: () => false, analyze: async () => { throw new Error('not used'); },
    dailyCandles: async () => ({ candles: [], source: 'none' }),
    bridge: {
      status: () => 'connected',
      quotes: async syms => { if (w.quoteGate) await w.quoteGate; return { type: 'quotes', quotes: syms.filter(s => s === 'XAUUSD').map(s => QUOTE({ requested_symbol: s })),
        unresolved: (w.unresolved || []).filter(s => syms.includes(s)).map(s => ({ requested: s, message: "MT5 symbol '" + s + "' is not available in the connected terminal's symbol catalogue. Check the exact broker symbol and connected MT5 terminal; no order was sent." })) }; },
      positions: async () => ({ type: 'positions', list: [] }), pending: async () => ({ type: 'pending_orders', list: [] }), deals: async () => ({ type: 'deals', list: [] }),
      history: async () => ({ type: 'history', candles: [] }),
      previewOrder: async o => { calls.preview.push(o); return { type: 'order_preview', environment: o.environment, preview_id: 'pv-' + calls.preview.length, side: o.side, lots: o.lots, symbol: 'XAUUSDm', price: o.side === 'BUY' ? 2640.2 : 2640.0, sl: o.sl, tp: o.tp, risk_amount: 24.4, risk_pct: 0.244, reward_amount: 59.6, rr: 2.44, margin: 52.8, currency: 'USD' }; },
      placeOrder: async o => { calls.place.push(o); return { type: 'filled', ticket: 9001, price: 2640.2, volume: o.lots }; },
      closeOrder: async () => { throw new Error('no'); }, previewPending: async () => { throw new Error('no'); }, placePending: async () => { throw new Error('no'); }, management: async () => { throw new Error('no'); }
    },
    account: () => w.acct, brokerType: () => (w.hosted ? null : 'mt5'), capability: () => (w.local ? CAP : null), localApp: () => w.local, hosted: () => w.hosted, snapshotFailed: () => false, refreshAccount: async () => {},
    audit: () => {}, notify: () => {}, openConnections: () => {}, storage: null, now: () => NOW, setInterval: () => 0, clearInterval: () => {}, setTimeout: fn => { fn(); return 0; }
  });
  const panel = M.mountExecPanel(document, {
    manual: store,
    houseReading: async symbol => { calls.readingSymbols.push(symbol); return w.reading; },
    analyze: async (_s, tf) => { calls.tfs = [...(calls.tfs || []), tf]; return analysisOf(tf, w.trend); },
    localApp: () => w.local, hosted: () => w.hosted,
    audit: (action, detail) => calls.audit.push([action, detail]), now: () => NOW
  });
  const q = s => document.querySelector(s);
  const act = a => document.querySelector('[data-xp-act="' + a + '"]');
  const done = () => { panel.dispose(); store.dispose(); };
  return { w, store, panel, calls, q, act, done };
}

test('X1 opening from an analysis view shows BUY / SELL / WAIT, fills SL/TP and risk-sized lots, and sends nothing', async () => {
  const { panel, calls, q, act, done } = world('demo');
  try {
    panel.open('XAU/USD', 'Chart Command Centre'); await settle(30);
    assert.equal(q('[data-xp="dir"]').textContent, 'BUY');
    assert.equal(q('[data-xp="symbol"]').value, 'XAUUSD');
    assert.match(q('[data-xp="context"]').textContent, /From Chart Command Centre/);
    assert.equal(act('buy').getAttribute('aria-pressed'), 'true', 'the side follows the signal by default');
    const exp = expected(BULL);
    assert.equal(exp.direction, 'BUY');
    assert.equal(exp.gates.actionable, true, 'every signal gate passed');
    assert.equal(expected({ drift: 0.25 }).direction, 'WAIT', 'a straight, over-extended trend is withheld by the gates');
    assert.match(expected({ drift: 0.25 }).reasons.join(' '), /Signal gates blocked the BUY \(overextended/);
    assert.equal(q('[data-xp="sl"]').value, String(up2(exp.sl)));
    assert.equal(q('[data-xp="tp"]').value, String(up2(exp.tp)));
    assert.ok(exp.sl < 2640.2 && exp.tp > 2640.2 && exp.rr >= 2);
    assert.deepEqual(calls.tfs.slice(0, 4).sort(), ['H1', 'H4', 'M15', 'M5'], 'M15 plan: M15 + M5 timing + H1/H4 context; no D1 needed');
    const lots = Number(q('[data-xp="lots"]').value);
    const stopMoney = (2640.2 - Number(q('[data-xp="sl"]').value)) * 100; // contract 100, tick value 1 per 0.01
    assert.ok(lots > 0 && lots * stopMoney * 1.25 <= 25 + 1e-6 && (lots + 0.01) * stopMoney * 1.25 > 25 || lots === 0.1, 'risk-sized at 0.25%: ' + lots);
    assert.match(q('[data-xp="levelNote"]').textContent, /SIGNAL/);
    assert.equal(q('[data-xp="mode"]').textContent, 'DEMO');
    assert.ok(calls.readingSymbols.includes('XAUUSDm'), 'the house reading uses the exact resolved MT5 name');
    assert.equal(calls.preview.length + calls.place.length, 0, 'opening the panel sends nothing');
    assert.equal(q('[data-xp="againstWarn"]'), null);
  } finally { done(); }
});

test('X2 review → explicit confirm sends exactly one order with the panel\'s lots, SL and TP', async () => {
  const { panel, calls, q, act, done } = world('demo');
  try {
    panel.open('XAUUSD', 'Chart Command Centre'); await settle(30);
    input(q('[data-xp="lots"]'), '0.01'); await settle();
    assert.equal(act('review').textContent, 'Review & execute BUY DEMO order');
    click(act('review')); await settle(30);
    assert.equal(calls.preview.length, 1);
    const exp = expected(BULL);
    assert.deepEqual([calls.preview[0].side, calls.preview[0].lots, calls.preview[0].sl, calls.preview[0].tp, calls.preview[0].environment], ['BUY', 0.01, up2(exp.sl), up2(exp.tp), 'demo']);
    assert.equal(calls.place.length, 0, 'nothing sent at review');
    const confirm = act('confirm');
    assert.equal(confirm.textContent, 'Confirm & execute DEMO order');
    assert.equal(confirm.disabled, true, 'needs the confirmation box');
    const ack = q('[data-xp="liveAck"]'); ack.checked = true; change(ack); await settle();
    click(act('confirm')); await settle(30);
    assert.equal(calls.place.length, 1);
    assert.equal(calls.place[0].manualConfirmed, true);
    assert.equal(calls.place[0].lots, 0.01);
  } finally { done(); }
});

test('X3 SELL against a BUY signal: mirrored levels, a warning and an extra tick before review', async () => {
  const { panel, calls, q, act, done } = world('demo');
  try {
    panel.open('XAU/USD', 'Market Scanner'); await settle(30);
    click(act('sell')); await settle(20);
    const exp = expected(BULL), stop = exp.entry - exp.sl, target = exp.tp - exp.entry;
    const mSl = down2(2640.0 + stop), mTp = down2(2640.0 - target);
    assert.equal(q('[data-xp="sl"]').value, String(mSl), 'the decision\'s stop distance mirrored around the bid');
    assert.equal(q('[data-xp="tp"]').value, String(mTp));
    assert.match(q('[data-xp="againstWarn"]').textContent, /SELL against the BUY signal/);
    assert.equal(act('review').disabled, true, 'review waits for the acknowledgement');
    const ack = q('[data-xp="ackAgainst"]'); ack.checked = true; change(ack); await settle();
    assert.equal(act('review').disabled, false, q('[data-xp="checks"]').textContent);
    click(act('review')); await settle(30);
    assert.equal(calls.preview.length, 1);
    assert.equal(calls.preview[0].side, 'SELL');
    assert.deepEqual([calls.preview[0].sl, calls.preview[0].tp], [mSl, mTp]);
    assert.equal(calls.audit.find(a => a[0] === 'EXEC_PANEL_REVIEW')[1].against, true);
  } finally { done(); }
});

test('X4 WAIT: no side is preselected; a chosen side gets ATR levels and needs the WAIT acknowledgement', async () => {
  const { panel, calls, q, act, done } = world('demo', { trend: FLAT, reading: READING('WAIT', { entry: null, stop_loss: null, tp1: null, tp2: null }) });
  try {
    panel.open('XAU/USD', 'Watchlist'); await settle(30);
    assert.equal(q('[data-xp="dir"]').textContent, 'WAIT');
    assert.equal(act('buy').getAttribute('aria-pressed'), 'false');
    assert.equal(act('review').disabled, true);
    assert.equal(expected(FLAT).direction, 'WAIT');
    click(act('buy')); await settle(20);
    const sl = Number(q('[data-xp="sl"]').value), tp = Number(q('[data-xp="tp"]').value);
    assert.ok(sl < 2640.2 && tp > 2640.2, 'ATR template around the ask');
    assert.ok(Math.abs((tp - 2640.2) - 2 * (2640.2 - sl)) < 0.02, 'target 2R');
    assert.match(q('[data-xp="levelNote"]').textContent, /ATR/);
    assert.match(q('[data-xp="againstWarn"]').textContent, /analysis says WAIT/);
    assert.equal(act('review').disabled, true);
    assert.equal(calls.preview.length, 0);
  } finally { done(); }
});

test('X5 lots are editable only up to the caps: above 0.10 per order or 1% risk at the stop is refused', async () => {
  const { panel, calls, q, act, done } = world('demo');
  try {
    panel.open('XAU/USD', 'Chart Command Centre'); await settle(30);
    input(q('[data-xp="lots"]'), '0.5'); await settle();
    assert.match(q('[data-xp="errors"]').textContent, /bridge cap of 0\.1 per order/);
    assert.equal(act('review').disabled, true);
    input(q('[data-xp="sl"]'), '2620'); input(q('[data-xp="tp"]'), '2682'); await settle();
    input(q('[data-xp="lots"]'), '0.09'); await settle();
    assert.match(q('[data-xp="errors"]').textContent, /above the bridge cap of 1%/);
    assert.equal(act('review').disabled, true);
    input(q('[data-xp="lots"]'), '0.03'); await settle();
    assert.equal(q('[data-xp="errors"]'), null);
    assert.equal(act('review').disabled, false);
    assert.equal(calls.preview.length, 0);
  } finally { done(); }
});

test('X6 REAL: mode shown prominently and Confirm needs the real-money box', async () => {
  const { panel, calls, q, act, done } = world('real');
  try {
    panel.open('XAU/USD', 'Chart Command Centre'); await settle(30);
    assert.equal(q('[data-xp="mode"]').textContent, 'REAL · REAL MONEY');
    click(act('review')); await settle(30);
    assert.equal(calls.preview[0].environment, 'real');
    assert.match(q('[data-xp="liveAck"]').parentElement.textContent, /I confirm this REAL order with real money/);
    assert.equal(act('confirm').disabled, true);
    click(act('confirm')); await settle(10);
    assert.equal(calls.place.length, 0, 'nothing sent without the REAL confirmation');
  } finally { done(); }
});

test('X7 hosted page: analysis and levels only; no preview is possible', async () => {
  const { panel, calls, q, act, done } = world('demo', { local: false, hosted: true });
  try {
    panel.open('XAU/USD', 'Market Scanner'); await settle(30);
    assert.equal(q('[data-xp="dir"]').textContent, 'BUY');
    assert.match(q('[data-xp="blocker"]').textContent, /execution runs only in the PC-local app/);
    assert.equal(act('review').disabled, true);
    click(act('review')); await settle(10);
    assert.equal(calls.preview.length, 0);
  } finally { done(); }
});

test('X8 the direction is re-read just before the preview; a change sends nothing', async () => {
  const { w, panel, calls, q, act, done } = world('demo');
  try {
    panel.open('XAU/USD', 'Chart Command Centre'); await settle(30);
    w.trend = BEAR; // the market turned while the panel was open
    click(act('review')); await settle(30);
    assert.equal(calls.preview.length, 0);
    assert.match(q('[data-xp="msg"]').textContent, /changed from BUY to SELL/);
    assert.equal(q('[data-xp="dir"]').textContent, 'SELL');
  } finally { done(); }
});

test('X9 a market outside the execution catalogue is said so; closing cancels a pending review', async () => {
  const { panel, calls, q, act, done } = world('demo');
  try {
    panel.open('R_100', 'Market Scanner'); await settle(30);
    assert.match(q('[data-xp="context"]').textContent, /R_100 is not in the execution catalogue/);
    click(act('review')); await settle(30);
    assert.equal(calls.preview.length, 1);
    panel.close();
    assert.equal(document.querySelector('[data-xp="panel"]'), null);
    assert.equal(calls.place.length, 0);
  } finally { done(); }
});

/* ------------------------------------------------------------------ S: wiring */
test('X10 a market the connected MT5 account does not offer (owner screenshot 20 Dec: BTCUSD on Exness KE): said plainly, BUY / SELL / Review disabled, nothing sent', async () => {
  const { panel, calls, q, act, store, done } = world('demo', { unresolved: ['BTCUSD'] });
  try {
    panel.open('BTCUSD', 'Sniper Entry'); await settle(30);
    assert.equal(q('[data-xp="symbol"]').value, 'BTCUSD');
    assert.equal(store.getSnapshot().rows.find(r => r.display === 'BTCUSD').status, 'NOT_OFFERED');
    assert.match(q('[data-xp="dirInfo"]').textContent, /BTCUSD is not offered by your connected Exness account: the MT5 terminal has no matching symbol/);
    assert.equal(act('buy').disabled, true);
    assert.equal(act('sell').disabled, true);
    assert.equal(act('review').disabled, true);
    assert.match(q('[data-xp="blocker"]').textContent, /not offered by your connected Exness account/);
    const opt = [...q('[data-xp="symbol"]').options].find(o => o.value === 'BTCUSD');
    assert.match(opt.textContent, /— not on your account$/);
    assert.doesNotMatch([...q('[data-xp="symbol"]').options].find(o => o.value === 'XAUUSD').textContent, /not on your account/);
    click(act('buy')); await settle(10);
    assert.equal(act('buy').getAttribute('aria-pressed'), 'false');
    assert.equal(calls.preview.length + calls.place.length, 0);
    // a market the account does trade still works, with the broker price labelled as such
    const sel = q('[data-xp="symbol"]'); sel.value = 'XAUUSD'; change(sel); await settle(30);
    assert.equal(act('buy').disabled, false);
    assert.match(q('[data-xp="risk"]').textContent, /2640 \/ 2640\.2 \(your broker, MT5\)/);
    assert.match(q('[data-xp="risk"]').textContent, /Risk-sized volume \(0\.25% default; set yours in Settings → Risk limits\)/);
  } finally { done(); }
});

test('X11 a public-feed price is never presented as the broker bid / ask', () => {
  const src = readFileSync(join(root, 'src/execpanel/panel.ts'), 'utf8');
  assert.match(src, /public feed: indicative, not your broker/);
  assert.match(src, /quote\.source === 'bridge' \? ' <span class="xp-mut">\(your broker, MT5\)/);
});

test('X12 a delayed broker quote completes the automatic volume fill without sending an order', async () => {
  let release = () => {};
  const quoteGate = new Promise(resolve => { release = resolve; });
  const { panel, calls, q, act, done } = world('demo', { quoteGate });
  try {
    panel.open('XAU/USD', 'Market Scanner');
    await settle(12);
    assert.ok(q('[data-xp="sl"]').value, 'signal SL can arrive before the broker specification');
    assert.ok(q('[data-xp="tp"]').value, 'signal TP can arrive before the broker specification');
    assert.equal(q('[data-xp="lots"]').value, '', 'volume waits for broker economics instead of being guessed');
    assert.equal(calls.preview.length + calls.place.length, 0);
    release();
    await settle(40);
    assert.ok(Number(q('[data-xp="lots"]').value) > 0, 'the quote subscription retries the incomplete fill');
    assert.ok(q('[data-xp="sl"]').value);
    assert.ok(q('[data-xp="tp"]').value);
    assert.equal(act('review').disabled, false, q('[data-xp="checks"]').textContent);
    assert.ok(calls.readingSymbols.includes('XAUUSDm'), 'a late symbol resolution refreshes the reading with the exact MT5 name');
    assert.equal(calls.preview.length + calls.place.length, 0, 'auto-fill never previews or sends');
  } finally { release(); done(); }
});

test('X13 a manual field edit is not overwritten by a late automatic fill', async () => {
  let release = () => {};
  const quoteGate = new Promise(resolve => { release = resolve; });
  const { panel, calls, q, done } = world('demo', { quoteGate });
  try {
    panel.open('XAU/USD', 'Market Scanner');
    await settle(12);
    input(q('[data-xp="sl"]'), '2600');
    release();
    await settle(40);
    assert.equal(q('[data-xp="sl"]').value, '2600');
    assert.equal(q('[data-xp="lots"]').value, '', 'the operator can finish the ticket manually');
    assert.match(q('[data-xp="levelNote"]').textContent, /Manual values are kept/);
    assert.equal(calls.preview.length + calls.place.length, 0);
  } finally { release(); done(); }
});

test('X14 a withdrawn automatic signal clears stale auto-filled values but never sends', async () => {
  const { w, panel, calls, q, act, done } = world('demo');
  try {
    panel.open('XAU/USD', 'Market Scanner');
    await settle(30);
    assert.ok(q('[data-xp="sl"]').value);
    w.trend = FLAT;
    w.reading = READING('WAIT', { entry: null, stop_loss: null, tp1: null, tp2: null });
    click(act('analyse'));
    await settle(30);
    assert.equal(q('[data-xp="dir"]').textContent, 'WAIT');
    assert.equal(act('buy').getAttribute('aria-pressed'), 'false');
    assert.equal(q('[data-xp="lots"]').value, '');
    assert.equal(q('[data-xp="sl"]').value, '');
    assert.equal(q('[data-xp="tp"]').value, '');
    assert.equal(calls.preview.length + calls.place.length, 0);
  } finally { done(); }
});

test('S1 the button sits in approved analysis views only, never read-only Signal Analyzer, and the panel is the only path it opens', () => {
  const main = readFileSync(join(root, 'src/main.js'), 'utf8');
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  assert.match(html, /id="topExecBtn" type="button" hidden/);
  const views = main.match(/const EXEC_PANEL_VIEWS=new Set\(\[([^\]]+)\]\)/)[1];
  for (const v of ['overview', 'markets', 'tv', 'watch', 'intelligence', 'state', 'sniper', 'gold', 'news', 'automation']) assert.ok(views.includes("'" + v + "'"), v);
  for (const v of ['signals', 'proscalper', 'learn', 'backtest', 'trade', 'settings']) assert.ok(!views.includes("'" + v + "'"), v + ' gets no button (read-only, simulation-only or has its own ticket)');
  assert.match(main, /if\(!EXEC_PANEL_VIEWS\.has\(view\)&&execPanel&&execPanel\.isOpen\(\)\)execPanel\.close\(\);/, 'entering Signal Analyzer closes an already open execution panel');
  assert.match(main, /manual:ensureSharedManualStore\(\),\s*houseReading:/);
  const panel = readFileSync(join(root, 'src/execpanel/panel.ts'), 'utf8');
  assert.doesNotMatch(panel, /bridge\.|placeOrder|order_send|fetch\(/, 'the panel has no order path of its own');
});
