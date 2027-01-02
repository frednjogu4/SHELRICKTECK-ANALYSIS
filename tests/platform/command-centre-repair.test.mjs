/*
 * Market Command Centre repair (2027-01-01 master prompt audit):
 *  - dead "Chime" quick toggle in the notification drawer is now wired to a
 *    persisted preference honored by playSignalChime on every dispatch path;
 *  - scanner "Scan now" runs one forced cycle while paused (pause preserved);
 *  - Command Centre scanner gains sort (instrument/signal/confidence/R:R)
 *    and a Reset filters control;
 *  - Market Overview gains a Session column from server/lib/markethours.js
 *    (indices honestly UNKNOWN without a broker tick).
 * Behavioural tests through the real store/scanner; fixtures only.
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
const dir = mkdtempSync(join(tmpdir(), 'command-repair-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, [
  `export { CommandStore } from ${JSON.stringify(join(root, 'src/snipercommand/store.ts'))};`,
  `export { CommandScanner } from ${JSON.stringify(join(root, 'src/snipercommand/scanner.ts'))};`,
  `export * from ${JSON.stringify(join(root, 'src/snipercommand/workspaces.ts'))};`,
].join('\n'));
const out = join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'neutral', outfile: out, logLevel: 'silent', nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
const notify = await import(pathToFileURL(join(root, 'src/notify.js')).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const NOW = Date.UTC(2027, 0, 6, 12, 0, 0); // Wednesday noon UTC
function decision(over = {}) {
  return {
    symbol: 'EURUSD', tf: 'H1', engine: 'central', direction: 'BUY', score: 62, confidence: 71,
    dataQuality: 'FULL', essentialMissing: null, models: [], structure: null,
    supporting: [], conflicting: [], limitations: [], reasons: ['Validation rules passed.'],
    entry: 1.085, entrySource: 'x', sl: 1.08, tp: 1.095, tp2: 1.1, rr: 2, minRR: 1.5,
    atr: 0.004, price: 1.0855, at: NOW, expiresAt: NOW + 3600000, fresh: true, house: {}, gates: {},
    trend: null, volume: null, ...over,
  };
}
function mkRow(display, over = {}) {
  const category = over.category ?? 'Forex';
  const d = 'decision' in over ? over.decision : decision(over.decisionOver ?? {});
  return {
    market: { display, symbol: display, category, name: display, digits: 5 },
    state: 'READY',
    quote: { state: 'LIVE', price: 1.0855, at: NOW, source: 'broker-feed' },
    decision: d,
    evidence: [],
    analysis: null,
    error: null,
    at: NOW,
    attempts: 0,
    ...over.row,
  };
}
const displays = rows => rows.map(r => r.market.display);

/* ------------------------------------------------------------------ sort */
test('sortCommandRows: instrument A-Z is the default and does not mutate input', () => {
  const input = [mkRow('GBPUSD'), mkRow('AUDUSD'), mkRow('EURUSD')];
  assert.deepEqual(displays(M.sortCommandRows(input, NOW, 'instrument')), ['AUDUSD', 'EURUSD', 'GBPUSD']);
  assert.deepEqual(displays(input), ['GBPUSD', 'AUDUSD', 'EURUSD'], 'input array untouched');
});

test('sortCommandRows: signal order BUY, SELL, WAIT, then unavailable states', () => {
  const rows = [
    mkRow('WAITONE', { decisionOver: { direction: 'WAIT', confidence: 10, rr: null } }),
    mkRow('SELLONE', { decisionOver: { direction: 'SELL', confidence: 90, rr: 3 } }),
    mkRow('BUYONE', { decisionOver: { direction: 'BUY', confidence: 50, rr: 2 } }),
    mkRow('NOROW', { decision: null }),
  ];
  assert.deepEqual(displays(M.sortCommandRows(rows, NOW, 'signal')), ['BUYONE', 'SELLONE', 'WAITONE', 'NOROW']);
});

