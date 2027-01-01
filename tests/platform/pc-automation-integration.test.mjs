/*
 * Owner-authorized 25 Dec 2026 PC automation integration (DEMO + REAL, #147 option 2).
 *
 * Covers the four Qwen automation tasks against this repository's actual modules:
 *   1. bridge/auto_bridge.py Flask entry/close endpoints (stubbed MT5 + Flask)
 *   2. server/lib/automation.js relay + 5s TP1/SL position monitor
 *   3. server/app.js PC-loopback /api/automation/* wiring and hosted refusal
 *   4. fail-closed automation news gate (owner decision 26 Dec 2026, MEGA PRO phase 2) + #147 option 2 trend measured-move target
 *
 * Canonical RELEASE_POLICY stays ANALYSIS_ONLY; hosted and Cloudflare stay read-only.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, configFromEnv } from '../../server/app.js';
import { createStore } from '../../server/lib/store.js';
import { RELEASE_POLICY } from '../../server/lib/releasepolicy.js';
import { createReadOnlyWorker } from '../../cloudflare/worker.js';
import {
  executeAutomatedTrade, startPositionMonitor, stopPositionMonitor, clearAutomatedTrades,
  getAutomatedTrades, setBridgeUrl, automationNewsStatus, AUTOMATION_MAGIC,
} from '../../server/lib/automation.js';
import { rangeLevels, GATE_RULES } from '../../server/lib/signalgates.js';

const TOKEN = 'MOCK_AUTO_TOKEN_1';
const KEY = 'a'.repeat(32);
const account = (over = {}) => ({ trusted: true, accountKey: KEY, environment: 'demo', currency: 'USD', timestamp: Date.now(), executionAvailable: true, feeConfigured: true, ...over });
const options = (over = {}) => ({ accountProvider: async () => account(), killSwitch: () => false, throwOnError: true, releasePolicy: { executionAvailable: true, code: 'RELEASE_EXECUTION_UNAVAILABLE' }, ...over }); /* hypothetical authorized release for relay coverage; canonical-policy refusal is pinned in server/tests/automation-release-gate.test.mjs */
const quote = price => ({ accountKey: KEY, quote: { price, bid: price - .0001, ask: price + .0001, timestamp: Date.now(), verified: true } });
const json = (res, body, status = 200) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};
async function fakeBridge() {
  const calls = [];
  const tickets = new Map();
  const srv = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    calls.push({ path: req.url, method: req.method, body, token: req.headers['x-aurum-local-api-token'] });
    if (req.headers['x-aurum-local-api-token'] !== TOKEN) return json(res, { status: 'error', code: 'BRIDGE_AUTH_REQUIRED' }, 403);
    if (body.accountKey !== KEY) return json(res, { status: 'error', code: 'MT5_ACCOUNT_UNVERIFIED' }, 409);
    if (req.url === '/api/bridge/auto_execute' && req.method === 'POST') {
      const ticket = 900001 + calls.length;
      tickets.set(ticket, body);
      return json(res, { status: 'success', ticket, price: body.action === 'BUY' ? 1.0852 : 1.0848 });
    }
    if (req.url === '/api/bridge/close_position' && req.method === 'POST') {
      return tickets.has(Number(body.ticket))
        ? json(res, { status: 'success', ticket: Number(body.ticket) })
        : json(res, { status: 'error', message: 'Position not found' }, 404);
    }
    json(res, { status: 'error', message: 'not found' }, 404);
  });
  srv.listen(0, '127.0.0.1');
  await once(srv, 'listening');
  return { srv, calls, tickets, url: 'http://127.0.0.1:' + srv.address().port, close: () => new Promise(r => srv.close(r)) };
}

