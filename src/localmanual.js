/* Owner-authorized LOCAL manual execution (local-manual-v1 / local-manual-v2).
 *
 * v1 scope: Exness DEMO/REAL market orders with SL/TP after a fresh bridge preview and an
 * explicit per-order confirmation, and explicit closes of open positions.
 * v2 scope (owner extension, 15 Dec 2026, Manual Trading Centre): additionally pending
 * orders (Buy/Sell Limit, Buy/Sell Stop) after a fresh pending preview, SL/TP modification,
 * partial close and pending cancellation through the bridge's guarded management
 * preview/submit, each explicitly confirmed. Only on the PC-local app
 * (http://127.0.0.1:8788/app) talking to the local MT5 bridge.
 *
 * This is UX gating, not authorization. The local bridge independently refuses any
 * request that does not come from the local app origin on loopback, and enforces the
 * caps (0.10 lots per order, 1% risk at the stop, 3% daily loss). Hosted surfaces
 * (Cloudflare staging, Render) never receive a capability and stay read-only.
 * One-click and automatic entries/closures stay off in every version.
 */
export const LOCAL_MANUAL_VERSION = 'local-manual-v2';
export const LOCAL_MANUAL_VERSIONS = Object.freeze(['local-manual-v1', 'local-manual-v2']);
export const LOCAL_APP_ORIGINS = Object.freeze(['http://127.0.0.1:8788', 'http://localhost:8788']);
const V1_ACTIONS = Object.freeze(['order', 'close']);
const V2_ACTIONS = Object.freeze(['order', 'close', 'pending', 'modify', 'partial_close', 'cancel_pending']);
const V2_ORDER_TYPES = Object.freeze(['MARKET', 'BUY_LIMIT', 'SELL_LIMIT', 'BUY_STOP', 'SELL_STOP']);
export const LOCAL_MANUAL_BRIDGE_COMMANDS = Object.freeze({
  preview_order: 'order', order: 'order', close: 'close', preview_pending: 'pending', place_pending: 'pending'
});
/** Bridge management actions (management_preview/submit `action`) and the policy action each needs. */
export const LOCAL_MANUAL_MANAGEMENT_ACTIONS = Object.freeze({
  modify_position: 'modify', modify_pending: 'modify', partial_close: 'partial_close', close_position: 'close', cancel_pending: 'cancel_pending'
});
/** Controls that the local manual scope may re-enable; every other execution control stays blocked. */
export const LOCAL_MANUAL_CONTROLS = Object.freeze({
  order: ['#placeOrderBtn', '#mobOrderBtn', '[data-goto="trade"]', '[data-mtc-exec="order"]'],
  close: ['[data-close-mt5-ticket]', '.mt5-pos-close', '[data-mtc-exec="close"]'],
  pending: ['[data-mtc-exec="pending"]'],
  modify: ['[data-mtc-exec="modify"]'],
  partial_close: ['[data-mtc-exec="partial_close"]'],
  cancel_pending: ['[data-mtc-exec="cancel_pending"]']
});

let capability = null;

export function isLocalAppOrigin(loc = globalThis.location) {
  try { return LOCAL_APP_ORIGINS.includes(String(loc?.origin || '').toLowerCase()); } catch { return false; }
}

