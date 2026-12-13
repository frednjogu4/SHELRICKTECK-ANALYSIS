import test from 'node:test';
import assert from 'node:assert/strict';
import { managementCommand } from '../../src/bridge.js';
import { RELEASE_POLICY, MUTATING_BRIDGE_COMMANDS } from '../../src/releasepolicy.js';

test('management preview and submit share the immutable browser release gate before transport', async () => {
  assert.equal(RELEASE_POLICY.executionAvailable, false);
  for (const stage of ['preview', 'submit']) {
    assert.ok(MUTATING_BRIDGE_COMMANDS.has('management_' + stage));
    await assert.rejects(managementCommand(stage, { confirmed: true, environment: 'demo' }), { code: RELEASE_POLICY.code });
  }
});

test('unsupported management stages fail before transport; history cannot fabricate evidence when disconnected', async () => {
  await assert.rejects(managementCommand('enable'), /Unsupported management stage/);
  assert.equal(MUTATING_BRIDGE_COMMANDS.has('management_history'), false);
  // Fails closed before transport: no authenticated session, no bridge.
  await assert.rejects(managementCommand('history'), /bridge not connected|Fresh Exness authentication/);
});
