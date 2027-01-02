/*
 * Volume Analysis Engine (server/lib/volumeengine.js), 30 Dec 2026.
 *
 * Pins the honesty contract: volume KIND is declared (exchange / tick / estimated /
 * unavailable), Deriv's legacy zero wire is absent volume (never real zero), profile /
 * imbalance math on synthetic closed candles, the FVG lifecycle, and fail-closed
 * handling of corrupt or too-thin series. No network: every candle here is written
 * below.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeVolume, computeProfile, computeFvgs, deriveVolumeKind, normalizeVolumeCandles, summarizeVolumeMtf,
} from '../lib/volumeengine.js';

const T0 = 1704067200; /* 2024-01-01T00:00Z, hour aligned */
const bar = (i, o, h, l, c, v = 100) => ({ time: T0 + i * 3600, open: o, high: h, low: l, close: c, volume: v });

/** `n` gently rising bars with positive volume; close sits at the top third (buy-side split). */
function rising(n, { start = 100, vol = 100 } = {}) {
  const out = [];
  let p = start;
  for (let i = 0; i < n; i++) {
    const o = p, c = p + 0.4;
    out.push(bar(i, o, c + 0.1, o - 0.1, c, vol + i));
    p = c;
  }
  return out;
}
/** `n` falling bars closing in the bottom third (sell-side split). */
function falling(n, { start = 200, vol = 100 } = {}) {
  const out = [];
  let p = start;
  for (let i = 0; i < n; i++) {
    const o = p, c = p - 0.4;
    out.push(bar(i, o, o + 0.1, c - 0.1, c, vol + i));
    p = c;
  }
  return out;
}

/* ------------------------------------------------------------------ kind derivation */

test('volume kind: Deriv source is unavailable even before coverage is considered', () => {
  const rows = rising(30).map((b) => ({ ...b, volume: 0 }));
  const d = deriveVolumeKind({ source: 'deriv-public' }, rows);
  assert.equal(d.kind, 'unavailable');
  assert.match(d.reason, /no traded volume/);
});

test('volume kind: Yahoo/Twelve/Finnhub sources are exchange; MT5 bridge source is tick', () => {
  const rows = rising(30);
  assert.equal(deriveVolumeKind({ source: 'yahoo-public-daily' }, rows).kind, 'exchange');
  assert.equal(deriveVolumeKind({ source: 'Twelve Data time series' }, rows).kind, 'exchange');
  assert.equal(deriveVolumeKind({ source: 'Exness MT5 local candles' }, rows).kind, 'tick');
  assert.equal(deriveVolumeKind({ source: 'local MT5 terminal' }, rows).kind, 'tick');
});

test('volume kind: per-candle tick-count proxy provenance is estimated, never exchange', () => {
  const rows = rising(30).map((b) => ({ ...b, volumeSource: 'Deriv tick-count proxy' }));
  assert.equal(deriveVolumeKind({}, rows).kind, 'estimated');
  /* A Deriv envelope WITH proxy provenance stays estimated (the proxy is activity, labelled). */
  assert.equal(deriveVolumeKind({ source: 'deriv-public' }, rows).kind, 'estimated');
});

test('volume kind: thin positive coverage and undeclared volume fail safe', () => {
  const thin = rising(30).map((b, i) => ({ ...b, volume: i % 5 === 0 ? 10 : 0 }));
  assert.equal(deriveVolumeKind({ source: 'yahoo-public' }, thin).kind, 'unavailable');
  const undeclared = deriveVolumeKind({}, rising(30));
  assert.equal(undeclared.kind, 'tick', 'undeclared positive volume is conservatively tick');
  assert.match(undeclared.reason, /conservatively/);
  assert.equal(deriveVolumeKind({ volumeKind: 'exchange' }, rising(30)).kind, 'exchange');
});

/* ------------------------------------------------------------------ profile math */

test('profile: POC is the densest bin, value area covers ~70% and brackets the POC', () => {
  /* 40 bars pinned around 100 with huge volume, inside a wider 90–110 range. */
  const bars = [];
  for (let i = 0; i < 40; i++) {
    const mid = 99 + (i % 3);
    bars.push(bar(i, mid, mid + 5 + (i % 7), mid - 5 - (i % 5), mid + 0.2, i < 20 ? 1000 : 10));
  }
  const p = computeProfile(bars);
  assert.ok(p, 'profile computed');
  assert.ok(p.poc >= 96 && p.poc <= 104, `POC ${p.poc} sits in the heavy-volume zone`);
  assert.ok(p.val <= p.poc && p.poc <= p.vah, 'value area brackets POC');
  assert.ok(p.valueAreaSharePct >= 69 && p.valueAreaSharePct <= 85, `value area share ${p.valueAreaSharePct}%`);
  assert.ok(p.hvn.length >= 1, 'high volume nodes exist');
  const histSum = p.histogram.reduce((a, b) => a + b.volume, 0);
  assert.ok(Math.abs(histSum - p.totalVolume) / p.totalVolume < 0.02, 'histogram distributes the full volume');
  assert.equal(p.histogram.filter((b) => b.poc).length, 1, 'exactly one POC bin');
});

