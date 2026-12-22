/*
 * Settings › Backup & Recovery → Google Drive (owner request: "Backup & Recovery always download or save at
 * Google Drive"; method chosen: Google Drive for Desktop on the PC, a download when Drive cannot be reached).
 *
 * Covers server/lib/drivebackup.js (finding the Drive for Desktop folder, the folder choice, verified writes,
 * refusals, pruning, hosted server), its routes behind the PC server's local security, the page's client
 * src/drivebackup.js (Drive first, download otherwise, never both and never neither), and that a backup
 * file imports in the Control Centre.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import {
  DRIVE_SUBFOLDER, DriveBackupError, createDriveBackup, findDriveRoots, looksLikeDrive, mountDriveBackupApi
} from '../../server/lib/drivebackup.js';
import { BACKUP_FILE_RE, backupFileName } from '../../server/lib/drivebackupname.js';
import { createDriveBackupClient } from '../../src/drivebackup.js';

const AT = Date.parse('2026-12-23T08:45:12Z');
const backup = (extra = {}) => ({ kind: 'shelricktech-control-centre-export', schema: 1, exportedAt: new Date(AT).toISOString(), note: 'Settings only.', control: { general: { timeZone: 'Africa/Nairobi' } }, paper: null, intel: { a: 1 }, ...extra });
const tmp = () => mkdtempSync(join(tmpdir(), 'drive-backup-'));
const code = (fn) => { try { fn(); } catch (e) { assert.ok(e instanceof DriveBackupError, String(e)); return [e.code, e.status]; } return assert.fail('expected a refusal'); };

/* ---------------------------------------------------------------- names */

test('file names: UTC time first so they sort, then the restore point id or SAVED', () => {
  assert.equal(backupFileName('RP-MJ1K2L3', AT), 'shelricktech-settings-20261223-084512Z-RP-MJ1K2L3.json');
  assert.equal(backupFileName('SAVED', AT), 'shelricktech-settings-20261223-084512Z-SAVED.json');
  assert.ok(BACKUP_FILE_RE.test(backupFileName('SAVED', AT)));
  for (const bad of ['', 'rp-1234', 'RP-12', '../x', 'RP-1234/..']) assert.throws(() => backupFileName(bad, AT));
  assert.throws(() => backupFileName('SAVED', NaN));
});

/* ---------------------------------------------------------------- finding Google Drive for Desktop */

const fakeFs = (dirs, lists = {}) => ({ isDir: (p) => dirs.includes(p), list: (p) => lists[p] || [] });

test('Windows: G:\\My Drive (streaming), another letter, or the mirrored profile folder', () => {
  assert.deepEqual(findDriveRoots({ platform: 'win32', home: 'C:\\Users\\fred', fsx: fakeFs(['G:\\My Drive']) }), ['G:\\My Drive']);
  assert.deepEqual(findDriveRoots({ platform: 'win32', home: 'C:\\Users\\fred', fsx: fakeFs(['H:\\My Drive']) }), ['H:\\My Drive']);
  assert.deepEqual(findDriveRoots({ platform: 'win32', home: 'C:\\Users\\fred', fsx: fakeFs(['C:\\Users\\fred\\My Drive']) }), ['C:\\Users\\fred\\My Drive']);
  assert.deepEqual(findDriveRoots({ platform: 'win32', home: 'C:\\Users\\fred', fsx: fakeFs(['C:\\Users\\fred\\Google Drive']) }), ['C:\\Users\\fred\\Google Drive'], 'the old Backup and Sync folder');
  assert.deepEqual(findDriveRoots({ platform: 'win32', home: 'C:\\Users\\fred', fsx: fakeFs([]) }), []);
  const svc = createDriveBackup({ platform: 'win32', home: 'C:\\Users\\fred', env: {}, fsx: fakeFs(['G:\\My Drive']) });
  assert.deepEqual(svc.target(), { folder: 'G:\\My Drive\\' + DRIVE_SUBFOLDER, source: 'auto', driveRoot: 'G:\\My Drive' });
});

