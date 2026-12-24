/*
 * Analysis History: one list of every analysis record this device already
 * keeps. Each page stores its own records and stays their only writer; this
 * module reads them with the same loaders and never writes, repairs or
 * re-scores one. A record that fails its own page's validation is counted,
 * not shown. Outcomes are quoted as recorded — nothing is inferred here.
 */
import { loadHistory, STATUS_LABEL as SCANNER_STATUS } from '../scanner/history.ts';
import { readHistory } from '../intel/history.ts';
import { loadAlertHistory } from '../marketstate/alerts.ts';
import { loadLedger } from '../alerts/store.ts';
import { STATUS_LABEL as ALERT_STATUS } from '../alerts/types.ts';
import { loadPerf } from '../sniperdesk/scanstate.ts';
import { readDoc } from '../proscalper/store.ts';
import { PS_STORAGE_KEY } from '../proscalper/config.ts';

export const SIGNAL_ANALYZER_KEY = 'shelricktech-signal-analyzer-history-v1';

export type SourceId = 'signals' | 'service' | 'markets' | 'automation' | 'sniper' | 'proscalper' | 'intelligence' | 'state';
export type Lean = 'up' | 'down' | 'none';

/** Where a record was made. `view` is the page that owns it. */
export const SOURCES: Readonly<Record<SourceId, { readonly label: string; readonly view: string }>> = {
  signals: { label: 'Signal Analyzer', view: 'signals' },
  service: { label: 'Sniper signal service', view: 'automation' },
  markets: { label: 'Market Scanner', view: 'markets' },
  automation: { label: 'Sniper Entry scanner', view: 'automation' },
  sniper: { label: 'Sniper Alerts', view: 'sniper' },
  proscalper: { label: 'Pro Scalper', view: 'proscalper' },
  intelligence: { label: 'Market Intelligence', view: 'intelligence' },
  state: { label: 'Market Overview', view: 'state' }
};

export interface HistoryRow {
  readonly key: string;
  readonly at: number;
  readonly source: SourceId;
  readonly symbol: string;
  readonly timeframe: string;
  readonly lean: Lean;
  /** What the engine said, in its own words. */
  readonly reading: string;
  /** What is recorded about it since: a status or an observed outcome. */
  readonly result: string;
}

export interface SignalRow { readonly id: string; readonly at: number; readonly symbol: string; readonly timeframe: string; readonly direction: string; readonly status: string; readonly validation: readonly [string, string]; readonly origin: string }
export interface HistoryInput {
  readonly storage: Pick<Storage, 'getItem'> | null;
  readonly now: number;
  /** Records of the PC app's signal service (empty when it is not reachable from this page). */
  readonly serviceRows: readonly unknown[];
  /** Validation shared with the Signal Analyzer (historyRows of src/signalanalyzermodel.js). */
  readonly signalRows: (input: { serviceRows: readonly unknown[]; deviceRows: readonly unknown[] }) => { rows: readonly SignalRow[]; rejected: number };
}
export interface HistoryResult { readonly rows: readonly HistoryRow[]; readonly rejected: number }

const leanOf = (direction: string | null | undefined): Lean => {
  const d = String(direction ?? '').toUpperCase();
  return /^(BUY|BULLISH|STRONG BULLISH)/.test(d) ? 'up' : /^(SELL|BEARISH|STRONG BEARISH)/.test(d) ? 'down' : 'none';
};
const word = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : '—');
/** "XAU/USD", "XAUUSD" and "xauusd" are one market in the filter. */
export const symbolKey = (s: string): string => s.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
const usableTime = (at: unknown, now: number): at is number => typeof at === 'number' && Number.isFinite(at) && at > 1e12 && at <= now + 60_000;

const PERF_RESULT: Readonly<Record<string, string>> = {
  OPEN: 'Still followed', CORRECT: 'Later candles reached the target first', INCORRECT: 'Later candles reached the stop first',
  UNRESOLVED: 'Neither level reached in time', NONE: 'No direction to follow'
};

