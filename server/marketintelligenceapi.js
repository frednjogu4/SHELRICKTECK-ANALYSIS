/* Read-only ID lookup for the integrated workspace. It reads the existing durable signal store; it never writes or contacts a broker. */
import { rateLimit } from './lib/limits.js';
import { log } from './lib/log.js';
import { RELEASE_POLICY } from './lib/releasepolicy.js';
import { SIGNAL_TIMEFRAMES } from './lib/snipersignalstrategy.js';
import { validSymbol } from './lib/analysiscontract.js';
import { readMaStrategy } from './lib/mastrategy.js';

const ID = /^[a-f0-9]{64}$/;
const KNOWN = new Set(['EURUSD','GBPUSD','USDJPY','GBPJPY','AUDUSD','USDCAD','USDCHF','NZDUSD','XAUUSD','XAGUSD','US30','NAS100','US500','SPX500','GER40','UK100','USOIL','UKOIL','BTCUSD','ETHUSD']);
const FLAGS = Object.freeze({ mode: RELEASE_POLICY.mode, executionAvailable: RELEASE_POLICY.executionAvailable, automaticEntries: RELEASE_POLICY.automaticEntries, automaticClosures: RELEASE_POLICY.automaticClosures, realExecution: RELEASE_POLICY.realExecution });
const own = v => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v, max = 100) => typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;
const finite = v => typeof v === 'number' && Number.isFinite(v) ? v : null;
const positive = v => { const n = finite(v); return n !== null && n > 0 ? n : null; };
const pick = (o, keys) => Object.fromEntries(keys.filter(k => o[k] !== undefined).map(k => [k, o[k]]));

/** An explicit allowlist: never return broker/account fields or arbitrary stored content. */
export function publicAnalysis(raw) {
  if (!own(raw) || typeof raw.id !== 'string' || !ID.test(raw.id) || (raw.signal_id !== undefined && raw.signal_id !== null && raw.signal_id !== raw.id) || !validSymbol(raw.symbol) || !KNOWN.has(String(raw.symbol).replace(/[^A-Z0-9]/gi, '').toUpperCase()) || !Object.hasOwn(SIGNAL_TIMEFRAMES, raw.timeframe) || !['BUY', 'SELL'].includes(raw.side)) return null;
  const evidence = own(raw.evidence) ? raw.evidence : {}, r = own(evidence.readings) ? evidence.readings : {};
  const readings = {};
  const strategy = readMaStrategy(r.maStrategy) ?? readMaStrategy(evidence.maStrategy) ?? readMaStrategy(raw.maStrategy) ?? readMaStrategy(own(raw.indicators) ? raw.indicators.maStrategy : null);
  if (strategy) readings.maStrategy = strategy;
  for (const key of ['observedAt', 'price', 'rsi', 'ema20', 'ema50', 'ema200', 'atr', 'volume']) if (finite(r[key]) !== null) readings[key] = finite(r[key]);
  for (const key of ['macd', 'bollinger', 'breakout', 'swing']) if (own(r[key])) {
    const keys = key === 'macd' ? ['line', 'signal', 'histogram'] : key === 'bollinger' ? ['upper', 'mid', 'lower'] : key === 'breakout' ? ['previousHigh', 'previousLow', 'close', 'open'] : ['high', 'low', 'bars'];
    readings[key] = Object.fromEntries(keys.filter(k => finite(r[key][k]) !== null).map(k => [k, finite(r[key][k])]));
  }
  const ev = {};
  if (positive(evidence.closedCandles) !== null) ev.closedCandles = positive(evidence.closedCandles);
  if (typeof evidence.breakoutConfirmed === 'boolean') ev.breakoutConfirmed = evidence.breakoutConfirmed;
  if (Object.keys(readings).length) ev.readings = readings;
  if (Array.isArray(evidence.conflicts)) ev.conflicts = evidence.conflicts.filter(v => typeof v === 'string').slice(0, 12).map(v => v.trim().slice(0, 180)).filter(Boolean);
  for (const key of ['news', 'spread']) if (typeof evidence[key] === 'string' && /^[A-Z_]{1,32}$/.test(evidence[key])) ev[key] = evidence[key];
  const p = { id: raw.id, signal_id: raw.id, symbol: raw.symbol, timeframe: raw.timeframe, side: raw.side, direction: raw.side,
    generated_at: positive(raw.generated_at), createdAt: positive(raw.createdAt), candleCloseAt: positive(raw.candleCloseAt), quote_timestamp: positive(raw.quote_timestamp),
    lastEvaluatedAt: positive(raw.lastEvaluatedAt), closedAt: positive(raw.closedAt), resolvedAt: positive(raw.resolvedAt),
    entry: positive(raw.entry ?? raw.proposed_entry), stop_loss: positive(raw.stop_loss ?? raw.sl ?? raw.proposed_stop_loss), tp1: positive(raw.tp1), tp2: positive(raw.tp2), expiresAt: positive(raw.expiresAt ?? raw.expiry),
    status: text(raw.status, 40), reason: typeof raw.reason === 'string' && /^[A-Z_]{1,80}$/.test(raw.reason) ? raw.reason : null,
    market_data_source: text(raw.market_data_source ?? raw.source, 100), source: text(raw.source ?? raw.market_data_source, 100), evidence: ev };
  if (typeof raw.stale === 'boolean') p.stale = raw.stale;
  if (strategy) p.maStrategy = strategy;
  if (finite(raw.rrAchieved) !== null) p.rrAchieved = finite(raw.rrAchieved);
  if (own(raw.indicators)) {
    const indicators = {};
    for (const key of ['rsi', 'ema20', 'ema50', 'ema200', 'atr', 'biasScore']) if (finite(raw.indicators[key]) !== null) indicators[key] = finite(raw.indicators[key]);
    if (typeof raw.indicators.trend === 'string') indicators.trend = text(raw.indicators.trend, 40);
    if (strategy) indicators.maStrategy = strategy;
    if (Object.keys(indicators).length) p.indicators = indicators;
  }
  if (Array.isArray(raw.proposed_take_profit)) p.proposed_take_profit = raw.proposed_take_profit.slice(0, 2).map(positive);
  return pick(p, Object.keys(p));
}

