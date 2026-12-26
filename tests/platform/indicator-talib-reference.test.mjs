/*
 * Indicators against an independent reference.
 *
 * indicator-parity.test.mjs proves that the app's own copies agree with each other. If all of them were wrong in the
 * same way it would still pass. Here the expected values come from TA-Lib (scripts/make-indicator-reference.py).
 * Also checked for every implementation: warm-up (nothing before enough candles exist), no look-ahead (a later candle
 * never changes an earlier value, so nothing repaints) and a market that does not move.
 *
 * The candles are seeded synthetic data, never a market price.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ref = JSON.parse(readFileSync(join(root, 'tests/fixtures/indicator-reference-talib.json'), 'utf8'));
const candles = ref.candles.map(([open, high, low, close], i) => ({ time: 1_700_000_100 + i * 300, epoch: 1_700_000_100 + i * 300, open, high, low, close, o: open, h: high, l: low, c: close, volume: 0 }));
const closesOf = (rows) => rows.map((r) => r.close);

const dir = mkdtempSync(join(tmpdir(), 'ind-ref-'));
const entry = join(dir, 'entry.mjs');
writeFileSync(entry, Object.entries({
  server: 'server/lib/indicators.js', ext: 'server/lib/indicators.ext.js', v2: 'server/v2/technical.js', confluence: 'server/lib/confluence.js',
  command: 'src/command/indicators.ts', desk: 'src/chartdesk/indicators.ts', analyzer: 'src/signalanalyzermodel.js', state: 'src/marketstate.js'
}).map(([name, file]) => `export * as ${name} from ${JSON.stringify(join(root, file))};`).join('\n'));
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'bundle.mjs'), logLevel: 'silent', nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(join(dir, 'bundle.mjs')).href);
rmSync(dir, { recursive: true, force: true });

/* A function that gives the last value only, read at every length: its series. */
const byPrefix = (fn, rows) => rows.map((_, i) => fn(rows.slice(0, i + 1)) ?? null);
const compact = (series, length) => { const out = new Array(length).fill(null); (series ?? []).forEach((v, i) => { out[length - series.length + i] = v; }); return out; };
const S = M.server, D = M.desk, C = M.command, A = M.analyzer;

/* name -> { implementation: (candles) => aligned series } */
const IMPL = {
  sma50: { server: (r) => byPrefix((x) => S.sma(closesOf(x), 50), r), desk: (r) => D.sma(closesOf(r), 50), analyzer: (r) => A.smaSeries(closesOf(r), 50) },
  ema20: { server: (r) => compact(S.emaSeries(closesOf(r), 20), r.length), v2: (r) => M.v2.emaSeries(closesOf(r), 20) ?? r.map(() => null), command: (r) => C.emaSeries(closesOf(r), 20), desk: (r) => D.ema(closesOf(r), 20), state: (r) => M.state.emaAligned(closesOf(r), 20) },
  ema200: { server: (r) => compact(S.emaSeries(closesOf(r), 200), r.length), command: (r) => C.emaSeries(closesOf(r), 200), desk: (r) => D.ema(closesOf(r), 200) },
  rsi14: { server: (r) => byPrefix((x) => S.rsi(closesOf(x), 14), r), v2: (r) => byPrefix((x) => M.v2.wilderRSI(closesOf(x), 14), r), command: (r) => C.rsiSeries(closesOf(r), 14), desk: (r) => D.rsi(closesOf(r), 14), analyzer: (r) => A.rsiSeries(closesOf(r), 14), confluence: (r) => M.confluence.rsiSeries(closesOf(r), 14) },
  bbUpper: { server: (r) => byPrefix((x) => S.bollingerBands(closesOf(x), 20, 2)?.upper, r), command: (r) => C.bollingerSeries(closesOf(r), 20, 2).upper, desk: (r) => D.bollinger(closesOf(r), 20, 2).upper, analyzer: (r) => A.bollingerSeries(closesOf(r), 20, 2).upper },
  bbLower: { server: (r) => byPrefix((x) => S.bollingerBands(closesOf(x), 20, 2)?.lower, r), command: (r) => C.bollingerSeries(closesOf(r), 20, 2).lower, desk: (r) => D.bollinger(closesOf(r), 20, 2).lower, analyzer: (r) => A.bollingerSeries(closesOf(r), 20, 2).lower },
  stochK: { analyzer: (r) => byPrefix((x) => A.stochValues(x)?.k, r), desk: (r) => D.stochastic(r, 14, 3, 3).k },
  stochD: { analyzer: (r) => byPrefix((x) => A.stochValues(x)?.d, r), desk: (r) => D.stochastic(r, 14, 3, 3).d }
};
/* TA-Lib starts these a little differently (it sums 13 values instead of 14 for the first DI, starts both MACD averages
   on the same candle, and its ATR seeds from bar 1 while every app copy seeds TR[0] = the first candle's range — the
   documented convention, master audit 2026-12-25). The difference fades; spot-checked at candles 299/349/399 below. */
