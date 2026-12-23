/* Market data for the whole-market scan. Public, read-only, no account and no key.
 *
 *  - Deriv: every active symbol, one persistent socket. Each market gets its 5-minute history once, then a live candle
 *    stream. A market that refuses a stream (closed, or too many subscriptions) is re-read when its next candle closes.
 *  - Stock indices: Deriv carries none, so they are read from Yahoo's public 5-minute chart. It publishes real volume but
 *    is delayed: these rows are labelled DELAYED and never become a signal.
 *
 * Prices keep the provider's own timestamps. Nothing is filled in, estimated or carried forward as live. */
import WebSocket from 'ws';
import { assertDerivPublicRequest } from './publicdatascope.js';
import { DERIV_PUBLIC_URL } from './derivfeed.js';
import { validatePublicCandles } from './candlevalidation.js';
import { parseYahooChart } from './indices.js';
import { INSTRUMENTS } from './symbols.js';

export const GRANULARITY = 300, HISTORY = 300;
export const YAHOO_INDICES = Object.freeze({
  US30: ['^DJI', 'Dow Jones 30'], NAS100: ['^NDX', 'Nasdaq 100'], SPX500: ['^GSPC', 'S&P 500'], GER40: ['^GDAXI', 'Germany 40 (DAX)'], UK100: ['^FTSE', 'UK 100 (FTSE)']
});
const CATALOGUE = new Map(INSTRUMENTS.filter((i) => i.deriv).map((i) => [i.deriv, i]));
const MAX_IN_FLIGHT = 6, SEND_GAP_MS = 80, REQUEST_TIMEOUT_MS = 20_000, SILENCE_MS = 60_000;

const categoryOf = (row) => { const m = String(row.market || '').toLowerCase(); return m === 'forex' ? 'forex' : m === 'cryptocurrency' ? 'crypto' : m === 'commodities' ? 'commodities' : m === 'indices' ? 'indices' : m.startsWith('synthetic') ? 'synthetics' : m || 'other'; };
const decimalsOf = (pip) => (Number(pip) > 0 && Number(pip) < 1 ? Math.min(8, Math.round(-Math.log10(Number(pip)))) : 2);

