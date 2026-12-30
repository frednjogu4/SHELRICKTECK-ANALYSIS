/**
 * Bounded asynchronous work for the read-only analysis surfaces (Signal Analyzer, seven-timeframe
 * engine, hosted scanner, PC scanner). Nothing here retries an order or touches a broker: these are
 * deadlines, backoff delays and bounded batches for READ requests only.
 *
 * - withDeadline: a task that has not settled by its deadline rejects with code DEADLINE_EXCEEDED, so a
 *   provider that never answers cannot hold a page in "Analyzing…" forever. The timer is always cleared.
 * - retryDelayMs: exponential backoff for the next automatic attempt after consecutive failures, capped.
 * - mapBounded: run at most `limit` tasks at once; every item gets its own settled result, so one
 *   failed market never discards the results of the others.
 */

export const DEADLINE_CODE = 'DEADLINE_EXCEEDED';

/** A rejected deadline is distinguishable from a provider error. */
export function deadlineError(label, ms) {
  const seconds = Math.max(1, Math.round(Number(ms) / 1000));
  return Object.assign(new Error(`${label || 'The request'} did not answer within ${seconds} s.`), { code: DEADLINE_CODE, deadlineMs: Number(ms) });
}

export const isDeadlineError = error => Boolean(error && error.code === DEADLINE_CODE);

/**
 * Settle `task` (a promise or a function returning one; a synchronous throw becomes a rejection) or
 * reject at `ms`. `ms` <= 0 or non-finite means no deadline (the task is still wrapped so a synchronous
 * throw cannot escape).
 */
export function withDeadline(task, ms, label = 'The request', timers = {}) {
  const set = timers.setTimeout || globalThis.setTimeout.bind(globalThis);
  const clear = timers.clearTimeout || globalThis.clearTimeout.bind(globalThis);
  const work = Promise.resolve().then(() => (typeof task === 'function' ? task() : task));
  const limit = Number(ms);
  if (!Number.isFinite(limit) || limit <= 0) return work;
  let timer = null;
  const deadline = new Promise((_, reject) => { timer = set(() => reject(deadlineError(label, limit)), limit); });
  return Promise.race([work, deadline]).finally(() => { if (timer !== null) clear(timer); });
}

/**
 * Delay before the next automatic attempt after `failures` consecutive failures (1 → base, 2 → 2×base…),
 * never above `maxMs`. Zero failures means the normal cadence (`maxMs`).
 */
export function retryDelayMs(failures, baseMs = 5000, maxMs = 60000) {
  const n = Math.max(0, Math.floor(Number(failures) || 0));
  if (n === 0) return maxMs;
  return Math.min(maxMs, baseMs * 2 ** Math.min(n - 1, 16));
}

/**
 * Map `items` through `fn` with at most `limit` running at once. Resolves to one
 * {status:'fulfilled',value} | {status:'rejected',reason} per item, in input order. Never rejects.
 */
export async function mapBounded(items, limit, fn) {
  const list = Array.isArray(items) ? items : [];
  const out = new Array(list.length);
  const width = Math.max(1, Math.min(list.length || 1, Math.floor(Number(limit) || 1)));
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const index = next++;
      try { out[index] = { status: 'fulfilled', value: await fn(list[index], index) }; }
      catch (reason) { out[index] = { status: 'rejected', reason }; }
    }
  };
  await Promise.all(Array.from({ length: width }, worker));
  return out;
}
