/*
 * Settings backups to Google Drive (PC-local app only).
 *
 * The PC app copies every Control Centre restore point, and the settings after every Save, into a folder that
 * Google Drive for Desktop keeps in sync (owner decision, Dec 2026: "Backup & Recovery always download or
 * save at Google Drive"; method: Google Drive for Desktop). This server only writes files into that folder; Drive
 * for Desktop uploads them. There is no Google sign-in here, and no Google credential ever reaches this code.
 *
 * The folder is, in this order:
 *   1. the one chosen in Settings › Backup & Recovery (kept in server/data/backup_drive.json, which updates keep);
 *   2. BACKUP_DRIVE_DIR in the server environment;
 *   3. found automatically: "My Drive" of Google Drive for Desktop (G:\My Drive, another drive letter, the mirrored
 *      %USERPROFILE%\My Drive, or ~/Library/CloudStorage/GoogleDrive-…/My Drive on a Mac), plus SHELRICKTECK-Backups.
 *
 * A backup is the Control Centre export (settings only: never passwords, API keys, tokens, positions or trading
 * history). Files with credential fields are refused. Each file is written to a temporary name, renamed, and read
 * back; it counts only when the bytes on disk match. Only files this module named are ever pruned.
 * When no folder can be written, the request fails and the page downloads the file to this computer instead.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isHostedRuntime } from './hostedguard.js';
import { BACKUP_FILE_RE, BACKUP_KIND, CREDENTIAL_FIELD_RE, MAX_BACKUP_BYTES, backupFileName } from './drivebackupname.js';

export { BACKUP_FILE_RE, MAX_BACKUP_BYTES, backupFileName };
export const DRIVE_SUBFOLDER = 'SHELRICKTECK-Backups';
export const DRIVE_SETTING_FILE = 'backup_drive.json';
/** server/data: the PC server's own data folder (kept by every update, never committed). */
export const DRIVE_DATA_DIR = fileURLToPath(new URL('../data', import.meta.url));
export const DEFAULT_KEEP = 200;
export const KEEP_RANGE = Object.freeze([10, 5000]);
const WRITES_PER_MINUTE = 30;
const EARLIEST = Date.UTC(2020, 0, 1);

export class DriveBackupError extends Error {
  constructor(code, status, message) { super(message); this.code = code; this.status = status; }
}

const realFs = {
  isDir(p) { try { return statSync(p).isDirectory(); } catch { return false; } },
  list(p) { try { return readdirSync(p); } catch { return []; } }
};

/** "My Drive" folders of Google Drive for Desktop that exist on this computer, most likely first. */
export function findDriveRoots({ platform = process.platform, home = homedir(), fsx = realFs } = {}) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const candidates = [];
  if (platform === 'win32') {
    /* Streaming mode mounts a drive (G: by default, the next free letter otherwise); mirror mode uses the profile. */
    for (const letter of 'GHIJKLMNOPQRSTUVWXYZDEF') candidates.push(`${letter}:\\My Drive`);
    if (home) candidates.push(p.join(home, 'My Drive'), p.join(home, 'Google Drive', 'My Drive'), p.join(home, 'Google Drive'));
  } else if (platform === 'darwin') {
    if (home) {
      const cloud = p.join(home, 'Library', 'CloudStorage');
      for (const name of fsx.list(cloud).filter((n) => /^GoogleDrive-/.test(n)).sort()) candidates.push(p.join(cloud, name, 'My Drive'));
    }
    candidates.push('/Volumes/GoogleDrive/My Drive');
    if (home) candidates.push(p.join(home, 'Google Drive', 'My Drive'), p.join(home, 'Google Drive'));
  }
  return candidates.filter((c) => fsx.isDir(c));
}

/** Whether a path looks like it is inside Google Drive (a hint for the page; any folder may be chosen). */
export function looksLikeDrive(folder) {
  return /(^|[\\/])(My Drive|Google Drive|GoogleDrive-[^\\/]*)([\\/]|$)/i.test(String(folder || ''));
}

function cleanFolder(raw, p) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().replace(/^"(.*)"$/, '$1');
  if (!s || s.length > 400 || /[\u0000-\u001f]/.test(s) || !p.isAbsolute(s)) return null;
  return p.resolve(s);
}

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

