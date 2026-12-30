/*
 * ATR (14) risk plan on the Signal Analyzer chart (owner request 30 Dec 2026): an ATR pane at the end of the chart,
 * ATR stop-loss and 2R target references at the right edge of the price pane, and a plan strip under the chart with
 * ATR (14), entry reference, stop distance, stop loss, target, planned risk and position size.
 * Reference only: nothing here places, modifies or closes an order. No network is used; candles are stubs.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { analyzeTimeframe } from '../../server/lib/analyzer.js';
import { atr as wilderAtr } from '../../server/lib/indicators.js';
import { positionSize } from '../../src/signalreview.js';
import { buildAnalysis, indicatorSeries, atrRiskPlan, SA_ATR_MULTIPLIERS, SA_ATR_DEFAULT_MULTIPLIER, SA_ATR_NOTICE } from '../../src/signalanalyzermodel.js';
import { mountSignalAnalyzer } from '../../src/signalanalyzer.js';

const root = new URL('../../', import.meta.url);
const html = readFileSync(new URL('index.html', root), 'utf8');
const NOW = Date.UTC(2026, 11, 15, 9, 0, 0);
const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));

function series(count, gran, { nowMs = NOW, bearish = false } = {}) {
  let step = 0.0009, drift = 0.00004; if (bearish) { step = -step; drift = -drift; }
  const end = Math.floor(nowMs / 1000 / gran) * gran, out = []; let p = 1.08;
  for (let i = count - 1; i >= 0; i--) {
    const o = p, c = p + Math.sin(i / 5) * step + drift, w = Math.abs(step) / 3;
    out.push({ time: end - i * gran, open: o, high: Math.max(o, c) + w, low: Math.min(o, c) - w, close: c }); p = c;
  }
  return out;
}
const analysisOf = (candles, nowMs = NOW) => buildAnalysis({ symbol: 'EUR/USD', timeframe: 'H1', history: { source: 'Deriv public candles', candles }, analyze: analyzeTimeframe, nowMs });
const near = (a, b, eps = 1e-12) => Math.abs(a - b) <= eps;

test('the chart\'s ATR (14) is the shared Wilder ATR, not a second calculation', () => {
  const candles = series(400, 3600);
  const ind = indicatorSeries(candles);
  assert.equal(ind.atr.length, candles.length);
  assert.equal(ind.atr[12], null, 'no ATR before 14 candles');
  for (const i of [13, 100, 399]) assert.ok(near(ind.atr[i], wilderAtr(candles.slice(0, i + 1), 14)), 'ATR at ' + i);
  const a = analysisOf(candles);
  /* the newest row is still forming at NOW, so the chart ends at the last CLOSED candle and its ATR */
  assert.equal(a.chart.at(-1).t / 1000, candles.at(-2).time);
  assert.ok(near(a.chart.at(-1).atr, wilderAtr(candles.slice(0, -1), 14)), 'last chart point carries the closed-candle ATR');
});

test('BUY plan: stop = entry − ATR × multiple, 2R target, planned risk and position size from the review ticket rule', () => {
  const a = analysisOf(series(400, 3600));
  const last = a.chart.at(-1);
  const plan = atrRiskPlan({ analysis: a, side: 'BUY', multiplier: 1.5, balance: 1000, riskPct: 1, contractSize: 100000 });
  assert.equal(plan.status, 'READY');
  assert.equal(plan.planned, true); assert.deepEqual(plan.sides, ['BUY']);
  assert.ok(near(plan.atr, last.atr)); assert.ok(near(plan.entry, last.c));
  assert.ok(near(plan.stopDistance, last.atr * 1.5));
  assert.equal(plan.levels.length, 1);
  assert.ok(near(plan.levels[0].stop, last.c - last.atr * 1.5));
  assert.ok(near(plan.levels[0].target, last.c + last.atr * 3));
  assert.deepEqual(plan.size, positionSize({ balance: 1000, riskPct: 1, stopDistance: last.atr * 1.5, contractSize: 100000 }));
  assert.equal(plan.size.riskAmount, 10);
  assert.ok(plan.size.lots * 100000 <= plan.size.units, 'lots are rounded down: never above the planned risk');
});

test('SELL plan puts the stop above and the target below; no decision shows both sides as references', () => {
  const a = analysisOf(series(400, 3600, { bearish: true }));
  const sell = atrRiskPlan({ analysis: a, side: 'SELL', multiplier: 2 });
  assert.deepEqual(sell.levels.map((l) => l.side), ['SELL']);
  assert.ok(sell.levels[0].stop > sell.entry && sell.levels[0].target < sell.entry);
  const both = atrRiskPlan({ analysis: a, side: null });
  assert.equal(both.planned, false);
  assert.deepEqual(both.levels.map((l) => l.side), ['BUY', 'SELL']);
  assert.equal(both.multiplier, SA_ATR_DEFAULT_MULTIPLIER);
  assert.equal(atrRiskPlan({ analysis: a, multiplier: 7 }).multiplier, SA_ATR_DEFAULT_MULTIPLIER, 'only the offered multiples are used');
});

