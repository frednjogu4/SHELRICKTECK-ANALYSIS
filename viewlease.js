/**
 * viewlease.js — Disposal-safe async view lifecycle.
 *
 * Root cause of failures #543–#555: async work (history fetches, analysis,
 * news loads) completes AFTER its view was disposed (success / error /
 * replaced) and still renders, applies data or queues reloads against a
 * dead or superseded view.
 *
 * Pattern: every long-lived view owns a Lease. Every async continuation
 * must run inside `lease.run(...)`. On dispose() the lease is revoked:
 * pending continuations become no-ops, and any late native callback that
 * still fires is neutralised by the epoch check inside run().
 */

export class Lease {
  #epoch = 0;
  #disposed = false;
  #reason = null;

  /** True once dispose() has been called. Synchronous renders may check this. */
  get disposed() { return this.#disposed; }
  /** 'success' | 'error' | 'replaced' | custom — mirrors the acceptance cases. */
  get reason() { return this.#reason; }

  /**
   * Run `task` only if the lease is still live. `task` receives nothing;
   * it should close over the data it needs. Any throw is reported to
   * `onError` instead of escaping into a disposed view.
   */
  run(task, onError) {
    if (this.#disposed) return false;
    const epoch = this.#epoch;
    try {
      const result = task();
      if (result && typeof result.then === 'function') {
        result.catch((err) => {
          // Only report if this lease is still current — a superseded view's
          // rejection is noise, not a crash.
          if (!this.#disposed && epoch === this.#epoch) {
            (onError || console.error)('[lease] async task failed after completion', err);
          }
        });
      }
      return true;
    } catch (err) {
      if (!this.#disposed && epoch === this.#epoch) {
        (onError || console.error)('[lease] task threw', err);
      }
      return false;
    }
  }

  /** Dispose the view. Later run() calls are ignored. */
  dispose(reason = 'replaced') {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#reason = reason;
    this.#epoch += 1;
  }
}

/**
 * Helper for the common "fetch then render" shape:
 *
 *   const lease = new Lease();
 *   const data = await fetchHistory();
 *   lease.run(() => render(data));        // no-op if disposed meanwhile
 */
export async function guarded(lease, asyncWork, onError) {
  if (lease.disposed) return undefined;
  let result;
  try {
    result = await asyncWork();
  } catch (err) {
    if (!lease.disposed) (onError || console.error)('[lease] async work failed', err);
    return undefined;
  }
  if (lease.disposed) return undefined;   // completed after disposal: discard
  return result;                          // caller renders inside lease.run()
}
