/**
 * Login / broker-connection model (18 Dec redesign).
 *
 * This module only decides what the sign-in screen may say. It has no network access and
 * no order path. Each broker (EXNESS, DERIV) has its own state; nothing is shown as
 * CONNECTED, VERIFIED or ENABLED unless the broker (or the local MT5 bridge) reported it in
 * this page session. Missing evidence is shown as UNAVAILABLE / NOT VERIFIED, never assumed.
 *
 *   - Consent window: the owner's EXNESS ACCOUNT VERIFICATION AUTHORIZATION lasts 4 minutes.
 *     It covers the verification step only. After a successful verification the normal
 *     bridge session applies (bridge/accountsession.py): on the PC-local app it lasts until logout,
 *     disconnect or PC shutdown (owner, 18 Dec); elsewhere 15 minutes. Ticking the box again
 *     starts a fresh window; it expires on its own, on revoke, and on disconnect.
 *   - Audit log: session-only, in memory, no credentials. Values that look like account
 *     numbers are masked before they are stored.
 *   - Cloudflare: the hosted page can never reach the PC bridge, so its LOCAL MT5 BRIDGE
 *     and MT5 TERMINAL rows say so instead of pretending.
 *   - Deriv financial transactions: disabled in this release (owner decision, 18 Dec). The
 *     presence of a Trade scope on a token is reported as a scope, not as an enabled feature.
 */
import { BROKER_SCOPE } from '../server/lib/brokerscope.js';
import { safeText, redact } from '../server/lib/bridgediagnostics.js';

export const CONSENT_SECONDS = 240;
export const CONSENT_TITLE = 'EXNESS ACCOUNT VERIFICATION AUTHORIZATION';
/* Owner-supplied wording (18 Dec), kept verbatim. */
export const CONSENT_PARAGRAPHS = Object.freeze([
  'I authorize SHELRICKTECK-ANALYSIS to establish a secure, temporary Exness MT5 account verification session for up to 4 minute.',
  'During this session, the application may verify my authenticated account, account mode, broker connectivity, trading permissions, available margin and supported instruments.',
  'This authorization expires automatically after 4 minute or immediately upon disconnection.',
  'This verification consent does not authorize blanket trade execution. Each DEMO order requires its own explicit confirmation. REAL account transactions remain must be enabled same as demo.',
]);
export const CONSENT_CHECKBOX = 'I consent to the 4-minute Exness account verification session and understand its permissions.';

export const BROKERS = Object.freeze(['exness', 'deriv']);
export const MODES = Object.freeze(['demo', 'real']);

