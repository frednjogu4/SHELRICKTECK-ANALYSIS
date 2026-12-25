/* Whole-market scan and its broadcast: ws://127.0.0.1:8788/ws/sniper (the bridge relays the socket to this server).
 *
 * Every 15 s each market in the feed is scored -100..+100 and the ranked list is sent to every open dashboard.
 * Messages to the page:
 *   {type:'scan',   data:[ranked rows], at, counts}
 *   {type:'target', data:best row | null}
 *   {type:'tick',   data:[top 10 prices + the page's own selection]}
 *   {type:'build',  data:{build:id, update:{...}}}
 *   {type:'account',data:{rules, demo, real, signals}}
 * The only message a page may send is {type:'select', symbol}, which adds that market to its ticks. No order travels
 * over this socket. */
import { join } from 'node:path';
import { WebSocketServer } from 'ws';
import { ENGINE, TOOL_LABELS, WEIGHTS, levelsFor, scoreConfluence } from './lib/confluence.js';
import { createScanFeed, dataStateOf } from './lib/scanfeed.js';
import { requestAuthorized } from './lib/localsecurity.js';
import { isHostedRuntime } from './lib/hostedguard.js';
import { createExecution } from './execute.js';
import { createAutoUpdater } from './auto_updater.js';

export const SNIPER_WS_PATH = '/ws/sniper';
export const SCAN_MS = 15_000, TICK_MS = 1000, TOP = 10;
const SOURCE = { deriv: 'Deriv public feed', yahoo: 'Yahoo public chart (delayed)' };

export function rowOf(m, now = Date.now()) {
  const state = dataStateOf(m, now);
  if (m.scoredAt !== m.closed.at(-1)?.time || !m.closed.length || !m.scored) { m.scored = m.closed.length ? scoreConfluence(m.closed, { hasVolume: m.hasVolume }) : { ok: false, reason: m.error || 'WAITING_FOR_CANDLES' }; m.scoredAt = m.closed.at(-1)?.time; }
  const s = m.scored, base = { symbol: m.symbol, name: m.name, category: m.category, digits: m.digits, source: SOURCE[m.source], state, price: m.price, priceAt: m.priceAt };
  if (!s.ok) return { ...base, state: 'UNAVAILABLE', score: null, confidence: 0, signal: 'WAIT', reason: s.reason, tools: {}, triggers: [], aligned: 0, levels: null };
  /* A score on a late price is shown, but it is not a signal. */
  const signal = state === 'LIVE' ? s.signal : 'WAIT';
  return { ...base, score: s.score, confidence: s.confidence, signal, reason: signal === 'WAIT' && s.signal !== 'WAIT' ? 'PRICE_' + state : null, tools: s.tools, triggers: s.triggers, aligned: s.aligned,
    maxScore: s.maxScore, atr: s.atr, candleTime: s.candleTime, levels: signal === 'WAIT' ? null : levelsFor(signal, m.price, s.atr) };
}
export function rankRows(rows) {
  const usable = (r) => (r.score === null ? 0 : 1), fresh = (r) => (r.signal !== 'WAIT' ? 2 : r.state === 'LIVE' ? 1 : 0);
  return [...rows].sort((a, b) => usable(b) - usable(a) || fresh(b) - fresh(a) || b.confidence - a.confidence || a.symbol.localeCompare(b.symbol));
}

