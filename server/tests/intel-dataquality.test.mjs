/*
 * Candle data quality (server/lib/intel/dataquality.js) and how the engine uses it.
 * Every candle here is seeded synthetic data, never a market price.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { assessCandles, crossTimeframeCheck, expectedClosed, DQ_RULES } from '../lib/intel/dataquality.js';
import { analyzeInstrument, readTimeframe, TF_SEC } from '../lib/intel/engine.js';
import { scannerConfigFromEnv, createIntelService } from '../lib/intel/service.js';
import { createMemoryIntelStore } from '../lib/intel/store.js';
import { NOW, frames } from './helpers/intel-fixtures.mjs';

/* Wednesday 2026-12-23 12:00 UTC: forex open, no holiday. */
const nowSec = NOW / 1000;

function walk(n, sec, { seed = 11, endSec = Math.floor(nowSec / sec) * sec, price = 100, skip = () => false } = {}) {
  let s = seed, x = price;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const out = [];
  for (let t = endSec - n * sec; t < endSec; t += sec) {
    const o = x; x = Math.max(1, x * (1 + (rnd() - 0.5) * 0.004));
    const c = { time: t, open: round5(o), high: round5(Math.max(o, x) * (1 + rnd() * 0.001)), low: round5(Math.min(o, x) * (1 - rnd() * 0.001)), close: round5(x), volume: null };
    if (!skip(t)) out.push(c);
  }
  return out;
}
const round5 = (v) => Math.round(v * 1e5) / 1e5;
const assess = (c, o = {}) => assessCandles(c, { timeframeSec: 3600, nowMs: NOW, category: 'crypto', ...o });
const ids = (q) => q.checks.map((c) => `${c.id}:${c.outcome}`);

test('clean 24/7 history is GOOD, the forming candle is excluded and the input is never modified', () => {
  const c = walk(300, 3600);
  const forming = { time: Math.floor(nowSec / 3600) * 3600, open: 100, high: 100.2, low: 99.9, close: 100.1, volume: null };
  const input = [...c, forming].map((x) => Object.freeze({ ...x }));
  const before = JSON.stringify(input);
  const q = assess(input);
  assert.equal(q.status, 'GOOD', JSON.stringify(q.issues));
  assert.equal(q.usable, true);
  assert.equal(q.score, 1);
  assert.equal(q.closed.length, 300);
  assert.ok(!q.closed.includes(input[input.length - 1]), 'the forming candle is never analysed');
  assert.deepEqual(ids(q), ['FORMING_CANDLE_EXCLUDED:info']);
  assert.equal(JSON.stringify(input), before);
  assert.equal(q.rulesVersion, DQ_RULES.version);
});

test('structural faults make a timeframe UNUSABLE with a precise reason', () => {
  const base = walk(120, 3600);
  const cases = {
    MISSING_OR_NON_FINITE_FIELDS: base.map((c, i) => (i === 50 ? { ...c, close: NaN } : c)),
    NON_POSITIVE_PRICE: base.map((c, i) => (i === 50 ? { ...c, low: 0 } : c)),
    OHLC_INCONSISTENT: base.map((c, i) => (i === 50 ? { ...c, high: c.low - 0.01 } : c)),
    DUPLICATE_TIMES: [...base.slice(0, 60), base[59], ...base.slice(60)],
    CONFLICTING_DUPLICATE_TIMES: [...base.slice(0, 60), { ...base[59], close: base[59].close + 0.01, high: base[59].high + 0.02 }, ...base.slice(60)],
    OUT_OF_ORDER: [...base.slice(0, 50), base[51], base[50], ...base.slice(52)],
    FUTURE_CANDLE: [...base, { ...base[0], time: Math.floor(nowSec / 3600) * 3600 + 7200 }],
    NO_CANDLES: []
  };
  for (const [reason, candles] of Object.entries(cases)) {
    const q = assess(candles);
    assert.equal(q.status, 'UNUSABLE', reason);
    assert.equal(q.usable, false, reason);
    assert.equal(q.score, 0, reason);
    assert.ok(q.issues.includes(reason), `${reason}: got ${q.issues}`);
    assert.deepEqual(q.closed, [], reason + ': nothing is handed on for analysis');
  }
});

