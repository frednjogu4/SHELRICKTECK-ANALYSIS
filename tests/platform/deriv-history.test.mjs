/*
 * Candle history client of the cloud viewer (src/derivhistory.js).
 *
 * The cloud viewer analyses the Deriv-backed markets in the browser, so this
 * client is what stands between a visitor and "No data". The tests check the
 * transport: which market code is requested for which instrument, that one
 * connection carries a whole scan, that answers are matched by req_id, and
 * what happens when the feed fails, refuses or stays silent.
 *
 * The socket is a stand-in driven by the test; nothing reaches the network.
 * Candle values are fixtures and no assertion looks at an analysis result.
 *
 * Deriv is asked for candles in three places: by this client, by the
 * Cloudflare Worker and by the PC's server (server/lib/derivfeed.js). The
 * tests about the two kinds of request (with and without a start) cover all
 * three, so that the Market state view reads the same candles everywhere.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCandleClient, normalizeCandles, normalizeTicks, isFeedFailure, ttlFor, sameCandle, CandleError, GRANULARITIES } from '../../src/derivhistory.js';
import { DERIV_PUBLIC_URL } from '../../src/marketdata.js';
import { createReadOnlyWorker } from '../../cloudflare/worker.js';
import { strictCandleSeries } from '../../server/lib/signalcontract.js';
import { createCandleFetcher } from '../../server/lib/derivfeed.js';
import { createApp, configFromEnv, authenticatedFetch as fetch } from '../../server/tests/helpers/authenticated-api.mjs';
import { createStore } from '../../server/lib/store.js';
import { DERIV_INSTRUMENTS, INDEX_INSTRUMENTS, derivCandleRows, basePriceFor, fakeSocketClass, nowSec } from './helpers/market-fixtures.mjs';

const SCAN_GRANULARITIES = [60, 300, 3600];
/* Shared by a fake feed and its expectations so a real minute boundary cannot change the expected candle. */
const FIXTURE_END = 1_800_000_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A feed that answers every candle request on the next macrotask with that market's fixture series. */
function answeringFeed({ end, ...options } = {}) {
  return fakeSocketClass({
    ...options,
    onRequest: (socket, message) => setTimeout(() => socket.reply({
      msg_type: 'candles', req_id: message.req_id, echo_req: message,
      candles: derivCandleRows({ count: message.count, granularity: message.granularity, end, base: basePriceFor(message.ticks_history) })
    }), 0)
  });
}

/** A clock the test moves by hand. */
function manualClock(start = 1_800_000_000_000) {
  let t = start;
  return { now: () => t, advance: (ms) => { t += ms; } };
}

/* ---------------------------------------------------------------- the 20 instruments */

test('the instruments of the "No data" report are the 20 built-in markets with a Deriv public feed', () => {
  assert.deepEqual(DERIV_INSTRUMENTS.map((instrument) => instrument.s).sort(), [
    'AUD/USD', 'BOOM 1000', 'BTC/USD', 'CRASH 1000', 'ETH/USD', 'EUR/GBP', 'EUR/JPY', 'EUR/USD', 'GBP/JPY', 'GBP/USD',
    'NZD/USD', 'STEP', 'USD/CAD', 'USD/CHF', 'USD/JPY', 'VOL 100', 'VOL 25', 'VOL 75', 'XAG/USD', 'XAU/USD'
  ]);
  assert.equal(new Set(DERIV_INSTRUMENTS.map((instrument) => instrument.deriv)).size, 20, 'every instrument has its own Deriv market code');
  for (const instrument of DERIV_INSTRUMENTS) assert.match(instrument.deriv, /^[A-Za-z0-9_]{2,32}$/, instrument.s);
});

for (const instrument of DERIV_INSTRUMENTS) {
  test(`${instrument.s}: 1m, 5m and 1h candles are requested as ${instrument.deriv} and come back validated`, async () => {
    const { FakeSocket, sockets } = answeringFeed({ end: FIXTURE_END });
    const client = createCandleClient({ WebSocketImpl: FakeSocket, lingerMs: 5 });
    try {
      const series = await Promise.all(SCAN_GRANULARITIES.map((granularity) => client.fetchCandles(instrument.s, granularity, 120)));
      assert.equal(sockets.length, 1, 'one connection for the three series');
      assert.equal(sockets[0].url, DERIV_PUBLIC_URL);
      assert.deepEqual(sockets[0].sent.map((message) => message.ticks_history), [instrument.deriv, instrument.deriv, instrument.deriv]);
      assert.deepEqual(sockets[0].sent.map((message) => message.granularity), SCAN_GRANULARITIES);
      for (const message of sockets[0].sent) {
        assert.deepEqual(Object.keys(message).sort(), ['count', 'end', 'granularity', 'req_id', 'style', 'ticks_history'], 'a public, read-only history request and nothing else');
        assert.equal(message.style, 'candles');
        assert.equal(message.end, 'latest');
        assert.equal(message.count, 120);
      }
      for (const [index, candles] of series.entries()) {
        assert.equal(candles.length, 120);
        const expected = derivCandleRows({ count: 120, granularity: SCAN_GRANULARITIES[index], end: FIXTURE_END, base: basePriceFor(instrument.deriv) });
        assert.deepEqual(candles.at(-1), { time: expected.at(-1).epoch, open: expected.at(-1).open, high: expected.at(-1).high, low: expected.at(-1).low, close: expected.at(-1).close, volume: 0 });
      }
    } finally { client.close(); }
  });
}

