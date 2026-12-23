/* Sniper Entry dashboard: score, whole-market feed, paper/real routing, journals, socket and updater timer.
 * Every price here is synthetic. No provider, broker or GitHub is contacted. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import { appendFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import WebSocket from 'ws';
import { LONG_AT, WEIGHTS, levelsFor, rsiSeries, scoreConfluence, sessionVwap } from '../../server/lib/confluence.js';
import { rsi } from '../../server/lib/indicators.js';
import { createScanFeed, dataStateOf } from '../../server/lib/scanfeed.js';
import { createExecution, exitFrom, expectancyTable, mountExecuteApi } from '../../server/execute.js';
import { attachSniperWs, createSniperWatch, createSniperWatchForPc, rankRows, rowOf } from '../../server/ws_sniper.js';
import { attachDerivWs } from '../../server/derivproxy.js';
import { createAutoUpdater } from '../../server/auto_updater.js';
import { patchState, writeSettings } from '../../server/lib/updatestore.js';
import { backtest } from '../../scripts/sniper-backtest.mjs';

const T0 = 1_800_000_000 - (1_800_000_000 % 300);
const folder = (t) => { const d = mkdtempSync(join(tmpdir(), 'sniper-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
/* Quiet range, then a push in one direction with small pullbacks: the shape every trend tool should agree on. */
function series(dir, { n = 161, end = T0, volume = false } = {}) {
  let p = 100; const out = [];
  for (let i = 0; i < n; i++) {
    const tail = i - (n - 7), step = tail < 0 ? Math.sin(i / 2) * 0.2 : dir * (i % 4 === 3 ? -0.12 : 0.15 + tail * 0.02), open = p, close = p + step; p = close;
    out.push({ time: end - (n - i) * 300, open, close, high: Math.max(open, close) + 0.05, low: Math.min(open, close) - 0.05, volume: volume ? (i === n - 1 ? 900 : 100 + (i % 5)) : 0 });
  }
  return out;
}
const mirror = (rows) => rows.map((c) => ({ ...c, open: 200 - c.open, close: 200 - c.close, high: 200 - c.low, low: 200 - c.high }));

test('score: bounded, symmetric, LONG/SHORT only at the limits and points add up', () => {
  assert.equal(Object.values(WEIGHTS).reduce((a, b) => a + b, 0), 100);
  const up = scoreConfluence(series(1)), down = scoreConfluence(mirror(series(1)));
  assert.equal(up.ok, true);
  assert.equal(up.score, Object.values(up.tools).reduce((s, t) => s + t.points, 0));
  assert.equal(up.signal, up.score >= LONG_AT ? 'LONG' : 'WAIT');
  assert.ok(up.score > 0);
  assert.equal(down.score, -up.score, 'a mirrored market gives the mirrored score');
  for (const [id, t] of Object.entries(up.tools)) assert.ok(Math.abs(t.points) <= WEIGHTS[id]);
});
test('score: missing volume is unavailable, never estimated, and lowers the maximum', () => {
  const none = scoreConfluence(series(1)), real = scoreConfluence(series(1, { volume: true }), { hasVolume: true });
  assert.equal(none.signal, 'LONG', 'a clear breakout reaches the limit without volume');
  assert.equal(none.maxScore, 85);
  for (const id of ['vwap', 'vol']) { assert.equal(none.tools[id].state, 'unavailable'); assert.equal(none.tools[id].points, 0); }
  assert.equal(real.maxScore, 100);
  assert.equal(real.tools.vol.points, 5); assert.equal(real.tools.vwap.state, 'bull');
  assert.equal(sessionVwap(series(1)), null);
});
test('score: random prices rarely look like a setup', () => {
  let seed = 7, hits = 0, total = 0; const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  for (let k = 0; k < 150; k++) {
    let p = 100; const c = [];
    for (let i = 0; i < 300; i++) { const open = p; let high = p, low = p; for (let j = 0; j < 10; j++) { p *= 1 + (rnd() - 0.5) * 0.0008; high = Math.max(high, p); low = Math.min(low, p); } c.push({ time: T0 + i * 300, open, high, low, close: p, volume: 0 }); }
    for (let e = 100; e < 300; e += 10) { total++; if (scoreConfluence(c.slice(0, e)).confidence >= LONG_AT) hits++; }
  }
  assert.ok(hits / total < 0.06, `${hits} of ${total} random readings reached the limit`);
});
test('score: refuses short, broken or flat data', () => {
  assert.equal(scoreConfluence(series(1).slice(-20)).reason, 'INSUFFICIENT_CANDLES');
  const bad = series(1); bad[80] = { ...bad[80], high: bad[80].low - 1 };
  assert.equal(scoreConfluence(bad).reason, 'INVALID_CANDLES');
  assert.equal(scoreConfluence(series(1).map((c) => ({ ...c, open: 5, high: 5, low: 5, close: 5 }))).ok, false);
});
test('RSI series ends at the value of the shared indicator', () => {
  const closes = series(-1).map((c) => c.close);
  assert.ok(Math.abs(rsiSeries(closes).at(-1) - rsi(closes)) < 1e-9);
});
test('levels: 1.5 / 2.5 / 4.5 ATR on the right side', () => {
  const l = levelsFor('LONG', 100, 2), s = levelsFor('SHORT', 100, 2);
  assert.deepEqual([l.sl, l.tp1, l.tp2], [97, 105, 109]); assert.deepEqual([s.sl, s.tp1, s.tp2], [103, 95, 91]);
  assert.equal(l.rr2, 3); assert.ok(Math.abs(l.rr1 - 5 / 3) < 1e-12);
  assert.equal(levelsFor('LONG', 1, 5), null);
});