test('profile: flat market (no range) yields null instead of invented levels', () => {
  const bars = Array.from({ length: 30 }, (_, i) => bar(i, 100, 100, 100, 100, 50));
  assert.equal(computeProfile(bars), null);
});

/* ------------------------------------------------------------------ imbalance math */

test('imbalance: closes at the top of the range give a strongly bullish delta and rising CVD', () => {
  const block = analyzeVolume(rising(60), { volumeKind: 'exchange', timeframe: 'H1', atr: 0.5 });
  assert.equal(block.available, true);
  assert.equal(block.imbalance.imbalanceBias, 'BULLISH');
  assert.ok(block.imbalance.deltaPct20 > 50, `delta ${block.imbalance.deltaPct20}`);
  assert.equal(block.imbalance.cvdSlope, 'RISING');
  assert.ok(block.imbalance.cvd > 0);
  assert.ok(block.current.relativeVolume > 0.9 && block.current.relativeVolume < 1.3);
});

test('imbalance: closes at the bottom give bearish delta, falling CVD and positive OBV decline', () => {
  const block = analyzeVolume(falling(60), { volumeKind: 'tick', timeframe: 'H1', atr: 0.5 });
  assert.equal(block.imbalance.imbalanceBias, 'BEARISH');
  assert.ok(block.imbalance.deltaPct20 < -50);
  assert.equal(block.imbalance.cvdSlope, 'FALLING');
  assert.ok(block.imbalance.obv < 0);
});

test('imbalance: balanced closes near mid-range are neutral', () => {
  const bars = Array.from({ length: 60 }, (_, i) => bar(i, 100, 101, 99, 100, 100));
  const block = analyzeVolume(bars, { volumeKind: 'exchange', timeframe: 'H1', atr: 1 });
  assert.equal(block.imbalance.imbalanceBias, 'NEUTRAL');
});

test('imbalance: unavailable kind withholds profile/imbalance but still computes FVG geometry', () => {
  const bars = rising(60).map((b) => ({ ...b, volume: 0 }));
  /* add a clean bullish displacement gap at the end */
  bars[57] = bar(57, 130, 131, 129, 130.2, 0);
  bars[58] = bar(58, 130.2, 134, 130, 133.5, 0);
  bars[59] = bar(59, 133.6, 134.2, 133.2, 134, 0);
  const block = analyzeVolume(bars, { source: 'deriv-public', timeframe: 'H1', atr: 1 });
  assert.equal(block.available, false);
  assert.equal(block.kind, 'unavailable');
  assert.equal(block.profile, null);
  assert.equal(block.imbalance, null);
  assert.ok(block.fvg, 'FVG geometry is price-based and still computed');
  assert.ok(block.fvg.nearestBullish, 'the engineered gap is found');
  assert.equal(block.fvg.nearestBullish.status, 'UNFILLED');
});

/* ------------------------------------------------------------------ FVG lifecycle */

function fvgSeries(after) {
  const bars = rising(30);
  bars[27] = bar(27, 99, 100, 98.8, 99.2, 100);       /* A: high 100 */
  bars[28] = bar(28, 99.2, 103, 99, 102.5, 300);      /* B: displacement up */
  bars[29] = bar(29, 102.6, 103.2, 102.4, 103, 150);  /* C: low 102.4 → gap 100–102.4, mid 101.2 */
  return bars.concat(after);
}

test('fvg: detection, midpoint, size, invalidation and ATR sizing', () => {
  const bars = rising(30);
  bars[27] = bar(27, 99, 100, 98.8, 99.2, 100);
  bars[28] = bar(28, 99.2, 103, 99, 102.5, 300);
  bars[29] = bar(29, 102.6, 103.2, 102.4, 103, 150);
  const fvg = computeFvgs(bars, 1);
  const g = fvg.bullish.find((x) => Math.abs(x.top - 102.4) < 1e-9);
  assert.ok(g, 'engineered bullish gap found');
  assert.equal(g.bottom, 100);
  assert.ok(Math.abs(g.midpoint - 101.2) < 1e-9);
  assert.ok(Math.abs(g.size - 2.4) < 1e-9);
  assert.equal(g.invalidationPrice, 100, 'bullish gap invalidates through its bottom');
  assert.equal(g.status, 'UNFILLED');
  assert.equal(g.invalidated, false);
});

