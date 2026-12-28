/*
 * Increment 2 — API/UI integration for the Intelligence Centre under jsdom.
 *
 * Uses REAL backend engine output (server/lib/intel/engine.js, registry.js,
 * research.js) served through a mocked /api/intel/* transport, then asserts the
 * rendered UI shows the verified numbers, classifications, timestamps, states
 * and build identity — never invented values, never order controls.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';
import { READ_ONLY_FLAGS, TF_ORDER, analyzeInstrument } from '../../server/lib/intel/engine.js';
import { buildRegistry } from '../../server/lib/intel/registry.js';
import { researchReport } from '../../server/lib/intel/research.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dom = new JSDOM('<!doctype html><html><head></head><body><section id="view-intelligence" class="view active"><div id="intelCentreRoot"></div></section></body></html>', { url: 'http://127.0.0.1:8788/app', pretendToBeVisual: true });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = false;

const dir = mkdtempSync(join(tmpdir(), 'intel-backend-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, `export { mountIntelCentre } from ${JSON.stringify(join(root, 'src/intel/mount.tsx'))};\nexport { SECTIONS, SECTION_LABEL } from ${JSON.stringify(join(root, 'src/intel/types.ts'))};\nexport { INTEL_CSS } from ${JSON.stringify(join(root, 'src/intel/IntelCentre.tsx'))};`);
const out = join(dir, 'm.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => { rmSync(dir, { recursive: true, force: true }); dom.window.close(); });

const NOW = Date.UTC(2026, 10, 18, 14, 7, 0);
const SHA = '5ad19e41cff6b0aa607d1388e0f1d3b9c7a2e4f6';
const CATALOGUE = [
  { s: 'EUR/USD', n: 'Euro · US Dollar', c: 'forex', d: 5, deriv: 'frxEURUSD' },
  { s: 'GBP/USD', n: 'Pound · US Dollar', c: 'forex', d: 5, deriv: 'frxGBPUSD' },
  { s: 'XAU/USD', n: 'Gold spot', c: 'commodities', d: 2, deriv: 'frxXAUUSD' }
];
const json = (body, ok = true, status = 200) => Promise.resolve({ ok, status, json: () => Promise.resolve(body) });
const wait = async (pred, n = 500) => { for (let i = 0; i < n && !pred(); i++) await new Promise(r => setTimeout(r, 5)); return pred(); };
const click = (el) => el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
const section = (name) => [...document.querySelectorAll('.ic-tab')].find(t => t.textContent === M.SECTION_LABEL[name]);

/** Deterministic, valid closed + forming candles for the real engine. */
function candles(n, sec, drift = 0.0004, base = 1.0850) {
  const end = Math.floor(NOW / 1000 / sec) * sec;
  const out = []; let prev = base;
  for (let k = 0; k < n; k++) {
    const c = base * (1 + drift * k + 0.008 * Math.sin(k / 6) + 0.003 * Math.cos(k / 2.1));
    const o = prev, w = base * 0.0009;
    out.push({ time: end - (n - 1 - k) * sec, open: o, high: Math.max(o, c) + w, low: Math.min(o, c) - w, close: c, volume: 0 });
    prev = c;
  }
  return out;
}
const SEC = { '1D': 86400, '4H': 14400, '2H': 7200, '1H': 3600, '30M': 1800, '15M': 900, '5M': 300, '1M': 60 };
const frames = Object.fromEntries(TF_ORDER.map((tf, i) => [tf, {
  candles: candles(300, SEC[tf], 0.0004 / (i + 1)), source: 'Deriv public candles', provider: 'deriv-public', fetchedAt: NOW - 1000
}]));
const REAL_ANALYSIS = {
  ...READ_ONLY_FLAGS,
  ...analyzeInstrument({ instrument: { symbol: 'EUR/USD', category: 'forex', volumeKind: 'unavailable', marketOpen: true }, frames, nowMs: NOW, analysisTimeframe: '1H' }),
  requestedTimeframe: '1H', timeframeNote: null,
  registry: { id: 'EUR/USD', category: 'forex', subcategory: 'major', provider: 'deriv-public', verified: true, volumeKind: 'unavailable', marketOpen: true },
  economicContext: { status: 'OK', provider: 'forexfactory', currencies: ['EUR', 'USD'], timezoneNote: 'UTC', events: [
    { title: 'US CPI y/y', currency: 'USD', impact: 'High', time: new Date(NOW + 15 * 60_000).toISOString(), source: 'ForexFactory' }
  ] }
};
const REAL_REGISTRY = { ...READ_ONLY_FLAGS, ...buildRegistry({ activeSymbols: null, activeSymbolsError: null, nowMs: NOW }) };
const REAL_OVERVIEW = {
  ...READ_ONLY_FLAGS, totalInstruments: REAL_REGISTRY.instruments.length,
  availableInstruments: REAL_REGISTRY.instruments.filter(i => i.available).length, analysedInstruments: 1,
  providers: [{ id: 'deriv-public', name: 'Deriv public market data', status: 'ACTIVE_SYMBOLS_RETRIEVED', error: null, breaker: null }],
  lastSuccessfulUpdate: new Date(NOW - 5000).toISOString(),
  conditions: { [REAL_ANALYSIS.classification]: 1 }, warnings: [],
  scanner: { enabled: true, source: 'pc-default-on', settingNote: null, background: true, intervalMinutes: 15, environment: 'local-process', note: 'PC local scanner' },
  table: [{ symbol: 'EUR/USD', category: 'forex', timeframe: '1H', direction: REAL_ANALYSIS.classification, trend: REAL_ANALYSIS.matrix[3].structure,
    momentum: REAL_ANALYSIS.matrix[3].momentum, volatility: REAL_ANALYSIS.matrix[3].volatility, confidence: REAL_ANALYSIS.confidence,
    status: (REAL_ANALYSIS.reasons || []).join(', ') || 'OK', analysedAt: REAL_ANALYSIS.analysedAt }]
};
const REAL_HISTORY = { ...READ_ONLY_FLAGS, symbol: 'EUR/USD', timeframe: '1H', history: [
  { symbol: 'EUR/USD', timeframe: '1H', analysedAt: NOW - 3600_000, classification: 'NEUTRAL', previousClassification: 'WAIT', evidenceScore: 4.2, confidence: 12, coverage: 0.85, reasons: ['EVIDENCE_BELOW_THRESHOLD'], outcome: { label: 'FLAT', returnPct: 0.1, movementPct: 0.1, mfePct: 0.4, maePct: 0.2, pathDrawdownPct: 0.2, pathGaps: 0 } },
  { symbol: 'EUR/USD', timeframe: '1H', analysedAt: new Date(NOW - 7200_000).toISOString(), classification: 'WAIT', previousClassification: 'NEUTRAL', evidenceScore: 3, confidence: 10, coverage: 0.7, reasons: [], outcome: null }
] };
const REAL_SCANNER = { ...READ_ONLY_FLAGS, enabled: true, source: 'pc-default-on', background: true, intervalMinutes: 15, environment: 'local-process', note: 'PC local scanner', recentScans: [{ finishedAt: new Date(NOW - 5000).toISOString() }] };
const REAL_RESEARCH = {
  ...READ_ONLY_FLAGS, ...researchReport({
    instrument: { symbol: 'EUR/USD', category: 'forex', volumeKind: 'unavailable' },
    candlesByTf: { '1H': candles(220, 3600) }, analysisTimeframe: '1H', horizonBars: 12, step: 4, warmup: 60
  })
};
const STATUS = {
  schema: 'aurum.platform.status.v1', authority: 'READ_ONLY_DIAGNOSTICS', observedAt: NOW, runtime: 'local',
  release: { status: 'AVAILABLE', id: 'ba0aa607d1388', version: '1.0.0', git: SHA.slice(0, 12), builtAt: '2026-12-25T10:03:27+00:00', timestampBasis: 'SOURCE_COMMIT_TIME' },
  deploymentSha: SHA, execution: { available: false, realReadOnly: true }
};