export function collectHistory(i: HistoryInput): HistoryResult {
  const rows: HistoryRow[] = [];
  let rejected = 0;
  const push = (r: HistoryRow) => { if (usableTime(r.at, i.now) && r.symbol) rows.push(r); else rejected++; };
  /* One unreadable source never hides the others. */
  const read = (fn: () => void) => { try { fn(); } catch { rejected++; } };
  const raw = (key: string): unknown[] => { const v: unknown = JSON.parse(i.storage?.getItem(key) || '[]'); return Array.isArray(v) ? v : []; };
  const storage = i.storage as Storage | null;

  const alertedSignals = new Set<string>();
  read(() => {
    for (const a of loadLedger(storage, i.now).alerts) {
      if (a.signalId) alertedSignals.add(a.signalId);
      push({ key: 'sniper:' + a.id, at: a.createdAt, source: 'sniper', symbol: a.instrument, timeframe: a.timeframe, lean: leanOf(a.direction), reading: a.title, result: ALERT_STATUS[a.status] ?? a.status });
    }
  });
  read(() => {
    /* A service signal that already has an alert is the same event: the alert carries its lifecycle. */
    const service = i.serviceRows.filter(r => !(r && typeof r === 'object' && alertedSignals.has(String((r as { id?: unknown }).id))));
    const { rows: list, rejected: bad } = i.signalRows({ serviceRows: service, deviceRows: raw(SIGNAL_ANALYZER_KEY) });
    rejected += bad;
    for (const r of list) {
      const own = r.origin === 'This device';
      push({ key: 'signals:' + r.id, at: r.at, source: own ? 'signals' : 'service', symbol: r.symbol, timeframe: r.timeframe, lean: leanOf(r.direction), reading: word(r.direction), result: own ? word(r.status) + (/stale/i.test(r.validation[0]) ? ' · stale data at the time' : '') : r.validation[0] });
    }
  });
  read(() => {
    const kept = loadHistory(i.storage);
    for (const r of kept) push({ key: 'markets:' + r.id, at: r.generatedAt, source: 'markets', symbol: r.symbol, timeframe: r.timeframe, lean: leanOf(r.side), reading: word(r.side) + (r.confidence === null ? '' : ' · score ' + Math.round(r.confidence)), result: SCANNER_STATUS[r.status] });
  });
  read(() => {
    for (const r of loadPerf(storage)) push({ key: 'automation:' + r.id, at: r.at, source: 'automation', symbol: String(r.display ?? ''), timeframe: String(r.tf ?? ''), lean: leanOf(r.direction), reading: word(String(r.direction ?? '')) + (Number.isFinite(r.score) ? ' · score ' + Math.round(r.score) : ''), result: PERF_RESULT[r.outcome] ?? 'Not recorded' });
  });
  read(() => {
    for (const h of readDoc(i.storage?.getItem(PS_STORAGE_KEY) ?? null).doc.history) push({ key: 'proscalper:' + h.id, at: h.at, source: 'proscalper', symbol: h.symbol, timeframe: h.tf, lean: leanOf(h.direction), reading: word(String(h.direction)), result: h.condition || '—' });
  });
  read(() => {
    const { records, tampered, error } = readHistory(i.storage);
    rejected += tampered + (error && i.storage ? 1 : 0);
    for (const r of records) push({ key: 'intelligence:' + r.id, at: r.at, source: 'intelligence', symbol: r.symbol || r.instrument, timeframe: r.tfs.split(',').filter(Boolean).join(' '), lean: leanOf(r.classification), reading: word(r.classification), result: r.validated ? 'Evidence coverage ' + Math.round(r.coverage) + '%' : 'Not validated · coverage ' + Math.round(r.coverage) + '%' });
  });
  read(() => {
    for (const a of loadAlertHistory(i.storage)) push({ key: 'state:' + a.id, at: a.at, source: 'state', symbol: String(a.symbol ?? ''), timeframe: a.tf ?? 'All', lean: 'none', reading: a.title, result: 'Change observed' });
  });

  const unique = [...new Map(rows.map(r => [r.key, r])).values()].sort((a, b) => b.at - a.at || a.key.localeCompare(b.key));
  return { rows: unique, rejected };
}

export interface HistoryFilter { readonly source: SourceId | ''; readonly symbol: string; readonly lean: Lean | '' }
export const NO_FILTER: HistoryFilter = { source: '', symbol: '', lean: '' };
export function filterHistory(rows: readonly HistoryRow[], f: HistoryFilter): HistoryRow[] {
  return rows.filter(r => (!f.source || r.source === f.source) && (!f.symbol || symbolKey(r.symbol) === f.symbol) && (!f.lean || r.lean === f.lean));
}
export function symbolsOf(rows: readonly HistoryRow[]): { readonly key: string; readonly label: string }[] {
  const m = new Map<string, string>();
  for (const r of rows) { const k = symbolKey(r.symbol); if (k && (!m.has(k) || r.symbol.includes('/'))) m.set(k, r.symbol); }
  return [...m].map(([key, label]) => ({ key, label })).sort((a, b) => a.label.localeCompare(b.label));
}

/** Text starting with = + - @ is quoted so a spreadsheet never runs it as a formula. */
const csvCell = (v: string) => { const s = /^[=+\-@\t\r]/.test(v) ? "'" + v : v; return '"' + s.replace(/"/g, '""') + '"'; };
export function historyCsv(rows: readonly HistoryRow[]): string {
  const head = ['Time (UTC)', 'Source', 'Market', 'Timeframe', 'Reading', 'Recorded result'];
  return [head, ...rows.map(r => [new Date(r.at).toISOString(), SOURCES[r.source].label, r.symbol, r.timeframe, r.reading, r.result])].map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
