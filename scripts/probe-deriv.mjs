#!/usr/bin/env node
/*
 * probe-deriv.mjs — which Deriv WebSocket endpoints answer, and how failures
 * actually present (HTTP status vs DNS/TLS/close), with no dependencies.
 *
 * Usage (Node >= 22; global WebSocket is built in):
 *   node scripts/probe-deriv.mjs
 *
 * Read-only: opens public market-data sockets only and sends one public
 * ticks_history request per connection. No credentials anywhere — the
 * app_id=1089 below is Deriv's own public demo app id, not a secret.
 * Candidates: the documented public endpoint (with/without the demo app id)
 * followed by the retired legacy v3 hosts, kept so their HTTP 520 answers
 * are visible evidence rather than folklore.
 */
import https from 'node:https';
import { randomBytes } from 'node:crypto';

const CANDIDATES = [
  'wss://api.derivws.com/trading/v1/options/ws/public',
  'wss://api.derivws.com/trading/v1/options/ws/public?app_id=1089',
  'wss://ws.derivws.com/websockets/v3?app_id=1089',
  'wss://api.derivws.com/websockets/v3?app_id=1089',
  'wss://ws.binaryws.com/websockets/v3?app_id=1089'
];
const TIMEOUT_MS = 10000;
const clean = (v, n = 160) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/* Phase A: raw HTTPS Upgrade handshake — this is the only way to see the
   real HTTP status (101 vs 4xx/5xx + body) when a WebSocket will not open. */
function httpsUpgradeProbe(wsUrl) {
  return new Promise((resolve) => {
    const u = new URL(wsUrl);
    const req = https.request({
      hostname: u.hostname,
      path: u.pathname + u.search,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
        'Sec-WebSocket-Version': '13'
      }
    });
    const done = (line) => { try { req.destroy(); } catch {} resolve(line); };
    const timer = setTimeout(() => done(`ERROR timeout after ${TIMEOUT_MS}ms`), TIMEOUT_MS);
    const finish = (line) => { clearTimeout(timer); done(line); };
    req.on('upgrade', (res, socket) => { socket.destroy(); finish(`HTTP 101 Switching Protocols (${clean(res.headers.upgrade || 'websocket', 40)})`); });
    req.on('response', (res) => {
      const chunks = [];
      res.on('data', (c) => { if (chunks.length < 4) chunks.push(c); });
      res.on('end', () => finish(`HTTP ${res.statusCode} ${clean(Buffer.concat(chunks).toString('utf8'))}`));
      res.on('error', (e) => finish(`HTTP ${res.statusCode} (body read error ${clean(e.message, 80)})`));
    });
    req.on('error', (e) => finish(`ERROR ${clean(e.code || e.name || 'error', 40)} ${clean(e.message, 120)}`));
    req.end();
  });
}

/* Phase B: real WebSocket connect + one public data request. */
function websocketProbe(wsUrl) {
  return new Promise((resolve) => {
    let settled = false;
    let timer;
    const finish = (line) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch {}
      resolve(line);
    };
    let ws;
    try { ws = new WebSocket(wsUrl); } catch (e) { resolve(`ERROR constructor ${clean(e.message, 120)}`); return; }
    timer = setTimeout(() => finish('TIMEOUT (no open/message/close within 10s)'), TIMEOUT_MS);
    ws.addEventListener('open', () => {
      try {
        ws.send(JSON.stringify({ ticks_history: 'frxXAUUSD', style: 'candles', granularity: 60, count: 3, end: 'latest' }));
      } catch (e) { finish(`CONNECTED then send failed: ${clean(e.message, 120)}`); }
    });
    ws.addEventListener('message', (event) => {
      let m;
      try { m = JSON.parse(typeof event.data === 'string' ? event.data : 'null'); } catch { return; }
      if (m && m.error) finish(`CONNECTED, provider error: code=${clean(m.error.code, 40)} message=${clean(m.error.message, 120)}`);
      else if (m && Array.isArray(m.candles)) finish(`CONNECTED, candles=${m.candles.length}, msg_type=${clean(m.msg_type, 40)}`);
      else if (m) finish(`CONNECTED, first message keys=${Object.keys(m).slice(0, 8).join(',')}`);
    });
    ws.addEventListener('error', () => finish('ERROR event (handshake or transport failed before open)'));
    ws.addEventListener('close', (event) => finish(`CLOSED before/without data code=${event.code} reason=${clean(event.reason, 80) || '(none)'}`));
  });
}

console.log(`Deriv public WebSocket probe — ${new Date().toISOString()} (Node ${process.version}, timeout ${TIMEOUT_MS}ms each)`);
const connected = [];
for (const url of CANDIDATES) {
  console.log(`\n== ${url}`);
  const hs = await httpsUpgradeProbe(url);
  console.log(`  handshake: ${hs}`);
  const wsLine = await websocketProbe(url);
  console.log(`  websocket: ${wsLine}`);
  if (wsLine.startsWith('CONNECTED')) connected.push(url);
}
console.log(`\nSUMMARY: ${connected.length ? 'CONNECTED -> ' + connected.join(' , ') : 'no candidate connected — network/egress or Deriv-side outage; see per-endpoint errors above'}`);
