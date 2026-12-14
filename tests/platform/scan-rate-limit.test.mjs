// The PC app's many panels share one user: its scans (loopback peer, through the local bridge) get their own
// allowance; remote peers keep the 12-a-minute limit. No provider is called: every symbol fails at the feed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, configFromEnv } from '../../server/app.js';
import { createStore } from '../../server/lib/store.js';

async function boot(t, env) {
  const dir = mkdtempSync(join(tmpdir(), 'scan-rl-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'store.json');
  writeFileSync(path, JSON.stringify({ signals: [], usage: [] }));
  const app = createApp({ store: createStore(path), config: configFromEnv(env), feed: { symbols: {}, fetchCandles: async () => { throw new Error('offline fixture'); } } });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(() => new Promise((r) => { server.closeAllConnections(); server.close(r); }));
  return 'http://127.0.0.1:' + server.address().port;
}
const TOKEN = 'fixture-scan-auth-only';
const scan = (base) => fetch(base + '/api/signals/scan', { method: 'POST', headers: { 'content-type': 'application/json', 'x-aurum-local-api-token': TOKEN }, body: JSON.stringify({ symbols: ['EUR/USD'] }) });

test('a loopback peer gets the local scan allowance, larger than the remote 12 a minute', async (t) => {
  const base = await boot(t, { LOCAL_SCAN_RATE_PER_MIN: '20', AURUM_LOCAL_API_TOKEN: TOKEN });
  const codes = [];
  for (let i = 0; i < 21; i++) codes.push((await scan(base)).status);
  assert.deepEqual(codes.slice(0, 20), Array(20).fill(200), 'more than 12 local scans a minute are answered');
  assert.equal(codes[20], 429, 'the local allowance is still a limit');
  const body = await (await scan(base)).json();
  assert.equal(body.scope, 'scan-local');
});

test('the default local allowance is 120 a minute and the remote limit is unchanged', () => {
  const c = configFromEnv({});
  assert.equal(c.localScanRatePerMin, 120);
  assert.equal(c.backtestRatePerMin, 12);
});
