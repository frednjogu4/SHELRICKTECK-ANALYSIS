/*
 * Market Command Centre redesign (MASTER DEVELOPMENT PROMPT):
 *   - header: East Africa Time clock + working Refresh All (sniper scanner refresh, market scan, status);
 *   - Market Overview strip: valid-analysis / active-opportunity / delayed counters from the same verified rows;
 *   - provenance names the unified /api/market/* routing honestly;
 *   - navigation: Sniper Intelligence is a standalone workspace (its own group), view ids/hashes unchanged;
 *   - Market Scanner: sort by symbol / |change| / volatility / status, explicit Retry Failed control.
 * Pure functions (eatClockText, sortRows, sanitizeFilters) are exercised directly; DOM wiring is
 * pinned by source contract, as in the neighbouring platform suites.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { NAV_GROUPS, PLATFORM_AREAS, allViews, groupOf } from '../../src/navmodel.js';
import { eatClockText, mccProvenance } from '../../src/provenance.js';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const html = readFileSync(join(root, 'index.html'), 'utf8');
const main = readFileSync(join(root, 'src/main.js'), 'utf8');
const scannerApp = readFileSync(join(root, 'src/scanner/ScannerApp.tsx'), 'utf8');
const filtersBar = readFileSync(join(root, 'src/scanner/components/FiltersBar.tsx'), 'utf8');

/* ------------------------------------------------------------ header */

test('EAT clock formats Africa/Nairobi (UTC+3), not the device zone', () => {
  // 2026-12-31 09:23:37 UTC is 12:23:37 in Nairobi year-round (EAT has no DST).
  assert.equal(eatClockText(Date.UTC(2026, 11, 31, 9, 23, 37)).startsWith('12:23:37 EAT'), true);
  assert.match(eatClockText(Date.UTC(2026, 0, 1, 21, 0, 0)), /^00:00:00 EAT/, 'rolls past midnight in EAT');
});

test('header carries the EAT clock element and a Refresh All button', () => {
  assert.match(html, /id="eatClock"/);
  assert.match(html, /id="mccRefreshAll"[^>]*>Refresh All<\/button>/);
});

test('Refresh All is wired to the real refresh paths, guarded against double-runs', () => {
  assert.match(main, /async function refreshAllSurfaces\(\)/);
  assert.match(main, /ensureSniperCommand\(\)/);
  assert.match(main, /sc\.refresh\(\)/);
  assert.match(main, /mktScanRefresh\(true\)/);
  assert.match(main, /refreshCommandCentre\(\)/);
  assert.match(main, /addEventListener\('click',\(\)=>\{void refreshAllSurfaces/);
  assert.match(main, /let mccRefreshing=false/);
  assert.match(main, /setInterval\(paintEatClock,1000\)/);
});

/* -------------------------------------------------- overview counters */

test('the overview strip reports valid analysis, active opportunities and delayed rows', () => {
  assert.match(main, /Valid analysis '/);
  assert.match(main, /Active opportunities '/);
  assert.match(main, /Delayed '/);
  assert.match(main, /DELAYED:0/);
});

test('provenance names the unified market-data API and its routing', () => {
  assert.match(mccProvenance(), /\/api\/market\/\*/);
  assert.match(mccProvenance(), /per-timeframe coverage/);
});

/* --------------------------------------------------------- navigation */

test('Sniper Intelligence is a standalone nav workspace; view ids are unchanged', () => {
  const sniper = NAV_GROUPS.find((g) => g.id === 'sniper');
  assert.ok(sniper, 'a sniper group exists');
  assert.equal(sniper.label, 'Sniper Intelligence');
  assert.deepEqual([...sniper.views], ['automation', 'sniper']);
  assert.equal(groupOf('automation').id, 'sniper');
  assert.equal(groupOf('sniper').id, 'sniper');
  const signals = NAV_GROUPS.find((g) => g.id === 'signals');
  assert.deepEqual([...signals.views], ['signals', 'proscalper'], 'Signals no longer contains the Sniper pages');
  // No view lost or duplicated by the move, and the PC group still comes last.
  assert.equal(new Set(allViews()).size, allViews().length, 'every view appears exactly once');
  assert.ok(PLATFORM_AREAS.includes('automation') && PLATFORM_AREAS.includes('sniper'));
  assert.equal(NAV_GROUPS.at(-1).id, 'pc');
  assert.match(html, /data-nav-group="sniper"/);
  assert.match(html, /id="navGroup-sniper"/);
  assert.equal((html.match(/data-view="automation"/g) || []).length, 1, 'one Sniper Command Centre nav button');
});

/* ------------------------------------------------------------- scanner */

test('scanner failed banner carries an explicit Retry failed control', () => {
  assert.match(scannerApp, /Retry failed<\/button>/);
  assert.match(scannerApp, /store\.scanNow\(\)/);
});

test('the filter bar exposes the sort selector', () => {
  assert.match(filtersBar, /id="msxSort"/);
  for (const v of ['value="symbol"', 'value="change"', 'value="volatility"', 'value="status"']) {
    assert.ok(filtersBar.includes(v), 'sort option ' + v);
  }
});

test('sortRows orders by symbol, |change|, volatility and status; default keeps scanner order', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mcc-sort-'));
  try {
    const out = join(dir, 'model.mjs');
    await build({ entryPoints: [join(root, 'src/scanner/model.ts')], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' });
    const { sortRows, sanitizeFilters, applyFilters, DEFAULT_FILTERS } = await import(pathToFileURL(out).href);
    const row = (symbol, changePct, volatility, status) => ({ inst: { symbol }, quote: { changePct }, volatility, status });
    const rows = [
      row('EURUSD', -0.5, 'NORMAL', 'VALID'),
      row('GBPUSD', 2.1, 'ELEVATED', 'STALE'),
      row('XAUUSD', null, null, 'VALID')
    ];
    const syms = (rs) => rs.map((r) => r.inst.symbol);
    assert.deepEqual(syms(sortRows(rows, 'default')), ['EURUSD', 'GBPUSD', 'XAUUSD']);
    assert.deepEqual(syms(sortRows(rows, 'symbol')), ['EURUSD', 'GBPUSD', 'XAUUSD']);
    assert.deepEqual(syms(sortRows(rows, 'change')), ['GBPUSD', 'EURUSD', 'XAUUSD'], 'biggest |change| first, no-quote last');
    assert.deepEqual(syms(sortRows(rows, 'volatility')), ['GBPUSD', 'EURUSD', 'XAUUSD'], 'ELEVATED first, unknown last');
    assert.deepEqual(syms(sortRows(rows, 'status')), ['GBPUSD', 'EURUSD', 'XAUUSD'], 'status groups (alphabetical), symbol within group');
    // applyFilters honours the sort and leaves the input order untouched.
    const filtered = applyFilters(rows, { ...DEFAULT_FILTERS, sort: 'symbol' });
    assert.deepEqual(syms(filtered), ['EURUSD', 'GBPUSD', 'XAUUSD']);
    assert.deepEqual(syms(rows), ['EURUSD', 'GBPUSD', 'XAUUSD'], 'input not mutated');
    // Sanitised persistence: unknown sort falls back to scanner order.
    assert.equal(sanitizeFilters({ sort: 'bogus' }, []).sort, 'default');
    assert.equal(sanitizeFilters({ sort: 'change' }, []).sort, 'change');
    assert.equal(sanitizeFilters({}, []).sort, 'default');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