function memStorage() { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; }
function deps(over = {}) {
  const storage = memStorage();
  return {
    catalogue: CATALOGUE,
    candles: () => Promise.resolve({ source: 'Deriv public candles', candles: candles(300, 3600).map(c => ({ t: c.time, o: c.open, h: c.high, l: c.low, c: c.close })) }),
    coreReading: (sym, tf) => Promise.resolve({ status: 'AVAILABLE', symbol: sym, timeframe: tf, direction: 'BULLISH', analysedAt: NOW - 1000, volatility: { label: 'NORMAL', ratio: 1 } }),
    canAnalyze: () => true, quote: () => ({ price: 1.0850, at: NOW - 3000 }),
    feed: () => ({ status: 'live', lastTickAt: NOW - 2000 }),
    request: over.request ?? ((path) => {
      if (path.startsWith('/api/platform/status')) return json(STATUS);
      if (path === '/build.json') return json({ id: 'ba0aa607d1388', version: '1.0.0', git: SHA.slice(0, 12), builtAt: '2026-12-25T10:03:27+00:00' });
      if (path === '/api/health') return json({ ok: true, engines: { claude: false, chatgpt: false } });
      if (path.startsWith('/api/news/intel/calendar')) return json({ events: [], fetched_at: NOW - 60000, served_at: NOW, stale: false, notes: [] });
      if (path.startsWith('/api/news/intel/feed')) return json({ articles: [], fetched_at: NOW - 60000, served_at: NOW, stale: false });
      if (path.startsWith('/api/intel/overview')) return json(REAL_OVERVIEW);
      if (path.startsWith('/api/intel/registry')) return json(REAL_REGISTRY);
      if (path.startsWith('/api/intel/analyze')) return json(REAL_ANALYSIS);
      if (path.startsWith('/api/intel/history')) return json(REAL_HISTORY);
      if (path.startsWith('/api/intel/scanner')) return json(REAL_SCANNER);
      if (path.startsWith('/api/intel/research')) return json(REAL_RESEARCH);
      return json({}, false, 404);
    }),
    pinned: () => ['EUR/USD'], togglePin: () => {}, storage, hosted: () => false, now: () => NOW, hidden: () => false,
    setTimeout: () => 0, clearTimeout: () => {}, download: () => {}, nav: () => {}
  };
}
const ORDER_WORDS = /\b(buy|sell|place|execute|submit|close position|modify|order)\b/i;

