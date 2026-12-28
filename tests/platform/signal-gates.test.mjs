/* Mandatory signal gates, informational review ticket, checklist, circuit breaker and trade log.
 * 21 Dec brief: losing SELL verdicts in ranging markets (SELL "Quality 84/100" with price 3620 in a
 * 3613.14–3647.88 RANGING market while 1m read WAIT 31/100). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import {
  GATE_RULES, INFORMATIONAL_LABEL, structureGate, alignmentGate, extensionGate, rewardRiskGate, rangeLevels,
  evaluateSignalGates, actionabilityLabel, gateConfluence,
} from '../../src/signalgates.js';
import {
  DAILY_LOSS_MESSAGE, ONE_TRADE_MESSAGE, PENDING_ORDER_CHEAT_SHEET, CHECKLIST_ITEMS, REVIEW_AFTER_TRADES,
  buildReviewTicket, checklistResult, positionSize, losingTradesToday, tradingGuard, logEntry, appendLog,
  markTaken, recordOutcome, logReview,
} from '../../src/signalreview.js';
import { mountSignalReviewPanel } from '../../src/signalreviewpanel.js';
import { buildMultiTimeframeAnalysis } from '../../src/signalanalyzermtfmodel.js';

const read = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
const HIGH = 3647.88, LOW = 3613.14;

/* Frames in the evaluateSingleTimeframe shape. `ctx` overrides the 15m context frame. */
function frames({ m1 = ['SELL', 70], m5 = ['SELL', 66], m15 = ['SELL', 64], price = 3620, structure = 'RANGING', atr = 4, ema200 = 3625, high = HIGH, low = LOW, pivotLow = null, pivotHigh = null, ctx = {} } = {}) {
  const frame = (key, [direction, score], extra = {}) => ({ key, available: true, stale: false, direction, score, close: price, ...extra });
  return [
    frame('1m', m1),
    frame('5m', m5),
    frame('15m', m15, { indicators: { atr, ema200, fib: { swingHigh: high, swingLow: low, structure, fib500: (high + low) / 2, lastPivotLow: pivotLow, lastPivotHigh: pivotHigh } }, ...ctx }),
    frame('1h', ['SELL', 70]),
    frame('4h', ['SELL', 84]),
  ];
}

/* ---------------- the historical case ---------------- */
test('historical case: price 3620 in RANGING 3613.14–3647.88 with 1m WAIT 31 gives WAIT, not SELL', () => {
  const input = frames({ m1: ['WAIT', 31] });
  const gated = evaluateSignalGates({ direction: 'SELL', frames: input });
  assert.equal(gated.verdict, 'WAIT');
  assert.equal(gated.actionable, false);
  assert.equal(gated.actionability, 'BLOCKED');
  assert.equal(gated.confluenceVerdict, 'SELL');
  /* 3620 sits at 19.9% of the range (bottom zone ≤ 25% = 3621.825): only a BUY fade could qualify there. */
  assert.equal(gated.gates.structure.zone, 'BOTTOM');
  assert.equal(gated.gates.structure.pass, false);
  assert.equal(gated.gates.structure.code, 'WRONG_EDGE');
  assert.equal(gated.gates.structure.setup, 'BUY range-bottom fade');
  /* 1m WAIT with score 31 (≤ 50) is a conflict on its own. */
  assert.equal(gated.gates.alignment.pass, false);
  assert.deepEqual(gated.gates.alignment.conflicts, ['1m WAIT 31']);
  /* Ticket levels: SL 3647.88 + 4 = 3651.88, TP 3613.14 → RR 6.86 / 31.88 = 0.22 → rejected. */
  assert.equal(gated.gates.rr.pass, false);
  assert.equal(gated.gates.rr.rr, 0.22);
  assert.equal(gated.gates.extension.pass, true, 'price 1.25×ATR below EMA200 is within the 1.5×ATR limit');
  assert.deepEqual(gated.reasons, ['SELL at range bottom', 'TF conflict', 'RR 0.22 < 1.5']);
  assert.equal(actionabilityLabel(84, gated), 'Confluence 84/100 — Actionability: BLOCKED (reasons: SELL at range bottom, TF conflict, RR 0.22 < 1.5)');
});

