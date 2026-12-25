/*
 * Verified automatic local updates: detection, package verification, verified
 * backup, installation, health checks, rollback, data and auth preservation,
 * history/audit, settings and the System updates API.
 * Health checks are injected in most tests (one test boots the real API in a
 * sandbox); file copy, backup, restore and verification are the real code.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { runLocalUpdate } from '../../scripts/local-updater.mjs';
import { automaticUpdate, verifiedInstall, stageRelease, verifyRestored, releaseDecision, STALE_LOCK_MS } from '../../scripts/auto-local-update.mjs';
import { gitBlobId, compareVersions, verifyAgainstGitTree, policyScan, compatibilityProblems, sha256Manifest, checkSha256Manifest, packagedFiles, DESTRUCTIVE_RULES, TOOLING_RULES } from '../../scripts/lib/update-verify.mjs';
import { snapshotRuntimeData, findPython, checkpointSqlite } from '../../scripts/lib/update-backup.mjs';
import { sandboxHealth, frontendMarkers } from '../../scripts/lib/update-health.mjs';
import { redact, readSettings, writeSettings, readState, appendHistory, readHistory, checkDue, sanitizeSettings, installedIdentity, DEFAULT_SETTINGS } from '../../server/lib/updatestore.js';
import { mountUpdatesApi, updatesAvailability } from '../../server/lib/updatesapi.js';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OLD = 'a'.repeat(40), NEW = 'b'.repeat(40);
const PY = findPython(REPO);
const h = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');

function tree(dir, { id, version = '1.0.0', builtAt = '2026-11-20T00:00:00Z', payload = 'v1', extra = {} }) {
  const w = (rel, text) => { const p = join(dir, ...rel.split('/')); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); };
  const html = `<!DOCTYPE html><html><head><meta name="aurum-build" content="${id}"></head><body>${payload}<div id="chartDeskRoot"></div></body></html>`;
  const manifest = JSON.stringify({ id, version, git: 'abcdef123456', builtAt });
  const sw = `const VERSION = 'aurum-local-${id}';\n`;
  w('package.json', JSON.stringify({ name: 'aurum-workspace', version, scripts: { start: 'node server/server.js' } }));
  w('START_ALL_LOCAL.bat', '@echo off\r\necho start\r\n');
  w('bridge/mt5_bridge.py', `# bridge ${payload}\napi_proxy_authorized = True\ndef _origin_allowed(): pass\n`);
  w('bridge/app.html', html); w('bridge/pwa/build.json', manifest); w('bridge/pwa/sw.js', sw);
  w('dist/index.html', html); w('dist/build.json', manifest); w('dist/sw.js', sw);
  w('server/server.js', `// server ${payload}\n`);
  w('server/lib/strength.js', `// strength ${payload}\n`);
  w('server/lib/localsecurity.js', `// ${payload}\nimport { timingSafeEqual } from 'node:crypto';\nexport function requestAuthorized(){}\n// local_auth_required untrusted_origin local_session_forbidden\n`);
  w('server/lib/release_policy.json', JSON.stringify({ mode: 'ANALYSIS_ONLY', executionAvailable: false, automaticEntries: false, automaticClosures: false, realExecution: false }));
  for (const [rel, text] of Object.entries(extra)) w(rel, text);
}
function install(t, opts = { id: 'build-old' }) {
  const root = mkdtempSync(join(tmpdir(), 'shelrick-upd-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  tree(root, opts);
  mkdirSync(join(root, 'server', 'data'), { recursive: true });
  writeFileSync(join(root, 'server', 'data', 'store.json'), JSON.stringify({ prefs: { theme: 'dark' }, watchlist: ['XAUUSD'] }));
  writeFileSync(join(root, 'server', 'data', 'history.json'), JSON.stringify([{ paper: true, id: 1 }]));
  writeFileSync(join(root, 'bridge', 'bridge_token.txt'), 'local-bridge-credential-123\n');
  writeFileSync(join(root, '.env'), 'ANTHROPIC_API_KEY=sk-test-should-never-appear-0000\n');
  writeFileSync(join(root, 'bridge', 'sniper_execution_journal.jsonl'), '{"paper":true}\n');
  writeFileSync(join(root, 'bridge', 'emergency_stop.json'), '{"stopped":true}\n');
  mkdirSync(join(root, 'logs'), { recursive: true });
  writeFileSync(join(root, 'logs', 'auto-update-receipt.json'), JSON.stringify({ sha: OLD }));
  return root;
}
const PRIVATE = ['server/data/store.json', 'server/data/history.json', 'bridge/bridge_token.txt', '.env', 'bridge/sniper_execution_journal.jsonl', 'bridge/emergency_stop.json'];
const privateHashes = (root) => Object.fromEntries(PRIVATE.map((f) => [f, h(join(root, ...f.split('/')))]));
function candidate(t, opts) {
  const dir = mkdtempSync(join(tmpdir(), 'shelrick-cand-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  tree(dir, opts);
  return dir;
}
const listingOf = (dir) => ({ truncated: false, tree: packagedFiles(dir).map((f) => ({ path: f.srcRel, mode: '100644', type: 'blob', sha: gitBlobId(readFileSync(f.src)) })) });
/** Stage hook: the real verification functions applied to a local candidate tree. */
const stageFrom = (dir, listing = listingOf(dir)) => async ({ root, sha }) => {
  const problems = verifyAgainstGitTree(dir, listing), findings = policyScan(root, dir), compatibility = compatibilityProblems(root, dir);
  const b = JSON.parse(readFileSync(join(dir, 'bridge/pwa/build.json'), 'utf8'));
  const files = sha256Manifest(dir);
  return { treeDir: dir, verification: { schema: 'x', sha, archiveSha256: 'f'.repeat(64), verifiedAt: new Date().toISOString(), buildId: b.id, version: b.version, problems, findings, compatibility, files, fileCount: Object.keys(files).length, ok: !problems.length && !findings.length && !compatibility.length } };
};
const healthy = (calls = []) => async (o) => { calls.push(o); return { ok: true, checks: [{ id: 'api_health', label: 'Backend API health', ok: true, critical: true, detail: 'GET /api/health → 200' }] }; };
const getter = ({ comparison = 'ahead', ci = true } = {}) => async (path) => {
  if (path === 'commits/main') return { sha: NEW };
  if (path.startsWith('compare/')) return { status: comparison, ahead_by: 3 };
  if (path.startsWith('actions/')) return { workflow_runs: ci ? [{ head_sha: NEW, conclusion: 'success', event: 'push', head_branch: 'main' }] : [] };
  throw new Error('unexpected ' + path);
};

