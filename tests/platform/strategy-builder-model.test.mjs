/*
 * Strategy Builder — engine (src/strategy/*.ts). Bundled with esbuild (as Vite
 * does), so the shipped code is tested. Checks: seven independent timeframes,
 * genuine H3 from H1, score arithmetic, bullish / bearish separation, N/A on
 * missing evidence, close-confirmed BOS / CHOCH (provisional kept apart),
 * sweeps distinct from levels, OB / FVG rules, conflicts, reproducibility,
 * nothing fabricated when data is missing, and settings validation / audit.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'strategy-model-'));
const entry = join(dir, 'entry.ts');
const src = (p) => JSON.stringify(join(root, 'src/strategy', p));
writeFileSync(entry, [
  `export * from ${src('types.ts')};`,
  `export * from ${src('config.ts')};`,
  `export * from ${src('candles.ts')};`,
  `export * from ${src('structure.ts')};`,
  `export * from ${src('zones.ts')};`,
  `export * from ${src('liquidity.ts')};`,
  `export * from ${src('scoring.ts')};`,
  `export * from ${src('engine.ts')};`,
  `export * from ${src('history.ts')};`,
  `export { demoSeries, SAMPLE_SOURCE } from ${src('demo.ts')};`,
  `export { loadSeries, ledgerEntry, StrategyStore, DERIV_REQUEST, MT5_COUNT, RAW_CACHE_SEC } from ${src('store.ts')};`
].join('\n'));
const out = join(dir, 'm.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' });
const M = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const CFG = M.DEFAULT_CONFIG;
const NOW = Math.floor(Date.UTC(2026, 10, 24, 10, 7, 30) / 1000); /* a Tuesday, mid-London */

/* deterministic provider rows for one granularity, ending with the forming candle */
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function rows(g, n, { seed = 7, now = NOW, drift = 0, skip = () => false } = {}) {
  const r = rng(seed + g), out = [];
  let p = 2600;
  const times = [];
  for (let t = Math.floor(now / g) * g; times.length < n; t -= g) if (!skip(t)) times.push(t);
  times.reverse();
  for (const t of times) {
    const o = p, c = +(o * (1 + drift + (r() - 0.5) * 0.004)).toFixed(2);
    const h = +(Math.max(o, c) + r() * 3).toFixed(2), l = +(Math.min(o, c) - r() * 3).toFixed(2);
    out.push({ time: t, open: o, high: h, low: l, close: c });
    p = c;
  }
  return out;
}
const goldHours = (t) => { const d = new Date(t * 1000), dow = d.getUTCDay(), h = d.getUTCHours(); return dow === 6 || (dow === 0 && h < 23) || (dow === 5 && h >= 21) || h === 21; };
function fakeDeps(over = {}) {
  const calls = [];
  return {
    calls,
    source: () => 'deriv',
    deriv: async (g, n) => { calls.push(['deriv', g, n]); return rows(g, n, { skip: g <= 3600 ? goldHours : () => false }); },
    mt5Symbol: async () => { throw new Error('Exness MT5 bridge is not connected in this tab.'); },
    mt5: async (s, tf, n) => { calls.push(['mt5', s, tf, n]); return { candles: [] }; },
    quote: () => null, visible: () => true, storage: null, now: () => NOW * 1000,
    setInterval: () => 1, clearInterval: () => undefined,
    ...over
  };
}
const C = (t, o, h, l, c) => ({ t, o, h, l, c });

/* ------------------------------------------------------------ 1. seven timeframes, independent */

test('all seven timeframes load from their own requests and stay independent', async () => {
  const deps = fakeDeps();
  const r = await M.loadSeries(deps, CFG, NOW);
  assert.deepEqual(Object.keys(r.series).sort(), ['D1', 'H1', 'H3', 'H4', 'M1', 'M15', 'M5']);
  for (const tf of M.TFS) assert.equal(r.series[tf].tf, tf);
  const gs = deps.calls.map(c => c[1]).sort((a, b) => a - b);
  assert.deepEqual(gs, [60, 300, 900, 3600, 14400, 86400], 'one request per directly-served timeframe; H3 is not requested');
  assert.ok(!gs.includes(10800), 'no 3-hour request: Deriv does not serve it');
  for (const tf of M.TFS) for (let i = 1; i < r.series[tf].candles.length; i++) assert.ok((r.series[tf].candles[i].t - r.series[tf].candles[i - 1].t) % M.TF_SEC[tf] === 0, tf + ' candles aligned to its own period');
  /* one failing timeframe does not affect the others */
  const deps2 = fakeDeps({ deriv: async (g, n) => { if (g === 900) throw new Error('timeout'); return rows(g, n, { skip: g <= 3600 ? goldHours : () => false }); } });
  const r2 = await M.loadSeries(deps2, CFG, NOW);
  assert.equal(r2.series.M15.status, 'UNAVAILABLE');
  assert.match(r2.series.M15.reason, /timeout/);
  for (const tf of ['D1', 'H4', 'H3', 'H1', 'M5', 'M1']) assert.equal(r2.series[tf].status, 'OK', tf);
  const a = M.analyze({ series: r2.series, config: CFG, nowSec: NOW, price: null, sample: false });
  assert.equal(a.tfs.M15.dir, 'INSUFFICIENT');
  assert.equal(a.tfs.M15.bull, null);
  assert.notEqual(a.tfs.M5.bull, null, 'M5 still scored on its own data');
});

