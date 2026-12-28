/*
 * Market Scanner — signal history.
 *
 * Records the engine's BUY / SELL setups as the scanner first sees them and
 * follows each one with the live price:
 *
 *   ACTIVE        inside its entry window (the app's signal lease)
 *   TRACKING      entry window over; levels still followed for the simulation
 *   SIM_TP        simulated: TP1 reference reached — NOT a fill
 *   SIM_SL        simulated: stop reference reached — NOT a fill
 *   INVALIDATED   the engine withdrew the direction (WAIT or opposite side)
 *   EXPIRED       tracking horizon passed without either level — no outcome inferred
 *
 * Nothing here places, modifies or closes an order. Records stay on this
 * device (localStorage); they are never sent anywhere.
 */
import type { Reading, Side, Timeframe } from './types.ts';
import { readMaStrategy, type MaStrategy } from '../../server/lib/mastrategy.js';
import type { SetupClass } from './setupscore.ts';

export const HISTORY_KEY = 'shelricktech-market-scanner-history-v1';
export const HISTORY_MAX = 300;
/** How long a setup's levels are followed for the simulated outcome. */
export const TRACK_HORIZON_MS = 24 * 3600 * 1000;

export type HistoryStatus = 'ACTIVE' | 'TRACKING' | 'SIM_TP' | 'SIM_SL' | 'INVALIDATED' | 'EXPIRED';
export const HISTORY_STATUSES: readonly HistoryStatus[] = ['ACTIVE', 'TRACKING', 'SIM_TP', 'SIM_SL', 'INVALIDATED', 'EXPIRED'];
export const OPEN_STATUSES: readonly HistoryStatus[] = ['ACTIVE', 'TRACKING'];

export interface HistoryRecord {
  readonly id: string;
  readonly symbol: string;
  readonly timeframe: string;
  readonly side: 'BUY' | 'SELL';
  readonly entry: number;
  readonly stopLoss: number;
  readonly tp1: number;
  readonly tp2: number | null;
  readonly score: number | null;
  readonly cls: SetupClass;
  readonly confidence: number | null;
  readonly maStrategy?: MaStrategy;
  readonly source: string;
  readonly generatedAt: number;
  readonly expiresAt: number;
  status: HistoryStatus;
  closedAt: number | null;
  note: string;
}

export const STATUS_LABEL: Readonly<Record<HistoryStatus, string>> = {
  ACTIVE: 'Active — entry window open',
  TRACKING: 'Tracking — entry window closed',
  SIM_TP: 'Simulated success — TP1 reference reached (not a fill)',
  SIM_SL: 'Simulated failure — stop reference reached (not a fill)',
  INVALIDATED: 'Invalidated — engine withdrew the direction',
  EXPIRED: 'Expired — no outcome inferred'
};

const finitePos = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** Stable identity of one engine setup: same market, side, levels and generation time = same record. */
export function setupId(symbol: string, side: 'BUY' | 'SELL', entry: number, generatedAt: number, digits: number): string {
  return `${symbol}|${side}|${entry.toFixed(Math.max(0, Math.min(8, digits)))}|${generatedAt}`;
}

export function validRecord(r: unknown): r is HistoryRecord {
  if (!r || typeof r !== 'object') return false;
  const o = r as Record<string, unknown>;
  return typeof o.id === 'string' && typeof o.symbol === 'string' && (o.side === 'BUY' || o.side === 'SELL')
    && finitePos(o.entry) && finitePos(o.stopLoss) && finitePos(o.tp1) && finitePos(o.generatedAt) && finitePos(o.expiresAt)
    && typeof o.status === 'string' && (HISTORY_STATUSES as readonly string[]).includes(o.status)
    && typeof o.timeframe === 'string' && typeof o.cls === 'string';
}

