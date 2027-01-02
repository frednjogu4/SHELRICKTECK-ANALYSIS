/* Supplemental EMA 20/50 strategy: persistent sign, evidence integrity and unchanged analysis gates. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { maStrategy, maStrategyText, readMaStrategy, staleMaStrategy } from '../../server/lib/mastrategy.js';
import { ema } from '../../server/lib/indicators.js';
import { validateIndicatorOutputs } from '../../server/lib/analysiscontract.js';
import { analyzeTimeframe, runDeterministicAnalysis } from '../../server/lib/analyzer.js';
import { dailyBarInfo, dailyIndexMaStrategy } from '../../server/lib/indices.js';
import { evaluateSingleTimeframe } from '../../server/lib/tfevaluation.js';
import { indicatorSnapshot } from '../../server/lib/intel/indicatorsuite.js';
import { analyzeInstrument, readTimeframe } from '../../server/lib/intel/engine.js';
import { publicAnalysis } from '../../server/marketintelligenceapi.js';
import { evaluateSniperSignal } from '../../server/lib/snipersignalstrategy.js';
import { buildAnalysis, confirmationCount, deviceRecord, historyRows, indicatorRows, evidenceRecord } from '../../src/signalanalyzermodel.js';
import { buildMultiTimeframeAnalysis, mtfDetailRows } from '../../src/signalanalyzermtfmodel.js';
import { indicatorEvidence, timeframeLadder } from '../../src/sniperterminalmodel.js';

const NOW = 1800000030000;
const tf = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400 };
const flat = (n, p = 1.085) => Array(n).fill(p);
const rising = n => Array.from({ length: n }, (_, i) => 100 + i);
const falling = n => Array.from({ length: n }, (_, i) => 300 - i);
const candles = (closes, seconds = 60, end = Math.floor(NOW / 1000 / seconds) * seconds) => closes.map((close, i) => ({ time: end - (closes.length - 1 - i) * seconds, open: i ? closes[i - 1] : close, high: Math.max(close, i ? closes[i - 1] : close) + 0.15, low: Math.min(close, i ? closes[i - 1] : close) - 0.15, close, volume: 0 }));
const history = (closes, seconds = 60) => ({ candles: candles(closes, seconds), source: 'Deriv public candles', fetched_at: NOW });
const build = (closes, timeframe = 'M1') => buildAnalysis({ symbol: 'EUR/USD', timeframe, history: history(closes, tf[timeframe]), analyze: analyzeTimeframe, nowMs: NOW });
const id = 'a'.repeat(64);
const stored = (extra = {}) => ({ id, signal_id: id, symbol: 'EUR/USD', timeframe: 'M1', side: 'BUY', generated_at: NOW, candleCloseAt: NOW, ...extra });

test('fixed EMA 20/50 is SMA-seeded, persistent and crossover is separate', () => {
  for (const [closes, value, direction] of [[rising(100), 1, 'BUY'], [falling(100), -1, 'SELL']]) {
    const r = maStrategy(closes);
    assert.deepEqual([r.type, r.fastPeriod, r.slowPeriod, r.requiredCandles, r.available, r.value, r.direction], ['EMA', 20, 50, 50, true, value, direction]);
    assert.equal(r.fast, ema(closes, 20)); assert.equal(r.slow, ema(closes, 50));
    assert.equal(r.previousFast, ema(closes.slice(0, -1), 20)); assert.equal(r.previousSlow, ema(closes.slice(0, -1), 50));
    assert.equal(r.previousValue, value); assert.equal(r.crossover, null, 'continuation is not a crossover');
    assert.equal(maStrategyText(r), direction === 'BUY' ? 'BUY (+1)' : 'SELL (−1)');
  }
  const up = maStrategy([...flat(70, 100), 110]);
  const down = maStrategy([...flat(70, 100), 90]);
  assert.deepEqual([up.previousValue, up.value, up.crossover], [0, 1, 'BUY']);
  assert.deepEqual([down.previousValue, down.value, down.crossover], [0, -1, 'SELL']);
  assert.equal(maStrategy([...flat(70, 100), 110, 111]).crossover, null);
  assert.equal(maStrategy([...flat(70, 100), 90, 89]).crossover, null);
});

test('exact equality is a confirmed HOLD; insufficient, invalid and stale are explicitly unconfirmed', () => {
  for (const n of [50, 51, 100]) for (const p of [1.085, 0.1, 100]) {
    const r = maStrategy(flat(n, p));
    assert.deepEqual([r.available, r.value, r.direction, r.fast, r.slow, r.crossover], [true, 0, 'HOLD', p, p, null]);
    assert.equal(r.previousValue, n === 50 ? null : 0); assert.equal(r.previousFast, n === 50 ? null : p);
    assert.equal(maStrategyText(r), 'HOLD (0)');
  }
  const short = maStrategy(rising(49));
  assert.deepEqual([short.available, short.direction, short.value, short.reason, short.fast, short.slow], [false, 'HOLD', 0, 'INSUFFICIENT_HISTORY', null, null]);
  assert.equal(maStrategyText(short), 'HOLD (0) · unavailable');
  const stale = maStrategy(rising(60), { stale: true });
  assert.deepEqual([stale.available, stale.reason, stale.value], [false, 'STALE_DATA', 0]);
  assert.equal(maStrategyText(stale), 'HOLD (0) · stale');
  for (const closes of [[], [NaN], [Infinity], [null], [0], [-1], ['1'], Array(50), [...rising(49), NaN]]) {
    const r = maStrategy(closes);
    assert.equal(r.available, false); assert.equal(r.reason, closes.length ? 'INVALID_CLOSES' : 'INSUFFICIENT_HISTORY');
    assert.equal(r.value, 0); assert.equal(r.direction, 'HOLD'); assert.equal(r.fast, null);
  }
  assert.equal(maStrategy(rising(60), { invalid: true }).reason, 'INVALID_CLOSES');
  assert.equal(maStrategy(null).reason, 'INVALID_CLOSES');
  assert.deepEqual(staleMaStrategy(maStrategy(rising(60))), maStrategy(rising(60), { stale: true }));
  assert.deepEqual(staleMaStrategy(short), short);
});

test('historical strategy is schema-checked and never inferred from an old record', () => {
  const r = maStrategy(rising(70));
  assert.deepEqual(readMaStrategy(JSON.parse(JSON.stringify(r))), r);
  for (const bad of [null, {}, { ...r, type: 'SMA' }, { ...r, fastPeriod: 10 }, { ...r, value: -1 }, { ...r, available: 'true' }, { ...r, fast: 0 }, { ...r, slow: 0 }, { ...r, previousValue: 0 }, { ...r, reason: 'OTHER' }, { ...maStrategy([]), direction: 'BUY', value: 1 }]) assert.equal(readMaStrategy(bad), null);
  assert.equal(maStrategyText({ direction: 'BUY', value: 1 }), 'N/A');
  assert.deepEqual(validateIndicatorOutputs({ ema20: 1, rsi: 55, maStrategy: r }, ['ema20', 'rsi']), { ok: true, invalid: [] });
  const invalid = validateIndicatorOutputs({ ema20: 1, rsi: NaN, maStrategy: r }, ['ema20', 'rsi']);
  assert.equal(invalid.ok, false); assert.ok(invalid.invalid.includes('rsi')); assert.ok(!invalid.invalid.includes('maStrategy'));
});

test('Signal Analyzer and MTF use the same closed input and do not count the strategy as a confirmation', () => {
  const a = build(rising(241));
  assert.equal(a.status, 'AVAILABLE'); assert.equal(a.maStrategy.direction, 'BUY'); assert.equal(a.maStrategy.candleCount, 240);
  assert.deepEqual(a.maStrategy, maStrategy(rising(241).slice(0, -1)));
  assert.deepEqual(a.gateFrame.maStrategy, a.maStrategy);
  const rows = indicatorRows(a), strategy = rows.find(r => r.key === 'maStrategy');
  assert.equal(rows.length, 17, '13 classic indicators + 4 Volume Analysis Engine rows (30 Dec 2026)'); assert.equal(strategy.value, 'BUY (+1)');
  assert.deepEqual(confirmationCount(rows), confirmationCount(rows.filter(r => r.key !== 'maStrategy')));
  const rec = deviceRecord(a, { status: 'ANALYSIS COMPLETE' });
  assert.deepEqual(rec.maStrategy, a.maStrategy);
  assert.deepEqual(historyRows({ deviceRows: [rec] }).rows[0].maStrategy, a.maStrategy);
  assert.equal(historyRows({ deviceRows: [{ ...rec, maStrategy: { direction: 'BUY' } }] }).rows[0].maStrategy, null);
  assert.deepEqual(historyRows({ serviceRows: [{ ...stored(), evidence: { readings: { maStrategy: a.maStrategy } } }] }).rows[0].maStrategy, a.maStrategy);
  const evidence = evidenceRecord(a, { status: 'WAIT', confidence: 30 }, rows, NOW);
  assert.equal(JSON.stringify(evidence).includes('EMA 20/50'), false);
  const changed = history(rising(241)); changed.candles[changed.candles.length - 1].close = 9000; changed.candles[changed.candles.length - 1].high = 9100;
  assert.deepEqual(buildAnalysis({ symbol: 'EUR/USD', timeframe: 'M1', history: changed, analyze: analyzeTimeframe, nowMs: NOW }).maStrategy, a.maStrategy);
  const histories = Object.fromEntries(Object.entries(tf).map(([key, sec]) => [key, history(rising(241), sec)]));
  const mtf = buildMultiTimeframeAnalysis({ symbol: 'EUR/USD', histories, nowMs: NOW });
  assert.ok(mtf.frames.every(frame => frame.maStrategy.direction === 'BUY' && frame.maStrategy.candleCount === 240));
  assert.match(mtfDetailRows(mtf.frames[0]).find(row => row.label === 'EMA 20/50 strategy').value, /BUY \(\+1\)/);
  assert.equal(mtf.frames.find(frame => frame.key === '1m').maStrategy.direction, 'BUY');
  const invalid = history(rising(241)); invalid.candles[3].high = 0;
  assert.equal(buildAnalysis({ symbol: 'EUR/USD', timeframe: 'M1', history: invalid, analyze: analyzeTimeframe, nowMs: NOW }).maStrategy.reason, 'INVALID_CLOSES');
});

test('Sniper terminal preserves supplemental evidence when an analysis is otherwise unavailable', () => {
  const strategy = maStrategy(rising(60));
  const unavailable = { status: 'UNAVAILABLE', detail: 'Feed unavailable', indicators: { maStrategy: strategy } };
  const evidence = indicatorEvidence(unavailable);
  assert.deepEqual(evidence.maStrategy, strategy); assert.equal(evidence.ema20, null);
  assert.equal(evidence.rows.find(r => r.key === 'maStrategy').value, 'BUY (+1)');
  assert.equal(timeframeLadder({ M1: unavailable }, NOW).steps.find(s => s.tf === 'M1').maStrategy.direction, 'BUY');
  assert.equal(indicatorEvidence({ status: 'UNAVAILABLE', maStrategy: { direction: 'BUY' } }).maStrategy, null);
  assert.equal(evaluateSingleTimeframe(candles(rising(60))).maStrategy.direction, 'BUY');
  assert.equal(evaluateSingleTimeframe(candles(rising(30))).maStrategy.reason, 'INSUFFICIENT_HISTORY');
});

test('MTF API evidence names its primary timeframe and marks stale strategies without changing votes', () => {
  const sets = { m1: candles(rising(60), 60), m5: candles(rising(60), 300), h1: candles(rising(60), 3600), m15: candles(rising(60), 900) };
  const current = runDeterministicAnalysis('EUR/USD', sets), stale = runDeterministicAnalysis('EUR/USD', sets, { current: false });
  assert.equal(current.maStrategyTimeframe, 'M5'); assert.deepEqual(current.maStrategy, current.maStrategies.m5);
  assert.deepEqual(Object.keys(current.maStrategies), ['m1', 'm5', 'h1', 'm15']);
  assert.ok(Object.values(current.maStrategies).every(r => r.available && r.direction === 'BUY'));
  assert.ok(Object.values(stale.maStrategies).every(r => !r.available && r.reason === 'STALE_DATA' && r.direction === 'HOLD'));
  assert.deepEqual(Object.values(stale.analyses).map(a => a.maStrategy), Object.values(stale.maStrategies).slice(0, 3));
  assert.ok(Object.values(stale.analyses).every(a => a.indicators.maStrategy === a.maStrategy));
  assert.ok(Object.values(stale.gateFrames).every(f => f.maStrategy.reason === 'STALE_DATA' && f.indicators.maStrategy === f.maStrategy));
  const withoutStrategy = frame => { const { maStrategy: _strategy, indicators, ...rest } = frame; const { maStrategy: _indicatorStrategy, ...ind } = indicators; return { ...rest, indicators: ind }; };
  assert.equal(current.mtfSignal, stale.mtfSignal); assert.deepEqual(Object.values(current.gateFrames).map(withoutStrategy), Object.values(stale.gateFrames).map(withoutStrategy));
});

test('daily index supplemental evidence omits a forming or unknown bar; final bars remain closed evidence', () => {
  const rows = candles(rising(60), 86400);
  assert.deepEqual(dailyIndexMaStrategy(rows, true), maStrategy(rising(60)));
  assert.deepEqual(dailyIndexMaStrategy(rows, false), maStrategy(rising(59)));
  assert.deepEqual(dailyIndexMaStrategy(rows, null), maStrategy(rising(59)));
  assert.equal(dailyIndexMaStrategy(rows.slice(0, 50), false).reason, 'INSUFFICIENT_HISTORY');
  const time = rows.at(-1).time, start = time, end = time + 86400;
  const json = { chart: { result: [{ timestamp: [time], meta: { currentTradingPeriod: { regular: { start, end } } } }] } };
  assert.deepEqual(dailyBarInfo(json, rows.slice(-1), end * 1000), { time, final: true });
  assert.deepEqual(dailyBarInfo(json, rows.slice(-1), (start + 1) * 1000), { time, final: false });
  assert.deepEqual(dailyBarInfo({}, rows.slice(-1), end * 1000), { time: 0, final: null });
});

test('Intel snapshots and API/durable projections forward strategy without changing the analysis', () => {
  const rows = candles(rising(120));
  assert.deepEqual(indicatorSnapshot(rows).maStrategy, maStrategy(rising(120)));
  assert.equal(indicatorSnapshot([]).maStrategy.reason, 'INSUFFICIENT_HISTORY');
  assert.equal(indicatorSnapshot(rows, { stale: true }).maStrategy.reason, 'STALE_DATA');
  assert.equal(indicatorSnapshot([{ ...rows[0], close: NaN }]).maStrategy.reason, 'INVALID_CLOSES');
  const frame = readTimeframe('1M', { candles: rows, source: 'fixture', fetchedAt: NOW }, { nowMs: NOW, category: 'crypto' });
  const engine = analyzeInstrument({ instrument: { symbol: 'BTC/USD', category: 'crypto', volumeKind: 'unavailable' }, frames: { '1M': { candles: rows, source: 'fixture', fetchedAt: NOW } }, analysisTimeframe: '1M', nowMs: NOW });
  assert.equal(frame.maStrategy.direction, 'BUY'); assert.equal(engine.matrix.find(r => r.timeframe === '1M').maStrategy.direction, 'BUY');
  const strategy = maStrategy(rising(60));
  assert.deepEqual(publicAnalysis(stored({ evidence: { readings: { maStrategy: strategy } } })).maStrategy, strategy);
  assert.deepEqual(publicAnalysis(stored({ indicators: { maStrategy: strategy } })).evidence.readings.maStrategy, strategy);
  assert.equal(publicAnalysis(stored({ maStrategy: { direction: 'SELL' } })).maStrategy, undefined);
  const synthetic = candles(Array.from({ length: 260 }, (_, i) => 100 + i * 0.1 + i * i * 0.001 + Math.sin(i / 4) * 0.01));
  const result = evaluateSniperSignal({ symbol: 'EUR/USD', timeframe: 'M1', candles: synthetic, source: 'fixture', now: NOW });
  assert.equal(result.code, 'VALID_SETUP'); assert.equal(result.signal.maStrategy.direction, 'BUY');
  assert.deepEqual(result.signal.evidence.readings.maStrategy, result.signal.maStrategy);
  assert.deepEqual(publicAnalysis({ ...result.signal, id: result.signal.signal_id }).maStrategy, result.signal.maStrategy);
});
