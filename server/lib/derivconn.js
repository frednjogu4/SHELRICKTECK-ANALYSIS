import {BROKER_SCOPE} from './brokerscope.js';
/* ================================================================
 * AURUM — persistent Deriv connection manager (server-side only).
 *
 * Security model (per spec):
 *   - APP_ID + DERIV_API_TOKEN + ENVIRONMENT come from ENV only.
 *   - The browser NEVER sees the token: this manager owns the socket,
 *     injects {authorize} first, and never exposes the token in
 *     health, logs (redacted) or relayed messages.
 *   - Fail-fast: missing config => state 'not_configured' with the
 *     exact missing variable names (the platform itself keeps
 *     running keyless for public data/analysis).
 *
 * Reliability:
 *   - ping every 30s, exponential backoff 1s→30s + jitter,
 *   - re-authorize + re-subscribe after every reconnect,
 *   - request_id registry matches every response to its request.
 * ================================================================ */

import WebSocket from 'ws';
import { EventEmitter } from 'events';
import { log } from './log.js';
import { RELEASE_POLICY } from './releasepolicy.js';

export const DEFAULT_SPEC_WS = (appId) => `wss://ws.derivws.com/websockets/v3?app_id=${appId}`;
/* Public-data endpoint only. Never use it as an authenticated fallback. */
export const FALLBACK_WS = 'wss://api.derivws.com/trading/v1/options/ws/public';
export const PING_INTERVAL_MS = 30000;
export const REQUEST_TIMEOUT_MS = 12000;
export const BACKOFF_BASE_MS = 1000;
export const BACKOFF_MAX_MS = 30000;

/** Account authorization may only reach the documented classic account API.
 * Public options endpoints, arbitrary proxies, userinfo and cross-app IDs fail closed.
 */
export function trustedDerivAccountEndpoint(raw, appId) {
  try {
    const u = new URL(raw);
    return u.protocol === 'wss:' && ['ws.derivws.com','ws.binaryws.com'].includes(u.hostname)
      && !u.username && !u.password && !u.port && !u.hash && u.pathname === '/websockets/v3'
      && [...u.searchParams.keys()].length === 1 && u.searchParams.get('app_id') === appId;
  } catch { return false; }
}

export function connConfigFromEnv(env = process.env) {
  const appId = String(env.DERIV_APP_ID || '').trim();
  const token = String(env.DERIV_API_TOKEN || '').trim();
  const environment = String(env.ENVIRONMENT || 'demo').toLowerCase() === 'real' ? 'real' : 'demo';
  const primaryUrl = String(env.DERIV_WS_URL || '').trim() || (appId ? DEFAULT_SPEC_WS(appId) : '');
  const missing = [];
  if (!appId) missing.push('DERIV_APP_ID');
  if (!token) missing.push('DERIV_API_TOKEN');
  return {
    appId, token, environment, primaryUrl,
    endpointTrusted: trustedDerivAccountEndpoint(primaryUrl, appId),
    fallbackUrl: FALLBACK_WS,
    tradingEnabled: false, // Transport authentication is never execution authority.
    limits: {
      maxStakeUsd: Number(env.DERIV_MAX_STAKE_USD || 50),
      maxOpenTrades: Number(env.DERIV_MAX_OPEN_TRADES || 5),
      dailyLossLimitUsd: Number(env.DERIV_DAILY_LOSS_LIMIT_USD || 25)
    },
    missing,
    configured: missing.length === 0,
    /* Credentials absent => account features are impossible, but public
       market data (ticks/candles) needs no account: public-only mode. */
    publicOnly: missing.length > 0
  };
}

