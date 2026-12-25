import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { mountMarketIntelligenceWorkspaceApi, publicAnalysis } from '../marketintelligenceapi.js';
import { createSniperSignalStore } from '../lib/snipersignalstore.js';
import { createApp, configFromEnv } from '../app.js';
import { createStore } from '../lib/store.js';

const NOW = Date.UTC(2026, 11, 25, 12, 0, 0);
const ID = 'a'.repeat(64), OTHER = 'b'.repeat(64);
const raw = (over = {}) => ({ id: ID, signal_id: ID, symbol: 'EUR/USD', timeframe: 'M15', side: 'BUY', generated_at: NOW, createdAt: NOW, candleCloseAt: NOW, entry: 1.1, stop_loss: 1.09, tp1: 1.12, tp2: 1.13, expiresAt: NOW + 3_000_000, status: 'ACTIVE', source: 'fixture provider', evidence: { closedCandles: 200, breakoutConfirmed: true, readings: { observedAt: NOW, price: 1.1, rsi: 55, ema20: 1.08, volume: null }, conflicts: ['fixture conflict'], news: 'UNVERIFIED', spread: 'UNVERIFIED', accountRisk: 'PRIVATE', notice: 'PRIVATE' }, account: 'PRIVATE', broker: 'PRIVATE', token: 'PRIVATE', ...over });
const flags = { mode: 'ANALYSIS_ONLY', executionAvailable: false, automaticEntries: false, automaticClosures: false, realExecution: false };
const start = async app => { const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); }); return { server, url: 'http://127.0.0.1:' + server.address().port }; };
const close = async server => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); };
const req = (url, id = ID, options = {}) => fetch(url + '/api/market-intelligence/analyses/' + id, options);

function fixture(service = { store: { get: id => id === ID ? raw() : null } }, opts = {}) {
  const app = express(); const audits = [];
  mountMarketIntelligenceWorkspaceApi(app, service, { audit: (event, detail) => audits.push([event, detail]), ...opts });
  return { app, audits };
}

test('public projection is an explicit allowlist and preserves exact original references', () => {
  const p = publicAnalysis(raw({ proposed_entry: 1.1, proposed_stop_loss: 1.09, proposed_take_profit: [1.12, 1.13], rrAchieved: 1.5, stale: false, indicators: { atr: 0.02, trend: 'UPTREND', secret: 'PRIVATE' } }));
  assert.deepEqual([p.id, p.signal_id, p.symbol, p.timeframe, p.side, p.entry, p.stop_loss, p.tp1, p.tp2, p.generated_at, p.candleCloseAt, p.stale, p.rrAchieved], [ID,ID,'EUR/USD','M15','BUY',1.1,1.09,1.12,1.13,NOW,NOW,false,1.5]);
  assert.deepEqual(p.evidence.readings, { observedAt: NOW, price: 1.1, rsi: 55, ema20: 1.08 }); assert.deepEqual(p.evidence.conflicts, ['fixture conflict']);
  assert.deepEqual(p.indicators, { atr: 0.02, trend: 'UPTREND' }); assert.deepEqual(p.proposed_take_profit, [1.12,1.13]);
  assert.doesNotMatch(JSON.stringify(p), /PRIVATE|account|broker|token|secret/);
  for (const change of [{ id: 'short' }, { signal_id: OTHER }, { symbol: 'XYZ' }, { timeframe: 'H3' }, { side: 'WAIT' }]) assert.equal(publicAnalysis(raw(change)), null, JSON.stringify(change));
  assert.equal(publicAnalysis(raw({ symbol: 'SPX500' })).symbol, 'SPX500');
});

