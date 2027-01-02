/**
 * SHELRICKTECH — mandatory signal gates (pure, deterministic, no I/O).
 *
 * Shared by every analysis surface: the Signal Analyzer, the scan / Worker / Gold / bridge reading
 * (server/lib/gateddecision.js) and the Sniper Entry desk (src/sniperdesk/decision.ts).
 *
 * The seven-timeframe confluence engine (src/supervisor.js) answers one question: "how strongly do the
 * indicators lean BUY or SELL?". It does not ask whether the lean is worth trading at all. On 21 Dec it
 * produced "SELL — Quality 84/100" while the market was RANGING, price sat in the bottom quarter of the
 * range and the 1m frame read WAIT 31/100. These gates sit after the engine and decide whether its
 * direction is ACTIONABLE. A failed gate always turns the verdict into WAIT. The engine's lean is kept
 * only as `confluenceVerdict` so a reviewer can see what was blocked.
 *
 * Gates (all must pass):
 *   1. Structure  — RANGING market: no trade in the middle 50% of the swing range. Only a SELL fade
 *                   in the top 25% or a BUY fade in the bottom 25% may pass.
 *   2. Alignment  — 1m, 5m and 15m must each agree with the direction. The single exception is a 1m
 *                   reading of WAIT whose strengthless reader still leans the needed way: the side's own
 *                   strength (buyStrength for a BUY, sellStrength for a SELL) above 50. The frame's
 *                   headline `score` is the LARGER of the two strengths, so on its own it cannot tell a
 *                   1m that leans BUY from one that leans SELL — using it here once let a SELL-leaning 1m
 *                   "confirm" a BUY (found in the 2027-01-01 Technical Signal repair). Frames that carry
 *                   no strengths at all fall back to `score` (legacy frame shapes). Anything else
 *                   (opposite side, weak 1m WAIT, 5m/15m WAIT, missing frame) is a conflict.
 *   3. Extension  — no SELL when price is more than 1.5×ATR below EMA200, no BUY when more than
 *                   1.5×ATR above it (chasing an over-stretched move).
 *   4. Reward:risk — the informational ticket's levels must give RR ≥ 1.5. The stop sits beyond the
 *                   range extreme + 1×ATR, or beyond the last pullback + 1×ATR on a trend-aligned
 *                   direction (option 3, 28 Dec 2026); the target is the opposite side of the range,
 *                   or a measured move of the previous swing on a trend-aligned direction (option 2).
 *
 * Every gate fails closed: when the data it needs is missing it blocks and says so, never passes.
 * Confluence is a technical score. It is never a probability of profit.
 */

import { ANALYSIS_MIN_RR } from './rrpolicy.js';

export const GATE_RULES = Object.freeze({
  rangeEdgeFraction: 0.25,
  alignmentFrames: Object.freeze(['1m', '5m', '15m']),
  oneMinuteWaitMinScore: 50,
  extensionAtr: 1.5,
  stopAtrBuffer: 1,
  minRewardRisk: ANALYSIS_MIN_RR,
  /* The range, ATR and EMA200 come from the 15m frame: the slowest of the three alignment frames and
     the one a manual intraday entry is managed on. The current price is the newest closed 1m candle. */
  contextFrame: '15m',
  priceFrame: '1m',
  /* Owner decision 25 Dec 2026 (docs/ALL_MARKETS_SIGNAL_CHECK.md option 2): trending structures use a
     measured-move target from the previous swing instead of the range edge price is already at.
     RANGING markets keep the range-opposite-edge target and the range-edge structure gate. */
  trendTargetEnabled: true,
  trendStructures: Object.freeze(['BULLISH_HH_HL', 'BEARISH_LH_LL']),
  /* Owner decision 28 Dec 2026 (option 3 of the same document): on a trend-aligned direction the stop
     sits beyond the LAST PULLBACK — the most recent confirmed pivot low for a BUY, pivot high for a SELL
     (fib.lastPivotLow / fib.lastPivotHigh of the 15m context frame) — plus 1×ATR, instead of beyond the
     far side of the whole 15m range. RANGING markets, a direction that does not match the structure, and
     a context frame without that pivot keep the range-extreme stop, so the stop can only ever be the same
     or nearer: the risk side is never widened by this rule. */
  pullbackStopEnabled: true,
  /* A trend-pullback stop may only sit beyond a pivot that is still the LAST
     pullback, not a stale one: fibonacciAndLevels confirms fractals two bars
     after they print, so the freshest possible age is 2 bars; beyond this
     many bars the pivot is too old to describe the current pullback and the
     range-extreme stop applies instead. A fib object that carries no age at
     all (hand-built fixtures) keeps the previous behaviour — production
     frames always come from fibonacciAndLevels and always carry the age. */
  maxPullbackAgeBars: 30,
});

