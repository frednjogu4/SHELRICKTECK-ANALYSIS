/*
 * Shared indicator parity (Increment 2): the browser Intelligence Centre
 * (src/intel/technical.ts) and the server-side Market Intelligence engine
 * (server/lib/intel/indicatorsuite.js) must agree on the same closed candles.
 * Also cross-checks the Chart Desk implementation (src/chartdesk/indicators.ts)
 * so a future edit cannot silently fork the indicator definitions again.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import {
  atrSeries, bollingerSeries, emaAligned, indicatorSnapshot, macdSeries, momentum,
  rsiSeries, roc, smaSeries, stochastic
} from '../../server/lib/intel/indicatorsuite.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'intel-parity-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry,
  `export { tfTechnical } from ${JSON.stringify(join(root, 'src/intel/technical.ts'))};\n` +
  `export * as desk from ${JSON.stringify(join(root, 'src/chartdesk/indicators.ts'))};\n` +
  `export * as shared from ${JSON.stringify(join(root, 'server/lib/intel/indicatorsuite.js'))};\n`);
const out = join(dir, 'm.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const CLOSE = (a, b, tol = 1e-8, label = '') => {
  assert.equal(typeof a, 'number', label + ' expected a number, got ' + String(a));
  assert.equal(typeof b, 'number', label + ' expected a number, got ' + String(b));
  assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b)), `${label}: ${a} !== ${b}`);
};
const lastNum = (arr) => { for (let i = arr.length - 1; i >= 0; i--) if (arr[i] != null) return arr[i]; return null; };

/** Deterministic closed candles: trend with oscillation, positive OHLC, strictly rising time. */
function candles(n = 260, drift = 0.0007, base = 2000, gran = 3600) {
  const end = Math.floor(Date.UTC(2026, 10, 18, 12) / 1000 / gran) * gran;
  const out = [];
  let prev = base;
  for (let k = 0; k < n; k++) {
    const c = base * (1 + drift * k + 0.014 * Math.sin(k / 5) + 0.005 * Math.cos(k / 1.9));
    const o = prev;
    const wick = base * 0.0018 * (1 + (k % 3) / 2);
    out.push({ t: end - (n - 1 - k) * gran, o, h: Math.max(o, c) + wick, l: Math.min(o, c) - wick, c, v: 0 });
    prev = c;
  }
  return out;
}

const FIXTURES = [
  { name: 'trending', rows: candles(260, 0.0007) },
  { name: 'falling', rows: candles(260, -0.0009, 1500) },
  { name: 'choppy', rows: candles(260, 0, 100, 300) }
];

