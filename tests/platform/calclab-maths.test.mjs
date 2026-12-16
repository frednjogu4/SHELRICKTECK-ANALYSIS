/*
 * Calculator Lab (src/calclab) — the calculations. Bundled with esbuild as Vite does.
 * Reference values are worked by hand (shown next to each assertion). Covers trading
 * maths, BUY / SELL risk-reward rules, sizing that refuses without a valid spec or a
 * verified rate, JPY pips, timestamped FX conversion, Fibonacci and pivots, the safe
 * formula parser, indicators against the shared Chart Desk engine, WMA / Williams %R /
 * HV / StdDev, swings with BOS / CHOCH, CSV validation and statistics, the scenario
 * test's lack of look-ahead, and the read-only paper-ledger reader.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'calclab-maths-'));
const entry = join(dir, 'entry.ts');
const src = (p) => JSON.stringify(join(root, p));
writeFileSync(entry, [
  `export * from ${src('src/calclab/registry.ts')};`,
  `export * from ${src('src/calclab/formula.ts')};`,
  `export * from ${src('src/calclab/decimal.ts')};`,
  `export * from ${src('src/calclab/indicators.ts')};`,
  `export * from ${src('src/calclab/structure.ts')};`,
  `export * from ${src('src/calclab/portfolio.ts')};`,
  `export * from ${src('src/calclab/paperhistory.ts')};`,
  `export { quoteState, specOf, appRate } from ${src('src/calclab/market.ts')};`,
  `export { CATEGORIES } from ${src('src/calclab/types.ts')};`,
  `export { fibLevels, pivots, FIB_RATIOS } from ${src('src/calclab/calculators/levels.ts')};`,
  `export { checkLevels, breakEvenWinRate } from ${src('src/calclab/calculators/risk.ts')};`,
  `export { pnlOf } from ${src('src/calclab/calculators/pnl.ts')};`,
  `export { runScenario } from ${src('src/calclab/calculators/scenario.ts')};`,
  `export * as CD from ${src('src/chartdesk/indicators.ts')};`,
  `export { PaperLedger, LEDGER_KEY } from ${src('src/paper/ledger.ts')};`
].join('\n'));
const out = join(dir, 'm.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const D = (x) => new M.Dec(x);
const NOW = Date.parse('2026-11-23T09:07:30Z');
const INST = [
  { symbol: 'XAU/USD', name: 'Gold spot', digits: 2, category: 'commodities', candles: true },
  { symbol: 'EUR/USD', name: 'Euro / US dollar', digits: 5, category: 'forex', candles: true },
  { symbol: 'USD/JPY', name: 'US dollar / Yen', digits: 3, category: 'forex', candles: true },
  { symbol: 'EUR/GBP', name: 'Euro / Pound', digits: 5, category: 'forex', candles: true },
  { symbol: 'GBP/USD', name: 'Pound / US dollar', digits: 5, category: 'forex', candles: true },
  { symbol: 'VOL 75', name: 'Volatility 75', digits: 2, category: 'synthetics', candles: true },
  { symbol: 'QUOTE/ONLY', name: 'No candles', digits: 2, category: 'indices', candles: false }
];
/** A deterministic random walk (seeded), closed candles only, hourly. */
function walk(n, { seed = 7, start = 2000, step = 3600, vol = false, t0 = Math.floor(NOW / 1000 / 3600) * 3600 - n * 3600 } = {}) {
  let a = seed >>> 0; const rnd = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const out = []; let p = start;
  for (let i = 0; i < n; i++) {
    const o = p, c = o + (rnd() - 0.48) * 6, h = Math.max(o, c) + rnd() * 3, l = Math.min(o, c) - rnd() * 3;
    out.push({ t: t0 + i * step, o, h, l, c, ...(vol ? { v: 100 + Math.floor(rnd() * 900) } : {}) }); p = c;
  }
  return out;
}
function ctx({ quotes = {}, series = {}, storage = null } = {}) {
  const by = new Map(INST.map((i) => [i.symbol, i]));
  return {
    now: NOW, formulas: [],
    instruments: () => INST, instrument: (s) => by.get(s) ?? null, spec: (s) => M.specOf(by.get(s) ?? null),
    quote: (s) => { const q = quotes[s]; if (!q) return { price: null, at: 0, state: 'UNAVAILABLE', provider: 'App price stream' }; return { price: q.price, at: q.at, state: M.quoteState(q.price, q.at, NOW), provider: 'App price stream' }; },
    series: (s, tf) => {
      const k = `${s}|${tf}`;
      if (!(k in series)) return { tf, status: 'LOADING', closed: [], forming: null, source: null, fetchedAt: null, reason: null, rejected: 0, gaps: 0, lastCloseEnd: null, refreshFailed: null, derived: null };
      const v = series[k];
      if (typeof v === 'string') return { tf, status: 'UNAVAILABLE', closed: [], forming: null, source: null, fetchedAt: null, reason: v, rejected: 0, gaps: 0, lastCloseEnd: null, refreshFailed: null, derived: null };
      return { tf, status: 'OK', closed: v, forming: null, source: 'Test feed', fetchedAt: NOW - 1000, reason: null, rejected: 0, gaps: 0, lastCloseEnd: v.length ? v[v.length - 1].t + 3600 : null, refreshFailed: null, derived: null };
    },
    paperHistory: () => M.readPaperHistory(storage)
  };
}
const run = (id, over = {}, c = ctx()) => { const def = M.calcById(id); assert.ok(def, id); return def.compute({ ...M.defaults(def), ...over }, c); };
const head = (r) => r.results[0]?.value;
const row = (r, label) => r.results.find((x) => x.label.startsWith(label))?.value;
const stepVal = (r) => Number((r.steps.find((s) => s.startsWith('Value on that candle')) || '').match(/= ([−\-0-9.,]+)/)[1].replace(/,/g, '').replace('−', '-'));

