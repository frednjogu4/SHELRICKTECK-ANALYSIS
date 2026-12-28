import { MODEL_ROLES, clean, direction, finite, positive } from './contract.js';
import { health, safeCode } from './health.js';
import { safeText } from '../bridgediagnostics.js';

const providers = { anthropic: 'https://api.anthropic.com/v1', openai: 'https://api.openai.com/v1', 'openai-compatible': null };
const identity = c => c?.provider && c?.model ? `${c.provider}:${c.model}` : null;
const price = n => n !== '' && n != null && finite(Number(n)) && Number(n) >= 0 ? Number(n) : null;
const safeError = e => {
  const known = safeCode(e?.code || e?.message, null); if (known) return known;
  return /timeout|timed out|aborted/i.test(String(e?.message || '')) ? 'MODEL_TIMEOUT' : 'MODEL_UNAVAILABLE';
};
const boundedNumber = (value, fallback, min, max) => { if (value === undefined || value === null || value === '') return fallback; const n = Number(value); return Number.isInteger(n) && n >= min && n <= max ? n : null; };
const validUrl = value => { try { const u = new URL(value); return u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash; } catch { return false; } };
const safeString = value => typeof value === 'string' ? safeText(value).slice(0, 300) : '';
const cleanList = value => Array.isArray(value) ? value.filter(v => typeof v === 'string').slice(0, 12).map(safeString).filter(Boolean) : [];
export function modelConfig(env = {}, role = 'A') {
  const p = `SNIPER_MODEL_${role}_`, provider = clean(env[p + 'PROVIDER'], 40).toLowerCase(), model = clean(env[p + 'MODEL'], 120), key = clean(env[p + 'API_KEY'], 512), base = clean(env[p + 'BASE_URL'], 300);
  const cfg = { role, requested: MODEL_ROLES.find(x => x.role === role)?.requested || null, provider: provider || null, model: model || null, key: key || null, baseUrl: base || providers[provider] || null,
    inputUsdPerMillion: price(env[p + 'INPUT_USD_PER_M']), outputUsdPerMillion: price(env[p + 'OUTPUT_USD_PER_M']), pricingSource: clean(env[p + 'PRICING_SOURCE'], 300) || null,
    pricingCheckedAt: clean(env[p + 'PRICING_CHECKED_AT'], 40) || null, pricingAttested: String(env[p + 'PRICING_VERIFIED'] || 'false').toLowerCase() === 'true',
    capabilities: clean(env[p + 'CAPABILITIES'], 200).split(',').map(x => x.trim()).filter(Boolean), timeoutMs: boundedNumber(env[p + 'TIMEOUT_MS'], 12000, 1000, 30000), retries: boundedNumber(env[p + 'RETRIES'], 1, 0, 2),
    allowProbe: String(env[p + 'PROBE'] || 'false').toLowerCase() === 'true' };
  const invalid = reason => ({ ...cfg, baseUrl: reason === 'PROVIDER_NOT_CONFIGURED' ? null : cfg.baseUrl, available: false, reason, configured: false });
  if (!['A', 'B'].includes(role)) return invalid('INVALID_MODEL_ROLE');
  if (!provider || !Object.hasOwn(providers, provider)) return invalid('PROVIDER_NOT_CONFIGURED');
  if (!model || !key) return invalid('MODEL_NOT_CONFIGURED');
  if (provider === 'openai-compatible' && !base) return invalid('COMPATIBLE_BASE_URL_REQUIRED');
  if (cfg.timeoutMs === null || cfg.retries === null) return invalid('INVALID_MODEL_CONFIGURATION');
  if (!cfg.baseUrl || !/^https:\/\//i.test(cfg.baseUrl)) return invalid('HTTPS_PROVIDER_REQUIRED');
  if (!validUrl(cfg.baseUrl)) return invalid('INVALID_MODEL_CONFIGURATION');
  return { ...cfg, available: false, reason: 'MODEL_NOT_VERIFIED', configured: true };
}
function publicModel(cfg, verification = null, at = Date.now()) {
  const available = verification?.available === true, checkedAt = verification?.checkedAt ?? null;
  const reason = verification?.reason || cfg.reason;
  const state = !cfg.configured ? 'CONFIGURATION_REQUIRED' : available ? 'HEALTHY' : verification?.lastSuccessAt ? 'DEGRADED' : verification?.checkedAt ? 'UNAVAILABLE' : 'DEGRADED';
  return { role: cfg.role, requested: cfg.requested, provider: cfg.provider, model: cfg.model, configured: cfg.configured, available, verified: available, reason,
    pricing: { inputUsdPerMillion: cfg.inputUsdPerMillion, outputUsdPerMillion: cfg.outputUsdPerMillion, source: cfg.pricingSource, checkedAt: cfg.pricingCheckedAt, verified: verification?.pricingVerified === true },
    capabilities: cfg.capabilities, capabilitiesVerified: verification?.capabilitiesVerified === true, apiAccessVerified: verification?.apiAccessVerified === true,
    verifiedAt: verification?.verifiedAt || null, checkedAt, lastCheckedAt: checkedAt ?? at, lastSuccessAt: verification?.lastSuccessAt ?? null,
    health: health(`model-${cfg.role}`, state, available ? null : reason, { at: checkedAt ?? at, lastSuccessAt: verification?.lastSuccessAt ?? null, provider: cfg.provider }) };
}
function headers(cfg) { return cfg.provider === 'anthropic' ? { 'x-api-key': cfg.key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' } : { authorization: `Bearer ${cfg.key}`, 'content-type': 'application/json' }; }
async function request(cfg, path, options = {}) {
  if (!cfg.configured) throw Error('MODEL_NOT_CONFIGURED');
  const attempts = (cfg.retries ?? 1) + 1;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
    try {
      const response = await (cfg.fetch || globalThis.fetch)(cfg.baseUrl.replace(/\/$/, '') + path, { ...options, headers: { ...headers(cfg), ...(options.headers || {}) }, signal: controller.signal, redirect: 'error' });
      if (!response.ok) {
        const code = response.status === 401 || response.status === 403 ? 'MODEL_API_ACCESS_DENIED' : response.status === 429 ? 'MODEL_RATE_LIMITED' : 'MODEL_PROVIDER_UNAVAILABLE';
        if (attempt < attempts - 1 && (response.status === 429 || response.status >= 500)) { clearTimeout(timer); await cfg.sleep(150 * (attempt + 1)); continue; }
        throw Object.assign(Error(code), { code });
      }
      try { return await response.json(); } catch { throw Object.assign(Error('MODEL_INVALID_JSON'), { code: 'MODEL_INVALID_JSON' }); }
    } catch (e) {
      if (e?.name === 'AbortError' || e?.name === 'TimeoutError') { if (attempt < attempts - 1) { clearTimeout(timer); await cfg.sleep(150 * (attempt + 1)); continue; } throw Object.assign(Error('MODEL_TIMEOUT'), { code: 'MODEL_TIMEOUT' }); }
      if (e?.code) throw e;
      if (attempt < attempts - 1) { clearTimeout(timer); await cfg.sleep(150 * (attempt + 1)); continue; }
      throw Object.assign(Error('MODEL_PROVIDER_UNAVAILABLE'), { code: 'MODEL_PROVIDER_UNAVAILABLE' });
    } finally { clearTimeout(timer); }
  }
  throw Object.assign(Error('MODEL_PROVIDER_UNAVAILABLE'), { code: 'MODEL_PROVIDER_UNAVAILABLE' });
}
function verifiedPricing(cfg) { return cfg.pricingAttested === true && cfg.inputUsdPerMillion !== null && cfg.outputUsdPerMillion !== null && !!cfg.pricingSource && validUrl(cfg.pricingSource) && Number.isFinite(Date.parse(cfg.pricingCheckedAt)); }
function supportsJson(cfg, model) { const caps = Array.isArray(model?.capabilities) ? model.capabilities : []; return cfg.capabilities.includes('json') && cfg.capabilities.includes('text') && (!caps.length || caps.some(c => String(c).toLowerCase().includes('json') || String(c).toLowerCase().includes('text'))); }
const modelResult = (cfg, at, reason, extra = {}) => ({ role: cfg.role, status: 'UNAVAILABLE', reason, model: cfg.model, provider: cfg.provider, at, identity: identity(cfg), health: health(`model-${cfg.role}`, 'UNAVAILABLE', reason, { at, provider: cfg.provider }), ...extra });
export function createModelAdapter({ env = {}, fetchImpl = globalThis.fetch, now = Date.now, probe = false, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  const cache = new Map();
  const config = role => ({ ...modelConfig(env, role), fetch: fetchImpl, sleep });
  const save = (role, value) => { cache.set(role, value); return value; };
  async function verify(role, { force = false, capabilityProbe = false } = {}) {
    const cfg = config(role), hit = cache.get(role); if (!force && hit && now() - hit.checkedAt < 300000) return hit;
    const base = { role, available: false, reason: cfg.reason, pricingVerified: verifiedPricing(cfg), capabilitiesVerified: false, apiAccessVerified: false, checkedAt: now(), verifiedAt: hit?.verifiedAt || null, lastSuccessAt: hit?.lastSuccessAt || null };
    if (!cfg.configured) return save(role, base);
    const fail = (reason, extra = {}) => save(role, { ...base, reason, ...extra });
    try {
      const data = await request(cfg, '/models/' + encodeURIComponent(cfg.model));
      const metadata = Array.isArray(data?.data) ? data.data.find(x => x.id === cfg.model || x.model === cfg.model) : data?.data || data;
      const id = metadata?.id || metadata?.model || data?.id || data?.model;
      if (id !== cfg.model) return fail('MODEL_IDENTIFIER_NOT_VERIFIED');
      if (!supportsJson(cfg, metadata)) return fail('MODEL_CAPABILITIES_UNVERIFIED', { apiAccessVerified: true });
      if (!base.pricingVerified) return fail('MODEL_PRICING_UNVERIFIED', { apiAccessVerified: true, capabilitiesVerified: true });
      if (!Array.isArray(metadata?.capabilities) && !capabilityProbe && !probe) return fail('MODEL_CAPABILITY_PROBE_REQUIRED', { apiAccessVerified: true });
      if ((probe || capabilityProbe) && !cfg.allowProbe) return fail('MODEL_PROBE_DISABLED', { apiAccessVerified: true });
      if (probe || capabilityProbe) { const p = await call(role, { market: { symbol: 'VERIFICATION', data: [] }, proposal: null, mode: 'probe', _verified: true }); if (p.status !== 'AVAILABLE') return fail('MODEL_CAPABILITY_PROBE_FAILED', { apiAccessVerified: true }); }
      return save(role, { ...base, available: true, reason: null, apiAccessVerified: true, capabilitiesVerified: true, verifiedAt: now(), lastSuccessAt: now() });
    } catch (e) { return fail(safeError(e)); }
  }
  async function call(role, { market = {}, proposal = null, mode = 'analysis', _verified = false } = {}) {
    const cfg = config(role), v = _verified ? { available: true } : await verify(role);
    if (!v.available) return modelResult(cfg, now(), v.reason, { stage: 'MODEL_VERIFY' });
    const prompt = { role, mode, market, proposal: proposal ? { id: proposal.id, symbol: proposal.symbol, direction: proposal.direction, entry: proposal.entry, stopLoss: proposal.stopLoss, takeProfit: proposal.takeProfit, entryTrigger: proposal.entryTrigger, supportingEvidence: proposal.supportingEvidence || [] } : null,
      instruction: role === 'A' ? 'Independently analyze market evidence and the deterministic proposal. Never approve your own model output; return structured evidence and risks.' : 'Independently review the market and deterministic proposal without seeing Model A reasoning. Challenge assumptions and identify conflicts/alternatives.',
      schema: { vote: 'APPROVE|REJECT|WAIT', direction: 'BUY|SELL|WAIT', confidence: '0..1', evidence: 'string[]', risks: 'string[]', conflicts: 'string[]', alternative: 'string|null', entry: 'number|null', stopLoss: 'number|null', takeProfit: 'number|null' } };
    try {
      const body = cfg.provider === 'anthropic' ? { model: cfg.model, max_tokens: 800, messages: [{ role: 'user', content: JSON.stringify(prompt) }], system: 'Return valid JSON only. Do not invent provider data or execute orders.' } : { model: cfg.model, max_tokens: 800, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: 'Return valid JSON only. Do not invent provider data or execute orders.' }, { role: 'user', content: JSON.stringify(prompt) }] };
      const data = await request(cfg, cfg.provider === 'anthropic' ? '/messages' : '/chat/completions', { method: 'POST', body: JSON.stringify(body) });
      const text = cfg.provider === 'anthropic' ? Array.isArray(data?.content) ? data.content.filter(x => x?.type === 'text').map(x => x.text).join('\n') : null : data?.choices?.[0]?.message?.content;
      let raw; try { raw = JSON.parse(text || ''); } catch { throw Object.assign(Error('MODEL_INVALID_JSON'), { code: 'MODEL_INVALID_JSON' }); }
      if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !['APPROVE', 'REJECT', 'WAIT'].includes(raw.vote) || !['BUY', 'SELL', 'WAIT'].includes(raw.direction) || !['evidence', 'risks', 'conflicts'].every(k => Array.isArray(raw[k]) && raw[k].every(x => typeof x === 'string')) || ['entry', 'stopLoss', 'takeProfit'].some(k => raw[k] != null && !positive(raw[k]))) throw Object.assign(Error('MODEL_INVALID_OUTPUT'), { code: 'MODEL_INVALID_OUTPUT' });
      if (!finite(raw.confidence) || raw.confidence < 0 || raw.confidence > 1) throw Object.assign(Error('MODEL_INVALID_CONFIDENCE'), { code: 'MODEL_INVALID_CONFIDENCE' });
      if (v.available && !_verified) save(role, { ...v, available: true, checkedAt: now(), lastSuccessAt: now() });
      return { role, status: 'AVAILABLE', verified: true, vote: raw.vote, direction: direction(raw.direction), confidence: raw.confidence, evidence: cleanList(raw.evidence), risks: cleanList(raw.risks), conflicts: cleanList(raw.conflicts), alternative: safeString(raw.alternative) || null,
        entry: positive(raw.entry) ? raw.entry : null, stopLoss: positive(raw.stopLoss) ? raw.stopLoss : null, takeProfit: positive(raw.takeProfit) ? raw.takeProfit : null, model: cfg.model, provider: cfg.provider, identity: identity(cfg), at: now(), health: health(`model-${role}`, 'HEALTHY', null, { at: now(), lastSuccessAt: now(), provider: cfg.provider }), usage: { input: finite(data?.usage?.input_tokens) ? data.usage.input_tokens : finite(data?.usage?.prompt_tokens) ? data.usage.prompt_tokens : null, output: finite(data?.usage?.output_tokens) ? data.usage.output_tokens : finite(data?.usage?.completion_tokens) ? data.usage.completion_tokens : null } };
    } catch (e) { const code = safeError(e); if (!_verified && v.available) save(role, { ...v, available: false, reason: code, checkedAt: now() }); return modelResult(cfg, now(), code, { stage: 'MODEL_CALL' }); }
  }
  function status() { return MODEL_ROLES.map(r => publicModel(config(r.role), cache.get(r.role), now())); }
  return { verify, call, status, config: role => publicModel(config(role), cache.get(role), now()) };
}

