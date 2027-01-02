/* Market Intelligence — engine classification, matrix and honesty rules. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeInstrument, alignmentMatrix, WEIGHTS, INTEL_RULES, READ_ONLY_FLAGS, TF_ORDER } from '../lib/intel/engine.js';
import { frames, NOW, series } from './helpers/intel-fixtures.mjs';
import { volatilityRegime, emaAligned } from '../lib/intel/indicatorsuite.js';
import { atr, bollingerBands } from '../lib/indicators.js';

const EUR = { symbol: 'EUR/USD', category: 'forex', volumeKind: 'unavailable', marketOpen: true };
const run = (f, extra = {}) => analyzeInstrument({ instrument: { ...EUR, ...(extra.instrument || {}) }, frames: f, nowMs: extra.nowMs ?? NOW, analysisTimeframe: extra.tf || '1H', news: extra.news || [] });

test('weights add to 100 and every reading is read-only and labelled as not a probability', () => {
  assert.equal(Object.values(WEIGHTS).reduce((a, b) => a + b, 0), 100);
  const r = run(frames({ drift: 0.0015 }));
  for (const [k, v] of Object.entries(READ_ONLY_FLAGS)) assert.equal(r[k], v);
  assert.equal(r.scoreIsProbability, false);
  assert.match(r.weightsStatus, /not validated/);
  assert.ok(r.explanation.some((l) => /not a probability/.test(l)));
  assert.ok(r.explanation.some((l) => /no order, entry, exit or position/.test(l)));
});

test('aligned uptrend -> BULLISH, aligned downtrend -> BEARISH, with every matrix row Confirmed', () => {
  const up = run(frames({ drift: 0.0015 })), dn = run(frames({ drift: -0.0015 }));
  assert.equal(up.classification, 'BULLISH'); assert.ok(up.evidenceScore > 0);
  assert.equal(dn.classification, 'BEARISH'); assert.ok(dn.evidenceScore < 0);
  assert.deepEqual(up.matrix.map((m) => m.condition), TF_ORDER.map(() => 'Confirmed'));
  assert.equal(up.matrix.length, 8);
});

test('missing data -> UNAVAILABLE, never a fabricated reading', () => {
  const r = run({});
  assert.equal(r.classification, 'UNAVAILABLE'); assert.equal(r.evidenceScore, null); assert.equal(r.confidence, null);
  const short = frames({ drift: 0.0015, n: 40 });
  assert.equal(run(short).classification, 'UNAVAILABLE');
  assert.equal(run(short).reasons[0], 'INSUFFICIENT_HISTORY');
  const err = { ...frames({ drift: 0.0015 }), '1H': { error: 'Provider request failed; sensitive details suppressed.' } };
  const e = run(err);
  assert.equal(e.classification, 'UNAVAILABLE'); assert.equal(e.reasons[0], 'PROVIDER_ERROR');
  assert.equal(e.matrix.find((m) => m.timeframe === '1H').condition, 'Unavailable');
});

test('stale feed -> WAIT DATA_STALE and flagged on the row; closed market -> WAIT MARKET_CLOSED', () => {
  const f = frames({ drift: 0.0015 });
  const stale = run(f, { nowMs: NOW + 3 * 3600_000 });
  assert.equal(stale.classification, 'WAIT'); assert.ok(stale.reasons.includes('DATA_STALE'));
  assert.equal(stale.timeframes.find((t) => t.timeframe === '1H').quality.stale, true);
  assert.ok(stale.matrix.find((m) => m.timeframe === '1M').stale);
  const closed = run(f, { instrument: { marketOpen: false } });
  assert.equal(closed.classification, 'WAIT'); assert.ok(closed.reasons.includes('MARKET_CLOSED'));
  assert.ok(!closed.reasons.includes('DATA_STALE'), 'a closed market is not reported as a stale feed');
});

test('higher timeframes against the short-term move -> WAIT, and the matrix marks the conflict', () => {
  const f = frames({ driftByTf: { '1D': -0.004, '4H': -0.003, '2H': -0.003, '1H': 0.0015, '30M': 0.0015, '15M': 0.0015, '5M': 0.0015, '1M': 0.0015 } });
  const r = run(f);
  assert.equal(r.classification, 'WAIT');
  assert.ok(r.reasons.includes('HIGHER_TIMEFRAME_OPPOSES'));
  assert.equal(r.matrix.find((m) => m.timeframe === '1H').condition, 'Conflicting');
  assert.equal(r.matrix.find((m) => m.timeframe === '1D').condition, 'Confirmed');
  assert.ok(r.conflicting.includes('higherTimeframe'));
});

test('missing volume is MISSING (lower coverage), not negative evidence', () => {
  const r = run(frames({ drift: 0.0015 }));
  assert.equal(r.components.volume.state, 'missing');
  assert.equal(r.components.volume.score, null);
  assert.ok(r.missing.includes('volume'));
  assert.equal(r.coverage, 0.9);
  assert.ok(!r.conflicting.includes('volume'));
});

test('a high-impact event for the instrument currency within 30 minutes -> WAIT; other currencies are ignored', () => {
  const f = frames({ drift: 0.0015 });
  const usd = run(f, { news: [{ title: 'Non-Farm Payrolls', currency: 'USD', impact: 'High', time: NOW + 10 * 60000, source: 'calendar' }] });
  assert.equal(usd.classification, 'WAIT'); assert.ok(usd.reasons.includes('HIGH_IMPACT_NEWS_WINDOW'));
  assert.ok(usd.explanation.some((l) => l.includes('Non-Farm Payrolls')));
  const jpy = run(f, { news: [{ title: 'BoJ', currency: 'JPY', impact: 'High', time: NOW + 10 * 60000 }] });
  assert.equal(jpy.classification, 'BULLISH');
  const later = run(f, { news: [{ title: 'CPI', currency: 'USD', impact: 'High', time: NOW + 3 * 3600000 }] });
  assert.equal(later.classification, 'BULLISH');
});

test('sideways data is NEUTRAL or WAIT, not a direction', () => {
  const counts = {};
  for (let seed = 1; seed <= 12; seed++) { const c = run(frames({ wave: 0.3, seed: seed * 13 })).classification; counts[c] = (counts[c] || 0) + 1; }
  assert.ok((counts.NEUTRAL || 0) + (counts.WAIT || 0) >= 10, JSON.stringify(counts));
});

test('the still-forming candle is never used; the reading is deterministic', () => {
  const f = frames({ drift: 0.0015 });
  const mid = NOW + 30 * 60000; // half an hour into the next 1H candle
  const forming = JSON.parse(JSON.stringify(f));
  const last = forming['1H'].candles.at(-1);
  forming['1H'].candles.push({ time: last.time + 3600, open: last.close, high: last.close * 1.5, low: last.close * 0.5, close: last.close * 0.6, volume: null });
  const a = run(f, { nowMs: mid }), b = run(forming, { nowMs: mid });
  assert.equal(a.timeframes.find((t) => t.timeframe === '1H').lastClosedTime, b.timeframes.find((t) => t.timeframe === '1H').lastClosedTime);
  assert.equal(a.evidenceScore, b.evidenceScore);
  assert.deepEqual(run(f), run(f));
});

test('matrix rows agree with the per-timeframe scores they summarise', () => {
  const r = run(frames({ driftByTf: { '5M': -0.002, '1M': -0.002 }, drift: 0.0015 }));
  for (const row of r.timeframes) {
    const m = r.matrix.find((x) => x.timeframe === row.timeframe);
    const d = row.directionScore;
    assert.equal(m.direction, d >= 0.2 ? 'Bullish' : d <= -0.2 ? 'Bearish' : 'Neutral');
  }
  assert.equal(r.matrix.find((m) => m.timeframe === '5M').condition, 'Conflicting');
  assert.equal(alignmentMatrix(r.timeframes).length, 8);
});

test('volatility regime and aligned EMA preserve reference values while reusing shared series', () => {
  for (const n of [70, 95, 120, 400]) {
    const c=series(3600,n,{seed:n,drift:0.001});const a=atr(c,14),at=[];for(let end=n-50;end<=n;end++)at.push(atr(c.slice(0,end),14));
    const ws=[];for(let end=Math.max(20,n-100);end<=n;end++) {const b=bollingerBands(c.slice(0,end).map(x=>x.close),20,2);if(b?.bandwidth!=null)ws.push(b.bandwidth);}
    const v=volatilityRegime(c);assert.equal(v.atr,a);assert.equal(v.atrRatio,a/(at.reduce((s,x)=>s+x,0)/at.length));assert.equal(v.bandwidthPercentile,100*ws.filter(w=>w<=ws.at(-1)).length/ws.length);
  }
  assert.equal(emaAligned([1,2,3],5),null);assert.deepEqual(emaAligned([1,2,3,4],2),[null,1.5,2.5,3.5]);
});

test('classification thresholds are the recorded research rules', () => {
  const r = run(frames({ drift: 0.0015 }));
  assert.equal(r.rulesVersion, INTEL_RULES.version);
  assert.ok(Math.abs(r.evidenceScore) >= INTEL_RULES.directionalThreshold && r.confidence >= INTEL_RULES.minConfidence);
  assert.throws(() => analyzeInstrument({ instrument: EUR, frames: {}, nowMs: NOW, analysisTimeframe: '3H' }), /unsupported/);
});

test('buyer/seller evidence split: bullish leans buyer, bearish mirrors, missing data has no strength', () => {
  const up = run(frames({ drift: 0.0015 })), dn = run(frames({ drift: -0.0015 }));
  assert.ok(up.strength.buyerEvidence > up.strength.sellerEvidence, 'bullish evidence leans buyer');
  assert.ok(up.strength.directionalDifference > 0);
  assert.ok(dn.strength.sellerEvidence > dn.strength.buyerEvidence, 'bearish evidence leans seller');
  assert.ok(dn.strength.directionalDifference < 0);
  for (const r of [up, dn]) {
    assert.ok(r.strength.buyerEvidence >= 0 && r.strength.sellerEvidence >= 0, 'evidence shares are never negative');
    assert.ok(r.strength.buyerEvidence + r.strength.sellerEvidence <= 100.01, 'neutral/missing evidence dilutes both sides; the split never exceeds the evidence present');
    assert.ok(Math.abs(r.strength.directionalDifference - (r.strength.buyerEvidence - r.strength.sellerEvidence)) <= 0.11, 'the difference is the buyer–seller gap');
    assert.match(r.strength.basis, /not exchange order flow/, 'the basis states plainly that this is not order flow');
  }
  assert.equal(run({}).strength, null, 'no data, no strength — nothing invented');
});
