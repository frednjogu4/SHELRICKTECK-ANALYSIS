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
