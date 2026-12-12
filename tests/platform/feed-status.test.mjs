/* Status reporting of the browser price engine (src/marketdata.js).
 *
 * The socket is a stand-in that the test opens and feeds by hand, and time is
 * the test runner's mock clock, so nothing here touches the network. The
 * quote values are placeholders: these tests check status transitions only.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

class FakeSocket {
  static instances = [];
  constructor(url) { this.url = url; this.readyState = 0; this.sent = []; FakeSocket.instances.push(this); }
  send(data) { this.sent.push(JSON.parse(data)); }
  close() { this.readyState = 3; }
  open() { this.readyState = 1; this.onopen && this.onopen(); }
  message(payload) { this.onmessage && this.onmessage({ data: JSON.stringify(payload) }); }
}

async function startFeed(t, tag) {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
  /* Node's mock clock starts at epoch 0, where every fixture timestamp looks like the
     future and the engine correctly refuses it. Put the clock next to the fixtures. */
  t.mock.timers.setTime(1900000000 * 1000);
  const original = globalThis.WebSocket;
  globalThis.WebSocket = FakeSocket;
  const feed = await import('../../src/marketdata.js?' + tag);
  const statuses = [];
  feed.onStatus((status, detail) => statuses.push([status, detail]));
  feed.startFeed();
  const socket = FakeSocket.instances.at(-1);
  t.after(() => { feed.stopFeed(); globalThis.WebSocket = original; });
  return { feed, socket, statuses };
}

test('an open socket that never delivers a price leaves "connecting" after 30 seconds', async (t) => {
  const { feed, socket, statuses } = await startFeed(t, 'feed-status-silent');
  socket.open();
  assert.equal(feed.feedStatus(), 'connecting', 'an open socket alone is not live');

  t.mock.timers.tick(20000);
  socket.message({ msg_type: 'history', history: { prices: [], times: [] } }); /* traffic, but no tick */
  assert.equal(feed.feedStatus(), 'connecting');

  t.mock.timers.tick(15000);
  assert.equal(feed.feedStatus(), 'stale');
  assert.match(String(statuses.at(-1)[1]), /no valid tick has arrived since the connection opened/);
  assert.equal(feed.lastTickAt(), 0, 'no tick is claimed');
});

test('the first valid tick moves a waiting feed to live, and 30 quiet seconds move it back to stale', async (t) => {
  const { feed, socket } = await startFeed(t, 'feed-status-recover');
  socket.open();
  t.mock.timers.tick(20000);
  socket.message({ msg_type: 'history', history: { prices: [], times: [] } });
  t.mock.timers.tick(15000);
  assert.equal(feed.feedStatus(), 'stale');

  /* The tick's own time must be the mocked "now": the engine deliberately drops a
     tick stamped in the future or more than 30 seconds old, and this test has
     already advanced the clock 35 seconds. */
  socket.message({ msg_type: 'tick', tick: { symbol: 'frxEURUSD', quote: 1.5, epoch: Math.floor(Date.now() / 1000) } });
  assert.equal(feed.feedStatus(), 'live');

  t.mock.timers.tick(20000);
  socket.message({ msg_type: 'history', history: { prices: [], times: [] } });
  assert.equal(feed.feedStatus(), 'live', 'still inside the 30 second window');
  t.mock.timers.tick(15000);
  assert.equal(feed.feedStatus(), 'stale');
});

test('a quote that is not a positive number never makes the feed live', async (t) => {
  const { feed, socket } = await startFeed(t, 'feed-status-invalid');
  socket.open();
  for (const quote of ['not-a-price', 0, -1, null]) {
    socket.message({ msg_type: 'tick', tick: { symbol: 'frxEURUSD', quote, epoch: 1900000000 } });
  }
  assert.equal(feed.feedStatus(), 'connecting');
  assert.equal(feed.lastTickAt(), 0);
  assert.equal(feed.quote('EUR/USD'), null, 'no price is stored for an invalid quote');
});

test('the feed clock is the newest tick\'s own time, and it never moves backwards', async (t) => {
  const { feed, socket } = await startFeed(t, 'feed-clock');
  socket.open();
  assert.equal(feed.feedClock(), null, 'no tick yet: no clock');

  socket.message({ msg_type: 'tick', tick: { symbol: 'frxEURUSD', quote: 'not-a-price', epoch: 1900000000 } });
  assert.equal(feed.feedClock(), null, 'an invalid quote sets no clock');

  socket.message({ msg_type: 'tick', tick: { symbol: 'frxEURUSD', quote: 1.5, epoch: 1900000000 } });
  assert.deepEqual(feed.feedClock(), { epochMs: 1900000000000, seenAtMs: Date.now() });

  t.mock.timers.tick(2000);
  socket.message({ msg_type: 'tick', tick: { symbol: 'R_75', quote: 2.5, epoch: 1900000002 } });
  const newest = { epochMs: 1900000002000, seenAtMs: Date.now() };
  assert.deepEqual(feed.feedClock(), newest, 'a tick from any market moves the clock on');

  /* A tick delivered out of order — still fresh, but older than the newest one — is
     taken as a price yet must not pull the clock backwards. */
  t.mock.timers.tick(1000);
  socket.message({ msg_type: 'tick', tick: { symbol: 'frxUSDCAD', quote: 1.25, epoch: 1900000001 } });
  assert.deepEqual(feed.feedClock(), newest, 'an out-of-order tick does not move the clock back');
  assert.equal(feed.quote('USD/CAD').px, 1.25, 'the price itself is still taken');

  socket.message({ msg_type: 'tick', tick: { symbol: 'frxUSDCAD', quote: 1.26 } });
  assert.deepEqual(feed.feedClock(), newest, 'a tick without a timestamp does not move the clock');

  /* A tick older than the freshness window is not a price at all: the engine refuses
     it rather than showing a quote it cannot date. */
  socket.message({ msg_type: 'tick', tick: { symbol: 'USD/CAD', quote: 1.99, epoch: 1899990000 } });
  assert.notEqual(feed.quote('USD/CAD').px, 1.99, 'a stale tick never overwrites a live price');
  assert.deepEqual(feed.feedClock(), newest);

  const copy = feed.feedClock();
  copy.epochMs = 0;
  assert.deepEqual(feed.feedClock(), newest, 'callers get a copy');
});
