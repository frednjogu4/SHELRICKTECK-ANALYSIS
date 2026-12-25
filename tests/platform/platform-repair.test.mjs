/* Regression tests of the platform repair (23 Dec 2026): honest Gold freshness, hosted read-only guard, Wilder
 * indicators in the v2 server, 2H candles, Parabolic SAR, the evidence record and market holidays. Offline. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { createApp, configFromEnv } from '../../server/app.js';
import { hostedRefusal, isHostedRuntime, HOSTED_ANALYSIS_POSTS } from '../../server/lib/hostedguard.js';
import { marketHoliday, marketStatus } from '../../server/lib/markethours.js';
import { resolveSymbolInput } from '../../server/lib/symbols.js';
import { parseGranularity } from '../../server/lib/limits.js';
import * as reference from '../../server/lib/indicators.js';
import * as v2 from '../../server/v2/signals.js';
import { describeDataSourceSelection, sessionNow } from '../../src/provenance.js';
import { buildAnalysis, buildSignal, evidenceRecord, indicatorRows, analysisDataState, SA_TIMEFRAMES } from '../../src/signalanalyzermodel.js';
import { requestCandleEvidence } from '../../src/candlehealth.js';
import { analyzeTimeframe } from '../../server/lib/analyzer.js';

const main = readFileSync(new URL('../../src/main.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const at = (...a) => Date.UTC(...a);
const NOW = at(2026, 11, 22, 12, 5);

function series(n, gran, { drift = 0.0004, endSec = NOW / 1000 } = {}) {
  const end = Math.floor(endSec / gran) * gran; let p = 1.1;
  return Array.from({ length: n }, (_, i) => {
    const open = p; p = p * (1 + drift * (Math.sin(i / 7) + 0.6));
    return { time: end - (n - 1 - i) * gran, open, close: p, high: Math.max(open, p) * 1.0003, low: Math.min(open, p) * 0.9997, volume: 10 };
  });
}

/* ---------- Gold freshness ---------- */
test('a failed Gold check never counts as data: the page dates its data by candles and ticks, not by the attempt', () => {
  const fn = main.slice(main.indexOf('function goldDataAtMs()'), main.indexOf('function renderGoldDataSourceSummary()'));
  assert.ok(fn.length > 100 && !fn.includes('goldAnalysisAt'));
  assert.doesNotMatch(main, /lastUpdateMs:goldAnalysisAt/);
  const read = new Function('state', 'bySym', 'GOLD_SYMBOL', 'goldUsingExnessResult', 'goldMt5Quote', 'goldEpochMs', fn + 'return goldDataAtMs();');
  const ms = v => (Number(v) > 0 ? (v > 1e12 ? v : v * 1000) : 0);
  assert.equal(read({ goldAnalysis: null }, { G: { p: null, t: 0 } }, 'G', () => false, null, ms), 0, 'nothing received = no data time');
  assert.equal(read({ goldAnalysis: null }, {}, 'G', () => true, null, ms), 0);
  assert.equal(read({ goldAnalysis: { latest_candle_time: NOW / 1000 } }, { G: { p: 1, t: NOW - 9000 } }, 'G', () => false, null, ms), NOW);
  assert.match(describeDataSourceSelection({ lastUpdateMs: 0, nowMs: NOW }).freshness, /^UNAVAILABLE/);
});

test('data source labels use LIVE / DELAYED / HISTORICAL / UNAVAILABLE; old data is never LIVE', () => {
  const f = age => describeDataSourceSelection({ lastUpdateMs: NOW - age, nowMs: NOW }).freshness;
  assert.match(f(20_000), /^LIVE/);
  assert.match(f(5 * 60_000), /^DELAYED/);
  assert.match(f(40 * 60_000), /^HISTORICAL .*not a current price/);
});

/* ---------- hosted guard ---------- */
test('hosted runtime is recognised from Render, Railway or the explicit runtime name only', () => {
  assert.equal(isHostedRuntime({ RENDER: 'true' }), true);
  assert.equal(isHostedRuntime({ RENDER_SERVICE_ID: 'srv-x' }), true);
  assert.equal(isHostedRuntime({ SHELRICKTECK_RUNTIME: 'render-readonly' }), true);
  for (const key of ['RAILWAY_ENVIRONMENT', 'RAILWAY_ENVIRONMENT_ID', 'RAILWAY_ENVIRONMENT_NAME', 'RAILWAY_PROJECT_ID', 'RAILWAY_SERVICE_ID']) assert.equal(isHostedRuntime({ [key]: 'x' }), true, key);
  assert.equal(isHostedRuntime({}), false);
});

