/* ================================================================
 * Market data — shared adapter plumbing (ANALYSIS ONLY)
 *
 * Health is evidence based: a provider is CONNECTED only after a real
 * request succeeded. Having a key makes it "configured", nothing more.
 *
 *   NOT_CONFIGURED  no credentials on the server (keyed providers)
 *   NOT_CHECKED     configured or keyless, but no request made yet
 *   CONNECTED       the last connectivity-relevant request succeeded
 *   DEGRADED        it worked before, the latest request failed
 *   RATE_LIMITED    the provider (or the local budget) refused for now
 *   AUTH_FAILED     the provider refused the credentials
 *   UNAVAILABLE     repeated network / server failures, or never reached
 *
 * Request-specific refusals (unsupported instrument, plan entitlement,
 * bad parameter) are recorded but do not change connectivity.
 * ================================================================ */
import { ProviderError, diagnosticOf } from '../http.js';

export const HEALTH_STATES = Object.freeze(['NOT_CONFIGURED', 'NOT_CHECKED', 'CONNECTED', 'DEGRADED', 'RATE_LIMITED', 'AUTH_FAILED', 'UNAVAILABLE']);
const REQUEST_SPECIFIC = new Set(['UNSUPPORTED_INSTRUMENT', 'ENTITLEMENT_REQUIRED', 'INVALID_REQUEST', 'EMPTY_RESPONSE', 'CANCELLED', 'NOT_CONFIGURED']);

export function createHealth({ id, name, configured, now = () => Date.now() }) {
  const h = { id, name, configured: !!configured, state: configured ? 'NOT_CHECKED' : 'NOT_CONFIGURED', lastOkAt: null, lastDataOkAt: null, lastErrorAt: null, lastError: null, lastErrorDetail: null, latencyMs: null, failures: 0, rateLimits: 0, circuitOpenUntil: null, retryAfterMs: null, requests: 0 };
  return {
    success(latencyMs, { data = true } = {}) {
      const t = now();
      h.requests++; h.state = 'CONNECTED'; h.lastOkAt = t; if (data) h.lastDataOkAt = t;
      h.latencyMs = Number.isFinite(latencyMs) ? Math.round(latencyMs) : null; h.failures = 0; h.retryAfterMs = null;
      h.rateLimits = 0; h.circuitOpenUntil = null;
    },
    failure(error) {
      const code = error instanceof ProviderError ? error.code : 'PROVIDER_UNAVAILABLE';
      h.requests++; h.lastErrorAt = now(); h.lastError = code;
      /* Why it failed (HTTP status, close code, provider code, endpoint label, elapsed): non-sensitive. */
      h.lastErrorDetail = error instanceof ProviderError ? diagnosticOf(error) : { code, detail: 'adapter error' };
      if (REQUEST_SPECIFIC.has(code)) return;
      if (code === 'AUTH_FAILED') { h.state = 'AUTH_FAILED'; return; }
      if (code === 'RATE_LIMITED') {
        h.state = 'RATE_LIMITED'; h.retryAfterMs = error.retryAfterMs ?? null;
        /* Circuit breaker: consecutive rejections back off 10 s, 20 s, 40 s ... capped at 5 min, so a provider
           that refuses this runtime is not asked again on every dashboard read. One success closes it. */
        h.rateLimits++;
        const wait = Math.min(300_000, Math.max(Number(error.retryAfterMs) || 0, 10_000 * 2 ** Math.min(h.rateLimits - 1, 5)));
        h.circuitOpenUntil = now() + wait;
        return;
      }
      h.failures++;
      h.state = h.lastOkAt && h.failures < 3 ? 'DEGRADED' : 'UNAVAILABLE';
      /* After three consecutive outages, pause 15 s, 30 s, 60 s ... capped at 2 min before the next attempt. */
      if (h.failures >= 3) h.circuitOpenUntil = now() + Math.min(120_000, 15_000 * 2 ** Math.min(h.failures - 3, 3));
    },
    /** Milliseconds until the breaker lets the next request through (0 = closed). */
    coolingDownMs() { return h.circuitOpenUntil ? Math.max(0, h.circuitOpenUntil - now()) : 0; },
    snapshot(extra = {}) { return { ...h, ...extra }; }
  };
}

/** Daily request budget (e.g. Twelve Data Basic 800/day, Alpha Vantage free 25/day), reset at 00:00 UTC. */
export function createDailyBudget({ perDay, now = () => Date.now() }) {
  const limit = Number.isFinite(perDay) && perDay > 0 ? Math.floor(perDay) : null;
  let day = null, used = 0;
  const roll = () => { const d = Math.floor(now() / 86_400_000); if (d !== day) { day = d; used = 0; } };
  return {
    acquire() {
      if (limit === null) return;
      roll();
      if (used >= limit) throw new ProviderError('RATE_LIMITED', { retryAfterMs: (day + 1) * 86_400_000 - now(), detail: 'daily request budget' });
      used++;
    },
    stats() { roll(); return { perDay: limit, usedToday: used }; }
  };
}

/** Limiter facade over a per-minute limiter and a daily budget. */
export const combineLimiters = (minute, daily) => ({
  acquire() { minute.acquire(); daily.acquire(); },
  coolDown: (ms) => minute.coolDown(ms),
  stats: () => ({ ...minute.stats(), ...daily.stats() })
});

export const intEnv = (value, fallback, min, max) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};

/** Provider symbols must be plain tokens; nothing user-supplied is ever forwarded unchecked. */
export const PROVIDER_SYMBOL_RE = /^[A-Za-z0-9^][A-Za-z0-9 /:._^-]{0,31}$/;
export function assertProviderSymbol(symbol) {
  if (typeof symbol !== 'string' || !PROVIDER_SYMBOL_RE.test(symbol)) throw new ProviderError('INVALID_REQUEST', { detail: 'invalid provider symbol' });
  return symbol;
}

export function assertLimit(limit, max) {
  const n = limit === undefined || limit === null ? 300 : Number(limit);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new ProviderError('INVALID_REQUEST', { detail: 'limit out of range' });
  return n;
}

export const timed = async (health, fn, opts) => {
  const t0 = Date.now();
  try { const out = await fn(); health.success(Date.now() - t0, opts); return out; }
  catch (e) { health.failure(e); throw e; }
};

/** Convert a wall-clock time in an IANA zone to epoch ms (e.g. Alpha Vantage intraday 'US/Eastern'). */
export function zonedToEpochMs(y, mo, d, h, mi, s, timeZone) {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  const offset = (t) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - t;
  };
  const first = guess - offset(guess);
  return guess - offset(first);
}
