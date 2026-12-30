/* ================================================================
 * Market data — Deriv public feed adapter (WebSocket, keyless, read-only)
 *
 * Wraps the existing public feed layer (server/lib/derivfeed.js: TTL
 * cache, in-flight de-duplication, concurrency cap, public-scope guard
 * that only allows ticks, candles and active_symbols). Nothing here can
 * authorise an account or send a contract request.
 *
 * Deriv publishes no volume for these markets, so volume is null.
 * Instrument existence is confirmed from Deriv's own active_symbols list
 * (code, name, market, open / suspended flags).
 * ================================================================ */
import { ProviderError } from '../http.js';
import { createHealth, assertLimit, timed } from './base.js';
import { normalizeTimeframe, MD_TIMEFRAMES, MD_TF_ORDER } from '../timeframes.js';

const CODE_RE = /^[A-Za-z0-9_]{2,32}$/;

/** Map the feed layer's plain Errors onto provider error codes (messages are never passed on). */
export function derivError(e) {
  if (e instanceof ProviderError) return e;
  const msg = String(e && e.message || '');
  /* Transport facts the feed layers attach (cloudflare/worker.js feedError, server/lib/derivsocket.js):
     how it failed, the handshake HTTP status, the WebSocket close code, Deriv's own error code, the
     endpoint label (host + path, never a query) and the elapsed time. They are kept, not discarded, so
     /api/market/diagnostics and provider health can say WHY Deriv failed. No credential is involved. */
  const diag = {
    transport: 'websocket', kind: e?.kind, http_status: e?.httpStatus, close_code: e?.closeCode,
    provider_code: e?.providerCode || (/^[A-Za-z]+$/.test(String(e?.code || '')) ? e.code : undefined),
    endpoint: e?.endpoint, candidate: e?.candidate, elapsed_ms: e?.elapsedMs, paused_ms: e?.pausedMs, cause: msg
  };
  const code = String(diag.provider_code || '');
  if (/timeout/i.test(msg) || e?.kind === 'timeout') return new ProviderError('TIMEOUT', { diag });
  if (/InvalidSymbol|no live feed|invalid Deriv market code|MarketIsClosed.*InvalidSymbol/i.test(msg) || code === 'InvalidSymbol') return new ProviderError('UNSUPPORTED_INSTRUMENT', { diag });
  if (/queue is full|RateLimit|rate limit/i.test(msg) || e?.code === 'DERIV_QUEUE_FULL' || code === 'RateLimit' || e?.httpStatus === 429) return new ProviderError('RATE_LIMITED', { retryAfterMs: 10_000, diag });
  if (/empty candles|no valid candle|no usable candles|no current tick|no current quote|no active-symbol/i.test(msg)) return new ProviderError('EMPTY_RESPONSE', { diag });
  if (e?.kind === 'provider') return new ProviderError('BAD_RESPONSE', { detail: 'Deriv answered with an error', diag });
  return new ProviderError('PROVIDER_UNAVAILABLE', { detail: 'Deriv public feed failed', diag });
}

