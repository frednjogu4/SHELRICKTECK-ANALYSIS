/* ================================================================
 * PART C item 18 — Universal Signal Card model.
 *
 * A pure presentation read-model: every setup, from any engine and any
 * module, renders through this one shape so the Dashboard, Market
 * Scanner, Signal Analyzer, Pro Scalper, Sniper Entry, Sniper Alerts,
 * Watchlist, Market State, Chart Centre, Historical Analysis and Open
 * Positions all show the SAME fields for the SAME setup id.
 *
 * Nothing is invented to fill a slot: an unavailable value renders as
 * null with its reason, and the card says so.
 * ================================================================ */

export const CARD_VERSION = 'signal-card-v1';

export const REQUIRED_FIELDS = Object.freeze([
  'instrument', 'direction', 'timeframe', 'liquidityTypeSwept', 'sweepPrice',
  'displacementConfirmed', 'bosLevel', 'fvgUpper', 'fvgLower', 'fvgMidpointEntry',
  'stopLoss', 'tp1', 'tp2', 'tp3', 'rewardToRisk', 'confidence',
  'createdAt', 'entryCountdown', 'validityStatus', 'invalidationReason'
]);

const num = (v) => (Number.isFinite(v) ? Number(v) : null);

/**
 * @param {object} combined  analyzeCombined() result (or an ORB-only / SMC-only report)
 * @param {object} [o]
 * @param {number} [o.nowSec]
 * @param {string} [o.sourceModule] which module is rendering this card
 */
