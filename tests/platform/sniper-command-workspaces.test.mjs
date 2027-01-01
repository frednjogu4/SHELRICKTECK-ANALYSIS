/*
 * Sniper Command Centre professional redesign: 8-section navigation (all 13
 * legacy module ids preserved, no duplicates), and the pure workspace
 * derivations in src/snipercommand/workspaces.ts. Every helper is traced to
 * existing scanner/decision/evidence fields; missing inputs must stay null.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = f => readFileSync(join(root, f), 'utf8');
const dir = mkdtempSync(join(tmpdir(), 'sniper-workspaces-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, [
  `export { COMMAND_SECTIONS, COMMAND_MODULES, commandSectionOf } from ${JSON.stringify(join(root, 'src/snipercommand/store.ts'))};`,
  `export * from ${JSON.stringify(join(root, 'src/snipercommand/workspaces.ts'))};`,
].join('\n'));
const out = join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'neutral', outfile: out, logLevel: 'silent', nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const NOW = Date.UTC(2026, 11, 25, 10, 0, 0);
const fin = v => typeof v === 'number' && Number.isFinite(v);

function decision(over = {}) {
  return {
    symbol: 'EURUSD', tf: 'H1', engine: 'central', direction: 'BUY', score: 62, confidence: 71,
    dataQuality: 'FULL', essentialMissing: null, models: [], structure: null,
    supporting: [], conflicting: [], limitations: [], reasons: ['Validation rules passed.'],
    entry: 1.085, entrySource: 'x', sl: 1.08, tp: 1.095, tp2: 1.1, rr: 2, minRR: 1.5,
    atr: 0.004, price: 1.0855, at: NOW, expiresAt: NOW + 3600000, fresh: true, house: {}, gates: {},
    trend: { state: 'BUY', strength: 0.7, fastEma: 1.084, slowEma: 1.082, crossoverKind: 'UP', crossoverAgeBars: 3, code: 'ok', plan: null, mtfAgreeing: ['H4'], mtfOpposing: [], note: 'trend up' },
    volume: null,
    ...over,
  };
}
function row(over = {}) {
  const d = 'decision' in over ? over.decision : decision();
  return {
    market: { display: 'EURUSD', category: 'FX Majors', digits: 5 },
    quote: { state: 'LIVE', price: 1.0855, at: NOW, source: 'broker-feed', ageSeconds: 0 },
    decision: d,
    evidence: [{ tf: 'H1', status: 'AVAILABLE', direction: 'BUY', trend: 'BUY', structure: {}, rsi: 58.2, macdHist: 0.0012, atr: 0.004, support: null, resistance: null, detail: '', chart: null }],
    analysis: null,
    error: null,
    at: NOW,
    ...over,
  };
}

/* ------------------------------------------------------------- navigation */
test('navigation: exactly 8 sections with the prompted labels', () => {
  assert.deepEqual(M.COMMAND_SECTIONS.map(s => s.label), [
    'COMMAND OVERVIEW', 'MARKET INTELLIGENCE', 'SIGNAL INTELLIGENCE', 'TECHNICAL ANALYSIS',
    'RISK INTELLIGENCE', 'ALERTS & SURVEILLANCE', 'RESEARCH & REPORTS', 'SYSTEM ADMINISTRATION',
  ]);
});

test('navigation: all 13 legacy module ids preserved; no duplicate ids; 42 workspaces', () => {
  const ids = M.COMMAND_MODULES.map(m => m[0]);
  const legacy = ['overview', 'scanner', 'analysis', 'mtf', 'details', 'risk', 'size', 'costs', 'manual', 'paper', 'history', 'performance', 'health'];
  for (const id of legacy) assert.ok(ids.includes(id), `legacy id ${id} preserved`);
  assert.equal(new Set(ids).size, ids.length, 'no duplicate workspace ids');
  assert.equal(ids.length, 42);
  const nums = M.COMMAND_MODULES.map(m => m[2]);
  assert.deepEqual(nums, ids.map((_, i) => String(i + 1).padStart(2, '0')));
});