test('historical case through gateConfluence: the engine SELL 84/100 is published as WAIT with the lean kept for review', () => {
  const aggregate = { ok: true, verdict: 'SELL', qualityScore: 84, buyConfluence: 20, sellConfluence: 84, frames: frames({ m1: ['WAIT', 31] }), conflicts: [] };
  const out = gateConfluence(aggregate);
  assert.equal(out.verdict, 'WAIT');
  assert.equal(out.confluenceVerdict, 'SELL');
  assert.equal(out.qualityScore, 84);
  assert.equal(out.actionability, 'BLOCKED');
  assert.match(out.conflicts.join(' '), /SELL confluence blocked by the signal gates/);
  assert.equal(aggregate.verdict, 'SELL', 'input is not mutated');
  assert.equal(gateConfluence({ ok: false, verdict: 'NO TRADE' }).verdict, 'NO TRADE', 'unavailable results pass through untouched');
});

/* ---------------- gate 1: structure ---------------- */
test('structure gate: RANGING mid-range is WAIT — mid-range, no edge; edges allow only the matching fade', () => {
  const mid = evaluateSignalGates({ direction: 'SELL', frames: frames({ price: 3630 }) });
  assert.equal(mid.verdict, 'WAIT');
  assert.equal(mid.headline, 'WAIT — mid-range, no edge');
  assert.equal(mid.gates.structure.code, 'MID_RANGE');
  assert.ok(mid.reasons.includes('mid-range'));
  assert.match(mid.gates.structure.detail, /^WAIT — mid-range, no edge/);

  const top = structureGate({ direction: 'SELL', price: 3645, fib: { swingHigh: HIGH, swingLow: LOW, structure: 'RANGING' } });
  assert.equal(top.pass, true); assert.equal(top.setup, 'SELL range-top fade');
  assert.equal(structureGate({ direction: 'BUY', price: 3645, fib: { swingHigh: HIGH, swingLow: LOW, structure: 'RANGING' } }).pass, false, 'no BUY at the range top');
  const bottom = structureGate({ direction: 'BUY', price: 3615, fib: { swingHigh: HIGH, swingLow: LOW, structure: 'RANGING' } });
  assert.equal(bottom.pass, true); assert.equal(bottom.setup, 'BUY range-bottom fade');
  /* Exact 25% boundaries belong to the edge zones. */
  const range = HIGH - LOW;
  assert.equal(structureGate({ direction: 'BUY', price: LOW + range * 0.25, fib: { swingHigh: HIGH, swingLow: LOW, structure: 'RANGING' } }).zone, 'BOTTOM');
  assert.equal(structureGate({ direction: 'SELL', price: HIGH - range * 0.25, fib: { swingHigh: HIGH, swingLow: LOW, structure: 'RANGING' } }).zone, 'TOP');
  assert.equal(structureGate({ direction: 'SELL', price: LOW + range * 0.26, fib: { swingHigh: HIGH, swingLow: LOW, structure: 'RANGING' } }).zone, 'MID');
  /* Trending structures are not range-position gated. */
  assert.equal(structureGate({ direction: 'SELL', price: 3630, fib: { swingHigh: HIGH, swingLow: LOW, structure: 'BEARISH_LH_LL' } }).pass, true);
  /* Missing structure fails closed. */
  assert.equal(structureGate({ direction: 'SELL', price: 3630, fib: null }).pass, false);
});

/* ---------------- gate 2: timeframe alignment ---------------- */
test('alignment gate: 1m, 5m and 15m must agree; 1m WAIT is tolerated only with score > 50', () => {
  const ok = alignmentGate({ direction: 'SELL', frames: frames() });
  assert.equal(ok.pass, true);
  const conflict = evaluateSignalGates({ direction: 'SELL', frames: frames({ m5: ['BUY', 60], price: 3645, ema200: 3640 }) });
  assert.equal(conflict.verdict, 'WAIT');
  assert.deepEqual(conflict.reasons, ['TF conflict']);
  assert.equal(alignmentGate({ direction: 'SELL', frames: frames({ m15: ['WAIT', 70] }) }).pass, false, '15m WAIT is a conflict');
  assert.equal(alignmentGate({ direction: 'SELL', frames: frames({ m1: ['WAIT', 51] }) }).pass, true, '1m WAIT 51 tolerated');
  assert.equal(alignmentGate({ direction: 'SELL', frames: frames({ m1: ['WAIT', 50] }) }).pass, false, '1m WAIT 50 is not > 50');
  assert.equal(alignmentGate({ direction: 'SELL', frames: frames({ m1: ['BUY', 80] }) }).pass, false, '1m opposite side');
  const missing = frames(); missing[1] = { ...missing[1], stale: true };
  assert.deepEqual(alignmentGate({ direction: 'SELL', frames: missing }).conflicts, ['5m unavailable'], 'a stale 5m fails closed');
});

