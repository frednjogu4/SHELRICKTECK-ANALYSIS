/*
 * Every built-in index CFD has a daily source on the PC server, the same one the hosted Worker uses.
 *
 * Found by the all-markets signal check (December 2026): US100 and UK100 have no Deriv market and were
 * missing from the PC server's index map, so the PC scan asked Deriv for them and both rows came back
 * FEED_ERROR on every scan, while the website read them from Yahoo's daily data.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dailyIndex, INDEX_MAP, INDEX_ALIASES } from '../../server/lib/indices.js';
import { INSTRUMENTS } from '../../server/lib/symbols.js';
import { DERIV_SYMBOLS } from '../../server/lib/derivfeed.js';
import { createApp, configFromEnv, authenticatedFetch } from '../../server/tests/helpers/authenticated-api.mjs';
import { createStore } from '../../server/lib/store.js';
import { yahooChartFixture } from './helpers/market-fixtures.mjs';

const WORKER = readFileSync(new URL('../../cloudflare/worker.js', import.meta.url), 'utf8');
const workerIndexCodes = () => {
  const block = WORKER.match(/const INDEX_YAHOO = Object\.freeze\(\{([\s\S]*?)\}\);/);
  assert.ok(block, 'the Worker still names its index sources in INDEX_YAHOO');
  return Object.fromEntries([...block[1].matchAll(/([A-Z0-9]+):\s*'([^']+)'/g)].map((m) => [m[1], m[2]]));
};
const NO_DERIV = INSTRUMENTS.filter((i) => !DERIV_SYMBOLS[i.s]).map((i) => i.s);

test('every built-in market without a Deriv feed has a daily index source on the PC server', () => {
  assert.deepEqual(NO_DERIV.sort(), ['GER40', 'NAS100', 'SPX500', 'UK100', 'US100', 'US30']);
  for (const symbol of NO_DERIV) assert.ok(dailyIndex(symbol), symbol + ' has a daily source');
});

test('the PC server reads each index from the same Yahoo code as the hosted Worker', () => {
  const worker = workerIndexCodes();
  for (const symbol of NO_DERIV) assert.equal(dailyIndex(symbol).yahoo, worker[symbol], symbol);
  assert.equal(dailyIndex('US100').yahoo, '^NDX');
  assert.equal(dailyIndex('UK100').yahoo, '^FTSE');
});

test('US100 is an alias of NAS100, not a fourth US index; lookups stay own-property only', () => {
  assert.equal(INDEX_ALIASES.US100, 'NAS100');
  assert.equal(dailyIndex('US100'), INDEX_MAP.NAS100);
  assert.deepEqual(Object.keys(INDEX_MAP).sort(), ['NAS100', 'SPX500', 'US30']);
  for (const bad of ['constructor', '__proto__', 'toString', 'EUR/USD', '']) assert.equal(dailyIndex(bad), null, bad);
});

test('PC scan: US100 and UK100 give a daily index reading (never FEED_ERROR) and never ask Deriv', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'aurum-index-scan-'));
  const askedDeriv = [], askedYahoo = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith('https://query1.finance.yahoo.com/')) { askedYahoo.push(decodeURIComponent(u.split('/chart/')[1].split('?')[0])); return Response.json(yahooChartFixture()); }
    return realFetch(url, init);
  };
  const config = Object.assign(configFromEnv({ ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '', PERPLEXITY_API_KEY: '' }), { apiKey: '' });
  const feed = { symbols: DERIV_SYMBOLS, fetchCandles: async (symbol) => { askedDeriv.push(symbol); throw new Error('no Deriv market in this test'); } };
  const server = createApp({ store: createStore(join(folder, 'store.json')), config, feed }).listen(0, '127.0.0.1');
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const response = await authenticatedFetch('http://127.0.0.1:' + server.address().port + '/api/signals/scan', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ symbols: ['US100', 'UK100'] })
    });
    assert.equal(response.status, 200);
    const { results } = await response.json();
    assert.deepEqual(results.map((r) => r.symbol), ['US100', 'UK100']);
    for (const row of results) {
      assert.equal(row.error, undefined, row.symbol + ' is a reading, not ' + row.error);
      assert.equal(row.model, 'technical-daily');
      assert.equal(row.source, 'Yahoo Finance public daily data');
      assert.equal(row.signal, 'WAIT', 'daily index context is never an order-level signal');
      assert.equal(row.tradeable, false);
      assert.equal(row.entry, null);
    }
    assert.deepEqual(askedYahoo.sort(), ['^FTSE', '^NDX']);
    assert.deepEqual(askedDeriv, [], 'no Deriv request for an index');
  } finally {
    globalThis.fetch = realFetch;
    await new Promise((resolve) => { server.close(resolve); server.closeAllConnections?.(); });
    rmSync(folder, { recursive: true, force: true });
  }
});