export const INFORMATIONAL_LABEL = 'INFORMATIONAL SIGNAL — NOT AN ORDER OR TRADE AUTHORIZATION.';

const finite = value => typeof value === 'number' && Number.isFinite(value);
const isSide = value => value === 'BUY' || value === 'SELL';
const round = (value, places = 5) => finite(value) ? Number(value.toFixed(places)) : null;

/** Gate 1 — market structure / position inside the swing range. */
export function structureGate({ direction, price, fib, rules = GATE_RULES } = {}) {
  const high = fib?.swingHigh, low = fib?.swingLow, structure = fib?.structure || null;
  if (!finite(price) || !finite(high) || !finite(low) || high <= low || !structure) {
    return { gate: 'structure', pass: false, code: 'STRUCTURE_UNAVAILABLE', short: 'structure unverified', detail: 'Swing range or structure is unavailable; the gate cannot confirm an edge.', structure, zone: null, position: null, setup: null, allowed: null };
  }
  const range = high - low;
  const position = (price - low) / range;
  const edge = rules.rangeEdgeFraction;
  const zone = position <= edge ? 'BOTTOM' : position >= 1 - edge ? 'TOP' : 'MID';
  const base = { gate: 'structure', structure, zone, position: round(position, 4), swingHigh: high, swingLow: low, range: round(range) };
  if (structure !== 'RANGING') {
    return { ...base, pass: true, code: 'TRENDING', short: '', detail: `${structure.replaceAll('_', ' ')} structure; the range-position rule applies only to RANGING markets.`, setup: null, allowed: ['BUY', 'SELL'] };
  }
  const allowed = zone === 'TOP' ? ['SELL'] : zone === 'BOTTOM' ? ['BUY'] : [];
  const setup = zone === 'TOP' ? 'SELL range-top fade' : zone === 'BOTTOM' ? 'BUY range-bottom fade' : null;
  const where = `price at ${Math.round(position * 100)}% of the ${round(low)}–${round(high)} range`;
  if (zone === 'MID') return { ...base, pass: false, code: 'MID_RANGE', short: 'mid-range', detail: `WAIT — mid-range, no edge (${where}).`, setup, allowed };
  if (!isSide(direction)) return { ...base, pass: false, code: 'NO_DIRECTION', short: 'no direction', detail: `RANGING; only a ${setup} could qualify (${where}), and the engine shows no direction.`, setup, allowed };
  if (!allowed.includes(direction)) return { ...base, pass: false, code: 'WRONG_EDGE', short: `${direction} at range ${zone.toLowerCase()}`, detail: `RANGING with ${where}: only a ${setup} is allowed here, never a ${direction}.`, setup, allowed };
  return { ...base, pass: true, code: 'RANGE_FADE', short: '', detail: `${setup} (${where}).`, setup, allowed };
}

