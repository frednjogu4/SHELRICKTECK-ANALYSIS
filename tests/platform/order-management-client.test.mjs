import test from 'node:test';
import assert from 'node:assert/strict';
import { managementCommand } from '../../src/bridge.js';
import { RELEASE_POLICY, MUTATING_BRIDGE_COMMANDS } from '../../src/releasepolicy.js';

test('management preview and submit are refused before transport in every release state', async () => {
  // Manual execution being authorised does NOT cover position management: the
  // terminal's amend / partial-close capabilities are unverified, so both stages
  // must still fail at the gate rather than reach the broker.
  for (const stage of ['preview', 'submit']) {
    assert.ok(MUTATING_BRIDGE_COMMANDS.has('management_' + stage));
    await assert.rejects(managementCommand(stage, { confirmed: true, environment: 'demo' }), { code: 'MANAGEMENT_CAPABILITIES_UNVERIFIED' });
  }
});

test('unsupported management stages fail before transport; history cannot fabricate evidence when disconnected', async () => {
  await assert.rejects(managementCommand('enable'), /Unsupported management stage/);
  assert.equal(MUTATING_BRIDGE_COMMANDS.has('management_history'), false);
  await assert.rejects(managementCommand('history'), /bridge not connected/);
});
