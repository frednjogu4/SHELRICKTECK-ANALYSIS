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

/** The scanner markets: app symbol → display symbol and asset class. Order is the default table order.
 *  Every market of the app catalogue (server/lib/symbols.js INSTRUMENTS) that is a real traded market, minus the
 *  duplicate US100 (same Yahoo ^NDX series as NAS100). The original 12 come first, in their original order;
 *  silver, the remaining Deriv forex pairs and UK100 (Yahoo daily) were added on 31 Dec 2026. */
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
  { symbol: 'ETH/USD', display: 'ETHUSD', assetClass: 'Crypto' },
  { symbol: 'XAG/USD', display: 'XAGUSD', assetClass: 'Metals' },
  { symbol: 'USD/CHF', display: 'USDCHF', assetClass: 'Forex' },
  { symbol: 'USD/CAD', display: 'USDCAD', assetClass: 'Forex' },
  { symbol: 'NZD/USD', display: 'NZDUSD', assetClass: 'Forex' },
  { symbol: 'EUR/JPY', display: 'EURJPY', assetClass: 'Forex' },
  { symbol: 'EUR/GBP', display: 'EURGBP', assetClass: 'Forex' },
  { symbol: 'UK100', display: 'UK100', assetClass: 'Indices' }
];

/** Configured markets the scanner deliberately does not list, with the reason (shown in the diagnostics). */
export const SCANNER_NOT_LISTED: readonly { readonly symbol: string; readonly reason: string }[] = [
  { symbol: 'US100', reason: 'Duplicate of NAS100: the same Yahoo ^NDX daily series. Listed once, as NAS100.' },
  { symbol: 'WTI', reason: 'Oil futures: not in the app instrument catalogue (server/lib/symbols.js INSTRUMENTS), so no price stream, engine scan or timeframe analysis exists for it. Only the market-data service maps it (Yahoo CL=F, daily).' },
  { symbol: 'BRENT', reason: 'Oil futures: not in the app instrument catalogue, so no price stream, engine scan or timeframe analysis exists for it. Only the market-data service maps it (Yahoo BZ=F, daily).' },
  { symbol: 'AAPL', reason: 'US stock: not in the app instrument catalogue; the market-data service maps it, but intraday candles need a keyed provider (Twelve Data / Finnhub / Alpha Vantage) that is not configured.' },
  { symbol: 'MSFT', reason: 'US stock: not in the app instrument catalogue; the market-data service maps it, but intraday candles need a keyed provider (Twelve Data / Finnhub / Alpha Vantage) that is not configured.' },
  { symbol: 'NVDA', reason: 'US stock: not in the app instrument catalogue; the market-data service maps it, but intraday candles need a keyed provider (Twelve Data / Finnhub / Alpha Vantage) that is not configured.' }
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

export type RowStatus = SetupClass | 'STALE' | 'UNAVAILABLE' | 'INVALID_DATA' | 'LOADING' | 'DAILY ONLY' | 'EXPIRED';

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
  /** When the engine reading's entry window closes (src/signallease.js), or null when unknown. A STRONG or VALID
   *  setup past it is EXPIRED: never counted or shown as an active opportunity (same rule as the Command Centre). */
  readonly expiresAt?: number | null;
}