/** Gate 2 — 1m / 5m / 15m must agree with the direction (1m WAIT with score > 50 tolerated). */
export function alignmentGate({ direction, frames, rules = GATE_RULES } = {}) {
  const byKey = key => (Array.isArray(frames) ? frames.find(frame => frame?.key === key) : frames?.[key]) || null;
  const readings = rules.alignmentFrames.map(key => {
    const frame = byKey(key);
    const available = Boolean(frame && frame.available !== false && !frame.stale && typeof frame.direction === 'string');
    return { key, available, direction: available ? frame.direction : null, score: available && finite(frame.score) ? frame.score : null,
      buyStrength: available && finite(frame.buyStrength) ? frame.buyStrength : null,
      sellStrength: available && finite(frame.sellStrength) ? frame.sellStrength : null };
  });
  if (!isSide(direction)) return { gate: 'alignment', pass: false, code: 'NO_DIRECTION', short: 'no direction', detail: 'No directional verdict to align.', readings, conflicts: [] };
  const conflicts = [];
  for (const r of readings) {
    if (!r.available) { conflicts.push(`${r.key} unavailable`); continue; }
    if (r.direction === direction) continue;
    if (r.key === '1m' && r.direction === 'WAIT') {
      const sideStrength = direction === 'BUY' ? r.buyStrength : r.sellStrength;
      if (finite(sideStrength) ? sideStrength > rules.oneMinuteWaitMinScore : finite(r.score) && r.score > rules.oneMinuteWaitMinScore) continue;
    }
    conflicts.push(`${r.key} ${r.direction}${finite(r.score) ? ' ' + r.score : ''}`);
  }
  if (conflicts.length) return { gate: 'alignment', pass: false, code: 'TF_CONFLICT', short: 'TF conflict', detail: `${direction} is not confirmed on the low timeframes: ${conflicts.join(', ')}. Needed: 1m, 5m and 15m all ${direction} (1m may be WAIT only when its ${direction} strength > ${rules.oneMinuteWaitMinScore}).`, readings, conflicts };
  return { gate: 'alignment', pass: true, code: 'ALIGNED', short: '', detail: `1m / 5m / 15m confirm ${direction}.`, readings, conflicts };
}

/** Gate 3 — do not chase: price versus EMA200 measured in ATRs. */
export function extensionGate({ direction, price, ema200, atr, rules = GATE_RULES } = {}) {
  if (!isSide(direction)) return { gate: 'extension', pass: false, code: 'NO_DIRECTION', short: 'no direction', detail: 'No directional verdict to check.', distanceAtr: null };
  if (!finite(price) || !finite(ema200) || !finite(atr) || atr <= 0) return { gate: 'extension', pass: false, code: 'EXTENSION_UNAVAILABLE', short: 'extension unverified', detail: 'EMA200 or ATR is unavailable; over-extension cannot be ruled out.', distanceAtr: null };
  const distanceAtr = (price - ema200) / atr;
  const limit = rules.extensionAtr;
  const stretched = direction === 'SELL' ? distanceAtr < -limit : distanceAtr > limit;
  const text = `${Math.abs(distanceAtr).toFixed(2)}×ATR ${distanceAtr < 0 ? 'below' : 'above'} EMA200`;
  if (stretched) return { gate: 'extension', pass: false, code: 'OVEREXTENDED', short: 'overextended', detail: `${direction} blocked: price is ${text} (limit ${limit}×ATR).`, distanceAtr: round(distanceAtr, 2) };
  return { gate: 'extension', pass: true, code: 'WITHIN_LIMIT', short: '', detail: `Price is ${text}; within the ${limit}×ATR limit.`, distanceAtr: round(distanceAtr, 2) };
}

/** Reward:risk of a set of levels. */
export function rewardRisk({ direction, entry, stop, target } = {}) {
  if (!isSide(direction) || ![entry, stop, target].every(finite)) return null;
  const risk = direction === 'SELL' ? stop - entry : entry - stop;
  const reward = direction === 'SELL' ? entry - target : target - entry;
  if (!(risk > 0)) return null;
  return Number((reward / risk).toFixed(2));
}

/**
 * Informational levels:
 *  - stop: beyond the range extreme + 1×ATR, or — on a trend-aligned direction (option 3, 28 Dec 2026) —
 *    beyond the last pullback (the most recent confirmed pivot low for a BUY, pivot high for a SELL) + 1×ATR;
 *  - target: for a trend-aligned direction on BULLISH_HH_HL / BEARISH_LH_LL, a measured move of
 *    the previous swing (owner option 2, 25 Dec 2026); otherwise the opposite side of the range.
 * `basis` names the target rule, `stopBasis` the stop rule; both are carried on every gated reading.
 */