test('macOS: ~/Library/CloudStorage/GoogleDrive-<account>/My Drive; Linux: only a chosen folder', () => {
  const cloud = '/Users/fred/Library/CloudStorage';
  const fsx = fakeFs([`${cloud}/GoogleDrive-fred@example.com/My Drive`], { [cloud]: ['Dropbox', 'GoogleDrive-fred@example.com'] });
  assert.deepEqual(findDriveRoots({ platform: 'darwin', home: '/Users/fred', fsx }), [`${cloud}/GoogleDrive-fred@example.com/My Drive`]);
  assert.deepEqual(findDriveRoots({ platform: 'linux', home: '/home/fred', fsx: fakeFs(['/home/fred/Google Drive']) }), []);
  assert.equal(looksLikeDrive('G:\\My Drive\\SHELRICKTECK-Backups'), true);
  assert.equal(looksLikeDrive(`${cloud}/GoogleDrive-x/My Drive/b`), true);
  assert.equal(looksLikeDrive('D:\\Backups'), false);
});

/* ---------------------------------------------------------------- writing */

test('no Drive folder: the status says so and a write is refused (the page then downloads the file)', () => {
  const home = tmp(), data = tmp();
  try {
    const svc = createDriveBackup({ dataDir: data, env: {}, platform: 'linux', home });
    const st = svc.status();
    assert.equal(st.available, true);
    assert.equal(st.ready, false);
    assert.equal(st.folder, null);
    assert.match(st.reason, /No Google Drive folder was found/);
    assert.deepEqual(code(() => svc.write({ tag: 'SAVED', at: AT, backup: backup() })), ['DRIVE_FOLDER_NOT_FOUND', 409]);
  } finally { rmSync(home, { recursive: true, force: true }); rmSync(data, { recursive: true, force: true }); }
});

test('a backup is written into the Drive folder, read back, and kept in the export format', () => {
  const root = tmp(), data = tmp();
  try {
    mkdirSync(join(root, 'My Drive'));
    const folder = join(root, 'My Drive', DRIVE_SUBFOLDER);
    const svc = createDriveBackup({ dataDir: data, env: { BACKUP_DRIVE_DIR: folder }, platform: 'linux', home: root, now: () => AT + 1000 });
    assert.equal(svc.status().ready, true, 'the folder is created inside one that exists');
    const r = svc.write({ tag: 'RP-MJ1K2L3', at: AT, backup: backup({ restorePoint: { id: 'RP-MJ1K2L3' } }) });
    assert.equal(r.ok, true);
    assert.equal(r.file, 'shelricktech-settings-20261223-084512Z-RP-MJ1K2L3.json');
    assert.equal(r.folder, folder);
    assert.equal(r.source, 'env');
    assert.equal(r.existing, false);
    assert.equal(r.looksLikeDrive, true);
    const text = readFileSync(join(folder, r.file), 'utf8');
    assert.equal(text, JSON.stringify(backup({ restorePoint: { id: 'RP-MJ1K2L3' } }), null, 2), 'the export format, two-space JSON');
    assert.equal(r.bytes, Buffer.byteLength(text));
    assert.deepEqual(readdirSync(folder), [r.file], 'no temporary file is left behind');
    const st = svc.status();
    assert.equal(st.files, 1);
    assert.equal(st.latest.name, r.file);
    assert.equal(st.lastWrite.ok, true);
    /* The same restore point again (a retry): the same bytes are not written twice. */
    assert.equal(svc.write({ tag: 'RP-MJ1K2L3', at: AT, backup: backup({ restorePoint: { id: 'RP-MJ1K2L3' } }) }).existing, true);
    assert.deepEqual(code(() => svc.write({ tag: 'RP-MJ1K2L3', at: AT, backup: backup({ note: 'other' }) })), ['BACKUP_EXISTS', 409]);
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(data, { recursive: true, force: true }); }
});