test('shared strict candle boundary preserves absent versus explicitly zero volume and rejects a corrupt whole series', () => {
  const rows=derivCandleRows({count:3,granularity:60,end:FIXTURE_END});
  assert.equal(strictCandleSeries(rows.map(r=>({...r,time:r.epoch}))).volume,'unavailable');assert.equal(normalizeCandles(rows,{preserveVolume:true})[0].volume,null);assert.equal(normalizeCandles(rows)[0].volume,0);assert.equal(normalizeCandles(rows)[0].volumeAvailable,false);
  const zeros=rows.map(r=>({...r,volume:0}));assert.equal(strictCandleSeries(zeros.map(r=>({...r,time:r.epoch}))).volume,'zero');assert.equal(normalizeCandles(zeros)[0].volumeAvailable,true);
  assert.equal(strictCandleSeries(zeros.map((r,i)=>({...r,time:r.epoch,volume:i===1?2:0}))).volume,'provided');assert.deepEqual(normalizeCandles([...rows,rows.at(-1)]),[]);assert.deepEqual(normalizeCandles(rows.map((r,i)=>i===1?{...r,volume:-1}:r)),[]);
});

test('public quote-tick history is normalized and requested read-only for volume proxies', async () => {
  const { FakeSocket, sockets } = fakeSocketClass({
    onRequest: (socket, message) => setTimeout(() => socket.reply({
      msg_type: 'history', req_id: message.req_id,
      history: { times: [1800000000, 1800000001, 1800000001], prices: ['4000.1', 4000.2, 4000.15] }
    }), 0)
  });
  const client = createCandleClient({ WebSocketImpl: FakeSocket, lingerMs: 5 });
  try {
    const ticks = await client.fetchTicks('XAU/USD', 5000);
    assert.equal(sockets.length, 1);
    assert.deepEqual(sockets[0].sent[0], {ticks_history:'frxXAUUSD',count:5000,end:'latest',style:'ticks',req_id:sockets[0].sent[0].req_id});
    assert.deepEqual(ticks, [{time:1800000000,price:4000.1},{time:1800000001,price:4000.2},{time:1800000001,price:4000.15}]);
  } finally { client.close(); }
  assert.deepEqual(normalizeTicks({times:[1,2],prices:['3','4']}),[{time:1,price:3},{time:2,price:4}]);
  assert.deepEqual(normalizeTicks({times:[2,1],prices:[3,4]}),[]);
  assert.deepEqual(normalizeTicks({times:[1],prices:[-1]}),[]);
});

test('index CFDs have no Deriv candle feed: refused without opening a connection', async () => {
  const { FakeSocket, sockets } = answeringFeed();
  const client = createCandleClient({ WebSocketImpl: FakeSocket });
  assert.equal(INDEX_INSTRUMENTS.length, 6);
  for (const instrument of INDEX_INSTRUMENTS) {
    await assert.rejects(client.fetchCandles(instrument.s, 60, 120), (error) => error instanceof CandleError && error.kind === 'unmapped' && !isFeedFailure(error));
  }
  await assert.rejects(client.fetchCandles('NOT/LISTED', 60, 120), { kind: 'unmapped' });
  assert.equal(sockets.length, 0);
});

/* ---------------------------------------------------------------- one connection, matched by req_id */

test('a full scan (20 markets x 3 timeframes) uses ONE connection, at most six requests in flight, and matches answers by req_id', async () => {
  const waiting = [];
  let mostInFlight = 0;
  const { FakeSocket, sockets } = fakeSocketClass({
    onRequest: (socket, message) => {
      waiting.push(message);
      mostInFlight = Math.max(mostInFlight, waiting.length);
      /* Answer in the opposite order to the one the requests arrived in. */
      setTimeout(() => {
        for (const request of waiting.splice(0).reverse()) {
          socket.reply({ msg_type: 'candles', req_id: request.req_id, candles: derivCandleRows({ count: request.count, granularity: request.granularity, end: FIXTURE_END, base: basePriceFor(request.ticks_history) }) });
        }
      }, 0);
    }
  });
  const client = createCandleClient({ WebSocketImpl: FakeSocket, lingerMs: 5 });
  try {
    const jobs = [];
    for (const instrument of DERIV_INSTRUMENTS) for (const granularity of SCAN_GRANULARITIES) jobs.push({ instrument, granularity });
    const results = await Promise.all(jobs.map((job) => client.fetchCandles(job.instrument.s, job.granularity, 120)));

    assert.equal(sockets.length, 1, 'sixty series, one connection');
    assert.equal(sockets[0].sent.length, 60);
    assert.ok(mostInFlight <= 6, `never more than six requests awaiting an answer (saw ${mostInFlight})`);
    assert.equal(new Set(sockets[0].sent.map((message) => message.req_id)).size, 60, 'every request has its own req_id');
    for (const [index, job] of jobs.entries()) {
      const expected = derivCandleRows({ count: 120, granularity: job.granularity, end: FIXTURE_END, base: basePriceFor(job.instrument.deriv) });
      assert.equal(results[index].at(-1).close, expected.at(-1).close, `${job.instrument.s} ${job.granularity}s got its own series, not a neighbour's`);
      assert.equal(results[index].at(-1).time, expected.at(-1).epoch);
    }
    const stats = client.stats();
    assert.equal(stats.connections, 1);
    assert.equal(stats.sent, 60);
    assert.equal(stats.answered, 60);
    assert.deepEqual(stats.failed, {});
  } finally { client.close(); }
});

test('an answer is accepted by echo_req.req_id too; unknown ids, other traffic and broken frames are ignored', async () => {
  const { FakeSocket, sockets } = fakeSocketClass({
    onRequest: (socket, message) => setTimeout(() => {
      socket.reply('not json at all');
      socket.reply({ msg_type: 'tick', tick: { symbol: 'frxEURUSD', quote: 1 } });
      socket.reply({ msg_type: 'candles', req_id: 999999, candles: derivCandleRows({ count: 60, base: 1 }) });
      socket.reply({ msg_type: 'candles', echo_req: { req_id: message.req_id }, candles: derivCandleRows({ count: 60, base: 7 }) });
    }, 0)
  });
  const client = createCandleClient({ WebSocketImpl: FakeSocket, lingerMs: 5 });
  try {
    const candles = await client.fetchCandles('EUR/USD', 60, 60);
    assert.equal(candles.length, 60);
    assert.equal(candles.at(-1).close, derivCandleRows({ count: 60, base: 7 }).at(-1).close, 'the series addressed to this request');
    assert.equal(sockets.length, 1);
  } finally { client.close(); }
});