/* ---------- feed ---------- */
class FakeSocket extends EventEmitter {
  constructor() { super(); this.readyState = 1; this.sent = []; FakeSocket.last = this; queueMicrotask(() => this.emit('open')); }
  send(raw) { const m = JSON.parse(raw); this.sent.push(m); FakeSocket.answer?.(this, m); }
  reply(m) { queueMicrotask(() => this.emit('message', JSON.stringify(m))); }
  close() { this.readyState = 3; this.emit('close'); } terminate() { this.close(); }
}
const wire = (rows) => rows.map((c) => ({ epoch: c.time, open: c.open, high: c.high, low: c.low, close: c.close }));
const until = async (fn, ms = 4000) => { const end = Date.now() + ms; while (!fn()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); } };

test('feed: covers every active symbol, streams open ones, polls refused ones and labels age honestly', async (t) => {
  let now = T0 * 1000 + 60_000; const ticks = [];
  FakeSocket.answer = (ws, m) => {
    if (m.active_symbols) ws.reply({ req_id: m.req_id, active_symbols: [
      { underlying_symbol: 'frxEURUSD', underlying_symbol_name: 'EUR/USD', market: 'forex', exchange_is_open: 1, pip_size: 0.00001 },
      { underlying_symbol: 'R_77', underlying_symbol_name: 'Test index', market: 'synthetic_index', exchange_is_open: 1, pip_size: 0.01 },
      { underlying_symbol: 'frxCLOSED', underlying_symbol_name: 'Closed', market: 'forex', exchange_is_open: 0, pip_size: 0.001 },
      { underlying_symbol: 'bad symbol', market: 'forex', exchange_is_open: 1 }] });
    if (m.ticks_history === 'frxEURUSD') ws.reply({ req_id: m.req_id, candles: wire(series(1, { end: T0 + 300 })), subscription: { id: 'a' } });
    if (m.ticks_history === 'R_77') ws.reply(m.subscribe ? { req_id: m.req_id, error: { code: 'MarketIsClosed' } } : { req_id: m.req_id, candles: wire(series(1)) });
    if (m.ticks_history === 'frxCLOSED') ws.reply({ req_id: m.req_id, candles: wire(series(1, { end: T0 - 90_000 })) });
  };
  const feed = createScanFeed({ WebSocketImpl: FakeSocket, clock: () => now, indices: false, onPrice: (...a) => ticks.push(a) });
  t.after(() => feed.stop()); feed.start();
  await until(() => feed.markets().length === 3 && feed.markets().every((m) => m.closed.length));
  const eur = feed.get('EUR/USD');
  assert.ok(eur, 'catalogue names are used where they exist'); assert.equal(eur.streaming, true);
  assert.ok(eur.forming, 'the running candle is kept apart'); assert.equal(eur.closed.at(-1).time, T0 - 300);
  assert.equal(dataStateOf(eur, now), 'DELAYED', 'a candle close is not a live tick');
  FakeSocket.last.reply({ ohlc: { symbol: 'frxEURUSD', granularity: 300, open_time: T0, epoch: now / 1000 - 1, open: '103', high: '104', low: '102', close: '103.5' }, msg_type: 'ohlc' });
  await until(() => ticks.length === 1);
  assert.deepEqual(ticks[0].slice(0, 2), ['EUR/USD', 103.5]); assert.equal(dataStateOf(eur, now), 'LIVE');
  assert.equal(dataStateOf(eur, now + 16_000), 'DELAYED', 'an old tick is not live');
  now += 300_000;
  FakeSocket.last.reply({ ohlc: { symbol: 'frxEURUSD', granularity: 300, open_time: T0 + 300, epoch: now / 1000 - 1, open: '103.5', high: '103.6', low: '103', close: '103.2' } });
  await until(() => eur.closed.at(-1).time === T0); assert.equal(eur.closed.at(-1).close, 103.5);
  assert.equal(feed.get('R_77').streaming, false); assert.equal(dataStateOf(feed.get('frxCLOSED'), now), 'HISTORICAL');
  for (const m of FakeSocket.last.sent) for (const k of ['authorize', 'buy', 'sell', 'proposal']) assert.ok(!(k in m), 'only public data is requested');
  FakeSocket.last.close();
  assert.equal(eur.streaming, false, 'a lost connection ends LIVE at once'); assert.equal(dataStateOf(eur, now), 'DELAYED');
});

