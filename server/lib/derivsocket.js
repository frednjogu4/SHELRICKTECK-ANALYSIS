/* ================================================================
 * AURUM — Deriv public candle socket (server side), ONE connection reused.
 *
 * Why this exists
 * ---------------
 * Deriv's published guidance for the public WebSocket API is to keep one
 * connection and match answers with `req_id`. `src/derivhistory.js` already
 * does exactly that in the browser, for the same reason: a scan asks for four
 * candle series per market, so one handshake per series turns a 14-market scan
 * into 56 TLS + WebSocket handshakes, which is slow on a weak link and is the
 * shape Deriv rate-limits. `derivRequest()` in lib/derivfeed.js still opens one
 * short-lived socket per call and stays the fallback for a single question.
 *
 * What this module owns
 * ---------------------
 *   - one socket, opened on first use, matched by `req_id`;
 *   - a small number of requests in flight, the rest queued in order;
 *   - a hard cap on requests per rolling minute (below Deriv's public budget);
 *   - ONE reconnect attempt for a request that was already sent;
 *   - an idle linger, so a quiet app does not hold a socket open;
 *   - every timer unref'd, so importing this never keeps a process alive.
 *
 * What it never does
 * ------------------
 * It is public-data only: every payload passes `assertDerivPublicRequest`, so an
 * authorize/account call can never travel over this socket. It never retries a
 * rejected request on its own and never invents data: a request resolves with
 * the provider's message or rejects with a reason.
 * ================================================================ */

import { assertDerivPublicRequest } from './publicdatascope.js';

export const PUBLIC_WS_URL = 'wss://api.derivws.com/trading/v1/options/ws/public';