async function started(over = {}) {
  const host = document.getElementById('intelCentreRoot');
  host.innerHTML = '';
  const ctl = M.mountIntelCentre(host, deps(over));
  ctl.select('EUR/USD');
  ctl.start();
  assert.ok(await wait(() => { const st = ctl.store.getSnapshot().backend.overview.state; return st !== 'IDLE' && st !== 'LOADING'; }), 'backend overview settled');
  await new Promise(r => setTimeout(r, 30));
  return { ctl, host };
}
const go = async (host, name) => { click(section(name)); await new Promise(r => setTimeout(r, 25)); return host.querySelector('.ic-body').textContent; };

test('all 16 sections render verified backend values, timestamps and deployed commit SHA', async () => {
  const { ctl, host } = await started();
  const snap = ctl.store.getSnapshot();
  assert.equal(snap.backend.mode, 'server');
  assert.equal(snap.backend.build.deployedSha, SHA);
  assert.equal(snap.backend.analysis.body.classification, REAL_ANALYSIS.classification);
  assert.equal(snap.backend.analysis.body.matrix.length, 8);
  assert.match(host.textContent, new RegExp(SHA.slice(0, 12)), 'deployed commit SHA visible in header');

  let txt = await go(host, 'overview');
  assert.match(txt, /Server-side Market Intelligence overview/);
  assert.match(txt, /Deriv public market data/);
  assert.match(txt, /EUR\/USD/);
  assert.match(txt, /2026-11-18 14:07 UTC/, 'visible data-source timestamp');

  txt = await go(host, 'intelligence');
  assert.match(txt, /Verified backend analysis/);
  assert.match(txt, new RegExp(REAL_ANALYSIS.classification));
  assert.match(txt, /not a probability/i);
  assert.match(txt, /Evidence score/);
  assert.match(txt, /Calculation explanation/);
  assert.match(txt, /US CPI y\/y/, 'economic context from backend');

  txt = await go(host, 'mtf');
  assert.match(txt, /Complete eight-timeframe analytical matrix/);
  for (const tf of TF_ORDER) assert.ok(txt.includes(tf), 'matrix row ' + tf);
  assert.match(txt, /Confirmed|Mixed|Conflicting|Unavailable/);

  txt = await go(host, 'technical');
  assert.match(txt, /Indicator-family evidence/);
  assert.match(txt, /A · Moving averages/);
  assert.match(txt, /E · Volume/);
  assert.match(txt, /Weighted components and calculation basis/);
  assert.match(txt, /EMA 20\/50 strategy/);

  txt = await go(host, 'registry');
  assert.match(txt, /Market registry/i);
  assert.match(txt, /Providers/);
  assert.match(txt, /EUR\/USD/);
  assert.match(txt, /Duplicates detected/);

  txt = await go(host, 'history');
  assert.match(txt, /Server-side classification history/); assert.match(txt, /movement 0\.100%/); assert.match(txt, /MFE 0\.400%/); assert.match(txt, /gaps 0/); assert.doesNotMatch(txt, /N\/A.*EUR\/USD/);
  assert.match(txt, /NEUTRAL/);
  assert.equal(host.querySelectorAll('.ic-table tbody tr')[0].textContent.includes('NEUTRAL'),true); assert.equal(host.querySelectorAll('.ic-table tbody tr')[1].textContent.includes('WAIT'),true); assert.match(host.querySelector('.ic-table tbody tr').textContent,/2026-11-18 13:07 UTC/);

  txt = await go(host, 'research');
  assert.ok(await wait(() => ctl.store.getSnapshot().backend.research.state === 'AVAILABLE'), 'research loaded');
  txt = host.querySelector('.ic-body').textContent;
  assert.match(txt, /Walk-forward validation/);
  assert.match(txt, /Inputs SHA-256/);
  assert.match(txt, /Naive baseline acc/);
  assert.match(txt, /Historical analytical performance/);

  txt = await go(host, 'health');
  assert.match(txt, /Build identity & deployed commit SHA/);
  assert.ok(host.querySelector('[data-testid="deployed-commit-sha"]').textContent.includes(SHA), 'full deployed SHA displayed');
  assert.match(txt, /Market Intelligence backend & Cloudflare compatibility/);

  for (const s of M.SECTIONS) {
    txt = await go(host, s);
    assert.ok(txt.trim().length > 40, s + ' rendered content');
    assert.doesNotMatch(txt, /NaN|undefined|\[object Object\]/, s + ' prints no broken values');
    for (const b of host.querySelectorAll('button')) assert.doesNotMatch(b.textContent, ORDER_WORDS, 'button "' + b.textContent + '"');
  }
  ctl.stop(); ctl.dispose();
  assert.equal(host.childElementCount, 0);
});