/* ---------------- registry ---------------- */
test('registry: 45 calculators across the 12 categories, unique ids and versioned formulas', () => {
  assert.equal(M.CALCULATORS.length, 45);
  assert.equal(M.CATEGORIES.length, 12);
  assert.equal(new Set(M.CALCULATORS.map((c) => c.id)).size, 45);
  for (const cat of M.CATEGORIES) assert.ok(M.calcsIn(cat.id).length >= 1, cat.id);
  for (const c of M.CALCULATORS) assert.match(c.version, new RegExp(`^${c.id}@\\d+$`), c.id);
  assert.equal(M.CALCLAB_VERSION, 'calclab-1.0.0');
  assert.ok(M.searchCalcs('fib').some((c) => c.id === 'fibonacci'));
  assert.ok(M.searchCalcs('williams').some((c) => c.id === 'ind-williams'));
  /* every calculator handles its defaults without throwing — no data means PENDING or a stated error */
  for (const c of M.CALCULATORS) {
    const r = c.compute(M.defaults(c), ctx());
    assert.ok(r.ok || r.pending || r.errors.length, c.id);
    if (r.ok) assert.ok(r.formula.length && r.results.length && r.rounding, `${c.id} shows formula, result and rounding`);
  }
});

/* ---------------- trading maths ---------------- */
test('trading maths: reference values, decimal-safe and with steps', () => {
  assert.equal(head(run('pct-change', { from: '100', to: '92' })), '-8.0000%'); /* (92−100)/100 */
  assert.equal(head(run('pct-change', { from: '0.1', to: '0.3', dp: '6' })), '+200.000000%'); /* exact in Decimal */
  assert.match(run('pct-change', { from: '0', to: '5' }).errors.join(' '), /./, 'division by zero is refused');
  const pp = run('pips-points', { value: '0.0025', from: 'price', pip: '0.0001' });
  assert.equal(head(pp), '25.0000'); assert.equal(pp.results[0].label, 'Pips'); assert.equal(row(pp, 'Points'), '250.0000');
  assert.equal(head(run('pips-points', { value: '0.25', from: 'price', pip: '0.01', point: '0.001' })), '25.0000', 'JPY pip 0.01');
  assert.equal(head(run('basis-points')), '+25.00');
  assert.equal(head(run('compounded-change')), '+3.3523%');
  assert.equal(head(run('annualised-return')), '+25.8355%');
  assert.equal(head(run('weighted-average')), '2,344.9900');
  const r = run('pct-change', { from: '100', to: '92' });
  assert.ok(r.steps.length && r.formula.length && r.inputs.length);
  assert.equal(M.runFormula('0.1 + 0.2', '').value.toString(), '0.3', 'decimal-safe, not 0.30000000000000004');
});

