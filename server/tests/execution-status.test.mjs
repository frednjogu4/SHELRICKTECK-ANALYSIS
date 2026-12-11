import test from 'node:test';
import assert from 'node:assert/strict';
import { computeExecutionStatus, EXEC_STATUS } from '../lib/executionstatus.js';

// Section 2: execution-state transparency. Pure, no network/credentials.
// Release policy currently disables execution; the status must reflect that truthfully.
test('the five required transparent status labels exist', () => {
  assert.deepEqual([...EXEC_STATUS], [
    'ANALYSIS_ONLY', 'SIMULATED', 'BROKER_CONNECTED',
    'EXECUTION_UNAVAILABLE', 'EXECUTION_AUTHORIZATION_REQUIRED',
  ]);
});

test('release-disabled state reports EXECUTION_UNAVAILABLE, never connected', () => {
  const s = computeExecutionStatus({ release: { executionAvailable: false, code: 'RELEASE_EXECUTION_UNAVAILABLE' } });
  assert.equal(s.status, 'EXECUTION_UNAVAILABLE');
  assert.equal(s.broker_connected, false);
});

test('a UI toggle / storage flag can never flip the status to connected', () => {
  const s = computeExecutionStatus({
    release: { executionAvailable: true },
    verified: { broker_connected: true }, // not fully independently verified
  });
  assert.notEqual(s.status, 'BROKER_CONNECTED');
  assert.equal(s.status, 'ANALYSIS_ONLY');
});

test('BROKER_CONNECTED only when every fact is independently verified', () => {
  const verified = { broker_connected: true, financial_transactions: true, mode: 'demo',
    adapter_present: true, fresh: true, authenticated: true, authorized: true };
  const ok = computeExecutionStatus({ release: { executionAvailable: true }, verified });
  assert.equal(ok.status, 'BROKER_CONNECTED');
  assert.equal(ok.broker_connected, true);
  // Drop authorization -> AUTHORIZATION_REQUIRED.
  const noAuth = computeExecutionStatus({ release: { executionAvailable: true }, verified: { ...verified, authorized: false } });
  assert.equal(noAuth.status, 'EXECUTION_AUTHORIZATION_REQUIRED');
  // Drop a single verification fact -> not connected.
  const partial = computeExecutionStatus({ release: { executionAvailable: true }, verified: { ...verified, fresh: false } });
  assert.notEqual(partial.status, 'BROKER_CONNECTED');
});

test('SIMULATED-only path is labelled distinctly and never as a real broker', () => {
  const s = computeExecutionStatus({ release: { executionAvailable: true }, verified: { simulator_only: true } });
  assert.equal(s.status, 'SIMULATED');
  assert.equal(s.simulated_only, true);
  assert.equal(s.broker_connected, false);
});