test('missing data, stale data, provider error and unsupported market states are explicit', async () => {
  /* Missing data: classification UNAVAILABLE with LOW_COVERAGE */
  const missing = { ...REAL_ANALYSIS, classification: 'UNAVAILABLE', reasons: ['LOW_COVERAGE'], evidenceScore: null, confidence: null, coverage: 0.3, missing: ['volume', 'trendStrength'], explanation: ['Only 30% of the evidence weight is available.'] };
  let d = await started({ request: (p) => p.startsWith('/api/intel/analyze') ? json(missing) : deps().request(p) });
  await wait(() => d.ctl.store.getSnapshot().backend.analysis.state === 'UNAVAILABLE');
  let txt = await go(d.host, 'intelligence');
  assert.match(txt, /Unavailable — the verified backend analysis/);
  assert.match(txt, /LOW_COVERAGE/);
  d.ctl.dispose();

  /* Stale data: explicit DATA_STALE reason and old source timestamp */
  const stale = { ...REAL_ANALYSIS, reasons: ['DATA_STALE'], analysedAt: new Date(NOW - 3 * 3600_000).toISOString(),
    timeframes: REAL_ANALYSIS.timeframes.map((r, i) => i === 3 ? { ...r, lastClosedTime: r.lastClosedTime - 3 * 3600 } : r) };
  d = await started({ request: (p) => p.startsWith('/api/intel/analyze') ? json(stale) : deps().request(p) });
  await wait(() => d.ctl.store.getSnapshot().backend.analysis.state === 'STALE');
  txt = await go(d.host, 'intelligence');
  assert.match(txt, /Stale data/);
  assert.match(txt, /older than the freshness limit/);
  d.ctl.dispose();

  /* Provider error: 502 sanitized response */
  const providerErr = { ...READ_ONLY_FLAGS, error: 'live_data_unavailable', detail: 'Provider request failed; sensitive details suppressed.' };
  d = await started({ request: (p) => p.startsWith('/api/intel/analyze') ? json(providerErr, false, 502) : deps().request(p) });
  await wait(() => d.ctl.store.getSnapshot().backend.analysis.state === 'API_ERROR');
  txt = await go(d.host, 'intelligence');
  assert.match(txt, /API error — the verified backend analysis/);
  assert.match(txt, /sensitive details suppressed/);
  d.ctl.dispose();

  /* Unsupported market: 404 instrument_unknown */
  const unsupportedMarket = { ...READ_ONLY_FLAGS, error: 'instrument_unknown', detail: 'Not in the market registry.' };
  d = await started({ request: (p) => p.startsWith('/api/intel/analyze') ? json(unsupportedMarket, false, 404) : deps().request(p) });
  await wait(() => d.ctl.store.getSnapshot().backend.analysis.state === 'UNSUPPORTED_MARKET');
  txt = await go(d.host, 'intelligence');
  assert.match(txt, /Unsupported market/);
  assert.match(txt, /Not in the market registry/);
  d.ctl.dispose();
});

