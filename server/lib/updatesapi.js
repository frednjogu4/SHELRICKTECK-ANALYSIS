/*
 * Settings → System updates (local installation only). Mounted behind
 * localSecurity: every route needs the local token or the same-origin local
 * session. Reads the records kept by scripts/auto-local-update.mjs, changes
 * the automatic-update settings (validated, audited), and can start one
 * check run. It never installs while the API itself is running: the updater
 * refuses to replace files while any local service is up, so a verified
 * update is staged and installs at the next app start (or while it is closed).
 */
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isHostedRuntime } from './hostedguard.js';
import { DEFAULT_SETTINGS, MANDATORY_STEPS, SCHEDULES, installedIdentity, readHistory, readSettings, readState, runLockState, writeSettings } from './updatestore.js';

export const INSTALL_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));

export function updatesAvailability(root = INSTALL_ROOT, env = process.env) {
  if (isHostedRuntime(env)) return { available: false, reason: 'This is the hosted server; automatic updates apply to the Windows installation only.' };
  if (env.AURUM_UPDATE_SANDBOX === '1') return { available: false, reason: 'Update health-check sandbox.' };
  const need = ['package.json', 'bridge/mt5_bridge.py', 'scripts/auto-local-update.mjs'];
  const missing = need.filter((f) => !existsSync(join(root, ...f.split('/'))));
  if (missing.length || !(existsSync(join(root, 'START_ALL_LOCAL.bat')) || existsSync(join(root, 'START_LOCAL_MARKET_COMMAND_CENTRE.bat')))) return { available: false, reason: 'Not a complete local installation.' };
  return { available: true, reason: null };
}

function backupCount(root) {
  try { return readdirSync(join(root, 'backups'), { withFileTypes: true }).filter((d) => d.isDirectory() && d.name.startsWith('backup-')).length; } catch { return 0; }
}

export function updatesStatus(root = INSTALL_ROOT, env = process.env) {
  const avail = updatesAvailability(root, env);
  const base = { schema: 'shelricktech-system-updates-v1', ...avail, schedules: Object.entries(SCHEDULES).map(([id, s]) => ({ id, label: s.label })), mandatory: MANDATORY_STEPS.map(([id, label]) => ({ id, label })) };
  if (!avail.available) return { ...base, settings: { ...DEFAULT_SETTINGS }, installed: null, state: {}, history: { entries: [], verified: true, total: 0 } };
  return {
    ...base,
    installed: installedIdentity(root),
    settings: readSettings(root),
    state: readState(root),
    history: readHistory(root, { limit: 50 }),
    backups: backupCount(root),
    running: runLockState(root).state === 'held',
    platform: process.platform
  };
}

/** Starts one updater run in its own process. The updater applies the saved schedule and switches itself. */
export function spawnUpdateCheck(root, mode) {
  const child = spawn(process.execPath, [join(root, 'scripts', 'auto-local-update.mjs'), '--target', root, '--mode', mode], { cwd: root, detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => {});
  child.unref();
}

export function mountUpdatesApi(app, { root = INSTALL_ROOT, env = process.env, spawnCheck = null } = {}) {
  const lastCheck = new Map();
  app.get('/api/system/updates', (_req, res) => { res.set('Cache-Control', 'no-store'); res.json(updatesStatus(root, env)); });
  app.post('/api/system/updates/settings', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!updatesAvailability(root, env).available) return res.status(409).json({ error: 'UPDATES_NOT_AVAILABLE' });
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const patch = {};
    for (const k of ['autoCheck', 'autoDownload', 'autoInstall']) if (Object.hasOwn(b, k)) { if (typeof b[k] !== 'boolean') return res.status(400).json({ error: 'INVALID_SETTING', field: k }); patch[k] = b[k]; }
    if (Object.hasOwn(b, 'schedule')) { if (!Object.hasOwn(SCHEDULES, b.schedule)) return res.status(400).json({ error: 'INVALID_SETTING', field: 'schedule' }); patch.schedule = b.schedule; }
    const out = writeSettings(root, patch, 'settings-panel');
    res.json({ ok: true, ...out });
  });
  app.post('/api/system/updates/check', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!updatesAvailability(root, env).available) return res.status(409).json({ error: 'UPDATES_NOT_AVAILABLE' });
    if (runLockState(root).state === 'held') return res.status(409).json({ error: 'UPDATE_RUN_IN_PROGRESS' });
    const mode = req.body?.mode === undefined ? 'now' : req.body.mode;
    if (mode !== 'now' && mode !== 'scheduled') return res.status(400).json({ error: 'INVALID_CHECK_MODE' });
    const now = Date.now(), previous = lastCheck.get(mode) || 0;
    if (now - previous < 60_000) return res.status(429).set('Retry-After', '60').json({ error: 'CHECK_RATE_LIMITED' });
    lastCheck.set(mode, now);
    const run = spawnCheck || ((selectedMode) => spawnUpdateCheck(root, selectedMode));
    try { run(mode); } catch { return res.status(500).json({ error: 'CHECK_NOT_STARTED' }); }
    res.status(202).json({ ok: true, started: true, mode, note: mode === 'scheduled'
      ? 'Scheduled check requested. The saved cadence and automatic-update settings are enforced by the updater.'
      : 'Checking GitHub. While the app runs, a verified update is downloaded and staged; it installs the next time the app starts.' });
  });
}
