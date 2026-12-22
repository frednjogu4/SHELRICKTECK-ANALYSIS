/*
 * Names of the settings backup files copied to Google Drive (server/lib/drivebackup.js) or, when Drive
 * cannot be reached, downloaded by the browser (src/drivebackup.js). No Node imports: the page bundles
 * this file too, so both sides name a backup the same way.
 *
 *   shelricktech-settings-20261223-084512Z-RP-MJ1K2L3.json   a restore point
 *   shelricktech-settings-20261223-084513Z-SAVED.json        the settings just saved
 *
 * The timestamp is UTC, so the names sort in the order the backups were made.
 */
export const BACKUP_FILE_PREFIX = 'shelricktech-settings-';
export const BACKUP_TAG_RE = /^(RP-[A-Z0-9]{4,16}|SAVED)$/;
export const BACKUP_FILE_RE = /^shelricktech-settings-\d{8}-\d{6}Z-(RP-[A-Z0-9]{4,16}|SAVED)\.json$/;
/** The largest backup accepted (the Control Centre import accepts files up to 400 KB). */
export const MAX_BACKUP_BYTES = 400_000;
/** The export kind the Control Centre writes and imports (src/controlcentre/runtime.ts exportJson). */
export const BACKUP_KIND = 'shelricktech-control-centre-export';
/** A backup never carries credentials; the Control Centre import refuses files with these fields too. */
export const CREDENTIAL_FIELD_RE = /"(password|apiKey|secret|token)"\s*:/i;

const two = (n) => String(n).padStart(2, '0');

/** The file name for a backup made at `atMs` (epoch milliseconds) with `tag` (a restore point id, or SAVED). */
export function backupFileName(tag, atMs) {
  const t = String(tag || '');
  const at = Number(atMs);
  if (!BACKUP_TAG_RE.test(t)) throw new Error('INVALID_BACKUP_TAG');
  if (!Number.isFinite(at) || at <= 0) throw new Error('INVALID_BACKUP_TIME');
  const d = new Date(at);
  const stamp = `${d.getUTCFullYear()}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}-${two(d.getUTCHours())}${two(d.getUTCMinutes())}${two(d.getUTCSeconds())}Z`;
  return `${BACKUP_FILE_PREFIX}${stamp}-${t}.json`;
}
