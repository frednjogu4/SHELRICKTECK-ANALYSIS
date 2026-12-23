/* Order routing and journals of the Sniper Entry dashboard (PC only).
 *
 * DEMO  — a paper account kept by this server. Fills use the live public price; stop and target are followed tick by
 *         tick. No broker is involved and no money moves. Spread, slippage and swap are not included.
 * REAL  — this server NEVER sends an order. It checks the rules below, writes the intent to the real journal and hands a
 *         60-second plan to the page, which opens the existing guarded MT5 review (bridge preview, tick-box, confirm).
 *         The bridge keeps every one of its own checks and stays the only code that can reach the broker.
 *
 * Rules for both modes: live price, |score| >= 70, at most 3 trades a day, one open position, no new trade after two
 * losses on the same day, emergency STOP not active. "Day" is this PC's calendar day.
 *
 * Journals are append-only JSON lines in server/data/sniper-exec/ (demo, real and signals kept apart). An update never
 * replaces server/data. Every LONG/SHORT signal is recorded with its outcome, taken or not. */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { LONG_AT, SHORT_AT, levelsFor } from './lib/confluence.js';

export const RULES = Object.freeze({ minConfidence: LONG_AT, riskPct: 1, maxTradesPerDay: 3, maxOpen: 1, maxLossesPerDay: 2 });
export const PAPER_START = 10_000, PLAN_MS = 60_000, SIGNAL_LIFE_MS = 24 * 3600_000;
const MODES = ['demo', 'real'], CANDLE_S = 300;
const RESULTS = new Set(['SENT', 'ACKNOWLEDGED', 'REJECTED', 'UNKNOWN', 'CANCELLED', 'CLOSED']);
const round = (v, d = 2) => Number(Number(v).toFixed(d));
const dayOf = (t) => { const d = new Date(t); return d.getFullYear() * 10_000 + (d.getMonth() + 1) * 100 + d.getDate(); };
const text = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').slice(0, n);

/** Did this price range reach the stop or the target? Both in one candle counts as the stop: the order is unknowable. */
export function exitFrom(t, { open, high, low }) {
  const long = t.side === 'LONG';
  if (long ? low <= t.sl : high >= t.sl) return { reason: 'STOP', price: long ? Math.min(t.sl, open) : Math.max(t.sl, open) };
  if (long ? high >= t.tp2 : low <= t.tp2) return { reason: 'TARGET', price: t.tp2 };
  return null;
}
export const resultInR = (t, price) => ((price - t.entry) * (t.side === 'LONG' ? 1 : -1)) / Math.abs(t.entry - t.sl);

/** Average result per trade for signals at or above each threshold: the figure the weekly review tunes by. */
export function expectancyTable(rows, thresholds = [70, 75, 80, 85, 90]) {
  return thresholds.map((min) => {
    const done = rows.filter((r) => Number.isFinite(r.r) && Math.abs(r.score) >= min), n = done.length;
    return { min, trades: n, winRate: n ? round((100 * done.filter((r) => r.r > 0).length) / n, 1) : null, expectancyR: n ? round(done.reduce((s, r) => s + r.r, 0) / n, 3) : null };
  });
}

