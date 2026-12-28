/*
 * Sniper Command Centre (analysis-only redesign): shared cost/quote/paper
 * validation, broker-first read-only quote surfacing into the paper store,
 * paper-config acknowledgement preservation, and the fail-closed page wiring
 * (no legacy broker scanner/desk fallback on the automation page).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { commandQuote, commandRisk, validateCommandCosts, validateCommandPaper } from '../../server/lib/snipercommand.js';
import { mountSniperCommandApi } from '../../server/snipercommandapi.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = f => readFileSync(join(root, f), 'utf8');
const dir = mkdtempSync(join(tmpdir(), 'sniper-command-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, [
  `export { CommandScanner, commandMarkets } from ${JSON.stringify(join(root, 'src/snipercommand/scanner.ts'))};`,
  `export { CommandStore } from ${JSON.stringify(join(root, 'src/snipercommand/store.ts'))};`,
  `export { defaultConfig, sanitizeConfig } from ${JSON.stringify(join(root, 'src/paper/config.ts'))};`,
].join('\n'));
const out = join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'neutral', outfile: out, logLevel: 'silent', nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const NOW = Date.UTC(2026, 11, 25, 10, 0, 0);
const COSTS = { spreadPips: 2, slippagePips: 0, commissionPerLot: 7, otherCosts: 3.5, acknowledged: true };
const settle = async (n = 30) => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)); };

/* ------------------------------------------------------------ quote gate */
test('commandQuote: fresh pair is LIVE; seconds and time_msc timestamps are honoured', () => {
  const ms = commandQuote({ bid: 1999.9, ask: 2000.1, at: NOW }, NOW);
  assert.equal(ms.state, 'LIVE'); assert.equal(ms.price, 2000); assert.equal(ms.at, NOW);
  const sec = commandQuote({ bid: 1999.9, ask: 2000.1, time: NOW / 1000 }, NOW);
  assert.equal(sec.state, 'LIVE'); assert.equal(sec.at, NOW);
  const msc = commandQuote({ bid: 1999.9, ask: 2000.1, time_msc: NOW }, NOW);
  assert.equal(msc.state, 'LIVE'); assert.equal(msc.at, NOW);
});

test('commandQuote: stale, future, declared-stale and missing quotes are never LIVE', () => {
  const old = commandQuote({ bid: 1999.9, ask: 2000.1, at: NOW - 20_000 }, NOW);
  assert.equal(old.state, 'STALE'); assert.equal(old.price, null); assert.equal(old.bid, null);
  const future = commandQuote({ bid: 1999.9, ask: 2000.1, at: NOW + 1_000 }, NOW);
  assert.equal(future.state, 'STALE'); assert.equal(future.price, null);
  for (const declared of ['STALE', 'DELAYED', 'CLOSED']) {
    const q = commandQuote({ bid: 1999.9, ask: 2000.1, at: NOW, freshness: declared }, NOW);
    assert.equal(q.state, 'STALE', declared); assert.equal(q.price, null, declared);
  }
  assert.equal(commandQuote({ bid: 1999.9, ask: 2000.1, at: NOW, freshness: 'UNAVAILABLE' }, NOW).state, 'UNAVAILABLE');
  assert.equal(commandQuote(null, NOW).state, 'UNAVAILABLE');
  assert.equal(commandQuote({ bid: 2000.1, ask: 1999.9, at: NOW }, NOW).state, 'UNAVAILABLE', 'crossed pair is not a quote');
});

/* ------------------------------------------------------------ costs gate */
test('validateCommandCosts: every field must be explicit, including otherCosts and acknowledgement', () => {
  assert.equal(validateCommandCosts(COSTS).ok, true);
  const noOther = { ...COSTS }; delete noOther.otherCosts;
  const r = validateCommandCosts(noOther);
  assert.equal(r.ok, false); assert.match(r.errors.join(' '), /Other transaction costs/);
  const noAck = validateCommandCosts({ ...COSTS, acknowledged: false });
  assert.equal(noAck.ok, false); assert.match(noAck.errors.join(' '), /Confirm/);
  assert.equal(validateCommandCosts({ ...COSTS, spreadPips: -1 }).ok, false);
  assert.equal(validateCommandCosts(null).ok, false);
});