test('every state-changing route of the server is refused on a hosted runtime unless it is a listed analysis', () => {
  const files = ['app.js', 'orbapi.js', 'paperreplayapi.js', 'snipersignalapi.js', 'snipersimulationruntime.js', 'lib/updatesapi.js', 'lib/drivebackup.js'];
  const src = files.map(f => readFileSync(new URL('../../server/' + f, import.meta.url), 'utf8')).join('\n');
  const routes = [...src.matchAll(/app\.(post|put|patch|delete)\('(\/api\/[^']+)'/g)].map(m => [m[1], m[2]]);
  assert.ok(routes.length > 25, 'routes found: ' + routes.length);
  const mutating = /order|buy|sell|close|fill|connect|session|proposal|refresh|confirm|portfolio|release|start|folder|settings|push|config|execute/;
  for (const [method, path] of routes) {
    const refusal = hostedRefusal({ method, path, body: {} });
    if (path !== '/api/local-session' && mutating.test(path) && !path.startsWith('/api/orb/')) assert.ok(refusal, path + ' must be refused');
    if (!refusal) assert.ok(HOSTED_ANALYSIS_POSTS.includes(path) || /\/stop$/.test(path), path + ' passes only because it is listed');
  }
  assert.equal(hostedRefusal({ method: 'POST', path: '/api/route/added/later' }), 'HOSTED_READ_ONLY');
  assert.equal(hostedRefusal({ method: 'GET', path: '/api/deriv/anything' }), 'HOSTED_NO_BROKER');
  assert.equal(hostedRefusal({ method: 'POST', path: '/API/Deriv/Order/' }), 'HOSTED_NO_BROKER', 'case and a trailing slash do not get around it');
  assert.equal(hostedRefusal({ method: 'POST', path: '/api/ctl/killswitch', body: { on: true } }), null, 'a stop is always allowed');
  assert.equal(hostedRefusal({ method: 'POST', path: '/api/ctl/killswitch', body: { on: false } }), 'HOSTED_READ_ONLY');
});

test('the running server refuses orders on a hosted runtime even with a valid token and an open release policy', async t => {
  const store = { listSignals: () => [], statsToday: () => ({}), getActive: () => null, addSignal() {}, flush() {} };
  const start = async (env = {}) => {
    const config = { ...configFromEnv({ AURUM_LOCAL_API_TOKEN: 'x'.repeat(32), ...env }) };
    const server = createServer(createApp({ store, config, releasePolicy: { executionAvailable: true, mode: 'DEMO_ONLY', demoExecution: true } }));
    await new Promise(r => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
    return (method, path) => new Promise((resolve, reject) => {
      const req = request({ port: server.address().port, host: '127.0.0.1', method, path, headers: { 'x-aurum-local-api-token': 'x'.repeat(32), 'content-type': 'application/json' } }, res => {
        let b = ''; res.on('data', d => { b += d; }); res.on('end', () => resolve({ status: res.statusCode, body: b }));
      });
      req.on('error', reject); req.end(method === 'POST' ? '{}' : undefined);
    });
  };
  const pc = await start();
  for (const env of [{ RENDER: 'true' }, { RAILWAY_ENVIRONMENT_NAME: 'production' }]) {
  const hosted = await start(env);
  for (const path of ['/api/deriv/order', '/api/deriv/pat/close', '/api/sniper/loop/start', '/api/ctl/killswitch/release', '/api/system/updates/settings']) {
    const r = await hosted('POST', path);
    assert.equal(r.status, 403, path); assert.match(r.body, /HOSTED_READ_ONLY/);
  }
  assert.equal(JSON.parse((await hosted('GET', '/api/platform/status')).body).runtime, 'render-readonly');
  }
  assert.equal(JSON.parse((await pc('GET', '/api/platform/status')).body).runtime, 'local');
  assert.doesNotMatch((await pc('POST', '/api/sniper/loop/stop')).body, /HOSTED_READ_ONLY/);
});

/* ---------- indicators ---------- */
test('the v2 signal engine uses the same Wilder RSI / ATR and seeded EMA as the reference library', () => {
  const rows = series(260, 60), closes = rows.map(r => r.close), near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + ' vs ' + b);
  near(v2.rsi(closes), reference.rsi(closes)); near(v2.atr(rows), reference.atr(rows)); near(v2.ema(closes, 200), reference.ema(closes, 200));
  assert.equal(v2.ema(closes.slice(0, 199), 200), null, 'no EMA 200 before 200 closes');
});

test('2H is a real provider timeframe end to end', async () => {
  assert.equal(SA_TIMEFRAMES.H2, 7200); assert.equal(parseGranularity(7200), 7200);
  const asked = [];
  const r = await requestCandleEvidence({ symbol: 'XAU/USD', timeframe: 'H2', mt5: false, fetchPublicCandles: async (...a) => { asked.push(a); return series(260, 7200); } });
  assert.equal(asked[0][1], 7200); assert.equal(r.candles.length, 260);
  const a = buildAnalysis({ symbol: 'XAU/USD', timeframe: 'H2', history: { source: 'Deriv public candles', candles: series(400, 7200) }, analyze: analyzeTimeframe, nowMs: NOW });
  assert.equal(a.status, 'AVAILABLE'); assert.ok(Number.isFinite(a.ema200) && Number.isFinite(a.rsi) && Number.isFinite(a.sar.value));
  assert.equal(a.gateFrame.key, '2h');
  assert.match(readFileSync(new URL('../../bridge/mt5_bridge.py', import.meta.url), 'utf8'), /"H2": getattr\(mt5, "TIMEFRAME_H2", None\)/);
});

test('Parabolic SAR sits below a rising market and above a falling one', () => {
  const up = Array.from({ length: 60 }, (_, i) => ({ time: i, open: 100 + i, close: 101 + i, high: 101.5 + i, low: 99.5 + i }));
  const down = up.map(c => ({ ...c, open: 300 - c.open, close: 300 - c.close, high: 300 - c.low, low: 300 - c.high }));
  const u = reference.parabolicSAR(up), d = reference.parabolicSAR(down);
  assert.equal(u.direction, 'UP'); assert.ok(u.value < up.at(-1).low);
  assert.equal(d.direction, 'DOWN'); assert.ok(d.value > down.at(-1).high);
});

/* ---------- evidence record ---------- */
test('a signal explains itself: support, contradiction, invalidation, confidence rule and data state', () => {
  const a = buildAnalysis({ symbol: 'EUR/USD', timeframe: 'H1', history: { source: 'Deriv public candles', candles: series(400, 3600) }, analyze: analyzeTimeframe, nowMs: NOW });
  const reading = { symbol: 'EUR/USD', signal: 'BUY', confidence: 72, entry: 1.1, stop_loss: 1.09, tp1: 1.115, tp2: 1.12, latest_candle_time: NOW / 1000, source: 'Deriv public candles' };
  const rows = indicatorRows(a), s = buildSignal(a, reading, NOW), e = evidenceRecord(a, s, rows, NOW, 'LIVE');
  assert.equal(e.direction, 'BUY'); assert.ok(e.supporting.length > 0);
  assert.equal(new Set([...e.supporting, ...e.contradicting]).size, e.supporting.length + e.contradicting.length);
  assert.ok(e.invalidation.some(x => /lower stop reference 1\.09/.test(x)));
  assert.equal(e.confidence, 72); assert.match(e.confidenceRule, /validated scan's own quality score/); assert.equal(e.analysedAt, a.analysedAt); assert.equal(e.source, 'Deriv public candles');
  const wait = evidenceRecord(a, buildSignal(a, { ...reading, signal: 'WAIT' }, NOW), rows, NOW);
  assert.equal(wait.direction, 'WAIT'); assert.deepEqual([wait.supporting, wait.contradicting, wait.invalidation], [[], [], []]);
  const none = evidenceRecord(null, null, [], NOW);
  assert.equal(none.dataState, 'UNAVAILABLE'); assert.equal(none.analyticalStatus, 'DATA UNAVAILABLE'); assert.equal(none.confidence, null);
  const stale = evidenceRecord({ ...a, stale: true }, buildSignal({ ...a, stale: true }, reading, NOW), rows, NOW, 'LIVE');
  assert.equal(stale.direction, 'WAIT', 'a stale reading supports no direction'); assert.equal(stale.confidence, null);
});

test('LIVE needs current candles and a live quote; simulated and stale series say so', () => {
  const a = { status: 'AVAILABLE', source: 'Deriv public candles', feedLive: true, stale: false };
  assert.equal(analysisDataState(a, 'LIVE'), 'LIVE'); assert.equal(analysisDataState(a, 'STALE'), 'DELAYED'); assert.equal(analysisDataState(a), 'DELAYED');
  assert.equal(analysisDataState({ ...a, stale: true }, 'LIVE'), 'HISTORICAL');
  assert.equal(analysisDataState({ ...a, source: 'Synthetic replay' }, 'LIVE'), 'SIMULATED');
  for (const k of ['sigFor', 'sigAgainst', 'sigInvalid', 'sigConfRule', 'sigData']) assert.ok(html.includes(`data-sa="${k}"`), k);
});

/* ---------- market holidays and names ---------- */
test('Christmas, New Year and Good Friday close the right markets, from 22:00 UTC the evening before', () => {
  assert.equal(marketHoliday('forex', at(2026, 11, 24, 21, 59)), null);
  const xmas = marketHoliday('forex', at(2026, 11, 24, 22));
  assert.equal(xmas.name, 'Christmas Day'); assert.equal(xmas.reopensAt, at(2026, 11, 27, 22), 'Friday 25 December runs into the weekend');
  assert.match(marketHoliday('commodities', at(2027, 0, 1, 12)).name, /^New Year/);
  assert.equal(marketHoliday('crypto', at(2026, 11, 25, 12)), null, 'crypto trades');
  for (const [y, m, d] of [[2025, 3, 18], [2026, 3, 3], [2027, 2, 26], [2028, 3, 14]]) {
    assert.equal(marketHoliday('commodities', at(y, m, d, 12)).name, 'Good Friday', String(y)); assert.equal(marketHoliday('forex', at(y, m, d, 12)), null);
  }
  const s = marketStatus({ c: 'forex' }, at(2026, 11, 25, 12));
  assert.equal(s.open, false); assert.equal(s.label, 'CLOSED'); assert.match(s.detail, /Christmas Day.*brokers differ.*Sun, 27 Dec 2026 22:00/);
  assert.equal(marketStatus({ c: 'crypto' }, at(2026, 11, 25, 12)).open, true);
  assert.match(sessionNow(at(2026, 11, 25, 12)).label, /holiday/);
});

test('US500 and the other common index names reach the listed instrument', () => {
  assert.equal(resolveSymbolInput('US500'), 'SPX500'); assert.equal(resolveSymbolInput('ustec'), 'NAS100');
  assert.equal(resolveSymbolInput('DE40'), 'GER40'); assert.equal(resolveSymbolInput('XAUUSD'), 'XAU/USD'); assert.equal(resolveSymbolInput('NOPE'), null);
});

test('Sniper: a confirmed opposite setup withdraws the older open signal, keeps it in history and claims no stop', async () => {
  const { createSniperSignalStore } = await import('../../server/lib/snipersignalstore.js');
  const { createSniperSignalWorker } = await import('../../server/lib/snipersignalworker.js');
  const { outcomeLabel } = await import('../../src/sniperdashboardmodel.js');
  const step = 60, start = 1800000030000;
  let clock = start, side = 'BUY';
  const candles = () => {
    const end = Math.floor(clock / 1000 / step) * step, sign = side === 'BUY' ? 1 : -1;
    return Array.from({ length: 260 }, (_, i) => {
      /* Both series meet near the same price, so the older signal's own stop and targets are never touched. */
      const p = 200 + sign * ((i - 258) * 0.1 + (i * i - 258 * 258) * 0.001 + Math.sin(i / 4) * 0.01);
      return { time: end - (259 - i) * step, open: p - sign * 0.04, high: p + 0.08, low: p - 0.08, close: p + sign * 0.04, volume: 0 };
    });
  };
  const catalog = [{ symbol: 'EUR/USD', supported: true, source: 'SYNTHETIC FIXTURE' }];
  const store = createSniperSignalStore(':memory:', { defaults: { enabled: true, symbols: ['EUR/USD'], timeframes: ['M1'], intervalMs: 10000 }, now: () => clock });
  const worker = createSniperSignalWorker({ store, catalog, now: () => clock, fetchHistory: async () => ({ candles: candles(), source: 'SYNTHETIC FIXTURE' }) });
  try {
    await worker.tick();
    assert.deepEqual(store.open().map(s => s.side), ['BUY']);
    const first = store.open()[0];
    clock = start + 60000; side = 'SELL';
    await worker.tick();
    const open = store.open();
    assert.deepEqual(open.map(s => s.side), ['SELL'], 'opposite ideas are not left open together');
    const old = store.history().find(s => s.id === first.id);
    assert.equal(old.status, 'INVALIDATED');
    assert.equal(old.reason, 'REVERSED_BY_OPPOSITE_CONFIRMED_SETUP');
    assert.equal(old.entry, first.entry, 'the recorded signal itself is unchanged');
    assert.equal(old.reversedBy, open[0].id);
    assert.deepEqual(store.revisions(first.id).map(r => r.data.status), ['ACTIVE', 'INVALIDATED']);
    assert.match(outcomeLabel(old.status, old.reason)[0], /reversed/i);
    assert.match(outcomeLabel('INVALIDATED', 'STOP_REFERENCE_OBSERVED_NOT_A_FILL')[0], /Stop reference/);
  } finally { await worker.close(); store.close(); }
});

test('GER40 has a daily index source on the PC server, like the hosted Worker', async () => {
  const { dailyIndex } = await import('../../server/lib/indices.js');
  assert.equal(dailyIndex('GER40').yahoo, '^GDAXI');
  assert.equal(dailyIndex('US30').yahoo, '^DJI');
  assert.equal(dailyIndex('EUR/USD'), null);
  assert.equal(dailyIndex('constructor'), null);
});
