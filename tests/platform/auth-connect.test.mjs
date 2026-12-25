/*
 * Sign-in broker connection (18 Dec redesign): src/authconnect.js model + index.html structure.
 *
 *   C*  4-minute EXNESS ACCOUNT VERIFICATION AUTHORIZATION: countdown, auto-expiry, revoke, used
 *   A*  session audit log keeps no credentials and masks identifiers
 *   X*  Exness card: CONNECT BROKER until verified; DEMO/REAL from the broker; mismatch never hidden
 *   V*  Deriv card + permission detection; financial transactions never shown as enabled
 *   S*  status panel: LOCAL MT5 BRIDGE / CLOUD APPLICATION / MT5 TERMINAL / ACCOUNT AUTHENTICATION /
 *       LAST SYNCHRONIZATION, honest on Cloudflare
 *   G*  Continue gate; recovery text for bridge down, bad credentials, bad server, terminal, expiry
 *   H*  the markup: two panels, owner consent wording verbatim, no forecast card or quote on sign-in,
 *       Deriv no longer hard-disabled, accessible labels, password toggles
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import * as A from '../../src/authconnect.js';

const clock = (t0 = 1_800_000_000_000) => { let t = t0; return { now: () => t, add: ms => { t += ms; } }; };
const VERIFIED_DEMO = { environment: 'demo', account: '••••0001', server: 'Exness-MT5Trial8', balance: 1000, equity: 1001.5, margin_free: 990, currency: 'USD',
  diagnostics: { permissions: { freshness: 'CURRENT', checks: [
    { name: 'account_trade_allowed', status: 'PASSED' }, { name: 'account_trade_expert', status: 'PASSED' }, { name: 'terminal_trade_allowed', status: 'FAILED' }] } } };

test('C1 consent opens a 4:00 window that counts down and expires on its own', () => {
  const c = clock(), audit = A.createAuditLog({ now: c.now });
  const w = A.createConsentWindow({ now: c.now, audit });
  assert.equal(w.snapshot().state, 'NONE');
  assert.equal(w.snapshot().countdown, '4:00');
  w.give({ mode: 'demo' });
  assert.equal(w.snapshot().countdown, '4:00');
  c.add(61_000); assert.equal(w.tick().countdown, '2:59');
  assert.equal(w.valid(), true);
  c.add(179_000); assert.equal(w.valid(), false, 'expires exactly at 4 minutes');
  assert.equal(w.snapshot().state, 'EXPIRED');
  assert.equal(w.snapshot().countdown, '0:00');
  assert.deepEqual(audit.rows().map(r => r.event), ['CONSENT_EXPIRED', 'CONSENT_GIVEN']);
});

test('C2 revoke ends the window immediately; a used window can still be revoked (disconnect)', () => {
  const c = clock(), w = A.createConsentWindow({ now: c.now });
  w.give({ mode: 'real' }); w.revoke('Revoked by the user.');
  assert.equal(w.snapshot().state, 'REVOKED'); assert.equal(w.valid(), false);
  w.give({ mode: 'real' }); c.add(30_000);
  assert.equal(w.markUsed(), true); assert.equal(w.snapshot().state, 'USED');
  w.revoke('Bridge disconnected (not_running).');
  assert.equal(w.snapshot().state, 'REVOKED');
  assert.match(w.snapshot().reason, /disconnected/);
});

test('C3 a verification that finishes after expiry is not marked as consented', () => {
  const c = clock(), w = A.createConsentWindow({ now: c.now });
  w.give({ mode: 'demo' }); c.add(240_001);
  assert.equal(w.markUsed(), false);
  assert.equal(w.snapshot().state, 'EXPIRED');
});

test('C4 owner wording is kept verbatim', () => {
  assert.equal(A.CONSENT_TITLE, 'EXNESS ACCOUNT VERIFICATION AUTHORIZATION');
  assert.equal(A.CONSENT_PARAGRAPHS[0], 'I authorize SHELRICKTECK-ANALYSIS to establish a secure, temporary Exness MT5 account verification session for up to 4 minute.');
  assert.equal(A.CONSENT_PARAGRAPHS[3], 'This verification consent does not authorize blanket trade execution. Each DEMO order requires its own explicit confirmation. REAL account transactions remain must be enabled same as demo.');
  assert.equal(A.CONSENT_CHECKBOX, 'I consent to the 4-minute Exness account verification session and understand its permissions.');
  assert.equal(A.CONSENT_SECONDS, 240);
});

test('A1 the audit log drops credential keys and masks account numbers and tokens', () => {
  const log = A.createAuditLog();
  log.add('EXNESS_VERIFY_START', { account: '12345678', password: 'hunter2', token: 'abc', server: 'Exness-MT5Real8', detail: 'pat_ABCDEFGH123 failed for CR1234567' });
  const row = log.rows()[0];
  assert.equal(row.password, undefined); assert.equal(row.token, undefined);
  assert.equal(row.account, '•••678');
  assert.doesNotMatch(JSON.stringify(row), /hunter2|12345678|ABCDEFGH|CR1234567/);
  assert.equal(row.server, 'Exness-MT5Real8');
});

test('X1 Exness shows CONNECT BROKER until verified, never CONNECTED', () => {
  const idle = A.exnessCard({});
  assert.equal(idle.status, 'CONNECT BROKER'); assert.equal(idle.verified, false);
  assert.equal(A.exnessCard({ error: 'bad password' }).status, 'NOT CONNECTED');
  assert.equal(A.exnessCard({ verifying: true }).status, 'VERIFYING…');
  assert.equal(A.exnessCard({ account: { environment: null } }).verified, false, 'an account without a broker-reported mode is not verified');
});

test('X2 Exness DEMO verified: account, mode, server, auth, permissions, balances from the bridge', () => {
  const card = A.exnessCard({ account: VERIFIED_DEMO, selectedMode: 'demo', instruments: 214, manualEnvironments: ['demo', 'real'] });
  assert.equal(card.status, 'CONNECTED · VERIFIED'); assert.equal(card.verified, true); assert.equal(card.environment, 'demo');
  const rows = Object.fromEntries(card.rows);
  assert.equal(rows['MT5 account'], '••••0001');
  assert.match(rows['Account mode'], /^DEMO \(broker-reported\)/);
  assert.equal(rows.Server, 'Exness-MT5Trial8');
  assert.equal(rows['Account trading'], 'ON'); assert.equal(rows['Terminal Algo Trading'], 'OFF');
  assert.equal(rows.Instruments, '214 visible in MT5');
  assert.equal(rows['Free margin'], '990.00 USD');
  assert.equal(rows['Manual orders in this app'], 'Each order needs its own confirmation');
});

test('X3 REAL is identified from the broker; a DEMO selection against a REAL account is a mismatch, not a switch', () => {
  const real = { ...VERIFIED_DEMO, environment: 'real', server: 'Exness-MT5Real8' };
  const ok = A.exnessCard({ account: real, selectedMode: 'real' });
  assert.equal(ok.environment, 'real'); assert.equal(ok.verified, true);
  const mismatch = A.exnessCard({ account: real, selectedMode: 'demo' });
  assert.equal(mismatch.status, 'MODE MISMATCH'); assert.equal(mismatch.verified, false);
  assert.equal(A.continueGate({ broker: 'exness', mode: 'demo', exness: mismatch }).ok, false);
});

test('X4 stale or missing permission evidence is NOT VERIFIED, never ON', () => {
  const stale = { ...VERIFIED_DEMO, diagnostics: { permissions: { ...VERIFIED_DEMO.diagnostics.permissions, freshness: 'STALE' } } };
  const rows = Object.fromEntries(A.exnessCard({ account: stale, selectedMode: 'demo' }).rows);
  assert.equal(rows['Account trading'], 'NOT VERIFIED');
  const none = Object.fromEntries(A.exnessCard({ account: { ...VERIFIED_DEMO, diagnostics: {} }, selectedMode: 'demo' }).rows);
  assert.equal(none['Expert / API trading'], 'NOT VERIFIED');
  assert.equal(none.Instruments, 'Read after Continue');
});

test('X5 Cloudflare: Exness is PC-LOCAL ONLY with the local address', () => {
  const card = A.exnessCard({ hosted: true, account: VERIFIED_DEMO });
  assert.equal(card.status, 'PC-LOCAL ONLY'); assert.equal(card.verified, false);
  assert.match(card.rows.map(r => r[1]).join(' '), /127\.0\.0\.1:8788\/app/);
});

test('V1 Deriv: CONNECT BROKER until authorized; mode from is_virtual; masked id', () => {
  assert.equal(A.derivCard({}).status, 'CONNECT BROKER');
  assert.equal(A.derivCard({ error: 'InvalidToken' }).status, 'NOT CONNECTED');
  const demo = A.derivCard({ broker: { type: 'deriv', mode: 'pat_browser', account: { loginid: 'VRTC1234567', is_virtual: 1, currency: 'USD', balance: 10000, scopes: ['read'] } }, selectedMode: 'demo' });
  assert.equal(demo.status, 'CONNECTED · VERIFIED'); assert.equal(demo.environment, 'demo');
  const rows = Object.fromEntries(demo.rows);
  assert.equal(rows.Account, '•••567');
  assert.equal(rows['Account read'], 'GRANTED'); assert.equal(rows['Token trade scope'], 'NOT GRANTED');
  assert.equal(rows['Financial transactions'], 'DISABLED IN THIS RELEASE');
  assert.equal(A.derivEnvironment({ loginid: 'CR123' }), 'real');
  assert.equal(A.derivEnvironment({}, 'demo'), 'demo');
  assert.equal(A.derivEnvironment({}), null);
});

test('V2 a Trade scope is reported as a scope, never as transactions enabled', () => {
  const card = A.derivCard({ broker: { type: 'deriv', account: { loginid: 'CR99999', is_virtual: 0, scopes: ['read', 'trade'] } }, selectedMode: 'real' });
  const rows = Object.fromEntries(card.rows);
  assert.equal(rows['Token trade scope'], 'GRANTED');
  assert.equal(rows['Financial transactions'], 'DISABLED IN THIS RELEASE');
  assert.doesNotMatch(JSON.stringify(card), /TRANSACTIONS ENABLED/);
});

test('V3 Deriv mode mismatch and unknown mode block Continue', () => {
  const real = A.derivCard({ broker: { type: 'deriv', account: { loginid: 'CR1', is_virtual: 0 } }, selectedMode: 'demo' });
  assert.equal(real.status, 'MODE MISMATCH');
  assert.equal(A.continueGate({ broker: 'deriv', mode: 'demo', deriv: real }).ok, false);
  const unknown = A.derivCard({ broker: { type: 'deriv', account: {} }, selectedMode: 'demo' });
  assert.equal(unknown.status, 'MODE UNVERIFIED');
});

test('S1 PC-local status rows before any check say NOT CHECKED / NEVER, not online', () => {
  const rows = A.statusRows({});
  assert.deepEqual(rows.map(r => r.label), ['LOCAL MT5 BRIDGE', 'CLOUD APPLICATION', 'MT5 TERMINAL', 'ACCOUNT AUTHENTICATION', 'LAST SYNCHRONIZATION']);
  assert.equal(rows[0].value, 'NOT CHECKED');
  assert.match(rows[2].value, /^NOT VERIFIED/);
  assert.equal(rows[3].value, 'NOT AUTHENTICATED');
  assert.equal(rows[4].value, 'NEVER IN THIS SESSION');
});

test('S2 bridge offline / terminal unknown; bridge online + verified account', () => {
  const down = A.statusRows({ bridge: { ok: false, state: 'unreachable' } });
  assert.equal(down[0].value, 'OFFLINE'); assert.equal(down[0].tone, 'err');
  assert.match(down[2].value, /bridge offline/);
  const t = 1_800_000_000_000;
  const up = A.statusRows({ bridge: { ok: true, transport: 'ws' }, account: VERIFIED_DEMO, lastSyncAt: t - 5000, now: t });
  assert.equal(up[0].value, 'ONLINE · WebSocket');
  assert.equal(up[2].value, 'CONNECTED to Exness-MT5Trial8');
  assert.equal(up[3].value, 'EXNESS DEMO · VERIFIED');
  assert.match(up[4].value, /\(5 s ago\)$/);
  assert.equal(A.statusRows({ bridge: { ok: false, state: 'protocol' } })[0].value, 'WRONG BRIDGE VERSION');
});

test('S3 Cloudflare never pretends to reach the PC', () => {
  const rows = A.statusRows({ hosted: true, account: VERIFIED_DEMO, bridge: { ok: true } });
  assert.match(rows[0].value, /^NOT REACHABLE FROM CLOUD/);
  assert.match(rows[0].value, /127\.0\.0\.1:8788\/app/);
  assert.equal(rows[2].value, 'NOT VISIBLE FROM CLOUD');
  assert.match(rows[1].value, /^ONLINE/);
});

test('G1 Continue needs broker, mode and a verified card in that mode', () => {
  const ex = A.exnessCard({ account: VERIFIED_DEMO, selectedMode: 'demo' });
  assert.equal(A.continueGate({ broker: '', mode: 'demo', exness: ex }).ok, false);
  assert.equal(A.continueGate({ broker: 'exness', mode: '', exness: ex }).ok, false);
  assert.equal(A.continueGate({ broker: 'exness', mode: 'demo', exness: A.exnessCard({}) }).ok, false);
  assert.equal(A.continueGate({ broker: 'exness', mode: 'demo', exness: ex }).ok, true);
  assert.equal(A.continueGate({ broker: 'deriv', mode: 'demo', exness: ex, deriv: A.derivCard({}) }).ok, false, 'brokers are independent');
});

test('G2 recovery instructions for the common failures', () => {
  assert.match(A.exnessRecovery({ code: 'BRIDGE_UNREACHABLE' }), /START_ALL_LOCAL/);
  assert.match(A.exnessRecovery({ message: 'Authorization failed: invalid account or password' }), /investor password is view-only/);
  assert.match(A.exnessRecovery({ code: 'SERVER_MISMATCH' }), /exact server name/);
  assert.match(A.exnessRecovery({ message: 'MT5 terminal not connected to the broker' }), /Open MetaTrader 5/);
  assert.match(A.exnessRecovery({ code: 'SESSION_EXPIRED' }), /Tick the authorization again/);
  assert.match(A.exnessRecovery({ code: 'SESSION_MODE_MISMATCH' }), /matching DEMO or REAL/);
});

/* ------------------------------------------------------------------ markup */
const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const doc = new JSDOM(html).window.document;
const auth = doc.getElementById('authScreen');