test('slow timeframes reuse rows only within the same candle and the cache window; a closed candle always re-fetches', async () => {
  const deps = fakeDeps();
  const cache = new Map();
  await M.loadSeries(deps, CFG, NOW, cache);
  assert.equal(deps.calls.length, 6);
  await M.loadSeries(deps, CFG, NOW + 60, cache);
  assert.deepEqual(deps.calls.slice(6).map(c => c[1]).sort((a, b) => a - b), [60, 300, 900], 'H1 / H4 / D1 reused inside the same candle');
  const h1Boundary = Math.ceil((NOW + 61) / 3600) * 3600;
  await M.loadSeries(deps, CFG, h1Boundary + 1, cache);
  assert.ok(deps.calls.slice(9).some(c => c[1] === 3600), 'H1 re-fetched after its candle closed');
  const before = deps.calls.length;
  await M.loadSeries(deps, CFG, h1Boundary + 1 + M.RAW_CACHE_SEC, cache);
  assert.ok(deps.calls.slice(before).some(c => c[1] === 86400), 'D1 re-fetched once the cache window passes');
  /* a failed request is never cached */
  const failing = fakeDeps({ deriv: async (g, n) => { failing.calls.push(['deriv', g, n]); if (g === 14400) throw new Error('down'); return rows(g, n); } });
  const c2 = new Map();
  await M.loadSeries(failing, CFG, NOW, c2);
  await M.loadSeries(failing, CFG, NOW + 30, c2);
  assert.equal(failing.calls.filter(c => c[1] === 14400).length, 2);
});

test('MT5 selected but unavailable → the whole analysis uses Deriv, labelled; feeds never mixed', async () => {
  const deps = fakeDeps({ source: () => 'mt5' });
  const r = await M.loadSeries(deps, CFG, NOW);
  assert.match(r.note, /Exness MT5 is selected but unavailable/);
  assert.equal(deps.calls.filter(c => c[0] === 'mt5').length, 0);
  for (const tf of M.TFS) assert.match(r.series[tf].source, /^Deriv public candles/);
  /* MT5 available: all from MT5 with the clamp, H3 from MT5 H1 */
  const deps2 = fakeDeps({ source: () => 'mt5', mt5Symbol: async () => 'XAUUSDm', mt5: async (s, tf, n) => { deps2.calls.push(['mt5', s, tf, n]); const g = { D1: 86400, H4: 14400, H1: 3600, M15: 900, M5: 300, M1: 60 }[tf]; return { candles: rows(g, n, { skip: g <= 3600 ? goldHours : () => false }) }; } });
  const r2 = await M.loadSeries(deps2, CFG, NOW);
  assert.equal(r2.note, null);
  assert.ok(deps2.calls.every(c => c[0] === 'mt5' && c[1] === 'XAUUSDm' && c[3] === M.MT5_COUNT && c[3] <= 300));
  assert.deepEqual(deps2.calls.map(c => c[2]).sort(), ['D1', 'H1', 'H4', 'M1', 'M15', 'M5']);
  for (const tf of M.TFS) assert.match(r2.series[tf].source, /Exness MT5 local bridge \(XAUUSDm\)/);
});

/* ------------------------------------------------------------ 2. H3 is genuine */

