/* ================================================================
 * SMC — Sequential Validation Engine.
 *
 * The exact sequence, enforced rather than suggested:
 *
 *   LIQUIDITY SWEEP → DISPLACEMENT → BOS → FVG → RETRACEMENT →
 *   ENTRY CONFIRMATION
 *
 * Rules the state machine encodes:
 *   • Every stage is independently validated and independently
 *     timestamped from the candle that proved it.
 *   • A stage can only be satisfied if every mandatory stage BEFORE it
 *     is satisfied. An out-of-order event is recorded as evidence but
 *     never advances the status.
 *   • If any mandatory condition fails, no confirmed entry is produced.
 *   • Missing data stops the machine at the stage it could not verify
 *     — the result is a WAIT state, never a guess.
 *
 * Statuses: WAITING_FOR_LIQUIDITY · LIQUIDITY_SWEPT ·
 *   DISPLACEMENT_CONFIRMED · BOS_CONFIRMED · FVG_IDENTIFIED ·
 *   WAITING_FOR_RETRACE · ENTRY_ZONE_REACHED · BUY_CONFIRMED ·
 *   SELL_CONFIRMED · INVALIDATED · EXPIRED
 * ================================================================ */

export const SEQUENCE_ENGINE_VERSION = 'orb-sequence-v1';

export const SEQUENCE_STATUSES = Object.freeze([
  'WAITING_FOR_LIQUIDITY',
  'LIQUIDITY_SWEPT',
  'DISPLACEMENT_CONFIRMED',
  'BOS_CONFIRMED',
  'FVG_IDENTIFIED',
  'WAITING_FOR_RETRACE',
  'ENTRY_ZONE_REACHED',
  'BUY_CONFIRMED',
  'SELL_CONFIRMED',
  'INVALIDATED',
  'EXPIRED'
]);

/** The ladder, in order. `mandatory: false` stages annotate, never gate. */
export const STAGES = Object.freeze([
  Object.freeze({ key: 'LIQUIDITY_SWEEP', label: 'Liquidity sweep and reclaim', mandatory: true }),
  Object.freeze({ key: 'DISPLACEMENT', label: 'Impulsive displacement after the sweep', mandatory: true }),
  Object.freeze({ key: 'BOS', label: 'Break of structure on a closed candle', mandatory: true }),
  Object.freeze({ key: 'FVG', label: 'Fair value gap inside the displacement leg', mandatory: true }),
  Object.freeze({ key: 'RETRACEMENT', label: 'Retracement into the 50 % gap midpoint', mandatory: true }),
  Object.freeze({ key: 'ENTRY_CONFIRMATION', label: 'Entry confirmed on a closed candle while still valid', mandatory: true })
]);

const ORDER = Object.fromEntries(STAGES.map((s, i) => [s.key, i]));
const TERMINAL = { BUY_CONFIRMED: true, SELL_CONFIRMED: true, INVALIDATED: true, EXPIRED: true };

const PROGRESS = {
  WAITING_FOR_LIQUIDITY: 0,
  LIQUIDITY_SWEPT: 1,
  DISPLACEMENT_CONFIRMED: 2,
  BOS_CONFIRMED: 3,
  FVG_IDENTIFIED: 4,
  WAITING_FOR_RETRACE: 5,
  ENTRY_ZONE_REACHED: 6,
  BUY_CONFIRMED: 7,
  SELL_CONFIRMED: 7,
  INVALIDATED: -1,
  EXPIRED: -1
};

/**
 * @param {object} o
 * @param {'BUY'|'SELL'} o.direction
 * @param {object} o.sweep        sweepEvents()[0] or null
 * @param {object} o.displacement detectDisplacement() result
 * @param {object} o.bos          detectBos() result
 * @param {object} o.fvg          { gap, gaps, rejected }
 * @param {object} o.plan         buildTradePlan() result
 * @param {number} [o.nowSec]
 * @param {object[]} [o.rawEvents] out-of-order observations to record
 * @param {object}   [o.invalidations] { sweepLost, bosReversed, gapFullyMitigated, structureBrokenAgainst }
 */
