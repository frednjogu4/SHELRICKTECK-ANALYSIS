/* Market Intelligence — registry, store, scanner resilience (no network: providers are fakes). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildRegistry, filterRegistry, canonicalFromDeriv } from '../lib/intel/registry.js';
import { createIntelScanner, createCircuitBreaker, createRateLimiter } from '../lib/intel/scanner.js';
import { createMemoryIntelStore, openIntelStore } from '../lib/intel/store.js';
import { createFrameFetcher } from '../lib/intel/frames.js';
import { fakeProviders, NOW } from './helpers/intel-fixtures.mjs';

const dataListing = () => { const d = join(process.cwd(), 'server', 'data'); return existsSync(d) ? readdirSync(d).sort() : null; };
const DATA_BEFORE = dataListing();
const fakeClock = (start = NOW) => { let t = start; return { now: () => t, advance: (ms) => { t += ms; }, sleep: async (ms) => { t += ms; } }; };

test('registry: catalogue + live list, deduplicated, categorised, unavailable categories reported', async () => {
  const p = fakeProviders();
  const reg = buildRegistry({ activeSymbols: await p.fetchActiveSymbols(), nowMs: NOW });
  const ids = reg.instruments.map((i) => i.id);
  assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');
  assert.equal(canonicalFromDeriv('frxEURUSD'), 'EUR/USD');
  assert.equal(reg.instruments.find((i) => i.id === 'USD/ZAR').subcategory, 'exotic');
  assert.equal(reg.instruments.find((i) => i.id === 'XAU/USD').category, 'metals');
  assert.equal(reg.instruments.find((i) => i.id === 'EUR/USD').verified, true);
  // catalogue entries the live list does not carry are unavailable, with a reason
  const gbp = reg.instruments.find((i) => i.id === 'GBP/USD');
  assert.equal(gbp.available, false); assert.equal(gbp.unavailableReason, 'PROVIDER_DOES_NOT_LIST_NOT_LISTED');
  // indices: Yahoo publishes intraday + daily (no 2H/4H); US100 is an alias of NAS100, not an independent market
  const us100 = reg.instruments.find((i) => i.id === 'US100');
  assert.equal(us100.aliasOf, 'NAS100'); assert.deepEqual(us100.timeframes, ['1D', '1H', '30M', '15M', '5M', '1M']);
  assert.ok(!us100.timeframes.includes('4H') && !us100.timeframes.includes('2H'), 'Yahoo has no 2h/4h interval: never claimed');
  // universal additions: US stocks (Yahoo-mapped, unverified until fetched) and oil futures
  assert.equal(reg.categories.stocks.total, 3);
  for (const s of ['AAPL', 'MSFT', 'NVDA']) { const a = reg.instruments.find((i) => i.id === s); assert.ok(a, s); assert.equal(a.assetClass, 'stocks'); assert.equal(a.available, true); }
  for (const s of ['WTI', 'BRENT']) { const o = reg.instruments.find((i) => i.id === s); assert.ok(o, s); assert.equal(o.assetClass, 'oil'); assert.equal(o.category, 'commodities'); }
  // keyed providers without a server key are reported NOT_CONFIGURED, never silently available
  assert.equal(reg.instruments.find((i) => i.id === 'AAPL').providers.find((p) => p.provider === 'twelvedata').status, 'NOT_CONFIGURED');
  assert.equal(reg.categories.etfs.available, 0);
  assert.equal(filterRegistry(reg, { category: 'forex', available: true }).every((i) => i.category === 'forex' && i.available), true);
  for (const k of ['mode', 'executionAvailable', 'realExecution']) assert.ok(k in reg);
  assert.equal(reg.executionAvailable, false);
});

test('registry: when the live list cannot be read, catalogue instruments are UNVERIFIED, not invented', () => {
  const reg = buildRegistry({ activeSymbols: null, activeSymbolsError: 'not reachable', nowMs: NOW });
  const eur = reg.instruments.find((i) => i.id === 'EUR/USD');
  assert.equal(eur.available, true); assert.equal(eur.verified, false);
  assert.equal(reg.providers[0].status, 'ACTIVE_SYMBOLS_UNAVAILABLE');
  assert.equal(reg.instruments.some((i) => i.origin === 'deriv-active-symbols'), false);
});

test('rate limiter and circuit breaker behave on a fake clock', async () => {
  const c = fakeClock();
  const acquire = createRateLimiter({ ratePerMin: 60, clock: c.now, sleep: c.sleep });
  const t0 = c.now();
  for (let i = 0; i < 25; i++) await acquire();
  // capacity 10 immediately, then 1 per second
  assert.ok(c.now() - t0 >= 14_000 && c.now() - t0 <= 16_000, String(c.now() - t0));
  const br = createCircuitBreaker({ failureThreshold: 3, cooldownMs: 60_000, clock: c.now });
  br.failure(); br.failure(); assert.equal(br.state(), 'CLOSED');
  br.failure(); assert.equal(br.state(), 'OPEN'); assert.equal(br.canPass(), false);
  c.advance(60_000); assert.equal(br.state(), 'HALF_OPEN'); assert.equal(br.canPass(), true);
  br.success(); assert.equal(br.state(), 'CLOSED');
});

function scannerWith({ store = createMemoryIntelStore(), failCodes = new Set(), clock = fakeClock(), calls = [], newsProvider } = {}) {
  const p = fakeProviders({ failCodes, calls, now: clock.now });
  const frames = createFrameFetcher({ fetchCandlesByCode: p.fetchCandlesByCode, fetchImpl: p.fetchImpl, clock: clock.now, cacheMs: 0 });
  const scanner = createIntelScanner({
    loadRegistry: async () => buildRegistry({ activeSymbols: await p.fetchActiveSymbols(), nowMs: clock.now() }),
    fetchFrames: frames.fetchFrames, store, clock: clock.now, sleep: clock.sleep, random: () => 0,
    intervalMs: 15 * 60000, concurrency: 2, retry: { attempts: 2, baseMs: 100 }, breaker: { failureThreshold: 1, cooldownMs: 600000 },
    providerLimits: { 'deriv-public': { ratePerMin: 6000 } }, newsProvider
  });
  return { scanner, store, clock, calls };
}

test('scanner: scans every available instrument, records once per scan, detects changes', async () => {
  const { scanner, store } = scannerWith();
  const r = await scanner.runScan({ trigger: 'manual' });
  assert.equal(r.skipped, false);
  // 4 live-listed Deriv instruments + 6 index sources + 5 universal additions
  // (WTI, BRENT, AAPL, MSFT, NVDA on Yahoo, unverified until fetched)
  assert.equal(r.stats.instruments, 15);
  assert.equal(r.stats.analysed + r.stats.unavailable + r.stats.skipped, 15);
  const latest = store.latestRecords();
  for (const id of ['EUR/USD', 'XAU/USD', 'USD/ZAR', 'VOL 75']) assert.notEqual(latest.find((x) => x.symbol === id).classification, 'UNAVAILABLE');
  // the Yahoo source is down in this test: those rows are UNAVAILABLE, or skipped once its breaker opens — never invented
  for (const row of latest.filter((x) => ['US30', 'NAS100', 'SPX500', 'US100', 'GER40', 'UK100', 'WTI', 'BRENT', 'AAPL', 'MSFT', 'NVDA'].includes(x.symbol))) assert.equal(row.classification, 'UNAVAILABLE');
  assert.equal(new Set(latest.map((x) => x.symbol)).size, latest.length);
  for (const row of latest) { assert.equal(row.record.executionAvailable, false); assert.equal(row.record.matrix.length, 8); }
  const st = scanner.status();
  assert.equal(st.lastSuccessfulScan.stats.instruments, 15);
  assert.equal(st.executionAvailable, false);
});

test('scanner: concurrent triggers are single-flight; a completed slot is not re-scanned after a restart', async () => {
  const shared = createMemoryIntelStore();
  const clock = fakeClock();
  const a = scannerWith({ store: shared, clock });
  const [x, y] = await Promise.all([a.scanner.runScan({ trigger: 'schedule' }), a.scanner.runScan({ trigger: 'schedule' })]);
  assert.equal(x.skipped, false); assert.deepEqual(y, { skipped: true, reason: 'SCAN_IN_PROGRESS' });
  const b = scannerWith({ store: shared, clock }); // "restart": new scanner, same store, same slot
  assert.deepEqual(await b.scanner.runScan({ trigger: 'schedule' }), { skipped: true, reason: 'SLOT_ALREADY_COMPLETED', slot: Math.floor(clock.now() / (15 * 60000)) });
  assert.equal(shared.lastScans().filter((s) => s.status === 'COMPLETED').length, 1);
});

test('scanner: a scan left RUNNING by a crash is marked ABANDONED on start', () => {
  const store = createMemoryIntelStore();
  store.beginScan({ id: 'scan-crashed', slot: 1, trigger: 'schedule', startedAt: NOW - 1000 });
  scannerWith({ store });
  assert.equal(store.lastScans().find((s) => s.id === 'scan-crashed').status, 'ABANDONED');
});

test('scanner: a provider outage is retried with backoff, opens the breaker, and never crashes the scan', async () => {
  const calls = [];
  const { scanner, clock } = scannerWith({ failCodes: new Set(['frxEURUSD', 'frxXAUUSD', 'frxUSDZAR', 'R_75']), calls });
  const t0 = clock.now();
  const r = await scanner.runScan({ trigger: 'manual' });
  assert.equal(r.failed, undefined);
  assert.ok(r.stats.providerFailures >= 1);
  assert.ok(r.stats.skipped >= 1, 'later instruments skipped while the breaker is open');
  assert.ok(clock.now() - t0 >= 100, 'backoff waited');
  assert.equal(scanner.status().providers['deriv-public'].state, 'OPEN');
});

test('scanner: later outcomes are filled from exact bars only (research history)', async () => {
  const store = createMemoryIntelStore();
  const clock = fakeClock();
  const s1 = scannerWith({ store, clock });
  await s1.scanner.runScan({ trigger: 'manual' });
  clock.advance(13 * 3600_000); // 13 hours later: 12-bar horizon on 1H has elapsed
  await s1.scanner.runScan({ trigger: 'manual' });
  const hist = store.history('EUR/USD', { timeframe: '1H' });
  assert.equal(hist.length, 2);
  const first = hist[1];
  assert.ok(first.outcome, 'first reading has an outcome');
  assert.equal(first.outcome.horizonBars, 12);
  assert.equal(first.outcome.exitTime, first.lastClosedTime + 12 * 3600);
  assert.equal(first.outcome.pathValid, true); assert.equal(first.outcome.pathGaps, 0); assert.equal(first.outcome.observedBars, 12); assert.ok(Number.isFinite(first.outcome.movementPct)); assert.ok(Number.isFinite(first.outcome.maxUpPct)); assert.ok(Number.isFinite(first.outcome.maxDownPct));
});

test('sqlite store: additive tables, unique per scan and instrument, survives reopen', () => {
  if (!process.getBuiltinModule?.('node:sqlite')) return;
  const dir = mkdtempSync(join(tmpdir(), 'intel-store-'));
  try {
    const path = join(dir, 'intel.sqlite');
    let st = openIntelStore(path);
    st.beginScan({ id: 's1', slot: 5, trigger: 'manual', startedAt: NOW });
    const rec = { symbol: 'EUR/USD', analysisTimeframe: '1H', classification: 'NEUTRAL', reasons: ['EVIDENCE_BELOW_THRESHOLD'], analysedAt: new Date(NOW).toISOString(), timeframes: [], evidenceScore: 3, confidence: 2, coverage: 0.9 };
    assert.equal(st.recordResult('s1', rec).inserted, true);
    assert.equal(st.recordResult('s1', rec).inserted, false, 'duplicate ignored');
    st.finishScan('s1', { status: 'COMPLETED', finishedAt: NOW + 1, stats: { instruments: 1 } });
    const id=st.history('EUR/USD')[0].id;
    st.recordOutcome({resultId:id,horizonBars:12,horizonSec:43200,exitTime:NOW/1000+43200,exitClose:101,returnPct:1,evaluatedAt:NOW+1,diagnostics:{pathValid:true,pathGaps:1,observedBars:11,movementPct:1,maxUpPct:2,maxDownPct:0.5,mfePct:2,maePct:0.5,pathDrawdownPct:0.3}});
    st.close();
    st = openIntelStore(path);
    assert.equal(st.slotCompleted(5), true);
    assert.equal(st.history('EUR/USD').length, 1);
    assert.equal(st.history('EUR/USD')[0].outcome.pathGaps,1); assert.equal(st.history('EUR/USD')[0].outcome.observedBars,11); assert.equal(st.history('EUR/USD')[0].outcome.mfePct,2);
    assert.equal(st.recordResult('s2', { ...rec, classification: 'BULLISH', analysedAt: new Date(NOW + 60000).toISOString() }).changed, true);
    st.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('frame fetches deduplicate in flight and cancellation belongs only to the last caller', async () => {
  const p = fakeProviders(), inst = buildRegistry({ activeSymbols: await p.fetchActiveSymbols(), nowMs: NOW }).instruments.find(i => i.id === 'EUR/USD');
  let calls = 0, providerSignal = null, resolve;
  const frames = createFrameFetcher({ clock: () => NOW, cacheMs: 0, fetchCandlesByCode: (_code, _sec, _n, _end, opts) => { calls++; providerSignal = opts.signal; return new Promise(r => { resolve = r; }); } });
  const a = new AbortController(), b = new AbortController();
  const first = frames.fetchFrames(inst, ['1H'], { signal: a.signal }), second = frames.fetchFrames(inst, ['1H'], { signal: b.signal });
  await new Promise(r => setImmediate(r));
  assert.equal(calls, 1); assert.equal(frames.stats().deduplicated, 1);
  a.abort(); await assert.rejects(first, e => e.code === 'SCAN_CANCELLED'); assert.equal(providerSignal.aborted, false);
  const rows = await p.fetchCandlesByCode('frxEURUSD', 3600, 100);
  resolve(rows); assert.equal((await second)['1H'].candles.length, 100);
  assert.equal((await frames.fetchFrames(inst, ['1H']))['1H'].candles.length, 100); assert.equal(calls, 1); assert.equal(frames.stats().cacheHits, 1);
});

test('cancelling a sole frame caller aborts its request and a late response cannot poison the replacement', async () => {
  const p = fakeProviders(), inst = buildRegistry({ activeSymbols: await p.fetchActiveSymbols(), nowMs: NOW }).instruments.find(i => i.id === 'EUR/USD');
  const requests = [];
  const frames = createFrameFetcher({ clock: () => NOW, cacheMs: 0, fetchCandlesByCode: (_code, _sec, _n, _end, opts) => new Promise(resolve => requests.push({ signal: opts.signal, resolve })) });
  const controller = new AbortController(), first = frames.fetchFrames(inst, ['1H'], { signal: controller.signal });
  await new Promise(r => setImmediate(r)); controller.abort(); await assert.rejects(first, e => e.code === 'SCAN_CANCELLED'); assert.equal(requests[0].signal.aborted, true);
  const second = frames.fetchFrames(inst, ['1H']); await new Promise(r => setImmediate(r)); assert.equal(requests.length, 2);
  const rows = await p.fetchCandlesByCode('frxEURUSD', 3600, 100);
  requests[0].resolve([]); requests[1].resolve(rows); assert.equal((await second)['1H'].candles.length, 100);
  assert.equal((await frames.fetchFrames(inst, ['1H']))['1H'].candles.length, 100); assert.equal(requests.length, 2);
});

test('scanner stop aborts provider work and persists cancellation diagnostics without marking a failed scan', async () => {
  const p = fakeProviders(), store = createMemoryIntelStore(), clock = fakeClock();
  let started = 0, providerSignal = null;
  const frames = createFrameFetcher({ clock: clock.now, fetchCandlesByCode: (_code, _sec, _n, _end, opts) => { started++; providerSignal = opts.signal; return new Promise(() => {}); } });
  const scanner = createIntelScanner({ loadRegistry: async () => buildRegistry({ activeSymbols: await p.fetchActiveSymbols(), nowMs: clock.now() }), fetchFrames: frames.fetchFrames, store, clock: clock.now, sleep: clock.sleep, concurrency: 1, timeframes: ['1H'], retry: { attempts: 1, baseMs: 1 } });
  const run = scanner.runScan({ symbols: ['EUR/USD'] }); await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r));
  assert.ok(started > 0); scanner.stop(); const result = await run;
  assert.equal(result.reason, 'SCAN_CANCELLED'); assert.equal(result.skipped, true); assert.equal(providerSignal.aborted, true);
  assert.equal(store.lastScans()[0].status, 'ABANDONED'); assert.equal(store.lastScans()[0].stats.reason, 'SCAN_CANCELLED'); assert.ok(Number.isFinite(store.lastScans()[0].stats.durationMs));
  assert.ok(scanner.status().lastAttemptAt); assert.equal(scanner.status().recentScans[0].stats.reason, 'SCAN_CANCELLED');
});

test('scanner limiter and retry waits are abortable even when the injected sleep ignores cancellation', async () => {
  const clock = fakeClock(), acquire = createRateLimiter({ ratePerMin: 60, clock: clock.now, sleep: () => new Promise(() => {}) });
  for (let i = 0; i < 10; i++) await acquire();
  const controller = new AbortController(), waiting = acquire(controller.signal); await new Promise(r => setImmediate(r)); controller.abort();
  await assert.rejects(waiting, e => e.code === 'SCAN_CANCELLED');
  const p = fakeProviders(), store = createMemoryIntelStore(); let sleeping = false;
  const scanner = createIntelScanner({ loadRegistry: async () => buildRegistry({ activeSymbols: await p.fetchActiveSymbols(), nowMs: clock.now() }), fetchFrames: async () => Object.defineProperty({ '1H': { error: 'PROVIDER_ERROR' } }, '__allFailed', { value: true }), store, clock: clock.now, sleep: () => { sleeping = true; return new Promise(() => {}); }, concurrency: 1, timeframes: ['1H'], retry: { attempts: 2, baseMs: 1 } });
  const run = scanner.runScan({ symbols: ['EUR/USD'] }); await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r)); assert.equal(sleeping, true); scanner.stop(); assert.equal((await run).reason, 'SCAN_CANCELLED');
});

test('scanner distinguishes thrown provider timeouts from invalid primary candles', async () => {
  const p = fakeProviders(), reg = buildRegistry({ activeSymbols: await p.fetchActiveSymbols(), nowMs: NOW });
  const clock = fakeClock(), store = createMemoryIntelStore();
  const scanner = createIntelScanner({ loadRegistry: async () => reg, fetchFrames: async () => { throw Object.assign(new Error('provider timeout'), { name: 'TimeoutError' }); }, store, clock: clock.now, sleep: clock.sleep, concurrency: 1, timeframes: ['1H'], retry: { attempts: 1, baseMs: 1 } });
  const timeout = await scanner.runScan({ symbols: ['EUR/USD'] }); assert.equal(timeout.stats.providerFailures, 1); assert.equal(timeout.stats.timeouts, 1); assert.equal(timeout.stats.frameFailures.PROVIDER_TIMEOUT, 1); assert.equal(timeout.stats.marketFailures[0].status, 'PROVIDER_FAILED');
  const rows = await p.fetchCandlesByCode('frxEURUSD', 3600, 100); rows[50] = rows[49];
  const invalid = createIntelScanner({ loadRegistry: async () => reg, fetchFrames: async () => ({ '1H': { candles: rows, source: 'fixture' } }), store: createMemoryIntelStore(), clock: clock.now, sleep: clock.sleep, concurrency: 1, timeframes: ['1H'], retry: { attempts: 1, baseMs: 1 } });
  const result = await invalid.runScan({ symbols: ['EUR/USD'] }); assert.equal(result.stats.invalid, 1); assert.equal(result.stats.invalidInstruments, 1); assert.equal(result.stats.bySignalClassification.INVALID_DATA, 1); assert.equal(result.stats.marketFailures[0].status, 'INVALID_DATA');
});

test('frame timeout aborts provider work and is exposed without leaking provider details', async () => {
  const p=fakeProviders(),inst=buildRegistry({activeSymbols:await p.fetchActiveSymbols(),nowMs:NOW}).instruments.find(i=>i.id==='EUR/USD');let signal=null;
  const frames=createFrameFetcher({clock:()=>NOW,timeoutMs:5,fetchCandlesByCode:(_code,_sec,_n,_end,opts)=>{signal=opts.signal;return new Promise(()=>{});}});
  const request=frames.fetchFrames(inst,['1H']);await new Promise(r=>setTimeout(r,15));const value=await request;assert.equal(value['1H'].error,'PROVIDER_TIMEOUT');assert.equal(signal.aborted,true);assert.equal(frames.stats().timeouts,1);assert.equal(frames.stats().failures,1);assert.equal(value.__allFailed,true);
});

test('the production data folder is not touched by these tests', () => {
  assert.deepEqual(dataListing(), DATA_BEFORE);
});