function validCapability(cap) {
  if (!cap || typeof cap !== 'object' || !LOCAL_MANUAL_VERSIONS.includes(cap.version) || cap.enabled !== true) return null;
  if (cap.local_app_only !== true || cap.per_order_confirmation !== true) return null;
  if (cap.automatic_entries !== false || cap.automatic_closures !== false || cap.one_click !== false) return null;
  const v2 = cap.version === 'local-manual-v2';
  const allowed = v2 ? V2_ACTIONS : V1_ACTIONS;
  if (!Array.isArray(cap.actions) || cap.actions.some(a => !allowed.includes(a))) return null;
  const actions = cap.actions.filter(a => allowed.includes(a));
  if (v2) {
    // Flags must agree exactly with the actions; anything wider or inconsistent fails closed.
    if (cap.pending_orders !== actions.includes('pending') || cap.modifications !== actions.includes('modify')) return null;
    if (cap.partial_close !== actions.includes('partial_close') || cap.cancel_pending !== actions.includes('cancel_pending')) return null;
    if (!Array.isArray(cap.order_types) || cap.order_types.some(t => !V2_ORDER_TYPES.includes(t))) return null;
  } else if (cap.pending_orders !== false || cap.modifications !== false) return null;
  const environments = Array.isArray(cap.environments) ? cap.environments.filter(e => e === 'demo' || e === 'real') : [];
  const num = (v, max) => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= max ? v : null);
  // Risk per trade / daily loss are owner-set in the bridge (bridge/ownerlimits.py, 0.1-5 % / 1-80 %, owner
  // decision 18 Dec 2026); the 0.10-lot cap stays fixed. Anything outside those ranges fails closed.
  const maxLots = num(cap.max_lots_per_order, 0.10), maxRisk = num(cap.max_risk_pct, 5.0), maxDaily = num(cap.max_daily_loss_pct, 80.0);
  if (!environments.length || !actions.length || maxLots == null || maxRisk == null || maxDaily == null) return null;
  const orderTypes = v2 && actions.includes('pending') ? cap.order_types.filter(t => V2_ORDER_TYPES.includes(t)) : ['MARKET'];
  return Object.freeze({ version: cap.version, environments: Object.freeze(environments), actions: Object.freeze(actions),
    orderTypes: Object.freeze(orderTypes),
    maxLotsPerOrder: maxLots, maxRiskPct: maxRisk, maxDailyLossPct: maxDaily, riskOwnerSet: cap.risk_limits_owner_set === true,
    maxOpenPositions: Number.isInteger(cap.max_open_positions) && cap.max_open_positions > 0 ? cap.max_open_positions : 1,
    // Owner request 21 Dec 2026: the Sniper "Max open positions" (1-10) also covers manual entries on a verified DEMO
    // account (one per market, combined-risk checked by the bridge). REAL stays at maxOpenPositions (1).
    demoMaxOpenPositions: Number.isInteger(cap.demo_max_open_positions) && cap.demo_max_open_positions >= 1 && cap.demo_max_open_positions <= 10 ? cap.demo_max_open_positions : 1 });
}

/** Called by the bridge client with the verified login/account reply (or null on disconnect). */
export function setLocalManualCapability(cap) {
  const next = isLocalAppOrigin() ? validCapability(cap) : null;
  const changed = JSON.stringify(next) !== JSON.stringify(capability);
  capability = next;
  if (changed) {
    try { globalThis.document?.dispatchEvent(new globalThis.Event('aurum:local-manual-change')); } catch { /* non-browser */ }
  }
  return capability;
}

export function localManualCapability() { return isLocalAppOrigin() ? capability : null; }

export function localManualAvailable(action, environment) {
  const cap = localManualCapability();
  if (!cap || !cap.actions.includes(action)) return false;
  return environment == null || cap.environments.includes(environment);
}

const ACTION_WORDS = { order: 'orders', close: 'closing', pending: 'pending orders', modify: 'SL/TP changes', partial_close: 'partial closes', cancel_pending: 'pending cancellations' };
export function assertLocalManual(action, environment) {
  if (!localManualAvailable(action, environment)) {
    throw Object.assign(new Error('Manual ' + (ACTION_WORDS[action] || 'actions') + ' are available only in the PC-local app (http://127.0.0.1:8788/app) connected to a verified Exness account. Hosted pages stay read-only. Nothing was sent.'),
      { code: 'LOCAL_MANUAL_UNAVAILABLE' });
  }
}

export function localManualControlSelector() {
  const cap = localManualCapability();
  if (!cap) return '';
  return cap.actions.flatMap(action => LOCAL_MANUAL_CONTROLS[action] || []).join(',');
}

export function localManualLimitsText(cap = localManualCapability()) {
  if (!cap) return '';
  const extras = cap.actions.includes('pending') || cap.actions.includes('modify')
    ? 'Market and pending (limit/stop) orders, SL/TP changes, partial closes and pending cancellations each need a fresh bridge preview and your explicit confirmation; no one-click or automatic trading.'
    : 'Market orders only; no pending orders, modifications, one-click or automatic trading.';
  return 'Local manual limits: at most ' + cap.maxLotsPerOrder + ' lots per order, ' + cap.maxRiskPct + '% estimated equity risk at the stop (including cost reserves), new orders stop after a '
    + cap.maxDailyLossPct + '% realized daily loss, ' + cap.maxOpenPositions + ' open position or pending entry account-wide'
    + (cap.demoMaxOpenPositions > 1 ? ' (DEMO: up to ' + cap.demoMaxOpenPositions + ' positions, one per market, combined risk inside the daily stop)' : '') + ', net reward:risk at least 2.0. ' + extras;
}