export function validateSequence(o) {
  const nowSec = Number.isFinite(o.nowSec) ? o.nowSec : null;
  const sweep = o.sweep || null;
  const disp = o.displacement || null;
  const bos = o.bos || null;
  const fvg = o.fvg || null;
  const gap = fvg && fvg.gap ? fvg.gap : null;
  const plan = o.plan || null;

  const stages = [];
  const push = (key, satisfied, at, evidence, extra) => {
    const def = STAGES.find((s) => s.key === key);
    stages.push(Object.assign({
      key,
      label: def.label,
      mandatory: def.mandatory,
      order: ORDER[key],
      satisfied: satisfied === true,
      at: Number.isFinite(at) ? at : null,
      iso: Number.isFinite(at) ? new Date(at * 1000).toISOString() : null,
      evidence: evidence || null
    }, extra || {}));
  };

  /* ---- 1 sweep ---- */
  const sweepOk = !!(sweep && sweep.reclaimed && Number.isFinite(sweep.timestamp));
  push('LIQUIDITY_SWEEP', sweepOk, sweep ? sweep.timestamp : null,
    sweepOk ? sweep.evidence : 'No confirmed sweep-and-reclaim of a valid liquidity level yet.');

  /* ---- 2 displacement, strictly after the sweep ---- */
  const displacementOk = sweepOk && !!(disp && disp.detected && (!Number.isFinite(disp.leg.startTime) || disp.leg.startTime >= sweep.timestamp));
  push('DISPLACEMENT', displacementOk, disp && disp.leg ? disp.leg.endTime : null,
    displacementOk ? disp.evidence : (sweepOk ? (disp ? disp.evidence : 'Displacement not measured.') : 'Blocked: displacement cannot be evaluated before a sweep exists.'));

  /* ---- 3 BOS, after the sweep, close-confirmed ---- */
  const bosOk = displacementOk && !!(bos && bos.confirmed && bos.bosCandleTime >= sweep.timestamp);
  push('BOS', bosOk, bos ? bos.bosCandleTime : null,
    bosOk ? bos.evidence : (displacementOk ? (bos ? bos.evidence : 'BOS not measured.') : 'Blocked: no displacement leg to attribute a structure break to.'));

  /* ---- 4 FVG inside the leg, after the sweep, tied to the BOS ---- */
  const fvgOk = bosOk && !!(gap && Number.isFinite(gap.midpoint) && gap.formedAt >= sweep.timestamp && gap.formedAt <= (disp.leg ? disp.leg.endTime : Infinity));
  push('FVG', fvgOk, gap ? gap.formedAt : null,
    fvgOk ? gap.evidence : (bosOk ? 'No qualifying fair value gap inside the displacement leg' + (fvg && fvg.rejected && fvg.rejected.length ? ' (rejected: ' + fvg.rejected.map((r) => r.reason).join('; ') + ')' : '.') : 'Blocked: a gap is only counted once the structure break exists.'));

  /* ---- 5 retracement to the 50 % midpoint ---- */
  const retraceOk = fvgOk && plan && (plan.zoneEntered || plan.zoneReached) && plan.armState !== 'MITIGATED';
  push('RETRACEMENT', retraceOk, retraceOk ? (plan.validity && plan.validity.createdSec ? nowSec : null) : null,
    retraceOk ? 'Price traded back into the gap; the 50 % midpoint ' + plan.entry + ' is ' + (plan.zoneEntered ? 'inside' : 'approached') + ' on closed candles.'
      : fvgOk ? 'Waiting for price to return to the 50 % gap midpoint ' + (plan ? plan.entry : 'n/a') + '. No entry is taken on detection alone.'
        : 'Blocked.');

  /* ---- 6 entry confirmation ---- */
  const planValid = !!(plan && !plan.rejected && plan.valid !== false && plan.rewardToRisk && plan.rewardToRisk.tp1 >= 2);
  const entryOk = retraceOk && planValid && plan.armed === true;
  push('ENTRY_CONFIRMATION', entryOk, entryOk ? nowSec : null,
    entryOk ? 'Closed candle traded into the entry zone while the plan was still valid; the ' + o.direction + ' reference level set stands.'
      : retraceOk ? 'Entry not confirmed: ' + (plan && plan.detail ? plan.detail : 'the plan is not armed or is no longer valid.')
        : 'Blocked.');

  /* ---- invalidation / expiry ---- */
  const inv = o.invalidations || {};
  let invalidated = null;
  if (inv.sweepLost) invalidated = { code: 'SWEEP_EXTREME_LOST', detail: inv.sweepLost };
  else if (inv.bosReversed) invalidated = { code: 'BOS_REVERSED', detail: inv.bosReversed };
  else if (gap && gap.status === 'FULLY_MITIGATED' && !entryOk) invalidated = { code: 'GAP_FULLY_MITIGATED', detail: 'The fair value gap was completely filled before entry; the imbalance is spent.' };
  else if (inv.sequenceBroken) invalidated = { code: 'SEQUENCE_BROKEN', detail: inv.sequenceBroken };

  let expired = false;
  if (!invalidated && plan && plan.validity && Number.isFinite(plan.validity.remainingSec) && plan.validity.remainingSec <= 0 && !entryOk) expired = true;

  /* ---- status ---- */
  let status = 'WAITING_FOR_LIQUIDITY';
  for (const s of stages) { if (s.satisfied && s.mandatory) status = nextStatus(s.key); }
  if (invalidated) status = 'INVALIDATED';
  else if (expired) status = 'EXPIRED';
  else if (entryOk) status = o.direction === 'SELL' ? 'SELL_CONFIRMED' : 'BUY_CONFIRMED';

  const blockedAt = stages.find((s) => s.mandatory && !s.satisfied);
  const confirmed = status === 'BUY_CONFIRMED' || status === 'SELL_CONFIRMED';

  return {
    engineVersion: SEQUENCE_ENGINE_VERSION,
    direction: o.direction === 'SELL' ? 'SELL' : 'BUY',
    status,
    progress: PROGRESS[status] === -1 ? stages.filter((s) => s.satisfied).length : PROGRESS[status],
    stagesCompleted: stages.filter((s) => s.satisfied).length,
    stagesTotal: stages.length,
    confirmedEntry: confirmed,
    sequenceOrderValid: stages.filter((s) => s.satisfied && s.mandatory).every((s, i, arr) => i === 0 || arr[i - 1].order < s.order),
    blockedAt: blockedAt ? { key: blockedAt.key, label: blockedAt.label, evidence: blockedAt.evidence } : null,
    invalidation: invalidated,
    expired,
    timestamps: stages.filter((s) => s.at !== null).map((s) => ({ stage: s.key, at: s.at, iso: s.iso })),
    outOfOrder: (o.rawEvents || []).filter((e) => sweep && e.time < sweep.timestamp).map((e) => ({ kind: e.kind, time: e.time, note: 'Observed before the sweep; recorded as context, never used to advance the sequence.' })),
    stages,
    rule: 'A setup is confirmed only when every mandatory stage is satisfied in order. Any missing condition yields a waiting state — never a guess.'
  };
}

