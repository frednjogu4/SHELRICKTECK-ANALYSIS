import { DEFAULT_MONITOR_SYMBOLS, finite, positive, timestamp } from './contract.js';
import { atrAt, marketSession, normalizeCandles, orderBook } from './market.js';
import { INSTRUMENTS } from '../symbols.js';
import { createSignalGraph, addInstrumentGraph } from './graph.js';
import { health, providerFailure } from './health.js';
import { derivativesEvidence, fundingEvidence, observationTime } from './sources.js';

const instrumentMap = new Map(INSTRUMENTS.map(i => [i.s, i]));
const category = s => s === 'SPY' ? 'etf' : s === 'AAPL' ? 'stock' : s === 'USOIL' || s === 'UKOIL' || s === 'WTI' || s === 'BRENT' ? 'oil' : 'unknown';
const cleanSymbol = s => String(s || '').trim().toUpperCase().slice(0, 48);
export function monitorSymbols(env = {}) { const raw = env.SNIPER_MONITOR_SYMBOLS; if (raw == null || !String(raw).trim()) return [...DEFAULT_MONITOR_SYMBOLS]; return [...new Set(String(raw).split(',').map(cleanSymbol).filter(s => /^[A-Z0-9][A-Z0-9 /._-]{0,47}$/.test(s)))].slice(0, 24); }
export function monitorConfig(env = {}) { const seconds = Number(env.SNIPER_MONITOR_INTERVAL_SECONDS); return { symbols: monitorSymbols(env), intervalMs: finite(seconds) && seconds >= 15 ? Math.min(seconds, 300) * 1000 : 15000, staleMs: Math.max(15000, Math.min(300000, Number(env.SNIPER_MONITOR_STALE_MS) || 60000)), enabled: String(env.SNIPER_INTELLIGENCE_MONITOR || 'true').toLowerCase() !== 'false' }; }
const safeError = e => providerFailure(e, 'PROVIDER_UNAVAILABLE');
const publicSource = value => typeof value === 'string' && value.trim() ? value.trim().slice(0, 120) : null;
const snapshot = (source, previous, configured) => source && previous ? { ...source, health: { ...source.health, lastSuccessAt: previous.lastSuccessAt ?? source.health.lastSuccessAt } } : source && !configured ? { ...source, health: { ...source.health, connection: 'DISCONNECTED' } } : source;