/* ---------------- risk / reward ---------------- */
test('risk / reward: BUY and SELL reference values and direction rules', () => {
  const buy = run('risk-reward', { dir: 'BUY', entry: '2350', sl: '2338', tp: '2380' });
  assert.ok(buy.ok);
  assert.equal(head(buy), '2.50 : 1'); /* 30 / 12 */
  assert.match(row(buy, 'Simulated loss'), /100\.00 USD/); /* 1% of 10 000 */
  assert.match(row(buy, 'Simulated gain'), /250\.00 USD/);
  assert.equal(row(buy, 'Break-even win rate'), '28.57%'); /* 1 / 3.5 */
  const sell = run('risk-reward', { dir: 'SELL', entry: '2350', sl: '2362', tp: '2320' });
  assert.ok(sell.ok); assert.equal(head(sell), '2.50 : 1');
  assert.match(run('risk-reward', { dir: 'BUY', entry: '2350', sl: '2360', tp: '2380' }).errors.join(' '), /BUY, the stop-loss must be below/);
  assert.match(run('risk-reward', { dir: 'BUY', entry: '2350', sl: '2338', tp: '2340' }).errors.join(' '), /BUY, the take-profit must be above/);
  assert.match(run('risk-reward', { dir: 'SELL', entry: '2350', sl: '2340', tp: '2320' }).errors.join(' '), /SELL, the stop-loss must be above/);
  assert.match(run('risk-reward', { dir: 'SELL', entry: '2350', sl: '2362', tp: '2360' }).errors.join(' '), /SELL, the take-profit must be below/);
  assert.equal(M.checkLevels('BUY', D(1), D(0.9), D(1.2)), null);
  assert.equal(M.breakEvenWinRate(D(1)).toString(), '50');
  assert.match(buy.interpretation, /Hypothetical/);
});

/* ---------------- sizing ---------------- */
test('position sizing: standard spec, rounding down, refusal without a spec or a verified rate', () => {
  const eu = run('position-size');
  assert.ok(eu.ok, eu.errors.join(' '));
  assert.equal(head(eu), '0.33 lots'); /* 100 USD ÷ (0.003 × 100 000) = 0.333… → 0.33 */
  assert.equal(row(eu, 'Risk amount'), '100.00 USD');
  assert.match(row(eu, 'Loss at stop'), /99\.00 USD/); /* never more than the risk amount */
  assert.match(row(eu, 'Pip value per 1.00 lot'), /10\.0000 USD/);
  assert.ok(eu.quality.assumptions.some((a) => /app standard table/.test(a)));
  /* synthetic: no spec — refused, with the reason */
  const syn = run('position-size', { sym: 'VOL 75', entry: '400', sl: '390' });
  assert.equal(syn.ok, false); assert.match(syn.errors.join(' '), /No contract specification is available for VOL 75/);
  /* the user's broker spec works and is labelled */
  const cus = run('position-size', { sym: 'VOL 75', entry: '400', sl: '390', specMode: 'custom', cUnits: '1', cPip: '0.01', cCcy: 'USD' });
  assert.ok(cus.ok, cus.errors.join(' ')); assert.equal(head(cus), '10.00 lots'); /* 100 ÷ (10 × 1) */
  assert.ok(cus.quality.assumptions.some((a) => /USER-SUPPLIED/.test(a)));
  /* EUR/GBP in a USD account needs a verified GBP→USD rate */
  const eg = run('position-size', { sym: 'EUR/GBP', entry: '0.85000', sl: '0.84800' });
  assert.equal(eg.ok, false); assert.match(eg.errors.join(' '), /No verified GBP→USD rate/);
  const egLive = run('position-size', { sym: 'EUR/GBP', entry: '0.85000', sl: '0.84800' }, ctx({ quotes: { 'GBP/USD': { price: 1.25, at: NOW - 5000 } } }));
  assert.ok(egLive.ok); assert.equal(head(egLive), '0.40 lots'); /* 100 ÷ (0.002 × 100 000 × 1.25) */
  const egStale = run('position-size', { sym: 'EUR/GBP', entry: '0.85000', sl: '0.84800' }, ctx({ quotes: { 'GBP/USD': { price: 1.25, at: NOW - 10 * 60_000 } } }));
  assert.equal(egStale.ok, false, 'a STALE quote is never used as a rate');
});