export function buildSignalCard(combined, o = {}) {
  const nowSec = Number.isFinite(o.nowSec) ? o.nowSec : Math.floor(Date.now() / 1000);
  const smc = combined && combined.smc ? combined.smc : null;
  const orb = combined && combined.orb ? combined.orb : null;
  const setup = smc && smc.setups && smc.setups.length
    ? smc.setups.slice().sort((a, b) => (b.sequence ? b.sequence.progress : 0) - (a.sequence ? a.sequence.progress : 0))[0]
    : null;
  const plan = setup && setup.plan && !setup.plan.rejected ? setup.plan : null;
  const rejectedPlan = setup && setup.plan && setup.plan.rejected ? setup.plan : null;
  const orbPrimary = orb && orb.ranges && orb.ranges.length ? orb.ranges[0] : null;
  const orbBreakout = orbPrimary && orbPrimary.breakouts && orbPrimary.breakouts.breakouts.length
    ? orbPrimary.breakouts.breakouts[orbPrimary.breakouts.breakouts.length - 1] : null;

  const classification = combined ? combined.classification : 'NO_CONFIRMED_SETUP';
  const direction = combined ? combined.direction : null;

  /* validity + countdown */
  let validityStatus = 'NO_SETUP';
  let invalidationReason = null;
  let countdown = null;
  if (setup && setup.sequence) {
    const st = setup.sequence.status;
    if (st === 'INVALIDATED') { validityStatus = 'INVALIDATED'; invalidationReason = setup.sequence.invalidation ? setup.sequence.invalidation.detail : 'A mandatory condition failed.'; }
    else if (st === 'EXPIRED') { validityStatus = 'EXPIRED'; invalidationReason = 'The plan passed its validity window before price reached the entry zone.'; }
    else if (st === 'BUY_CONFIRMED' || st === 'SELL_CONFIRMED') validityStatus = 'CONFIRMED';
    else if (st === 'ENTRY_ZONE_REACHED' || st === 'WAITING_FOR_RETRACE') validityStatus = 'ACTIVE_WAITING';
    else validityStatus = 'BUILDING';
    if (plan && plan.validity && Number.isFinite(plan.validity.remainingSec)) {
      countdown = {
        seconds: Math.max(0, plan.validity.remainingSec),
        label: plan.countdownLabel,
        expiresIso: plan.validity.expiresIso
      };
    }
  } else if (classification !== 'NO_CONFIRMED_SETUP') {
    validityStatus = 'ORB_ONLY';
  }

  const confidence = setup && setup.sequence ? computeConfidence(setup, combined) : (orbBreakout ? Math.min(60, 30 + (orbPrimary.breakouts.counts.confirmed || 0) * 10) : 0);

  const card = {
    cardVersion: CARD_VERSION,
    /* the separation the platform is built on: this card is analysis output.
       It is not a signal that anything was, or could be, executed. */
    analysisOnly: true,
    executionImplied: false,
    orderPlacementEnabled: false,
    setupId: (combined && combined.setupId) || (setup && setup.setupId) || null,
    fingerprint: (combined && combined.fingerprint) || null,
    version: (combined && combined.version) || 1,
    idempotencyKey: (combined && combined.idempotencyKey) || null,
    sourceModule: o.sourceModule || 'ORB Intelligence',
    renderedAt: new Date(nowSec * 1000).toISOString(),

    instrument: (combined && combined.symbol) || (smc && smc.symbol) || null,
    direction,
    timeframe: (combined && combined.timeframe) || (smc && smc.timeframe) || null,
    classification,
    engineAgreement: combined ? combined.agreement : null,
    confirmed: combined ? combined.confirmed === true : false,

    /* --- liquidity --- */
    liquidityTypeSwept: setup && setup.liquidity ? setup.liquidity.type : null,
    liquidityLabel: setup && setup.liquidity ? setup.liquidity.label : null,
    liquidityScope: setup && setup.liquidity ? setup.liquidity.scope : null,
    sweepPrice: setup && setup.liquidity ? num(setup.liquidity.sweptPrice) : null,
    sweepExtreme: setup && setup.liquidity ? num(setup.liquidity.sweepExtreme) : null,
    sweptAt: setup && setup.liquidity ? setup.liquidity.iso : null,

    /* --- displacement --- */
    displacementConfirmed: !!(setup && setup.displacement && setup.displacement.detected),
    displacementEvidence: setup && setup.displacement ? setup.displacement.evidence : 'Not evaluated: no sweep recorded.',
    displacementLeg: setup && setup.displacement && setup.displacement.leg
      ? { from: setup.displacement.leg.startTime, to: setup.displacement.leg.endTime, candles: setup.displacement.metrics ? setup.displacement.metrics.legCandles : null }
      : null,

    /* --- structure --- */
    bosLevel: setup && setup.bos ? num(setup.bos.level) : null,
    bosConfirmedAt: setup && setup.bos && setup.bos.timestamp ? new Date(setup.bos.timestamp * 1000).toISOString() : null,
    bosEvidence: setup && setup.bos ? setup.bos.evidence : null,

    /* --- fair value gap --- */
    fvgUpper: setup && setup.fvg ? num(setup.fvg.upper) : null,
    fvgLower: setup && setup.fvg ? num(setup.fvg.lower) : null,
    fvgMidpointEntry: plan ? num(plan.entry) : (setup && setup.fvg ? num(setup.fvg.midpoint) : null),
    fvgStatus: setup && setup.fvg ? setup.fvg.status : null,
    fvgFilledPct: setup && setup.fvg ? num(setup.fvg.filledPct) : null,

    /* --- levels --- */
    stopLoss: plan ? num(plan.stop) : null,
    stopBasis: plan ? plan.stopBasis : (rejectedPlan ? rejectedPlan.detail : null),
    tp1: plan && plan.targets ? num(plan.targets[0].price) : null,
    tp2: plan && plan.targets ? num(plan.targets[1].price) : null,
    tp3: plan && plan.targets ? num(plan.targets[2].price) : null,
    rewardToRisk: plan && plan.rewardToRisk ? plan.rewardToRisk.tp1 : null,
    rewardToRiskTp2: plan && plan.rewardToRisk ? plan.rewardToRisk.tp2 : null,
    plannedRiskPct: plan && plan.plannedRisk ? plan.plannedRisk.maxRiskPct : null,
    plannedRiskAmount: plan && plan.plannedRisk ? plan.plannedRisk.riskAmount : null,

    /* --- opening range context --- */
    orb: orbPrimary ? {
      durationMinutes: orbPrimary.durationMinutes,
      sessionId: orbPrimary.sessionId,
      high: num(orbPrimary.range.high), low: num(orbPrimary.range.low),
      midpoint: num(orbPrimary.range.midpoint), width: num(orbPrimary.range.width),
      widthPct: num(orbPrimary.range.widthPct), widthAtr: num(orbPrimary.range.widthAtr),
      openedAt: orbPrimary.range.sessionOpenIso || null,
      closedAt: orbPrimary.range.endIso || null,
      breakoutDirection: orbBreakout ? orbBreakout.direction : null,
      breakoutConfirmedAt: orbBreakout ? new Date(orbBreakout.time * 1000).toISOString() : null,
      retestOutcome: orbPrimary.breakouts && orbPrimary.breakouts.retests[0] ? orbPrimary.breakouts.retests[0].outcome : 'NO_RETEST_OBSERVED',
      falseBreakouts: orbPrimary.breakouts ? orbPrimary.breakouts.counts.failed : 0
    } : null,

    dailyBias: orb && orb.bias ? { bias: orb.bias.bias, coverage: orb.bias.coverage, net: orb.bias.netScore } : null,
    currentSession: orb && orb.session ? orb.session.current : 'N/A',
    volatility: orbPrimary && orbPrimary.quality ? orbPrimary.quality.classification : 'UNKNOWN',

    /* --- trust --- */
    confidence,
    sequenceStatus: setup && setup.sequence ? setup.sequence.status : null,
    stagesCompleted: setup && setup.sequence ? setup.sequence.stagesCompleted : 0,
    stagesTotal: setup && setup.sequence ? setup.sequence.stagesTotal : 6,
    blockedAt: setup && setup.sequence && setup.sequence.blockedAt ? setup.sequence.blockedAt : null,
    createdAt: setup ? new Date(setup.createdSec * 1000).toISOString() : (combined && combined.asOfIso) || null,
    entryCountdown: countdown,
    validityStatus,
    invalidationReason,
    evidence: buildEvidence(combined, setup),
    missing: [],
    disclaimers: [
      'Research classification only — not a trade instruction, not an order, and not a statement of expected profit.',
      'No order can be placed from this card. Execution remains a separately authorised path, disabled by the current release policy.'
    ]
  };

  card.missing = missingFields(card, REQUIRED_FIELDS);
  return card;
}