test('invalid volume and more than one forming candle are explicit and never analysed', () => {
  const base = walk(120, 3600);
  assert.equal(assess(base.map((c, i) => i === 60 ? { ...c, volume: -1 } : c)).reason, 'INVALID_VOLUME');
  assert.equal(assess(base.map((c, i) => i === 60 ? { ...c, volume: NaN } : c)).reason, 'INVALID_VOLUME');
  assert.equal(assess(base.map(c => ({ ...c, volume: 0 }))).usable, true); assert.equal(assess(base.map(c => ({ ...c, volume: 0 }))).reason, null);
  const multiple = assess([...base, { ...base.at(-1), time: nowSec }, { ...base.at(-1), time: nowSec + 1 }]);
  assert.equal(multiple.reason, 'MULTIPLE_FORMING_CANDLES'); assert.equal(multiple.closed.length, 0); assert.equal(multiple.stale, true);
});

test('the wrong candle size and shifted buckets are refused', () => {
  const m30 = walk(200, 1800);
  assert.equal(assess(m30).reason, 'CANDLE_SIZE_MISMATCH', '30-minute candles delivered as 1H');
  const shifted = walk(200, 3600).map((c) => ({ ...c, time: c.time + 600 }));
  assert.equal(assess(shifted).reason, 'OFF_GRID_TIMES');
  const fewOff = walk(200, 3600).map((c, i) => (i === 100 ? { ...c, time: c.time + 60 } : c));
  const q = assess(fewOff);
  assert.equal(q.status, 'DEGRADED', JSON.stringify(q.issues));
  assert.ok(q.issues.includes('OFF_GRID_TIMES'));
  /* Providers whose daily candles open at an exchange session (alignment 'none') may shift with daylight saving. */
  const daily = walk(260, 86400, { endSec: Math.floor(nowSec / 86400) * 86400 }).map((c, i) => ({ ...c, time: c.time + 14.5 * 3600 + (i % 90 < 45 ? 0 : -3600) }));
  const qd = assessCandles(daily, { timeframeSec: 86400, nowMs: NOW, category: 'indices', alignment: 'none' });
  assert.notEqual(qd.reason, 'CANDLE_SIZE_MISMATCH');
  assert.ok(!qd.issues.includes('OFF_GRID_TIMES'));
});

test('gaps are judged against the session calendar, not guessed', () => {
  const weekend = (t) => expectedClosed('forex', t) === true;
  assert.equal(expectedClosed('forex', Date.UTC(2026, 11, 19, 12) / 1000), true, 'Saturday');
  assert.equal(expectedClosed('forex', Date.UTC(2026, 11, 23, 12) / 1000), false, 'Wednesday noon');
  assert.equal(expectedClosed('forex', Date.UTC(2026, 11, 25, 12) / 1000), true, 'Christmas Day');
  assert.equal(expectedClosed('crypto', Date.UTC(2026, 11, 19, 12) / 1000), false, 'crypto trades 24/7');
  assert.equal(expectedClosed('indices', Date.UTC(2026, 11, 23, 12) / 1000), null, 'no intraday index calendar is configured');

  const fx = walk(480, 3600, { skip: weekend });
  assert.ok(fx.length >= 300, 'enough history once the weekends are left out');
  const q = assessCandles(fx, { timeframeSec: 3600, nowMs: NOW, category: 'forex' });
  assert.equal(q.status, 'GOOD', JSON.stringify(q.issues));
  assert.ok(q.counts.sessionGapBars >= 48, 'the weekend is a session gap');
  assert.equal(q.counts.unexpectedMissingBars, 0);

  const crypto = assessCandles(fx, { timeframeSec: 3600, nowMs: NOW, category: 'crypto' });
  assert.ok(crypto.issues.includes('MISSING_CANDLES'), 'the same hole in a 24/7 market is missing data');
  assert.ok(crypto.score < q.score);

  const idx = assessCandles(fx, { timeframeSec: 3600, nowMs: NOW, category: 'indices' });
  assert.ok(idx.checks.some((c) => c.id === 'UNCLASSIFIED_GAPS' && c.outcome === 'info'));
  assert.ok(!idx.issues.includes('MISSING_CANDLES'));

  const holey = walk(300, 3600, { skip: (t) => (t / 3600) % 3 === 0 });
  assert.equal(assess(holey).reason, 'MISSING_CANDLES', 'a third of the candles missing is unusable');
});

