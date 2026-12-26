/*
 * Sniper Entry DEMO desk (src/sniperdesk) + Phase 3D house-engine labels.
 *
 *   E*  engine: broker specs, symbol search (prefix/suffix), house signal BUY/SELL/WAIT, HTF gate,
 *       pre-order checks (margin, lot, spread, closed market, stale quote, DEMO/REAL), sizing that
 *       never upsizes, journal → status vocabulary (never "executed" before the broker confirms)
 *   D*  desk (JSDOM, fake broker-shaped services): opening sends nothing; manual review → explicit
 *       confirm with revalidation; REAL manual orders need their own confirmation (owner decision
 *       18 Dec); auto enable uses origin 'sniper' + typed phrase (REAL: real-money confirm + its own
 *       phrase "ENABLE SNIPER REAL AUTO", owner authorisation 18 Dec)
 *   M*  the shared execution store's hand-off: preview only, in the verified mode only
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
const dom = new JSDOM('<!doctype html><html><head></head><body><section id="desk"></section></body></html>', { url: 'http://127.0.0.1:8788/app' });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
const dir = mkdtempSync(join(tmpdir(), 'sniper-desk-test-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, [
  `export * from ${JSON.stringify(join(root, 'src/sniperdesk/engine.ts'))};`,
  `export { mountSniperDesk } from ${JSON.stringify(join(root, 'src/sniperdesk/desk.ts'))};`,
  `export { ENGINES, HOUSE_ENGINE_ID, engineLabel } from ${JSON.stringify(join(root, 'src/command/engines.ts'))};`,
  `export { createManualStore } from ${JSON.stringify(join(root, 'src/manual/mount.tsx'))};`
].join('\n'));
const out = join(dir, 'desk.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const NOW = Date.UTC(2026, 11, 15, 9, 0, 0);
const sec = ms => Math.floor(ms / 1000);
const QUOTE = (over = {}) => ({ symbol: 'XAUUSDm', requested_symbol: 'XAU/USD', bid: 2640.0, ask: 2640.2, time: sec(NOW) - 1, time_msc: NOW - 1000, volume_min: 0.01, volume_max: 200, volume_step: 0.01,
  contract_size: 100, digits: 2, point: 0.01, tick_size: 0.01, tick_value: 1, tick_value_loss: 1, trade_stops_level: 20, trade_freeze_level: 0, trade_mode: 4, filling_mode: 2,
  category: 'Metals', currency_profit: 'USD', description: 'Gold vs US Dollar', spec_source: 'local MT5 terminal', ...over });
const AVAIL = (tf, trend, direction = 'NEUTRAL') => ({ status: 'AVAILABLE', symbol: 'XAU/USD', timeframe: tf, trend, direction, rsi: 55, macd: { histogram: 0.4 }, atr: 4, ema20: 2638, ema50: 2630, bb: { upper: 2650, lower: 2620 }, volatility: { label: 'NORMAL' }, structure: 'Higher highs', support: [2630], resistance: [2655] });
const EVID = (d1 = 'UPTREND', h4 = 'UPTREND') => M.EVIDENCE_TFS.map(tf => M.evidenceFrom(tf, tf === 'D1' ? AVAIL(tf, d1) : tf === 'H4' ? AVAIL(tf, h4) : AVAIL(tf, 'UPTREND', 'BULLISH')));
const READING = (signal = 'BUY', over = {}) => ({ symbol: 'XAU/USD', signal, confidence: 72, entry: 2640.1, stop_loss: signal === 'SELL' ? 2652 : 2628, tp1: signal === 'SELL' ? 2616 : 2664, tp2: signal === 'SELL' ? 2610 : 2670,
  candle_close: sec(NOW) - 60, votes: 'M5 +3 BUY, H1 +2 BUY', ...over });
const ACCOUNT = (over = {}) => ({ environment: 'demo', currency: 'USD', server: 'Exness-MT5Trial7', accountMasked: '••••3456', balance: 10000, equity: 10000, freeMargin: 9000, margin: 0, openPositions: 0, emergencyStopped: false, at: NOW, ...over });
const LIMITS = { riskPct: 0.25, maxSpreadPoints: null, maxPositions: 1 };
const sig = (signal = 'BUY', ev = EVID(), over = {}) => M.buildSignal({ symbol: 'XAU/USD', brokerSymbol: 'XAUUSDm', reading: M.houseReadingFrom(READING(signal, over), NOW), evidence: ev, now: NOW, digits: 2 });
const checks = (s, acct = ACCOUNT(), spec = M.specFrom(QUOTE()), limits = LIMITS, extra = {}) => M.preOrderChecks({ signal: s, account: acct, spec, limits, now: NOW, localApp: true, hosted: false, ...extra });

/* ------------------------------------------------------------------ engine */
test('E1 broker specification and quote state come only from the broker reply', () => {
  const s = M.specFrom(QUOTE());
  assert.equal(s.symbol, 'XAUUSDm');
  assert.equal(s.requested, 'XAU/USD');
  assert.equal(M.spreadPoints(s), 20);
  assert.equal(M.quoteState(s, NOW), 'LIVE');
  assert.equal(M.quoteState(s, NOW + 60_000), 'DELAYED');
  assert.equal(M.quoteState(s, NOW + 600_000), 'STALE');
  assert.equal(M.quoteState(M.specFrom(QUOTE({ bid: 2641, ask: 2640 })), NOW), 'UNAVAILABLE', 'a crossed pair is no quote');
  assert.equal(M.specFrom({}), null);
});

test('E2 symbol search ranks broker names with prefixes and suffixes and invents nothing', () => {
  const names = ['XAUUSDm', 'XAUUSD.r', 'XAUEUR', '#US30', 'US30Cash', 'mEURUSD', 'EURUSDm', 'GER40'];
  assert.deepEqual(M.matchBrokerSymbols('xauusd', names), ['XAUUSD.r', 'XAUUSDm']);
  assert.deepEqual(M.matchBrokerSymbols('US30', names), ['#US30', 'US30Cash']);
  assert.deepEqual(M.matchBrokerSymbols('EURUSD', names), ['EURUSDm', 'mEURUSD']);
  assert.deepEqual(M.matchBrokerSymbols('NAS100', names), []);
});

test('E3 BUY and SELL come only from the house engine, with levels, R:R, evidence and invalidation', () => {
  const b = sig('BUY');
  assert.equal(b.direction, 'BUY');
  assert.equal(b.engine, M.HOUSE_ENGINE);
  assert.match(b.engineLabel, /House decision · S1/);
  assert.equal(b.sl, 2628); assert.equal(b.tp, 2670);
  assert.equal(b.rr, 2.47); // (2670 - 2640.1) / (2640.1 - 2628)
  assert.ok(b.entryLow < b.entry && b.entryHigh > b.entry, 'entry zone around the entry (ATR band)');
  assert.match(b.invalidation, /2628\.00/);
  assert.equal(b.fresh, true);
  assert.equal(b.evidence.find(e => e.tf === 'H3').status, 'NOT SERVED', 'H3 is never synthesised');
  const s = sig('SELL', EVID('DOWNTREND', 'DOWNTREND'));
  assert.equal(s.direction, 'SELL');
});

test('E4 WAIT is valid and is never forced into a signal', () => {
  assert.equal(sig('WAIT').direction, 'WAIT');
  assert.equal(sig('BUY', EVID('DOWNTREND', 'DOWNTREND')).direction, 'WAIT', 'D1+H4 against: M1 never overrides HTF');
  assert.equal(sig('BUY', EVID('DOWNTREND', 'UPTREND')).direction, 'BUY', 'one HTF against is not a veto');
  assert.equal(sig('BUY', EVID(), { candle_close: sec(NOW) - 3600 }).direction, 'WAIT', 'stale reading');
  assert.equal(sig('BUY', EVID(), { engine: 'pro-scalper' }).direction, 'WAIT', 'another engine never triggers');
  assert.equal(sig('BUY', EVID(), { stop_loss: null }).direction, 'WAIT', 'incomplete levels');
  assert.equal(sig('BUY', EVID(), { stop_loss: 2650 }).direction, 'WAIT', 'stop on the wrong side');
  assert.equal(sig('BUY', EVID(), { error: 'FEED_ERROR', detail: 'no candles' }).direction, 'WAIT');
  const noHtf = M.EVIDENCE_TFS.map(tf => M.evidenceFrom(tf, tf === 'D1' || tf === 'H4' ? { status: 'UNAVAILABLE', detail: 'x' } : AVAIL(tf, 'UPTREND')));
  // Owner correction 21 Dec 2026: D1/H4 are optional context. Missing, the signal stands on its own timeframes with the
  // limitation stated; it is never turned into "analysis incomplete".
  const w = sig('BUY', noHtf);
  assert.equal(w.direction, 'BUY', 'D1/H4 unavailable is a limitation, not a veto');
  assert.match(w.reasons.join(' '), /Limitation: D1\/H4 context is unavailable/);
  assert.doesNotMatch(w.reasons.join(' '), /incomplete/);
});

