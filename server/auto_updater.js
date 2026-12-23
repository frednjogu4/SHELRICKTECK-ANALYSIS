/* Automatic background updater of the PC app.
 *
 * This is the timer and the status line. The work itself — newest GitHub main commit that passed its tests, SHA-256
 * check of every file, backup of code and data, health check, install, automatic rollback — is done by the existing
 * scripts/auto-local-update.mjs in its own process. Settings, journals, databases and credentials are never replaced.
 *
 * It works without any browser page being open. The schedule and the on/off switches in Settings → System updates apply.
 * Files are never replaced under a running trading service: an update found while the app runs is downloaded and
 * verified, and installs by itself at the next start. */
import { spawnUpdateCheck, updatesAvailability } from './lib/updatesapi.js';
import { SCHEDULES, checkDue, installedIdentity, readSettings, readState, runLockState } from './lib/updatestore.js';

const LOOK_MS = 60_000;

export function createAutoUpdater({ root, env = process.env, clock = Date.now, run = (mode) => spawnUpdateCheck(root, mode) } = {}) {
  const installed = installedIdentity(root); /* the build this process was started from */
  let timer = null, lastStart = 0, lastText = '';

  function status() {
    const avail = updatesAvailability(root, env), settings = readSettings(root), state = readState(root);
    const on = avail.available && settings.autoCheck, running = avail.available && runLockState(root).state === 'held';
    const staged = state.staged?.ok === true && state.staged.sha !== installed.sha ? state.staged : null, failed = ['ROLLED_BACK', 'ROLLBACK_NEEDS_ATTENTION', 'INSTALL_FAILED'].includes(state.lastInstall?.status);
    return { build: installed.buildId, update: {
      auto: on ? 'ON' : 'OFF', reason: avail.reason, install: settings.autoInstall, schedule: SCHEDULES[settings.schedule]?.label || null, scheduleMs: SCHEDULES[settings.schedule]?.ms ?? null,
      running, lastCheckAt: state.lastCheckAt || null, lastResult: state.lastCheck?.status || null,
      ready: on && staged ? { build: staged.buildId || null, installs: settings.autoInstall ? 'AT_NEXT_START' : 'SWITCHED_OFF' } : null,
      lastInstall: state.lastInstall ? { status: state.lastInstall.status, at: state.lastInstall.at } : null, attention: failed
    } };
  }
  function look() {
    const avail = updatesAvailability(root, env), now = clock();
    if (!avail.available || now - lastStart < 5 * LOOK_MS) return false;
    const settings = readSettings(root);
    if (!settings.autoCheck || runLockState(root).state === 'held' || !checkDue(settings, readState(root), 'scheduled', now)) return false;
    lastStart = now; run('scheduled');
    return true;
  }
  return {
    status, look,
    start(onChange = () => {}) {
      if (timer) return;
      timer = setInterval(() => { try { look(); const t = JSON.stringify(status()); if (t !== lastText) { lastText = t; onChange(); } } catch { /* tried again in a minute */ } }, LOOK_MS);
      timer.unref?.();
    },
    stop() { clearInterval(timer); timer = null; }
  };
}
