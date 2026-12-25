/*
 * One answer per indicator. EMA, RSI and ATR are implemented in several modules
 * (server/lib/indicators.js is the reference; the Command Centre / Strategy
 * Builder, Chart Desk, Supervisor, Signal Analyzer and Market State copies
 * exist for bundle and typing reasons). This test feeds them the same candles
 * and requires the same numbers along the whole series, so the copies can
 * never drift into conflicting readings of the same market.
 *
 * Measured, documented exception: the Chart Desk ATR uses the common charting
 * seed (the first bar's high-low counts as a true range, so it starts one bar
 * earlier). It converges on the reference: ~1% apart after 30 bars, ~0.1%
 * after 60, < 0.01% after 120, < 1e-7 after 220 and identical (1e-9) from
 * ~255 bars. The test
 * pins that bound so the warm-up difference can never grow unnoticed.
 *
 * The candles are a deterministic synthetic fixture used only for this
 * comparison; nothing here is market data.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

async function loadAll() {
  const dir = mkdtempSync(join(tmpdir(), 'ind-parity-'));
  const entry = join(dir, 'entry.mjs');
  writeFileSync(entry, [
    `export * as S from ${JSON.stringify(join(root, 'server/lib/indicators.js'))};`,
    `export * as C from ${JSON.stringify(join(root, 'src/command/indicators.ts'))};`,
    `export * as D from ${JSON.stringify(join(root, 'src/chartdesk/indicators.ts'))};`,
    `export { calcSMA, calcEMA, calcRSI, calcMACD, calcBollinger, calcATR, calcFibAndLevels, evaluateSingleTimeframe } from ${JSON.stringify(join(root, 'src/supervisor.js'))};`,
    `export { rsiSeries as saRsiSeries, smaSeries as saSmaSeries, macdSeries as saMacdSeries, bollingerSeries as saBollingerSeries, indicatorSeries as saIndicatorSeries } from ${JSON.stringify(join(root, 'src/signalanalyzermodel.js'))};`,
    `export { buildAsterCandleEvidence } from ${JSON.stringify(join(root, 'server/lib/asterevidence.js'))};`,
    `export { atrSeries as msAtrSeries } from ${JSON.stringify(join(root, 'src/marketstate.js'))};`
  ].join('\n'));
  const out = join(dir, 'bundle.mjs');
  await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, logLevel: 'silent', nodePaths: [join(root, 'node_modules')] });
  const mod = await import(pathToFileURL(out).href);
  rmSync(dir, { recursive: true, force: true });
  return mod;
}

function fixture(n = 400, seed = 7) {
  let s = seed, x = 2000;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const bars = [];
  for (let i = 0; i < n; i++) {
    const o = x; x += (rnd() - 0.5) * 6;
    const h = Math.max(o, x) + rnd() * 2, l = Math.min(o, x) - rnd() * 2;
    bars.push({ epoch: 1700000000 + i * 60, time: 1700000000 + i * 60, open: o, high: h, low: l, close: x, o, h, l, c: x });
  }
  return bars;
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const last = (a) => { for (let i = a.length - 1; i >= 0; i--) if (num(a[i]) != null) return a[i]; return null; };
function sameSeries(name, a, b, tol = 1e-9) {
  assert.equal(a.length, b.length, name + ': length');
  let compared = 0;
  for (let i = 0; i < a.length; i++) {
    const x = num(a[i]), y = num(b[i]);
    if (x == null || y == null) continue;
    assert.ok(Math.abs(x - y) <= tol * Math.max(1, Math.abs(x)), `${name}[${i}]: ${x} vs ${y}`);
    compared++;
  }
  assert.ok(compared > a.length * 0.8, name + ': most of the series is compared (' + compared + ')');
}

let M;
test('load every implementation', async () => { M = await loadAll(); assert.ok(M.S && M.C && M.D); });

for (const [label, bars] of [['seed 7', fixture(400, 7)], ['seed 99', fixture(260, 99)], ['seed 12345', fixture(500, 12345)]]) {
  const closes = bars.map((b) => b.close);
  test(`EMA 20/50 agree across implementations (${label})`, () => {
    for (const p of [20, 50]) {
      /* server/lib emaSeries is compact: out[i] belongs to closes[i + p - 1] */
      const ref = [...new Array(p - 1).fill(null), ...M.S.emaSeries(closes, p)];
      sameSeries('command ema' + p, ref, M.C.emaSeries(closes, p));
      sameSeries('chartdesk ema' + p, ref, M.D.ema(closes, p));
      assert.ok(Math.abs(M.S.ema(closes, p) - last(ref)) < 1e-9);
      assert.ok(Math.abs(M.calcEMA(closes, p) - last(ref)) < 1e-9, 'supervisor ema' + p);
    }
  });
  test(`SMA 50/200, MACD and Bollinger agree with the reference (${label})`, () => {
    for (const period of [50, 200]) assert.ok(Math.abs(M.calcSMA(closes, period) - M.S.sma(closes, period)) < 1e-9, 'supervisor sma' + period);
    const expectedMacd = M.S.macd(closes), actualMacd = M.calcMACD(closes);
    assert.ok(Math.abs(expectedMacd.line - actualMacd.macd) < 1e-9, 'supervisor MACD line');
    assert.ok(Math.abs(expectedMacd.signal - actualMacd.signal) < 1e-9, 'supervisor MACD signal');
    assert.ok(Math.abs(expectedMacd.histogram - actualMacd.histogram) < 1e-9, 'supervisor MACD histogram');
    const expectedBb = M.S.bollingerBands(closes), actualBb = M.calcBollinger(closes);
    assert.ok(Math.abs(expectedBb.upper - actualBb.upper) < 1e-9);
    assert.ok(Math.abs(expectedBb.mid - actualBb.middle) < 1e-9);
    assert.ok(Math.abs(expectedBb.lower - actualBb.lower) < 1e-9);
    assert.ok(Math.abs(expectedBb.bandwidth * 100 - actualBb.bandwidthPct) < 1e-9);
    assert.deepEqual(M.calcFibAndLevels(bars), M.S.fibonacciAndLevels(bars), 'supervisor Fibonacci and HH/HL structure');
  });
  test(`RSI 14 agrees across implementations (${label})`, () => {
    const ref = M.C.rsiSeries(closes, 14);
    sameSeries('chartdesk rsi', ref, M.D.rsi(closes, 14));
    sameSeries('signal analyzer rsi', ref, M.saRsiSeries(closes, 14));
    assert.ok(Math.abs(M.S.rsi(closes, 14) - last(ref)) < 1e-9, 'server rsi');
    assert.ok(Math.abs(M.calcRSI(closes, 14) - last(ref)) < 1e-9, 'supervisor rsi');
  });
  test(`ATR 14 agrees across implementations (${label})`, () => {
    const ref = M.C.atrSeries(bars, 14);
    sameSeries('market state atr', ref, M.msAtrSeries(bars, 14));
    /* Chart Desk: charting seed, bounded warm-up difference (see header) */
    const desk = M.D.atr(bars, 14);
    const rel = (i) => Math.abs(desk[i] - ref[i]) / ref[i];
    assert.ok(rel(59) < 0.005, 'chartdesk atr within 0.5% after 60 bars: ' + rel(59));
    assert.ok(rel(119) < 0.0001, 'chartdesk atr within 0.01% after 120 bars: ' + rel(119));
    for (let i = 220; i < bars.length; i++) assert.ok(rel(i) < 1e-7, 'chartdesk atr within 1e-7 from 220 bars, bar ' + i);
    for (let i = 255; i < bars.length; i++) assert.ok(rel(i) < 1e-9, 'chartdesk atr identical (1e-9) from ~255 bars, bar ' + i);
    assert.ok(Math.abs(M.S.atr(bars, 14) - last(ref)) < 1e-9, 'server atr');
    assert.ok(Math.abs(M.calcATR(bars, 14) - last(ref)) < 1e-9, 'supervisor atr');
  });
}