test('a frozen feed is stale; an old frozen stretch only degrades', () => {
  const c = walk(300, 3600);
  const lastPrice = c[289].close;
  const frozenTail = c.map((x, i) => (i >= 290 ? { ...x, open: lastPrice, high: lastPrice, low: lastPrice, close: lastPrice } : x));
  const q = assess(frozenTail);
  assert.ok(q.issues.includes('FEED_FROZEN'));
  assert.equal(q.stale, true);
  const closedMarket = assessCandles(frozenTail, { timeframeSec: 3600, nowMs: NOW, category: 'crypto', marketOpen: false });
  assert.equal(closedMarket.stale, false, 'a closed market is not a frozen feed');

  const p = c[100].close;
  const frozenMiddle = c.map((x, i) => (i >= 100 && i < 112 ? { ...x, open: p, high: p, low: p, close: p } : x));
  const m = assess(frozenMiddle);
  assert.ok(m.issues.includes('FROZEN_RUNS'));
  assert.equal(m.stale, false);
  assert.equal(m.status, 'DEGRADED');
});

test('a one-candle spike that reverses is flagged and left exactly as received', () => {
  const c = walk(300, 3600);
  const spiked = c.map((x, i) => (i === 200 ? { ...x, high: x.close * 1.08, close: x.close * 1.08 } : i === 201 ? { ...x, open: x.open * 1.08, high: Math.max(x.high, x.open * 1.08) } : x));
  const q = assess(spiked);
  assert.ok(q.issues.includes('SUSPECT_SPIKES'), JSON.stringify(q.issues));
  assert.deepEqual(q.checks.find((k) => k.id === 'SUSPECT_SPIKES').examples, [c[200].time]);
  assert.equal(q.closed[200].close, spiked[200].close, 'never smoothed or removed');
  assert.ok(!assess(c).issues.includes('SUSPECT_SPIKES'), 'no false alarm on the clean series');
});

test('stale, short and closed-market histories are reported, not hidden', () => {
  const old = walk(300, 3600, { endSec: Math.floor(nowSec / 3600) * 3600 - 6 * 3600 });
  const q = assess(old);
  assert.equal(q.stale, true);
  assert.ok(q.issues.includes('DATA_STALE'));
  assert.ok(q.score <= 0.3);
  const closed = assess(old, { marketOpen: false });
  assert.equal(closed.stale, false);
  assert.ok(closed.checks.some((c) => c.id === 'MARKET_CLOSED' && c.outcome === 'info'));
  assert.ok(assess(walk(120, 3600)).issues.includes('SHORT_HISTORY'));
  assert.equal(assess(walk(40, 3600)).reason, 'INSUFFICIENT_HISTORY');
});

test('cross-timeframe check: rebuilt candles must match what the provider published', () => {
  const m15 = walk(400, 900, { seed: 5 });
  const h1 = [];
  for (let i = 0; i + 4 <= m15.length; i += 4) {
    const p = m15.slice(i, i + 4);
    if (p[0].time % 3600 !== 0) { i -= 3; continue; }
    h1.push({ time: p[0].time, open: p[0].open, high: Math.max(...p.map((x) => x.high)), low: Math.min(...p.map((x) => x.low)), close: p[3].close });
  }
  const ok = crossTimeframeCheck(m15, h1, 900, 3600);
  assert.equal(ok.status, 'CONSISTENT');
  assert.ok(ok.compared >= 95);
  assert.equal(ok.mismatched, 0);

  /* this walk already opens every candle at the previous close; a feed using another open convention differs only there */
  const openConvention = h1.map((c) => ({ ...c, open: (c.high + c.low) / 2 }));
  const oc = crossTimeframeCheck(m15, openConvention, 900, 3600);
  assert.equal(oc.status, 'CONSISTENT', 'a different open convention is not a fault');
  assert.ok(oc.openDifferences > 0);

  const wrong = h1.map((c, i) => (i % 2 ? { ...c, close: c.close * 1.002, high: Math.max(c.high, c.close * 1.002) } : c));
  const bad = crossTimeframeCheck(m15, wrong, 900, 3600);
  assert.equal(bad.status, 'TIMEFRAMES_DISAGREE');
  assert.ok(bad.examples.length > 0);

  const gappy = m15.filter((_, i) => i % 4 !== 1);
  assert.equal(crossTimeframeCheck(gappy, h1, 900, 3600).compared, 0, 'incomplete buckets are skipped, never filled in');
});

