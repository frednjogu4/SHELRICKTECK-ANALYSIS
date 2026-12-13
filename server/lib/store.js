/* ================================================================
 * AURUM — file-backed store (Phase 1 skipped: no Supabase yet)
 *
 * Same shape as the SQL schema so a repository swap to Supabase later
 * is mechanical: signals (with one ACTIVE row per user/symbol/timeframe,
 * 5-min TTL) and ai_usage (per-day budget accounting).
 * Atomic writes; last 500 signals / 2000 usage rows retained.
 * ================================================================ */

import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync } from 'fs';
import { dirname, join } from 'path';

const SIGNAL_CAP = 500;
const USAGE_CAP = 2000;
export const SIGNAL_TTL_MS = 5 * 60 * 1000;

export function todayKey(d = new Date()) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

export function createStore(filePath = join(process.cwd(), 'server', 'data', 'store.json')) {
  const data = { signals: [], usage: [] };

  if (existsSync(filePath)) {
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
      if (!parsed || typeof parsed!=='object' || (parsed.signals!=null&&!Array.isArray(parsed.signals)) || (parsed.usage!=null&&!Array.isArray(parsed.usage))) throw new Error('invalid store structure');
      if (Array.isArray(parsed.signals)) data.signals = parsed.signals;
      if (Array.isArray(parsed.usage)) data.usage = parsed.usage;
    } catch (e) {
      throw new Error('Local data store could not be read safely. Original file was not changed. Back it up and restore a verified copy before restarting.');
    }
  }

  let saveTimer = null;
  function save() {
    mkdirSync(dirname(filePath), { recursive: true });
    const tmp = filePath + '.tmp';
    writeFileSync(tmp, JSON.stringify(data));
    renameSync(tmp, filePath);
  }
  function saveSoon() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => { saveTimer = null; save(); }, 250);
    if (saveTimer.unref) saveTimer.unref();
  }

  return {
    /* ---------- signals ---------- */
    getActive(user, symbol, now = Date.now()) {
      return data.signals.find(
        (s) => s.user === user && s.symbol === symbol && s.active &&
          now - Date.parse(s.created_at) < SIGNAL_TTL_MS
      ) || null;
    },
    addSignal(rec) {
      const row = Object.assign({ id: 'sig_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7) }, rec);
      // enforce one ACTIVE row per user/symbol/timeframe
      for (const s of data.signals) {
        if (s.active && s.user === row.user && s.symbol === row.symbol && s.timeframe === row.timeframe) s.active = false;
      }
      data.signals.unshift(row);
      if (data.signals.length > SIGNAL_CAP) data.signals.length = SIGNAL_CAP;
      save();
      return row;
    },
    listSignals({ user, limit = 20 } = {}) {
      return data.signals.filter((s) => !user || s.user === user).slice(0, limit);
    },

    /* ---------- usage / budget ---------- */
    recordUsage(u) {
      const row = Object.assign({ id: 'u_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), created_at: new Date().toISOString(), day: todayKey() }, u);
      data.usage.unshift(row);
      if (data.usage.length > USAGE_CAP) data.usage.length = USAGE_CAP;
      save();
      return row;
    },
    usageToday(user, day = todayKey()) {
      return data.usage.filter((u) => {
        if (user && u?.user !== user) return false;
        // Legacy rows have created_at but no day. Read them without a migration
        // or rewrite; an unknown accounting day must never waive budget history.
        const parsed = new Date(typeof u?.created_at === 'string' && u.created_at.trim() ? u.created_at : NaN);
        const key = u?.day || (Number.isFinite(parsed.getTime()) ? todayKey(parsed) : null);
        const calendar = typeof key === 'string' ? new Date(key + 'T00:00:00Z') : new Date(NaN);
        if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(key) || !Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0,10) !== key) {
          throw Object.assign(new Error('Usage accounting date is unverifiable; preserve the original store and review a backup.'), {code:'STORE_USAGE_DATE_UNVERIFIABLE'});
        }
        return key === day;
      });
    },
    statsToday(user, day = todayKey()) {
      const rows = this.usageToday(user, day);
      return {
        calls: rows.length,
        tokens_in: rows.reduce((s, u) => s + (u.tokens_in || 0), 0),
        tokens_out: rows.reduce((s, u) => s + (u.tokens_out || 0), 0),
        cost: Math.round(rows.reduce((s, u) => s + (u.cost || 0), 0) * 10000) / 10000,
        day
      };
    },

    /* ---------- lifecycle ---------- */
    flush() { if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; } save(); },
    _data: data
  };
}
