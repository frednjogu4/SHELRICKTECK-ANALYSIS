import { finite, positive, proposalTimestamp } from './contract.js';
import { health, safeCode } from './health.js';
import { proposalValid } from './risk.js';

export { proposalTimestamp } from './contract.js';

export function featureCompleteness(input = {}, agents = {}, models = {}, risk = null, at = Date.now()) {
  const structure = agents['market-structure'] || {}, opportunity = agents['opportunity-strategy'] || {}, liquidity = agents['order-book-liquidity'] || {}, derivatives = agents['derivatives-funding'] || {};
  const market = input.marketEvidence || null, smc = structure.smc || {};
  const higher = smc.higherTimeframe || input.higherTimeframe;
  const trend = structure.trend?.direction || (typeof higher === 'string' ? higher : higher?.direction);
  const feature = (name, present, reason, required = true) => ({ name, present: present === true, required, reason: present === true ? null : reason });
  const features = {
    market: feature('market', Array.isArray(input.candles) && input.candles.length > 0 && (!market || market.rejected === null) && input.verified === true && (market?.freshness !== 'STALE' && smc.dataFreshness?.status !== 'STALE'), market?.rejected || (input.verified === false ? 'MARKET_DATA_UNVERIFIED' : market?.freshness === 'STALE' || smc.dataFreshness?.status === 'STALE' ? 'MARKET_DATA_STALE' : 'MARKET_DATA_UNAVAILABLE')),
    structure: feature('structure', structure.status === 'AVAILABLE' && smc.available === true, structure.reason || 'INSUFFICIENT_CANDLES'),
    higherTimeframe: feature('higherTimeframe', !!higher && !!(higher.direction || typeof higher === 'string') && (typeof higher === 'string' || !higher.rejected && positive(higher.range?.high) && positive(higher.range?.low) && higher.range.high > higher.range.low), higher?.rejected || 'HIGHER_TIMEFRAME_UNVERIFIED'),
    trend: feature('trend', !!trend, 'TREND_UNVERIFIED'),
    volatility: feature('volatility', finite(smc.atr) && smc.atr > 0, 'VOLATILITY_UNVERIFIED'),
    liquidity: feature('liquidity', liquidity.status === 'AVAILABLE', liquidity.reason || 'LIQUIDITY_UNVERIFIED'),
    news: feature('news', input.news?.verified === true, 'NEWS_UNVERIFIED'),
    modelA: feature('modelA', models.A?.status === 'AVAILABLE', models.A?.reason || 'MODEL_UNAVAILABLE'),
    modelB: feature('modelB', models.B?.status === 'AVAILABLE', models.B?.reason || 'MODEL_UNAVAILABLE'),
    risk: feature('risk', risk?.ok === true, risk?.reason || 'RISK_UNVERIFIED'),
    funding: feature('funding', derivatives.status === 'AVAILABLE' && derivatives.funding?.available === true, derivatives.funding?.reason || 'FUNDING_UNAVAILABLE', false),
  };
  const missing = Object.values(features).filter(f => f.required && !f.present).map(f => f.reason);
  return { at, complete: missing.length === 0, missing, features, opportunity: opportunity.missing || [] };
}
const hard = new Set(['AGENT_FAILURE', 'MATERIAL_CONFLICT', 'MATERIAL_DISAGREEMENT', 'DIRECTION_DISAGREEMENT', 'MODEL_SELF_APPROVAL', 'MODEL_INVALID_CONFIDENCE', 'EMERGENCY_STOP', 'KILL_SWITCH_UNVERIFIED', 'INVALID_PROPOSAL', 'CONFLICTING_SIGNAL_EVIDENCE']);
const softRisk = new Set(['ACCOUNT_EVIDENCE_UNVERIFIED', 'QUOTE_UNVERIFIED', 'MINIMUM_LIQUIDITY', 'EXECUTION_COSTS_UNVERIFIED', 'INSTRUMENT_SIZING_EVIDENCE_UNVERIFIED', 'NEWS_EVIDENCE_UNVERIFIED', 'MARGIN_EVIDENCE_UNVERIFIED']);
export function proposalLifecycle({ proposal = null, agents = {}, models = {}, comparison = null, risk = null, features = null, reason = null, now = Date.now(), maxAgeMs = 300000 } = {}) {
  const at = proposalTimestamp(now), expiry = proposalTimestamp(proposal?.expiresAt), created = proposalTimestamp(proposal?.createdAt), reasons = [];
  const add = code => { if (code && !reasons.includes(code)) reasons.push(code); };
  const invalidTime = proposal && (expiry === null || created === null || at === null || created > at + 1000 || expiry <= created);
  if (proposal && !invalidTime && (at >= expiry || at - created > maxAgeMs)) add('PROPOSAL_EXPIRED');
  if (proposal && !proposalValid(proposal)) add('INVALID_PROPOSAL');
  if (invalidTime) add('INVALID_PROPOSAL');
  if (reason && hard.has(reason)) add(reason);
  if (comparison?.code && hard.has(comparison.code)) add(comparison.code);
  if (models.A?.vote === 'REJECT' || models.B?.vote === 'REJECT') add('MODEL_NOT_POSITIVE');
  if (risk?.ok === false && risk.reason && !softRisk.has(risk.reason)) add(risk.reason);
  if (Object.values(agents).some(a => a?.reason === 'AGENT_FAILURE')) add('AGENT_FAILURE');
  if (reasons.includes('PROPOSAL_EXPIRED')) return { state: 'EXPIRED', reasons, validated: false };
  if (reasons.length) return { state: 'REJECTED', reasons, validated: false };
  if (!proposal) return { state: 'PENDING', reasons: [reason || 'NO_CONFIRMED_PROPOSAL'], validated: false };
  const missing = features?.missing || [];
  if (missing.length) return { state: 'PENDING', reasons: [...missing, ...(comparison?.code ? [comparison.code] : [])].filter((v, i, a) => v && a.indexOf(v) === i), validated: false };
  if (comparison?.ok !== true) return { state: 'PENDING', reasons: [comparison?.code || 'MODEL_UNAVAILABLE'], validated: false };
  if (risk?.ok !== true) return { state: 'PENDING', reasons: [risk?.reason || 'RISK_UNVERIFIED'], validated: false };
  return { state: 'VALIDATED', reasons: [], validated: true };
}
export function projectProposal(proposal, lifecycle, models = {}) {
  if (!proposal) return null;
  const confidence = lifecycle.validated && [models.A?.confidence, models.B?.confidence].every(n => finite(n) && n >= 0 && n <= 1) ? Math.min(models.A.confidence, models.B.confidence) : null;
  return { ...proposal, status: lifecycle.state, validated: lifecycle.validated, rejectionReasons: ['REJECTED','EXPIRED'].includes(lifecycle.state) ? lifecycle.reasons : [], pendingReasons: lifecycle.state === 'PENDING' ? lifecycle.reasons : [], confidence, confidenceScale: '0..1', confidenceBasis: confidence === null ? 'Independent model confidence not validated.' : 'Minimum independent model confidence; not a probability of profit.' };
}
export function stageDiagnostic(component, state, code, at = Date.now(), lastSuccessAt = null) { return health(component, state, safeCode(code, null), { at, lastSuccessAt }); }
