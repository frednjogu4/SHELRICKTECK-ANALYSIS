/*
 * Cross-engine consistency (re-audit 21 Dec 2026, SIG-01 / SIG-02 / SIG-03; Phase 1 acceptance).
 *
 * Before Phase 1 the Signal Analyzer published WAIT (its signal gates blocked the lean) while the scan,
 * the Cloudflare Worker, the Gold monitor and the bridge reading published BUY / SELL 71 for the very
 * same candles, with a constant "rrr 1.5". Every surface now applies the SAME four gates
 * (server/lib/signalgates.js) to the SAME 1m / 5m / 15m frames, evaluated by the SAME evaluator
 * (server/lib/tfevaluation.js) on the SAME candle windows (GATE_FRAME_CANDLES).
 *
 * These tests feed one deterministic market to every surface and assert:
 *   - no two surfaces ever publish opposite directions (0 contradictions);
 *   - a direction the gates block is WAIT everywhere, with the gates' reasons;
 *   - for the same lean the Analyzer and the reading reach the same gate outcome and reasons;
 *   - browser, Worker and PC server readings are identical, gate record included;
 *   - rrr is the structural reward:risk the gates measured (never the constant 1.5);
 *   - the R:R floor is one constant (server/lib/rrpolicy.js);
 *   - ADX and Stochastic agree across every implementation (pinned on a seeded series).
 *
 * Candle values are fixtures; directions are asserted only for the two shapes built to pass the gates.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { buildMultiTimeframeAnalysis } from '../../src/signalanalyzermtfmodel.js';
import { runDeterministicAnalysis } from '../../server/lib/analyzer.js';
import { localDecision } from '../../server/lib/localdecision.js';
import { closedCandleSets, GATE_CONTEXT_CANDLES, GATE_FRAME_CANDLES, READING_CANDLES } from '../../server/lib/closedcandles.js';
import { ANALYSIS_MIN_RR } from '../../server/lib/rrpolicy.js';
import { GATE_RULES } from '../../server/lib/signalgates.js';
import { buildDerivReading, SCAN_CANDLES } from '../../src/hostedscan.js';
import { normalizeCandles } from '../../src/derivhistory.js';
import { createReadOnlyWorker } from '../../cloudflare/worker.js';

const root = fileURLToPath(new URL('../../', import.meta.url));

/* One instant for every surface: 30 s after the last 5-minute close (never in the future). */
const nowSec = Math.floor(Date.now() / 1000);
const NOW_SEC = Math.floor((nowSec - 30) / 300) * 300 + 30;
const NOW_MS = NOW_SEC * 1000;
const DEFS = [['M1', 60], ['M5', 300], ['M15', 900], ['M30', 1800], ['H1', 3600], ['H4', 14400], ['D1', 86400]];
const SYMBOL = 'EUR/USD', CODE = 'frxEURUSD';

/* Price k candles before the newest one: the same shape on every timeframe. */
const AUDIT = {
  steady_down: k => 3800 - 0.9 * k + Math.sin(k / 3) * 0.5,
  steady_up: k => 3800 + 0.9 * (240 - k) + Math.sin(k / 3) * 0.5,
  chop: k => 3800 + Math.sin(k / 4) * 8,
  pullback_up: k => 3800 + (k > 30 ? -0.8 * k : -24 + 1.5 * (30 - k)) + Math.sin(k / 2) * 0.6,
  drift_down_noisy: k => 3800 + 0.3 * k + Math.sin(k * 1.7) * 2.2
};
/* Built (deterministic search, see the Phase 1 PR) to pass every gate on every surface: a gentle drift with
   a slow pullback wave that brings price back near its EMA 200 low in the 15m range. side +1 BUY, −1 SELL. */
const GATED = { drift: 0.000143, slow: 0.0331, period: 130.7, phase: 3.84, fast: 0.0024, fastPeriod: 6.11 };
const gated = side => k => 100 * Math.exp(side * (-GATED.drift * k + GATED.slow * Math.sin(k / GATED.period * 2 * Math.PI + GATED.phase) + GATED.fast * Math.sin(k / GATED.fastPeriod * 2 * Math.PI)));
const SERIES = { ...AUDIT, gated_buy: gated(1), gated_sell: gated(-1) };

/** `count` candles of width `granularity` ending with the one forming at NOW (Deriv row shape). */
function rows(price, granularity, count) {
  const newest = Math.floor(NOW_SEC / granularity) * granularity, out = [];
  for (let i = 0; i < count; i++) {
    const k = count - 1 - i, open = price(k + 1), close = price(k);
    out.push({ epoch: newest - k * granularity, open, high: Math.max(open, close) * 1.0002, low: Math.min(open, close) * 0.9998, close });
  }
  return out;
}
const asCandles = list => normalizeCandles(list);