export function createDriveBackup({
  dataDir, env = process.env, platform = process.platform, home = homedir(), fsx = realFs, now = () => Date.now(),
  hosted = isHostedRuntime(env)
} = {}) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const settingPath = dataDir ? path.join(dataDir, DRIVE_SETTING_FILE) : null;
  const keepEnv = Number(env.BACKUP_DRIVE_KEEP);
  const keep = Number.isInteger(keepEnv) && keepEnv >= KEEP_RANGE[0] && keepEnv <= KEEP_RANGE[1] ? keepEnv : DEFAULT_KEEP;
  let lastWrite = null;

  function readSetting() {
    if (!settingPath || !existsSync(settingPath)) return null;
    try { const doc = JSON.parse(readFileSync(settingPath, 'utf8')); return cleanFolder(doc && doc.folder, p); } catch { return null; }
  }

  /** The folder backups go to now, and where that choice came from. */
  function target() {
    const chosen = readSetting();
    if (chosen) return { folder: chosen, source: 'setting', driveRoot: null };
    const fromEnv = cleanFolder(env.BACKUP_DRIVE_DIR, p);
    if (fromEnv) return { folder: fromEnv, source: 'env', driveRoot: null };
    const [root] = findDriveRoots({ platform, home, fsx });
    if (root) return { folder: p.join(root, DRIVE_SUBFOLDER), source: 'auto', driveRoot: root };
    return { folder: null, source: null, driveRoot: null };
  }

  function backupFiles(folder) {
    return fsx.list(folder).filter((n) => BACKUP_FILE_RE.test(n)).sort();
  }

  function status() {
    const base = { schema: 'shelricktech-drive-backup-v1', hosted, keep, checkedAt: new Date(now()).toISOString(), lastWrite };
    if (hosted) return { ...base, available: false, source: null, folder: null, driveRoot: null, ready: false, exists: false, looksLikeDrive: false, files: 0, latest: null, reason: 'This is the hosted server. Google Drive backups are made by the PC app; the website downloads each backup to your computer instead.' };
    const t = target();
    if (!t.folder) return { ...base, available: true, ...t, ready: false, exists: false, looksLikeDrive: false, files: 0, latest: null, reason: 'No Google Drive folder was found on this computer. Install Google Drive for Desktop and sign in, or choose the folder below. Until then each backup is downloaded to this computer.' };
    const exists = fsx.isDir(t.folder), parentOk = fsx.isDir(p.dirname(t.folder));
    const files = exists ? backupFiles(t.folder) : [];
    let latest = null;
    if (files.length) {
      const name = files[files.length - 1];
      try { const st = statSync(p.join(t.folder, name)); latest = { name, bytes: st.size, at: new Date(st.mtimeMs).toISOString() }; } catch { latest = { name, bytes: null, at: null }; }
    }
    const ready = exists || parentOk;
    return {
      ...base, available: true, ...t, ready, exists, looksLikeDrive: looksLikeDrive(t.folder), files: files.length, latest,
      reason: ready ? null : `The folder ${t.folder} cannot be reached (is Google Drive for Desktop running and signed in?). Until it can, each backup is downloaded to this computer.`
    };
  }

  /** Choose the folder (an absolute path whose parent exists), or null to go back to finding it automatically. */
  function setFolder(raw) {
    if (hosted) throw new DriveBackupError('NOT_AVAILABLE_HOSTED', 409, 'Google Drive backups are made by the PC app only.');
    if (!settingPath) throw new DriveBackupError('NO_DATA_DIR', 500, 'This server has no data folder to keep the choice in.');
    if (raw === null || raw === '') {
      try { if (existsSync(settingPath)) unlinkSync(settingPath); } catch { throw new DriveBackupError('SETTING_NOT_SAVED', 500, 'The choice could not be removed.'); }
      return status();
    }
    const folder = cleanFolder(raw, p);
    if (!folder) throw new DriveBackupError('INVALID_FOLDER', 400, 'Give the full path of a folder, for example G:\\My Drive\\SHELRICKTECK-Backups.');
    if (!fsx.isDir(p.dirname(folder))) throw new DriveBackupError('FOLDER_PARENT_MISSING', 400, `The folder ${p.dirname(folder)} does not exist on this computer.`);
    if (existsSync(folder) && !fsx.isDir(folder)) throw new DriveBackupError('NOT_A_FOLDER', 400, `${folder} is a file, not a folder.`);
    try {
      mkdirSync(path.dirname(settingPath), { recursive: true });
      writeFileSync(settingPath, JSON.stringify({ folder, setAt: new Date(now()).toISOString() }, null, 2));
    } catch { throw new DriveBackupError('SETTING_NOT_SAVED', 500, 'The choice could not be saved on this computer.'); }
    return status();
  }

  /** Write one backup. Resolves with what was written; throws DriveBackupError with an HTTP status otherwise. */
  function write({ tag, at, backup } = {}) {
    if (hosted) throw new DriveBackupError('NOT_AVAILABLE_HOSTED', 409, 'Google Drive backups are made by the PC app only.');
    const when = Number(at);
    if (!Number.isFinite(when) || when < EARLIEST || when > now() + 86_400_000) throw new DriveBackupError('INVALID_BACKUP', 400, 'The backup has no valid time.');
    let name;
    try { name = backupFileName(tag, when); } catch { throw new DriveBackupError('INVALID_BACKUP', 400, 'The backup has no valid restore point id.'); }
    if (!backup || typeof backup !== 'object' || Array.isArray(backup) || backup.kind !== BACKUP_KIND) throw new DriveBackupError('NOT_A_BACKUP', 400, 'This is not a SHELRICKTECK settings backup.');
    /* Written as the Control Centre's own export is (two-space JSON), so the file imports in Settings › Export & import. */
    const text = JSON.stringify(backup, null, 2);
    const bytes = Buffer.from(text, 'utf8');
    if (bytes.length > MAX_BACKUP_BYTES) throw new DriveBackupError('BACKUP_TOO_LARGE', 413, `The backup is larger than ${MAX_BACKUP_BYTES / 1000} KB.`);
    if (CREDENTIAL_FIELD_RE.test(text)) throw new DriveBackupError('CREDENTIAL_FIELDS', 422, 'The backup contains credential fields; credentials are never backed up.');

    const t = target();
    if (!t.folder) throw new DriveBackupError('DRIVE_FOLDER_NOT_FOUND', 409, 'No Google Drive folder was found on this computer.');
    if (!fsx.isDir(t.folder)) {
      if (!fsx.isDir(p.dirname(t.folder))) throw new DriveBackupError('DRIVE_FOLDER_NOT_FOUND', 409, `The folder ${t.folder} cannot be reached.`);
      try { mkdirSync(t.folder); } catch { throw new DriveBackupError('DRIVE_FOLDER_NOT_WRITABLE', 409, `The folder ${t.folder} could not be created.`); }
    }
    const file = p.join(t.folder, name), digest = sha256(bytes);
    const finish = (existing) => {
      const pruned = prune(t.folder);
      lastWrite = { at: new Date(now()).toISOString(), file: name, folder: t.folder, ok: true, bytes: bytes.length, sha256: digest };
      return { ok: true, file: name, folder: t.folder, source: t.source, bytes: bytes.length, sha256: digest, existing, pruned, looksLikeDrive: looksLikeDrive(t.folder) };
    };
    if (existsSync(file)) {
      let same = false;
      try { same = sha256(readFileSync(file)) === digest; } catch { same = false; }
      if (same) return finish(true);
      throw new DriveBackupError('BACKUP_EXISTS', 409, `${name} already exists with different content.`);
    }
    const tmp = p.join(t.folder, `.${name}.${process.pid}.${now()}.tmp`);
    try {
      writeFileSync(tmp, bytes, { flag: 'wx' });
      renameSync(tmp, file);
    } catch {
      try { unlinkSync(tmp); } catch { /* not there */ }
      lastWrite = { at: new Date(now()).toISOString(), file: name, folder: t.folder, ok: false, error: 'WRITE_FAILED' };
      throw new DriveBackupError('DRIVE_FOLDER_NOT_WRITABLE', 409, `The backup could not be written to ${t.folder}.`);
    }
    let back = null;
    try { back = readFileSync(file); } catch { back = null; }
    if (!back || sha256(back) !== digest) {
      try { unlinkSync(file); } catch { /* best effort */ }
      lastWrite = { at: new Date(now()).toISOString(), file: name, folder: t.folder, ok: false, error: 'VERIFY_FAILED' };
      throw new DriveBackupError('VERIFY_FAILED', 500, 'The backup did not read back identically and was removed.');
    }
    return finish(false);
  }

  /** Keep the newest `keep` backups this module named; older ones go (to the Drive trash, when Drive syncs it). */
  function prune(folder) {
    const files = backupFiles(folder);
    const extra = files.slice(0, Math.max(0, files.length - keep));
    let removed = 0;
    for (const name of extra) { try { unlinkSync(p.join(folder, name)); removed++; } catch { /* left for next time */ } }
    return removed;
  }

  return { status, setFolder, write, target, keep, hosted };
}

