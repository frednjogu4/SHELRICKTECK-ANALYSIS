/*
 * The PC app without Exness reads a market the way the website does.
 *
 * On the website a Deriv market is read in the visitor's browser
 * (src/hostedscan.js) or by the Worker (cloudflare/worker.js). On the PC, while
 * Exness is not connected, the page asks the PC's own server (server/app.js).
 * Until November 2026 that server made its reading from whatever candles the
 * feed held, the three forming ones included, so the PC and the website showed
 * different scores and levels for the same market at the same minute.
 *
 * The server now makes the reading of the last 5-minute close as well
 * (server/lib/closedcandles.js). These tests give the three places the same
 * candles and compare what they answer.
 *
 * One state is answered differently on purpose. For a market that has just
 * resumed after a pause the Worker passes on the reading from before the pause,
 * marked candle_current:false, and the website's page withholds it. The PC
 * server withholds it itself, because the PC is where an order ticket is filled
 * from a reading. What the person sees is the same row in both places.
 *
 * Candle values are fixtures. No assertion expects a particular signal,
 * direction or level: readings are compared with each other.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, configFromEnv, authenticatedFetch as fetch } from '../../server/tests/helpers/authenticated-api.mjs';
import { createStore } from '../../server/lib/store.js';
import { createReadOnlyWorker } from '../../cloudflare/worker.js';
import { buildDerivReading, resumedReading, SCAN_TIMEFRAMES, SCAN_CANDLES, GATE_CONTEXT } from '../../src/hostedscan.js';
import { normalizeCandles } from '../../src/derivhistory.js';
import { DERIV_INSTRUMENTS, derivCandleRows, basePriceFor } from './helpers/market-fixtures.mjs';

const DERIV_SYMBOLS = DERIV_INSTRUMENTS.map((instrument) => instrument.s);
const codeOf = (symbol) => DERIV_INSTRUMENTS.find((instrument) => instrument.s === symbol).deriv;

/* One moment for all three places, so that none of them reads a later candle than another:
   2 minutes 10 seconds after a 5-minute close. */
const NOW_SEC = Math.floor(Date.now() / 1000 / 300) * 300 + 130;
const LAST_CLOSE = NOW_SEC - 130;
const fixtureRows = (symbol, granularity, count = SCAN_CANDLES) => derivCandleRows({ count, granularity, end: NOW_SEC, base: basePriceFor(codeOf(symbol)) });
/* The signal gates' 15-minute context (240 candles) every place asks for besides 1m / 5m / 1h. */
const [CONTEXT_KEY, CONTEXT_SEC, CONTEXT_COUNT] = GATE_CONTEXT;
/* A market that drifts one way with a slow and a fast wave on it, written from the newest candle back
   (k candles before it), so that every timeframe sees the same shape. Chosen so that the reading is a
   BUY (side +1) or a SELL (side −1) that passes all four signal gates (1m/5m/15m aligned, within
   1.5×ATR of the 15m EMA 200, structural reward:risk ≥ 1.5), with an entry, a stop and targets; the
   test that uses it checks that direction first, so that it cannot turn into a comparison of two
   WAITs. Its prices depend on the position of a candle in the series only, not on the time of the run. */
const RUNNING = { drift: 0.000115, slow: 0.017, period: 125, phase: 3.86, fast: 0.0074, fastPeriod: 5.55 };
/* The same family, chosen so that the candles left from before a 40-minute pause read a gated BUY. */
const BEFORE_PAUSE = { drift: 0.000104, slow: 0.01877, period: 121.53, phase: 1.424, fast: 0.00544, fastPeriod: 22 };
const trendPrice = (side, k, w = RUNNING) => 100 * Math.exp(side * (-w.drift * k + w.slow * Math.sin(k / w.period * 2 * Math.PI + w.phase) + w.fast * Math.sin(k / w.fastPeriod * 2 * Math.PI)));
function trendRows(granularity, side, count = SCAN_CANDLES, w = RUNNING) {
  const newest = Math.floor(NOW_SEC / granularity) * granularity;
  const rows = [];
  for (let i = 0; i < count; i++) {
    const k = count - 1 - i, open = trendPrice(side, k + 1, w), close = trendPrice(side, k, w);
    rows.push({ epoch: newest - k * granularity, open, high: Math.max(open, close) * 1.0002, low: Math.min(open, close) * 0.9998, close });
  }
  return rows;
}
/* The candle sets a browser reads: 1m / 5m / 1h and the 15m gate context. */
const browserSets = (symbol) => Object.assign(
  Object.fromEntries(SCAN_TIMEFRAMES.map(([key, granularity]) => [key, normalizeCandles(rowsFor(symbol, granularity))])),
  { [CONTEXT_KEY]: normalizeCandles(rowsFor(symbol, CONTEXT_SEC, CONTEXT_COUNT)) });