/* ------------------------------------------------------------ risk sizing */
test('commandRisk: rounds down to the lot step and includes fixed + price costs', () => {
  const r = commandRisk({ side: 'BUY', entry: 2000, stop: 1990, target: 2020, balance: 10_000, riskPct: 1, costs: COSTS, spec: { units: 100, pip: 0.1, conversion: 1 } });
  assert.equal(r.ok, true, r.errors.join(','));
  assert.equal(r.value.lots, 0.09);
  assert.equal(r.value.costsUsd, 5.93);
  assert.equal(r.value.riskUsd, 95.93);
  assert.equal(r.value.rewardUsd, 174.07);
  assert.equal(commandRisk({ side: 'BUY', entry: 2000, stop: 1990, target: 2020, balance: 10_000, riskPct: 6, costs: COSTS, spec: { units: 100, pip: 0.1, conversion: 1 } }).ok, false, 'risk above 5% refused');
  assert.equal(commandRisk({ side: 'BUY', entry: 2000, stop: 1990, target: 2020, balance: 10_000, riskPct: 0, costs: COSTS, spec: { units: 100, pip: 0.1, conversion: 1 } }).ok, false, 'zero risk refused');
  const tiny = commandRisk({ side: 'BUY', entry: 2000, stop: 1990, target: 2020, balance: 100, riskPct: 0.01, costs: COSTS, spec: { units: 100, pip: 0.1, conversion: 1 } });
  assert.equal(tiny.ok, false, 'below minimum lots is refused, never rounded up: ' + tiny.errors.join(','));
});

/* ------------------------------------------------------------ paper gate */
const paperInput = (over = {}) => ({ symbol: 'XAUUSD', timeframe: 'M15', side: 'BUY', entry: 2000, stop: 1990, target: 2020, lots: 0.09, entryMode: 'MARKET', expiryHours: 72, quote: { bid: 1999.9, ask: 2000.1, at: NOW }, costs: COSTS, ...over });

test('validateCommandPaper: a fully-costed fresh-quote scenario passes; WAIT/stale/unconfirmed fail', () => {
  assert.equal(validateCommandPaper(paperInput(), NOW).ok, true);
  assert.match(validateCommandPaper(paperInput({ side: 'WAIT' }), NOW).errors.join(' '), /WAIT/);
  assert.equal(validateCommandPaper(paperInput({ expiryHours: 0.5 }), NOW).ok, false, 'expiry below 1h refused');
  assert.equal(validateCommandPaper(paperInput({ quote: { bid: 1999.9, ask: 2000.1, at: NOW - 60_000 } }), NOW).ok, false, 'stale quote refused');
  assert.equal(validateCommandPaper(paperInput({ costs: { ...COSTS, acknowledged: false } }), NOW).ok, false, 'unacknowledged costs refused');
  assert.equal(validateCommandPaper(paperInput({ entry: 2010 }), NOW).ok, false, 'market entry deviating >0.2% refused');
  assert.equal(validateCommandPaper(paperInput({ entryMode: 'LEVEL', entry: 2010 }), NOW).ok, true, 'level entry may differ from current price');
});