export function compareModels(a, b, proposal, { minConfidence = 0.6, entryToleranceR = 0.1, stopToleranceR = 0.1, targetToleranceR = 0.5 } = {}) {
  if (!a || !b || a.status !== 'AVAILABLE' || b.status !== 'AVAILABLE') return { ok: false, code: 'MODEL_UNAVAILABLE', conflicts: ['At least one model is unavailable or unverified.'] };
  if (!a.identity || !b.identity || a.identity === b.identity || a.model && b.model && a.model === b.model) return { ok: false, code: 'MODEL_SELF_APPROVAL', conflicts: ['A model cannot approve its own proposal; distinct model identifiers and identities are required.'] };
  if (![a.confidence, b.confidence].every(n => finite(n) && n >= 0 && n <= 1)) return { ok: false, code: 'MODEL_INVALID_CONFIDENCE', conflicts: ['Model confidence must be finite and between 0 and 1.'] };
  if (a.vote !== 'APPROVE' || b.vote !== 'APPROVE') return { ok: false, code: 'MODEL_NOT_POSITIVE', conflicts: ['Both independent opinions must be APPROVE.'] };
  if (a.direction !== proposal.direction || b.direction !== proposal.direction || a.direction !== b.direction) return { ok: false, code: 'DIRECTION_DISAGREEMENT', conflicts: ['Model directions disagree with the deterministic proposal.'] };
  if (a.conflicts?.length || b.conflicts?.length) return { ok: false, code: 'MATERIAL_CONFLICT', conflicts: [...(a.conflicts || []), ...(b.conflicts || [])] };
  const conflicts = [], risk = Math.abs(proposal.entry - proposal.stopLoss);
  for (const [key, tolerance] of [['entry', entryToleranceR], ['stopLoss', stopToleranceR], ['takeProfit', targetToleranceR]]) for (const [name, m] of [['A', a], ['B', b]]) if (positive(m[key]) && Math.abs(m[key] - proposal[key]) > risk * tolerance) conflicts.push(`${name} ${key} materially differs from proposal.`);
  if (a.confidence < minConfidence || b.confidence < minConfidence) conflicts.push('Model confidence is below the configured minimum.');
  return { ok: !conflicts.length, code: conflicts.length ? 'MATERIAL_DISAGREEMENT' : null, conflicts };
}
