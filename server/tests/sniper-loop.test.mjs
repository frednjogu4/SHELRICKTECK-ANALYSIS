import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, appendFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSniperLoop, accountKey, LOOP_CONTRACT } from '../lib/sniperloop.js';
import { createSniperLoopJournal } from '../lib/sniperloopjournal.js';
import { createApp, configFromEnv } from '../app.js';

const policy = { executionAvailable: true, automaticEntries: true, automaticClosures: true, realExecution: true };
function fixture(binding = { broker: 'mt5', accountId: 'verified-account', environment: 'demo' }, extra = {}) {
  let time = 1_800_000_000_000, serial = 0, saved = null, task = null;
  const calls = [], open = new Set();
  const signal = (symbol, strength, direction = 'BUY') => ({ symbol, strength, direction, signalId: `${symbol}-${serial}`, timeframe: 'M5',
    entry: 100, stopLoss: direction === 'BUY' ? 99 : 101, takeProfit: direction === 'BUY' ? 102 : 98, observedAt: time, expiresAt: time + 60_000 });
  const ctx = () => ({ ...binding, observedAt: time, connected: true, permissionsVerified: true, stopped: false,
    currency: 'USD', snapshotComplete: true, pendingOrders: 0, openPositionIds: [...open] });
  let latest = null;
  const adapter = {
    contract: LOOP_CONTRACT, context: async () => ctx(),
    catalogue: async () => ({ complete: true, observedAt: time, symbols: ['EURUSD', 'XAUUSD', 'US30'] }),
    scan: async ({ symbols }) => { calls.push(['scan', symbols]); serial++; return { complete: true, observedAt: time,
      results: [signal('EURUSD', 87), signal('XAUUSD', 92, 'SELL'), signal('US30', 82)] }; },
    prepare: async candidate => { calls.push(['prepare', candidate]); return candidate; },
    enter: async request => { calls.push(['enter', request]); latest = request; const positionId = `p${serial}`; open.add(positionId);
      return { ...request, status: 'FILLED', positionId, entryPrice: 100, entryAt: time, observedAt: time }; },
    position: async ({ positionId }) => ({ positionId, binding, status: 'OPEN', symbol: latest.symbol, direction: latest.direction,
      currency: 'USD', costsVerified: true, netProfitUsd: 3.1, observedAt: time, closeable: true }),
    close: async request => { calls.push(['close', request]); open.delete(request.positionId);
      return { ...request, status: 'CLOSED', observedAt: time }; },
    settlement: async ({ positionId }) => ({ positionId, binding, status: 'SETTLED', currency: 'USD', costsVerified: true,
      realizedNetUsd: 2.95, exitPrice: 101, closedAt: time, observedAt: time, flatVerified: true, dealId: `deal-${positionId}` })
  };
  const journal = { load: () => saved, save: s => { saved = structuredClone(s); calls.push(['save', s.pending?.kind || s.phase]); } };
  const auth = async req => { calls.push(['gate', req.action]); return { ok: true, observedAt: time, binding }; };
  const options = { adapters: new Map([[accountKey(binding), adapter]]), policy: { ...policy }, journal, authorize: auth,
    now: () => time, id: () => `intent-${++serial}`, schedule: fn => { task = fn; return 1; }, unschedule: () => { task = null; }, ...extra };
  const loop = createSniperLoop(options);
  const start = rules => loop.start({ binding, targetUsd: 3, maxSessionLossUsd: 20, ...rules });
  return { loop, start, adapter, options, journal, binding, calls, open, signal, ctx,
    saved: () => saved, advance: ms => { time += ms; }, task: () => task, now: () => time };
}
const turns = () => new Promise(resolve => setImmediate(resolve));

