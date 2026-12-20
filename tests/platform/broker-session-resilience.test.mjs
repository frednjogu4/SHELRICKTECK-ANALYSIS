/* Owner report 20 Dec 2026: the top bar showed "Broker: Disconnected" and the owner had to sign in again.
 * Causes fixed: (1) the bridge module ended the session once the last read was older than 45 s, and the page
 * stopped reading while hidden (MT5 window in front / browser minimised); (2) one slow or dropped read ended it;
 * (3) an MT5 terminal reconnect revoked the PC-local session on the bridge (tests/test_exness_account_modes.py).
 * A stale or failed read still carries no display or execution authority. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BROKER_SCOPE } from '../../server/lib/brokerscope.js';
import { verifyExnessSnapshot, accountPresentation } from '../../src/exnessaccount.js';
import { verifiedMt5Account } from '../../src/readonlydiagnostics.js';

const root = new URL('../../', import.meta.url);
function reply(type, environment = 'demo', t = Date.now() / 1000, extra = {}) {
  return { type, broker: 'EXNESS', authentication: 'verified', identity_verified: true, terminal_connected: true, environment,
    trade_mode: environment === 'demo' ? 0 : 2, demo: environment === 'demo', currency: 'USD', server: 'Exness-MT5Trial7', account: '••••3456',
    journal_account_key: 'mock-journal-binding', balance: 10000, equity: 10000, ts: Math.floor(t),
    session: { contract: BROKER_SCOPE.sessionContract, consent: 'CONSENTED_READ_ONLY', ref: 'mock-ref', environment, currency: 'USD',
      started_at: t - 3600, verified_at: t, expires_at: t + 900, persistent: true, ends_on: 'LOGOUT_DISCONNECT_OR_SHUTDOWN' }, ...extra };
}

test('a stale read is kept by the bridge module but has no display authority; real expiry still ends it', () => {
  const now = Date.now() / 1000, snap = reply('logged', 'demo', now - 120);
  assert.throws(() => verifyExnessSnapshot(snap, { expectedMode: 'demo', now }), { code: 'SESSION_EXPIRED' }, 'default: stale is not verified');
  assert.equal(verifyExnessSnapshot(snap, { expectedMode: 'demo', now, allowStale: true }).environment, 'demo', 'allowStale keeps the session');
  assert.equal(accountPresentation({ status: 'connected', account: snap }, now).mode, 'UNVERIFIED', 'display authority needs a fresh read');
  assert.equal(verifiedMt5Account(snap, 'connected', false, now), false, 'execution authority needs a fresh read');
  const expired = reply('logged', 'demo', now - 1000);
  assert.throws(() => verifyExnessSnapshot(expired, { expectedMode: 'demo', now, allowStale: true }), { code: 'SESSION_EXPIRED' }, 'past expires_at always ends it');
  assert.throws(() => verifyExnessSnapshot({ ...snap, terminal_connected: false }, { expectedMode: 'demo', now, allowStale: true }), { code: 'SESSION_IDENTITY_UNVERIFIED' });
  assert.throws(() => verifyExnessSnapshot(snap, { expectedMode: 'real', now, allowStale: true }), { code: 'SESSION_MODE_MISMATCH' });
});

let seq = 0;
async function harness(run, answer) {
  const previous = { WebSocket: globalThis.WebSocket, fetch: globalThis.fetch, Date: globalThis.Date };
  const sent = [];
  class WS {
    constructor(url) { this.url = url; this.readyState = 1; queueMicrotask(() => this.onopen?.()); }
    send(raw) { const m = JSON.parse(raw); sent.push(m); queueMicrotask(() => { const r = answer(m, this); if (r) this.onmessage?.({ data: JSON.stringify({ id: m.id, ...r }) }); }); }
    close() { this.readyState = 3; queueMicrotask(() => this.onclose?.()); }
  }
  globalThis.WebSocket = WS; globalThis.fetch = async () => { throw new Error('no HTTP'); };
  const bridge = await import('../../src/bridge.js?resilience=' + seq++);
  try { await run(bridge, sent); } finally { bridge.disconnectBridge(); Object.assign(globalThis, previous); }
}
const creds = { login: '123456789', password: 'MOCK_PASSWORD', server: 'Exness-MT5Trial7', environment: 'demo', token: 'mock-token', sessionConsent: BROKER_SCOPE.sessionConsent };
function shiftClock(seconds) {
  const Real = Date, offset = seconds * 1000;
  globalThis.Date = class extends Real { constructor(...a) { super(...(a.length ? a : [Real.now() + offset])); } static now() { return Real.now() + offset; } };
}

test('switching away for minutes (no reads) keeps the session; the next read refreshes it', async () => {
  await harness(async b => {
    await b.connectBridge('ws://127.0.0.1:8788', creds);
    assert.equal(b.bridgeStatus().status, 'connected');
    shiftClock(5 * 60);                                   // tab hidden / MT5 window in front for 5 minutes
    assert.equal(b.bridgeStatus().status, 'connected', 'stale is not disconnected');
    assert.ok(b.bridgeStatus().account);
    const fresh = await b.bridgeAccount();
    assert.equal(fresh.environment, 'demo');
    shiftClock(16 * 60);                                  // beyond the 15-minute idle window: really ended
    assert.equal(b.bridgeStatus().status, 'not_running');
    assert.equal(b.bridgeStatus().account, null);
  }, m => m.type === 'auth' ? { type: 'auth_ok' } : m.type === 'login' ? reply('logged') : m.type === 'account' ? reply('account') : null);
});

test('a terminal reconnect or a dropped read keeps the session; a proven-invalid session ends it', async () => {
  let mode = 'reconnecting';
  await harness(async b => {
    await b.connectBridge('ws://127.0.0.1:8788', creds);
    await assert.rejects(b.bridgeAccount(), e => e.code === 'MT5_TERMINAL_RECONNECTING');
    assert.equal(b.bridgeStatus().status, 'connected', 'MT5_TERMINAL_RECONNECTING keeps the session');
    mode = 'ok'; assert.equal((await b.bridgeAccount()).type, 'account');
    mode = 'invalid';
    await assert.rejects(b.bridgeAccount(), e => e.code === 'SESSION_AUTHENTICATION_REQUIRED');
    assert.equal(b.bridgeStatus().status, 'not_running', 'a SESSION_* refusal ends it');
  }, m => m.type === 'auth' ? { type: 'auth_ok' } : m.type === 'login' ? reply('logged')
    : m.type === 'account' ? (mode === 'reconnecting' ? { type: 'error', code: 'MT5_TERMINAL_RECONNECTING', message: 'reconnecting' }
      : mode === 'invalid' ? { type: 'error', code: 'SESSION_AUTHENTICATION_REQUIRED', message: 'gone' } : reply('account')) : null);
  // A reply that fails verification (different account) also ends it.
  await harness(async b => {
    await b.connectBridge('ws://127.0.0.1:8788', creds);
    await assert.rejects(b.bridgeAccount(), e => e.code === 'SESSION_IDENTITY_CHANGED');
    assert.equal(b.bridgeStatus().status, 'not_running');
  }, m => m.type === 'auth' ? { type: 'auth_ok' } : m.type === 'login' ? reply('logged') : m.type === 'account' ? reply('account', 'demo', Date.now() / 1000, { journal_account_key: 'other' }) : null);
});

test('the page keeps reading in the background, a failed read never signs out, and the pill says why', () => {
  const main = readFileSync(new URL('src/main.js', root), 'utf8');
  const sched = main.slice(main.indexOf('function scheduleMt5SnapshotRefresh'), main.indexOf('setInterval(scheduleMt5SnapshotRefresh'));
  assert.doesNotMatch(sched, /visibilityState/, 'no pause while hidden');
  const refresh = main.slice(main.indexOf('async function refreshMt5Snapshot'), main.indexOf('function ingestPortfolioBook'));
  assert.doesNotMatch(refresh, /disconnectBridge/, 'one failed read never ends the session');
  assert.match(refresh, /state\.mt5SnapshotFailed=true/, 'a failed read still withdraws authority');
  assert.match(main, /'Broker: Exness '\+env\+' · re-verifying…'/);
  assert.match(main, /'Broker: Disconnected — sign in again'/);
  assert.match(main, /'Broker: Disconnected — not signed in'/);
  assert.doesNotMatch(main, /txt\.textContent = 'Broker: Disconnected';/);
});
