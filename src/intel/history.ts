/*
 * Intelligence history: an append-only record of every validated brief, kept in
 * this browser (localStorage). A record is never rewritten — when the engine
 * version changes, old records keep their own version and are flagged, not
 * recomputed. Retention (days / count) only removes the oldest records.
 *
 * The follow-through review compares a record's verified price with a later
 * verified price. It describes what price did afterwards relative to the
 * recorded evidence; it is not a performance, accuracy-of-profit or win-rate
 * figure, and it only uses records that are "validated": verified price,
 * engine coverage at or above the minimum, schema-valid brief.
 */
import type { Brief, SummaryClass } from './types.ts';
import { hashOf } from './types.ts';

export const HISTORY_KEY = 'shelricktech-intel-history-v1';

export interface HistoryRecord {
  readonly id: string;
  readonly at: number;
  readonly instrument: string;
  readonly symbol: string;
  readonly session: string;
  readonly tfs: string;
  readonly classification: SummaryClass;
  readonly dir: string;
  readonly strength: number | null;
  readonly coverage: number;
  readonly technical: string;
  readonly fundamental: string;
  readonly reasoning: string;
  readonly engineVersion: string;
  readonly strategyEngineVersion: string;
  readonly configVersion: string;
  readonly price: number | null;
  readonly priceAt: number | null;
  readonly sourceTimes: Readonly<Record<string, number | null>>;
  readonly validated: boolean;
  readonly hash: string;
  readonly integrity: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const integrityOf = (r: Omit<HistoryRecord, 'integrity'>) => hashOf(r);

export function recordOf(b: Brief, price: number | null, priceAt: number | null, minCoverage: number): HistoryRecord {
  const text = (items: readonly { text: string }[], n: number) => items.slice(0, n).map(i => i.text).join(' ').slice(0, 900);
  const sourceTimes: Record<string, number | null> = {};
  for (const r of b.dataSources) sourceTimes[(r.tf ?? r.kind) + ':' + r.label.slice(0, 30)] = r.at;
  const base: Omit<HistoryRecord, 'integrity'> = {
    id: 'ih-' + b.at.toString(36) + '-' + b.hash.slice(0, 6), at: b.at, instrument: b.instrument, symbol: b.symbol, session: b.session,
    tfs: b.dataSources.filter(r => r.kind === 'candles').map(r => r.tf).join(','), classification: b.classification, dir: b.dir, strength: b.strength, coverage: b.coverage,
    technical: text(b.sections.technical, 3), fundamental: text(b.sections.fundamental, 3), reasoning: text(b.sections.final, 2),
    engineVersion: b.engineVersion, strategyEngineVersion: b.strategyEngineVersion, configVersion: b.strategyConfigVersion, price, priceAt, sourceTimes,
    validated: price !== null && b.coverage >= minCoverage && b.classification !== 'INSUFFICIENT DATA', hash: b.hash
  };
  return { ...base, integrity: integrityOf(base) };
}

/** Reads stored records; a record whose integrity hash no longer matches is reported, not repaired. */
export function readHistory(storage: Pick<Storage, 'getItem'> | null): { records: HistoryRecord[]; tampered: number; error: string | null } {
  if (!storage) return { records: [], tampered: 0, error: 'Browser storage unavailable — history cannot be kept on this device.' };
  let raw: unknown;
  try { raw = JSON.parse(storage.getItem(HISTORY_KEY) || '[]'); } catch { return { records: [], tampered: 0, error: 'Stored history could not be read.' }; }
  if (!Array.isArray(raw)) return { records: [], tampered: 0, error: 'Stored history has an unexpected shape.' };
  let tampered = 0;
  const records: HistoryRecord[] = [];
  for (const r of raw) {
    if (!isObj(r) || typeof r.id !== 'string' || typeof r.at !== 'number' || typeof r.instrument !== 'string' || typeof r.integrity !== 'string') { tampered++; continue; }
    const { integrity, ...rest } = r as unknown as HistoryRecord;
    if (integrityOf(rest) !== integrity) { tampered++; continue; }
    records.push(r as unknown as HistoryRecord);
  }
  return { records, tampered, error: null };
}

export function appendRecord(records: readonly HistoryRecord[], rec: HistoryRecord, retention: { days: number; max: number }, now: number): HistoryRecord[] {
  if (records.some(r => r.id === rec.id)) return [...records];
  const cut = now - retention.days * 86400_000;
  const next = [...records, rec].filter(r => r.at >= cut).sort((a, b) => a.at - b.at);
  return next.slice(Math.max(0, next.length - retention.max));
}

/** Should a new brief be recorded? Manual runs always are; automatic runs when the class changed or 15 min passed. */
export function shouldRecord(records: readonly HistoryRecord[], b: Brief, manual: boolean): boolean {
  if (manual) return true;
  const prev = [...records].reverse().find(r => r.instrument === b.instrument);
  if (!prev) return true;
  if (prev.hash === b.hash) return false;
  return prev.classification !== b.classification || b.at - prev.at >= 15 * 60_000;
}

export function searchHistory(records: readonly HistoryRecord[], q: string, instrument: string): HistoryRecord[] {
  const s = q.trim().toLowerCase();
  return [...records].reverse().filter(r => (!instrument || r.instrument === instrument) && (!s || (r.instrument + ' ' + r.classification + ' ' + r.session + ' ' + r.reasoning + ' ' + r.engineVersion).toLowerCase().includes(s)));
}

export function diffRecords(a: HistoryRecord, b: HistoryRecord): { k: string; a: string; b: string; changed: boolean }[] {
  const rows: [string, (r: HistoryRecord) => string][] = [
    ['Time', r => new Date(r.at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'], ['Session', r => r.session], ['Assessment', r => r.classification],
    ['Strength', r => (r.strength === null ? 'N/A' : r.strength + '%')], ['Coverage', r => r.coverage + '%'], ['Price', r => (r.price === null ? 'N/A' : String(r.price))],
    ['Engine', r => r.engineVersion + ' / ' + r.strategyEngineVersion], ['Settings version', r => r.configVersion]
  ];
  return rows.map(([k, f]) => ({ k, a: f(a), b: f(b), changed: f(a) !== f(b) }));
}

/** Classification changes over time for one instrument. */
export function changes(records: readonly HistoryRecord[], instrument: string): { at: number; from: string; to: string }[] {
  const list = records.filter(r => r.instrument === instrument).sort((a, b) => a.at - b.at);
  const out: { at: number; from: string; to: string }[] = [];
  for (let i = 1; i < list.length; i++) { const p = list[i - 1] as HistoryRecord, c = list[i] as HistoryRecord; if (p.classification !== c.classification) out.push({ at: c.at, from: p.classification, to: c.classification }); }
  return out;
}

export interface FollowThrough { readonly id: string; readonly instrument: string; readonly at: number; readonly dir: string; readonly movePct: number; readonly consistent: boolean | null }
/** Validated records at least `minAgeMs` old, against the current verified price of their instrument. */
export function followThrough(records: readonly HistoryRecord[], priceOf: (symbol: string) => number | null, now: number, minAgeMs = 4 * 3600_000): { rows: FollowThrough[]; consistent: number; inconsistent: number; neutral: number } {
  const rows: FollowThrough[] = [];
  for (const r of records) {
    if (!r.validated || r.price === null || now - r.at < minAgeMs) continue;
    const p = priceOf(r.symbol);
    if (p === null) continue;
    const movePct = (100 * (p - r.price)) / r.price;
    const consistent = r.dir === 'BULLISH' ? movePct > 0 : r.dir === 'BEARISH' ? movePct < 0 : null;
    rows.push({ id: r.id, instrument: r.instrument, at: r.at, dir: r.dir, movePct, consistent });
  }
  return { rows, consistent: rows.filter(r => r.consistent === true).length, inconsistent: rows.filter(r => r.consistent === false).length, neutral: rows.filter(r => r.consistent === null).length };
}