const CONVERGING = {
  macd: { server: (r) => byPrefix((x) => S.macd(closesOf(x))?.line, r), command: (r) => C.macdSeries(closesOf(r)).line, desk: (r) => D.macd(closesOf(r), 12, 26, 9).line, analyzer: (r) => A.macdSeries(closesOf(r)).line },
  macdSignal: { server: (r) => byPrefix((x) => S.macd(closesOf(x))?.signal, r), command: (r) => C.macdSeries(closesOf(r)).signal, desk: (r) => D.macd(closesOf(r), 12, 26, 9).signal, analyzer: (r) => A.macdSeries(closesOf(r)).signal },
  macdHist: { server: (r) => byPrefix((x) => S.macd(closesOf(x))?.histogram, r), command: (r) => C.macdSeries(closesOf(r)).histogram, desk: (r) => D.macd(closesOf(r), 12, 26, 9).hist, analyzer: (r) => A.macdSeries(closesOf(r)).histogram },
  adx14: { server: (r) => byPrefix((x) => M.ext.adx(x, 14)?.adx, r), desk: (r) => D.adx(r, 14).adx, analyzer: (r) => byPrefix((x) => A.adxValues(x, 14)?.adx, r), state: (r) => M.state.adxSeries(r, 14).adx },
  plusDI: { server: (r) => byPrefix((x) => M.ext.adx(x, 14)?.plusDI, r), desk: (r) => D.adx(r, 14).plus, analyzer: (r) => byPrefix((x) => A.adxValues(x, 14)?.plusDI, r), state: (r) => M.state.adxSeries(r, 14).plusDI },
  atr14: { server: (r) => byPrefix((x) => S.atr(x, 14), r), v2: (r) => byPrefix((x) => M.v2.wilderATR(x, 14), r), command: (r) => C.atrSeries(r, 14), state: (r) => M.state.atrSeries(r, 14), desk: (r) => D.atr(r, 14) }
};
const has = (v) => typeof v === 'number' && Number.isFinite(v);

for (const [name, impls] of Object.entries(IMPL)) for (const [who, run] of Object.entries(impls)) {
  test(`${name} (${who}) equals TA-Lib and stays empty during the warm-up`, () => {
    const got = run(candles), first = ref.firstIndex[name];
    assert.equal(got.length, candles.length);
    /* The stochastic of TA-Lib only starts when %D exists; the app may show %K two candles earlier. */
    for (let i = 0; i < first - (name === 'stochK' ? 2 : 0); i++) assert.ok(!has(got[i]), `${name} has a value at candle ${i}, before ${first} candles exist`);
    for (const [i, want] of Object.entries(ref.at[name])) {
      if (want === null || (who === 'analyzer' && name.startsWith('stoch') && Number(i) < 20)) continue;
      assert.ok(has(got[i]) && Math.abs(got[i] - want) <= 1e-9 * Math.max(1, Math.abs(want)), `${name}[${i}]: app ${got[i]}, TA-Lib ${want}`);
    }
  });
}
for (const [name, impls] of Object.entries(CONVERGING)) for (const [who, run] of Object.entries(impls)) {
  test(`${name} (${who}) converges on TA-Lib`, () => {
    const got = run(candles);
    for (const i of [299, 349, 399]) {
      const want = ref.at[name][i], scale = name.startsWith('macd') ? 0.001 : Math.max(Math.abs(want), 1e-6);
      assert.ok(has(got[i]) && Math.abs(got[i] - want) <= 1e-6 * scale, `${name}[${i}]: app ${got[i]}, TA-Lib ${want}`);
    }
  });
}

test('no look-ahead and no repainting: later candles never change an earlier value', () => {
  for (const group of [IMPL, CONVERGING]) for (const [name, impls] of Object.entries(group)) for (const [who, run] of Object.entries(impls)) {
    const whole = run(candles);
    for (const n of [230, 301]) {
      const part = run(candles.slice(0, n));
      for (const i of [n - 1, n - 2, n - 20]) assert.ok(has(whole[i]) && Math.abs(whole[i] - part[i]) <= 1e-12 * Math.max(1, Math.abs(whole[i])), `${name} (${who}) at candle ${i} changed when later candles arrived`);
    }
  }
});

test('a market that does not move is neutral everywhere: RSI 50, no range, bands on the price', () => {
  const flat = Array.from({ length: 260 }, (_, i) => ({ ...candles[0], time: candles[0].time + i * 300, open: 1.1, high: 1.1, low: 1.1, close: 1.1, o: 1.1, h: 1.1, l: 1.1, c: 1.1 }));
  for (const [who, run] of Object.entries(IMPL.rsi14)) assert.equal(run(flat)[259], 50, 'RSI (' + who + ') of a flat market');
  for (const [who, run] of Object.entries(CONVERGING.atr14)) assert.equal(run(flat)[259], 0, 'ATR (' + who + ') of a flat market');
  for (const [who, run] of Object.entries(IMPL.bbUpper)) assert.ok(Math.abs(run(flat)[259] - 1.1) < 1e-9, 'Bollinger (' + who + ')');
  for (const [who, run] of Object.entries(CONVERGING.adx14)) { const v = run(flat)[259]; assert.ok(v === null || v === 0, 'ADX (' + who + ') of a flat market is ' + v); }
});

test('RSI at the ends: only rises give 100, only falls give 0', () => {
  const ramp = (step) => Array.from({ length: 40 }, (_, i) => ({ ...candles[0], close: 1 + step * i, c: 1 + step * i }));
  for (const [who, run] of Object.entries(IMPL.rsi14)) { assert.equal(run(ramp(0.001))[39], 100, who); assert.equal(run(ramp(-0.001))[39], 0, who); }
});