test('H1 the brand, title and welcome above one card; no forecast card or quote', () => {
  assert.ok(auth.querySelector('.auth-brand #authLogo'));
  assert.match(auth.querySelector('.auth-brand').textContent, /SHELRICKTECH INVESTMENT\s+TRADING ANALYSIS\s+TOOL/i);
  assert.match(html, /\.ab-title\{[^}]*text-transform:uppercase/, 'shown in capitals as the owner wrote it');
  assert.ok(auth.querySelector('.auth-brand #authWelcome'));
  assert.equal(doc.getElementById('authBestBody'), null);
  assert.equal(doc.getElementById('authMotivation'), null);
  assert.doesNotMatch(auth.textContent, /TODAY'S BEST MARKET|Motivation of the day/);
  assert.ok(auth.querySelector('.auth-form-side .auth-card'));
});

test('H2 broker cards: EXNESS and DERIV, neither hard-disabled, both start at CONNECT BROKER', () => {
  const ex = doc.getElementById('authTabMt5'), de = doc.getElementById('authTabDeriv');
  assert.equal(de.disabled, false); assert.equal(de.hasAttribute('aria-disabled'), false);
  assert.equal(doc.getElementById('authPaneDeriv').hasAttribute('inert'), false);
  assert.equal(doc.getElementById('authExnessState').textContent, 'CONNECT BROKER');
  assert.equal(doc.getElementById('authDerivState').textContent, 'CONNECT BROKER');
  assert.equal(ex.getAttribute('role'), 'tab'); assert.equal(de.getAttribute('role'), 'tab');
  assert.doesNotMatch(auth.textContent, /Deriv DISABLED|CONNECTED · VERIFIED|TRANSACTIONS ENABLED/);
});

test('H3 DEMO / REAL radio group, none preselected', () => {
  const modes = [...auth.querySelectorAll('[data-auth-mode]')];
  assert.deepEqual(modes.map(m => m.dataset.authMode), ['demo', 'real']);
  for (const m of modes) { assert.equal(m.getAttribute('role'), 'radio'); assert.equal(m.getAttribute('aria-checked'), 'false'); }
  assert.equal(doc.getElementById('exnessAccountMode').value, '');
});

test('H4 consent block uses the owner text verbatim with a 4:00 timer and revoke', () => {
  const body = doc.getElementById('authConsentBody').textContent.replace(/\s+/g, ' ').trim();
  assert.equal(doc.getElementById('authConsentTitle').textContent, A.CONSENT_TITLE);
  assert.equal(body, A.CONSENT_PARAGRAPHS.join(' '));
  assert.equal(doc.getElementById('exnessSessionConsent').parentElement.textContent.trim(), A.CONSENT_CHECKBOX);
  assert.equal(doc.getElementById('exnessSessionConsent').checked, false);
  assert.equal(doc.getElementById('authConsentTimer').textContent, '4:00');
  assert.equal(doc.getElementById('authConsentRevoke').disabled, true);
});

test('H5 credentials: labels, password toggles, nothing prefilled; Continue starts disabled', () => {
  for (const id of ['exnessLogin', 'exnessServer', 'exnessPass', 'derivAppId', 'derivPat']) {
    const el = doc.getElementById(id);
    assert.ok(el.closest('label'), id + ' has a label'); assert.equal(el.value, '');
  }
  assert.ok(doc.querySelector('[data-mt5-password-toggle="exnessPass"]'));
  assert.ok(doc.querySelector('[data-mt5-password-toggle="derivPat"]'));
  assert.equal(doc.getElementById('exnessPass').type, 'password');
  assert.equal(doc.getElementById('authContinueBtn').disabled, true);
  assert.ok(doc.getElementById('guestBtn'));
  const labels = [...doc.querySelectorAll('#authStatusPanel')]; assert.equal(labels.length, 1, 'one compact status panel');
});

test('H5b the sign-in card stays short: technical items wait in closed sections', () => {
  for (const id of ['mt5AuthBridgeToken', 'mt5IdentityInspector', 'authStatusPanel', 'authAuditLog', 'mt5AuthDiagnostics', 'mt5AuthDisconnect', 'mt5ForgetAuth', 'authConsentBody', 'derivKindNote', 'rememberNote']) {
    const box = doc.getElementById(id).closest('details'); assert.ok(box && !box.open, id);
  }
  for (const id of ['exnessLogin', 'exnessServer', 'exnessPass', 'exnessSessionConsent', 'exnessLoginBtn', 'guestBtn', 'authErr', 'authBridgeHint']) assert.equal(doc.getElementById(id).closest('details'), null, id);
  assert.equal(auth.querySelectorAll('.ab-points, .ab-lede').length, 0);
});

test('H6 the auth palette is the owner palette', () => {
  for (const c of ['#0a0e16', '#10151f', '#141a26', '#1a2130', '#e0b45c', '#2ecc8f', '#f0616d']) assert.ok(html.includes(c), c);
});

test('G3 bridge login codes map to specific recovery steps', () => {
  assert.match(A.exnessRecovery({ code: 'NETWORK_DISCONNECTED' }), /no connection to the Exness server/);
  assert.match(A.exnessRecovery({ code: 'IDENTITY_BOUND' }), /bound to another Exness account/);
  assert.match(A.exnessRecovery({ code: 'TERMINAL_UNAVAILABLE' }), /Open MetaTrader 5/);
  assert.match(A.exnessRecovery({ code: 'BROKER_MISMATCH' }), /not an Exness terminal/);
  assert.match(A.exnessRecovery({ code: 'BRIDGE_TOKEN_REJECTED' }), /START_ALL_LOCAL/);
  for (const code of ['AUTH_TIMEOUT', 'LOGIN_OUTCOME_UNVERIFIED']) assert.match(A.exnessRecovery({ code }), /wait for its result/, 'an unknown outcome is never answered with "try the password again"');
});