/* ---------------- gate 3: extension ---------------- */
test('extension gate: SELL blocked > 1.5×ATR below EMA200, BUY blocked > 1.5×ATR above', () => {
  assert.equal(extensionGate({ direction: 'SELL', price: 100 - 1.6 * 2, ema200: 100, atr: 2 }).pass, false);
  assert.equal(extensionGate({ direction: 'SELL', price: 100 - 1.5 * 2, ema200: 100, atr: 2 }).pass, true, 'exactly 1.5×ATR is allowed');
  assert.equal(extensionGate({ direction: 'SELL', price: 110, ema200: 100, atr: 2 }).pass, true, 'a SELL above EMA200 is not a chase');
  assert.equal(extensionGate({ direction: 'BUY', price: 100 + 1.6 * 2, ema200: 100, atr: 2 }).pass, false);
  assert.equal(extensionGate({ direction: 'BUY', price: 90, ema200: 100, atr: 2 }).pass, true);
  assert.equal(extensionGate({ direction: 'SELL', price: 100, ema200: null, atr: 2 }).pass, false, 'missing EMA200 fails closed');
  const below = evaluateSignalGates({ direction: 'SELL', frames: frames({ price: 3645, ema200: 3652, atr: 4 }) });
  assert.equal(below.gates.extension.pass, false, 'range-top SELL 1.75×ATR below EMA200 is still a chase');
  assert.equal(below.gates.extension.distanceAtr, -1.75);
  assert.equal(below.verdict, 'WAIT'); assert.deepEqual(below.reasons, ['overextended']);
  const blocked = evaluateSignalGates({ direction: 'SELL', frames: frames({ structure: 'BEARISH_LH_LL', price: 3690, ema200: 3700, atr: 4, high: 3700, low: 3600 }) });
  assert.equal(blocked.gates.extension.pass, false); assert.ok(blocked.reasons.includes('overextended')); assert.equal(blocked.verdict, 'WAIT');
});

/* ---------------- gate 4: reward:risk ---------------- */
test('reward:risk gate: RR < 1.5 is rejected and no ticket or checklist can pass', () => {
  const levels = rangeLevels({ direction: 'SELL', price: 3630, fib: { swingHigh: HIGH, swingLow: LOW, structure: 'RANGING' }, atr: 4 });
  assert.equal(levels.stop, HIGH + 4); assert.equal(levels.target, LOW); assert.equal(levels.basis, 'range-opposite-edge');
  assert.equal(levels.rr, 0.77);
  const gate = rewardRiskGate({ direction: 'SELL', levels });
  assert.equal(gate.pass, false); assert.equal(gate.code, 'RR_BELOW_MIN');
  /* A trend-aligned SELL whose measured-move RR is still below 1.5 is WAIT on RR alone. */
  const lowRR = evaluateSignalGates({ direction: 'SELL', frames: frames({ structure: 'BEARISH_LH_LL', price: 3615, ema200: 3616 }) });
  assert.equal(lowRR.verdict, 'WAIT'); assert.deepEqual(lowRR.reasons, ['RR 0.99 < 1.5']);
  const ticket = buildReviewTicket({ symbol: 'XAU/USD', gated: lowRR, balance: 10000, riskPct: 0.25 });
  assert.equal(ticket.ok, false);
  /* Owner option 2 (25 Dec 2026): trend-aligned SELL on BEARISH_LH_LL uses a measured-move target. */
  const trendLevels = rangeLevels({ direction: 'SELL', price: 3630, fib: { swingHigh: HIGH, swingLow: LOW, structure: 'BEARISH_LH_LL' }, atr: 4 });
  assert.equal(trendLevels.basis, 'trend-measured-move');
  assert.equal(trendLevels.target, LOW - (HIGH - LOW));
  assert.equal(trendLevels.stop, HIGH + 4);
  assert.ok(trendLevels.rr > 1.5);
  /* Even a hand-built ticket with RR < 1.5 can never satisfy the checklist. */
  const forged = { ok: true, rr: 1.4, direction: 'SELL' };
  assert.equal(checklistResult(forged, { a: true, b: true, c: true, d: true }).ok, false);
  assert.equal(GATE_RULES.minRewardRisk, 1.5);
});

