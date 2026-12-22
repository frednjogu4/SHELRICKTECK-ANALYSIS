/* ================================================================
 * SMC — Entry, stop, targets and planned risk (ANALYSIS ONLY).
 *
 * Entry        exact 50 % Fair Value Gap midpoint: (upper + lower) / 2.
 *              An entry is NEVER taken on detection: the plan carries
 *              `armed: false` until price actually trades into the zone
 *              on a closed candle and the setup is still valid.
 * Stop loss    beyond the liquidity sweep extreme (below the sweep low
 *              for BUY, above the sweep high for SELL) plus an
 *              ATR/tick safety buffer. A stop that would sit inside the
 *              swept zone is rejected outright.
 * Targets      TP1 = 2R, TP2 = 3R, TP3 = the next opposing liquidity
 *              pool (nearest untouched level on the far side).
 * Risk         minimum 1:2 reward-to-risk; anything less is rejected.
 *              Planned risk is capped at 1 % of the account, or the
 *              lower of that and the platform's existing risk
 *              configuration. This module only DESCRIBES the plan —
 *              it never places, sizes into, or modifies a position.
 * ================================================================ */

export const PLAN_ENGINE_VERSION = 'orb-plan-v1';

export const PLAN_DEFAULTS = Object.freeze({
  stopAtrBuffer: 0.25,   /* extra room beyond the sweep extreme */
  stopTickBuffer: 2,     /* …and at least this many ticks */
  minRR: 2,              /* 1:2 */
  tp1RR: 2,
  tp2RR: 3,
  maxRiskPct: 1,         /* per account, per trade — never raised */
  validityMinutes: 240,  /* after which the plan EXPIRES */
  entryZoneTolAtr: 0.15  /* how close price must get to count as reached */
});

const round = (v, dp = 6) => (Number.isFinite(v) ? Number(v.toFixed(dp)) : null);

/**
 * @param {object} o
 * @param {'BUY'|'SELL'} o.direction
 * @param {object} o.gap      FVG record (lower/upper/midpoint/formedAt)
 * @param {number} o.sweepExtreme  the actual swept wick price
 * @param {number} o.sweepLevel    the liquidity price that was taken
 * @param {number} [o.atr]
 * @param {number} [o.tickSize]
 * @param {object[]} [o.opposingLiquidity] levels on the far side, {price,side,label,status}
 * @param {number} [o.lastPrice] newest closed price, for the armed check
 * @param {number} [o.nowSec]
 * @param {object} [o.account] { balance, currency }
 * @param {object} [o.platformRisk] the existing risk configuration, e.g. { maxRiskPct }
 * @param {object} [o.config]
 */