/* ---------------------------------------------------------------- cache, dedup, linger */

test('identical requests share one fetch; a series is reused for its period and fetched again afterwards', async () => {
  const clock = manualClock();
  const { FakeSocket, sockets } = answeringFeed();
  const client = createCandleClient({ WebSocketImpl: FakeSocket, now: clock.now, lingerMs: 5 });
  const sent = () => sockets.reduce((total, socket) => total + socket.sent.length, 0);
  try {
    assert.deepEqual([ttlFor(60), ttlFor(300), ttlFor(3600)], [20000, 60000, 300000], 'the same reuse periods as the PC server');
    const [a, b, c] = await Promise.all([client.fetchCandles('EUR/USD', 60, 120), client.fetchCandles('EUR/USD', 60, 120), client.fetchCandles('EUR/USD', 60, 120)]);
    assert.equal(sent(), 1, 'three callers, one request');
    assert.equal(a, b);
    assert.equal(b, c);

    clock.advance(19000);
    assert.equal(await client.fetchCandles('EUR/USD', 60, 120), a, 'still inside the 20 second period');
    assert.equal(sent(), 1);

    clock.advance(2000);
    await client.fetchCandles('EUR/USD', 60, 120);
    assert.equal(sent(), 2, 'older than the period: asked again');

    await client.fetchCandles('GBP/USD', 60, 120);
    await client.fetchCandles('EUR/USD', 300, 120);
    assert.equal(sent(), 4, 'another market or timeframe is its own request');
  } finally { client.close(); }
});

test('acrossClosures: the request names the start of the feed\'s history, and its series is kept apart from the plain one', async () => {
  const clock = manualClock();
  const { FakeSocket, sockets } = answeringFeed();
  const client = createCandleClient({ WebSocketImpl: FakeSocket, now: clock.now, lingerMs: 5 });
  const sent = () => sockets.flatMap((socket) => socket.sent).map(({ req_id: _id, ...request }) => request);
  try {
    const plain = await client.fetchCandles('EUR/USD', 900, 600);
    const across = await client.fetchCandles('EUR/USD', 900, 600, { acrossClosures: true });
    /* Without a start Deriv counts back in time, with `start: 1` in candles: two different series. */
    assert.deepEqual(sent(), [
      { ticks_history: 'frxEURUSD', count: 600, end: 'latest', style: 'candles', granularity: 900 },
      { ticks_history: 'frxEURUSD', adjust_start_time: 1, count: 600, end: 'latest', start: 1, style: 'candles', granularity: 900 }
    ]);
    assert.notEqual(across, plain, 'neither is handed out in place of the other');

    /* Each is reused for its own kind of request; no options, empty options and `false` are the plain one. */
    assert.equal(await client.fetchCandles('EUR/USD', 900, 600, { acrossClosures: true }), across);
    assert.equal(await client.fetchCandles('EUR/USD', 900, 600), plain);
    assert.equal(await client.fetchCandles('EUR/USD', 900, 600, {}), plain);
    assert.equal(await client.fetchCandles('EUR/USD', 900, 600, { acrossClosures: false }), plain);
    assert.equal(sent().length, 2);

    await client.fetchCandlesByCode('frxXAUUSD', 14400, 600, { acrossClosures: true });
    assert.deepEqual(sent()[2], { ticks_history: 'frxXAUUSD', adjust_start_time: 1, count: 600, end: 'latest', start: 1, style: 'candles', granularity: 14400 });
  } finally { client.close(); }
});

test('the Cloudflare Worker passes the same choice on to Deriv, only for `across_closures: true`, and keeps the two series apart', async () => {
  const asked = [];
  const worker = createReadOnlyWorker({
    requestImpl: async (payload) => { asked.push(payload); return { candles: derivCandleRows({ count: payload.count, granularity: payload.granularity, base: 1.2 }) }; },
    fetchImpl: async () => { throw new Error('not used'); }, log: () => {}
  });
  const allow = { limit: async () => ({ success: true }) };
  const post = (body) => worker.fetch(new Request('https://aurum-test.workers.dev/api/history/candles', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
  }), { AURUM_SIGNAL_LIMITER: allow, AURUM_MARKET_LIMITER: allow });
  const plain = { ticks_history: 'frxEURUSD', count: 600, end: 'latest', style: 'candles', granularity: 900, req_id: 1 };
  const across = { ticks_history: 'frxEURUSD', adjust_start_time: 1, count: 600, end: 'latest', start: 1, style: 'candles', granularity: 900, req_id: 1 };

  assert.equal((await post({ sym: 'EUR/USD', granularity: 900, count: 600 })).status, 200);
  assert.deepEqual(asked, [plain]);
  assert.equal((await post({ sym: 'EUR/USD', granularity: 900, count: 600, across_closures: true })).status, 200);
  assert.deepEqual(asked, [plain, across], 'the copy of the plain series is not handed out for it');
  /* Anything but `true` is the plain request, answered here from the copy kept of it. */
  for (const value of ['true', 1, 'yes', null, false]) assert.equal((await post({ sym: 'EUR/USD', granularity: 900, count: 600, across_closures: value })).status, 200);
  assert.equal((await post({ sym: 'EUR/USD', granularity: 900, count: 600, across_closures: true })).status, 200);
  assert.deepEqual(asked, [plain, across], 'and each kind is served from its own copy afterwards');
});

