/*
 * System Health market-data rows (Phase 6): the pure builders in
 * src/command/health.ts that turn GET /api/market/providers and
 * /api/market/instruments bodies into HealthItems. Every state comes from
 * server evidence; absence of a body yields no provider rows and a
 * CHECKING coverage row — never an invented "connected".
 *
 * The TypeScript source is bundled with esbuild (as Vite does) and imported
 * here, so these tests exercise the exact code that ships in dist/.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'market-health-'));
writeFileSync(join(dir, 'entry.ts'), `export * from ${JSON.stringify(join(root, 'src/command/health.ts'))};`);
const out = join(dir, 'health.mjs');
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'browser', outfile: out, logLevel: 'silent', nodePaths: [join(root, 'node_modules')] });
const H = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const NOW = Date.UTC(2026, 11, 23, 12, 30);

test('marketProviderItems: evidence states map to panel rows, unconfigured keyed providers say so', () => {
  const body = {
    providers: [
      { id: 'deriv', name: 'Deriv public feed', requires_key: false, timeframes: ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1'], health: { state: 'CONNECTED', lastOkAt: NOW - 4000, lastDataOkAt: NOW - 4000, latencyMs: 42, failures: 0, lastError: null } },
      { id: 'twelve_data', name: 'Twelve Data', requires_key: true, timeframes: ['M1'], health: { state: 'NOT_CONFIGURED', lastOkAt: null, latencyMs: null, failures: 0, lastError: null } },
      { id: 'finnhub', name: 'Finnhub', requires_key: true, timeframes: [], health: { state: 'RATE_LIMITED', lastOkAt: NOW - 60_000, latencyMs: null, failures: 0, retryAfterMs: 5000, lastError: 'RATE_LIMITED' } },
      { id: 'alpha_vantage', name: 'Alpha Vantage', requires_key: true, timeframes: ['D1'], health: { state: 'AUTH_FAILED', lastOkAt: null, latencyMs: 90, failures: 0, lastError: 'AUTH_FAILED' } },
      { id: 'tradingview', name: 'TradingView', requires_key: false, notes: 'Charts are displayed with the TradingView widget.', health: null }
    ]
  };
  const items = H.marketProviderItems(body, NOW);
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  assert.equal(byId['md:deriv'].state, 'OPERATIONAL');
  assert.equal(byId['md:deriv'].latencyMs, 42);
  assert.equal(byId['md:deriv'].heartbeatAt, NOW - 4000);
  assert.match(byId['md:deriv'].detail, /M30/);
  assert.equal(byId['md:twelve_data'].state, 'DISABLED');
  assert.match(byId['md:twelve_data'].detail, /server-side key/);
  assert.equal(byId['md:finnhub'].state, 'DEGRADED');
  assert.match(byId['md:finnhub'].detail, /retry in 5 s/);
  assert.equal(byId['md:alpha_vantage'].state, 'DOWN');
  assert.equal(byId['md:tradingview'].state, 'DISABLED');
  assert.match(byId['md:tradingview'].detail, /TradingView widget/);
  for (const i of items) assert.equal(i.group, 'analysis');
});

test('marketProviderItems: no body yet means no rows (nothing claimed connected)', () => {
  assert.deepEqual(H.marketProviderItems(undefined, NOW), []);
  assert.deepEqual(H.marketProviderItems({ nope: true }, NOW), []);
});

test('marketCoverageItems: live/listed/unavailable counts and stale detection', () => {
  const body = {
    instruments: [
      { symbol: 'EURUSD', support_status: 'LIVE', last_quality: [{ timeframe: 'M5', quality_status: 'VALID', last_complete_timestamp: NOW - 300_000 }] },
      { symbol: 'XAUUSD', support_status: 'LISTED_NOT_TESTED', last_quality: [] },
      { symbol: 'WTIUSD', support_status: 'NO_CONFIGURED_PROVIDER', last_quality: [] },
      { symbol: 'SPX500', support_status: 'LIVE', last_quality: [{ timeframe: 'D1', quality_status: 'STALE', last_complete_timestamp: NOW - 3 * 86_400_000 }] }
    ]
  };
  const [coverage, stale] = H.marketCoverageItems(body, NOW);
  assert.equal(coverage.id, 'md-coverage');
  assert.equal(coverage.state, 'DEGRADED', 'a stale series degrades coverage even with live instruments');
  assert.match(coverage.detail, /2 of 4 instruments LIVE/);
  assert.match(coverage.detail, /1 listed, not yet tested/);
  assert.match(coverage.detail, /1 with no configured provider/);
  assert.equal(stale.id, 'md-stale');
  assert.equal(stale.state, 'DEGRADED');
  assert.match(stale.detail, /SPX500 D1/);
});

test('marketCoverageItems: fresh series are not flagged stale for normal candle age', () => {
  const body = {
    instruments: [
      // Last complete M15 candle opened 15 min ago — inside its second period, healthy.
      { symbol: 'EURUSD', support_status: 'LIVE', last_quality: [{ timeframe: 'M15', quality_status: 'VALID', last_complete_timestamp: NOW - 900_000 }] }
    ]
  };
  const [coverage, stale] = H.marketCoverageItems(body, NOW);
  assert.equal(coverage.state, 'OPERATIONAL');
  assert.equal(stale.state, 'OPERATIONAL');
  assert.match(stale.detail, /No stale series/);
});

test('marketCoverageItems: no body yet is an honest CHECKING row', () => {
  const items = H.marketCoverageItems(undefined, NOW);
  assert.equal(items.length, 1);
  assert.equal(items[0].state, 'CHECKING');
});
