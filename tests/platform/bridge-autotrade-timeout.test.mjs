/* Auto DEMO diagnostic (25 Dec 2026): mutating autotrade frames timed out at 8 s in both bridge
 * transports while the desk waited 15 s — a slow-but-valid enable (bridge journal lock + MT5
 * account re-checks) surfaced as a failure. Mutating autotrade commands now share the 30 s
 * sniper_ budget via one helper used by both the WS pending-timer and the HTTP AbortSignal;
 * the desk allows 35 s and then refreshes the bridge snapshot. Status reads keep the short budget. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bridgeFrameTimeoutMs } from '../../src/bridge.js';

test('mutating autotrade frames get 30s; reads and misc frames keep 8s; login unchanged', () => {
  for (const t of ['autotrade_enable', 'autotrade_disable', 'autotrade_settings']) assert.equal(bridgeFrameTimeoutMs(t), 30000, t);
  for (const t of ['autotrade_status', 'autotrade_log', 'fee_config', 'ping', 'quotes', 'risk_limits']) assert.equal(bridgeFrameTimeoutMs(t), 8000, t);
  assert.equal(bridgeFrameTimeoutMs('login'), 20000);
  assert.equal(bridgeFrameTimeoutMs('sniper_preview'), 30000);
  assert.equal(bridgeFrameTimeoutMs(undefined), 8000);
  assert.equal(bridgeFrameTimeoutMs(null), 8000);
});

test('both bridge transports budget frames through the shared helper', () => {
  const src = readFileSync(new URL('../../src/bridge.js', import.meta.url), 'utf8');
  const uses = src.match(/bridgeFrameTimeoutMs\(msg\.type\)/g) ?? [];
  assert.equal(uses.length, 2, 'WS pending timer and HTTP AbortSignal both use bridgeFrameTimeoutMs(msg.type)');
});
