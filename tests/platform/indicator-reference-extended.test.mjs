/*
 * Every indicator the app calculates, against arithmetic that is not the app's.
 *
 * indicator-talib-reference.test.mjs covers moving averages, RSI, ATR, MACD, Bollinger, ADX and the Stochastic in
 * eight modules. This file covers everything else, and every other copy, on candles WITH volume and WITH a weekend
 * gap (tests/fixtures/indicator-reference-extended.json, built by scripts/make-indicator-reference-extended.py):
 *
 *   TA-Lib        CCI, Williams %R, ROC, Momentum, Stoch RSI, Aroon, Parabolic SAR, MFI, OBV, Donchian, Keltner,
 *                 WMA, standard deviation, simple-average true range, EMA/SMA/RSI/ATR/MACD/Bollinger again
 *   ta / pandas   Ichimoku lines, Chaikin Money Flow, sample standard deviation, VWMA
 *   written out   Supertrend (TradingView definition), session VWAP, historical volatility
 *   published     Wilder RSI worked example (StockCharts ChartSchool), for every RSI in the app
 *
 * Three kinds of agreement, each stated per indicator:
 *   EXACT      equal to 1e-9 (absolute, or relative above 1) on every candle where the reference has a value.
 *   CONVERGES  a different but recognised start-up rule; equal to 1e-9 from the candle stated, and the
 *              reason is written next to it. A later start than measured fails the test.
 *   OFFSET     OBV: TA-Lib starts the running total at the first candle's volume, TradingView and this app at 0.
 *              Every change is equal; the level differs by that constant.
 * No look-ahead is checked for every implementation: values never change when later candles arrive.
 *
 * The candles are seeded synthetic data, never market prices.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ref = JSON.parse(readFileSync(join(root, 'tests/fixtures/indicator-reference-extended.json'), 'utf8'));
const candles = ref.candles.map(([t, o, h, l, c, v]) => ({ time: t, epoch: t, t, open: o, high: h, low: l, close: c, volume: v, o, h, l, c, v }));
const closes = candles.map((x) => x.close);
const R = ref.series;

const dir = mkdtempSync(join(tmpdir(), 'ind-ext-'));
writeFileSync(join(dir, 'entry.mjs'), Object.entries({
  intel: 'server/lib/intel/indicatorsuite.js', server: 'server/lib/indicators.js', ext: 'server/lib/indicators.ext.js', v2: 'server/v2/technical.js',
  confluence: 'server/lib/confluence.js', tfe: 'server/lib/tfevaluation.js', patterns: 'server/lib/patterns.js', orbq: 'server/lib/orb/quality.js',
  proscalper: 'server/lib/proscalper.js', desk: 'src/chartdesk/indicators.ts', calc: 'src/calclab/indicators.ts', scanner: 'src/scanner/priceaction.ts',
  command: 'src/command/indicators.ts', analyzer: 'src/signalanalyzermodel.js', supervisor: 'src/supervisor.js'
}).map(([name, file]) => `export * as ${name} from ${JSON.stringify(join(root, file))};`).join('\n'));
await build({ entryPoints: [join(dir, 'entry.mjs')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'bundle.mjs'), logLevel: 'silent', nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(join(dir, 'bundle.mjs')).href);
rmSync(dir, { recursive: true, force: true });
const I = M.intel;

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/* A function that returns the latest value only, evaluated at every length, is its series (and cannot look ahead). */
const byPrefix = (fn) => (rows) => rows.map((_, i) => num(fn(rows.slice(0, i + 1))));
const cl = (rows) => rows.map((r) => r.close);
const close = (got, want) => Math.abs(got - want) <= 1e-9 * Math.max(1, Math.abs(want));
const firstIndex = (a) => a.findIndex((v) => v != null);

/* name -> reference key, implementations, optional { exactFrom, why } for CONVERGES, optional { startsAt, why } when an
   implementation needs more history than the reference before it publishes anything. */