test('E5 pre-order checks pass for a fresh DEMO BUY and size from risk only', () => {
  const p = checks(sig('BUY'));
  assert.equal(p.ok, true, p.message);
  // 0.25% of 10000 = 25 USD; loss per lot = (2640.2 - 2628)/0.01 * 1 = 1220 → 0.0204… → 0.02 lots (floored)
  assert.equal(p.lots, 0.02);
  assert.equal(p.riskAmount, 25);
  const rich = checks(sig('BUY'), ACCOUNT({ freeMargin: 9_000_000 }));
  assert.equal(rich.lots, p.lots, 'extra free margin never increases the volume');
});

test('E5b MEGA PRO phase 2: sizing includes spread and commission, so the maximum loss incl. costs stays inside the cap', () => {
  const s = sig('BUY');
  const noFee = checks(s);
  // spread 0.2 = 20 ticks × 1 = 20 USD/lot; per lot incl. costs = 1220 + 20 = 1240 → 25 / 1240 = 0.0201… → 0.02
  assert.equal(noFee.costPerLot, 20);
  assert.match(noFee.costNote, /commission unknown/);
  const fee = checks(s, ACCOUNT(), M.specFrom(QUOTE()), LIMITS, { feePerLot: 30 });
  // + 30 USD/lot commission = 1270 per lot → 25 / 1270 = 0.0196… → 0.01 (stop-only sizing would have given 0.02)
  assert.equal(fee.costPerLot, 50);
  assert.equal(fee.lots, 0.01);
  assert.ok(fee.lots * (fee.lossPerLot + fee.costPerLot) <= fee.riskAmount + 1e-9, 'max loss incl. costs ≤ risk cap');
  assert.match(fee.checks.find(c => c.id === 'volume').detail, /spread \+ commission included/);
  // A cost that leaves less than the broker minimum blocks; it is never rounded up.
  const tight = checks(s, ACCOUNT({ equity: 5000, balance: 5000 }), M.specFrom(QUOTE()), LIMITS, { feePerLot: 30 });
  assert.equal(tight.lots, null);
  assert.match(tight.checks.find(c => c.id === 'volume').detail, /incl\. costs.*below the broker minimum/);
  // A nonsensical fee is ignored (never reduces the planned loss).
  assert.equal(checks(s, ACCOUNT(), M.specFrom(QUOTE()), LIMITS, { feePerLot: -5 }).costPerLot, 20);
});

test('E6 every rejection names its exact reason', () => {
  const s = sig('BUY');
  assert.equal(checks(s, ACCOUNT({ environment: 'contest' })).code, 'ACCOUNT_MODE_UNVERIFIED');
  assert.equal(checks(s, ACCOUNT({ environment: 'real' })).ok, true, 'a verified REAL account passes the local checks (manual, confirmed per order)');
  assert.equal(checks(s, null).code, 'ACCOUNT_UNVERIFIED');
  assert.equal(checks(s, ACCOUNT(), M.specFrom(QUOTE()), LIMITS, { hosted: true }).code, 'LOCAL_APP_REQUIRED');
  assert.equal(checks(sig('WAIT')).code, 'SIGNAL_WAIT');
  assert.equal(checks(s, ACCOUNT(), M.specFrom(QUOTE({ trade_mode: 3 }))).code, 'INSTRUMENT_NOT_TRADABLE');
  assert.equal(checks(s, ACCOUNT(), M.specFrom(QUOTE({ time_msc: NOW - 60_000 }))).code, 'QUOTE_STALE');
  const closed = checks(s, ACCOUNT(), M.specFrom(QUOTE({ time_msc: NOW - 3_600_000 })));
  assert.equal(closed.code, 'QUOTE_STALE');
  assert.equal(closed.checks.find(c => c.id === 'market').ok, false, 'no tick for an hour: market treated as closed');
  assert.equal(checks(s, ACCOUNT(), M.specFrom(QUOTE()), { ...LIMITS, maxSpreadPoints: 10 }).code, 'SPREAD_ABOVE_LIMIT');
  const lot = checks(s, ACCOUNT(), M.specFrom(QUOTE({ volume_min: 0.1, volume_step: 0.1 })));
  assert.equal(lot.code, 'VOLUME_INVALID');
  assert.match(lot.message, /Not rounded up/);
  assert.equal(checks(s, ACCOUNT(), M.specFrom(QUOTE({ trade_stops_level: 2000 }))).code, 'SLTP_INVALID');
  assert.equal(checks(s, ACCOUNT({ freeMargin: 0 })).code, 'MARGIN_INSUFFICIENT');
  assert.equal(checks(s, ACCOUNT({ openPositions: 1 })).code, 'POSITION_LIMIT');
  assert.equal(checks(s, ACCOUNT({ emergencyStopped: true })).code, 'EMERGENCY_STOP');
  const m = M.marginCheck(950, 900);
  assert.equal(m.ok, false);
  assert.match(m.detail, /insufficient free margin/);
  assert.equal(M.marginCheck(null, 900).ok, false, 'no broker margin, no order');
  assert.equal(M.marginCheck(50, 900).ok, true);
});

test('E7 journal events map to the status vocabulary; ACK alone is not a position', () => {
  const t = M.timelineFromEvents([
    { event: 'SCAN', at: 1, markets: 3, chosen: 'US30' },
    { event: 'ORDER_SENDING', at: 2, symbol: 'US30', side: 'BUY', lots: 1.66, sl: 98.5, tp: 104, risk_pct: 0.249, environment: 'demo' },
    { event: 'ORDER_FILLED', at: 3, retcode: 10009, deal: 5, evidence: 'ACKNOWLEDGED_NOT_POSITION_VERIFIED' },
    { event: 'ORDER_FILLED', at: 4, retcode: 10009, deal: 6, evidence: 'POSITION_VERIFIED', position: 77, fill_price: 100 },
    { event: 'ORDER_REJECTED', at: 5, retcode: 10019, broker_comment: 'No money' },
    { event: 'ORDER_UNKNOWN', at: 6, retcode: null },
    { event: 'SKIPPED', at: 7, code: 'MARGIN', side: 'BUY' }
  ]);
  assert.deepEqual(t.map(r => r.status), ['SCANNING', 'ORDER SUBMITTED', 'ORDER ACCEPTED', 'ORDER ACCEPTED', 'POSITION OPENED', 'ORDER REJECTED', 'EXECUTION FAILED', 'BLOCKED']);
  assert.match(t[5].detail, /10019 · No money/);
  for (const s of t) assert.ok([...M.STATUSES, 'BLOCKED', 'NO SIGNAL', 'IDLE'].includes(s.status));
  assert.equal(M.manualStatus('acknowledged', 'MT5 reported a fill'), 'ORDER ACCEPTED');
  assert.equal(M.manualStatus('confirmed', ''), 'POSITION OPENED');
  assert.equal(M.manualStatus('failed', 'MT5 rejected (retcode 10019)'), 'ORDER REJECTED');
  assert.equal(M.manualStatus('review', ''), 'WAITING FOR CONFIRMATION');
  assert.equal(M.STATUSES.length, 12);
});

test('E8 Phase 3D: one house engine, everything else method-specific', () => {
  const house = M.ENGINES.filter(e => e.role === 'house');
  assert.equal(house.length, 1);
  assert.equal(house[0].id, 'gold-card-technical-mtf-v1');
  assert.equal(M.HOUSE_ENGINE_ID, M.HOUSE_ENGINE);
  assert.match(M.engineLabel('pro-scalper'), /Method-specific view .* not the house decision/);
  assert.match(M.engineLabel('nope'), /Unlabelled/);
  const server = readFileSync(join(root, 'server/app.js'), 'utf8');
  assert.match(server, /AUTOTRADE_ENGINE\s*=\s*'gold-card-technical-mtf-v1'/, 'the automation trades the same house engine');
  const policy = JSON.parse(readFileSync(join(root, 'bridge/autotrade_policy.json'), 'utf8'));
  assert.equal(policy.signalEngine, M.HOUSE_ENGINE_ID);
});