test('GET and HEAD are read-only, exact, audited and return explicit errors and release flags', async () => {
  const f = fixture(); const { server, url } = await start(f.app);
  try {
    const ok = await req(url); assert.equal(ok.status, 200); assert.equal(ok.headers.get('cache-control'), 'no-store'); const body = await ok.json(); assert.deepEqual(Object.fromEntries(Object.keys(flags).map(k => [k, body[k]])), flags); assert.equal(body.analysis.id, ID);
    const head = await req(url, ID, { method: 'HEAD' }); assert.equal(head.status, 200); assert.equal(await head.text(), '');
    const invalid = await req(url, 'invalid'); assert.equal(invalid.status, 400); assert.equal((await invalid.json()).error, 'INVALID_ANALYSIS_ID');
    const missing = await req(url, OTHER); assert.equal(missing.status, 404); assert.equal((await missing.json()).error, 'ANALYSIS_NOT_FOUND');
    for (const method of ['POST','PUT','PATCH','DELETE','OPTIONS']) { const response = await req(url, ID, { method }); assert.equal(response.status, 405, method); assert.equal(response.headers.get('allow'), 'GET, HEAD'); const b = await response.json(); assert.equal(b.error, 'READ_ONLY'); assert.equal(b.executionAvailable, false); }
    assert.deepEqual(f.audits.map(a => a[0]), ['lookup','lookup','lookup_rejected','lookup_not_found','lookup_rejected','lookup_rejected','lookup_rejected','lookup_rejected','lookup_rejected']);
  } finally { await close(server); }
});

test('invalid stored identity, absent service and storage errors are explicit; rate limiting retains flags', async () => {
  const bad = fixture({ store: { get: () => raw({ timeframe: 'H3' }) } }); const b = await start(bad.app);
  try { const response = await req(b.url); assert.equal(response.status, 422); assert.equal((await response.json()).error, 'ANALYSIS_RECORD_INVALID'); } finally { await close(b.server); }
  const absent = fixture(null); const a = await start(absent.app);
  try { const response = await req(a.url); assert.equal(response.status, 503); assert.equal((await response.json()).error, 'ANALYSIS_SERVICE_UNAVAILABLE'); } finally { await close(a.server); }
  const failed = fixture({ store: { get: () => { throw Error('PRIVATE DATABASE PATH'); } } }); const e = await start(failed.app);
  try { const response = await req(e.url); assert.equal(response.status, 503); const body = await response.text(); assert.match(body, /ANALYSIS_STORAGE_UNAVAILABLE/); assert.doesNotMatch(body, /PRIVATE DATABASE/); } finally { await close(e.server); }
  const limited = fixture(undefined, { limiter: (_req, res) => res.status(429).set('Retry-After','60').json({ error: 'rate_limited' }) }); const l = await start(limited.app);
  try { const response = await req(l.url); assert.equal(response.status, 429); const body = await response.json(); assert.equal(body.error, 'rate_limited'); assert.equal(body.mode, 'ANALYSIS_ONLY'); assert.equal(body.executionAvailable, false); } finally { await close(l.server); }
});

test('exact durable lookup is read-only and does not alter history or revision events', () => {
  const store = createSniperSignalStore(':memory:', { defaults: { enabled: true, symbols: ['EUR/USD'], timeframes: ['M15'], intervalMs: 10000 }, now: () => NOW });
  try {
    const epoch = store.acquire('fixture-owner'); const signal = raw(); delete signal.id; delete signal.signal_id;
    const id = 'c'.repeat(64); const row = { ...signal, id, signal_id: id, strategy: 'fixture', revision: 1 };
    assert.equal(store.commit({ owner: 'fixture-owner', epoch, revision: 1, signal: row }).created, true);
    const before = store.snapshot(); assert.equal(store.get(id).id, id); assert.equal(store.get(OTHER), null); assert.deepEqual(store.snapshot(), before); assert.equal(store.revisions(id).length, 1);
  } finally { store.close(); }
});

test('real app mounts the exact lookup behind the existing local authorization boundary', async () => {
  const token = 'synthetic-market-intelligence-token'; const config = { ...configFromEnv({}), localApiToken: token };
  const app = createApp({ store: createStore(':memory:'), config, signalService: { store: { get: id => id === ID ? raw() : null } } });
  const { server, url } = await start(app);
  try {
    assert.equal((await req(url)).status, 401);
    assert.equal((await req(url, ID, { headers: { 'x-aurum-local-api-token': token } })).status, 200);
    assert.equal((await req(url, ID, { method: 'POST', headers: { 'x-aurum-local-api-token': token } })).status, 405);
  } finally { await close(server); }
});
