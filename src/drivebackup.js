/*
 * Settings › Backup & Recovery: where each backup goes after the browser has made it.
 *
 *   PC app (this page is served by the PC):  POST /api/backup/drive → the PC server writes the file into the
 *     Google Drive for Desktop folder (server/lib/drivebackup.js), and Drive uploads it.
 *   Drive cannot be reached, or the website:  the same file is downloaded to this computer, and the result says so.
 *
 * The Control Centre runtime (src/controlcentre/runtime.ts) calls save() for every restore point and after every
 * Save; it has no network access of its own. Settings only: the backup is the Control Centre export, which never
 * holds passwords, API keys, tokens, positions or trading history.
 */
import { backupFileName } from '../server/lib/drivebackupname.js';

const short = (v, n = 200) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').slice(0, n);

/**
 * @param {{ api: (path: string, opts?: object) => Promise<Response>, hosted: () => boolean,
 *           download: (name: string, text: string, type: string) => void }} deps
 */
export function createDriveBackupClient({ api, hosted, download }) {
  async function call(path, opts) {
    const r = await api(path, { timeoutMs: 15000, ...opts });
    let data = null;
    try { data = await r.json(); } catch { data = null; }
    return { ok: !!r.ok, status: Number(r.status) || 0, data };
  }

  /** What the PC server reports about the Drive folder; null when it cannot be asked (website, server down). */
  async function status() {
    if (hosted()) return null;
    try { const r = await call('/api/backup/drive'); return r.ok && r.data && typeof r.data === 'object' ? r.data : null; }
    catch { return null; }
  }

  /** Choose the Drive folder (full path), or null to find Google Drive automatically again. */
  async function setFolder(folder) {
    if (hosted()) return { ok: false, error: 'The Google Drive folder is chosen in the PC app.', status: null };
    try {
      const r = await call('/api/backup/drive/folder', { method: 'POST', body: { folder } });
      if (r.ok && r.data && r.data.ok) return { ok: true, error: null, status: r.data.status || null };
      return { ok: false, error: short((r.data && (r.data.detail || r.data.error)) || `HTTP ${r.status || 'no response'}`), status: null };
    } catch (e) { return { ok: false, error: short(e && e.message || e), status: null }; }
  }

  /**
   * Save one backup: to Google Drive through the PC, else as a download.
   * Resolves (never rejects) with { ok, where: 'drive' | 'download' | 'none', file, folder, detail }.
   */
  async function save({ tag, at, text }) {
    let name;
    try { name = backupFileName(tag, at); } catch { return { ok: false, where: 'none', file: null, folder: null, detail: 'The backup has no valid name.' }; }
    let why = 'This is the website: Google Drive backups are made by the PC app.';
    if (!hosted()) {
      try {
        const r = await call('/api/backup/drive', { method: 'POST', body: { tag, at, backup: JSON.parse(text) } });
        if (r.ok && r.data && r.data.ok) {
          const d = r.data;
          return { ok: true, where: 'drive', file: short(d.file, 120), folder: short(d.folder, 400), detail: `Saved to ${short(d.folder, 300)}${d.looksLikeDrive ? '' : ' (this folder does not look like Google Drive)'}` };
        }
        why = short((r.data && (r.data.detail || r.data.error)) || `The PC server answered HTTP ${r.status || 'no response'}.`);
      } catch (e) { why = `The PC server could not be reached (${short(e && e.message || e, 100)}).`; }
    }
    try {
      download(name, text, 'application/json');
      return { ok: true, where: 'download', file: name, folder: null, detail: `Downloaded to this computer. Google Drive: ${why}` };
    } catch (e) {
      return { ok: false, where: 'none', file: name, folder: null, detail: `Not saved to Google Drive (${why}) and the download failed (${short(e && e.message || e, 100)}).` };
    }
  }

  return { status, setFolder, save };
}