test('H3 candles are aggregated from three closed H1 candles in 3-hour UTC buckets', () => {
  const base = Math.floor(Date.UTC(2026, 10, 23, 0, 0, 0) / 1000);
  const h1 = Array.from({ length: 9 }, (_, i) => C(base + i * 3600, 100 + i, 101 + i + (i === 4 ? 5 : 0), 99 + i - (i === 7 ? 4 : 0), 100.5 + i));
  const now = base + 9 * 3600 + 60;
  const r = M.aggregateH3(h1, null, now);
  assert.equal(r.closed.length, 3);
  const [a, b, c] = r.closed;
  assert.deepEqual(a, { t: base, o: 100, h: 103, l: 99, c: 102.5 });
  assert.deepEqual(b, { t: base + 10800, o: 103, h: 110, l: 102, c: 105.5 }, 'high = max of the three, includes the spike');
  assert.deepEqual(c, { t: base + 21600, o: 106, h: 109, l: 102, c: 108.5 }, 'low = min of the three (the dip at 07:00)');
  for (const x of r.closed) assert.equal(x.t % 10800, 0, 'bucket aligned to 00/03/06… UTC');
  /* differs from any H4 or H1 substitute */
  assert.notDeepEqual(r.closed.map(x => x.t), h1.filter(x => x.t % 14400 === 0).map(x => x.t));
  /* a provider gap drops the bucket — never filled */
  const gapped = h1.filter((_, i) => i !== 4);
  const g = M.aggregateH3(gapped, null, now);
  assert.equal(g.closed.length, 2);
  assert.equal(g.derivation.incompleteDropped, 1);
  assert.ok(!g.closed.some(x => x.t === base + 10800));
  /* the bucket containing now is forming: never in the closed list */
  const f = M.aggregateH3(h1.slice(0, 8), C(base + 8 * 3600, 108, 109, 107, 108.2), base + 8 * 3600 + 120);
  assert.equal(f.closed.length, 2);
  assert.ok(f.forming && f.forming.t === base + 21600);
});

test('H3: only the market\'s recurring daily break may shorten a bucket; weekends drop it', () => {
  const r = rows(3600, 600, { skip: goldHours, now: NOW });
  const h1 = M.validateRows(r, 'H1').candles;
  const { closed, forming } = M.splitClosed(h1, 'H1', NOW);
  assert.deepEqual(M.recurringClosureHours(closed), [21]);
  const h3 = M.aggregateH3(closed, forming, NOW);
  assert.ok(h3.derivation.sessionShortened > 0, '21:00 break buckets kept, counted as shortened');
  assert.ok(h3.derivation.incompleteDropped > 0, 'weekend-edge buckets dropped');
  for (const x of h3.closed) {
    const members = closed.filter(c => c.t >= x.t && c.t < x.t + 10800);
    assert.ok(members.length >= 2);
    assert.equal(x.o, members[0].o); assert.equal(x.c, members[members.length - 1].c);
    assert.equal(x.h, Math.max(...members.map(m => m.h))); assert.equal(x.l, Math.min(...members.map(m => m.l)));
  }
  const series = M.finishSeries('H3', h3.closed, h3.forming, h3.derivation, 0, null, { source: 'x', fetchedAt: 0, nowSec: NOW, minBars: 60, freshnessPeriods: 3 });
  assert.equal(series.derived.from, 'H1');
});

/* ------------------------------------------------------------ 3–5. scores, separation, N/A */

const comp = (id, evaluated, bull, bear) => ({ id, weight: CFG.componentWeights[id], evaluated, bull, bear, state: 'X', value: '', explanation: '', inputs: {} });

test('timeframe score = weighted evidence over evaluated components; classes by threshold', () => {
  const comps = [comp('trend', true, 1, 0), comp('structure', true, 0.5, 0.5), comp('breaks', true, 0.8, 0), comp('liquidity', true, 0, 0), comp('zones', true, 0, 0.5), comp('momentum', true, 1, 0), comp('candle', true, 0, 1)];
  const a = M.aggregate(comps, CFG);
  /* bull = (20*1 + 20*.5 + 15*.8 + 10*1)/100 = 52 ; bear = (20*.5 + 10*.5 + 10*1)/100 = 25 */
  assert.equal(a.bull, 52); assert.equal(a.bear, 25); assert.equal(a.neutral, 23);
  assert.equal(a.coverage, 100); assert.equal(a.unavailable, 0);
  assert.equal(a.dir, 'BULLISH'); assert.equal(a.strength, 52);
  assert.equal(M.classifyStrength(85), 'VERY STRONG'); assert.equal(M.classifyStrength(84), 'STRONG');
  assert.equal(M.classifyStrength(70), 'STRONG'); assert.equal(M.classifyStrength(69), 'MODERATE');
  assert.equal(M.classifyStrength(55), 'MODERATE'); assert.equal(M.classifyStrength(54), 'WEAK');
  assert.equal(M.classifyStrength(40), 'WEAK'); assert.equal(M.classifyStrength(39), 'VERY WEAK');
  assert.equal(M.classifyStrength(null), null);
});

