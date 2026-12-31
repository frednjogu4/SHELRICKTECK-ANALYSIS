/*
 * Market Scanner — pure model: universe, validation, rows, filters,
 * overview metrics, sessions. No DOM, no network, no clock of its own.
 */
import type {
  AssetClass, CalendarRisk, Direction, EngineReading, MarketState, Quote, Reading, ScannerInstrument, Side, SignalCell, TfAnalysis, Timeframe, Tone
} from './types.ts';
import { TIMEFRAMES, ASSET_CLASSES } from './types.ts';
import { ANALYSIS_MIN_RR } from '../../server/lib/rrpolicy.js';
import { readMaStrategy, staleMaStrategy, type MaStrategy } from '../../server/lib/mastrategy.js';
import { setupScore, type SetupClass, type SetupScore } from './setupscore.ts';
import { invalidCandleReason } from '../../server/lib/signalcontract.js';

/* ---------------------------------------------------------------- universe */

/** The 12 scanner markets: app symbol → display symbol and asset class. Order is the default table order. */
export const SCANNER_UNIVERSE: readonly { readonly symbol: string; readonly display: string; readonly assetClass: AssetClass }[] = [
  { symbol: 'XAU/USD', display: 'XAUUSD', assetClass: 'Metals' },
  { symbol: 'EUR/USD', display: 'EURUSD', assetClass: 'Forex' },
  { symbol: 'GBP/USD', display: 'GBPUSD', assetClass: 'Forex' },
  { symbol: 'USD/JPY', display: 'USDJPY', assetClass: 'Forex' },
  { symbol: 'GBP/JPY', display: 'GBPJPY', assetClass: 'Forex' },
  { symbol: 'AUD/USD', display: 'AUDUSD', assetClass: 'Forex' },
  { symbol: 'US30', display: 'US30', assetClass: 'Indices' },
  { symbol: 'NAS100', display: 'NAS100', assetClass: 'Indices' },
  { symbol: 'SPX500', display: 'US500', assetClass: 'Indices' },
  { symbol: 'GER40', display: 'GER40', assetClass: 'Indices' },
  { symbol: 'BTC/USD', display: 'BTCUSD', assetClass: 'Crypto' },
  { symbol: 'ETH/USD', display: 'ETHUSD', assetClass: 'Crypto' }
];

interface AppInstrument { readonly s: string; readonly n: string; readonly d: number; readonly tv?: string; readonly deriv?: string }

/** Build the scanner universe from the app catalogue. Markets missing from the catalogue are left out, never invented. */
export function buildUniverse(catalogue: readonly AppInstrument[]): ScannerInstrument[] {
  const by = new Map(catalogue.map(i => [i.s, i]));
  const out: ScannerInstrument[] = [];
  for (const u of SCANNER_UNIVERSE) {
    const i = by.get(u.symbol);
    if (!i) continue;
    out.push({ symbol: u.symbol, display: u.display, name: i.n, assetClass: u.assetClass, digits: Number.isInteger(i.d) ? i.d : 2, tv: i.tv || '', publicFeed: !!i.deriv });
  }
  return out;
}

/* ---------------------------------------------------------------- readings */

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const pos = (v: unknown): number | null => { const n = num(v); return n !== null && n > 0 ? n : null; };
const str = (v: unknown, max = 240): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const ms = (v: unknown): number | null => { const n = num(v); if (n === null || n <= 0) return null; return n < 1e11 ? n * 1000 : n; };

