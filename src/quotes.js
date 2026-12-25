/* Shared quote store (MASTER PROMPT phase 3 A): the ONE place that holds the latest price of each
 * app instrument, with its source, its own timestamp and a freshness state.
 *
 * Writers (src/main.js): the public Deriv price feed (feed.onTick and the per-market Deriv
 * subscriptions of Market State / Pro Scalper) and the Exness MT5 bridge quote poll for indices.
 * Readers: the ticker, [data-px] cells, Command Centre, Watchlist, Market State, Pro Scalper and every
 * other `commandQuote` consumer — all through `get`.
 *
 * Rules:
 *  - Only a finite positive price with a valid timestamp is stored; nothing is estimated or carried.
 *  - The newest quote wins: an older timestamp never replaces a newer one, whatever the source.
 *  - Bid / ask are kept only as a two-sided pair (both > 0, ask >= bid) from the same quote; a quote
 *    without them clears any earlier pair, so a feed price is never shown with another source's spread.
 *  - Freshness is computed from the quote's own time at read time (never stored): LIVE < 15 s, DELAYED < 5 min,
 *    otherwise STALE; no quote → UNAVAILABLE. LIVE means the same 15 s everywhere. Market State and the Calculator
 *    stop accepting a DELAYED quote earlier (2 min), because they calculate money and structure from it.
 * Pure module: no network, no DOM, no transport imports. */

export const QUOTE_LIVE_MS = 15_000;
export const QUOTE_DELAYED_MS = 300_000;

export const QUOTE_SOURCES = Object.freeze({
  deriv: 'Public price feed (Deriv)',
  mt5: 'Broker bid/ask (Exness MT5 bridge)'
});

const positive = (v) => {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** A timestamp in seconds or milliseconds → milliseconds, or 0 when it is not a usable time. */
export function quoteTimeMs(at) {
  const n = positive(at);
  if (n === null) return 0;
  return n < 1e11 ? Math.round(n * 1000) : Math.round(n);
}

/** The single freshness rule of the app. `at` in ms (or seconds); `now` in ms. */
export function quoteFreshness(at, now = Date.now()) {
  const t = quoteTimeMs(at);
  if (!t) return 'UNAVAILABLE';
  const age = now - t;
  if (age < -QUOTE_LIVE_MS) return 'STALE'; // a time far in the future is not trusted as live
  if (age < QUOTE_LIVE_MS) return 'LIVE';
  if (age < QUOTE_DELAYED_MS) return 'DELAYED';
  return 'STALE';
}

const EMPTY = Object.freeze({ price: null, bid: null, ask: null, at: 0, source: null });

export function createQuoteStore({ now = () => Date.now() } = {}) {
  const rows = new Map();
  const listeners = new Set();

  /** Store a quote. Returns true when it became the current quote of `symbol`. */
  function put(symbol, quote) {
    if (typeof symbol !== 'string' || !symbol || !quote || typeof quote !== 'object') return false;
    if (!Object.prototype.hasOwnProperty.call(QUOTE_SOURCES, quote.source)) return false;
    const price = positive(quote.price);
    const at = quoteTimeMs(quote.at);
    if (price === null || !at) return false;
    const prev = rows.get(symbol);
    if (prev && at < prev.at) return false;
    const bid = positive(quote.bid), ask = positive(quote.ask);
    const twoSided = bid !== null && ask !== null && ask >= bid;
    const row = Object.freeze({ price, bid: twoSided ? bid : null, ask: twoSided ? ask : null, at, source: quote.source });
    if (prev && prev.price === row.price && prev.at === row.at && prev.bid === row.bid && prev.ask === row.ask && prev.source === row.source) return true;
    rows.set(symbol, row);
    for (const fn of listeners) { try { fn(symbol, row); } catch (_e) { /* a listener never breaks the store */ } }
    return true;
  }

  /** The current quote with its source label, age and freshness (computed now). */
  function get(symbol) {
    const row = rows.get(symbol) || EMPTY;
    const t = now();
    return {
      symbol,
      price: row.price,
      bid: row.bid,
      ask: row.ask,
      at: row.at,
      source: row.source,
      sourceLabel: row.source ? QUOTE_SOURCES[row.source] : null,
      ageMs: row.at ? Math.max(0, t - row.at) : null,
      freshness: row.price === null ? 'UNAVAILABLE' : quoteFreshness(row.at, t)
    };
  }

  return {
    put,
    get,
    has: (symbol) => rows.has(symbol),
    symbols: () => [...rows.keys()],
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
  };
}

/** Short human text for a ticker / cell tooltip, e.g. "Public price feed (Deriv) · DELAYED · 42 s old". */
export function quoteTitle(q) {
  if (!q || q.price === null) return 'No verified quote';
  const age = q.ageMs === null ? '' : q.ageMs < 60_000 ? ' · ' + Math.round(q.ageMs / 1000) + ' s old' : ' · ' + Math.round(q.ageMs / 60_000) + ' min old';
  return (q.sourceLabel || 'Unknown source') + ' · ' + q.freshness + age;
}