export function createExecution({ dir, clock = Date.now, getRow, isStopped = () => false, onChange = () => {} }) {
  const books = { demo: { trades: new Map(), damaged: false }, real: { trades: new Map(), damaged: false } };
  const signals = { rows: new Map(), damaged: false };
  const file = (name) => join(dir, name + '.jsonl');

  function fold(target, e) {
    if (!e || e.v !== 1 || typeof e.id !== 'string') throw new Error('bad record');
    if (e.type === 'OPEN') target.set(e.id, { ...e.trade, id: e.id });
    else if (e.type === 'UPDATE' && target.has(e.id)) Object.assign(target.get(e.id), e.patch);
    else throw new Error('bad record');
  }
  function load(name, target, box) {
    if (!existsSync(file(name))) return;
    for (const line of readFileSync(file(name), 'utf8').split('\n')) if (line) { try { fold(target, JSON.parse(line)); } catch { box.damaged = true; } }
  }
  mkdirSync(dir, { recursive: true });
  for (const m of MODES) load(m, books[m].trades, books[m]);
  load('signals', signals.rows, signals);

  /* The file is written before memory changes: a full disk refuses the trade instead of forgetting it. */
  const write = (name, target, e) => { const rec = { v: 1, at: clock(), ...e }; appendFileSync(file(name), JSON.stringify(rec) + '\n'); fold(target, rec); };
  const list = (mode) => [...books[mode].trades.values()];
  const isOpen = (t) => t.status === 'OPEN';
  const isLiveReal = (t) => ['OPEN', 'SENT', 'UNKNOWN'].includes(t.status);

  function account(mode) {
    const now = clock(), today = dayOf(now), all = list(mode);
    const taken = all.filter((t) => mode === 'demo' || ['OPEN', 'SENT', 'UNKNOWN', 'CLOSED'].includes(t.status));
    const open = all.filter(mode === 'demo' ? isOpen : isLiveReal);
    const closedToday = all.filter((t) => t.status === 'CLOSED' && dayOf(t.closedAt) === today);
    return {
      mode, equity: mode === 'demo' ? round(PAPER_START + all.reduce((s, t) => s + (t.status === 'CLOSED' ? t.pnl : 0), 0)) : null,
      currency: mode === 'demo' ? 'USD (paper)' : null,
      tradesToday: taken.filter((t) => dayOf(t.openedAt) === today).length, lossesToday: closedToday.filter((t) => (t.pnl ?? t.r) < 0).length,
      open: open.map((t) => { const price = getRow(t.symbol)?.price; return { ...t, price: price ?? null, floatingR: price ? round(resultInR(t, price)) : null }; }),
      damaged: books[mode].damaged
    };
  }
  const status = () => ({ rules: RULES, stopped: !!isStopped(), demo: account('demo'), real: account('real'), signals: signalSummary() });

  /** Why a trade is refused, or null. Shared by the EXECUTE button and the route, so the reason shown is the rule used. */
  function refusal(mode, row, side) {
    if (isStopped()) return ['EMERGENCY_STOP', 'The emergency STOP is active. No new trades.'];
    const a = account(mode);
    if (a.damaged) return ['JOURNAL_DAMAGED', `The ${mode} journal has an unreadable line, so the daily limits cannot be checked.`];
    if (a.open.length >= RULES.maxOpen) return ['POSITION_OPEN', 'One position at a time: the current one is still open.'];
    if (a.tradesToday >= RULES.maxTradesPerDay) return ['DAILY_LIMIT', `${RULES.maxTradesPerDay} trades today. That is the daily limit.`];
    if (a.lossesToday >= RULES.maxLossesPerDay) return ['LOSS_LIMIT', `${RULES.maxLossesPerDay} losses today. Trading stops until tomorrow.`];
    if (!row) return ['UNKNOWN_SYMBOL', 'This market is not in the scan.'];
    if (row.state !== 'LIVE') return ['PRICE_NOT_LIVE', `The price is ${row.state}. Only a live price can be traded.`];
    if (row.signal === 'WAIT' || !(row.confidence >= RULES.minConfidence)) return ['NO_SIGNAL', `Confidence ${row.confidence ?? 0}%. EXECUTE needs ${RULES.minConfidence}%.`];
    if (side && side !== row.signal) return ['SIGNAL_CHANGED', `The signal is now ${row.signal}.`];
    return null;
  }

  function execute({ mode, symbol, side, confirmed } = {}) {
    const fail = (http, code, detail) => ({ http, body: { ok: false, code, detail } });
    if (!MODES.includes(mode) || typeof symbol !== 'string' || !['LONG', 'SHORT'].includes(side)) return fail(400, 'BAD_REQUEST', 'mode, symbol and side are required.');
    if (mode === 'real' && confirmed !== true) return fail(400, 'CONFIRMATION_REQUIRED', 'A real order needs the risk warning to be accepted first.');
    if (mode === 'real') expirePlans();
    const row = getRow(symbol), no = refusal(mode, row, side);
    if (no) return fail(409, ...no);
    const lv = levelsFor(side, row.price, row.atr);
    if (!lv) return fail(409, 'NO_LEVELS', 'Stop and targets cannot be calculated for this price.');
    const now = clock(), a = account(mode), id = randomUUID();
    const trade = { mode, symbol, name: row.name, side, score: row.score, aligned: row.aligned, triggers: row.triggers, source: row.source, ...lv, atr: row.atr, openedAt: now, signalId: openSignal(symbol)?.id ?? null };
    if (mode === 'demo') {
      const risk = round((a.equity * RULES.riskPct) / 100);
      /* (equity x 1%) / |entry - SL|. Exact when the market is quoted in the account currency. */
      write('demo', books.demo.trades, { type: 'OPEN', id, trade: { ...trade, status: 'OPEN', risk, size: risk / Math.abs(lv.entry - lv.sl), checkedTo: Math.floor(now / 1000), tp1Hit: false } });
    } else write('real', books.real.trades, { type: 'OPEN', id, trade: { ...trade, status: 'REVIEW', expiresAt: now + PLAN_MS } });
    if (trade.signalId) write('signals', signals.rows, { type: 'UPDATE', id: trade.signalId, patch: { [mode === 'demo' ? 'takenDemo' : 'reviewedReal']: true } });
    onChange();
    return { http: 200, body: mode === 'demo'
      ? { ok: true, route: 'PAPER', simulated: true, trade: books.demo.trades.get(id) }
      : { ok: true, route: 'MT5_REVIEW', id, expiresAt: now + PLAN_MS, plan: { symbol, side: side === 'LONG' ? 'BUY' : 'SELL', atr: row.atr, entry: lv.entry, sl: lv.sl, tp: lv.tp2, riskPct: RULES.riskPct },
          notice: 'Nothing was sent. The order is placed only after the MT5 review is confirmed.' } };
  }

  /** A plan nobody confirmed is over. One marked SENT stays: its outcome has to be cleared up. */
  function expirePlans() {
    const end = (t, s) => { write('real', books.real.trades, { type: 'UPDATE', id: t.id, patch: { status: s } }); onChange(); };
    for (const t of list('real')) {
      if (t.status === 'REVIEW' && clock() > t.expiresAt + 60_000) end(t, 'EXPIRED');
      /* The page closed while MT5 was answering. The MT5 book settles it (src/sniperwatch/host.ts); until then it counts. */
      if (t.status === 'SENT' && clock() > t.sentAt + 120_000) end(t, 'UNKNOWN');
    }
  }

  /** What the guarded MT5 review reported back. Records only; it can never cause an order. */
  function report({ id, status: s, ticket, price, lots, pnl, detail } = {}) {
    const t = books.real.trades.get(id);
    if (!t || !RESULTS.has(s)) return { http: 400, body: { ok: false, code: 'BAD_REQUEST' } };
    const from = { SENT: ['REVIEW'], ACKNOWLEDGED: ['SENT', 'UNKNOWN'], REJECTED: ['REVIEW', 'SENT', 'UNKNOWN'], UNKNOWN: ['SENT'], CANCELLED: ['REVIEW'], CLOSED: ['OPEN', 'UNKNOWN'] }[s];
    if (!from.includes(t.status) || (s === 'SENT' && clock() > t.expiresAt)) return { http: 409, body: { ok: false, code: 'WRONG_STATE', detail: `The trade is ${t.status}.` } };
    if (s === 'SENT') { const no = refusalForSend(t); if (no) return { http: 409, body: { ok: false, code: no[0], detail: no[1] } }; }
    const num = (v) => (Number.isFinite(v) ? v : undefined), patch = { status: s === 'ACKNOWLEDGED' ? 'OPEN' : s };
    if (s === 'SENT') patch.sentAt = clock();
    if (s === 'ACKNOWLEDGED') Object.assign(patch, { ticket: num(ticket), entry: num(price) ?? t.entry, lots: num(lots), openedAt: t.sentAt ?? clock() });
    if (s === 'CLOSED') { if (!Number.isFinite(pnl)) return { http: 400, body: { ok: false, code: 'BAD_REQUEST' } }; Object.assign(patch, { pnl, closedAt: clock(), reason: 'BROKER' }); }
    if (detail) patch.detail = text(detail, 240);
    write('real', books.real.trades, { type: 'UPDATE', id, patch });
    if (s === 'ACKNOWLEDGED' && t.signalId && signals.rows.has(t.signalId)) write('signals', signals.rows, { type: 'UPDATE', id: t.signalId, patch: { takenReal: true } });
    onChange();
    return { http: 200, body: { ok: true, trade: books.real.trades.get(id) } };
  }
  /* The limits again at the moment of sending: another tab may have traded since the review opened. */
  function refusalForSend(t) {
    if (isStopped()) return ['EMERGENCY_STOP', 'The emergency STOP is active.'];
    const a = account('real');
    return a.damaged ? ['JOURNAL_DAMAGED', 'The real journal cannot be read completely.'] : a.open.some((o) => o.id !== t.id) ? ['POSITION_OPEN', 'Another position is open.']
      : a.tradesToday >= RULES.maxTradesPerDay ? ['DAILY_LIMIT', 'Daily limit reached.'] : a.lossesToday >= RULES.maxLossesPerDay ? ['LOSS_LIMIT', 'Two losses today.'] : null;
  }

  function closePaper(t, price, reason) {
    const r = resultInR(t, price);
    write('demo', books.demo.trades, { type: 'UPDATE', id: t.id, patch: { status: 'CLOSED', exit: price, reason, r: round(r, 3), pnl: round(t.risk * r), closedAt: clock() } });
    onChange();
  }
  function closeDemo({ id } = {}) {
    const t = books.demo.trades.get(id);
    if (!t || !isOpen(t)) return { http: 409, body: { ok: false, code: 'NOT_OPEN' } };
    const row = getRow(t.symbol);
    if (!row || row.state !== 'LIVE') return { http: 409, body: { ok: false, code: 'PRICE_NOT_LIVE', detail: 'A paper position can only be closed at a live price.' } };
    closePaper(t, row.price, 'MANUAL');
    return { http: 200, body: { ok: true, trade: books.demo.trades.get(id) } };
  }

  /* ---- signal journal: taken and skipped ---- */
  const openSignal = (symbol) => [...signals.rows.values()].find((s) => s.symbol === symbol && s.outcome === null) || null;
  function finishSignal(s, outcome, price) { write('signals', signals.rows, { type: 'UPDATE', id: s.id, patch: { outcome, exit: price, r: round(resultInR(s, price), 3), endedAt: clock() } }); }

  /** Live tick from the feed. */
  function onPrice(symbol, price) {
    const bar = { open: price, high: price, low: price };
    for (const t of list('demo')) if (t.symbol === symbol && isOpen(t)) {
      if (!t.tp1Hit && (t.side === 'LONG' ? price >= t.tp1 : price <= t.tp1)) { write('demo', books.demo.trades, { type: 'UPDATE', id: t.id, patch: { tp1Hit: true } }); onChange(); }
      const x = exitFrom(t, bar);
      if (x) closePaper(t, x.price, x.reason);
    }
    const s = openSignal(symbol), x = s && exitFrom(s, bar);
    if (x) finishSignal(s, x.reason, x.price);
  }

  /** After each scan: record new signals, and follow open items through candles that passed while this server was off. */
  function onScan(rows, candlesOf) {
    const now = clock();
    const replay = (item, done) => {
      for (const c of candlesOf(item.symbol) || []) {
        if (c.time < item.checkedTo) continue; /* the candle of the entry itself is followed by ticks only */
        item.checkedTo = c.time + CANDLE_S;
        const x = exitFrom(item, c);
        if (x) return done(x);
      }
    };
    for (const t of list('demo')) if (isOpen(t)) replay(t, (x) => closePaper(t, x.price, x.reason));
    for (const s of [...signals.rows.values()]) if (s.outcome === null) {
      replay(s, (x) => finishSignal(s, x.reason, x.price));
      const row = getRow(s.symbol);
      if (s.outcome === null && now - s.openedAt > SIGNAL_LIFE_MS && row?.price > 0) finishSignal(s, 'EXPIRED', row.price);
    }
    for (const r of rows) {
      if (r.state !== 'LIVE' || r.signal === 'WAIT' || !r.levels || !(r.score >= LONG_AT || r.score <= SHORT_AT) || openSignal(r.symbol)) continue;
      const last = [...signals.rows.values()].filter((s) => s.symbol === r.symbol).pop();
      if (last && last.candleTime === r.candleTime) continue;
      write('signals', signals.rows, { type: 'OPEN', id: randomUUID(), trade: { symbol: r.symbol, name: r.name, side: r.signal, score: r.score, aligned: r.aligned, triggers: r.triggers, source: r.source, candleTime: r.candleTime,
        ...r.levels, openedAt: now, checkedTo: Math.floor(now / 1000), outcome: null, takenDemo: false, takenReal: false } });
    }
    expirePlans();
  }
  function signalSummary() {
    const all = [...signals.rows.values()], done = all.filter((s) => s.outcome);
    return { total: all.length, open: all.length - done.length, taken: all.filter((s) => s.takenDemo || s.takenReal).length, damaged: signals.damaged, expectancy: expectancyTable(done) };
  }
  const journal = (name, limit = 200) => {
    const n = Math.max(1, Math.min(1000, Number(limit) || 200));
    if (name === 'signals') return { name, summary: signalSummary(), rows: [...signals.rows.values()].slice(-n).reverse().map((s) => ({ ...s, decision: s.takenReal ? 'TAKEN REAL' : s.takenDemo ? 'TAKEN DEMO' : s.outcome ? 'SKIPPED' : 'NOT TAKEN YET' })) };
    return MODES.includes(name) ? { name, account: account(name), rows: list(name).slice(-n).reverse() } : null;
  };
  return { status, refusal, execute, report, closeDemo, onPrice, onScan, journal };
}

export function mountExecuteApi(app, execution) {
  const send = (res, out) => res.set('Cache-Control', 'no-store').status(out.http).json(out.body);
  const guarded = (fn) => (req, res) => { try { send(res, fn(req.body && typeof req.body === 'object' ? req.body : {})); } catch { send(res, { http: 503, body: { ok: false, code: 'JOURNAL_UNAVAILABLE', detail: 'The journal could not be written, so nothing was done.' } }); } };
  app.get('/api/execute/status', (_req, res) => send(res, { http: 200, body: execution.status() }));
  app.get('/api/execute/journal', (req, res) => { const j = execution.journal(String(req.query.name || 'signals'), req.query.limit); send(res, j ? { http: 200, body: j } : { http: 400, body: { ok: false, code: 'BAD_REQUEST' } }); });
  app.post('/api/execute', guarded(execution.execute));
  app.post('/api/execute/result', guarded(execution.report));
  app.post('/api/execute/close', guarded(execution.closeDemo));
}
