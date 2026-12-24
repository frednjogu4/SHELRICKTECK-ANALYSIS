/*
 * The real server process on each runtime: Railway and Render copies must be
 * reachable from outside the container (and stay read-only); a PC must not be.
 * Before 24 Dec 2026 only Render was recognised, so a Railway copy without an
 * explicit HOST listened on 127.0.0.1 and could not be reached.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cp, mkdtemp, mkdir, readdir, rm, symlink } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dir = await mkdtemp(join(tmpdir(), 'hosted-bind-'));
test.after(() => rm(dir, { recursive: true, force: true }));
/* a private copy: the server writes server/data, which must never be the owner's */
await cp(join(root, 'server'), join(dir, 'server'), { recursive: true, filter: (p) => !p.startsWith(join(root, 'server', 'data')) });
await cp(join(root, 'src'), join(dir, 'src'), { recursive: true });
for (const f of await readdir(join(root, 'bridge'))) if (f.endsWith('_policy.json')) await cp(join(root, 'bridge', f), join(dir, 'bridge', f));
await cp(join(root, 'package.json'), join(dir, 'package.json'));
await mkdir(join(dir, 'server', 'data'), { recursive: true });
await symlink(join(root, 'node_modules'), join(dir, 'node_modules'), 'dir');

const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once('error', no); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

async function boot(extra) {
  const port = await freePort();
  const child = spawn(process.execPath, ['server/server.js'], { cwd: dir, env: { PATH: process.env.PATH, HOME: dir, NODE_ENV: 'test', PORT: String(port), ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  const bound = await new Promise((ok, no) => {
    const timer = setTimeout(() => no(new Error('server did not start: ' + log.slice(-800))), 40000);
    const read = (d) => { log += d; const m = /listening on http:\/\/([^:]+):/.exec(log); if (m) { clearTimeout(timer); ok(m[1]); } };
    child.stdout.on('data', read); child.stderr.on('data', read);
    child.once('exit', (code) => { clearTimeout(timer); no(new Error('exit ' + code + ': ' + log.slice(-800))); });
  });
  const stop = () => new Promise((ok) => { child.removeAllListeners('exit'); child.once('exit', ok); child.kill('SIGKILL'); });
  return { port, bound, stop };
}

test('Railway: public listener, health answers, and orders are still refused', async () => {
  const s = await boot({ RAILWAY_ENVIRONMENT: 'production', RAILWAY_SERVICE_ID: 'svc' });
  try {
    assert.equal(s.bound, '0.0.0.0');
    const at = 'http://127.0.0.1:' + s.port;
    assert.equal((await fetch(at + '/healthz')).status, 200);
    assert.equal((await (await fetch(at + '/api/health')).json()).ok, true);
    const order = await fetch(at + '/api/deriv/order', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.ok([401, 403].includes(order.status), 'refused with ' + order.status);
  } finally { await s.stop(); }
});

test('Render: public listener even when an old HOST names loopback', async () => {
  const s = await boot({ RENDER: 'true', HOST: '127.0.0.1' });
  try { assert.equal(s.bound, '0.0.0.0'); } finally { await s.stop(); }
});

test('PC: loopback only', async () => {
  const s = await boot({});
  try { assert.equal(s.bound, '127.0.0.1'); } finally { await s.stop(); }
});