export function createDerivConn(env = process.env, opts = {}) {
  const cfg = connConfigFromEnv(env);
  /* Public-only mode: started without account credentials (opt-in via
     opts.allowUnconfigured) the manager still connects — to the public
     endpoint — and serves read-only market data. Account features stay
     locked: no authorize is attempted and account reads stay refused. */
  const publicMode = !cfg.configured && !!opts.allowUnconfigured;
  const WS = opts.WebSocketImpl || WebSocket;
  const pingMs = opts.pingIntervalMs ?? PING_INTERVAL_MS;
  const reqTimeoutMs = opts.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
  const backoffBase = opts.backoffBaseMs ?? BACKOFF_BASE_MS;

  const ee = new EventEmitter();
  let ws = null;
  let state = !cfg.configured ? (publicMode ? 'public_only' : 'not_configured') : cfg.endpointTrusted ? 'idle' : 'invalid_configuration';
  let authorized = false;
  let verifiedDemo = false;
  let verifiedMode = false;
  let attempt = 0;
  const usingFallback = false; // Public fallback cannot accept legacy authorization.
  let started = false;
  let stopped = false;
  let pingTimer = null;
  let reconnectTimer = null;
  let reqSeq = 1;
  let lastMessageAt = null;
  let reconnects = 0;
  let authError = null;
  const pending = new Map();          // req_id -> {resolve,reject,timer,kind}
  const subscriptions = new Set();    // payloads to re-send after reconnect
  const streamIds = new Map();        // stream_id -> owning socket tag

  const snapshot = () => ({
    state, authorized, environment: cfg.environment,
    endpoint: endpointLabel(),
    endpointIsFallback: usingFallback,
    endpointTrusted: cfg.endpointTrusted,
    appId: cfg.appId ? String(cfg.appId).slice(0, 4) + '…' : null,
    tokenSet: Boolean(cfg.token),          // presence only — never the value
    tradingEnabled: false,
    executionAvailable: false,
    executionCode: RELEASE_POLICY.code,
    identityModeVerified: authorized && verifiedMode,
    limits: cfg.limits,
    missing: cfg.missing,
    publicOnly: publicMode,
    reconnects, attempt, lastMessageAt,
    authError
  });

  function endpointLabel() {
    // Never expose custom endpoint userinfo, path or query (may hold credentials).
    if (publicMode) return 'deriv-public';
    return cfg.primaryUrl === DEFAULT_SPEC_WS(cfg.appId) ? 'deriv-classic' : 'custom-configured';
  }

  function setState(next, extra) {
    state = next;
    log.info('deriv.conn', Object.assign({ state: next }, extra || {}));
    ee.emit('status', snapshot());
  }

  function clearTimers() {
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  }

  function failPending(reason) {
    for (const [, p] of pending) {
      clearTimeout(p.timer);
      p.reject(Object.assign(new Error(reason), { deriv: true }));
    }
    pending.clear();
  }

  function scheduleReconnect(reason) {
    if (stopped || !started) return;
    clearTimers();
    failPending('Deriv connection interrupted');
    streamIds.clear();
    if (ws) { try { ws.removeAllListeners(); ws.close(); } catch { /* noop */ } ws = null; }
    authorized = false; verifiedDemo = false; verifiedMode = false;
    attempt += 1;
    const delay = Math.min(BACKOFF_MAX_MS, backoffBase * 2 ** (attempt - 1));
    const jitter = Math.floor(Math.random() * Math.min(1500, delay * 0.3)); // ≤30% jitter
    log.warn('deriv.conn', { event: 'reconnect', attempt, delayMs: delay + jitter, reason });
    setState('reconnecting', { delayMs: delay + jitter, reason });
    reconnectTimer = setTimeout(connect, delay + jitter);
  }

  // Same read-only protocol surface as the browser relay, enforced again at
  // the transport so internal/direct callers cannot bypass release policy.
  const readKeys = new Set(['ping','ticks','ticks_history','active_symbols','trading_times','contracts_for',
    'proposal','proposal_open_contract','portfolio','statement','profit_table','balance','transaction',
    'forget','forget_all','website_status','time','req_id','passthrough','subscribe','symbol','start','end',
    'style','count','granularity','adjust_start_time','product_type','landing_company','date_from','date_to',
    'limit','offset','description','contract_id','amount','basis','contract_type','currency','duration',
    'duration_unit','barrier','barrier2','date_start','date_expiry']);
  const readOnly = obj => obj && typeof obj === 'object' && !Array.isArray(obj)
    && Object.keys(obj).length > 0 && Object.keys(obj).every(key=>readKeys.has(key));

  /* Keyless public reads (mirrors server/lib/publicdatascope.js): the public
     endpoint serves these with no account. Anything account-shaped
     (authorize/proposal/balance/…) never qualifies, public mode or not. */
  const PUBLIC_ACTIONS = new Set(['ping','ticks','ticks_history','active_symbols','forget','forget_all']);
  const ACCOUNT_ACTIONS = new Set(['authorize','proposal','proposal_open_contract','portfolio','statement','profit_table','balance','transaction','buy','sell']);
  function publicReadOnly(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
    const keys = Object.keys(obj).filter((k) => k !== 'req_id');
    return keys.length > 0 && keys.some((k) => PUBLIC_ACTIONS.has(k)) && !keys.some((k) => ACCOUNT_ACTIONS.has(k));
  }

  function send(obj, internalAuth = false) {
    if (typeof obj === 'string') { try { obj = JSON.parse(obj); } catch { return false; } }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
    if (internalAuth) {
      if (obj.authorize !== cfg.token || pending.get(obj.req_id)?.kind !== 'authorize') return false;
    } else if (!readOnly(obj) || (!authorized && !(obj.ping === 1 && Object.keys(obj).every(k=>k==='ping'||k==='req_id')) && !(publicMode && publicReadOnly(obj)))) return false;
    if (!ws || ws.readyState !== WS.OPEN) return false;
    try { ws.send(JSON.stringify(obj)); return true; }
    catch { return false; }
  }

  function handleMessage(raw) {
    lastMessageAt = Date.now();
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return;
    /* Only an outstanding INTERNAL authorize request may establish identity.
       Authentication frames never reach subscribers (echo_req includes token). */
    const rid = msg.req_id;
    const p = pending.get(rid);
    if (p) {
      pending.delete(rid);
      clearTimeout(p.timer);
      if (p.kind === 'authorize') {
        const a = msg.authorize;
        const virtual = a?.is_virtual;
        const knownMode = virtual === 1 || virtual === true || virtual === 0 || virtual === false;
        const modeMatches = !knownMode || ((virtual === 1 || virtual === true) === (cfg.environment === 'demo'));
        const valid = !msg.error && msg.msg_type === 'authorize' && a
          && typeof a.loginid === 'string' && a.loginid.trim()
          && typeof a.currency === 'string' && /^[A-Z0-9]{2,12}$/.test(a.currency) && modeMatches;
        if (!valid) {
          authorized = false; verifiedDemo = false; verifiedMode = false;
          authError = 'Deriv authorization rejected or identity response invalid';
          p.reject(Object.assign(new Error(authError), {deriv:true, code:'authorization_failed'}));
          return;
        }
        authorized = true;
        verifiedDemo = virtual === 1 || virtual === true;
        verifiedMode = knownMode;
        authError = null; attempt = 0;
        setState('authorized', { accountPresent: true });
        p.resolve({msg_type:'authorize', authenticated:true});
        for (const payload of subscriptions) send({...payload, req_id:reqSeq++});
        return;
      }
      if (msg.error || msg.msg_type === 'authorize') {
        p.reject(Object.assign(new Error('Deriv request rejected or unexpected response'), {deriv:true, code:'request_failed'}));
      } else p.resolve(msg);
    }
    if (msg.msg_type === 'authorize' || msg.authorize !== undefined || msg.echo_req?.authorize !== undefined) return;

    if (msg.error) {
      // Provider diagnostics can echo secrets; expose only a stable local denial.
      msg = {msg_type:'error', req_id:rid, error:{code:'DerivRequestFailed', message:'Deriv request failed.'}};
    }

    /* remember subscription stream ids for clean forget on close */
    if (msg.subscription && msg.subscription.id) streamIds.set(msg.subscription.id, true);

    ee.emit('message', msg);         // relay subscribers
  }

  function startPing() {
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = setInterval(() => {
      send({ ping: 1, req_id: 'ping_' + reqSeq++ });
    }, pingMs);
    pingTimer.unref?.();
  }

  function connect() {
    if (!BROKER_SCOPE.derivConnectivity) {authorized=false;setState("disabled");return;}
    if (stopped) return;
    if (cfg.configured && !cfg.endpointTrusted) {
      authError = 'DERIV_ACCOUNT_ENDPOINT_UNTRUSTED';
      setState('invalid_configuration'); return;
    }
    if (attempt > 0) reconnects++;
    if (!cfg.configured && !opts.allowUnconfigured) {
      /* fail fast — clear, actionable, and never crash the platform */
      setState('not_configured');
      log.error('deriv.conn', { event: 'fail_fast', missing: cfg.missing, hint: 'set these in .env.local (see .env.example)' });
      return;
    }
    const url = (!usingFallback && cfg.primaryUrl) ? cfg.primaryUrl : (usingFallback ? cfg.fallbackUrl : cfg.primaryUrl || cfg.fallbackUrl);
    setState('connecting', { endpoint: endpointLabel(), attempt });
    try {
      ws = new WS(url);
    } catch (e) {
      scheduleReconnect('construct_failed');
      return;
    }
    const socket = ws;
    const current = () => !stopped && ws === socket;
    ws.on('open', () => {
      if (!current()) return;
      log.info('deriv.conn', { event: 'open', attempt, endpoint: endpointLabel() });
      /* authorize FIRST, before any account-level request */
      if (cfg.token) {
        const authReq = { authorize: cfg.token, req_id: reqSeq++ };
        const p = expect(authReq.req_id, 'authorize');
        if (!send(authReq, true)) {
          const entry = pending.get(authReq.req_id);
          clearTimeout(entry.timer); pending.delete(authReq.req_id);
          entry.reject(new Error('Deriv authorization could not be sent'));
        }
        p.catch((e) => {
          if (!current()) return;
          authorized = false; verifiedDemo = false; verifiedMode = false;
          authError = 'Deriv authorization failed';
          setState('error', { authError });
          scheduleReconnect('authorize_failed');
        });
      } else if (publicMode) {
        /* No account to authorize: public market data only, account features
           remain disabled. Re-send live subscriptions so streams survive
           reconnects exactly as after a re-authorize. */
        setState('public_only', { publicOnly: true, accountFeatures: 'disabled', missing: cfg.missing });
        for (const payload of subscriptions) send({...payload, req_id:reqSeq++});
      } else {
        setState('connected');
      }
      startPing();
    });
    ws.on('message', (raw) => { if (current()) handleMessage(String(raw)); });
    ws.on('close', () => { if (current()) scheduleReconnect('socket_closed'); });
    ws.on('error', () => {
      if (!current()) return;
      log.error('deriv.conn', { event: 'socket_error' });
      // Retry the same configured classic endpoint, never send this token to
      // the unauthenticated public feed. No provider error/URL text is logged.
      scheduleReconnect('socket_error');
    });
  }

  /** send a request and await its req_id-matched response */
  function request(payload, timeoutMs = reqTimeoutMs) {
    if ((payload.buy !== undefined || payload.sell !== undefined) && (!verifiedDemo || cfg.environment !== 'demo'))
      return Promise.reject(Object.assign(new Error('REAL_EXECUTION_DISABLED: verified DEMO required.'), {code:'real_execution_disabled'}));
    if (!readOnly(payload)) return Promise.reject(Object.assign(new Error(RELEASE_POLICY.reason), {code:RELEASE_POLICY.code}));
    if (!cfg.configured && !publicMode) {
      return Promise.reject(Object.assign(
        new Error('Deriv module not configured — missing: ' + cfg.missing.join(', ')),
        { deriv: true, notConfigured: true }
      ));
    }
    if (!ws || ws.readyState !== WS.OPEN) {
      return Promise.reject(Object.assign(new Error('Deriv connection not ready — state: ' + state), { deriv: true }));
    }
    /* Public-only mode serves keyless market-data reads; every account-shaped
       request still requires a real authorization. */
    if (!authorized && !(publicMode && publicReadOnly(payload))) return Promise.reject(Object.assign(new Error('Deriv authorization incomplete'), {deriv:true, code:'not_authorized'}));
    const req_id = reqSeq++;
    const body = Object.assign({}, payload, { req_id });
    if (payload.subscribe) {
      subscriptions.add(JSON.parse(JSON.stringify(Object.assign({}, payload, { subscribe: true }))));
    }
    const p = expect(req_id, payload.subscribe ? 'subscribe' : 'request', timeoutMs);
    if (!send(body)) {
      const entry = pending.get(req_id);
      clearTimeout(entry.timer); pending.delete(req_id);
      entry.reject(Object.assign(new Error('Deriv connection closed before send'), {deriv:true}));
    }
    return p;
  }

  /** promise wired to req_id; SENDS nothing (caller sends) */
  function expect(req_id, kind, timeoutMs = reqTimeoutMs) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(req_id);
        reject(Object.assign(new Error('Deriv request timed out'), { deriv: true, timeout: true }));
      }, timeoutMs);
      timer.unref?.();
      pending.set(req_id, { kind, timer, resolve, reject });
    });
  }

  /* convenience wrappers ------------------------------------------------ */
  async function fetchCandles(symbol, granularity, count) {
    const msg = await request({
      ticks_history: symbol, adjust_start_time: 1,
      count, end: 'latest', start: 1, style: 'candles', granularity
    }, 15000);
    const rows = msg.candles || [];
    return rows.map((c) => ({
      time: c.epoch ?? c.time, open: +c.open, high: +c.high,
      low: +c.low, close: +c.close, volume: +(c.volume || 0)
    }));
  }

  function forget(streamId) { send({ forget: streamId, req_id: reqSeq++ }); }
  function forgetAll() { send({ forget_all: '*', req_id: reqSeq++ }); }

  /* lifecycle ----------------------------------------------------------- */
  function start() {
    if (started) return snapshot();
    started = true; stopped = false;
    connect();
    return snapshot();
  }
  function stop() {
    stopped = true; started = false;
    clearTimers();
    failPending('shutting down');
    if (ws) { try { ws.close(); } catch { /* noop */ } ws = null; }
    authorized = false; verifiedDemo = false; verifiedMode = false;
    state = 'stopped';
    ee.emit('status', snapshot());
  }

  return Object.assign(ee, {
    cfg, start, stop, request, fetchCandles, forget, forgetAll,
    health: snapshot,
    get wsOpen() { return Boolean(ws && ws.readyState === WS.OPEN); },
    /* test seam: inject an outbound sender */
    _send: obj => send(obj),
    _internal: { expect, handleMessage, scheduleReconnect, subscriptions, pending }
  });
}