/* ---------------- pips & currency ---------------- */
test('pip value and FX conversion: JPY pips, verified timestamped rates only', () => {
  const jpy = run('pip-value', { sym: 'USD/JPY', lots: '1', pips: '10', price: '151.250' });
  assert.ok(jpy.ok, jpy.errors.join(' '));
  assert.match(head(jpy), /66\.12 USD/); /* 10 × 0.01 × 100 000 JPY = 10 000 JPY ÷ 151.25 */
  const none = run('pip-value', { sym: 'USD/JPY', price: '' });
  assert.ok(!/\d/.test(String(head(none) ?? 'UNAVAILABLE')) || none.ok === false || /UNAVAILABLE/.test(head(none)), 'no price: never a fabricated number');
  const noRate = run('fx-convert');
  assert.equal(noRate.ok, false); assert.match(noRate.errors.join(' '), /No verified EUR→USD rate/);
  const live = run('fx-convert', {}, ctx({ quotes: { 'EUR/USD': { price: 1.0850, at: NOW - 3000 } } }));
  assert.ok(live.ok); assert.match(head(live), /1,085\.00/);
  assert.ok(live.sources.some((s) => s.status === 'LIVE' && s.at === NOW - 3000), 'rate source and timestamp shown');
  const inv = run('fx-convert', { from: 'USD', to: 'EUR' }, ctx({ quotes: { 'EUR/USD': { price: 1.25, at: NOW - 60_000 } } }));
  assert.ok(inv.ok); assert.match(head(inv), /800\.00/); /* 1000 ÷ 1.25, DELAYED is allowed and labelled */
  assert.ok(inv.sources.some((s) => s.status === 'DELAYED'));
  const user = run('fx-convert', { rateMode: 'manual', rate: '1.1' });
  assert.ok(user.ok); assert.ok(user.sources.some((s) => /USER-SUPPLIED/.test(s.provider)));
  assert.equal(M.quoteState(1, NOW - 15_000, NOW), 'LIVE'); assert.equal(M.quoteState(1, NOW - 120_000, NOW), 'DELAYED');
  assert.equal(M.quoteState(1, NOW - 120_001, NOW), 'STALE'); assert.equal(M.quoteState(null, NOW, NOW), 'UNAVAILABLE');
});

/* ---------------- P&L ---------------- */
test('P&L simulator: gross, spread, net and break-even', () => {
  const r = run('pnl-sim');
  assert.ok(r.ok, r.errors.join(' '));
  assert.equal(head(r), '+122.00 USD'); /* (2362.5 − 2350) × 10 oz = 125, spread 0.30 × 10 = 3 */
  const p = M.pnlOf({ dir: 'SELL', start: D(100), close: D(90), qty: D(2), mult: D(1), spread: D(0.5), fees: D(1), rate: D(1) });
  assert.equal(p.gross.toString(), '20'); assert.equal(p.net.toString(), '18'); /* 20 − 0.5 × 2 − 1 */
  assert.equal(p.breakEven.toString(), '99'); /* SELL: 100 − (0.5 + 1 ÷ 2) */
});

/* ---------------- Fibonacci & pivots ---------------- */
test('Fibonacci levels and pivot formulas match worked values', () => {
  assert.deepEqual([...M.FIB_RATIOS], ['0', '0.236', '0.382', '0.5', '0.618', '0.786', '1', '1.272', '1.618', '2', '2.618']);
  const up = M.fibLevels('retracement', D(2400), D(2300), true).map((l) => l.price.toString());
  assert.deepEqual(up, ['2400', '2376.4', '2361.8', '2350', '2338.2', '2321.4', '2300', '2272.8', '2238.2', '2200', '2138.2']);
  const dn = M.fibLevels('retracement', D(2400), D(2300), false).map((l) => l.price.toString());
  assert.equal(dn[4], '2361.8'); /* 2300 + 61.8 */
  assert.equal(M.fibLevels('extension', D(2400), D(2300), true)[8].price.toString(), '2461.8');
  assert.deepEqual(M.fibLevels('projection', D(2400), D(2300), true, D(2350)).slice(0, 4).map((l) => l.price.toString()), ['2350', '2373.6', '2388.2', '2400']);
  assert.equal(M.fibLevels('expansion', D(2400), D(2300), true)[6].price.toString(), '2500');
  const fib = run('fibonacci', { ref: '2340' });
  assert.ok(fib.ok); assert.equal(head(fib), '61.8% @ 2,338.20');
  const H = D('2368.40'), L = D('2331.10'), C = D('2355.70');
  const pv = (m) => Object.fromEntries(M.pivots(m, H, L, C).map((x) => [x.label, x.price.toFixed(4)]));
  assert.equal(pv('standard').P, '2351.7333'); assert.equal(pv('standard').R1, '2372.3667'); assert.equal(pv('standard').S1, '2335.0667');
  assert.equal(pv('fibonacci').R1, '2365.9819'); /* P + 0.382 × 37.3 */
  assert.equal(pv('woodie').P, '2352.7250'); /* (H + L + 2C) ÷ 4 */
  assert.equal(pv('camarilla').R4, '2376.2150'); /* C + 1.1 × (H − L) ÷ 2 */
  assert.equal(pv('camarilla').S3, '2345.4425'); /* C − 1.1 × (H − L) ÷ 4 */
});

