/*
 * Recovery of the automatic local updater from a poor connection.
 *
 * A release is tens of megabytes. When the connection dropped part-way, the
 * download neither finished nor failed: the updater process ended without a
 * message, its run lock stayed behind, and for the next three hours every app
 * start waited for that lock and then opened the old version. These tests use
 * real sockets on this machine and real (ended) process ids.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import express from 'express';
import { downloadFile, DOWNLOAD_ATTEMPTS } from '../../scripts/local-updater.mjs';
import { automaticUpdate, stageRelease, verifiedInstall } from '../../scripts/auto-local-update.mjs';
import { readHistory, readState, runLockPath, runLockState } from '../../server/lib/updatestore.js';
import { mountUpdatesApi } from '../../server/lib/updatesapi.js';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OLD = 'a'.repeat(40), NEW = 'b'.repeat(40);
const BODY = Buffer.alloc(300_000, 7);

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'shelrick-drop-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function install(t) {
  const root = folder(t);
  const w = (rel, text) => { const p = join(root, ...rel.split('/')); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); };
  w('package.json', '{"name":"aurum-workspace","version":"1.0.0"}'); w('START_ALL_LOCAL.bat', '@echo off\r\n');
  w('bridge/mt5_bridge.py', '# bridge\n'); w('bridge/app.html', '<html>old</html>');
  w('bridge/pwa/build.json', JSON.stringify({ id: 'build-old', version: '1.0.0', git: OLD.slice(0, 12), builtAt: '2026-11-20T00:00:00Z' }));
  w('server/server.js', '// server\n'); w('scripts/auto-local-update.mjs', '// updater\n');
  w('logs/auto-update-receipt.json', JSON.stringify({ sha: OLD }));
  return root;
}
/** Local server; `reply(request number, res)` decides what each attempt gets. */
async function serve(t, reply) {
  const seen = { hits: 0 };
  const server = http.createServer((_q, res) => reply(++seen.hits, res));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { seen, url: `http://127.0.0.1:${server.address().port}/release.zip` };
}
const whole = (res) => { res.writeHead(200, { 'content-length': BODY.length }); res.end(BODY); };
const dropped = (res) => { res.writeHead(200, { 'content-length': BODY.length }); res.write(BODY.subarray(0, 100_000)); setTimeout(() => res.socket.destroy(), 20); };
const droppedChunked = (res) => { res.writeHead(200); res.write(BODY.subarray(0, 100_000)); setTimeout(() => res.socket.destroy(), 20); };
const stalled = (res) => { res.writeHead(200, { 'content-length': BODY.length }); res.write(BODY.subarray(0, 1000)); };
const quick = (messages = []) => ({ retryDelayMs: 1, onRetry: (m) => messages.push(m) });

const get = async (path) => {
  if (path === 'commits/main') return { sha: NEW };
  if (path.startsWith('compare/')) return { status: 'ahead', ahead_by: 1 };
  if (path.startsWith('actions/')) return { workflow_runs: [{ head_sha: NEW, conclusion: 'success', event: 'push', head_branch: 'main' }] };
  throw new Error('unexpected ' + path);
};
/** A process id that existed and has ended. */
const endedPid = () => spawnSync(process.execPath, ['-e', '']).pid;
const writeLock = (root, value) => writeFileSync(runLockPath(root), typeof value === 'string' ? value : JSON.stringify(value));

test('a download that drops part-way starts again and ends with the complete file', { timeout: 20_000 }, async (t) => {
  for (const drop of [dropped, droppedChunked]) {
    const dest = join(folder(t), 'r.zip'), messages = [];
    const { seen, url } = await serve(t, (n, res) => (n === 1 ? drop(res) : whole(res)));
    await downloadFile(url, dest, quick(messages));
    assert.equal(seen.hits, 2);
    assert.ok(readFileSync(dest).equals(BODY));
    assert.equal(messages.length, 1); assert.match(messages[0], /interrupted after 0\.1 MB; trying again \(2 of 3\)/);
  }
});

test('a download that keeps failing is reported after the last attempt and leaves no partial file', { timeout: 20_000 }, async (t) => {
  const dest = join(folder(t), 'r.zip');
  const drop = await serve(t, (_n, res) => dropped(res));
  await assert.rejects(downloadFile(drop.url, dest, quick()), /Download interrupted/);
  assert.equal(drop.seen.hits, DOWNLOAD_ATTEMPTS);
  const stall = await serve(t, (_n, res) => stalled(res));
  await assert.rejects(downloadFile(stall.url, dest, { ...quick(), timeoutMs: 100, attempts: 2 }), /Download stalled/);
  assert.equal(stall.seen.hits, 2);
  const silent = await serve(t, () => {});
  await assert.rejects(downloadFile(silent.url, dest, { ...quick(), timeoutMs: 100, attempts: 1 }), /Download stalled after 0\.0 MB/);
  const busy = await serve(t, (n, res) => { if (n === 1) { res.writeHead(503); res.end(); } else whole(res); });
  await downloadFile(busy.url, join(folder(t), 'ok.zip'), quick());
  assert.equal(busy.seen.hits, 2);
  const missing = await serve(t, (_n, res) => { res.writeHead(404); res.end(); });
  await assert.rejects(downloadFile(missing.url, dest, quick()), /HTTP 404/);
  assert.equal(missing.seen.hits, 1, 'a missing release is not asked for again');
  assert.equal(existsSync(dest), false);
});

