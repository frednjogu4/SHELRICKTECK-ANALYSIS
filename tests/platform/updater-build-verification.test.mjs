/* The update of 24 Dec 2026 that ended with "reported 'bb48391e1436b' instead of 'bf027725c0d7d'": a second updater
 * replaced the files while the first was checking them, and the rollback left the new programs running over the old files.
 * The full PowerShell run is tests/windows/updater.e2e.ps1 (workflow "Windows updater"); here the shared engine is run
 * against a real local service: a separate process that remembers what it was started from. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { liveReleaseProblem, runLocalUpdate, sha256File, verifyReleaseTree } from '../../scripts/local-updater.mjs';
import { contentId, injectBuildMeta } from '../../scripts/build-revision.mjs';
import { acquireRunLock, installedIdentity, releaseRunLock, runLockPath, runLockState } from '../../server/lib/updatestore.js';
import { captureRuntimeIdentity } from '../../server/lib/runtimeidentity.js';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ps = readFileSync(join(repo, 'bridge', 'UPDATE_LOCAL_APP.ps1'), 'utf8');
const put = (root, rel, text) => { const p = join(root, ...rel.split('/')); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); };
const diskId = (root) => JSON.parse(readFileSync(join(root, 'bridge', 'pwa', 'build.json'), 'utf8')).id;

/* Reads the page's build.json on every request, like the bridge, and remembers what it started from. */
const SERVICE = `const fs=require('fs'),http=require('http'),path=require('path');const root=process.argv[2],port=+process.argv[3],delay=+process.argv[4]||0;
const read=f=>JSON.parse(fs.readFileSync(path.join(root,f),'utf8'));const runningId=read('bridge/pwa/build.json').id;let restartNonce=null;try{restartNonce=read('updates/restart-check.json').nonce}catch{}
if(fs.readFileSync(path.join(root,'server/server.js'),'utf8').includes('BROKEN'))process.exit(1);
setTimeout(()=>http.createServer((q,r)=>{r.setHeader('Cache-Control','no-store');r.end(JSON.stringify({...read('bridge/pwa/build.json'),consistent:true,runningId,restartNonce,pid:process.pid}))}).listen(port,'127.0.0.1'),delay);`;

