/* ================================================================
 * Market data + canonical signals — read-only HTTP API (framework-neutral core)
 *
 *   GET /api/market/providers            capabilities, config check, health
 *   GET /api/market/providers/health     health; ?check=1 runs one real probe per provider (max once a minute)
 *   GET /api/market/instruments          catalogue with evidence-based status; ?asset_class= ; ?verify=1 re-checks listings
 *   GET /api/market/instruments/:symbol  one instrument
 *   GET /api/market/candles              ?symbol=&timeframe=&limit=&provider=
 *   GET /api/market/quote                ?symbol=&provider=
 *   GET /api/market/timeframes           M1 M5 M15 H1 H4 D1 and accepted aliases
 *   GET /api/market/data-quality         latest validation per instrument/timeframe + fallback log
 *   GET /api/market/diagnostics          ?symbol=&timeframes=M5,H1 live per-timeframe read: provider, candles, last closed, age, duration, error, readiness
 *   GET /api/market/news                 Finnhub market headlines (when configured)
 *   GET /api/signals                     ?symbol=&timeframe= | ?symbols=A,B (max 10; 3 in the Worker) | no symbol: latest results (no fetch)
 *   GET /api/signals/status              engine, strategy, storage, counts
 * Canonical history: GET /api/signals/history?source=canonical.
 *
 * routeMarketRequest() is framework-neutral so the Express server and the
 * Cloudflare Worker answer with the same code. GET only. Responses never
 * contain keys; every body carries mode ANALYSIS_ONLY, executionAvailable:false.
 * ================================================================ */
import { ASSET_CLASSES } from './catalogue.js';

const RO = Object.freeze({ mode: 'ANALYSIS_ONLY', executionAvailable: false, realExecution: false });
const TOKEN_RE = /^[A-Za-z0-9^][A-Za-z0-9 /:._^-]{0,31}$/;
/* Parameterised routes (matched by regex in routeMarketRequest); listed for the API-contract inventory. */
export const MARKET_PARAM_ROUTES = Object.freeze(['/api/market/instruments/:symbol']);
export const MARKET_ROUTES = Object.freeze(['/api/market/providers', '/api/market/providers/health', '/api/market/instruments', '/api/market/candles', '/api/market/quote', '/api/market/timeframes', '/api/market/data-quality', '/api/market/diagnostics', '/api/market/news', '/api/signals', '/api/signals/status']);
/** Routes that may call a provider (stricter rate limit). */
export const PROVIDER_BACKED = Object.freeze(new Set(['/api/market/candles', '/api/market/diagnostics', '/api/market/quote', '/api/market/news', '/api/signals']));

const token = (v) => { const s = typeof v === 'string' ? v.trim() : ''; return TOKEN_RE.test(s) ? s : null; };

/**
 * @param {string} pathname
 * @param {URLSearchParams} q
 * @param {{marketData, signals, runtime?: 'node'|'worker', state?: {lastVerifyAt:number}, now?: () => number}} ctx
 * @returns {Promise<{status:number, body:object}|null>} null when the path is not a market-data route
 */
export async function routeMarketRequest(pathname, q, ctx) {
  const { marketData, signals, runtime = 'node', state = {}, now = () => Date.now() } = ctx;
  const path = pathname.replace(/\/+$/, '') || '/';
  const ok = (body) => ({ status: 200, body: { ...body, ...RO } });
  const bad = (status, body) => ({ status, body: { ...body, ...RO } });
  try {
    switch (path) {
      case '/api/market/providers': return ok(marketData.providers());
      case '/api/market/providers/health': return ok(await marketData.health({ check: q.get('check') === '1' }));
      case '/api/market/timeframes': return ok(marketData.timeframes());
      case '/api/market/data-quality': return ok(marketData.dataQuality());
      case '/api/market/diagnostics': {
        const symbol = token(q.get('symbol') || 'XAUUSD');
        if (!symbol) return bad(400, { error: 'symbol_invalid' });
        const tfs = q.get('timeframes') ? String(q.get('timeframes')).split(',').map((t) => t.trim()).filter(Boolean).slice(0, 7) : null;
        return ok(await marketData.diagnostics({ symbol, timeframes: tfs }));
      }
      case '/api/market/instruments': {
        const ac = q.get('asset_class') ? String(q.get('asset_class')).toUpperCase() : null;
        if (ac && !ASSET_CLASSES.includes(ac)) return bad(400, { error: 'asset_class_invalid', detail: 'asset_class must be one of ' + ASSET_CLASSES.join(', ') + '.' });
        let verification = null;
        if (q.get('verify') === '1') {
          if (runtime === 'worker') verification = { started: false, reason: 'Listing verification is not run in the Worker (subrequest cap); it runs on the PC or Render server.' };
          else if (now() - (state.lastVerifyAt || 0) < 5 * 60_000) verification = { started: false, reason: 'A verification ran less than 5 minutes ago.' };
          else { state.lastVerifyAt = now(); verification = { started: true, ...(await marketData.verifyAll({})) }; }
        }
        return ok({ ...marketData.instruments({ assetClass: ac }), verification });
      }
      case '/api/market/candles': {
        const symbol = token(q.get('symbol'));
        if (!symbol) return bad(400, { error: 'symbol_required' });
        const raw = q.get('limit');
        const limit = raw === null ? 300 : /^\d{1,4}$/.test(raw) ? Number(raw) : NaN;
        return ok(await marketData.candles({ symbol, timeframe: q.get('timeframe') || q.get('tf') || 'H1', limit, provider: token(q.get('provider')) }));
      }
      case '/api/market/quote': {
        const symbol = token(q.get('symbol'));
        if (!symbol) return bad(400, { error: 'symbol_required' });
        return ok(await marketData.quote({ symbol, provider: token(q.get('provider')) }));
      }
      case '/api/market/news': {
        const category = q.get('category') || 'general';
        if (!['general', 'forex', 'crypto', 'merger'].includes(category)) return bad(400, { error: 'category_invalid' });
        return ok(await marketData.news({ category, limit: 30 }));
      }
      case '/api/signals/status': return ok({ ...signals.status(), runtime });
      case '/api/signals': {
        const tf = q.get('timeframe') || q.get('tf') || 'H1';
        if (q.get('symbol')) {
          const symbol = token(q.get('symbol'));
          if (!symbol) return bad(400, { error: 'symbol_invalid' });
          return ok({ signals: [await signals.analyze({ symbol, timeframe: tf })] });
        }
        if (q.get('symbols')) {
          const max = runtime === 'worker' ? 3 : 10;
          const list = String(q.get('symbols')).split(',').map((s) => token(s)).filter(Boolean);
          if (!list.length || list.length > max) return bad(400, { error: 'symbols_invalid', detail: 'Give 1 to ' + max + ' comma-separated symbols.' });
          return ok({ signals: await signals.analyzeMany({ symbols: list, timeframe: tf }) });
        }
        return ok({ signals: signals.latest(), note: 'Latest stored results; add ?symbol= to analyse now.' });
      }
      default: {
        const m = /^\/api\/market\/instruments\/([^/]+)$/.exec(path);
        if (m) {
          let s = null; try { s = token(decodeURIComponent(m[1])); } catch { s = null; }
          const row = s ? marketData.instrument(s) : null;
          return row ? ok(row) : bad(404, { error: 'unknown_instrument' });
        }
        return null;
      }
    }
  } catch (e) {
    if (e && e.status === 400) return bad(400, { error: String(e.code || 'invalid_request').toLowerCase(), detail: e.message });
    throw e;
  }
}

