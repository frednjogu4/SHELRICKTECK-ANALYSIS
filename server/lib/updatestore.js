/*
 * Local automatic-update records (settings, state, audit history), stored in
 * <install>/updates/. That folder is outside every package tree, so an update
 * never replaces it. Shared by scripts/auto-local-update.mjs (writer of state
 * and history) and server/lib/updatesapi.js (System Updates panel).
 *
 * Nothing here downloads, installs or starts anything, and no credential,
 * token, environment value or account identifier is ever written.
 */
import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const UPDATES_DIR = 'updates';
export const SETTINGS_SCHEMA = 'shelricktech-auto-update-settings-v1';
export const STATE_SCHEMA = 'shelricktech-auto-update-state-v1';
export const HISTORY_SCHEMA = 'shelricktech-auto-update-history-v1';
export const SCHEDULES = Object.freeze({
  '15m': { label: 'Every 15 minutes', ms: 15 * 60_000 },
  '30m': { label: 'Every 30 minutes', ms: 30 * 60_000 },
  '1h': { label: 'Every hour', ms: 60 * 60_000 },
  '6h': { label: 'Every 6 hours', ms: 6 * 60 * 60_000 },
  '24h': { label: 'Once a day', ms: 24 * 60 * 60_000 },
  launch: { label: 'Only when the app is started', ms: null }
});
/** Steps that always run whenever an update is installed; they cannot be switched off. */
export const MANDATORY_STEPS = Object.freeze([
  ['verify', 'Package verification (GitHub tree + SHA-256)'],
  ['backup', 'Verified backup before installation'],
  ['health', 'Post-installation health checks'],
  ['rollback', 'Automatic rollback on failure'],
  ['audit', 'Update history and audit logging']
]);
export const DEFAULT_SETTINGS = Object.freeze({
  schema: SETTINGS_SCHEMA,
  autoCheck: true,
  autoDownload: true,
  autoInstall: true,
  schedule: '30m',
  updatedAt: null,
  updatedBy: 'default'
});

const dir = (root) => join(root, UPDATES_DIR);
const p = (root, name) => join(dir(root), name);
function ensureDir(root) { mkdirSync(dir(root), { recursive: true }); }
function readJson(path) { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } }
function writeJsonAtomic(path, value) {
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  renameSync(tmp, path);
}

/** Removes anything that could be a credential from free text before it is logged. */
export function redact(text) {
  let s = String(text ?? '');
  const KEYS = '(?:password|passwd|pwd|token|secret|api[_-]?key|authorization|cookie|pat|bearer)';
  s = s.replace(new RegExp(`(?<![A-Za-z0-9])([A-Za-z0-9_]*${KEYS}[A-Za-z0-9_]*)(\\s*[=:]\\s*)("[^"]*"|'[^']*'|\\S+)`, 'gi'), '$1$2[REDACTED]');
  s = s.replace(new RegExp(`\\b(${KEYS})(\\s+)([A-Za-z0-9_\\-.+/]{12,})`, 'gi'), '$1$2[REDACTED]');
  s = s.replace(/\b(?:sk|pk|ghp|gho|ghs|github_pat|xox[abp])[-_][A-Za-z0-9_\-]{8,}\b/g, '[REDACTED]');
  s = s.replace(/\b(?=[A-Za-z0-9_\-]*[g-zG-Z_\-])[A-Za-z0-9_\-]{32,}\b/g, '[REDACTED]'); /* long non-hex strings; hex commit ids stay readable */
  s = s.replace(/[A-Za-z]:\\Users\\[^\\\s]+/gi, '%USERPROFILE%').replace(/\/(?:home|Users)\/[^/\s]+/g, '~');
  return s.slice(0, 600);
}

export function sanitizeSettings(input, prev = DEFAULT_SETTINGS) {
  const v = input && typeof input === 'object' ? input : {};
  const bool = (k) => (typeof v[k] === 'boolean' ? v[k] : prev[k]);
  const schedule = Object.hasOwn(SCHEDULES, v.schedule) ? v.schedule : prev.schedule;
  const out = { schema: SETTINGS_SCHEMA, autoCheck: bool('autoCheck'), autoDownload: bool('autoDownload'), autoInstall: bool('autoInstall'), schedule,
    updatedAt: typeof v.updatedAt === 'string' ? v.updatedAt.slice(0, 40) : prev.updatedAt, updatedBy: typeof v.updatedBy === 'string' ? v.updatedBy.replace(/[^\w .-]/g, '').slice(0, 40) : prev.updatedBy };
  /* Installing needs a verified download; downloading needs a check. */
  if (!out.autoCheck) { out.autoDownload = false; out.autoInstall = false; }
  if (!out.autoDownload) out.autoInstall = false;
  return out;
}

