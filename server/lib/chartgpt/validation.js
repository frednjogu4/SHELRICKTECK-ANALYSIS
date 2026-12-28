import { boundedText } from './text.js';

export const MAX_MESSAGE = 4000;
export const MAX_HISTORY = 12;
export const MAX_BODY_BYTES = 65536;
export const MAX_OUTPUT = 12000;
export const MAX_TOOL_ROUNDS = 3;
export const DEFAULT_MODEL = 'gpt-4o';
export const DEFAULT_TIMEOUT_MS = 25000;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
const SYMBOL = /^(?=.{1,32}$)[A-Za-z0-9]+(?:[ /._-][A-Za-z0-9]+)*$/;
const HEALTH = new Set(['OPERATIONAL','DEGRADED','DOWN','OFFLINE','CHECKING','NOT_AVAILABLE','DISABLED']);
const FEED = new Set(['idle','connecting','live','reconnecting','stale','stopped','unavailable','disabled','error','unknown']);
const SERIES = new Set(['IDLE','LOADING','QUEUED','OK','STALE','INSUFFICIENT','UNAVAILABLE','ERROR']);
const PATH = /^\/api\/[A-Za-z0-9/_-]{1,100}$/;
const BUILD = /^(?:b[0-9a-f]{12}|v2-[0-9a-f]{16})$/;
const TS = /^(?:\d{1,16}(?:\.\d+)?|\d{4}-\d{2}-\d{2}T[0-9:.+Z-]{1,28}|[A-Za-z0-9_ .:+/-]{1,48})$/;

export class ChartGPTError extends Error {
  constructor(code, status, message, headers = {}) { super(message); this.name = 'ChartGPTError'; this.code = code; this.status = status; this.headers = headers; }
}
export const fail = (code, status, message, headers) => new ChartGPTError(code, status, message, headers);
export const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
export const clean = (value, max = 240, secrets = []) => boundedText(value, max, secrets);
export const enumValue = (value, allowed, fallback = null) => typeof value === 'string' && allowed.has(value) ? value : fallback;
const number = (value, min = 0, max = 1e9) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : null;
const flag = (value) => typeof value === 'boolean' ? value : null;
const count = (value) => number(value, 0, 1e6) === null ? null : Math.floor(value);
const stamp = (value) => typeof value === 'string' && TS.test(value) ? value : typeof value === 'number' && Number.isFinite(value) ? value : null;
const bounded = (list, max) => Array.isArray(list) ? list.slice(0, max) : [];

