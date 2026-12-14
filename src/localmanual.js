/* Owner-authorized LOCAL manual execution (local-manual-v1).
 *
 * Scope: Exness DEMO/REAL market orders with SL/TP after a fresh bridge preview and an
 * explicit per-order confirmation, and explicit closes of open positions. Only on the
 * PC-local app (http://127.0.0.1:8788/app) talking to the local MT5 bridge.
 *
 * This is UX gating, not authorization. The local bridge independently refuses any
 * request that does not come from the local app origin on loopback, and enforces the
 * caps (0.10 lots per order, 1% risk at the stop, 3% daily loss). Hosted surfaces
 * (Cloudflare staging, Render) never receive a capability and stay read-only.
 * Pending orders, modifications, one-click and automatic entries/closures stay off.
 */
export const LOCAL_MANUAL_VERSION = 'local-manual-v1';
export const LOCAL_APP_ORIGINS = Object.freeze(['http://127.0.0.1:8788', 'http://localhost:8788']);
export const LOCAL_MANUAL_BRIDGE_COMMANDS = Object.freeze({ preview_order: 'order', order: 'order', close: 'close' });
/** Controls that the local manual scope may re-enable; every other execution control stays blocked. */
export const LOCAL_MANUAL_CONTROLS = Object.freeze({
  order: ['#placeOrderBtn', '#mobOrderBtn', '[data-goto="trade"]'],
  close: ['[data-close-mt5-ticket]', '.mt5-pos-close']
});

let capability = null;

export function isLocalAppOrigin(loc = globalThis.location) {
  try { return LOCAL_APP_ORIGINS.includes(String(loc?.origin || '').toLowerCase()); } catch { return false; }
}

function validCapability(cap) {
  if (!cap || typeof cap !== 'object' || cap.version !== LOCAL_MANUAL_VERSION || cap.enabled !== true) return null;
  if (cap.local_app_only !== true || cap.per_order_confirmation !== true) return null;
  if (cap.automatic_entries !== false || cap.automatic_closures !== false || cap.pending_orders !== false
      || cap.modifications !== false || cap.one_click !== false) return null;
  const environments = Array.isArray(cap.environments) ? cap.environments.filter(e => e === 'demo' || e === 'real') : [];
  const actions = Array.isArray(cap.actions) ? cap.actions.filter(a => a === 'order' || a === 'close') : [];
  const num = (v, max) => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= max ? v : null);
  const maxLots = num(cap.max_lots_per_order, 0.10), maxRisk = num(cap.max_risk_pct, 1.0), maxDaily = num(cap.max_daily_loss_pct, 3.0);
  if (!environments.length || !actions.length || maxLots == null || maxRisk == null || maxDaily == null) return null;
  return Object.freeze({ version: LOCAL_MANUAL_VERSION, environments: Object.freeze(environments), actions: Object.freeze(actions),
    maxLotsPerOrder: maxLots, maxRiskPct: maxRisk, maxDailyLossPct: maxDaily,
    maxOpenPositions: Number.isInteger(cap.max_open_positions) && cap.max_open_positions > 0 ? cap.max_open_positions : 1 });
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

export function assertLocalManual(action, environment) {
  if (!localManualAvailable(action, environment)) {
    throw Object.assign(new Error('Manual ' + (action === 'close' ? 'closing' : 'orders') + ' are available only in the PC-local app (http://127.0.0.1:8788/app) connected to a verified Exness account. Hosted pages stay read-only. Nothing was sent.'),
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
  return 'Local manual limits: at most ' + cap.maxLotsPerOrder + ' lots per order, ' + cap.maxRiskPct + '% estimated equity risk at the stop (including cost reserves), new orders stop after a '
    + cap.maxDailyLossPct + '% realized daily loss, ' + cap.maxOpenPositions + ' open position or pending entry account-wide, net reward:risk at least 2.0. Market orders only; no pending orders, modifications, one-click or automatic trading.';
}
