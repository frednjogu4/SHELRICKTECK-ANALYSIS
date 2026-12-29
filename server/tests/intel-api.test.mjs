/* Market Intelligence — HTTP API through the real createApp (local security + hosted guard in front). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, configFromEnv, authenticatedFetch } from './helpers/authenticated-api.mjs';
import { createStore } from '../lib/store.js';
import { hostedRefusal } from '../lib/hostedguard.js';
import { fakeProviders } from './helpers/intel-fixtures.mjs';

const dataDir = join(process.cwd(), 'server', 'data');
const listing = () => (existsSync(dataDir) ? readdirSync(dataDir).sort() : null);

test('GET /api/intel/* answers read-only; POST is not a route; token required; production data untouched', async (t) => {
  const before = listing();
  const root = mkdtempSync(join(tmpdir(), 'intel-api-'));
  const savedPath = process.env.INTEL_STORE_PATH;
  process.env.INTEL_STORE_PATH = join(root, 'intel.sqlite');
  const p = fakeProviders({ now: () => Date.now() });
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => (String(input).includes('finance.yahoo.com') ? new Response('unavailable', { status: 503 }) : original(input, init));
  const savedMinutes = process.env.INTEL_SCANNER_MINUTES;
  delete process.env.INTEL_SCANNER_MINUTES; /* the PC default: background scanning ON, started only by server/server.js */
  const app = createApp({ store: createStore(join(root, 'store.json')), config: { ...configFromEnv({}), apiKey: '' },
    feed: { symbols: {}, fetchCandles: async () => { throw new Error('unused'); }, fetchCandlesByCode: p.fetchCandlesByCode, fetchActiveSymbols: p.fetchActiveSymbols } });
  assert.equal(typeof app.locals.marketIntelligence.startBackground, 'function', 'the entry point can start the PC scan');
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(async () => { globalThis.fetch = original; await new Promise((r) => server.close(r)); if (savedPath === undefined) delete process.env.INTEL_STORE_PATH; else process.env.INTEL_STORE_PATH = savedPath; if (savedMinutes !== undefined) process.env.INTEL_SCANNER_MINUTES = savedMinutes; rmSync(root, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const flags = (b) => { assert.equal(b.mode, 'ANALYSIS_ONLY'); assert.equal(b.executionAvailable, false); assert.equal(b.automaticEntries, false); assert.equal(b.automaticClosures, false); assert.equal(b.realExecution, false); };

  const unauth = await globalThis.fetch(base + '/api/intel/registry');
  assert.equal(unauth.status, 401, 'local security still applies: no token, no answer');

  const reg = await (await authenticatedFetch(base + '/api/intel/registry?category=forex')).json();
  flags(reg); assert.ok(reg.instruments.length >= 2); assert.ok(reg.instruments.every((i) => i.category === 'forex'));
  assert.equal((await authenticatedFetch(base + '/api/intel/registry?category=nope')).status, 400);

  const an = await authenticatedFetch(base + '/api/intel/analyze?symbol=EUR/USD&tf=1H');
  assert.equal(an.status, 200);
  const body = await an.json();
  flags(body);
  assert.ok(['BULLISH', 'BEARISH', 'NEUTRAL', 'WAIT', 'UNAVAILABLE'].includes(body.classification));
  assert.equal(body.matrix.length, 8); assert.equal(body.scoreIsProbability, false);
  assert.equal(body.dataQuality.byTimeframe.length, 8); assert.ok(Array.isArray(body.dataQuality.crossTimeframe));
  assert.equal(body.registry.provider, 'deriv-public');
  assert.ok(Array.isArray(body.economicContext.events));
  assert.equal((await authenticatedFetch(base + '/api/intel/analyze?symbol=EUR/USD&tf=3H')).status, 400);
  assert.equal((await authenticatedFetch(base + '/api/intel/analyze?symbol=NOPE1')).status, 404);

  // an index whose Yahoo source is down in this test: UNAVAILABLE, not invented.
  // 1H IS published by Yahoo now (no daily substitution, no false "only on 1D" note);
  // 4H is genuinely not published and must say so explicitly.
  const idx = await (await authenticatedFetch(base + '/api/intel/analyze?symbol=GER40&tf=1H')).json();
  assert.equal(idx.classification, 'UNAVAILABLE'); assert.equal(idx.timeframeNote, null);
  const idx4 = await (await authenticatedFetch(base + '/api/intel/analyze?symbol=GER40&tf=4H')).json();
  assert.match(idx4.timeframeNote, /only published on 1D, 1H, 30M, 15M, 5M, 1M/); assert.ok(!idx4.timeframeNote.includes('4H,'), '4H must not be listed as published');

  const ov = await (await authenticatedFetch(base + '/api/intel/overview')).json();
  flags(ov); assert.ok(ov.totalInstruments >= 10);
  assert.equal(ov.scanner.enabled, true); assert.equal(ov.scanner.source, 'pc-default-on');
  assert.ok(ov.warnings.some((w) => /starts one minute after the server starts/.test(w)), ov.warnings.join(' | '));
  const sc = await (await authenticatedFetch(base + '/api/intel/scanner')).json();
  flags(sc); assert.equal(sc.background, false, 'no request starts background work');
  const hist = await (await authenticatedFetch(base + '/api/intel/history?symbol=EUR/USD')).json();
  flags(hist); assert.deepEqual(hist.history, []);

  for (const path of ['/api/intel/analyze', '/api/intel/scanner', '/api/intel/research']) {
    const r = await authenticatedFetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.ok([403, 404].includes(r.status), path + ' POST must not exist (' + r.status + ')');
  }
  // on a hosted server the guard refuses any POST here before routing; GETs stay readable
  assert.ok(hostedRefusal({ method: 'POST', path: '/api/intel/scanner' }));
  assert.equal(hostedRefusal({ method: 'GET', path: '/api/intel/analyze' }), null);
  assert.deepEqual(listing(), before, 'server/data unchanged');
});