test('the PC\'s candle feed sends the same two requests, and its series across closed hours is kept apart from the plain one', async () => {
  const asked = [];
  const feed = createCandleFetcher({
    requestImpl: async (payload) => { asked.push(payload); return derivCandleRows({ count: payload.count, granularity: payload.granularity, base: 1.2 }); }
  });
  const plainRequest = { ticks_history: 'frxEURUSD', count: 600, end: 'latest', style: 'candles', granularity: 900 };
  const acrossRequest = { ticks_history: 'frxEURUSD', adjust_start_time: 1, count: 600, end: 'latest', start: 1, style: 'candles', granularity: 900 };

  /* The fourth argument is the feed's number of retries; `undefined` leaves it at its own. */
  const plain = await feed.fetchCandles('EUR/USD', 900, 600);
  const across = await feed.fetchCandles('EUR/USD', 900, 600, undefined, { acrossClosures: true });
  assert.deepEqual(asked, [plainRequest, acrossRequest]);
  assert.equal(plain.length, 600);
  assert.equal(across.length, 600);
  assert.notEqual(across, plain, 'neither is handed out in place of the other');

  /* Each is reused for its own kind of request. No options, empty options and anything but `true` are the plain one. */
  assert.equal(await feed.fetchCandles('EUR/USD', 900, 600, undefined, { acrossClosures: true }), across);
  for (const options of [undefined, {}, { acrossClosures: false }, { acrossClosures: 'true' }, { acrossClosures: 1 }, null]) {
    assert.equal(await feed.fetchCandles('EUR/USD', 900, 600, 2, options), plain, JSON.stringify(options));
  }
  assert.equal(asked.length, 2);

  /* By market code, as the market catalogue asks. */
  await feed.fetchCandlesByCode('frxXAUUSD', 14400, 600, 0, { acrossClosures: true });
  assert.deepEqual(asked[2], { ticks_history: 'frxXAUUSD', adjust_start_time: 1, count: 600, end: 'latest', start: 1, style: 'candles', granularity: 14400 });
});

test('the PC\'s candle feed never answers one kind of request with the other: when the request across closed hours fails, it fails', async () => {
  const asked = [];
  const feed = createCandleFetcher({
    requestImpl: async (payload) => {
      asked.push(payload);
      if (payload.start === 1) throw new Error('deriv timeout');
      return derivCandleRows({ count: payload.count, granularity: payload.granularity, base: 1.2 });
    }
  });
  const plain = await feed.fetchCandles('EUR/USD', 900, 600);
  await assert.rejects(() => feed.fetchCandles('EUR/USD', 900, 600, 0, { acrossClosures: true }), /deriv timeout/);
  /* The failure is not kept either: the next request of that kind asks Deriv again, and the plain copy is untouched. */
  await assert.rejects(() => feed.fetchCandles('EUR/USD', 900, 600, 0, { acrossClosures: true }), /deriv timeout/);
  assert.deepEqual(asked.map((payload) => payload.start), [undefined, 1, 1]);
  assert.equal(await feed.fetchCandles('EUR/USD', 900, 600), plain);
});

