import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, configFromEnv, authenticatedFetch } from '../../server/tests/helpers/authenticated-api.mjs';
import { createStore } from '../../server/lib/store.js';
import { DERIV_CODE_MAP } from '../../server/lib/symbols.js';
import { hasCompleteTradePlan, splitBestPick, isDailyReading, dailyBarText } from '../../src/bestpick.js';
import { signalState, currentFallbackReading, summarizeReadings } from '../../src/hostedscan.js';

/* ================================================================
 * Data → API → dashboard, with the page's OWN functions.
 *
 * The server is the real one (server/app.js) on a generated provider, and the
 * readings it returns are passed through the functions the page uses to decide
 * what the Markets table, the Command Centre best-pick panel and the Gold card
 * show (src/bestpick.js, src/hostedscan.js). Nothing here fabricates a reading:
 * every assertion is about what the app would display for these exact bytes.
 * ================================================================ */

const FX = ['EUR/USD', 'GBP/USD', 'USD/JPY', 'AUD/USD', 'USD/CHF', 'USD/CAD', 'NZD/USD', 'EUR/JPY'].filter((s) => DERIV_CODE_MAP[s]);
const MS_TIMEFRAMES = [['D1', 86400, 400], ['H4', 14400, 400], ['H1', 3600, 600], ['M15', 900, 400], ['M5', 300, 400], ['M1', 60, 400]];

function bars(code, granularity, count) {
  const nowSec = Math.floor(Date.now() / 1000);
  const newest = Math.floor(nowSec / granularity) * granularity;
  const seed = code.split('').reduce((s, c) => s + c.charCodeAt(0), 0);
  const out = [];
  let price = 1 + (seed % 89) / 1000;
  for (let k = count - 1; k >= 0; k--) {
    const time = newest - k * granularity;
    price *= 1 + 0.0005 * Math.sin((time / 60 + seed) / 7);
    const close = price * (1 + 0.0002 * Math.sin(time / 300));
    /* The shape lib/candlevalidation.js hands on: time in epoch seconds, OHLC numbers, volume. */
    out.push({
      time,
      open: Number(price.toFixed(5)),
      high: Number((Math.max(price, close) * 1.0003).toFixed(5)),
      low: Number((Math.min(price, close) * 0.9997).toFixed(5)),
      close: Number(close.toFixed(5)),
      volume: 0
    });
  }
  return out;
}

async function startApp({ latencyMs = 0, scanDeadlineMs = 22000, hang = [] } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'flow-'));
  const config = Object.assign(configFromEnv({}), {
    apiKey: '', backtestRatePerMin: 100000, localScanRatePerMin: 100000, localHistoryRatePerMin: 100000, scanDeadlineMs
  });
  const fetchCandles = async (symbol, granularity, count) => {
    if (hang.includes(symbol)) return new Promise(() => {});   /* never answers: the deadline is what answers */
    if (latencyMs) await new Promise((r) => setTimeout(r, latencyMs));
    return bars(DERIV_CODE_MAP[symbol] || symbol, granularity, count);
  };
  const app = createApp({
    store: createStore(join(folder, 'store.json')),
    config,
    feed: { symbols: DERIV_CODE_MAP, fetchCandles }
  }).listen(0, '127.0.0.1');
  await new Promise((resolve) => app.once('listening', resolve));
  const base = 'http://127.0.0.1:' + app.address().port;
  const post = (path, body) => authenticatedFetch(base + path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
  });
  return { app, post };
}

const stop = (app) => { app.close(); app.closeAllConnections?.(); };

test('every Market State timeframe is served closed, ordered candles the matrix can analyse', async () => {
  const { app, post } = await startApp();
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    for (const [label, granularity, count] of MS_TIMEFRAMES) {
      const res = await post('/api/history/candles', { sym: 'EUR/USD', granularity, count, across_closures: true });
      assert.equal(res.status, 200, label + ' history is served');
      const { candles } = await res.json();
      assert.ok(Array.isArray(candles) && candles.length >= 60, label + ' has at least the 60 closed candles the matrix requires, got ' + (candles && candles.length));
      const times = candles.map((c) => Number(c.time));
      assert.ok(times.every((t, i) => i === 0 || t > times[i - 1]), label + ' candles are strictly ordered in time');
      assert.ok(times.every((t) => t <= nowSec + 1), label + ' candles carry no future timestamp');
      const newest = times[times.length - 1];
      /* Deriv returns the candle that is still forming as the newest row; closedcandles.js drops it before
         any reading. Every earlier candle must be closed, and the newest may only be the current bucket. */
      const bucket = Math.floor(nowSec / granularity) * granularity;
      assert.ok(newest === bucket || newest + granularity <= nowSec,
        label + ' newest candle is either closed or the bucket forming now (start ' + newest + ', bucket ' + bucket + ')');
      assert.ok(times.slice(0, -1).every((t) => t + granularity <= nowSec), label + ' every earlier candle has closed');
      for (const c of candles) {
        assert.ok([c.open, c.high, c.low, c.close].every(Number.isFinite), label + ' OHLC are finite numbers');
        assert.ok(c.high >= Math.max(c.open, c.close) && c.low <= Math.min(c.open, c.close), label + ' high/low bound open/close');
      }
    }
  } finally { stop(app); }
});