/** An analysis that describes the market now: AVAILABLE and not stale. Only these feed volatility counts. */
export const freshAnalysis = (a: TfAnalysis | null | undefined): a is TfAnalysis => !!a && a.status === 'AVAILABLE' && a.stale !== true;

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
  else if ((score.cls === 'STRONG' || score.cls === 'VALID') && typeof i.expiresAt === 'number' && Number.isFinite(i.expiresAt) && i.expiresAt <= i.nowMs) {
    status = 'EXPIRED'; statusTone = 'muted';
    statusDetail = `${score.cls} ${score.side} setup (${score.score}/100) — its entry window closed at ${eatTime(i.expiresAt)}. Not an active opportunity; the next scan reads the market again.`;
  }
  else { status = score.cls; statusTone = score.tone; statusDetail = score.summary; }
  const bs = a?.biasScore;
  const trend: Direction | null = a ? (a.trend === 'UPTREND' ? 'BULLISH' : a.trend === 'DOWNTREND' ? 'BEARISH' : 'NEUTRAL') : null;
  const trendStrength = a && typeof bs === 'number' ? (Math.abs(bs) >= 3 ? 'STRONG' : Math.abs(bs) >= 2 ? 'MODERATE' : 'WEAK') : null;
  /* Volatility only from an analysis that describes the market now: a stale analysis measured old candles. */
  const vl = freshAnalysis(i.analysis) ? i.analysis.volatility?.label : undefined;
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
  /** STRONG / VALID setups whose entry window has closed (not counted as opportunities). */
  readonly expired: number;
  /** Why there is no active opportunity (empty when there is one). */
  readonly opportunitiesWhy: string;
  readonly bullish: number;
  readonly bearish: number;
  /** Current engine readings that are WAIT, and markets with no current reading: bullish + bearish + wait + noReading === total. */
  readonly wait: number;
  readonly noReading: number;
  /** Engine BUY / SELL readings that the selected timeframe's own fresh analysis agrees with. */
  readonly bullishConfirmed: number;
  readonly bearishConfirmed: number;
  /** Direction of the selected timeframe's fresh analysis, per market: up + down + flat + unmeasured === total. */
  readonly tf: { readonly up: number; readonly down: number; readonly flat: number; readonly unmeasured: number };
  /** elevated + normal + subdued + unavailable === total (every listed market is in exactly one bucket). */
  readonly volatility: { readonly elevated: number; readonly normal: number; readonly subdued: number; readonly unavailable: number; readonly measured: number; readonly label: string };
}

/** How the volatility class is measured (src/sniperdashboardmodel.js volatilityState): shown next to the counts. */
export const VOLATILITY_METHOD = 'percentile of Wilder ATR(14) within its own last 100 values (terciles)';
/** Plain-words explanation of VOLATILITY_METHOD for the UI. */
export const VOLATILITY_METHOD_DETAIL = 'Each market is ranked against its own history: the newest Wilder ATR(14) is compared with its previous 100 values on the same timeframe. Top third = High, bottom third = Low, middle = Normal. No fixed multiplier. Unavailable = no fresh analysis on this timeframe (loading, failed, stale, too little history, or daily-only market).';
/** Overview cards. Counted from validated, current readings only. */
export function overview(rows: readonly ScannerRow[]): Overview {
  const current = rows.filter(r => r.reading?.ok && !r.reading.dailyOnly && r.status !== 'STALE' && r.status !== 'INVALID_DATA');
  const v = { elevated: 0, normal: 0, subdued: 0 };
  rows.forEach(r => { if (r.volatility === 'ELEVATED') v.elevated++; else if (r.volatility === 'NORMAL') v.normal++; else if (r.volatility === 'SUBDUED') v.subdued++; });
  const measured = v.elevated + v.normal + v.subdued;
  const unavailable = rows.length - measured;
  const label = !measured ? '—' : v.elevated > v.normal && v.elevated >= v.subdued ? 'Elevated' : v.subdued > v.normal && v.subdued > v.elevated ? 'Subdued' : 'Normal';
  const opportunities = rows.filter(r => r.status === 'STRONG' || r.status === 'VALID').length;
  const expired = rows.filter(r => r.status === 'EXPIRED').length;
  const bullish = current.filter(r => r.reading?.side === 'BUY').length;
  const bearish = current.filter(r => r.reading?.side === 'SELL').length;
  const tf = { up: 0, down: 0, flat: 0, unmeasured: 0 };
  rows.forEach(r => {
    const a = freshAnalysis(r.analysis) ? r.analysis : null;
    if (!a) tf.unmeasured++; else if (a.direction === 'BULLISH') tf.up++; else if (a.direction === 'BEARISH') tf.down++; else tf.flat++;
  });
  const agrees = (r: ScannerRow, dir: Direction) => freshAnalysis(r.analysis) && r.analysis.direction === dir;
  const opportunitiesWhy = opportunities ? ''
    : !rows.length ? 'No markets are listed.'
    : !current.length ? 'No current engine reading yet — the first scan has not answered, or every reading is stale or daily-only.'
    : expired ? `${expired} setup${expired === 1 ? '' : 's'} expired (entry window closed); the next scan reads the market again.`
    : !bullish && !bearish ? `The engine reads WAIT on all ${current.length} markets with a current reading — no setup to grade.`
    : `${bullish + bearish} engine BUY/SELL reading${bullish + bearish === 1 ? '' : 's'}, but none scored 70+ (VALID): see each row's score and blockers.`;
  return {
    total: rows.length,
    withData: current.length,
    opportunities, expired, opportunitiesWhy,
    bullish, bearish,
    wait: current.filter(r => r.reading?.side === 'WAIT').length,
    noReading: rows.length - current.length,
    bullishConfirmed: current.filter(r => r.reading?.side === 'BUY' && agrees(r, 'BULLISH')).length,
    bearishConfirmed: current.filter(r => r.reading?.side === 'SELL' && agrees(r, 'BEARISH')).length,
    tf,
    volatility: { ...v, unavailable, measured, label }
  };
}

