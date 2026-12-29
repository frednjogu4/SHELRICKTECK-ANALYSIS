/* ================================================================
 * Market Intelligence — dynamic market registry (ANALYSIS ONLY)
 *
 * Builds one deduplicated list of instruments from:
 *   1. the universal registry (lib/universalregistry.js): the built-in
 *      catalogue plus oil/stock additions, each with exact per-provider
 *      symbols (Deriv, Yahoo, Twelve Data, Finnhub, Alpha Vantage),
 *   2. the public Deriv active-symbol list (retrieved live; never assumed).
 * Every entry says which providers serve it, on which timeframes, whether
 * each provider is configured / currently lists it, and why it is
 * unavailable when none can. Registration alone is never presented as
 * live verification: statuses distinguish LISTED / UNVERIFIED /
 * CONFIGURED_UNVERIFIED / NOT_CONFIGURED / NOT_LISTED, and categories with
 * no configured provider are reported as unavailable, never filled with
 * invented prices.
 *
 * Timeframes in this registry use the intel TF_ORDER vocabulary
 * ('1D','4H',...'1M'); adapters convert to canonical signal vocabulary.
 * ================================================================ */

import { getUniversalInstruments } from '../symbols.js';
import { TF_ORDER, READ_ONLY_FLAGS } from './engine.js';
import { buildUniversalRegistry, PROVIDER_CAPABILITIES, toIntelTimeframes, canonicalProviderId } from '../universalregistry.js';

export const CATEGORIES = Object.freeze(['forex', 'metals', 'indices', 'commodities', 'stocks', 'etfs', 'crypto', 'synthetics']);
export const PROVIDERS = Object.freeze(Object.fromEntries([
  ...Object.entries(PROVIDER_CAPABILITIES).map(([id, cap]) => [id, { name: cap.name, timeframes: toIntelTimeframes(cap.timeframes), volumeKind: cap.volumeKind, notes: cap.notes }]),
  // Legacy alias kept resolvable for older payloads/logs.
  ['yahoo-public-daily', { name: 'Yahoo Finance public chart (daily index data)', timeframes: ['1D'], volumeKind: 'exchange', notes: 'Legacy daily-only label; superseded by yahoo-public.' }]
]));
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

function toIntelProvider(p) {
  return {
    provider: canonicalProviderId(p.provider), code: p.code, providerSymbol: p.providerSymbol || p.code,
    exchange: p.exchange || null, endpointType: p.endpointType || null,
    timeframes: toIntelTimeframes(p.timeframes), volumeKind: p.volumeKind,
    status: p.status, configured: p.configured === true, marketOpen: p.marketOpen ?? null
  };
}

/**
 * @param {object} p
 * @param {Array|null} p.activeSymbols  rows from derivfeed.fetchActiveSymbols(), or null when not retrieved
 * @param {string|null} p.activeSymbolsError  sanitised reason when retrieval failed
 * @param {number} p.nowMs
 * @param {object} p.env server env for provider configuration (keys never exposed)
 * @param {object} p.providerHealth runtime health snapshot by provider id
 */
export function buildRegistry({ activeSymbols = null, activeSymbolsError = null, nowMs = Date.now(), staticInstruments = getUniversalInstruments(), env = process.env, providerHealth = {} } = {}) {
  const universal = buildUniversalRegistry({ env, activeSymbols, activeSymbolsError, nowMs, staticInstruments, providerHealth });
  const byId = new Map();
  const duplicates = [];
  const listed = Array.isArray(activeSymbols) ? new Map(activeSymbols.map((r) => [r.code, r])) : null;
  const add = (entry) => {
    if (!ID_RE.test(entry.id)) return;
    if (byId.has(entry.id)) { duplicates.push({ id: entry.id, kept: byId.get(entry.id).providers[0]?.code, dropped: entry.providers[0]?.code }); return; }
    byId.set(entry.id, entry);
  };
  const derivProvider = (code) => {
    const row = listed ? listed.get(code) : null;
    const status = !listed ? 'UNVERIFIED' : !row ? 'NOT_LISTED' : row.suspended ? 'SUSPENDED' : 'LISTED';
    return { provider: 'deriv-public', code, providerSymbol: code, exchange: null, endpointType: null, configured: true, timeframes: TF_ORDER, volumeKind: 'unavailable', status, marketOpen: row ? row.open : null };
  };

  for (const u of universal.instruments) {
    add({
      id: u.id, symbol: u.symbol, name: u.name, category: u.category, assetClass: u.assetClass,
      subcategory: u.subcategory, exchange: u.exchange || null, aliasOf: u.aliasOf, origin: u.origin,
      providers: u.providers.map(toIntelProvider)
    });
  }
  if (listed) {
    const knownCodes = new Set([...byId.values()].flatMap((e) => e.providers.map((p) => p.code)));
    for (const row of activeSymbols) {
      if (knownCodes.has(row.code)) continue; /* already in the catalogue under its display name (R_75 = VOL 75) */
      const id = canonicalFromDeriv(row.code);
      if (byId.has(id)) { if (byId.get(id).providers[0]?.code !== row.code) duplicates.push({ id, kept: byId.get(id).providers[0]?.code, dropped: row.code }); continue; }
      const cat = categoryFromDeriv(row, id);
      add({
        id, symbol: id, name: row.name, ...cat,
        assetClass: cat.category === 'commodities' && /oil|energy/.test(cat.subcategory) ? 'oil' : cat.category,
        exchange: null, providers: [derivProvider(row.code)], origin: 'deriv-active-symbols'
      });
    }
  }
  const instruments = [...byId.values()].map((e) => {
    const usable = e.providers.filter((p) => ['LISTED', 'UNVERIFIED'].includes(p.status));
    const intelUnion = TF_ORDER.filter((tf) => usable.some((p) => p.timeframes.includes(tf)));
    return {
      ...e,
      available: usable.length > 0,
      unavailableReason: usable.length ? null : e.providers.length ? 'PROVIDER_DOES_NOT_LIST_' + e.providers[0].status : 'NO_CONFIGURED_PROVIDER',
      timeframes: intelUnion,
      volumeKind: usable[0] ? usable[0].volumeKind : 'unavailable',
      marketOpen: usable[0] ? usable[0].marketOpen : null,
      verified: e.providers.some((p) => p.status === 'LISTED')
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
    providers: universal.providers.map((p) => ({
      id: p.id, name: p.name, timeframes: toIntelTimeframes(p.timeframes), volumeKind: p.volumeKind, notes: p.notes,
      configured: p.configured, keyless: p.keyless, envKey: p.envKey,
      status: p.status, error: p.error, listed: p.listed, mapped: p.mapped,
      lastSuccessAt: p.lastSuccessAt ?? null, lastErrorAt: null, lastError: p.lastError ?? null
    })),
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