/* ---------- 1. Newer-version detection ---------- */
test('newer release: detected only from a CI-passed descendant commit, announced once, staged after verification', async (t) => {
  const root = install(t), cand = candidate(t, { id: 'build-new', payload: 'v2' });
  let installs = 0;
  const r = await automaticUpdate({ targetRoot: root, get: getter(), busy: () => true, stage: stageFrom(cand), update: async () => { installs++; }, mode: 'now' });
  assert.equal(r.status, 'DEFERRED_SERVICES_RUNNING_OR_UNKNOWN');
  assert.equal(r.staged, true); assert.equal(installs, 0, 'never installs while services may be running');
  const hist = readHistory(root).entries.map((e) => e.event);
  assert.deepEqual(hist, ['VERIFIED_AND_STAGED', 'UPDATE_AVAILABLE']);
  const st = readState(root);
  assert.equal(st.staged.sha, NEW); assert.equal(st.staged.ok, true); assert.equal(st.lastCheck.status, 'DEFERRED_SERVICES_RUNNING_OR_UNKNOWN');
  await automaticUpdate({ targetRoot: root, get: getter(), busy: () => true, stage: stageFrom(cand), mode: 'now' });
  assert.equal(readHistory(root).entries.filter((e) => e.event === 'UPDATE_AVAILABLE').length, 1, 'announced once per release');
  const waiting = await automaticUpdate({ targetRoot: install(t), get: getter({ ci: false }), busy: () => false, stage: stageFrom(cand), update: async () => { installs++; }, mode: 'now' });
  assert.equal(waiting.status, 'WAITING_FOR_CI'); assert.equal(installs, 0);
});

/* ---------- 2. Older-version rejection ---------- */
test('older or diverged releases are never installed (no downgrade by commit, version or build date)', async (t) => {
  for (const comparison of ['behind', 'diverged', 'identical']) {
    const root = install(t); let installs = 0;
    const r = await automaticUpdate({ targetRoot: root, get: getter({ comparison }), busy: () => false, update: async () => { installs++; }, mode: 'now' });
    assert.equal(r.status, 'NO_VERIFIED_FORWARD_UPDATE', comparison); assert.equal(installs, 0);
  }
  assert.equal(releaseDecision({ installed: OLD, candidate: NEW, comparison: 'behind', ciPassed: true, busy: false }), 'NO_VERIFIED_FORWARD_UPDATE');
  assert.equal(compareVersions('1.2.0', '1.10.0'), -1); assert.equal(compareVersions('2.0.0', '1.9.9'), 1); assert.equal(compareVersions('1.0.0', '1.0.0'), 0); assert.equal(compareVersions('1.0.0', '1.0.0-rc.1'), 1); assert.equal(compareVersions('1.0.0', '1.0'), null); assert.equal(compareVersions('x', '1.0.0'), null);
  const root = install(t, { id: 'build-old', version: '1.4.0' });
  assert.match(compatibilityProblems(root, candidate(t, { id: 'b2', version: '1.3.9' })).join(), /OLDER_RELEASE/);
  assert.match(compatibilityProblems(root, candidate(t, { id: 'b3', version: '1.4.0', builtAt: '2020-01-01T00:00:00Z' })).join(), /OLDER_RELEASE/);
  assert.deepEqual(compatibilityProblems(root, candidate(t, { id: 'b4', version: '1.5.0', builtAt: '2026-12-01T00:00:00Z' })), []);
  const res = await verifiedInstall({ targetRoot: root, sha: NEW, stage: stageFrom(candidate(t, { id: 'b5', version: '1.0.0' })), health: healthy(), backupData: () => ({ groups: [] }), python: null });
  assert.equal(res.status, 'REJECTED_VERIFICATION'); assert.match(res.error, /OLDER_RELEASE/);
});