/** Active opportunities: STRONG / VALID rows with a current BUY or SELL, best score first. EXPIRED, STALE and
 *  unavailable rows never qualify, and nothing is invented: an empty list is explained by overview().opportunitiesWhy. */
export function activeOpportunities(rows: readonly ScannerRow[]): ScannerRow[] {
  return rows.filter(r => (r.status === 'STRONG' || r.status === 'VALID') && !!r.reading?.ok && (r.reading.side === 'BUY' || r.reading.side === 'SELL'))
    .sort((a, b) => (b.score.score ?? 0) - (a.score.score ?? 0) || a.inst.display.localeCompare(b.inst.display));
}

/* ---------------------------------------------------------------- diagnostics */

export type AnalysisBucket = 'analysed' | 'stale' | 'unavailable' | 'pending' | 'unsupported';
export interface FailureRecord {
  readonly at: number;
  readonly symbol: string;
  readonly timeframe: Timeframe;
  /** TIMEOUT · RATE_LIMITED · INVALID_DATA · PROVIDER_ERROR */
  readonly code: string;
  readonly detail: string;
}
export interface DiagnosticsInput {
  readonly rows: readonly ScannerRow[];
  readonly timeframe: Timeframe;
  /** Analysis state of each listed market on the selected timeframe. */
  readonly state: (symbol: string) => 'idle' | 'loading' | 'ready' | 'failed' | 'unsupported';
  /** Symbols of SCANNER_UNIVERSE missing from the app catalogue (left out, never invented). */
  readonly missing: readonly string[];
  readonly failures: readonly FailureRecord[];
  readonly scan: { readonly lastAt: number; readonly lastOkAt?: number | null; readonly lastMs?: number | null; readonly failed: boolean };
}
export interface Diagnostics {
  readonly configured: number;
  readonly listed: number;
  readonly missing: readonly string[];
  readonly notListed: readonly { readonly symbol: string; readonly reason: string }[];
  readonly receivingData: number;
  readonly analysis: Readonly<Record<AnalysisBucket, number>>;
  readonly validIndicators: number;
  readonly signals: { readonly buy: number; readonly sell: number; readonly wait: number; readonly noReading: number };
  readonly volatility: Overview['volatility'];
  readonly rateLimited: number;
  readonly failures: readonly FailureRecord[];
  readonly lastScanAt: number;
  readonly lastOkAt: number | null;
  readonly scanMs: number | null;
  readonly scanFailed: boolean;
  readonly perMarket: readonly { readonly symbol: string; readonly display: string; readonly bucket: AnalysisBucket; readonly signal: Side | null; readonly analysedAt: number | null; readonly readingAt: number | null; readonly source: string; readonly detail: string }[];
  /** Every identity below holds; a false entry names the broken one. */
  readonly reconciled: { readonly analysis: boolean; readonly signals: boolean; readonly volatility: boolean; readonly configured: boolean };
}