/** The PC's server (server/app.js) with the given candle feed, listening on this machine for one test. */
async function pcServerWith(feed) {
  const folder = mkdtempSync(join(tmpdir(), 'aurum-pc-history-'));
  const config = Object.assign(configFromEnv({ ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '', PERPLEXITY_API_KEY: '' }), { apiKey: '', backtestRatePerMin: 1000 });
  const listening = createApp({ store: createStore(join(folder, 'store.json')), config, feed }).listen(0, '127.0.0.1');
  await new Promise((resolve) => listening.once('listening', resolve));
  const address = 'http://127.0.0.1:' + listening.address().port + '/api/history/candles';
  return {
    post: (body) => fetch(address, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    async close() {
      await new Promise((resolve) => { listening.close(resolve); if (typeof listening.closeAllConnections === 'function') listening.closeAllConnections(); });
      rmSync(folder, { recursive: true, force: true });
    }
  };
}

test('the PC\'s server passes the same choice on to Deriv, only for `across_closures: true`, and keeps the two series apart', async () => {
  const asked = [];
  const fetcher = createCandleFetcher({
    requestImpl: async (payload) => { asked.push(payload); return derivCandleRows({ count: payload.count, granularity: payload.granularity, base: 1.2 }); }
  });
  const pc = await pcServerWith({ symbols: { 'EUR/USD': 'frxEURUSD' }, fetchCandles: fetcher.fetchCandles });
  /* The same two requests as the Worker's, without its req_id: the PC's feed opens a connection per request. */
  const plain = { ticks_history: 'frxEURUSD', count: 600, end: 'latest', style: 'candles', granularity: 900 };
  const across = { ticks_history: 'frxEURUSD', adjust_start_time: 1, count: 600, end: 'latest', start: 1, style: 'candles', granularity: 900 };
  try {
    const first = await pc.post({ sym: 'EUR/USD', granularity: 900, count: 600 });
    assert.equal(first.status, 200);
    assert.deepEqual(asked, [plain]);
    const second = await pc.post({ sym: 'EUR/USD', granularity: 900, count: 600, across_closures: true });
    assert.equal(second.status, 200);
    assert.deepEqual(asked, [plain, across], 'the copy of the plain series is not handed out for it');
    const answer = await second.json();
    assert.equal(answer.source, 'deriv-public');
    assert.equal(answer.instrument, 'EUR/USD');
    assert.equal(answer.count, 600);
    assert.equal(answer.candles.length, 600);
    /* Anything but `true` is the plain request, answered here from the copy kept of it. */
    for (const value of ['true', 1, 'yes', null, false]) assert.equal((await pc.post({ sym: 'EUR/USD', granularity: 900, count: 600, across_closures: value })).status, 200, String(value));
    assert.equal((await pc.post({ sym: 'EUR/USD', granularity: 900, count: 600, across_closures: true })).status, 200);
    assert.deepEqual(asked, [plain, across], 'and each kind is served from its own copy afterwards');
  } finally { await pc.close(); }
});

test('the PC\'s server keeps its own copy of each kind as well, and asks its feed for the plain series exactly as before', async () => {
  /* A feed that keeps no copies, so that every call the server makes is seen. */
  const calls = [];
  const pc = await pcServerWith({
    symbols: { 'EUR/USD': 'frxEURUSD' },
    fetchCandles: async (...args) => {
      calls.push(args);
      return derivCandleRows({ count: args[2], granularity: args[1], base: 1.2 }).map((row) => ({ time: row.epoch, open: row.open, high: row.high, low: row.low, close: row.close, volume: 0 }));
    }
  });
  try {
    for (const body of [
      { sym: 'EUR/USD', granularity: 900, count: 600 },
      { sym: 'EUR/USD', granularity: 900, count: 600, across_closures: true },
      { sym: 'EUR/USD', granularity: 900, count: 600 },
      { sym: 'EUR/USD', granularity: 900, count: 600, across_closures: true },
      { sym: 'EUR/USD', granularity: 900, count: 600, across_closures: 'true' }
    ]) assert.equal((await pc.post(body)).status, 200, JSON.stringify(body));
    /* Three arguments for the plain series, as every feed written for this server expects; the choice comes fifth. */
    assert.deepEqual(calls, [['EUR/USD', 900, 600], ['EUR/USD', 900, 600, undefined, { acrossClosures: true }]]);
  } finally { await pc.close(); }
});

test('a copy taken before a candle closed is not reused after the close, however young it is', async () => {
  /* The manual clock starts on a full hour. */
  const clock = manualClock();
  const { FakeSocket, sockets } = answeringFeed();
  const client = createCandleClient({ WebSocketImpl: FakeSocket, now: clock.now, lingerMs: 5 });
  const sent = () => sockets.reduce((total, socket) => total + socket.sent.length, 0);
  try {
    assert.equal(sameCandle(0, 299999, 300), true);
    assert.equal(sameCandle(299999, 300000, 300), false);
    assert.equal(sameCandle(3599000, 3600000, 3600), false);
    assert.equal(sameCandle(3600000, 7199999, 3600), true);

    /* Ten seconds before a 5-minute close: all three series are fetched. */
    clock.advance(290000);
    await Promise.all([60, 300, 3600].map((granularity) => client.fetchCandles('EUR/USD', granularity, 120)));
    assert.equal(sent(), 3);

    /* Five seconds after it. Each copy is 15 seconds old, inside its reuse period, but the 1-minute and the
       5-minute candle have closed in between: those two are fetched again. The hour goes on: its copy stands. */
    clock.advance(15000);
    await Promise.all([60, 300, 3600].map((granularity) => client.fetchCandles('EUR/USD', granularity, 120)));
    assert.equal(sent(), 5);

    /* Inside the same candles nothing is fetched again. */
    clock.advance(10000);
    await Promise.all([60, 300, 3600].map((granularity) => client.fetchCandles('EUR/USD', granularity, 120)));
    assert.equal(sent(), 5);

    /* Across the full hour the 1-hour copy goes too, four minutes into its five. */
    clock.advance(3600000 - 310000 - 240000); /* to four minutes before the hour */
    await client.fetchCandles('EUR/USD', 3600, 120);
    assert.equal(sent(), 6, 'older than five minutes by now: fetched');
    clock.advance(241000);
    await client.fetchCandles('EUR/USD', 3600, 120);
    assert.equal(sent(), 7, 'four minutes old, and the hour has closed');
  } finally { client.close(); }
});

test('an idle connection is kept briefly for the next request and then closed', async () => {
  const { FakeSocket, sockets } = answeringFeed();
  const client = createCandleClient({ WebSocketImpl: FakeSocket, lingerMs: 40 });
  try {
    await client.fetchCandles('EUR/USD', 60, 120);
    assert.equal(sockets[0].closedByPage, false, 'kept open after the answer');
    await client.fetchCandles('GBP/USD', 60, 120);
    assert.equal(sockets.length, 1, 'the next request reuses it');
    await sleep(90);
    assert.equal(sockets[0].closedByPage, true, 'closed once nothing more was asked');
    assert.equal(client.stats().connected, false);
    await client.fetchCandles('USD/JPY', 60, 120);
    assert.equal(sockets.length, 2, 'a later request opens a new connection');
  } finally { client.close(); }
});

/* ---------------------------------------------------------------- answers without usable data */

test('a provider error, an empty answer and malformed bars are reported as "no data", never cached and never invented', async () => {
  let mode = 'error';
  const { FakeSocket, sockets } = fakeSocketClass({
    onRequest: (socket, message) => setTimeout(() => {
      if (mode === 'error') socket.reply({ msg_type: 'candles', req_id: message.req_id, error: { code: 'MarketIsClosed', message: 'This market is presently closed.' } });
      else if (mode === 'empty') socket.reply({ msg_type: 'candles', req_id: message.req_id, candles: [] });
      else if (mode === 'malformed') socket.reply({ msg_type: 'candles', req_id: message.req_id, candles: [{ epoch: nowSec(), open: 'x', high: 2, low: 1, close: 1.5 }, { epoch: nowSec(), open: 2, high: 1, low: 3, close: 2 }, { epoch: 0, open: 1, high: 1, low: 1, close: 1 }, null] });
      else socket.reply({ msg_type: 'candles', req_id: message.req_id, candles: derivCandleRows({ count: 60 }) });
    }, 0)
  });
  const client = createCandleClient({ WebSocketImpl: FakeSocket, lingerMs: 5 });
  try {
    await assert.rejects(client.fetchCandles('XAU/USD', 60, 120), (error) => error.kind === 'provider' && /presently closed/.test(error.message) && /\[MarketIsClosed\]/.test(error.message) && !isFeedFailure(error));
    mode = 'empty';
    await assert.rejects(client.fetchCandles('XAU/USD', 60, 120), (error) => error.kind === 'empty' && !isFeedFailure(error));
    mode = 'malformed';
    await assert.rejects(client.fetchCandles('XAU/USD', 60, 120), { kind: 'empty' });
    mode = 'ok';
    assert.equal((await client.fetchCandles('XAU/USD', 60, 120)).length, 60, 'a failure is never cached: the next call asks again');
    assert.equal(sockets.reduce((total, socket) => total + socket.sent.length, 0), 4);
  } finally { client.close(); }
});

test('bars are validated by the same rule as the Cloudflare Worker', async () => {
  const good = derivCandleRows({ count: 40, base: 1.2 });
  const raw = [
    ...good,
    { epoch: good[good.length - 1].epoch + 60, open: '1.2', high: '1.3', low: '1.1', close: '1.25' },   /* numbers as text: accepted; strictly after the fixture's last bar, never a repeated timestamp */
    { epoch: nowSec(), open: 1, high: 0.5, low: 0.4, close: 0.9 },             /* high below open */
    { epoch: nowSec(), open: 1, high: 2, low: 1.5, close: 1.2 },               /* low above open */
    { epoch: nowSec(), open: -1, high: 2, low: -2, close: 1 },                 /* not positive */
    { epoch: 'never', open: 1, high: 2, low: 0.5, close: 1 },                  /* no time */
    { epoch: nowSec(), open: 1, high: 2, low: 0.5 },                           /* no close */
    null
  ];
  const worker = createReadOnlyWorker({ requestImpl: async () => ({ candles: raw }), fetchImpl: async () => { throw new Error('not used'); }, log: () => {} });
  const allow = { limit: async () => ({ success: true }) };
  const response = await worker.fetch(new Request('https://aurum-test.workers.dev/api/history/candles', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sym: 'EUR/USD', granularity: 60, count: 400 })
  }), { AURUM_SIGNAL_LIMITER: allow, AURUM_MARKET_LIMITER: allow });
  assert.equal(response.status, 502, 'a corrupt row rejects the whole Worker series instead of silently dropping it');
  assert.equal((await response.json()).candles, undefined);
  assert.deepEqual(normalizeCandles(raw), [], 'browser rejects the same corrupt series');
  assert.deepEqual(normalizeCandles(null), []);
  assert.deepEqual(normalizeCandles('candles'), []);
  const valid = [...good, { epoch: good.at(-1).epoch + 60, open: '1.2', high: '1.3', low: '1.1', close: '1.25' }];
  const validWorker = createReadOnlyWorker({ requestImpl: async () => ({ candles: valid }), fetchImpl: async () => { throw new Error('not used'); }, log: () => {} });
  const validResponse = await validWorker.fetch(new Request('https://aurum-test.workers.dev/api/history/candles', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sym: 'EUR/USD', granularity: 60, count: 400 }) }), { AURUM_SIGNAL_LIMITER: allow, AURUM_MARKET_LIMITER: allow });
  assert.equal(validResponse.status, 200);
  assert.deepEqual(normalizeCandles(valid), (await validResponse.json()).candles, 'valid numeric strings are still accepted identically');
});