test('worker runtime shows explicit unsupported-service states and static registry only', async () => {
  const workerStatus = { ...STATUS, runtime: 'cloudflare-readonly', deploymentSha: null };
  const unsupported = { ...READ_ONLY_FLAGS, error: 'unsupported_service', supported: false, runtime: 'cloudflare-readonly',
    detail: 'This Market Intelligence analytical service is not available in the Cloudflare Worker.' };
  const staticReg = { ...REAL_REGISTRY, workers: { supported: true, mode: 'static-unverified', database: false, backgroundScan: false,
    note: 'Static instrument catalogue only: provider listing is UNVERIFIED in this ephemeral Worker.' } };
  const workerRequest = (p) => {
    if (p.startsWith('/api/platform/status')) return json(workerStatus);
    if (p.startsWith('/api/intel/registry')) return json(staticReg);
    if (p.startsWith('/api/intel/')) return json(unsupported, false, 501);
    return deps().request(p);
  };
  const { ctl, host } = await started({ request: workerRequest });
  await wait(() => ctl.store.getSnapshot().backend.mode === 'worker-static' && ctl.store.getSnapshot().backend.registry.state === 'AVAILABLE');
  const snap = ctl.store.getSnapshot();
  assert.equal(snap.backend.build.runtime, 'cloudflare-readonly');
  assert.equal(snap.backend.build.deployedSha, SHA.slice(0, 12), 'build identity still displayed from release metadata');
  assert.equal(snap.backend.overview.state, 'UNSUPPORTED_SERVICE');
  assert.equal(snap.backend.analysis.state, 'UNSUPPORTED_SERVICE');
  assert.equal(snap.backend.mode, 'worker-static');
  let txt = await go(host, 'intelligence');
  assert.match(txt, /Unsupported service — the verified backend analysis/);
  assert.match(txt, /not available in the Cloudflare Worker/);
  txt = await go(host, 'registry');
  assert.match(txt, /Static instrument catalogue only/);
  assert.match(txt, /UNVERIFIED/);
  txt = await go(host, 'health');
  assert.match(txt, /not supported in this Cloudflare Worker/);
  assert.doesNotMatch(txt, /Background scanning: enabled/);
  ctl.stop(); ctl.dispose();
});

test('responsive dashboard CSS and static read-only wiring', () => {
  const css = M.INTEL_CSS;
  assert.match(css, /\.ic-tabs\{[^}]*overflow-x:auto/);
  assert.match(css, /@media \(max-width:760px\)/);
  assert.match(css, /@media \(min-width:761px\) and \(max-width:1100px\)/);
  assert.match(css, /\.ic-scroll\{overflow-x:auto;max-width:100%\}/);
  assert.match(css, /\.ic-stamp\{/);
  const main = readFileSync(join(root, 'src/main.js'), 'utf8');
  const fn = main.slice(main.indexOf('function ensureIntelCentre(){'), main.indexOf('\n}\n', main.indexOf('function ensureIntelCentre(){')));
  assert.doesNotMatch(fn, /placeOrder|order_send|bridge|executeDerivDirect|placeMt5ManualOrder/);
});
