import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { platformStatus, PLATFORM_TTL_MS } from '../../server/lib/platformcontract.js';
import { RELEASE_POLICY } from '../../server/lib/releasepolicy.js';
import { createReadOnlyWorker } from '../../cloudflare/worker.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'market-execution-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, [
  `export * from ${JSON.stringify(join(root, 'src/command/executionstatus.ts'))};`,
  `export { EMPTY_PROBE, recordProbe } from ${JSON.stringify(join(root, 'src/command/health.ts'))};`,
  `export { CommandStore, START_DELAY_MS } from ${JSON.stringify(join(root, 'src/command/store.ts'))};`,
  `export { ExecutionStatus } from ${JSON.stringify(join(root, 'src/command/components/ExecutionStatus.tsx'))};`,
  `export { COMMAND_CSS } from ${JSON.stringify(join(root, 'src/command/styles.ts'))};`
].join('\n'));
const out = join(dir, 'execution.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const NOW = Date.UTC(2026, 11, 25, 12, 0, 0);
const SHA = 'abcdef1234567890abcdef1234567890abcdef12';
const OTHER_SHA = 'fedcba9876543210fedcba9876543210fedcba98';
const ID = 'b123456789abc';
const OTHER_ID = 'babcdef123456';
const release = (over = {}) => ({ id: ID, version: '1.0.0', git: SHA.slice(0, 12), builtAt: '2026-12-24T10:00:00Z', ...over });
const health = (over = {}) => ({ ok: true, runtime: 'local', ...over });
const platform = (over = {}) => platformStatus({ runtime: 'local', release: release(), now: NOW, deploymentSha: SHA, ...over });
const probe = (body, status = 200, at = NOW) => M.recordProbe(M.EMPTY_PROBE, { ok: status >= 200 && status < 300, status, body, ms: 8, error: status >= 400 ? 'fixture error' : '' }, at);
const quote = (at = NOW, source = 'deriv', price = 1.1) => ({ price, bid: null, ask: null, at, source, sourceLabel: source === 'deriv' ? 'Public price feed (Deriv)' : source === 'mt5' ? 'Broker bid/ask (Exness MT5 bridge)' : null, freshness: 'LIVE' });
const base = (over = {}) => ({ now: NOW, hosted: false, expectedRuntime: 'local', pageBuildId: null, api: M.EMPTY_PROBE, platform: M.EMPTY_PROBE, manifest: M.EMPTY_PROBE, feed: { status: 'idle', detail: '', lastTickAt: 0 }, quotes: [], analyses: { lastOkAt: null, ok: 0, failed: 0, lastError: '', source: '', lastDataAt: null, lastDataSource: '', lastDataStale: false, lastFreshAt: null, lastFreshSource: '', lastEngineError: '', engineErrors: 0 }, scan: { busy: false, lastAt: 0, failed: false }, broker: { hosted: false, transport: 'DISCONNECTED', broker: 'DISCONNECTED', mode: null, snapshotAt: null, execution: 'UNAVAILABLE', releaseCode: RELEASE_POLICY.code }, frontendErrors: [], lastDeploymentVerification: null, ...over });
const evidence = (over = {}) => M.executionStatus(base(over));
const data = (over = {}) => ({ ...base().analyses, ...over });
const feed = (status, at = 0) => ({ status, detail: '', lastTickAt: at });
const value = (e, section, field = 'overall') => e[section][field].state;

function timerHarness(over = {}) {
  let now = NOW, id = 0;
  const timers = new Map(), calls = [];
  const deps = {
    instruments: [{ s: 'EUR/USD', n: 'Euro', d: 5, deriv: 'frxEURUSD' }], quote: () => quote(), reading: () => null, signalCell: () => null,
    scanState: () => ({ busy: false, lastAt: 0, failed: false }), scanNow: () => {}, canAnalyze: () => true,
    analyze: async (symbol, tf) => ({ symbol, timeframe: tf, status: 'AVAILABLE', engine: 'OK', source: 'Deriv public candles', chart: [{ t: now - 1000, o: 1, h: 2, l: 1, c: 1 }] }),
    dailyCandles: async () => ({ candles: [], source: '' }), lease: () => ({ expiresAt: null }), setupScore: () => null,
    calendar: () => ({ entries: [], source: '', fetchedAt: null, error: '' }), loadCalendar: () => {}, news: () => ({ items: null, error: '' }), loadNews: () => {}, headlineMarkets: () => [],
    feed: () => feed('idle'), broker: () => base().broker, probe: async path => { calls.push(path); return { ok: true, status: 200, body: path === '/api/health' ? health() : path === '/api/platform/status' ? platform({ now }) : path === '/build.json' ? release() : {}, ms: 1, error: '' }; },
    hosted: () => false, expectedRuntime: () => 'local', buildId: () => ID, pinned: () => false, togglePin: () => {}, openSignalAnalyzer: () => {}, storage: null, now: () => now,
    setTimeout: (fn, ms) => { const key = ++id; timers.set(key, { fn, at: now + ms }); return key; }, clearTimeout: key => timers.delete(key), ...over
  };
  const advance = ms => { now += ms; for (const [key, timer] of [...timers]) if (timer.at <= now) { timers.delete(key); timer.fn(); } };
  return { deps, calls, timers, advance, setTime: value => { now = value; } };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

// Initial and independently observed application state.
test('initial status is honest, with read-only permissions fixed by the canonical policy', () => {
  const e = evidence();
  assert.equal(value(e, 'market'), 'UNVERIFIED'); assert.equal(value(e, 'market', 'provider'), 'UNVERIFIED'); assert.equal(value(e, 'market', 'freshness'), 'UNVERIFIED');
  assert.equal(value(e, 'analysis'), 'UNVERIFIED'); assert.equal(value(e, 'analysis', 'scan'), 'UNVERIFIED');
  assert.equal(value(e, 'application'), 'UNVERIFIED'); assert.equal(value(e, 'application', 'frontend'), 'VERIFIED'); assert.equal(value(e, 'application', 'api'), 'UNVERIFIED'); assert.equal(value(e, 'application', 'broker'), 'UNAVAILABLE');
  assert.equal(value(e, 'deployment'), 'UNVERIFIED'); assert.equal(value(e, 'deployment', 'identity'), 'UNVERIFIED'); assert.equal(value(e, 'deployment', 'verification'), 'UNVERIFIED');
  assert.equal(e.market.activeProvider, null); assert.equal(e.market.lastUpdate, null); assert.equal(e.application.lastHealth, null); assert.equal(e.deployment.lastVerification, null);
  assert.deepEqual(e.permissions, { mode: 'READ-ONLY', modeValue: { state: 'VERIFIED', detail: e.permissions.modeValue.detail }, inspection: { state: 'AVAILABLE', detail: e.permissions.inspection.detail }, research: { state: 'AVAILABLE', detail: e.permissions.research.detail }, execution: { state: 'DISABLED', detail: e.permissions.execution.detail }, transactions: { state: 'DISABLED', detail: e.permissions.transactions.detail }, automated: { state: 'DISABLED', detail: e.permissions.automated.detail } });
  assert.deepEqual([RELEASE_POLICY.mode, RELEASE_POLICY.executionAvailable, RELEASE_POLICY.automaticEntries, RELEASE_POLICY.automaticClosures, RELEASE_POLICY.realExecution], ['ANALYSIS_ONLY', false, false, false, false]);
});

test('HTTP 200 is application evidence only when the health contract is valid; errors and network failures remain distinct', () => {
  for (const body of [{}, { ok: true }, { ok: false, runtime: 'local' }, { ok: true, runtime: 'unknown' }]) {
    const e = evidence({ api: probe(body) }); assert.equal(value(e, 'application', 'api'), 'ERROR'); assert.equal(value(e, 'market'), 'UNVERIFIED'); assert.equal(e.application.lastHealth, null);
  }
  const good = probe(health()); const e = evidence({ api: good }); assert.equal(value(e, 'application'), 'VERIFIED'); assert.equal(value(e, 'application', 'api'), 'VERIFIED'); assert.equal(e.application.lastHealth, NOW); assert.equal(value(e, 'market'), 'UNVERIFIED');
  const failure = M.recordProbe(good, { ok: false, status: 503, body: null, ms: 4, error: 'unavailable' }, NOW + 1000); const f = evidence({ now: NOW + 1000, api: failure }); assert.equal(value(f, 'application', 'api'), 'ERROR'); assert.match(f.application.api.detail, /503/); assert.equal(f.application.lastHealth, NOW);
  const network = M.recordProbe(good, { ok: false, status: 0, body: null, ms: 4, error: 'network' }, NOW + 1000); assert.equal(value(evidence({ now: NOW + 1000, api: network }), 'application', 'api'), 'UNAVAILABLE');
  assert.equal(value(evidence({ now: NOW + 120_001, api: good }), 'application', 'api'), 'DEGRADED');
  assert.equal(value(evidence({ api: good, frontendErrors: ['panel failed'] }), 'application'), 'ERROR'); assert.equal(value(evidence({ api: good, frontendErrors: ['panel failed'] }), 'application', 'api'), 'VERIFIED');
  const invalid = M.recordProbe(M.EMPTY_PROBE, { ok: true, status: 200, body: {}, ms: 0, error: '' }, NOW, r => M.apiHealthy(r.body)); assert.equal(invalid.lastError, 'Invalid response payload'); assert.equal(invalid.lastOkAt, null);
});

// Market data transitions: provider availability, delivery and staleness are separate.
test('feed errors, policy disablement and reconnects never become successful delivery', () => {
  for (const [status, provider, freshness] of [['idle', 'UNVERIFIED', 'UNVERIFIED'], ['connecting', 'UNVERIFIED', 'UNVERIFIED'], ['disabled', 'DISABLED', 'UNVERIFIED'], ['error', 'ERROR', 'ERROR'], ['unavailable', 'UNAVAILABLE', 'UNAVAILABLE'], ['stopped', 'UNAVAILABLE', 'UNAVAILABLE'], ['reconnecting', 'DEGRADED', 'DEGRADED'], ['stale', 'DEGRADED', 'DEGRADED']]) {
    const e = evidence({ feed: feed(status) }); assert.equal(value(e, 'market', 'provider'), provider, status); assert.equal(value(e, 'market', 'freshness'), freshness, status); assert.equal(e.market.activeProvider, null); assert.equal(e.market.lastUpdate, null);
  }
});
test('quotes, ticks and candle history are timestamped independently; stale and future evidence is explicit', () => {
  let e = evidence({ quotes: [quote(NOW - 1000)] }); assert.equal(value(e, 'market'), 'VERIFIED'); assert.equal(value(e, 'market', 'provider'), 'AVAILABLE'); assert.equal(value(e, 'market', 'freshness'), 'VERIFIED'); assert.equal(e.market.activeProvider, 'Deriv public'); assert.equal(e.market.lastUpdate, NOW - 1000);
  e = evidence({ quotes: [quote(NOW - 60_001, 'mt5')] }); assert.equal(value(e, 'market'), 'DEGRADED'); assert.equal(value(e, 'market', 'provider'), 'DEGRADED'); assert.equal(value(e, 'market', 'freshness'), 'DEGRADED'); assert.equal(e.market.activeProvider, 'Exness MT5');
  e = evidence({ quotes: [quote(NOW + 1), quote(NOW, 'deriv', 0)] }); assert.equal(value(e, 'market'), 'UNVERIFIED'); assert.equal(e.market.lastUpdate, null);
  e = evidence({ feed: feed('live', NOW - 10_000) }); assert.equal(value(e, 'market'), 'VERIFIED'); assert.equal(e.market.activeProvider, 'Deriv public'); assert.equal(e.market.lastUpdate, NOW - 10_000);
  e = evidence({ feed: feed('live', NOW - 30_001) }); assert.equal(value(e, 'market'), 'DEGRADED'); assert.equal(value(e, 'market', 'freshness'), 'DEGRADED');
  e = evidence({ feed: feed('live', NOW + 1) }); assert.equal(value(e, 'market'), 'UNVERIFIED'); assert.equal(e.market.lastUpdate, null);
  e = evidence({ analyses: data({ ok: 1, lastOkAt: NOW, lastDataAt: NOW, lastDataSource: 'Yahoo Finance daily candles', lastFreshAt: NOW, lastFreshSource: 'Yahoo Finance daily candles' }) }); assert.equal(value(e, 'market'), 'AVAILABLE'); assert.equal(value(e, 'market', 'freshness'), 'AVAILABLE'); assert.equal(e.market.activeProvider, 'Yahoo Finance');
  e = evidence({ analyses: data({ ok: 1, lastOkAt: NOW, lastDataAt: NOW, lastDataSource: 'Deriv public', lastDataStale: true }) }); assert.equal(value(e, 'market'), 'DEGRADED'); assert.match(e.market.freshness.detail, /stale/); assert.equal(e.market.lastUpdate, NOW);
  e = evidence({ quotes: [quote(NOW - 100_000)], analyses: data({ ok: 1, lastOkAt: NOW, lastDataAt: NOW, lastDataSource: 'Deriv public', lastFreshAt: NOW, lastFreshSource: 'Deriv public' }) }); assert.equal(value(e, 'market', 'freshness'), 'AVAILABLE'); assert.match(e.market.freshness.detail, /previous live data is stale/);
  e = evidence({ analyses: data({ ok: 1, lastOkAt: NOW, lastDataAt: NOW - 600_001, lastDataSource: 'Deriv public' }) }); assert.equal(value(e, 'market'), 'DEGRADED');
  e = evidence({ analyses: data({ failed: 1, lastError: 'provider unavailable' }) }); assert.equal(value(e, 'market'), 'UNAVAILABLE'); assert.equal(value(e, 'analysis'), 'UNVERIFIED'); assert.equal(e.market.activeProvider, null);
  e = evidence({ analyses: data({ failed: 1, lastFailureAt: NOW, lastFailureKind: 'UPSTREAM', lastDataAt: NOW - 1000, lastDataSource: 'Deriv public' }) }); assert.equal(value(e, 'market', 'provider'), 'UNAVAILABLE'); assert.equal(value(e, 'market', 'freshness'), 'AVAILABLE');
  e = evidence({ quotes: [quote(NOW, 'unknown')] }); assert.equal(value(e, 'market', 'provider'), 'UNVERIFIED'); assert.equal(value(e, 'market', 'freshness'), 'VERIFIED'); assert.equal(value(e, 'market'), 'DEGRADED');
  e = evidence({ analyses: data({ ok: 1, lastOkAt: NOW, lastDataAt: NOW, lastDataSource: 'Fixture candles' }) }); assert.equal(e.market.activeProvider, null); assert.equal(value(e, 'market'), 'UNVERIFIED');
});

// Engine and broker are separate from market data and execution permissions.
test('analytical engine errors are separate from upstream failures, scans and broker capability', () => {
  let e = evidence({ analyses: data({ failed: 1, lastError: 'HTTP 502' }) }); assert.equal(value(e, 'analysis'), 'UNVERIFIED'); assert.match(e.analysis.overall.detail, /engine failure is not inferred/);
  e = evidence({ analyses: data({ failed: 1, engineErrors: 1, lastEngineError: 'EUR/USD H1: indicator output invalid' }) }); assert.equal(value(e, 'analysis'), 'ERROR'); assert.match(e.analysis.overall.detail, /indicator output invalid/); assert.equal(value(e, 'market'), 'UNVERIFIED');
  e = evidence({ analyses: data({ failed: 2, engineErrors: 1, lastEngineError: 'old engine failure', lastError: 'latest provider failure' }) }); assert.equal(value(e, 'market'), 'UNAVAILABLE'); assert.equal(value(e, 'analysis'), 'UNVERIFIED');
  e = evidence({ analyses: data({ failed: 2, engineErrors: 1, lastEngineError: 'old engine failure', lastError: 'latest provider failure', lastFailureAt: NOW, lastFailureKind: 'UPSTREAM' }) }); assert.equal(value(e, 'analysis'), 'UNVERIFIED');
  e = evidence({ analyses: data({ ok: 1, lastOkAt: NOW }) }); assert.equal(value(e, 'analysis'), 'VERIFIED'); assert.equal(value(e, 'market'), 'UNVERIFIED');
  e = evidence({ now: NOW + 600_001, analyses: data({ ok: 1, lastOkAt: NOW }) }); assert.equal(value(e, 'analysis'), 'DEGRADED');
  for (const [scan, state] of [[{ busy: true, lastAt: 0, failed: false }, 'UNVERIFIED'], [{ busy: false, lastAt: NOW, failed: false }, 'VERIFIED'], [{ busy: false, lastAt: NOW - 300_001, failed: false }, 'DEGRADED'], [{ busy: false, lastAt: NOW, failed: true }, 'DEGRADED'], [{ busy: false, lastAt: NOW + 1, failed: false }, 'UNVERIFIED'], [{ busy: false, lastAt: NOW, failed: true, lastFailAt: NOW }, 'ERROR'], [{ busy: false, lastAt: NOW, failed: true, lastOkAt: NOW - 1000, lastFailAt: NOW }, 'DEGRADED'], [{ busy: false, lastAt: NOW, failed: true, lastOkAt: NOW - 1000, lastFailAt: NOW - 2000 }, 'VERIFIED'], [{ busy: true, lastAt: NOW - 1000, failed: false, lastOkAt: NOW - 1000 }, 'VERIFIED'], [{ busy: false, lastAt: NOW - 400_000, failed: true, lastOkAt: NOW - 400_000 }, 'DEGRADED']]) assert.equal(value(evidence({ scan }), 'analysis', 'scan'), state, JSON.stringify(scan));
  assert.equal(evidence({ scan: { busy: false, lastAt: NOW, failed: false } }).analysis.lastOk, NOW, 'legacy non-failed scan counts as the last successful scan');
  assert.match(evidence({ scan: { busy: false, lastAt: NOW, failed: true } }).analysis.scan.detail, /not an engine failure/, 'a closed-market answer is degraded, not an engine ERROR');
  for (const [broker, state] of [[{ broker: 'DISCONNECTED', transport: 'DISCONNECTED' }, 'UNAVAILABLE'], [{ broker: 'UNAVAILABLE', transport: 'CONNECTED' }, 'UNAVAILABLE'], [{ broker: 'UNKNOWN', transport: 'CONNECTED' }, 'UNVERIFIED'], [{ broker: 'CONNECTED', transport: 'CONNECTED' }, 'VERIFIED'], [{ broker: 'STALE', transport: 'CONNECTED' }, 'DEGRADED'], [{ broker: 'ERROR', transport: 'CONNECTED' }, 'ERROR'], [{ broker: 'UNKNOWN', transport: 'ERROR' }, 'ERROR'], [{ broker: 'DISABLED', transport: 'DISCONNECTED' }, 'DISABLED']]) assert.equal(value(evidence({ broker: { ...base().broker, ...broker } }), 'application', 'broker'), state);
  e = evidence({ hosted: true, broker: { ...base().broker, broker: 'CONNECTED', transport: 'CONNECTED' } }); assert.equal(value(e, 'application', 'broker'), 'UNAVAILABLE'); assert.equal(e.permissions.execution.state, 'DISABLED');
});

// Deployment: full SHA, same-origin manifest, platform release and page identity must agree.
test('build identity is visible but a matching local page is not remote deployment verification', () => {
  let e = evidence({ pageBuildId: ID, manifest: probe(release()) }); assert.equal(value(e, 'deployment', 'identity'), 'VERIFIED'); assert.equal(value(e, 'deployment', 'verification'), 'UNVERIFIED'); assert.equal(e.deployment.buildSha, SHA.slice(0, 12)); assert.equal(e.deployment.buildShaSource, 'Build manifest'); assert.equal(e.deployment.buildId, ID); assert.equal(e.deployment.deploymentSha, null);
  e = evidence({ manifest: probe(release()) }); assert.equal(value(e, 'deployment', 'identity'), 'UNVERIFIED'); assert.equal(e.deployment.buildSha, SHA.slice(0, 12));
  e = evidence({ pageBuildId: OTHER_ID, manifest: probe(release()) }); assert.equal(value(e, 'deployment', 'identity'), 'ERROR'); assert.match(e.deployment.identity.detail, /does not match/);
  e = evidence({ manifest: probe({ id: 'bad', git: 'bad' }) }); assert.equal(value(e, 'deployment', 'identity'), 'ERROR');
  e = evidence({ manifest: probe(null, 503) }); assert.equal(value(e, 'deployment', 'identity'), 'ERROR'); assert.equal(e.deployment.buildSha, null);
  e = evidence({ manifest: probe(null, 0) }); assert.equal(value(e, 'deployment', 'identity'), 'UNAVAILABLE');
  e = evidence({ api: probe(health({ release: release() })) }); assert.equal(e.deployment.buildSha, SHA.slice(0, 12)); assert.equal(e.deployment.buildShaSource, 'API health');
  e = evidence({ api: probe({ ...health(), release: release() }, 503) }); assert.equal(e.deployment.buildSha, null, 'failed HTTP bodies are not release evidence');
});
test('a full SHA and valid platform release must agree with the page and manifest before VERIFIED', () => {
  const good = { pageBuildId: ID, manifest: probe(release()), platform: probe(platform()) };
  let e = evidence(good); assert.equal(value(e, 'deployment'), 'VERIFIED'); assert.equal(value(e, 'deployment', 'verification'), 'VERIFIED'); assert.equal(e.deployment.deploymentSha, SHA);
  e = evidence({ ...good, platform: probe(platform({ deploymentSha: null })) }); assert.equal(value(e, 'deployment', 'verification'), 'UNVERIFIED');
  e = evidence({ ...good, platform: probe(platform({ deploymentSha: SHA.slice(0, 12) })) }); assert.equal(value(e, 'deployment', 'verification'), 'UNVERIFIED');
  e = evidence({ ...good, platform: probe(platform({ deploymentSha: OTHER_SHA })) }); assert.equal(value(e, 'deployment', 'verification'), 'ERROR');
  e = evidence({ ...good, platform: probe(platform({ release: release({ id: OTHER_ID }) })) }); assert.equal(value(e, 'deployment', 'verification'), 'ERROR');
  e = evidence({ ...good, platform: probe(platform({ release: release({ git: OTHER_SHA.slice(0, 12) }) })) }); assert.equal(value(e, 'deployment', 'verification'), 'ERROR');
  e = evidence({ ...good, platform: probe(platform({ release: null })) }); assert.equal(value(e, 'deployment', 'verification'), 'UNVERIFIED');
  e = evidence({ ...good, manifest: M.EMPTY_PROBE }); assert.equal(value(e, 'deployment', 'verification'), 'UNVERIFIED'); assert.equal(e.deployment.buildShaSource, 'Platform diagnostics');
  e = evidence({ ...good, platform: probe(platform({ runtime: 'cloudflare-readonly' })) }); assert.equal(value(e, 'deployment', 'verification'), 'ERROR'); assert.match(e.deployment.verification.detail, /runtime/);
  e = evidence({ ...good, platform: probe({ ...platform(), authority: 'not-diagnostics' }) }); assert.equal(value(e, 'deployment', 'verification'), 'ERROR');
  e = evidence({ ...good, platform: probe(null, 503) }); assert.equal(value(e, 'deployment', 'verification'), 'ERROR');
  e = evidence({ ...good, platform: probe(null, 0) }); assert.equal(value(e, 'deployment', 'verification'), 'UNAVAILABLE');
  e = evidence({ ...good, now: NOW + PLATFORM_TTL_MS + 1 }); assert.equal(value(e, 'deployment', 'verification'), 'DEGRADED');
  e = evidence({ ...good, now: NOW - 1 }); assert.equal(value(e, 'deployment', 'verification'), 'DEGRADED');
  e = evidence({ pageBuildId: ID, manifest: probe({ ...release(), deploymentSha: SHA }), platform: probe(platform({ deploymentSha: null })) }); assert.equal(value(e, 'deployment', 'verification'), 'VERIFIED');
  e = evidence({ pageBuildId: ID, manifest: probe(release()), platform: probe(platform({ deploymentSha: null })), api: probe(health({ deploymentSha: SHA })) }); assert.equal(value(e, 'deployment', 'verification'), 'VERIFIED');
});

// Store lifecycle, failures and data provenance.
test('store starts diagnostics lazily, polls only while visible, retains last successes and recovers', async () => {
  const h = timerHarness(); const s = new M.CommandStore(h.deps);
  assert.deepEqual(h.calls, []); assert.equal(s.getSnapshot().execution.deployment.lastVerification, null);
  s.start(); h.advance(M.START_DELAY_MS - 1); await settle(); assert.deepEqual(h.calls, []);
  h.advance(1); await settle(); assert.deepEqual(h.calls, ['/api/health', '/api/platform/status', '/build.json', '/api/market/providers', '/api/market/instruments', '/api/sniper/signals/status', '/api/operating-mode/status']); assert.equal(h.calls.filter(p => p === '/api/operating-mode/status').length, 1); assert.equal(s.getSnapshot().execution.application.lastHealth, NOW + M.START_DELAY_MS); assert.equal(s.getSnapshot().execution.deployment.lastVerification, NOW + M.START_DELAY_MS); assert.equal(s.getSnapshot().execution.deployment.verification.state, 'VERIFIED');
  h.advance(6000); await settle(); assert.equal(h.calls.filter(p => p === '/api/health').length, 2); assert.equal(s.getSnapshot().execution.deployment.lastVerification, NOW + M.START_DELAY_MS + 6000);
  const last = s.getSnapshot().execution.deployment.lastVerification; h.deps.probe = async path => { h.calls.push(path); throw new Error('offline'); }; h.advance(10_000); await settle(); assert.equal(s.getSnapshot().execution.application.api.state, 'UNAVAILABLE'); assert.equal(s.getSnapshot().execution.deployment.verification.state, 'UNAVAILABLE'); assert.equal(s.getSnapshot().execution.deployment.lastVerification, last);
  s.stop(); assert.equal(h.timers.size, 0); h.advance(30_000); await settle(); assert.equal(h.calls.filter(p => p === '/api/health').length, 3);
  h.deps.probe = async path => { h.calls.push(path); return { ok: true, status: 200, body: path === '/api/health' ? health() : path === '/api/platform/status' ? platform({ now: NOW + 48_000 }) : release(), ms: 1, error: '' }; }; s.start(); h.advance(0); await settle(); assert.equal(s.getSnapshot().execution.application.api.state, 'VERIFIED'); assert.equal(s.getSnapshot().execution.deployment.verification.state, 'VERIFIED'); s.dispose(); assert.equal(h.timers.size, 0);
});
test('store observes engine failure versus upstream failure and only records a candle after validated delivery', async () => {
  const h = timerHarness({ scanState: () => ({ busy: false, lastAt: NOW, failed: false }) }); const s = new M.CommandStore(h.deps);
  const drain = async () => { for (let n = 0; n < 60 && s.getSnapshot().analysesPending; n++) await settle(); assert.equal(s.getSnapshot().analysesPending, 0); };
  try {
    h.deps.analyze = async (symbol, tf) => ({ symbol, timeframe: tf, status: 'UNAVAILABLE', engine: 'NOT_RUN', detail: 'Provider history failed' });
    s.start(); await s.refreshNow(); await drain(); assert.equal(s.getSnapshot().execution.analysis.overall.state, 'UNVERIFIED'); assert.equal(s.getSnapshot().execution.market.lastUpdate, NOW);
    h.deps.analyze = async (symbol, tf) => ({ symbol, timeframe: tf, status: 'UNAVAILABLE', engine: 'ERROR', detail: 'Insufficient data (49 closed candles)' });
    await s.refreshNow(); await drain(); assert.equal(s.getSnapshot().execution.analysis.overall.state, 'UNVERIFIED');
    h.deps.analyze = async (symbol, tf) => ({ symbol, timeframe: tf, status: 'UNAVAILABLE', engine: 'ERROR', detail: 'Invalid indicator output' });
    await s.refreshNow(); await drain(); assert.equal(s.getSnapshot().execution.analysis.overall.state, 'ERROR');
    h.deps.analyze = async (symbol, tf) => ({ symbol, timeframe: tf, status: 'UNAVAILABLE', engine: 'NOT_RUN', detail: 'Provider history failed again' });
    await s.refreshNow(); await drain(); assert.equal(s.getSnapshot().execution.analysis.overall.state, 'UNVERIFIED');
    h.deps.analyze = async (symbol, tf) => ({ symbol, timeframe: tf, status: 'AVAILABLE', engine: 'OK', source: 'Deriv public candles', chart: [{ t: NOW - 1000, o: 1, h: 2, l: 1, c: 1 }] });
    await s.refreshNow(); await drain(); assert.equal(s.getSnapshot().execution.analysis.overall.state, 'VERIFIED'); assert.equal(s.getSnapshot().execution.market.activeProvider, 'Deriv public');
  } finally { s.dispose(); }
});

// Direct UI and wiring; screenshots separately exercise real Chromium layout.
test('panel has exact headings, four cards, diagnostics, seven status definitions and no trading controls', () => {
  const html = renderToStaticMarkup(M.ExecutionStatus({ evidence: evidence() }));
  const dom = new JSDOM(html); const d = dom.window.document; const panel = d.querySelector('#mccHealth');
  assert.equal(panel.dataset.mode, 'READ-ONLY'); assert.equal(panel.getAttribute('tabindex'), '-1'); assert.match(panel.textContent, /SYSTEM INTEGRITY & ACCESS CONTROLS/, 'the heading is no longer the misleading MARKET EXECUTION'); assert.match(panel.textContent, /Database/, 'database health is reported independently'); assert.equal(d.querySelector('#mccExecutionTitle').textContent, 'Market Command Centre'); assert.match(panel.textContent, /System status and capability overview\./);
  assert.deepEqual([...d.querySelectorAll('[data-integrity-card] h3')].map(n => n.textContent), ['Market data', 'Analysis engine', 'Application health', 'Deployment integrity']);
  for (const label of ['Last successful health check', 'Last market-data update', 'Last successful scan', 'Active provider', 'API health', 'Current build SHA', 'Last successful deployment verification']) assert.ok([...d.querySelectorAll('.mcc-integrity-diagnostics dt')].some(n => n.textContent === label), label);
  assert.ok(d.querySelector('[data-summary]'), 'summary strip present'); assert.match(panel.textContent, /Checks still running/);
  const modePill = d.querySelector('.mcc-mode-pill'); assert.ok(modePill, 'mode pill present'); assert.match(modePill.textContent, /READ-ONLY/); assert.match(modePill.textContent, /ACTIVE/); assert.equal(modePill.dataset.state || modePill.className.includes('state-verified'), true);
  assert.match(panel.textContent, /policy enforced/);
  for (const key of ['VERIFIED', 'UNVERIFIED', 'AVAILABLE', 'UNAVAILABLE', 'DISABLED', 'DEGRADED', 'ERROR']) assert.ok(M.STATUS_DEFINITIONS[key] && [...d.querySelectorAll('.mcc-integrity-legend dt')].some(n => n.textContent === key));
  assert.equal(d.querySelectorAll('button').length, 0); assert.doesNotMatch(panel.textContent, /BUY|SELL|place order|new order|✕/);
  assert.match(M.COMMAND_CSS, /\.mcc-integrity-grid\{[^}]*grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
  assert.match(M.COMMAND_CSS, /@media \(max-width:1199px\)\{\.mcc-integrity-grid\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(M.COMMAND_CSS, /@media \(max-width:640px\)\{\.mcc-integrity-grid\{grid-template-columns:1fr\}/);
  for (const color of ['#0A0E16', '#10151F', '#141A26', '#1A2130', '#E0B45C', '#2ECC8F', '#F0616D']) assert.ok(M.COMMAND_CSS.includes(color));
  dom.window.close();
});
test('overview button targets the inline status panel; legacy views and broker paths are unchanged', () => {
  const main = readFileSync(join(root, 'src/main.js'), 'utf8');
  assert.match(main, /if\(view==='overview'\)\{\s*ensureCommandCentre\(\);\s*const panel=document\.getElementById\('mccHealth'\);\s*if\(panel\)\{panel\.scrollIntoView\?\.\(\{behavior:'smooth',block:'start'\}\);panel\.focus\?\.\(\{preventScroll:true\}\);\}/);
  assert.match(main, /ensureExecPanel\(\)\?\.open\(execContextSymbol\(view\)/);
  assert.match(main, /enteredWorkspace=true;[^\n]*\n  syncExecButton\(state\.view\|\|'overview'\)/);
  assert.match(main, /source:q\.source,sourceLabel:q\.sourceLabel,freshness:q\.freshness/);
  assert.match(main, /expectedRuntime:commandRuntime/);
  assert.doesNotMatch(readFileSync(join(root, 'src/command/executionstatus.ts'), 'utf8'), /fetch\(|placeOrder|order_send|WebSocket|localStorage/);
});

// The actual Worker handlers are exercised with an asset fixture; no provider is contacted.
test('real Worker diagnostics and manifest provide matching evidence without contacting a provider', async () => {
  const worker = createReadOnlyWorker({ fetchImpl: async () => assert.fail('provider request'), requestImpl: async () => assert.fail('broker request') });
  const env = { AURUM_DEPLOY_SHA: SHA, ASSETS: { fetch: async () => Response.json(release()) } };
  const get = async path => { const r = await worker.fetch(new Request('https://fixture.workers.dev' + path), env); return { ok: r.ok, status: r.status, body: await r.json(), ms: 1, error: '' }; };
  const api = await get('/api/health'), p = await get('/api/platform/status'), manifest = await get('/build.json');
  assert.equal(api.body.runtime, 'cloudflare-readonly'); assert.equal(p.body.runtime, 'cloudflare-readonly'); assert.equal(manifest.body.deploymentSha, SHA);
  const observed = p.body.observedAt; const e = evidence({ now: observed, expectedRuntime: 'cloudflare-readonly', pageBuildId: ID, api: M.recordProbe(M.EMPTY_PROBE, api, observed), platform: M.recordProbe(M.EMPTY_PROBE, p, observed), manifest: M.recordProbe(M.EMPTY_PROBE, manifest, observed) });
  assert.equal(value(e, 'application', 'api'), 'VERIFIED'); assert.equal(value(e, 'market'), 'UNVERIFIED'); assert.equal(value(e, 'deployment'), 'VERIFIED'); assert.equal(e.deployment.deploymentSha, SHA);
});