export function rangeLevels({ direction, price, fib, atr, rules = GATE_RULES } = {}) {
  const high = fib?.swingHigh, low = fib?.swingLow;
  if (!isSide(direction) || !finite(price) || !finite(high) || !finite(low) || high <= low || !finite(atr) || atr <= 0) return null;
  const structure = fib?.structure || null;
  const trendAligned = rules.trendTargetEnabled === true && rules.trendStructures.includes(structure)
    && ((direction === 'BUY' && structure === 'BULLISH_HH_HL') || (direction === 'SELL' && structure === 'BEARISH_LH_LL'));
  /* The last pullback this direction would be stopped out of. A pivot on the wrong side of the price
     cannot stop the trade (it is behind it), so it is not used: the range-extreme stop applies instead. */
  const pullback = direction === 'BUY' ? fib?.lastPivotLow : fib?.lastPivotHigh;
  const pullbackAge = direction === 'BUY' ? fib?.lastPivotLowAgeBars : fib?.lastPivotHighAgeBars;
  const pullbackFresh = pullbackAge === null || pullbackAge === undefined
    || (finite(pullbackAge) && pullbackAge <= rules.maxPullbackAgeBars);
  const usePullback = rules.pullbackStopEnabled === true && trendAligned && pullbackFresh
    && finite(pullback) && (direction === 'BUY' ? pullback < price : pullback > price);
  const stop = usePullback
    ? (direction === 'BUY' ? pullback - rules.stopAtrBuffer * atr : pullback + rules.stopAtrBuffer * atr)
    : (direction === 'SELL' ? high + rules.stopAtrBuffer * atr : low - rules.stopAtrBuffer * atr);
  const measuredMove = high - low;
  const target = trendAligned
    ? (direction === 'SELL' ? low - measuredMove : high + measuredMove)
    : (direction === 'SELL' ? low : high);
  return {
    entry: price, stop, target,
    basis: trendAligned ? 'trend-measured-move' : 'range-opposite-edge',
    stopBasis: usePullback ? 'trend-pullback' : 'range-extreme',
    pullbackAgeBars: finite(pullbackAge) ? pullbackAge : null,
    pullbackStale: !pullbackFresh,
    stopDistance: Math.abs(price - stop),
    rr: rewardRisk({ direction, entry: price, stop, target }),
  };
}

/** Gate 4 — reward:risk ≥ 1.5 or the trade is rejected. */
export function rewardRiskGate({ direction, levels, rules = GATE_RULES } = {}) {
  if (!isSide(direction)) return { gate: 'rr', pass: false, code: 'NO_DIRECTION', short: 'no direction', detail: 'No directional verdict to size.', rr: null };
  const rr = levels?.rr ?? null;
  if (!finite(rr)) return { gate: 'rr', pass: false, code: 'RR_UNAVAILABLE', short: 'RR unverified', detail: 'Stop/target levels could not be derived (range or ATR missing, or the price is outside the stop). Rejected.', rr: null };
  if (rr < rules.minRewardRisk) return { gate: 'rr', pass: false, code: 'RR_BELOW_MIN', short: `RR ${rr.toFixed(2)} < ${rules.minRewardRisk}`, detail: `Reward:risk ${rr.toFixed(2)} is below ${rules.minRewardRisk}. Rejected.`, rr };
  return { gate: 'rr', pass: true, code: 'RR_OK', short: '', detail: `Reward:risk ${rr.toFixed(2)} ≥ ${rules.minRewardRisk}.`, rr };
}

/**
 * Run every gate. `direction` is the confluence engine's lean (BUY/SELL/WAIT/NO TRADE); `frames` are
 * the per-timeframe evaluations from evaluateSingleTimeframe (each with key, direction, score, close,
 * indicators{ema200, atr, fib}). Returns the gated verdict: BUY/SELL only when ACTIONABLE, else WAIT.
 */