test('navigation: prompted destinations exist in their sections', () => {
  const of = id => M.commandSectionOf(id).label;
  const expect = {
    markets: 'COMMAND OVERVIEW', briefing: 'COMMAND OVERVIEW',
    monitor: 'MARKET INTELLIGENCE', sentiment: 'MARKET INTELLIGENCE', strength: 'MARKET INTELLIGENCE',
    signals: 'SIGNAL INTELLIGENCE', crossover: 'SIGNAL INTELLIGENCE',
    ema: 'TECHNICAL ANALYSIS', rsi: 'TECHNICAL ANALYSIS', macd: 'TECHNICAL ANALYSIS', atr: 'TECHNICAL ANALYSIS',
    volume: 'TECHNICAL ANALYSIS', imbalance: 'TECHNICAL ANALYSIS', fvg: 'TECHNICAL ANALYSIS',
    sweep: 'TECHNICAL ANALYSIS', bos: 'TECHNICAL ANALYSIS', structure: 'TECHNICAL ANALYSIS',
    rr: 'RISK INTELLIGENCE', sltp: 'RISK INTELLIGENCE',
    alerts: 'ALERTS & SURVEILLANCE', movement: 'ALERTS & SURVEILLANCE', notifications: 'ALERTS & SURVEILLANCE', expiry: 'ALERTS & SURVEILLANCE',
    research: 'RESEARCH & REPORTS', reports: 'RESEARCH & REPORTS',
    providers: 'SYSTEM ADMINISTRATION', freshness: 'SYSTEM ADMINISTRATION', diagnostics: 'SYSTEM ADMINISTRATION', config: 'SYSTEM ADMINISTRATION',
  };
  for (const [id, label] of Object.entries(expect)) assert.equal(of(id), label, `${id} → ${label}`);
});

/* --------------------------------------------------------------- rowStatus */
test('rowStatus: canonical precedence (unsupported/suspended/expiry/provider/stale/decision)', () => {
  assert.equal(M.rowStatus(row(), NOW), 'BUY');
  const unsupported = row({ decision: decision({ essentialMissing: 'unsupported symbol for provider' }) });
  assert.equal(M.rowStatus(unsupported, NOW), 'UNSUPPORTED');
  const expired = row({ decision: decision({ expiresAt: NOW - 1 }) });
  assert.equal(M.rowStatus(expired, NOW), 'EXPIRED');
  const failed = row({ state: 'FAILED' });
  assert.equal(M.rowStatus(failed, NOW), 'PROVIDER ERROR');
  const staleD = row({
    decision: decision({ essentialMissing: 'decision timeframe stale', dataQuality: 'STALE' }),
    evidence: [{ tf: 'H1', status: 'STALE', direction: 'WAIT', trend: 'WAIT', structure: {}, rsi: null, macdHist: null, atr: null, support: null, resistance: null, detail: 'stale', chart: null }],
  });
  assert.equal(M.rowStatus(staleD, NOW), 'STALE');
  const waitD = row({ decision: decision({ direction: 'WAIT', fresh: true }) });
  assert.equal(M.rowStatus(waitD, NOW), 'WAIT');
  const nullD = row({ decision: null });
  assert.equal(M.rowStatus(nullD, NOW), 'DATA UNAVAILABLE');
});

/* ---------------------------------------------------------- overview counts */
test('overviewCounts: buckets fresh/confirmed/live honestly', () => {
  const rows = [
    row(), // BUY confirmed fresh live
    row({ market: { display: 'GBPUSD', category: 'FX Majors', digits: 5 }, decision: decision({ direction: 'WAIT', fresh: true, symbol: 'GBPUSD' }) }),
    row({ market: { display: 'XAUUSD', category: 'Metals', digits: 2 }, decision: null }),
  ];
  const oc = M.overviewCounts(rows, NOW);
  assert.equal(oc.total, 3); assert.equal(oc.buy, 1); assert.equal(oc.sell, 0); assert.equal(oc.wait, 1);
  assert.equal(oc.confirmed, 1); assert.equal(oc.unconfirmed, 1); assert.equal(oc.unavailable, 1);
  assert.equal(oc.liveQuotes, 3); assert.equal(oc.freshDecisions, 2);
});

/* --------------------------------------------------------- market overview */
test('marketOverviewRows: trend/EMA/RSI/MACD traced; missing stays null', () => {
  const [a] = M.marketOverviewRows([row()], NOW);
  assert.equal(a.display, 'EURUSD'); assert.equal(a.category, 'FX Majors');
  assert.equal(a.price, 1.0855); assert.equal(a.trend, 'BUY');
  assert.equal(a.fastEma, 1.084); assert.equal(a.slowEma, 1.082);
  assert.equal(a.rsi, 58.2); assert.equal(a.macdHist, 0.0012);
  assert.equal(a.signal, 'BUY'); assert.equal(a.confidence, 71);
  assert.equal(a.dataStatus, 'FRESH');

  const waitRow = row({ decision: decision({ direction: 'WAIT' }) });
  const [w] = M.marketOverviewRows([waitRow], NOW);
  assert.equal(w.signal, 'WAIT'); assert.equal(w.dataStatus, 'FRESH');

  const bare = row({ decision: null, evidence: [] });
  const [b] = M.marketOverviewRows([bare], NOW);
  assert.equal(b.trend, null); assert.equal(b.fastEma, null); assert.equal(b.rsi, null); assert.equal(b.confidence, null);
  assert.equal(b.signal, 'DATA UNAVAILABLE'); assert.equal(b.dataStatus, 'UNAVAILABLE');
});