export function configOf(input = {}) {
  const raw = typeof input.model === 'string' ? input.model.trim() : '';
  const model = raw || DEFAULT_MODEL;
  const timeoutRaw = Number(input.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(timeoutRaw) && timeoutRaw >= 1000 && timeoutRaw <= 60000 ? Math.floor(timeoutRaw) : DEFAULT_TIMEOUT_MS;
  const key = typeof input.key === 'string' ? input.key.trim() : '';
  return { key, model: MODEL.test(model) ? model : null, modelValid: MODEL.test(model), configured: Boolean(key), timeoutMs };
}
export function allowedKeys(value, keys, label) {
  if (!object(value)) throw fail('invalid_body', 400, `${label} must be an object.`);
  if (Object.keys(value).some((k) => !keys.includes(k))) throw fail('invalid_fields', 400, `${label} contains unsupported fields.`);
}

/** Browser facts are untrusted observations, not provider authority or arbitrary model instructions. */
export function validateContext(raw = {}, secrets = []) {
  if (raw == null) return {};
  allowedKeys(raw, ['pageBuild','feed','chart','api','frontend','timestamps'], 'Diagnostic context');
  const out = {};
  if (raw.pageBuild !== undefined) {
    if (raw.pageBuild !== null && (typeof raw.pageBuild !== 'string' || !BUILD.test(raw.pageBuild))) throw fail('invalid_context', 400, 'The page build identifier is invalid.');
    out.pageBuild = raw.pageBuild;
  }
  if (raw.feed !== undefined) {
    if (raw.feed === null) out.feed = null;
    else {
      allowedKeys(raw.feed, ['status','lastTickAt','providerAt','detail'], 'Feed context');
      out.feed = { status: enumValue(raw.feed.status, FEED, 'unknown'), lastTickAt: number(raw.feed.lastTickAt, 0, 1e15), providerAt: stamp(raw.feed.providerAt), detail: clean(raw.feed.detail, 160, secrets) };
    }
  }
  if (raw.chart !== undefined) {
    if (raw.chart === null) out.chart = null;
    else {
      allowedKeys(raw.chart, ['symbol','timeframe','status','candleCount','lastCandleAt','fetchedAt','rejected','error'], 'Chart context');
      const symbol = typeof raw.chart.symbol === 'string' && SYMBOL.test(raw.chart.symbol) ? raw.chart.symbol.toUpperCase() : null;
      const timeframe = typeof raw.chart.timeframe === 'string' && /^(?:M[135]|M15|M30|H[1-8]|H12|D1|W1|MN1)$/.test(raw.chart.timeframe) ? raw.chart.timeframe : null;
      out.chart = { symbol, timeframe, status: enumValue(raw.chart.status, SERIES), candleCount: count(raw.chart.candleCount), lastCandleAt: stamp(raw.chart.lastCandleAt), fetchedAt: number(raw.chart.fetchedAt, 0, 1e15), rejected: count(raw.chart.rejected), error: clean(raw.chart.error, 160, secrets) };
    }
  }
  if (raw.api !== undefined) {
    if (raw.api === null) out.api = null;
    else {
      allowedKeys(raw.api, ['status','at','path','ok'], 'API context');
      out.api = { status: number(raw.api.status, 0, 599), at: number(raw.api.at, 0, 1e15), path: typeof raw.api.path === 'string' && PATH.test(raw.api.path) ? raw.api.path : null, ok: flag(raw.api.ok) };
    }
  }
  if (raw.frontend !== undefined) {
    if (raw.frontend === null) out.frontend = null;
    else {
      allowedKeys(raw.frontend, ['errors','health'], 'Frontend context');
      const errors = bounded(raw.frontend.errors, 8).filter((e) => object(e) && typeof e.message === 'string').slice(0, 8).map((e) => ({ message: clean(e.message, 160, secrets), at: number(e.at, 0, 1e15) }));
      const health = bounded(raw.frontend.health, 8).filter((h) => object(h) && typeof h.id === 'string' && ID.test(h.id) && HEALTH.has(h.state)).map((h) => ({ id: h.id, state: h.state, detail: clean(h.detail, 160, secrets) }));
      out.frontend = { errors, health };
    }
  }
  if (raw.timestamps !== undefined) {
    out.timestamps = bounded(raw.timestamps, 8).filter((t) => object(t) && typeof t.id === 'string' && ID.test(t.id)).map((t) => ({ id: t.id, value: stamp(t.value), unit: t.unit === 'seconds' ? 'seconds' : 'milliseconds' }));
  }
  return out;
}

export function validateChat(raw, secrets = []) {
  allowedKeys(raw, ['message','history','context'], 'Chat request');
  if (typeof raw.message !== 'string' || !raw.message.trim() || raw.message.length > MAX_MESSAGE) throw fail('invalid_message', 400, `Message must contain 1–${MAX_MESSAGE} characters.`);
  if (raw.history !== undefined && (!Array.isArray(raw.history) || raw.history.length > MAX_HISTORY)) throw fail('invalid_history', 400, `History must contain at most ${MAX_HISTORY} messages.`);
  const history = bounded(raw.history, MAX_HISTORY).map((item) => {
    allowedKeys(item, ['role','content'], 'History message');
    if (!['user','assistant'].includes(item.role) || typeof item.content !== 'string' || !item.content.trim() || item.content.length > MAX_MESSAGE) throw fail('invalid_history', 400, 'History entries must be user or assistant text.');
    return { role: item.role, content: clean(item.content, MAX_MESSAGE, secrets) };
  }).filter((item) => item.content);
  return { message: clean(raw.message, MAX_MESSAGE, secrets), history, context: validateContext(raw.context, secrets) };
}
export function validateDiagnostics(raw, secrets = []) {
  allowedKeys(raw, ['context'], 'Diagnostics request');
  return { context: validateContext(raw.context, secrets) };
}
export function validateToolArgs(name, raw) {
  allowedKeys(raw || {}, name === 'get_chart_metadata' ? ['symbol','indicator'] : name === 'search_app_docs' ? ['query'] : [], 'Tool arguments');
  if (name === 'get_chart_metadata') {
    if (raw?.symbol !== undefined && raw?.symbol !== null && (typeof raw.symbol !== 'string' || !SYMBOL.test(raw.symbol))) throw fail('invalid_tool_arguments', 400, 'Invalid chart symbol.');
    if (raw?.indicator !== undefined && raw?.indicator !== null && (typeof raw.indicator !== 'string' || !/^[A-Za-z0-9 -]{1,32}$/.test(raw.indicator))) throw fail('invalid_tool_arguments', 400, 'Invalid indicator.');
    return { ...(raw?.symbol ? { symbol: raw.symbol.toUpperCase() } : {}), ...(raw?.indicator ? { indicator: raw.indicator } : {}) };
  }
  if (name === 'search_app_docs') {
    if (typeof raw?.query !== 'string' || raw.query.trim().length < 2 || raw.query.length > 120) throw fail('invalid_tool_arguments', 400, 'A documentation query must have 2–120 characters.');
    return { query: clean(raw.query, 120) };
  }
  return {};
}
export function validateOutput(raw, secrets = []) {
  if (typeof raw !== 'string' || !raw.trim()) throw fail('invalid_provider_response', 502, 'OpenAI returned no usable text. Please retry.');
  const text = clean(raw, MAX_OUTPUT, secrets);
  if (!text) throw fail('invalid_provider_response', 502, 'OpenAI returned no usable text. Please retry.');
  return text;
}
export function publicError(error) {
  if (error instanceof ChartGPTError) return { status: error.status, headers: error.headers, body: { error: error.code, detail: error.message } };
  return { status: 500, headers: {}, body: { error: 'internal_error', detail: 'ChartGPT could not complete this request. Please retry.' } };
}