export function evaluateSignalGates({ direction, frames, rules = GATE_RULES } = {}) {
  const pick = key => (Array.isArray(frames) ? frames.find(frame => frame?.key === key) : frames?.[key]) || null;
  const ctx = pick(rules.contextFrame);
  const priceFrame = pick(rules.priceFrame);
  const ctxUsable = Boolean(ctx && ctx.available !== false && !ctx.stale && ctx.indicators);
  const price = priceFrame && priceFrame.available !== false && !priceFrame.stale && finite(priceFrame.close) ? priceFrame.close : ctxUsable && finite(ctx.close) ? ctx.close : null;
  const fib = ctxUsable ? ctx.indicators.fib || null : null;
  const atr = ctxUsable && finite(ctx.indicators.atr) ? ctx.indicators.atr : null;
  const ema200 = ctxUsable && finite(ctx.indicators.ema200) ? ctx.indicators.ema200 : null;
  const side = isSide(direction) ? direction : null;

  const structure = structureGate({ direction: side, price, fib, rules });
  const alignment = alignmentGate({ direction: side, frames, rules });
  const extension = extensionGate({ direction: side, price, ema200, atr, rules });
  const levels = rangeLevels({ direction: side, price, fib, atr, rules });
  const rr = rewardRiskGate({ direction: side, levels, rules });
  const gates = { structure, alignment, extension, rr };

  const failed = side ? Object.values(gates).filter(gate => !gate.pass) : [];
  const actionable = Boolean(side) && failed.length === 0;
  const reasons = side
    ? failed.map(gate => gate.short)
    : ['no directional confluence', ...(structure.code === 'MID_RANGE' ? ['mid-range'] : [])];
  const verdict = actionable ? side : 'WAIT';
  const headline = actionable
    ? (structure.setup || side)
    : !side ? 'WAIT — no directional confluence'
    : structure.code === 'MID_RANGE' ? 'WAIT — mid-range, no edge'
    : `WAIT — ${side} blocked`;
  return {
    confluenceVerdict: direction || null,
    verdict,
    actionable,
    actionability: actionable ? 'ACTIONABLE' : 'BLOCKED',
    headline,
    setup: actionable ? structure.setup : null,
    reasons,
    gates,
    levels,
    context: {
      frame: rules.contextFrame, priceFrame: rules.priceFrame, price, atr, ema200,
      swingHigh: fib?.swingHigh ?? null, swingLow: fib?.swingLow ?? null, structure: fib?.structure ?? null,
      /* Which stop the reward:risk gate measured: 'trend-pullback' (option 3) or 'range-extreme'. */
      stopBasis: levels ? levels.stopBasis : null,
      lastPivotLow: finite(fib?.lastPivotLow) ? fib.lastPivotLow : null,
      lastPivotHigh: finite(fib?.lastPivotHigh) ? fib.lastPivotHigh : null,
      lastPivotLowAgeBars: finite(fib?.lastPivotLowAgeBars) ? fib.lastPivotLowAgeBars : null,
      lastPivotHighAgeBars: finite(fib?.lastPivotHighAgeBars) ? fib.lastPivotHighAgeBars : null,
      maxPullbackAgeBars: rules.maxPullbackAgeBars
    },
  };
}

/** One-line label for the panel: "Confluence 84/100 — Actionability: BLOCKED (reasons: …)". */
export function actionabilityLabel(score, gated) {
  const value = finite(score) ? `${Math.round(score)}/100` : '—/100';
  if (!gated) return `Confluence ${value} — Actionability: —`;
  if (gated.actionable) return `Confluence ${value} — Actionability: ACTIONABLE${gated.setup ? ` (${gated.setup})` : ''}`;
  return `Confluence ${value} — Actionability: BLOCKED (reasons: ${gated.reasons.join(', ') || 'gate failed'})`;
}

/**
 * Apply the gates to a computeMultiTimeframeConfluence()-shaped result. The verdict becomes WAIT
 * unless ACTIONABLE. The engine's own lean survives only as `confluenceVerdict`. qualityScore is
 * unchanged: it is the confluence of that lean, shown next to the BLOCKED reasons.
 */
export function gateConfluence(aggregate, rules = GATE_RULES) {
  if (!aggregate || aggregate.ok !== true) return aggregate;
  const gated = evaluateSignalGates({ direction: aggregate.verdict, frames: aggregate.frames, rules });
  const gateNotes = isSide(aggregate.verdict) && !gated.actionable
    ? [`${aggregate.verdict} confluence blocked by the signal gates: ${Object.values(gated.gates).filter(g => !g.pass).map(g => g.detail).join(' ')}`]
    : [];
  return {
    ...aggregate,
    verdict: gated.verdict,
    confluenceVerdict: aggregate.verdict,
    confluenceScore: aggregate.qualityScore,
    actionable: gated.actionable,
    actionability: gated.actionability,
    gates: gated,
    conflicts: [...(aggregate.conflicts || []), ...gateNotes],
  };
}