/** Validate an engine reading. Anything malformed becomes a not-ok reading; nothing is filled in. */
export function validReading(raw: EngineReading | null | undefined, symbol: string): Reading | null {
  if (!raw || typeof raw !== 'object') return null;
  const rawSymbol = str(raw.symbol, 24);
  if (rawSymbol && rawSymbol !== symbol) return null;
  const error = str(raw.error, 60);
  const sig = str(raw.signal, 10).toUpperCase();
  const side: Side = sig === 'BUY' || sig === 'SELL' ? sig : 'WAIT';
  const biasRaw = str(raw.bias, 12).toLowerCase();
  const bias: Direction = biasRaw === 'bullish' ? 'BULLISH' : biasRaw === 'bearish' ? 'BEARISH' : 'NEUTRAL';
  const conf = num(raw.confidence);
  const model = str(raw.model, 40), dataState = str(raw.data_state, 20), mtf = str(raw.mtf_signal, 40);
  const dailyOnly = model === 'technical-daily' || dataState === 'daily' || mtf === 'DAILY_CONTEXT_ONLY';
  const ok = !error && (sig === 'BUY' || sig === 'SELL' || sig === 'WAIT');
  const strategyOf = (value: unknown): MaStrategy | null => {
    const strategy = readMaStrategy(value);
    if (!strategy) return null;
    if (error === 'STALE_DATA' || dataState === 'stale') return staleMaStrategy(strategy);
    return error || dataState === 'unavailable' || dataState === 'no-data' ? null : strategy;
  };
  const top = strategyOf(raw.maStrategy), topTf = str(raw.maStrategyTimeframe, 8).toUpperCase() as Timeframe;
  const map = raw.maStrategies && typeof raw.maStrategies === 'object' ? raw.maStrategies as Record<string, unknown> : {};
  const strategies: Partial<Record<Timeframe, MaStrategy>> = {};
  for (const tf of TIMEFRAMES) {
    const strategy = strategyOf(map[tf] ?? map[tf.toLowerCase()]) ?? (tf === topTf ? top : null);
    if (strategy) strategies[tf] = strategy;
  }
  return {
    symbol, ok, side: ok ? side : 'WAIT', bias,
    confidence: conf !== null && conf >= 0 && conf <= 100 ? conf : null,
    entry: pos(raw.entry), stopLoss: pos(raw.stop_loss), tp1: pos(raw.tp1), tp2: pos(raw.tp2), tp3: pos(raw.tp3),
    votes: str(raw.votes), mtfSignal: mtf, waitReason: str(raw.wait_reason, 40), waitDetail: str(raw.wait_detail),
    ...(top && TIMEFRAMES.includes(topTf) ? { maStrategy: top, maStrategyTimeframe: topTf } : {}),
    ...(Object.keys(strategies).length ? { maStrategies: strategies } : {}),
    dailyOnly, dataState, source: str(raw.data_source, 160) || str(raw.source, 160), engineTf: str(raw.tf, 40),
    error, detail: str(raw.detail), generatedAt: ms(raw.ts), candleAt: ms(raw.latest_candle_time)
  };
}

/* ---------------------------------------------------------------- rows */

export type RowStatus = SetupClass | 'STALE' | 'UNAVAILABLE' | 'INVALID_DATA' | 'LOADING' | 'DAILY ONLY';

export interface ScannerRow {
  readonly inst: ScannerInstrument;
  readonly quote: Quote;
  readonly quoteFresh: boolean;
  readonly market: MarketState;
  readonly pinned: boolean;
  readonly reading: Reading | null;
  readonly cell: SignalCell;
  readonly analysis: TfAnalysis | null;
  readonly loading: boolean;
  readonly score: SetupScore;
  readonly status: RowStatus;
  readonly statusTone: Tone;
  readonly statusDetail: string;
  readonly trend: Direction | null;
  readonly trendStrength: 'STRONG' | 'MODERATE' | 'WEAK' | null;
  readonly volatility: 'ELEVATED' | 'NORMAL' | 'SUBDUED' | null;
  readonly emaState: { readonly label: string; readonly tone: Tone };
  /** Declared-kind volume note from the row analysis (null when no volume block exists). */
  readonly volumeNote: string | null;
}

export const QUOTE_FRESH_MS = 120000;

