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
import { evaluateMallahUnified, mallahUnavailable } from './mallah.js';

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
  /* Mallah Unified confluence diagnostics (additive only; never gates). Computed
     once per reading from the same finished sets and attached non-enumerably so
     the frames object keeps its exact enumerable keys ['1m','5m','15m']. */
  try {
    const mallahUnified = evaluateMallahUnified({ m1: sets && sets.m1, m5: sets && sets.m5, m15: sets && sets[GATE_CONTEXT_KEY], h1: sets && sets.h1 });
    Object.defineProperty(frames, 'mallahUnified', { value: mallahUnified, enumerable: false });
  } catch {
    Object.defineProperty(frames, 'mallahUnified', { value: mallahUnavailable('Mallah Unified evaluation failed on this reading.'), enumerable: false });
  }
  return frames;
}

const isSide = (value) => value === 'BUY' || value === 'SELL';

/** Compact outcome of one gate for the carried record (PASS and FAIL alike, so a reviewer sees every gate,
 * not only the ones that held the direction back). Alignment also carries its per-frame readings/conflicts. */
function gateOutcome(g) {
  const out = { gate: g.gate, pass: g.pass === true, code: g.code || null, detail: g.detail || '' };
  if (g.gate === 'alignment') { out.readings = g.readings || []; out.conflicts = g.conflicts || []; }
  if (g.gate === 'extension' && typeof g.distanceAtr === 'number') out.distanceAtr = g.distanceAtr;
  if (g.gate === 'rr' && typeof g.rr === 'number') out.rr = g.rr;
  if (g.gate === 'structure') { out.structure = g.structure || null; out.zone = g.zone || null; out.position = typeof g.position === 'number' ? g.position : null; }
  return out;
}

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
    results: Object.values(gated.gates).map(gateOutcome),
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

/* ---------------- signal diagnostics (Phase 6 of the Technical Signal repair) ---------------- */

/**
 * The one timeframe contract every surface must state the same way (2027-01-01 repair):
 * the initial directional decision is a 2-of-3 bias vote over M1 / M5 / H1 (analyzer.js);
 * the mandatory gates then require M1 / M5 / M15 strength alignment and take their levels,
 * structure, EMA200 and ATR from the M15 context frame (signalgates.js). The sets differ by
 * role — confirmation vs managed intraday frames — never by substitution: a missing or stale
 * frame is reported as unavailable and fails closed, and no frame's candles are ever replaced
 * by another timeframe's.
 */
export const TIMEFRAME_CONTRACT = 'Initial direction: M1/M5/H1 bias votes, 2-of-3 (analyzer). Mandatory gates: M1/M5/M15 strength alignment; structure, EMA200, ATR and levels from the M15 context frame. Missing or stale frames are reported and fail closed; no timeframe is substituted.';

const diagNum = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const diagFrame = (label, f) => {
  if (!f) return { label, available: false, stale: false, direction: null, score: null, buyStrength: null, sellStrength: null, bars: null, asOfSec: null, reason: 'frame not evaluated', indicators: null };
  const ind = f.indicators || null;
  return {
    label, available: f.available === true && !f.stale, stale: f.stale === true,
    direction: f.available ? (f.direction || null) : null,
    score: diagNum(f.score), buyStrength: diagNum(f.buyStrength), sellStrength: diagNum(f.sellStrength),
    bars: diagNum(f.bars), asOfSec: diagNum(f.asOfSec),
    reason: f.available ? null : (f.reason || 'unavailable'),
    indicators: ind ? {
      ema9: diagNum(ind.ema9), ema21: diagNum(ind.ema21), ema20: diagNum(ind.ema20), ema50: diagNum(ind.ema50), ema200: diagNum(ind.ema200),
      rsi: diagNum(ind.rsi), macdHist: ind.macd ? diagNum(ind.macd.histogram) : null, atr: diagNum(ind.atr),
      structure: ind.fib && typeof ind.fib.structure === 'string' ? ind.fib.structure : null,
    } : null,
  };
};

/**
 * Per-instrument diagnostics for one gated reading: every timeframe's reading (the three gate
 * frames plus the H1 initial-vote frame), the indicator values behind them, the initial
 * direction before the gates, every gate's PASS/FAIL outcome and the final published state.
 * Pure and JSON-safe; a missing input stays null and says why — nothing is estimated.
 */
export function signalDiagnostics(det, dec) {
  const frames = {};
  const gf = (det && det.gateFrames) || {};
  frames['1m'] = diagFrame('M1', gf['1m']);
  frames['5m'] = diagFrame('M5', gf['5m']);
  frames['15m'] = diagFrame('M15', gf['15m']);
  const h1 = det && det.analyses ? det.analyses.h1 : null;
  frames.h1 = h1 && !h1.error ? {
    label: 'H1', available: true, stale: false, direction: h1.signal || null, score: diagNum(h1.biasScore),
    buyStrength: null, sellStrength: null, bars: Array.isArray(h1.candles) ? h1.candles.length : null, asOfSec: null,
    reason: null,
    indicators: h1.indicators ? {
      ema9: null, ema21: null, ema20: diagNum(h1.indicators.ema20), ema50: diagNum(h1.indicators.ema50), ema200: diagNum(h1.indicators.ema200),
      rsi: diagNum(h1.indicators.rsi), macdHist: h1.indicators.macd ? diagNum(h1.indicators.macd.histogram) : null, atr: diagNum(h1.indicators.atr), structure: null,
    } : null,
  } : { label: 'H1', available: false, stale: false, direction: null, score: null, buyStrength: null, sellStrength: null, bars: null, asOfSec: null, reason: h1 ? (h1.error || 'unavailable') : 'frame not evaluated', indicators: null };
  const g = dec && dec.gates && typeof dec.gates === 'object' ? dec.gates : null;
  return {
    contract: TIMEFRAME_CONTRACT,
    mallahUnified: gf.mallahUnified || mallahUnavailable('Candle sets were not carried on this surface (no M15 gate context).'),
    frames,
    initialDirection: g ? (g.confluence_verdict || null) : null,
    finalSignal: dec && typeof dec.signal === 'string' ? dec.signal : null,
    gates: g ? {
      actionable: g.actionable === true, headline: g.headline || null, reasons: Array.isArray(g.reasons) ? g.reasons.slice() : [],
      results: Array.isArray(g.results) ? g.results : null, failed: Array.isArray(g.failed) ? g.failed : [],
      stopBasis: g.stop_basis || null, targetBasis: g.target_basis || null,
    } : null,
  };
}
