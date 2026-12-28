/* ================================================================
 * AURUM — in-memory sliding-window rate limiter + input validators.
 * No dependencies; per-IP; used on /api/deriv/* and /api/backtest.
 * ================================================================ */

import { createHash } from 'node:crypto';

/* `skip(req)`: true when this request must not spend an allowance (a reply that is served from a
   copy already in memory does no provider work). A `skip` that throws is not a free pass: the
   request is counted as usual.
   `detail`: the sentence the app shows to the user instead of the bare code.
   `now`: injectable clock for deterministic tests. */
export function rateLimit({ windowMs = 60000, max = 60, name = 'default', detail = '', skip = null, now = () => Date.now() } = {}) {
  const hits = new Map(); // ip -> [timestamps], at most 5000 distinct keys
  let lastSweep = 0;
  const prune = (at) => { for (const [key, times] of hits) if (!times.length || at - times[times.length - 1] >= windowMs) hits.delete(key); };
  const limited = (res) => { res.set('Retry-After', String(Math.ceil(windowMs / 1000))); return res.status(429).json({ error: 'rate_limited', scope: name, limit_per_min: max, ...(detail ? { detail } : {}) }); };
  return (req, res, next) => {
    if (typeof skip === 'function') {
      let free = false;
      try { free = skip(req) === true; } catch { free = false; }
      if (free) return next();
    }
    const ip = String(req.ip || req.socket?.remoteAddress || '?').slice(0, 64);
    const at = now();
    if (at - lastSweep >= windowMs) { prune(at); lastSweep = at; }
    let arr = (hits.get(ip) || []).filter((t) => at - t < windowMs);
    if (arr.length >= max) return limited(res);
    if (!hits.has(ip) && hits.size >= 5000) {
      prune(at);
      if (hits.size >= 5000) return limited(res); // never clear active keys to admit another client
    }
    arr.push(at);
    hits.set(ip, arr);
    next();
  };
}

export const GRANULARITIES = [60, 180, 300, 900, 1800, 3600, 7200, 14400, 86400];
export const DURATION_UNITS = ['s', 'm', 'h', 'd', 't']; // t=ticks, per Deriv docs

export function parseGranularity(v) {
  const g = Number(v);
  return GRANULARITIES.includes(g) ? g : null;
}
export function parseIntInRange(v, min, max, dflt) {
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(max, Math.max(min, n));
}
export function parseAmount(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100) / 100;
}

/* duplicate-order guard: opt-in idempotency. The client sends a fresh `once`
   key per order INTENT (created when the confirm sheet opens / order placed).
   The same key twice inside the window -> 409 duplicate_request. Bodies
   WITHOUT a key pass straight through: legitimate rapid-fire orders (risk
   tests, deliberate identical positions) are never blocked, while real
   double-submits of the SAME intent are. */
export function dedupeBody({ windowMs = 60000, name = 'dedupe' } = {}) {
  const seen = new Map(); // once-key -> firstTs
  return (req, res, next) => {
    const key = String((req.body && req.body.once) || '');
    if (!key) return next(); /* no intent key -> nothing to dedupe */
    const now = Date.now();
    const prev = seen.get(key);
    if (prev && now - prev < windowMs) {
      return res.status(409).json({ error: 'duplicate_request', scope: name, detail: 'This exact order intent was already submitted — check Portfolio before retrying.' });
    }
    if (seen.size > 5000) seen.clear();
    seen.set(key, now);
    next();
  };
}