test('the scan the page receives renders a label for every market through the page\'s own functions', async () => {
  const { app, post } = await startApp();
  try {
    const res = await post('/api/signals/scan', { symbols: FX });
    assert.equal(res.status, 200);
    const body = await res.json();
    const rows = body.results;
    assert.equal(rows.length, FX.length);

    for (const row of rows) {
      if (row.error) {
        assert.ok(String(row.detail || '').length > 0, row.symbol + ' failed with a reason the cell can show');
        assert.equal(row.signal, undefined, row.symbol + ' has no signal when it failed');
        continue;
      }
      /* src/main.js signalCellFor(): BUY/SELL need a complete plan, otherwise the cell words the wait. */
      if (row.signal === 'BUY' || row.signal === 'SELL') {
        assert.ok(hasCompleteTradePlan(row), row.symbol + ' ' + row.signal + ' carries an entry, a stop on the right side and a target on the right side');
      } else {
        assert.equal(row.signal, 'WAIT');
        assert.ok(String(row.votes || '').length > 0, row.symbol + ' WAIT explains itself with timeframe votes');
        /* The API keeps the structural levels it measured, and the page must not offer them as a plan:
           src/main.js shows entry/stop/TP only for a BUY or SELL (Markets table, Sniper tables, detail). */
        assert.equal(hasCompleteTradePlan(row), false, row.symbol + ' WAIT is not a trade plan in the panel\'s own terms');
      }
      assert.ok(Number.isFinite(Number(row.latest_candle_time)) && Number(row.latest_candle_time) > 0, row.symbol + ' carries the candle time its reading belongs to');
      assert.equal(isDailyReading(row), false, row.symbol + ' is a live reading, not a daily index reading');
    }

    /* The Command Centre's best-pick panel takes the same rows: it offers a reading only when that reading
       is a complete, internally consistent plan, and otherwise offers nothing (the panel then says so). */
    const live = rows.filter((r) => !r.error);
    const pick = splitBestPick(live);
    const complete = live.filter((r) => hasCompleteTradePlan(r) && (r.signal === 'BUY' || r.signal === 'SELL'));
    if (complete.length) {
      assert.ok(pick.live, 'a complete directional plan among the readings is offered as the best pick');
      assert.ok(hasCompleteTradePlan(pick.live), 'the offered reading has a complete plan in the panel\'s own terms');
      assert.ok(pick.live.signal === 'BUY' || pick.live.signal === 'SELL', 'the pick is directional');
      assert.ok(live.includes(pick.live), 'the pick is one of the readings the scan returned');
      assert.equal(typeof dailyBarText(pick.live), 'string');
    } else {
      assert.ok(!pick.live, 'no complete directional plan among the readings means no pick, rather than a withheld one');
      for (const row of rows.filter((r) => r.signal === 'WAIT')) {
        assert.ok(String(row.wait_detail || row.votes || '').length > 0, row.symbol + ': the panel can say why nothing is offered');
      }
    }

    /* The Markets page status line counts states from the same rows. */
    const summary = summarizeReadings(rows.map((r) => (r.error ? currentFallbackReading(r, Date.now()) : r)));
    assert.equal(summary.total, rows.length, 'every row is accounted for in the status line');
    assert.ok(signalState(rows[0]) === '', 'a PC reading has no hosted data_state; the table falls back to its own wording');
  } finally { stop(app); }
});

test('a partial scan still labels every market: completed rows read, the rest say why', async () => {
  const stuck = FX.slice(4);
  const { app, post } = await startApp({ scanDeadlineMs: 300, hang: stuck });
  try {
    const res = await post('/api/signals/scan', { symbols: FX });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.partial, true, 'the answer says it is partial');
    assert.equal(body.results.length, FX.length, 'no market disappeared from the answer');
    const late = body.results.filter((r) => r.error === 'DATA_TIMEOUT');
    assert.equal(late.length, stuck.length, 'exactly the markets that never answered are named');
    for (const row of late) {
      assert.match(String(row.detail), /still loading/i);
      assert.equal(hasCompleteTradePlan(row), false, 'a timed-out market never presents a trade plan');
    }
    const done = body.results.filter((r) => !r.error);
    assert.equal(done.length, FX.length - stuck.length, 'the markets that finished keep their reading');
    const pick = splitBestPick(done);
    assert.ok(Array.isArray(pick.liveSide) && pick.liveSide.length >= done.length, 'the readings that arrived are still ranked');
    if (pick.live) assert.ok(hasCompleteTradePlan(pick.live) && ['BUY', 'SELL'].includes(pick.live.signal), 'a pick is only offered when it is a complete directional plan');
  } finally { stop(app); }
});

test('the analysis API the Gold card reads carries the fields it reads, on fresh candles', async () => {
  const { app, post } = await startApp();
  try {
    /* Exactly the call the Gold card makes: its own symbol, technical only, no news. */
    const res = await post('/api/signals/analyze', { symbol: 'XAU/USD', force: true, technicalOnly: true, withNews: false });
    assert.equal(res.status, 200);
    const j = await res.json();
    for (const key of ['signal', 'bias', 'latest_candle_time', 'candle_close', 'candle_current', 'votes', 'maStrategy', 'strength', 'gates']) {
      assert.ok(key in j, 'the response carries ' + key + ', which the Gold card reads');
    }
    assert.match(String(j.signal), /^(BUY|SELL|WAIT)$/);
    assert.equal(j.candle_current, true, 'the reading belongs to a finished 5-minute candle');
    const ageSec = Math.floor(Date.now() / 1000) - Number(j.latest_candle_time);
    assert.ok(ageSec >= 0 && ageSec < 180, 'the newest 1-minute candle is current (' + ageSec + 's old)');
    if (j.signal === 'BUY' || j.signal === 'SELL') {
      assert.ok(hasCompleteTradePlan(j), 'a BUY/SELL from the analysis API is a complete, internally consistent plan');
    } else {
      assert.equal(j.signal, 'WAIT');
      assert.equal(hasCompleteTradePlan(j), false, 'a WAIT from the analysis API is not a complete plan');
      assert.ok(String(j.wait_reason || j.rationale || j.votes || '').length > 0, 'a WAIT says why');
    }
  } finally { stop(app); }
});
