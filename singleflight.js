/**
 * singleflight.js — Single-flight, versioned async operations.
 *
 * Root cause of failures #1027 and #1031: a ticket/sizing request started,
 * the user edited the ticket mid-flight, and the stale response was applied
 * — or a preview and a send carried different lots.
 *
 * Guarantees:
 *  - Only one in-flight operation per key (second call receives the same promise).
 *  - Every invocation takes a version token; if the caller's token is stale
 *    when the operation resolves, the result is discarded with { stale: true }.
 */

export class SingleFlight {
  #inflight = new Map();   // key -> { promise, version }

  /**
   * @param {string} key       logical operation, e.g. 'ticket:EURUSD:buy'
   * @param {object} token     caller's version token, e.g. { version: 3 }
   * @param {Function} work    async fn producing the result
   * @returns {Promise<{stale:boolean, value?:any}>}
   */
  async exec(key, token, work) {
    const current = this.#inflight.get(key);
    if (current) return current.promise;      // join the in-flight request

    const versionAtStart = token.version;
    const record = { version: versionAtStart, promise: null };
    const promise = (async () => {
      try {
        const value = await work();
        if (token.version !== versionAtStart) return { stale: true };
        return { stale: false, value };
      } finally {
        // Clear only if this record is still the registered one.
        if (this.#inflight.get(key) === record) this.#inflight.delete(key);
      }
    })();
    record.promise = promise;
    this.#inflight.set(key, record);
    return promise;
  }

  /** True while an operation for `key` is running. */
  isInFlight(key) { return this.#inflight.has(key); }
}

/**
 * Convenience for ticket sizing: rejects dispatch when the ticket was
 * edited while specs were being fetched (failure #1027/#1031).
 */
export class TicketSizingGuard {
  #flight = new SingleFlight();
  #version = 0;

  /** Call whenever the ticket form changes. */
  bump() { this.#version += 1; }

  /**
   * Preview or send. If the ticket changed while a previous request was
   * in flight, the old result is reported stale and callers must not
   * enable dispatch from it.
   */
  request(key, work) {
    // Live-view token: a mid-flight edit (bump) must be visible when the
    // request resolves, so the result is discarded as stale (failures
    // #1027/#1031). A snapshot token would miss the edit entirely.
    const guard = this;
    const token = { get version() { return guard.#version; } };
    return this.#flight.exec(`sizing:${key}`, token, work);
  }
}
