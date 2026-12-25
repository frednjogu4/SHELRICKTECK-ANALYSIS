/* ================================================================
 * Market Intelligence — dynamic market registry (ANALYSIS ONLY)
 *
 * Builds one deduplicated list of instruments from:
 *   1. the built-in catalogue (lib/symbols.js INSTRUMENTS),
 *   2. the public Deriv active-symbol list (retrieved live; never assumed),
 *   3. the public Yahoo daily index sources (lib/indices.js).
 * Every entry says which provider serves it, on which timeframes, whether the
 * provider currently lists it, and why it is unavailable when it is not.
 * Categories without a configured provider (e.g. stocks, ETFs, energy when the
 * provider does not list them) are reported as unavailable, never filled with
 * invented prices.
 * ================================================================ */

import { INSTRUMENTS } from '../symbols.js';
import { INDEX_MAP, EUROPE_INDEX_MAP, INDEX_ALIASES } from '../indices.js';
import { TF_ORDER, READ_ONLY_FLAGS } from './engine.js';

export const CATEGORIES = Object.freeze(['forex', 'metals', 'indices', 'commodities', 'stocks', 'etfs', 'crypto', 'synthetics']);
export const PROVIDERS = Object.freeze({
  'deriv-public': { name: 'Deriv public market data (keyless WebSocket)', timeframes: TF_ORDER, volumeKind: 'unavailable', notes: 'Candles carry no traded volume.' },
  'yahoo-public-daily': { name: 'Yahoo Finance public chart (daily index data)', timeframes: ['1D'], volumeKind: 'exchange', notes: 'Daily candles only; index volume as published (may be zero for some indices).' }
});
const MAJORS = new Set(['EUR/USD', 'GBP/USD', 'USD/JPY', 'USD/CHF', 'AUD/USD', 'USD/CAD', 'NZD/USD']);
const ID_RE = /^[A-Z0-9][A-Z0-9 /._-]{0,31}$/;

/** Canonical id for a Deriv code: frxEURUSD -> EUR/USD, cryBTCUSD -> BTC/USD, others keep their code. */
export function canonicalFromDeriv(code) {
  const m = /^(?:frx|cry|OTC_)?([A-Z]{3})([A-Z]{3})$/.exec(String(code || ''));
  if (m && /^(frx|cry)/.test(code)) return m[1] + '/' + m[2];
  return String(code || '').toUpperCase();
}