/** m:ss for a non-negative number of milliseconds (rounded up, so 4:00 shows at the start). */
export function formatCountdown(ms) {
  const s = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

/** Mask anything that looks like an account number or token; drop credential-like keys. */
const SECRET_KEY = /pass|token|secret|pat\b|^pat$|credential|authorization|session(?:[_-]?(?:id|key|ref))?$|^_?sid$|broker[_-]?auth|^headers?$/i;
export function maskIdentifier(value) {
  const s = String(value ?? '');
  if (!s) return '';
  const tail = s.replace(/[^A-Za-z0-9]/g, '').slice(-3);
  return '•••' + tail;
}
function sanitise(value) {
  if (value == null) return '';
  if(typeof value==='object')return JSON.stringify(redact(value,[],{omitSecrets:true})).slice(0,200);
  return safeText(value).replace(/\b(?:CR|VRTC|MF|MLT|VRW|ROT)?\d{5,}\b/g, m => maskIdentifier(m)).slice(0,200);
}

/** Session-only audit log for the connection screen. */
export function createAuditLog({ now = () => Date.now(), max = 100 } = {}) {
  let rows = [];
  return {
    add(event, fields = {}) {
      const clean = {};
      for (const [key, value] of Object.entries(fields || {})) {
        if (SECRET_KEY.test(key)) continue; // credentials never enter the log
        const identifier=/^(?:account(?:[_-]?(?:id|number|no|login))?|login(?:[_-]?(?:id|number))?|mt5[_-]?account|accountid|loginid)$/i.test(key);
        clean[key] = identifier && typeof value==='string' && /^\d{5,20}$/.test(value) ? maskIdentifier(value) : sanitise(value);
      }
      const row = Object.freeze({ at: now(), event: sanitise(event), ...clean });
      rows = [row, ...rows].slice(0, max);
      return row;
    },
    rows: () => rows.slice(),
    clear() { rows = []; },
  };
}

/**
 * The 4-minute verification authorization. States: NONE → ACTIVE → (USED | EXPIRED | REVOKED).
 * USED means a verification succeeded inside the window; the bridge session then applies.
 */
export function createConsentWindow({ now = () => Date.now(), seconds = CONSENT_SECONDS, audit = null } = {}) {
  let state = 'NONE', givenAt = null, expiresAt = null, endedAt = null, reason = '';
  const log = (event, extra) => audit?.add(event, extra);
  const api = {
    give(context = {}) {
      state = 'ACTIVE'; givenAt = now(); expiresAt = givenAt + seconds * 1000; endedAt = null; reason = '';
      log('CONSENT_GIVEN', { window: formatCountdown(seconds * 1000), broker: 'EXNESS', mode: String(context.mode || '').toUpperCase() || 'NOT SELECTED' });
      return api.snapshot();
    },
    /** Called on every tick; flips ACTIVE → EXPIRED once the window has passed. */
    tick() {
      if (state === 'ACTIVE' && now() >= expiresAt) {
        state = 'EXPIRED'; endedAt = now(); reason = 'The 4-minute verification window ended before verification completed.';
        log('CONSENT_EXPIRED', { detail: 'auto-expired after 4:00' });
      }
      return api.snapshot();
    },
    revoke(why = 'Revoked by the user.') {
      if (state === 'ACTIVE' || state === 'USED') {
        const was = state;
        state = 'REVOKED'; endedAt = now(); reason = String(why);
        log('CONSENT_REVOKED', { detail: why, previous: was });
      }
      return api.snapshot();
    },
    /** Verification finished successfully while the window was open. */
    markUsed() {
      if (api.tick().state !== 'ACTIVE') return false;
      state = 'USED'; endedAt = now(); reason = 'Verification completed inside the window; the bridge session now applies.';
      log('CONSENT_USED', { detail: 'verification completed with ' + formatCountdown(expiresAt - endedAt) + ' left' });
      return true;
    },
    /** True only while a fresh, unexpired authorization exists. */
    valid() { return api.tick().state === 'ACTIVE'; },
    reset() { state = 'NONE'; givenAt = expiresAt = endedAt = null; reason = ''; return api.snapshot(); },
    snapshot() {
      const remainingMs = state === 'ACTIVE' ? Math.max(0, expiresAt - now()) : 0;
      return Object.freeze({ state, givenAt, expiresAt, endedAt, reason, remainingMs, countdown: formatCountdown(state === 'ACTIVE' ? remainingMs : state === 'NONE' ? seconds * 1000 : 0) });
    },
  };
  return api;
}

/* ------------------------------------------------------------------ Exness */
const PERMISSION_LABEL = { PASSED: 'ON', FAILED: 'OFF', UNKNOWN: 'NOT VERIFIED' };
/** Broker-reported trading flags from the bridge permission report (mt5-permissions-v1). */
export function exnessPermissionRows(report) {
  const checks = Array.isArray(report?.checks) ? report.checks : [];
  const find = name => checks.find(c => c && c.name === name);
  const fresh = report?.freshness === 'CURRENT';
  const row = (label, name) => {
    const c = find(name);
    return [label, fresh && c ? (PERMISSION_LABEL[c.status] || 'NOT VERIFIED') : 'NOT VERIFIED'];
  };
  return [
    row('Account trading', 'account_trade_allowed'),
    row('Expert / API trading', 'account_trade_expert'),
    row('Terminal Algo Trading', 'terminal_trade_allowed'),
  ];
}

function money(value, currency) {
  const n = Number(value);
  if (value == null || value === '' || !Number.isFinite(n)) return 'UNAVAILABLE';
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (currency ? ' ' + currency : '');
}

/**
 * Exness card. `account` is the verified bridge reply (connectMt5 result) or null.
 * `selectedMode` is the operator's DEMO/REAL choice; a mismatch is never hidden.
 */
export function exnessCard({ account = null, verifying = false, error = '', hosted = false, selectedMode = '', instruments = null, manualEnvironments = [] } = {}) {
  if (hosted) {
    return { broker: 'EXNESS', status: 'PC-LOCAL ONLY', tone: 'warn', verified: false,
      rows: [['Status', 'Not reachable from Cloudflare'], ['How to connect', 'Open http://127.0.0.1:8788/app on your Windows PC']] };
  }
  if (verifying) return { broker: 'EXNESS', status: 'VERIFYING…', tone: 'busy', verified: false, rows: [['Status', 'Checking bridge, terminal and account…']] };
  const env = account && ['demo', 'real'].includes(account.environment) ? account.environment : null;
  if (!account || !env) {
    return { broker: 'EXNESS', status: error ? 'NOT CONNECTED' : 'CONNECT BROKER', tone: error ? 'err' : 'idle', verified: false,
      rows: [['Status', error ? 'Verification failed — see the message below' : 'Not connected in this session'], ['Account mode', selectedMode ? selectedMode.toUpperCase() + ' selected · not verified' : 'Not selected']] };
  }
  const mismatch = selectedMode && selectedMode !== env;
  const perms = exnessPermissionRows(account.diagnostics?.permissions);
  const local = Array.isArray(manualEnvironments) && manualEnvironments.includes(env);
  return {
    broker: 'EXNESS',
    status: mismatch ? 'MODE MISMATCH' : 'CONNECTED · VERIFIED',
    tone: mismatch ? 'err' : 'ok',
    verified: !mismatch,
    environment: env,
    rows: [
      ['MT5 account', typeof account.account === 'string' && account.account ? account.account : maskIdentifier(account.login)],
      ['Account mode', env.toUpperCase() + ' (broker-reported)' + (mismatch ? ' — you selected ' + selectedMode.toUpperCase() : '')],
      ['Server', account.server ? String(account.server) : 'UNVERIFIED'],
      ['Authentication', 'Verified by the local MT5 bridge'],
      ...perms,
      ['Manual orders in this app', local ? 'Each order needs its own confirmation' : 'Not available for ' + env.toUpperCase()],
      ['Instruments', Number.isFinite(instruments) ? instruments + ' visible in MT5' : 'Read after Continue'],
      ['Balance', money(account.balance, account.currency)],
      ['Equity', money(account.equity, account.currency)],
      ['Free margin', money(account.margin_free ?? account.free_margin, account.currency)],
    ],
  };
}

/* ------------------------------------------------------------------- Deriv */
/** Deriv account mode from the broker: virtual → DEMO, otherwise REAL; null when unknown. */
export function derivEnvironment(info, fallback = null) {
  if (info && (info.is_virtual === 1 || info.is_virtual === true)) return 'demo';
  if (info && (info.is_virtual === 0 || info.is_virtual === false)) return 'real';
  if (info && typeof info.loginid === 'string') return /^VR/i.test(info.loginid) ? 'demo' : 'real';
  return ['demo', 'real'].includes(fallback) ? fallback : null;
}

/** Scope-based permission rows. Financial transactions stay DISABLED in this release. */
export function derivPermissionRows(scopes) {
  const list = Array.isArray(scopes) ? scopes.map(s => String(s).toLowerCase()) : null;
  const has = s => (list ? (list.includes(s) ? 'GRANTED' : 'NOT GRANTED') : 'NOT REPORTED');
  return [
    ['Account read', has('read')],
    ['Market data', 'Public Deriv feed'],
    ['Token trade scope', has('trade')],
    ['Financial transactions', BROKER_SCOPE.financialTransactions ? 'NOT VERIFIED' : 'DISABLED IN THIS RELEASE'],
  ];
}

export function derivCard({ broker = null, verifying = false, error = '', selectedMode = '', enabled = BROKER_SCOPE.derivConnectivity } = {}) {
  if (!enabled) return { broker: 'DERIV', status: 'NOT IN THIS RELEASE', tone: 'idle', verified: false, rows: [['Status', 'Deriv connectivity is not part of this build']] };
  if (verifying) return { broker: 'DERIV', status: 'VERIFYING…', tone: 'busy', verified: false, rows: [['Status', 'Authorizing with Deriv…']] };
  if (!broker || broker.type !== 'deriv') {
    return { broker: 'DERIV', status: error ? 'NOT CONNECTED' : 'CONNECT BROKER', tone: error ? 'err' : 'idle', verified: false,
      rows: [['Status', error ? 'Authorization failed — see the message below' : 'Not connected in this session'], ['Account mode', selectedMode ? selectedMode.toUpperCase() + ' selected · not verified' : 'Not selected']] };
  }
  const info = broker.account || {};
  const env = derivEnvironment(info, broker.environment);
  const mismatch = !!(selectedMode && env && selectedMode !== env);
  const id = info.loginid || info.account_id || broker.accountId || '';
  return {
    broker: 'DERIV',
    status: !env ? 'MODE UNVERIFIED' : mismatch ? 'MODE MISMATCH' : 'CONNECTED · VERIFIED',
    tone: !env || mismatch ? 'err' : 'ok',
    verified: !!env && !mismatch,
    environment: env,
    rows: [
      ['Account', id ? maskIdentifier(id) : 'UNAVAILABLE'],
      ['Account mode', env ? env.toUpperCase() + ' (broker-reported)' + (mismatch ? ' — you selected ' + selectedMode.toUpperCase() : '') : 'NOT REPORTED'],
      ['Authentication', broker.mode === 'cloud_readonly' ? 'Authorized by Deriv in this tab (read-only)' : broker.mode === 'pat_server' ? 'Authorized by Deriv (server session)' : 'Authorized by Deriv'],
      ['Instruments', 'Deriv synthetic + forex feed'],
      ...derivPermissionRows(info.scopes),
      ['Balance', money(info.balance, info.currency)],
    ],
  };
}

/* ------------------------------------------------------------ status panel */
function ageText(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? s + ' s ago' : s < 3600 ? Math.round(s / 60) + ' min ago' : Math.round(s / 3600) + ' h ago';
}
/**
 * The five rows of the compact status panel. Every value is evidence-based:
 *   bridge  — last healthBridge() result {ok, transport, state} or null (not probed).
 *   account — verified Exness account (or null); terminal state comes only from it.
 */
export function statusRows({ hosted = false, bridge = null, account = null, deriv = null, lastSyncAt = null, now = Date.now(), online = true } = {}) {
  const r = (key, label, value, tone) => ({ key, label, value, tone });
  const rows = [];
  if (hosted) rows.push(r('bridge', 'LOCAL MT5 BRIDGE', 'NOT REACHABLE FROM CLOUD — open 127.0.0.1:8788/app on your PC', 'warn'));
  else if (!bridge) rows.push(r('bridge', 'LOCAL MT5 BRIDGE', 'NOT CHECKED', 'idle'));
  else if (bridge.ok) rows.push(r('bridge', 'LOCAL MT5 BRIDGE', 'ONLINE · ' + (bridge.transport === 'http' ? 'HTTP (WebSocket unverified)' : 'WebSocket'), 'ok'));
  else rows.push(r('bridge', 'LOCAL MT5 BRIDGE', bridge.state === 'protocol' ? 'WRONG BRIDGE VERSION' : 'OFFLINE', 'err'));
  rows.push(hosted
    ? r('cloud', 'CLOUD APPLICATION', online ? 'ONLINE · analysis + Deriv read-only' : 'OFFLINE', online ? 'ok' : 'err')
    : r('cloud', 'CLOUD APPLICATION', 'NOT USED — this is the PC-local app', 'idle'));
  const env = account && ['demo', 'real'].includes(account.environment) ? account.environment : null;
  if (hosted) rows.push(r('terminal', 'MT5 TERMINAL', 'NOT VISIBLE FROM CLOUD', 'warn'));
  else if (env) rows.push(r('terminal', 'MT5 TERMINAL', 'CONNECTED to ' + (account.server || 'server UNVERIFIED'), 'ok'));
  else if (bridge && !bridge.ok) rows.push(r('terminal', 'MT5 TERMINAL', 'UNKNOWN — bridge offline', 'err'));
  else rows.push(r('terminal', 'MT5 TERMINAL', 'NOT VERIFIED — verifies with the account', 'idle'));
  if (env) rows.push(r('auth', 'ACCOUNT AUTHENTICATION', 'EXNESS ' + env.toUpperCase() + ' · VERIFIED', 'ok'));
  else if (deriv && deriv.verified) rows.push(r('auth', 'ACCOUNT AUTHENTICATION', 'DERIV ' + String(deriv.environment || '').toUpperCase() + ' · VERIFIED', 'ok'));
  else rows.push(r('auth', 'ACCOUNT AUTHENTICATION', 'NOT AUTHENTICATED', 'idle'));
  rows.push(r('sync', 'LAST SYNCHRONIZATION', Number.isFinite(lastSyncAt) && lastSyncAt > 0 ? new Date(lastSyncAt).toLocaleTimeString() + ' (' + ageText(now - lastSyncAt) + ')' : 'NEVER IN THIS SESSION', Number.isFinite(lastSyncAt) && lastSyncAt > 0 ? 'ok' : 'idle'));
  return rows;
}

/** Continue is allowed only after the selected broker verified in the selected mode. */
export function continueGate({ broker, mode, exness = null, deriv = null }) {
  if (!BROKERS.includes(broker)) return { ok: false, reason: 'Choose a broker.' };
  if (!MODES.includes(mode)) return { ok: false, reason: 'Choose DEMO or REAL.' };
  const card = broker === 'exness' ? exness : deriv;
  if (!card || !card.verified) return { ok: false, reason: card?.status === 'MODE MISMATCH' ? 'The broker reports a different account mode than you selected. Nothing switches silently: select the matching mode and verify again.' : 'Verify the ' + broker.toUpperCase() + ' account first.' };
  if (card.environment !== mode) return { ok: false, reason: 'Selected ' + mode.toUpperCase() + ' but the verified account is ' + String(card.environment).toUpperCase() + '.' };
  return { ok: true, reason: '' };
}

/** Plain recovery steps for the common Exness failures (codes from the bridge / bridge.js). */
export function exnessRecovery(error) {
  const code = typeof error?.code==='string'&&/^[A-Za-z][A-Za-z0-9_]{1,63}$/.test(error.code)?error.code:'';
  const text = safeText(error?.message || (typeof error==='string'?error:''));
  const BY_CODE = {
    AUTHORIZATION_FAILED: 'Check the account number and the MT5 trading password (the investor password is view-only), then verify again.',
    INVALID_LOGIN: 'The account number contains digits only; copy it from the Exness Personal Area.',
    PASSWORD_REQUIRED: 'Enter the MT5 trading password; it is not stored and must be typed each time.',
    SERVER_REQUIRED: 'Enter the exact server name from the Exness Personal Area.',
    NETWORK_DISCONNECTED: 'MetaTrader 5 has no connection to the Exness server. Check the PC internet connection and the connection icon in MT5, then verify again.',
    TERMINAL_UNAVAILABLE: 'Open MetaTrader 5 on the PC, make sure it is logged in and shows a connection in the bottom-right corner, then verify again.',
    IDENTITY_BOUND: 'The bridge that answered is bound to another Exness account or server. The error shows which one differed (account or server) and which bridge process answered; use Inspect bound identity to compare. Nothing is restarted or rebound automatically.',
    SERVER_INVALID_CHARACTERS: 'The server name contains hidden or look-alike characters (usually from copy-paste). Delete it and type it by hand exactly as MetaTrader 5 shows it.',
    ACCOUNT_MISMATCH: 'The terminal reports a different account than you entered. Log MT5 into this account, or enter the account MT5 shows.',
    BROKER_MISMATCH: 'The terminal is not an Exness terminal or account. Select the Exness MetaTrader 5 terminal.',
    BRIDGE_TOKEN_REJECTED: 'Close the bridge window, run START_ALL_LOCAL.bat again, then reload this page. The token fills itself in.',
    AUTH_TIMEOUT: 'The login may still have reached MetaTrader 5. Look at MT5 and wait for its result before you verify again.',
    LOGIN_OUTCOME_UNVERIFIED: 'The login may still have reached MetaTrader 5. Look at MT5 and wait for its result before you verify again.',
    AUTH_BUSY: 'Another verification is in progress. Wait a few seconds and try again.',
  };
  if (BY_CODE[code]) return BY_CODE[code];
  if (/BRIDGE_UNREACHABLE|BRIDGE_TRANSPORT_UNAVAILABLE|not reachable|ECONNREFUSED|Bridge not/i.test(code + ' ' + text)) return 'Start the local bridge: run START_ALL_LOCAL (or bridge\\SETUP_AND_RUN.bat) on the Windows PC, keep its window open, then verify again.';
  if (/PROTOCOL|bundle|version/i.test(code)) return 'The bridge is a different version than this page. Close the bridge window and start it again from the same package.';
  if (/SERVER|server/i.test(code) || /server/i.test(text) && /mismatch|wrong|not match|unknown/i.test(text)) return 'Copy the exact server name from the Exness Personal Area (for example Exness-MT5Trial or Exness-MT5Real8) and verify again.';
  if (/TERMINAL|terminal/i.test(code + ' ' + text)) return 'Open MetaTrader 5 on the PC, make sure it is logged in and shows a connection in the bottom-right corner, then verify again.';
  if (/MODE/i.test(code)) return 'The account mode the broker reports differs from your selection. Choose the matching DEMO or REAL and verify again.';
  if (/EXPIRED|SESSION/i.test(code)) return 'The session ended. Tick the authorization again and verify.';
  if (/invalid|password|credential|authorization failed|auth/i.test(code + ' ' + text)) return 'Check the account number and the MT5 trading password (the investor password is view-only), then verify again.';
  return 'Check that MetaTrader 5 and the local bridge are running on this PC, then verify again.';
}