/* The candles all three places are given; a test may put a market of its own writing here. */
const written = new Map();
const rowsFor = (symbol, granularity, count = SCAN_CANDLES) => (written.has(symbol) ? written.get(symbol)(granularity, count) : fixtureRows(symbol, granularity, count));

/* What a reading says about the market. Everything else in an answer is about the answer (where it was made, when, by which route). */
const READING = ['symbol', 'signal', 'bias', 'confidence', 'entry', 'stop_loss', 'tp1', 'tp2', 'rrr', 'price', 'mtf_signal', 'votes',
  'wait_reason', 'wait_detail', 'data_ok', 'latest_candle_time', 'candle_close', 'candle_current'];
const reading = (answer) => Object.fromEntries(READING.map((key) => [key, answer[key]]));

let folder, server, base;
before(async () => {
  folder = mkdtempSync(join(tmpdir(), 'aurum-pc-reading-'));
  const config = Object.assign(configFromEnv({ ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '', PERPLEXITY_API_KEY: '' }), { apiKey: '', backtestRatePerMin: 100000 });
  /* The PC server's own feed (server/lib/derivfeed.js) hands on Deriv's rows in this shape. */
  const feed = {
    symbols: Object.fromEntries(DERIV_INSTRUMENTS.map((instrument) => [instrument.s, instrument.deriv])),
    fetchCandles: async (symbol, granularity, count) => rowsFor(symbol, granularity, count || SCAN_CANDLES)
      .map((c) => ({ time: c.epoch, open: +c.open, high: +c.high, low: +c.low, close: +c.close, volume: 0 }))
  };
  const app = createApp({ store: createStore(join(folder, 'store.json')), config, feed });
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = 'http://127.0.0.1:' + server.address().port;
});
after(() => {
  if (server) server.close();
  if (folder) rmSync(folder, { recursive: true, force: true });
});

const pc = async (path, body) => (await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();

/* The real Worker code behind the same candles. A new Worker for every request, so that none answers
   from the copy of a series it took for an earlier test. */
const allow = { limit: async () => ({ success: true }) };
const cloud = async (path, body) => {
  const worker = createReadOnlyWorker({
    requestImpl: async (payload) => ({ candles: rowsFor(DERIV_INSTRUMENTS.find((instrument) => instrument.deriv === payload.ticks_history).s, payload.granularity, payload.count || SCAN_CANDLES) }),
    fetchImpl: async () => { throw new Error('no other provider is part of this test'); },
    log: () => {}
  });
  return (await worker.fetch(new Request('https://aurum-test.workers.dev' + path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
  }), { AURUM_SIGNAL_LIMITER: allow, AURUM_MARKET_LIMITER: allow })).json();
};

for (const symbol of DERIV_SYMBOLS) {
  test(`${symbol}: the PC server, the Worker and the browser make the same reading from the same candles`, async () => {
    const inBrowser = reading(buildDerivReading(symbol, browserSets(symbol), NOW_SEC * 1000));

    const fromPcScan = (await pc('/api/signals/scan', { symbols: [symbol] })).results[0];
    assert.equal(fromPcScan.error, undefined, fromPcScan.detail);
    const fromWorkerScan = (await cloud('/api/signals/scan', { symbols: [symbol] })).results[0];
    assert.equal(fromWorkerScan.error, undefined, fromWorkerScan.detail);
    assert.deepEqual(reading(fromPcScan), inBrowser, 'PC server scan against the browser');
    assert.deepEqual(reading(fromPcScan), reading(fromWorkerScan), 'PC server scan against the Worker');

    /* The full analysis of the PC server (no AI key: the technical decision) is the same reading again. */
    const fromPcAnalysis = await pc('/api/signals/analyze', { symbol, force: true });
    assert.equal(fromPcAnalysis.error, undefined, fromPcAnalysis.detail);
    assert.equal(fromPcAnalysis.model, 'technical');
    assert.deepEqual(reading(fromPcAnalysis), inBrowser, 'PC server analysis against the browser');

    /* It is the reading of the last 5-minute close, and it says so. */
    assert.equal(fromPcScan.candle_close, LAST_CLOSE);
    assert.equal(fromPcScan.candle_current, true);
    assert.equal(fromPcScan.latest_candle_time, LAST_CLOSE + 120, 'the newest candle of the feed, still forming');
    assert.equal(fromPcScan.tf, fromWorkerScan.tf);
    assert.equal(fromPcScan.model, fromWorkerScan.model);
  });
}