/* ---------- execution ---------- */
const liveRow = (over = {}) => ({ symbol: 'EUR/USD', name: 'Euro', digits: 5, state: 'LIVE', score: 80, confidence: 80, signal: 'LONG', aligned: 5, triggers: ['EMA cross'], source: 'test', price: 100, atr: 2, candleTime: T0, levels: levelsFor('LONG', 100, 2), ...over });
function desk(t, over = {}) {
  const box = { now: new Date(2026, 11, 23, 10).getTime(), row: liveRow(), stopped: false, dir: folder(t), ...over };
  box.make = () => createExecution({ dir: box.dir, clock: () => box.now, getRow: (s) => (s === box.row?.symbol ? box.row : null), isStopped: () => box.stopped });
  box.x = box.make(); return box;
}
const buy = (b, over = {}) => b.x.execute({ mode: 'demo', symbol: 'EUR/USD', side: 'LONG', ...over });

test('DEMO: size is (equity x 1%) / |entry - SL|, exits at the stop or TP2, and survives a restart', (t) => {
  const b = desk(t), r = buy(b);
  assert.equal(r.body.route, 'PAPER'); assert.equal(r.body.simulated, true);
  assert.equal(r.body.trade.risk, 100); assert.ok(Math.abs(r.body.trade.size - 100 / 3) < 1e-9);
  assert.equal(buy(b).body.code, 'POSITION_OPEN');
  b.x.onPrice('EUR/USD', 105.5); assert.equal(b.x.status().demo.open[0].tp1Hit, true);
  b.x = b.make(); assert.equal(b.x.status().demo.open.length, 1, 'the open position is read back from the journal');
  b.x.onPrice('EUR/USD', 109.4);
  const a = b.x.status().demo; assert.equal(a.open.length, 0); assert.equal(a.equity, 10_300); assert.equal(a.tradesToday, 1);
});
test('limits: 3 trades a day, stop after 2 losses, next day opens again', (t) => {
  const b = desk(t);
  for (let i = 0; i < 2; i++) { assert.equal(buy(b).http, 200); b.x.onPrice('EUR/USD', 96); }
  assert.equal(buy(b).body.code, 'LOSS_LIMIT');
  b.now += 24 * 3600_000; for (let i = 0; i < 3; i++) { assert.equal(buy(b).http, 200); b.x.onPrice('EUR/USD', 110); }
  assert.equal(buy(b).body.code, 'DAILY_LIMIT');
});
test('refusals: late price, weak or changed signal, STOP, damaged journal', (t) => {
  const b = desk(t);
  b.row = liveRow({ state: 'DELAYED' }); assert.equal(buy(b).body.code, 'PRICE_NOT_LIVE');
  b.row = liveRow({ signal: 'WAIT', confidence: 69 }); assert.equal(buy(b).body.code, 'NO_SIGNAL');
  b.row = liveRow({ signal: 'SHORT' }); assert.equal(buy(b).body.code, 'SIGNAL_CHANGED');
  b.row = liveRow(); b.stopped = true; assert.equal(buy(b).body.code, 'EMERGENCY_STOP'); b.stopped = false;
  assert.equal(buy(b, { mode: 'x' }).http, 400);
  appendFileSync(join(b.dir, 'demo.jsonl'), '{broken\n'); b.x = b.make(); assert.equal(buy(b).body.code, 'JOURNAL_DAMAGED');
});
test('REAL: this server only prepares a plan; records are separate and the limits hold again at sending', (t) => {
  const b = desk(t), ask = () => b.x.execute({ mode: 'real', symbol: 'EUR/USD', side: 'LONG', confirmed: true });
  assert.equal(b.x.execute({ mode: 'real', symbol: 'EUR/USD', side: 'LONG' }).body.code, 'CONFIRMATION_REQUIRED');
  const p = ask().body; assert.equal(p.route, 'MT5_REVIEW'); assert.deepEqual([p.plan.side, p.plan.sl, p.plan.tp, p.plan.riskPct], ['BUY', 97, 109, 1]);
  assert.equal(b.x.status().real.tradesToday, 0, 'a review is not a trade'); assert.equal(b.x.status().demo.tradesToday, 0);
  const second = ask().body;
  assert.equal(b.x.report({ id: p.id, status: 'ACKNOWLEDGED', ticket: 5 }).http, 409, 'no fill without SENT');
  assert.equal(b.x.report({ id: p.id, status: 'SENT' }).http, 200);
  assert.equal(b.x.report({ id: second.id, status: 'SENT' }).body.code, 'POSITION_OPEN');
  assert.equal(b.x.report({ id: p.id, status: 'ACKNOWLEDGED', ticket: 5, price: 100.1, lots: 0.02 }).http, 200);
  assert.equal(b.x.status().real.open[0].ticket, 5); assert.equal(ask().body.code, 'POSITION_OPEN');
  assert.equal(b.x.report({ id: p.id, status: 'CLOSED' }).http, 400, 'a close needs the broker result');
  assert.equal(b.x.report({ id: p.id, status: 'CLOSED', pnl: -12.5 }).http, 200);
  assert.equal(b.x.status().real.lossesToday, 1); assert.equal(buy(b).http, 200, 'DEMO has its own limits');
  assert.ok(!readFileSync(join(b.dir, 'real.jsonl'), 'utf8').includes('"demo"'));
});
test('REAL: an expired plan cannot be sent and an unanswered send becomes UNKNOWN and keeps blocking', (t) => {
  const b = desk(t), ask = () => b.x.execute({ mode: 'real', symbol: 'EUR/USD', side: 'LONG', confirmed: true });
  const old = ask().body.id; b.now += 61_000; assert.equal(b.x.report({ id: old, status: 'SENT' }).http, 409);
  const id = ask().body.id; b.x.report({ id, status: 'SENT' }); b.now += 121_000; b.x.onScan([], () => []);
  assert.equal(b.x.status().real.open[0].status, 'UNKNOWN'); assert.equal(ask().body.code, 'POSITION_OPEN');
  assert.equal(b.x.report({ id, status: 'REJECTED' }).http, 200); assert.equal(b.x.status().real.open.length, 0);
});
test('journal: each signal is recorded once, taken or skipped, and followed to its outcome', (t) => {
  const b = desk(t), scan = (candles = []) => b.x.onScan([b.row], () => candles);
  scan(); scan(); assert.equal(b.x.journal('signals').rows.length, 1); assert.equal(b.x.journal('signals').rows[0].decision, 'NOT TAKEN YET');
  buy(b); assert.equal(b.x.journal('signals').rows[0].decision, 'TAKEN DEMO');
  /* The server was off: the closed candles decide. A bar that touches both sides counts as the stop. */
  const at = Math.ceil(b.now / 1000 / 300) * 300; scan([{ time: at, open: 100, high: 112, low: 90, close: 100 }]);
  const s = b.x.journal('signals').rows[0]; assert.equal(s.outcome, 'STOP'); assert.equal(s.r, -1);
  assert.equal(b.x.journal('demo').rows[0].r, -1); assert.equal(b.x.journal('signals').rows.length, 1, 'the same candle does not open a second signal');
  b.row = liveRow({ candleTime: T0 + 600, symbol: 'X' }); scan(); b.x.onPrice('X', 90); assert.equal(b.x.journal('signals').rows[0].decision, 'SKIPPED');
  b.row = liveRow({ state: 'DELAYED', candleTime: T0 + 300 }); scan(); assert.equal(b.x.journal('signals').rows.length, 2, 'a late price is not a signal');
});
test('exits and expectancy', () => {
  const short = { side: 'SHORT', entry: 100, sl: 103, tp2: 91 };
  assert.deepEqual(exitFrom(short, { open: 105, high: 106, low: 104 }), { reason: 'STOP', price: 105 }, 'a gap over the stop costs the gap');
  assert.deepEqual(exitFrom(short, { open: 95, high: 96, low: 90 }), { reason: 'TARGET', price: 91 });
  assert.deepEqual(expectancyTable([{ score: 72, r: -1 }, { score: -85, r: 3 }, { score: 90, r: null }], [70, 80]), [{ min: 70, trades: 2, winRate: 50, expectancyR: 1 }, { min: 80, trades: 1, winRate: 100, expectancyR: 3 }]);
  const rows = [...series(1, { n: 160 }), ...series(1, { n: 40, end: T0 + 40 * 300 })].map((c, i) => ({ ...c, time: T0 + i * 300 }));
  for (const x of backtest(rows, { min: 30, cost: 0 })) assert.ok(x.time > rows[59].time && Number.isFinite(x.r));
});

