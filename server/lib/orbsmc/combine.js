/* ================================================================
 * PART C — Combined ORB + SMC research engine and classifier.
 *
 * One classification per instrument + timeframe + setup version:
 *
 *   ORB_BREAKOUT        ORB_FAILED_BREAKOUT   ORB_RETEST
 *   SMC_LIQUIDITY_SWEEP SMC_DISPLACEMENT      SMC_BOS_FVG
 *   COMBINED_ORB_SMC    NO_CONFIRMED_SETUP
 *
 * Rules that are not negotiable here:
 *   • ORB-only and combined results stay separately identifiable — the
 *     ORB read and the SMC read are returned side by side, never merged.
 *   • Engines are NOT forced to agree. When they disagree the output
 *     says so and shows both, because a real disagreement is
 *     information.
 *   • Every classification carries the evidence that produced it.
 *   • Missing data => NO_CONFIRMED_SETUP. Never a guess.
 * ================================================================ */

import { analyzeOrb, orbSummaryRow } from '../orb/orb.js';
import { analyzeSmcFlow } from '../smc/engine.js';
import { setupId, timeframeLabel } from '../smc/setupId.js';
import { SMC_ENGINE_VERSION } from '../smc/engine.js';
import { ORB_REPORT_VERSION } from '../orb/orb.js';

export const COMBINE_ENGINE_VERSION = 'orb-smc-combine-v1';

export const CLASSIFICATIONS = Object.freeze([
  'ORB_BREAKOUT', 'ORB_FAILED_BREAKOUT', 'ORB_RETEST',
  'SMC_LIQUIDITY_SWEEP', 'SMC_DISPLACEMENT', 'SMC_BOS_FVG',
  'COMBINED_ORB_SMC', 'NO_CONFIRMED_SETUP'
]);

const SEQUENCE_LABEL = {
  LIQUIDITY_SWEPT: 'SMC_LIQUIDITY_SWEEP',
  DISPLACEMENT_CONFIRMED: 'SMC_DISPLACEMENT',
  BOS_CONFIRMED: 'SMC_BOS_FVG',
  FVG_IDENTIFIED: 'SMC_BOS_FVG',
  WAITING_FOR_RETRACE: 'SMC_BOS_FVG',
  ENTRY_ZONE_REACHED: 'SMC_BOS_FVG',
  BUY_CONFIRMED: 'SMC_BOS_FVG',
  SELL_CONFIRMED: 'SMC_BOS_FVG',
  INVALIDATED: null,
  EXPIRED: null
};

/**
 * @param {object} o  everything analyzeOrb and analyzeSmcFlow need
 * @param {object[]} [o.newsEvents]
 * @param {object}   [o.account]
 * @param {object}   [o.platformRisk]
 */
