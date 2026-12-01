import { RELEASE_POLICY } from '../server/lib/releasepolicy.js';

// Code-owned release policy. No environment variable, storage flag, query string,
// account permission or browser toggle can authorize an execution release.
export { RELEASE_POLICY };
export const MUTATING_BRIDGE_COMMANDS = new Set([
  'order', 'close', 'place_pending', 'cancel_pending', 'preview_order',
  'sniper_arm', 'sniper_execute', 'sniper_preview', 'sniper_target', 'sniper_monitor'
]);
export function assertExecutionAvailable() {
  if (RELEASE_POLICY.executionAvailable !== true) {
    throw Object.assign(new Error(RELEASE_POLICY.reason), { code: RELEASE_POLICY.code });
  }
}

export const EXECUTION_CONTROLS = [
  '#placeOrderBtn', '#tmConfirm', '#closeAllBtn', '#mt5CloseAllBtn',
  '#sniperExecToggle', '#autoProfitCloseChk', '#sniperDemoExecute',
  '[data-close-mt5-ticket]', '[data-close-app-pos]', '[data-cancel-pending]',
  '.mt5-pos-close', '.news-exec', '.bot-arm', '[data-execution-action]'
].join(',');

/** UX defence, not authorization: the backend independently refuses mutations. */
export function installReadOnlyControls(doc = document) {
  const paint = () => {
    if (RELEASE_POLICY.executionAvailable) return;
    for (const node of doc.querySelectorAll(EXECUTION_CONTROLS)) {
      if (!node.disabled) node.disabled = true;
      if (node.title !== RELEASE_POLICY.reason) node.title = RELEASE_POLICY.reason;
      if (node.getAttribute('aria-disabled') !== 'true') node.setAttribute('aria-disabled', 'true');
      if (node.type === 'checkbox') node.checked = false;
    }
  };
  const block = event => {
    if (!RELEASE_POLICY.executionAvailable && event.target.closest?.(EXECUTION_CONTROLS)) {
      event.preventDefault(); event.stopImmediatePropagation(); paint();
    }
  };
  doc.addEventListener('click', block, true);
  const Observer = doc.defaultView?.MutationObserver;
  const observer = Observer ? new Observer(paint) : null;
  observer?.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
  paint();
  return () => { observer?.disconnect(); doc.removeEventListener('click', block, true); };
}