test('missing inputs are asked for, never assumed; unusable data shows no levels at all', () => {
  const a = analysisOf(series(400, 3600));
  const noBalance = atrRiskPlan({ analysis: a, side: 'BUY', riskPct: 1 });
  assert.equal(noBalance.status, 'NEEDS_INPUT'); assert.equal(noBalance.size, null);
  assert.match(noBalance.reason, /Enter the account balance and risk %/);
  assert.ok(noBalance.levels.length, 'ATR levels still show without a balance');
  assert.match(atrRiskPlan({ analysis: a, side: 'BUY', balance: 1000, riskPct: 9 }).reason, /between 0.01 and 5/);
  const stale = analysisOf(series(400, 3600, { nowMs: NOW - 3 * 86400e3 }));
  assert.equal(atrRiskPlan({ analysis: stale, side: 'BUY', balance: 1000, riskPct: 1 }).status, 'UNAVAILABLE');
  const invalid = analysisOf(series(300, 3600).map((c, i) => (i === 150 ? { ...c, high: c.low - 0.01 } : c)));
  assert.equal(atrRiskPlan({ analysis: invalid, balance: 1000, riskPct: 1 }).status, 'UNAVAILABLE');
  assert.equal(atrRiskPlan({ analysis: null }).status, 'UNAVAILABLE');
  assert.deepEqual(SA_ATR_MULTIPLIERS, [1, 1.5, 2, 2.5, 3]);
});

/* ------------------------------------------------------------------ mounted page */
function mount({ side = 'BUY', candles = null, storage = null } = {}) {
  const start = html.indexOf('<section class="view" id="view-signals"');
  const dom = new JSDOM(`<body>${html.slice(start, html.indexOf('<!-- ======= SNIPER ALERTS ======= -->', start))}</body>`, { url: 'http://127.0.0.1:4100/app' });
  const doc = dom.window.document;
  Object.defineProperty(doc, 'hidden', { configurable: true, get: () => false });
  const bear = side === 'SELL';
  const reading = { symbol: 'EUR/USD', signal: side, confidence: 72, entry: 1.1, stop_loss: bear ? 1.105 : 1.095, tp1: bear ? 1.09 : 1.11, tp2: bear ? 1.08 : 1.12,
    aster: { publishable: true }, votes: '', bias: bear ? 'BEARISH' : 'BULLISH', source: 'Deriv public candles', tf: 'MTF', latest_candle_time: NOW / 1000 - 90 };
  const controller = mountSignalAnalyzer({
    root: doc.getElementById('signalAnalyzer'), instruments: [{ s: 'EUR/USD', n: 'Euro' }],
    scan: async () => [reading],
    candles: async (s, g) => (candles ? candles() : { source: 'Deriv public candles', candles: series(400, g, { bearish: bear }) }),
    analyze: analyzeTimeframe, request: async () => ({ ok: true, status: 200, json: async () => ({ ok: true, signals: [] }) }),
    now: () => NOW, storage, timers: { setInterval: () => 1, clearInterval: () => {} }
  });
  const q = (k) => doc.querySelector(`[data-sa="${k}"]`);
  const type = (k, v) => { q(k).value = v; q(k).dispatchEvent(new dom.window.Event('input', { bubbles: true })); };
  const choose = (v) => { q('atrMult').value = v; q('atrMult').dispatchEvent(new dom.window.Event('change', { bubbles: true })); };
  const series_ = () => new Set([...q('chart').querySelectorAll('[data-series]')].map((n) => n.dataset.series));
  const rows = () => Object.fromEntries([...q('atrRows').children].map((d) => [d.querySelector('dt').textContent, d.querySelector('dd').firstChild.textContent]));
  return { dom, doc, controller, q, type, choose, series: series_, rows, close: () => { controller.dispose(); dom.window.close(); } };
}