test('bullish and bearish evidence are separate; heavy evidence on both sides is CONFLICTING', () => {
  const both = [comp('trend', true, 1, 0), comp('structure', true, 0, 1), comp('breaks', true, 1, 0), comp('liquidity', true, 0, 1), comp('zones', true, 0.5, 0.5), comp('momentum', true, 0, 1), comp('candle', true, 1, 0)];
  const a = M.aggregate(both, CFG);
  /* bull = 20 + 15 + 5 + 10 = 50 ; bear = 20 + 15 + 5 + 10 = 50 */
  assert.equal(a.bull, 50); assert.equal(a.bear, 50); assert.equal(a.bull + a.bear + a.neutral, 100);
  assert.equal(a.dir, 'CONFLICTING', 'not averaged into a direction');
  assert.equal(M.directionOf(30, 20, 15), 'NEUTRAL');
  assert.equal(M.directionOf(45, 30, 15), 'BULLISH');
  assert.equal(M.directionOf(10, 60, 15), 'BEARISH');
  /* every live component keeps bull + bear ≤ 1 */
  const series = M.demoSeries(NOW, CFG);
  const an = M.analyze({ series, config: CFG, nowSec: NOW, price: null, sample: true });
  for (const tf of M.TFS) for (const c of an.tfs[tf].components) assert.ok(c.bull >= 0 && c.bear >= 0 && c.bull + c.bear <= 1 + 1e-9, tf + ' ' + c.id);
});

test('unavailable components are excluded (not neutral); below minimum coverage → N/A', () => {
  const comps = [comp('trend', true, 1, 0), comp('structure', true, 1, 0), comp('breaks', true, 1, 0), comp('liquidity', true, 0, 0), comp('zones', true, 0, 0), comp('momentum', false, 0, 0), comp('candle', false, 0, 0)];
  const a = M.aggregate(comps, CFG);
  assert.equal(a.coverage, 80); assert.equal(a.unavailable, 2);
  assert.equal(a.bull, Math.round(55 / 80 * 100), 'share of the evaluated 80, not of 100');
  const thin = [comp('trend', true, 1, 0), comp('structure', true, 1, 0), comp('breaks', false, 0, 0), comp('liquidity', false, 0, 0), comp('zones', false, 0, 0), comp('momentum', true, 1, 0), comp('candle', false, 0, 0)];
  const b = M.aggregate(thin, CFG);
  assert.equal(b.coverage, 50);
  assert.equal(b.bull, null); assert.equal(b.bear, null); assert.equal(b.dir, 'INSUFFICIENT'); assert.equal(b.strength, null);
  /* a short series: every component unavailable, N/A everywhere */
  const s = M.buildSeries('H4', rows(14400, 20), { source: 'x', fetchedAt: 0, nowSec: NOW, minBars: 60, freshnessPeriods: 3 });
  assert.equal(s.status, 'INSUFFICIENT');
  const t = M.analyzeTimeframe(s, CFG, NOW);
  assert.ok(t.components.every(c => !c.evaluated && c.state === 'UNAVAILABLE' && c.bull === 0 && c.bear === 0));
  assert.equal(t.bull, null); assert.equal(t.strengthClass, null); assert.equal(t.confirmation, 'N/A'); assert.equal(t.coverage, 0);
});

test('stale data never confirms', () => {
  const later = NOW + 4 * 86400;
  const s = M.buildSeries('H1', rows(3600, 300), { source: 'x', fetchedAt: 0, nowSec: later, minBars: 60, freshnessPeriods: 3 });
  assert.equal(s.status, 'STALE');
  const t = M.analyzeTimeframe(s, CFG, later);
  assert.notEqual(t.confirmation, 'CONFIRMED');
  assert.ok(t.confirmation === 'STALE' || t.confirmation === 'N/A');
});

/* ------------------------------------------------------------ 6–7. BOS / CHOCH, sweeps vs levels */

const T = (i) => 1_800_000_000 + i * 60;
const FIX = [
  [100, 100, 98, 99], [100, 101, 99, 100], [101, 102, 100, 101], [102, 103, 101, 102], [103, 104, 102, 103],
  [103, 110, 104, 108], [108, 107, 103, 104], [104, 106, 102, 103], [103, 105, 101, 102], [102, 111, 101, 109],
  [109, 109, 104, 106], [106, 113, 106, 112], [112, 112, 105, 106], [106, 107, 100.5, 101.5], [101.5, 103, 99, 99.5]
].map(([o, h, l, c], i) => C(T(i), o, Math.max(o, h, c), Math.min(o, l, c), c));
const ATR1 = FIX.map(() => 1);
const opts = (p = {}) => ({ closeConfirm: true, bosMinAtr: 0.05, chochMinAtr: 0.05, scope: 'external', forming: null, ...p });