test('a series with a repeated or out-of-order candle is refused whole, by the browser and by the Worker', async () => {
  const good = derivCandleRows({ count: 40, base: 1.2 });
  const repeated = [...good.slice(0, 20), good[19], ...good.slice(20)];
  const swapped = [...good]; [swapped[10], swapped[11]] = [swapped[11], swapped[10]];
  assert.equal(normalizeCandles(good).length, 40);
  const allow = { limit: async () => ({ success: true }) };
  for (const raw of [repeated, swapped]) {
    assert.deepEqual(normalizeCandles(raw), []);
    const worker = createReadOnlyWorker({ requestImpl: async () => ({ candles: raw }), fetchImpl: async () => { throw new Error('not used'); }, log: () => {} });
    const response = await worker.fetch(new Request('https://aurum-test.workers.dev/api/history/candles', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sym: 'EUR/USD', granularity: 60, count: 400 })
    }), { AURUM_SIGNAL_LIMITER: allow, AURUM_MARKET_LIMITER: allow });
    assert.notEqual(response.status, 200);
    assert.ok(!Array.isArray((await response.json()).candles));
  }
});

test('invalid requests are refused before anything is sent', async () => {
  const { FakeSocket, sockets } = answeringFeed();
  const client = createCandleClient({ WebSocketImpl: FakeSocket });
  assert.ok(GRANULARITIES.includes(60) && GRANULARITIES.includes(300) && GRANULARITIES.includes(3600));
  await assert.rejects(client.fetchCandles('EUR/USD', 30, 120), { kind: 'invalid' });
  await assert.rejects(client.fetchCandles('EUR/USD', 61, 120), { kind: 'invalid' });
  await assert.rejects(client.fetchCandles('EUR/USD', 60, 0), { kind: 'invalid' });
  await assert.rejects(client.fetchCandles('EUR/USD', 60, 5000), { kind: 'invalid' });
  await assert.rejects(client.fetchCandlesByCode('frx EURUSD; drop', 60, 120), { kind: 'invalid' });
  await assert.rejects(client.fetchCandlesByCode('', 60, 120), { kind: 'invalid' });
  assert.equal(sockets.length, 0);
});

/* ---------------------------------------------------------------- the feed refuses, fails or stays silent */

