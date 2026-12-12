import { RELEASE_POLICY } from '../server/lib/releasepolicy.js';

// Code-owned release policy. No environment variable, storage flag, query string,
// account permission or browser toggle can authorize an execution release.
export { RELEASE_POLICY };
export const MUTATING_BRIDGE_COMMANDS = new Set([
  'order', 'close', 'place_pending', 'cancel_pending', 'preview_order',
  'management_preview', 'management_submit',
  'sniper_arm', 'sniper_execute', 'sniper_preview', 'sniper_target', 'sniper_monitor'
]);
/** Position management (amend / partial close). These are NOT covered by the
 *  manual-execution release: the supervisor gate reports the terminal's amendment
 *  and partial-close capabilities as unverified, so submitting them would be an
 *  unproven order path. They stay refused in every release state. */
export const UNVERIFIED_MANAGEMENT_COMMANDS = new Set(['management_preview', 'management_submit']);
export const MANAGEMENT_UNVERIFIED = Object.freeze({
  code: 'MANAGEMENT_CAPABILITIES_UNVERIFIED',
  reason: 'Position amendment and partial close are not verified for this terminal, so management commands stay disabled. Closing a position outright (close / close-all) is the supported way to reduce exposure.'
});
export function assertManagementVerified() {
  throw Object.assign(new Error(MANAGEMENT_UNVERIFIED.reason), { code: MANAGEMENT_UNVERIFIED.code });
}
export function assertExecutionAvailable() {
  if (RELEASE_POLICY.executionAvailable !== true) {
    throw Object.assign(new Error(RELEASE_POLICY.reason), { code: RELEASE_POLICY.code });
  }
}

/** Controls that place or close an order on the operator's explicit click. These
 *  follow the release policy: live when manual execution is authorised, locked
 *  and hidden when the operator closes the release again. */
export const MANUAL_EXECUTION_CONTROLS = [
  '[data-readonly-execution]', '[data-readonly-execution] *',
  '#mobOrderBtn', '[data-goto="trade"]',
  '#placeOrderBtn', '#tmConfirm', '#closeAllBtn', '#mt5CloseAllBtn',
  '#sniperDemoExecute', '#sniperDemoReview',
  '#sniperFixedLots', '#sniperFixedUsd', '#sniperMaxPos', '#sniperDailyProfit',
  '#sniperDemoControls', '#sniperDemoAcknowledgeRestart',
  '[data-close-mt5-ticket]', '[data-close-app-pos]', '[data-cancel-pending]',
  '.mt5-pos-close', '.news-exec', '[data-execution-action]'
].join(',');

/** Controls that would trade WITHOUT a human click, or that drive features this
 *  release does not implement yet. These stay locked and hidden in EVERY release
 *  state: opening manual execution must never quietly open the Sniper loop,
 *  automatic profit-target closures, or the supervisor's release review. */
export const ALWAYS_LOCKED_CONTROLS = [
  '#sniperExecToggle', '#autoProfitCloseChk', '[data-loop="stop"]',
  '[data-supervisor="review"]', '[data-supervisor="release"]',
  '[data-pos-target]', '[data-profit-preset]', '#netProfitTargetInput', '#sniperTargetTicket',
  '.bot-arm'
].join(',');

export const EXECUTION_CONTROLS = MANUAL_EXECUTION_CONTROLS + ',' + ALWAYS_LOCKED_CONTROLS;

/** UX defence, not authorization: the backend independently refuses mutations. */
export function installReadOnlyControls(doc = document) {
  const lock = (node, reason) => {
    if (!node.hidden) node.hidden = true;
    if (!node.hasAttribute('inert')) node.setAttribute('inert', '');
    if (!node.disabled) node.disabled = true;
    if (node.title !== reason) node.title = reason;
    if (node.getAttribute('aria-disabled') !== 'true') node.setAttribute('aria-disabled', 'true');
    if (node.type === 'checkbox') node.checked = false;
  };
  const paint = () => {
    // Automation and unimplemented features are locked in every release state.
    for (const node of doc.querySelectorAll(ALWAYS_LOCKED_CONTROLS)) {
      lock(node, 'Not available in this release: automatic and bot trading stay disabled. Place orders manually.');
    }
    if (RELEASE_POLICY.executionAvailable) return;
    for (const node of doc.querySelectorAll(MANUAL_EXECUTION_CONTROLS)) lock(node, RELEASE_POLICY.reason);
  };
  const block = event => {
    const target = event.target.closest?.(EXECUTION_CONTROLS);
    if (!target) return;
    // A locked automation control is blocked in every release state; a manual
    // control only while the release is closed.
    if (!RELEASE_POLICY.executionAvailable || target.closest(ALWAYS_LOCKED_CONTROLS)) {
      event.preventDefault(); event.stopImmediatePropagation(); paint();
    }
  };
  const events = ['click', 'change', 'input', 'submit'];
  for (const type of events) doc.addEventListener(type, block, true);
  const Observer = doc.defaultView?.MutationObserver;
  // Ignore unrelated chart/status visibility and text updates. Re-scanning the
  // entire workspace on every candle repaint can starve chart fetch/render work.
  // Still enforce every relevant attribute change and every newly inserted control.
  const observer = Observer ? new Observer(records => {
    const relevant = records.some(record => record.type === 'attributes'
      ? record.target.matches?.(EXECUTION_CONTROLS)
      : [...record.addedNodes].some(node => node.nodeType === 1 &&
          (node.matches?.(EXECUTION_CONTROLS) || node.querySelector?.(EXECUTION_CONTROLS))));
    if (relevant) paint();
  }) : null;
  observer?.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'hidden', 'inert'] });
  paint();
  return () => { observer?.disconnect(); for (const type of events) doc.removeEventListener(type, block, true); };
}