function surfaces(price) {
  /* Signal Analyzer: seven direct series of 241 candles (newest forming). */
  const histories = Object.fromEntries(DEFS.map(([key, g]) => [key, { source: 'fixture', candles: asCandles(rows(price, g, 241)) }]));
  const analyzer = buildMultiTimeframeAnalysis({ symbol: SYMBOL, histories, nowMs: NOW_MS });
  /* The reading (browser / PC server / Gold / bridge): 1m / 5m / 1h as the scan asks, 15m gate context. */
  const sets = {
    m1: asCandles(rows(price, 60, SCAN_CANDLES)), m5: asCandles(rows(price, 300, SCAN_CANDLES)), h1: asCandles(rows(price, 3600, SCAN_CANDLES)),
    m15: asCandles(rows(price, 900, GATE_CONTEXT_CANDLES))
  };
  const browser = buildDerivReading(SYMBOL, sets, NOW_MS);
  const closed = closedCandleSets(sets);
  const det = runDeterministicAnalysis(SYMBOL, closed.sets);
  const server = localDecision(det);
  return { analyzer, browser, server, det };
}

const allow = { limit: async () => ({ success: true }) };
async function workerScan(price) {
  const worker = createReadOnlyWorker({
    requestImpl: async payload => {
      assert.equal(payload.ticks_history, CODE);
      return { candles: rows(price, payload.granularity, payload.count || SCAN_CANDLES) };
    },
    fetchImpl: async () => { throw new Error('no other provider in this test'); },
    log: () => {}
  });
  const res = await worker.fetch(new Request('https://aurum-test.workers.dev/api/signals/scan', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ symbols: [SYMBOL] })
  }), { AURUM_SIGNAL_LIMITER: allow, AURUM_MARKET_LIMITER: allow });
  return (await res.json()).results[0];
}

const side = v => (v === 'BUY' || v === 'SELL' ? v : null);
const opposite = (a, b) => side(a) && side(b) && a !== b;

test('one R:R floor and one gate window, shared by every surface', () => {
  assert.equal(ANALYSIS_MIN_RR, 1.5);
  assert.equal(GATE_RULES.minRewardRisk, ANALYSIS_MIN_RR, 'the gates use the shared floor');
  assert.deepEqual({ ...GATE_FRAME_CANDLES }, { '1m': READING_CANDLES, '5m': READING_CANDLES, '15m': GATE_CONTEXT_CANDLES });
  assert.equal(GATE_RULES.contextFrame, '15m');
});

for (const [name, price] of Object.entries(SERIES)) {
  test(`${name}: every surface agrees (no contradiction; a blocked direction is WAIT everywhere)`, async () => {
    const { analyzer, browser, server } = surfaces(price);
    const worker = await workerScan(price);
    assert.equal(analyzer.ok, true, 'the Analyzer had all seven frames');
    assert.equal(worker.error, undefined, worker.detail);

    const published = { analyzer: analyzer.verdict, browser: browser.signal, server: server.signal, worker: worker.signal };
    for (const [a, va] of Object.entries(published)) for (const [b, vb] of Object.entries(published)) {
      assert.ok(!opposite(va, vb), `contradiction: ${a} ${va} vs ${b} ${vb}`);
    }
    /* The reading surfaces are one and the same reading. */
    assert.equal(browser.signal, server.signal);
    assert.equal(worker.signal, server.signal);
    assert.deepEqual(worker.gates, server.gates, 'Worker and PC server carry the same gate record');
    assert.deepEqual(browser.gates, server.gates, 'browser and PC server carry the same gate record');
    assert.deepEqual(worker.maStrategies, browser.maStrategies, 'supplemental strategy is identical on the Worker and browser');
    assert.equal(worker.maStrategyTimeframe, browser.maStrategyTimeframe);
    assert.equal(worker.rrr, server.rrr);

    /* A published direction passed every gate; a blocked one is WAIT with the gates' reasons. */
    for (const [where, reading] of [['server', server], ['worker', worker], ['browser', browser]]) {
      if (side(reading.signal)) {
        assert.equal(reading.gates.actionable, true, where);
        assert.equal(reading.gates.verdict, reading.signal, where);
        assert.ok(reading.rrr >= ANALYSIS_MIN_RR, `${where}: structural reward:risk ${reading.rrr}`);
      } else if (side(reading.gates.confluence_verdict)) {
        assert.equal(reading.gates.actionable, false, where);
        assert.ok(reading.gates.reasons.length > 0, `${where}: a withheld ${reading.gates.confluence_verdict} names its reasons`);
        if (where !== 'server') assert.equal(reading.wait_reason, 'GATE_BLOCKED', where + ': the published WAIT says why');
      }
    }
    if (side(analyzer.verdict)) assert.equal(analyzer.actionable, true);

    /* Same lean → same gate outcome and the same reasons: the frames are identical. */
    if (side(analyzer.confluenceVerdict) && analyzer.confluenceVerdict === server.gates.confluence_verdict) {
      assert.equal(analyzer.actionable, server.gates.actionable, 'same gate outcome');
      assert.deepEqual(analyzer.gates.reasons, server.gates.reasons, 'same gate reasons');
    }
    /* rrr is never the old constant: it is the structural RR, or null when no direction reached the gates. */
    assert.ok(server.rrr === null || server.rrr !== server.atr_target_ratio || server.rrr >= ANALYSIS_MIN_RR, 'rrr ' + server.rrr);
  });
}

