/* ================================================================
 * Market Intelligence — read-only HTTP API
 *
 *   GET /api/intel/registry?category=&available=true|false
 *   GET /api/intel/overview
 *   GET /api/intel/analyze?symbol=EUR/USD&tf=1H
 *   GET /api/intel/history?symbol=EUR/USD&tf=1H&limit=50
 *   GET /api/intel/scanner
 *   GET /api/intel/research?symbol=EUR/USD&tf=1H&horizon=12
 *
 * GET only: nothing here creates, changes or sends anything to a broker, and
 * every body carries mode ANALYSIS_ONLY with executionAvailable:false. The
 * routes sit behind the app's existing local-security and hosted-guard
 * middleware (mounted in server/app.js after them).
 * ================================================================ */

import { createIntelService, DEFAULT_STORE_PATH } from './service.js';
import { CATEGORIES } from './registry.js';
import { READ_ONLY_FLAGS } from './engine.js';
import { apiTimeframe } from '../signalcontract.js';
import { fetchCandlesByCode as derivFetchCandlesByCode, fetchActiveSymbols as derivFetchActiveSymbols } from '../derivfeed.js';
import { isHostedRuntime } from '../hostedguard.js';

const SYMBOL_RE = /^[A-Za-z0-9][A-Za-z0-9 /._-]{0,31}$/;

export function mountMarketIntelligence(app, { service = null, feed = null, newsService = null, env = process.env, log = () => {}, signalService = null } = {}) {
  let svc = service;
  const get = () => {
    if (!svc) {
      svc = createIntelService({
        fetchCandlesByCode: (feed && feed.fetchCandlesByCode) || derivFetchCandlesByCode,
        fetchActiveSymbols: (feed && feed.fetchActiveSymbols) || derivFetchActiveSymbols,
        newsService, env, log, storePath: env.INTEL_STORE_PATH || DEFAULT_STORE_PATH, environment: isHostedRuntime(env) ? 'hosted-process' : 'local-process', signalService
      });
    }
    return svc;
  };
  /* Background scanning is started once by the process entry point (server/server.js), never by a request,
     so tests and on-demand use never start a schedule. */
  app.locals.marketIntelligence = Object.freeze({
    startBackground: (opts) => get().startBackground(opts),
    status: () => get().scannerStatus(),
    peekStatus: () => svc ? (typeof svc.peekScannerStatus === 'function' ? svc.peekScannerStatus() : svc.scannerStatus()) : null,
    stop: () => { if (svc) svc.stopBackground(); }
  });
  const send = (res, status, body) => res.status(status).set('cache-control', 'no-store').json({ ...body, ...READ_ONLY_FLAGS });
  const wrap = (fn) => async (req, res) => {
    try { const { status, body } = await fn(req); send(res, status, body); }
    catch (e) { log({ level: 'error', scope: 'intel.api', event: 'route_error', path: req.path, message: String(e && e.message || e).slice(0, 160) }); send(res, 500, { error: 'intel_unavailable', detail: 'Market intelligence failed; sensitive details suppressed.' }); }
  };
  const symbolOf = (req) => { const s = String(req.query.symbol || '').trim().toUpperCase(); return SYMBOL_RE.test(s) ? s : null; };

  app.get('/api/intel/registry', wrap(async (req) => {
    const reg = await get().loadRegistry();
    const cat = req.query.category ? String(req.query.category) : null;
    if (cat && !CATEGORIES.includes(cat)) return { status: 400, body: { error: 'category_invalid', detail: 'Category must be one of ' + CATEGORIES.join(', ') + '.' } };
    const av = req.query.available === 'true' ? true : req.query.available === 'false' ? false : null;
    let rows = reg.instruments;
    if (cat) rows = rows.filter((i) => i.category === cat);
    if (av !== null) rows = rows.filter((i) => i.available === av);
    return { status: 200, body: { ...reg, instruments: rows } };
  }));
  app.get('/api/intel/overview', wrap(async () => ({ status: 200, body: await get().overview() })));
  app.get('/api/intel/analyze', wrap(async (req) => {
    const symbol = symbolOf(req);
    if (!symbol) return { status: 400, body: { error: 'symbol_required' } };
    return get().analyze(symbol, { timeframe: req.query.tf || '1H', classificationMode: req.query.contract === 'canonical' ? 'canonical' : 'legacy' });
  }));
  app.get('/api/intel/history', wrap(async (req) => {
    const symbol = symbolOf(req);
    if (!symbol) return { status: 400, body: { error: 'symbol_required' } };
    const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 100));
    const tf = req.query.tf ? apiTimeframe(req.query.tf) : null;
    if (req.query.tf && !tf) return { status: 400, body: { error: 'timeframe_invalid' } };
    return { status: 200, body: { symbol, timeframe: tf, history: get().history(symbol, { timeframe: tf, limit }) } };
  }));
  app.get('/api/intel/scanner', wrap(async () => ({ status: 200, body: get().scannerStatus() })));
  const coverageHandler = wrap(async () => ({ status: 200, body: await get().coverage() }));
  app.get('/api/intel/coverage', coverageHandler);
  app.get('/api/market-coverage', coverageHandler);
  app.get('/api/intel/research', wrap(async (req) => {
    const symbol = symbolOf(req);
    if (!symbol) return { status: 400, body: { error: 'symbol_required' } };
    return get().research(symbol, { timeframe: req.query.tf || '1H', horizonBars: req.query.horizon });
  }));
  return { service: () => svc };
}