for (const f of FIXTURES) {
  test(`shared suite and Chart Desk agree on ${f.name} candles`, () => {
    const d = f.rows, c = d.map(x => ({ time: x.t, open: x.o, high: x.h, low: x.l, close: x.c })), cl = c.map(x => x.close);
    const desk = M.desk, shared = M.shared;
    const pairs = [
      ['EMA20', lastNum(desk.ema(cl, 20)), lastNum(shared.emaAligned(cl, 20))],
      ['EMA50', lastNum(desk.ema(cl, 50)), lastNum(shared.emaAligned(cl, 50))],
      ['EMA200', lastNum(desk.ema(cl, 200)), lastNum(shared.emaAligned(cl, 200))],
      ['SMA20', lastNum(desk.sma(cl, 20)), lastNum(shared.smaSeries(cl, 20))],
      ['SMA50', lastNum(desk.sma(cl, 50)), lastNum(shared.smaSeries(cl, 50))],
      ['RSI14', lastNum(desk.rsi(cl, 14)), lastNum(shared.rsiSeries(cl, 14))],
      ['ATR14', lastNum(desk.atr(d, 14)), lastNum(shared.atrSeries(c, 14))],
      ['Momentum10', lastNum(desk.momentum(cl, 10)), shared.momentum(c, 10)],
      ['ROC10', lastNum(desk.roc(cl, 10)), shared.roc(c, 10)]
    ];
    for (const [label, a, b] of pairs) CLOSE(a, b, 1e-9, label);
    const dm = desk.macd(cl, 12, 26, 9), sm = shared.macdSeries(cl, 12, 26, 9);
    CLOSE(lastNum(dm.line), lastNum(sm.line), 1e-9, 'MACD line');
    CLOSE(lastNum(dm.signal), lastNum(sm.signal), 1e-9, 'MACD signal');
    CLOSE(lastNum(dm.hist), lastNum(sm.hist), 1e-9, 'MACD histogram');
    const db = desk.bollinger(cl, 20, 2), sb = shared.bollingerSeries(cl, 20, 2);
    CLOSE(lastNum(db.upper), lastNum(sb.upper), 1e-9, 'Bollinger upper');
    CLOSE(lastNum(db.mid), lastNum(sb.mid), 1e-9, 'Bollinger mid');
    CLOSE(lastNum(db.lower), lastNum(sb.lower), 1e-9, 'Bollinger lower');
    const ds = desk.stochastic(d, 14, 3, 3), ss = shared.stochastic(c, 14, 3, 3);
    CLOSE(lastNum(ds.k), ss.k, 1e-9, 'Stochastic %K');
    CLOSE(lastNum(ds.d), ss.d, 1e-9, 'Stochastic %D');
  });

  test(`Intelligence Centre technical readings match server indicatorSnapshot (${f.name})`, () => {
    const c = f.rows, cl = c.map(x => x.c);
    const ohlc = c.map(x => ({ time: x.t, open: x.o, high: x.h, low: x.l, close: x.c }));
    const snap = indicatorSnapshot(ohlc, { volumeKind: 'unavailable', periodsPerYear: 252 });
    const w = M.tfTechnical(
      { tf: 'H1', candles: c, status: 'OK', reason: '', note: '', source: 'fixture' },
      { status: 'OK', quality: { note: '' }, reason: '', swings: [], events: [], orderBlocks: [], fvgs: [], liquidity: [], sweeps: [], range: { state: 'UNKNOWN', evidence: '' }, trend: 'UNKNOWN' }
    );
    assert.equal(w.usable, true);
    const of = (id) => w.readings.find(r => r.id === 'H1:' + id)?.value ?? null;
    const digits = (v) => (Math.abs(v) >= 100 ? 2 : Math.abs(v) >= 1 ? 4 : 5);
    const tol = (v, extra = 0) => 0.51 * 10 ** (-digits(v)) + extra;
    CLOSE(Number(of('ema20')), snap.movingAverages.ema[20], tol(snap.movingAverages.ema[20]), 'EMA20 printed value');
    CLOSE(Number(of('ema50')), snap.movingAverages.ema[50], tol(snap.movingAverages.ema[50]), 'EMA50 printed value');
    CLOSE(Number(of('ema200')), snap.movingAverages.ema[200], tol(snap.movingAverages.ema[200]), 'EMA200 printed value');
    assert.equal(of('rsi'), snap.momentum.rsi14.toFixed(1), 'RSI14 printed value');
    assert.match(of('macd'), /^hist /);
    CLOSE(w.raw.macdHist, snap.momentum.macd.histogram, 1e-9, 'MACD raw');
    CLOSE(Number(of('macd').slice(5)), snap.momentum.macd.histogram, 1e-3 * Math.max(1, Math.abs(snap.momentum.macd.histogram)), 'MACD histogram printed value');
    const atrs = atrSeries(ohlc, 14);
    CLOSE(w.raw.atrRatio, atrs.at(-1) / median(atrs, 100), 1e-9, 'ATR ratio');
    CLOSE(w.raw.ema20, snap.movingAverages.ema[20], 1e-9, 'EMA20 raw');
    CLOSE(w.raw.ema50, snap.movingAverages.ema[50], 1e-9, 'EMA50 raw');
    CLOSE(w.raw.ema200, snap.movingAverages.ema[200], 1e-9, 'EMA200 raw');
    CLOSE(w.raw.rsi, snap.momentum.rsi14, 1e-9, 'RSI14 raw');
    CLOSE(Number(of('stoch').match(/%K ([\d.-]+)/)[1]), snap.momentum.stochastic.k, 0.051, 'Stochastic %K printed');
    CLOSE(Number(of('roc').replace('%', '')), roc(ohlc, 10), 0.0051, 'ROC printed');
    assert.ok(Number.isFinite(lastNum(emaAligned(cl, 20))));
    assert.ok(Number.isFinite(lastNum(smaSeries(cl, 20))));
    assert.ok(Number.isFinite(lastNum(rsiSeries(cl, 14))));
    assert.ok(Number.isFinite(lastNum(macdSeries(cl, 12, 26, 9).hist)));
    assert.ok(Number.isFinite(lastNum(bollingerSeries(cl, 20, 2).mid)));
    assert.ok(Number.isFinite(atrSeries(ohlc, 14).at(-1)));
    assert.ok(Number.isFinite(momentum(ohlc, 10)));
  });
}

function median(line, n) {
  const v = line.slice(-n).filter(x => x != null).sort((a, b) => a - b);
  if (v.length < 20) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

test('insufficient history stays null everywhere — never padded or estimated', () => {
  const c = candles(12);
  const cl = c.map(x => x.c);
  const ohlc = c.map(x => ({ time: x.t, open: x.o, high: x.h, low: x.l, close: x.c }));
  assert.equal(lastNum(emaAligned(cl, 20) ?? []), null);
  assert.equal(lastNum(smaSeries(cl, 20) ?? []), null);
  assert.equal(lastNum(rsiSeries(cl, 14) ?? []), null);
  assert.equal(macdSeries(cl, 12, 26, 9), null);
  assert.equal(bollingerSeries(cl, 20, 2), null);
  assert.equal(atrSeries(ohlc, 14), null);
  assert.equal(stochastic(ohlc, 14, 3, 3), null);
  const short = candles(8), shortOhlc = short.map(x => ({ time: x.t, open: x.o, high: x.h, low: x.l, close: x.c }));
  assert.equal(momentum(shortOhlc, 10), null);
  assert.equal(roc(shortOhlc, 10), null);
  const snap = indicatorSnapshot(ohlc);
  assert.equal(snap.momentum.rsi14, null);
  assert.equal(snap.volatility.atr14, null);
  assert.equal(snap.movingAverages.ema[200], null);
});
