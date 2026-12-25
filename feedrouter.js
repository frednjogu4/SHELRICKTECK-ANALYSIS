/**
 * feedrouter.js — Browser/cloud market-feed routing with honest failure states.
 *
 * Root cause of failures #747–#893: inconsistent rules for when the browser
 * asks Deriv directly, when it asks the cloud, how readings are reused, when
 * they go stale, and how "unavailable" is presented (both reasons, retry,
 * never presenting a silent feed as live, one answer per symbol).
 *
 * Policy implemented here (derived from the failing acceptance cases):
 *  - Deriv direct browser path is tried only when the browser is known able
 *    to reach Deriv; after a failure it is not retried for `browserBackoffMs`.
 *  - The cloud is asked with ONE batched request carrying every symbol
 *    (failures #871/#888/#894); per-symbol dedupe so duplicates/empties get
 *    exactly one answer each.
 *  - Successful cloud readings are reused for `ttlMs`; a silent feed is
 *    re-checked on a clock and withdrawn from "live" presentation (failure #772).
 *  - Every reading carries `source`, `asOf`, and `unavailableReasons`
 *    (both browser and cloud reasons as sentences — failure #770); nothing
 *    is estimated.
 */

export class FeedRouter {
  /**
   * @param {object} deps
   * @param {(symbols:string[])=>Promise<Map<string,Reading>>} deps.fetchBrowser  may throw/reject
   * @param {(symbols:string[])=>Promise<Map<string,Reading>>} deps.fetchCloud    may throw/reject
   * @param {()=>number} [deps.now]  clock injection for tests
   */
  constructor({ fetchBrowser, fetchCloud, now = () => Date.now() }) {
    this.fetchBrowser = fetchBrowser;
    this.fetchCloud = fetchCloud;
    this.now = now;
    this.browserOk = true;
    this.browserBlockedUntil = 0;
    this.cloudCache = new Map();     // symbol -> { reading, asOf }
    this.ttlMs = 60_000;
    this.browserBackoffMs = 60_000;
    this.listeners = new Set();
  }

  /** Subscribe to state changes: 'stale' withdrawals, refresh completions. */
  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  #emit(evt) { for (const fn of this.listeners) fn(evt); }

  /**
   * Normalise the request: strip empties, dedupe, keep order.
   * Guarantees one answer per unique symbol asked (failure #893).
   */
  static normalize(symbols) {
    const seen = new Set();
    const out = [];
    for (const s of symbols) {
      const sym = String(s ?? '').trim();
      if (!sym || seen.has(sym)) continue;
      seen.add(sym);
      out.push(sym);
    }
    return out;
  }

  /**
   * Refresh a set of symbols. Resolves a Map<symbol, Reading> where Reading is:
   *   { ok:true,  price, source:'browser'|'cloud', asOf }
   *   { ok:false, source:null, asOf:null,
   *     unavailableReasons: { browser: string|null, cloud: string|null },
   *     retryable: boolean }
   */
  async refresh(symbols) {
    const wanted = FeedRouter.normalize(symbols);
    const t = this.now();
    const result = new Map();
    const needBrowser = [], needCloud = [];

    for (const sym of wanted) {
      const cached = this.cloudCache.get(sym);
      if (cached && t - cached.asOf < this.ttlMs) {
        result.set(sym, { ...cached.reading, asOf: cached.asOf });
      } else if (this.browserOk && t >= this.browserBlockedUntil) {
        needBrowser.push(sym);
      } else {
        needCloud.push(sym);      // browser blocked/backed-off: ask cloud directly (failure #873)
      }
    }

    let browserErr = null, cloudErr = null;

    if (needBrowser.length) {
      try {
        const readings = await this.fetchBrowser(needBrowser);
        for (const sym of needBrowser) {
          const r = readings.get(sym);
          if (r && r.ok) { result.set(sym, { ...r, source: 'browser', asOf: t }); continue; }
          needCloud.push(sym);    // per-symbol fallback, browser not blamed globally
        }
      } catch (err) {
        browserErr = err;
        this.browserOk = false;
        this.browserBlockedUntil = t + this.browserBackoffMs;   // not asked again for a minute
        needCloud.push(...needBrowser);
      }
    }

    if (needCloud.length) {
      // ONE batched request for all symbols (failures #871/#888/#894).
      try {
        const readings = await this.fetchCloud(needCloud);
        const answered = new Set();
        for (const sym of needCloud) {
          const r = readings.get(sym);
          if (r && r.ok) {
            const entry = { ...r, source: 'cloud', asOf: t };
            this.cloudCache.set(sym, { reading: entry, asOf: t });
            result.set(sym, entry);
            answered.add(sym);
          }
        }
        for (const sym of needCloud) if (!answered.has(sym)) needCloud.push && null;
        // symbols the cloud does not know: mark unavailable with cloud reason only
        for (const sym of needCloud) {
          if (!answered.has(sym) && !result.has(sym)) {
            result.set(sym, this.#unavailable(browserErr, null, t));
          }
        }
      } catch (err) {
        cloudErr = err;
        for (const sym of needCloud) {
          if (!result.has(sym)) result.set(sym, this.#unavailable(browserErr, err, t));
        }
      }
    }

    // Staleness clock: schedule withdrawal of cached readings past TTL.
    this.#scheduleStaleCheck();
    return result;
  }

  #unavailable(browserErr, cloudErr, t) {
    return {
      ok: false, source: null, asOf: null,
      unavailableReasons: {
        browser: browserErr ? sentence(browserErr) : null,
        cloud: cloudErr ? sentence(cloudErr) : (this.browserOk ? null : 'browser path is blocked; cloud did not answer'),
      },
      retryable: true,
    };
  }

  #staleTimer = null;
  #scheduleStaleCheck() {
    if (this.#staleTimer) return;
    this.#staleTimer = setTimeout(() => {
      this.#staleTimer = null;
      const t = this.now();
      let withdrew = false;
      for (const [sym, cached] of this.cloudCache) {
        if (t - cached.asOf >= this.ttlMs) { this.cloudCache.delete(sym); withdrew = true; }
      }
      if (withdrew) this.#emit({ type: 'stale-withdrawn', at: t });
      if (this.cloudCache.size) this.#scheduleStaleCheck();
    }, Math.min(this.ttlMs, 10_000));
  }
}

function sentence(err) {
  const msg = (err && err.message) || String(err);
  return msg.endsWith('.') ? msg : msg + '.';
}
