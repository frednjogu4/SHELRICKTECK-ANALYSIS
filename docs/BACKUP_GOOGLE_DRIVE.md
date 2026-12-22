# Settings backups to Google Drive

**Settings › Backup & Recovery** copies every settings backup off the browser:

| When | What is copied |
|---|---|
| Every restore point (on the schedule, on **Create restore point now**, before every Save, and the safety point before a restore) | That restore point |
| After every **Save** | The settings just saved |
| **Back up now** | The current settings |

## Where the copy goes

- **PC app (`http://127.0.0.1:8788/app`).** The PC server writes the file into your Google Drive folder. **Google Drive for Desktop** uploads it. The app has no Google sign-in, and no Google credential is stored anywhere.
- **The Drive folder can't be reached** (Drive for Desktop not installed, not signed in, or the drive not mounted), or the PC server is down: the same file is **downloaded to this computer**. Backup & Recovery shows the reason, and the audit log records a warning.
- **The website (Cloudflare).** Every backup is downloaded to this computer. Google Drive copies are made only by the PC app.

The first time this happens, your browser may ask whether the site may download several files. Allow it, or the downloads are blocked.

## The folder

The app uses the first of these that applies:

1. **A folder you choose** in Backup & Recovery › *Google Drive folder*. The choice is kept in `server/data/backup_drive.json`, which updates keep.
2. **`BACKUP_DRIVE_DIR`** in the PC server's environment.
3. **Found automatically:** "My Drive" of Google Drive for Desktop, plus `SHELRICKTECK-Backups`:
   - Windows: `G:\My Drive` (or another drive letter), or `%USERPROFILE%\My Drive` in mirror mode;
   - macOS: `~/Library/CloudStorage/GoogleDrive-<account>/My Drive`.

`SHELRICKTECK-Backups` is created on the first backup, inside a folder that already exists. A folder whose path doesn't contain "My Drive" or "Google Drive" is still used, but the page warns that it may not be uploaded.

## The files

- Names look like `shelricktech-settings-20261223-084512Z-RP-MJ1K2L3.json` (a restore point) or `…-SAVED.json` (after a Save). The time is UTC, so the names sort in order.
- Each file is the Control Centre export: **settings only**. It never contains passwords, API keys, tokens, positions or trading history, and the server refuses files with credential fields.
- To restore one, use Backup & Recovery › **Import settings**. The import is validated and staged; you review it and press Save.
- Each file is written to a temporary name, renamed, then read back; it counts only when the bytes match.
- The newest 200 are kept (set `BACKUP_DRIVE_KEEP`, 10–5000). Older ones are deleted, and Drive keeps deleted files in its trash for 30 days. Only files with this naming pattern are ever deleted.

## Routes (PC server, behind its local security)

| Route | Purpose |
|---|---|
| `GET /api/backup/drive` | Where backups go, whether that folder can be reached, how many backups it holds |
| `POST /api/backup/drive` `{ tag, at, backup }` | Write one backup. If refused, the page downloads it instead |
| `POST /api/backup/drive/folder` `{ folder }` | Choose the folder (`null`: find it automatically) |

The hosted server (Render) answers `available: false` and never writes.