/* ---------- ranking, socket, routes ---------- */
const market = (symbol, candles, over = {}) => ({ code: symbol, symbol, name: symbol, category: 'forex', digits: 2, source: 'deriv', hasVolume: false, streaming: true, priceIsTick: true, open: true, closed: candles, forming: null, price: candles.at(-1).close, priceAt: T0 * 1000 + 1000, error: null, ...over });
const NOW = T0 * 1000 + 2000;
test('rows: a strong score on a late price stays WAIT and ranks below live ones', () => {
  const live = rowOf(market('A', series(1)), NOW), late = rowOf(market('B', series(1), { priceAt: NOW - 60_000 }), NOW), none = rowOf(market('C', series(1).slice(-5)), NOW);
  assert.equal(late.score, live.score); assert.equal(late.signal, 'WAIT'); assert.equal(late.levels, null); assert.equal(none.state, 'UNAVAILABLE'); assert.equal(none.score, null);
  assert.deepEqual(rankRows([none, late, live]).map((r) => r.symbol), ['A', 'B', 'C']);
});
const TOKEN = 'synthetic-local-token-0123456789';
async function stack(t) {
  const markets = [market('A', series(1)), market('B', mirror(series(1)))], get = (s) => markets.find((m) => m.symbol === s) || null;
  const feed = { start() {}, stop() {}, refreshCatalogue() {}, markets: () => markets, get, status: () => ({ connected: true }) };
  const updater = { status: () => ({ build: 'abc', update: { auto: 'ON' } }), start() {}, stop() {} };
  const service = createSniperWatch({ dir: folder(t), feed, updater, clock: () => NOW }), config = { localApiToken: TOKEN, trustedOrigins: ['http://127.0.0.1:8788'], sniperSocket: true };
  const app = express(); app.use(express.json()); mountExecuteApi(app, service.execution);
  const http = createServer(app); attachDerivWs(http, null, config); attachSniperWs(http, service, config);
  await new Promise((r) => http.listen(0, '127.0.0.1', r)); t.after(() => { service.stop(); http.closeAllConnections(); http.close(); });
  return { service, http, port: http.address().port };
}
const open = (port, headers) => new Promise((resolve, reject) => { const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/sniper`, { headers }), got = []; ws.on('message', (m) => got.push(JSON.parse(m))); ws.on('open', () => resolve({ ws, got })); ws.on('error', reject); });
test('socket: needs the local token, then sends build, scan, target, account and ticks', async (t) => {
  const { service, port } = await stack(t);
  await assert.rejects(open(port, {}), /401/); await assert.rejects(open(port, { 'x-aurum-local-api-token': TOKEN, origin: 'http://evil.invalid' }), /401/);
  const { ws, got } = await open(port, { 'x-aurum-local-api-token': TOKEN, origin: 'http://127.0.0.1:8788' }); t.after(() => ws.terminate());
  service.scan(); service.tick();
  await until(() => got.some((m) => m.type === 'tick') && got.filter((m) => m.type === 'scan').length === 2);
  const scan = got.filter((m) => m.type === 'scan').at(-1); assert.equal(scan.data.length, 2); assert.equal(scan.counts.markets, 2);
  assert.deepEqual(got.find((m) => m.type === 'build').data.build, 'abc'); assert.ok(got.filter((m) => m.type === 'target').at(-1).data.symbol); assert.equal(got.find((m) => m.type === 'account').data.rules.maxTradesPerDay, 3);
  ws.send('{"type":"execute","mode":"real"}'); ws.send('nonsense'); await new Promise((r) => setTimeout(r, 40)); assert.equal(service.execution.status().real.open.length, 0, 'no command is accepted over the socket');
});
test('routes: POST /api/execute answers with the refusal reason', async (t) => {
  const { port } = await stack(t);
  const r = await fetch(`http://127.0.0.1:${port}/api/execute`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"mode":"demo","symbol":"nope","side":"LONG"}' });
  assert.equal(r.status, 409); assert.equal((await r.json()).code, 'UNKNOWN_SYMBOL');
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/execute/journal?name=../x`)).status, 400);
});
test('PC only: absent on hosted copies and in the updater sandbox', (t) => {
  const root = folder(t);
  for (const env of [{ RAILWAY_PROJECT_ID: 'x' }, { RENDER: 'true' }, { AURUM_UPDATE_SANDBOX: '1' }]) assert.equal(createSniperWatchForPc({ root, env }), null);
});

/* ---------- updater ---------- */
test('auto-updater: runs without a page, follows the schedule and switch, reports an update that waits', (t) => {
  const root = folder(t); for (const f of ['bridge/pwa', 'scripts']) mkdirSync(join(root, f), { recursive: true });
  for (const f of ['package.json', 'bridge/mt5_bridge.py', 'scripts/auto-local-update.mjs', 'START_ALL_LOCAL.bat']) writeFileSync(join(root, f), '');
  writeFileSync(join(root, 'bridge/pwa/build.json'), JSON.stringify({ id: 'build1', git: 'a'.repeat(40) }));
  let now = Date.parse('2026-12-23T10:00:00Z'); const runs = [], u = createAutoUpdater({ root, env: {}, clock: () => now, run: (m) => runs.push(m) });
  assert.equal(u.status().update.auto, 'ON'); assert.equal(u.status().update.scheduleMs, 30 * 60_000); assert.equal(u.status().build, 'build1');
  assert.equal(u.look(), true); assert.equal(u.look(), false, 'not twice in a row');
  patchState(root, { lastCheckAt: new Date(now).toISOString() }); now += 20 * 60_000; assert.equal(u.look(), false); now += 10 * 60_000; assert.equal(u.look(), true); assert.deepEqual(runs, ['scheduled', 'scheduled']);
  patchState(root, { staged: { ok: true, sha: 'b'.repeat(40), buildId: 'build2' } }); assert.deepEqual(u.status().update.ready, { build: 'build2', installs: 'AT_NEXT_START' });
  writeSettings(root, { autoCheck: false }, 'test'); now += 3600_000; assert.equal(u.look(), false); assert.equal(u.status().update.auto, 'OFF');
});

/* ---------- REAL hand-off to the app's guarded order flow ---------- */
const { build } = await import('esbuild');
const { JSDOM } = await import('jsdom');
const out = await build({ entryPoints: [new URL('../../src/sniperwatch/host.ts', import.meta.url).pathname], bundle: true, write: false, format: 'esm' });
const host = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
const PLAN = { symbol: 'EUR/USD', side: 'BUY', atr: 2, entry: 100, sl: 97, tp: 109, riskPct: 1 };
test('REAL hand-off: levels move to the broker price, a far price is refused', () => {
  assert.deepEqual(host.planAtBroker(PLAN, { bid: 100.4, ask: 100.5 }), { sl: 97.5, tp: 109.5 });
  assert.deepEqual(host.planAtBroker({ ...PLAN, side: 'SELL', sl: 103, tp: 91 }, { bid: 99.5, ask: 99.6 }), { sl: 102.5, tp: 90.5 });
  assert.equal(host.planAtBroker(PLAN, { bid: 101.4, ask: 101.5 }), null);
});
test('REAL records are settled only by what MT5 shows', () => {
  const t0 = 1_766_480_000_000, unknown = { id: 'x', symbol: 'EUR/USD', side: 'LONG', status: 'UNKNOWN', openedAt: t0 }, openT = { ...unknown, status: 'OPEN', ticket: 9 };
  const pos = { ticket: 9, symbol: 'EURUSDm', side: 'BUY', entry: 1.1, volume: 0.01, openedAt: t0 + 1000, comment: 'SNIPER-REAL' }, deal = { order: 1, positionId: 9, entry: 'OUT', symbol: 'EURUSDm', net: -2.5, at: t0 + 9000 };
  assert.equal(host.settle(openT, [pos], [deal], true, t0), null); assert.deepEqual(host.settle(openT, [], [deal], true, t0), { id: 'x', status: 'CLOSED', pnl: -2.5 });
  assert.equal(host.settle(openT, [], [], true, t0 + 1e7), null); assert.equal(host.settle(unknown, [pos], [], true, t0).status, 'ACKNOWLEDGED');
  assert.equal(host.settle(unknown, [], [], true, t0 + 60_000), null); assert.equal(host.settle(unknown, [], [], true, t0 + 400_000).status, 'REJECTED'); assert.equal(host.settle(unknown, [], [], false, t0 + 400_000), null);
});
async function hosted({ environment = 'real', allow = true } = {}) {
  const dom = new JSDOM('<section id="v"></section>', { url: 'http://127.0.0.1:8788/app' }), old = { document: globalThis.document, window: globalThis.window, location: globalThis.location };
  Object.assign(globalThis, { document: dom.window.document, window: dom.window }); Object.defineProperty(globalThis, 'location', { value: dom.window.location, configurable: true, writable: true });
  const calls = [], reports = []; let flow = null, execLog = [];
  const store = { getSnapshot: () => ({ flow, execLog, account: { environment }, executionReady: true, positions: { items: [], state: 'ready' }, deals: { items: [], state: 'ready' } }), subscribe: () => () => {}, start() {}, stop() {}, select: () => calls.push('select'),
    async stageSignal(p, env) { calls.push('stage'); if (env !== environment) return 'ACCOUNT_MODE_MISMATCH'; flow = { kind: 'order', stage: 'review', environment: 'real', title: 'x', lines: [], message: '', liveAck: false, expiresAt: Date.now() + 30000 }; return null; },
    setLiveAck(v) { flow = { ...flow, liveAck: v }; }, async confirm() { calls.push('confirm'); execLog = [{ kind: 'order', environment: 'real', status: 'ACKNOWLEDGED', ticket: 77, message: 'filled' }]; flow = { ...flow, stage: 'acknowledged' }; }, closeFlow() { calls.push('closeFlow'); flow = null; } };
  const h = host.mountSniperHost(dom.window.document.getElementById('v'), { store: () => store, markets: [{ display: 'EURUSD', symbol: 'EUR/USD' }], report: async (b) => { reports.push(b); return b.status === 'SENT' && !allow ? { ok: false, detail: 'Daily limit reached.' } : { ok: true }; }, status: async () => null, quote: async () => ({ bid: 100, ask: 100 }), now: () => Date.now(), openConnections() {} });
  const frame = dom.window.document.getElementById('sniperWatchFrame');
  const say = async (m, over = {}) => { dom.window.dispatchEvent(new dom.window.MessageEvent('message', { data: { source: 'sniper-watch', ...m }, origin: 'http://127.0.0.1:8788', source: frame.contentWindow, ...over })); await new Promise((r) => setTimeout(r, 5)); };
  return { calls, reports, say, frame, dom, end: () => { h.dispose(); for (const [k, v] of Object.entries(old)) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true }); dom.window.close(); } };
}
test('REAL hand-off: nothing is sent without the tick-box, and SENT is journalled before the order', async () => {
  const w = await hosted();
  try {
    await w.say({ type: 'stage', id: 'a', plan: PLAN }); assert.deepEqual(w.calls, ['select', 'stage']);
    await w.say({ type: 'confirm' }); assert.ok(!w.calls.includes('confirm'));
    await w.say({ type: 'ack', on: true }, { origin: 'http://evil.invalid' }); await w.say({ type: 'confirm' }); assert.ok(!w.calls.includes('confirm'), 'other origins are ignored');
    await w.say({ type: 'ack', on: true }); await w.say({ type: 'confirm' }); await w.say({ type: 'confirm' });
    assert.equal(w.calls.filter((c) => c === 'confirm').length, 1); assert.deepEqual(w.reports.map((r) => r.status), ['SENT', 'ACKNOWLEDGED']); assert.equal(w.reports[1].ticket, 77);
  } finally { w.end(); }
});
test('REAL hand-off: the limits stop the order at the last moment; a demo account is refused', async () => {
  let w = await hosted({ allow: false });
  try { await w.say({ type: 'stage', id: 'a', plan: PLAN }); await w.say({ type: 'ack', on: true }); await w.say({ type: 'confirm' }); assert.ok(!w.calls.includes('confirm')); assert.ok(w.calls.includes('closeFlow')); } finally { w.end(); }
  w = await hosted({ environment: 'demo' });
  try { await w.say({ type: 'stage', id: 'a', plan: PLAN }); await w.say({ type: 'ack', on: true }).catch(() => {}); await w.say({ type: 'confirm' }); assert.deepEqual(w.reports.map((r) => r.status), ['CANCELLED']); } finally { w.end(); }
});
test('the app may frame the page, and the service worker never keeps it as the offline app', () => {
  const read = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
  assert.match(read('index.html'), /frame-src 'self' https:\/\/www\.tradingview\.com/);
  assert.match(read('public/sw.js'), /url\.pathname === '\/watch\.html'\) return;/);
});
test('the page is one self-contained file without outside addresses', () => {
  const page = readFileSync(new URL('../../bridge/watch.html', import.meta.url), 'utf8');
  assert.ok(!/<script[^>]+src=|<link[^>]+href=|@import|https?:\/\//.test(page)); assert.match(page, /setTimeout\(connect, 3000\)/); assert.ok(!page.includes('/bridge'), 'the page has no path to the trading commands');
});
