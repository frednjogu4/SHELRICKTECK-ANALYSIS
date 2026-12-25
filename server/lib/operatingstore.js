import { chmodSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const OPERATING_DEFAULTS = Object.freeze({
  main: true, marketAnalysis: true, monitoring: true, tradeAdvisor: true,
  scout: true, trend: true, brain: true, risk: true, size: true, exit: true,
  hunt: true, mt5Connection: true, demoExecution: true, liveExecution: false,
});
export const OPERATING_FEATURES = Object.freeze(Object.keys(OPERATING_DEFAULTS));
export const OPERATING_DATABASE = fileURLToPath(new URL('../data/operating-mode.sqlite', import.meta.url));
const clone = value => JSON.parse(JSON.stringify(value));
const clean = (value, fallback) => Object.fromEntries(OPERATING_FEATURES.map(key => [key, typeof value?.[key] === 'boolean' ? value[key] : fallback[key]]));

/** Private, installation-wide settings. No browser state, account credentials or API secrets are stored here. */
export function openOperatingStore(path = OPERATING_DATABASE, { now = Date.now } = {}) {
  const DatabaseSync = process.getBuiltinModule?.('node:sqlite')?.DatabaseSync;
  if (!DatabaseSync) throw Object.assign(Error('SQLITE_UNAVAILABLE'), { code: 'SQLITE_UNAVAILABLE' });
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  let db;
  try {
    db = new DatabaseSync(path);
    if (path !== ':memory:') chmodSync(path, 0o600);
    db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
    if (db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw Error('OPERATING_DATABASE_INTEGRITY_FAILED');
    const version = Number(db.prepare('PRAGMA user_version').get().user_version);
    if (version > 1) throw Error('OPERATING_DATABASE_VERSION_UNSUPPORTED');
    db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS evidence (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
      PRAGMA user_version=1; COMMIT;`);
    if (!db.prepare('SELECT 1 FROM settings WHERE id=1').get()) {
      db.prepare('INSERT INTO settings VALUES(1,1,?,?)').run(now(), JSON.stringify(OPERATING_DEFAULTS));
    }
    const read = () => {
      const row = db.prepare('SELECT revision,updated_at,payload FROM settings WHERE id=1').get();
      if (!row) throw Error('OPERATING_CONFIGURATION_UNAVAILABLE');
      const stored = JSON.parse(row.payload);
      return { revision: Number(row.revision), updatedAt: Number(row.updated_at), ...clean(stored, OPERATING_DEFAULTS), liveExecution: false };
    };
    return {
      kind: 'sqlite', get: read,
      configure(patch, expectedRevision) {
        if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw Object.assign(Error('INVALID_OPERATING_CONFIGURATION'), { code: 'INVALID_OPERATING_CONFIGURATION' });
        if (Object.keys(patch).some(key => !OPERATING_FEATURES.includes(key))) throw Object.assign(Error('UNKNOWN_OPERATING_SETTING'), { code: 'UNKNOWN_OPERATING_SETTING' });
        if (Object.entries(patch).some(([key, value]) => typeof value !== 'boolean' || (key === 'liveExecution' && value !== false))) throw Object.assign(Error('LIVE_EXECUTION_LOCKED'), { code: 'LIVE_EXECUTION_LOCKED' });
        db.exec('BEGIN IMMEDIATE');
        try {
          const old = read();
          if (expectedRevision !== undefined && (!Number.isInteger(expectedRevision) || expectedRevision !== old.revision)) throw Object.assign(Error('OPERATING_CONFIGURATION_CONFLICT'), { code: 'OPERATING_CONFIGURATION_CONFLICT' });
          const next = { ...old, ...patch, liveExecution: false };
          const revision = old.revision + 1, at = now();
          db.prepare('UPDATE settings SET revision=?,updated_at=?,payload=? WHERE id=1').run(revision, at, JSON.stringify(clean(next, OPERATING_DEFAULTS)));
          db.exec('COMMIT');
          return read();
        } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
      },
      getEvidence(id) { const row = db.prepare('SELECT payload FROM evidence WHERE id=?').get(String(id)); return row ? JSON.parse(row.payload) : null; },
      putEvidence(id, value) { db.prepare('INSERT INTO evidence VALUES(?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload').run(String(id), JSON.stringify(value)); },
      close() { db.close(); },
    };
  } catch (e) { try { db?.close(); } catch {} throw e; }
}

/** Hosted instances are read-only. Never imply a hosted default is durable or an execution authorization. */
export function createHostedOperatingStore({ now = Date.now } = {}) {
  let config = { revision: 1, updatedAt: now(), ...OPERATING_DEFAULTS };
  const evidence = new Map();
  return { kind: 'hosted-readonly', get: () => clone(config), configure: () => { throw Object.assign(Error('HOSTED_READ_ONLY'), { code: 'HOSTED_READ_ONLY' }); }, getEvidence: id => clone(evidence.get(id) || null), putEvidence: (id, value) => { evidence.set(id, clone(value)); }, close() {} };
}

export function operatingStorePath(env = process.env) { return env.AURUM_OPERATING_DATABASE || join(dirname(OPERATING_DATABASE), 'operating-mode.sqlite'); }