/* ---------------------------------------------------------------- sentiment */
test('sentimentGroups: per-category mix with lean; null decisions count unavailable', () => {
  const rows = [
    row(),
    row({ market: { display: 'GBPUSD', category: 'FX Majors', digits: 5 }, decision: decision({ direction: 'SELL', symbol: 'GBPUSD' }) }),
    row({ market: { display: 'XAUUSD', category: 'Metals', digits: 2 }, decision: null }),
    row({ market: { display: 'XAGUSD', category: 'Metals', digits: 3 }, decision: decision({ direction: 'SELL', symbol: 'XAGUSD' }) }),
  ];
  const g = M.sentimentGroups(rows, NOW);
  const fx = g.find(x => x.category === 'FX Majors'), met = g.find(x => x.category === 'Metals');
  assert.equal(fx.buy, 1); assert.equal(fx.sell, 1); assert.equal(fx.lean, 'MIXED');
  assert.equal(met.unavailable, 1); assert.equal(met.sell, 1); assert.equal(met.lean, 'SELL-LEANING SCAN');
});

/* ----------------------------------------------------------------- strength */
test('strengthRows: decided only, score descending, nulls preserved', () => {
  const rows = [
    row({ market: { display: 'USDJPY', category: 'FX Majors', digits: 3 }, decision: decision({ symbol: 'USDJPY', score: 20, direction: 'SELL' }) }),
    row(),
    row({ market: { display: 'XAUUSD', category: 'Metals', digits: 2 }, decision: null }),
  ];
  const s = M.strengthRows(rows, NOW);
  assert.equal(s.length, 2);
  assert.equal(s[0].display, 'EURUSD'); assert.equal(s[0].score, 62);
  assert.equal(s[1].display, 'USDJPY'); assert.equal(s[1].direction, 'SELL');
});

/* ---------------------------------------------------------------- crossover */
test('crossoverRows: engine trend read fields; null trend → nulls', () => {
  const [a] = M.crossoverRows([row()]);
  assert.equal(a.state, 'BUY'); assert.equal(a.fastEma, 1.084); assert.equal(a.crossoverKind, 'UP');
  assert.equal(a.crossoverAgeBars, 3); assert.equal(a.strength, 0.7);
  const [b] = M.crossoverRows([row({ decision: decision({ trend: null }) })]);
  assert.equal(b.state, null); assert.equal(b.fastEma, null); assert.equal(b.crossoverKind, null);
});

/* ------------------------------------------------------------------- expiry */
test('expiryRows: soonest first, expired marked, null windows preserved', () => {
  const rows = [
    row({ market: { display: 'GBPUSD', category: 'FX', digits: 5 }, decision: decision({ symbol: 'GBPUSD', expiresAt: NOW + 600000 }) }),
    row({ market: { display: 'USDJPY', category: 'FX', digits: 3 }, decision: decision({ symbol: 'USDJPY', expiresAt: NOW - 5000, direction: 'SELL' }) }),
    row({ market: { display: 'XAUUSD', category: 'Metals', digits: 2 }, decision: decision({ symbol: 'XAUUSD', expiresAt: null }) }),
  ];
  const e = M.expiryRows(rows, NOW);
  assert.equal(e[0].display, 'USDJPY'); assert.ok(e[0].msLeft < 0, 'expired window negative');
  assert.equal(e[1].display, 'GBPUSD'); assert.equal(e[1].msLeft, 600000);
  assert.equal(e[2].display, 'XAUUSD'); assert.equal(e[2].msLeft, null);
  assert.equal(e[0].direction, 'EXPIRED'); // direction = rowStatus
});