test('engine: a faulty timeframe is INVALID_DATA while legacy classification stays UNAVAILABLE; nothing is classified from it', () => {
  const fr = frames();
  const h1 = fr['1H'].candles;
  fr['1H'] = { ...fr['1H'], candles: [...h1.slice(0, 100), h1[99], ...h1.slice(100)] };
  const row = readTimeframe('1H', fr['1H'], { nowMs: NOW, category: 'forex' });
  assert.equal(row.status, 'INVALID_DATA');
  assert.equal(row.signalClassification, 'INVALID_DATA');
  assert.equal(row.reason, 'DUPLICATE_TIMES');
  assert.equal(row.quality.status, 'UNUSABLE');
  const r = analyzeInstrument({ instrument: { symbol: 'EUR/USD', category: 'forex' }, frames: fr, nowMs: NOW, analysisTimeframe: '1H' });
  assert.equal(r.classification, 'UNAVAILABLE');
  assert.deepEqual(r.reasons, ['DUPLICATE_TIMES']);
  assert.equal(r.dataQuality.byTimeframe.find((t) => t.timeframe === '1H').status, 'INVALID_DATA');
  assert.equal(r.matrix.find((t) => t.timeframe === '1H').signalClassification, 'INVALID_DATA');
});

test('engine: timeframes that do not add up are marked DEGRADED and reported (the test fixture draws each timeframe independently)', () => {
  const r = analyzeInstrument({ instrument: { symbol: 'EUR/USD', category: 'forex' }, frames: frames(), nowMs: NOW, analysisTimeframe: '1H' });
  const pair = r.dataQuality.crossTimeframe.find((p) => p.lower === '30M' && p.higher === '1H');
  assert.equal(pair.status, 'TIMEFRAMES_DISAGREE');
  const h1 = r.timeframes.find((t) => t.timeframe === '1H');
  assert.ok(h1.quality.issues.includes('TIMEFRAMES_DISAGREE'));
  assert.equal(h1.quality.status, 'DEGRADED');
  assert.ok(r.components.dataQuality.suitability <= 0.7);
  assert.match(r.components.dataQuality.basis, /TIMEFRAMES_DISAGREE/);
  assert.equal(JSON.stringify(r).includes('__closed'), false, 'internal candles are not serialised');
});

test('engine: timeframes built from each other are all GOOD and CONSISTENT, with no data-quality penalty', () => {
  const fr = frames({ nested: true, drift: -0.002 });
  const r = analyzeInstrument({ instrument: { symbol: 'EUR/USD', category: 'forex' }, frames: fr, nowMs: NOW, analysisTimeframe: '1H' });
  assert.ok(r.dataQuality.byTimeframe.every((t) => t.status === 'GOOD'), JSON.stringify(r.dataQuality.byTimeframe));
  assert.equal(r.dataQuality.crossTimeframe.length, 7);
  assert.ok(r.dataQuality.crossTimeframe.every((p) => p.status === 'CONSISTENT' && p.compared >= 5 && p.mismatched === 0));
  assert.equal(r.components.dataQuality.suitability, 1);
  assert.equal(r.classification, 'BEARISH');
  /* the same nested frames with one timeframe replaced by an independent draw are caught */
  const bad = { ...fr, '2H': frames({ drift: -0.002 })['2H'] };
  const rb = analyzeInstrument({ instrument: { symbol: 'EUR/USD', category: 'forex' }, frames: bad, nowMs: NOW, analysisTimeframe: '1H' });
  const flagged = rb.dataQuality.crossTimeframe.filter((p) => p.status === 'TIMEFRAMES_DISAGREE').map((p) => p.lower + '>' + p.higher);
  assert.deepEqual(flagged, ['1H>2H', '2H>4H']);
});