/* ---------------- formula builder ---------------- */
test('formula builder: safe parser rejects code, evaluates arithmetic exactly', () => {
  const bad = ['constructor.constructor("alert(1)")()', 'process.exit(1)', 'a; b', '"x"', "'x'", 'x => x', 'a[0]', 'Math.max(1,2)', 'alert(1)', 'require("fs")', '`x`', 'a = 1', '1 && 2', '__proto__', 'this', 'globalThis', 'eval(1)', 'Function(1)'];
  for (const e of bad) assert.throws(() => M.runFormula(e, ''), M.FormulaError, e);
  const r = M.runFormula('balance * risk_pct / 100 / (stop_pips * pip_value)', 'balance = 10000\nrisk_pct = 1\nstop_pips = 25\npip_value = 10');
  assert.equal(r.value.toString(), '0.4');
  assert.equal(M.runFormula('max(2, 3) ^ 2 + sqrt(16) - abs(-1)', '').value.toString(), '12');
  assert.equal(M.runFormula('round(pi, 4)', '').value.toString(), '3.1416');
  assert.throws(() => M.runFormula('1 / 0', ''), M.FormulaError);
  assert.throws(() => M.runFormula('2 ^ 5000', ''), M.FormulaError);
  assert.throws(() => M.runFormula('('.repeat(60) + '1' + ')'.repeat(60), ''), M.FormulaError);
  assert.throws(() => M.runFormula('1+'.repeat(300) + '1', ''), M.FormulaError);
  assert.throws(() => M.runFormula('unknown_var + 1', ''), M.FormulaError);
  const calc = run('formula', { expr: 'constructor.constructor("x")()' });
  assert.equal(calc.ok, false); assert.match(calc.errors.join(' '), /not allowed/);
});

/* ---------------- indicators ---------------- */
test('indicators match the shared Chart Desk engine and refuse insufficient history', () => {
  const b = walk(300);
  const c = ctx({ series: { 'XAU/USD|H1': b } });
  const closes = b.map((x) => x.c), last = (l) => l[l.length - 1];
  const cases = [
    ['ind-sma', {}, last(M.CD.sma(closes, 20))],
    ['ind-ema', {}, last(M.CD.ema(closes, 20))],
    ['ind-rsi', {}, last(M.CD.rsi(closes, 14))],
    ['ind-atr', {}, last(M.CD.atr(b, 14))],
    ['ind-macd', {}, last(M.CD.macd(closes, 12, 26, 9).line)],
    ['ind-cci', {}, last(M.CD.cci(b, 20))],
    ['ind-adx', {}, last(M.CD.adx(b, 14).adx)],
    ['ind-roc', {}, last(M.CD.roc(closes, 12))],
    ['ind-bb', {}, last(M.CD.bollinger(closes, 20, 2).mid)]
  ];
  for (const [id, over, ref] of cases) {
    const r = run(id, over, c);
    assert.ok(r.ok, `${id}: ${r.errors.join(' ')}`);
    assert.ok(Number.isFinite(ref), id);
    assert.ok(Math.abs(stepVal(r) - ref) < 1e-3, `${id} ${stepVal(r)} vs Chart Desk ${ref}`);
    assert.match(r.interpretation, /Measurement only — not a signal\./);
    assert.ok(r.results.some((x) => x.label === 'Previous value'));
    assert.ok(r.chart && r.sources?.length);
  }
  const short = run('ind-rsi', {}, ctx({ series: { 'XAU/USD|H1': b.slice(0, 10) } }));
  assert.equal(short.ok, false); assert.match(short.errors.join(' '), /Insufficient history: 10 closed 1H candles, 16 required/);
  const loading = run('ind-rsi', {}, ctx());
  assert.equal(loading.ok, false); assert.ok(loading.pending);
  const down = run('ind-rsi', {}, ctx({ series: { 'XAU/USD|H1': 'Feed down.' } }));
  assert.match(down.errors.join(' '), /UNAVAILABLE: Feed down\. Nothing is computed from substitute data/);
  const noCandles = run('ind-rsi', { sym: 'QUOTE/ONLY' }, c);
  assert.match(noCandles.errors.join(' '), /no candle history/);
  /* VWMA only with volume */
  const vw = run('ind-vwma', {}, c);
  assert.equal(vw.ok, false); assert.match(vw.errors.join(' '), /VWMA needs provider volume/);
  const bv = walk(300, { vol: true });
  const vok = run('ind-vwma', {}, ctx({ series: { 'XAU/USD|H1': bv } }));
  assert.ok(vok.ok);
  const w = bv.slice(-20); const ref = w.reduce((a, x) => a + x.c * x.v, 0) / w.reduce((a, x) => a + x.v, 0);
  assert.ok(Math.abs(stepVal(vok) - ref) < 1e-3);
});