test('BOS / CHOCH confirmed only by a candle close; a wick beyond is a sweep, not a break', () => {
  const sw = M.findSwings(FIX, 2);
  assert.ok(sw.some(s => s.kind === 'HIGH' && s.price === 110 && s.i === 5 && s.confirmedAt === T(7)), 'swing known only k bars later');
  const r = M.detectBreaks('M1', FIX, sw, ATR1, 2, opts());
  const conf = r.events.filter(e => e.status === 'CONFIRMED');
  assert.equal(conf.length, 2);
  assert.deepEqual([conf[0].type, conf[0].dir, conf[0].t, conf[0].level, conf[0].initial], ['BOS', 'BULLISH', T(11), 110, true], 'first break: the bar that CLOSED above 110');
  assert.deepEqual([conf[1].type, conf[1].dir, conf[1].t, conf[1].level], ['CHOCH', 'BEARISH', T(14), 101], 'break against the bullish structure = CHOCH');
  assert.ok(!conf.some(e => e.t === T(9)), 'bar 9 wicked to 111 but closed 109: no BOS');
  const buy = r.sweeps.find(s => s.side === 'BUY_SIDE');
  assert.deepEqual([buy.t, buy.level, buy.extreme, buy.close], [T(9), 110, 111, 109]);
  const sell = r.sweeps.find(s => s.side === 'SELL_SIDE');
  assert.deepEqual([sell.t, sell.level], [T(13), 101]);
  /* close rule off: the wick confirms */
  const w = M.detectBreaks('M1', FIX, sw, ATR1, 2, opts({ closeConfirm: false }));
  assert.equal(w.events.find(e => e.status === 'CONFIRMED').t, T(9));
  /* ATR minimum: a 2-ATR requirement rejects the 2-point close */
  const strict = M.detectBreaks('M1', FIX, sw, ATR1, 2, opts({ bosMinAtr: 2.5 }));
  assert.ok(!strict.events.some(e => e.t === T(11)));
});

test('a forming candle can only make a PROVISIONAL break, kept apart from confirmed ones', () => {
  const sw = M.findSwings(FIX, 2);
  const forming = C(T(15), 99.5, 114.5, 99.4, 114.2);
  const r = M.detectBreaks('M1', FIX, sw, ATR1, 2, opts({ forming }));
  const prov = r.events.filter(e => e.status === 'PROVISIONAL');
  assert.equal(prov.length, 1);
  assert.equal(prov[0].t, T(15)); assert.equal(prov[0].level, 113);
  assert.equal(r.events.filter(e => e.status === 'CONFIRMED').length, 2, 'confirmed list unchanged');
  /* scoring ignores provisional */
  const sc = M.scoreBreaks(r.events, sw, (t) => (T(14) - t) / 60, CFG);
  assert.equal(sc.inputs.type, 'CHOCH');
  assert.equal(sc.inputs.at, T(14));
});

test('liquidity levels are prices with a status; sweeps are separate recorded events', () => {
  const series = M.demoSeries(NOW, CFG);
  const a = M.analyze({ series, config: CFG, nowSec: NOW, price: null, sample: true });
  const h1 = a.tfs.H1;
  assert.ok(h1.liquidity.length > 0 && h1.sweeps.length > 0);
  for (const l of h1.liquidity) { assert.ok(['UNTAKEN', 'SWEPT', 'TAKEN'].includes(l.status)); assert.ok(!('extreme' in l)); assert.ok(['BUY_SIDE', 'SELL_SIDE'].includes(l.side)); }
  for (const s of h1.sweeps) { assert.ok('extreme' in s && 'close' in s); assert.ok(s.side === 'BUY_SIDE' ? s.extreme > s.level && s.close <= s.level : s.extreme < s.level && s.close >= s.level, 'wick beyond, close back inside'); }
  const kinds = new Set(a.liquidity.map(l => l.kind));
  for (const k of ['PDH', 'PDL', 'PWH', 'PWL']) assert.ok(kinds.has(k), k);
  /* status semantics */
  const after = [C(1, 10, 12.5, 9, 11.5)];
  assert.equal(M.levelStatus(12, 'BUY_SIDE', after).status, 'SWEPT');
  assert.equal(M.levelStatus(11, 'BUY_SIDE', after).status, 'TAKEN');
  assert.equal(M.levelStatus(13, 'BUY_SIDE', after).status, 'UNTAKEN');
});

/* ------------------------------------------------------------ 8. OB / FVG */