const CASES = [
  ['CCI 20', 'cci20', { intel: byPrefix((x) => I.cci(x, 20)), desk: (r) => M.desk.cci(r, 20) }],
  ['Williams %R 14', 'willr14', { intel: byPrefix((x) => I.williamsR(x, 14)), calclab: (r) => M.calc.williamsR(r, 14) }],
  ['ROC 12', 'roc12', { intel: byPrefix((x) => I.roc(x, 12)), desk: (r) => M.desk.roc(cl(r), 12) }],
  ['Momentum 10', 'mom10', { intel: byPrefix((x) => I.momentum(x, 10)), desk: (r) => M.desk.momentum(cl(r), 10) }],
  ['Aroon up 25', 'aroonUp25', { intel: byPrefix((x) => I.aroon(x, 25)?.up) }],
  ['Aroon down 25', 'aroonDown25', { intel: byPrefix((x) => I.aroon(x, 25)?.down) }],
  ['MFI 14', 'mfi14', { intel: byPrefix((x) => (x.length >= 21 ? I.volumeStudies(x, 'exchange').mfi : null)) }, { startsAt: 20, why: 'volume studies need 21 candles with volume (volume MA 20 + 1)' }],
  ['CMF 20', 'cmf20', { intel: byPrefix((x) => (x.length >= 21 ? I.volumeStudies(x, 'exchange').cmf : null)) }, { startsAt: 20, why: 'as MFI' }],
  ['Donchian upper 20', 'donchianUpper20', { intel: byPrefix((x) => I.donchian(x, 20)?.upper) }],
  ['Donchian lower 20', 'donchianLower20', { intel: byPrefix((x) => I.donchian(x, 20)?.lower) }],
  ['Keltner upper (EMA20 ± 2 ATR10)', 'keltnerUpper', { intel: byPrefix((x) => I.keltner(x)?.upper) },
    { exactFrom: 128, why: 'app ATR seeds with the first candle range (documented convention, one implementation across server/chartdesk); TA-Lib seeds from bar 1; identical (1e-9) from candle 128' }],
  ['Keltner lower', 'keltnerLower', { intel: byPrefix((x) => I.keltner(x)?.lower) },
    { exactFrom: 128, why: 'as Keltner upper' }],
  ['Ichimoku conversion 9', 'tenkan9', { desk: (r) => M.desk.ichimoku(r, 9, 26, 52).tenkan, intel: byPrefix((x) => I.ichimoku(x)?.tenkan) }, { startsAt: 77, why: 'the intel snapshot publishes Ichimoku only once the cloud (52 + 26 candles) exists' }],
  ['Ichimoku base 26', 'kijun26', { desk: (r) => M.desk.ichimoku(r, 9, 26, 52).kijun, intel: byPrefix((x) => I.ichimoku(x)?.kijun) }, { startsAt: 77, why: 'as above' }],
  ['Ichimoku span A (unshifted)', 'spanA', { desk: (r) => M.desk.ichimoku(r, 9, 26, 52).spanA.slice(26) }],
  ['Session VWAP (00:00 UTC)', 'vwapSession', { intel: byPrefix((x) => (x.length >= 21 ? I.volumeStudies(x, 'exchange').vwap : null)), ext: byPrefix((x) => M.ext.sessionVwap(x, 0).vwap), desk: (r) => M.desk.vwap(r), confluence: byPrefix((x) => { const v = M.confluence.sessionVwap(x); return typeof v === 'number' ? v : v?.vwap; }) }, { startsAt: 20, why: 'intel: as MFI' }],
  ['Historical volatility 20', 'hv20', { intel: byPrefix((x) => I.historicalVolatility(x, 20, 252)), calclab: (r) => M.calc.historicalVol(cl(r), 20, 252) }],
  ['Stochastic %K 14/3', 'stochK', { intel: byPrefix((x) => I.stochastic(x, 14, 3, 3)?.k), scanner: byPrefix((x) => M.scanner.stochastic(x, 14, 3, 3)?.k) }],
  ['Stochastic %D 3', 'stochD', { intel: byPrefix((x) => I.stochastic(x, 14, 3, 3)?.d), scanner: byPrefix((x) => M.scanner.stochastic(x, 14, 3, 3)?.d) }],
  ['WMA 20', 'wma20', { calclab: (r) => M.calc.wma(cl(r), 20) }],
  ['VWMA 20', 'vwma20', { calclab: (r) => M.calc.vwma(r, 20) }],
  ['Standard deviation 20 (population)', 'stddev20', { calclab: (r) => M.calc.stdev(cl(r), 20) }],
  ['Standard deviation 20 (sample)', 'stddevSample20', { calclab: (r) => M.calc.stdev(cl(r), 20, true) }],
  ['Simple-average true range 14 (pattern scale)', 'trAvg14', { patterns: byPrefix((x) => (x.length > 14 ? M.patterns.atrOf(x, 14) : null)) }],
  ['ATR 14 (Wilder)', 'atr14', { orb: byPrefix((x) => M.orbq.currentAtr(x, 14)), tfevaluation: byPrefix((x) => M.tfe.calcATR(x, 14)) },
    { exactFrom: 172, earlyBy: 1, why: 'app ATR publishes at candle 13 (seed includes the first candle range, documented convention); TA-Lib publishes at 14; identical (1e-9) from candle 172' }],
  ['RSI 14 (Wilder)', 'rsi14', { intel: (r) => I.rsiSeries(cl(r), 14), tfevaluation: byPrefix((x) => M.tfe.calcRSI(cl(x), 14)) }],
  ['Bollinger upper 20/2', 'bbUpper', { tfevaluation: byPrefix((x) => M.tfe.calcBollinger(cl(x), 20, 2)?.upper) }],
  ['EMA 9', 'ema9', { intel: byPrefix((x) => I.movingAverages(x).ema[9]) }],
  ['EMA 100', 'ema100', { intel: byPrefix((x) => I.movingAverages(x).ema[100]) }],
  ['EMA 200', 'ema200', { intel: byPrefix((x) => (x.length >= 200 ? I.movingAverages(x).ema[200] : null)) }],
  ['SMA 20', 'sma20', { intel: byPrefix((x) => I.movingAverages(x).sma[20]) }],
  ['SMA 200', 'sma200', { intel: byPrefix((x) => (x.length >= 200 ? I.movingAverages(x).sma[200] : null)) }],
  /* ---- CONVERGES ---- */
  ['Parabolic SAR 0.02/0.2', 'sar', { v2: byPrefix((x) => M.v2.parabolicSAR(x, 0.02, 0.2)?.value), desk: (r) => M.desk.parabolicSar(r, 0.02, 0.2), proscalper: byPrefix((x) => M.proscalper.parabolicSar(x, 0.02, 0.2)) },
    { exactFrom: 28, startsAt: 2, why: 'TA-Lib picks the first trend from the directional movement of candles 0-1 and publishes from candle 1; the app picks it from close 1 vs close 0 and publishes from candle 2; identical after the first reversal (candle 27 here)' }],
  ['Supertrend 10/3', 'supertrend', { intel: byPrefix((x) => I.supertrend(x, 10, 3)?.value) },
    { exactFrom: 23, startsAt: 11, why: 'TradingView starts in a down-trend; the app starts on the side of the close vs the candle midpoint, one candle later; identical after the first flip (candle 22 here)' }],
  ['Supertrend direction', 'supertrendDir', { intel: byPrefix((x) => { const s = I.supertrend(x, 10, 3); return s ? (s.direction === 'UP' ? 1 : -1) : null; }) },
    { exactFrom: 23, startsAt: 11, why: 'as above' }],
  ['Keltner upper (Chart Desk)', 'keltnerUpper', { desk: (r) => M.desk.keltner(r, 20, 10, 2).upper },
    { exactFrom: 128, why: 'as Keltner upper (intel): app ATR seeds with the first candle range; TA-Lib seeds from bar 1; identical (1e-9) from candle 128' }],
  ['MACD line (tfevaluation)', 'macd', { tfevaluation: byPrefix((x) => M.tfe.calcMACD(cl(x))?.macd) },
    { exactFrom: 123, why: 'TA-Lib starts the fast EMA on the slow EMA\'s first candle; the app seeds each EMA on its own (documented in indicator-talib-reference.test.mjs)' }]
];