test('rate limit: the rejected burst stops, later requests wait out a pause, and a second rejection doubles the pause', async () => {
  const clock = manualClock();
  let refuse = true;
  const { FakeSocket, sockets } = fakeSocketClass({
    onRequest: (socket, message) => setTimeout(() => {
      if (refuse) socket.reply({ msg_type: 'candles', req_id: message.req_id, error: { code: 'RateLimit', message: 'You have reached the rate limit for ticks_history.' } });
      else socket.reply({ msg_type: 'candles', req_id: message.req_id, candles: derivCandleRows({ count: 60 }) });
    }, 0)
  });
  const client = createCandleClient({ WebSocketImpl: FakeSocket, now: clock.now, maxInFlight: 2, lingerMs: 5 });
  const sent = () => sockets.reduce((total, socket) => total + socket.sent.length, 0);
  try {
    const burst = await Promise.allSettled(DERIV_INSTRUMENTS.slice(0, 8).map((instrument) => client.fetchCandles(instrument.s, 60, 120)));
    assert.ok(burst.every((result) => result.status === 'rejected' && result.reason.kind === 'rate-limit' && isFeedFailure(result.reason)), 'the whole burst is reported as rate limited');
    assert.equal(sent(), 2, 'the six requests still queued were never sent');
    const paused = client.stats().pausedUntil;
    assert.equal(paused, clock.now() + 30000, 'one 30 second pause for the rejected burst, not one per rejected request');

    await assert.rejects(client.fetchCandles('STEP', 60, 120), { kind: 'rate-limit' });
    assert.equal(sent(), 2, 'nothing is sent during the pause');

    clock.advance(30001);
    await assert.rejects(client.fetchCandles('STEP', 60, 120), { kind: 'rate-limit' });
    assert.equal(sent(), 3, 'asked again once the pause is over');
    assert.equal(client.stats().pausedUntil, clock.now() + 60000, 'rejected again: the pause doubles');

    clock.advance(60001);
    refuse = false;
    assert.equal((await client.fetchCandles('STEP', 60, 120)).length, 60);
    assert.equal(client.stats().pausedUntil, 0);
    refuse = true;
    await assert.rejects(client.fetchCandles('VOL 75', 60, 120), { kind: 'rate-limit' });
    assert.equal(client.stats().pausedUntil, clock.now() + 30000, 'after a success the pause starts from 30 seconds again');
  } finally { client.close(); }
});

test('the client never sends more than its own per-minute budget, whatever the page asks for', async () => {
  const clock = manualClock();
  const { FakeSocket, sockets } = answeringFeed();
  const client = createCandleClient({ WebSocketImpl: FakeSocket, now: clock.now, budgetPerMinute: 5, lingerMs: 5 });
  const sent = () => sockets.reduce((total, socket) => total + socket.sent.length, 0);
  try {
    const results = await Promise.allSettled(DERIV_INSTRUMENTS.slice(0, 9).map((instrument) => client.fetchCandles(instrument.s, 60, 120)));
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 5);
    const refused = results.filter((result) => result.status === 'rejected');
    assert.equal(refused.length, 4);
    assert.ok(refused.every((result) => result.reason.kind === 'budget' && isFeedFailure(result.reason)));
    assert.equal(sent(), 5);
    assert.equal(client.stats().sentLastMinute, 5);

    clock.advance(61000);
    assert.equal((await client.fetchCandles('STEP', 60, 120)).length, 120, 'a minute later the budget is free again');
    assert.equal(sent(), 6);
  } finally { client.close(); }
  assert.ok(createCandleClient({ WebSocketImpl: FakeSocket }).stats().budgetPerMinute < 220, 'the default budget stays below the 220 requests per minute Deriv publishes');
});

test('a connection that fails once is retried once on a fresh connection', async () => {
  let attempt = 0;
  const sockets = [];
  class FlakySocket {
    constructor(url) {
      this.url = url; this.sent = []; this.readyState = 0; sockets.push(this);
      const first = attempt++ === 0;
      queueMicrotask(() => {
        if (first) { this.readyState = 3; this.onerror && this.onerror({}); return; }
        this.readyState = 1; this.onopen && this.onopen({});
      });
    }
    send(raw) {
      const message = JSON.parse(raw); this.sent.push(message);
      setTimeout(() => this.onmessage && this.onmessage({ data: JSON.stringify({ msg_type: 'candles', req_id: message.req_id, candles: derivCandleRows({ count: 60 }) }) }), 0);
    }
    close() { this.readyState = 3; }
  }
  const client = createCandleClient({ WebSocketImpl: FlakySocket, retryDelayMs: 5, lingerMs: 5 });
  try {
    const series = await Promise.all(SCAN_GRANULARITIES.map((granularity) => client.fetchCandles('EUR/USD', granularity, 120)));
    assert.ok(series.every((candles) => candles.length === 60));
    assert.equal(sockets.length, 2, 'the first connection failed, the second one served all three requests');
    assert.equal(sockets[0].sent.length, 0);
    assert.equal(sockets[1].sent.length, 3);
  } finally { client.close(); }
});

test('a feed that cannot be reached: two connection attempts, then a clear failure and nothing left waiting', async () => {
  const { FakeSocket, sockets } = fakeSocketClass({ failOnConnect: true });
  const client = createCandleClient({ WebSocketImpl: FakeSocket, retryDelayMs: 5, lingerMs: 5 });
  const results = await Promise.allSettled(DERIV_INSTRUMENTS.map((instrument) => client.fetchCandles(instrument.s, 60, 120)));
  assert.equal(results.length, 20);
  assert.ok(results.every((result) => result.status === 'rejected' && result.reason.kind === 'connect' && isFeedFailure(result.reason)));
  assert.match(results[0].reason.message, /could not connect to the Deriv public feed/);
  assert.equal(sockets.length, 2, 'one attempt and one retry, not one connection per market');
  const stats = client.stats();
  assert.equal(stats.queued, 0);
  assert.equal(stats.pending, 0);
  assert.equal(stats.failed.connect, 20);
  assert.equal(stats.lastFailure.kind, 'connect');
  client.close();
});