test('FVG: non-overlapping candles 1 and 3, displacement middle candle, minimum ATR size, fill %', () => {
  const base = [C(T(0), 100, 101, 99, 100.5), C(T(1), 100.5, 105, 100.4, 104.8), C(T(2), 104.8, 106, 103, 105.5)];
  const f = M.detectFvgs('M1', base, [1, 1, 1], 0.1, 5);
  assert.equal(f.length, 1);
  assert.deepEqual([f[0].dir, f[0].bottom, f[0].top, f[0].status, f[0].filledPct], ['BULLISH', 101, 103, 'UNFILLED', 0]);
  /* overlap → none */
  assert.equal(M.detectFvgs('M1', [base[0], base[1], C(T(2), 104.8, 106, 100.9, 105.5)], [1, 1, 1], 0.1, 5).length, 0);
  /* weak middle candle (small body) → none */
  assert.equal(M.detectFvgs('M1', [base[0], C(T(1), 102, 105, 100.4, 102.5), base[2]], [1, 1, 1], 0.1, 5).length, 0);
  /* too small for the ATR rule → none */
  assert.equal(M.detectFvgs('M1', base, [10, 10, 10], 0.25, 5).length, 0);
  /* later retrace → partial fill % */
  const p = M.detectFvgs('M1', [...base, C(T(3), 105.5, 105.6, 102, 104)], [1, 1, 1, 1], 0.1, 5);
  assert.deepEqual([p[0].status, p[0].filledPct], ['PARTIAL', 50]);
  const full = M.detectFvgs('M1', [...base, C(T(3), 105.5, 105.6, 100.5, 104)], [1, 1, 1, 1], 0.1, 5);
  assert.deepEqual([full[0].status, full[0].relevance], ['FILLED', 'SPENT']);
});

test('order blocks only from confirmed external breaks with displacement', () => {
  const sw = M.findSwings(FIX, 2);
  const r = M.detectBreaks('M1', FIX, sw, ATR1, 2, opts());
  const obs = M.detectOrderBlocks('M1', FIX, r.events, sw, ATR1, 1.5);
  const bull = obs.find(o => o.dir === 'BULLISH');
  assert.ok(bull, 'bullish OB from the BOS at bar 11');
  assert.equal(bull.breakT, T(11));
  const ob = FIX.find(c => c.t === bull.t);
  assert.ok(ob.c < ob.o, 'last bearish candle before the leg');
  assert.ok(bull.t > T(5) && bull.t < T(11));
  /* provisional / internal events never create one; too little displacement → none */
  const prov = r.events.map(e => ({ ...e, status: 'PROVISIONAL' }));
  assert.equal(M.detectOrderBlocks('M1', FIX, prov, sw, ATR1, 1.5).length, 0);
  assert.equal(M.detectOrderBlocks('M1', FIX, r.events.map(e => ({ ...e, scope: 'internal' })), sw, ATR1, 1.5).length, 0);
  assert.equal(M.detectOrderBlocks('M1', FIX, r.events, sw, ATR1, 50).length, 0);
  for (const o of obs) assert.ok(['ACTIVE', 'RETESTED_HELD', 'MITIGATED', 'INVALIDATED'].includes(o.status));
});

/* ------------------------------------------------------------ 9. conflicts */

function fakeTf(tf, dir, bull, bear, extra = {}) {
  return { tf, dir, bull, bear, neutral: bull === null ? null : 100 - bull - bear, coverage: bull === null ? 0 : 100, strength: bull === null ? null : Math.max(bull, bear), status: bull === null ? 'UNAVAILABLE' : 'OK', trend: 'RANGE', events: [], sweeps: [], orderBlocks: [], fvgs: [], levels: [], liquidity: [], components: [], range: { state: 'TRENDING' }, confirmation: 'DEVELOPING', ...extra };
}
test('higher-timeframe conflict → CONFLICTING, never forced into a direction', () => {
  const tfs = { D1: fakeTf('D1', 'BULLISH', 75, 10), H4: fakeTf('H4', 'BEARISH', 10, 70), H3: fakeTf('H3', 'BEARISH', 20, 60), H1: fakeTf('H1', 'BULLISH', 60, 20), M15: fakeTf('M15', 'BULLISH', 60, 20), M5: fakeTf('M5', 'BULLISH', 60, 20), M1: fakeTf('M1', 'BULLISH', 60, 20) };
  const o = M.overallOf(tfs, CFG);
  assert.equal(o.classification, 'CONFLICTING');
  assert.match(o.htfConflict, /D1 is bullish .* H4 is bearish/);
  const out = M.outputOf(tfs, o, CFG, [], null);
  assert.equal(out.classification, 'CONFLICTING TIMEFRAMES');
  /* HTF bullish, LTF bearish → pullback, not a reversal or a sell */
  const pb = { D1: fakeTf('D1', 'BULLISH', 75, 10), H4: fakeTf('H4', 'BULLISH', 70, 10), H3: fakeTf('H3', 'BULLISH', 60, 20), H1: fakeTf('H1', 'BULLISH', 55, 25), M15: fakeTf('M15', 'BEARISH', 15, 70), M5: fakeTf('M5', 'BEARISH', 10, 75), M1: fakeTf('M1', 'BEARISH', 10, 80) };
  const o2 = M.overallOf(pb, CFG);
  assert.ok(o2.classification === 'BULLISH' || o2.classification === 'STRONG BULLISH');
  assert.equal(M.outputOf(pb, o2, CFG, [], null).classification, 'PULLBACK WITHIN BULLISH STRUCTURE');
  /* M1 alone cannot flip the bias: weight 5 */
  const m1 = { ...pb, M15: fakeTf('M15', 'BULLISH', 60, 20), M5: fakeTf('M5', 'BULLISH', 60, 20), M1: fakeTf('M1', 'BEARISH', 0, 100) };
  const o3 = M.overallOf(m1, CFG);
  assert.ok(o3.classification.includes('BULLISH'));
  assert.equal(M.outputOf(m1, o3, CFG, [], null).classification, 'BULLISH ALIGNMENT');
  /* no D1 and no H4 → insufficient */
  const none = { ...pb, D1: fakeTf('D1', 'INSUFFICIENT', null, null), H4: fakeTf('H4', 'INSUFFICIENT', null, null) };
  assert.equal(M.overallOf(none, CFG).classification, 'INSUFFICIENT DATA');
});