/** Error shape shared with lib/derivfeed.js: `.code` names the failure class. */
function socketError(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

/**
 * @param {object}   [options]
 * @param {Function} [options.WebSocketImpl]   anything with on()/send()/close() (default: ws)
 * @param {string}   [options.url]
 * @param {Function} [options.now]             () => epoch milliseconds
 * @param {number}   [options.maxInFlight]     requests awaiting an answer at once
 * @param {number}   [options.budgetPerMinute] hard cap on requests sent in any rolling minute
 * @param {number}   [options.connectTimeoutMs]
 * @param {number}   [options.requestTimeoutMs]
 * @param {number}   [options.lingerMs]        idle time before the socket is closed
 * @param {number}   [options.retryDelayMs]    wait before the single reconnect
 * @param {number}   [options.queueLimit]      queued requests before asking the caller to retry
 */
export function createPublicSocketClient({
  WebSocketImpl = null,
  url = PUBLIC_WS_URL,
  now = () => Date.now(),
  maxInFlight = 6,
  budgetPerMinute = 180,
  connectTimeoutMs = 8000,
  requestTimeoutMs = 8000,
  lingerMs = 4000,
  retryDelayMs = 700,
  queueLimit = 128
} = {}) {
  const queue = [];              // { payload, timeoutMs, resolve, reject, attempts }
  const pending = new Map();     // req_id -> job waiting for its answer
  const parked = [];             // jobs waiting for the single reconnect
  const sentAt = [];             // send times inside the last rolling minute
  const counters = { connections: 0, sent: 0, answered: 0, reconnects: 0, failed: {} };
  let socket = null;
  let socketOpen = false;
  let connectTimer = null;
  let lingerTimer = null;
  let retryTimer = null;
  let reqSeq = 7000;

  const unref = (t) => { if (t && typeof t.unref === 'function') t.unref(); return t; };
  const countFailure = (code) => { counters.failed[code] = (counters.failed[code] || 0) + 1; };

  function impl() {
    if (WebSocketImpl) return WebSocketImpl;
    /* Node only: resolved lazily so a browser build never pulls in `ws`. */
    throw socketError('no-websocket', 'no WebSocket implementation is available');
  }

  function withinBudget() {
    const cutoff = now() - 60000;
    while (sentAt.length && sentAt[0] <= cutoff) sentAt.shift();
    return sentAt.length < budgetPerMinute;
  }

  function cancelLinger() { if (lingerTimer) { clearTimeout(lingerTimer); lingerTimer = null; } }

  function closeSocket() {
    const ws = socket;
    socket = null;
    socketOpen = false;
    clearTimeout(connectTimer);
    cancelLinger();
    if (!ws) return;
    try { if (typeof ws.removeAllListeners === 'function') ws.removeAllListeners(); } catch (_e) { /* ignore */ }
    try { ws.close(); } catch (_e) { /* already closed */ }
    try { if (typeof ws.terminate === 'function') ws.terminate(); } catch (_e) { /* already gone */ }
  }

  function finish(job, error, value) {
    if (job.timer) { clearTimeout(job.timer); job.timer = null; }
    if (error) { countFailure(error.code || 'error'); job.reject(error); }
    else { counters.answered += 1; job.resolve(value); }
  }

  function failAll(kind, message) {
    for (const job of queue.splice(0)) finish(job, socketError(kind, message));
    for (const job of pending.values()) finish(job, socketError(kind, message));
    pending.clear();
    for (const job of parked.splice(0)) finish(job, socketError(kind, message));
  }

  /* The connection is lost or silent: every request that was on it gets ONE more
     attempt on a fresh connection; a request already retried fails with `kind`. */
  function dropSocket(kind, message) {
    closeSocket();
    const affected = [...pending.values(), ...queue.splice(0)];
    pending.clear();
    for (const job of affected) {
      if (job.timer) { clearTimeout(job.timer); job.timer = null; }
      if (job.attempts < 1) { job.attempts += 1; parked.push(job); }
      else finish(job, socketError(kind, message));
    }
    if (!parked.length || retryTimer) return;
    counters.reconnects += 1;
    retryTimer = unref(setTimeout(() => {
      retryTimer = null;
      queue.push(...parked.splice(0));
      pump();
    }, retryDelayMs));
  }

  function extractAnswer(m) {
    if (m.error && m.echo_req) {
      const code = m.error.code ? ' [' + m.error.code + ']' : '';
      return { error: socketError(/rate.?limit|too many|429/i.test(String(m.error.message || '')) ? 'rate-limit' : 'provider', String(m.error.message || 'deriv error') + code) };
    }
    if (m.ping === 'pong') return { value: m };
    if (m.msg_type === 'candles' || m.candles) return { value: m.candles };
    if (m.tick) return { value: m.tick };
    if (m.active_symbols !== undefined && m.active_symbols !== null) return { value: m };
    return null; /* a stream push or an unrelated message: not an answer */
  }

  function onMessage(raw) {
    let m;
    try { m = JSON.parse(typeof raw === 'string' ? raw : String(raw?.data ?? raw)); } catch (_e) { return; }
    const id = m && m.req_id != null ? String(m.req_id) : String(m?.echo_req?.req_id ?? '');
    let job = id ? pending.get(id) : null;
    /* A pong carries no req_id; with exactly one request open it can only belong to it. */
    if (!job && !id && pending.size === 1) { const only = pending.entries().next().value; if (only) job = only[1]; }
    const answer = extractAnswer(m);
    if (!job || !answer) return;
    pending.delete(String(job.reqId));
    finish(job, answer.error || null, answer.value);
    if (!pending.size) scheduleLinger();
  }

  function scheduleLinger() {
    cancelLinger();
    if (!socket || !lingerMs) return;
    lingerTimer = unref(setTimeout(() => { if (!pending.size && !queue.length) closeSocket(); }, lingerMs));
  }

  /* Open the socket if needed; resolves when it is ready to send. */
  function ensureSocket() {
    if (socket && socketOpen) return Promise.resolve(socket);
    if (socket && !socketOpen) return socket.__aurumReady.then(() => socket);
    return new Promise((resolve, reject) => {
      let Impl;
      try { Impl = impl(); } catch (e) { reject(e); return; }
      let ws;
      try { ws = new Impl(url); } catch (e) { reject(socketError('connect', 'The Deriv public feed could not be opened: ' + (e && e.message || e))); return; }
      socket = ws;
      ws.__aurumReady = new Promise((res, rej) => {
        connectTimer = unref(setTimeout(() => {
          if (socketOpen) return;
          const err = socketError('connect', 'The Deriv public feed did not accept a connection within ' + Math.round(connectTimeoutMs / 1000) + ' s.');
          if (socket === ws) { socket = null; socketOpen = false; }
          try { ws.close(); } catch (_e) { /* ignore */ }
          failAll('connect', err.message);
          rej(err);
        }, connectTimeoutMs));
        const open = () => {
          if (socket !== ws) return;
          clearTimeout(connectTimer);
          socketOpen = true;
          counters.connections += 1;
          cancelLinger();
          res();
        };
        const bad = (e) => {
          if (socket !== ws) return;
          const msg = 'The Deriv public feed connection failed: ' + (e && (e.message || e.code) || 'unknown error');
          reject(socketError('connect', msg));
          rej(socketError('connect', msg));
          dropSocket('connect', msg);
        };
        if (typeof ws.on === 'function') {
          ws.on('open', open);
          ws.on('message', onMessage);
          ws.on('error', bad);
          ws.on('close', () => { if (socket === ws) dropSocket('connect', 'The Deriv public feed connection closed.'); });
        } else {
          ws.onopen = open; ws.onmessage = onMessage; ws.onerror = bad; ws.onclose = () => { if (socket === ws) dropSocket('connect', 'The Deriv public feed connection closed.'); };
        }
      });
      ws.__aurumReady.then(() => resolve(ws), reject);
    });
  }

  function send(job) {
    if (!withinBudget()) { finish(job, socketError('budget', 'Deriv request budget used up for this minute (' + budgetPerMinute + '/min); read again shortly.')); return; }
    ensureSocket().then((ws) => {
      if (!withinBudget()) { finish(job, socketError('budget', 'Deriv request budget used up for this minute (' + budgetPerMinute + '/min); read again shortly.')); return; }
      const reqId = ++reqSeq;
      job.reqId = reqId;
      pending.set(String(reqId), job);
      sentAt.push(now());
      counters.sent += 1;
      /* Not unref'd: a caller is awaiting this answer, so its deadline must be able to fire. */
      job.timer = setTimeout(() => {
        if (!pending.has(String(reqId))) return;
        pending.delete(String(reqId));
        finish(job, socketError('timeout', 'deriv timeout'));
        if (!pending.size) scheduleLinger();
      }, job.timeoutMs || requestTimeoutMs);
      try { ws.send(JSON.stringify(Object.assign({}, job.payload, { req_id: reqId }))); }
      catch (e) {
        pending.delete(String(reqId));
        finish(job, socketError('connect', 'The Deriv public feed did not accept the request: ' + (e && e.message || e)));
      }
    }, (e) => finish(job, e && e.code ? e : socketError('connect', String(e && e.message || e))));
  }

  function pump() {
    while (queue.length && pending.size < maxInFlight) send(queue.shift());
  }

  /** One public request over the shared socket. Never retried once queued. */
  function request(payload, timeoutMs = requestTimeoutMs) {
    return new Promise((resolve, reject) => {
      /* Defence in depth: this socket is public data only (see publicdatascope.js). */
      try { assertDerivPublicRequest(payload); } catch (e) { reject(socketError('scope', String(e && e.message || e))); return; }
      if (queue.length + pending.size >= queueLimit) { reject(socketError('budget', 'The Deriv public feed queue is full; read again shortly.')); return; }
      queue.push({ payload, timeoutMs, resolve, reject, attempts: 0 });
      pump();
    });
  }

  return {
    request,
    stats: () => ({ connections: counters.connections, sent: counters.sent, answered: counters.answered, reconnects: counters.reconnects, failed: Object.assign({}, counters.failed), pending: pending.size, queued: queue.length, open: socketOpen }),
    close: () => { failAll('connect', 'The Deriv public feed client was closed.'); closeSocket(); }
  };
}