/* ---------------- gate 4, owner option 3 (28 Dec 2026): stop beyond the last pullback ---------------- */
test('option 3: a trend-aligned stop sits beyond the last pullback + 1×ATR; a range market, a missing pivot and a pivot behind the price keep the range stop', () => {
  assert.equal(GATE_RULES.pullbackStopEnabled, true);
  const fib = { swingHigh: 100, swingLow: 90, structure: 'BULLISH_HH_HL', lastPivotLow: 95.5, lastPivotHigh: 99 };
  const buy = rangeLevels({ direction: 'BUY', price: 98, fib, atr: 1 });
  assert.equal(buy.stopBasis, 'trend-pullback');
  assert.equal(buy.stop, 94.5, 'last pullback low 95.5 − 1×ATR');
  assert.equal(buy.basis, 'trend-measured-move');
  assert.equal(buy.target, 110);
  assert.equal(buy.rr, 3.43);
  const sell = rangeLevels({ direction: 'SELL', price: 92, fib: { ...fib, structure: 'BEARISH_LH_LL' }, atr: 1 });
  assert.equal(sell.stopBasis, 'trend-pullback');
  assert.equal(sell.stop, 100, 'last pullback high 99 + 1×ATR');
  assert.equal(sell.target, 80);
  assert.equal(sell.rr, 1.5);

  /* The same market without a pivot in its context frame is unchanged: the far range extreme + 1×ATR. */
  const noPivot = rangeLevels({ direction: 'BUY', price: 98, fib: { swingHigh: 100, swingLow: 90, structure: 'BULLISH_HH_HL' }, atr: 1 });
  assert.equal(noPivot.stopBasis, 'range-extreme');
  assert.equal(noPivot.stop, 89);
  assert.equal(noPivot.rr, 1.33);
  /* A pivot that is behind the entry cannot stop the trade, so it is not used. */
  const behind = rangeLevels({ direction: 'BUY', price: 94, fib: { ...fib, lastPivotLow: 96 }, atr: 1 });
  assert.equal(behind.stopBasis, 'range-extreme');
  assert.equal(behind.stop, 89);
  /* RANGING keeps the range rule and the range-opposite-edge target. */
  const ranging = rangeLevels({ direction: 'BUY', price: 98, fib: { ...fib, structure: 'RANGING' }, atr: 1 });
  assert.equal(ranging.stopBasis, 'range-extreme');
  assert.equal(ranging.basis, 'range-opposite-edge');
  assert.equal(ranging.stop, 89);
  assert.equal(ranging.rr, 0.22);
  /* A SELL on a bullish structure is not trend-aligned: its stop stays at the range extreme. */
  const counter = rangeLevels({ direction: 'SELL', price: 95, fib, atr: 1 });
  assert.equal(counter.stopBasis, 'range-extreme');
  assert.equal(counter.stop, 101);

  /* Through the gates: the range stop rejected this trend BUY on reward:risk; the pullback stop does not. */
  const market = { m1: ['BUY', 70], m5: ['BUY', 70], m15: ['BUY', 70], price: 98, ema200: 97, structure: 'BULLISH_HH_HL', atr: 1, high: 100, low: 90 };
  const withheld = evaluateSignalGates({ direction: 'BUY', frames: frames(market) });
  assert.equal(withheld.verdict, 'WAIT');
  assert.deepEqual(withheld.reasons, ['RR 1.33 < 1.5']);
  assert.equal(withheld.context.stopBasis, 'range-extreme');
  const published = evaluateSignalGates({ direction: 'BUY', frames: frames({ ...market, pivotLow: 95.5 }) });
  assert.equal(published.verdict, 'BUY');
  assert.equal(published.actionable, true);
  assert.equal(published.levels.stopBasis, 'trend-pullback');
  assert.equal(published.gates.rr.rr, 3.43, 'risk 3.5 to the pullback stop, reward 12 to the measured move');
  assert.equal(published.context.stopBasis, 'trend-pullback');
  assert.equal(published.context.lastPivotLow, 95.5);
});

