/* ================================================================
 * Market data — Yahoo Finance public chart adapter (keyless, D1 only)
 *
 * The app already reads daily index levels (^DJI, ^GSPC, ^NDX, ^GDAXI)
 * from Yahoo's public chart endpoint (server/lib/indices.js). It is an
 * unofficial endpoint with no SLA, so it is kept as a labelled DAILY
 * source for cash indices only. Daily bars open at the exchange session
 * start (not UTC midnight), so they are validated without UTC alignment.
 * Rows whose prices are all null (no session) are skipped and counted;
 * partly-null rows are passed on so the validator rejects them.
 * ================================================================ */
import { ProviderError, requestJson, createRateLimiter, createGate } from '../http.js';
import { createHealth, intEnv, assertProviderSymbol, assertLimit, timed } from './base.js';
import { normalizeTimeframe } from '../timeframes.js';

export const YAHOO_CHART_ORIGIN = 'https://query1.finance.yahoo.com/v8/finance/chart/';

export function parseYahooRows(json) {
  const r = json && json.chart && Array.isArray(json.chart.result) ? json.chart.result[0] : null;
  if (json && json.chart && json.chart.error) throw new ProviderError(/not found|no data/i.test(String(json.chart.error.description || json.chart.error.code || '')) ? 'UNSUPPORTED_INSTRUMENT' : 'BAD_RESPONSE');
  const ts = r && r.timestamp, q = r && r.indicators && r.indicators.quote && r.indicators.quote[0];
  if (!r) throw new ProviderError('BAD_RESPONSE');
  if (!Array.isArray(ts) || !ts.length || !q) throw new ProviderError('EMPTY_RESPONSE');
  const rows = []; let skipped = 0;
  for (let i = 0; i < ts.length; i++) {
    const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i];
    if (o == null && h == null && l == null && c == null) { skipped++; continue; }
    rows.push({ time: Number(ts[i]), open: o ?? NaN, high: h ?? NaN, low: l ?? NaN, close: c ?? NaN, volume: q.volume?.[i] ?? null });
  }
  return { rows, skipped, meta: r.meta || {} };
}

export function createYahooAdapter({ fetchImpl = globalThis.fetch, env = {}, now = () => Date.now(), sleep, timeoutMs } = {}) {
  const enabled = env.MARKET_DATA_YAHOO_DISABLED !== '1';
  const health = createHealth({ id: 'yahoo', name: 'Yahoo Finance public chart', configured: enabled, now });
  const limiter = createRateLimiter({ perMinute: 30, clock: now });
  const gate = createGate({ max: 2, maxQueued: 16 });
  const tmo = intEnv(timeoutMs ?? env.MARKET_DATA_TIMEOUT_MS, 9000, 1000, 60_000);

  function getCapabilities() {
    return {
      id: 'yahoo', name: 'Yahoo Finance public chart', kind: 'rest', role: 'existing daily source for cash indices (unofficial, no SLA)', requires_key: false, configured: enabled,
      timeframes: enabled ? ['D1'] : [], candles: enabled, quote: false, news: false, asset_classes: ['INDICES'],
      limits: { per_minute: 30, note: 'Daily bars only; the newest bar is the session in progress until a day after it opened.' }, docs: null
    };
  }

  async function getCandles({ symbol, timeframe, limit = 300, signal } = {}) {
    if (!enabled) throw new ProviderError('NOT_CONFIGURED');
    if (normalizeTimeframe(timeframe) !== 'D1') throw new ProviderError('UNSUPPORTED_INSTRUMENT', { detail: 'daily bars only' });
    const n = assertLimit(limit, 1000);
    const url = YAHOO_CHART_ORIGIN + encodeURIComponent(assertProviderSymbol(symbol)) + '?interval=1d&range=' + (n > 240 ? '2y' : '1y');
    const json = await timed(health, () => requestJson({ fetchImpl, url, headers: { 'user-agent': 'Mozilla/5.0 (compatible; aurum-indices)' }, timeoutMs: tmo, retries: 1, sleep, signal, limiter, gate }));
    const { rows, skipped, meta } = parseYahooRows(json);
    if (meta.symbol && String(meta.symbol).toUpperCase() !== symbol.toUpperCase()) throw new ProviderError('BAD_RESPONSE', { detail: 'symbol mismatch' });
    if (meta.dataGranularity && meta.dataGranularity !== '1d') throw new ProviderError('BAD_RESPONSE', { detail: 'interval mismatch' });
    if (!rows.length) throw new ProviderError('EMPTY_RESPONSE');
    return { rows: rows.slice(-n), meta: { provider_symbol: symbol, exchange: meta.exchangeName || null, timezone: meta.exchangeTimezoneName || null, skipped_empty_rows: skipped } };
  }

  /** The chart answer itself is the evidence that the symbol exists. */
  async function verifyInstrument(candidate, { signal } = {}) {
    const checkedAt = now();
    if (!enabled) return { status: 'NOT_CONFIGURED', evidence: null, checked_at: checkedAt };
    try {
      const out = await getCandles({ symbol: candidate.provider_symbol, timeframe: 'D1', limit: 30, signal });
      return { status: 'VERIFIED', evidence: { endpoint: 'v8/finance/chart', record: { symbol: candidate.provider_symbol, exchange: out.meta.exchange, timezone: out.meta.timezone } }, checked_at: checkedAt };
    } catch (e) {
      return e.code === 'UNSUPPORTED_INSTRUMENT' ? { status: 'NOT_LISTED', evidence: { endpoint: 'v8/finance/chart' }, checked_at: checkedAt } : { status: 'UNVERIFIED', error: e.code || 'PROVIDER_UNAVAILABLE', evidence: null, checked_at: checkedAt };
    }
  }

  return {
    id: 'yahoo', configured: enabled, getCapabilities, verifyInstrument, getCandles,
    getInstruments: async () => [], getQuote: async () => { throw new ProviderError('UNSUPPORTED_INSTRUMENT', { detail: 'no quote endpoint used' }); },
    /* One real daily read (S&P 500) so health reflects an actual request, never an assumption. */
    probe: enabled ? async () => { const out = await getCandles({ symbol: '^GSPC', timeframe: 'D1', limit: 5 }); return { rows: out.rows.length }; } : null, alignment: () => 'none', getHealth: () => health.snapshot({ limits: limiter.stats() }), secrets: () => []
  };
}