const RATE_LIMIT_RE = /\b429\b|rate.?limit|too many requests|budget/i;
/** Error code of a failed read, from its own words (never a secret: these are this app's messages). */
export function failureCode(detail: string): string {
  if (/no answer within|timed? ?out|timeout/i.test(detail)) return 'TIMEOUT';
  if (RATE_LIMIT_RE.test(detail)) return 'RATE_LIMITED';
  if (/invalid candle|INVALID_DATA|out of order|duplicate candle/i.test(detail)) return 'INVALID_DATA';
  return 'PROVIDER_ERROR';
}

/**
 * Reconciled scanner diagnostics. Each listed market is in exactly one analysis bucket and exactly one signal
 * bucket, so: listed = analysed + stale + unavailable + pending + unsupported = buy + sell + wait + noReading, and
 * configured (SCANNER_UNIVERSE) = listed + missing. Duplicates cannot occur: the universe is keyed by symbol.
 */
export function diagnostics(i: DiagnosticsInput): Diagnostics {
  const analysis: Record<AnalysisBucket, number> = { analysed: 0, stale: 0, unavailable: 0, pending: 0, unsupported: 0 };
  const signals = { buy: 0, sell: 0, wait: 0, noReading: 0 };
  let receivingData = 0, validIndicators = 0, rateLimited = 0;
  const perMarket = i.rows.map(r => {
    const st = i.state(r.inst.symbol), a = r.analysis;
    const bucket: AnalysisBucket = st === 'unsupported' ? 'unsupported'
      : a && (a.status === 'STALE' || a.stale === true) ? 'stale'
      : a && a.status === 'AVAILABLE' ? 'analysed'
      : st === 'failed' || (a && (a.status === 'UNAVAILABLE' || a.status === 'INVALID_DATA')) ? 'unavailable'
      : 'pending';
    analysis[bucket]++;
    const current = !!r.reading?.ok && !r.reading.dailyOnly && r.status !== 'STALE' && r.status !== 'INVALID_DATA';
    const signal: Side | null = current ? (r.reading as Reading).side : null;
    if (signal === 'BUY') signals.buy++; else if (signal === 'SELL') signals.sell++; else if (signal === 'WAIT') signals.wait++; else signals.noReading++;
    if (r.quoteFresh || current || bucket === 'analysed') receivingData++;
    if (bucket === 'analysed' && a && [a.rsi, a.atr, a.ema20, a.macd?.histogram].every(v => typeof v === 'number' && Number.isFinite(v))) validIndicators++;
    const detail = String((a && a.status !== 'AVAILABLE' ? a.detail : '') || r.reading?.detail || '').slice(0, 200);
    if (RATE_LIMIT_RE.test(detail)) rateLimited++;
    return { symbol: r.inst.symbol, display: r.inst.display, bucket, signal, analysedAt: typeof a?.analysedAt === 'number' ? a.analysedAt : null,
      readingAt: r.reading?.generatedAt ?? null, source: String(a?.source || r.reading?.source || ''), detail };
  });
  const vol = overview(i.rows).volatility;
  const listed = i.rows.length;
  const sum = (o: Record<string, number>) => Object.values(o).reduce((s, n) => s + n, 0);
  return {
    configured: SCANNER_UNIVERSE.length, listed, missing: [...i.missing], notListed: SCANNER_NOT_LISTED,
    receivingData, analysis, validIndicators, signals, volatility: vol, rateLimited,
    failures: i.failures.slice(-20), lastScanAt: i.scan.lastAt, lastOkAt: i.scan.lastOkAt ?? null, scanMs: i.scan.lastMs ?? null, scanFailed: i.scan.failed,
    perMarket,
    reconciled: {
      analysis: sum(analysis) === listed,
      signals: sum(signals) === listed,
      volatility: vol.elevated + vol.normal + vol.subdued + vol.unavailable === listed,
      configured: listed + i.missing.length === SCANNER_UNIVERSE.length
    }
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