/* ---------------- actionable case and the informational ticket ---------------- */
test('an aligned SELL range-top fade is ACTIONABLE and gets a fully derived informational ticket', () => {
  const gated = evaluateSignalGates({ direction: 'SELL', frames: frames({ price: 3645, ema200: 3640, atr: 4 }) });
  assert.equal(gated.verdict, 'SELL'); assert.equal(gated.actionable, true); assert.equal(gated.setup, 'SELL range-top fade');
  assert.equal(actionabilityLabel(78, gated), 'Confluence 78/100 — Actionability: ACTIONABLE (SELL range-top fade)');
  const ticket = buildReviewTicket({ symbol: 'XAU/USD', gated, balance: 10000, riskPct: 0.25, contractSize: 100 });
  assert.equal(ticket.ok, true);
  assert.equal(ticket.label, INFORMATIONAL_LABEL);
  assert.equal(INFORMATIONAL_LABEL, 'INFORMATIONAL SIGNAL — NOT AN ORDER OR TRADE AUTHORIZATION.');
  assert.equal(ticket.orderType, 'Sell — Market');
  assert.equal(ticket.entry, 3645);
  assert.equal(ticket.stopLoss, HIGH + 4, 'SL beyond the range high + 1×ATR');
  assert.equal(ticket.takeProfit, LOW, 'TP at the range low');
  assert.equal(Number(ticket.stopDistance.toFixed(2)), 6.88);
  assert.equal(ticket.rr, 4.63);
  /* size = balance × risk% ÷ SL distance = 25 / 6.88 = 3.6337 units; 100 oz/lot → 0.03 lots (rounded down). */
  assert.deepEqual(ticket.size, { riskAmount: 25, units: 3.6337, lots: 0.03 });
  assert.equal(positionSize({ balance: 10000, riskPct: 0.25, stopDistance: 6.88 }).lots, null, 'no contract size → no lot guess');
  assert.equal(positionSize({ balance: 0, riskPct: 0.25, stopDistance: 6.88 }), null);
  const buy = evaluateSignalGates({ direction: 'BUY', frames: frames({ m1: ['BUY', 70], m5: ['BUY', 70], m15: ['BUY', 70], price: 3615, ema200: 3618, atr: 4 }) });
  assert.equal(buy.verdict, 'BUY'); assert.equal(buy.setup, 'BUY range-bottom fade');
  const buyTicket = buildReviewTicket({ symbol: 'XAU/USD', gated: buy, balance: 5000, riskPct: 1 });
  assert.equal(buyTicket.orderType, 'Buy — Market'); assert.equal(buyTicket.stopLoss, LOW - 4); assert.equal(buyTicket.takeProfit, HIGH);
});

test('a WAIT engine verdict is never turned into a direction by the gates', () => {
  for (const direction of ['WAIT', 'NO TRADE', null]) {
    const gated = evaluateSignalGates({ direction, frames: frames({ price: 3615 }) });
    assert.equal(gated.verdict, 'WAIT'); assert.equal(gated.actionable, false);
    assert.equal(gated.reasons[0], 'no directional confluence');
  }
});

test('checklist needs all four items acknowledged and the cheat sheet has the four pending types the right way round', () => {
  const gated = evaluateSignalGates({ direction: 'SELL', frames: frames({ price: 3645, ema200: 3640 }) });
  const ticket = buildReviewTicket({ symbol: 'XAU/USD', gated, balance: 10000, riskPct: 0.25 });
  assert.deepEqual(CHECKLIST_ITEMS.map(i => i.id), ['a', 'b', 'c', 'd']);
  assert.equal(checklistResult(ticket, { a: true, b: true, c: true }).ok, false);
  assert.equal(checklistResult(ticket, { a: true, b: true, c: true, d: true }).ok, true);
  assert.deepEqual(PENDING_ORDER_CHEAT_SHEET.map(r => [r.type, r.where.split(' ')[0]]), [['Sell Limit', 'ABOVE'], ['Sell Stop', 'BELOW'], ['Buy Limit', 'BELOW'], ['Buy Stop', 'ABOVE']]);
});