/** Routes (behind localSecurity, like every /api route of the PC server). */
export function mountDriveBackupApi(app, service) {
  const writes = [];
  const fail = (res, e) => {
    if (e instanceof DriveBackupError) return res.status(e.status).json({ ok: false, error: e.code, detail: e.message });
    return res.status(500).json({ ok: false, error: 'BACKUP_FAILED', detail: 'The backup could not be written.' });
  };
  app.get('/api/backup/drive', (_req, res) => { res.set('Cache-Control', 'no-store'); res.json(service.status()); });
  app.post('/api/backup/drive/folder', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    if (!Object.hasOwn(b, 'folder') || (b.folder !== null && typeof b.folder !== 'string')) return res.status(400).json({ ok: false, error: 'INVALID_FOLDER', detail: 'Send { "folder": "<full path>" } or { "folder": null }.' });
    try { res.json({ ok: true, status: service.setFolder(b.folder) }); } catch (e) { fail(res, e); }
  });
  app.post('/api/backup/drive', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const t = Date.now();
    while (writes.length && t - writes[0] > 60_000) writes.shift();
    if (writes.length >= WRITES_PER_MINUTE) return res.status(429).set('Retry-After', '60').json({ ok: false, error: 'BACKUP_RATE_LIMITED', detail: 'Too many backups in one minute.' });
    writes.push(t);
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    try { res.json(service.write({ tag: b.tag, at: b.at, backup: b.backup })); } catch (e) { fail(res, e); }
  });
}