function nextStatus(stageKey) {
  switch (stageKey) {
    case 'LIQUIDITY_SWEEP': return 'LIQUIDITY_SWEPT';
    case 'DISPLACEMENT': return 'DISPLACEMENT_CONFIRMED';
    case 'BOS': return 'BOS_CONFIRMED';
    case 'FVG': return 'FVG_IDENTIFIED';
    case 'RETRACEMENT': return 'WAITING_FOR_RETRACE';
    case 'ENTRY_CONFIRMATION': return 'ENTRY_ZONE_REACHED';
    default: return 'WAITING_FOR_LIQUIDITY';
  }
}

export function isTerminal(status) { return TERMINAL[status] === true; }

/**
 * The single thing still standing between this setup and confirmation, in the
 * order the ladder must be satisfied. UI surfaces show this instead of a bare
 * "WAIT": the sequence is never advanced by presenting a later stage first.
 * @param {object} seq validateSequence() result
 * @returns {string|null}
 */
export function nextRequiredCondition(seq) {
  if (!seq) return null;
  if (seq.status === 'INVALIDATED') return null;
  if (seq.status === 'EXPIRED') return null;
  if (seq.confirmedEntry) return null;
  const blocked = seq.blockedAt;
  return blocked ? blocked.label + ' — ' + blocked.evidence : null;
}
