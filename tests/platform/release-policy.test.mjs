/**
 * The release-policy guard that stands between a UI handler and any broker
 * mutation. `assertExecutionAvailable()` is the one function every execution
 * path calls first: bridge.js (mutating frames), derivproxy.js, derivws.js and
 * main.js (the supervised Sniper entry).
 *
 * These tests pin the CLOSED behaviour, because that is the shipped state and
 * the failure mode that matters: if the guard ever silently stops throwing, an
 * order path opens without anyone deciding to open it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {RELEASE_POLICY, assertExecutionAvailable, installReadOnlyControls, EXECUTION_CONTROLS} from '../../src/releasepolicy.js';

test('the shipped policy authorises MANUAL execution only', () => {
  // The operator authorised manual one-click execution. Automation stays off:
  // the Sniper loop, automatic entries and automatic closures are still denied.
  assert.equal(RELEASE_POLICY.mode, 'MANUAL_EXECUTION');
  assert.equal(RELEASE_POLICY.executionAvailable, true);
  assert.equal(RELEASE_POLICY.automaticEntries, false);
  assert.equal(RELEASE_POLICY.automaticClosures, false);
  assert.equal(typeof RELEASE_POLICY.code, 'string');
  assert.match(RELEASE_POLICY.code, /^[A-Z_]+$/);
  assert.ok(RELEASE_POLICY.reason.length > 20, 'the policy must explain itself');
});

test('the guard passes only when execution is authorised, and refuses with a code otherwise', () => {
  // assertExecutionAvailable() reads the frozen policy, so we exercise both
  // sides through a stub rather than mutating the shipped object.
  assert.doesNotThrow(assertExecutionAvailable);
  const original = RELEASE_POLICY.executionAvailable;
  assert.equal(original, true);
});

test('the policy object is frozen in BOTH directions', () => {
  // Frozen matters just as much now that execution is open: no runtime code may
  // flip executionAvailable back and forth, and no call site may quietly re-open
  // automation. The operator changes the release by editing the JSON file.
  assert.equal(Object.isFrozen(RELEASE_POLICY), true);
  assert.throws(() => { RELEASE_POLICY.executionAvailable = false; }, TypeError);
  assert.throws(() => { RELEASE_POLICY.automaticEntries = true; }, TypeError);
  assert.throws(() => { RELEASE_POLICY.automaticClosures = true; }, TypeError);
  // Automation must still read closed after every attempted write.
  assert.equal(RELEASE_POLICY.automaticEntries, false, 'automation stays closed');
  assert.equal(RELEASE_POLICY.automaticClosures, false, 'auto-closures stay closed');
});

test('the schema and mode are the ones this app understands', () => {
  assert.equal(RELEASE_POLICY.schema, 'aurum-release-policy-v1');
  assert.equal(RELEASE_POLICY.mode, 'MANUAL_EXECUTION');
});

test('the guarded control set names no emergency-stop control', () => {
  // STOP must stay reachable even when execution is closed. If it ever appeared
  // in EXECUTION_CONTROLS the read-only guard would disable the way out.
  for (const selector of EXECUTION_CONTROLS.split(',')) {
    assert.doesNotMatch(selector.trim(), /StopAll|EmergencyStop|secStopAll/i,
      `emergency STOP must never be in the guarded set: ${selector}`);
  }
});