test('lab-only indicators: WMA, Williams %R, StdDev and HV reference values', () => {
  assert.deepEqual(M.wma([1, 2, 3, 4], 3).map((x) => (x === null ? null : +x.toFixed(6))), [null, null, 2.333333, 3.333333]); /* (1+4+9)/6, (2+6+12)/6 */
  const bars = [{ h: 10, l: 5, c: 8 }, { h: 12, l: 6, c: 7 }, { h: 11, l: 4, c: 10 }];
  assert.equal(M.williamsR(bars, 3)[2], (-100 * (12 - 10)) / (12 - 4)); /* −25 */
  assert.equal(M.williamsR(bars, 3)[1], null);
  assert.equal(M.stdev([2, 4, 4, 4, 5, 5, 7, 9], 8)[7], 2); /* population σ */
  const hv = M.historicalVol([100, 101, 100, 101, 100], 4, 252)[4];
  const r1 = Math.log(1.01), r2 = Math.log(100 / 101); const m = (2 * r1 + 2 * r2) / 4;
  const sd = Math.sqrt(((r1 - m) ** 2 * 2 + (r2 - m) ** 2 * 2) / 3);
  assert.ok(Math.abs(hv - sd * Math.sqrt(252) * 100) < 1e-9);
  assert.equal(M.periodsPerYear(3600, false), 252 * 24); assert.equal(M.periodsPerYear(86400, true), 365);
  const c = ctx({ series: { 'XAU/USD|H1': walk(300) } });
  for (const id of ['ind-wma', 'ind-williams', 'ind-stdev', 'ind-hv', 'ind-atrpct', 'ind-psar', 'ind-stoch', 'ind-momentum', 'ind-ma-align']) assert.ok(run(id, {}, c).ok, id);
});

/* ---------------- structure ---------------- */
test('structure: swings, HH / HL labels, BOS then CHOCH, measured separately from interpretation', () => {
  /* hand-made path: up-leg with a higher high (BOS up), then a break of the last swing low (CHOCH down) */
  const closes = [10, 12, 14, 13, 12, 13, 15, 17, 16, 15, 16, 18, 20, 19, 17, 15, 13, 11, 10, 9, 8];
  const b = closes.map((c, i) => ({ t: 1_700_000_000 + i * 3600, o: c, h: c + 0.5, l: c - 0.5, c }));
  const sw = M.findSwings(b, 2);
  assert.deepEqual(sw.map((s) => `${s.kind}${s.i}:${s.label}`), ['H2:H', 'L4:L', 'H7:HH', 'L9:HL', 'H12:HH']);
  const ev = M.structureEvents(b, sw, 2);
  assert.deepEqual(ev.events.map((e) => `${e.kind}-${e.dir}@${e.i}`), ['BOS-UP@6', 'BOS-UP@11', 'CHOCH-DOWN@16'] /* the HL at i 9 is 14.5: the close of 13 at i 16 is the first below it */);
  assert.equal(ev.trend, 'DOWN');
  /* a swing is used only after its k right-hand candles closed — no look-ahead */
  for (const e of ev.events) assert.ok(e.swingI + 2 <= e.i);
  assert.deepEqual(M.labelSequence([2310, 2352, 2328, 2371, 2345, 2398], false).map((x) => x.label), ['L', 'H', 'HL', 'HH', 'HL', 'HH']);
  const manual = run('structure', { src: 'manual' });
  assert.ok(manual.ok, manual.errors.join(' '));
  const cand = run('structure', {}, ctx({ series: { 'XAU/USD|H1': walk(300) } }));
  assert.ok(cand.ok, cand.errors.join(' '));
  assert.match(cand.interpretation, /rule-based/i);
});