export function createSniperWatch({ dir, clock = Date.now, feed: givenFeed = null, updater = null, isStopped = () => false } = {}) {
  let rows = [], byId = new Map(), timers = [], lastScanAt = null, accountDirty = true;
  const clients = new Set();
  const feed = givenFeed || createScanFeed({ clock, onPrice: (symbol, price) => { try { execution.onPrice(symbol, price); } catch { /* journal write failed: retried at the next tick */ } } });
  /* Always the current price: an order must not use the price of the last scan. */
  const getRow = (symbol) => { const m = feed.get(symbol); return m ? rowOf(m, clock()) : byId.get(symbol) || null; };
  const execution = createExecution({ dir, clock, getRow, isStopped, onChange: () => { accountDirty = true; } });

  const send = (client, type, data, extra) => { if (client.readyState === 1 && client.bufferedAmount < 4_000_000) client.send(JSON.stringify({ type, data, ...extra })); };
  const broadcast = (type, data, extra) => { for (const c of clients) send(c, type, data, extra); };
  const scanExtra = () => ({ at: lastScanAt, engine: ENGINE, weights: WEIGHTS, labels: TOOL_LABELS, feed: feed.status(),
    counts: { markets: rows.length, scored: rows.filter((r) => r.score !== null).length, live: rows.filter((r) => r.state === 'LIVE').length, hot: rows.filter((r) => r.signal !== 'WAIT').length } });
  const best = () => rows.find((r) => r.state === 'LIVE' && r.score !== null) || null;
  const buildInfo = () => updater ? updater.status() : { build: null, update: null };

  function scan() {
    const now = clock();
    rows = rankRows(feed.markets().map((m) => rowOf(m, now)));
    byId = new Map(rows.map((r) => [r.symbol, r])); lastScanAt = now;
    try { execution.onScan(rows, (symbol) => feed.get(symbol)?.closed); } catch { /* disk problem: shown by the next refused trade */ }
    broadcast('scan', rows, scanExtra()); broadcast('target', best()); pushAccount(true);
  }
  function pushAccount(force) { if (!force && !accountDirty) return; accountDirty = false; if (clients.size) broadcast('account', execution.status()); }
  const tickRow = (r) => ({ symbol: r.symbol, price: r.price, priceAt: r.priceAt, state: r.state, signal: r.signal, levels: r.levels });
  function tick() {
    if (!clients.size) return;
    const top = rows.slice(0, TOP).map((r) => r.symbol), shared = top.map(getRow).filter(Boolean).map(tickRow);
    for (const c of clients) { const own = c.selected && !top.includes(c.selected) ? getRow(c.selected) : null; send(c, 'tick', own ? [...shared, tickRow(own)] : shared, { at: clock() }); }
    pushAccount(false);
  }
  function add(client) {
    clients.add(client); client.alive = true;
    client.on('pong', () => { client.alive = true; });
    client.on('close', () => clients.delete(client));
    client.on('error', () => clients.delete(client));
    client.on('message', (raw) => { try { const m = JSON.parse(String(raw)); if (m?.type === 'select' && typeof m.symbol === 'string') client.selected = m.symbol.slice(0, 32); } catch { /* ignored */ } });
    send(client, 'build', buildInfo()); send(client, 'scan', rows, scanExtra()); send(client, 'target', best()); send(client, 'account', execution.status());
  }
  return {
    execution, feed, scan, tick, add, getRow, rows: () => rows,
    start() {
      feed.start(); updater?.start(() => broadcast('build', buildInfo()));
      timers = [setInterval(scan, SCAN_MS), setInterval(tick, TICK_MS), setInterval(() => {
        broadcast('build', buildInfo());
        for (const c of clients) { if (!c.alive) { c.terminate(); clients.delete(c); } else { c.alive = false; c.ping(); } }
      }, 30_000), setInterval(() => feed.refreshCatalogue(), 30 * 60_000), setTimeout(scan, 5000)];
      for (const t of timers) t.unref?.();
    },
    stop() { for (const t of timers) clearInterval(t); timers = []; feed.stop(); updater?.stop(); for (const c of clients) c.close(1001); clients.clear(); }
  };
}

/** The dashboard belongs to the PC. It is absent on hosted copies and in the updater's health-check sandbox. */
export function createSniperWatchForPc({ root, env = process.env, isStopped } = {}) {
  if (isHostedRuntime(env) || env.AURUM_UPDATE_SANDBOX === '1' || String(env.AURUM_SNIPER_WATCH || '').toLowerCase() === 'false') return null;
  return createSniperWatch({ dir: join(root, 'server', 'data', 'sniper-exec'), isStopped, updater: createAutoUpdater({ root, env }) });
}

export function attachSniperWs(httpServer, service, config = {}) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });
  httpServer.on('upgrade', (req, socket, head) => {
    let pathname = '';
    try { pathname = new URL(req.url, 'http://x').pathname; } catch { /* handled below */ }
    if (pathname !== SNIPER_WS_PATH) return;
    if (config.hosted) { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return; }
    if (!requestAuthorized(req, config)) { socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); return; }
    if (wss.clients.size >= 20) { socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n'); return; }
    wss.handleUpgrade(req, socket, head, (client) => service.add(client));
  });
  return wss;
}