/** Category from Deriv's market / submarket fields (as published), plus our metals rule. */
export function categoryFromDeriv(row, id) {
  const market = String(row.market || '').toLowerCase(), sub = String(row.submarket || '').toLowerCase();
  if (/^(XAU|XAG|XPT|XPD)\//.test(id) || sub.includes('metal')) return { category: 'metals', subcategory: 'metals' };
  if (market === 'forex') return { category: 'forex', subcategory: MAJORS.has(id) || sub.includes('major') ? 'major' : sub.includes('minor') ? 'minor' : sub.includes('exotic') ? 'exotic' : 'minor' };
  if (market === 'commodities') return { category: 'commodities', subcategory: sub || 'commodities' };
  if (market.startsWith('crypto')) return { category: 'crypto', subcategory: 'crypto' };
  if (market.startsWith('synthetic') || market === 'derived') return { category: 'synthetics', subcategory: sub || 'synthetic' };
  if (market === 'indices') return { category: 'indices', subcategory: sub || 'indices' };
  if (market === 'stocks') return { category: 'stocks', subcategory: sub || 'stocks' };
  if (market === 'etfs' || market === 'etf') return { category: 'etfs', subcategory: 'etfs' };
  return { category: 'synthetics', subcategory: market || 'other' };
}

function staticCategory(i) {
  if (i.c === 'forex') return { category: 'forex', subcategory: MAJORS.has(i.s) ? 'major' : 'minor' };
  if (/^X(AU|AG)\//.test(i.s)) return { category: 'metals', subcategory: 'metals' };
  return { category: i.c, subcategory: i.c };
}

/**
 * @param {object} p
 * @param {Array|null} p.activeSymbols  rows from derivfeed.fetchActiveSymbols(), or null when not retrieved
 * @param {string|null} p.activeSymbolsError  sanitised reason when retrieval failed
 * @param {number} p.nowMs
 */
export function buildRegistry({ activeSymbols = null, activeSymbolsError = null, nowMs = Date.now(), staticInstruments = INSTRUMENTS } = {}) {
  const byId = new Map();
  const duplicates = [];
  const listed = Array.isArray(activeSymbols) ? new Map(activeSymbols.map((r) => [r.code, r])) : null;
  const add = (entry) => {
    if (!ID_RE.test(entry.id)) return;
    if (byId.has(entry.id)) { duplicates.push({ id: entry.id, kept: byId.get(entry.id).providers[0].code, dropped: entry.providers[0].code }); return; }
    byId.set(entry.id, entry);
  };
  const derivProvider = (code) => {
    const row = listed ? listed.get(code) : null;
    const status = !listed ? 'UNVERIFIED' : !row ? 'NOT_LISTED' : row.suspended ? 'SUSPENDED' : 'LISTED';
    return { provider: 'deriv-public', code, timeframes: PROVIDERS['deriv-public'].timeframes, volumeKind: 'unavailable', status, marketOpen: row ? row.open : null };
  };
  const indexSources = { ...INDEX_MAP, ...EUROPE_INDEX_MAP };

  for (const i of staticInstruments) {
    const cat = staticCategory(i);
    if (i.deriv) {
      add({ id: i.s, name: i.n, ...cat, providers: [derivProvider(i.deriv)], origin: 'catalogue' });
    } else {
      const key = Object.hasOwn(INDEX_ALIASES, i.s) ? INDEX_ALIASES[i.s] : i.s;
      const src = indexSources[key];
      add({ id: i.s, name: i.n, ...cat, aliasOf: key !== i.s ? key : undefined, origin: 'catalogue',
        providers: src ? [{ provider: 'yahoo-public-daily', code: src.yahoo, timeframes: ['1D'], volumeKind: 'exchange', status: 'UNVERIFIED', marketOpen: null }] : [] });
    }
  }
  if (listed) {
    const knownCodes = new Set([...byId.values()].flatMap((e) => e.providers.map((p) => p.code)));
    for (const row of activeSymbols) {
      if (knownCodes.has(row.code)) continue; /* already in the catalogue under its display name (R_75 = VOL 75) */
      const id = canonicalFromDeriv(row.code);
      if (byId.has(id)) { if (byId.get(id).providers[0].code !== row.code) duplicates.push({ id, kept: byId.get(id).providers[0].code, dropped: row.code }); continue; }
      add({ id, name: row.name, ...categoryFromDeriv(row, id), providers: [derivProvider(row.code)], origin: 'deriv-active-symbols' });
    }
  }
  const instruments = [...byId.values()].map((e) => {
    const usable = e.providers.filter((p) => p.status === 'LISTED' || p.status === 'UNVERIFIED');
    const p = usable[0] || null;
    return {
      ...e,
      available: !!p,
      unavailableReason: p ? null : e.providers.length ? 'PROVIDER_DOES_NOT_LIST_' + e.providers[0].status : 'NO_CONFIGURED_PROVIDER',
      timeframes: p ? p.timeframes : [],
      volumeKind: p ? p.volumeKind : 'unavailable',
      marketOpen: p ? p.marketOpen : null,
      verified: !!p && p.status === 'LISTED'
    };
  });
  const categories = {};
  for (const c of CATEGORIES) {
    const rows = instruments.filter((i) => i.category === c);
    categories[c] = { total: rows.length, available: rows.filter((i) => i.available).length,
      note: rows.length ? null : 'No configured provider lists instruments in this category.' };
  }
  return {
    ...READ_ONLY_FLAGS,
    schema: 'shelricktech-market-registry-v1',
    generatedAt: new Date(nowMs).toISOString(),
    providers: [
      { id: 'deriv-public', ...PROVIDERS['deriv-public'], status: listed ? 'ACTIVE_SYMBOLS_RETRIEVED' : 'ACTIVE_SYMBOLS_UNAVAILABLE', error: listed ? null : (activeSymbolsError || 'not retrieved'), listed: listed ? listed.size : null },
      { id: 'yahoo-public-daily', ...PROVIDERS['yahoo-public-daily'], status: 'STATIC_SOURCE_LIST', error: null, listed: Object.keys(indexSources).length }
    ],
    categories,
    duplicates,
    instruments
  };
}

export function filterRegistry(registry, { category = null, available = null, symbols = null } = {}) {
  let rows = registry.instruments;
  if (category) rows = rows.filter((i) => i.category === category);
  if (available === true) rows = rows.filter((i) => i.available);
  if (available === false) rows = rows.filter((i) => !i.available);
  if (Array.isArray(symbols) && symbols.length) { const want = new Set(symbols.map((s) => String(s).toUpperCase())); rows = rows.filter((i) => want.has(i.id.toUpperCase())); }
  return rows;
}