export function mountMarketIntelligenceWorkspaceApi(app, service, { limiter = rateLimit({ windowMs: 60000, max: 30, name: 'market-intelligence-lookup' }), audit = (event, detail) => log.info('market.intelligence', { event, ...detail }) } = {}) {
  const path = '/api/market-intelligence/analyses/:id';
  const send = (res, status, body) => res.status(status).set('Cache-Control', 'no-store').json({ ...body, ...FLAGS });
  app.all(path, (req, res, next) => { const json = res.json.bind(res); res.json = body => json({ ...body, ...FLAGS }); next(); }, limiter, (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') { audit('lookup_rejected', { status: 405 }); return send(res.set('Allow', 'GET, HEAD'), 405, { error: 'READ_ONLY', detail: 'Only GET and HEAD are available; no transaction or order endpoint exists.' }); }
    const id = String(req.params.id || '');
    if (!ID.test(id)) { audit('lookup_rejected', { status: 400 }); return send(res, 400, { error: 'INVALID_ANALYSIS_ID', detail: 'Use the exact durable analysis ID from an existing record.' }); }
    if (!service?.store || typeof service.store.get !== 'function') { audit('lookup_unavailable', { status: 503 }); return send(res, 503, { error: 'ANALYSIS_SERVICE_UNAVAILABLE', detail: 'The existing durable service is unavailable. No value was inferred.' }); }
    try {
      const raw = service.store.get(id);
      if (!raw) { audit('lookup_not_found', { status: 404, id }); return send(res, 404, { error: 'ANALYSIS_NOT_FOUND', detail: 'The analysis ID was not found in the existing service history.' }); }
      const analysis = publicAnalysis(raw);
      if (!analysis || analysis.id !== id) { audit('lookup_rejected', { status: 422, id }); return send(res, 422, { error: 'ANALYSIS_RECORD_INVALID', detail: 'The stored market, timeframe or ID is invalid. The original record was not changed.' }); }
      audit('lookup', { status: 200, id });
      return send(res, 200, { analysis });
    } catch { audit('lookup_failed', { status: 503, id }); return send(res, 503, { error: 'ANALYSIS_STORAGE_UNAVAILABLE', detail: 'The existing service could not read this record. No value was inferred.' }); }
  });
}
