/* ================================================================
 * Market data — provider HTTP boundary (ANALYSIS ONLY)
 *
 * Every keyed provider request goes through requestJson():
 *   - a hard timeout (AbortController),
 *   - retry with exponential backoff ONLY for transient failures
 *     (network errors, timeouts, HTTP 5xx); never for 4xx,
 *   - HTTP 429 / provider "rate limit" bodies become RATE_LIMITED with a
 *     cool-down taken from Retry-After (no retry: the limit is respected),
 *   - a per-provider request budget (requests per minute) and a bounded
 *     concurrency gate, both refusing instead of queueing without limit,
 *   - classified, FIXED error messages. The URL (which may carry a key for
 *     providers that only accept query keys) and the raw provider body are
 *     never put into an error, a log line or a response.
 *
 * Platform-neutral: fetch, AbortController and timers only.
 * ================================================================ */

export const PROVIDER_ERROR_CODES = Object.freeze([
  'NOT_CONFIGURED', 'INVALID_REQUEST', 'AUTH_FAILED', 'ENTITLEMENT_REQUIRED', 'RATE_LIMITED', 'TIMEOUT',
  'UNSUPPORTED_INSTRUMENT', 'EMPTY_RESPONSE', 'BAD_RESPONSE', 'PROVIDER_UNAVAILABLE', 'CANCELLED'
]);

const MESSAGES = Object.freeze({
  NOT_CONFIGURED: 'The provider has no credentials configured on the server.',
  INVALID_REQUEST: 'The request parameters were refused before calling the provider.',
  AUTH_FAILED: 'The provider rejected the configured credentials.',
  ENTITLEMENT_REQUIRED: 'The provider plan does not include this data.',
  RATE_LIMITED: 'The provider request budget is used up; retry later.',
  TIMEOUT: 'The provider did not answer in time.',
  UNSUPPORTED_INSTRUMENT: 'The provider does not publish this instrument.',
  EMPTY_RESPONSE: 'The provider returned no data.',
  BAD_RESPONSE: 'The provider answer could not be read.',
  PROVIDER_UNAVAILABLE: 'The provider is unreachable or failing.',
  CANCELLED: 'The request was cancelled.'
});

export class ProviderError extends Error {
  constructor(code, { status = null, retryAfterMs = null, detail = null, diag = null } = {}) {
    super(MESSAGES[code] || MESSAGES.PROVIDER_UNAVAILABLE);
    this.name = 'ProviderError';
    this.code = PROVIDER_ERROR_CODES.includes(code) ? code : 'PROVIDER_UNAVAILABLE';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    /* `detail` is a short FIXED explanation chosen by the adapter, never provider text. */
    this.detail = detail;
    /* Non-sensitive transport facts for diagnostics (see diagnosticOf): never a URL query, key or body. */
    this.diag = diag && typeof diag === 'object' ? cleanDiag(diag) : null;
  }
}

/* Whitelisted diagnostic fields. Strings are clipped and scrubbed of URLs and key-like text, so a
   diagnostic can be shown in a public read-only response without carrying a secret. */