export function emaState(a: TfAnalysis | null): { label: string; tone: Tone } {
  if (!a || a.status === 'UNAVAILABLE' || a.status === 'INVALID_DATA') return { label: '—', tone: 'muted' };
  const p = a.price, list = [a.ema20, a.ema50, a.ema200];
  if (p == null || list.some(v => v == null)) {
    if (p != null && a.ema20 != null && a.ema50 != null) return p > a.ema20 && a.ema20 > a.ema50 ? { label: '20>50 ↑', tone: 'good' } : p < a.ema20 && a.ema20 < a.ema50 ? { label: '20<50 ↓', tone: 'bad' } : { label: 'Mixed', tone: 'muted' };
    return { label: '—', tone: 'muted' };
  }
  const [e20, e50, e200] = list as [number, number, number];
  if (p > e20 && e20 > e50 && e50 > e200) return { label: 'Bull stack', tone: 'good' };
  if (p < e20 && e20 < e50 && e50 < e200) return { label: 'Bear stack', tone: 'bad' };
  if (p > e200) return { label: 'Above 200', tone: 'good' };
  if (p < e200) return { label: 'Below 200', tone: 'bad' };
  return { label: 'Mixed', tone: 'muted' };
}

export interface RowInput {
  readonly inst: ScannerInstrument;
  readonly quote: Quote;
  readonly market: MarketState;
  readonly pinned?: boolean;
  readonly raw: EngineReading | null;
  readonly cell: SignalCell;
  readonly analysis: TfAnalysis | null;
  readonly h4: TfAnalysis | null;
  readonly d1: TfAnalysis | null;
  readonly loading: boolean;
  readonly calendar: CalendarRisk;
  readonly nowMs: number;
}

export function buildRow(i: RowInput): ScannerRow {
  const reading = validReading(i.raw, i.inst.symbol);
  const quoteFresh = i.quote.price !== null && i.quote.at > 0 && i.nowMs - i.quote.at <= QUOTE_FRESH_MS;
  const score = setupScore({ reading, analysis: i.analysis, h4: i.h4, d1: i.d1, calendar: i.calendar, quote: i.quote, nowMs: i.nowMs });
  const a = i.analysis && i.analysis.status !== 'UNAVAILABLE' && i.analysis.status !== 'INVALID_DATA' ? i.analysis : null;
  let status: RowStatus, statusTone: Tone, statusDetail: string;
  if (i.analysis?.status === 'INVALID_DATA' || invalidCandleReason(reading?.error) || reading?.dataState === 'invalid') { status = 'INVALID_DATA'; statusTone = 'bad'; statusDetail = i.analysis?.detail || reading?.detail || 'The provider returned invalid candle evidence; no value was inferred.'; }
  else if (!i.raw && (i.cell.kind === 'scanning' || i.loading)) { status = 'LOADING'; statusTone = 'muted'; statusDetail = 'First scan in progress.'; }
  else if (i.cell.kind === 'stale' || i.analysis?.status === 'STALE' || a?.stale || (reading && !reading.ok && (reading.error === 'STALE_DATA' || reading.dataState === 'stale'))) { status = 'STALE'; statusTone = 'warn'; statusDetail = 'Newest candles are old (market closed or feed paused). No current signal.'; }
  else if (reading?.dailyOnly) { status = 'DAILY ONLY'; statusTone = 'muted'; statusDetail = i.inst.publicFeed ? 'Daily context only.' : 'Index CFD: live intraday data only through Exness MT5 in the PC app. A daily context reading is shown here.'; }
  else if (!reading || !reading.ok) { status = 'UNAVAILABLE'; statusTone = 'bad'; statusDetail = reading?.detail || i.cell.title || 'No verified reading.'; }
  else { status = score.cls; statusTone = score.tone; statusDetail = score.summary; }
  const bs = a?.biasScore;
  const trend: Direction | null = a ? (a.trend === 'UPTREND' ? 'BULLISH' : a.trend === 'DOWNTREND' ? 'BEARISH' : 'NEUTRAL') : null;
  const trendStrength = a && typeof bs === 'number' ? (Math.abs(bs) >= 3 ? 'STRONG' : Math.abs(bs) >= 2 ? 'MODERATE' : 'WEAK') : null;
  const vl = a?.volatility?.label;
  const volatility = vl === 'ELEVATED' || vl === 'NORMAL' || vl === 'SUBDUED' ? vl : null;
  const volumeNote = volumeNoteOf(i.analysis);
  return { inst: i.inst, quote: i.quote, quoteFresh, market: i.market, pinned: !!i.pinned, reading, cell: i.cell, analysis: i.analysis, loading: i.loading, score, status, statusTone, statusDetail: volumeNote ? `${statusDetail} ${volumeNote}` : statusDetail, trend, trendStrength, volatility, emaState: emaState(i.analysis), volumeNote };
}