/* ---------------- portfolio ---------------- */
test('portfolio: CSV validation and statistics', () => {
  const bad = M.parseTradesCsv('when,amount\n2026-01-01,5');
  assert.equal(bad.rows.length, 0); assert.match(bad.errors[0], /must contain a “date” column/);
  const mixed = M.parseTradesCsv('date,instrument,pnl,r\n2026-10-01,XAU/USD,100,1\nnot-a-date,XAU/USD,5,1\n2026-10-03,XAU/USD,abc,1\n2026-10-02,EUR/USD,-50,-1\n2026-10-04,EUR/USD,=cmd(),1');
  assert.equal(mixed.rows.length, 2);
  assert.equal(mixed.errors.length, 3, mixed.errors.join(' | '));
  assert.equal(mixed.rows[0].instrument, 'XAU/USD'); assert.equal(mixed.rows[1].pnl.toString(), '-50', 'sorted by date');
  const s = M.perfStats([{ pnl: D(100), r: 1 }, { pnl: D(-50), r: -1 }, { pnl: D(-25), r: -0.5 }, { pnl: D(200), r: 2 }], D(1000));
  assert.equal(s.net.toString(), '225'); assert.equal(s.winRate, 50);
  assert.equal(s.profitFactor.toString(), '4'); /* 300 ÷ 75 */
  assert.equal(s.expectancy.toString(), '56.25');
  assert.equal(s.maxDd.toString(), '75'); /* 1100 → 1025 */
  assert.equal(s.longestLoss, 2); assert.equal(s.avgR, 0.375);
  const perf = run('performance');
  assert.ok(perf.ok); assert.equal(head(perf), '+222.30');
  assert.ok([perf.interpretation, ...perf.quality.limitations, ...perf.quality.assumptions].join(' ').match(/SAMPLE|sample/));
});

/* ---------------- scenario ---------------- */
test('scenario test: no look-ahead, costs applied, open trades not counted', () => {
  const b = walk(900, { seed: 11 });
  const cfg = { rule: 'ema-cross', side: 'both', fast: 10, slow: 30, rsiN: 14, rsiLo: 30, rsiHi: 70, brk: 20, atrN: 14, slAtr: 1.5, tpAtr: 3, maxBars: 48, costPx: 0.4 };
  const full = M.runScenario(b, cfg);
  assert.ok(full.length >= 5, `trades ${full.length}`);
  const cut = 600, part = M.runScenario(b.slice(0, cut), cfg);
  const closedBefore = full.filter((t) => t.i1 < cut);
  assert.deepEqual(part.slice(0, closedBefore.length), closedBefore, 'later candles never change earlier trades');
  /* changing the future does not change the past */
  const altered = b.map((x, i) => (i >= cut ? { ...x, o: x.o * 1.1, h: x.h * 1.1, l: x.l * 1.1, c: x.c * 1.1 } : x));
  assert.deepEqual(M.runScenario(altered, cfg).filter((t) => t.i1 < cut - 1).slice(0, 3), closedBefore.slice(0, 3));
  for (const t of full) { assert.ok(t.i0 >= 1 && t.i1 >= t.i0); assert.equal(t.entry, b[t.i0].o + t.dir * 0.2, 'fills at the next open plus half the cost'); }
  const calc = run('scenario', {}, ctx({ series: { 'XAU/USD|H1': b } }));
  assert.ok(calc.ok, calc.errors.join(' '));
  assert.match([calc.interpretation, ...calc.quality.limitations].join(' '), /future|Strategy Backtesting Lab/i);
});