for (const broker of ['mt5', 'deriv']) for (const environment of ['demo', 'real']) {
  test(`simulated ${broker}/${environment}: best SELL -> target -> final flat -> same-market repeat -> switch best BUY`, async () => {
    const f = fixture({ broker, environment, accountId: 'explicit-account' });
    f.start(); await f.loop.tick();
    assert.equal(f.loop.status().active.symbol, 'XAUUSD'); assert.equal(f.loop.status().active.direction, 'SELL');
    assert.equal(f.loop.status().active.entryAt, f.now());
    await f.loop.tick();
    assert.equal(f.loop.status().completedCycles, 1); assert.equal(f.loop.status().sessionProfitUsd, 2.95);
    assert.equal(f.calls.filter(c => c[0] === 'enter').length, 2, 're-enter in same tick after flat and fresh scan');
    f.adapter.scan = async () => ({ complete: true, observedAt: f.now(), results: [f.signal('EURUSD', 99), f.signal('XAUUSD', 82, 'SELL'), f.signal('US30', 75)] });
    await f.loop.tick();
    assert.equal(f.loop.status().active.symbol, 'EURUSD'); assert.equal(f.loop.status().active.direction, 'BUY');
    assert.equal(f.loop.status().completedCycles, 2); assert.equal(f.loop.status().sessionProfitUsd, 5.9);
    assert.deepEqual(f.calls.filter(c => c[0] === 'scan')[0][1], ['EURUSD', 'XAUUSD', 'US30']);
    for (const [, req] of f.calls.filter(c => c[0] === 'enter')) assert.equal(accountKey(req.binding), accountKey(f.binding));
    assert.ok(f.calls.findIndex(c => c[0] === 'save' && c[1] === 'ENTER') < f.calls.findIndex(c => c[0] === 'enter'));
    assert.ok(f.calls.findIndex(c => c[0] === 'save' && c[1] === 'CLOSE') < f.calls.findIndex(c => c[0] === 'close'));
    f.loop.dispose();
  });
}
for (const target of [2, 3, 4, 5, 10]) test(`$${target} net threshold triggers a request, never promises exact realized profit`, async () => {
  const f = fixture(); f.start({ targetUsd: target }); await f.loop.tick();
  const pos = f.adapter.position;
  f.adapter.position = async q => ({ ...await pos(q), netProfitUsd: target - .01 });
  await f.loop.tick(); assert.equal(f.calls.filter(c => c[0] === 'close').length, 0);
  f.adapter.position = async q => ({ ...await pos(q), netProfitUsd: target });
  await f.loop.tick(); assert.equal(f.calls.filter(c => c[0] === 'close').length, 1);
  assert.equal(f.calls.find(c => c[0] === 'close')[1].targetUsd, target);
  assert.equal(f.loop.status().sessionProfitUsd, 2.95, 'count final broker net, not trigger target'); f.loop.dispose();
});
test('automatic timer schedules iterations without manual per-entry calls', async () => {
  const f = fixture(); f.start(); const initial = f.task(); assert.equal(typeof initial, 'function');
  initial(); await turns(); assert.equal(f.loop.status().active.symbol, 'XAUUSD');
  assert.equal(typeof f.task(), 'function'); f.task()(); await turns(); assert.equal(f.loop.status().completedCycles, 1);
  f.loop.stop(); assert.equal(f.task(), null);
});
test('OFF during scan or preparation prevents send; cannot re-arm while an old task is pending', async () => {
  for (const stage of ['scan', 'prepare']) {
    const f = fixture(); const original = f.adapter[stage]; let finish;
    f.adapter[stage] = (...args) => new Promise(resolve => { finish = async () => resolve(await original(...args)); });
    f.start(); const tick = f.loop.tick(); await turns(); f.loop.stop();
    assert.throws(() => f.start(), /LOOP_ALREADY_RUNNING/); await finish(); await tick;
    assert.equal(f.calls.filter(c => c[0] === 'enter').length, 0); assert.equal(f.loop.status().enabled, false); assert.equal(f.task(), null);
  }
});
test('OFF during send retains late fill, sends no close or re-entry, requires reconciliation', async () => {
  const f = fixture(); const original = f.adapter.enter; let finish;
  f.adapter.enter = q => new Promise(resolve => { finish = async () => resolve(await original(q)); });
  f.start(); const tick = f.loop.tick(); await turns(); f.loop.stop(); await finish(); await tick;
  assert.ok(f.loop.status().active); assert.equal(f.loop.status().enabled, false); assert.equal(f.loop.status().phase, 'RECONCILE_REQUIRED');
  await f.loop.tick(); assert.equal(f.calls.filter(c => c[0] === 'enter').length, 1); assert.equal(f.calls.filter(c => c[0] === 'close').length, 0);
  assert.throws(() => f.start(), /RECONCILIATION_REQUIRED/);
});
test('concurrent timer ticks are single-flight', async () => {
  const f = fixture(); const original = f.adapter.scan; let finish;
  f.adapter.scan = q => new Promise(resolve => { finish = async () => resolve(await original(q)); });
  f.start(); const t = f.loop.tick(); await turns(); await f.loop.tick(); await finish(); await t;
  assert.equal(f.calls.filter(c => c[0] === 'enter').length, 1); f.loop.dispose();
});
test('release flags, explicit mode/account, durable journal, adapter and independent authorization are mandatory', () => {
  for (const flag of ['executionAvailable', 'automaticEntries', 'automaticClosures', 'realExecution']) {
    const f = fixture({ broker: 'deriv', environment: 'real', accountId: 'real-account' }); f.options.policy[flag] = false;
    assert.throws(() => f.start(), /RELEASE_EXECUTION_UNAVAILABLE/);
  }
  for (const binding of [{ broker: 'mt5', accountId: 'a' }, { broker: 'deriv', environment: 'real' }, { broker: 'exness', accountId: 'a', environment: 'demo' }]) {
    assert.equal(accountKey(binding), null); const f = fixture(); assert.throws(() => f.start({ binding }), /EXPLICIT_ACCOUNT_BINDING_REQUIRED/);
  }
  for (const [extra, code] of [[{ journal: null }, 'DURABLE_JOURNAL_REQUIRED'], [{ adapters: new Map() }, 'BROKER_LOOP_ADAPTER_UNAVAILABLE'], [{ authorize: null }, 'INDEPENDENT_RISK_GATE_REQUIRED']]) {
    const f = fixture(undefined, extra); assert.throws(() => f.start(), new RegExp(code));
  }
});
test('invalid rules never arm', () => {
  const clean = fixture(); clean.start({ binding: { ...clean.binding, token: 'accidentally-included-test-only-credential' } });
  assert.equal(JSON.stringify(clean.saved()).includes('accidentally-included'), false); clean.loop.dispose();
  for (const rules of [{ targetUsd: NaN }, { targetUsd: '3' }, { maxCycles: Infinity }, { maxSessionLossUsd: 0 }, { minStrength: 101 }]) {
    const f = fixture(); assert.throws(() => f.start(rules), /INVALID_SESSION_RULES/); assert.equal(f.loop.status().enabled, false);
  }
});
test('stale/wrong-account/non-USD/incomplete/STOP/unknown permissions fail closed', async () => {
  for (const patch of [{ observedAt: 0 }, { observedAt: 1_800_000_000_001 }, { accountId: 'different' }, { environment: undefined }, { currency: 'KES' },
    { snapshotComplete: false }, { stopped: true }, { stopped: undefined }, { permissionsVerified: undefined }, { pendingOrders: 1 }, { openPositionIds: ['foreign'] }]) {
    const f = fixture(); f.adapter.context = async () => ({ ...f.ctx(), ...patch }); f.start(); await f.loop.tick();
    assert.equal(f.calls.some(c => c[0] === 'enter'), false, JSON.stringify(patch)); assert.equal(f.loop.status().enabled, false);
  }
});
test('partial/duplicate catalogue or scan never claims best or executes', async () => {
  for (const stage of ['catalogue', 'scan']) for (const kind of ['partial', 'duplicate', 'missing']) {
    const f = fixture(), original = f.adapter[stage];
    f.adapter[stage] = async q => { const r = await original(q); if (kind === 'partial') r.complete = false;
      else { const a = stage === 'scan' ? r.results : r.symbols; if (kind === 'missing') a.pop(); else a[1] = a[0]; } return r; };
    // A catalogue with fewer symbols may legitimately be complete; use an explicit incomplete marker.
    if (stage === 'catalogue' && kind === 'missing') f.adapter.catalogue = async () => ({ complete: false, symbols: [], observedAt: f.now() });
    f.start(); await f.loop.tick(); assert.equal(f.calls.some(c => c[0] === 'enter'), false, `${stage}/${kind}`);
  }
});
test('stale/expired/WAIT/malformed/poor RR signals cannot become entry candidates', async () => {
  for (const patch of [{ observedAt: 0 }, { expiresAt: 0 }, { direction: 'WAIT' }, { strength: 101 }, { strength: null }, { stopLoss: 100 }, { takeProfit: 100.5 }, { entry: null }]) {
    const f = fixture(); f.adapter.scan = async () => ({ complete: true, observedAt: f.now(), results: ['EURUSD', 'XAUUSD', 'US30'].map(s => ({ ...f.signal(s, 90), ...patch })) });
    f.start(); await f.loop.tick(); assert.equal(f.calls.some(c => c[0] === 'enter'), false, JSON.stringify(patch)); f.loop.dispose();
  }
});
test('pre-order direction change or expiry during preparation prevents send', async () => {
  for (const change of ['direction', 'expired']) {
    const f = fixture(); if (change === 'direction') f.adapter.prepare = async c => ({ ...c, direction: 'BUY', stopLoss: 99, takeProfit: 102 });
    if (change === 'expired') f.adapter.prepare = async c => { f.advance(60_001); return c; };
    f.start(); await f.loop.tick(); assert.equal(f.calls.some(c => c[0] === 'enter'), false);
  }
});
test('independent risk denial or release revocation prevents send', async () => {
  for (const scenario of ['deny', 'release']) {
    const f = fixture(undefined, { authorize: async () => ({ ok: false }) });
    if (scenario === 'release') f.adapter.prepare = async c => { f.options.policy.executionAvailable = false; return c; };
    f.start(); await f.loop.tick(); assert.equal(f.calls.some(c => c[0] === 'enter'), false);
  }
});
test('timeouts and mismatched acknowledgments retain pending intents and never retry or try the next market', async () => {
  for (const stage of ['enter', 'close']) for (const outcome of ['timeout', 'direction', 'account', 'partial']) {
    const f = fixture(), original = f.adapter[stage];
    f.adapter[stage] = async q => { if (outcome === 'timeout') throw new Error('provider timeout'); const a = await original(q);
      return outcome === 'direction' ? { ...a, direction: a.direction === 'BUY' ? 'SELL' : 'BUY' } : outcome === 'account' ? { ...a, binding: { ...f.binding, accountId: 'other' } } : { ...a, status: 'PARTIAL' }; };
    f.start(); await f.loop.tick(); if (stage === 'close') await f.loop.tick();
    assert.equal(f.loop.status().phase, 'RECONCILE_REQUIRED', `${stage}/${outcome}`); assert.ok(f.loop.status().pending);
    const count = f.calls.length; await f.loop.tick(); assert.equal(f.calls.length, count); assert.throws(() => f.start(), /RECONCILIATION_REQUIRED/);
  }
});
test('close acknowledgment without final history or verified flat cannot count a cycle or re-enter', async () => {
  for (const scenario of ['pending', 'notflat', 'unverified', 'wrongposition']) {
    const f = fixture(); const settlement = f.adapter.settlement;
    f.adapter.settlement = async q => scenario === 'pending' ? { status: 'PENDING' } : { ...await settlement(q),
      ...scenario === 'unverified' ? { flatVerified: false } : scenario === 'wrongposition' ? { positionId: 'other' } : {} };
    if (scenario === 'notflat') { const close = f.adapter.close; f.adapter.close = async q => { const ack = await close(q); f.open.add(q.positionId); return ack; }; }
    f.start(); await f.loop.tick(); await f.loop.tick(); assert.equal(f.loop.status().completedCycles, 0);
    assert.equal(f.calls.filter(c => c[0] === 'enter').length, 1); f.loop.dispose();
  }
});
test('broker-uncloseable contract is monitored, not repeatedly sold or locally declared closed', async () => {
  const f = fixture(); const position = f.adapter.position; f.adapter.position = async q => ({ ...await position(q), closeable: false });
  f.start(); await f.loop.tick(); await f.loop.tick(); await f.loop.tick();
  assert.equal(f.calls.some(c => c[0] === 'close'), false); assert.equal(f.loop.status().completedCycles, 0); f.loop.dispose();
});
test('explicit no-send target skip resumes monitoring; no profit is booked', async () => {
  const f = fixture(); f.adapter.close = async q => ({ ...q, observedAt: f.now(), status: 'NOT_SENT', reason: 'NET_TARGET_NOT_REACHED' });
  f.start(); await f.loop.tick(); await f.loop.tick(); assert.equal(f.loop.status().phase, 'MONITORING');
  assert.equal(f.loop.status().pending, null); assert.equal(f.loop.status().completedCycles, 0); f.loop.dispose();
});
test('session cycle and realized loss limits stop re-entry, not broker risk checks', async () => {
  for (const scenario of ['cycles', 'loss']) {
    const f = fixture(); const settlement = f.adapter.settlement;
    if (scenario === 'loss') f.adapter.settlement = async q => ({ ...await settlement(q), realizedNetUsd: -20 });
    f.start({ maxCycles: scenario === 'cycles' ? 1 : 10 }); await f.loop.tick(); await f.loop.tick();
    assert.equal(f.calls.filter(c => c[0] === 'enter').length, 1); assert.equal(f.loop.status().enabled, false); assert.equal(f.loop.status().reason, 'SESSION_LIMIT_REACHED');
  }
});
test('write-before-send journal failure prevents submission', async () => {
  const f = fixture(); const save = f.journal.save; f.journal.save = s => { if (s.pending) throw new Error('disk full'); save(s); };
  f.start(); await f.loop.tick(); assert.equal(f.calls.some(c => c[0] === 'enter'), false); assert.equal(f.loop.status().phase, 'RECONCILE_REQUIRED');
});
test('persisted in-flight request survives restart and cannot auto-resume', async () => {
  const f = fixture(); f.adapter.enter = async () => { throw new Error('ack lost'); }; f.start(); await f.loop.tick();
  const restored = createSniperLoop({ ...f.options, journal: { load: f.saved, save: () => {} } });
  assert.equal(restored.status().enabled, false); assert.ok(restored.status().pending); assert.throws(() => restored.start({ binding: f.binding }), /RECONCILIATION_REQUIRED/);
});
test('real disk journal has exclusive ownership, fsynced recovery, corruption and size guards', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sniper-loop-')); const file = join(dir, 'session.jsonl');
  try {
    const a = createSniperLoopJournal(file); assert.equal(a.load(), null); a.save({ contract: LOOP_CONTRACT, pending: { intentId: 'durable-id' } });
    const b = createSniperLoopJournal(file); assert.throws(() => b.load(), /EEXIST/);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).pending.intentId, 'durable-id'); a.close();
    const c = createSniperLoopJournal(file); assert.equal(c.load().pending.intentId, 'durable-id'); c.close();
    appendFileSync(file, '{incomplete'); const d = createSniperLoopJournal(file); assert.throws(() => d.load(), /TORN_WRITE/); d.close();
    const limited = createSniperLoopJournal(join(dir, 'limited'), { maxBytes: 10 }); limited.load(); assert.throws(() => limited.save({ oversized: 'long payload' }), /JOURNAL_FULL/); limited.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('HTTP status/start/stop are authenticated and HTTP policy flags cannot enable production execution', async t => {
  const token = 'loop-local-test-token';
  const f = fixture();
  const app = createApp({ store: {}, config: { ...configFromEnv({}), localApiToken: token }, feed: {}, sniperLoopOptions: f.options });
  const server = app.listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r));
  t.after(async () => { app.locals.sniperLoop.dispose(); await new Promise(r => server.close(r)); });
  const base = `http://127.0.0.1:${server.address().port}/api/sniper/loop`;
  for (const [path, method] of [['', 'GET'], ['/start', 'POST'], ['/stop', 'POST']]) {
    assert.equal((await fetch(base + path, { method })).status, 401);
  }
  const headers = { 'x-aurum-local-api-token': token, 'content-type': 'application/json' };
  const status = await fetch(base, { headers }); assert.equal(status.headers.get('cache-control'), 'no-store');
  const view = await status.json(); assert.equal(view.available, false); assert.equal(view.deploymentReason, 'RELEASE_EXECUTION_UNAVAILABLE');
  const start = await fetch(base + '/start', { method: 'POST', headers, body: JSON.stringify({ binding: f.binding, targetUsd: 3,
    maxSessionLossUsd: 20, executionAvailable: true, automaticEntries: true, automaticClosures: true, realExecution: true }) });
  assert.equal(start.status, 403); assert.equal(f.calls.some(c => c[0] === 'enter'), false);
  const stop = await fetch(base + '/stop', { method: 'POST', headers, body: '{}' });
  assert.equal(stop.status, 200); assert.equal((await stop.json()).data.enabled, false);
});
test('HTTP hypothetical release drives injected simulated adapter only and returns its session evidence', async t => {
  const token = 'loop-test-local-auth'; const f = fixture();
  const app = createApp({ store: {}, config: { ...configFromEnv({}), localApiToken: token }, feed: {}, releasePolicy: policy, sniperLoopOptions: f.options });
  const server = app.listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r));
  t.after(async () => { app.locals.sniperLoop.dispose(); await new Promise(r => server.close(r)); });
  const base = `http://127.0.0.1:${server.address().port}/api/sniper/loop`, headers = { 'x-aurum-local-api-token': token, 'content-type': 'application/json' };
  const result = await fetch(base + '/start', { method: 'POST', headers, body: JSON.stringify({ binding: f.binding, targetUsd: 3, maxSessionLossUsd: 20 }) });
  assert.equal(result.status, 200); assert.equal((await result.json()).data.enabled, true);
  await app.locals.sniperLoop.tick(); await app.locals.sniperLoop.tick();
  const status = await (await fetch(base, { headers })).json(); assert.equal(status.completedCycles, 1); assert.equal(status.active.direction, 'SELL');
  await fetch(base + '/stop', { method: 'POST', headers, body: '{}' });
  assert.equal(app.locals.sniperLoop.status().enabled, false);
});
test('OFF while a close is in flight preserves acknowledgment without re-entry', async () => {
  const f = fixture(); const close = f.adapter.close; let finish;
  f.adapter.close = q => new Promise(resolve => { finish = async () => resolve(await close(q)); });
  f.start(); await f.loop.tick(); const tick = f.loop.tick(); await turns(); f.loop.stop(); await finish(); await tick;
  assert.equal(f.loop.status().phase, 'RECONCILE_REQUIRED'); assert.equal(f.loop.status().enabled, false);
  assert.equal(f.loop.status().completedCycles, 0); assert.equal(f.calls.filter(c => c[0] === 'enter').length, 1);
});