/** One-line declared-kind volume summary for the scanner row (from the row's own analysis block). */
export function volumeNoteOf(a: TfAnalysis | null): string | null {
  const v = a?.volume;
  if (!v || typeof v !== 'object') return null;
  const kind = typeof v.kindLabel === 'string' && v.kindLabel ? v.kindLabel : typeof v.kind === 'string' && v.kind ? v.kind : null;
  if (!kind) return null;
  if (v.available !== true) return `${kind} — profile/imbalance withheld.`;
  const d = v.imbalance?.deltaPct20;
  const bias = typeof v.imbalance?.imbalanceBias === 'string' ? v.imbalance.imbalanceBias.toLowerCase() : null;
  const parts = [kind + (v.stale === true ? ' (stale candles)' : '')];
  if (typeof d === 'number' && Number.isFinite(d)) parts.push(`imbalance ${d > 0 ? '+' : ''}${d.toFixed(1)}%${bias ? ' ' + bias : ''}`);
  const ub = v.fvg?.unfilledBullish, us = v.fvg?.unfilledBearish;
  if (typeof ub === 'number' || typeof us === 'number') parts.push(`FVG ${typeof ub === 'number' ? ub : 0}↑ / ${typeof us === 'number' ? us : 0}↓ unfilled`);
  return parts.join(' · ') + '.';
}

/* ---------------------------------------------------------------- sessions */

export type Session = 'ASIA' | 'LONDON' | 'NEWYORK' | 'OVERLAP';
export const SESSIONS: readonly { readonly id: Session; readonly label: string; readonly utc: readonly [number, number] }[] = [
  { id: 'ASIA', label: 'Asia (Tokyo)', utc: [0, 9] },
  { id: 'LONDON', label: 'London', utc: [7, 16] },
  { id: 'NEWYORK', label: 'New York', utc: [12, 21] },
  { id: 'OVERLAP', label: 'London–NY overlap', utc: [12, 16] }
];
/** Sessions open at a moment (weekday hours, UTC). Weekends: none for FX / metals / indices. */
export function sessionsAt(nowMs: number): Session[] {
  const d = new Date(nowMs), day = d.getUTCDay(), h = d.getUTCHours() + d.getUTCMinutes() / 60;
  if (day === 6 || (day === 0 && h < 21)) return [];
  return SESSIONS.filter(s => h >= s.utc[0] && h < s.utc[1]).map(s => s.id);
}
/** Instruments typically most active in a session (descriptive, from the instrument's currencies / exchange). */
export function activeInSession(inst: ScannerInstrument, session: Session): boolean {
  const s = inst.symbol;
  if (inst.assetClass === 'Crypto') return true;
  if (s === 'XAU/USD') return true;
  if (session === 'ASIA') return /JPY|AUD/.test(s);
  if (session === 'LONDON') return /EUR|GBP/.test(s) || s === 'GER40';
  if (session === 'NEWYORK') return /USD/.test(s) || ['US30', 'NAS100', 'SPX500'].includes(s);
  return /EUR|GBP|USD/.test(s) || ['US30', 'NAS100', 'SPX500', 'GER40'].includes(s);
}

/* ---------------------------------------------------------------- filters */

export type ScannerSort = 'default' | 'symbol' | 'change' | 'volatility' | 'status';

export interface Filters {
  readonly assetClasses: readonly AssetClass[];   // empty = all
  readonly instruments: readonly string[];        // empty = all
  readonly timeframe: Timeframe;
  readonly direction: 'ALL' | Side;
  readonly minConfidence: number;                 // setup score 0–100
  readonly minRR: number;                         // 0 = any; otherwise never below ANALYSIS_MIN_RR
  readonly volatility: 'ANY' | 'ELEVATED' | 'NORMAL' | 'SUBDUED';
  readonly trendStrength: 'ANY' | 'STRONG' | 'MODERATE' | 'WEAK';
  readonly session: 'ANY' | Session;
  readonly search: string;
  readonly sort: ScannerSort;   // 'default' keeps the scanner's own order
}
export const DEFAULT_FILTERS: Filters = Object.freeze({
  assetClasses: [], instruments: [], timeframe: 'H1', direction: 'ALL', minConfidence: 0, minRR: 0,
  volatility: 'ANY', trendStrength: 'ANY', session: 'ANY', search: '', sort: 'default'
});

