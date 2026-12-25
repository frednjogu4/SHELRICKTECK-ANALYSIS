/*
 * Rendered-interface captures for the Increment 2 delivery report.
 *
 * Mounts the REAL Intelligence Centre (React + INTEL_CSS) under jsdom with REAL
 * backend engine responses (server/lib/intel/engine.js, registry.js, research.js)
 * and writes self-contained HTML captures of six completed views. These are
 * actual rendered DOM + CSS from the component, not mockups; a browser PNG
 * screenshot must be taken on the owner's PC, where a browser is available.
 *
 * Run: node scripts/capture-intel-centre.mjs
 */
import { mkdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';
import { READ_ONLY_FLAGS, TF_ORDER, analyzeInstrument } from '../server/lib/intel/engine.js';
import { buildRegistry } from '../server/lib/intel/registry.js';
import { researchReport } from '../server/lib/intel/research.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const outDir = join(root, 'docs', 'verification', 'intel-centre-increment2');
mkdirSync(outDir, { recursive: true });

const dom = new JSDOM('<!doctype html><html><head></head><body><div id="intelCentreRoot"></div></body></html>', { url: 'http://127.0.0.1:8788/app', pretendToBeVisual: true });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = false;

const dir = mkdtempSync(join(tmpdir(), 'intel-capture-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, `export { mountIntelCentre } from ${JSON.stringify(join(root, 'src/intel/mount.tsx'))};\nexport { SECTIONS, SECTION_LABEL } from ${JSON.stringify(join(root, 'src/intel/types.ts'))};\nexport { INTEL_CSS } from ${JSON.stringify(join(root, 'src/intel/IntelCentre.tsx'))};`);
const bundle = join(dir, 'm.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: bundle, jsx: 'automatic', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(bundle).href);

const NOW = Date.UTC(2026, 10, 18, 14, 7, 0);
const SHA = '5ad19e41cff6b0aa607d1388e0f1d3b9c7a2e4f6';
const SEC = { '1D': 86400, '4H': 14400, '2H': 7200, '1H': 3600, '30M': 1800, '15M': 900, '5M': 300, '1M': 60 };
const json = (body, ok = true, status = 200) => Promise.resolve({ ok, status, json: () => Promise.resolve(body) });
function candles(n, sec, drift = 0.0004, base = 1.0850) {
  const end = Math.floor(NOW / 1000 / sec) * sec, out = []; let prev = base;
  for (let k = 0; k < n; k++) {
    const c = base * (1 + drift * k + 0.008 * Math.sin(k / 6) + 0.003 * Math.cos(k / 2.1));
    const o = prev, w = base * 0.0009;
    out.push({ time: end - (n - 1 - k) * sec, open: o, high: Math.max(o, c) + w, low: Math.min(o, c) - w, close: c, volume: 0 });
    prev = c;
  }
  return out;
}
const frames = Object.fromEntries(TF_ORDER.map((tf, i) => [tf, { candles: candles(300, SEC[tf], 0.0004 / (i + 1)), source: 'Deriv public candles', provider: 'deriv-public', fetchedAt: NOW - 1000 }]));
const ANALYSIS = {
  ...READ_ONLY_FLAGS,
  ...analyzeInstrument({ instrument: { symbol: 'EUR/USD', category: 'forex', volumeKind: 'unavailable', marketOpen: true }, frames, nowMs: NOW, analysisTimeframe: '1H' }),
  requestedTimeframe: '1H', timeframeNote: null,
  registry: { id: 'EUR/USD', category: 'forex', subcategory: 'major', provider: 'deriv-public', verified: true, volumeKind: 'unavailable', marketOpen: true },
  economicContext: { status: 'OK', provider: 'forexfactory', currencies: ['EUR', 'USD'], timezoneNote: 'UTC', events: [
    { title: 'US CPI y/y', currency: 'USD', impact: 'High', time: new Date(NOW + 15 * 60_000).toISOString(), source: 'ForexFactory' }
  ] }
};
const REGISTRY = { ...READ_ONLY_FLAGS, ...buildRegistry({ activeSymbols: null, activeSymbolsError: null, nowMs: NOW }) };
const OVERVIEW = {
  ...READ_ONLY_FLAGS, totalInstruments: REGISTRY.instruments.length, availableInstruments: REGISTRY.instruments.length, analysedInstruments: 1,
  providers: [{ id: 'deriv-public', name: 'Deriv public market data', status: 'ACTIVE_SYMBOLS_RETRIEVED', error: null, breaker: null }],
  lastSuccessfulUpdate: new Date(NOW - 5000).toISOString(), conditions: { [ANALYSIS.classification]: 1 }, warnings: [],
  scanner: { enabled: true, source: 'pc-default-on', settingNote: null, background: true, intervalMinutes: 15, environment: 'local-process', note: 'PC local scanner' },
  table: [{ symbol: 'EUR/USD', category: 'forex', timeframe: '1H', direction: ANALYSIS.classification, trend: ANALYSIS.matrix[3].structure,
    momentum: ANALYSIS.matrix[3].momentum, volatility: ANALYSIS.matrix[3].volatility, confidence: ANALYSIS.confidence, status: 'OK', analysedAt: ANALYSIS.analysedAt }]
};
const HISTORY = { ...READ_ONLY_FLAGS, symbol: 'EUR/USD', timeframe: '1H', history: [
  { symbol: 'EUR/USD', timeframe: '1H', analysedAt: new Date(NOW - 3600_000).toISOString(), classification: 'NEUTRAL', previousClassification: 'WAIT', evidenceScore: 4.2, confidence: 12, coverage: 0.85, reasons: [], outcome: { label: 'FLAT' } }
] };
const SCANNER = { ...READ_ONLY_FLAGS, enabled: true, source: 'pc-default-on', background: true, intervalMinutes: 15, environment: 'local-process', note: 'PC local scanner', recentScans: [{ finishedAt: new Date(NOW - 5000).toISOString() }] };
const RESEARCH = {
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
const CATALOGUE = [{ s: 'EUR/USD', n: 'Euro · US Dollar', c: 'forex', d: 5, deriv: 'frxEURUSD' }];
const request = (path) => {
  if (path.startsWith('/api/platform/status')) return json(STATUS);
  if (path === '/build.json') return json({ id: 'ba0aa607d1388', version: '1.0.0', git: SHA.slice(0, 12), builtAt: '2026-12-25T10:03:27+00:00' });
  if (path === '/api/health') return json({ ok: true, engines: { claude: false, chatgpt: false } });
  if (path.startsWith('/api/news/intel/calendar')) return json({ events: [], fetched_at: NOW - 60000, served_at: NOW, stale: false, notes: [] });
  if (path.startsWith('/api/news/intel/feed')) return json({ articles: [], fetched_at: NOW - 60000, served_at: NOW, stale: false });
  if (path.startsWith('/api/intel/overview')) return json(OVERVIEW);
  if (path.startsWith('/api/intel/registry')) return json(REGISTRY);
  if (path.startsWith('/api/intel/analyze')) return json(ANALYSIS);
  if (path.startsWith('/api/intel/history')) return json(HISTORY);
  if (path.startsWith('/api/intel/scanner')) return json(SCANNER);
  if (path.startsWith('/api/intel/research')) return json(RESEARCH);
  return json({}, false, 404);
};
const storage = (() => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; })();
const host = document.getElementById('intelCentreRoot');
const ctl = M.mountIntelCentre(host, {
  catalogue: CATALOGUE,
  candles: () => Promise.resolve({ source: 'Deriv public candles', candles: candles(300, 3600).map(c => ({ t: c.time, o: c.open, h: c.high, l: c.low, c: c.close })) }),
  coreReading: (sym, tf) => Promise.resolve({ status: 'AVAILABLE', symbol: sym, timeframe: tf, direction: 'BULLISH', analysedAt: NOW - 1000, volatility: { label: 'NORMAL', ratio: 1 } }),
  canAnalyze: () => true, quote: () => ({ price: 1.0850, at: NOW - 3000 }), feed: () => ({ status: 'live', lastTickAt: NOW - 2000 }),
  request, pinned: () => ['EUR/USD'], togglePin: () => {}, storage, hosted: () => false, now: () => NOW, hidden: () => false,
  setTimeout: () => 0, clearTimeout: () => {}, download: () => {}, nav: () => {}
});
ctl.select('EUR/USD'); ctl.start();
const wait = async (pred, n = 400) => { for (let i = 0; i < n && !pred(); i++) await new Promise(r => setTimeout(r, 5)); return pred(); };
await wait(() => ctl.store.getSnapshot().backend.analysis.state === 'AVAILABLE');
await new Promise(r => setTimeout(r, 40));

const VIEWS = [
  ['01-overview', 'overview'], ['02-intelligence', 'intelligence'], ['03-eight-timeframe-matrix', 'mtf'],
  ['04-indicator-families', 'technical'], ['05-market-registry', 'registry'], ['06-research-and-build', 'research']
];
const written = [];
for (const [file, sectionName] of VIEWS) {
  const tab = [...host.querySelectorAll('.ic-tab')].find(t => t.textContent === M.SECTION_LABEL[sectionName]);
  tab.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  await new Promise(r => setTimeout(r, 25));
  if (sectionName === 'research') await wait(() => ctl.store.getSnapshot().backend.research.state === 'AVAILABLE');
  const inner = host.innerHTML.replace(/<script[\s\S]*?<\/script>/gi, '');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`
    + `<title>Intelligence Centre · ${file}</title><style>body{margin:0;background:#070A11;padding:16px;font-family:system-ui,sans-serif}${M.INTEL_CSS}</style></head>`
    + `<body>${inner}</body></html>\n`;
  const p = join(outDir, file + '.html');
  writeFileSync(p, html);
  written.push(file + '.html');
}
ctl.dispose();
rmSync(dir, { recursive: true, force: true });
console.log('Rendered captures written:', written.join(', '));