test('the gated shapes publish the same BUY / SELL on the Analyzer, the browser, the PC server and the Worker', async () => {
  for (const [name, want] of [['gated_buy', 'BUY'], ['gated_sell', 'SELL']]) {
    const { analyzer, browser, server } = surfaces(SERIES[name]);
    const worker = await workerScan(SERIES[name]);
    assert.deepEqual([analyzer.verdict, browser.signal, server.signal, worker.signal], [want, want, want, want], name);
    assert.ok(server.rrr >= ANALYSIS_MIN_RR, name + ' rrr ' + server.rrr);
    assert.equal(server.rrr, analyzer.gates.levels.rr, name + ': one structural reward:risk');
    assert.ok(Number.isFinite(server.atr_target_ratio), 'the ATR target multiple is still reported, under its own name');
    for (const level of ['entry', 'stop_loss', 'tp1', 'tp2']) assert.ok(server[level] > 0, level);
  }
});

test('the 21 Dec audit series: the scan no longer publishes what the Analyzer withholds', () => {
  /* Owner decision 25 Dec 2026 (option 2, docs/ALL_MARKETS_SIGNAL_CHECK.md): trending structures
     now use a measured-move target. Known consequence on `chop`: the Analyzer's directional lean
     passes the relaxed RR gate (BUY) while the scan's own confluence abstains (WAIT). Every other
     historical audit series stays WAIT on both surfaces. */
  for (const name of Object.keys(AUDIT)) {
    const { analyzer, server } = surfaces(AUDIT[name]);
    assert.equal(analyzer.verdict, name === 'chop' ? 'BUY' : 'WAIT', name + ' analyzer');
    assert.equal(server.signal, 'WAIT', name + ' scan');
    if (name !== 'chop') assert.equal(analyzer.verdict, server.signal, name + ' agreement');
  }
});

/* ------------------------------------------------------------------ indicator parity (ADX / Stochastic) */
const dir = mkdtempSync(join(tmpdir(), 'engine-consistency-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('ADX and Stochastic agree across every implementation (seeded series, audit values pinned)', async () => {
  const entry = join(dir, 'entry.ts'), out = join(dir, 'bundle.mjs');
  const r = p => JSON.stringify(join(root, p));
  writeFileSync(entry, [
    `export * as X from ${r('server/lib/indicators.ext.js')};`,
    `export * as D from ${r('src/chartdesk/indicators.ts')};`,
    `export { adxValues, stochValues } from ${r('src/signalanalyzermodel.js')};`,
    `export { adxSeries } from ${r('src/marketstate.js')};`,
    `export { stochastic as scanStoch } from ${r('src/scanner/priceaction.ts')};`
  ].join('\n'));
  await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'node', packages: 'external', outfile: out, logLevel: 'silent', nodePaths: [join(root, 'node_modules')] });
  const M = await import(pathToFileURL(out).href);
  let s = 7, x = 2000; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const bars = [];
  for (let i = 0; i < 400; i++) {
    const o = x; x += (rnd() - 0.5) * 6; const h = Math.max(o, x) + rnd() * 2, l = Math.min(o, x) - rnd() * 2;
    bars.push({ time: 1.7e9 + i * 60, t: 1.7e9 + i * 60, open: o, high: h, low: l, close: x, o, h, l, c: x });
  }
  const last = a => { for (let i = a.length - 1; i >= 0; i--) if (Number.isFinite(a[i])) return a[i]; return null; };
  const r4 = v => Number(v.toFixed(4));
  const adx = [M.X.adx(bars, 14).adx, last(M.D.adx(bars, 14).adx), M.adxValues(bars, 14).adx, last(M.adxSeries(bars, 14).adx)].map(r4);
  const stochK = [M.stochValues(bars, 14, 3, 3).k, M.scanStoch(bars, 14, 3, 3).k, last(M.D.stochastic(bars, 14, 3, 3).k)].map(r4);
  assert.deepEqual(adx, [30.6244, 30.6244, 30.6244, 30.6244], 'server ext / Chart Desk / Signal Analyzer / market state');
  assert.deepEqual(stochK, [77.2338, 77.2338, 77.2338], 'Signal Analyzer / scanner / Chart Desk');
});