/* ---------------- reliability: circuit breaker, one trade at a time, trade log ---------------- */
test('circuit breaker counts losing MT5 positions closed today (partials once, net of costs); one trade at a time', () => {
  const now = new Date(2026, 11, 21, 15, 0, 0).getTime();
  const t = h => Math.floor(new Date(2026, 11, 21, h, 0, 0).getTime() / 1000);
  const yesterday = Math.floor(new Date(2026, 11, 20, 15, 0, 0).getTime() / 1000);
  const deals = [
    { entry_kind: 'IN', position_id: 1, net_profit: -0.5, time: t(8) },
    { entry_kind: 'OUT', position_id: 1, net_profit: -4, time: t(9) },
    { entry_kind: 'OUT', position_id: 2, net_profit: -3, time: t(10) },
    { entry_kind: 'OUT', position_id: 2, net_profit: 5, time: t(11) }, /* partial closes net +2 → not a loss */
    { entry_kind: 'OUT', position_id: 3, net_profit: -1, time: t(12) },
    { entry_kind: 'OUT', position_id: 4, net_profit: -9, time: yesterday },
  ];
  assert.equal(losingTradesToday(deals, now), 2);
  const clear = tradingGuard({ account: { source: 'mt5', openPositions: 0, deals }, nowMs: now });
  assert.equal(clear.breaker, false); assert.equal(clear.blocked, false);
  const third = [...deals, { entry_kind: 'OUT', position_id: 5, profit: -2, commission: -0.1, swap: 0, fee: 0, time: t(13) }];
  const tripped = tradingGuard({ account: { source: 'mt5', openPositions: 0, deals: third }, nowMs: now });
  assert.equal(tripped.lossesToday, 3); assert.equal(tripped.breaker, true);
  assert.equal(tripped.message, 'Daily loss limit reached — trading paused until tomorrow.');
  assert.equal(DAILY_LOSS_MESSAGE, tripped.message);
  assert.equal(tradingGuard({ account: { source: 'mt5', openPositions: 0, deals: third }, nowMs: new Date(2026, 11, 22, 0, 1).getTime() }).breaker, false, 'resets tomorrow');
  const open = tradingGuard({ account: { source: 'mt5', openPositions: 1, deals: [] }, nowMs: now });
  assert.equal(open.oneTradeBlock, true); assert.equal(open.message, ONE_TRADE_MESSAGE);
  /* Without an MT5 account the trade log is the record. */
  const log = [
    { id: 'a', symbol: 'XAU/USD', taken: true, outcome: 'loss', outcomeAt: now - 1000 },
    { id: 'b', symbol: 'XAU/USD', taken: true, outcome: 'loss', outcomeAt: now - 2000 },
    { id: 'c', symbol: 'XAU/USD', taken: true, outcome: null },
  ];
  const fallback = tradingGuard({ account: null, log, nowMs: now });
  assert.equal(fallback.source, 'Trade log on this device'); assert.equal(fallback.lossesToday, 2); assert.equal(fallback.openPositions, 1); assert.equal(fallback.blocked, true);
});

test('trade log records timestamp, verdict, gate results, score and taken; dedupes refreshes; review unlocks after 20 trades', () => {
  const blockedModel = { generatedAt: 1000, qualityScore: 84, gates: evaluateSignalGates({ direction: 'SELL', frames: frames({ m1: ['WAIT', 31] }) }) };
  const entry = logEntry({ symbol: 'XAU/USD', model: blockedModel, nowMs: 1000 });
  assert.deepEqual(Object.keys(entry).sort(), ['actionability', 'at', 'confluenceVerdict', 'gates', 'id', 'outcome', 'outcomeAt', 'reasons', 'score', 'symbol', 'taken', 'verdict'].sort());
  assert.deepEqual(entry.gates, { structure: 'BLOCK', alignment: 'BLOCK', extension: 'PASS', rr: 'BLOCK' });
  assert.equal(entry.verdict, 'WAIT'); assert.equal(entry.confluenceVerdict, 'SELL'); assert.equal(entry.score, 84); assert.equal(entry.taken, false);
  let log = appendLog([], entry);
  log = appendLog(log, logEntry({ symbol: 'XAU/USD', model: { ...blockedModel, generatedAt: 2000 }, nowMs: 2000 }));
  assert.equal(log.length, 1, 'an identical refresh is not a new signal');
  assert.equal(logEntry({ symbol: 'XAU/USD', model: { generatedAt: 1, qualityScore: 30, gates: evaluateSignalGates({ direction: 'WAIT', frames: frames() }) }, nowMs: 1 }), null, 'no engine lean → nothing to log');
  for (let i = 0; i < REVIEW_AFTER_TRADES; i++) {
    const gated = evaluateSignalGates({ direction: 'SELL', frames: frames({ price: 3645, ema200: 3640 + (i % 2) }) });
    const row = { ...logEntry({ symbol: 'S' + i, model: { generatedAt: 10 + i, qualityScore: 70, gates: gated }, nowMs: 10 + i }) };
    log = appendLog(log, row);
    log = markTaken(log, row.id);
    log = recordOutcome(log, row.id, i % 3 === 0 ? 'loss' : 'win', 100 + i);
  }
  const review = logReview(log);
  assert.equal(review.taken, 20); assert.equal(review.unlocked, true);
  assert.equal(review.losses, 7); assert.equal(review.wins, 13);
  assert.equal(logReview(log.slice(0, 15)).unlocked, false);
});