const DIAG_FIELDS = Object.freeze({
  transport: 'string', endpoint: 'string', kind: 'string', http_status: 'number', close_code: 'number',
  provider_code: 'string', elapsed_ms: 'number', candidate: 'string', cause: 'string', attempts: 'number', paused_ms: 'number'
});
function scrub(text, max = 120) {
  return redact(String(text)).replace(/[a-z]+:\/\/[^\s'"]+/gi, '[url]').replace(/\s+/g, ' ').trim().slice(0, max);
}
export function cleanDiag(raw) {
  const out = {};
  for (const [k, type] of Object.entries(DIAG_FIELDS)) {
    const v = raw[k];
    if (v === undefined || v === null || v === '') continue;
    if (type === 'number' && Number.isFinite(Number(v))) out[k] = Math.round(Number(v));
    else if (type === 'string') out[k] = scrub(v, k === 'cause' ? 160 : 80);
  }
  return out;
}

/** Host only (never path query) for a diagnostic endpoint label. */
export function endpointLabel(url) {
  try { const u = new URL(url); return u.host + u.pathname.split('/').slice(0, 4).join('/'); } catch { return 'provider-endpoint'; }
}

/** Public, non-sensitive description of a provider failure: the code plus transport facts. */
export function diagnosticOf(error) {
  if (!error) return null;
  const code = error instanceof ProviderError ? error.code : 'BAD_RESPONSE';
  const out = { code, message: MESSAGES[code] || MESSAGES.PROVIDER_UNAVAILABLE };
  if (error instanceof ProviderError) {
    if (Number.isFinite(Number(error.status)) && error.status) out.http_status = Number(error.status);
    if (error.detail) out.detail = scrub(error.detail, 120);
    if (error.retryAfterMs) out.retry_after_ms = Math.round(error.retryAfterMs);
    if (error.diag) Object.assign(out, error.diag);
  }
  return out;
}

export const isTransient = (e) => e instanceof ProviderError && (e.code === 'PROVIDER_UNAVAILABLE' || e.code === 'TIMEOUT');

/** Sliding one-minute request budget. acquire() throws RATE_LIMITED instead of waiting. */
export function createRateLimiter({ perMinute = 8, clock = () => Date.now() } = {}) {
  const limit = Math.max(1, Math.floor(Number(perMinute) || 1));
  const stamps = [];
  let coolUntil = 0;
  const prune = (now) => { while (stamps.length && now - stamps[0] >= 60_000) stamps.shift(); };
  return {
    acquire() {
      const now = clock();
      if (now < coolUntil) throw new ProviderError('RATE_LIMITED', { retryAfterMs: coolUntil - now, detail: 'provider cool-down' });
      prune(now);
      if (stamps.length >= limit) throw new ProviderError('RATE_LIMITED', { retryAfterMs: 60_000 - (now - stamps[0]), detail: 'local request budget' });
      stamps.push(now);
    },
    coolDown(ms) { coolUntil = Math.max(coolUntil, clock() + Math.max(1000, Math.min(Number(ms) || 60_000, 15 * 60_000))); },
    stats() { const now = clock(); prune(now); return { perMinute: limit, usedLastMinute: stamps.length, coolingDownMs: Math.max(0, coolUntil - now) }; }
  };
}

/** Bounded concurrency gate: at most `max` running, at most `maxQueued` waiting. */
export function createGate({ max = 2, maxQueued = 32 } = {}) {
  let active = 0;
  const queue = [];
  const next = () => { if (active < max && queue.length) { active++; queue.shift()(); } };
  return {
    async run(fn) {
      if (active >= max) {
        if (queue.length >= maxQueued) throw new ProviderError('RATE_LIMITED', { detail: 'request queue full' });
        await new Promise((resolve) => queue.push(resolve));
      } else active++;
      try { return await fn(); } finally { active--; next(); }
    },
    stats: () => ({ active, queued: queue.length, max })
  };
}

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * One JSON request. `classify(json, status)` may throw a ProviderError for provider-specific error
 * bodies (several providers answer HTTP 200 with an error object).
 */
export async function requestJson({ fetchImpl, url, headers = {}, timeoutMs = 10_000, retries = 2, baseDelayMs = 400, sleep = defaultSleep, signal = null, classify = null, limiter = null, gate = null }) {
  if (typeof fetchImpl !== 'function') throw new ProviderError('PROVIDER_UNAVAILABLE', { detail: 'no fetch implementation' });
  const attempt = async () => {
    if (signal?.aborted) throw new ProviderError('CANCELLED');
    limiter?.acquire();
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, Math.max(100, Number(timeoutMs) || 10_000));
    const onAbort = () => controller.abort();
    signal?.addEventListener?.('abort', onAbort, { once: true });
    let res;
    const startedAt = Date.now();
    const diag = (extra = {}) => ({ transport: 'https', endpoint: endpointLabel(url), elapsed_ms: Date.now() - startedAt, ...extra });
    /* The timeout stays armed until the response body has been parsed: a provider that answers
       headers promptly but then stalls the body must still fail TIMEOUT (and be classified as
       such), and the gate slot is held only for the bounded attempt. ProviderErrors thrown for
       HTTP status or body shape propagate unchanged; only the finally clears the timer. */
    try {
      try {
        /* redirect: 'manual', not 'error'. Cloudflare Workers reject redirect:'error' with a TypeError
           ("Invalid redirect value, must be one of follow or manual"), so on the Worker every request failed
           before leaving the isolate and was reported as a network error. A 3xx is refused below instead:
           a provider redirect is never followed to an unchecked host. */
        res = await fetchImpl(url, { method: 'GET', headers: { accept: 'application/json', ...headers }, signal: controller.signal, redirect: 'manual' });
      } catch (e) {
        if (signal?.aborted) throw new ProviderError('CANCELLED');
        throw new ProviderError(timedOut ? 'TIMEOUT' : 'PROVIDER_UNAVAILABLE', {
          detail: timedOut ? 'timeout' : 'network error',
          diag: diag({ kind: timedOut ? 'timeout' : 'network', cause: timedOut ? 'no answer within ' + Math.max(100, Number(timeoutMs) || 10_000) + ' ms' : String((e && e.name) || 'Error') + ': ' + String((e && e.message) || '') })
        });
      }
      const status = Number(res?.status) || 0;
      if (status >= 300 && status < 400) throw new ProviderError('BAD_RESPONSE', { status, detail: 'HTTP ' + status + ' redirect (not followed)', diag: diag({ kind: 'redirect', http_status: status }) });
      if (status === 429) {
        const ra = Number(res.headers?.get?.('retry-after'));
        const ms = Number.isFinite(ra) && ra > 0 ? Math.min(ra, 900) * 1000 : 60_000;
        limiter?.coolDown(ms);
        throw new ProviderError('RATE_LIMITED', { status, retryAfterMs: ms, detail: 'HTTP 429', diag: diag({ kind: 'http_status', http_status: status }) });
      }
      const httpDiag = diag({ kind: 'http_status', http_status: status });
      if (status === 401) throw new ProviderError('AUTH_FAILED', { status, diag: httpDiag });
      if (status === 402 || status === 403) throw new ProviderError('ENTITLEMENT_REQUIRED', { status, diag: httpDiag });
      if (status === 404) throw new ProviderError('UNSUPPORTED_INSTRUMENT', { status, diag: httpDiag });
      if (status >= 500 || status === 0) throw new ProviderError('PROVIDER_UNAVAILABLE', { status, detail: 'HTTP ' + (status || 'no status'), diag: httpDiag });
      if (status >= 400) throw new ProviderError('INVALID_REQUEST', { status, detail: 'HTTP ' + status, diag: httpDiag });
      let json;
      try { json = await res.json(); } catch {
        if (signal?.aborted) throw new ProviderError('CANCELLED');
        if (timedOut) throw new ProviderError('TIMEOUT', { status, detail: 'timeout', diag: diag({ kind: 'timeout', http_status: status }) });
        throw new ProviderError('BAD_RESPONSE', { status, detail: 'not JSON', diag: diag({ kind: 'shape', http_status: status }) });
      }
      if (classify) classify(json, status);
      return json;
    } finally { clearTimeout(timer); signal?.removeEventListener?.('abort', onAbort); }
  };
  const run = async () => {
    let lastError;
    for (let i = 0; i <= Math.max(0, retries); i++) {
      try { return await attempt(); }
      catch (e) {
        lastError = e instanceof ProviderError ? e : new ProviderError('BAD_RESPONSE', { detail: 'adapter error' });
        if (!isTransient(lastError) || i === retries || signal?.aborted) break;
        await sleep(Math.min(8000, baseDelayMs * 2 ** i));
      }
    }
    throw lastError;
  };
  return gate ? gate.run(run) : run();
}

/** Remove anything key-like from a string before it can reach a log (defence in depth). */
export function redact(text, secrets = []) {
  let out = String(text == null ? '' : text);
  for (const s of secrets) if (typeof s === 'string' && s.length >= 6) out = out.split(s).join('[redacted]');
  return out.replace(/((?:api_?key|apikey|token)=)[^&\s]+/gi, '$1[redacted]');
}
