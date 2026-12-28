import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, configFromEnv, authenticatedFetch } from './helpers/authenticated-api.mjs';
import { createStore } from '../lib/store.js';
import { DERIV_CODE_MAP } from '../lib/symbols.js';

/* ================================================================
 * Scan deadline (fixes: a slow provider lost the WHOLE scan).
 *
 * The page asks /api/signals/scan with a 30 s deadline of its own and renders
 * nothing at all when that deadline passes, so every market vanished from the
 * scanner at once. The route now answers by its own deadline and says, market by
 * market, which readings are still loading — nothing is estimated, a timed-out
 * market carries no signal, levels or confidence.
 * ================================================================ */

const SYMBOLS = ['EUR/USD', 'GBP/USD', 'USD/JPY', 'AUD/USD', 'USD/CHF', 'USD/CAD', 'NZD/USD', 'EUR/JPY'].filter((s) => DERIV_CODE_MAP[s]);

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
    out.push({
      epoch: time,
      open: Number(price.toFixed(5)),
      high: Number((Math.max(price, close) * 1.0003).toFixed(5)),
      low: Number((Math.min(price, close) * 0.9997).toFixed(5)),
      close: Number(close.toFixed(5))
    });
  }
  return out;
}

function appWith({ latencyMs = 0, scanDeadlineMs, hang = [] }) {
  const folder = mkdtempSync(join(tmpdir(), 'scan-deadline-'));
  const config = Object.assign(configFromEnv({}), {
    apiKey: '', backtestRatePerMin: 100000, localScanRatePerMin: 100000, scanDeadlineMs
  });
  const fetchCandles = async (symbol, granularity, count) => {
    /* A hanging provider is the one failure the deadline exists for, and it does not depend on how
       fast the machine running the test is: these markets never answer at all. */
    if (hang.includes(symbol)) return new Promise(() => {});
    if (latencyMs) await new Promise((r) => setTimeout(r, latencyMs));
    return bars(DERIV_CODE_MAP[symbol] || symbol, granularity, count);
  };
  const app = createApp({
    store: createStore(join(folder, 'store.json')),
    config,
    feed: { symbols: DERIV_CODE_MAP, fetchCandles }
  }).listen(0, '127.0.0.1');
  return app;
}

async function scan(app, symbols) {
  const base = 'http://127.0.0.1:' + app.address().port;
  const res = await authenticatedFetch(base + '/api/signals/scan', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ symbols })
  });
  return { status: res.status, body: await res.json() };
}

test('a scan slower than the deadline answers with the rows it has and names the rest', async () => {
  /* Four markets answer at once, four never answer at all: the deadline — not the machine's speed —
     decides which rows come back read and which come back named. */
  const stuck = SYMBOLS.slice(4);
  const app = appWith({ scanDeadlineMs: 300, hang: stuck });
  await new Promise((r) => app.once('listening', r));
  try {
    const started = Date.now();
    const { status, body } = await scan(app, SYMBOLS);
    const elapsed = Date.now() - started;
    assert.equal(status, 200, 'the scan answers instead of hanging');
    assert.ok(elapsed < 5000, 'the answer arrived at its deadline instead of waiting for a provider that never answers: ' + elapsed + 'ms');
    assert.equal(body.results.length, SYMBOLS.length, 'every requested market is accounted for');
    assert.equal(body.partial, true);
    assert.equal(body.timed_out, stuck.length, 'exactly the markets that never answered are named');
    assert.equal(body.deadline_ms, 300);
    const late = body.results.filter((r) => r.error === 'DATA_TIMEOUT');
    for (const row of late) {
      assert.ok(row.detail && /still loading/i.test(row.detail), 'the row says why it has no reading');
      for (const key of ['signal', 'entry', 'stop_loss', 'tp1', 'tp2', 'confidence', 'rrr']) {
        assert.equal(row[key], undefined, 'a timed-out market invents no ' + key);
      }
    }
    const read = body.results.filter((r) => !r.error);
    assert.equal(read.length, SYMBOLS.length - stuck.length, 'the markets that did finish keep their reading');
    for (const row of read) {
      assert.match(String(row.signal), /^(BUY|SELL|WAIT)$/);
      assert.equal(row.error, undefined);
    }
  } finally {
    app.close();
    app.closeAllConnections?.();
  }
});

test('a scan inside the deadline is unchanged: no partial flag, every market read', async () => {
  const app = appWith({ latencyMs: 5, scanDeadlineMs: 22000 });
  await new Promise((r) => app.once('listening', r));
  try {
    const { status, body } = await scan(app, SYMBOLS);
    assert.equal(status, 200);
    assert.equal(body.partial, undefined, 'a complete scan is not labelled partial');
    assert.equal(body.timed_out, undefined);
    assert.equal(body.deadline_ms, 22000);
    assert.equal(body.results.filter((r) => r.error).length, 0, 'no market failed');
  } finally {
    app.close();
    app.closeAllConnections?.();
  }
});