/* ---------------- real engine end to end ---------------- */
test('real seven-timeframe engine: an over-stretched selloff leans SELL but is published as WAIT with reasons', () => {
  const NOW = Date.UTC(2026, 11, 15, 9, 0, 0);
  const series = gran => { const end = Math.floor(NOW / 1000 / gran) * gran; const out = []; let price = 3800;
    for (let i = 240; i >= 0; i--) { const open = price; const close = price - 0.9 + Math.sin(i / 3) * 0.5; out.push({ time: end - i * gran, open, high: Math.max(open, close) + 0.6, low: Math.min(open, close) - 0.6, close, volume: 100 }); price = close; }
    return out; };
  const histories = Object.fromEntries([['M1', 60], ['M5', 300], ['M15', 900], ['M30', 1800], ['H1', 3600], ['H4', 14400], ['D1', 86400]].map(([k, g]) => [k, { source: 'Deterministic test series', candles: series(g) }]));
  const model = buildMultiTimeframeAnalysis({ symbol: 'XAU/USD', histories, nowMs: NOW });
  assert.equal(model.ok, true);
  assert.equal(model.confluenceVerdict, 'SELL');
  assert.equal(model.verdict, 'WAIT');
  assert.equal(model.actionability, 'BLOCKED');
  assert.ok(model.gates.reasons.includes('overextended'));
  assert.equal(model.gates.context.frame, '15m');
  assert.match(model.conflicts.join(' '), /blocked by the signal gates/);
});

