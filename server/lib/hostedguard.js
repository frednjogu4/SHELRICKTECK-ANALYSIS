/* Read-only boundary for hosted (Render, Railway) copies of this server (audit SEC-01).
 *
 * The PC, Render and Railway run the same createApp(). Execution belongs to the PC only (owner decision `keep_pc`), and until
 * now a hosted copy was read-only merely because the release policy is off and it has no local token. This guard makes
 * it a property of the hosted runtime itself: every state-changing request is refused unless it is on the short list
 * of analysis requests below, whatever the release policy, environment or credentials say. A new route is therefore
 * refused on the website until somebody lists it here on purpose.
 *
 * Stopping is always allowed: a stop can only reduce what the server does. */

/* POST routes that only read market data and calculate. Exact paths. */
export const HOSTED_ANALYSIS_POSTS = Object.freeze([
  '/api/signals/analyze', '/api/signals/scan', '/api/pipeline/analyze',
  '/api/patterns/analyze', '/api/patterns/study',
  '/api/setups/analyze', '/api/setups/backtest', '/api/backtest',
  '/api/orb/sessions', '/api/orb/analyze', '/api/orb/smc', '/api/orb/playbooks', '/api/orb/combined', '/api/orb/backtest',
  '/api/markets/deriv/candles', '/api/markets/deriv/tick', '/api/history/candles',
  '/api/news/expectations', '/api/sniper/intelligence/analyze', '/api/sniper/intelligence/backtest', '/api/sniper/command/validate'
]);
export const HOSTED_STOP_POSTS = Object.freeze(['/api/sniper/loop/stop', '/api/sniper/simulation/stop']);
const ANALYSIS = new Set(HOSTED_ANALYSIS_POSTS), STOPS = new Set(HOSTED_STOP_POSTS);
/* Broker reads and sessions have no place on a public website either: account data stays on the PC. */
const BROKER = /^\/api\/(?:deriv|autotrade|bridge|mt5)(?:\/|$)/i;

/* Public, read-only endpoints only. Local journals, account, settings, backup and
 * session endpoints remain token-protected even when a hosted process exists. */
const PUBLIC_GET = new Set(['/api/health','/api/chartgpt/health','/api/platform/status','/api/release-policy','/api/markets/deriv','/api/intel/registry','/api/news/feed','/api/news/calendar','/api/news/intel/calendar','/api/news/intel/feed','/api/news/intel/central-banks','/api/news/intel/health','/api/sniper/command/health']);
const PUBLIC_POST = new Set(['/api/signals/analyze','/api/signals/scan','/api/markets/deriv/candles','/api/markets/deriv/tick','/api/history/candles','/api/news/expectations','/api/sniper/command/validate']);
export function hostedPublicRoute(method, path) {
  const verb=String(method||'').toUpperCase(),route=String(path||'').toLowerCase().replace(/\/+$/,'')||'/';
  return (verb==='GET'||verb==='HEAD') ? PUBLIC_GET.has(route) : verb==='POST' ? PUBLIC_POST.has(route) : false;
}

/* Railway sets these on every deployment; railway.json starts this same server. */
const RAILWAY = ['RAILWAY_ENVIRONMENT', 'RAILWAY_ENVIRONMENT_ID', 'RAILWAY_ENVIRONMENT_NAME', 'RAILWAY_PROJECT_ID', 'RAILWAY_SERVICE_ID'];

/** True when a hosting platform runs this server. One rule for every feature that belongs to the PC only. */
export function isHostedRuntime(env = process.env) {
  return RAILWAY.some((key) => Boolean(env[key])) || String(env.RENDER || '').toLowerCase() === 'true' || Boolean(env.RENDER_SERVICE_ID) || env.SHELRICKTECK_RUNTIME === 'render-readonly';
}

/** Why a request is refused on a hosted runtime, or null when it may pass. */
export function hostedRefusal({ method, path, body } = {}) {
  const verb = String(method || '').toUpperCase();
  const route = String(path || '').toLowerCase().replace(/\/+$/, '') || '/';
  if (verb === 'OPTIONS') return null;
  if (BROKER.test(route)) return 'HOSTED_NO_BROKER';
  if (verb === 'GET' || verb === 'HEAD') return null;
  if (verb === 'POST') {
    if (ANALYSIS.has(route) || STOPS.has(route)) return null;
    if (route === '/api/ctl/killswitch' && (body?.on === true || body?.on === 'true' || body?.on === 1)) return null;
  }
  return 'HOSTED_READ_ONLY';
}

export function hostedGuard(config) {
  return (req, res, next) => {
    if (!config?.hosted) return next();
    const code = hostedRefusal(req);
    if (!code) return next();
    return res.set('Cache-Control', 'no-store').status(403).json({
      error: 'HOSTED_READ_ONLY', code,
      detail: 'This hosted copy is analysis only. Broker accounts, orders and settings changes work only in the app on your PC.'
    });
  };
}
