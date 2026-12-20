/*
 * Verified cold backup of the local runtime data before an automatic update.
 * Reuses scripts/verified_backup.py (no-overwrite copy, SQLite integrity check
 * on the copy only, SHA-256 manifest, independent manifest hash, verify).
 *
 * Runs only while every local service is stopped (the automatic updater
 * proves that first). The live database is never opened. Credentials and
 * environment files are NOT copied: the updater never writes them and checks
 * their SHA-256 before and after installation instead.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOL = join(dirname(fileURLToPath(import.meta.url)), '..', 'verified_backup.py');
export const DATA_GROUPS = Object.freeze([
  { name: 'server-data', dir: 'server/data', all: true },
  { name: 'bridge-records', dir: 'bridge', files: ['sniper_execution_journal.jsonl', 'supervisor_audit.jsonl', 'order_management_journal.jsonl', 'autotrade_journal.jsonl', 'owner_risk_limits.jsonl', 'owner_fees.jsonl', 'emergency_stop.json'] }
]);
const SIDE = /-(?:wal|shm|journal)$/i;

export function findPython(root, run = spawnSync) {
  const tries = [];
  try { const t = readFileSync(join(root, 'bridge', 'python_runtime.txt'), 'utf8').trim(); if (t && !/[\r\n]/.test(t)) tries.push([t, []]); } catch { /* none saved */ }
  tries.push(['python3', []], ['python', []], ['py', ['-3']]);
  for (const [cmd, pre] of tries) {
    const r = run(cmd, [...pre, '-c', 'import sys;print(sys.version_info[0])'], { encoding: 'utf8', timeout: 15000, windowsHide: true });
    if (r.status === 0 && String(r.stdout).trim() === '3') return { cmd, pre };
  }
  return null;
}

function listFiles(base) {
  const out = [];
  if (!existsSync(base)) return out;
  const stack = [base];
  while (stack.length) {
    const cur = stack.pop();
    for (const e of readdirSync(cur, { withFileTypes: true })) {
      const full = join(cur, e.name);
      if (e.isSymbolicLink()) throw new Error(`BACKUP_FAILED: symbolic link in runtime data (${e.name})`);
      if (e.isDirectory()) stack.push(full); else if (e.isFile()) out.push(relative(base, full).split(sep).join('/'));
    }
  }
  return out.sort();
}

function tool(python, args) {
  const r = spawnSync(python.cmd, [...python.pre, TOOL, ...args], { encoding: 'utf8', timeout: 10 * 60_000, windowsHide: true });
  if (r.status !== 0) throw new Error(String(r.stderr || r.stdout || 'verified_backup.py failed').trim().split('\n').pop().slice(0, 240));
  return JSON.parse(String(r.stdout).trim().split('\n').pop());
}

/**
 * Snapshot every data group into <backupDir>/data/<group>/ and verify it.
 * Throws BACKUP_FAILED (nothing installed) on any problem.
 */
/**
 * Fold leftover write-ahead files into their databases after an abrupt stop
 * (closing the console window kills Node before SQLite can checkpoint).
 * Only called while every local service is stopped. This is SQLite's own
 * checkpoint, the same thing the app does when it closes a database normally:
 * no row is changed. If a sidecar remains, the backup refuses as before.
 */
export function checkpointSqlite(dir) {
  const done = [];
  const DatabaseSync = process.getBuiltinModule?.('node:sqlite')?.DatabaseSync;
  if (!DatabaseSync || !existsSync(dir)) return done;
  for (const name of readdirSync(dir)) {
    if (!/\.(?:sqlite3?|db)$/i.test(name) || !existsSync(join(dir, `${name}-wal`))) continue;
    let db = null;
    try {
      db = new DatabaseSync(join(dir, name));
      db.exec('PRAGMA busy_timeout=2000');
      db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
      done.push(name);
    } catch { /* busy or unreadable: the sidecar check below refuses the backup */ }
    finally { try { db?.close(); } catch { /* already closed */ } }
  }
  return done;
}

const files0 = (dir) => { try { return readdirSync(dir); } catch { return []; } };

export function snapshotRuntimeData(root, backupDir, { python = findPython(root) } = {}) {
  const groups = [];
  for (const g of DATA_GROUPS) {
    const source = join(root, ...g.dir.split('/'));
    if (g.all && files0(source).some((f) => SIDE.test(f))) checkpointSqlite(source);
    const files = g.all ? listFiles(source) : g.files.filter((f) => existsSync(join(source, f)) && statSync(join(source, f)).isFile());
    if (!files.length) { groups.push({ name: g.name, source: g.dir, files: 0, manifestSha256: null, verified: true }); continue; }
    const side = files.filter((f) => SIDE.test(f));
    if (side.length) throw new Error(`BACKUP_FAILED: SQLite write-ahead files are present (${side.slice(0, 3).join(', ')}). Close the app normally so the database is checkpointed; the update will retry.`);
    if (!python) throw new Error('BACKUP_FAILED: Python 3 is required for the verified data backup and was not found.');
    const destination = join(backupDir, 'data', g.name);
    mkdirSync(dirname(destination), { recursive: true });
    let manifestSha256;
    try { manifestSha256 = tool(python, ['backup', '--source', source, '--destination', destination, '--files', ...files, '--confirm-cold']).manifestSha256; }
    catch (e) { throw new Error(`BACKUP_FAILED: ${g.name} snapshot refused (${e.message})`); }
    let verified;
    try { verified = tool(python, ['verify', '--snapshot', destination, '--manifest-sha256', manifestSha256]).verifiedFiles; }
    catch (e) { throw new Error(`BACKUP_FAILED: ${g.name} snapshot did not verify (${e.message})`); }
    if (verified !== files.length) throw new Error(`BACKUP_FAILED: ${g.name} verified ${verified} of ${files.length} files`);
    groups.push({ name: g.name, source: g.dir, files: files.length, manifestSha256, verified: true, snapshot: destination });
  }
  return { groups, python };
}

/** Restore a verified group snapshot into a NEW directory (used for the health-check sandbox). */
export function restoreGroupTo(group, destination, python) {
  if (!group || !group.manifestSha256) return 0;
  return tool(python, ['restore', '--snapshot', group.snapshot, '--manifest-sha256', group.manifestSha256, '--destination', destination]).verifiedFiles;
}
