/**
 * Restored manual DEMO-entry surface.
 *
 * This is the adapter src/main.js mounts and then asks for `.snapshot().armed`,
 * `.off(reason)` and `.dispose()`. The original module was never committed (see
 * the MISSING MODULES note at the top of main.js), which left the Sniper deck
 * with no authorization UI at all.
 *
 * Boundary — deliberately narrow, and it is the point of this module:
 *   - It composes TWO already-tested pieces: the authorization state machine in
 *     src/demosniperui.js (createDemoSniperUI) and a DOM view over the deck's
 *     existing controls. It invents no execution surface.
 *   - It adds NO trust. `context()` is owned by main.js and reports only what the
 *     caller verified. Every permission, freshness, STOP and cost decision lives
 *     in demosniperui.js `check()` and is re-executed by the backend.
 *   - REAL accounts stay read-only; the view says so and disables the toggle.
 *   - Acknowledging a backend restart never clears STOP, never arms, never sends.
 *     A STOP arriving during a consent prompt invalidates that consent.
 *
 * Exposed as window.sniperDemoUI / window.exnessDemoAuto so the deck's inline
 * handlers and the platform tests address the same object.
 */
import { createDemoSniperUI } from './demosniperui.js';

const SNAPSHOT_MAX_AGE_SEC = 45;

export function mountExnessDemoAuto({ root = null, command, confirm, onState = () => {}, context = () => ({}) } = {}) {
  const doc = (root && root.ownerDocument) || (typeof document !== 'undefined' ? document : null);
  const el = (id) => (doc ? doc.getElementById(id) : null) || (root && root.querySelector ? root.querySelector('#' + id) : null);

  const active = () => context() || {};
  let lastView = null;
  let controller = null;

  function mask(account) {
    const raw = account && typeof account === 'object' ? (account.account ?? account.login ?? account.loginid ?? null) : null;
    const text = typeof raw === 'number' || typeof raw === 'string' ? String(raw) : '';
    if (!text) return 'MASKED';
    return /^•+[A-Za-z0-9]{1,4}$/.test(text) ? text : '••••' + text.slice(-4);
  }

  /** Paint every control from the controller's verdict. Never sends anything. */
  function paint(payload) {
    const c = active();
    const v = payload || {};
    const say = (v.last && v.last.detail) || 'BROKER NOT VERIFIED';
    const stopped = c.stopped === true;

    const badge = el('sniperAuthBadge');
    if (badge) {
      if (stopped) { badge.className = 'badge sell'; badge.textContent = 'EMERGENCY HALTED'; }
      else if (!c.connected) { badge.className = 'badge gray'; badge.textContent = 'BROKER NOT VERIFIED'; }
      else if (c.environment === 'real') { badge.className = 'badge gray'; badge.textContent = 'REAL · READ-ONLY'; }
      else if (v.armed === true) { badge.className = 'badge buy'; badge.textContent = 'CONNECTED · ARMED'; }
      else { badge.className = c.executionAvailable === true ? 'badge buy' : 'badge gray'; badge.textContent = 'CONNECTED · NOT ARMED'; }
    }

    const toggle = el('sniperExecToggle');
    if (toggle) {
      toggle.disabled = v.canArm !== true || stopped;
      toggle.checked = v.armed === true;
      toggle.title = v.canArm === true ? 'Arm DEMO authorization for this verified account' : say;
    }

    const review = el('sniperDemoReview');
    if (review) { review.disabled = v.canRead !== true; review.title = v.canRead === true ? 'Build a fresh broker quote for one DEMO entry' : say; }

    const execute = el('sniperDemoExecute');
    if (execute) { execute.disabled = v.canExecute !== true; execute.title = v.canExecute === true ? 'Send the reviewed DEMO entry after its own confirmation' : say; }

    const ack = el('sniperDemoAcknowledgeRestart');
    if (ack) { ack.disabled = v.canRead !== true; ack.title = 'Acknowledges a backend restart. Never clears STOP.'; }

    const evidence = el('sniperDemoEvidence');
    if (evidence) {
      // Masked, local evidence only: no arm ids, logins or broker payloads.
      evidence.textContent = [
        c.connected ? 'account ' + mask(c.account) : 'account UNVERIFIED',
        c.environment ? String(c.environment).toUpperCase() : 'MODE UNKNOWN',
        v.armed === true ? 'ARMED' : 'NOT ARMED',
        stopped ? 'STOP ACTIVE' : 'STOP CLEAR',
        v.preview ? 'preview ready' : 'no preview',
        'source: local snapshot'
      ].join(' · ');
    }

    const supDetail = el('sniperSupDetail');
    if (supDetail && !stopped && String(c.environment) === 'real') supDetail.textContent = 'REAL_EXECUTION_DISABLED: REAL accounts are read-only in this release. No order requested.';

    onState({ armed: v.armed === true, connected: c.connected === true, environment: c.environment });
  }

  controller = createDemoSniperUI({
    context: active,
    command,
    confirm,
    render: (payload) => { lastView = payload; paint(payload); }
  });
  // Publish once immediately: the deck must show its real state before any
  // interaction, and the platform tests assert the post-mount controls.
  controller.refresh();

  /** Authoritative view of this surface. Authority always comes from the controller. */
  function snapshot() {
    const c = active();
    return { armed: controller.isArmed(), connected: c.connected === true, environment: c.environment, stopped: c.stopped === true };
  }

  /**
   * Acknowledge a backend restart. The decision needs backend evidence the adapter
   * does not hold, so it is delegated to main.js (which owns the API + the STOP
   * latch). Whatever that returns, this only repaints: it cannot arm or send.
   */
  function acknowledgeRestart() {
    controller.refresh();
    return snapshot();
  }

  /** Local STOP: the controller revokes authorization; the backend latch is untouched. */
  function off(reason = 'OFF — emergency STOP requested. This switch never resets STOP.') {
    controller.stop();
    return snapshot();
  }

  function dispose() { /* controller holds no timers or listeners of its own */ }

  // Bind the deck's controls. Each delegates to the controller, which re-verifies
  // evidence before acting.
  const bind = (id, event, fn) => { const n = el(id); if (n && n.addEventListener) n.addEventListener(event, fn); };
  bind('sniperExecToggle', 'change', () => { const n = el('sniperExecToggle'); if (n) void controller.toggleArm(n.checked); });
  bind('sniperDemoReview', 'click', () => void controller.review());
  bind('sniperDemoExecute', 'click', () => void controller.execute());
  // The restart-acknowledgement control is bound by main.js, which holds the
  // backend evidence; see initializeRestoredDemoSniper().

  const api = { snapshot, paint, off, dispose, acknowledgeRestart, isArmed: () => controller.isArmed() };

  // The deck's inline handlers and the platform tests address these globals.
  // Publish onto the view's window so sandboxed compositions (vm) resolve them.
  const win = (doc && doc.defaultView) || (typeof window !== 'undefined' ? window : null);
  if (win) {
    win.sniperDemoUI = controller;
    win.exnessDemoAuto = api;
  }
  return { ...api, controller };
}

export { SNAPSHOT_MAX_AGE_SEC };