test('overall score is timeframe-weighted and coverage-aware, not a plain average', () => {
  const tfs = { D1: fakeTf('D1', 'BULLISH', 80, 10), H4: fakeTf('H4', 'BULLISH', 60, 20), H3: fakeTf('H3', 'INSUFFICIENT', null, null), H1: fakeTf('H1', 'BEARISH', 20, 60), M15: fakeTf('M15', 'INSUFFICIENT', null, null), M5: fakeTf('M5', 'INSUFFICIENT', null, null), M1: fakeTf('M1', 'INSUFFICIENT', null, null) };
  const o = M.overallOf(tfs, CFG);
  /* weights D1 25, H4 20, H1 15 over 60 */
  assert.equal(o.bull, Math.round((25 * 80 + 20 * 60 + 15 * 20) / 60));
  assert.equal(o.bear, Math.round((25 * 10 + 20 * 20 + 15 * 60) / 60));
  assert.equal(o.coverage, 60);
  assert.equal(o.counts.insufficient, 4);
});

/* ------------------------------------------------------------ 11. reproducibility, settings */

test('analysis is reproducible: same inputs → same hash; ledger fingerprints the candles', async () => {
  const deps = fakeDeps();
  const r = await M.loadSeries(deps, CFG, NOW);
  const a1 = M.analyze({ series: r.series, config: CFG, nowSec: NOW, price: null, sample: false });
  const copy = JSON.parse(JSON.stringify(r.series));
  const a2 = M.analyze({ series: copy, config: JSON.parse(JSON.stringify(CFG)), nowSec: NOW, price: null, sample: false });
  assert.equal(a1.hash, a2.hash);
  assert.deepEqual(a1.overall, a2.overall);
  const e = M.ledgerEntry(a1, r.series, r.feed);
  for (const tf of M.TFS) { assert.equal(e.tfs[tf].candles, M.hashCandles(r.series[tf].candles)); assert.equal(e.tfs[tf].hash, a1.tfs[tf].hash); }
  assert.equal(e.configVersion, M.configVersion(CFG));
  /* a different setting changes the version and the result hash */
  const cfg2 = { ...CFG, swingStrength: 4 };
  assert.notEqual(M.configVersion(cfg2), M.configVersion(CFG));
  assert.notEqual(M.analyze({ series: r.series, config: cfg2, nowSec: NOW, price: null, sample: false }).hash, a1.hash);
  /* every component explains itself and records its inputs */
  for (const tf of M.TFS) for (const c of a1.tfs[tf].components) { assert.ok(c.explanation.length > 10, tf + c.id); assert.equal(typeof c.inputs, 'object'); }
});