test('the chart ends with an ATR (14) pane and draws the BUY stop and 2R target at its right edge', async () => {
  const f = mount({ side: 'BUY' });
  try {
    await f.controller.start(); await settle(); await settle();
    assert.equal(f.q('sigDecision').textContent, 'BUY');
    const drawn = f.series();
    for (const s of ['atr', 'atr-last', 'atr-stop-buy', 'atr-target-buy', 'atr-stop-buy-label', 'atr-target-buy-label']) assert.ok(drawn.has(s), s + ' drawn');
    assert.ok(!drawn.has('atr-stop-sell'), 'only the decided side is planned');
    const labels = [...f.q('chart').querySelectorAll('text.sa-pane-label')].map((t) => t.textContent);
    assert.match(labels.at(-1), /^ATR \(14\) \d\.\d{5} · \d\.\d{3}% of price · stop 1\.5× = \d\.\d{5}$/);
    /* the ATR pane is the last pane: below MACD */
    const yOf = (re) => Number([...f.q('chart').querySelectorAll('text.sa-pane-label')].find((t) => re.test(t.textContent)).getAttribute('y'));
    assert.ok(yOf(/^ATR/) > yOf(/^MACD/));
    assert.match(f.q('chart').getAttribute('aria-label'), /ATR \(14\) with ATR stop-loss and 2R target references/);
    assert.equal(f.q('atrSide').textContent, 'Planned for the current BUY decision');
    assert.equal(f.q('atrPlan').dataset.state, 'NEEDS_INPUT');
    assert.equal(f.rows()['Position size'], '—');
  } finally { f.close(); }
});

test('typing balance, risk % and contract size sizes the position; the stop multiple redraws and is remembered', async () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  const f = mount({ side: 'BUY', storage });
  try {
    await f.controller.start(); await settle(); await settle();
    f.type('rvBalance', '1000'); f.type('rvRisk', '1'); f.type('rvContract', '100000');
    assert.equal(f.q('atrPlan').dataset.state, 'READY');
    const r = f.rows();
    assert.equal(r['Planned risk'], '10.00');
    assert.match(r['Position size'], /^\d+\.\d{2} lots$/);
    assert.match(r['Stop distance'], /^\d\.\d{5}$/);
    const before = f.q('chart').querySelector('[data-series="atr-stop-buy"]').getAttribute('y1');
    f.choose('3');
    assert.ok(f.q('chart').querySelector('[data-series="atr-stop-buy"]').getAttribute('y1') !== before, 'the stop line moved');
    assert.match(f.rows()['Stop distance'] + ' ' + f.q('atrRows').textContent, /3 × ATR \(14\)/);
    assert.equal(JSON.parse(store.get('shelricktech-signal-analyzer-atr-v1')).multiplier, 3);
    assert.match(f.q('atrNote').textContent, new RegExp(SA_ATR_NOTICE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  } finally { f.close(); }
  const g = mount({ side: 'BUY', storage });
  try {
    await g.controller.start(); await settle(); await settle();
    assert.equal(g.q('atrMult').value, '3', 'the chosen multiple is restored');
  } finally { g.close(); }
});

test('with no BUY/SELL decision both sides are drawn; axis tags never overlap', async () => {
  const f = mount({ side: 'WAIT' });
  try {
    await f.controller.start(); await settle(); await settle();
    f.choose('1');
    assert.equal(f.q('sigDecision').textContent, 'WAIT');
    for (const s of ['atr-stop-buy', 'atr-stop-sell', 'atr-target-buy', 'atr-target-sell']) assert.ok(f.series().has(s), s);
    assert.match(f.q('atrSide').textContent, /both sides shown as references/);
    const tagYs = [...f.q('chart').querySelectorAll('[data-series$="-label"]')].map((t) => Number(t.getAttribute('y'))).sort((a, b) => a - b);
    assert.equal(tagYs.length, 5, 'last close + 4 ATR levels');
    for (let i = 1; i < tagYs.length; i++) assert.ok(tagYs[i] - tagYs[i - 1] >= 18.5, 'tags ' + tagYs[i - 1] + ' / ' + tagYs[i]);
  } finally { f.close(); }
});

test('unavailable data: no ATR levels and an explicit reason; dispose stops listening', async () => {
  const f = mount({ candles: () => { throw new Error('provider offline'); } });
  try {
    await f.controller.start(); await settle(); await settle();
    assert.equal(f.q('atrPlan').dataset.state, 'UNAVAILABLE');
    assert.equal(f.q('atrRows').children.length, 0);
    assert.match(f.q('atrNote').textContent, /No verified analysis/);
    assert.ok(![...f.series()].some((s) => s.startsWith('atr')));
  } finally { f.close(); }
  const g = mount({ side: 'BUY' });
  await g.controller.start(); await settle(); await settle();
  g.controller.dispose();
  g.type('rvBalance', '5000'); g.type('rvRisk', '1');
  assert.equal(g.rows()['Planned risk'], '—', 'no repaint after dispose');
  g.dom.window.close();
});

test('the ATR plan stays analysis-only', () => {
  for (const file of ['src/signalanalyzer.js', 'src/signalanalyzermodel.js']) {
    const src = readFileSync(new URL(file, root), 'utf8');
    assert.doesNotMatch(src, /placeOrder|bridgeOrder|order_send|executeTrade|closePosition|method:\s*['"](POST|PUT|DELETE)['"]/, file);
  }
  assert.match(html, /data-sa="atrPlan"/); assert.match(html, /data-sa="atrMult"/);
  assert.match(SA_ATR_NOTICE, /not an order/);
});