function release(dir, label, { broken = false } = {}) {
  const html = `<!DOCTYPE html><html><head></head><body>${label}</body></html>`, id = contentId(Buffer.from(html));
  const page = injectBuildMeta(html, { id }), json = JSON.stringify({ id, version: '1.0.0', git: 'abcdef123456', builtAt: '2026-12-24T00:00:00Z' });
  for (const p of ['bridge/app.html', 'dist/index.html']) put(dir, p, page);
  for (const p of ['bridge/pwa/build.json', 'dist/build.json']) put(dir, p, json);
  put(dir, 'bridge/pwa/sw.js', `const VERSION = 'aurum-local-${id}';\n`);
  put(dir, 'package.json', '{"name":"aurum-workspace","version":"1.0.0"}'); put(dir, 'START_ALL_LOCAL.bat', '@echo off\r\n');
  put(dir, 'bridge/mt5_bridge.py', `# ${label}\n`); put(dir, 'server/lib/strength.js', `// ${label}\n`);
  put(dir, 'server/server.js', broken ? '// BROKEN\n' : `// ${label}\n`);
  return id;
}
const freePort = () => new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const until = async (fn, ms = 6000) => { const end = Date.now() + ms; while (Date.now() < end) { try { if (await fn()) return true; } catch { /* again */ } await new Promise((r) => setTimeout(r, 40)); } return false; };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** An installation with a running service, an unrelated running program, and the four actions the updater needs. */
async function lab(t) {
  const box = mkdtempSync(join(tmpdir(), 'updater-build-')), root = join(box, 'installed'), next = join(box, 'next'), script = join(box, 'service.cjs');
  writeFileSync(script, SERVICE);
  const oldId = release(root, 'old'), port = await freePort(), kids = [], url = `http://127.0.0.1:${port}/build.json`;
  put(root, 'bridge/bridge_token.txt', 'synthetic'); put(root, 'server/data/journal.json', '{"keep":true}');
  const state = { delay: 0, current: null, starts: 0, stopped: [], beforeStart: null };
  const start = () => { const c = spawn(process.execPath, [script, root, String(port), String(state.delay)], { stdio: 'ignore' }); kids.push(c); state.current = c; state.starts++; return c; };
  const answers = () => fetch(url).then((r) => r.ok);
  start(); assert.ok(await until(answers));
  const bystander = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' }); kids.push(bystander);
  t.after(() => { for (const c of kids) c.kill('SIGKILL'); rmSync(box, { recursive: true, force: true }); });
  const run = (extra = {}) => runLocalUpdate({
    targetRoot: root, source: next, verifyUrl: url, verifyTimeoutMs: 2500,
    inspectListeners: async () => (state.current && state.current.exitCode === null && state.current.signalCode === null ? [{ port: 8788, pid: state.current.pid, name: 'python', commandLine: `python "${root}/bridge/mt5_bridge.py"` }] : []),
    stopProcesses: async (list) => { for (const { pid } of list) { state.stopped.push(pid); process.kill(pid, 'SIGKILL'); await until(() => !alive(pid)); } },
    restartServices: async () => { await state.beforeStart?.(); start(); },
    ...extra
  });
  const live = async () => { await until(answers); return (await fetch(url)).json(); };
  const kept = () => {
    assert.equal(readFileSync(join(root, 'bridge', 'bridge_token.txt'), 'utf8'), 'synthetic'); assert.equal(readFileSync(join(root, 'server', 'data', 'journal.json'), 'utf8'), '{"keep":true}');
    assert.ok(alive(bystander.pid), 'the unrelated program still runs'); assert.ok(!state.stopped.includes(bystander.pid));
  };
  return { root, next, oldId, state, run, live, kept, start };
}

