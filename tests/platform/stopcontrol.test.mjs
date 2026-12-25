import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { toggleApiStop } from '../../src/stopcontrol.js';

function fixture({ enabled = true, review = { ok: true, reviewId: 'fresh-proof' }, confirm = true, key = '' } = {}) {
  const calls = [];
  const api = async (path, options = {}) => {
    calls.push({ path, ...options });
    if (path === '/api/ctl/killswitch' && !options.method) return Response.json({ ok: true, enabled });
    if (path === '/api/ctl/killswitch/review-release') return Response.json(review);
    if (path === '/api/ctl/killswitch/release') return Response.json({ ok: true, enabled: false });
    if (path === '/api/ctl/killswitch') return Response.json({ ok: true, enabled: true });
    throw new Error('Unexpected API path');
  };
  return { calls, api, confirm: async () => { calls.push({ confirm: true }); return confirm; }, diagnosticsKey: async () => { calls.push({ diagnosticsKey: true }); return key; } };
}

test('Settings can stop immediately without a key or confirmation', async () => {
  const f = fixture({ enabled: false });
  assert.deepEqual(await toggleApiStop(f), { ok: true, enabled: true });
  assert.deepEqual(f.calls, [{ path: '/api/ctl/killswitch' }, { path: '/api/ctl/killswitch', method: 'POST', body: { on: true } }]);
});

test('Settings release obtains a fresh proof, asks for confirmation and then sends the optional key only to release', async () => {
  const f = fixture({ key: '  test-key  ' });
  assert.deepEqual(await toggleApiStop(f), { ok: true, enabled: false });
  assert.deepEqual(f.calls, [
    { path: '/api/ctl/killswitch' },
    { path: '/api/ctl/killswitch/review-release', method: 'POST', body: {} },
    { confirm: true }, { diagnosticsKey: true },
    { path: '/api/ctl/killswitch/release', method: 'POST', body: { reviewId: 'fresh-proof', confirmed: true }, headers: { 'x-aurum-diag': 'test-key' } }
  ]);
});

test('Settings cancellation or a failed review never releases STOP', async () => {
  const cancelled = fixture({ confirm: false });
  assert.equal(await toggleApiStop(cancelled), null);
  assert.equal(cancelled.calls.some((c) => c.path?.endsWith('/release')), false);
  assert.equal(cancelled.calls.some((c) => c.diagnosticsKey), false);
  const keyCancelled = fixture({ key: null });
  assert.equal(await toggleApiStop(keyCancelled), null);
  assert.equal(keyCancelled.calls.some((c) => c.path?.endsWith('/release')), false);
  const failed = fixture({ review: { ok: false, code: 'OPERATOR_REQUIRED' } });
  assert.deepEqual(await toggleApiStop(failed), { ok: false, enabled: true, code: 'OPERATOR_REQUIRED', detail: 'STOP review unavailable.' });
  assert.equal(failed.calls.some((c) => c.confirm || c.path?.endsWith('/release')), false);
  const malformed = fixture({ review: { ok: true } });
  assert.deepEqual(await toggleApiStop(malformed), { ok: false, enabled: true, detail: 'STOP review unavailable.' });
  assert.equal(malformed.calls.some((c) => c.confirm || c.path?.endsWith('/release')), false);
});

test('unverified STOP state never sends a mutation and the dashboard uses this flow', async () => {
  const f = fixture({ enabled: null });
  await assert.rejects(toggleApiStop(f), /STOP state unavailable/);
  assert.equal(f.calls.length, 1);
  const main = readFileSync(new URL('../../src/main.js', import.meta.url), 'utf8');
  assert.match(main, /toggleApiStop\(\{api/);
  assert.doesNotMatch(main, /body:\{on:!cur\}/);
});

test('Settings releases an independently persisted bridge STOP before Node, without claiming a partial release', async () => {
  const f = fixture(), order = [];
  const bridge = { supervisorCommand: async (stage, payload) => { order.push(stage); if (stage === 'status') return { stop_latched: true, bridge_latched: true }; if (stage === 'stop_review') return { review_id: 'bridge-proof' }; if (stage === 'stop_release') { assert.equal(payload.confirmed, true); assert.equal(payload.review_id, 'bridge-proof'); return { bridge_released: true, stop_latched: true, node_stop_active: true }; } throw Error(stage); } };
  const api = async (path, options) => { if (path.endsWith('/release')) { order.push('node-release'); assert.equal(order[2], 'stop_release'); } return f.api(path, options); };
  assert.deepEqual(await toggleApiStop({ ...f, api, bridge }), { ok: true, enabled: false });
  assert.deepEqual(order, ['status', 'stop_review', 'stop_release', 'node-release']);
  const partial = fixture();
  const partialApi = async (path, options) => path.endsWith('/release') ? Response.json({ ok: false, enabled: true, code: 'DIAG_KEY_REQUIRED' }) : partial.api(path, options);
  const result = await toggleApiStop({ ...partial, api: partialApi, bridge });
  assert.equal(result.ok, false); assert.equal(result.enabled, true); assert.match(result.detail, /Bridge STOP released; Node STOP remains active/);
});

test('Settings skips bridge release when only Node is latched and never clears if bridge review fails', async () => {
  const f = fixture(), calls = [];
  const bridge = { supervisorCommand: async stage => { calls.push(stage); return { stop_latched: true, bridge_latched: false }; } };
  assert.deepEqual(await toggleApiStop({ ...f, bridge }), { ok: true, enabled: false }); assert.deepEqual(calls, ['status']);
  const g = fixture();
  const failed = { supervisorCommand: async stage => { if (stage === 'status') return { stop_latched: true, bridge_latched: true }; throw Object.assign(Error('Account not flat'), { code: 'STOP_RECOVERY_REQUIRES_VERIFIED_FLAT_ACCOUNT' }); } };
  const result = await toggleApiStop({ ...g, bridge: failed }); assert.equal(result.enabled, true); assert.equal(result.code, 'STOP_RECOVERY_REQUIRES_VERIFIED_FLAT_ACCOUNT'); assert.equal(g.calls.some(c => c.path?.endsWith('/release')), false);
});

test('Settings clears a browser-only pause only after explicit confirmation and Python evidence', async () => {
  const f = fixture({ enabled: false });
  const bridge = { supervisorCommand: async stage => { assert.equal(stage, 'status'); return { stop_latched: false, bridge_latched: false }; } };
  assert.deepEqual(await toggleApiStop({ ...f, bridge, browserPaused: true }), { ok: true, enabled: false });
  assert.deepEqual(f.calls, [{ path: '/api/ctl/killswitch' }, { confirm: true }]);
  const g = fixture({ enabled: false, confirm: false });
  assert.equal(await toggleApiStop({ ...g, bridge, browserPaused: true }), null);
  assert.equal(g.calls.some(c => c.method === 'POST'), false);
  const h = fixture({ enabled: false });
  const unavailable = { supervisorCommand: async () => { throw Error('unreachable'); } };
  const result = await toggleApiStop({ ...h, bridge: unavailable, browserPaused: true });
  assert.equal(result.ok, false); assert.equal(result.code, 'BRIDGE_STOP_UNVERIFIED'); assert.equal(h.calls.some(c => c.method === 'POST'), false);
});
