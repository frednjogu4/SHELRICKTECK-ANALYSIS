/*
 * Sniper Command Centre promotion (2026-12-30 repair): the workspace is a
 * first-class dashboard destination — a prominent live section on the main
 * dashboard (view-overview), a nav item named for it, and a scanner that
 * starts when the dashboard opens instead of only after visiting its page.
 * Also pins the required 19-market universe, the per-timeframe scan cadence,
 * and the truthful row-status vocabulary (STALE / PROVIDER ERROR /
 * UNSUPPORTED are never collapsed into WAIT or a bare UNAVAILABLE).
 *
 * The TypeScript sources are bundled with esbuild (as Vite does) and imported
 * here, so these tests exercise the exact code that ships in dist/.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { INSTRUMENTS } from '../../server/lib/symbols.js';
import { MARKETS } from '../../src/manual/store.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (f) => readFileSync(join(root, f), 'utf8');

const dir = mkdtempSync(join(tmpdir(), 'sniper-promotion-'));
writeFileSync(join(dir, 'entry.ts'), [
  `export { CommandScanner, commandMarkets, COMMAND_REFRESH_MS } from ${JSON.stringify(join(root, 'src/snipercommand/scanner.ts'))};`,
  `export { rowStatus } from ${JSON.stringify(join(root, 'src/snipercommand/ui.tsx'))};`,
  `export { DEFAULT_MARKETS } from ${JSON.stringify(join(root, 'src/sniperdesk/scanstate.ts'))};`
].join('\n'));
const out = join(dir, 'bundle.mjs');
await build({
  entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')]
});
const M = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const settle = async (n = 40) => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)); };

const REQUIRED = ['EURUSD', 'GBPUSD', 'USDJPY', 'GBPJPY', 'AUDUSD', 'USDCAD', 'USDCHF', 'NZDUSD', 'XAUUSD', 'XAGUSD', 'US30', 'NAS100', 'US500', 'GER40', 'UK100', 'USOIL', 'UKOIL', 'BTCUSD', 'ETHUSD'];

test('universe: the required 19 markets are the catalogue, the defaults, and the scanner markets', () => {
  assert.deepEqual(MARKETS.map(m => m.display), REQUIRED, 'manual catalogue lists exactly the required universe');
  assert.deepEqual([...M.DEFAULT_MARKETS], REQUIRED, 'fresh prefs select every required market by default');
  const markets = M.commandMarkets(INSTRUMENTS);
  assert.deepEqual(markets.map(m => m.display), REQUIRED, 'CommandScanner markets cover the required universe');
  const byDisplay = Object.fromEntries(markets.map(m => [m.display, m]));
  assert.equal(byDisplay.EURUSD.symbol, 'EUR/USD');
  assert.equal(byDisplay.US500.symbol, 'SPX500', 'US500 keeps its SPX500 provider mapping');
  assert.equal(byDisplay.USOIL.symbol, 'USOIL');
  assert.equal(byDisplay.UKOIL.symbol, 'UKOIL');
  assert.equal(byDisplay.ETHUSD.symbol, 'ETH/USD');
});

test('cadence: per-timeframe scan floor mirrors the canonical refresh table', () => {
  assert.deepEqual({ ...M.COMMAND_REFRESH_MS }, { M1: 10_000, M5: 15_000, M15: 30_000, M30: 45_000, H1: 90_000, H2: 120_000, H4: 240_000, D1: 600_000 });
});

test('dashboard placement: prominent section on view-overview, nav named for the workspace, root on its own page', () => {
  const html = read('index.html');
  const overviewStart = html.indexOf('id="view-overview"');
  const overviewEnd = html.indexOf('id="view-markets"');
  const section = html.indexOf('id="sniperCommandSection"');
  assert.ok(overviewStart > 0 && section > overviewStart && section < overviewEnd, 'Sniper Command Centre section sits on the main dashboard');
  assert.match(html.slice(section, section + 600), /Open Sniper Command Centre/, 'dashboard section links straight into the workspace');
  const automationStart = html.indexOf('id="view-automation"');
  const rootIdx = html.indexOf('id="sniperCommandRoot"');
  assert.ok(rootIdx > automationStart, 'the workspace root remains on its own page');
  assert.match(html, /data-view="automation"[^>]*>[\s\S]{0,400}?Sniper Command Centre/, 'the nav item is named for the workspace, not buried as Sniper Entry');
  const main = read('src/main.js');
  const renderOverview = main.slice(main.indexOf('function renderOverview()'), main.indexOf('function renderOverview()') + 1400);
  assert.match(renderOverview, /ensureSniperCommand\(\)/, 'dashboard render ensures the Command Centre');
  assert.match(renderOverview, /\?\.start\(\)/, 'the scanner auto-starts when the dashboard opens');
  assert.match(main, /automation:\['Sniper Command Centre',/, 'page title names the workspace');
});

function fakeScanner(markets, { tf = 'M5' } = {}) {
  const state = { now: Date.UTC(2026, 11, 23, 12, 30, 7), calls: [], timer: null };
  const deps = {
    markets,
    analyze: async (sym, tf2) => { state.calls.push(sym + '|' + tf2); return { status: 'UNAVAILABLE', detail: 'fixture: no candles' }; },
    quote: () => null,
    storage: null,
    now: () => state.now,
    setInterval: (fn) => { state.timer = fn; return 1; },
    clearInterval: () => {},
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id)
  };
  const scanner = new M.CommandScanner(deps);
  if (tf !== scanner.getSnapshot().tf) scanner.setTimeframe(tf);
  return { scanner, state };
}

test('scanner cadence: next cycle is due at the per-timeframe floor, never overlapping, and tick() starts it', async () => {
  const markets = M.commandMarkets(INSTRUMENTS).filter(m => ['EURUSD', 'XAUUSD'].includes(m.display));
  const { scanner, state } = fakeScanner(markets, { tf: 'M5' });
  scanner.start();
  await settle();
  const snap = scanner.getSnapshot();
  assert.equal(snap.scanning, false, 'first scan completed');
  assert.ok(snap.finishedAt !== null && snap.nextAt !== null, 'last/next scan timestamps recorded');
  assert.ok(snap.nextAt > snap.finishedAt, 'next check is in the future');
  assert.ok(snap.nextAt - snap.finishedAt <= M.COMMAND_REFRESH_MS.M5, 'next check within the M5 cadence floor');
  const callsAfterFirst = state.calls.length;
  assert.ok(callsAfterFirst >= 2, 'both markets analysed independently');
  state.now = snap.nextAt - 1;
  scanner.tick();
  await settle(10);
  assert.equal(state.calls.length, callsAfterFirst, 'no overlapping/early rescan before the due time');
  state.now = snap.nextAt;
  scanner.tick();
  await settle();
  assert.ok(state.calls.length > callsAfterFirst, 'tick at the due time starts the next cycle');
  scanner.dispose();
});

const row = (patch) => ({
  market: { display: 'EURUSD', symbol: 'EUR/USD', category: 'Forex', name: 'Euro', digits: 5 },
  state: 'READY', decision: null, analysis: null, evidence: [], quote: { state: 'UNAVAILABLE', price: null, bid: null, ask: null, at: null, source: '' },
  at: null, error: '', attempts: 1, ...patch
});
const decision = (patch) => ({
  direction: 'WAIT', essentialMissing: null, dataQuality: 'FULL', expiresAt: null, ...patch
});

test('rowStatus: stale, provider error, unsupported and data-unavailable are distinct; missing data is never WAIT', () => {
  const NOW = Date.UTC(2026, 11, 23, 12, 30);
  assert.equal(M.rowStatus(row({ state: 'SCANNING' }), NOW), 'SCANNING');
  assert.equal(M.rowStatus(row({ state: 'FAILED' }), NOW), 'PROVIDER ERROR');
  assert.equal(M.rowStatus(row({ decision: decision({ essentialMissing: 'M15 data is stale (the feed has stopped)', dataQuality: 'STALE' }), evidence: [{ status: 'STALE', detail: 'old' }] }), NOW), 'STALE');
  assert.equal(M.rowStatus(row({ decision: decision({ essentialMissing: 'M15 data unavailable: US30 has no intraday candles from the free public sources', dataQuality: 'INSUFFICIENT' }), evidence: [{ status: 'UNAVAILABLE', detail: 'intraday_unavailable' }] }), NOW), 'UNSUPPORTED');
  assert.equal(M.rowStatus(row({ decision: decision({ essentialMissing: 'M15 data unavailable: Analysis timed out after 20 seconds.' }), evidence: [{ status: 'UNAVAILABLE', detail: 'Analysis timed out after 20 seconds.' }] }), NOW), 'PROVIDER ERROR');
  assert.equal(M.rowStatus(row({ decision: decision({ essentialMissing: 'M15 data unavailable: Insufficient history.' }), evidence: [{ status: 'UNAVAILABLE', detail: 'Insufficient history.' }] }), NOW), 'DATA UNAVAILABLE');
  assert.equal(M.rowStatus(row({ decision: decision({ direction: 'BUY', expiresAt: NOW + 60_000 }) }), NOW), 'BUY');
  assert.equal(M.rowStatus(row({ decision: decision({ direction: 'BUY', expiresAt: NOW - 1 }) }), NOW), 'EXPIRED', 'expired signals are never shown as active');
  assert.equal(M.rowStatus(row({ decision: decision({ direction: 'WAIT' }) }), NOW), 'WAIT', 'genuine neutral stays WAIT');
  assert.equal(M.rowStatus(row({}), NOW), 'DATA UNAVAILABLE', 'no decision at all is not WAIT');
});
