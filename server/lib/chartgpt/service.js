import { configOf, fail, publicError, validateChat, validateDiagnostics } from './validation.js';
import { snapshot } from './diagnostics.js';
import { TOOL_DEFINITIONS, TOOL_NAMES } from './tools.js';
import { chatOpenAI, probeOpenAI } from './openai.js';

export const CHARTGPT_ROUTES = Object.freeze(['/api/chartgpt/health','/api/chartgpt/chat','/api/chartgpt/diagnostics','/api/chartgpt/tools']);
export function createLimiter({ now = Date.now, limit = 8, windowMs = 60000 } = {}) {
  const buckets = new Map();
  return (key) => {
    const at = now();
    for (const [k, b] of buckets) if (at - b.start >= windowMs) buckets.delete(k);
    if (buckets.size >= 4096 && !buckets.has(key)) return { allowed: false, retryAfter: Math.ceil(windowMs / 1000) };
    const old = buckets.get(key), b = old && at - old.start < windowMs ? old : { start: at, hits: 0 };
    b.hits++; buckets.set(key, b);
    return { allowed: b.hits <= limit, retryAfter: Math.max(1, Math.ceil((windowMs - (at - b.start)) / 1000)) };
  };
}
export function createAuditSummary({ now = Date.now } = {}) {
  const events = [];
  return {
    note(level, event) {
      const safeEvent = typeof event === 'string' && /^[a-z][a-z0-9_]{1,47}$/.test(event) ? event : 'unknown';
      const safeLevel = ['error','warn','info'].includes(level) ? level : 'info';
      events.push({ at: now(), level: safeLevel, event: safeEvent });
      while (events.length > 100) events.shift();
    },
    summary() {
      const recent = events.filter((e) => now() - e.at <= 15 * 60000);
      const categories = {};
      for (const e of recent) categories[e.event] = (categories[e.event] || 0) + 1;
      return { available: true, source: 'in-memory', windowMinutes: 15, events: recent.length, errors: recent.filter((e) => e.level === 'error').length, warnings: recent.filter((e) => e.level === 'warn').length, categories };
    }
  };
}
const requestId = () => globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export function createChartGPTService({ runtime = 'local', config = {}, backend = () => ({}), authorize = () => true, authorization = () => ({ required: false, configured: true }), fetchImpl = (...args) => fetch(...args), now = Date.now, limiter = null, externalLimiter = null, audit = () => {} } = {}) {
  const limit = limiter || createLimiter({ now });
  const configFor = (env) => configOf(typeof config === 'function' ? config(env) : config);
  const facts = async (env) => {
    const b = await backend(env);
    return b && typeof b === 'object' ? b : {};
  };
  const auth = async (request, env, probe = false) => {
    const meta = authorization(env, request);
    const required = Boolean(meta?.required);
    const configured = meta?.configured !== false;
    if (!required) return { required, configured, authorized: true };
    if (!configured) return { required, configured, authorized: false };
    if (!probe && !request?.hasCredential) return { required, configured, authorized: false };
    return { required, configured, authorized: Boolean(await authorize(request, env)) };
  };
  const rate = async (request, env) => {
    if (externalLimiter) {
      const result = await externalLimiter(request, env);
      if (result && result.allowed === false) throw fail(result.code || 'rate_limited', result.status || 429, 'Too many ChartGPT requests. Please retry shortly.', { 'retry-after': String(result.retryAfter || 60) });
    }
    const key = request?.identity || 'local';
    const result = limit(key);
    if (!result.allowed) throw fail('rate_limited', 429, 'Too many ChartGPT requests. Please retry shortly.', { 'retry-after': String(result.retryAfter || 60) });
  };
  const log = (event) => { try { audit(event); } catch { /* auditing must not leak or break read-only diagnostics */ } };

  return async function handle({ path, method = 'GET', body = {}, env = {}, request = {}, contentType = '' } = {}) {
    const id = requestId(), started = now(), cfg = configFor(env);
    const event = { id, event: path.split('/').at(-1), method, runtime };
    try {
      if (!CHARTGPT_ROUTES.includes(path)) throw fail('route_not_found', 404, 'ChartGPT route not found.');
      if (path === '/api/chartgpt/health' && method === 'GET') {
        const access = await auth(request, env, true);
        const available = runtime !== 'render-readonly' && cfg.configured && cfg.modelValid && (!access.required || access.authorized);
        log({ ...event, status: 200, configured: cfg.configured, available });
        return { status: 200, headers: {}, body: { schema: 'chartgpt-health-v1', ok: true, runtime, available, configured: cfg.configured, model: cfg.model, modelValid: cfg.modelValid, authorization: access, provider: { status: 'not_checked', checkedAt: null } } };
      }
      if (method !== (path === '/api/chartgpt/health' || path === '/api/chartgpt/chat' ? 'POST' : path === '/api/chartgpt/diagnostics' ? (method === 'GET' ? 'GET' : 'POST') : 'GET')) throw fail('method_not_allowed', 405, 'Method not allowed for this ChartGPT route.', { allow: path === '/api/chartgpt/diagnostics' ? 'GET, POST' : path === '/api/chartgpt/health' ? 'GET, POST' : path === '/api/chartgpt/chat' ? 'POST' : 'GET' });
      const access = await auth(request, env, true);
      if (runtime === 'render-readonly') throw fail('runtime_unsupported', 403, 'ChartGPT chat is unavailable in this hosted Node runtime. Use the PC-local app or staging Worker.');
      if (access.required && !access.configured) throw fail('authorization_not_configured', 503, 'Cloudflare Access is not configured for ChartGPT. The model is blocked until it is configured.');
      if (access.required && !access.authorized) throw fail('unauthorized', 401, 'Authorization is required. Sign in through the configured access policy.');
      if (method === 'POST' && !/^application\/(?:json|[a-z0-9.!#$&^_-]+\+json)(?:\s*;|$)/i.test(contentType)) throw fail('unsupported_media_type', 415, 'Send the request body as application/json.');
      if (method === 'POST' && (!body || typeof body !== 'object' || Array.isArray(body))) throw fail('invalid_body', 400, 'The request body must be an object.');
      await rate(request, env);
      if (path === '/api/chartgpt/tools') return { status: 200, headers: {}, body: { schema: 'chartgpt-tools-v1', tools: [...TOOL_NAMES], permissions: TOOL_DEFINITIONS.map(({ name, description }) => ({ name, description })), readOnly: true } };
      if (path === '/api/chartgpt/health') {
        if (Object.keys(body).length) throw fail('invalid_fields', 400, 'The connectivity probe accepts an empty object.');
        const provider = await probeOpenAI({ config: cfg, fetchImpl, now });
        log({ ...event, status: 200, provider: 'connected', durationMs: now() - started });
        return { status: 200, headers: {}, body: { schema: 'chartgpt-health-v1', ok: true, runtime, available: true, configured: cfg.configured, model: cfg.model, modelValid: cfg.modelValid, authorization: access, provider } };
      }
      if (path === '/api/chartgpt/diagnostics') {
        const parsed = method === 'GET' ? { context: {} } : validateDiagnostics(body, [cfg.key]);
        const b = await facts(env);
        return { status: 200, headers: {}, body: snapshot({ runtime, config: { ...cfg, accessConfigured: access.configured }, backend: b, context: parsed.context, now: now() }) };
      }
      const parsed = validateChat(body, [cfg.key]);
      if (!parsed.message) throw fail('invalid_message', 400, 'Message must contain visible text.');
      const b = await facts(env);
      const result = await chatOpenAI({ config: cfg, message: parsed.message, history: parsed.history, context: parsed.context, runtime, backend: b, fetchImpl, now, audit: log });
      log({ ...event, status: 200, tools: result.tools, durationMs: now() - started });
      return { status: 200, headers: {}, body: { schema: 'chartgpt-chat-v1', message: result.text, tools: result.tools, truncated: result.truncated, id } };
    } catch (error) {
      const out = publicError(error);
      log({ ...event, status: out.status, code: out.body.error, durationMs: now() - started });
      return out;
    }
  };
}
