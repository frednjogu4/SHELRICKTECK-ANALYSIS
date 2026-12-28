/* ================================================================
 * Market data + canonical signals — Express mounting (Node / Render / PC).
 * The routes and their behaviour live in ./api.js, shared with the
 * Cloudflare Worker. Rate limits: 120/min for catalogue and status routes,
 * 30/min for routes that may call a provider.
 * ================================================================ */
import { rateLimit } from '../limits.js';
import { routeMarketRequest, PROVIDER_BACKED } from './api.js';

const RO = Object.freeze({ mode: 'ANALYSIS_ONLY', executionAvailable: false, realExecution: false });

export function mountMarketData(app, { marketData, signals, log = () => {} } = {}) {
  const readRL = rateLimit({ windowMs: 60_000, max: 120, name: 'market-data' });
  const fetchRL = rateLimit({ windowMs: 60_000, max: 30, name: 'market-data-fetch', detail: 'Provider-backed market data is limited to 30 requests per minute.' });
  const state = { lastVerifyAt: 0 };
  const handler = async (req, res, next) => {
    try {
      const out = await routeMarketRequest(req.path, new URLSearchParams(Object.entries(req.query).filter(([, v]) => typeof v === 'string')), { marketData, signals, runtime: 'node', state });
      if (!out) return next();
      res.status(out.status).set('cache-control', 'no-store').json(out.body);
    } catch (e) {
      try { log({ level: 'error', scope: 'marketdata.api', event: 'route_error', path: req.path, message: String(e && e.message || e).slice(0, 160) }); } catch { /* never */ }
      res.status(500).set('cache-control', 'no-store').json({ error: 'market_data_unavailable', detail: 'Market data failed; sensitive details suppressed.', ...RO });
    }
  };
  const limiter = (req, res, next) => (PROVIDER_BACKED.has(req.path.replace(/\/+$/, '')) ? fetchRL : readRL)(req, res, next);
  app.get(/^\/api\/(market(\/.*)?|signals(\/status)?)\/?$/, limiter, handler);
}