/** Validate stored or user-supplied filters; unknown values fall back to the defaults. */
export function sanitizeFilters(raw: unknown, symbols: readonly string[]): Filters {
  const o = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const pick = <T extends string>(v: unknown, allowed: readonly T[], d: T): T => (typeof v === 'string' && (allowed as readonly string[]).includes(v) ? v as T : d);
  const list = <T extends string>(v: unknown, allowed: readonly T[]): T[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is T => typeof x === 'string' && (allowed as readonly string[]).includes(x)))] : []);
  const clamp = (v: unknown, lo: number, hi: number, d: number) => { const n = typeof v === 'number' && Number.isFinite(v) ? v : d; return Math.max(lo, Math.min(hi, n)); };
  return {
    assetClasses: list(o.assetClasses, ASSET_CLASSES),
    instruments: list(o.instruments, symbols),
    timeframe: pick(o.timeframe, TIMEFRAMES, DEFAULT_FILTERS.timeframe),
    direction: pick(o.direction, ['ALL', 'BUY', 'SELL', 'WAIT'] as const, 'ALL'),
    minConfidence: clamp(o.minConfidence, 0, 100, 0),
    /* 0 = any; a set minimum is never below the analysis floor (server/lib/rrpolicy.js). */
    minRR: ((v: number) => (v > 0 ? Math.max(ANALYSIS_MIN_RR, v) : 0))(clamp(o.minRR, 0, 10, 0)),
    volatility: pick(o.volatility, ['ANY', 'ELEVATED', 'NORMAL', 'SUBDUED'] as const, 'ANY'),
    trendStrength: pick(o.trendStrength, ['ANY', 'STRONG', 'MODERATE', 'WEAK'] as const, 'ANY'),
    session: pick(o.session, ['ANY', 'ASIA', 'LONDON', 'NEWYORK', 'OVERLAP'] as const, 'ANY'),
    search: typeof o.search === 'string' ? o.search.slice(0, 40) : '',
    sort: pick(o.sort, ['default', 'symbol', 'change', 'volatility', 'status'] as const, 'default')
  };
}

export function rowDirection(r: ScannerRow): Side {
  return r.reading?.ok && !r.reading.dailyOnly && r.status !== 'STALE' && r.status !== 'INVALID_DATA' ? r.reading.side : 'WAIT';
}

export function applyFilters(rows: readonly ScannerRow[], f: Filters): ScannerRow[] {
  const q = f.search.trim().toLowerCase();
  return sortRows(rows.filter(r => {
    if (f.assetClasses.length && !f.assetClasses.includes(r.inst.assetClass)) return false;
    if (f.instruments.length && !f.instruments.includes(r.inst.symbol)) return false;
    if (q && !(`${r.inst.display} ${r.inst.symbol} ${r.inst.name}`.toLowerCase().includes(q))) return false;
    if (f.direction !== 'ALL' && rowDirection(r) !== f.direction) return false;
    if (f.minConfidence > 0 && (r.score.score === null || r.score.score < f.minConfidence)) return false;
    if (f.minRR > 0 && (r.score.rr === null || r.score.rr < f.minRR)) return false;
    if (f.volatility !== 'ANY' && r.volatility !== f.volatility) return false;
    if (f.trendStrength !== 'ANY' && r.trendStrength !== f.trendStrength) return false;
    if (f.session !== 'ANY' && !activeInSession(r.inst, f.session)) return false;
    return true;
  }), f.sort);
}

/** Display order for the scanner table. 'default' = the scanner's own order (unchanged);
 *  every other key is a stable, documented ordering over fields the row already carries. */