for (const [label, bars] of [['seed 7', fixture(400, 7)], ['seed 99', fixture(260, 99)], ['seed 12345', fixture(500, 12345)]]) {
  const closes = bars.map((b) => b.close);
  test(`Signal Analyzer EMA/SMA/MACD/Bollinger series agree with the reference library (${label})`, () => {
    const sa = M.saIndicatorSeries(bars);
    for (const period of [9, 20, 50, 200]) {
      const ref = [...new Array(period - 1).fill(null), ...M.S.emaSeries(closes, period)];
      const ours = sa['ema' + period];
      assert.equal(ours.length, closes.length);
      assert.equal(ours.filter(v => v === null).length, period - 1, `signal analyzer ema${period} warm-up`);
      for (let i = period - 1; i < closes.length; i++) assert.ok(Math.abs(ours[i] - ref[i]) < 1e-9, `signal analyzer ema${period}[${i}]`);
    }
    for (const period of [50, 200]) {
      const ours = sa['sma' + period];
      assert.equal(ours.filter(v => v === null).length, period - 1, `signal analyzer sma${period} warm-up`);
      for (let i = period - 1; i < closes.length; i++) assert.ok(Math.abs(ours[i] - M.S.sma(closes.slice(0, i + 1), period)) < 1e-9, `signal analyzer sma${period}[${i}]`);
    }
    const refMacd = M.S.macd(closes), saMacd = M.saMacdSeries(closes);
    const signalWarmup = 34;
    for (const end of [signalWarmup, signalWarmup + 1, closes.length]) {
      const at = M.S.macd(closes.slice(0, end));
      assert.ok(at, `reference macd at ${end}`);
      assert.ok(Math.abs(saMacd.line[end - 1] - at.line) < 1e-9, `signal analyzer MACD line at ${end}`);
      assert.ok(Math.abs(saMacd.signal[end - 1] - at.signal) < 1e-9, `signal analyzer MACD signal at ${end}`);
      assert.ok(Math.abs(saMacd.histogram[end - 1] - at.histogram) < 1e-9, `signal analyzer MACD histogram at ${end}`);
    }
    assert.ok(Math.abs(saMacd.line.at(-1) - refMacd.line) < 1e-9);
    const saBb = sa.bb;
    for (const end of [20, 21, closes.length]) {
      const at = M.S.bollingerBands(closes.slice(0, end));
      assert.ok(Math.abs(saBb.upper[end - 1] - at.upper) < 1e-9, `signal analyzer Bollinger upper at ${end}`);
      assert.ok(Math.abs(saBb.mid[end - 1] - at.mid) < 1e-9, `signal analyzer Bollinger mid at ${end}`);
      assert.ok(Math.abs(saBb.lower[end - 1] - at.lower) < 1e-9, `signal analyzer Bollinger lower at ${end}`);
    }
  });
  test(`ASTER candle evidence reuses shared EMA/RSI rather than a local copy (${label})`, () => {
    const frame = bars.map(b => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close }));
    const evidence = M.buildAsterCandleEvidence({ candleSets: { m15: frame, h1: frame, h4: frame, d1: frame }, direction: 'LONG', now: (frame.at(-1).time + 900) * 1000 });
    assert.ok(Number.isFinite(evidence.frames.m15.rsi));
    assert.ok(Math.abs(evidence.frames.m15.rsi - Math.round(M.S.rsi(closes) * 100) / 100) < 1e-9, 'ASTER RSI matches shared library');
    assert.equal(evidence.frames.m15.indicatorsValid, true);
    const e20 = M.S.ema(closes, 20), e50 = M.S.ema(closes, 50), lastClose = closes.at(-1);
    const expectedDirection = lastClose > e20 && e20 > e50 ? 'LONG' : lastClose < e20 && e20 < e50 ? 'SHORT' : null;
    assert.equal(evidence.frames.m15.direction, expectedDirection, 'ASTER EMA 20/50 uses the shared EMA, so direction agrees with the same closes');
  });
}

test('Supervisor warm-up and flat-market edge cases stay truthful', () => {
  assert.equal(M.calcRSI(new Array(100).fill(1.1), 14), 50, 'flat RSI is neutral, not 100');
  const bars = fixture(40, 7);
  const frame = M.evaluateSingleTimeframe(bars, '5m');
  assert.equal(frame.available, true);
  assert.equal(frame.indicators.ema50, null, 'a shorter EMA is never mislabeled as EMA 50');
  assert.equal(frame.indicators.sma50, null);
  assert.equal(frame.indicators.ema200, null);
  assert.equal(frame.indicators.sma200, null);
  const closes = bars.map(bar => bar.close);
  assert.equal(M.calcMACD(closes.slice(0, 33)), null);
  assert.ok(M.calcMACD(closes.slice(0, 34)), 'MACD starts at the reference library warm-up of 34 closes');
});