test('sortCommandRows: confidence and R:R sort descending with missing values last', () => {
  const rows = [
    mkRow('LOWCONF', { decisionOver: { direction: 'BUY', confidence: 40, rr: 1.6 } }),
    mkRow('NOCONF', { decisionOver: { direction: 'WAIT', confidence: null, rr: null } }),
    mkRow('HIGHCONF', { decisionOver: { direction: 'BUY', confidence: 95, rr: 4.5 } }),
  ];
  assert.deepEqual(displays(M.sortCommandRows(rows, NOW, 'confidence')), ['HIGHCONF', 'LOWCONF', 'NOCONF']);
  assert.deepEqual(displays(M.sortCommandRows(rows, NOW, 'rr')), ['HIGHCONF', 'LOWCONF', 'NOCONF']);
});

/* --------------------------------------------------------------- session */
test('sessionOf: forex weekday open, daily break, weekend closed', () => {
  assert.equal(M.sessionOf('Forex', Date.UTC(2027, 0, 6, 12, 0)).label, 'OPEN'); // Wed noon
  assert.equal(M.sessionOf('Forex', Date.UTC(2027, 0, 6, 21, 30)).label, 'BREAK'); // Wed 21:30
  assert.equal(M.sessionOf('Forex', Date.UTC(2027, 0, 9, 12, 0)).label, 'CLOSED'); // Sat
});

test('sessionOf: metals/commodities map to the commodities calendar; crypto is 24/7', () => {
  assert.equal(M.sessionOf('Metals', Date.UTC(2027, 0, 6, 12, 0)).label, 'OPEN');
  assert.equal(M.sessionOf('Commodities', Date.UTC(2027, 0, 9, 12, 0)).label, 'CLOSED');
  assert.equal(M.sessionOf('Crypto', Date.UTC(2027, 0, 9, 12, 0)).label, 'OPEN');
});

test('sessionOf: indices stay UNKNOWN (not verified) and unmapped categories stay UNKNOWN', () => {
  const idx = M.sessionOf('Indices', NOW);
  assert.equal(idx.label, 'UNKNOWN');
  assert.match(idx.detail, /not verified/);
  assert.equal(M.sessionOf('SomethingElse', NOW).label, 'UNKNOWN');
});

test('marketOverviewRows carries session label and detail per instrument', () => {
  const rows = M.marketOverviewRows([mkRow('EURUSD', { category: 'Forex' }), mkRow('US30', { category: 'Indices', row: { decision: null } })], NOW);
  assert.equal(rows[0].sessionLabel, 'OPEN');
  assert.equal(rows[1].sessionLabel, 'UNKNOWN');
  assert.ok(rows[1].sessionDetail.length > 0);
});

/* ------------------------------------------------- store: sort + reset */
function fakeTimerDeps() {
  return {
    now: () => NOW,
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (t) => clearTimeout(t),
    storage: null,
  };
}
function makeScanner() {
  return new M.CommandScanner({
    ...fakeTimerDeps(),
    markets: [
      { display: 'EURUSD', symbol: 'EUR/USD', category: 'Forex', name: 'Euro', digits: 5 },
      { display: 'GBPUSD', symbol: 'GBP/USD', category: 'Forex', name: 'Pound', digits: 5 },
    ],
    analyze: async () => ({}),
    quote: () => null,
  });
}
const tick = () => new Promise(r => setImmediate(r));

test('scanner: manual refresh runs one forced cycle while paused and stays paused', async () => {
  const scanner = makeScanner();
  scanner.start();
  await tick(); await tick(); await tick();
  scanner.pause();
  assert.equal(scanner.getSnapshot().paused, true);
  const ran = scanner.refresh();
  assert.equal(ran, true, 'forced refresh is not blocked by pause');
  for (let i = 0; i < 8; i++) await tick();
  const snap = scanner.getSnapshot();
  assert.equal(snap.paused, true, 'still paused after the forced cycle');
  assert.equal(snap.scanning, false, 'cycle completed');
  assert.ok(snap.rows.length > 0, 'rows produced by the forced cycle');
  scanner.dispose();
});