test('refused: credentials, foreign files, oversize, bad ids and times, and a folder on a missing drive', () => {
  const root = tmp(), data = tmp();
  try {
    const folder = join(root, DRIVE_SUBFOLDER);
    const svc = createDriveBackup({ dataDir: data, env: { BACKUP_DRIVE_DIR: folder }, platform: 'linux', home: root, now: () => AT });
    assert.deepEqual(code(() => svc.write({ tag: 'SAVED', at: AT, backup: backup({ intel: { apiKey: 'sk-x' } }) })), ['CREDENTIAL_FIELDS', 422]);
    assert.deepEqual(code(() => svc.write({ tag: 'SAVED', at: AT, backup: backup({ control: { token: 'x' } }) })), ['CREDENTIAL_FIELDS', 422]);
    assert.deepEqual(code(() => svc.write({ tag: 'SAVED', at: AT, backup: { kind: 'something-else' } })), ['NOT_A_BACKUP', 400]);
    assert.deepEqual(code(() => svc.write({ tag: 'SAVED', at: AT, backup: [backup()] })), ['NOT_A_BACKUP', 400]);
    assert.deepEqual(code(() => svc.write({ tag: 'SAVED', at: AT, backup: backup({ pad: 'x'.repeat(400_001) }) })), ['BACKUP_TOO_LARGE', 413]);
    assert.deepEqual(code(() => svc.write({ tag: '../../evil', at: AT, backup: backup() })), ['INVALID_BACKUP', 400]);
    assert.deepEqual(code(() => svc.write({ tag: 'SAVED', at: 'soon', backup: backup() })), ['INVALID_BACKUP', 400]);
    assert.deepEqual(code(() => svc.write({ tag: 'SAVED', at: AT + 3 * 86_400_000, backup: backup() })), ['INVALID_BACKUP', 400]);
    assert.equal(existsSync(folder), false, 'nothing was written');
    const missing = createDriveBackup({ dataDir: data, env: { BACKUP_DRIVE_DIR: join(root, 'no-such-drive', DRIVE_SUBFOLDER) }, platform: 'linux', home: root });
    assert.equal(missing.status().ready, false);
    assert.match(missing.status().reason, /cannot be reached/);
    assert.deepEqual(code(() => missing.write({ tag: 'SAVED', at: Date.now(), backup: backup() })), ['DRIVE_FOLDER_NOT_FOUND', 409]);
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(data, { recursive: true, force: true }); }
});

test('the folder chosen in Settings wins over BACKUP_DRIVE_DIR and is kept in server/data; clearing it goes back', () => {
  const root = tmp(), data = tmp();
  try {
    mkdirSync(join(root, 'Chosen'));
    const svc = createDriveBackup({ dataDir: data, env: { BACKUP_DRIVE_DIR: join(root, 'FromEnv') }, platform: 'linux', home: root });
    assert.equal(svc.status().source, 'env');
    assert.deepEqual(code(() => svc.setFolder('relative/folder')), ['INVALID_FOLDER', 400]);
    assert.deepEqual(code(() => svc.setFolder(join(root, 'missing', 'x'))), ['FOLDER_PARENT_MISSING', 400]);
    writeFileSync(join(root, 'afile'), 'x');
    assert.deepEqual(code(() => svc.setFolder(join(root, 'afile'))), ['NOT_A_FOLDER', 400]);
    const st = svc.setFolder(`"${join(root, 'Chosen', DRIVE_SUBFOLDER)}"`);
    assert.equal(st.source, 'setting');
    assert.equal(st.folder, join(root, 'Chosen', DRIVE_SUBFOLDER), 'quotes from a copied Windows path are removed');
    assert.equal(JSON.parse(readFileSync(join(data, 'backup_drive.json'), 'utf8')).folder, st.folder);
    /* A restart reads the choice back. */
    assert.equal(createDriveBackup({ dataDir: data, env: {}, platform: 'linux', home: root }).status().source, 'setting');
    assert.equal(svc.setFolder(null).source, 'env');
    assert.equal(existsSync(join(data, 'backup_drive.json')), false);
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(data, { recursive: true, force: true }); }
});

test('only the newest backups are kept, and only files this app named are ever removed', () => {
  const root = tmp(), data = tmp();
  try {
    const folder = join(root, DRIVE_SUBFOLDER);
    mkdirSync(folder);
    writeFileSync(join(folder, 'my notes.txt'), 'keep me');
    writeFileSync(join(folder, 'shelricktech-settings-old.json'), 'not ours by name');
    const svc = createDriveBackup({ dataDir: data, env: { BACKUP_DRIVE_DIR: folder, BACKUP_DRIVE_KEEP: '10' }, platform: 'linux', home: root, now: () => AT + 60_000 });
    assert.equal(svc.keep, 10);
    const names = [];
    for (let i = 0; i < 12; i++) names.push(svc.write({ tag: 'SAVED', at: AT - (11 - i) * 1000, backup: backup({ n: i }) }).file);
    const left = readdirSync(folder).filter((n) => BACKUP_FILE_RE.test(n)).sort();
    assert.deepEqual(left, names.slice(2), 'the two oldest went');
    assert.ok(existsSync(join(folder, 'my notes.txt')));
    assert.ok(existsSync(join(folder, 'shelricktech-settings-old.json')));
    assert.equal(createDriveBackup({ env: { BACKUP_DRIVE_KEEP: '3' } }).keep, 200, 'a keep below 10 is ignored');
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(data, { recursive: true, force: true }); }
});