export function readSettings(root) {
  const raw = readJson(p(root, 'settings.json'));
  return raw && raw.schema === SETTINGS_SCHEMA ? sanitizeSettings(raw) : { ...DEFAULT_SETTINGS };
}

/** Validated settings change; every change is recorded in the history. */
export function writeSettings(root, patch, actor = 'user', now = new Date()) {
  const prev = readSettings(root);
  const next = sanitizeSettings({ ...prev, ...patch, updatedAt: now.toISOString(), updatedBy: actor }, prev);
  const changed = ['autoCheck', 'autoDownload', 'autoInstall', 'schedule'].filter((k) => prev[k] !== next[k]);
  ensureDir(root);
  writeJsonAtomic(p(root, 'settings.json'), next);
  if (changed.length) appendHistory(root, { event: 'SETTINGS_CHANGED', status: 'OK', detail: changed.map((k) => `${k}: ${prev[k]} -> ${next[k]}`).join('; '), actor }, now);
  return { settings: next, changed };
}

export function readState(root) {
  const raw = readJson(p(root, 'state.json'));
  return raw && raw.schema === STATE_SCHEMA ? raw : { schema: STATE_SCHEMA };
}
export function patchState(root, patch) {
  ensureDir(root);
  const next = { ...readState(root), ...patch, schema: STATE_SCHEMA };
  writeJsonAtomic(p(root, 'state.json'), next);
  return next;
}

const hashLine = (obj) => createHash('sha256').update(JSON.stringify(obj)).digest('hex');

/** Append-only, hash-chained audit record. Earlier lines are never rewritten. */
export function appendHistory(root, entry, now = new Date()) {
  ensureDir(root);
  const path = p(root, 'history.jsonl');
  const prior = readHistory(root, { limit: 1 });
  const last = prior.entries[0] || null;
  const body = {
    schema: HISTORY_SCHEMA,
    seq: last ? last.seq + 1 : 1,
    at: now.toISOString(),
    event: String(entry.event || 'EVENT').replace(/[^A-Z_]/g, '').slice(0, 40) || 'EVENT',
    status: String(entry.status || '').replace(/[^\w -]/g, '').slice(0, 60),
    from: entry.from ? redact(entry.from).slice(0, 80) : null,
    to: entry.to ? redact(entry.to).slice(0, 80) : null,
    detail: entry.detail ? redact(entry.detail) : null,
    backupDir: entry.backupDir ? redact(entry.backupDir).slice(0, 200) : null,
    checks: Array.isArray(entry.checks) ? entry.checks.slice(0, 30).map((c) => ({ id: String(c.id).slice(0, 40), ok: c.ok === true, critical: c.critical !== false, detail: redact(c.detail || '').slice(0, 200) })) : undefined,
    actor: String(entry.actor || 'updater').replace(/[^\w .-]/g, '').slice(0, 40),
    prevHash: last ? last.hash : null
  };
  const line = { ...body, hash: hashLine(body) };
  appendFileSync(path, JSON.stringify(line) + '\n');
  return line;
}

/** Newest first. `verified` is false when any line fails its hash or chain link. */
export function readHistory(root, { limit = 100 } = {}) {
  const path = p(root, 'history.jsonl');
  if (!existsSync(path)) return { entries: [], verified: true, total: 0 };
  const lines = readFileSync(path, 'utf8').split('\n').filter(Boolean);
  let verified = true, prev = null;
  const all = [];
  for (const l of lines) {
    let e; try { e = JSON.parse(l); } catch { verified = false; continue; }
    const { hash, ...body } = e;
    if (hash !== hashLine(body) || body.prevHash !== (prev ? prev.hash : null)) verified = false;
    all.push(e); prev = e;
  }
  return { entries: all.slice(-Math.max(1, Math.min(limit, 1000))).reverse(), verified, total: all.length };
}

