import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { requestAuthorized } from './lib/localsecurity.js';
import { readBuildIdentity } from './lib/buildidentity.js';
import { DEFAULT_DIAGNOSTIC_DIR } from './lib/diagnosticstore.js';
import { feedStats } from './lib/derivfeed.js';
import { log } from './lib/log.js';
import { createAuditSummary, createChartGPTService } from './lib/chartgpt/service.js';
import { MAX_BODY_BYTES } from './lib/chartgpt/validation.js';

const SCOPES = new Set(['chartgpt','deriv.conn','sniper.signals','sniper.simulation','sniper.intelligence','local.security','server','provider','api']);
const STATES = new Set(['not_configured','idle','connecting','connected','authorized','reconnecting','stopped','disabled','error','invalid_configuration','unavailable']);
const MISSING = new Set(['DERIV_APP_ID','DERIV_API_TOKEN']);

/** Read only a bounded tail of the fixed diagnostic file; return categories/counts, never raw lines. */
export function readChartGPTLogSummary({ env = process.env, now = Date.now, memory = null } = {}) {
  const base = memory?.summary?.() || { available: false, source: 'in-memory', windowMinutes: 15, events: 0, errors: 0, warnings: 0, categories: {} };
  if (env.AURUM_DIAGNOSTIC_LOG_DISABLED === '1') return { ...base, reason: base.events ? undefined : 'Diagnostic logging is disabled by configuration.' };
  const dir = env.AURUM_DIAGNOSTIC_LOG_DIR || DEFAULT_DIAGNOSTIC_DIR;
  if (!dir) return { ...base, reason: base.events ? undefined : 'No diagnostic log directory is available.' };
  let fd;
  try {
    fd = openSync(join(dir, 'backend.jsonl'), 'r');
    const size = fstatSync(fd).size, length = Math.min(size, 128 * 1024), buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, Math.max(0, size - length));
    const lines = buffer.toString('utf8').split('\n').slice(-100), categories = { ...base.categories };
    let events = base.events, errors = base.errors, warnings = base.warnings;
    for (const line of lines) {
      try {
        const row = JSON.parse(line), at = Date.parse(row.ts || '');
        if (!Number.isFinite(at) || now() - at > 15 * 60000 || at > now() + 60000 || !SCOPES.has(row.scope) || !['error','warn','info'].includes(row.level)) continue;
        events++; if (row.level === 'error') errors++; if (row.level === 'warn') warnings++;
        categories[row.scope] = (categories[row.scope] || 0) + 1;
      } catch { /* malformed lines are ignored, never returned */ }
    }
    return { available: true, source: 'fixed diagnostic log + in-memory', windowMinutes: 15, events, errors, warnings, categories };
  } catch { return { ...base, reason: base.events ? undefined : 'No diagnostic log file is present.' }; }
  finally { if (fd !== undefined) try { closeSync(fd); } catch { /* closed */ } }
}

export function mountChartGPT(app, { config, derivConn = null, options = {} } = {}) {
  const now = options.now || Date.now;
  const memory = createAuditSummary({ now });
  const service = createChartGPTService({
    runtime: config.hosted ? 'render-readonly' : 'local',
    config: { key: config.openaiKey, model: config.chartgptModel || config.openaiModel, timeoutMs: config.chartgptTimeoutMs },
    backend: () => {
      let provider = { state: 'unobserved', source: 'backend', detail: 'No provider probe is performed by ChartGPT.' };
      try {
        const p = derivConn?.snapshot?.();
        if (p) provider = { state: STATES.has(p.state) ? p.state : 'unobserved', source: 'backend', configured: Boolean(p.tokenSet), authorized: Boolean(p.authorized), missing: Array.isArray(p.missing) ? p.missing.filter((x) => MISSING.has(x)) : [], lastMessageAt: typeof p.lastMessageAt === 'number' && Number.isFinite(p.lastMessageAt) ? p.lastMessageAt : null, authError: Boolean(p.authError), note: 'Public Deriv data is separate from broker account authentication.' };
      } catch { provider = { state: 'unavailable', source: 'backend', detail: 'Provider status could not be read.' }; }
      let stats = null; try { stats = feedStats(); } catch { /* not a provider probe */ }
      return { application: { ok: true }, provider: { ...provider, ...(stats ? { cache: { cached: Number(stats.cached) || 0, inFlight: Number(stats.inFlight) || 0 } } : {}) }, release: readBuildIdentity(), deploymentSha: null, logs: readChartGPTLogSummary({ env: options.env || process.env, now, memory }) };
    },
    authorization: () => ({ required: true, configured: true }),
    authorize: (request) => request?.authorized === true,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.limiter ? { limiter: options.limiter } : {}),
    now,
    audit: (event) => { const level = event.status >= 500 ? 'error' : event.status >= 400 || event.event === 'tool_blocked' ? 'warn' : 'info'; memory.note(level, event.event || 'chartgpt'); if (level === 'error') log.error('chartgpt', event); else if (level === 'warn') log.warn('chartgpt', event); else log.info('chartgpt', event); }
  });
  const route = async (req, res) => {
    if (Number(req.get('content-length') || 0) > MAX_BODY_BYTES) return res.status(413).json({ error: 'request_too_large', detail: 'The ChartGPT request exceeds 64 KiB.' });
    const method = req.method === 'HEAD' && ['/api/chartgpt/health','/api/chartgpt/diagnostics','/api/chartgpt/tools'].includes(req.path) ? 'GET' : req.method;
    const out = await service({ path: req.path, method, body: req.body || {}, contentType: req.get('content-type') || '', request: { authorized: requestAuthorized(req, config), identity: req.operatorId || 'local' } });
    res.set('Cache-Control', 'no-store');
    for (const [key, value] of Object.entries(out.headers || {})) res.set(key, value);
    return res.status(out.status).json(out.body);
  };
  for (const path of ['/api/chartgpt/health','/api/chartgpt/chat','/api/chartgpt/diagnostics','/api/chartgpt/tools']) app.all(path, route);
  return service;
}