test('an interrupted update changes nothing, is recorded, releases the lock and is tried again at the next start', { timeout: 20_000 }, async (t) => {
  const root = install(t);
  const { url } = await serve(t, (_n, res) => dropped(res));
  const page = readFileSync(join(root, 'bridge', 'app.html'), 'utf8');
  let attempts = 0;
  const update = (o) => { attempts++; return verifiedInstall({ ...o, stage: (s) => stageRelease({ ...s, download: (_u, dest) => downloadFile(url, dest, quick()) }) }); };
  const r = await automaticUpdate({ targetRoot: root, get, busy: () => false, mode: 'launch', update });
  assert.equal(r.status, 'DOWNLOAD_FAILED'); assert.match(r.error, /Download interrupted/);
  assert.equal(runLockState(root).state, 'free');
  assert.equal(readFileSync(join(root, 'bridge', 'app.html'), 'utf8'), page);
  assert.equal(JSON.parse(readFileSync(join(root, 'logs', 'auto-update-receipt.json'), 'utf8')).sha, OLD);
  assert.equal(readState(root).lastCheck.status, 'DOWNLOAD_FAILED');
  assert.equal(readState(root).lastInstall, undefined, 'not recorded as a failed release');
  const entry = readHistory(root).entries.find((e) => e.event === 'DOWNLOAD_FAILED');
  assert.match(entry.detail, /Download interrupted/);
  await automaticUpdate({ targetRoot: root, get, busy: () => false, mode: 'launch', update });
  assert.equal(attempts, 2);
});

test('losing GitHub while reading the file listing is not kept as a rejected package', async (t) => {
  const root = install(t);
  const offline = async () => { throw new Error('fetch failed'); };
  await assert.rejects(stageRelease({ root, sha: NEW, get: offline, download: async (_u, dest) => writeFileSync(dest, 'zip') }), /fetch failed/);
  assert.equal(existsSync(join(root, 'updates', 'staged', NEW, 'verification.json')), false);
});

test('run lock: an ended process releases it, a running or unreadable one does not', (t) => {
  const root = install(t);
  assert.equal(runLockState(root).state, 'free');
  writeLock(root, { pid: endedPid() });
  assert.equal(runLockState(root).state, 'abandoned');
  writeLock(root, { pid: process.pid });
  assert.equal(runLockState(root).state, 'held');
  for (const text of ['', '{}', '{"pid":"1"}', '{"pid":-1}', '{"pid":0}']) { writeLock(root, text); assert.equal(runLockState(root).state, 'held', text); }
});

test('the next run replaces an abandoned lock at once and records it; a live run keeps its lock', async (t) => {
  const root = install(t);
  const offline = async () => { throw new Error('offline'); };
  writeLock(root, { pid: endedPid() });
  assert.equal((await automaticUpdate({ targetRoot: root, get: offline, busy: () => true, mode: 'now' })).status, 'CHECK_FAILED');
  assert.match(readHistory(root).entries.find((e) => e.event === 'STALE_LOCK_CLEARED').detail, /its process is no longer running/);
  assert.deepEqual(readdirSync(join(root, 'logs')).filter((f) => f.startsWith('auto-update.lock')), []);
  writeLock(root, { pid: process.pid });
  assert.equal((await automaticUpdate({ targetRoot: root, get: offline, busy: () => true, mode: 'now' })).status, 'ALREADY_RUNNING_OR_STALE_LOCK');
  assert.equal(JSON.parse(readFileSync(runLockPath(root), 'utf8')).pid, process.pid);
});

test('Settings "Check now" works again after an interrupted run and is still refused during a live one', async (t) => {
  const root = install(t); let started = 0;
  const app = express(); app.use(express.json());
  mountUpdatesApi(app, { root, env: {}, spawnCheck: () => { started++; } });
  const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/api/system/updates`;
  writeLock(root, { pid: process.pid });
  assert.equal((await (await fetch(url)).json()).running, true);
  assert.equal((await fetch(url + '/check', { method: 'POST' })).status, 409);
  writeLock(root, { pid: endedPid() });
  assert.equal((await (await fetch(url)).json()).running, false);
  assert.equal((await fetch(url + '/check', { method: 'POST' })).status, 202);
  assert.equal(started, 1);
});

test('app start with an abandoned lock checks for updates straight away instead of waiting for it', { timeout: 40_000 }, (t) => {
  const root = install(t);
  writeLock(root, { pid: endedPid() });
  const guard = pathToFileURL(join(REPO, 'scripts', 'test-network-guard.mjs')).href;
  const r = spawnSync(process.execPath, ['--import', guard, join(REPO, 'scripts', 'auto-local-update.mjs'), '--target', root, '--mode', 'launch'], { encoding: 'utf8', timeout: 30_000 });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /waiting for it to finish/);
  assert.match(r.stdout, /Could not reach GitHub; nothing changed/);
  assert.equal(runLockState(root).state, 'free');
});