test('successful update: the restarted program, its page and the disk report the calculated Build ID', async (t) => {
  const l = await lab(t), id = release(l.next, 'new');
  const r = await l.run(), b = await l.live();
  assert.equal(r.ok, true, r.error); assert.equal(r.activeBuildId, id); assert.equal(diskId(l.root), id);
  assert.deepEqual([b.id, b.runningId], [id, id]); assert.equal(b.restartNonce, JSON.parse(readFileSync(join(l.root, 'updates', 'restart-check.json'), 'utf8')).nonce);
  l.kept();
});
test('a slow restart is waited for', async (t) => {
  const l = await lab(t), id = release(l.next, 'new'); l.state.delay = 900;
  const r = await l.run({ verifyTimeoutMs: 6000 }); assert.equal(r.ok, true, r.error); assert.equal((await l.live()).id, id);
});
test('a service that never answers fails within the limit and is rolled back', async (t) => {
  const l = await lab(t); release(l.next, 'new', { broken: true });
  const from = Date.now(), r = await l.run({ verifyTimeoutMs: 1200 }), b = await l.live();
  assert.equal(r.ok, false); assert.equal(r.rolledBack, true); assert.match(r.error, /unreachable/); assert.ok(Date.now() - from < 8000);
  assert.equal(r.rollbackVerified, true); assert.deepEqual([b.id, b.runningId, diskId(l.root)], [l.oldId, l.oldId, l.oldId]); l.kept();
});
test('an old program that merely reads the new files is not accepted', async (t) => {
  const l = await lab(t); release(l.next, 'new');
  const r = await l.run({ stopProcesses: async () => {}, restartServices: async () => {}, verifyTimeoutMs: 700 });
  assert.equal(r.ok, false); assert.match(r.error, new RegExp(`started from '${l.oldId}'`));
});
test('the 24 December failure: a second updater replaces the files; the cause is named and the rollback runs the old release', async (t) => {
  const l = await lab(t); release(l.next, 'expected'); const newer = join(dirname(l.root), 'newer'), newerId = release(newer, 'newest'); let once = false;
  l.state.beforeStart = () => { if (once) return; once = true; for (const f of ['bridge/app.html', 'bridge/pwa/build.json', 'bridge/pwa/sw.js']) copyFileSync(join(newer, f), join(l.root, f)); };
  const r = await l.run(), b = await l.live();
  assert.equal(r.ok, false); assert.match(r.error, new RegExp(`${newerId}.*another program changed them`)); assert.equal(r.rollbackVerified, true);
  assert.deepEqual([b.id, b.runningId], [l.oldId, l.oldId], 'before the repair the newer program kept running over the old files');
});
test('a partly replaced installation is rolled back before anything is started', async (t) => {
  const l = await lab(t); release(l.next, 'new'); const old = sha256File(join(l.root, 'server', 'server.js')), starts = l.state.starts;
  const r = await l.run({ injectFaultAfterCopy: async (root) => put(root, 'server/server.js', '// half') });
  assert.equal(r.ok, false); assert.match(r.error, /Partial installation: 1 file/); assert.equal(sha256File(join(l.root, 'server', 'server.js')), old);
  assert.equal(l.state.starts, starts + 1, 'only the restored release was started'); assert.equal((await l.live()).runningId, l.oldId); l.kept();
});
test('a rollback whose service does not come back is reported as not verified', async (t) => {
  const l = await lab(t); release(l.next, 'new', { broken: true });
  const r = await l.run({ restartServices: async () => {}, verifyTimeoutMs: 500 });
  assert.equal(r.rolledBack, true); assert.equal(r.rollbackVerified, false); assert.equal(diskId(l.root), l.oldId); assert.match(readFileSync(r.logPath, 'utf8'), /not confirmed/);
});
test('stale, foreign and mixed answers are each refused', () => {
  const want = { expectedId: 'b111111111111', nonce: 'n1' }, good = { id: 'b111111111111', runningId: 'b111111111111', restartNonce: 'n1' };
  assert.equal(liveReleaseProblem(good, want), '');
  assert.match(liveReleaseProblem({ ...good, id: 'b000000000000' }, want), /reported 'b000000000000'/);
  assert.match(liveReleaseProblem({ ...good, id: 'b11111111111' }, want), /reported/, 'the whole ID is compared');
  assert.match(liveReleaseProblem({ ...good, runningId: null }, want), /started from/);
  assert.match(liveReleaseProblem({ ...good, restartNonce: 'other' }, want), /not started by this update/);
  assert.match(liveReleaseProblem({ ...good, consistent: false }, want), /different releases/);
  assert.match(liveReleaseProblem('<!doctype html>', want), /no Build ID/);
});
test('the Build ID is the fingerprint of the page: a relabelled or mixed package is refused', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'release-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const id = release(dir, 'one'); assert.equal(verifyReleaseTree(dir).id, id);
  const page = readFileSync(join(dir, 'bridge', 'app.html'), 'utf8');
  put(dir, 'bridge/app.html', page.replace('one', 'two')); assert.throws(() => verifyReleaseTree(dir), /content has Build ID/);
  put(dir, 'bridge/app.html', page); put(dir, 'dist/index.html', page + ' '); assert.throws(() => verifyReleaseTree(dir), /mixed/);
  assert.equal(verifyReleaseTree(repo).id, diskId(repo), 'the committed release passes the same check');
});
test('all updaters share one lock; a dead run does not block; an install note counts only for the build on disk', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'lock-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const held = acquireRunLock(root); assert.ok(held); assert.equal(acquireRunLock(root), null); releaseRunLock(root, held); assert.equal(runLockState(root).state, 'free');
  const gone = spawnSync(process.execPath, ['-e', '0']).pid; writeFileSync(runLockPath(root), JSON.stringify({ pid: gone }));
  const again = acquireRunLock(root); assert.ok(again?.stale); releaseRunLock(root, again);
  put(root, 'bridge/pwa/build.json', JSON.stringify({ id: 'b0591f6738952', git: '5abb5812f929' }));
  put(root, 'logs/auto-update-receipt.json', JSON.stringify({ sha: 'bf82fa682207ea202d6e4c4cc3e7a27cf374af75', uiBuild: 'bb48391e1436b' }));
  assert.equal(installedIdentity(root).sha, '5abb5812f929', 'after the rollback the PC must not count as up to date');
  put(root, 'logs/auto-update-receipt.json', JSON.stringify({ sha: 'a'.repeat(40), uiBuild: 'b0591f6738952' })); assert.equal(installedIdentity(root).sha, 'a'.repeat(40));
});
test('the local API keeps the build and marker it was started with', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'runtime-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const marker = join(dir, 'm.json'); writeFileSync(marker, '\uFEFF{"nonce":"abc123"}');
  const id = captureRuntimeIdentity({ build: { id: 'b111111111111' }, marker }); writeFileSync(marker, '{"nonce":"later"}');
  assert.deepEqual([id.buildId, id.restartNonce, id.pid, Object.isFrozen(id)], ['b111111111111', 'abc123', process.pid, true]);
  writeFileSync(marker, '{"nonce":"<b>"}'); assert.equal(captureRuntimeIdentity({ build: { id: null }, marker }).restartNonce, null);
});
test('Windows updater: never starts the launcher that updates by itself, takes the lock, stops before restoring, keeps the strict check', () => {
  assert.doesNotMatch(ps, /Start-Process[^\r\n]*START_ALL_LOCAL\.bat/);
  assert.match(ps, /logs\\auto-update\.lock/); assert.match(ps, /\$r\.LiveId -cne \$expectedId/);
  /* The one permitted env guard: AURUM_SKIP_AUTO_UPDATE is set only around the
     AUTO_START launch (restored in finally) so a background update cannot
     replace the candidate release while it is being verified. It skips no
     check in this updater. Every other env skip/force/hook override stays
     banned: strip the whitelisted name, then re-apply the blanket ban. */
  assert.match(ps, /\$env:AURUM_SKIP_AUTO_UPDATE = '1'/);
  assert.match(ps, /Remove-Item Env:AURUM_SKIP_AUTO_UPDATE/);
  assert.ok(ps.indexOf("$env:AURUM_SKIP_AUTO_UPDATE = '1'") < ps.indexOf('Start-Process -FilePath $autoStartBat'), 'skip guard is set before the launcher starts');
  assert.doesNotMatch(ps.replace(/AURUM_SKIP_AUTO_UPDATE/g, 'AURUM_SCOPED_UPDATE_GUARD'), /\$env:AURUM\w*(?:SKIP|FORCE|HOOK)/i);
  const roll = ps.slice(ps.indexOf('[ROLLBACK] Automatically restoring'));
  assert.ok(roll.indexOf('Stop-AurumProcesses') < roll.indexOf('Restore-AurumBackup')); assert.ok(roll.indexOf('Wait-LiveRelease') < roll.indexOf('[ROLLBACK COMPLETE]'));
  for (const [, id] of ps.matchAll(/'(b[0-9a-f]{12})'/g)) assert.fail(`hard-coded Build ID ${id}`);
  const auto = readFileSync(join(repo, 'bridge', 'AUTO_START.bat'), 'utf8');
  assert.match(auto, /if "%AURUM_SKIP_AUTO_UPDATE%"=="1" goto updates_done/, 'launcher honors the scoped skip guard exactly');
  for (const line of auto.split('\r\n').filter((l) => l.includes('Stop-Process'))) assert.match(line, /CommandLine -match 'mt5_bridge\\\.py'\)\{Stop-Process/);
  assert.ok(existsSync(join(repo, 'tests', 'windows', 'updater.e2e.ps1')));
});