export function createScanFeed({ WebSocketImpl = WebSocket, fetchImpl = globalThis.fetch, clock = Date.now, indices = true, onPrice = null } = {}) {
  const markets = new Map(), pending = new Map();
  let ws = null, running = false, reqId = 0, queue = [], pump = null, beat = null, reconnect = null, yahooTimer = null, attempts = 0, lastMessageAt = 0, connectedAt = null, lastError = null;

  const later = (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; };
  const enqueue = (item, front = false) => { if (!queue.some((q) => q.key === item.key)) queue[front ? 'unshift' : 'push'](item); };

  function send(body, meta) {
    assertDerivPublicRequest(body);
    const id = ++reqId;
    pending.set(id, { ...meta, at: clock() });
    ws.send(JSON.stringify({ ...body, req_id: id }));
  }
  const historyRequest = (code, subscribe) => ({ ticks_history: code, adjust_start_time: 1, count: HISTORY, end: 'latest', start: 1, style: 'candles', granularity: GRANULARITY, ...(subscribe ? { subscribe: 1 } : {}) });
  const wantHistory = (code, subscribe, front) => enqueue({ key: 'h:' + code, body: historyRequest(code, subscribe), meta: { kind: 'history', code, subscribe } }, front);

  function tick() {
    if (!ws || ws.readyState !== 1) return;
    const now = clock();
    for (const [id, p] of pending) if (now - p.at > REQUEST_TIMEOUT_MS) { pending.delete(id); if (p.kind === 'history') retryLater(markets.get(p.code), 'timeout'); }
    if (queue.length && [...pending.values()].filter((p) => p.kind === 'history').length < MAX_IN_FLIGHT) { const q = queue.shift(); send(q.body, q.meta); }
  }
  function retryLater(m, reason) {
    if (!m) return;
    m.error = reason; m.failures = (m.failures || 0) + 1;
    m.nextReadAt = clock() + Math.min(600_000, 15_000 * 2 ** Math.min(m.failures, 5));
  }

  /* Re-read polled markets after their next candle closes, and offer a closed market its stream again. */
  function maintain() {
    if (!ws || ws.readyState !== 1) return;
    const now = clock();
    if (now - lastMessageAt > SILENCE_MS) { lastError = 'feed silent for 60 s'; ws.terminate?.(); return; }
    ws.send(JSON.stringify({ ping: 1 }));
    for (const m of markets.values()) if (m.source === 'deriv' && !m.streaming && m.nextReadAt && now >= m.nextReadAt) { m.nextReadAt = null; wantHistory(m.code, m.open); }
  }

  function applyHistory(m, rows, streaming) {
    const now = Math.floor(clock() / 1000), all = validatePublicCandles(rows);
    const last = all[all.length - 1];
    m.forming = last.time + GRANULARITY > now ? last : null;
    m.closed = (m.forming ? all.slice(0, -1) : all).slice(-HISTORY);
    m.streaming = streaming; m.failures = 0; m.error = null;
    if (m.price === null || (m.priceAt || 0) < last.time * 1000) { m.price = last.close; m.priceAt = Math.min(clock(), (last.time + GRANULARITY) * 1000); m.priceIsTick = false; }
    m.nextReadAt = streaming ? null : clock() + (m.open ? Math.max(5000, ((Math.floor(now / GRANULARITY) + 1) * GRANULARITY - now) * 1000 + 4000) : 600_000);
  }
  function applyStream(o) {
    const m = markets.get(String(o.symbol || ''));
    if (!m || Number(o.granularity) !== GRANULARITY) return;
    const c = { time: Number(o.open_time), open: Number(o.open), high: Number(o.high), low: Number(o.low), close: Number(o.close), volume: 0 };
    const at = Number(o.epoch) * 1000;
    if (![c.time, c.open, c.high, c.low, c.close, at].every(Number.isFinite) || c.low <= 0 || c.high < Math.max(c.open, c.close) || c.low > Math.min(c.open, c.close) || at > clock() + 5000) return;
    if (m.forming && c.time < m.forming.time) return;
    if (m.forming && c.time > m.forming.time) m.closed = [...m.closed, m.forming].slice(-HISTORY);
    m.forming = c; m.price = c.close; m.priceAt = at; m.priceIsTick = true;
    onPrice?.(m.symbol, m.price, at);
  }

  function onCatalogue(rows) {
    const seen = new Set();
    for (const r of rows) {
      const code = String(r.underlying_symbol || r.symbol || '');
      if (!/^[A-Za-z0-9_]{2,32}$/.test(code) || r.is_trading_suspended === 1) continue;
      const known = CATALOGUE.get(code), old = markets.get(code), open = r.exchange_is_open === 1;
      seen.add(code);
      const m = old || { code, source: 'deriv', hasVolume: false, closed: [], forming: null, price: null, priceAt: null, priceIsTick: false, streaming: false, failures: 0, error: null, nextReadAt: null };
      Object.assign(m, { symbol: known?.s || code, name: String(r.underlying_symbol_name || r.display_name || known?.n || code), category: known?.c || categoryOf(r), digits: known?.d ?? decimalsOf(r.pip_size ?? r.pip), open });
      markets.set(code, m);
      if (!m.streaming) wantHistory(code, open, !!known);
    }
    for (const [code, m] of markets) if (m.source === 'deriv' && !seen.has(code)) markets.delete(code);
  }

  function onMessage(raw) {
    lastMessageAt = clock();
    let msg;
    try { msg = JSON.parse(String(raw)); } catch { return; }
    if (msg.ohlc && !msg.error) return applyStream(msg.ohlc);
    const p = pending.get(msg.req_id);
    if (!p) return;
    pending.delete(msg.req_id);
    if (p.kind === 'catalogue') {
      if (Array.isArray(msg.active_symbols)) return onCatalogue(msg.active_symbols);
      lastError = 'symbol list refused'; return void later(requestCatalogue, 15_000);
    }
    const m = markets.get(p.code);
    if (!m) return;
    if (msg.error) {
      const code = String(msg.error.code || 'PROVIDER_REFUSED').slice(0, 60);
      if (p.subscribe && !/RateLimit/i.test(code)) { m.open = /MarketIsClosed/i.test(code) ? false : m.open; return wantHistory(p.code, false, true); }
      return retryLater(m, code);
    }
    try { applyHistory(m, msg.candles, p.subscribe && !!msg.subscription); } catch { retryLater(m, 'INVALID_CANDLES'); }
  }

  function requestCatalogue() { if (ws?.readyState === 1) send({ active_symbols: 'brief' }, { kind: 'catalogue' }); }
  function connect() {
    if (!running) return;
    const socket = ws = new WebSocketImpl(DERIV_PUBLIC_URL);
    lastMessageAt = clock();
    socket.on('open', () => { attempts = 0; connectedAt = clock(); lastError = null; lastMessageAt = clock(); requestCatalogue(); });
    socket.on('message', (raw) => { if (socket === ws) onMessage(raw); });
    socket.on('error', () => { lastError = 'connection error'; });
    socket.on('close', () => {
      if (socket !== ws) return;
      ws = null; connectedAt = null; pending.clear(); queue = [];
      /* The gap is refilled by a fresh history after reconnecting; until then the rows age out of LIVE. */
      for (const m of markets.values()) m.streaming = false;
      if (running) reconnect = later(connect, Math.min(30_000, 1000 * 2 ** Math.min(attempts++, 5)) + Math.random() * 500);
    });
  }

  async function readIndices() {
    await Promise.all(Object.entries(YAHOO_INDICES).map(async ([symbol, [yahoo, name]]) => {
      const m = markets.get(symbol) || { code: symbol, symbol, name, category: 'indices', digits: 1, source: 'yahoo', hasVolume: true, closed: [], forming: null, price: null, priceAt: null, priceIsTick: false, streaming: false, failures: 0, error: null, open: null };
      markets.set(symbol, m);
      try {
        const r = await fetchImpl('https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(yahoo) + '?interval=5m&range=5d', { signal: AbortSignal.timeout(9000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; aurum-indices)' } });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const json = await r.json(), now = Math.floor(clock() / 1000), rows = parseYahooChart(json).filter((c) => c.time % GRANULARITY === 0).map((c) => ({ ...c, volume: c.volume || 0 }));
        if (rows.length < 2) throw new Error('no intraday candles');
        m.closed = rows.filter((c) => c.time + GRANULARITY <= now).slice(-HISTORY);
        const meta = json.chart.result[0].meta || {}, at = Number(meta.regularMarketTime), px = Number(meta.regularMarketPrice), last = m.closed[m.closed.length - 1];
        const quoted = px > 0 && at > 0 && at <= now + 5;
        m.price = quoted ? px : last.close; m.priceAt = quoted ? at * 1000 : (last.time + GRANULARITY) * 1000; m.error = null;
      } catch (e) { m.error = String(e?.message || 'unavailable').slice(0, 60); }
    }));
  }

  return {
    start() {
      if (running) return;
      running = true;
      connect();
      pump = setInterval(tick, SEND_GAP_MS); beat = setInterval(maintain, 20_000);
      if (indices) { void readIndices(); yahooTimer = setInterval(() => void readIndices(), 60_000); }
      for (const t of [pump, beat, yahooTimer]) t?.unref?.();
    },
    stop() {
      running = false;
      clearInterval(pump); clearInterval(beat); clearInterval(yahooTimer); clearTimeout(reconnect);
      const socket = ws; ws = null; pending.clear(); queue = [];
      for (const m of markets.values()) m.streaming = false;
      try { socket?.close(); } catch { /* already closed */ }
    },
    refreshCatalogue: requestCatalogue,
    markets: () => [...markets.values()],
    get: (symbol) => [...markets.values()].find((m) => m.symbol === symbol || m.code === symbol) || null,
    status: () => ({ running, connected: ws?.readyState === 1, connectedAt, lastError, markets: markets.size, streaming: [...markets.values()].filter((m) => m.streaming).length, waiting: queue.length + pending.size })
  };
}

/** LIVE: provider tick at most 15 s old. DELAYED: late or slower source. HISTORICAL: closed market or old data. UNAVAILABLE: nothing usable. */
export function dataStateOf(m, now = Date.now()) {
  if (!m || !m.closed.length || !(m.price > 0) || !m.priceAt) return 'UNAVAILABLE';
  const age = now - m.priceAt, last = m.closed[m.closed.length - 1], candleAge = now / 1000 - (last.time + GRANULARITY);
  if (m.source === 'deriv' && m.streaming && m.priceIsTick && age <= 15_000 && candleAge <= 2 * GRANULARITY) return 'LIVE';
  return age <= 40 * 60_000 && candleAge <= 40 * 60 ? 'DELAYED' : 'HISTORICAL';
}