/* ---------- 3. Invalid package rejection ---------- */
test('invalid packages: altered, extra, missing, symlinked files and truncated listings are rejected', (t) => {
  const cand = candidate(t, { id: 'build-new' });
  const good = listingOf(cand);
  assert.deepEqual(verifyAgainstGitTree(cand, good), []);
  const altered = structuredClone(good); altered.tree.find((x) => x.path === 'server/server.js').sha = '0'.repeat(40);
  assert.match(verifyAgainstGitTree(cand, altered).join(), /content differs.*server\/server\.js/);
  const missing = structuredClone(good); missing.tree.push({ path: 'server/lib/required.js', mode: '100644', type: 'blob', sha: '1'.repeat(40) });
  assert.match(verifyAgainstGitTree(cand, missing).join(), /missing from the package: server\/lib\/required\.js/);
  const extra = structuredClone(good); extra.tree = extra.tree.filter((x) => x.path !== 'server/lib/strength.js');
  assert.match(verifyAgainstGitTree(cand, extra).join(), /not in the published commit: server\/lib\/strength\.js/);
  const link = structuredClone(good); link.tree.find((x) => x.path === 'server/server.js').mode = '120000';
  assert.match(verifyAgainstGitTree(cand, link).join(), /not a regular file/);
  assert.match(verifyAgainstGitTree(cand, { ...good, truncated: true }).join(), /truncated/);
  assert.match(verifyAgainstGitTree(cand, null).join(), /unavailable/);
  assert.equal(gitBlobId(Buffer.from('hello\n')), 'ce013625030ba8dba906f756967f9e9ca394464a', 'git blob id');
  const m = sha256Manifest(cand); writeFileSync(join(cand, 'server', 'server.js'), '// changed after verification\n');
  assert.match(checkSha256Manifest(cand, m).join(), /server\/server\.js/);
});

test('policy scan rejects credential access, destructive data operations, removed security controls, execution flags and install hooks', (t) => {
  const root = install(t);
  const scan = (extra, opts = {}) => policyScan(root, candidate(t, { id: 'build-new', extra, ...opts })).map((f) => `${f.rule}:${f.file}`);
  assert.deepEqual(scan({}), []);
  assert.match(scan({ 'scripts/steal.mjs': "readFileSync(join(root,'bridge','bridge_token.txt'))" }).join(), /CREDENTIAL_FILE_ACCESS:scripts\/steal\.mjs/);
  assert.match(scan({ 'scripts/env.ps1': 'Get-Content .env\r\n' }).join(), /CREDENTIAL_FILE_ACCESS/);
  assert.match(scan({ 'scripts/x.mjs': 'const k=process.env.ANTHROPIC_API_KEY;' }).join(), /SECRET_ENVIRONMENT_READ/);
  assert.match(scan({ 'scripts/x.ps1': 'iex (New-Object Net.WebClient).DownloadString($u)' }).join(), /REMOTE_CODE_EXECUTION/);
  assert.match(scan({ 'server/lib/migrate.js': "db.exec('DROP TABLE signals')" }).join(), /DESTRUCTIVE_SQL_DROP/);
  assert.match(scan({ 'server/lib/clean.js': "db.exec('DELETE FROM paper_runs;')" }).join(), /DESTRUCTIVE_SQL_DELETE_ALL/);
  assert.match(scan({ 'scripts/reset.mjs': "rmSync(join(root,'server','data'),{recursive:true})" }).join(), /DATA_FILE_DELETION/);
  assert.match(scan({ 'server/lib/localsecurity.js': '// requestAuthorized removed\nexport function allow(){}\n' }).join(), /SECURITY_CONTROL_REMOVED:server\/lib\/localsecurity\.js/);
  assert.match(scan({ 'server/lib/release_policy.json': JSON.stringify({ mode: 'LIVE', executionAvailable: true, automaticEntries: false, automaticClosures: false, realExecution: false }) }).join(), /EXECUTION_POLICY_CHANGED/);
  assert.match(scan({ 'package.json': JSON.stringify({ name: 'aurum-workspace', version: '1.0.0', scripts: { postinstall: 'node x.js' } }) }).join(), /NPM_LIFECYCLE_HOOK/);
  /* The updater's own rule definitions never match themselves. */
  for (const [, re] of [...DESTRUCTIVE_RULES, ...TOOLING_RULES]) {
    for (const f of ['scripts/lib/update-verify.mjs', 'scripts/lib/update-health.mjs', 'scripts/lib/update-backup.mjs', 'scripts/auto-local-update.mjs']) {
      assert.equal((readFileSync(join(REPO, f), 'utf8').match(new RegExp(re.source, re.flags)) || []).length, 0, `${f} matches ${re.source.slice(0, 40)}`);
    }
  }
});