/* ---------------- mounted panel ---------------- */
function panelFixture({ account = null } = {}) {
  const html = read('index.html');
  const start = html.indexOf('<section class="sa-card sa-review"');
  const end = html.indexOf('<div class="sa-cards">', start);
  const dom = new JSDOM(`<body><div id="root">${html.slice(start, end)}</div></body>`, { url: 'http://127.0.0.1:8788/app' });
  const doc = dom.window.document;
  const store = new Map();
  const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  let now = new Date(2026, 11, 21, 10, 0, 0).getTime();
  const reads = [];
  const panel = mountSignalReviewPanel({ root: doc.getElementById('root'), storage, now: () => now, tradeContext: account ? async () => { reads.push(now); return account(); } : null });
  const q = key => doc.querySelector(`[data-sa="${key}"]`);
  return { dom, doc, panel, q, store, reads, advance: ms => { now += ms; } };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

test('mounted panel: blocked verdict shows reasons, no ticket; actionable verdict → ticket, checklist, log, one-trade and breaker', async () => {
  const f = panelFixture();
  try {
    assert.equal([...f.doc.querySelectorAll('[data-sa="rvLabel"]')].every(n => n.textContent === INFORMATIONAL_LABEL), true);
    assert.equal(f.q('rvCheat').querySelectorAll('tr').length, 4);
    const blocked = { generatedAt: 1, qualityScore: 84, verdict: 'WAIT', actionability: 'BLOCKED', gates: evaluateSignalGates({ direction: 'SELL', frames: frames({ m1: ['WAIT', 31] }) }) };
    f.panel.update(blocked, 'XAU/USD', true);
    assert.equal(f.q('rvOpen').disabled, true);
    assert.match(f.q('rvStatus').textContent, /No ticket: WAIT — SELL blocked \(reasons: SELL at range bottom, TF conflict, RR 0\.22 < 1\.5\)/);
    assert.equal(f.q('rvGates').querySelectorAll('li[data-state="BLOCK"]').length, 3);
    assert.equal(f.q('rvLogRows').querySelectorAll('tr[data-log-id]').length, 1, 'the blocked SELL is logged');

    const gated = evaluateSignalGates({ direction: 'SELL', frames: frames({ price: 3645, ema200: 3640 }) });
    f.panel.update({ generatedAt: 2, qualityScore: 78, verdict: 'SELL', actionability: 'ACTIONABLE', gates: gated }, 'XAU/USD', true);
    assert.equal(f.q('rvOpen').disabled, false);
    f.q('rvBalance').value = '10000'; f.q('rvBalance').dispatchEvent(new f.dom.window.Event('input', { bubbles: true }));
    f.q('rvOpen').click(); await settle(); await settle();
    assert.equal(f.q('rvSheet').hidden, false);
    const ticketText = f.q('rvSheetRows').textContent;
    assert.match(ticketText, /Sell — Market/); assert.match(ticketText, /3651\.88/); assert.match(ticketText, /3613\.14/); assert.match(ticketText, /4\.63/);
    assert.match(ticketText, /Risk 25 \(0\.25% of 10000\)/);

    f.q('rvChecklistOpen').click();
    assert.equal(f.q('rvModal').hidden, false);
    const boxes = [...f.q('rvChecklist').querySelectorAll('input[data-check]')];
    assert.equal(boxes.length, 4);
    assert.equal(f.q('rvAck').disabled, true);
    boxes.slice(0, 3).forEach(b => { b.checked = true; b.dispatchEvent(new f.dom.window.Event('change', { bubbles: true })); });
    assert.equal(f.q('rvAck').disabled, true, 'three of four is not enough');
    boxes[3].checked = true; boxes[3].dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
    assert.equal(f.q('rvAck').disabled, false);
    f.q('rvAck').click();
    assert.equal(f.q('rvModal').hidden, true);
    const log = f.panel.snapshot().log;
    assert.equal(log[0].taken, true); assert.equal(log[0].actionability, 'ACTIONABLE');
    assert.ok(f.store.get('shelricktech-signal-trade-log-v1').includes('"taken":true'));
    /* One trade at a time (trade-log fallback: taken and no result yet = open). */
    assert.equal(f.q('rvOpen').disabled, true);
    assert.equal(f.q('rvStatus').textContent, ONE_TRADE_MESSAGE);

    /* Record three losses today → circuit breaker. */
    for (let i = 0; i < 3; i++) {
      const id = f.panel.snapshot().log.find(r => r.taken && !r.outcome)?.id;
      if (id) f.doc.querySelector(`button[data-outcome="loss"][data-log-id="${id}"]`).click();
      if (i < 2) {
        f.panel.update({ generatedAt: 10 + i, qualityScore: 78, verdict: 'SELL', actionability: 'ACTIONABLE', gates: evaluateSignalGates({ direction: 'SELL', frames: frames({ price: 3645 - i * 0.1, ema200: 3640 }) }) }, 'XAU/USD', true);
        f.q('rvOpen').click(); await settle(); await settle();
        f.q('rvChecklistOpen').click();
        for (const b of f.q('rvChecklist').querySelectorAll('input[data-check]')) { b.checked = true; b.dispatchEvent(new f.dom.window.Event('change', { bubbles: true })); }
        f.q('rvAck').click();
      }
    }
    assert.equal(f.panel.snapshot().guard.lossesToday, 3);
    assert.equal(f.q('rvStatus').textContent, DAILY_LOSS_MESSAGE);
    assert.equal(f.q('rvOpen').disabled, true);
    assert.equal(f.q('rvGuard').dataset.tone, 'bad');
  } finally { f.panel.dispose(); f.dom.window.close(); }
});

test('mounted panel prefers the connected MT5 account for open positions and losses', async () => {
  const f = panelFixture({ account: () => ({ source: 'mt5', balance: 2500, openPositions: 1, deals: [] }) });
  try {
    const gated = evaluateSignalGates({ direction: 'SELL', frames: frames({ price: 3645, ema200: 3640 }) });
    f.panel.update({ generatedAt: 2, qualityScore: 78, verdict: 'SELL', actionability: 'ACTIONABLE', gates: gated }, 'XAU/USD', true);
    await settle(); await settle();
    assert.equal(f.reads.length, 1);
    assert.equal(f.q('rvBalance').value, '2500');
    assert.equal(f.q('rvOpen').disabled, true);
    assert.match(f.q('rvGuard').textContent, /source: MT5 account \(live read\)/);
  } finally { f.panel.dispose(); f.dom.window.close(); }
});

/* ---------------- analysis-only guarantees ---------------- */
test('gate, review and panel modules have no order, broker-command or HTML-injection path', () => {
  for (const file of ['src/signalgates.js', 'src/signalreview.js', 'src/signalreviewpanel.js']) {
    const src = read(file);
    assert.doesNotMatch(src, /from '\.\/(bridge|localmanual|exnessdemoauto|demosniperui|sniperengine|derivws|derivproxy|execpanel[^']*)\.js'/, file);
    assert.doesNotMatch(src, /innerHTML|insertAdjacentHTML|outerHTML|eval\(|new Function/, file);
    assert.doesNotMatch(src, /fetch\(|XMLHttpRequest|WebSocket|placeOrder|placeBridge|stageSignal|confirm\(/, file);
  }
  const main = read('src/main.js');
  const from = main.indexOf('tradeContext: async () => {');
  assert.ok(from > 0, 'main.js supplies the read-only tradeContext');
  const block = main.slice(from, main.indexOf('if (state.view === \'signals\') void signalAnalyzerController.start();', from));
  assert.match(block, /bridge\.bridgePositions\(\)/); assert.match(block, /bridge\.bridgeDealsHistory\(2\)/);
  assert.doesNotMatch(block, /placeBridge|closeBridge|previewBridge|autotrade|cancelBridge/, 'the account read is read-only');
});