test('fvg lifecycle: midpoint touch mitigates, deeper entry partials, far-side trade fills + invalidates', () => {
  const bars = rising(30);
  bars[27] = bar(27, 99, 100, 98.8, 99.2, 100);
  bars[28] = bar(28, 99.2, 103, 99, 102.5, 300);
  bars[29] = bar(29, 102.6, 103.2, 102.4, 103, 150);
  const mid = fvgSeries([bar(30, 102, 102.6, 101, 102.2, 120)]); /* low 101 < mid 101.2 > bottom 100 */
  const g1 = computeFvgs(mid, 1).bullish.find((x) => Math.abs(x.top - 102.4) < 1e-9);
  assert.equal(g1.mitigated, true);
  assert.equal(g1.mitigationAtSec, T0 + 30 * 3600);
  assert.equal(g1.status, 'PARTIAL');
  assert.ok(g1.fillPct > 50 && g1.fillPct < 100, `fill ${g1.fillPct}%`);
  const full = fvgSeries([bar(30, 102, 102.6, 101, 102.2, 120), bar(31, 101.5, 102, 99.5, 100.5, 130)]);
  const g2 = computeFvgs(full, 1).bullish.find((x) => Math.abs(x.top - 102.4) < 1e-9);
  assert.equal(g2.status, 'FILLED');
  assert.equal(g2.invalidated, true);
});

test('fvg: bearish mirror and non-displacement candles produce no gap', () => {
  const bars = falling(30);
  bars[27] = bar(27, 200, 201.2, 200, 200.8, 100);
  bars[28] = bar(28, 200.8, 201, 197, 197.5, 300);
  bars[29] = bar(29, 197.4, 197.6, 196.8, 197, 150);
  const fvg = computeFvgs(bars, 1);
  const g = fvg.bearish.find((x) => Math.abs(x.bottom - 197.6) < 1e-9);
  assert.ok(g, 'bearish gap found');
  assert.equal(g.invalidationPrice, g.top);
  /* middle candle with tiny body is not displacement */
  const weak = rising(30);
  weak[28] = bar(28, 100, 103, 99, 100.1, 300);
  const wf = computeFvgs(weak, 0.01);
  assert.equal(wf.bullish.filter((x) => x.formedAtSec === weak[28].time).length, 0);
});

/* ------------------------------------------------------------------ fail-closed behaviour */

test('fail-closed: corrupt, duplicated or unordered series reject the whole block', () => {
  const dup = rising(30); dup[10] = { ...dup[10], time: dup[9].time };
  assert.equal(analyzeVolume(dup, { volumeKind: 'exchange' }).valid, false);
  const unordered = rising(30).reverse();
  assert.equal(analyzeVolume(unordered, { volumeKind: 'exchange' }).valid, false);
  const corrupt = rising(30); corrupt[5] = { ...corrupt[5], high: 1 };
  assert.equal(analyzeVolume(corrupt, { volumeKind: 'exchange' }).valid, false);
  assert.equal(normalizeVolumeCandles([]), null);
  assert.equal(normalizeVolumeCandles('nope'), null);
});

test('fail-closed: too few bars with volume withholds profile and imbalance with notes', () => {
  const block = analyzeVolume(rising(8), { volumeKind: 'exchange', timeframe: 'H1', atr: 0.5 });
  assert.equal(block.available, true, 'kind is real; sub-blocks are what is withheld');
  assert.equal(block.profile, null);
  assert.equal(block.imbalance, null);
  assert.ok(block.notes.some((n) => /20 bars/.test(n)));
});

test('millisecond candle times normalise to seconds (Pro Scalper rows)', () => {
  const rows = rising(30).map((b) => ({ ...b, time: b.time * 1000 }));
  const norm = normalizeVolumeCandles(rows);
  assert.equal(norm[0].time, rows[0].time / 1000);
  const block = analyzeVolume(rows, { volumeKind: 'tick', timeframe: '1m' });
  assert.equal(block.available, true);
  assert.equal(block.atSec, rows[29].time / 1000);
});

test('mtf summary: agreement, conflict and all-unavailable headlines', () => {
  const bull = analyzeVolume(rising(60), { volumeKind: 'exchange' });
  const bear = analyzeVolume(falling(60), { volumeKind: 'exchange' });
  const none = analyzeVolume(rising(60).map((b) => ({ ...b, volume: 0 })), { source: 'deriv-public' });
  const agree = summarizeVolumeMtf({ H1: bull, H4: bull });
  assert.equal(agree.bullish, 2);
  assert.match(agree.headline, /leans bullish/);
  const clash = summarizeVolumeMtf({ H1: bull, H4: bear });
  assert.match(clash.headline, /conflicts/);
  const empty = summarizeVolumeMtf({ H1: none, H4: null });
  assert.equal(empty.unavailable, 2);
  assert.match(empty.headline, /unavailable on every timeframe/);
});