export function sortRows(rows: readonly ScannerRow[], sort: ScannerSort): ScannerRow[] {
  const out = [...rows];
  if (sort === 'default') return out;
  const sym = (a: ScannerRow, b: ScannerRow): number => a.inst.symbol.localeCompare(b.inst.symbol);
  if (sort === 'symbol') return out.sort(sym);
  if (sort === 'change') return out.sort((a, b) => {
    const av = a.quote.changePct === null ? -1 : Math.abs(a.quote.changePct);
    const bv = b.quote.changePct === null ? -1 : Math.abs(b.quote.changePct);
    return bv - av || sym(a, b);
  });
  if (sort === 'volatility') {
    const rank = (r: ScannerRow): number => r.volatility === 'ELEVATED' ? 0 : r.volatility === 'NORMAL' ? 1 : r.volatility === 'SUBDUED' ? 2 : 3;
    return out.sort((a, b) => rank(a) - rank(b) || sym(a, b));
  }
  return out.sort((a, b) => String(a.status).localeCompare(String(b.status)) || sym(a, b));
}

export function activeFilterCount(f: Filters): number {
  return (f.assetClasses.length ? 1 : 0) + (f.instruments.length ? 1 : 0) + (f.direction !== 'ALL' ? 1 : 0) + (f.minConfidence > 0 ? 1 : 0)
    + (f.minRR > 0 ? 1 : 0) + (f.volatility !== 'ANY' ? 1 : 0) + (f.trendStrength !== 'ANY' ? 1 : 0) + (f.session !== 'ANY' ? 1 : 0) + (f.search.trim() ? 1 : 0) + (f.sort !== 'default' ? 1 : 0);
}

/* ---------------------------------------------------------------- metrics */

export interface Overview {
  readonly total: number;
  readonly withData: number;
  readonly opportunities: number;
  readonly bullish: number;
  readonly bearish: number;
  readonly volatility: { readonly elevated: number; readonly normal: number; readonly subdued: number; readonly measured: number; readonly label: string };
}
/** Overview cards. Counted from validated, current readings only. */
export function overview(rows: readonly ScannerRow[]): Overview {
  const current = rows.filter(r => r.reading?.ok && !r.reading.dailyOnly && r.status !== 'STALE' && r.status !== 'INVALID_DATA');
  const v = { elevated: 0, normal: 0, subdued: 0 };
  rows.forEach(r => { if (r.volatility === 'ELEVATED') v.elevated++; else if (r.volatility === 'NORMAL') v.normal++; else if (r.volatility === 'SUBDUED') v.subdued++; });
  const measured = v.elevated + v.normal + v.subdued;
  const label = !measured ? '—' : v.elevated > v.normal && v.elevated >= v.subdued ? 'Elevated' : v.subdued > v.normal && v.subdued > v.elevated ? 'Subdued' : 'Normal';
  return {
    total: rows.length,
    withData: current.length,
    opportunities: rows.filter(r => r.status === 'STRONG' || r.status === 'VALID').length,
    bullish: current.filter(r => r.reading?.side === 'BUY').length,
    bearish: current.filter(r => r.reading?.side === 'SELL').length,
    volatility: { ...v, measured, label }
  };
}

/* ---------------------------------------------------------------- formatting */

export function priceDigits(inst: ScannerInstrument, v: number): number {
  return Number.isInteger(inst.digits) ? inst.digits : v >= 1000 ? 2 : v >= 10 ? 3 : 5;
}
export function fmt(v: number | null | undefined, digits: number): string {
  return typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }) : '—';
}
/** "14:05:09 EAT" — Nairobi time (UTC+3, no daylight saving). */
export function eatTime(msValue: number | null | undefined, withDate = false): string {
  if (typeof msValue !== 'number' || !Number.isFinite(msValue) || msValue <= 0) return '—';
  const d = new Date(msValue + 3 * 3600000);
  const p = (n: number) => String(n).padStart(2, '0');
  const t = `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
  return (withDate ? `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ` : '') + t + ' EAT';
}
export function countdown(msLeft: number): string {
  if (!Number.isFinite(msLeft) || msLeft <= 0) return '00:00';
  const s = Math.ceil(msLeft / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