test('the hosted server never writes: Drive backups belong to the PC app', () => {
  const svc = createDriveBackup({ env: { RENDER: 'true', BACKUP_DRIVE_DIR: '/tmp/x' } });
  const st = svc.status();
  assert.equal(st.available, false);
  assert.equal(st.hosted, true);
  assert.match(st.reason, /hosted server/);
  assert.deepEqual(code(() => svc.write({ tag: 'SAVED', at: Date.now(), backup: backup() })), ['NOT_AVAILABLE_HOSTED', 409]);
  assert.deepEqual(code(() => svc.setFolder('/tmp/x')), ['NOT_AVAILABLE_HOSTED', 409]);
});

/* ---------------------------------------------------------------- routes */

async function serve(svc) {
  const app = express();
  app.use(express.json({ limit: '512kb' }));
  mountDriveBackupApi(app, svc);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, body) => {
    const r = await fetch(base + path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, data: await r.json() };
  };
  return { call, close: () => new Promise((r) => server.close(r)) };
}

test('routes: status, write, folder choice; refusals answer with a code and a sentence', async () => {
  const root = tmp(), data = tmp();
  const folder = join(root, DRIVE_SUBFOLDER);
  const srv = await serve(createDriveBackup({ dataDir: data, env: { BACKUP_DRIVE_DIR: folder }, platform: 'linux', home: root }));
  try {
    const st = await srv.call('/api/backup/drive');
    assert.equal(st.status, 200);
    assert.equal(st.data.schema, 'shelricktech-drive-backup-v1');
    assert.equal(st.data.folder, folder);
    const at = Date.now();
    const ok = await srv.call('/api/backup/drive', { tag: 'RP-ABCD12', at, backup: backup() });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.file, backupFileName('RP-ABCD12', at));
    assert.ok(existsSync(join(folder, ok.data.file)));
    const bad = await srv.call('/api/backup/drive', { tag: 'SAVED', at, backup: backup({ secret: 'x' }) });
    assert.equal(bad.status, 422);
    assert.equal(bad.data.error, 'CREDENTIAL_FIELDS');
    assert.match(bad.data.detail, /never backed up/);
    assert.equal((await srv.call('/api/backup/drive/folder', { nope: 1 })).status, 400);
    const chosen = await srv.call('/api/backup/drive/folder', { folder: join(root, 'Other') });
    assert.equal(chosen.status, 200);
    assert.equal(chosen.data.status.source, 'setting');
    assert.equal((await srv.call('/api/backup/drive/folder', { folder: null })).data.status.source, 'env');
  } finally { await srv.close(); rmSync(root, { recursive: true, force: true }); rmSync(data, { recursive: true, force: true }); }
});

test('the PC server mounts the routes behind its local security', async () => {
  const { createApp, configFromEnv, authenticatedFetch } = await import('../../server/tests/helpers/authenticated-api.mjs');
  const { createStore } = await import('../../server/lib/store.js');
  const root = tmp(), data = tmp();
  const folder = join(root, DRIVE_SUBFOLDER);
  const app = createApp({ store: createStore(join(data, 'store.json')), config: configFromEnv({}), driveBackup: createDriveBackup({ dataDir: data, env: { BACKUP_DRIVE_DIR: folder }, platform: 'linux', home: root }) });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const anonymous = await fetch(base + '/api/backup/drive', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tag: 'SAVED', at: Date.now(), backup: backup() }) });
    assert.ok([401, 403].includes(anonymous.status), `an unauthenticated write is refused (HTTP ${anonymous.status})`);
    assert.equal(existsSync(folder), false);
    const r = await authenticatedFetch(base + '/api/backup/drive', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tag: 'SAVED', at: Date.now(), backup: backup() }) });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).ok, true);
    assert.equal(readdirSync(folder).length, 1);
  } finally { await new Promise((r) => server.close(r)); rmSync(root, { recursive: true, force: true }); rmSync(data, { recursive: true, force: true }); }
});

/* ---------------------------------------------------------------- the page's client */

function fakeApi(answer) {
  const calls = [];
  const api = async (path, opts = {}) => {
    calls.push({ path, method: opts.method || 'GET', body: opts.body });
    const a = typeof answer === 'function' ? answer(path, opts) : answer;
    if (a instanceof Error) throw a;
    return { ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => a.data };
  };
  return { api, calls };
}

