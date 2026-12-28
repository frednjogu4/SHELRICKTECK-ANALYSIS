import { finite, positive } from './contract.js';
import { health, providerFailure } from './health.js';
import { safeText } from '../bridgediagnostics.js';

const label = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,79}$/.test(value.trim()) && !safeText(value).includes('[REDACTED]') ? value.trim() : null;
const symbol = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9 /._-]{0,47}$/.test(value.trim()) ? value.trim().toUpperCase() : null;
const canonical = value => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export function observationTime(value) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) { const ms = Date.parse(value); return Number.isFinite(ms) && ms > 0 ? ms : null; }
  if (typeof value === 'string' && value.trim() && !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(value.trim())) return null;
  const n = typeof value === 'number' || typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isFinite(n) && n > 0 ? n < 1e11 ? n * 1000 : n : null;
}
function coverage(raw, instrument) {
  if (!instrument) return null;
  const requested = canonical(instrument), declared = raw?.symbol ?? raw?.instrument ?? raw?.market;
  if (declared !== undefined && declared !== null) return canonical(declared) === requested;
  const list = raw?.symbols ?? raw?.instruments ?? raw?.coverage;
  if (Array.isArray(list)) return list.some(value => canonical(typeof value === 'string' ? value : value?.symbol || value?.instrument) === requested);
  if (typeof list === 'boolean') return list;
  return null;
}
function metadata(raw, at, instrument, previous) {
  return { provider: label(raw?.provider ?? raw?.source), connection: raw?.connection === 'CONNECTED' || raw?.connected === true ? 'CONNECTED' : raw?.connection === 'DISCONNECTED' || raw?.connected === false ? 'DISCONNECTED' : null, instrument: symbol(instrument), coverage: coverage(raw, instrument), dataTimestamp: observationTime(raw?.timestamp ?? raw?.at ?? raw?.epoch), lastSuccessAt: previous?.lastSuccessAt ?? null, at };
}
const stamp = (value, at, maxAge) => value === null ? 'MISSING' : value > at + 1000 ? 'FUTURE' : at - value > maxAge ? 'STALE' : 'FRESH';
function failure(component, code, at, meta, state = 'UNAVAILABLE', previous = null) { return health(component, state, code, { ...meta, at, lastSuccessAt: previous?.lastSuccessAt ?? null, freshness: state === 'STALE' ? 'STALE' : state === 'INVALID_DATA' ? 'INVALID_DATA' : 'UNAVAILABLE' }); }
export function sourceHealth(kind, raw, { now = Date.now(), instrument = null, configured = false, error = null, previous = null, maxAge = kind === 'order-book' ? 15000 : 300000 } = {}) {
  const book = kind === 'order-book', component = book ? 'order-book' : kind === 'funding' ? 'funding' : 'derivatives';
  const absent = book ? 'ORDER_BOOK_UNAVAILABLE' : kind === 'funding' ? 'FUNDING_UNAVAILABLE' : 'DERIVATIVES_NOT_CONNECTED';
  const invalid = book ? 'ORDER_BOOK_INVALID' : 'DERIVATIVES_INVALID', stale = book ? 'ORDER_BOOK_STALE' : 'DERIVATIVES_STALE';
  const meta = metadata(raw, now, instrument, previous);
  if (error) return failure(component, providerFailure(error, book ? 'ORDER_BOOK_UNAVAILABLE' : 'DERIVATIVES_UNAVAILABLE'), now, meta, 'UNAVAILABLE', previous);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return failure(component, configured && kind === 'derivatives' ? 'DERIVATIVES_UNAVAILABLE' : absent, now, meta, 'UNAVAILABLE', previous);
  if (raw.connected === false || raw.connection === 'DISCONNECTED') return failure(component, absent, now, meta, 'DISCONNECTED', previous);
  if (meta.coverage === false) return failure(component, 'INSTRUMENT_NOT_SUPPORTED', now, meta, 'UNAVAILABLE', previous);
  if (raw.verified === false || configured && raw.verified !== true) return failure(component, book ? 'ORDER_BOOK_UNAVAILABLE' : kind === 'funding' ? 'FUNDING_UNAVAILABLE' : 'DERIVATIVES_UNAVAILABLE', now, meta, 'DEGRADED', previous);
  const data = kind === 'funding' ? raw.fundingRate : book ? raw : raw.fundingRate ?? raw.fundingChange ?? raw.openInterest ?? raw.openInterestChange ?? raw.longShortRatio ?? raw.futuresBasis ?? raw.liquidations ?? raw.sentiment;
  if (data === undefined || data === null || data === '' || book && (!Array.isArray(raw.bids) || !Array.isArray(raw.asks))) return failure(component, absent, now, meta, 'UNAVAILABLE', previous);
  if (book && (!raw.bids.length || !raw.asks.length)) return failure(component, 'ORDER_BOOK_EMPTY', now, meta, 'UNAVAILABLE', previous);
  if (kind !== 'order-book' && ![raw.fundingRate, raw.fundingChange, raw.openInterest, raw.openInterestChange, raw.longShortRatio, raw.futuresBasis, raw.liquidations, raw.sentiment].some(v => finite(v) || typeof v === 'string' && !!v.trim())) return failure(component, invalid, now, meta, 'INVALID_DATA', previous);
  if (kind !== 'order-book' && ['fundingRate','fundingChange','openInterest','openInterestChange','longShortRatio','futuresBasis'].some(k => raw[k] !== undefined && raw[k] !== null && !finite(raw[k]))) return failure(component, invalid, now, meta, 'INVALID_DATA', previous);
  if (kind === 'funding' && !finite(raw.fundingRate)) return failure(component, invalid, now, meta, 'INVALID_DATA', previous);
  const t = stamp(meta.dataTimestamp, now, maxAge);
  if (t === 'MISSING' || t === 'FUTURE') return failure(component, invalid, now, meta, 'INVALID_DATA', previous);
  if (t === 'STALE') return failure(component, stale, now, meta, 'STALE', previous);
  if (book) {
    const rows = side => side.map(r => Array.isArray(r) ? r : r && typeof r === 'object' ? [r.price, r.quantity ?? r.size ?? r.amount] : null);
    const bids = rows(raw.bids), asks = rows(raw.asks);
    if ([...bids, ...asks].some(r => !r || r.length < 2 || !positive(r[0]) || !positive(r[1]))) return failure(component, invalid, now, meta, 'INVALID_DATA', previous);
    if (Math.max(...bids.map(r => r[0])) >= Math.min(...asks.map(r => r[0]))) return failure(component, 'CROSSED_ORDER_BOOK', now, meta, 'INVALID_DATA', previous);
  }
  return health(component, 'HEALTHY', null, { ...meta, at: now, lastSuccessAt: now, connection: meta.connection || (configured ? 'CONNECTED' : null), freshness: 'FRESH' });
}
export function bookEvidence(raw, now = Date.now(), options = {}) {
  const state = sourceHealth('order-book', raw, { ...options, now });
  if (state.status !== 'HEALTHY') return { available: false, visible: false, reason: state.code, health: state };
  const rows = side => side.slice(0, 100).map(r => Array.isArray(r) ? [r[0], r[1]] : [r.price, r.quantity ?? r.size ?? r.amount]);
  const bids = rows(raw.bids), asks = rows(raw.asks), bid = Math.max(...bids.map(r => r[0])), ask = Math.min(...asks.map(r => r[0]));
  const bidDepth = bids.reduce((sum, r) => sum + r[1], 0), askDepth = asks.reduce((sum, r) => sum + r[1], 0), total = bidDepth + askDepth;
  const clusters = [...bids, ...asks].filter(r => r[1] >= Math.max(bidDepth, askDepth) / Math.max(bids.length, asks.length) * 3).map(r => ({ price: r[0], quantity: r[1] }));
  const sorted = [...bids, ...asks].sort((a, b) => a[0] - b[0]);
  return { available: true, visible: true, timestamp: state.dataTimestamp, bid, ask, spread: ask - bid, bidDepth, askDepth, totalDepth: total, imbalance: total ? (bidDepth - askDepth) / total : 0, concentration: total ? Math.max(...bids.map(r => r[1]), ...asks.map(r => r[1])) / total : null, largeOrders: clusters, volumeClusters: clusters, gaps: sorted.slice(1).map((r, i) => ({ from: sorted[i][0], to: r[0] })), health: state, note: 'Displayed liquidity only; it can disappear and is not executed volume.' };
}
export function fundingEvidence(raw, now = Date.now(), options = {}) {
  const state = sourceHealth('funding', raw, { ...options, now });
  return { available: state.status === 'HEALTHY', reason: state.code, provider: state.provider || null, timestamp: state.dataTimestamp ?? null, value: state.status === 'HEALTHY' ? raw.fundingRate : null, health: state };
}
export function derivativesEvidence(raw, now = Date.now(), options = {}) {
  const state = sourceHealth('derivatives', raw, { ...options, now });
  const fields = ['fundingRate', 'fundingChange', 'openInterest', 'openInterestChange', 'longShortRatio', 'futuresBasis', 'liquidations', 'sentiment'];
  const evidence = fields.filter(k => finite(raw?.[k]) || typeof raw?.[k] === 'string' && !!raw[k].trim()).map(k => ({ id: k, value: typeof raw[k] === 'string' ? safeText(raw[k]).slice(0, 240) : raw[k], note: k === 'fundingRate' || k === 'fundingChange' ? 'Funding is context, never a standalone BUY/SELL instruction.' : 'Provider-reported derivatives evidence.' }));
  const crowded = state.status === 'HEALTHY' && (finite(raw.longShortRatio) && (raw.longShortRatio >= 2 || raw.longShortRatio <= 0.5) || finite(raw.fundingRate) && Math.abs(raw.fundingRate) >= 0.01);
  return { available: state.status === 'HEALTHY', reason: state.code, provider: state.provider || null, timestamp: state.dataTimestamp ?? null, evidence, crowded, funding: fundingEvidence(raw, now, options), health: state };
}
