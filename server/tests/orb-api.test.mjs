import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from '../lib/store.js';
import { createApp, configFromEnv, authenticatedFetch as fetch } from './helpers/authenticated-api.mjs';
import { REQUIRED_FIELDS } from '../lib/orbsmc/card.js';
import { CLASSIFICATIONS } from '../lib/orbsmc/combine.js';

/* The ORB/SMC endpoints: read-only, rate-limited, analysis-only contract on
 * every response, and no order path anywhere in the payload. */

const START = 1766012400;
function candles(n = 400, base = 1.08) {
  const out = [];
  let px = base;
  let t = START;
  for (let i = 0; i < n; i++) {
    const phase = Math.floor(i / 12) % 2 === 0 ? 1 : -1;
    const open = px;
    const close = px + phase * 0.0006 + Math.sin(i / 3) * 0.0002;
    out.push({ time: t, open: r5(open), high: r5(Math.max(open, close) + 0.0004), low: r5(Math.min(open, close) - 0.0004), close: r5(close), volume: 100 + i });
    px = close; t += 300;
  }
  return out;
}
const r5 = (v) => Math.round(v * 1e5) / 1e5;

let server, base, tmpDir, calls;
const serve = async (env, feed) => {
  const store = createStore(join(tmpDir, 'store-' + Math.random().toString(36).slice(2) + '.json'));
  const config = Object.assign(configFromEnv(env || {}), { apiKey: '' });
  const app = createApp({ store, config, feed });
  return new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
};
before(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'aurum-orb-'));
  calls = [];
  const stubFeed = {
    symbols: {},
    fetchCandles: async (sym, gran, bars) => { calls.push([sym, gran, bars]); return candles(bars); }
  };
  /* the functional server gets a generous allowance so unrelated tests can
     never be starved by the limiter; a dedicated server below proves it bites */
  server = await serve({ AURUM_ORB_RATE_PER_MIN: '500' }, stubFeed);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server && server.close(); tmpDir && rmSync(tmpDir, { recursive: true, force: true }); });

const post = (path, body) => fetch(base + path, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {})
});

test('every ORB endpoint states the analysis-only contract', async () => {
  const endpoints = [['/api/orb/config', 'GET'], ['/api/orb/sessions', 'POST'], ['/api/orb/analyze', 'POST'], ['/api/orb/smc', 'POST'], ['/api/orb/combined', 'POST'], ['/api/orb/backtest', 'POST']];
  for (const [path, method] of endpoints) {
    const r = method === 'GET' ? await fetch(base + path) : await post(path, { symbol: 'EURUSD', timeframe: '5M', bars: 400 });
    const j = await r.json();
    assert.equal(r.status, 200, path + ' -> ' + r.status + ' ' + JSON.stringify(j));
    assert.equal(j.analysisOnly, true, path + ' must be analysis-only');
    assert.equal(j.executionImplied, false, path + ' must not imply execution');
    assert.equal(res.hasOrderPath(j), false, path + ' must not expose an order path');
  }
});
const res = {
  hasOrderPath(obj) {
    const seen = new Set();
    const walk = (v, key) => {
      if (v && typeof v === 'object' && !seen.has(v)) {
        seen.add(v);
        if (/^(placeOrder|submitOrder|execute|orderId|brokersent|sendOrder)/i.test(String(key))) return true;
        for (const [k, x] of Object.entries(v)) if (walk(x, k)) return true;
      }
      return false;
    };
    return walk(obj, '');
  }
};

test('/api/orb/config publishes the shared vocabulary the UI depends on', async () => {
  const j = await (await fetch(base + '/api/orb/config')).json();
  assert.deepEqual(j.durations, [5, 15, 30, 60]);
  assert.deepEqual(j.classifications, CLASSIFICATIONS.slice());
  assert.equal(j.requiredCardFields.length, REQUIRED_FIELDS.length);
  assert.ok(j.defaults.breakout && j.defaults.liquidity && j.defaults.plan && j.defaults.costs);
  assert.equal(j.defaults.plan.minRR, 2);
  assert.equal(j.enabled, true);
  assert.ok(j.sessions.forex.sessions.some((x) => x.id === 'london'), 'London is defined for forex');
  assert.ok(j.sessions.crypto.sessions.length === 0 || j.sessions.crypto.kind === 'continuous_24_7' || /24\/7/.test(j.sessions.crypto.note), 'crypto declares no exchange session');
  assert.ok(j.granularitySeconds.includes(300));
});