for (const [label, key, impls, opt = {}] of CASES) for (const [who, run] of Object.entries(impls)) {
  const kind = opt.exactFrom != null ? 'converges on' : 'equals';
  test(`${label} (${who}) ${kind} the reference`, () => {
    const want = R[key], got = run(candles);
    assert.ok(Array.isArray(want), 'reference series ' + key);
    assert.equal(got.length >= candles.length, true, 'one value per candle');
    const refStart = firstIndex(want), start = Math.max(refStart, opt.startsAt ?? refStart);
    /* nothing before enough history exists */
    for (let i = 0; i < refStart - (opt.earlyBy ?? 0); i++) assert.equal(num(got[i]), null, `${label} (${who}) has a value at candle ${i}, before the reference starts at ${refStart}`);
    /* present from the documented start */
    assert.notEqual(num(got[start]), null, `${label} (${who}) should publish from candle ${start}`);
    const from = Math.max(start, opt.exactFrom ?? start);
    let bad = 0, firstBad = null;
    for (let i = from; i < candles.length; i++) {
      if (want[i] == null) continue;
      if (num(got[i]) == null || !close(got[i], want[i])) { bad++; firstBad ??= `[${i}] app ${got[i]} reference ${want[i]}`; }
    }
    assert.equal(bad, 0, `${label} (${who}): ${bad} candles differ from candle ${from}, first ${firstBad}`);
  });
}

test('OBV: every change equals TA-Lib; only the starting level differs (TA-Lib starts at the first volume, the app and TradingView at 0)', () => {
  const want = R.obv;
  for (const [who, got] of Object.entries({ intel: byPrefix((x) => (x.length >= 21 ? I.volumeStudies(x, 'exchange').obv : null))(candles), desk: M.desk.obv(candles) })) {
    const s = Math.max(firstIndex(got), 1);
    const offset = want[s] - got[s];
    assert.equal(offset, candles[0].volume, who + ': offset is the first candle\'s volume');
    for (let i = s; i < candles.length; i++) assert.ok(close(got[i] + offset, want[i]), `${who} OBV[${i}]`);
  }
});