test('a connection that opens but never answers is given up after the request timeout, with one retry', async () => {
  const { FakeSocket, sockets } = fakeSocketClass({ onRequest: () => { /* silence */ } });
  const client = createCandleClient({ WebSocketImpl: FakeSocket, requestTimeoutMs: 25, retryDelayMs: 5, lingerMs: 5 });
  const started = Date.now();
  const results = await Promise.allSettled(DERIV_INSTRUMENTS.map((instrument) => client.fetchCandles(instrument.s, 60, 120)));
  const elapsed = Date.now() - started;
  assert.ok(results.every((result) => result.status === 'rejected' && result.reason.kind === 'timeout' && isFeedFailure(result.reason)));
  assert.match(results[0].reason.message, /did not answer/);
  assert.equal(sockets.length, 2, 'the silent connection is replaced once');
  assert.ok(sockets.every((socket) => socket.closedByPage), 'silent connections are closed, not left open');
  assert.ok(elapsed < 1000, `twenty requests fail together, not one timeout after another (${elapsed} ms)`);
  client.close();
});

test('a connection that never opens is given up after the connect timeout, with one retry', async () => {
  const { FakeSocket, sockets } = fakeSocketClass({ autoOpen: false });
  const client = createCandleClient({ WebSocketImpl: FakeSocket, connectTimeoutMs: 20, retryDelayMs: 5, lingerMs: 5 });
  await assert.rejects(client.fetchCandles('EUR/USD', 60, 120), (error) => error.kind === 'connect' && /did not accept a connection/.test(error.message));
  assert.equal(sockets.length, 2);
  assert.ok(sockets.every((socket) => socket.closedByPage));
  client.close();
});

test('a connection closed by the feed mid-scan: unanswered and unsent requests continue on a new connection', async () => {
  let served = 0;
  const { FakeSocket, sockets } = fakeSocketClass({
    onRequest: (socket, message) => setTimeout(() => {
      /* The first connection answers two requests and is then closed by the server. */
      if (sockets.indexOf(socket) === 0 && served >= 2) { if (socket.readyState === 1) socket.drop(1011); return; }
      served += 1;
      socket.reply({ msg_type: 'candles', req_id: message.req_id, candles: derivCandleRows({ count: 60, base: basePriceFor(message.ticks_history) }) });
    }, 0)
  });
  const client = createCandleClient({ WebSocketImpl: FakeSocket, maxInFlight: 3, retryDelayMs: 5, lingerMs: 5 });
  try {
    const wanted = DERIV_INSTRUMENTS.slice(0, 7);
    const results = await Promise.all(wanted.map((instrument) => client.fetchCandles(instrument.s, 60, 120)));
    assert.equal(sockets.length, 2);
    for (const [index, instrument] of wanted.entries()) {
      assert.equal(results[index].at(-1).close, derivCandleRows({ count: 60, base: basePriceFor(instrument.deriv) }).at(-1).close, instrument.s);
    }
  } finally { client.close(); }
});

test('an answer that arrives after its request was given up is ignored', async () => {
  let firstSocket = null;
  let heldBack = null;
  const { FakeSocket, sockets } = fakeSocketClass({
    onRequest: (socket, message) => {
      if (!firstSocket) { firstSocket = socket; heldBack = message; return; } /* first connection: silence */
      setTimeout(() => socket.reply({ msg_type: 'candles', req_id: message.req_id, candles: derivCandleRows({ count: 60, base: 9 }) }), 0);
    }
  });
  const client = createCandleClient({ WebSocketImpl: FakeSocket, requestTimeoutMs: 20, retryDelayMs: 5, lingerMs: 5 });
  try {
    const candles = await client.fetchCandles('EUR/USD', 60, 120);
    assert.equal(sockets.length, 2);
    assert.equal(candles.at(-1).close, derivCandleRows({ count: 60, base: 9 }).at(-1).close);
    /* The abandoned connection finally answers the old request id: nothing may change. */
    firstSocket.reply({ msg_type: 'candles', req_id: heldBack.req_id, candles: derivCandleRows({ count: 60, base: 1 }) });
    assert.equal(await client.fetchCandles('EUR/USD', 60, 120), candles, 'the cached series is untouched');
    assert.equal(client.stats().answered, 1);
  } finally { client.close(); }
});

test('without a WebSocket implementation the failure is immediate and says so', async (t) => {
  const original = globalThis.WebSocket;
  globalThis.WebSocket = undefined;
  t.after(() => { globalThis.WebSocket = original; });
  const client = createCandleClient();
  await assert.rejects(client.fetchCandles('EUR/USD', 60, 120), (error) => error.kind === 'no-websocket' && isFeedFailure(error));
});

test('close() fails whatever is still waiting; the diagnostics carry counters only', async () => {
  const { FakeSocket } = fakeSocketClass({ onRequest: () => { /* never answers */ } });
  const client = createCandleClient({ WebSocketImpl: FakeSocket, requestTimeoutMs: 5000 });
  const waiting = Promise.allSettled([client.fetchCandles('EUR/USD', 60, 120), client.fetchCandles('GBP/USD', 60, 120)]);
  await sleep(5);
  client.close();
  const results = await waiting;
  assert.ok(results.every((result) => result.status === 'rejected' && result.reason.kind === 'connect'));
  const stats = client.stats();
  assert.deepEqual(Object.keys(stats).sort(), ['answered', 'budgetPerMinute', 'cached', 'connected', 'connections', 'failed', 'lastFailure', 'pausedUntil', 'pending', 'queued', 'sent', 'sentLastMinute']);
  assert.ok(!/frx|EUR|GBP/.test(JSON.stringify(stats)), 'no market, price or candle in the diagnostics');
});