test('store: setSort validates values and resetFilters clears filter/search/sort only', async () => {
  const scannerDeps = {
    ...fakeTimerDeps(),
    markets: [{ display: 'EURUSD', symbol: 'EUR/USD', category: 'Forex', name: 'Euro', digits: 5 }],
    analyze: async () => ({}),
    quote: () => null,
  };
  const store = new M.CommandStore({
    ...scannerDeps,
    hub: () => null,
    account: () => ({ mode: null, identity: null, connection: 'none', verifiedAt: null, source: 'test', balance: null, equity: null, currency: null }),
    request: async () => { throw new Error('offline in test'); },
    hosted: () => true,
  });
  store.setFilter('BUY');
  store.setSearch('eur');
  store.setSort('confidence');
  store.setSort('nonsense');
  let snap = store.getSnapshot();
  assert.equal(snap.filter, 'BUY');
  assert.equal(snap.search, 'eur');
  assert.equal(snap.sort, 'confidence', 'invalid sort value rejected');
  const selectedBefore = [...snap.scanner.selected];
  store.resetFilters();
  snap = store.getSnapshot();
  assert.equal(snap.filter, 'ALL');
  assert.equal(snap.search, '');
  assert.equal(snap.sort, 'instrument');
  assert.deepEqual([...snap.scanner.selected], selectedBefore, 'market selection preserved');
  store.dispose();
});

/* ----------------------------------------------------------------- chime */
test('chime quick preference: default on, persisted off honored, storage failure defaults on', () => {
  const saved = globalThis.localStorage;
  try {
    delete globalThis.localStorage;
    assert.equal(notify.chimeQuickEnabled(), true, 'no storage -> default on');
    globalThis.localStorage = { getItem: () => '0', setItem: () => {} };
    assert.equal(notify.chimeQuickEnabled(), false, "'0' -> off");
    assert.doesNotThrow(() => notify.playSignalChime('buy'), 'muted chime is a silent no-op');
    globalThis.localStorage = { getItem: () => '1', setItem: () => {} };
    assert.equal(notify.chimeQuickEnabled(), true, "'1' -> on");
    globalThis.localStorage = { getItem: () => { throw new Error('denied'); }, setItem: () => {} };
    assert.equal(notify.chimeQuickEnabled(), true, 'throwing storage -> default on');
  } finally {
    if (saved === undefined) delete globalThis.localStorage; else globalThis.localStorage = saved;
  }
});

/* ------------------------------------------------------- UI wiring (src) */
test('drawer chime checkbox is wired in main.js (no longer decorative)', () => {
  const main = read('src/main.js');
  assert.match(main, /\$\('#notifSoundQuickChk'\)/);
  assert.match(main, /CHIME_QUICK_KEY/);
  assert.match(main, /chimeQuickEnabled\(\)/);
  const notifySrc = read('src/notify.js');
  assert.match(notifySrc, /export function chimeQuickEnabled/);
  assert.match(notifySrc, /if \(!chimeQuickEnabled\(\)\) return;/);
});

test('scanner UI exposes sort control, reset filters, and one-off refresh while paused', () => {
  const ui = read('src/snipercommand/ui.tsx');
  assert.match(ui, /label="Sort by"/);
  assert.match(ui, /store\.resetFilters\(\)/);
  assert.match(ui, /sortCommandRows\(/);
  assert.match(ui, /disabled=\{sc\.scanning\|\|!sc\.selected\.length\}/, 'Scan now no longer disabled by pause');
  assert.match(ui, /sessionLabel/);
  assert.match(ui, /rowStatus\(r,snap\.now\)!=='UNSUPPORTED'/, 'compact overview table keeps unsupported instruments out (overview contract)');
  const scannerSrc = read('src/snipercommand/scanner.ts');
  assert.match(scannerSrc, /scan\(force=false\)/);
  assert.match(scannerSrc, /return this\.scan\(true\)/);
});