function missingFields(card, fields) {
  return fields.filter((f) => card[f] === null || card[f] === undefined);
}

function buildEvidence(combined, setup) {
  const out = [];
  if (combined && combined.reasons) out.push(...combined.reasons);
  if (setup) {
    if (setup.liquidity) out.push('SWEEP: ' + setup.liquidity.evidence);
    if (setup.displacement) out.push('DISPLACEMENT: ' + setup.displacement.evidence);
    if (setup.bos) out.push('BOS: ' + setup.bos.evidence);
    if (setup.fvg) out.push('FVG: ' + setup.fvg.evidence);
    if (setup.plan && setup.plan.rejected) out.push('PLAN REJECTED: ' + setup.plan.detail);
    if (setup.sequence) for (const s of setup.sequence.stages) out.push(s.key + ' [' + (s.satisfied ? 'PASS' : 'PENDING') + '] ' + (s.evidence || ''));
  }
  if (combined && combined.orb && combined.orb.evidence) out.push(...combined.orb.evidence);
  return out.filter(Boolean);
}

/**
 * Confidence is the share of the mandatory sequence that is actually
 * evidenced, tempered by the trustworthiness of the data that produced
 * it. It is NOT a probability of profit and never a promise.
 *
 * Penalties are applied only by the engine that contributed to this
 * setup — a short ORB history must not silently discount a completed
 * SMC sequence, and vice versa.
 */
export function computeConfidence(setup, combined) {
  if (!setup || !setup.sequence) return 0;
  const stages = setup.sequence.stages.filter((s) => s.mandatory);
  const done = stages.filter((s) => s.satisfied).length;
  let score = Math.round((done / Math.max(1, stages.length)) * 100);
  if (setup.sequence.status === 'INVALIDATED' || setup.sequence.status === 'EXPIRED') score = Math.min(score, 25);
  if (setup.plan && setup.plan.rejected) score = Math.min(score, 40);

  const usesOrb = combined && ['COMBINED_ORB_SMC', 'ORB_BREAKOUT', 'ORB_RETEST', 'ORB_FAILED_BREAKOUT'].includes(combined.classification);
  const quality = combined && combined.orb && combined.orb.ranges && combined.orb.ranges[0] && combined.orb.ranges[0].quality;
  if (usesOrb && quality && quality.reliable === false) score = Math.min(score, 30);
  if (usesOrb && quality && quality.historySufficient === false) score = Math.round(score * 0.92);

  const bias = combined && combined.orb && combined.orb.bias;
  if (bias && bias.status === 'OK' && Number.isFinite(bias.coverage)) {
    score = Math.round(score * (0.85 + 0.15 * Math.min(1, bias.coverage / 100)));
  }
  if (!setup.liquidity) score = Math.min(score, 55);   /* no sweep recorded = no liquidity premise */
  return Math.max(0, Math.min(100, score));
}