/** Installs take minutes, so an older run lock is abandoned even if its process id is in use again. */
export const STALE_LOCK_MS = 3 * 60 * 60 * 1000;
export const runLockPath = (root) => join(root, 'logs', 'auto-update.lock');
/* Signal 0 only tests for existence. Anything but "no such process" (such as access denied) counts as running. */
function processGone(pid) { try { process.kill(pid, 0); return false; } catch (e) { return e.code === 'ESRCH'; } }

/**
 * State of the updater's run lock: 'free', 'held', or 'abandoned' when the run
 * that wrote it was killed or crashed. A lock that cannot be read counts as held.
 */
export function runLockState(root, nowMs = Date.now()) {
  const path = runLockPath(root);
  let raw, ageMs;
  try { raw = readFileSync(path, 'utf8'); ageMs = nowMs - statSync(path).mtimeMs; } catch (e) { return { state: e.code === 'ENOENT' ? 'free' : 'held' }; }
  if (ageMs > STALE_LOCK_MS) return { state: 'abandoned', raw, reason: `older than ${STALE_LOCK_MS / 3600000} h` };
  let pid = null;
  try { pid = JSON.parse(raw).pid; } catch { /* being written, or unreadable: only its age can release it */ }
  if (Number.isInteger(pid) && pid > 0 && processGone(pid)) return { state: 'abandoned', raw, reason: 'its process is no longer running' };
  return { state: 'held', raw };
}

/**
 * Take the run lock every updater shares (this one, scripts/local-updater.mjs and UPDATE_LOCAL_APP.bat).
 * Returns { fd, stale } or null while another run holds it. A lock whose run was killed or crashed is replaced.
 */
export function acquireRunLock(root, nowMs = Date.now()) {
  const path = runLockPath(root);
  mkdirSync(dirname(path), { recursive: true });
  const take = () => { const fd = openSync(path, 'wx'); try { writeSync(fd, JSON.stringify({ pid: process.pid, at: new Date(nowMs).toISOString() })); } catch { /* the age releases it */ } return fd; };
  try { return { fd: take(), stale: null }; } catch { /* exists */ }
  const old = runLockState(root, nowMs);
  if (old.state !== 'abandoned') return null;
  /* Move it aside first: two runs starting together must not both replace it. A lock that
     another run has just written is put back. */
  const aside = `${path}.abandoned-${process.pid}`;
  try {
    renameSync(path, aside);
    if (readFileSync(aside, 'utf8') !== old.raw) { renameSync(aside, path); return null; }
    rmSync(aside, { force: true });
    return { fd: take(), stale: old.reason };
  } catch { return null; }
}
export function releaseRunLock(root, held) { closeSync(held.fd); unlinkSync(runLockPath(root)); }

/** Is a scheduled check due under the chosen schedule? Manual and launch checks always run. */
export function checkDue(settings, state, mode, nowMs = Date.now()) {
  if (mode !== 'scheduled') return true;
  const sched = SCHEDULES[settings.schedule] || SCHEDULES[DEFAULT_SETTINGS.schedule];
  if (sched.ms === null) return false;
  const last = Date.parse(state.lastCheckAt || '');
  return !Number.isFinite(last) || nowMs - last >= sched.ms - 30_000;
}

const SHA_RE = /^[a-f0-9]{7,40}$/;
/** Installed identity: last update receipt, else the packaged build manifest. A receipt describes the installation only
 * while the build it names is the one on disk; after a rollback or a hand-made copy it does not. */
export function installedIdentity(root) {
  const build = readJson(join(root, 'bridge', 'pwa', 'build.json')) || {};
  const receipt = readJson(join(root, 'logs', 'auto-update-receipt.json')) || {};
  let sha = null, source = null;
  const describesDisk = !receipt.uiBuild || !build.id || receipt.uiBuild === build.id;
  if (describesDisk && SHA_RE.test(receipt.sha || '')) { sha = receipt.sha; source = 'receipt'; }
  else if (SHA_RE.test(build.git || '')) { sha = build.git; source = 'build.json'; }
  return { sha, source, buildId: typeof build.id === 'string' ? build.id : null, version: typeof build.version === 'string' ? build.version : null, builtAt: typeof build.builtAt === 'string' ? build.builtAt : null };
}