/* ---------- 4. Backup failure ---------- */
test('backup failure stops the update before any installed file is replaced', async (t) => {
  const root = install(t), cand = candidate(t, { id: 'build-new', payload: 'v2' });
  const before = sha256Manifest(root), priv = privateHashes(root); let healthCalls = 0;
  const r = await verifiedInstall({ targetRoot: root, sha: NEW, stage: stageFrom(cand), health: async () => { healthCalls++; return { ok: true, checks: [] }; },
    backupData: () => { throw new Error('BACKUP_FAILED: injected verification mismatch'); }, python: null });
  assert.equal(r.status, 'BACKUP_FAILED'); assert.equal(r.rolledBack, false); assert.equal(healthCalls, 0);
  assert.deepEqual(checkSha256Manifest(root, before), [], 'installed files unchanged');
  assert.deepEqual(privateHashes(root), priv);
  assert.throws(() => snapshotRuntimeData(root, join(root, 'backups', 'x'), { python: null }), /BACKUP_FAILED: Python 3 is required/);
  writeFileSync(join(root, 'server', 'data', 'signals.sqlite-wal'), 'orphan');
  assert.throws(() => snapshotRuntimeData(root, join(root, 'backups', 'y'), { python: PY }), /BACKUP_FAILED: SQLite write-ahead files/);
});

test('verified data backup snapshots databases, settings and journals (credentials excluded) and folds leftover WAL first', { skip: !PY && 'Python 3 unavailable' }, (t) => {
  const root = install(t);
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const db = new DatabaseSync(join(root, 'server', 'data', 'paper.sqlite'));
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE trades(x); INSERT INTO trades VALUES ('paper-1'),('paper-2');");
  const wal = readFileSync(join(root, 'server', 'data', 'paper.sqlite-wal')); db.close();
  writeFileSync(join(root, 'server', 'data', 'paper.sqlite-wal'), wal); /* abrupt stop leaves the WAL behind */
  const backupDir = join(root, 'backups', 'backup-test'); mkdirSync(backupDir, { recursive: true });
  const b = snapshotRuntimeData(root, backupDir, { python: PY });
  assert.ok(!existsSync(join(root, 'server', 'data', 'paper.sqlite-wal')), 'WAL folded by SQLite checkpoint');
  const sd = b.groups.find((g) => g.name === 'server-data'), br = b.groups.find((g) => g.name === 'bridge-records');
  assert.equal(sd.verified, true); assert.equal(sd.files, 3); assert.match(sd.manifestSha256, /^[a-f0-9]{64}$/);
  assert.equal(br.files, 2);
  const listing = JSON.stringify(readdirSync(backupDir, { recursive: true }));
  assert.doesNotMatch(listing, /bridge_token|\.env/, 'credentials are never copied');
  const check = new DatabaseSync(join(backupDir, 'data', 'server-data', 'paper.sqlite'));
  assert.equal(check.prepare('select count(*) c from trades').get().c, 2); check.close();
  assert.deepEqual(checkpointSqlite(join(root, 'nope')), []);
});

/* ---------- 5. Installation failure ---------- */
test('installation failure mid-copy rolls back and the restore is verified file by file', async (t) => {
  const root = install(t), cand = candidate(t, { id: 'build-new', payload: 'v2', extra: { 'server/lib/added.js': '// new file\n' } });
  const before = sha256Manifest(root), priv = privateHashes(root);
  const r = await verifiedInstall({ targetRoot: root, sha: NEW, stage: stageFrom(cand), health: healthy(), backupData: () => ({ groups: [] }), python: null,
    update: (o) => runLocalUpdate({ ...o, injectFaultAfterCopy: () => { throw new Error('disk full (injected)'); } }) });
  assert.equal(r.status, 'ROLLED_BACK'); assert.equal(r.rolledBack, true); assert.equal(r.restoredBuildId, 'build-old');
  assert.deepEqual(r.restoreProblems, []);
  assert.deepEqual(checkSha256Manifest(root, before), []);
  assert.ok(!existsSync(join(root, 'server', 'lib', 'added.js')), 'files added by the failed update are removed');
  assert.deepEqual(privateHashes(root), priv);
  assert.ok(existsSync(join(r.backupDir, 'backup-manifest.json')), 'previous build backup kept');
});

/* ---------- 6. Successful update ---------- */
test('successful update: verified, backed up, installed, health-checked; receipt, history and state record it', async (t) => {
  const root = install(t), cand = candidate(t, { id: 'build-new', payload: 'v2' });
  const priv = privateHashes(root), calls = [];
  const r = await automaticUpdate({ targetRoot: root, get: getter(), busy: () => false, mode: 'launch',
    update: (o) => verifiedInstall({ ...o, stage: stageFrom(cand), health: healthy(calls), backupData: () => ({ groups: [{ name: 'server-data', source: 'server/data', files: 2, manifestSha256: 'c'.repeat(64), verified: true }] }), python: null }) });
  assert.equal(r.status, 'APPLIED_NO_SERVICES_RESTARTED'); assert.equal(r.buildId, 'build-new');
  assert.equal(calls.length, 2, 'pre-install sandbox check of the package and post-install check of the installation');
  assert.equal(calls[0].codeRoot, cand); assert.equal(calls[1].codeRoot, root); assert.equal(calls[1].expectedBuildId, 'build-new');
  assert.deepEqual(checkSha256Manifest(root, sha256Manifest(cand), { exact: false }), []);
  assert.deepEqual(privateHashes(root), priv);
  assert.equal(JSON.parse(readFileSync(join(root, 'logs', 'auto-update-receipt.json'), 'utf8')).sha, NEW);
  assert.equal(installedIdentity(root).sha, NEW); assert.equal(installedIdentity(root).buildId, 'build-new');
  const st = readState(root);
  assert.equal(st.lastInstall.status, 'INSTALLED'); assert.ok(st.lastSuccessAt); assert.equal(st.lastBackup.verified, true);
  assert.equal(st.lastBackup.previousBuildId, 'build-old'); assert.equal(st.rollback.available, true); assert.equal(st.staged, null);
  const hist = readHistory(root);
  assert.equal(hist.verified, true); assert.deepEqual(hist.entries.map((e) => e.event).slice(0, 2), ['INSTALLED', 'INSTALL_STARTED']);
  const record = JSON.parse(readFileSync(join(st.lastInstall.backupDir, 'update-record.json'), 'utf8'));
  assert.equal(record.previous.buildId, 'build-old'); assert.equal(record.next.buildId, 'build-new');
  assert.ok(!existsSync(join(root, 'logs', 'auto-update.lock')));
  const all = readFileSync(join(root, 'updates', 'history.jsonl'), 'utf8') + readFileSync(join(root, 'updates', 'state.json'), 'utf8') + JSON.stringify(record);
  assert.doesNotMatch(all, /local-bridge-credential|sk-test-should-never-appear/, 'no secrets in update records');
});