export function buildTradePlan(o) {
  const cfg = Object.assign({}, PLAN_DEFAULTS, o.config || {});
  const bull = o.direction !== 'SELL';
  const gap = o.gap || {};
  const upper = Number(gap.upper), lower = Number(gap.lower);
  const atrV = Number.isFinite(o.atr) && o.atr > 0 ? o.atr : null;
  const tick = Number.isFinite(o.tickSize) && o.tickSize > 0 ? o.tickSize : null;
  const rejections = [];

  const entry = (upper + lower) / 2;
  if (!Number.isFinite(entry)) return rejected('no_fvg', 'No Fair Value Gap, so there is no 50 % midpoint to plan from.');
  if (Math.abs(upper - lower) <= 0) return rejected('degenerate_fvg', 'The gap has no measurable height.');

  const sweepExtreme = Number.isFinite(o.sweepExtreme) ? o.sweepExtreme : Number(o.sweptPrice);
  if (!Number.isFinite(sweepExtreme)) return rejected('no_sweep_extreme', 'The swept candle extreme is unknown, so a stop cannot be placed beyond it.');

  const buffer = Math.max(
    cfg.stopAtrBuffer * (atrV || 0),
    tick ? cfg.stopTickBuffer * tick : 0,
    tick ? tick : 0
  );
  if (!(buffer > 0)) return rejected('no_stop_buffer', 'Neither ATR nor a tick size is available to size the stop buffer.');

  const stop = bull ? sweepExtreme - buffer : sweepExtreme + buffer;

  /* The stop must sit OUTSIDE the swept zone. Swept zone = between the
     liquidity level and the sweep extreme. */
  const sweptZoneTop = Math.max(sweepExtreme, Number(o.sweepLevel));
  const sweptZoneBottom = Math.min(sweepExtreme, Number(o.sweepLevel));
  const insideSweptZone = bull ? stop > sweptZoneBottom : stop < sweptZoneTop;
  if (insideSweptZone) {
    return rejected('stop_inside_swept_zone', 'The stop (' + round(stop) + ') would sit inside the swept zone ' + round(sweptZoneBottom) + '\u2013' + round(sweptZoneTop) + '. Rejected, not adjusted into the zone.');
  }

  const risk = Math.abs(entry - stop);
  if (!(risk > 0)) return rejected('zero_risk', 'Entry and stop are the same price.');

  const tp1 = bull ? entry + cfg.tp1RR * risk : entry - cfg.tp1RR * risk;
  const tp2 = bull ? entry + cfg.tp2RR * risk : entry - cfg.tp2RR * risk;
  /* TP3 is the NEXT opposing liquidity pool — the first untouched level that
     lies beyond TP2. A nearer pool is not a third target, so it is skipped
     rather than silently placing TP3 below TP2. */
  const opposing = (Array.isArray(o.opposingLiquidity) ? o.opposingLiquidity : [])
    .filter((l) => Number.isFinite(l.price))
    .filter((l) => (bull ? l.price > tp2 : l.price < tp2))
    .filter((l) => l.status !== 'TAKEN')
    .sort((a, b) => (bull ? a.price - b.price : b.price - a.price));
  const nearerPools = (Array.isArray(o.opposingLiquidity) ? o.opposingLiquidity : [])
    .filter((l) => Number.isFinite(l.price) && l.status !== 'TAKEN' && (bull ? l.price > entry && l.price <= tp2 : l.price < entry && l.price >= tp2))
    .sort((a, b) => (bull ? a.price - b.price : b.price - a.price));
  const tp3Level = opposing[0] || null;
  const tp3 = tp3Level ? tp3Level.price : null;
  const rr1 = Math.abs(tp1 - entry) / risk;
  const rr2 = Math.abs(tp2 - entry) / risk;
  const rr3 = tp3 !== null ? Math.abs(tp3 - entry) / risk : null;

  if (rr1 + 1e-9 < cfg.minRR) {
    return rejected('rr_below_minimum', 'Planned reward-to-risk at TP1 is 1:' + round(rr1, 2) + ', below the 1:' + cfg.minRR + ' floor. Setup rejected — the stop is never moved to make the maths work.', { risk: round(risk), entry: round(entry), stop: round(stop) });
  }
  if (tp3 === null) {
    rejections.push({
      code: 'TP3_UNAVAILABLE',
      detail: nearerPools.length
        ? 'The nearest untouched opposing pool (' + nearerPools.slice(0, 3).map((l) => l.price).join(', ') + ') lies at or before TP2, so there is no third target. TP3 is left blank rather than invented.'
        : 'No untouched opposing liquidity pool beyond TP2; TP3 is left blank rather than invented.'
    });
  }

  /* planned risk against the platform's own configuration — never raised */
  const account = o.account || {};
  const balance = Number.isFinite(account.balance) ? account.balance : null;
  const platformCap = Number.isFinite(o.platformRisk && o.platformRisk.maxRiskPct) ? Number(o.platformRisk.maxRiskPct) : null;
  const appliedCap = platformCap === null ? cfg.maxRiskPct : Math.min(cfg.maxRiskPct, platformCap);
  const riskAmount = balance !== null ? balance * appliedCap / 100 : null;

  /* arming: price must actually reach the zone on a closed candle */
  const last = Number(o.lastPrice);
  const tol = cfg.entryZoneTolAtr * (atrV || Math.abs(upper - lower));
  const zoneReached = Number.isFinite(last) && (bull ? last <= upper + tol : last >= lower - tol);
  const zoneEntered = Number.isFinite(last) && last <= upper && last >= lower;
  const mitigated = gap.status === 'FULLY_MITIGATED';

  const nowSec = Number.isFinite(o.nowSec) ? o.nowSec : null;
  const createdSec = Number.isFinite(gap.formedAt) ? gap.formedAt : nowSec;
  const expiresSec = Number.isFinite(createdSec) ? createdSec + cfg.validityMinutes * 60 : null;
  const remainingSec = Number.isFinite(expiresSec) && Number.isFinite(nowSec) ? expiresSec - nowSec : null;

  const valid = !mitigated && remainingSec !== null && remainingSec > 0;

  return {
    engineVersion: PLAN_ENGINE_VERSION,
    analysisOnly: true,
    executionImplied: false,
    direction: bull ? 'BUY' : 'SELL',
    entry: round(entry),
    entryBasis: '50% FVG midpoint = (' + round(upper) + ' + ' + round(lower) + ') / 2',
    fvg: { lower: round(lower), upper: round(upper), midpoint: round(entry), size: round(upper - lower), status: gap.status || 'UNMITIGATED' },
    stop: round(stop),
    stopBasis: (bull ? 'Below' : 'Above') + ' the sweep extreme ' + round(sweepExtreme) + ' by ' + round(buffer) + ' (' + (atrV ? round(cfg.stopAtrBuffer) + ' ATR' : '') + (atrV && tick ? ' / ' : '') + (tick ? cfg.stopTickBuffer + ' ticks' : '') + ')',
    sweptZone: { low: round(sweptZoneBottom), high: round(sweptZoneTop), outside: true },
    riskPerUnit: round(risk),
    targets: [
      { id: 'TP1', rr: cfg.tp1RR, price: round(tp1), basis: 'Fixed 1:' + cfg.tp1RR + ' reward' },
      { id: 'TP2', rr: cfg.tp2RR, price: round(tp2), basis: 'Fixed 1:' + cfg.tp2RR + ' reward' },
      { id: 'TP3', rr: rr3 === null ? null : round(rr3, 2), price: tp3 === null ? null : round(tp3), basis: tp3Level ? 'Next opposing liquidity: ' + (tp3Level.label || tp3Level.kind) + ' at ' + round(tp3Level.price) : 'No untouched opposing pool — left blank' }
    ],
    rewardToRisk: { tp1: round(rr1, 2), tp2: round(rr2, 2), tp3: rr3 === null ? null : round(rr3, 2) },
    minimumRewardToRisk: cfg.minRR,
    plannedRisk: {
      maxRiskPct: appliedCap,
      accountBalance: balance,
      currency: account.currency || null,
      riskAmount,
      source: platformCap === null ? 'engine default' : 'lower of engine default and the platform risk configuration',
      mayIncreaseLosses: false
    },
    armed: zoneReached && valid,
    armState: mitigated ? 'MITIGATED' : !valid ? remainingSec !== null && remainingSec <= 0 ? 'EXPIRED' : 'INVALID' : zoneEntered ? 'ZONE_ENTERED' : zoneReached ? 'ZONE_APPROACHED' : 'WAITING_FOR_RETRACE',
    zoneReached: zoneReached === true,
    zoneEntered: zoneEntered === true,
    validity: {
      createdSec, createdIso: createdSec ? new Date(createdSec * 1000).toISOString() : null,
      expiresSec, expiresIso: expiresSec ? new Date(expiresSec * 1000).toISOString() : null,
      remainingSec, valid
    },
    countdownLabel: remainingSec === null ? 'n/a' : remainingSec <= 0 ? 'expired' : Math.floor(remainingSec / 3600) + 'h ' + String(Math.floor((remainingSec % 3600) / 60)).padStart(2, '0') + 'm',
    rejections,
    notes: [
      'Levels are research references. Nothing here is an order, a fill, or a claim that a position exists.',
      'An entry is only considered reached when a CLOSED candle trades into the zone and the plan is still valid; detection alone never arms it.'
    ]
  };

  function rejected(code, detail, extra) {
    return Object.assign({
      engineVersion: PLAN_ENGINE_VERSION,
      analysisOnly: true,
      executionImplied: false,
      valid: false,
      rejected: true,
      code,
      detail,
      direction: bull ? 'BUY' : 'SELL',
      armed: false,
      armState: 'INVALID',
      rejections: [{ code, detail }],
      entry: Number.isFinite(entry) ? round(entry) : null,
      stop: Number.isFinite(stop) ? round(stop) : null
    }, extra || {});
  }
}