/* ----------------------------------------------------------------- movement */
test('movementRows: stale/provider/expired/missing-quote conditions with timestamps', () => {
  const rows = [
    row({ quote: { state: 'STALE', price: 1.09, at: NOW - 60000, source: 'f', ageSeconds: 60 } }),
    row({ market: { display: 'GBPUSD', category: 'FX', digits: 5 }, quote: { state: 'PROVIDER ERROR', price: null, at: null, source: null, ageSeconds: null } }),
    row({ market: { display: 'USDJPY', category: 'FX', digits: 3 }, decision: decision({ symbol: 'USDJPY', expiresAt: NOW - 1000 }) }),
    row({ market: { display: 'XAUUSD', category: 'Metals', digits: 2 } }),
  ];
  rows.push(row({
    market: { display: 'CHFJPY', category: 'FX', digits: 3 },
    decision: decision({ symbol: 'CHFJPY', essentialMissing: 'decision timeframe stale', dataQuality: 'STALE' }),
    evidence: [{ tf: 'H1', status: 'STALE', direction: 'WAIT', trend: 'WAIT', structure: {}, rsi: null, macdHist: null, atr: null, support: null, resistance: null, detail: 'stale', chart: null }],
  }));
  const mv = M.movementRows(rows, NOW);
  const kinds = mv.map(x => `${x.display}:${x.kind}`);
  assert.ok(kinds.includes('EURUSD:QUOTE STALE'), kinds.join(' '));
  assert.ok(kinds.includes('GBPUSD:QUOTE PROVIDER ERROR'));
  assert.ok(kinds.includes('USDJPY:SIGNAL EXPIRED'));
  assert.ok(kinds.includes('CHFJPY:STALE DATA'));
  assert.equal(mv.length, 4, 'healthy XAUUSD row produces no alert');
  assert.equal(mv.find(x => x.display === 'USDJPY').at, NOW - 1000, 'expiry alert stamped at expiresAt');
  assert.equal(mv.find(x => x.display === 'EURUSD').at, NOW - 60000, 'quote alert stamped at quote time');
  assert.equal(mv.find(x => x.display === 'GBPUSD').at, null, 'failed quote has no fabricated timestamp');
});

/* ------------------------------------------------------------- notifications */
test('notificationRows: WAIT carries its reason; duplicates collapsed', () => {
  const waitRow = row({ decision: decision({ direction: 'WAIT', reasons: ['RSI not aligned.'] }) });
  const rows = [row(), waitRow, waitRow /* duplicate input row */];
  const n = M.notificationRows(rows, NOW);
  assert.equal(n.length, 2);
  const w = n.find(x => x.kind === 'SIGNAL WAIT');
  assert.ok(w && w.detail.includes('RSI not aligned'));
  const b = n.find(x => x.kind === 'SIGNAL BUY');
  assert.ok(b && b.at === NOW);
});

/* -------------------------------------------------------------- research agg */
test('researchAggregate: model votes counted, unavailable honest', () => {
  const rows = [
    row({ decision: decision({ models: [
      { id: 'EMA_RSI', name: 'EMA + RSI', available: true, vote: 'BULLISH', detail: '' },
      { id: 'MACD_RSI', name: 'MACD + RSI', available: false, vote: 'NEUTRAL', detail: '' },
    ] }) }),
    row({ market: { display: 'GBPUSD', category: 'FX', digits: 5 }, decision: decision({ symbol: 'GBPUSD', models: [
      { id: 'EMA_RSI', name: 'EMA + RSI', available: true, vote: 'BEARISH', detail: '' },
    ] }) }),
  ];
  const agg = M.researchAggregate(rows);
  const ema = agg.find(m => m.id === 'EMA_RSI'), macd = agg.find(m => m.id === 'MACD_RSI');
  assert.equal(ema.bullish, 1); assert.equal(ema.bearish, 1);
  assert.equal(macd.unavailable, 1); assert.equal(macd.neutral, 0);
});

/* ------------------------------------------------------------ source wiring */
test('ui source: W1 shown UNAVAILABLE (not served), alerts link to the existing workspace', () => {
  const ui = read('src/snipercommand/ui.tsx');
  assert.ok(ui.includes("[...SELECTABLE_TFS,'W1']"), 'MTF matrix includes W1 row');
  assert.ok(ui.includes('[data-view="sniper"]'), 'Alerts centre links to existing Sniper Alerts view');
  assert.ok(!ui.includes('placeOrder') && !ui.includes('openTrade'), 'no execution calls introduced');
  assert.ok(ui.includes("signal!=='UNSUPPORTED'"), 'overview table limited to verified-coverage instruments per spec');
  assert.ok(ui.includes('scc-section-closed') || ui.includes('scc-closed'), 'collapsed sections keep buttons mounted (CSS-only collapse)');
});

test('index.html untouched by the redesign (global sidebar unchanged)', () => {
  const html = read('index.html');
  assert.ok(html.includes('Sniper Command Centre'));
  assert.ok(html.includes('data-view="sniper"'));
  assert.ok(html.includes('data-view="automation"'));
});

test('workspaces.ts: no fabricated values (no Math.random, no hardcoded prices)', () => {
  const src = read('src/snipercommand/workspaces.ts');
  assert.ok(!src.includes('Math.random'));
  assert.ok(!/price\s*[:=]\s*\d/.test(src), 'no literal prices');
  assert.ok(src.includes('UNAVAILABLE') || src.includes('null'));
  assert.ok(fin(1.085), 'sanity');
});