test('bridge/auto_bridge.py implements auto_execute and close_position with real MT5 order_send semantics', () => {
  const script = `
import sys, types, json, os, time, hashlib, tempfile
from pathlib import Path
TOKEN = 'MOCK_AUTO_TOKEN_1'
root = Path(tempfile.mkdtemp(prefix='auto-stop-'))
os.environ['AURUM_BRIDGE_TOKEN'] = TOKEN
os.environ['AURUM_BRIDGE_STOP_FILE'] = str(root / 'bridge.json')
os.environ['AURUM_NODE_STOP_FILE'] = str(root / 'node.json')
os.environ['AURUM_MT5_ROUND_TRIP_FEE_PER_LOT'] = '0'
os.environ.pop('AURUM_KILL_SWITCH', None)
flask = types.ModuleType('flask')
routes = {}
class Req:
    payload = {}
    remote_addr = '127.0.0.1'
    headers = {'x-aurum-local-api-token': TOKEN}
    def get_json(self, silent=False): return self.payload
request = Req()
class Flask:
    def __init__(self, name): pass
    def route(self, path, methods=None):
        def deco(fn): routes[(path, tuple(methods or []))] = fn; return fn
        return deco
class Resp:
    def __init__(self, obj): self.obj = obj
def jsonify(obj): return Resp(obj)
def get(r): return (r[0].obj, r[1]) if isinstance(r, tuple) else (r.obj, 200)
flask.Flask, flask.request, flask.jsonify = Flask, request, jsonify
sys.modules['flask'] = flask
mt5 = types.ModuleType('MetaTrader5')
mt5.TRADE_ACTION_DEAL = 1; mt5.ORDER_TYPE_BUY = 0; mt5.ORDER_TYPE_SELL = 1
mt5.ORDER_FILLING_FOK = 1; mt5.ORDER_FILLING_IOC = 2; mt5.ORDER_FILLING_RETURN = 3
mt5.ORDER_TIME_GTC = 0; mt5.POSITION_TYPE_BUY = 0; mt5.POSITION_TYPE_SELL = 1
mt5.TRADE_RETCODE_DONE = 10009; mt5.ACCOUNT_TRADE_MODE_DEMO = 0; mt5.ACCOUNT_TRADE_MODE_REAL = 2; mt5.SYMBOL_TRADE_MODE_DISABLED = 0
class Tick: ask=1.0852; bid=1.0848; time=time.time()
class Info: filling_mode=1; volume_min=.01; volume_max=10; volume_step=.01; point=.0001; trade_mode=4
class Pos: symbol='EURUSD'; volume=0.01; type=0; magic=234000
class Result: retcode=10009; order=771234; price=1.0852; comment='Done'
account = types.SimpleNamespace(login=12345,server='ExnessDemo',company='Exness Technologies Ltd',trade_mode=0,currency='USD',equity=10000,balance=10000,margin_free=10000,trade_allowed=True,trade_expert=True)
terminal = types.SimpleNamespace(connected=True,trade_allowed=True,tradeapi_disabled=False)
key = hashlib.sha256((str(account.login)+'|'+account.server+'|'+TOKEN).encode()).hexdigest()[:32]
sent=[]
def terminal_info(): return terminal
def account_info(): return account
def symbol_info_tick(s): return Tick()
def symbol_info(s): return Info()
def positions_get(ticket=None): return [Pos()] if ticket == 771234 else []
def orders_get(): return []
def history_deals_get(*args): return []
def order_calc_profit(action,symbol,volume,entry,exit): return (exit-entry)*volume*100000*(1 if action==mt5.ORDER_TYPE_BUY else -1)
def order_calc_margin(*args): return 10

def order_send(req): sent.append(req); return Result()
mt5.terminal_info, mt5.account_info, mt5.symbol_info_tick, mt5.symbol_info = terminal_info, account_info, symbol_info_tick, symbol_info
mt5.positions_get, mt5.orders_get, mt5.history_deals_get, mt5.order_calc_profit, mt5.order_calc_margin, mt5.order_send = positions_get, orders_get, history_deals_get, order_calc_profit, order_calc_margin, order_send
sys.modules['MetaTrader5'] = mt5
sys.path.insert(0, 'bridge')
import auto_bridge
# stub Flask returns plain dicts; mirror Flask's (json, status) tuple for error paths
auto_bridge._error = lambda msg, status, code=None: (Resp({'status':'error','message':str(msg), **({'code':code} if code is not None else {})}), status)
auto_bridge.set_mt5(mt5)
entry = {'symbol':'EURUSD','action':'BUY','volume':0.01,'sl':1.08,'tp':1.09,'accountKey':key,'environment':'demo'}
close = {'ticket':771234,'symbol':'EURUSD','accountKey':key,'environment':'demo'}
for fn,payload in ((auto_bridge.auto_execute,entry),(auto_bridge.close_position,close)):
    request.payload=payload; request.headers={}; out,code=get(fn()); assert code==403 and out['code']=='BRIDGE_AUTH_REQUIRED'
    request.headers={'x-aurum-local-api-token':TOKEN}; request.payload={**payload,'accountKey':'b'*32}; out,code=get(fn()); assert code==409 and out.get('code')=='MT5_ACCOUNT_CHANGED', (fn.__name__,code,out)
    request.payload=payload; (root/'node.json').write_text(json.dumps({'schema':'aurum-stop-v1','enabled':True})); out,code=get(fn()); assert code==503 and out['code']=='EMERGENCY_STOP'; (root/'node.json').unlink()
    request.payload=payload; Tick.time=time.time()-60; out,code=get(fn()); assert code==409 and out['code']=='QUOTE_UNVERIFIED'; Tick.time=time.time()
assert not sent
request.payload = entry
out, code = get(auto_bridge.auto_execute())
assert code == 200 and out['status'] == 'success' and out['ticket'] == 771234
assert sent[-1]['magic'] == 234000 and sent[-1]['comment'] == 'AURUM_AUTO'
assert sent[-1]['type'] == mt5.ORDER_TYPE_BUY and sent[-1]['type_filling'] == mt5.ORDER_FILLING_FOK
request.payload = close
out, code = get(auto_bridge.close_position())
assert code == 200 and out['status'] == 'success'
assert sent[-1]['comment'] == 'AURUM_AUTO_CLOSE' and sent[-1]['type'] == mt5.ORDER_TYPE_SELL
request.payload = {**close,'ticket':999999}
out, code = get(auto_bridge.close_position())
assert code == 404 and out['status'] == 'error'
request.payload = {**entry,'action':'HOLD'}
out, code = get(auto_bridge.auto_execute())
assert code == 400
account.trade_mode = 2
request.payload = {**entry,'environment':'real'}
out, code = get(auto_bridge.auto_execute()); assert code==403 and out['code']=='LIVE_EXECUTION_LOCKED'
request.payload = {**close,'environment':'real'}
out, code = get(auto_bridge.close_position()); assert code==403 and out['code']=='LIVE_EXECUTION_LOCKED'
print('BRIDGE_ROUTES_OK')
`;
  const dir = mkdtempSync(join(tmpdir(), 'auto-bridge-'));
  const file = join(dir, 'check.py');
  writeFileSync(file, script);
  try {
    const r = spawnSync('python3', [file], { cwd: process.cwd(), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    assert.match(r.stdout, /BRIDGE_ROUTES_OK/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('automation relay and monitor execute TP1 / SL closes through the bridge', async () => {
  const b = await fakeBridge();
  setBridgeUrl(b.url, TOKEN);
  clearAutomatedTrades();
  try {
    assert.equal(await executeAutomatedTrade({ symbol: 'EURUSD', direction: 'BUY', sl: 1.08, tp1: 1.09 }, undefined, options()), true);
    assert.equal(getAutomatedTrades().length, 1);
    assert.equal(b.calls[0].body.magic, undefined, 'magic is set on the Python bridge');
    assert.equal(b.calls[0].body.action, 'BUY');
    assert.equal(b.calls[0].token, TOKEN);
    assert.equal(b.calls[0].body.accountKey, KEY);

    let price = 1.086;
    startPositionMonitor(async () => quote(price), options());
    await new Promise(r => setTimeout(r, 5300));
    assert.equal(getAutomatedTrades().length, 1, 'no close before TP1');

    price = 1.095;
    await new Promise(r => setTimeout(r, 5300));
    assert.equal(getAutomatedTrades().length, 0, 'TP1 closes the tracked ticket');
    assert.ok(b.calls.some(c => c.path === '/api/bridge/close_position'));

    assert.equal(await executeAutomatedTrade({ symbol: 'EURUSD', direction: 'SELL', sl: 1.09, tp1: 1.07 }, undefined, options()), true);
    price = 1.095;
    await new Promise(r => setTimeout(r, 5300));
    assert.equal(getAutomatedTrades().length, 0, 'SL backup closes the SELL ticket');
    assert.equal(stopPositionMonitor().stopped, true);
  } finally { stopPositionMonitor(); clearAutomatedTrades(); await b.close(); }
});

test('automation entry fails closed before relay for STOP, identity, mode and unavailable fee', async () => {
  const b = await fakeBridge(); setBridgeUrl(b.url, TOKEN); clearAutomatedTrades();
  const signal = { symbol: 'EURUSD', direction: 'BUY', sl: 1.08, tp1: 1.09 };
  try {
    await assert.rejects(executeAutomatedTrade(signal, undefined, options({ killSwitch: () => true })), e => e.code === 'EMERGENCY_STOP');
    await assert.rejects(executeAutomatedTrade({ ...signal, accountKey: 'b'.repeat(32) }, undefined, options()), e => e.code === 'MT5_ACCOUNT_CHANGED');
    await assert.rejects(executeAutomatedTrade({ ...signal, environment: 'real' }, undefined, options()), e => e.code === 'LIVE_EXECUTION_LOCKED');
    await assert.rejects(executeAutomatedTrade(signal, undefined, options({ accountProvider: async () => account({ feeConfigured: false }) })), e => e.code === 'FEE_UNCONFIGURED');
    await assert.rejects(executeAutomatedTrade(signal, undefined, options({ accountProvider: async () => account({ timestamp: Date.now() - 60000 }) })), e => e.code === 'MT5_ACCOUNT_UNVERIFIED');
    assert.equal(b.calls.length, 0);
  } finally { clearAutomatedTrades(); await b.close(); }
});

test('PC Express routes relay automation while canonical policy, hosted and Worker stay read-only', async () => {
  const b = await fakeBridge();
  setBridgeUrl(b.url, TOKEN);
  clearAutomatedTrades();
  const dir = mkdtempSync(join(tmpdir(), 'auto-app-'));
  const config = { ...configFromEnv({}), localApiToken: TOKEN };
  const operating = { started: false, start() { this.started = true; }, stop() { this.started = false; }, halt() { this.started = false; }, resume() { this.started = true; }, close() {}, status() { return { configuration: { main: true, demoExecution: true, exit: true }, demoExecution: 'ENABLED', services: { automation: { status: this.started ? 'STARTED' : 'STOPPED' } } }; }, account: async () => account(), executionGuard: () => null };
  let calendar = null; // server calendar injected for the fail-closed news gate; null = unreadable
  const app = createApp({ store: createStore(join(dir, 'store.json')), config, feed: { symbols: {} }, operatingMode: operating, releasePolicy: { executionAvailable: true, code: 'RELEASE_EXECUTION_UNAVAILABLE' }, automationCalendar: async () => calendar, killSwitch: { isTradingKilled: () => false, setTradingKilled: () => ({ ok: true, enabled: false }), requireTrading: (_req, _res, next) => next(), reviewStopRecovery: () => ({}), releaseStopRecovery: () => ({}) } });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const worker = createReadOnlyWorker({ log: () => {} });
  try {
    assert.equal(RELEASE_POLICY.mode, 'ANALYSIS_ONLY');
    assert.equal(RELEASE_POLICY.executionAvailable, false);
    const auth = { 'x-aurum-local-api-token': config.localApiToken };
    const status = await fetch(base + '/api/automation/status', { headers: auth }).then(r => r.json());
    assert.equal(status.canonicalReleasePolicy, 'ANALYSIS_ONLY');
    assert.equal(status.automaticEntries, true);
    assert.equal(status.automaticClosures, false);
    app.locals.operatingMode.start();
    const started = await fetch(base + '/api/automation/status', { headers: auth }).then(r => r.json());
    assert.equal(started.automaticClosures, true);
    assert.equal(status.newsFailOpen, false);
    assert.equal(status.newsFailClosed, true);

    const blocked = await fetch(base + '/api/automation/execute', {
      method: 'POST', headers: { 'content-type': 'application/json', ...auth },
      body: JSON.stringify({ symbol: 'EURUSD', direction: 'BUY', sl: 1.08, tp1: 1.09, newsStatus: 'BLOCKED' }),
    });
    assert.equal(blocked.status, 409);
    assert.equal((await blocked.json()).code, 'NEWS_BLOCKED');
    assert.equal(b.calls.length, 0);

    /* Fail-closed: no readable calendar means no automated order. */
    const unread = await fetch(base + '/api/automation/execute', {
      method: 'POST', headers: { 'content-type': 'application/json', ...auth },
      body: JSON.stringify({ symbol: 'EURUSD', direction: 'BUY', sl: 1.08, tp1: 1.09 }),
    });
    assert.equal(unread.status, 409);
    const unreadBody = await unread.json();
    assert.equal(unreadBody.code, 'NEWS_BLOCKED');
    assert.equal(unreadBody.news.basis, 'calendar-unavailable-fail-closed');
    assert.equal(b.calls.length, 0);
    /* A caller cannot clear the gate by sending its own (empty) event list. */
    const forged = await fetch(base + '/api/automation/execute', {
      method: 'POST', headers: { 'content-type': 'application/json', ...auth },
      body: JSON.stringify({ symbol: 'EURUSD', direction: 'BUY', sl: 1.08, tp1: 1.09, events: [], newsStatus: 'CLEAR' }),
    });
    assert.equal(forged.status, 409);
    assert.equal(b.calls.length, 0);

    calendar = { at: Date.now(), events: [] };
    const ok = await fetch(base + '/api/automation/execute', {
      method: 'POST', headers: { 'content-type': 'application/json', ...auth },
      body: JSON.stringify({ symbol: 'EURUSD', direction: 'BUY', sl: 1.08, tp1: 1.09 }),
    });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).news.basis, 'calendar-verified');
    assert.equal(b.calls.length, 1);

    /* The bridge automation (bridge/autotrader.py) asks the same gate. */
    const near = { at: Date.now(), events: [{ title: 'US CPI', currency: 'USD', impact: 'High', tsMs: Date.now() + 5 * 60_000 }] };
    calendar = near;
    const gate = await fetch(base + '/api/autotrade/news', { method: 'POST', headers: { 'content-type': 'application/json', ...auth }, body: JSON.stringify({ symbol: 'XAUUSD' }) }).then(r => r.json());
    assert.equal(gate.news.status, 'BLOCKED');
    assert.equal(gate.news.event, 'US CPI');
    calendar = null;
    const gate2 = await fetch(base + '/api/autotrade/news', { method: 'POST', headers: { 'content-type': 'application/json', ...auth }, body: JSON.stringify({ symbol: 'XAUUSD' }) }).then(r => r.json());
    assert.equal(gate2.news.status, 'BLOCKED');
    assert.equal(gate2.news.basis, 'calendar-unavailable-fail-closed');
    calendar = { at: Date.now() - 13 * 3600_000, events: [] };
    const gate3 = await fetch(base + '/api/autotrade/news', { method: 'POST', headers: { 'content-type': 'application/json', ...auth }, body: JSON.stringify({ symbol: 'XAUUSD' }) }).then(r => r.json());
    assert.equal(gate3.news.basis, 'calendar-stale-fail-closed');

    /* Hosted copy refuses automation even if the local bridge exists. */
    const hosted = createApp({ store: createStore(join(dir, 'hosted.json')), config: { ...config, hosted: true }, feed: { symbols: {} }, operatingMode: operating });
    const hSrv = hosted.listen(0, '127.0.0.1');
    await once(hSrv, 'listening');
    try {
      const r = await fetch('http://127.0.0.1:' + hSrv.address().port + '/api/automation/execute', {
        method: 'POST', headers: { 'content-type': 'application/json', ...auth }, body: '{}',
      });
      assert.equal(r.status, 403);
      assert.match((await r.json()).error, /HOSTED_READ_ONLY/);
    } finally { await new Promise(r => hSrv.close(r)); }

    const cloud = await worker.fetch(new Request('https://mock.workers.dev/api/automation/execute', {
      method: 'POST', headers: { 'content-type': 'application/json', ...auth }, body: '{}',
    }), {});
    assert.equal(cloud.status, 501, 'Worker allow-list refuses the PC-local automation route');
  } finally {
    await new Promise(r => server.close(r));
    clearAutomatedTrades();
    await b.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('automation news check is FAIL-CLOSED: missing, stale or unreadable calendar blocks; relevant releases block', () => {
  assert.equal(automationNewsStatus({ symbol: 'EURUSD' }).basis, 'calendar-unavailable-fail-closed');
  assert.equal(automationNewsStatus({ symbol: 'EURUSD' }).status, 'BLOCKED');
  assert.equal(automationNewsStatus({ symbol: 'EURUSD', events: 'garbage' }).status, 'BLOCKED');
  assert.equal(automationNewsStatus({ newsStatus: 'BLOCKED', events: [] }).status, 'BLOCKED');
  const t = Date.UTC(2026, 11, 25, 14, 0);
  const events = [{ title: 'US CPI', currency: 'USD', impact: 'High', tsMs: t }];
  assert.equal(automationNewsStatus({ symbol: 'EURUSD', events, time: t }).status, 'BLOCKED');
  assert.equal(automationNewsStatus({ symbol: 'EURUSD', events, time: t - 14 * 60_000 }).status, 'BLOCKED');
  assert.equal(automationNewsStatus({ symbol: 'EURUSD', events, time: t + 3600_000 }).status, 'CLEAR');
  assert.equal(automationNewsStatus({ symbol: 'EURJPY', events, time: t }).status, 'CLEAR', 'a USD release does not block EURJPY');
  assert.equal(automationNewsStatus({ symbol: 'XAUUSDm', events, time: t }).status, 'BLOCKED');
  assert.equal(automationNewsStatus({ symbol: 'MYSTERY', events, time: t }).status, 'BLOCKED', 'unknown market: every high-impact release counts');
  assert.equal(automationNewsStatus({ symbol: 'EURUSD', events: [{ title: 'FOMC', currency: 'USD', impact: 'High', tsMs: null }], time: t }).basis, 'event-time-unverified-fail-closed');
  assert.equal(automationNewsStatus({ symbol: 'EURUSD', events: [], time: t, calendarAt: t - 13 * 3600_000 }).basis, 'calendar-stale-fail-closed');
  assert.equal(automationNewsStatus({ symbol: 'EURUSD', events: [], time: t, calendarAt: t - 60_000 }).status, 'CLEAR');
  assert.equal(automationNewsStatus({ symbol: 'EURUSD', events: [{ title: 'Holiday', currency: 'USD', impact: 'Low', tsMs: t }], time: t }).status, 'CLEAR');
});

test('#147 option 2: trend-aligned measured-move target; RANGING keeps the range edge', () => {
  const fib = { swingHigh: 100, swingLow: 90, structure: 'BULLISH_HH_HL' };
  const buy = rangeLevels({ direction: 'BUY', price: 94, fib, atr: 1 });
  assert.equal(buy.basis, 'trend-measured-move');
  assert.equal(buy.target, 110, 'measured move = swingHigh + (swingHigh - swingLow)');
  assert.equal(buy.stop, 89, 'stop still beyond the far extreme + 1×ATR');
  assert.equal(buy.rr, 3.2);
  const sell = rangeLevels({ direction: 'SELL', price: 96, fib: { ...fib, structure: 'BEARISH_LH_LL' }, atr: 1 });
  assert.equal(sell.target, 80);
  assert.equal(sell.stop, 101);
  const ranging = rangeLevels({ direction: 'BUY', price: 94, fib: { ...fib, structure: 'RANGING' }, atr: 1 });
  assert.equal(ranging.basis, 'range-opposite-edge');
  assert.equal(ranging.target, 100);
  assert.equal(ranging.rr, 1.2);
  assert.equal(GATE_RULES.trendTargetEnabled, true);
  /* Owner decision 28 Dec 2026 (option 3): on the same trend-aligned direction the stop sits beyond the
     last pullback (the newest confirmed pivot low/high of the 15m context frame) + 1×ATR. */
  const pulled = rangeLevels({ direction: 'BUY', price: 94, fib: { ...fib, lastPivotLow: 92.5 }, atr: 1 });
  assert.equal(pulled.stopBasis, 'trend-pullback');
  assert.equal(pulled.stop, 91.5, 'last pullback low 92.5 − 1×ATR');
  assert.equal(pulled.target, 110);
  assert.equal(pulled.rr, 6.4);
  const pulledSell = rangeLevels({ direction: 'SELL', price: 96, fib: { ...fib, structure: 'BEARISH_LH_LL', lastPivotHigh: 97.5 }, atr: 1 });
  assert.equal(pulledSell.stop, 98.5);
  assert.equal(pulledSell.target, 80);
  assert.equal(pulledSell.rr, 6.4);
  /* RANGING is untouched by option 3. */
  const rangingStop = rangeLevels({ direction: 'BUY', price: 94, fib: { ...fib, structure: 'RANGING', lastPivotLow: 92.5 }, atr: 1 });
  assert.equal(rangingStop.stopBasis, 'range-extreme');
  assert.equal(rangingStop.stop, 89);
  assert.equal(GATE_RULES.pullbackStopEnabled, true);
  assert.equal(AUTOMATION_MAGIC, 234000);
});