export function createDerivAdapter({ feed = {}, env = {}, now = () => Date.now() } = {}) {
  const disabled = env.MARKET_DATA_DERIV_DISABLED === '1';
  const usable = !disabled && typeof feed.fetchCandlesByCode === 'function';
  const health = createHealth({ id: 'deriv', name: 'Deriv public feed', configured: usable, now });

  function getCapabilities() {
    return {
      id: 'deriv', name: 'Deriv public feed', kind: 'websocket', role: 'existing keyless feed (forex, metals, crypto, synthetics)', requires_key: false, configured: usable,
      timeframes: usable ? [...MD_TF_ORDER] : [], candles: usable, quote: usable && typeof feed.fetchTickByCode === 'function', news: false,
      asset_classes: ['FOREX', 'METALS', 'CRYPTO', 'ENERGY'],
      limits: { note: 'Shared public WebSocket with cache, in-flight de-duplication and a concurrency cap.' },
      notes: disabled ? 'Disabled by MARKET_DATA_DERIV_DISABLED=1.' : usable ? null : 'No Deriv transport in this environment.',
      docs: 'https://api.deriv.com'
    };
  }

  async function activeSymbols() {
    if (typeof feed.fetchActiveSymbols !== 'function') throw new ProviderError('NOT_CONFIGURED');
    try { return await feed.fetchActiveSymbols(); } catch (e) { throw derivError(e); }
  }

  async function verifyInstrument(candidate) {
    const checkedAt = now();
    if (!usable) return { status: 'NOT_CONFIGURED', evidence: null, checked_at: checkedAt };
    let rows;
    try { rows = await timed(health, activeSymbols, { data: false }); }
    catch (e) { return { status: 'UNVERIFIED', error: e.code || 'PROVIDER_UNAVAILABLE', evidence: null, checked_at: checkedAt }; }
    const m = candidate.match || {};
    const hit = Array.isArray(rows) && rows.find((r) => r.code === m.code && (!m.market || r.market === m.market) && (!m.nameIncludes || String(r.name).toLowerCase().includes(m.nameIncludes)));
    if (!hit) return { status: 'NOT_LISTED', evidence: { endpoint: 'active_symbols', rows_checked: Array.isArray(rows) ? rows.length : 0 }, checked_at: checkedAt };
    return { status: 'VERIFIED', evidence: { endpoint: 'active_symbols', record: { code: hit.code, name: hit.name, market: hit.market, submarket: hit.submarket, open: hit.open, suspended: hit.suspended } }, checked_at: checkedAt };
  }

  async function getInstruments() { return timed(health, activeSymbols, { data: false }); }

  async function getCandles({ symbol, timeframe, limit = 300 } = {}) {
    if (!usable) throw new ProviderError('NOT_CONFIGURED');
    const tf = normalizeTimeframe(timeframe);
    if (!tf) throw new ProviderError('INVALID_REQUEST', { detail: 'unsupported timeframe' });
    if (!CODE_RE.test(String(symbol || ''))) throw new ProviderError('INVALID_REQUEST', { detail: 'invalid Deriv code' });
    const n = assertLimit(limit, 5000);
    const raw = await timed(health, async () => {
      try { return await feed.fetchCandlesByCode(symbol, MD_TIMEFRAMES[tf], n, 1, { acrossClosures: true }); }
      catch (e) { throw derivError(e); }
    });
    if (!Array.isArray(raw) || !raw.length) throw new ProviderError('EMPTY_RESPONSE');
    const rows = raw.map((c) => ({ time: Number(c.time ?? c.epoch), open: c.open, high: c.high, low: c.low, close: c.close, volume: null }));
    return { rows, meta: { provider_symbol: symbol, exchange: 'Deriv', timezone: 'UTC' } };
  }

  async function getQuote({ symbol } = {}) {
    if (!usable || typeof feed.fetchTickByCode !== 'function') throw new ProviderError('NOT_CONFIGURED');
    if (!CODE_RE.test(String(symbol || ''))) throw new ProviderError('INVALID_REQUEST', { detail: 'invalid Deriv code' });
    const tick = await timed(health, async () => { try { return await feed.fetchTickByCode(symbol); } catch (e) { throw derivError(e); } });
    const price = Number(tick && tick.quote), epoch = Number(tick && tick.epoch);
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(epoch)) throw new ProviderError('EMPTY_RESPONSE');
    return { price, bid: null, ask: null, timestamp: epoch * 1000, exchange: 'Deriv', market_open: null };
  }

  async function probe() { const rows = await getInstruments(); return { symbols: Array.isArray(rows) ? rows.length : 0 }; }

  return { id: 'deriv', configured: usable, getCapabilities, getInstruments, verifyInstrument, getCandles, getQuote, probe, alignment: () => 'utc', getHealth: () => health.snapshot(), secrets: () => [] };
}