test('/api/orb/sessions resolves IANA zones and refuses a session for 24/7 products', async () => {
  const fx = await (await post('/api/orb/sessions', { symbol: 'EURUSD', atSec: Math.floor(Date.UTC(2026, 6, 15, 9, 0) / 1000) })).json();
  assert.equal(fx.ok, true);
  const london = fx.windows.find((w) => w.id === 'london');
  assert.equal(london.openIso, '2026-07-15T07:00:00.000Z', 'BST applied automatically');
  const crypto = await (await post('/api/orb/sessions', { symbol: 'BTC/USD', category: 'crypto' })).json();
  assert.equal(crypto.ok, false);
  assert.equal(crypto.reason, 'no_session_defined_24_7');
  assert.equal(crypto.windows.length, 0);
});

test('/api/orb/analyze returns the opening-range report with chart levels', async () => {
  const j = await (await post('/api/orb/analyze', { symbol: 'EURUSD', timeframe: '15M', bars: 400, durations: [15, 60] })).json();
  assert.equal(j.available, true, j.reason);
  assert.deepEqual(j.ranges.map((r) => r.durationMinutes), [15, 60]);
  for (const entry of j.ranges) {
    assert.ok('high' in entry.range && 'low' in entry.range && 'midpoint' in entry.range);
    assert.ok(entry.range.chart && entry.range.chart.orh === entry.range.high, 'chart drawing levels included');
    assert.ok(entry.range.chart.mid === entry.range.midpoint, 'midpoint line included');
  }
  assert.ok(CLASSIFICATIONS.includes(j.verdict.classification));
  assert.ok(Array.isArray(j.evidence) && j.evidence.length >= 3);
  assert.ok(j.session.windows.length >= 1);
});

test('/api/orb/combined returns separately identifiable ORB and SMC reads plus the card', async () => {
  const j = await (await post('/api/orb/combined', { symbol: 'EURUSD', timeframe: '5M', bars: 400 })).json();
  assert.ok(j.combined && j.card);
  assert.ok(CLASSIFICATIONS.includes(j.combined.classification));
  assert.equal(j.combined.engines.orb !== j.combined.engines.smc, true, 'two engines, two versions');
  assert.ok(j.combined.orb && j.combined.smc, 'both engine reads ship side by side');
  assert.ok(['ALIGNED', 'PARTIAL', 'CONTRADICTORY', 'SINGLE_ENGINE'].includes(j.combined.agreement));
  for (const f of REQUIRED_FIELDS) assert.ok(f in j.card, 'card field ' + f);
  assert.equal(j.card.orderPlacementEnabled, false);
  assert.match(j.card.disclaimers[0], /not a trade instruction/i);
});

test('the feed is asked for candles; nothing is invented when it fails', async () => {
  calls.length = 0;
  const j = await (await post('/api/orb/analyze', { symbol: 'EURUSD', timeframe: '5M', bars: 220 })).json();
  assert.equal(j.available, true);
  assert.ok(calls.some((c) => c[1] === 300), 'the platform feed was used for the base timeframe');
  assert.ok(calls.some((c) => c[1] === 86400), 'and for the daily context');

  /* now make the feed fail entirely */
  const store = createStore(join(tmpDir, 'broken.json'));
  const config = Object.assign(configFromEnv({}), { apiKey: '' });
  const app = createApp({ store, config, feed: { symbols: {}, fetchCandles: async () => { throw new Error('provider exploded with a secret token abc'); } } });
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/orb/analyze`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ symbol: 'EURUSD' })
    });
    assert.equal(r.status, 503);
    const body = await r.json();
    assert.equal(body.error, 'orb_request_failed');
    assert.doesNotMatch(JSON.stringify(body), /abc|secret token/, 'provider details never reach the client');
    assert.equal(body.analysisOnly, true);
  } finally { srv.close(); store.close && store.close(); }
});

test('an invalid symbol is rejected with 400, not analysed', async () => {
  for (const bad of ['not; a symbol', '', '   ', 'XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX']) {
    const r = await post('/api/orb/analyze', { symbol: bad });
    assert.equal(r.status, 400, bad);
    assert.equal((await r.json()).error, 'invalid_symbol');
  }
});

test('an unsupported timeframe is refused rather than silently rounded', async () => {
  const r = await post('/api/orb/analyze', { symbol: 'EURUSD', timeframe: '7M' });
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error, 'invalid_granularity');
});

test('/api/orb/backtest refuses to over-claim on small samples', async () => {
  const j = await (await post('/api/orb/backtest', { symbol: 'EURUSD', timeframe: '5M', bars: 900, durations: [15], methods: ['CLOSE'], strategies: ['ORB'], folds: 2, warmup: 300, stepBars: 4 })).json();
  assert.equal(j.status, 'OK');
  assert.ok(Array.isArray(j.configurations) && j.configurations.length >= 1);
  for (const c of j.configurations) {
    if (c.metricsOos.trades < 30) assert.match(c.warning, /NOT statistically meaningful/);
    assert.match(c.note, /not a selection rule/);
  }
  assert.ok(j.guards.lookAhead && j.guards.survivorship);
  assert.equal('recommended' in j, false);
});

test('AURUM_ORB_ENABLED=false takes the endpoints down with 503', async () => {
  const store = createStore(join(tmpDir, 'off.json'));
  const config = Object.assign(configFromEnv({ AURUM_ORB_ENABLED: 'false' }), { apiKey: '' });
  const app = createApp({ store, config, feed: { symbols: {}, fetchCandles: async () => candles(400) } });
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    const b = `http://127.0.0.1:${srv.address().port}`;
    const r1 = await fetch(b + '/api/orb/config');
    assert.equal(r1.status, 503);
    const j1 = await r1.json();
    assert.equal(j1.error, 'orb_disabled');
    assert.match(j1.hint, /AURUM_ORB_ENABLED/);
    const r2 = await fetch(b + '/api/orb/analyze', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ symbol: 'EURUSD' }) });
    assert.equal(r2.status, 503);
    assert.equal((await r2.json()).error, 'orb_disabled');
  } finally { srv.close(); store.close && store.close(); }
});