/* ---------- 7. Rollback ---------- */
test('failed post-install health check rolls back, verifies the restored build, records the reason and is not retried automatically', async (t) => {
  const root = install(t), cand = candidate(t, { id: 'build-new', payload: 'v2' });
  const before = sha256Manifest(root), priv = privateHashes(root); let n = 0; const seen = [];
  const health = async (o) => { n++; seen.push(o.expectedBuildId); return n === 2 ? { ok: false, checks: [{ id: 'auth_required', label: 'Authentication required for the API', ok: false, critical: true, detail: 'no credential → 200' }] } : { ok: true, checks: [] }; };
  const hook = (o) => verifiedInstall({ ...o, stage: stageFrom(cand), health, backupData: () => ({ groups: [] }), python: null });
  await assert.rejects(automaticUpdate({ targetRoot: root, get: getter(), busy: () => false, mode: 'launch', update: hook }), /rollback/);
  assert.deepEqual(seen, ['build-new', 'build-new', 'build-old'], 'package, installation, then restored previous build');
  assert.deepEqual(checkSha256Manifest(root, before), []); assert.deepEqual(privateHashes(root), priv);
  assert.equal(installedIdentity(root).sha, OLD, 'receipt not advanced');
  const st = readState(root); assert.equal(st.lastInstall.status, 'ROLLED_BACK'); assert.match(st.lastInstall.error, /POST_INSTALL_HEALTH_FAILED: Authentication required/);
  const ev = readHistory(root).entries[0]; assert.equal(ev.event, 'ROLLED_BACK'); assert.match(ev.detail, /Authentication required/);
  assert.ok(!existsSync(join(root, 'logs', 'auto-update.lock')));
  let again = 0;
  const r2 = await automaticUpdate({ targetRoot: root, get: getter(), busy: () => false, mode: 'launch', update: async () => { again++; } });
  assert.equal(r2.status, 'PREVIOUS_ATTEMPT_FAILED'); assert.equal(again, 0);
  assert.deepEqual(verifyRestored(root, st.lastInstall.backupDir, 'build-old'), []);
  writeFileSync(join(root, 'server', 'server.js'), '// drifted\n');
  assert.match(verifyRestored(root, st.lastInstall.backupDir, 'build-old').join(), /server\/server\.js differs/);
});

/* ---------- 8. Data preservation ---------- */
test('databases, history, settings, journals and the STOP latch are never overwritten, even when the package ships copies', async (t) => {
  const root = install(t);
  const cand = candidate(t, { id: 'build-new', payload: 'v2', extra: { 'server/data/store.json': '{"prefs":{}}', 'server/data/signals.sqlite': 'EMPTY', 'bridge/emergency_stop.json': '{"stopped":false}' } });
  const priv = privateHashes(root);
  const r = await verifiedInstall({ targetRoot: root, sha: NEW, stage: async (o) => { const s = await stageFrom(cand)(o); s.verification.problems = []; s.verification.ok = !s.verification.findings.length && !s.verification.compatibility.length; return s; },
    health: healthy(), backupData: () => ({ groups: [] }), python: null });
  assert.equal(r.status, 'INSTALLED');
  assert.deepEqual(privateHashes(root), priv);
  assert.ok(!existsSync(join(root, 'server', 'data', 'signals.sqlite')), 'packaged database ignored');
  for (const f of ['updates/', 'backups/', 'logs/', 'server/data/']) assert.ok(packagedFiles(cand).every((e) => !e.rel.startsWith(f)), `${f} never packaged`);
});

/* ---------- 9. Authentication preservation ---------- */
test('authentication and session controls: removal is rejected before install and is a critical post-install check', async (t) => {
  const root = install(t);
  const weakened = candidate(t, { id: 'build-new', extra: { 'server/lib/localsecurity.js': '// requestAuthorized\n// local_auth_required untrusted_origin local_session_forbidden\n' } });
  const r = await verifiedInstall({ targetRoot: root, sha: NEW, stage: stageFrom(weakened), health: healthy(), backupData: () => ({ groups: [] }), python: null });
  assert.equal(r.status, 'REJECTED_VERIFICATION'); assert.match(r.error, /SECURITY_CONTROL_REMOVED.*timingSafeEqual/);
  assert.equal(readFileSync(join(root, 'server/lib/localsecurity.js'), 'utf8').includes('timingSafeEqual'), true);
});

