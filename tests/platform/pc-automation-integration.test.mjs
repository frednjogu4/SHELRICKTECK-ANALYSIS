/*
 * Owner-authorized 25 Dec 2026 PC automation integration (DEMO + REAL, #147 option 2).
 *
 * Covers the four Qwen automation tasks against this repository's actual modules:
 *   1. bridge/auto_bridge.py Flask entry/close endpoints (stubbed MT5 + Flask)
 *   2. server/lib/automation.js relay + 5s TP1/SL position monitor
 *   3. server/app.js PC-loopback /api/automation/* wiring and hosted refusal
 *   4. fail-open automation news gate + #147 option 2 trend measured-move target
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
    calls.push({ path: req.url, method: req.method, body });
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
import sys, types, json
flask = types.ModuleType('flask')
routes = {}
class Req:
    payload = {}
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
mt5.TRADE_RETCODE_DONE = 10009
class Tick: ask=1.0852; bid=1.0848
class Info: filling_mode=1
class Pos: symbol='EURUSD'; volume=0.01; type=0
class Result: retcode=10009; order=771234; price=1.0852; comment='Done'
sent=[]
def terminal_info(): return {'connected': True}
def symbol_info_tick(s): return Tick()
def symbol_info(s): return Info()
def positions_get(ticket=None): return [Pos()] if ticket == 771234 else []
def order_send(req): sent.append(req); return Result()
for k,v in list(globals().items()): pass
mt5.terminal_info, mt5.symbol_info_tick, mt5.symbol_info = terminal_info, symbol_info_tick, symbol_info
mt5.positions_get, mt5.order_send = positions_get, order_send
sys.modules['MetaTrader5'] = mt5
sys.path.insert(0, 'bridge')
import auto_bridge
# stub Flask returns plain dicts; mirror Flask's (json, status) tuple for error paths
auto_bridge._error = lambda msg, status, code=None: (Resp({'status':'error','message':str(msg), **({'code':code} if code is not None else {})}), status)
auto_bridge.set_mt5(mt5)
request.payload = {'symbol':'EURUSD','action':'BUY','volume':0.01,'sl':1.08,'tp':1.09}
out, code = get(auto_bridge.auto_execute())
assert code == 200 and out['status'] == 'success' and out['ticket'] == 771234
assert sent[-1]['magic'] == 234000 and sent[-1]['comment'] == 'AURUM_AUTO'
assert sent[-1]['type'] == mt5.ORDER_TYPE_BUY and sent[-1]['type_filling'] == mt5.ORDER_FILLING_FOK
request.payload = {'ticket': 771234}
out, code = get(auto_bridge.close_position())
assert code == 200 and out['status'] == 'success'
assert sent[-1]['comment'] == 'AURUM_AUTO_CLOSE' and sent[-1]['type'] == mt5.ORDER_TYPE_SELL
request.payload = {'ticket': 999999}
out, code = get(auto_bridge.close_position())
assert code == 404 and out['status'] == 'error'
request.payload = {'symbol':'EURUSD','action':'HOLD','volume':0.01,'sl':1.08,'tp':1.09}
out, code = get(auto_bridge.auto_execute())
assert code == 400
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
  setBridgeUrl(b.url);
  clearAutomatedTrades();
  try {
    assert.equal(await executeAutomatedTrade({ symbol: 'EURUSD', direction: 'BUY', sl: 1.08, tp1: 1.09 }), true);
    assert.equal(getAutomatedTrades().length, 1);
    assert.equal(b.calls[0].body.magic, undefined, 'magic is set on the Python bridge');
    assert.equal(b.calls[0].body.action, 'BUY');

    let price = 1.086;
    startPositionMonitor(async () => price);
    await new Promise(r => setTimeout(r, 5300));
    assert.equal(getAutomatedTrades().length, 1, 'no close before TP1');

    price = 1.095;
    await new Promise(r => setTimeout(r, 5300));
    assert.equal(getAutomatedTrades().length, 0, 'TP1 closes the tracked ticket');
    assert.ok(b.calls.some(c => c.path === '/api/bridge/close_position'));

    assert.equal(await executeAutomatedTrade({ symbol: 'EURUSD', direction: 'SELL', sl: 1.09, tp1: 1.07 }), true);
    price = 1.095;
    await new Promise(r => setTimeout(r, 5300));
    assert.equal(getAutomatedTrades().length, 0, 'SL backup closes the SELL ticket');
    assert.equal(stopPositionMonitor().stopped, true);
  } finally { stopPositionMonitor(); clearAutomatedTrades(); await b.close(); }
});

test('PC Express routes relay automation while canonical policy, hosted and Worker stay read-only', async () => {
  const b = await fakeBridge();
  setBridgeUrl(b.url);
  clearAutomatedTrades();
  const dir = mkdtempSync(join(tmpdir(), 'auto-app-'));
  const config = { ...configFromEnv({}), localApiToken: 'MOCK_AUTO_TOKEN' };
  const app = createApp({ store: createStore(join(dir, 'store.json')), config, feed: { symbols: {} } });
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
    assert.equal(status.newsFailOpen, true);

    const blocked = await fetch(base + '/api/automation/execute', {
      method: 'POST', headers: { 'content-type': 'application/json', ...auth },
      body: JSON.stringify({ symbol: 'EURUSD', direction: 'BUY', sl: 1.08, tp1: 1.09, newsStatus: 'BLOCKED' }),
    });
    assert.equal(blocked.status, 409);
    assert.equal((await blocked.json()).code, 'NEWS_BLOCKED');
    assert.equal(b.calls.length, 0);

    const ok = await fetch(base + '/api/automation/execute', {
      method: 'POST', headers: { 'content-type': 'application/json', ...auth },
      body: JSON.stringify({ symbol: 'EURUSD', direction: 'BUY', sl: 1.08, tp1: 1.09 }),
    });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).news.basis, 'calendar-unavailable-fail-open');
    assert.equal(b.calls.length, 1);

    /* Hosted copy refuses automation even if the local bridge exists. */
    const hosted = createApp({ store: createStore(join(dir, 'hosted.json')), config: { ...config, hosted: true }, feed: { symbols: {} } });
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

test('automation news check is fail-open on missing calendar and blocks explicit restrictions', () => {
  assert.equal(automationNewsStatus({ symbol: 'EURUSD' }).basis, 'calendar-unavailable-fail-open');
  assert.equal(automationNewsStatus({ symbol: 'EURUSD' }).status, 'CLEAR');
  assert.equal(automationNewsStatus({ newsStatus: 'BLOCKED' }).status, 'BLOCKED');
  const t = Date.UTC(2026, 11, 25, 14, 0);
  const events = [{ title: 'US CPI', currency: 'USD', impact: 'High', tsMs: t }];
  assert.equal(automationNewsStatus({ symbol: 'EURUSD', events, time: t }).status, 'BLOCKED');
  assert.equal(automationNewsStatus({ symbol: 'EURUSD', events, time: t + 3600_000 }).status, 'CLEAR');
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
  assert.equal(AUTOMATION_MAGIC, 234000);
});
