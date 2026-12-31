import assert from 'node:assert/strict';
import test from 'node:test';
import { requestJson, createGate } from '../lib/marketdata/http.js';

test('requestJson timeout covers response-body parsing and releases its gate', async () => {
  const gate = createGate({ max: 1, maxQueued: 0 });
  let bodyStarted = false;
  const fetchImpl = async (_url, { signal }) => ({
    status: 200,
    headers: { get: () => null },
    json: () => new Promise((_resolve, reject) => {
      bodyStarted = true;
      const fail = () => reject(new Error('body aborted'));
      if (signal.aborted) fail();
      else signal.addEventListener('abort', fail, { once: true });
    })
  });
  await assert.rejects(
    requestJson({ fetchImpl, url: 'https://provider.invalid', timeoutMs: 100, retries: 0, gate }),
    (error) => error.code === 'TIMEOUT'
  );
  assert.equal(bodyStarted, true);
  assert.deepEqual(gate.stats(), { active: 0, queued: 0, max: 1 });
});
