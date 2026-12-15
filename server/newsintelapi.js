/* ================================================================
 * News & Economic Intelligence HTTP routes (PC server and Render).
 * Read-only GET routes over the central service (server/lib/newsintel.js):
 *   GET /api/news/intel/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD
 *   GET /api/news/intel/feed
 *   GET /api/news/intel/central-banks
 *   GET /api/news/intel/health
 * The keyed calendar provider's key stays in the server environment; no
 * route returns it, and provider errors are reduced to safe words.
 * ================================================================ */
import { createNewsIntelService } from './lib/newsintel.js';

export function mountNewsIntelApi(app, { env = process.env, fetchImpl, log, rateLimit, service } = {}) {
  const svc = service || createNewsIntelService({
    env,
    ...(fetchImpl ? { fetchImpl } : {}),
    log: (level, event, fields) => { try { (log && log[level] ? log[level] : () => {})('news-intel', { event, ...fields }); } catch { /* logging never breaks a request */ } }
  });
  const limit = typeof rateLimit === 'function' ? rateLimit({ windowMs: 60000, max: 60, name: 'news-intel' }) : (_req, _res, next) => next();
  const send = (res, out) => { res.set('cache-control', 'no-store'); res.status(out.status).json(out.body); };
  const guard = (fn) => async (req, res) => {
    try { send(res, await fn(req)); }
    catch { res.set('cache-control', 'no-store'); res.status(500).json({ error: 'news_intel_failed', detail: 'The news service failed to answer. No data is assumed.' }); }
  };
  app.get('/api/news/intel/calendar', limit, guard((req) => svc.calendar({ from: typeof req.query.from === 'string' ? req.query.from : '', to: typeof req.query.to === 'string' ? req.query.to : '' })));
  app.get('/api/news/intel/feed', limit, guard(() => svc.feed()));
  app.get('/api/news/intel/central-banks', limit, guard(() => svc.centralBanks()));
  app.get('/api/news/intel/health', limit, guard(() => svc.health()));
  return svc;
}