test('real sandbox health check of this repository: startup, frontend, API, auth, sessions, databases, scanner, policy, settings persistence', { skip: !PY && 'Python 3 unavailable', timeout: 120_000 }, async () => {
  const id = JSON.parse(readFileSync(join(REPO, 'dist', 'build.json'), 'utf8')).id;
  const before = existsSync(join(REPO, 'server', 'data')) ? readdirSync(join(REPO, 'server', 'data')).sort() : null;
  const r = await sandboxHealth({ installRoot: REPO, codeRoot: REPO, expectedBuildId: id, markers: frontendMarkers(REPO), python: PY });
  const failed = r.checks.filter((c) => c.critical && !c.ok).map((c) => `${c.id}: ${c.detail}`);
  assert.deepEqual(failed, []); assert.equal(r.ok, true);
  const ids = r.checks.map((c) => c.id);
  for (const want of ['startup', 'frontend_served', 'api_health', 'release_identity', 'auth_required', 'auth_accepts_session', 'origin_protection', 'session_protection', 'database_signals', 'database_paper', 'scanner', 'analysis_only', 'settings_persistence', 'frontend_modules']) assert.ok(ids.includes(want), want);
  assert.equal(r.checks.find((c) => c.id === 'market_data_live').critical, false, 'live provider reachability is advisory, never claimed');
  assert.equal(existsSync(join(REPO, 'updates')) ? readdirSync(join(REPO, 'updates')).filter((n) => n.startsWith('sandbox-')).length : 0, 0, 'sandbox removed');
  assert.deepEqual(existsSync(join(REPO, 'server', 'data')) ? readdirSync(join(REPO, 'server', 'data')).sort() : null, before, 'live data folder untouched');
  const wrong = await sandboxHealth({ installRoot: REPO, codeRoot: REPO, expectedBuildId: 'not-this-build', markers: [], python: PY });
  assert.equal(wrong.ok, false); assert.ok(wrong.checks.some((c) => c.id === 'frontend_build' && !c.ok));
});

test('real stageRelease: downloads, hashes, extracts and verifies the archive against the published git tree; caches the verdict', { skip: !PY && 'Python 3 unavailable' }, async (t) => {
  const root = install(t), cand = candidate(t, { id: 'build-new', payload: 'v2' });
  const zipDir = mkdtempSync(join(tmpdir(), 'shelrick-zip-')); t.after(() => rmSync(zipDir, { recursive: true, force: true }));
  const zip = join(zipDir, 'r.zip');
  let downloads = 0;
  const top = cand.split(/[\\/]/).pop();
  const listing = listingOf(cand);
  /* codeload layout: one top folder holding the tree */
  const z2 = spawnSync(PY.cmd, [...PY.pre, '-c', 'import zipfile,os,sys\nz=zipfile.ZipFile(sys.argv[1],"w")\nfor b,_,fs in os.walk(sys.argv[2]):\n  for f in fs:\n    p=os.path.join(b,f); z.write(p, os.path.join(sys.argv[3], os.path.relpath(p, sys.argv[2])))\nz.close()', zip, cand, top], { encoding: 'utf8' });
  assert.equal(z2.status, 0, z2.stderr);
  const get = async (p) => { assert.match(p, new RegExp(`^git/trees/${NEW}\\?recursive=1$`)); return listing; };
  const download = async (url, dest) => { downloads++; assert.equal(url, `https://codeload.github.com/frednjogu4/SHELRICKTECK-ANALYSIS/zip/${NEW}`); writeFileSync(dest, readFileSync(zip)); };
  const s = await stageRelease({ root, sha: NEW, get, download });
  assert.equal(s.verification.ok, true, JSON.stringify(s.verification.problems.concat(s.verification.findings)));
  assert.equal(s.verification.buildId, 'build-new'); assert.equal(s.verification.archiveSha256, h(zip));
  const again = await stageRelease({ root, sha: NEW, get, download });
  assert.equal(again.reused, true); assert.equal(downloads, 1);
  listing.tree[0].sha = '0'.repeat(40);
  rmSync(join(root, 'updates', 'staged'), { recursive: true, force: true });
  const bad = await stageRelease({ root, sha: NEW, get, download });
  assert.equal(bad.verification.ok, false); assert.equal(bad.treeDir, null);
  await assert.rejects(stageRelease({ root, sha: 'main', get, download }), /UNVERIFIED_IDENTITY/);
});