test('client: PC app → Google Drive; nothing is downloaded when Drive took it', async () => {
  const { api, calls } = fakeApi({ status: 200, data: { ok: true, file: 'f.json', folder: 'G:\\My Drive\\SHELRICKTECK-Backups', looksLikeDrive: true } });
  const downloads = [];
  const c = createDriveBackupClient({ api, hosted: () => false, download: (...a) => downloads.push(a) });
  const text = JSON.stringify(backup(), null, 2);
  const r = await c.save({ tag: 'RP-ABCD12', at: AT, text });
  assert.deepEqual(r, { ok: true, where: 'drive', file: 'f.json', folder: 'G:\\My Drive\\SHELRICKTECK-Backups', detail: 'Saved to G:\\My Drive\\SHELRICKTECK-Backups' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/api/backup/drive');
  assert.equal(calls[0].method, 'POST');
  assert.deepEqual(calls[0].body, { tag: 'RP-ABCD12', at: AT, backup: backup() });
  assert.deepEqual(downloads, []);
});

test('client: Drive folder missing, PC server down, or the website → the same file is downloaded', async () => {
  const text = JSON.stringify(backup(), null, 2);
  const name = backupFileName('SAVED', AT);
  for (const [label, answer, hosted, why] of [
    ['folder missing', { status: 409, data: { ok: false, error: 'DRIVE_FOLDER_NOT_FOUND', detail: 'No Google Drive folder was found on this computer.' } }, false, /No Google Drive folder was found/],
    ['server down', new Error('Failed to fetch'), false, /could not be reached \(Failed to fetch\)/],
    ['website', { status: 200, data: { ok: true } }, true, /This is the website/]
  ]) {
    const { api, calls } = fakeApi(answer);
    const downloads = [];
    const c = createDriveBackupClient({ api, hosted: () => hosted, download: (...a) => downloads.push(a) });
    const r = await c.save({ tag: 'SAVED', at: AT, text });
    assert.equal(r.ok, true, label);
    assert.equal(r.where, 'download', label);
    assert.equal(r.file, name, label);
    assert.match(r.detail, why, label);
    assert.deepEqual(downloads, [[name, text, 'application/json']], label);
    if (hosted) assert.equal(calls.length, 0, 'the website never asks the hosted server');
  }
  const broken = createDriveBackupClient({ api: fakeApi(new Error('x')).api, hosted: () => false, download: () => { throw new Error('blocked'); } });
  const r = await broken.save({ tag: 'SAVED', at: AT, text });
  assert.equal(r.ok, false);
  assert.equal(r.where, 'none');
  assert.match(r.detail, /download failed \(blocked\)/);
});

test('client: status and folder choice go to the PC only', async () => {
  const { api, calls } = fakeApi((path) => path === '/api/backup/drive' ? { status: 200, data: { schema: 'shelricktech-drive-backup-v1', ready: true } } : { status: 400, data: { ok: false, error: 'FOLDER_PARENT_MISSING', detail: 'The folder X does not exist on this computer.' } });
  const c = createDriveBackupClient({ api, hosted: () => false, download: () => {} });
  assert.equal((await c.status()).ready, true);
  assert.deepEqual(await c.setFolder('X:\\nope'), { ok: false, error: 'The folder X does not exist on this computer.', status: null });
  assert.deepEqual(calls.map((x) => [x.method, x.path]), [['GET', '/api/backup/drive'], ['POST', '/api/backup/drive/folder']]);
  const web = createDriveBackupClient({ api: () => assert.fail('no request from the website'), hosted: () => true, download: () => {} });
  assert.equal(await web.status(), null);
  assert.equal((await web.setFolder('x')).ok, false);
});

test('static: main.js hands the Control Centre runtime the Drive client; the server folder stays self-contained', () => {
  const root = new URL('../../', import.meta.url);
  const main = readFileSync(new URL('src/main.js', root), 'utf8');
  assert.match(main, /import \{ createDriveBackupClient \} from '\.\/drivebackup\.js';/);
  assert.match(main, /offsite:createDriveBackupClient\(\{api, hosted:\(\)=>!isLoopbackPage\(\), download:ccDownload\}\)/);
  const server = readFileSync(new URL('server/lib/drivebackup.js', root), 'utf8');
  assert.ok(!/from '\.\.\/\.\.\/src\//.test(server), 'nothing under server/ needs a file from src/');
  assert.ok(!/googleapis|oauth|client_secret|refresh_token/i.test(server), 'no Google API or credential: Drive for Desktop uploads the files');
  const app = readFileSync(new URL('server/app.js', root), 'utf8');
  assert.match(app, /mountDriveBackupApi\(app, driveBackup \|\| createDriveBackup\(\{ dataDir: DRIVE_DATA_DIR \}\)\);/);
});