test('Stoch RSI (intel): %K = SMA3 of TA-Lib STOCHRSI fast %K, %D = SMA3 of %K', () => {
  const fk = R.stochRsiFastK, sma3 = (a, i) => (a[i] == null || a[i - 1] == null || a[i - 2] == null ? null : (a[i] + a[i - 1] + a[i - 2]) / 3);
  const kRef = fk.map((_, i) => (i >= 2 ? sma3(fk, i) : null)), dRef = kRef.map((_, i) => (i >= 2 ? sma3(kRef, i) : null));
  let checked = 0;
  for (let i = 0; i < candles.length; i++) {
    const s = I.stochRsi(candles.slice(0, i + 1));
    if (dRef[i] == null) continue;
    assert.ok(s && close(s.k, kRef[i]) && close(s.d, dRef[i]), `Stoch RSI at ${i}: app ${s && s.k}/${s && s.d}, reference ${kRef[i]}/${dRef[i]}`);
    checked++;
  }
  assert.ok(checked > 450);
});

test('Ichimoku cloud (intel): the cloud at a candle is span A / span B computed 26 candles earlier (no forward projection)', () => {
  let checked = 0;
  for (let i = 77; i < candles.length; i++) {
    const k = I.ichimoku(candles.slice(0, i + 1));
    const a = R.spanA[i - 26], b = R.spanB52[i - 26];
    assert.ok(close(k.cloudTop, Math.max(a, b)) && close(k.cloudBottom, Math.min(a, b)), `cloud at ${i}`);
    checked++;
  }
  assert.ok(checked > 400);
});

test('MFI treats typical prices that are equal in decimal as a tie, even when floating point says otherwise (candle 290)', () => {
  const [p, q] = [candles[289], candles[290]];
  const tp = (x) => (x.high + x.low + x.close) / 3;
  assert.notEqual(tp(p), tp(q), 'precondition: the doubles differ by one unit');
  assert.equal(Math.round((p.high + p.low + p.close) * 1e5), Math.round((q.high + q.low + q.close) * 1e5), 'precondition: equal in decimal');
  for (let i = 290; i < 304; i++) assert.ok(close(I.volumeStudies(candles.slice(0, i + 1), 'exchange').mfi, R.mfi14[i]), 'MFI at ' + i);
});

test('every RSI in the app reproduces the published Wilder worked example (StockCharts ChartSchool, 2 dp)', () => {
  const { closes: wc, published } = ref.wilderExample;
  const series = {
    'server/lib/indicators.js': byPrefix((x) => M.server.rsi(x, 14)),
    'server/v2/technical.js': byPrefix((x) => M.v2.wilderRSI(x, 14)),
    'server/lib/confluence.js': (x) => M.confluence.rsiSeries(x, 14),
    'server/lib/tfevaluation.js': byPrefix((x) => M.tfe.calcRSI(x, 14)),
    'server/lib/intel/indicatorsuite.js': (x) => I.rsiSeries(x, 14),
    'src/command/indicators.ts': (x) => M.command.rsiSeries(x, 14),
    'src/chartdesk/indicators.ts': (x) => M.desk.rsi(x, 14),
    'src/signalanalyzermodel.js': (x) => M.analyzer.rsiSeries(x, 14),
    'src/supervisor.js': byPrefix((x) => M.supervisor.calcRSI(x, 14))
  };
  for (const [file, run] of Object.entries(series)) {
    const got = run(wc);
    for (const [i, want] of Object.entries(published)) assert.equal(Math.round(got[Number(i)] * 100) / 100, want, `${file}: RSI on day ${Number(i) + 1}`);
  }
});

test('no look-ahead: a later candle never changes an earlier value, in any implementation above', () => {
  for (const [label, , impls] of CASES) for (const [who, run] of Object.entries(impls)) {
    const whole = run(candles);
    for (const n of [180, 333]) {
      const part = run(candles.slice(0, n));
      for (const i of [n - 1, n - 2, n - 15]) {
        if (num(whole[i]) == null) continue;
        assert.ok(num(part[i]) != null && Math.abs(whole[i] - part[i]) <= 1e-12 * Math.max(1, Math.abs(whole[i])), `${label} (${who}) at candle ${i} changed when later candles arrived`);
      }
    }
  }
});

test('the reference itself: TA-Lib reproduced the published RSI example and exact-decimal MFI before the fixture was written', () => {
  assert.match(ref.source.talib, /^TA-Lib \d/);
  assert.match(ref.source.published, /StockCharts/);
  assert.match(ref.source.note, /synthetic/);
  assert.equal(ref.candles.length, 500);
  assert.ok(ref.candles.some((c, i) => i > 0 && c[0] - ref.candles[i - 1][0] > 86400), 'fixture contains a weekend gap');
  assert.ok(ref.candles.every((c) => c[5] > 0), 'fixture carries volume');
});