/* ------------------------------------------------------------ API surface */
test('command API: health is analysis-only and validation writes nothing', async () => {
  const routes = [];
  const app = { use: () => {}, get: (p, h) => routes.push(['GET', p, h]), post: (p, h) => routes.push(['POST', p, h]) };
  mountSniperCommandApi(app, { now: () => NOW });
  const call = async (method, path, body) => {
    const [, , h] = routes.find(r => r[0] === method && r[1] === path);
    const res = { code: 200, headers: {}, body: null, set() { return this; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await h({ body }, res, () => {});
    return res;
  };
  const health = await call('GET', '/api/sniper/command/health');
  assert.equal(health.body.mode, 'ANALYSIS_ONLY'); assert.equal(health.body.executionEnabled, false);
  const ok = await call('POST', '/api/sniper/command/validate', { kind: 'paper', input: paperInput() });
  assert.equal(ok.code, 200); assert.equal(ok.body.ok, true); assert.equal(ok.body.executionEnabled, false);
  const bad = await call('POST', '/api/sniper/command/validate', { kind: 'paper', input: paperInput({ side: 'WAIT' }) });
  assert.equal(bad.code, 422); assert.equal(bad.body.ok, false); assert.equal(bad.body.mode, 'ANALYSIS_ONLY');
  const unknown = await call('POST', '/api/sniper/command/validate', { kind: 'order' });
  assert.equal(unknown.code, 400);
});

/* ------------------------------------------------- broker quote -> store */
const MARKET = { display: 'XAUUSD', symbol: 'XAU/USD', category: 'Metals', name: 'Gold', digits: 2 };
function storeEnv({ brokerRow, globalQuote }) {
  const deps = {
    markets: [MARKET],
    analyze: async () => ({ status: 'UNAVAILABLE', detail: 'test double' }),
    quote: () => globalQuote,
    brokerQuotes: async () => ({ quotes: brokerRow ? [brokerRow] : [] }),
    storage: null,
    now: () => NOW,
    setInterval: () => 1,
    clearInterval: () => {},
    hub: () => null,
    account: () => ({ mode: null, identity: null, connection: 'none', verifiedAt: null, source: 'test', balance: null, equity: null, currency: null }),
    request: async () => { throw new Error('no network in test'); },
    hosted: () => false,
  };
  return new M.CommandStore(deps);
}

test('store.quote: a fresh read-only broker quote reaches paper sizing when the global quote is absent', async () => {
  const store = storeEnv({ brokerRow: { requested_symbol: 'XAU/USD', symbol: 'XAUUSDm', bid: 2001, ask: 2001.4, time_msc: NOW }, globalQuote: null });
  store.start();
  await settle();
  const q = store.quote('XAUUSD');
  assert.equal(q.state, 'LIVE', JSON.stringify(q));
  assert.equal(q.bid, 2001); assert.equal(q.ask, 2001.4);
  store.dispose();
});

test('store.quote: a stale broker quote is not promoted; falls back to a fresh global quote', async () => {
  const store = storeEnv({ brokerRow: { requested_symbol: 'XAU/USD', bid: 2001, ask: 2001.4, time_msc: NOW - 120_000 }, globalQuote: { bid: 1999.9, ask: 2000.1, at: NOW, source: 'deriv' } });
  store.start();
  await settle();
  const q = store.quote('XAUUSD');
  assert.equal(q.state, 'LIVE');
  assert.equal(q.price, 2000, 'global (not stale broker) price');
  store.dispose();
});

test('store.quote: no fresh quote anywhere stays unavailable (no synthetic price)', async () => {
  const store = storeEnv({ brokerRow: { requested_symbol: 'XAU/USD', bid: 2001, ask: 2001.4, time_msc: NOW - 120_000 }, globalQuote: null });
  store.start();
  await settle();
  const q = store.quote('XAUUSD');
  assert.notEqual(q.state, 'LIVE');
  assert.equal(q.price, null);
  store.dispose();
});

/* ------------------------------------------- paper config acknowledgement */
test('paper sanitizeConfig preserves otherCosts and acknowledged', () => {
  const raw = M.defaultConfig(NOW);
  raw.paper.costs = { spreadPips: 2, slippagePips: 1, commissionPerLot: 7, otherCosts: 3.5, acknowledged: true };
  const { config } = M.sanitizeConfig(raw, () => true, NOW);
  assert.equal(config.paper.costs.otherCosts, 3.5);
  assert.equal(config.paper.costs.acknowledged, true);
  const raw2 = M.defaultConfig(NOW);
  raw2.paper.costs = { spreadPips: 2, slippagePips: 1, commissionPerLot: 7, otherCosts: 0, acknowledged: false };
  const { config: c2 } = M.sanitizeConfig(raw2, () => true, NOW);
  assert.equal(c2.paper.costs.acknowledged, false, 'an explicit false is preserved, not dropped or flipped');
});

/* ------------------------------------------------------- fail-closed wiring */
test('main.js wiring: automation mounts only the Command Centre; legacy desk/scanner cannot reappear as fallback', () => {
  const main = read('src/main.js');
  const sync = main.slice(main.indexOf('function syncSniperDesk(view){'), main.indexOf('function ensureSharedManualStore()'));
  assert.match(sync, /ensureSniperCommand\(\)/);
  assert.doesNotMatch(sync, /ensureSniperScanner|ensureSniperDesk/);
  const init = main.slice(main.indexOf('function initializeRestoredDemoSniper()'), main.indexOf('function syncSniperUiControls()'));
  assert.match(init, /getElementById\('sniperCommandRoot'\)/, 'legacy dashboard mount is suppressed when the Command Centre owns the page');
});