test('the endpoints are rate limited', async () => {
  const limiter = await serve({ AURUM_ORB_RATE_PER_MIN: '3' }, { symbols: {}, fetchCandles: async () => candles(400) });
  try {
    const b = `http://127.0.0.1:${limiter.address().port}`;
    const codes = [];
    for (let i = 0; i < 8; i++) {
      const r = await fetch(b + '/api/orb/sessions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ symbol: 'EURUSD' }) });
      codes.push(r.status);
    }
    assert.ok(codes.includes(429), 'the route set is rate limited, got ' + codes.join(','));
    assert.ok(codes.filter((c) => c === 429).length >= codes.length - 5);
    const body = await (await fetch(b + '/api/orb/sessions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ symbol: 'EURUSD' }) })).json().catch(() => ({}));
    assert.equal(body.error, 'rate_limited');
  } finally { limiter.close(); }
});

test('no ORB endpoint writes to the store', async () => {
  const store = createStore(join(tmpDir, 'writetest.json'));
  const config = Object.assign(configFromEnv({}), { apiKey: '' });
  let writes = 0;
  const wrapped = new Proxy(store, {
    get(target, prop) {
      const v = target[prop];
      if (typeof v === 'function' && /^(save|set|put|write|insert|update|delete|append)/i.test(String(prop))) {
        return (...args) => { writes++; return v.apply(target, args); };
      }
      return v;
    }
  });
  const app = createApp({ store: wrapped, config, feed: { symbols: {}, fetchCandles: async () => candles(400) } });
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    const b = `http://127.0.0.1:${srv.address().port}`;
    await fetch(b + '/api/orb/config');
    for (const path of ['/api/orb/sessions', '/api/orb/analyze', '/api/orb/smc', '/api/orb/combined']) {
      await fetch(b + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ symbol: 'EURUSD', timeframe: '5M' }) });
    }
    assert.equal(writes, 0, 'the analysis endpoints never mutate the store: ' + writes);
  } finally { srv.close(); store.close && store.close(); }
});

test('/api/orb/playbooks returns the five SMC/ICT chart playbooks, analysis-only', async () => {
  const r = await post('/api/orb/playbooks', { symbol: 'EURUSD' });
  const j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j).slice(0, 300));
  assert.equal(j.analysisOnly, true);
  assert.equal(j.executionImplied, false);
  assert.equal(j.playbookEngineVersion, 'smc-playbooks-v3');
  assert.ok(Array.isArray(j.playbooks) && j.playbooks.length === 14, 'both directions x 6 + cup & handle + MTF ladder');
  const keys = j.playbooks.map((p) => p.playbook);
  for (const k of ['structure-anchored-levels', 'ict-ote-reversal', 'ema-crossover-smc', 'cup-and-handle', 'mtf-ladder', 'macd-crossover-model', 'multiple-confluences', 'fvg-execution-model']) assert.ok(keys.includes(k), k);
  assert.ok(j.availableFrames.includes('15M') && j.availableFrames.includes('5M'), 'multi-timeframe fetch ran');
  assert.equal(res.hasOrderPath(j), false, 'no order path anywhere in the payload');

  const bad = await post('/api/orb/playbooks', { symbol: '!!' });
  assert.equal(bad.status, 400);
});

test('/api/orb/config publishes the playbook vocabulary', async () => {
  const j = await (await fetch(base + '/api/orb/config')).json();
  assert.equal(j.playbookEngineVersion, 'smc-playbooks-v3');
  assert.ok(j.playbooks.includes('cup-and-handle') && j.playbooks.includes('macd-crossover-model') && j.playbooks.includes('multiple-confluences'));
  assert.deepEqual(j.playbookTimeframes, ['1D', '4H', '1H', '15M', '5M', '1M']);
});