export function loadHistory(storage: Pick<Storage, 'getItem'> | null): HistoryRecord[] {
  try {
    const raw = storage?.getItem(HISTORY_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    return list.filter(validRecord).slice(0, HISTORY_MAX).map(r => {
      const strategy = readMaStrategy(r.maStrategy);
      const { maStrategy: _strategy, ...rest } = r;
      return strategy ? { ...rest, maStrategy: strategy } : rest;
    });
  } catch { return []; }
}
export function saveHistory(storage: Pick<Storage, 'setItem'> | null, records: readonly HistoryRecord[]): boolean {
  try { storage?.setItem(HISTORY_KEY, JSON.stringify(records.slice(0, HISTORY_MAX))); return !!storage; } catch { return false; }
}

export interface Observation {
  readonly reading: Reading;
  readonly timeframe: string;
  readonly digits: number;
  readonly score: number | null;
  readonly cls: SetupClass;
  readonly expiresAt: number | null;
}

/**
 * Add new setups (duplicates are ignored) and invalidate open records whose
 * market the engine now reads differently. Returns the new list and the
 * records that were added (for notifications).
 */
export function recordSetups(records: readonly HistoryRecord[], seen: readonly Observation[], nowMs: number): { records: HistoryRecord[]; added: HistoryRecord[]; changed: boolean } {
  const list = records.map(r => ({ ...r }));
  const ids = new Set(list.map(r => r.id));
  const added: HistoryRecord[] = [];
  let changed = false;
  for (const o of seen) {
    const r = o.reading;
    if (!r.ok || r.dailyOnly) continue;
    /* Withdrawn direction: open records of this market on another side end as INVALIDATED. */
    for (const rec of list) {
      if (rec.symbol === r.symbol && OPEN_STATUSES.includes(rec.status) && rec.side !== r.side) {
        rec.status = 'INVALIDATED'; rec.closedAt = nowMs;
        rec.note = r.side === 'WAIT' ? 'The engine now reads WAIT for this market.' : `The engine now reads ${r.side}.`;
        changed = true;
      }
    }
    if ((r.side !== 'BUY' && r.side !== 'SELL') || !finitePos(r.entry) || !finitePos(r.stopLoss) || !finitePos(r.tp1)) continue;
    const ordered = r.side === 'BUY' ? r.stopLoss < r.entry && r.entry < r.tp1 : r.tp1 < r.entry && r.entry < r.stopLoss;
    if (!ordered) continue;
    const generatedAt = r.generatedAt ?? r.candleAt;
    if (!generatedAt) continue; /* a setup without a generation time cannot be dated: not recorded */
    const id = setupId(r.symbol, r.side, r.entry, generatedAt, o.digits);
    if (ids.has(id)) continue;
    /* The same open setup re-read on a later scan with identical levels is not a new signal. */
    const twin = list.find(x => x.symbol === r.symbol && x.side === r.side && OPEN_STATUSES.includes(x.status) && x.entry === r.entry && x.stopLoss === r.stopLoss && x.tp1 === r.tp1);
    if (twin) continue;
    const tf = o.timeframe as Timeframe;
    const strategy = readMaStrategy(r.maStrategies?.[tf]) ?? (r.maStrategyTimeframe === tf ? readMaStrategy(r.maStrategy) : null);
    const rec: HistoryRecord = {
      id, symbol: r.symbol, timeframe: o.timeframe, side: r.side, entry: r.entry, stopLoss: r.stopLoss, tp1: r.tp1, tp2: r.tp2,
      score: o.score, cls: o.cls, confidence: r.confidence, ...(strategy ? { maStrategy: strategy } : {}), source: r.source.slice(0, 120), generatedAt,
      expiresAt: o.expiresAt && o.expiresAt > generatedAt ? o.expiresAt : generatedAt + 300000,
      status: 'ACTIVE', closedAt: null, note: ''
    };
    list.unshift(rec); ids.add(id); added.push(rec); changed = true;
  }
  list.sort((a, b) => b.generatedAt - a.generatedAt || a.id.localeCompare(b.id));
  return { records: list.slice(0, HISTORY_MAX), added, changed };
}

/**
 * Follow open records with fresh live prices. A record only moves on a price
 * that is fresh (the caller passes null for a stale or missing quote).
 */
export function followPrices(records: readonly HistoryRecord[], price: (symbol: string) => number | null, nowMs: number): { records: HistoryRecord[]; changed: boolean } {
  let changed = false;
  const list = records.map(r => {
    if (!OPEN_STATUSES.includes(r.status)) return r;
    const rec = { ...r };
    const px = price(rec.symbol);
    if (px !== null && Number.isFinite(px) && px > 0) {
      const hitSl = rec.side === 'BUY' ? px <= rec.stopLoss : px >= rec.stopLoss;
      const hitTp = rec.side === 'BUY' ? px >= rec.tp1 : px <= rec.tp1;
      if (hitSl) { rec.status = 'SIM_SL'; rec.closedAt = nowMs; rec.note = `Live price ${px} reached the stop reference — simulated, not a fill.`; changed = true; return rec; }
      if (hitTp) { rec.status = 'SIM_TP'; rec.closedAt = nowMs; rec.note = `Live price ${px} reached the TP1 reference — simulated, not a fill.`; changed = true; return rec; }
    }
    if (nowMs - rec.generatedAt > TRACK_HORIZON_MS) { rec.status = 'EXPIRED'; rec.closedAt = nowMs; rec.note = 'Neither level was reached within 24 hours of live prices seen here.'; changed = true; return rec; }
    if (rec.status === 'ACTIVE' && nowMs >= rec.expiresAt) { rec.status = 'TRACKING'; changed = true; }
    return rec;
  });
  return { records: list, changed };
}

export interface HistoryFilter { readonly symbol: string; readonly timeframe: string; readonly date: string; readonly status: string }
/** EAT calendar day "YYYY-MM-DD" of a moment. */
export function eatDay(msValue: number): string { return new Date(msValue + 3 * 3600000).toISOString().slice(0, 10); }
export function filterHistory(records: readonly HistoryRecord[], f: HistoryFilter): HistoryRecord[] {
  return records.filter(r => (!f.symbol || r.symbol === f.symbol) && (!f.timeframe || r.timeframe === f.timeframe)
    && (!f.date || eatDay(r.generatedAt) === f.date) && (!f.status || r.status === f.status));
}

export function historyStats(records: readonly HistoryRecord[]): { total: number; open: number; tp: number; sl: number; invalidated: number; expired: number } {
  const c = (s: HistoryStatus) => records.filter(r => r.status === s).length;
  return { total: records.length, open: c('ACTIVE') + c('TRACKING'), tp: c('SIM_TP'), sl: c('SIM_SL'), invalidated: c('INVALIDATED'), expired: c('EXPIRED') };
}

export type { Side };