export function createMonitor({ symbols = DEFAULT_MONITOR_SYMBOLS, fetchQuote = null, fetchCandles = null, fetchBook = null, fetchDerivatives = null, fetchNews = null, clock = Date.now, staleMs = 60000, intervalMs = 15000, storage = null } = {}) {
  let running = false, cycle = 0, last = null; const history = new Map();
    const task = async (fn, ...args) => typeof fn === 'function' ? fn(...args) : null;
  async function tick() {
    if (running) return last;
    running = true; const started = clock(), now = started, rows = [], graph = createSignalGraph({ now: clock, maxAgeMs: staleMs });
    try {
      for (const rawSymbol of symbols) {
        const symbol = cleanSymbol(rawSymbol), inst = instrumentMap.get(symbol) || { s: symbol, c: category(symbol) }, prior = history.get(symbol) || {};
        const row = { symbol, category: inst.c, provider: inst.deriv ? 'Deriv public' : null, connection: 'UNAVAILABLE', price: null, quoteAt: null, ageMs: null, freshness: 'UNAVAILABLE', session: marketSession(inst, now), volatility: null, liquidity: null, funding: null, derivatives: null, news: null, alerts: [], signalUpdates: [], lastSuccess: prior.quote?.lastSuccessAt || null, lastError: null, health: null, candleHealth: null };
        try {
          const q = await task(fetchQuote, symbol), at = observationTime(q?.timestamp ?? q?.at ?? q?.epoch);
          if (q && positive(q.price ?? q.quote) && at !== null && at <= now + 1000) {
            row.price = q.price ?? q.quote; row.quoteAt = at; row.ageMs = Math.max(0, now - at); row.freshness = row.ageMs <= staleMs ? 'FRESH' : 'STALE'; row.connection = 'CONNECTED'; row.provider = publicSource(q.provider) || row.provider;
            if (row.freshness === 'FRESH') { row.lastSuccess = now; prior.quote = { lastSuccessAt: now }; }
            graph.registerSource({ id: `${symbol}|M15|price`, kind: 'price', instrument: symbol, timeframe: 'M15', provider: row.provider, correlationGroup: `${symbol}|M15|price-derived` });
            graph.observe(`${symbol}|M15|price`, { timestamp: at, value: row.price, reliability: 1, verified: q.verified === true });
            row.health = health('market-quote', row.freshness === 'FRESH' ? 'HEALTHY' : 'STALE', row.freshness === 'FRESH' ? null : 'MARKET_DATA_STALE', { at: now, lastSuccessAt: row.lastSuccess, provider: row.provider, instrument: symbol, dataTimestamp: at });
          } else { row.lastError = at !== null && at > now + 1000 ? 'INVALID_SOURCE_TIME' : 'QUOTE_UNAVAILABLE'; row.health = health('market-quote', at !== null && at > now + 1000 ? 'INVALID_DATA' : 'UNAVAILABLE', row.lastError, { at: now, lastSuccessAt: row.lastSuccess, provider: row.provider, instrument: symbol, dataTimestamp: at }); }
        } catch (e) { row.lastError = safeError(e); row.health = health('market-quote', 'UNAVAILABLE', row.lastError, { at: now, lastSuccessAt: row.lastSuccess, provider: row.provider, instrument: symbol }); }
        try {
          const raw = await task(fetchCandles, symbol, 'M15'), source = publicSource(raw?.source) || row.provider, verified = raw?.verified === true, normalized = normalizeCandles(raw?.candles || raw, { granularitySec: 900, timeframe: 'M15', symbol, now, allowCurrent: false, source, verified, volumeUnavailable: !!source?.toLowerCase().includes('deriv public'), fetchedAt: raw?.fetchedAt ?? null });
          if (normalized.candles.length >= 15 && !normalized.rejected) {
            const candles = normalized.candles, atr = atrAt(candles, candles.length - 1), latest = candles.at(-1);
            row.volatility = { atr, ratio: atr / latest.close, asOf: timestamp(latest.time) + 900000, candleTime: latest.time, source };
            prior.candles = { lastSuccessAt: now }; row.candleHealth = health('market-candles', 'HEALTHY', null, { at: now, lastSuccessAt: now, provider: source, instrument: symbol, dataTimestamp: normalized.dataTimestamp });
            graph.registerSource({ id: `${symbol}|M15|volatility`, kind: 'volatility', instrument: symbol, timeframe: 'M15', provider: source, correlationGroup: `${symbol}|M15|price-derived` });
            graph.observe(`${symbol}|M15|volatility`, { timestamp: timestamp(latest.time) + 900000, value: atr, reliability: 1, verified });
          } else { const code = normalized.rejected || 'INSUFFICIENT_CANDLES'; row.candleHealth = health('market-candles', normalized.rejected && !['NO_CANDLES', 'INSUFFICIENT_CANDLES'].includes(normalized.rejected) ? 'INVALID_DATA' : 'UNAVAILABLE', code, { at: now, lastSuccessAt: prior.candles?.lastSuccessAt || null, provider: source, instrument: symbol, dataTimestamp: normalized.dataTimestamp }); row.lastError ||= code; }
        } catch (e) { row.lastError ||= safeError(e); row.candleHealth = health('market-candles', 'UNAVAILABLE', row.lastError, { at: now, lastSuccessAt: prior.candles?.lastSuccessAt || null, provider: row.provider, instrument: symbol }); }
        try {
          const raw = await task(fetchBook, symbol); row.liquidity = snapshot(orderBook(raw, now, 15000, { instrument: symbol, configured: !!fetchBook, previous: prior.book }), prior.book, !!fetchBook);
          if (row.liquidity.available) { prior.book = row.liquidity.health; const id = `${symbol}|M15|order_book`; graph.registerSource({ id, kind: 'order_book', instrument: symbol, timeframe: 'M15', provider: raw.provider || null }); graph.observe(id, { timestamp: row.liquidity.timestamp, value: row.liquidity.totalDepth, reliability: 1, verified: raw.verified === true }); }
        } catch (e) { row.liquidity = snapshot(orderBook(null, now, 15000, { instrument: symbol, configured: !!fetchBook, error: e, previous: prior.book }), prior.book, !!fetchBook); }
        try {
          const raw = await task(fetchDerivatives, symbol); const opts = { instrument: symbol, configured: !!fetchDerivatives, previous: prior.derivatives };
          row.derivatives = snapshot(derivativesEvidence(raw, now, opts), prior.derivatives, !!fetchDerivatives); row.funding = snapshot(fundingEvidence(raw, now, { ...opts, previous: prior.funding }), prior.funding, !!fetchDerivatives);
          if (row.derivatives.available) prior.derivatives = row.derivatives.health; if (row.funding.available) prior.funding = row.funding.health;
          if (row.derivatives.available) { const id = `${symbol}|M15|funding`; graph.registerSource({ id, kind: 'funding', instrument: symbol, timeframe: 'M15', provider: raw.provider || null }); graph.observe(id, { timestamp: row.derivatives.timestamp, value: raw.fundingRate ?? null, reliability: 1, verified: raw.verified === true }); }
        } catch (e) { const opts = { instrument: symbol, configured: !!fetchDerivatives, error: e, previous: prior.derivatives }; row.derivatives = snapshot(derivativesEvidence(null, now, opts), prior.derivatives, !!fetchDerivatives); row.funding = snapshot(fundingEvidence(null, now, { ...opts, previous: prior.funding }), prior.funding, !!fetchDerivatives); }
        try {
          const n = await task(fetchNews, symbol); row.news = n ? { ...n, available: true } : { available: false, reason: 'NEWS_NOT_CONFIGURED' };
          if (n) { const id = `${symbol}|M15|news`; graph.registerSource({ id, kind: 'news', instrument: symbol, timeframe: 'M15', provider: n.provider || null }); graph.observe(id, { timestamp: n.timestamp ?? n.at, value: n.blocked ?? null, reliability: 1, verified: n.verified === true }); }
        } catch { row.news = { available: false, reason: 'NEWS_UNVERIFIED' }; }
        if (row.freshness !== 'FRESH') row.alerts.push(row.freshness === 'STALE' ? 'STALE_PRICE' : 'PRICE_UNAVAILABLE');
        if (row.volatility?.ratio > 0.05) row.alerts.push('HIGH_VOLATILITY'); if (!row.liquidity.available) row.alerts.push('LIQUIDITY_UNVERIFIED'); if (row.news?.blocked === true) row.alerts.push('NEWS_EVENT_RISK'); if (row.derivatives?.crowded === true) row.alerts.push('CROWDED_DERIVATIVES');
        addInstrumentGraph(graph, symbol, ['M15']); history.set(symbol, prior); rows.push(row);
      }
      const completedAt = clock(); const snapshotValue = { schema: 'sniper-monitor-v1', runtime: 'server', status: 'RUNNING', startedAt: started, completedAt, cycle: ++cycle, intervalMs, staleMs, configured: rows.length, connected: rows.filter(r => r.connection === 'CONNECTED').length, fresh: rows.filter(r => r.freshness === 'FRESH').length, rows, graph: graph.snapshot(), health: health('monitor', rows.some(r => r.freshness === 'FRESH') ? 'HEALTHY' : 'DEGRADED', rows.some(r => r.freshness === 'FRESH') ? null : 'NO_FRESH_MARKET_DATA', { at: completedAt }), note: 'Timestamps are provider observations; a scheduled snapshot is not a broker feed or an order path.' };
      last = snapshotValue; if (storage?.put) await storage.put('snapshot', snapshotValue); return snapshotValue;
    } finally { running = false; }
  }
  return { tick, status: () => last, load: async () => { if (storage?.get) { const stored = await storage.get('snapshot'); if (stored) { last = stored; cycle = Math.max(cycle, Number(stored.cycle) || 0); } } return last; } };
}