/* ------------------------------------------------------------------ desk (JSDOM) */
const settle = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 0)); };
function fakeManual(world) {
  const listeners = new Set();
  const snap = () => ({ visible: false, flow: world.flow, execLog: world.execLog, positions: { items: [], state: 'ready' } });
  return {
    calls: world.calls,
    getSnapshot: snap, subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn); }, start: () => world.calls.push(['start']), stop: () => world.calls.push(['stop']),
    async stageSignal(plan, env) {
      world.calls.push(['stage', plan, env]);
      if (world.account.environment !== env) return 'ACCOUNT_MODE_MISMATCH';
      world.flow = { id: 'f1', kind: 'order', stage: 'review', environment: env, symbol: 'XAUUSDm', title: 'MARKET BUY XAUUSD', lines: [{ label: 'Lots', value: '0.02' }], previewId: 'p1', intentId: 'i1', expiresAt: NOW + 30_000,
        message: 'Broker checks passed at this preview only.', liveAck: env !== 'real', request: {}, brokerMargin: world.previewMargin };
      listeners.forEach(f => f()); return null;
    },
    async confirm() { world.calls.push(['confirm']); world.flow = { ...world.flow, stage: 'acknowledged', message: 'MT5 reported a fill: 0.02 lots @ 2640.2 · ticket #9001' }; listeners.forEach(f => f()); },
    closeFlow() { world.calls.push(['closeFlow']); world.flow = null; listeners.forEach(f => f()); },
    setLiveAck(v) { world.calls.push(['ack', v]); if (world.flow) world.flow = { ...world.flow, liveAck: v }; listeners.forEach(f => f()); }
  };
}
function deskWorld(over = {}) {
  const world = { calls: [], flow: null, execLog: [], previewMargin: 52.8, reading: READING('BUY'), account: { environment: 'demo', currency: 'USD', server: 'Exness-MT5Trial7', account_masked: '••••3456', balance: 10000, equity: 10000, margin: 0, margin_free: 9000, open_positions_count: 0, ts: sec(NOW) },
    auto: { type: 'autotrade_log', ok: true, events: [], automation: { state: 'OFF', on: false, environment: null, origin: null, reason: 'Automation is OFF.', confirm_phrases: { demo: 'ENABLE DEMO AUTO TRADING', real: 'ENABLE REAL AUTO TRADING', sniper_real: 'ENABLE SNIPER REAL AUTO' },
      sniper: { settings: { paused: false, no_new_entries: false, symbols: null, risk_pct: 0.25, daily_loss_pct: 1, max_spread_points: null, max_trades_per_day: null, sessions: null }, trades_today: 0, sessions_catalog: { asia: [0, 8], london: [7, 16], newyork: [12, 21] }, ceilings: { risk_pct: 0.25, daily_loss_pct: 1 } } } },
    autoCalls: [], prompts: [], local: true, hosted: false, ...over };
  world.manual = fakeManual(world);
  const deps = {
    instruments: [{ s: 'XAU/USD', n: 'Gold', d: 2 }, { s: 'EUR/USD', n: 'Euro', d: 5 }],
    localApp: () => world.local, hosted: () => world.hosted, bridgeStatus: () => (world.hosted ? 'idle' : 'connected'), brokerType: () => (world.hosted ? null : 'mt5'),
    account: () => world.account, refreshAccount: async () => {},
    quotes: async syms => ({ type: 'quotes', quotes: syms.filter(s => s === 'XAU/USD' || s === 'XAUUSDm').map(s => QUOTE({ requested_symbol: s })), unresolved: syms.filter(s => s !== 'XAU/USD' && s !== 'XAUUSDm').map(s => ({ requested: s })) }),
    search: async q => ({ type: 'search', names: ['XAUUSDm', 'XAUEUR'].filter(n => n.toLowerCase().includes(q.toLowerCase().replace(/[^a-z]/g, ''))) }),
    symbols: async () => ({ type: 'symbols', symbols: [{ symbol: 'XAUUSDm' }, { symbol: 'EURUSDm' }] }),
    houseReading: async () => world.reading,
    analyze: async (_s, tf) => (tf === 'D1' || tf === 'H4' ? AVAIL(tf, 'UPTREND') : AVAIL(tf, 'UPTREND', 'BULLISH')),
    analyzeBroker: async (_s, tf) => AVAIL(tf, 'UPTREND'),
    autotrade: async (stage, payload) => { world.autoCalls.push([stage, payload]); if (stage === 'enable') world.auto = { ...world.auto, automation: { ...world.auto.automation, on: true, state: 'ON', environment: payload.environment, origin: 'sniper' } }; return world.auto; },
    manual: world.manual, openTicket: () => world.calls.push(['openTicket']),
    prompt: text => { world.prompts.push(text); return world.typed ?? 'ENABLE DEMO AUTO TRADING'; }, confirm: text => { world.confirms = [...(world.confirms ?? []), text]; return world.confirmAnswer ?? true; }, audit: () => {},
    storage: null, now: () => NOW, setInterval: () => 0, clearInterval: () => {}
  };
  const el = document.getElementById('desk');
  el.innerHTML = '';
  const desk = M.mountSniperDesk(el, deps);
  return { world, deps, desk, el, q: s => el.querySelector(s), act: a => el.querySelector('[data-sdk-act="' + a + '"]') };
}
const click = el => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

test('D1 opening the desk shows broker facts and sends nothing', async () => {
  const { world, desk, el, q } = deskWorld();
  try {
    desk.show(); await settle();
    assert.equal(q('[data-sdk="mode"]').textContent, 'DEMO');
    assert.match(el.textContent, /Exness MT5 · Exness-MT5Trial7/);
    assert.match(el.textContent, /Free margin9000\.00 USD/);
    assert.equal(world.calls.filter(c => c[0] === 'stage' || c[0] === 'confirm').length, 0);
    assert.deepEqual(world.autoCalls.map(c => c[0]), ['log'], 'only a status read');
    assert.equal(el.querySelectorAll('[data-execution-action],[data-readonly-execution],[data-close-mt5-ticket]').length, 0);
  } finally { desk.dispose(); }
});