/* ---------------- paper history ---------------- */
test('paper history is read-only, current epoch only, and refused when the chain is broken', () => {
  const m = new Map(); let writes = 0;
  const st = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } };
  const clock = { now: Date.UTC(2026, 11, 16, 10, 0, 0) };
  const L = new M.PaperLedger({ storage: st, now: () => clock.now, rate: () => null, digits: (s) => (s === 'XAUUSD' ? 2 : 5) }, 10_000);
  const q = (price) => ({ symbol: 'XAUUSD', price, at: clock.now, state: 'LIVE', provider: 'test feed' });
  const r = L.createScenario({ symbol: 'XAUUSD', timeframe: 'M15', dir: 'BUY', entryMode: 'MARKET', entry: 2000, stop: 1990, target: 2020, lots: 0.1, description: 'Test', evidence: 'Synthetic', expiryHours: 24 }, q(2000), { spreadPips: 0, slippagePips: 0, commissionPerLot: 0 }, { origin: 'MANUAL', conditions: 'c' });
  assert.ok(r.ok, JSON.stringify(r));
  clock.now += 60_000; assert.ok(L.close(r.value.id, q(2005)).ok);
  const ro = { getItem: (k) => st.getItem(k), setItem: () => { writes++; }, removeItem: () => { writes++; } };
  const got = M.readPaperHistory(ro);
  assert.ok(got.ok, got.reason); assert.equal(got.trades.length, 1);
  assert.equal(got.trades[0].pnl, 50); /* 5 × 10 oz */
  assert.equal(got.trades[0].r, 0.5); /* 5 ÷ 10 */
  assert.equal(writes, 0, 'never writes');
  const doc = JSON.parse(st.getItem(M.LEDGER_KEY)); doc.events[0].payload = { ...doc.events[0].payload, tampered: true };
  const broken = M.readPaperHistory({ getItem: () => JSON.stringify(doc) });
  assert.equal(broken.ok, false); assert.match(broken.reason, /failed its audit-chain check at record 1/);
  assert.equal(M.readPaperHistory({ getItem: () => null }).ok, false);
  const src = run('performance', { src: 'paper' }, ctx({ storage: ro }));
  assert.ok(src.ok, src.errors.join(' ')); assert.ok(JSON.stringify(src).match(/PAPER \/ SIMULATED/));
});

/* ---------------- static safety ---------------- */
test('static safety: no order paths, no eval, no forbidden imports in src/calclab', () => {
  const files = ['decimal.ts', 'types.ts', 'core.ts', 'market.ts', 'series.ts', 'indicators.ts', 'structure.ts', 'portfolio.ts', 'paperhistory.ts', 'formula.ts', 'registry.ts', 'store.ts', 'styles.ts', 'Chart.tsx', 'export.ts', 'CalcLab.tsx', 'mount.tsx',
    'calculators/math.ts', 'calculators/risk.ts', 'calculators/pnl.ts', 'calculators/levels.ts', 'calculators/indicators.ts', 'calculators/volatility.ts', 'calculators/structure.ts', 'calculators/portfolio.ts', 'calculators/scenario.ts', 'calculators/formula.ts'];
  for (const f of files) {
    const s = readFileSync(join(root, 'src/calclab', f), 'utf8');
    assert.ok(!/\beval\s*\(|new\s+Function\s*\(|\bFunction\s*\(/.test(s), `${f}: no eval`);
    assert.ok(!/from\s+['"][^'"]*(bridge|derivws|\/manual\/|sniper)[^'"]*['"]/.test(s), `${f}: forbidden import`);
    assert.ok(!/fetch\s*\(|XMLHttpRequest|WebSocket/.test(s), `${f}: no direct network`);
    assert.ok(!/\/api\/(order|trade|mt5\/order)|placeOrder|sendOrder|order_send/i.test(s), `${f}: no order path`);
  }
  const ui = readFileSync(join(root, 'src/calclab/CalcLab.tsx'), 'utf8');
  const labels = [...ui.matchAll(/<button[^>]*>([^<{]+)</g)].map((x) => x[1].trim()).filter(Boolean);
  for (const l of labels) assert.ok(!/\b(buy|sell|place|execute|submit|order)\b/i.test(l), `button label: ${l}`);
});