/* ---------- settings, schedule, history, redaction, lock ---------- */
test('settings: all on by default, dependent toggles, schedule gating, audited changes', (t) => {
  const root = install(t);
  assert.deepEqual({ ...readSettings(root) }, { ...DEFAULT_SETTINGS });
  for (const k of ['autoCheck', 'autoDownload', 'autoInstall']) assert.equal(DEFAULT_SETTINGS[k], true);
  const { settings } = writeSettings(root, { autoDownload: false, schedule: '6h' }, 'test');
  assert.equal(settings.autoInstall, false, 'installation needs a verified download'); assert.equal(settings.schedule, '6h');
  assert.equal(sanitizeSettings({ autoCheck: false, autoDownload: true, autoInstall: true }).autoInstall, false);
  assert.equal(sanitizeSettings({ schedule: 'every-second' }).schedule, '30m');
  assert.match(readHistory(root).entries[0].detail, /autoDownload: true -> false/);
  const now = Date.parse('2026-11-23T12:00:00Z');
  assert.equal(checkDue({ schedule: '1h' }, { lastCheckAt: '2026-11-23T11:30:00Z' }, 'scheduled', now), false);
  assert.equal(checkDue({ schedule: '1h' }, { lastCheckAt: '2026-11-23T10:59:00Z' }, 'scheduled', now), true);
  assert.equal(checkDue({ schedule: 'launch' }, {}, 'scheduled', now), false);
  assert.equal(checkDue({ schedule: 'launch' }, {}, 'launch', now), true);
});

test('automatic updates off / not due never contact GitHub; a stale lock from a killed run is replaced and recorded', async (t) => {
  const root = install(t); let calls = 0; const get = async () => { calls++; throw new Error('offline'); };
  writeSettings(root, { autoCheck: false });
  assert.equal((await automaticUpdate({ targetRoot: root, get, busy: () => true, mode: 'scheduled' })).status, 'AUTOMATIC_UPDATES_OFF');
  writeSettings(root, { autoCheck: true, schedule: '24h' });
  assert.equal((await automaticUpdate({ targetRoot: root, get, busy: () => true, mode: 'scheduled' })).status, 'CHECK_FAILED');
  assert.equal((await automaticUpdate({ targetRoot: root, get, busy: () => true, mode: 'scheduled' })).status, 'NOT_DUE');
  assert.equal(calls, 1);
  writeFileSync(join(root, 'logs', 'auto-update.lock'), '{}');
  assert.equal((await automaticUpdate({ targetRoot: root, get, busy: () => true, mode: 'now' })).status, 'ALREADY_RUNNING_OR_STALE_LOCK');
  const later = new Date(Date.now() + STALE_LOCK_MS + 60_000);
  assert.equal((await automaticUpdate({ targetRoot: root, get, busy: () => true, mode: 'now', now: () => later })).status, 'CHECK_FAILED');
  assert.ok(readHistory(root).entries.some((e) => e.event === 'STALE_LOCK_CLEARED'));
  assert.ok(!existsSync(join(root, 'logs', 'auto-update.lock')));
});

test('history is append-only and hash-chained; edits and deletions are detected; secrets are redacted', (t) => {
  const root = install(t);
  appendHistory(root, { event: 'INSTALLED', status: 'OK', detail: 'token=abcd1234 password: hunter2 sk-ant-api03-ABCDEFGHIJKLMN C:\\Users\\fred\\app' });
  appendHistory(root, { event: 'ROLLED_BACK', status: 'ROLLED_BACK', detail: 'commit 0123456789abcdef0123456789abcdef01234567' });
  const hist = readHistory(root);
  assert.equal(hist.verified, true); assert.equal(hist.total, 2); assert.equal(hist.entries[0].seq, 2);
  assert.doesNotMatch(hist.entries[1].detail, /abcd1234|hunter2|sk-ant|fred/);
  assert.match(hist.entries[0].detail, /0123456789abcdef0123456789abcdef01234567/, 'commit ids stay readable');
  const p = join(root, 'updates', 'history.jsonl');
  const lines = readFileSync(p, 'utf8').split('\n').filter(Boolean);
  writeFileSync(p, lines[0].replace('"OK"', '"FINE"') + '\n' + lines[1] + '\n');
  assert.equal(readHistory(root).verified, false);
  writeFileSync(p, lines[1] + '\n');
  assert.equal(readHistory(root).verified, false, 'deleted first record breaks the chain');
  writeFileSync(p, lines.join('\n') + '\n'); appendFileSync(p, 'not json\n');
  assert.equal(readHistory(root).verified, false);
  assert.equal(redact('with local token → 200'), 'with local token → 200');
  assert.equal(redact('AURUM_LOCAL_API_TOKEN=abc'), 'AURUM_LOCAL_API_TOKEN=[REDACTED]');
});

/* ---------- System updates API ---------- */
async function serve(t, root, extra = {}) {
  const app = express(); app.use(express.json());
  const spawned = [];
  mountUpdatesApi(app, { root, env: {}, spawnCheck: (mode) => { spawned.push(mode); }, ...extra });
  const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, init = {}) => { const r = await fetch(base + path, { ...init, headers: { 'content-type': 'application/json' }, body: init.body ? JSON.stringify(init.body) : undefined }); return { status: r.status, body: await r.json() }; };
  return { call, spawned: () => [...spawned] };
}

