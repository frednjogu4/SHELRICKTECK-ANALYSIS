/** Single-owner, fsynced snapshot journal for sniper-loop-v1.
 * Crash leaves the ownership marker intact. Never auto-steal a stale marker: reconcile
 * broker positions/intents before an operator removes it. Keep this file under private data/.
 */
import { openSync, closeSync, readFileSync, writeSync, fsyncSync, existsSync, statSync, unlinkSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function createSniperLoopJournal(path, { maxBytes = 10_000_000 } = {}) {
  let lock = null, loaded = false, closed = false;
  const lockPath = path + '.owner';
  function acquire() {
    if (closed) throw new Error('JOURNAL_CLOSED');
    if (lock !== null) return;
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    // Exclusive creation is process-safe; a timer/PID check must never steal ownership.
    lock = openSync(lockPath, 'wx', 0o600);
    try { writeSync(lock, JSON.stringify({ pid: process.pid })); fsyncSync(lock); }
    catch (e) { closeSync(lock); lock = null; /* retain uncertain marker */ throw e; }
  }
  return {
    load() {
      acquire();
      if (loaded) throw new Error('JOURNAL_ALREADY_LOADED');
      loaded = true;
      if (!existsSync(path)) return null;
      if (statSync(path).size > maxBytes) throw new Error('JOURNAL_FULL');
      const text = readFileSync(path, 'utf8');
      if (!text || !text.endsWith('\n')) throw new Error('JOURNAL_TORN_WRITE');
      const rows = text.trimEnd().split('\n').map(line => JSON.parse(line));
      return rows.at(-1);
    },
    save(snapshot) {
      acquire();
      if (!loaded) throw new Error('JOURNAL_NOT_LOADED');
      const line = JSON.stringify(snapshot, (_key, value) => {
        if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('JOURNAL_NONFINITE_VALUE');
        return value;
      }) + '\n';
      if ((existsSync(path) ? statSync(path).size : 0) + Buffer.byteLength(line) > maxBytes) throw new Error('JOURNAL_FULL');
      const fd = openSync(path, 'a', 0o600);
      try {
        const bytes = Buffer.from(line); let offset = 0;
        while (offset < bytes.length) offset += writeSync(fd, bytes, offset, bytes.length - offset);
        fsyncSync(fd); // Failure is propagated: never authorize a broker send on failed persistence.
      } finally { closeSync(fd); }
    },
    close() {
      if (closed) return;
      closed = true;
      if (lock !== null) { closeSync(lock); lock = null; unlinkSync(lockPath); }
    }
  };
}