test('D2 auto discovery ranks tradable markets, then manual review → explicit confirm with revalidation', async () => {
  const { world, desk, el, q, act } = deskWorld();
  try {
    desk.show(); await settle();
    click(act('discover')); await settle(30);
    assert.match(el.textContent, /XAUUSDm/);
    assert.match(el.textContent, /Not offered on this account/, 'EUR/USD has no broker symbol here and is listed honestly');
    assert.equal(q('[data-sdk="signal"]').textContent, 'BUY');
    assert.equal(q('[data-sdk="status"]').textContent, 'SIGNAL DETECTED');
    assert.match(el.textContent, /House decision · S1 · gold-card-technical-mtf-v1/);
    assert.equal(act('review').disabled, false);
    click(act('review')); await settle(30);
    const stage = world.calls.find(c => c[0] === 'stage');
    assert.deepEqual(stage[1], { symbol: 'XAU/USD', side: 'BUY', sl: 2628, tp: 2670, riskPct: 0.25 });
    assert.equal(q('[data-sdk="status"]').textContent, 'WAITING FOR CONFIRMATION');
    assert.equal(world.calls.filter(c => c[0] === 'confirm').length, 0, 'nothing sent before the explicit confirmation');
    click(act('confirm')); await settle(30);
    assert.equal(world.calls.filter(c => c[0] === 'confirm').length, 1);
    assert.equal(q('[data-sdk="status"]').textContent, 'ORDER ACCEPTED', 'accepted, not "opened", until the book shows the position');
    assert.match(q('[data-sdk="brokerResponse"]').textContent, /ticket #9001/);
  } finally { desk.dispose(); }
});

test('D3 the signal is revalidated immediately before submit', async () => {
  const { world, desk, q, act } = deskWorld();
  try {
    desk.show(); await settle();
    click(act('discover')); await settle(30);
    click(act('review')); await settle(30);
    world.reading = READING('WAIT');
    click(act('confirm')); await settle(30);
    assert.equal(world.calls.filter(c => c[0] === 'confirm').length, 0);
    assert.equal(q('[data-sdk="status"]').textContent, 'BLOCKED');
    assert.match(q('[data-sdk="statusDetail"]').textContent, /changed to WAIT/);
  } finally { desk.dispose(); }
});

test('D3b cancelling a preview sends nothing and leaves the waiting state', async () => {
  const { world, desk, q, act } = deskWorld();
  try {
    desk.show(); await settle();
    click(act('discover')); await settle(30);
    click(act('review')); await settle(30);
    assert.equal(q('[data-sdk="status"]').textContent, 'WAITING FOR CONFIRMATION');
    click(act('cancel')); await settle(10);
    assert.equal(world.calls.filter(c => c[0] === 'confirm').length, 0);
    assert.equal(q('[data-sdk="status"]').textContent, 'SIGNAL DETECTED');
    assert.match(q('[data-sdk="statusDetail"]').textContent, /nothing was sent/);
  } finally { desk.dispose(); }
});

test('D4 insufficient broker margin closes the preview; nothing is sent', async () => {
  const { world, desk, q, act } = deskWorld({ previewMargin: 9500 });
  try {
    desk.show(); await settle();
    click(act('discover')); await settle(30);
    click(act('review')); await settle(30);
    assert.ok(world.calls.some(c => c[0] === 'closeFlow'));
    assert.equal(q('[data-sdk="status"]').textContent, 'BLOCKED');
    assert.match(q('[data-sdk="statusDetail"]').textContent, /MARGIN_INSUFFICIENT — 9500\.00 required · 9000\.00 free/);
  } finally { desk.dispose(); }
});

test('D5 a REAL account: manual order with its own confirmation; auto needs its own REAL phrase; mode shown prominently', async () => {
  const { world, desk, el, q, act } = deskWorld();
  world.account = { ...world.account, environment: 'real' };
  try {
    desk.show(); await settle();
    assert.equal(q('[data-sdk="mode"]').textContent, 'REAL · REAL MONEY');
    assert.match(q('[data-sdk="realWarn"]').textContent, /real money.*own confirmation.*Automatic REAL execution stays OFF until you switch it on with its own typed confirmation/s);
    assert.equal(act('review').textContent, 'Review REAL order', 'the review label follows the verified mode');
    click(act('discover')); await settle(30);
    assert.equal(act('review').disabled, false);
    click(act('review')); await settle(30);
    const stage = world.calls.find(c => c[0] === 'stage');
    assert.equal(stage[2], 'real', 'the hand-off names the verified mode explicitly');
    assert.equal(q('[data-sdk="status"]').textContent, 'WAITING FOR CONFIRMATION');
    const confirm = act('confirm');
    assert.equal(confirm.textContent, 'Confirm REAL order');
    assert.equal(confirm.disabled, true, 'REAL needs the explicit box first');
    const ack = q('[data-sdk="ack"]');
    assert.match(ack.parentElement.textContent, /I confirm this REAL order with real money/);
    click(confirm); await settle(10);
    assert.equal(world.calls.filter(c => c[0] === 'confirm').length, 0, 'nothing sent without the REAL confirmation');
    ack.checked = true; ack.dispatchEvent(new el.ownerDocument.defaultView.Event('change', { bubbles: true })); await settle(10);
    assert.equal(act('confirm').disabled, false);
    click(act('confirm')); await settle(30);
    assert.equal(world.calls.filter(c => c[0] === 'confirm').length, 1, 'exactly one REAL order, after its own confirmation');
    click(el.querySelector('[data-sdk-mode="AUTO"]')); await settle(10);
    assert.equal(el.querySelector('[data-sdk-mode="AUTO"]').textContent, 'Auto REAL');
    assert.equal(act('autoOn').textContent, 'Enable automatic REAL execution');
    assert.equal(world.autoCalls.filter(c => c[0] === 'enable').length, 0, 'opening AUTO never enables anything');
  } finally { desk.dispose(); }
});

test('D5c Sniper AUTO on REAL: real-money confirm, then the separate typed phrase, origin sniper, REAL controls', async () => {
  const { world, desk, el, q, act } = deskWorld({ typed: 'ENABLE SNIPER REAL AUTO' });
  world.account = { ...world.account, environment: 'real' };
  try {
    desk.show(); await settle();
    click(el.querySelector('[data-sdk-mode="AUTO"]')); await settle(10);
    // Declining the real-money dialog sends nothing and asks for no phrase.
    world.confirmAnswer = false;
    click(act('autoOn')); await settle(10);
    assert.equal(world.autoCalls.filter(c => c[0] === 'enable').length, 0);
    assert.equal(world.prompts.length, 0);
    assert.match(world.confirms[0], /REAL MONEY.*0\.25% risk each, a 1% daily loss stop and one position at a time/s);
    world.confirmAnswer = true;
    click(act('autoOn')); await settle(10);
    assert.match(world.prompts[0], /Type exactly: ENABLE SNIPER REAL AUTO/);
    const en = world.autoCalls.find(c => c[0] === 'enable');
    assert.deepEqual(en[1], { environment: 'real', confirmed: true, acknowledge_risk: true, confirm_phrase: 'ENABLE SNIPER REAL AUTO', origin: 'sniper' });
    assert.match(q('[data-sdk="sniperRealOn"]').textContent, /Sniper AUTO is ON for the REAL account — real money/);
    assert.ok(act('autoOff'), 'the OFF switch is shown while it runs');
    click(act('pause')); await settle(10);
    assert.deepEqual(world.autoCalls.filter(c => c[0] === 'settings').at(-1)[1], { environment: 'real', settings: { paused: true } });
    const form = el.querySelector('[data-sdk="controls"]');
    assert.match(form.textContent, /REAL controls \(can only tighten the policy; leave risk \/ daily loss empty to use your limits from Settings → Risk limits\)/);
    form.querySelector('[name="take_profit"]').value = 'TP1';
    form.querySelector('[name="next_market"]').value = 'other';
    click(act('saveControls')); await settle(10);
    const saved = world.autoCalls.filter(c => c[0] === 'settings').at(-1)[1];
    assert.equal(saved.environment, 'real');
    assert.equal(saved.settings.take_profit, 'TP1');
    assert.equal(saved.settings.next_market, 'other');
  } finally { desk.dispose(); }
});

test('D5d without the bridge-reported Sniper REAL phrase nothing is enabled', async () => {
  const { world, desk, el, q, act } = deskWorld();
  world.account = { ...world.account, environment: 'real' };
  world.auto = { ...world.auto, automation: { ...world.auto.automation, confirm_phrases: { demo: 'ENABLE DEMO AUTO TRADING', real: 'ENABLE REAL AUTO TRADING' } } };
  try {
    desk.show(); await settle();
    click(el.querySelector('[data-sdk-mode="AUTO"]')); await settle(10);
    click(act('autoOn')); await settle(10);
    assert.equal(world.autoCalls.filter(c => c[0] === 'enable').length, 0);
    assert.match(q('[data-sdk="statusDetail"]').textContent, /did not report the Sniper REAL confirmation phrase/);
  } finally { desk.dispose(); }
});

test('D5e a mistyped phrase (owner screenshot 20 Dec: CONFIRM_PHRASE_REQUIRED) is explained and sends nothing; surrounding spaces are ignored', async () => {
  const { world, desk, el, q, act } = deskWorld();
  try {
    desk.show(); await settle();
    click(el.querySelector('[data-sdk-mode="AUTO"]')); await settle(10);
    world.typed = 'enable demo auto trading';
    click(act('autoOn')); await settle(10);
    assert.equal(world.autoCalls.filter(c => c[0] === 'enable').length, 0, 'nothing reaches the bridge');
    assert.equal(q('[data-sdk="status"]').textContent, 'BLOCKED');
    assert.match(q('[data-sdk="statusDetail"]').textContent, /did not match, so automatic DEMO execution stays OFF\. Type exactly: ENABLE DEMO AUTO TRADING \(in capital letters\)/);
    world.typed = 'ENABLE DEMO AUTO';
    click(act('autoOn')); await settle(10);
    assert.equal(world.autoCalls.filter(c => c[0] === 'enable').length, 0);
    assert.doesNotMatch(q('[data-sdk="statusDetail"]').textContent, /capital letters/);
    world.typed = '  ENABLE DEMO AUTO TRADING ';
    click(act('autoOn')); await settle(10);
    const en = world.autoCalls.filter(c => c[0] === 'enable');
    assert.equal(en.length, 1);
    assert.equal(en[0][1].confirm_phrase, 'ENABLE DEMO AUTO TRADING', 'trimmed before sending; the bridge still checks the exact phrase');
  } finally { desk.dispose(); }
});

test('D5b a REAL review is refused if the account changes mode before confirm', async () => {
  const { world, desk, q, act, el } = deskWorld();
  world.account = { ...world.account, environment: 'real' };
  try {
    desk.show(); await settle();
    click(act('discover')); await settle(30);
    click(act('review')); await settle(30);
    const ack = q('[data-sdk="ack"]');
    ack.checked = true; ack.dispatchEvent(new el.ownerDocument.defaultView.Event('change', { bubbles: true })); await settle(10);
    world.account = { ...world.account, environment: 'demo' };
    click(act('confirm')); await settle(30);
    assert.equal(world.calls.filter(c => c[0] === 'confirm').length, 0);
    assert.equal(q('[data-sdk="status"]').textContent, 'BLOCKED');
    assert.match(q('[data-sdk="statusDetail"]').textContent, /no longer the verified REAL account/);
  } finally { desk.dispose(); }
});

test('D6 auto DEMO: typed phrase, origin sniper, controls only through the bridge', async () => {
  const { world, desk, el, act } = deskWorld();
  try {
    desk.show(); await settle();
    click(el.querySelector('[data-sdk-mode="AUTO"]')); await settle(10);
    click(act('autoOn')); await settle(10);
    assert.match(world.prompts[0], /Type exactly: ENABLE DEMO AUTO TRADING/);
    const en = world.autoCalls.find(c => c[0] === 'enable');
    assert.deepEqual(en[1], { environment: 'demo', confirmed: true, acknowledge_risk: true, confirm_phrase: 'ENABLE DEMO AUTO TRADING', origin: 'sniper' });
    click(act('pause')); await settle(10);
    assert.deepEqual(world.autoCalls.filter(c => c[0] === 'settings').at(-1)[1], { environment: 'demo', settings: { paused: true } });
    const form = el.querySelector('[data-sdk="controls"]');
    form.querySelector('[name="risk_pct"]').value = '0.1';
    form.querySelector('[name="max_trades_per_day"]').value = '3';
    form.querySelector('input[name="session"][value="london"]').checked = true;
    click(act('saveControls')); await settle(10);
    assert.deepEqual(world.autoCalls.filter(c => c[0] === 'settings').at(-1)[1].settings, { risk_pct: 0.1, daily_loss_pct: 1, max_spread_points: null, max_trades_per_day: 3, sessions: ['london'], symbols: null, take_profit: 'TP2', next_market: 'any', max_positions: 1 });
  } finally { desk.dispose(); }
});

/* Owner report 21 Dec 2026: "the drop-down list keeps on disappearing, not able to select". */
test('D12 an open drop-down is never redrawn under the pointer; the redraw runs once it closes', async () => {
  const { deps, desk, el } = deskWorld();
  const ticks = [];
  deps.setInterval = (fn, ms) => { ticks.push({ fn, ms }); return ticks.length; };
  try {
    desk.show(); await settle();
    click(el.querySelector('[data-sdk-mode="AUTO"]')); await settle(10);
    for (const pick of ['[data-sdk="tf"]', 'form[data-sdk="controls"] [name="take_profit"]', 'form[data-sdk="controls"] [name="max_positions"]']) {
      const sel = el.querySelector(pick);
      assert.ok(sel, pick);
      sel.focus();
      assert.equal(document.activeElement, sel);
      for (const t of ticks) t.fn();          // the 5 s and 10 s refresh timers fire while the list is open
      desk.refresh(); await settle(10);
      assert.equal(el.querySelector(pick), sel, pick + ' survives every periodic redraw while it is open');
      assert.equal(document.activeElement, sel);
      sel.blur(); await settle(10);
      assert.notEqual(el.querySelector(pick), sel, pick + ': the postponed redraw ran after it closed');
    }
    // Choosing a timeframe applies at once.
    const tf = el.querySelector('[data-sdk="tf"]');
    tf.focus(); tf.value = 'H1'; tf.dispatchEvent(new window.Event('change', { bubbles: true })); await settle(10);
    assert.notEqual(el.querySelector('[data-sdk="tf"]'), tf, 'redrawn at once after the choice');
    assert.equal(el.querySelector('[data-sdk="tf"]').value, 'H1');
  } finally { desk.dispose(); }
});

/* Owner request 21 Dec 2026: "not able to do more than one trade; I should be able to select the number of markets". */
test('D13 max open positions: a choice of 1-10, raising needs SET POSITIONS <n>, lowering does not', async () => {
  const { world, desk, el, act } = deskWorld();
  try {
    desk.show(); await settle();
    click(el.querySelector('[data-sdk-mode="AUTO"]')); await settle(10);
    const sel = () => el.querySelector('form[data-sdk="controls"] [name="max_positions"]');
    assert.deepEqual([...sel().options].map(o => o.value), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);
    assert.equal(sel().value, '1');
    assert.match(el.textContent, /Positions1 max \(account-wide\)/);
    sel().value = '3';
    world.typed = 'SET POSITIONS 2';
    click(act('saveControls')); await settle(10);
    assert.match(world.prompts.at(-1), /Allow up to 3 open positions at once \(one per market\)[\s\S]*Type exactly: SET POSITIONS 3$/);
    assert.equal(world.autoCalls.filter(c => c[0] === 'settings').length, 0, 'a mismatched phrase sends nothing');
    assert.match(el.textContent, /did not match, so the controls were not saved\. Type exactly: SET POSITIONS 3/);
    sel().value = '3';
    world.typed = 'set positions 3';
    click(act('saveControls')); await settle(10);
    const sent = world.autoCalls.filter(c => c[0] === 'settings').at(-1)[1];
    assert.equal(sent.settings.max_positions, 3);
    assert.equal(sent.confirm_phrase, 'SET POSITIONS 3');
    // The bridge now reports 3 (2 open): the desk shows it and lowering needs no phrase.
    world.auto = { ...world.auto, automation: { ...world.auto.automation, on: true, state: 'ON', environment: 'demo', origin: 'sniper', limits: { max_positions_account_wide: 3 },
      open_trades: [{ side: 'BUY', symbol: 'XAU/USD', lots: 0.02 }, { side: 'SELL', symbol: 'EUR/USD', lots: 0.1 }],
      sniper: { ...world.auto.automation.sniper, settings: { ...world.auto.automation.sniper.settings, max_positions: 3 } } } };
    click(act('autoRefresh')); await settle(10);
    assert.equal(sel().value, '3');
    assert.match(el.textContent, /Positions2 open · 3 max \(account-wide, one per market\)/);
    assert.match(el.textContent, /2 of 3 positions open: BUY XAU\/USD · 0\.02 lots \| SELL EUR\/USD · 0\.1 lots · scanning for more/);
    const prompts = world.prompts.length;
    sel().value = '2';
    click(act('saveControls')); await settle(10);
    assert.equal(world.prompts.length, prompts, 'lowering asks nothing');
    const lowered = world.autoCalls.filter(c => c[0] === 'settings').at(-1)[1];
    assert.equal(lowered.settings.max_positions, 2); assert.equal(lowered.confirm_phrase, undefined);
  } finally { desk.dispose(); }
});

test('D9 trading cost (owner screenshot 20 Dec: FEE_UNCONFIGURED): shown, saved with SET FEE <value> per account, Enable unlocked', async () => {
  const { world, deps, desk, el, act, q } = deskWorld();
  const feeCalls = [];
  let fee = { type: 'fee_config', ok: true, code: 'STATUS', configured: false, fee_per_lot: null, source: 'not set', currency: 'USD', observed: { positions: 0, median: null, max: null }, recent_changes: [] };
  deps.feeConfig = async payload => {
    feeCalls.push(payload);
    if (payload?.set) {
      if (payload.set.confirm_phrase !== 'SET FEE ' + payload.set.value) return { ...fee, ok: false, code: 'CONFIRM_PHRASE_REQUIRED', message: 'Type exactly' };
      fee = { ...fee, code: 'SAVED', configured: true, fee_per_lot: payload.set.value, source: 'saved' };
    }
    return fee;
  };
  try {
    desk.show(); await settle();
    click(el.querySelector('[data-sdk-mode="AUTO"]')); await settle(10);
    assert.deepEqual(feeCalls[0], {}, 'opening only reads the cost');
    const box = q('[data-sdk="fee"]');
    assert.equal(box.getAttribute('data-set'), 'false');
    assert.match(box.textContent, /NOT SET — automatic execution and protected entries stay blocked until you set it\. The bridge never assumes zero\./);
    assert.match(box.textContent, /Standard and Pro accounts without commission \(enter 0\)/);
    assert.equal(act('autoOn').disabled, true, 'Enable waits for the cost');
    // Empty value: nothing is asked or sent.
    click(act('saveFee')); await settle(10);
    assert.equal(feeCalls.length, 1);
    assert.match(el.textContent, /Enter the round-trip cost per 1\.00 lot/);
    // Mistyped phrase: nothing is sent.
    const input = () => el.querySelector('[data-sdk="feeValue"]');
    input().value = '0'; input().dispatchEvent(new window.Event('input', { bubbles: true }));
    world.typed = 'SET FEE 1';
    click(act('saveFee')); await settle(10);
    assert.match(world.prompts.at(-1), /0 means the broker charges NO commission on this account; enter 0 only if you verified that\./);
    assert.match(world.prompts.at(-1), /Type exactly: SET FEE 0$/);
    assert.equal(feeCalls.length, 1);
    assert.match(el.textContent, /trading cost was not saved\. Type exactly: SET FEE 0\./);
    // Correct phrase (any case): saved through the bridge, Enable unlocked, then the DEMO phrase flow as before.
    input().value = '0';
    world.typed = 'set fee 0';
    click(act('saveFee')); await settle(10);
    assert.deepEqual(feeCalls.at(-1), { set: { value: 0, confirm_phrase: 'SET FEE 0' } });
    assert.match(q('[data-sdk="fee"]').textContent, /0 USD per lot \(saved for this account\)/);
    assert.match(el.textContent, /Trading cost saved for this account: 0 per lot\. You can now enable automatic execution\./);
    assert.equal(act('autoOn').disabled, false);
    world.typed = 'ENABLE DEMO AUTO TRADING';
    click(act('autoOn')); await settle(10);
    assert.ok(world.autoCalls.some(c => c[0] === 'enable'));
    assert.equal(world.calls.filter(c => c[0] === 'stage' || c[0] === 'confirm').length, 0, 'no order involved');
  } finally { desk.dispose(); }
});

test('D9b a cost from START_PROTECTED_LOCAL.bat is shown read-only; MT5 history is offered as evidence only', async () => {
  const { deps, desk, el, act, q } = deskWorld();
  deps.feeConfig = async () => ({ type: 'fee_config', ok: true, configured: true, fee_per_lot: 7, source: 'environment', currency: 'USD', observed: { positions: 4, median: 7, max: 7.5 } });
  try {
    desk.show(); await settle();
    click(el.querySelector('[data-sdk-mode="AUTO"]')); await settle(10);
    const box = q('[data-sdk="fee"]');
    assert.match(box.textContent, /7 USD per lot \(set by START_PROTECTED_LOCAL\.bat for this run\)/);
    assert.match(box.textContent, /your last 4 closed trades on this account were charged 7 USD per lot round trip \(highest 7\.5\)/);
    assert.equal(act('saveFee'), null);
  } finally { desk.dispose(); }
});

test('D10 auto discovery (owner screenshot 20 Dec: "last scan 1864 s ago"): runs on open and catches up after a missed timer', async () => {
  const { world, deps, desk, el } = deskWorld();
  let t = NOW; const ticks = [];
  let scans = 0;
  const symbols = deps.symbols; deps.symbols = async () => { scans++; return symbols(); };
  deps.now = () => t; deps.setInterval = (fn, ms) => { ticks.push({ fn, ms }); return ticks.length; };
  try {
    click(el.querySelector('[data-sdk="autoDiscovery"]')); await settle(20);
    assert.equal(scans, 0, 'nothing runs while the desk is hidden');
    desk.show(); await settle(20);
    const tick = ticks.find(x => x.ms === 5_000).fn;
    assert.equal(ticks.some(x => x.ms === 5 * 60_000), false, 'no separate 5-minute browser timer to be throttled');
    tick(); await settle(20);
    assert.equal(scans, 1, 'first scan right after opening');
    assert.match(el.textContent, /last scan 0 s ago · next automatic scan in 5 min/);
    t += 60_000; tick(); await settle(20);
    assert.equal(scans, 1);
    t += 30 * 60_000; tick(); await settle(20);   // the tab slept; one catch-up scan, not six
    assert.equal(scans, 2);
    tick(); await settle(20);
    assert.equal(scans, 2);
    t += 2 * 60_000; tick(); await settle(20);
    assert.match(el.textContent, /last scan 2 min ago · next automatic scan in 3 min/);
    world.hosted = true; t += 10 * 60_000; tick(); await settle(20);
    assert.equal(scans, 2, 'no scan while the broker is not connected');
    assert.match(el.textContent, /auto discovery paused: Exness not connected|analysis only/i);
  } finally { desk.dispose(); }
});

test('D11 automation labels and placeholders fit (owner screenshot 20 Dec: truncated text)', async () => {
  const { desk, el } = deskWorld();
  try {
    desk.show(); await settle();
    click(el.querySelector('[data-sdk-mode="AUTO"]')); await settle(10);
    const css = document.getElementById('sniperDeskStyles').textContent;
    assert.match(css, /\.sdk-kv span\{[^}]*white-space:normal/);
    assert.doesNotMatch(css, /\.sdk-kv span\{[^}]*text-overflow:ellipsis/);
    for (const i of el.querySelectorAll('[data-sdk="controls"] input[placeholder]')) assert.ok(i.placeholder.length <= 8, i.name + ': ' + i.placeholder);
    assert.equal(el.querySelector('[name="risk_pct"]').title, 'Empty = your limit (0.25%)');
    // Auto DEMO diagnostic (25 Dec): the automation account is shown separately from the connected
    // broker account. The old pin asserted the conflated "Account DEMO (connected)" fallback, which
    // displayed the connected account's environment while automation was OFF.
    assert.match(el.textContent, /Automation accountnone — automation OFF/);
    assert.match(el.textContent, /Broker accountCONNECTED DEMO/);
  } finally { desk.dispose(); }
});

test('D7 specific market: broker search, suffix symbol, broker-only names are analysed but not ticketed', async () => {
  const { world, desk, el, q, act } = deskWorld();
  try {
    desk.show(); await settle();
    click(el.querySelector('[data-sdk-disc="SPECIFIC"]')); await settle();
    q('[data-sdk="search"]').value = 'XAU';
    click(act('search')); await settle(10);
    const picks = [...el.querySelectorAll('[data-sdk-pick]')].map(b => b.getAttribute('data-sdk-pick'));
    assert.deepEqual(picks, ['XAUEUR', 'XAUUSDm']);
    click(el.querySelector('[data-sdk-pick="XAUUSDm"]')); await settle(30);
    assert.match(el.textContent, /Broker symbolXAUUSDm/);
    assert.match(el.textContent, /Bid \/ Ask2640\.00 \/ 2640\.20/);
    assert.match(el.textContent, /Spread20 pts/);
    assert.equal(q('[data-sdk="signal"]').textContent, 'BUY');
    assert.equal(world.calls.filter(c => c[0] === 'stage').length, 0);
  } finally { desk.dispose(); }
});

test('D8 hosted page: analysis only, no execution controls', async () => {
  const { desk, el, act } = deskWorld({ local: false, hosted: true });
  try {
    desk.show(); await settle();
    assert.equal(act('review'), null);
    assert.equal(act('autoOn'), null);
    assert.match(el.textContent, /available only in the PC-local app/);
  } finally { desk.dispose(); }
});

/* ------------------------------------------------------------------ M: the single execution store's DEMO hand-off */
const CAP = { version: 'local-manual-v2', environments: ['demo', 'real'], actions: ['order', 'close'], orderTypes: ['MARKET'], maxLotsPerOrder: 0.1, maxRiskPct: 1, maxDailyLossPct: 3, maxOpenPositions: 1 };
function storeWorld(env = 'demo') {
  const calls = { preview: [], place: [] };
  let t = NOW;
  const acct = { environment: env, demo: env === 'demo', currency: 'USD', account_masked: '••••3456', server: 'Exness-MT5Trial7', balance: 10000, equity: 10000, margin: 0, margin_free: 9000, margin_level: 0,
    profit: 0, daily_realized_pl: 0, leverage: 200, journal_account_key: 'ab'.repeat(16), entry_fee_configured: true, open_positions_count: 0, pending_orders_count: 0, ts: sec(NOW) };
  const store = M.createManualStore({
    instruments: [{ s: 'XAU/USD', n: 'Gold', d: 2 }],
    feedQuote: () => ({ price: null, bid: null, ask: null, at: 0 }), canAnalyze: () => false, analyze: async () => { throw new Error('not used'); },
    dailyCandles: async () => ({ candles: [], source: 'none' }),
    bridge: {
      status: () => 'connected',
      quotes: async syms => ({ type: 'quotes', quotes: syms.filter(s => s === 'XAUUSD').map(s => QUOTE({ requested_symbol: s, time_msc: t - 500, time: sec(t) })), unresolved: [] }),
      positions: async () => ({ type: 'positions', list: [] }), pending: async () => ({ type: 'pending_orders', list: [] }), deals: async () => ({ type: 'deals', list: [] }),
      history: async () => ({ type: 'history', candles: [] }),
      previewOrder: async o => { calls.preview.push(o); return { type: 'order_preview', environment: o.environment, preview_id: 'pv-1', side: o.side, lots: o.lots, symbol: 'XAUUSDm', price: 2640.2, sl: o.sl, tp: o.tp, risk_amount: 24.4, risk_pct: 0.244, reward_amount: 59.6, rr: 2.44, margin: 52.8, currency: 'USD' }; },
      placeOrder: async o => { calls.place.push(o); return { type: 'filled' }; },
      closeOrder: async () => { throw new Error('no'); }, previewPending: async () => { throw new Error('no'); }, placePending: async () => { throw new Error('no'); }, management: async () => { throw new Error('no'); }
    },
    account: () => acct, brokerType: () => 'mt5', capability: () => CAP, localApp: () => true, hosted: () => false, snapshotFailed: () => false, refreshAccount: async () => {},
    audit: () => {}, notify: () => {}, openConnections: () => {}, storage: null, now: () => t, setInterval: () => 0, clearInterval: () => {}, setTimeout: fn => { fn(); return 0; }
  });
  return { store, calls };
}

test('M1 the DEMO hand-off asks for a preview only, with risk-based lots, and reports the broker margin', async () => {
  const { store, calls } = storeWorld('demo');
  try {
    store.start(); await settle(10);
    const code = await store.stageDemoSignal({ symbol: 'XAU/USD', side: 'BUY', sl: 2628, tp: 2670, riskPct: 0.25 });
    assert.equal(code, null, store.getSnapshot().flow?.message);
    assert.equal(calls.preview.length, 1);
    assert.equal(calls.place.length, 0, 'nothing is sent before the explicit confirmation');
    const p = calls.preview[0];
    assert.equal(p.environment, 'demo');
    assert.equal(p.side, 'BUY');
    assert.equal(p.sl, 2628);
    assert.equal(p.tp, 2670);
    assert.ok(p.lots > 0 && p.lots <= 0.02 + 1e-9, 'risk-based lots at 0.25%: ' + p.lots);
    const f = store.getSnapshot().flow;
    assert.equal(f.stage, 'review');
    assert.equal(f.brokerMargin, 52.8);
  } finally { store.dispose(); }
});

test('M2 the DEMO hand-off refuses a REAL account and catalogue misses', async () => {
  const real = storeWorld('real');
  try {
    real.store.start(); await settle(10);
    assert.equal(await real.store.stageDemoSignal({ symbol: 'XAU/USD', side: 'BUY', sl: 2628, tp: 2670, riskPct: 0.25 }), 'REAL_ACCOUNT_READ_ONLY');
    assert.equal(real.calls.preview.length, 0);
    assert.equal(await real.store.stageSignal({ symbol: 'XAU/USD', side: 'BUY', sl: 2628, tp: 2670, riskPct: 0.25 }, 'demo'), 'REAL_ACCOUNT_READ_ONLY', 'DEMO never becomes REAL silently');
  } finally { real.store.dispose(); }
  const demo = storeWorld('demo');
  try {
    demo.store.start(); await settle(10);
    assert.equal(await demo.store.stageDemoSignal({ symbol: 'XAUEUR', side: 'BUY', sl: 1, tp: 2, riskPct: 0.25 }), 'INSTRUMENT_NOT_IN_TICKET_CATALOGUE');
    assert.equal(await demo.store.stageDemoSignal({ symbol: 'XAU/USD', side: 'BUY', sl: Number.NaN, tp: 2670, riskPct: 0.25 }), 'SLTP_INVALID');
    assert.equal(demo.calls.preview.length, 0);
  } finally { demo.store.dispose(); }
});

test('M3 the REAL hand-off previews in REAL only and always needs the explicit confirmation box', async () => {
  const real = storeWorld('real');
  try {
    real.store.start(); await settle(10);
    const code = await real.store.stageSignal({ symbol: 'XAU/USD', side: 'BUY', sl: 2628, tp: 2670, riskPct: 0.25 }, 'real');
    assert.equal(code, null, real.store.getSnapshot().flow?.message);
    assert.equal(real.calls.preview.length, 1);
    assert.equal(real.calls.preview[0].environment, 'real');
    assert.equal(real.calls.place.length, 0, 'preview only');
    const f = real.store.getSnapshot().flow;
    assert.equal(f.stage, 'review');
    assert.equal(f.liveAck, false, 'REAL always needs the confirmation box');
    await real.store.confirm();
    assert.equal(real.calls.place.length, 0, 'confirm without the box sends nothing');
  } finally { real.store.dispose(); }
  const demo = storeWorld('demo');
  try {
    demo.store.start(); await settle(10);
    assert.equal(await demo.store.stageSignal({ symbol: 'XAU/USD', side: 'BUY', sl: 2628, tp: 2670, riskPct: 0.25 }, 'real'), 'ACCOUNT_MODE_MISMATCH');
    assert.equal(demo.calls.preview.length, 0);
  } finally { demo.store.dispose(); }
});

/* §5/§8 display: demo-lock banner keyed to the verified snapshot; INPUT TO SNIPER populated from the recommendation. */
test('D6 demo lock banner: DEMO verified on demo, REAL warned on real, BLOCKED without verified account; INPUT TO SNIPER populated', async () => {
  const demo = deskWorld();
  try {
    demo.desk.show(); await settle();
    const lock = demo.q('[data-sdk="lock"]');
    assert.ok(lock, 'lock banner present on a verified demo account');
    assert.equal(lock.dataset.tone, 'demo');
    assert.match(lock.textContent, /DEMO MODE ACTIVE/);
    assert.match(lock.textContent, /LIVE TRADING DISABLED/);
    assert.match(lock.textContent, /ACCOUNT VERIFIED/);
    click(demo.act('discover')); await settle(30);
    const inp = demo.q('[data-sdk="inputToSniper"]');
    assert.ok(inp, 'INPUT TO SNIPER populated after discovery');
    assert.match(inp.textContent, /INPUT TO SNIPER/);
    assert.match(inp.textContent, /XAUUSDm · BUY/);
    assert.match(inp.textContent, /account DEMO/);
    assert.match(inp.textContent, /Nothing is sent until you confirm/);
  } finally { demo.desk.dispose(); }
  const real = deskWorld();
  try {
    real.world.account = { ...real.world.account, environment: 'real' };
    real.desk.show(); await settle();
    const lock = real.q('[data-sdk="lock"]');
    assert.equal(lock.dataset.tone, 'real');
    assert.match(lock.textContent, /REAL ACCOUNT/);
    assert.ok(lock.textContent.startsWith('REAL ACCOUNT'), 'banner leads with REAL ACCOUNT, never a demo claim');
    assert.doesNotMatch(lock.textContent, /LIVE TRADING DISABLED/, 'the demo-lock claim must never show on a real account');
  } finally { real.desk.dispose(); }
  const none = deskWorld();
  try {
    none.world.account = null;
    none.desk.show(); await settle();
    const lock = none.q('[data-sdk="lock"]');
    assert.ok(lock, 'blocked banner when the bridge is connected but no account is verified');
    assert.equal(lock.dataset.tone, 'blocked');
    assert.match(lock.textContent, /TRADING BLOCKED/);
    assert.match(lock.textContent, /NOT VERIFIED/);
  } finally { none.desk.dispose(); }
});

/* -------------------------------------------------- Auto DEMO diagnostic (25 Dec 2026)
 * Owner screenshot: Account "DEMO (connected)", Auto state OFF, Status IDLE, and the Enable
 * click apparently doing nothing. Root causes fixed: (1) the pane merged the connected account
 * with the automation account; (2) a disabled Enable said why only in a title tooltip;
 * (3) refusals landed only in the Signal card. The pane now separates five backend-verified
 * facts and echoes every refusal in the pane itself. RUNNING/ACTIVE require bridge confirmation. */
test('AD1 OFF state: five separate facts — account connected, scanner NOT RUNNING, signals INACTIVE', async () => {
  const { desk, el, q } = deskWorld();
  try {
    desk.show(); await settle();
    click(el.querySelector('[data-sdk-mode="AUTO"]')); await settle(10);
    const dims = q('[data-sdk="autoDims"]');
    assert.ok(dims, 'the five-fact block is shown');
    assert.match(dims.textContent, /Broker accountCONNECTED DEMO/);
    assert.match(dims.textContent, /Bridge scannerNOT RUNNING — automation is OFF in the bridge/);
    assert.match(dims.textContent, /Signal generationINACTIVE — no bridge scans while automation is OFF/);
    assert.match(dims.textContent, /ExecutionAVAILABLE — OFF/);
    assert.doesNotMatch(dims.textContent, /RUNNING \(bridge-confirmed/, 'RUNNING only with bridge confirmation');
    assert.match(el.textContent, /Automation accountnone — automation OFF/, 'the automation account is not presented as the connected account');
    assert.doesNotMatch(el.textContent, /DEMO \(connected\)/);
  } finally { desk.dispose(); }
});

test('AD2 Enable blocked by the missing trading cost says so in the pane, not only in a tooltip', async () => {
  const { world, deps, desk, el, q, act } = deskWorld();
  deps.feeConfig = async () => ({ type: 'fee_config', ok: true, code: 'STATUS', configured: false, fee_per_lot: null, source: 'not set', currency: 'USD', observed: { positions: 0, median: null, max: null }, recent_changes: [] });
  try {
    desk.show(); await settle();
    click(el.querySelector('[data-sdk-mode="AUTO"]')); await settle(10);
    assert.equal(act('autoOn').disabled, true, 'Enable waits for the cost');
    const block = q('[data-sdk="autoBlock"]');
    assert.ok(block, 'the disabled state carries a visible reason');
    assert.match(block.textContent, /Enable is blocked: set the trading cost below first\. Automation stays OFF\./);
    assert.match(q('[data-sdk="autoDims"]').textContent, /ExecutionBLOCKED — trading cost not set/);
    assert.equal(world.autoCalls.filter(c => c[0] === 'enable').length, 0, 'nothing was sent');
  } finally { desk.dispose(); }
});

test('AD3 a bridge refusal of Enable is echoed in the pane with its code (no silent failure)', async () => {
  const { world, deps, desk, el, q, act } = deskWorld();
  const calls = [];
  deps.autotrade = async (stage, payload) => {
    calls.push([stage, payload]);
    if (stage === 'enable') return { type: 'error', ok: false, code: 'FEE_UNCONFIGURED', message: 'Set the round-trip trading cost for this account first' };
    return world.auto;
  };
  try {
    desk.show(); await settle();
    click(el.querySelector('[data-sdk-mode="AUTO"]')); await settle(10);
    click(act('autoOn')); await settle(30);
    assert.equal(calls.filter(c => c[0] === 'enable').length, 1, 'exactly one enable request');
    const notice = q('[data-sdk="autoNotice"]');
    assert.ok(notice, 'the refusal is shown in the AUTO pane');
    assert.match(notice.textContent, /refused: Set the round-trip trading cost for this account first \(FEE_UNCONFIGURED\)/);
    assert.match(q('[data-sdk="statusDetail"]').textContent, /refused/);
    assert.match(q('[data-sdk="autoDims"]').textContent, /Bridge scannerNOT RUNNING/, 'still OFF after the refusal');
  } finally { desk.dispose(); }
});

test('AD4 double-clicking Enable sends exactly one bridge request', async () => {
  const { world, deps, desk, el, act } = deskWorld();
  const calls = [];
  deps.autotrade = async (stage, payload) => {
    calls.push([stage, payload]);
    if (stage === 'enable') { await new Promise(r => setTimeout(r, 25)); return { ...world.auto, automation: { ...world.auto.automation, on: true, state: 'ON', environment: payload.environment, origin: 'sniper' } }; }
    return world.auto;
  };
  try {
    desk.show(); await settle();
    click(el.querySelector('[data-sdk-mode="AUTO"]')); await settle(10);
    click(act('autoOn'));
    click(act('autoOn'));
    await settle(60);
    assert.equal(calls.filter(c => c[0] === 'enable').length, 1, 'duplicate activation prevented');
  } finally { desk.dispose(); }
});

test('AD5 ON snapshot: RUNNING/ACTIVE only on bridge confirmation; stale tick and stale scan are named; Refresh restores', async () => {
  const { world, desk, el, q, act } = deskWorld();
  const withAuto = over => ({ ...world.auto, automation: { ...world.auto.automation, ...over } });
  world.auto = withAuto({ on: true, state: 'ON', environment: 'demo', origin: 'sniper', reason: 'Automation is ON; waiting for the next finished 5-minute candle.', last_tick: sec(NOW) - 5, last_scan: { close: sec(NOW) - 300, at: sec(NOW) - 240, markets: 12, results: [] } });
  try {
    desk.show(); await settle();
    click(el.querySelector('[data-sdk-mode="AUTO"]')); await settle(10);
    let dims = q('[data-sdk="autoDims"]');
    assert.match(dims.textContent, /Bridge scannerRUNNING \(bridge-confirmed ON for DEMO\) · last scan/);
    assert.match(dims.textContent, /Market dataLIVE · bridge tick/);
    assert.match(dims.textContent, /Signal generationACTIVE · last scan .* · 12 markets/);
    assert.match(dims.textContent, /ExecutionAVAILABLE — ON for DEMO/);
    // Delayed tick, then a long scan gap: both must be visible, never relabelled as healthy.
    world.auto = withAuto({ on: true, state: 'ON', environment: 'demo', origin: 'sniper', last_tick: sec(NOW) - 120, last_scan: { close: sec(NOW) - 3600, at: sec(NOW) - 1800, markets: 12, results: [] } });
    click(act('autoRefresh')); await settle(30);
    dims = q('[data-sdk="autoDims"]');
    assert.match(dims.textContent, /Market dataDELAYED · bridge tick/);
    assert.match(dims.textContent, /Signal generationACTIVE — NO SCAN FOR/);
    world.auto = withAuto({ on: true, state: 'ON', environment: 'demo', origin: 'sniper', last_tick: sec(NOW) - 1800, last_scan: { close: sec(NOW) - 3600, at: sec(NOW) - 1800, markets: 12, results: [] } });
    click(act('autoRefresh')); await settle(30);
    assert.match(q('[data-sdk="autoDims"]').textContent, /Market dataSTALE · bridge tick/);
    // Refresh restores the actual backend state in the other direction too (bridge switched OFF).
    world.auto = withAuto({ on: false, state: 'OFF', environment: null, origin: null, reason: 'Automation is switched OFF.' });
    click(act('autoRefresh')); await settle(30);
    dims = q('[data-sdk="autoDims"]');
    assert.match(dims.textContent, /Bridge scannerNOT RUNNING/);
    assert.match(el.textContent, /Automation accountnone — automation OFF/);
  } finally { desk.dispose(); }
});