test('settings: weight tables must total 100; invalid values rejected; diff is auditable', () => {
  assert.deepEqual(M.validateConfig(CFG), []);
  const bad = { ...CFG, componentWeights: { ...CFG.componentWeights, trend: 25 } };
  assert.ok(M.validateConfig(bad).some(e => /total 105%/.test(e)));
  const badTf = { ...CFG, tfWeights: { ...CFG.tfWeights, M1: 0 } };
  assert.ok(M.validateConfig(badTf).some(e => /Timeframe weights total 95%/.test(e)));
  assert.ok(M.validateConfig({ ...CFG, emaFast: 60 }).length > 0);
  assert.ok(M.validateConfig({ ...CFG, minCoverage: 10 }).length > 0);
  const diff = M.configDiff(CFG, { ...CFG, swingStrength: 5, tfWeights: { ...CFG.tfWeights, D1: 30, M1: 0 } });
  assert.ok(diff.some(d => /Swing sensitivity/.test(d) && /3 → 5/.test(d)));
  assert.ok(diff.some(d => /Weight D1: 25% → 30%/.test(d)));
  assert.ok(diff.some(d => /D1/.test(d)));
  const s = M.sanitizeConfig({ swingStrength: 999 });
  assert.equal(s.config.swingStrength, CFG.swingStrength);
  assert.ok(s.errors.length > 0);
  /* defaults match the brief */
  assert.deepEqual({ ...CFG.componentWeights }, { trend: 20, structure: 20, breaks: 15, liquidity: 15, zones: 10, momentum: 10, candle: 10 });
  assert.deepEqual({ ...CFG.tfWeights }, { D1: 25, H4: 20, H3: 15, H1: 15, M15: 10, M5: 10, M1: 5 });
});

/* ------------------------------------------------------------ 12. nothing fabricated */

test('no data → every timeframe UNAVAILABLE, INSUFFICIENT DATA, no candles invented', async () => {
  const deps = fakeDeps({ deriv: async () => { throw new Error('Deriv candle service unreachable'); } });
  const r = await M.loadSeries(deps, CFG, NOW);
  for (const tf of M.TFS) { assert.equal(r.series[tf].status, 'UNAVAILABLE'); assert.equal(r.series[tf].candles.length, 0); assert.equal(r.series[tf].sample, false); }
  const a = M.analyze({ series: r.series, config: CFG, nowSec: NOW, price: null, sample: false });
  assert.equal(a.overall.classification, 'INSUFFICIENT DATA');
  assert.equal(a.output.classification, 'INSUFFICIENT DATA');
  assert.equal(a.overall.bull, null);
  assert.equal(a.price, null);
  for (const tf of M.TFS) { assert.equal(a.tfs[tf].swings.length, 0); assert.equal(a.tfs[tf].events.length, 0); assert.equal(a.tfs[tf].confirmation, 'N/A'); }
  assert.equal(a.liquidity.length, 0);
  /* invalid provider rows are dropped, never repaired */
  const v = M.validateRows([{ time: 120, open: 1, high: 0.5, low: 0.9, close: 1 }, { time: 61, open: 1, high: 2, low: 0.5, close: 1 }, { time: 180, open: 1, high: 2, low: 0.5, close: 1.5 }], 'M1');
  assert.equal(v.candles.length, 1); assert.equal(v.rejected, 2);
});

test('SAMPLE series are labelled at the source and never written to the live ledger', async () => {
  const s = M.demoSeries(NOW, CFG);
  for (const tf of M.TFS) { assert.equal(s[tf].sample, true); assert.match(s[tf].source, /SAMPLE DATA/); }
  const store = new Map();
  const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
  const st = new M.StrategyStore(fakeDeps({ storage }));
  st.setSample(true);
  await new Promise(r => setTimeout(r, 0));
  await st.refresh();
  const snap = st.getSnapshot();
  assert.equal(snap.analysis.sample, true);
  assert.equal(snap.ledger.length, 0);
  assert.equal(store.get(M.STORAGE_KEYS.ledger), undefined);
  assert.equal(snap.quote, null, 'no live price shown with sample data');
});

/* ------------------------------------------------------------ 13. safety: no route to orders */

test('the strategy module has no route to orders, bridge trade commands or execution', () => {
  const files = [];
  const walk = (d) => { for (const f of readdirSync(join(root, d), { withFileTypes: true })) { if (f.isDirectory()) walk(join(d, f.name)); else if (/\.tsx?$/.test(f.name)) files.push(join(d, f.name)); } };
  walk('src/strategy');
  assert.ok(files.length >= 14);
  for (const f of files) {
    const s = readFileSync(join(root, f), 'utf8');
    for (const m of s.matchAll(/^\s*(?:import|export)\b[^;\n]*?\bfrom\s+['"]([^'"]+)['"]/gm)) {
      const spec = m[1];
      if (/^react(-dom)?(\/client)?$/.test(spec)) continue;
      assert.ok(spec.startsWith('.'), f + ' imports package ' + spec);
      const target = join(f, '..', spec).replace(/\\/g, '/');
      assert.ok(target.startsWith('src/strategy/') || target === 'src/command/indicators.ts', f + ' imports ' + target + ' — only the strategy module and the shared indicator maths are allowed');
    }
    assert.doesNotMatch(s, /bridge\.js|trading\.js|placeOrder|order_send|orderSend|sendOrder|tradeRequest|bridgeOrder|\bexecute\(/i, f);
  }
});