for (const [direction, side] of [['BUY', 1], ['SELL', -1]]) {
  test(`a ${direction} with its entry, stop and targets is the same in all three places`, async () => {
    written.set('EUR/USD', (granularity, count) => trendRows(granularity, side, count));
    try {
      const built = buildDerivReading('EUR/USD', browserSets('EUR/USD'), NOW_SEC * 1000);
      const inBrowser = reading(built);
      assert.equal(inBrowser.signal, direction, 'the fixture no longer reads ' + direction);
      /* ...because every signal gate passed, on the same frames everywhere (Phase 1, SIG-01). */
      assert.equal(built.gates.actionable, true);
      assert.equal(built.gates.verdict, direction);
      assert.ok(built.rrr >= 1.5, 'structural reward:risk ' + built.rrr);
      for (const level of ['entry', 'stop_loss', 'tp1', 'tp2']) assert.ok(inBrowser[level] > 0, level);

      const fromPcScan = (await pc('/api/signals/scan', { symbols: ['EUR/USD'] })).results[0];
      const fromPcAnalysis = await pc('/api/signals/analyze', { symbol: 'EUR/USD', force: true });
      const fromWorkerScan = (await cloud('/api/signals/scan', { symbols: ['EUR/USD'] })).results[0];
      const fromWorkerAnalysis = await cloud('/api/signals/analyze', { symbol: 'EUR/USD' });
      assert.deepEqual(reading(fromPcScan), inBrowser);
      assert.deepEqual(reading(fromPcAnalysis), inBrowser);
      assert.deepEqual(reading(fromWorkerScan), inBrowser);
      assert.deepEqual(reading(fromWorkerAnalysis), inBrowser);
      for (const answer of [fromPcScan, fromWorkerScan, fromWorkerAnalysis]) assert.deepEqual(answer.gates, built.gates, 'the same gate record in every place');

      /* The entry is the close of the last finished 1-minute candle: the two forming minutes are not in it. */
      const minutes = rowsFor('EUR/USD', 60);
      assert.equal(fromPcScan.price, minutes.filter((row) => row.epoch + 60 <= LAST_CLOSE).at(-1).close);
      assert.notEqual(fromPcScan.price, minutes.at(-1).close);
    } finally {
      written.delete('EUR/USD');
    }
  });
}

test('the Gold monitor\'s request (technical only) gets the same reading as the website\'s', async () => {
  const fromPc = await pc('/api/signals/analyze', { symbol: 'XAU/USD', force: true, technicalOnly: true, withNews: false });
  const fromWorker = await cloud('/api/signals/analyze', { symbol: 'XAU/USD', force: true, technicalOnly: true, withNews: false });
  assert.equal(fromPc.error, undefined, fromPc.detail);
  assert.deepEqual(reading(fromPc), reading(fromWorker));
  assert.equal(fromPc.timeframe, fromWorker.timeframe);
  assert.equal(fromPc.data_source, fromWorker.data_source);
  assert.equal(fromPc.candle_close, LAST_CLOSE);
});

test('a market that has just resumed after a pause: the PC server hands out no reading, and its row is the one the website shows', async () => {
  /* A rising market, a BUY while it runs, with nothing traded in the 40 minutes before the newest candle. */
  written.set('EUR/USD', (granularity, count) => {
    const newest = Math.floor(NOW_SEC / granularity) * granularity;
    return trendRows(granularity, 1, count, BEFORE_PAUSE).filter((row) => row.epoch >= newest || row.epoch < newest - 2400);
  });
  try {
    const sets = browserSets('EUR/USD');
    /* The rule still makes a BUY with an entry, a stop and targets of those candles, and marks it: not current. */
    const marked = buildDerivReading('EUR/USD', sets, NOW_SEC * 1000);
    assert.equal(marked.signal, 'BUY', 'the fixture no longer reads BUY before the pause: the test needs a signal to withhold');
    for (const level of ['entry', 'stop_loss', 'tp1', 'tp2']) assert.ok(marked[level] > 0, level);
    assert.equal(marked.candle_current, false);
    assert.ok(LAST_CLOSE - marked.candle_close >= 2400, 'its close is from before the pause');

    /* The Worker passes that reading on with its mark. The website's page shows this row in its place. */
    const fromWorker = (await cloud('/api/signals/scan', { symbols: ['EUR/USD'] })).results[0];
    assert.deepEqual(reading(fromWorker), reading(marked));
    const onTheWebsite = resumedReading(fromWorker);

    /* The PC server sends that row itself. */
    const fromPcScan = (await pc('/api/signals/scan', { symbols: ['EUR/USD'] })).results[0];
    const answers = [
      ['scan', fromPcScan],
      ['analysis', await pc('/api/signals/analyze', { symbol: 'EUR/USD', force: true })],
      ['six roles', await pc('/api/pipeline/analyze', { symbol: 'EUR/USD' })]
    ];
    for (const [name, answer] of answers) {
      for (const field of ['symbol', 'error', 'data_state', 'detail', 'source', 'data_source', 'latest_candle_time']) assert.equal(answer[field], onTheWebsite[field], name + ': ' + field);
      assert.equal(answer.candle_current, false, name);
      assert.equal(answer.candle_close, marked.candle_close, name);
      for (const field of ['signal', 'bias', 'confidence', 'entry', 'stop_loss', 'tp1', 'tp2', 'rrr', 'price', 'mtf_signal', 'votes', 'pipeline']) {
        assert.equal(field in answer, false, name + ' carries no ' + field);
      }
    }
  } finally {
    written.delete('EUR/USD');
  }
});
