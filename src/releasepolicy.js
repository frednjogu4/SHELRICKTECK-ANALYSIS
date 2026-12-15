import { RELEASE_POLICY } from '../server/lib/releasepolicy.js';
import { localManualControlSelector } from './localmanual.js';

// Code-owned release policy. No environment variable, storage flag, query string,
// account permission or browser toggle can authorize an execution release.
export { RELEASE_POLICY };
export const MUTATING_BRIDGE_COMMANDS = new Set([
  'order', 'close', 'preview_pending', 'place_pending', 'cancel_pending', 'preview_order',
  'manual_grant', 'manual_preview', 'manual_submit',
  'management_preview', 'management_submit',
  'sniper_arm', 'sniper_execute', 'sniper_preview', 'sniper_target', 'sniper_monitor'
]);
export function assertExecutionAvailable() {
  if (RELEASE_POLICY.executionAvailable !== true) {
    throw Object.assign(new Error(RELEASE_POLICY.reason), { code: RELEASE_POLICY.code });
  }
}

export const EXECUTION_CONTROLS = [
  '[data-readonly-execution]', '[data-readonly-execution] *',
  '#mobOrderBtn', '[data-goto="trade"]', '[data-supervisor="review"]', '[data-supervisor="release"]',
  '[data-pos-target]', '[data-profit-preset]', '#netProfitTargetInput', '#sniperTargetTicket', '[data-loop="stop"]',
  '#ticketOneClickChk', '#oneClickChk', '#placeOrderBtn', '#tmConfirm', '#closeAllBtn', '#mt5CloseAllBtn',
  '#sniperExecToggle', '#autoProfitCloseChk', '#sniperDemoExecute',
  '[data-close-mt5-ticket]', '[data-close-app-pos]', '[data-cancel-pending]',
  '.mt5-pos-close', '.news-exec', '.bot-arm', '[data-execution-action]', '[data-mtc-exec]'
].join(',');

/** UX defence, not authorization: the backend independently refuses mutations. */
export function installReadOnlyControls(doc = document) {
  // Owner-authorized local manual scope (PC-local app only): market order ticket and
  // explicit MT5 closes. Empty on hosted pages or before the local bridge advertises it.
  const localAllowed = node => { const sel = localManualControlSelector(); return !!sel && !!node.matches?.(sel); };
  const release = node => {
    if (node.dataset?.readonlyPainted !== '1') return;
    delete node.dataset.readonlyPainted;
    if (node.hasAttribute('data-readonly-hid')) { node.hidden = false; node.removeAttribute('data-readonly-hid'); }
    node.removeAttribute('inert');
    node.disabled = false;
    if (node.title === RELEASE_POLICY.reason) node.removeAttribute('title');
    node.removeAttribute('aria-disabled');
  };
  const paint = () => {
    if (RELEASE_POLICY.executionAvailable) return;
    for (const node of doc.querySelectorAll(EXECUTION_CONTROLS)) {
      if (localAllowed(node)) { release(node); continue; }
      if (node.dataset && node.dataset.readonlyPainted !== '1') node.dataset.readonlyPainted = '1';
      if (node.matches('[data-readonly-execution], [data-goto="trade"], #mobOrderBtn, [data-pos-target], [data-close-mt5-ticket], [data-close-app-pos], [data-cancel-pending], .mt5-pos-close')) {
        if (!node.hidden && !node.matches('[data-readonly-execution]')) node.setAttribute('data-readonly-hid', '');
        if (!node.hidden) node.hidden = true;
        if (!node.hasAttribute('inert')) node.setAttribute('inert', '');
      }
      if (!node.disabled) node.disabled = true;
      if (node.title !== RELEASE_POLICY.reason) node.title = RELEASE_POLICY.reason;
      if (node.getAttribute('aria-disabled') !== 'true') node.setAttribute('aria-disabled', 'true');
      if (node.type === 'checkbox') node.checked = false;
    }
  };
  const block = event => {
    const control = event.target.closest?.(EXECUTION_CONTROLS);
    if (!RELEASE_POLICY.executionAvailable && control && !localAllowed(control)) {
      event.preventDefault(); event.stopImmediatePropagation(); paint();
    }
  };
  const events = ['click', 'change', 'input', 'submit'];
  for (const type of events) doc.addEventListener(type, block, true);
  doc.addEventListener('aurum:local-manual-change', paint);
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
  return () => { observer?.disconnect(); doc.removeEventListener('aurum:local-manual-change', paint); for (const type of events) doc.removeEventListener(type, block, true); };
}