test('engine: a frozen latest feed waits (DATA_STALE) instead of classifying', () => {
  const fr = frames();
  for (const tf of Object.keys(fr)) {
    const c = fr[tf].candles, p = c[c.length - 12].close;
    fr[tf] = { ...fr[tf], candles: c.map((x, i) => (i >= c.length - 11 ? { ...x, open: p, high: p, low: p, close: p } : x)) };
  }
  const r = analyzeInstrument({ instrument: { symbol: 'EUR/USD', category: 'forex' }, frames: fr, nowMs: NOW, analysisTimeframe: '1H' });
  assert.equal(r.classification, 'WAIT');
  assert.ok(r.reasons.includes('DATA_STALE'));
  assert.ok(r.timeframes.find((t) => t.timeframe === '1H').quality.issues.includes('FEED_FROZEN'));
});

test('scanner: on by default on the PC, off by default when hosted, and switchable', () => {
  const pc = scannerConfigFromEnv({});
  assert.equal(pc.enabled, true);
  assert.equal(pc.source, 'pc-default-on');
  assert.equal(pc.intervalMs, 15 * 60000);
  assert.equal(pc.startDelayMs, 60000);
  const hosted = scannerConfigFromEnv({}, { hosted: true });
  assert.equal(hosted.enabled, false);
  assert.equal(hosted.source, 'hosted-default-off');
  assert.equal(scannerConfigFromEnv({ INTEL_SCANNER_MINUTES: '30' }, { hosted: true }).enabled, true, 'explicit opt-in on a host');
  for (const off of ['0', 'off', 'false', ' OFF ']) assert.equal(scannerConfigFromEnv({ INTEL_SCANNER_MINUTES: off }).enabled, false, off);
  const low = scannerConfigFromEnv({ INTEL_SCANNER_MINUTES: '2' });
  assert.equal(low.intervalMs, 5 * 60000);
  assert.match(low.note, /raised to 5/);
  const junk = scannerConfigFromEnv({ INTEL_SCANNER_MINUTES: 'often' });
  assert.equal(junk.enabled, false);
  assert.equal(junk.source, 'invalid-setting');
});

test('scanner: requests never start it; startBackground waits its delay and stop cancels', async () => {
  const svc = createIntelService({ fetchCandlesByCode: async () => { throw new Error('offline'); }, fetchActiveSymbols: async () => { throw new Error('offline'); }, fetchImpl: async () => { throw new Error('offline'); }, env: {}, store: createMemoryIntelStore() });
  assert.equal(svc.config.enabled, true);
  assert.equal(svc.scannerStatus().background, false, 'creating the service starts nothing');
  const started = svc.startBackground({ delayMs: 60000 });
  assert.deepEqual(started, { enabled: true, source: 'pc-default-on', startsInMs: 60000 });
  assert.equal(svc.scannerStatus().background, false, 'not before the delay');
  assert.deepEqual(svc.startBackground({ delayMs: 60000 }), { enabled: true, source: 'pc-default-on' }, 'a second call does not stack timers');
  svc.stopBackground();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(svc.scannerStatus().background, false);
  svc.close();

  const off = createIntelService({ fetchCandlesByCode: async () => [], fetchActiveSymbols: async () => [], env: { INTEL_SCANNER_MINUTES: '0' }, store: createMemoryIntelStore() });
  assert.deepEqual(off.startBackground(), { enabled: false, source: 'turned-off' });
  off.close();

  const junk = createIntelService({ fetchCandlesByCode: async () => [], fetchActiveSymbols: async () => [], fetchImpl: async () => { throw new Error('offline'); }, env: { INTEL_SCANNER_MINUTES: 'often' }, store: createMemoryIntelStore() });
  const ov = await junk.overview();
  assert.equal(ov.scanner.enabled, false);
  assert.equal(ov.scanner.source, 'invalid-setting');
  assert.match(ov.scanner.settingNote, /not a number of minutes/);
  assert.ok(ov.warnings.some((w) => /not a number of minutes/.test(w)), 'the owner is told why scanning is off');
  junk.close();
});

test('timeframe seconds used by the quality checks match the engine', () => {
  assert.deepEqual(Object.keys(TF_SEC).sort(), ['15M', '1D', '1H', '1M', '2H', '30M', '4H', '5M']);
});