test('System updates API: status, validated settings, rate-limited check; hosted servers report not available', async (t) => {
  const root = install(t);
  mkdirSync(join(root, 'scripts'), { recursive: true }); writeFileSync(join(root, 'scripts', 'auto-local-update.mjs'), '// stub\n');
  const { call, spawned } = await serve(t, root);
  const s = await call('/api/system/updates');
  assert.equal(s.status, 200); assert.equal(s.body.available, true); assert.equal(s.body.settings.autoInstall, true);
  assert.equal(s.body.installed.sha, OLD); assert.equal(s.body.installed.buildId, 'build-old');
  assert.deepEqual(s.body.mandatory.map((m) => m.id), ['verify', 'backup', 'health', 'rollback', 'audit']);
  assert.ok(s.body.schedules.some((x) => x.id === 'launch'));
  assert.equal((await call('/api/system/updates/settings', { method: 'POST', body: { autoInstall: 'yes' } })).status, 400);
  assert.equal((await call('/api/system/updates/settings', { method: 'POST', body: { schedule: '1s' } })).status, 400);
  const saved = await call('/api/system/updates/settings', { method: 'POST', body: { autoInstall: false, schedule: '1h' } });
  assert.equal(saved.status, 200); assert.equal(saved.body.settings.autoInstall, false); assert.equal(saved.body.settings.schedule, '1h');
  assert.equal(readSettings(root).schedule, '1h');
  assert.equal((await call('/api/system/updates')).body.history.entries[0].event, 'SETTINGS_CHANGED');
  assert.equal((await call('/api/system/updates/check', { method: 'POST', body: {} })).status, 202);
  assert.equal((await call('/api/system/updates/check', { method: 'POST', body: {} })).status, 429);
  assert.deepEqual(spawned(), ['now']);
  assert.equal((await call('/api/system/updates/check', { method: 'POST', body: { mode: 'scheduled' } })).status, 202);
  assert.equal((await call('/api/system/updates/check', { method: 'POST', body: { mode: 'scheduled' } })).status, 429);
  assert.equal((await call('/api/system/updates/check', { method: 'POST', body: { mode: 'unsafe' } })).status, 400);
  assert.deepEqual(spawned(), ['now', 'scheduled']);
  assert.equal(updatesAvailability(root, { RENDER: 'true' }).available, false);
  assert.equal(updatesAvailability(root, { AURUM_UPDATE_SANDBOX: '1' }).available, false);
  const hosted = await serve(t, root, { env: { RENDER_SERVICE_ID: 'srv' } });
  assert.equal((await hosted.call('/api/system/updates')).body.available, false);
  assert.equal((await hosted.call('/api/system/updates/settings', { method: 'POST', body: { autoInstall: true } })).status, 409);
});

test('System updates API sits behind local authentication in the real app', async () => {
  const { createApp, configFromEnv } = await import('../../server/app.js');
  const { createStore } = await import('../../server/lib/store.js');
  const dir = mkdtempSync(join(tmpdir(), 'shelrick-upd-app-'));
  const TOKEN = 'updates-api-test-token';
  const fail = () => { throw new Error('no broker I/O'); };
  const app = createApp({ store: createStore(join(dir, 'store.json')), config: configFromEnv({ AURUM_LOCAL_API_TOKEN: TOKEN }), feed: { symbols: {}, fetchCandles: fail }, derivConn: { request: fail, health: () => ({ state: 'not_configured' }) } });
  const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(base + '/api/system/updates')).status, 401);
    assert.equal((await fetch(base + '/api/system/updates/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"autoInstall":false}' })).status, 401);
    assert.equal((await fetch(base + '/api/system/updates', { headers: { origin: 'https://evil.example', 'x-aurum-local-api-token': TOKEN } })).status, 403);
    const ok = await fetch(base + '/api/system/updates', { headers: { 'x-aurum-local-api-token': TOKEN } });
    assert.equal(ok.status, 200); assert.equal(typeof (await ok.json()).available, 'boolean');
  } finally { await new Promise((r) => server.close(r)); rmSync(dir, { recursive: true, force: true }); }
});

test('START_ALL_LOCAL.bat runs the verified update before any service and restarts itself after files change', (t) => {
  const bat = readFileSync(join(REPO, 'START_ALL_LOCAL.bat'));
  assert.ok(bat.every((c) => c < 128)); assert.equal((bat.toString('latin1').match(/(?<!\r)\n/g) || []).length, 0, 'CRLF only');
  const text = bat.toString('latin1');
  const upd = text.indexOf('auto-local-update.mjs" --target "%~dp0." --mode launch'), ps = text.indexOf('powershell.exe -NoLogo');
  assert.ok(upd > 0 && upd < ps, 'update check runs before the services start');
  assert.match(text, /--mode launch\r\n  if errorlevel 10 \(\r\n    echo \[updates\] Restarting the launcher so the updated version starts\.\.\.\r\n    start "Fredrick TRADING - Start all local services" "%ComSpec%" \/c call "%~f0"\r\n    exit \/b 0\r\n  \)/);
  const root = install(t);
  writeSettings(root, { autoCheck: false });
  const r = spawnSync(process.execPath, [join(REPO, 'scripts', 'auto-local-update.mjs'), '--target', root, '--mode', 'launch'], { encoding: 'utf8', timeout: 30_000 });
  assert.equal(r.status, 0, 'never blocks startup'); assert.match(r.stdout, /\[updates\] Automatic updates are switched off/);
});