export function analyzeCombined(o) {
  const tf = timeframeLabel(o.granularitySec);
  const orb = analyzeOrb(o);
  const smc = analyzeSmcFlow(Object.assign({}, o, {
    sessionWindows: orb.session && orb.session.available ? orb.session.windows : o.sessionWindows,
    openingRange: orb.available && orb.ranges[0] ? orb.ranges[0].range : null
  }));

  const orbPrimary = orb.available && orb.ranges.length ? orb.ranges[0] : null;
  const orbClassification = orb.available ? orb.verdict.classification : 'NO_CONFIRMED_SETUP';
  const orbDirection = orbClassification === 'ORB_BREAKOUT' || orbClassification === 'ORB_RETEST'
    ? (orb.verdict.direction === 'BULLISH' ? 'BUY' : orb.verdict.direction === 'BEARISH' ? 'SELL' : null)
    : null;

  /* the most advanced SMC setup per direction */
  const bestSmc = smc.setups.slice().sort((a, b) => (b.sequence.progress - a.sequence.progress) || (b.createdSec - a.createdSec))[0] || null;
  const smcClassification = bestSmc ? (SEQUENCE_LABEL[bestSmc.status] || null) : null;
  const smcConfirmed = !!bestSmc && bestSmc.confirmed;

  /* ---------------- does the SMC context support the ORB breakout? ------- */
  const support = evaluateSupport({ orb, orbPrimary, smc, bestSmc, orbDirection });

  /* A sequence that has already been invalidated or expired cannot support a
     combined classification, however well the two engines once lined up. */
  const smcLive = !!bestSmc && bestSmc.status !== 'INVALIDATED' && bestSmc.status !== 'EXPIRED';
  const agrees = orbDirection !== null && bestSmc && smcLive && bestSmc.direction === orbDirection && support.liquidity && support.displacement && support.bos;
  const contradicts = orbDirection !== null && bestSmc && bestSmc.direction !== orbDirection && bestSmc.sequence.progress >= 2;

  let classification = 'NO_CONFIRMED_SETUP';
  let direction = null;
  const reasons = [];

  if (agrees && (smcConfirmed || support.fvg)) {
    classification = 'COMBINED_ORB_SMC';
    direction = orbDirection;
    reasons.push('The ' + (orbClassification === 'ORB_RETEST' ? 'retested ' : '') + 'ORB ' + orbDirection + ' breakout is supported by an independent SMC sequence in the same direction: ' + support.summary);
  } else if (smcConfirmed && smcLive) {
    classification = 'SMC_BOS_FVG';
    direction = bestSmc.direction;
    reasons.push('The SMC sequence completed its mandatory stages for a ' + bestSmc.direction + ' reference; the ORB read does not independently confirm it. ' + support.summary);
  } else if (orbClassification !== 'NO_CONFIRMED_SETUP') {
    classification = orbClassification;
    direction = orbDirection || (bestSmc ? bestSmc.direction : null);
    reasons.push('ORB-only read: ' + orbClassification + ' (' + (orb.verdict.reason || 'no reason recorded') + '). Kept separate from the SMC read — the two engines are not merged.');
  } else if (bestSmc && smcClassification) {
    classification = smcClassification;
    direction = bestSmc.direction;
    reasons.push('SMC sequence is at ' + bestSmc.status + ' for the ' + bestSmc.direction + ' side; no ORB classification stands on its own.');
  } else {
    reasons.push('No mandatory condition set completed on either engine.');
  }

  if (contradicts) {
    reasons.push('ENGINES DISAGREE: the ORB read points ' + orbDirection + ' while the SMC sequence is developing ' + bestSmc.direction + '. Both are reported; neither is suppressed and no combined classification is issued.');
    if (classification === 'COMBINED_ORB_SMC') classification = 'NO_CONFIRMED_SETUP';
  }
  if (!orb.available) reasons.push('ORB engine unavailable: ' + (orb.reason || 'unknown') + '.');
  if (!smc.available) reasons.push('SMC engine unavailable: ' + (smc.detail || smc.reason) + '.');

  const biasNote = orb.available
    ? (orb.bias.bias === 'NEUTRAL' || orbDirection === null ? null
      : (orb.bias.bias === 'BULLISH' && direction === 'SELL') || (orb.bias.bias === 'BEARISH' && direction === 'BUY')
        ? 'Daily bias is ' + orb.bias.bias + ' while the confirmed evidence points ' + direction + '. The bias does not override the evidence; both are displayed.'
        : 'Daily bias ' + orb.bias.bias + ' agrees with the confirmed evidence.')
    : 'Daily bias unavailable.';
  if (biasNote) reasons.push(biasNote);
  for (const c of (orb.available ? orb.bias.contradictoryEvidence : [])) reasons.push('BIAS CONFLICT: ' + c);

  const identity = setupId({
    symbol: o.symbol, timeframe: tf, family: 'ORB_SMC', engineVersion: COMBINE_ENGINE_VERSION,
    anchor: {
      sessionOpenSec: orb.available && orb.session.anchor ? orb.session.anchor.openSec : null,
      rangeEndSec: orbPrimary && orbPrimary.range.endSec ? orbPrimary.range.endSec : null,
      sweepTime: bestSmc && bestSmc.liquidity ? bestSmc.liquidity.timestamp : null,
      displacementEnd: bestSmc && bestSmc.displacement && bestSmc.displacement.leg ? bestSmc.displacement.leg.endTime : null,
      bosTime: bestSmc && bestSmc.bos ? bestSmc.bos.timestamp : null,
      fvgTime: bestSmc && bestSmc.fvg ? bestSmc.fvg.formedAt : null,
      breakoutTime: orbPrimary && orbPrimary.breakouts && orbPrimary.breakouts.breakouts[0] ? orbPrimary.breakouts.breakouts[0].time : null
    },
    version: 1
  });

  return {
    engineVersion: COMBINE_ENGINE_VERSION,
    engines: { orb: ORB_REPORT_VERSION, smc: SMC_ENGINE_VERSION },
    analysisOnly: true,
    executionImplied: false,
    symbol: o.symbol || null,
    timeframe: tf,
    setupId: identity.id,
    fingerprint: identity.fingerprint,
    idempotencyKey: identity.idempotencyKey,
    version: identity.version,
    classification,
    direction,
    confirmed: classification === 'COMBINED_ORB_SMC' || classification === 'SMC_BOS_FVG' ? smcConfirmed : classification !== 'NO_CONFIRMED_SETUP',
    reasons,
    support,
    agreement: contradicts ? 'CONTRADICTORY' : agrees ? 'ALIGNED' : orbDirection && bestSmc ? 'PARTIAL' : 'SINGLE_ENGINE',
    orb: Object.assign({ summary: orbSummaryRow(orb) }, orb),
    smc,
    asOfIso: new Date((o.nowSec || Math.floor(Date.now() / 1000)) * 1000).toISOString()
  };
}

/** Did the SMC evidence actually support the ORB breakout, stage by stage? */
export function evaluateSupport({ orbPrimary, bestSmc, orbDirection }) {
  const s = {
    liquidity: false, displacement: false, bos: false, fvg: false, bias: false, retest: false,
    sweptLevel: null, note: []
  };
  if (!bestSmc) return Object.assign(s, { summary: 'No SMC sequence observed on this timeframe.' });
  const sameSide = bestSmc.direction === orbDirection;
  if (!sameSide && orbDirection) {
    return Object.assign(s, { summary: 'The SMC sequence is on the opposite side (' + bestSmc.direction + ') to the ORB breakout (' + orbDirection + ').' });
  }
  if (bestSmc.liquidity) { s.liquidity = true; s.sweptLevel = bestSmc.liquidity; s.note.push('liquidity swept'); }
  if (bestSmc.displacement && bestSmc.displacement.detected) s.displacement = true;
  if (bestSmc.bos && bestSmc.bos.confirmed) s.bos = true;
  if (bestSmc.fvg) s.fvg = true;
  const retest = orbPrimary && orbPrimary.breakouts && orbPrimary.breakouts.retests[0];
  if (retest && (retest.outcome === 'RETEST_ACCEPTED')) s.retest = true;
  return Object.assign(s, {
    summary: [
      s.liquidity ? 'a ' + (bestSmc.liquidity && bestSmc.liquidity.label) + ' sweep at ' + (bestSmc.liquidity && bestSmc.liquidity.sweptPrice) : 'no liquidity sweep',
      s.displacement ? 'displacement confirmed' : 'no displacement',
      s.bos ? 'BOS confirmed' : 'no BOS',
      s.fvg ? 'FVG present' : 'no FVG',
      s.retest ? 'retest accepted' : 'no accepted retest'
    ].join(', ') + '.'
  });
}
