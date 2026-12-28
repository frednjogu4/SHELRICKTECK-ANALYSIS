/**
 * SHELRICKTECH — the signal gates on the scan / Worker / Gold / bridge reading (audit SIG-01, SIG-02).
 *
 * The deterministic reading (runDeterministicAnalysis → localDecision) votes BUY / SELL from a 2-of-3
 * M1 / M5 / H1 confirmation. The Signal Analyzer runs the same candles through the mandatory signal
 * gates (server/lib/signalgates.js) and, on 21 Dec 2026, published WAIT on every test series where this
 * reading said BUY 71 or SELL 71. One market, two answers. This module closes that gap without a new
 * engine: the reading's own direction goes through the SAME four gates, on frames evaluated by the SAME
 * single-timeframe evaluator (server/lib/tfevaluation.js) the Analyzer uses:
 *
 *   1m / 5m  the finished candles of the reading (closedCandleSets)
 *   15m      the gate context: GATE_CONTEXT_CANDLES finished 15-minute candles (range, ATR, EMA 200)
 *
 * A failed gate turns BUY / SELL into WAIT with the gates' reasons. Missing or stale context fails closed.
 * Entry, stop and targets are NOT changed (the bridge's order sizing and SL/TP stay as they were); only
 * the direction can be withheld. `rrr` becomes the structural reward:risk the gate measured (stop beyond
 * the 15m range extreme + 1×ATR, target at the opposite side); the old fixed TP1/SL ratio is kept,
 * renamed, as `atr_target_ratio`.
 */
import { evaluateSingleTimeframe } from './tfevaluation.js';
import { staleMaStrategy } from './mastrategy.js';
import { evaluateSignalGates, GATE_RULES } from './signalgates.js';
import { GATE_CONTEXT_KEY, GATE_CONTEXT_SEC, GATE_FRAME_CANDLES } from './closedcandles.js';

/** WAIT readings never carry a higher model score than this (the localDecision cap). */
export const WAIT_CONFIDENCE_CAP = 45;
export const GATE_ENGINE = 'signal-gates-v1';
export const RR_BASIS = 'structural: stop beyond the last pullback + 1×ATR (trend-aligned BUY on BULLISH_HH_HL / SELL on BEARISH_LH_LL, owner option 3, 28 Dec 2026) or beyond the 15m range extreme + 1×ATR (RANGING, or no confirmed pullback); target at the opposite side (RANGING) or a measured move of the previous swing (trend-aligned, owner option 2, 25 Dec 2026)';

/* Gate frame key → [candle-set key, candle width in seconds]. */
const FRAME_SOURCES = Object.freeze({ '1m': ['m1', 60], '5m': ['m5', 300], '15m': [GATE_CONTEXT_KEY, GATE_CONTEXT_SEC] });
/* A frame whose newest finished candle ends more than this many of its own widths before the reading's
   newest finished 1m / 5m candle describes an older market: stale, so the gates fail closed. */
const STALE_WIDTHS = 2;

const startSec = (candle) => { const raw = Number(candle && candle.time); return raw > 1e12 ? raw / 1000 : raw; };
const endOf = (candles, sec) => (Array.isArray(candles) && candles.length ? startSec(candles[candles.length - 1]) + sec : 0);
const round = (value, places = 5) => (typeof value === 'number' && Number.isFinite(value) ? Number(value.toFixed(places)) : null);

/**
 * The three gate frames ({ '1m', '5m', '15m' }) from a reading's finished candle sets. Each frame is an
 * evaluateSingleTimeframe() result plus `key` and `stale`. A missing series gives an unavailable frame.
 */
export function gateFramesFromSets(sets) {
  const reference = Math.max(endOf(sets && sets.m1, 60), endOf(sets && sets.m5, 300));
  const frames = {};
  for (const [key, [setKey, sec]] of Object.entries(FRAME_SOURCES)) {
    const all = sets && Array.isArray(sets[setKey]) ? sets[setKey] : [];
    const candles = all.length > GATE_FRAME_CANDLES[key] ? all.slice(-GATE_FRAME_CANDLES[key]) : all;
    const evaluated = evaluateSingleTimeframe(candles, key);
    const end = endOf(candles, sec);
    const stale = evaluated.available === true && (!(reference > 0) || reference - end > STALE_WIDTHS * sec);
    frames[key] = Object.assign({}, evaluated, { key, stale, maStrategy: stale ? staleMaStrategy(evaluated.maStrategy) : evaluated.maStrategy });
  }
  return frames;
}

const isSide = (value) => value === 'BUY' || value === 'SELL';

/** The compact, JSON-safe gate record carried on every gated reading. */
function gateRecord(side, gated) {
  return {
    engine: GATE_ENGINE,
    actionable: gated.actionable,
    actionability: gated.actionability,
    verdict: gated.verdict,
    confluence_verdict: side || 'WAIT',
    headline: gated.headline,
    reasons: gated.reasons.slice(),
    failed: side ? Object.values(gated.gates).filter((g) => !g.pass).map((g) => ({ gate: g.gate, code: g.code, detail: g.detail })) : [],
    context_frame: GATE_RULES.contextFrame,
    min_rr: GATE_RULES.minRewardRisk,
    stop_basis: gated.levels ? gated.levels.stopBasis : null,
    target_basis: gated.levels ? gated.levels.basis : null
  };
}

/**
 * Apply the signal gates to one decision (localDecision / sanitized AI decision shape). `det` is the
 * runDeterministicAnalysis() result; its `gateFrames` come from the same finished candles. Pure.
 */
export function applyGates(decision, det) {
  const d = decision && typeof decision === 'object' ? decision : {};
  const raw = String(d.signal || 'WAIT').toUpperCase();
  const side = isSide(raw) ? raw : null;
  const frames = det && det.gateFrames && typeof det.gateFrames === 'object' ? det.gateFrames : {};
  const gated = evaluateSignalGates({ direction: side || 'WAIT', frames });
  const levels = side ? gated.levels : null;
  const out = Object.assign({}, d, {
    rrr: levels && typeof levels.rr === 'number' ? levels.rr : null,
    atr_target_ratio: typeof d.rrr === 'number' && Number.isFinite(d.rrr) ? d.rrr : null,
    rr_basis: RR_BASIS,
    structural_stop: levels ? round(levels.stop) : null,
    structural_target: levels ? round(levels.target) : null,
    gates: gateRecord(side, gated)
  });
  if (side && !gated.actionable) {
    const why = gated.reasons.join(', ') || 'gate failed';
    out.signal = 'WAIT';
    out.confidence = Math.min(Number.isFinite(Number(d.confidence)) ? Number(d.confidence) : 0, WAIT_CONFIDENCE_CAP);
    out.rationale = side + ' withheld by the signal gates (' + why + '). ' + String(d.rationale || '');
    out.risks = ['Signal gates blocked the ' + side + ': ' + why + '.', ...(Array.isArray(d.risks) ? d.risks : [])].slice(0, 6);
  }
  return out;
}

/** WAIT reason for a reading the gates withheld; null when the gates did not change the direction. */
export function gateWaitReason(decision) {
  const g = decision && decision.gates;
  if (!g || g.actionable || !isSide(g.confluence_verdict)) return null;
  const detail = (g.failed || []).map((f) => f.detail).join(' ');
  return { code: 'GATE_BLOCKED', detail: (g.headline || 'Signal gates blocked the ' + g.confluence_verdict) + (detail ? ': ' + detail : '.') };
}
